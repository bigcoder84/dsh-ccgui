/**
 * The quota rings' state in the browser: the snapshots on show, which providers are switched
 * off, the egress settings, and any manual IP refresh in flight. Every write goes through the
 * Node half; this keeps an older reply from landing over a newer one: each provider carries a
 * revision that a settings change or a manual probe bumps, so a poll started before it cannot
 * restore quota that was measured under the old settings.
 * @module dsh-ccgui/client/usage/usage-store
 */

import type { Store } from '../store.ts'
import { fetchSnapshots, postEgressRefresh, postReset, requestSettings } from './usage-api.ts'
import type { SettingsResult, UsageFetch } from './usage-api.ts'
import { isEgressBlock, parseDisabled } from './usage-model.ts'
import { PROVIDERS, isProvider, isUsageSnapshot } from './usage-types.ts'
import type { EgressObservation, ProviderId, ResetResult, UsageSettingsValue, UsageSnapshot } from './usage-types.ts'

/** Which providers are switched off; kept under the key the standalone plugin used, so the choice carries over. */
export const DISABLED_STORAGE_KEY = 'dsh.local-provider-usage.disabled'
export const MAX_RULE_LENGTH = 512
const SNAPSHOT_TIMEOUT_MS = 60_000
const SETTINGS_TIMEOUT_MS = 10_000
const RESET_TIMEOUT_MS = 60_000
/** A probe walks the system proxy and may then run a guarded quota check. */
const EGRESS_REFRESH_TIMEOUT_MS = 90_000

type RuleLoad = 'idle' | 'loading' | 'ready' | 'error'
export type EgressRefreshState = 'pending' | 'ok' | 'error'
type EgressRefreshes = Readonly<Partial<Record<ProviderId, EgressRefreshState>>>

export interface UsageState {
  readonly providers: readonly UsageSnapshot[]
  readonly disabled: readonly ProviderId[]
  readonly ruleLoad: RuleLoad
  readonly autoDetect: boolean
  readonly egressRefresh: EgressRefreshes
  /** Undefined until the settings page has read them once. */
  readonly rules?: UsageSettingsValue['rules'] | undefined
  readonly savingRule?: ProviderId | null | undefined
  readonly savingAutoDetect?: boolean | undefined
  readonly autoDetectSaveFailed?: boolean | undefined
  readonly saveFailed?: boolean | undefined
}

/** The parts of `window.localStorage` used here, so tests can hand in a plain map. */
export interface UsageStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface UsageStoreDeps {
  readonly fetch: UsageFetch
  readonly storage: UsageStorage
  /** One key per confirmed reset attempt. */
  readonly newKey: () => string
  /** `AbortSignal.timeout`, replaceable so tests can end a request on cue. */
  readonly timeout?: ((ms: number) => AbortSignal) | undefined
}

/** A refusal that never reached the Host, or the Host's answer. */
export type RuleSaveResult = SettingsResult

function readDisabled(storage: UsageStorage): readonly ProviderId[] {
  try {
    return parseDisabled(storage.getItem(DISABLED_STORAGE_KEY))
  } catch (_error: unknown) {
    // Storage blocked by the browser: every provider stays on, the default.
    return []
  }
}

/** The quota rings' state and everything that changes it. */
export class UsageStore implements Store<UsageState> {
  private state: UsageState
  private listeners: readonly (() => void)[] = []
  private readonly lifetime = new AbortController()
  private revisions: Readonly<Record<ProviderId, number>> = { claude: 0, codex: 0 }
  private probes: ReadonlyMap<ProviderId, AbortController> = new Map()
  private loadSeq = 0
  private lastLoadMs = 0

  constructor(private readonly deps: UsageStoreDeps) {
    this.state = {
      providers: [],
      disabled: readDisabled(deps.storage),
      ruleLoad: 'idle',
      autoDetect: true,
      egressRefresh: {},
    }
  }

  getSnapshot = (): UsageState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners = [...this.listeners, listener]
    return () => {
      this.listeners = this.listeners.filter((candidate) => candidate !== listener)
    }
  }

  /** When the last poll started, so a page coming back into view knows whether one is due. */
  get lastLoad(): number {
    return this.lastLoadMs
  }

  /** A method rather than a getter: it changes across awaits, which narrowing would not see. */
  isDisposed(): boolean {
    return this.lifetime.signal.aborted
  }

  /** Stop every request and notification; the store is not used again. */
  dispose(): void {
    this.lifetime.abort()
    this.listeners = []
  }

  private publish(changes: Partial<UsageState>): void {
    this.state = { ...this.state, ...changes }
    for (const listener of this.listeners) listener()
  }

  private signal(ms: number, ...more: AbortSignal[]): AbortSignal {
    const timeout = this.deps.timeout ?? ((after: number) => AbortSignal.timeout(after))
    return AbortSignal.any([this.lifetime.signal, ...more, timeout(ms)])
  }

  private current(provider: string): UsageSnapshot | undefined {
    return this.state.providers.find((snapshot) => snapshot.provider === provider)
  }

  private bump(provider: ProviderId): void {
    this.revisions = { ...this.revisions, [provider]: this.revisions[provider] + 1 }
  }

  /** Forget a provider's manual probe; its reply, if any still comes, is ignored. */
  private cancelProbe(provider: ProviderId, statuses: EgressRefreshes): EgressRefreshes {
    this.bump(provider)
    this.probes.get(provider)?.abort()
    this.probes = new Map([...this.probes].filter(([key]) => key !== provider))
    const { [provider]: _dropped, ...rest } = statuses
    return rest
  }

  private get savingSettings(): boolean {
    return Boolean(this.state.savingRule || this.state.savingAutoDetect)
  }

  /** Poll the enabled providers; also the card's retry. */
  load = async (): Promise<void> => {
    if (this.isDisposed()) return
    const seq = ++this.loadSeq
    const enabled = PROVIDERS.filter((provider) => !this.state.disabled.includes(provider))
    // Nothing enabled: no usage request, so no credential is read on the Host.
    if (!enabled.length) return
    const started = this.revisions
    this.markRetrying()
    this.lastLoadMs = Date.now()
    const received = await fetchSnapshots(this.deps.fetch, enabled, this.signal(SNAPSHOT_TIMEOUT_MS))
    if (this.isDisposed() || seq !== this.loadSeq) return
    const providers = enabled.flatMap((provider) => this.merged(provider, started, received) ?? [])
    const changed =
      providers.length !== this.state.providers.length ||
      providers.some((snapshot, index) => snapshot !== this.state.providers[index])
    if (changed) this.publish({ providers })
  }

  /** A failed refresh shows as refreshing again while its retry runs. */
  private markRetrying(): void {
    const retrying = (snapshot: UsageSnapshot): boolean =>
      snapshot.status === 'refresh-failed' && !(isProvider(snapshot.provider) && this.probes.has(snapshot.provider))
    if (!this.state.providers.some(retrying)) return
    this.publish({
      providers: this.state.providers.map((snapshot) =>
        retrying(snapshot) ? { ...snapshot, status: 'refreshing' } : snapshot,
      ),
    })
  }

  private merged(
    provider: ProviderId,
    started: Readonly<Record<ProviderId, number>>,
    received: readonly unknown[] | undefined,
  ): UsageSnapshot | undefined {
    const current = this.current(provider)
    if (this.state.disabled.includes(provider)) return undefined
    if (this.revisions[provider] !== started[provider] || this.probes.has(provider)) return current
    const next = received?.find((entry): entry is UsageSnapshot => isUsageSnapshot(entry, provider))
    if (next) return next
    if (current?.status === 'refreshing') return { ...current, status: 'refresh-failed' }
    return received ? undefined : current
  }

  /** Probe one provider's website egress again, from the card's refresh icon. */
  refreshEgress = async (provider: string): Promise<void> => {
    if (!isProvider(provider) || !this.canProbe(provider)) return
    const attempt = new AbortController()
    this.probes = new Map(this.probes).set(provider, attempt)
    this.bump(provider)
    this.publish({ egressRefresh: { ...this.state.egressRefresh, [provider]: 'pending' } })
    const signal = this.signal(EGRESS_REFRESH_TIMEOUT_MS, attempt.signal)
    const result = await postEgressRefresh(this.deps.fetch, provider, signal)
    if (this.isDisposed() || this.probes.get(provider) !== attempt) return
    this.probes = new Map([...this.probes].filter(([key]) => key !== provider))
    // Ignore this provider's polls started before or during the probe, not the other provider's.
    this.bump(provider)
    const egressRefresh = { ...this.state.egressRefresh, [provider]: result ? 'ok' : 'error' }
    const next = result?.snapshot ?? this.current(provider)
    if (!result || !next) {
      this.publish({ egressRefresh })
      return
    }
    this.publish({ egressRefresh, providers: this.withProvider(provider, { ...next, egress: result.egress }) })
  }

  private canProbe(provider: ProviderId): boolean {
    const { disabled, savingAutoDetect, savingRule } = this.state
    if (this.isDisposed() || disabled.includes(provider) || savingAutoDetect === true) return false
    if (savingRule === provider || this.current(provider)?.status === 'refreshing') return false
    return !this.probes.has(provider)
  }

  private withProvider(provider: ProviderId, snapshot: UsageSnapshot): readonly UsageSnapshot[] {
    return PROVIDERS.flatMap((key) => (key === provider ? snapshot : (this.current(key) ?? [])))
  }

  /** Take saved settings in; providers whose rule or mode changed drop their quota and reload. */
  private applySettings({ rules, autoDetect }: UsageSettingsValue, settled: Partial<UsageState>): void {
    const previous = this.state.rules
    const affected = previous
      ? PROVIDERS.filter((provider) => autoDetect !== this.state.autoDetect || previous[provider] !== rules[provider])
      : []
    let egressRefresh = this.state.egressRefresh
    for (const provider of affected) egressRefresh = this.cancelProbe(provider, egressRefresh)
    // Keep a usable ring and its last observation, but not quota or a verdict from old settings.
    const providers = PROVIDERS.flatMap((provider) => {
      const current = this.current(provider)
      if (this.state.disabled.includes(provider) || !affected.includes(provider)) return current ?? []
      const egress: EgressObservation | undefined = current?.egress
      return { provider, status: 'refreshing', limits: [], lines: [], ...(egress ? { egress } : {}) }
    })
    this.publish({ rules, autoDetect, providers, egressRefresh, ...settled })
    if (affected.length) void this.load()
  }

  /** Read the settings when the settings page opens, not during background polling or startup. */
  loadRules = async (): Promise<void> => {
    if (this.isDisposed() || this.state.ruleLoad === 'loading' || this.savingSettings) return
    this.publish({ ruleLoad: 'loading' })
    const result = await requestSettings(this.deps.fetch, undefined, this.signal(SETTINGS_TIMEOUT_MS))
    if (this.isDisposed()) return
    if (result.ok) this.applySettings(result, { ruleLoad: 'ready' })
    else this.publish({ ruleLoad: 'error' })
  }

  saveRule = async (provider: string, expression: string): Promise<RuleSaveResult> => {
    if (!isProvider(provider)) return { ok: false, code: 'invalid-request' }
    if (expression.length > MAX_RULE_LENGTH) return { ok: false, code: 'too-long' }
    if (this.isDisposed() || this.state.ruleLoad !== 'ready' || this.savingSettings)
      return { ok: false, code: 'save-failed' }
    // Saves run one at a time: each reply carries all the settings.
    this.publish({ savingRule: provider })
    const result = await requestSettings(this.deps.fetch, { provider, expression }, this.signal(SETTINGS_TIMEOUT_MS))
    if (this.isDisposed()) return { ok: false, code: 'save-failed' }
    if (result.ok) this.applySettings(result, { savingRule: null })
    else this.publish({ savingRule: null })
    return result
  }

  setAutoDetect = async (autoDetect: boolean): Promise<void> => {
    if (
      autoDetect === this.state.autoDetect ||
      this.isDisposed() ||
      this.state.ruleLoad !== 'ready' ||
      this.savingSettings
    )
      return
    this.publish({ savingAutoDetect: true, autoDetectSaveFailed: false })
    const result = await requestSettings(this.deps.fetch, { autoDetect }, this.signal(SETTINGS_TIMEOUT_MS))
    if (this.isDisposed()) return
    if (result.ok) this.applySettings(result, { savingAutoDetect: false })
    else this.publish({ savingAutoDetect: false, autoDetectSaveFailed: true })
  }

  /** A key that cannot be made means nothing was sent, so nothing was spent. */
  private postReset(creditId: string): Promise<ResetResult> {
    let idempotencyKey: string
    try {
      idempotencyKey = this.deps.newKey()
    } catch (_error: unknown) {
      return Promise.resolve({ ok: false, code: 'unknown' })
    }
    return postReset(this.deps.fetch, { creditId, idempotencyKey }, this.signal(RESET_TIMEOUT_MS))
  }

  /**
   * Spend one confirmed Codex reset, then read the quota again whatever happened.
   * @returns the outcome, or null for an egress refusal that newer settings made moot.
   */
  resetCodex = async (creditId: string): Promise<ResetResult | null> => {
    if (this.isDisposed() || this.state.disabled.includes('codex')) return { ok: false, code: 'unknown' }
    const revision = this.revisions.codex
    const result = await this.postReset(creditId)
    if (this.isDisposed() || this.revisions.codex !== revision) return isEgressBlock(result.code) ? null : result
    if (!result.ok && isEgressBlock(result.code)) {
      // The refusal has a reason but no new observation: do not pair it with stale values.
      const blocked = { provider: 'codex', status: 'blocked', detail: result.code, limits: [], lines: [] }
      this.publish({ providers: this.state.providers.map((p) => (p.provider === 'codex' ? blocked : p)) })
    }
    void this.load()
    return result
  }

  /** Switch providers off (or back on), from this page or another window's storage event. */
  applyDisabled = (next: readonly ProviderId[]): void => {
    if (next.join() === this.state.disabled.join()) return
    let egressRefresh = this.state.egressRefresh
    for (const provider of PROVIDERS) {
      if (next.includes(provider) !== this.state.disabled.includes(provider))
        egressRefresh = this.cancelProbe(provider, egressRefresh)
    }
    const providers = this.state.providers.filter(
      (snapshot) => !next.some((provider) => provider === snapshot.provider),
    )
    this.publish({ disabled: next, egressRefresh, providers })
    void this.load()
  }

  setEnabled = (provider: string, on: boolean): void => {
    if (!isProvider(provider) || this.isDisposed()) return
    const next = PROVIDERS.filter((key) => (key === provider ? !on : this.state.disabled.includes(key)))
    try {
      this.deps.storage.setItem(DISABLED_STORAGE_KEY, JSON.stringify(next))
    } catch (_error: unknown) {
      // Storage full or blocked: the switch stays where it was, and the page says so.
      this.publish({ saveFailed: true })
      return
    }
    if (this.state.saveFailed) this.publish({ saveFailed: false })
    this.applyDisabled(next)
  }
}
