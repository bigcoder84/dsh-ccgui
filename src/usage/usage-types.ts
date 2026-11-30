/**
 * The shapes the quota rings' Node half passes around and sends to the browser. A snapshot
 * carries only percentages, reset times, display strings and the website egress observation,
 * never a credential or an account id.
 * @module dsh-ccgui/usage/usage-types
 */

/** What became of one provider's quota check. */
export type SnapshotStatus = 'ok' | 'error' | 'needs-auth' | 'unsupported' | 'blocked' | 'manual'

/** One quota window, e.g. the 5-hour or the weekly one. */
export interface UsageLimit {
  readonly window: string
  readonly windowDurationMins: number
  readonly usedPercent?: number
  readonly resetsAt?: string
}

/** A label (a dictionary key in the browser) and a preformatted value. */
export interface UsageLine {
  readonly label: string
  readonly value: string
}

export type ResetCreditStatus = 'available' | 'redeeming' | 'redeemed' | 'unknown'

/** One banked Codex reset; the id is an opaque handle for a confirmed redemption. */
export interface ResetCredit {
  readonly id: string
  readonly status: ResetCreditStatus
  readonly title?: string
  readonly description?: string
  readonly grantedAt?: string
  readonly expiresAt?: string
}

export interface ResetCredits {
  readonly availableCount: number
  readonly credits: readonly ResetCredit[]
}

/** What the provider's official website reported as this machine's public egress. */
export interface Egress {
  readonly host: string
  readonly checkedAt?: string
  readonly ip?: string
  readonly country?: string
}

/** One provider's quota as the browser sees it. */
export interface UsageSnapshot {
  readonly provider: string
  readonly status: SnapshotStatus
  /** Absent only on the placeholder shown while quota waits for a manual refresh. */
  readonly fetchedAt?: string
  readonly limits: readonly UsageLimit[]
  readonly lines: readonly UsageLine[]
  readonly planName?: string
  readonly detail?: string
  readonly stale?: boolean
  readonly retryAt?: string
  readonly resetCredits?: ResetCredits
  readonly egress?: Egress
  readonly quotaManual?: boolean
}

/** Runs right before a request leaves the Host; throws an EgressBlockedError to stop it. */
export type BeforeQuery = () => Promise<void>

/** Reads one provider's quota. */
export type UsageFetcher = (nowMs?: number, beforeQuery?: BeforeQuery) => Promise<UsageSnapshot>

/** The result of spending one banked Codex reset. */
export type ResetResult =
  { readonly ok: true; readonly outcome: string } | { readonly ok: false; readonly code: string }

export interface ResetInput {
  readonly creditId: string
  readonly idempotencyKey: string
}

/** The environment variables a child process may inherit. */
export type Env = Readonly<Record<string, string | undefined>>

/** A `fetch` the fetchers and probes can be handed in tests. */
export type FetchImpl = (url: string, init: RequestInit) => Promise<Response>
