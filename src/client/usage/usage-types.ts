/**
 * What the quota rings' browser half receives from the Node half (src/usage/), and the checks
 * that a reply has that shape before anything renders it. Snapshots carry percentages, reset
 * times and display strings only; credentials and account ids never reach the browser.
 * @module dsh-ccgui/client/usage/usage-types
 */

/** The providers whose quota is shown, in ring order. */
export const PROVIDERS = ['claude', 'codex'] as const

export type ProviderId = (typeof PROVIDERS)[number]

/** One quota window: '5h', 'Weekly', 'Monthly', '<n>d', '<n>h', or a model's weekly name. */
export interface UsageLimit {
  readonly window: string
  readonly windowDurationMins?: number
  readonly usedPercent?: number
  readonly resetsAt?: string
}

/** A labelled extra figure, such as Claude's extra usage or Codex's credits. */
interface UsageLine {
  readonly label: string
  readonly value: string
}

/** One banked Codex reset; the id is an opaque handle for a confirmed redemption. */
export interface ResetCredit {
  readonly id: string
  readonly status: string
  readonly title?: string
  readonly description?: string
  readonly grantedAt?: string
  readonly expiresAt?: string
}

export interface ResetCredits {
  readonly availableCount: number
  readonly credits: readonly ResetCredit[]
}

/** What the Host saw when it asked the provider's website for its own public IP. */
export interface EgressObservation {
  readonly host: string
  readonly checkedAt?: string
  readonly ip?: string
  readonly country?: string
}

/**
 * One provider's quota. Besides the Host's statuses (ok, error, needs-auth, unsupported,
 * blocked, manual) the browser marks a provider `refreshing` or `refresh-failed` while
 * quota under changed settings has not arrived yet.
 */
export interface UsageSnapshot {
  readonly provider: string
  readonly status: string
  readonly fetchedAt?: string
  readonly limits: readonly UsageLimit[]
  readonly lines: readonly UsageLine[]
  readonly planName?: string
  readonly detail?: string
  readonly stale?: boolean
  readonly retryAt?: string
  readonly resetCredits?: ResetCredits
  readonly egress?: EgressObservation
  readonly quotaManual?: boolean
}

/** The egress rules and the auto-detect switch, as the Host saved them. */
export interface UsageSettingsValue {
  readonly rules: Readonly<Record<ProviderId, string>>
  readonly autoDetect: boolean
}

/** What spending a Codex reset came to; `code` explains a refusal. */
export interface ResetResult {
  readonly ok: boolean
  readonly outcome?: string
  readonly code?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const isProvider = (value: unknown): value is ProviderId =>
  typeof value === 'string' && (PROVIDERS as readonly string[]).includes(value)

/**
 * @param value - one entry of a reply.
 * @param provider - the provider it must be for, or undefined for any.
 * @returns whether it can be rendered as that provider's snapshot.
 */
export function isUsageSnapshot(value: unknown, provider?: string): value is UsageSnapshot {
  return (
    isRecord(value) &&
    typeof value.provider === 'string' &&
    (provider === undefined || value.provider === provider) &&
    typeof value.status === 'string' &&
    Array.isArray(value.limits) &&
    Array.isArray(value.lines)
  )
}

/** A probe observation always names its host and when it was taken. */
function isEgressObservation(value: unknown): value is EgressObservation {
  return (
    isRecord(value) &&
    typeof value.host === 'string' &&
    typeof value.checkedAt === 'string' &&
    Number.isFinite(Date.parse(value.checkedAt))
  )
}

/**
 * @param value - a settings reply.
 * @returns the settings it carries, or undefined when it is not a successful reply.
 */
export function settingsOf(value: unknown): UsageSettingsValue | undefined {
  if (!isRecord(value) || value.ok !== true || typeof value.autoDetect !== 'boolean') return undefined
  const rules = value.rules
  if (!isRecord(rules) || typeof rules.claude !== 'string' || typeof rules.codex !== 'string') return undefined
  return { rules: { claude: rules.claude, codex: rules.codex }, autoDetect: value.autoDetect }
}

/** A reset reply only needs to say whether it worked; the rest is optional detail. */
export function resetResultOf(value: unknown): ResetResult | undefined {
  if (!isRecord(value) || typeof value.ok !== 'boolean') return undefined
  return {
    ok: value.ok,
    ...(typeof value.outcome === 'string' ? { outcome: value.outcome } : {}),
    ...(typeof value.code === 'string' ? { code: value.code } : {}),
  }
}

/** The error code of a refused request, when the reply has one. */
export const replyCode = (value: unknown): string | undefined =>
  isRecord(value) && value.ok === false && typeof value.code === 'string' ? value.code : undefined

/** The providers of a snapshot reply, or undefined when the reply has no list. */
export const providersOf = (value: unknown): readonly unknown[] | undefined =>
  isRecord(value) && Array.isArray(value.providers) ? value.providers : undefined

/** The egress and optional snapshot of a successful manual probe. */
export function egressRefreshOf(
  value: unknown,
  provider: ProviderId,
): { readonly egress: EgressObservation; readonly snapshot?: UsageSnapshot } | undefined {
  if (!isRecord(value) || value.ok !== true || !isEgressObservation(value.egress)) return undefined
  if (value.snapshot === undefined) return { egress: value.egress }
  return isUsageSnapshot(value.snapshot, provider) ? { egress: value.egress, snapshot: value.snapshot } : undefined
}
