import { describe, expect, it } from 'vitest'
import {
  armed,
  cardPosition,
  claudeFailureNote,
  confirmationsFor,
  egressFeedback,
  egressRegion,
  isVisible,
  minRemaining,
  parseDisabled,
  resetWorthUsing,
  ringPresentation,
  ringRows,
  tone,
  usableCredits,
  visibleQuota,
  windowName,
} from '../../../src/client/usage/usage-model.ts'
import { derivePace, formatDuration, paceWarning } from '../../../src/client/usage/usage-pace.ts'
import { hasText, t } from '../../../src/client/usage/usage-text.ts'
import type { TextValues } from '../../../src/client/usage/usage-text.ts'
import type { UsageSnapshot } from '../../../src/client/usage/usage-types.ts'

/** A translate over a small table, as the standalone plugin's tests used. */
const table =
  (texts: Readonly<Record<string, string>>) =>
  (key: string, values: TextValues = {}): string =>
    (texts[key] ?? key).replace(/\{(\w+)\}/g, (_match, name: string) => String(values[name]))

const claude: UsageSnapshot = { provider: 'claude', status: 'ok', fetchedAt: '', limits: [], lines: [] }
const codex: UsageSnapshot = { provider: 'codex', status: 'ok', fetchedAt: '', limits: [], lines: [] }

describe('rings', () => {
  it('pick weekly then 5h, otherwise the most constrained window, and grade the tone', () => {
    const limits = [
      { window: '5h', usedPercent: 10 },
      { window: 'Opus', usedPercent: 95 },
      { window: 'Weekly', usedPercent: 60 },
    ]
    expect(ringRows(limits).map((limit) => limit.window)).toEqual(['Weekly', '5h'])
    const others = [
      { window: 'Opus', usedPercent: 95 },
      { window: '30d', usedPercent: 20 },
    ]
    expect(ringRows(others).map((limit) => limit.window)).toEqual(['Opus'])
    expect(ringRows([{ window: '5h' }])).toEqual([])
    // A monthly-only plan still gets a ring.
    expect(ringRows([{ window: 'Monthly', usedPercent: 40 }]).map((limit) => limit.window)).toEqual(['Monthly'])
    expect([51, 50, 25, 10].map(tone)).toEqual(['healthy', 'fair', 'low', 'critical'])
  })

  it('hide signed-out and unsupported providers but keep failures', () => {
    expect(isVisible(undefined)).toBe(false)
    expect(isVisible({ ...claude, status: 'unsupported' })).toBe(false)
    expect(isVisible({ ...claude, status: 'needs-auth', detail: 'no-credentials' })).toBe(false)
    expect(isVisible({ ...claude, status: 'needs-auth', detail: 'expired' })).toBe(true)
    expect(isVisible({ ...claude, status: 'error', detail: 'rate-limited' })).toBe(true)
  })

  it('format durations and window names', () => {
    const translate = table({
      d: '{n}d',
      h: '{n}h',
      m: '{n}m',
      '5h': '5-hour',
      Weekly: 'Weekly',
      Monthly: 'Monthly',
      modelWeekly: '{model} weekly',
      other: '{window}',
    })
    expect([
      formatDuration(90_061_000, translate),
      formatDuration(3_900_000, translate),
      formatDuration(10_000, translate),
    ]).toEqual(['1d1h', '1h5m', '1m'])
    expect(['5h', 'Weekly', 'Monthly', 'Fable', '14d'].map((window) => windowName(window, translate))).toEqual([
      '5-hour',
      'Weekly',
      'Monthly',
      'Fable weekly',
      '14d',
    ])
    expect(formatDuration(2 * 86_400_000, t)).toBe('2天')
    expect(formatDuration(3_600_000, t)).toBe('1小时')
  })
})

describe('pace', () => {
  const week = 7 * 24 * 60
  const now = Date.parse('2026-11-21T12:00:00Z')
  const resetIn = (days: number): string => new Date(now + days * 86_400_000).toISOString()
  const translate = table({ runsOut: 'out in {duration}', limitReached: 'reached', d: '{n}d', h: '{n}h', m: '{n}m' })

  it('marks the even burn and warns only when the quota runs out before reset', () => {
    // Half the week gone, 20% used: well ahead, marker at 50% remaining.
    const ahead = derivePace({ nowMs: now, remainingPercent: 80, resetsAt: resetIn(3.5), windowDurationMins: week })
    expect([ahead?.status, Math.round(ahead?.expectedRemainingPercent ?? -1)]).toEqual(['ahead', 50])
    expect(ahead && paceWarning(ahead, translate)).toBeNull()
    // Half gone, 45% used: projects to 90%, on track.
    const onTrack = derivePace({ nowMs: now, remainingPercent: 55, resetsAt: resetIn(3.5), windowDurationMins: week })
    expect(onTrack?.status).toBe('on-track')
    expect(onTrack && paceWarning(onTrack, translate)).toBeNull()
    // A quarter gone, 50% used: projected 200%, runs out after another quarter (1.75d).
    const behind = derivePace({ nowMs: now, remainingPercent: 50, resetsAt: resetIn(5.25), windowDurationMins: week })
    expect(behind?.status).toBe('behind')
    expect(behind && paceWarning(behind, translate)).toBe('out in 1d18h')
    const done = derivePace({ nowMs: now, remainingPercent: 0, resetsAt: resetIn(1), windowDurationMins: week })
    expect(done && paceWarning(done, translate)).toBe('reached')
    // Early in a window the 5% floor keeps one burst from forecasting doom.
    const early = derivePace({
      nowMs: now,
      remainingPercent: 96,
      resetsAt: resetIn(7 - 0.01),
      windowDurationMins: week,
    })
    expect(early?.status).toBe('ahead')
  })

  it('has no pace without a reset time and length, or outside the window', () => {
    for (const input of [
      { resetsAt: undefined, windowDurationMins: week },
      { resetsAt: resetIn(1), windowDurationMins: undefined },
      { resetsAt: resetIn(-1), windowDurationMins: week },
      { resetsAt: resetIn(8), windowDurationMins: week },
      { resetsAt: 'x', windowDurationMins: week },
    ]) {
      expect(derivePace({ nowMs: now, remainingPercent: 50, ...input })).toBeNull()
    }
  })
})

describe('disabled list', () => {
  it('keeps known providers in a stable order', () => {
    expect(parseDisabled('["codex","claude","x"]')).toEqual(['claude', 'codex'])
    expect(parseDisabled('{bad')).toEqual([])
    expect(parseDisabled('{"a":1}')).toEqual([])
    expect(parseDisabled(null)).toEqual([])
  })
})

describe('Codex resets', () => {
  const now = Date.parse('2026-11-21T12:00:00Z')
  const at = (days: number): string => new Date(now + days * 86_400_000).toISOString()
  const resetCredits = {
    availableCount: 3,
    credits: [
      { id: 'late', status: 'available', expiresAt: at(20) },
      { id: 'none', status: 'available' },
      { id: 'soon', status: 'available', expiresAt: at(2) },
      { id: 'gone', status: 'available', expiresAt: at(-1) },
      { id: 'used', status: 'redeemed', expiresAt: at(1) },
    ],
  }

  it('offer the earliest-expiring usable credit, count confirmations, and light the ring dot', () => {
    expect(usableCredits(resetCredits, now).map((credit) => credit.id)).toEqual(['soon', 'late', 'none'])
    expect(usableCredits(undefined, now)).toEqual([])
    expect([confirmationsFor(9.9), confirmationsFor(10), confirmationsFor(80), confirmationsFor(undefined)]).toEqual([
      1, 2, 2, 2,
    ])
    expect(minRemaining([{ window: 'a', usedPercent: 30 }, { window: 'b', usedPercent: 95 }, { window: 'c' }])).toBe(5)
    expect(minRemaining([])).toBeUndefined()
    const used = (usedPercent: number) => [{ window: '5h', usedPercent }]
    expect(resetWorthUsing({ ...codex, limits: used(95), resetCredits }, now)).toBe(true)
    expect(resetWorthUsing({ ...codex, limits: used(50), resetCredits }, now)).toBe(false)
    expect(resetWorthUsing({ ...codex, limits: used(95), resetCredits: { availableCount: 0, credits: [] } }, now)).toBe(
      false,
    )
  })

  it('ignore clicks for 600 ms after a confirmation opens', () => {
    expect(armed({ at: 1000 }, 1599)).toBe(false)
    expect(armed({ at: 1000 }, 1600)).toBe(true)
  })
})

describe('card position', () => {
  it('fits a narrow viewport and stays scrollable near the top', () => {
    const anchor = { right: 208, top: 14, bottom: 50 }
    for (const wide of [false, true]) {
      expect(cardPosition(anchor, wide, 220, 156)).toEqual({ width: 204, left: 8, bottom: 8, maxHeight: 140 })
    }
    // Normal account-row alignment stays unchanged.
    expect(cardPosition({ ...anchor, right: 420, top: 610 }, true, 800, 680)).toEqual({
      width: 280,
      left: 140,
      bottom: 76,
      maxHeight: 596,
    })
  })
})

describe('Claude failures', () => {
  it('show one sidebar warning and keep the distinct failure text for the card', () => {
    for (const [detail, signal] of [
      ['claude-credential-expired', '用量凭证已过期'],
      ['claude-http-401', '401'],
      ['claude-http-403', '403'],
      ['claude-unreachable', '连不上'],
      ['claude-request-failed', '无法查询'],
    ] as const) {
      const snapshot = { ...claude, status: detail === 'claude-credential-expired' ? 'needs-auth' : 'error', detail }
      const note = claudeFailureNote(snapshot)
      expect(note).toBe(detail)
      expect(t(detail)).toContain(signal)
      expect(t(detail)).not.toMatch(/退出登录|重新登录/)
      expect(isVisible(snapshot)).toBe(true)
      expect(ringPresentation(snapshot, t, 0)).toEqual({
        blocked: null,
        warning: true,
        rows: [],
        summary: '额度查询异常',
        dot: false,
      })
    }
  })

  it('cover details old Hosts send, and leave Codex and other statuses alone', () => {
    expect(claudeFailureNote({ ...claude, status: 'needs-auth', detail: 'expired' })).toBe('claude-request-failed')
    expect(claudeFailureNote({ ...codex, status: 'needs-auth', detail: 'expired' })).toBeNull()
    for (const [status, detail] of [
      ['error', 'rate-limited'],
      ['needs-auth', 'no-credentials'],
      ['unsupported', 'missing-scope'],
      ['blocked', 'egress-mismatch'],
    ] as const) {
      expect(claudeFailureNote({ ...claude, status, detail })).toBeNull()
    }
  })
})

describe('blocked and paused rings', () => {
  const stale: UsageSnapshot = {
    provider: 'codex',
    status: 'ok',
    fetchedAt: '2026-11-22T02:00:00.000Z',
    limits: [{ window: '5h', usedPercent: 96 }],
    lines: [{ label: 'credits', value: '10' }],
    planName: 'Pro',
    resetCredits: { availableCount: 1, credits: [{ id: 'c-1', status: 'available' }] },
  }
  const now = Date.parse('2026-11-22T02:00:00.000Z')

  it('announce the actual reason, and neither surface uses stale quota', () => {
    expect(visibleQuota(stale)).toBe(stale)
    expect(ringPresentation(stale, t, now)).toEqual({
      blocked: null,
      warning: false,
      rows: stale.limits,
      summary: '5 小时 剩余 4%',
      dot: true,
    })
    for (const [detail, text] of [
      ['egress-mismatch', '出口不匹配'],
      ['egress-unverified', '无法确认出口'],
    ] as const) {
      const snapshot = { ...stale, status: 'blocked', detail }
      expect(isVisible(snapshot)).toBe(true)
      expect(visibleQuota(snapshot)).toBeNull()
      expect(ringPresentation(snapshot, t, now)).toEqual({
        blocked: detail,
        warning: true,
        rows: [],
        summary: `${text} · 已暂停查询。`,
        dot: false,
      })
    }
    // A block without a known reason still reads as unverified.
    expect(ringPresentation({ ...stale, status: 'blocked' }, t, now).blocked).toBe('egress-unverified')
  })

  it('summarize refreshing, manual and empty rings', () => {
    const manual = { ...codex, status: 'manual', quotaManual: true }
    expect(visibleQuota(manual)).toBeNull()
    expect(ringPresentation(manual, t, 0).summary).toBe('手动更新额度')
    expect(ringPresentation({ ...codex, status: 'refreshing' }, t, 0).summary).toBe('正在刷新用量…')
    expect(ringPresentation({ ...codex, status: 'error', detail: 'rate-limited' }, t, 0).summary).toBe(
      t('rate-limited'),
    )
    expect(ringPresentation({ ...codex, status: 'error', detail: 'whatever' }, t, 0).summary).toBe('暂无用量数据')
  })
})

describe('website egress', () => {
  it('names regions in Chinese with an offline flag; unknown values have neither', () => {
    expect(egressRegion('DE', 'en-US')).toEqual({ name: 'Germany', flag: '🇩🇪' })
    expect(egressRegion('DE', 'zh-CN')).toEqual({ name: '德国', flag: '🇩🇪' })
    for (const code of [undefined, '', 'ZZ', 'XX', 'T1']) expect(egressRegion(code, 'en-US')).toBeNull()
    expect(egressRegion('DE', 'not a locale!')).toBeNull()
  })

  it('says how the last manual refresh went', () => {
    const seen = { host: 'anthropic.com', checkedAt: '2026-11-22T02:03:00.000Z', ip: '203.0.113.3' }
    expect(egressFeedback(seen, 'pending')).toBe('egressRefreshing')
    expect(egressFeedback(seen, 'error')).toBe('egressRefreshFailed')
    expect(egressFeedback(seen, 'ok')).toBe('egressRefreshed')
    expect(egressFeedback({ host: seen.host, checkedAt: seen.checkedAt }, 'ok')).toBe('egressRefreshUnknown')
    // A placeholder is not a failed trace.
    expect(egressFeedback({ host: seen.host })).toBeNull()
  })
})

describe('texts', () => {
  it('fill placeholders, keep unknown ones, and fall back to the key', () => {
    expect(t('remaining', { percent: 42 })).toBe('剩余 42%')
    expect(t('remaining')).toBe('剩余 {percent}%')
    expect(t('no-such-key')).toBe('no-such-key')
    expect(hasText('egress-mismatch')).toBe(true)
    expect(hasText('toString')).toBe(false)
  })
})
