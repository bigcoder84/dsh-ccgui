/**
 * What the rings and the card show for a snapshot, as plain functions: which windows get a
 * ring and in what color, when a ring is hidden or warns, which Codex reset to offer, and
 * where the card goes. Ring presentation is ported from Synara (MIT, Copyright (c) 2026 T3
 * Tools Inc.): apps/web/src/components/AppRailUsage.tsx and AppRailUsage.logic.ts.
 * @module dsh-ccgui/client/usage/usage-model
 */

import { PROVIDERS } from './usage-types.ts'
import type {
  EgressObservation,
  ProviderId,
  ResetCredit,
  ResetCredits,
  UsageLimit,
  UsageSnapshot,
} from './usage-types.ts'
import { hasText } from './usage-text.ts'
import type { Translate } from './usage-text.ts'

export type Tone = 'healthy' | 'fair' | 'low' | 'critical'

export const TONES: Readonly<Record<Tone, string>> = {
  healthy: '#10b981',
  fair: '#eab308',
  low: '#f97316',
  critical: '#ef4444',
}
export const PACE_TONES = { ahead: '#10b981', 'on-track': '#eab308', behind: '#ef4444' } as const
const NAMES: Readonly<Record<string, string>> = { claude: 'Claude', codex: 'Codex' }

/** A click (or held Enter) landing this soon after a confirmation step opens is ignored. */
const CONFIRM_ARM_MS = 600
/** Using a reset while this much of the tightest window is left wastes quota. */
const WASTEFUL_RESET_PERCENT = 10
const CARD = { margin: 8, width: 280, minHeight: 180, wideGap: 6 } as const
const CLAUDE_FAILURES = new Set([
  'claude-credential-expired',
  'claude-http-401',
  'claude-http-403',
  'claude-unreachable',
  'claude-request-failed',
])

export const nameOf = (provider: string): string => NAMES[provider] ?? provider

export const remainingOf = (limit: UsageLimit): number | undefined =>
  typeof limit.usedPercent === 'number' ? Math.max(0, Math.min(100, 100 - limit.usedPercent)) : undefined

export function tone(remaining: number): Tone {
  if (remaining <= 10) return 'critical'
  if (remaining <= 25) return 'low'
  if (remaining <= 50) return 'fair'
  return 'healthy'
}

/** Rings outermost first: weekly then 5h; otherwise the most constrained window. */
export function ringRows(limits: readonly UsageLimit[]): readonly UsageLimit[] {
  const usable = limits.flatMap((limit) => {
    const remaining = remainingOf(limit)
    return remaining === undefined ? [] : [{ limit, remaining }]
  })
  const picked = ['Weekly', '5h'].flatMap((window) => usable.find((entry) => entry.limit.window === window) ?? [])
  if (picked.length) return picked.map((entry) => entry.limit)
  const worst = [...usable].sort((a, b) => a.remaining - b.remaining)[0]
  return worst ? [worst.limit] : []
}

/** Signed-out or unsupported providers take no rail space; failures keep a dimmed ring. */
export const isVisible = (snapshot: UsageSnapshot | undefined): boolean =>
  snapshot !== undefined && snapshot.status !== 'unsupported' && snapshot.detail !== 'no-credentials'

export const isEgressBlock = (code: string | undefined): boolean =>
  code === 'egress-mismatch' || code === 'egress-unverified'

export function blockedReason(snapshot: UsageSnapshot): string | null {
  if (snapshot.status !== 'blocked') return null
  return snapshot.detail !== undefined && isEgressBlock(snapshot.detail) ? snapshot.detail : 'egress-unverified'
}

export const refreshStatus = (snapshot: UsageSnapshot): string | null =>
  snapshot.status === 'refreshing' || snapshot.status === 'refresh-failed' ? snapshot.status : null

/** Quota the rings and card may show; blocked, refreshing and paused snapshots have none. */
export const visibleQuota = (snapshot: UsageSnapshot): UsageSnapshot | null =>
  blockedReason(snapshot) || refreshStatus(snapshot) || snapshot.status === 'manual' ? null : snapshot

/** Why a Claude check failed, as a text key; one generic key covers details old Hosts send. */
export function claudeFailureNote({ provider, status, detail }: UsageSnapshot): string | null {
  if (provider !== 'claude' || (status !== 'needs-auth' && status !== 'error')) return null
  if (detail === 'no-credentials' || detail === 'rate-limited') return null
  return detail !== undefined && CLAUDE_FAILURES.has(detail) ? detail : 'claude-request-failed'
}

export function windowName(window: string, translate: Translate): string {
  if (window === '5h' || window === 'Weekly' || window === 'Monthly') return translate(window)
  return /^\d+[dh]$/.test(window) ? translate('other', { window }) : translate('modelWeekly', { model: window })
}

/** The most constrained window decides how wasteful a reset would be. */
export function minRemaining(limits: readonly UsageLimit[]): number | undefined {
  const values = limits.flatMap((limit) => remainingOf(limit) ?? [])
  return values.length ? Math.min(...values) : undefined
}

const expiryOf = (credit: ResetCredit): number => Date.parse(credit.expiresAt ?? '') || Infinity

/** Available, unexpired credits, the one expiring first at the front. */
export function usableCredits(resetCredits: ResetCredits | undefined, nowMs: number): readonly ResetCredit[] {
  return (resetCredits?.credits ?? [])
    .filter(
      (credit) =>
        credit.status === 'available' && !(credit.expiresAt !== undefined && Date.parse(credit.expiresAt) <= nowMs),
    )
    .sort((a, b) => expiryOf(a) - expiryOf(b))
}

/** Using a reset while 10% or more is left wastes quota, so it takes one more confirmation. */
export const confirmationsFor = (remaining: number | undefined): number =>
  remaining === undefined || remaining >= WASTEFUL_RESET_PERCENT ? 2 : 1

/** The ring's dot: a reset is available and some window is at 90% or more. */
export const resetWorthUsing = (snapshot: UsageSnapshot, nowMs: number): boolean =>
  usableCredits(snapshot.resetCredits, nowMs).length > 0 &&
  (minRemaining(snapshot.limits) ?? 100) < WASTEFUL_RESET_PERCENT

/** Whether a confirmation step has been open long enough to accept a click. */
export const armed = (step: { readonly at: number }, nowMs: number): boolean => nowMs - step.at >= CONFIRM_ARM_MS

export interface RingPresentation {
  readonly blocked: string | null
  readonly warning: boolean
  readonly rows: readonly UsageLimit[]
  readonly summary: string
  readonly dot: boolean
}

function quietSummary(snapshot: UsageSnapshot, translate: Translate): string {
  const refresh = refreshStatus(snapshot)
  if (refresh) return translate(refresh)
  if (snapshot.status === 'manual') return translate('manualQuota')
  return translate(snapshot.detail !== undefined && hasText(snapshot.detail) ? snapshot.detail : 'noData')
}

/**
 * @param snapshot - one provider's snapshot.
 * @param translate - the texts.
 * @param nowMs - the moment, for which credits are still usable.
 * @returns what its ring shows and announces.
 */
export function ringPresentation(snapshot: UsageSnapshot, translate: Translate, nowMs: number): RingPresentation {
  const blocked = blockedReason(snapshot)
  const failure = claudeFailureNote(snapshot)
  const quota = visibleQuota(snapshot)
  const rows = quota && !failure ? ringRows(quota.limits) : []
  const listed = rows
    .map(
      (row) =>
        `${windowName(row.window, translate)} ${translate('remaining', { percent: Math.round(remainingOf(row) ?? 0) })}`,
    )
    .join(', ')
  let summary: string
  if (blocked) summary = `${translate(blocked)} · ${translate('egressPaused')}`
  else if (failure) summary = translate('usageCheckFailed')
  else summary = listed || quietSummary(snapshot, translate)
  return {
    blocked,
    warning: Boolean(blocked || failure),
    rows,
    summary,
    dot: Boolean(quota && resetWorthUsing(quota, nowMs)),
  }
}

/** A region's name and flag, drawn from the two letters themselves rather than any lookup service. */
export function egressRegion(
  country: string | undefined,
  locale: string,
): { readonly name: string; readonly flag: string } | null {
  if (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country) || country === 'ZZ') return null
  try {
    const name = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' }).of(country)
    if (name) {
      const flag = String.fromCodePoint(...Array.from(country, (letter) => letter.charCodeAt(0) - 65 + 0x1f1e6))
      return { name, flag }
    }
  } catch (_error: unknown) {
    // A locale or region the runtime cannot name gets no flag, rather than a wrong one.
  }
  return null
}

/** The text key telling how the last manual IP refresh went, or null for nothing to say. */
export function egressFeedback(egress: EgressObservation, status?: string): string | null {
  if (status === 'pending') return 'egressRefreshing'
  if (status === 'error') return 'egressRefreshFailed'
  if (Number.isFinite(Date.parse(egress.checkedAt ?? '')) && !egress.ip) return 'egressRefreshUnknown'
  return status === 'ok' ? 'egressRefreshed' : null
}

export interface CardAnchor {
  readonly right: number
  readonly top: number
  readonly bottom: number
}

/**
 * Beside the ring in the narrow rail, above it in the wide sidebar; always inside the viewport.
 * @param anchor - the ring's box.
 * @param wide - whether the sidebar is expanded.
 * @param viewportWidth - the window's width.
 * @param viewportHeight - the window's height.
 * @returns the card's fixed position and size.
 */
export function cardPosition(
  anchor: CardAnchor,
  wide: boolean,
  viewportWidth: number,
  viewportHeight: number,
): { readonly width: number; readonly left: number; readonly bottom: number; readonly maxHeight: number } {
  const { margin } = CARD
  const width = Math.max(0, Math.min(CARD.width, viewportWidth - 2 * margin))
  const usableHeight = Math.max(0, viewportHeight - 2 * margin)
  const preferredLeft = wide ? anchor.right - width : anchor.right + margin
  const preferredBottom = wide ? viewportHeight - anchor.top + CARD.wideGap : viewportHeight - anchor.bottom
  const left = Math.max(margin, Math.min(viewportWidth - width - margin, preferredLeft))
  // At high zoom or near the top edge, overlap the anchor before squeezing the card out.
  const bottom = Math.max(
    margin,
    Math.min(viewportHeight - margin - Math.min(CARD.minHeight, usableHeight), preferredBottom),
  )
  return { width, left, bottom, maxHeight: Math.max(0, viewportHeight - bottom - margin) }
}

/** Stored disabled list → known providers only, in a stable order. */
export function parseDisabled(raw: string | null | undefined): readonly ProviderId[] {
  let list: unknown = []
  try {
    list = JSON.parse(raw ?? '[]')
  } catch (_error: unknown) {
    // A corrupt value turns everything on, which is the default.
  }
  return Array.isArray(list) ? PROVIDERS.filter((provider) => list.includes(provider)) : []
}
