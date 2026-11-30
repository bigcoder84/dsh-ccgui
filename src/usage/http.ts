/**
 * HTTP helpers and 429 resilience, ported from Synara (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * apps/server/src/providerUsage/{http.ts,rateLimitResilience.ts}.
 * @module dsh-ccgui/usage/http
 */

import type { FetchImpl, UsageSnapshot } from './usage-types.ts'

const REQUEST_TIMEOUT_MS = 15_000
const DEFAULT_COOLDOWN_MS = 5 * 60 * 1000
const MAX_COOLDOWN_MS = 60 * 60 * 1000
const MIN_COOLDOWN_MS = 60_000
// A last-good value older than this is too old to stand in for live numbers.
const LAST_GOOD_MAX_AGE_MS = 6 * 60 * 60 * 1000

export const isAuthFailure = (status: number): boolean => status === 401 || status === 403
export const isRateLimited = (status: number): boolean => status === 429

export interface JsonReply {
  readonly ok: boolean
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly json: unknown
}

/** Header names come lower-cased, as the Retry-After and Codex header lookups expect. */
function headersOf(headers: Headers): Record<string, string> {
  const entries: [string, string][] = []
  headers.forEach((value, key) => {
    entries.push([key, value])
  })
  return Object.fromEntries(entries)
}

/** GET JSON from an exact origin. Redirects are refused so a bearer token never leaves it. */
export async function fetchJson(
  url: string,
  headers: Readonly<Record<string, string>>,
  { fetchImpl = fetch, signal }: { fetchImpl?: FetchImpl; signal?: AbortSignal } = {},
): Promise<JsonReply> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const response = await fetchImpl(url, {
    method: 'GET',
    headers,
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  let json: unknown = null
  try {
    json = await response.json()
  } catch (_error: unknown) {
    // Non-JSON bodies only matter for status.
  }
  return { ok: response.ok, status: response.status, headers: headersOf(response.headers), json }
}

export function parseRetryAfterMs(
  headers: Readonly<Record<string, string>> | undefined,
  nowMs: number,
): number | undefined {
  const value = headers?.['retry-after']
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
  const at = Date.parse(value)
  return Number.isFinite(at) ? Math.max(0, at - nowMs) : undefined
}

export interface RateLimitResilience {
  serveDuringCooldown(key: string, nowMs: number): UsageSnapshot | null
  enterCooldown(key: string, nowMs: number, retryAfterMs: number | undefined): UsageSnapshot
  rememberLastGood(key: string, snapshot: UsageSnapshot, nowMs: number): void
}

/**
 * Remembers the last clean snapshot per account and keeps serving it (marked stale) while the
 * provider throttles us, backing off exponentially or by Retry-After.
 */
export function createRateLimitResilience(provider: string): RateLimitResilience {
  const lastGood = new Map<string, { snapshot: UsageSnapshot; atMs: number }>()
  const cooldown = new Map<string, { untilMs: number; backoffMs: number }>()

  const serve = (key: string, nowMs: number, until: number): UsageSnapshot => {
    const good = lastGood.get(key)
    const retryAt = new Date(until).toISOString()
    if (good && nowMs - good.atMs <= LAST_GOOD_MAX_AGE_MS) {
      return { ...good.snapshot, stale: true, detail: 'rate-limited', retryAt }
    }
    return {
      provider,
      status: 'error',
      fetchedAt: new Date(nowMs).toISOString(),
      limits: [],
      lines: [],
      detail: 'rate-limited',
      retryAt,
    }
  }

  return {
    serveDuringCooldown(key, nowMs) {
      const state = cooldown.get(key)
      return state && nowMs < state.untilMs ? serve(key, nowMs, state.untilMs) : null
    },
    enterCooldown(key, nowMs, retryAfterMs) {
      const previous = cooldown.get(key)
      const backoff = previous ? Math.min(previous.backoffMs * 2, MAX_COOLDOWN_MS) : DEFAULT_COOLDOWN_MS
      const waitMs = Math.min(Math.max(retryAfterMs ?? backoff, MIN_COOLDOWN_MS), MAX_COOLDOWN_MS)
      cooldown.set(key, { untilMs: nowMs + waitMs, backoffMs: backoff })
      return serve(key, nowMs, nowMs + waitMs)
    },
    rememberLastGood(key, snapshot, nowMs) {
      cooldown.delete(key)
      lastGood.set(key, { snapshot, atMs: nowMs })
    },
  }
}
