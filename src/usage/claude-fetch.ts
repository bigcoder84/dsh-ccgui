/**
 * One Claude quota fetch over the credentials found: at most one CLI nudge, shared by the
 * near-expiry and HTTP auth failure paths, and the most informative failure across stores.
 * Ported from Synara (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * apps/server/src/providerUsage/providers/claude.ts.
 * @module dsh-ccgui/usage/claude-fetch
 */

import { credentialFingerprint } from './credentials.ts'
import { EgressBlockedError } from './egress-gate.ts'
import { isAuthFailure, isRateLimited, parseRetryAfterMs } from './http.ts'
import type { JsonReply, RateLimitResilience } from './http.ts'
import { asRecord, buildSnapshot } from './parse-values.ts'
import { parseClaudeUsage } from './parse.ts'
import type { BeforeQuery, SnapshotStatus, UsageSnapshot } from './usage-types.ts'

const REFRESH_BUFFER_MS = 5 * 60 * 1000
const PROFILE_SCOPE = 'user:profile'
const TRANSPORT_ERROR_CODES: ReadonlySet<unknown> = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
])

/** Where a credential was read, so a re-read after a nudge can pick the same store's update. */
export type ClaudeSource = { readonly kind: 'file'; readonly path: string } | { readonly kind: 'keychain' }

export interface ClaudeCreds {
  readonly accessToken: string
  readonly source: ClaudeSource
  readonly refreshToken: string | undefined
  readonly expiresAtMs: number | undefined
  readonly planName: string | undefined
  readonly scopes: readonly string[]
}

/** What a fetch borrows from its fetcher. */
export interface ClaudeTools {
  readonly resilience: RateLimitResilience
  request(token: string): Promise<JsonReply>
  candidates(): Promise<readonly ClaudeCreds[]>
  /** Resolves true when the CLI ran, so the stores may have changed. */
  nudge(): Promise<boolean>
}

const pathOf = (source: ClaudeSource): string | undefined => (source.kind === 'file' ? source.path : undefined)
const sameSource = (a: ClaudeSource, b: ClaudeSource): boolean => a.kind === b.kind && pathOf(a) === pathOf(b)
const hasProfileScope = (creds: ClaudeCreds): boolean =>
  creds.scopes.length === 0 || creds.scopes.includes(PROFILE_SCOPE)
const fingerprint = (creds: ClaudeCreds): string => credentialFingerprint(creds.refreshToken ?? creds.accessToken)

function isTransportFailure(error: unknown): boolean {
  const record = asRecord(error)
  if (record?.name === 'TimeoutError' || record?.name === 'AbortError') return true
  return TRANSPORT_ERROR_CODES.has(asRecord(record?.cause)?.code ?? record?.code)
}

export class ClaudeFetch {
  private nudged: readonly ClaudeCreds[] | null = null
  private queryFailure: UsageSnapshot | undefined
  private unsupported: UsageSnapshot | undefined
  private expired = false

  constructor(
    private readonly tools: ClaudeTools,
    private readonly nowMs: number,
    private readonly beforeQuery: BeforeQuery | undefined,
  ) {}

  async run(found: readonly ClaudeCreds[]): Promise<UsageSnapshot> {
    for (const original of found) {
      const snapshot = await this.tryCredential(original)
      if (snapshot) return snapshot
    }
    // A failed request is more informative than an unqueried credential from another store.
    const fallback = this.expired ? this.failure('needs-auth', 'claude-credential-expired') : this.unsupported
    return this.queryFailure ?? fallback ?? this.failure('error', 'claude-request-failed')
  }

  private failure(status: SnapshotStatus, detail: string): UsageSnapshot {
    return buildSnapshot({ provider: 'claude', nowMs: this.nowMs, status, detail })
  }

  /** The store's credentials after one nudge, or null when the CLI did not run. */
  private async nudgeOnce(): Promise<readonly ClaudeCreds[] | null> {
    this.nudged ??= (await this.tools.nudge()) ? await this.tools.candidates() : null
    return this.nudged
  }

  private async updated(original: ClaudeCreds): Promise<ClaudeCreds | undefined> {
    return (await this.nudgeOnce())?.find((entry) => sameSource(entry.source, original.source))
  }

  /** A credential near expiry is refreshed by the CLI first; undefined when it stays expired. */
  private async fresh(original: ClaudeCreds): Promise<ClaudeCreds | undefined> {
    if (original.expiresAtMs === undefined || original.expiresAtMs > this.nowMs + REFRESH_BUFFER_MS) return original
    const creds = (await this.updated(original)) ?? original
    return creds.expiresAtMs !== undefined && creds.expiresAtMs <= this.nowMs ? undefined : creds
  }

  private async tryCredential(original: ClaudeCreds): Promise<UsageSnapshot | undefined> {
    if (!hasProfileScope(original)) {
      this.unsupported = buildSnapshot({
        provider: 'claude',
        nowMs: this.nowMs,
        status: 'unsupported',
        detail: 'missing-scope',
        planName: original.planName,
      })
      return undefined
    }
    const creds = await this.fresh(original)
    if (creds === undefined) {
      this.expired = true
      return undefined
    }
    const cooled = this.tools.resilience.serveDuringCooldown(fingerprint(creds), this.nowMs)
    if (cooled) return cooled
    try {
      return await this.query(creds, original)
    } catch (error: unknown) {
      if (error instanceof EgressBlockedError) throw error
      this.queryFailure ??= this.failure(
        'error',
        isTransportFailure(error) ? 'claude-unreachable' : 'claude-request-failed',
      )
      return undefined
    }
  }

  private async query(first: ClaudeCreds, original: ClaudeCreds): Promise<UsageSnapshot | undefined> {
    let creds = first
    await this.beforeQuery?.()
    let result = await this.tools.request(creds.accessToken)
    if (isAuthFailure(result.status)) {
      // Retry only with a different token from the same store: the same one would fail again.
      const updated = await this.updated(original)
      if (updated && updated.accessToken !== creds.accessToken) {
        creds = updated
        await this.beforeQuery?.()
        result = await this.tools.request(creds.accessToken)
      }
    }
    const { resilience } = this.tools
    if (isRateLimited(result.status)) {
      return resilience.enterCooldown(fingerprint(creds), this.nowMs, parseRetryAfterMs(result.headers, this.nowMs))
    }
    if (!result.ok) {
      const detail = isAuthFailure(result.status) ? `claude-http-${result.status}` : 'claude-request-failed'
      this.queryFailure ??= this.failure('error', detail)
      return undefined
    }
    const snapshot = parseClaudeUsage({ json: result.json, nowMs: this.nowMs, planName: creds.planName })
    resilience.rememberLastGood(fingerprint(creds), snapshot, this.nowMs)
    return snapshot
  }
}
