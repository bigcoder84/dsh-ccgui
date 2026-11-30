/**
 * Response parsing ported from Synara (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * apps/server/src/providerUsage/{parse.ts,providers/claude.ts,providers/codex.ts}.
 * Snapshots carry only percentages, reset times and display strings — never credentials.
 * @module dsh-ccgui/usage/parse
 */

import {
  SESSION_WINDOW_MINS,
  WEEKLY_WINDOW_MINS,
  asFiniteNumber,
  asRecord,
  asString,
  buildSnapshot,
  creditsLine,
  formatUsd,
  isoFromString,
  isoFromUnixSeconds,
  limitEntry,
  titleCase,
  windowLabel,
  withWindow,
} from './parse-values.ts'
import type { JsonRecord } from './parse-values.ts'
import type {
  ResetCredit,
  ResetCreditStatus,
  ResetCredits,
  UsageLimit,
  UsageLine,
  UsageSnapshot,
} from './usage-types.ts'

// Legacy top-level per-model weekly keys, used only when `limits[]` lacks a scoped row for them.
const LEGACY_MODEL_WEEKLY_WINDOWS = [
  ['Fable', 'seven_day_fable'],
  ['Sonnet', 'seven_day_sonnet'],
  ['Opus', 'seven_day_opus'],
] as const
const RESET_STATUSES: ReadonlySet<string> = new Set(['available', 'redeeming', 'redeemed'])
const MAX_CREDIT_ID = 200
const MAX_CREDIT_TITLE = 120
const MAX_CREDIT_DESCRIPTION = 400
// Millisecond epochs passed 1e11 in 1973, so anything larger is milliseconds.
const MILLISECOND_EPOCH_FLOOR = 1e11

export function claudePlanName(subscriptionType: unknown, rateLimitTier?: unknown): string | undefined {
  const subscription = asString(subscriptionType)
  if (subscription === undefined) return undefined
  const tier = asString(rateLimitTier)?.match(/(\d+x)/i)?.[1]
  return tier ? `${titleCase(subscription)} (${tier.toLowerCase()})` : titleCase(subscription)
}

function claudeWindow(label: string, value: unknown, mins: number): UsageLimit | null {
  const window = asRecord(value)
  return window ? limitEntry(label, asFiniteNumber(window.utilization), isoFromString(window.resets_at), mins) : null
}

/** Per-model weekly windows moved into `limits[]` as `weekly_scoped` rows; legacy keys are a fallback. */
function claudeModelWindows(root: JsonRecord | null): UsageLimit[] {
  const scoped = new Map<string, UsageLimit | null>()
  for (const entry of Array.isArray(root?.limits) ? (root.limits as unknown[]) : []) {
    const row = asRecord(entry)
    if (row?.kind !== 'weekly_scoped') continue
    const label = asString(asRecord(asRecord(row.scope)?.model)?.display_name)?.trim()
    if (!label || scoped.has(label)) continue
    scoped.set(label, limitEntry(label, asFiniteNumber(row.percent), isoFromString(row.resets_at), WEEKLY_WINDOW_MINS))
  }
  const legacy = LEGACY_MODEL_WEEKLY_WINDOWS.filter(([label]) => !scoped.has(label)).map(([label, key]) =>
    claudeWindow(label, root?.[key], WEEKLY_WINDOW_MINS),
  )
  return [...scoped.values(), ...legacy].filter((limit) => limit !== null)
}

function claudeLines(root: JsonRecord | null): UsageLine[] {
  const extra = asRecord(root?.extra_usage)
  if (!extra || extra.is_enabled === false) return []
  const used = asFiniteNumber(extra.used_credits)
  if (used === undefined) return []
  const monthly = asFiniteNumber(extra.monthly_limit)
  const usedUsd = formatUsd(used / 100)
  const value = monthly !== undefined && monthly > 0 ? `${usedUsd} / ${formatUsd(monthly / 100)}` : usedUsd
  return [{ label: 'extraUsage', value }]
}

export function parseClaudeUsage({
  json,
  nowMs,
  planName,
}: {
  json: unknown
  nowMs: number
  planName?: string | undefined
}): UsageSnapshot {
  const root = asRecord(json)
  const limits = [
    claudeWindow('5h', root?.five_hour, SESSION_WINDOW_MINS),
    claudeWindow('Weekly', root?.seven_day, WEEKLY_WINDOW_MINS),
  ].filter((limit) => limit !== null)
  return buildSnapshot({
    provider: 'claude',
    nowMs,
    status: 'ok',
    limits: [...limits, ...claudeModelWindows(root)],
    lines: claudeLines(root),
    planName,
  })
}

function resetFromWindow(window: JsonRecord, nowMs: number): string | undefined {
  const explicit = isoFromUnixSeconds(window.reset_at)
  if (explicit) return explicit
  const after = asFiniteNumber(window.reset_after_seconds)
  return after !== undefined && after > 0 ? new Date(nowMs + after * 1000).toISOString() : undefined
}

function codexWindow(
  value: unknown,
  headerPercent: string | undefined,
  fallbackMins: number,
  nowMs: number,
): UsageLimit | null {
  const window = asRecord(value)
  if (!window) return null
  const percent = asFiniteNumber(headerPercent) ?? asFiniteNumber(window.used_percent)
  const seconds = asFiniteNumber(window.limit_window_seconds)
  const mins = seconds !== undefined && seconds > 0 ? Math.round(seconds / 60) : fallbackMins
  return limitEntry(windowLabel(mins), percent, resetFromWindow(window, nowMs), mins)
}

export function parseCodexUsage({
  json,
  headers = {},
  nowMs,
}: {
  json: unknown
  headers?: Readonly<Record<string, string>>
  nowMs: number
}): UsageSnapshot {
  const root = asRecord(json)
  const rateLimit = asRecord(root?.rate_limit)
  const primary = codexWindow(
    rateLimit?.primary_window,
    headers['x-codex-primary-used-percent'],
    SESSION_WINDOW_MINS,
    nowMs,
  )
  const secondary = codexWindow(
    rateLimit?.secondary_window,
    headers['x-codex-secondary-used-percent'],
    WEEKLY_WINDOW_MINS,
    nowMs,
  )
  const credits = asRecord(root?.credits)
  const balance = asFiniteNumber(headers['x-codex-credits-balance']) ?? asFiniteNumber(credits?.balance)
  const line = creditsLine(balance, credits?.has_credits)
  const plan = asString(root?.plan_type)
  return buildSnapshot({
    provider: 'codex',
    nowMs,
    status: 'ok',
    limits: withWindow(withWindow([], primary), secondary),
    lines: line ? [line] : [],
    planName: plan === undefined ? undefined : titleCase(plan),
  })
}

// --- codex app-server (`account/rateLimits/read`) ------------------------------------------------

/** Seconds or milliseconds since the epoch → ISO. */
export function epochToIso(value: unknown): string | undefined {
  const n = asFiniteNumber(value)
  if (n === undefined || n <= 0) return undefined
  return new Date(n > MILLISECOND_EPOCH_FLOOR ? n : n * 1000).toISOString()
}

function resetCredit(entry: unknown): ResetCredit[] {
  const credit = asRecord(entry)
  const id = asString(credit?.id)
  if (!credit || !id || id.length > MAX_CREDIT_ID) return []
  const status = asString(credit.status)
  const title = asString(credit.title)
  const description = asString(credit.description)
  const grantedAt = epochToIso(credit.grantedAt ?? credit.granted_at)
  const expiresAt = epochToIso(credit.expiresAt ?? credit.expires_at)
  return [
    {
      id,
      status: status !== undefined && RESET_STATUSES.has(status) ? (status as ResetCreditStatus) : 'unknown',
      ...(title ? { title: title.slice(0, MAX_CREDIT_TITLE) } : {}),
      ...(description ? { description: description.slice(0, MAX_CREDIT_DESCRIPTION) } : {}),
      ...(grantedAt ? { grantedAt } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    },
  ]
}

/** Banked Codex resets with their expiry. */
export function parseResetCredits(value: unknown): ResetCredits | undefined {
  const root = asRecord(value)
  if (!root) return undefined
  const count = asFiniteNumber(root.availableCount ?? root.available_count)
  if (count === undefined) return undefined
  const credits = (Array.isArray(root.credits) ? (root.credits as unknown[]) : []).flatMap(resetCredit)
  return { availableCount: Math.max(0, Math.floor(count)), credits }
}

function appServerWindows(core: JsonRecord | null): readonly UsageLimit[] {
  let limits: readonly UsageLimit[] = []
  for (const key of ['primary', 'secondary'] as const) {
    const window = asRecord(core?.[key])
    if (!window) continue
    const mins =
      asFiniteNumber(window.windowDurationMins) ?? (key === 'primary' ? SESSION_WINDOW_MINS : WEEKLY_WINDOW_MINS)
    const entry = limitEntry(windowLabel(mins), asFiniteNumber(window.usedPercent), epochToIso(window.resetsAt), mins)
    limits = withWindow(limits, entry)
  }
  return limits
}

/** Rate limits, credits balance, plan and banked resets from the Codex CLI's own account read. */
export function parseCodexAppServer({ json, nowMs }: { json: unknown; nowMs: number }): UsageSnapshot {
  const root = asRecord(json)
  const core = asRecord(asRecord(root?.rateLimitsByLimitId)?.codex) ?? asRecord(root?.rateLimits)
  const credits = asRecord(core?.credits)
  const line = creditsLine(asFiniteNumber(credits?.balance), credits?.hasCredits)
  const plan = asString(core?.planType)
  const snapshot = buildSnapshot({
    provider: 'codex',
    nowMs,
    status: 'ok',
    limits: appServerWindows(core),
    lines: line ? [line] : [],
    planName: plan === undefined ? undefined : titleCase(plan),
  })
  const resetCredits = parseResetCredits(root?.rateLimitResetCredits ?? root?.rate_limit_reset_credits)
  return resetCredits ? { ...snapshot, resetCredits } : snapshot
}
