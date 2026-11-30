/**
 * The quota rings' calls to the Node half, each checking the reply's shape before handing it
 * on. A failed call never throws: it comes back as "no answer", and the caller decides what
 * the last known values mean then.
 * @module dsh-ccgui/client/usage/usage-api
 */

import { USAGE_OPERATIONS, USAGE_ROUTE_PREFIX } from '../../constants.ts'
import { egressRefreshOf, providersOf, replyCode, resetResultOf, settingsOf } from './usage-types.ts'
import type { EgressObservation, ProviderId, ResetResult, UsageSettingsValue, UsageSnapshot } from './usage-types.ts'

/** `window.fetch`, wrapped so it keeps its receiver. */
export type UsageFetch = (input: string, init: RequestInit) => Promise<Response>

/** What a settings read or save came to; `code` names why a save did not go through. */
export type SettingsResult =
  ({ readonly ok: true } & UsageSettingsValue) | { readonly ok: false; readonly code: string }

/** The settings codes the page has a message for; anything else cannot confirm a save. */
const RULE_SAVE_CODES = ['too-long', 'invalid-rule', 'invalid-request', 'save-failed', 'save-unconfirmed'] as const

const SAVE_UNCONFIRMED = 'save-unconfirmed'
const JSON_HEADERS = { 'content-type': 'application/json' }

const usageUrl = (operation: string): string => `${USAGE_ROUTE_PREFIX}/${operation}`

/**
 * @param fetchFn - the fetch to use.
 * @param enabled - the providers to ask for; others' credentials are never read.
 * @param signal - ends the request.
 * @returns the reply's entries, or undefined when there was no usable reply.
 */
export async function fetchSnapshots(
  fetchFn: UsageFetch,
  enabled: readonly ProviderId[],
  signal: AbortSignal,
): Promise<readonly unknown[] | undefined> {
  try {
    const url = `${usageUrl(USAGE_OPERATIONS.snapshot)}?providers=${enabled.join(',')}`
    const reply = await fetchFn(url, { credentials: 'same-origin', cache: 'no-store', signal })
    return providersOf(reply.ok ? await reply.json() : null)
  } catch (_error: unknown) {
    // Offline or a lost reply: the rings keep what they show until the next poll.
    return undefined
  }
}

/**
 * @param fetchFn - the fetch to use.
 * @param provider - whose website egress to probe again.
 * @param signal - ends the request.
 * @returns the new observation and, when a rule guards the provider, its new quota.
 */
export async function postEgressRefresh(
  fetchFn: UsageFetch,
  provider: ProviderId,
  signal: AbortSignal,
): Promise<{ readonly egress: EgressObservation; readonly snapshot?: UsageSnapshot } | undefined> {
  try {
    const reply = await fetchFn(usageUrl(USAGE_OPERATIONS.egressRefresh), {
      method: 'POST',
      credentials: 'same-origin',
      headers: JSON_HEADERS,
      body: JSON.stringify({ provider }),
      signal,
    })
    const result = egressRefreshOf(reply.ok ? await reply.json() : null, provider)
    return signal.aborted ? undefined : result
  } catch (_error: unknown) {
    // The last observation stays visible, and the card can retry.
    return undefined
  }
}

/**
 * Read the settings, or save one rule or the auto-detect switch; every reply carries them all.
 * @param fetchFn - the fetch to use.
 * @param input - what to save, or undefined to read.
 * @param signal - ends the request.
 * @returns the saved settings, or why they could not be confirmed.
 */
export async function requestSettings(
  fetchFn: UsageFetch,
  input: object | undefined,
  signal: AbortSignal,
): Promise<SettingsResult> {
  const post = input && { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(input) }
  try {
    const reply = await fetchFn(usageUrl(USAGE_OPERATIONS.egressRules), {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
      ...post,
    })
    const body: unknown = await reply.json()
    if (!signal.aborted) {
      const settings = reply.ok ? settingsOf(body) : undefined
      if (settings) return { ok: true, ...settings }
      const code = replyCode(body)
      if (code !== undefined && (RULE_SAVE_CODES as readonly string[]).includes(code)) return { ok: false, code }
    }
  } catch (_error: unknown) {
    // A lost response cannot confirm that the setting was saved.
  }
  return { ok: false, code: SAVE_UNCONFIRMED }
}

/**
 * POST one confirmed reset; the Host re-checks the account and credit before spending.
 * @param fetchFn - the fetch to use.
 * @param body - the credit and a fresh idempotency key.
 * @param signal - ends the request.
 * @returns the Host's answer; a lost reply is `unknown`, since the reset may have been spent.
 */
export async function postReset(
  fetchFn: UsageFetch,
  body: { readonly creditId: string; readonly idempotencyKey: string },
  signal: AbortSignal,
): Promise<ResetResult> {
  try {
    const reply = await fetchFn(usageUrl(USAGE_OPERATIONS.codexReset), {
      method: 'POST',
      credentials: 'same-origin',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
      signal,
    })
    const parsed: unknown = await reply.json().catch((_error: unknown) => null)
    return resetResultOf(parsed) ?? { ok: false, code: 'unknown' }
  } catch (_error: unknown) {
    // A lost reply: the reset may or may not have been spent.
    return { ok: false, code: 'unknown' }
  }
}
