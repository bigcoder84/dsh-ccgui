import { describe, expect, it } from 'vitest'
import {
  claudePlanName,
  epochToIso,
  parseClaudeUsage,
  parseCodexAppServer,
  parseCodexUsage,
  parseResetCredits,
} from '../../src/usage/parse.ts'
import { asFiniteNumber, isoFromUnixSeconds, windowLabel } from '../../src/usage/parse-values.ts'

const NOW = Date.parse('2026-11-21T12:00:00Z')

describe('quota response parsing', () => {
  it('claude: maps 5h/weekly, scoped model rows over legacy keys, and extra usage', () => {
    const snapshot = parseClaudeUsage({
      nowMs: NOW,
      planName: 'Max (5x)',
      json: {
        five_hour: { utilization: 12.5, resets_at: '2026-11-21T15:00:00Z' },
        seven_day: { utilization: 130, resets_at: 'not a date' },
        seven_day_opus: { utilization: 90 },
        seven_day_sonnet: { utilization: 33 },
        limits: [
          {
            kind: 'weekly_scoped',
            percent: 7,
            resets_at: '2026-11-25T00:00:00Z',
            scope: { model: { display_name: 'Opus' } },
          },
          { kind: 'weekly_scoped', percent: 99, scope: { model: { display_name: 'Opus' } } },
          { kind: 'other', percent: 50 },
        ],
        extra_usage: { is_enabled: true, used_credits: 1234, monthly_limit: 5000 },
      },
    })
    expect(snapshot.status).toBe('ok')
    expect(snapshot.planName).toBe('Max (5x)')
    expect(snapshot.limits.map((l) => [l.window, l.usedPercent, l.windowDurationMins])).toEqual([
      ['5h', 12.5, 300],
      ['Weekly', 100, 10080],
      ['Opus', 7, 10080],
      ['Sonnet', 33, 10080],
    ])
    expect(snapshot.limits[0]?.resetsAt).toBe('2026-11-21T15:00:00.000Z')
    expect(snapshot.limits[1]?.resetsAt).toBeUndefined()
    expect(snapshot.lines).toEqual([{ label: 'extraUsage', value: '$12.34 / $50.00' }])
  })

  it('claude: tolerates empty or malformed bodies and disabled extra usage', () => {
    for (const json of [null, 'x', [], { five_hour: null, extra_usage: { is_enabled: false, used_credits: 5 } }]) {
      const snapshot = parseClaudeUsage({ json, nowMs: NOW })
      expect([snapshot.limits, snapshot.lines]).toEqual([[], []])
    }
  })

  it('claude: extra usage without a monthly limit shows the spend alone', () => {
    const snapshot = parseClaudeUsage({ json: { extra_usage: { used_credits: '250' } }, nowMs: NOW })
    expect(snapshot.lines).toEqual([{ label: 'extraUsage', value: '$2.50' }])
    expect(parseClaudeUsage({ json: { extra_usage: {} }, nowMs: NOW }).lines).toEqual([])
  })

  it('codex: labels windows by duration, prefers headers, reports credits', () => {
    const snapshot = parseCodexUsage({
      nowMs: NOW,
      headers: { 'x-codex-primary-used-percent': '15', 'x-codex-credits-balance': '250' },
      json: {
        plan_type: 'self_serve_business',
        rate_limit: {
          primary_window: { used_percent: 99, limit_window_seconds: 18000, reset_after_seconds: 3600 },
          secondary_window: { used_percent: 40, limit_window_seconds: 604800, reset_at: 1795000000 },
        },
        credits: { has_credits: true, balance: 1 },
      },
    })
    expect(snapshot.planName).toBe('Self Serve Business')
    expect(snapshot.limits.map((l) => [l.window, l.usedPercent])).toEqual([
      ['5h', 15],
      ['Weekly', 40],
    ])
    expect(snapshot.limits[0]?.resetsAt).toBe(new Date(NOW + 3_600_000).toISOString())
    expect(snapshot.limits[1]?.resetsAt).toBe(new Date(1795000000 * 1000).toISOString())
    expect(snapshot.lines).toEqual([{ label: 'credits', value: '250 (≈ $10.00)' }])
  })

  it('codex: a weekly-only plan in primary_window is labelled Weekly, not 5h', () => {
    const snapshot = parseCodexUsage({
      nowMs: NOW,
      json: { rate_limit: { primary_window: { used_percent: 5, limit_window_seconds: 604800 } } },
    })
    expect(snapshot.limits.map((l) => l.window)).toEqual(['Weekly'])
    expect([
      windowLabel(300),
      windowLabel(10080),
      windowLabel(1440 * 30),
      windowLabel(1440 * 28),
      windowLabel(1440 * 14),
      windowLabel(120),
    ]).toEqual(['5h', 'Weekly', 'Monthly', 'Monthly', '14d', '2h'])
  })

  it('codex: an empty balance on an account without credits is left out, windows default by slot', () => {
    const snapshot = parseCodexUsage({
      nowMs: NOW,
      json: {
        rate_limit: { primary_window: { used_percent: 1 }, secondary_window: { used_percent: 2 } },
        credits: { has_credits: false, balance: 0 },
      },
    })
    expect(snapshot.limits.map((l) => l.window)).toEqual(['5h', 'Weekly'])
    expect(snapshot.lines).toEqual([])
    expect(snapshot.planName).toBeUndefined()
  })

  it('claudePlanName formats subscription and tier', () => {
    expect(claudePlanName('team', 'default_claude_max_5x')).toBe('Team (5x)')
    expect(claudePlanName('pro')).toBe('Pro')
    expect(claudePlanName(undefined)).toBeUndefined()
  })

  it('coerces numbers and epochs defensively', () => {
    expect([asFiniteNumber('12'), asFiniteNumber(' '), asFiniteNumber('x'), asFiniteNumber(Infinity)]).toEqual([
      12,
      undefined,
      undefined,
      undefined,
    ])
    expect(isoFromUnixSeconds(0)).toBeUndefined()
    expect(epochToIso(1_795_000_000_000)).toBe(new Date(1_795_000_000_000).toISOString())
    expect(epochToIso(-1)).toBeUndefined()
  })

  it('app-server: reads the codex limit id, credits and banked resets, bounding untrusted strings', () => {
    const snapshot = parseCodexAppServer({
      nowMs: NOW,
      json: {
        rateLimits: {
          primary: { usedPercent: 30, resetsAt: 1795000000 },
          secondary: { usedPercent: 60, windowDurationMins: 10080 },
          credits: { hasCredits: true, balance: '12.5' },
          planType: 'pro',
        },
        rate_limit_reset_credits: {
          available_count: 1.7,
          credits: [
            { id: 'a', status: 'weird', title: 't'.repeat(200), description: 'd'.repeat(500), granted_at: 1795000000 },
            { id: 'x'.repeat(201) },
            null,
          ],
        },
      },
    })
    expect(snapshot.limits.map((l) => [l.window, l.usedPercent])).toEqual([
      ['5h', 30],
      ['Weekly', 60],
    ])
    expect(snapshot.lines).toEqual([{ label: 'credits', value: '12.5 (≈ $0.50)' }])
    expect(snapshot.planName).toBe('Pro')
    const credit = snapshot.resetCredits?.credits[0]
    expect(snapshot.resetCredits?.availableCount).toBe(1)
    expect(snapshot.resetCredits?.credits).toHaveLength(1)
    expect([credit?.status, credit?.title?.length, credit?.description?.length]).toEqual(['unknown', 120, 400])
    expect(credit?.grantedAt).toBe(new Date(1795000000 * 1000).toISOString())
  })

  it('app-server: reset credits need a count', () => {
    expect(parseResetCredits({ credits: [] })).toBeUndefined()
    expect(parseResetCredits('x')).toBeUndefined()
    expect(parseResetCredits({ availableCount: -3 })).toEqual({ availableCount: 0, credits: [] })
    expect(parseCodexAppServer({ json: null, nowMs: NOW }).resetCredits).toBeUndefined()
  })
})
