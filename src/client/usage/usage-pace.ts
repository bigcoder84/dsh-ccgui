/**
 * Usage pace for one quota window, ported from Synara (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * apps/web/src/components/AppRailUsage.logic.ts. Where an even burn would leave the quota now
 * (the marker on the card's bar), and whether the current rate runs out before the reset.
 * @module dsh-ccgui/client/usage/usage-pace
 */

import type { Translate } from './usage-text.ts'

/** Projections need some elapsed window; earlier than 5% the rate is noise. */
const MIN_PROJECTION_ELAPSED_FRACTION = 0.05
/** Projected use at or under this share of the quota counts as comfortably ahead. */
const AHEAD_PROJECTED_PERCENT = 80
const MINUTE_MS = 60_000
const DAY_MINS = 1440

type PaceStatus = 'ahead' | 'on-track' | 'behind'

export interface Pace {
  readonly status: PaceStatus
  readonly expectedRemainingPercent: number
  readonly deltaPercent: number
  /** How long the current rate lasts, when that is before the reset. */
  readonly etaMs: number | null
  readonly limitReached: boolean
}

export interface PaceInput {
  readonly nowMs: number
  readonly remainingPercent: number
  readonly resetsAt?: string | undefined
  readonly windowDurationMins?: number | undefined
}

/**
 * @param ms - a duration.
 * @param translate - the texts for days, hours and minutes.
 * @returns the two largest units, at least one minute.
 */
export function formatDuration(ms: number, translate: Translate): string {
  const mins = Math.max(0, Math.round(ms / MINUTE_MS))
  const days = Math.floor(mins / DAY_MINS)
  const hours = Math.floor((mins % DAY_MINS) / 60)
  const minutes = mins % 60
  if (days) return translate('d', { n: days }) + (hours ? translate('h', { n: hours }) : '')
  if (hours) return translate('h', { n: hours }) + (minutes ? translate('m', { n: minutes }) : '')
  return translate('m', { n: Math.max(1, minutes) })
}

const clamp = (value: number): number => Math.min(100, Math.max(0, value))

function statusOf(used: number, projectedUsed: number): PaceStatus {
  if (used >= 100) return 'behind'
  if (used === 0 || projectedUsed <= AHEAD_PROJECTED_PERCENT) return 'ahead'
  return projectedUsed <= 100 ? 'on-track' : 'behind'
}

/**
 * @param input - the window's remaining share, reset time and length at a moment.
 * @returns the pace, or null when the window has no reset time or length, or is not running.
 */
export function derivePace({ nowMs, remainingPercent, resetsAt, windowDurationMins }: PaceInput): Pace | null {
  if (!resetsAt || windowDurationMins === undefined || !(windowDurationMins > 0)) return null
  const resetMs = Date.parse(resetsAt)
  const durationMs = windowDurationMins * MINUTE_MS
  if (!Number.isFinite(resetMs)) return null
  const elapsedMs = nowMs - (resetMs - durationMs)
  if (elapsedMs <= 0 || nowMs >= resetMs) return null
  const used = clamp(100 - remainingPercent)
  const fraction = Math.max(elapsedMs / durationMs, MIN_PROJECTION_ELAPSED_FRACTION)
  const expectedUsed = clamp(fraction * 100)
  const projectedUsed = used === 0 ? 0 : used / fraction
  const status = statusOf(used, projectedUsed)
  let etaMs: number | null = null
  if (status === 'behind' && used < 100) {
    const rate = projectedUsed / durationMs
    const eta = rate > 0 ? (100 - used) / rate : 0
    if (eta > 0 && eta < resetMs - nowMs) etaMs = eta
  }
  return {
    status,
    expectedRemainingPercent: clamp(100 - expectedUsed),
    deltaPercent: used - expectedUsed,
    etaMs,
    limitReached: used >= 100,
  }
}

/**
 * Only a window that will not last until its reset gets a line; everything else is the marker alone.
 * @param pace - the window's pace.
 * @param translate - the texts.
 * @returns the warning, or null.
 */
export function paceWarning(pace: Pace, translate: Translate): string | null {
  if (pace.status !== 'behind') return null
  if (pace.limitReached) return translate('limitReached')
  return pace.etaMs !== null ? translate('runsOut', { duration: formatDuration(pace.etaMs, translate) }) : null
}
