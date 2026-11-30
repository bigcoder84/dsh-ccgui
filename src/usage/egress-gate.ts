/**
 * The egress guard: before a quota request leaves the Host, probe the provider's website and
 * check the observation against that provider's saved rule. A check belongs to one refresh or
 * reset, never to the cached quota, so an old observation never authorizes a new request.
 * @module dsh-ccgui/usage/egress-gate
 */

import { compileEgressRule, normalizeCountry, normalizeIp } from './egress-rule.ts'
import { egressHost, probeEgress } from './egress-probe.ts'
import type { ProbeResult } from './egress-probe.ts'
import type { Egress } from './usage-types.ts'

// The first attempt can use this refresh's preflight, unless credential or CLI setup was slow.
const FIRST_ATTEMPT_MAX_AGE_MS = 5_000

/** Why a request was stopped before it left the Host. */
export class EgressBlockedError extends Error {
  override name = 'EgressBlockedError'

  constructor(readonly code: string) {
    super(code)
  }
}

/** One refresh's or reset's check. */
export interface EgressCheck {
  /** The latest observation of this check, if it probed. */
  readonly egress: Egress | undefined
  /** Probe now and return the observation, without checking any rule. */
  observe(): Promise<Egress>
  /** Probe (when allowed) and check the rule, before any credential is read. */
  start(): Promise<void>
  /** Check right before a request leaves; probes again unless the start's probe is still fresh. */
  beforeQuery(): Promise<void>
}

interface EgressCheckOptions {
  /** Whether this check may probe; without a probe, a rule cannot be satisfied. */
  readonly probeAllowed?: () => boolean
}

export interface EgressGate {
  (provider: string, options?: EgressCheckOptions): EgressCheck
  /** Whether a provider has a rule; an invalid saved rule counts, so it cannot turn the guard off. */
  hasRule(provider: string): boolean
}

export interface EgressGateOptions {
  readonly probe?: (provider: string) => Promise<ProbeResult | undefined>
  readonly getRule: (provider: string) => unknown
  readonly now?: () => number
}

class Check implements EgressCheck {
  private observed: Egress | undefined
  private checkedMs = 0
  private first = true

  constructor(
    private readonly provider: string,
    private readonly options: Required<EgressGateOptions>,
    private readonly probeAllowed: () => boolean,
  ) {}

  get egress(): Egress | undefined {
    return this.observed
  }

  async observe(): Promise<Egress> {
    let result: ProbeResult | undefined
    try {
      result = await this.options.probe(this.provider)
    } catch (_error: unknown) {
      // A failing probe is unknown, not a match.
    }
    const ip = normalizeIp(result?.ip)
    const country = ip ? normalizeCountry(result?.country) : undefined
    this.checkedMs = this.options.now()
    this.observed = {
      host: egressHost(this.provider) ?? '',
      checkedAt: new Date(this.checkedMs).toISOString(),
      ...(ip ? { ip } : {}),
      ...(country ? { country } : {}),
    }
    return this.observed
  }

  async start(): Promise<void> {
    if (this.probeAllowed()) await this.observe()
    this.verify()
  }

  async beforeQuery(): Promise<void> {
    if (this.probeAllowed() && (!this.first || this.stale())) await this.observe()
    this.first = false
    this.verify()
  }

  private stale(): boolean {
    return !this.observed || this.options.now() - this.checkedMs >= FIRST_ATTEMPT_MAX_AGE_MS
  }

  private verify(): void {
    let rule
    try {
      rule = compileEgressRule(this.options.getRule(this.provider))
    } catch (_error: unknown) {
      throw new EgressBlockedError('egress-unverified')
    }
    if (!rule) return
    const result = rule(this.observed ?? {})
    if (result !== true) throw new EgressBlockedError(result === false ? 'egress-mismatch' : 'egress-unverified')
  }
}

/** Build the gate; every call opens a fresh check for one provider. */
export function createEgressGate({ probe = probeEgress, getRule, now = Date.now }: EgressGateOptions): EgressGate {
  const options = { probe, getRule, now }
  const open = (provider: string, { probeAllowed = () => true }: EgressCheckOptions = {}): EgressCheck =>
    new Check(provider, options, probeAllowed)
  const hasRule = (provider: string): boolean => {
    try {
      return compileEgressRule(getRule(provider)) !== null
    } catch (_error: unknown) {
      // Invalid configuration must not turn the guard off.
      return true
    }
  }
  return Object.assign(open, { hasRule })
}
