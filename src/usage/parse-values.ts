/**
 * Value coercion and snapshot building shared by the response parsers. Ported from Synara
 * (MIT, Copyright (c) 2026 T3 Tools Inc.): apps/server/src/providerUsage/parse.ts.
 * @module dsh-ccgui/usage/parse-values
 */

import type { SnapshotStatus, UsageLimit, UsageLine, UsageSnapshot } from './usage-types.ts'

export const SESSION_WINDOW_MINS = 5 * 60
export const WEEKLY_WINDOW_MINS = 7 * 24 * 60
// Codex credits are sold at $40 per 1,000, so the dollar figure is only a list-price estimate.
const CREDIT_LIST_PRICE_USD = 0.04
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const creditCount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export type JsonRecord = Readonly<Record<string, unknown>>

export const asRecord = (value: unknown): JsonRecord | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonRecord) : null

export const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined

export function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

const clampPercent = (value: number | undefined): number | undefined =>
  value === undefined ? undefined : Math.min(100, Math.max(0, value))

export const titleCase = (value: string): string =>
  value.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())

export const formatUsd = (value: number): string => usd.format(value)

export function isoFromString(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

export function isoFromUnixSeconds(value: unknown): string | undefined {
  const seconds = asFiniteNumber(value)
  return seconds !== undefined && seconds > 0 ? new Date(seconds * 1000).toISOString() : undefined
}

interface SnapshotFields {
  readonly provider: string
  readonly nowMs: number
  readonly status: SnapshotStatus
  readonly limits?: readonly UsageLimit[]
  readonly lines?: readonly UsageLine[]
  readonly planName?: string | undefined
  readonly detail?: string | undefined
}

export function buildSnapshot({
  provider,
  nowMs,
  status,
  limits = [],
  lines = [],
  planName,
  detail,
}: SnapshotFields): UsageSnapshot {
  return {
    provider,
    status,
    fetchedAt: new Date(nowMs).toISOString(),
    limits,
    lines,
    ...(planName ? { planName } : {}),
    ...(detail ? { detail } : {}),
  }
}

/** A window with neither a percentage nor a reset time says nothing, so it is left out. */
export function limitEntry(
  window: string,
  percent: number | undefined,
  resetsAt: string | undefined,
  windowDurationMins: number,
): UsageLimit | null {
  const usedPercent = clampPercent(percent)
  if (usedPercent === undefined && !resetsAt) return null
  return {
    window,
    windowDurationMins,
    ...(usedPercent !== undefined ? { usedPercent } : {}),
    ...(resetsAt ? { resetsAt } : {}),
  }
}

/** Codex reports window lengths; some plans put the weekly window in `primary_window`. */
export function windowLabel(mins: number): string {
  if (mins === SESSION_WINDOW_MINS) return '5h'
  if (mins === WEEKLY_WINDOW_MINS) return 'Weekly'
  if (mins >= 28 * 1440 && mins <= 31 * 1440) return 'Monthly'
  return mins % 1440 === 0 ? `${mins / 1440}d` : `${Math.max(1, Math.round(mins / 60))}h`
}

/** A Codex credits balance worth showing: some credits, or an account that has credits at all. */
export function creditsLine(balance: number | undefined, hasCredits: unknown): UsageLine | null {
  if (balance === undefined || (hasCredits === false && balance <= 0)) return null
  return { label: 'credits', value: `${creditCount.format(balance)} (≈ ${formatUsd(balance * CREDIT_LIST_PRICE_USD)})` }
}

/** Keep the first window of each label: a later duplicate cannot be told apart in the ring. */
export function withWindow(limits: readonly UsageLimit[], entry: UsageLimit | null): readonly UsageLimit[] {
  return entry && !limits.some((existing) => existing.window === entry.window) ? [...limits, entry] : limits
}
