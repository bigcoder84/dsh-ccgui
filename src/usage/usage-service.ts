/**
 * The quota cache every page funnels through, so open tabs never hammer providers: one
 * in-flight check per provider, results kept 5 minutes (1 minute when degraded). Quota and
 * website observations are cached separately: an IP-only refresh never reads credentials.
 * A rule edit, a mode change or a reset bumps the provider's generation, and a request started
 * in an older generation never commits its results.
 * @module dsh-ccgui/usage/usage-service
 */

import { EgressBlockedError } from './egress-gate.ts'
import type { EgressCheck, EgressGate } from './egress-gate.ts'
import { egressHost } from './egress-probe.ts'
import type { Egress, UsageFetcher, UsageSnapshot } from './usage-types.ts'

export const CACHE_TTL_MS = 5 * 60 * 1000
export const DEGRADED_CACHE_TTL_MS = 60 * 1000

const ttlFor = (snapshot: UsageSnapshot): number =>
  snapshot.status === 'ok' && !snapshot.stale ? CACHE_TTL_MS : DEGRADED_CACHE_TTL_MS

export interface UsageServiceOptions {
  readonly fetchers: Readonly<Record<string, UsageFetcher>>
  readonly gate?: EgressGate | undefined
  /** Whether egress may be probed without a click; read per request. */
  readonly autoDetect?: () => boolean
  readonly now?: () => number
}

/** What a manual egress refresh returns: the observation, and new quota when a rule guards it. */
export interface EgressRefresh {
  readonly egress: Egress
  readonly snapshot?: UsageSnapshot
}

interface Cached {
  readonly snapshot: UsageSnapshot
  readonly atMs: number
}

export class UsageService {
  readonly providers: readonly string[]
  private readonly fetchers: ReadonlyMap<string, UsageFetcher>
  private readonly cache = new Map<string, Cached>()
  private readonly observations = new Map<string, Egress>()
  private readonly inflight = new Map<string, Promise<UsageSnapshot | null>>()
  private readonly manualInflight = new Map<string, Promise<EgressRefresh | null>>()
  private readonly generation = new Map<string, number>()
  private readonly autoDetect: () => boolean
  private readonly now: () => number

  constructor(private readonly options: UsageServiceOptions) {
    this.fetchers = new Map(Object.entries(options.fetchers))
    this.providers = [...this.fetchers.keys()]
    this.autoDetect = options.autoDetect ?? (() => true)
    this.now = options.now ?? Date.now
  }

  /** Forget a provider's quota and supersede whatever is still running for it. */
  invalidate(provider: string): void {
    this.cache.delete(provider)
    this.inflight.delete(provider)
    this.manualInflight.delete(provider)
    this.generation.set(provider, this.current(provider) + 1)
  }

  /** Only providers enabled in the page are requested; others' credentials are not read. */
  snapshot(only: readonly string[] = this.providers): Promise<UsageSnapshot[]> {
    return Promise.all(only.filter((provider) => this.fetchers.has(provider)).map((provider) => this.one(provider)))
  }

  /** Probe one provider's website now; with a rule, also refresh its quota if the probe passes. */
  refreshEgress(provider: string): Promise<EgressRefresh | null> | null {
    const { gate } = this.options
    if (!gate || !this.fetchers.has(provider)) return null
    const running = this.manualInflight.get(provider)
    if (running) return running
    const startedIn = this.current(provider)
    const run = this.manualRefresh(gate, provider, startedIn).finally(() => {
      if (this.manualInflight.get(provider) === run) this.manualInflight.delete(provider)
    })
    this.manualInflight.set(provider, run)
    return run
  }

  private current(provider: string): number {
    return this.generation.get(provider) ?? 0
  }

  /** With auto-detect off, a guarded provider's quota waits for a manual refresh. */
  private quotaManual(provider: string): boolean {
    return !this.autoDetect() && (this.options.gate?.hasRule(provider) ?? false)
  }

  private decorate(provider: string, snapshot: UsageSnapshot): UsageSnapshot {
    if (!this.options.gate) return snapshot
    return {
      ...snapshot,
      egress: this.observations.get(provider) ?? { host: egressHost(provider) ?? '' },
      ...(this.quotaManual(provider) ? { quotaManual: true } : {}),
    }
  }

  private async manualRefresh(gate: EgressGate, provider: string, startedIn: number): Promise<EgressRefresh | null> {
    // A manual request waits for any running poll.
    await this.inflight.get(provider)
    if (startedIn !== this.current(provider)) return null
    if (gate.hasRule(provider)) {
      const quota = await this.query(provider, true, startedIn)
      if (!quota || startedIn !== this.current(provider)) return null
      const snapshot = this.decorate(provider, quota)
      return { egress: snapshot.egress ?? { host: egressHost(provider) ?? '' }, snapshot }
    }
    const egress = await gate(provider).observe()
    if (startedIn !== this.current(provider)) return null
    this.observations.set(provider, egress)
    return { egress }
  }

  private async one(provider: string): Promise<UsageSnapshot> {
    const cached = this.cache.get(provider)
    if (this.quotaManual(provider)) return this.decorate(provider, cached?.snapshot ?? paused(provider))
    if (cached && this.now() - cached.atMs < ttlFor(cached.snapshot)) return this.decorate(provider, cached.snapshot)
    // Later probes must wait for a manual one.
    const manual = this.manualInflight.get(provider)
    if (manual) {
      await manual
      return this.one(provider)
    }
    const startedIn = this.current(provider)
    let run = this.inflight.get(provider)
    if (!run) {
      const started = this.query(provider, false, startedIn).finally(() => {
        if (this.inflight.get(provider) === started) this.inflight.delete(provider)
      })
      this.inflight.set(provider, started)
      run = started
    }
    const snapshot = await run
    return snapshot && startedIn === this.current(provider) && !this.quotaManual(provider)
      ? this.decorate(provider, snapshot)
      : this.one(provider)
  }

  /** One quota check; null when a newer generation or mode superseded it. */
  private async query(provider: string, manual: boolean, startedIn: number): Promise<UsageSnapshot | null> {
    const nowMs = this.now()
    const check = this.options.gate?.(provider, {
      probeAllowed: () => (manual || this.autoDetect()) && startedIn === this.current(provider),
    })
    const requireCurrentMode = (): void => {
      if (startedIn !== this.current(provider) || (!manual && this.quotaManual(provider))) {
        throw new EgressBlockedError('egress-superseded')
      }
    }
    let snapshot: UsageSnapshot
    try {
      snapshot = await this.guardedFetch(provider, nowMs, check, requireCurrentMode)
    } catch (error: unknown) {
      if (error instanceof EgressBlockedError && error.code === 'egress-superseded') return null
      snapshot = failed(provider, this.now(), error)
    }
    if (startedIn === this.current(provider)) {
      if (check?.egress) this.observations.set(provider, check.egress)
      if (manual || !this.quotaManual(provider)) this.cache.set(provider, { snapshot, atMs: nowMs })
    }
    return snapshot
  }

  private async guardedFetch(
    provider: string,
    nowMs: number,
    check: EgressCheck | undefined,
    requireCurrentMode: () => void,
  ): Promise<UsageSnapshot> {
    const fetcher = this.fetchers.get(provider)
    if (!fetcher) throw new Error(`unknown provider ${provider}`)
    requireCurrentMode()
    await check?.start()
    requireCurrentMode()
    const beforeQuery = check
      ? async () => {
          requireCurrentMode()
          await check.beforeQuery()
          requireCurrentMode()
        }
      : undefined
    return fetcher(nowMs, beforeQuery)
  }
}

/** The placeholder for a guarded provider whose quota waits for a manual refresh. */
const paused = (provider: string): UsageSnapshot => ({ provider, status: 'manual', limits: [], lines: [] })

/** A stopped or failed check; only the egress reason reaches the browser, never an error message. */
function failed(provider: string, nowMs: number, error: unknown): UsageSnapshot {
  const blocked = error instanceof EgressBlockedError
  return {
    provider,
    status: blocked ? 'blocked' : 'error',
    fetchedAt: new Date(nowMs).toISOString(),
    limits: [],
    lines: [],
    detail: blocked ? error.code : 'unreachable',
  }
}
