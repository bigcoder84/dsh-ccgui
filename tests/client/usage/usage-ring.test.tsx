// @vitest-environment jsdom
/// <reference lib="dom" />

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UsageFooter, findAccountRow, placeInRow } from '../../../src/client/usage/usage-footer.tsx'
import { UsageStore } from '../../../src/client/usage/usage-store.ts'
import type { UsageSnapshot } from '../../../src/client/usage/usage-types.ts'

type Reply = (url: string, init: RequestInit) => Response | Promise<Response>
/** Answers some routes; the rest get the snapshot list. */
type Override = (url: string, init: RequestInit) => Response | undefined

const live: UsageStore[] = []
afterEach(() => {
  cleanup()
  for (const store of live.splice(0)) store.dispose()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const json = (body: unknown, status = 200): Response => Response.json(body, { status })
const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
  })
}

function storeWith(reply: Reply) {
  const posts: { url: string; body: unknown }[] = []
  const store = new UsageStore({
    fetch: async (url, init) => {
      if (init.method === 'POST')
        posts.push({ url, body: JSON.parse(typeof init.body === 'string' ? init.body : 'null') })
      return reply(url, init)
    },
    storage: { getItem: () => null, setItem: () => undefined },
    newKey: () => 'key-00000001',
  })
  live.push(store)
  return { store, posts }
}

async function renderRings(
  providers: readonly UsageSnapshot[] | (() => readonly UsageSnapshot[]),
  { wide = false, reply }: { wide?: boolean; reply?: Override } = {},
) {
  const list = typeof providers === 'function' ? providers : () => providers
  const app = storeWith((url, init) => reply?.(url, init) ?? json({ providers: list() }))
  render(<UsageFooter wide={wide} store={app.store} />)
  await act(() => app.store.load())
  return app
}

const NOW = Date.parse('2026-11-22T02:00:00.000Z')
const inDays = (days: number): string => new Date(NOW + days * 86_400_000).toISOString()
const claude: UsageSnapshot = {
  provider: 'claude',
  status: 'ok',
  fetchedAt: '2026-11-22T02:00:00.000Z',
  planName: 'Max (5x)',
  limits: [
    { window: '5h', usedPercent: 40, resetsAt: inDays(0.1), windowDurationMins: 300 },
    { window: 'Weekly', usedPercent: 70, resetsAt: inDays(5.25), windowDurationMins: 10_080 },
    { window: 'Fable', usedPercent: 10 },
  ],
  lines: [{ label: 'extraUsage', value: '$1.00 / $50.00' }],
}
const codex: UsageSnapshot = {
  provider: 'codex',
  status: 'ok',
  fetchedAt: '2026-11-22T02:00:00.000Z',
  limits: [{ window: '5h', usedPercent: 95, resetsAt: inDays(0.01), windowDurationMins: 300 }],
  lines: [],
  resetCredits: {
    availableCount: 2,
    credits: [
      { id: 'late', status: 'available', title: '活动赠送', expiresAt: inDays(20), grantedAt: inDays(-1) },
      { id: 'soon', status: 'available', expiresAt: inDays(2) },
      { id: 'used', status: 'redeemed' },
    ],
  },
}

const ring = (name: RegExp) => screen.getByRole('button', { name })

describe('rings', () => {
  it('show each visible provider with a summary, and nothing for signed-out ones', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
    const signedOut = { ...codex, status: 'needs-auth', detail: 'no-credentials', limits: [] }
    await renderRings([claude, signedOut])
    expect(ring(/^Claude 用量：每周 剩余 30%, 5 小时 剩余 60%$/)).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Codex/ })).toBeNull()
    expect(document.querySelector('.dsh-pu')?.hasAttribute('data-rail')).toBe(true)
  })

  it('render nothing at all without a visible provider', async () => {
    const { container } = render(<UsageFooter store={storeWith(() => json({ providers: [] })).store} />)
    expect(container.innerHTML).toBe('')
  })

  it('mark a ring whose reset is worth using, and warn on blocked and failed checks', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
    const blocked = { ...claude, status: 'blocked', detail: 'egress-mismatch' }
    await renderRings([blocked, codex])
    expect(ring(/^Claude 用量：出口不匹配 · 已暂停查询。$/).getAttribute('data-blocked')).toBe('egress-mismatch')
    expect(ring(/^Codex 用量：5 小时 剩余 5% · 有可用的重置$/).querySelector('.dsh-pu-dot')).not.toBeNull()
    expect(document.querySelectorAll('.dsh-pu-warning-icon')).toHaveLength(1)
  })
})

describe('details card', () => {
  it('opens on hover with each window, pace and extra lines, and closes after the pointer leaves', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
    await renderRings([claude])
    const button = ring(/^Claude/)
    fireEvent.mouseEnter(button)
    const card = screen.getByRole('dialog', { name: 'Claude 额度详情' })
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(within(card).getByText('Max (5x)')).toBeDefined()
    expect(within(card).getByText('Fable 每周')).toBeDefined()
    expect(within(card).getByText('2小时24分后重置')).toBeDefined()
    // A quarter of the week gone and 70% used: the quota runs out first.
    expect(within(card).getByText(/^将在 .*后耗尽$/)).toBeDefined()
    expect(within(card).getByText('额外用量')).toBeDefined()
    expect(within(card).getByText(/^更新于 /)).toBeDefined()
    vi.useFakeTimers()
    fireEvent.mouseLeave(button)
    act(() => {
      vi.advanceTimersByTime(200)
    })
    vi.useRealTimers()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('pins on click until a press outside or Escape, which hands focus back', async () => {
    await renderRings([claude])
    const button = ring(/^Claude/)
    fireEvent.click(button, { detail: 0 })
    const card = screen.getByRole('dialog')
    expect(document.activeElement).toBe(card)
    fireEvent.mouseLeave(button)
    expect(screen.getByRole('dialog')).toBeDefined()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button, { detail: 1 })
    expect(screen.getByRole('dialog')).toBeDefined()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(button, { detail: 1 })
    fireEvent.click(button, { detail: 1 })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('explains a Claude failure, throttling, an unsupported login and manual mode', async () => {
    const failing = { ...claude, status: 'error', detail: 'claude-http-401', limits: [] }
    const throttled = { ...codex, status: 'error', detail: 'rate-limited', limits: [], resetCredits: undefined }
    await renderRings([failing, throttled])
    fireEvent.click(ring(/^Claude/))
    expect(screen.getByRole('dialog').getAttribute('aria-describedby')).toMatch(/-failure$/)
    expect(
      screen.getByText(/Claude 额度查询被拒绝（401）。请在 Claude CLI 中发一条消息，等额度自动刷新。/),
    ).toBeDefined()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(ring(/^Codex/))
    expect(screen.getByText('服务商正在限制用量查询，稍后自动重试。')).toBeDefined()
    cleanup()
    const manualFailure = { ...failing, quotaManual: true }
    const unsupported = { ...codex, status: 'ok', detail: undefined, limits: [], resetCredits: undefined }
    await renderRings([manualFailure, unsupported])
    fireEvent.click(ring(/^Claude/))
    expect(screen.getByText(/再点击「刷新 IP」重试。/)).toBeDefined()
    expect(screen.getByText('点击下方的刷新图标，通过出口检查后更新额度。')).toBeDefined()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(ring(/^Codex/))
    expect(screen.getByText('暂无用量数据')).toBeDefined()
  })

  it('shows the blocked warning and the website egress, and probes again from its icon', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
    const egress = { host: 'anthropic.com', checkedAt: '2026-11-22T02:00:00.000Z', ip: '203.0.113.7', country: 'DE' }
    const blocked = { ...claude, status: 'blocked', detail: 'egress-mismatch', egress }
    const app = await renderRings([blocked], {
      reply: (url) =>
        url.endsWith('/egress-refresh') ? json({ ok: true, egress: { ...egress, ip: undefined } }) : undefined,
    })
    fireEvent.click(ring(/^Claude/))
    const card = screen.getByRole('dialog')
    expect(card.getAttribute('data-blocked')).toBe('egress-mismatch')
    expect(within(card).getByText('出口不匹配')).toBeDefined()
    expect(within(card).getByText('203.0.113.7')).toBeDefined()
    expect(within(card).getByText('德国')).toBeDefined()
    fireEvent.click(within(card).getByRole('button', { name: '刷新 IP' }))
    await flush()
    expect(app.posts).toEqual([{ url: '/dsh-ccgui/usage/egress-refresh', body: { provider: 'claude' } }])
    expect(within(screen.getByRole('dialog')).getByText('官网未返回公网 IP，请检查网络后重试。')).toBeDefined()
    expect(within(screen.getByRole('dialog')).getAllByText('未知').length).toBeGreaterThan(0)
  })

  it('retries a failed refresh from the card', async () => {
    let polls = 0
    const app = await renderRings(() => {
      polls += 1
      return polls === 1 ? [{ ...claude, status: 'refresh-failed', limits: [] }] : [claude]
    })
    fireEvent.click(ring(/^Claude/))
    expect(screen.getByText('无法刷新用量。')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '重试用量查询' }))
    await flush()
    expect(polls).toBe(2)
    expect(app.store.getSnapshot().providers[0]?.status).toBe('ok')
  })
})

describe('Codex resets in the card', () => {
  it('lists every credit and spends the earliest after one confirmation when little is left', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(NOW)
    const app = await renderRings([codex], {
      reply: (url) => (url.endsWith('/codex-reset') ? json({ ok: true, outcome: 'reset' }) : undefined),
    })
    fireEvent.click(ring(/^Codex/))
    const card = screen.getByRole('dialog')
    expect(within(card).getByText('2 次可用')).toBeDefined()
    expect(within(card).getByText('活动赠送')).toBeDefined()
    expect(within(card).getByText('已使用')).toBeDefined()
    fireEvent.click(within(card).getByRole('button', { name: '使用一次重置' }))
    const confirm = within(card).getByRole('alertdialog')
    expect(confirm.textContent).toContain('将使用 1 次重置')
    // Too soon after the step opened: ignored.
    fireEvent.click(within(confirm).getByRole('button', { name: '确认使用' }))
    expect(app.posts).toEqual([])
    now.mockReturnValue(NOW + 1000)
    fireEvent.click(within(confirm).getByRole('button', { name: '确认使用' }))
    await flush()
    expect(app.posts).toEqual([
      { url: '/dsh-ccgui/usage/codex-reset', body: { creditId: 'soon', idempotencyKey: 'key-00000001' } },
    ])
    expect(within(screen.getByRole('dialog')).getByText('已重置，Codex 额度已恢复。')).toBeDefined()
  })

  it('asks twice while 10% or more is left, and cancels back to idle', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(NOW)
    const plenty = { ...codex, limits: [{ window: '5h', usedPercent: 50 }] }
    const app = await renderRings([plenty], {
      reply: (url) => (url.endsWith('/codex-reset') ? json({ ok: false, code: 'account-changed' }, 409) : undefined),
    })
    fireEvent.click(ring(/^Codex/))
    const card = screen.getByRole('dialog')
    fireEvent.click(within(card).getByRole('button', { name: '使用一次重置' }))
    fireEvent.click(within(card).getByRole('button', { name: '取消' }))
    expect(within(card).queryByRole('alertdialog')).toBeNull()
    fireEvent.click(within(card).getByRole('button', { name: '使用一次重置' }))
    now.mockReturnValue(NOW + 1000)
    fireEvent.click(within(card).getByRole('button', { name: '继续' }))
    expect(within(card).getByRole('alertdialog').textContent).toContain('Codex 当前还剩 50%')
    // A click inside the card keeps it open mid-confirmation.
    fireEvent.mouseDown(card)
    now.mockReturnValue(NOW + 2000)
    fireEvent.click(within(card).getByRole('button', { name: '仍然使用' }))
    await flush()
    expect(app.posts).toHaveLength(1)
    expect(within(screen.getByRole('dialog')).getByText('Codex 登录的账号已变化，请刷新后再试。')).toBeDefined()
  })

  it('says when the pinned credit disappears, and when nothing is usable', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
    const spent = { ...codex, resetCredits: { availableCount: 0, credits: [{ id: 'soon', status: 'redeemed' }] } }
    let current: readonly UsageSnapshot[] = [codex]
    const app = await renderRings(() => current)
    fireEvent.click(ring(/^Codex/))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '使用一次重置' }))
    current = [spent]
    await act(() => app.store.load())
    expect(screen.getByText('这次重置已不可用，请刷新后再试。')).toBeDefined()
    const none = screen.getByRole('button', { name: '没有可用的重置' })
    expect(none instanceof HTMLButtonElement && none.disabled).toBe(true)
  })

  it('reports an egress refusal without spending', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(NOW)
    const egress = { host: 'openai.com', checkedAt: '2026-11-22T02:00:00.000Z' }
    await renderRings([{ ...codex, egress }], {
      reply: (url) => (url.endsWith('/codex-reset') ? json({ ok: false, code: 'egress-unverified' }, 409) : undefined),
    })
    fireEvent.click(ring(/^Codex/))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '使用一次重置' }))
    now.mockReturnValue(NOW + 1000)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认使用' }))
    await flush()
    expect(screen.getByText('无法确认出口，未扣除重置次数。')).toBeDefined()
  })
})

describe('account row', () => {
  function laidOut<T extends Element>(element: T): T {
    Object.defineProperty(element, 'getClientRects', { value: () => ({ length: 1 }) })
    return element
  }

  it('places the rings right before the ds-harness-remote entry, else at the end', () => {
    const row = document.createElement('div')
    const name = document.createElement('span')
    const host = document.createElement('span')
    const remote = document.createElement('span')
    remote.append(Object.assign(document.createElement('i'), { className: 'dshRemoteAccountEntry' }))
    row.append(name)
    placeInRow(row, host)
    expect(Array.from(row.children)).toEqual([name, host])
    row.append(remote)
    placeInRow(row, host)
    expect(Array.from(row.children)).toEqual([name, host, remote])
    placeInRow(row, host)
    expect(Array.from(row.children)).toEqual([name, host, remote])
  })

  it('settles beside another host that also wants the spot before the remote entry', () => {
    // The standalone provider-usage plugin places its own host the same way; if each moved
    // itself until it sat right before the entry, the two would swap on every mutation.
    const row = document.createElement('div')
    const host = Object.assign(document.createElement('span'), { id: 'ours' })
    const other = Object.assign(document.createElement('span'), { id: 'theirs' })
    const remote = Object.assign(document.createElement('span'), { className: 'dshRemoteAccountEntry' })
    const order = (): string[] => Array.from(row.children, (child) => child.id || child.className)
    row.append(remote)
    placeInRow(row, host)
    placeInRow(row, other)
    const settled = ['ours', 'theirs', 'dshRemoteAccountEntry']
    expect(order()).toEqual(settled)
    placeInRow(row, host)
    expect(order()).toEqual(settled)
    placeInRow(row, other)
    expect(order()).toEqual(settled)
  })

  it('prefers the native row and skips hidden or rail rows', () => {
    const root = document.createElement('div')
    root.innerHTML = `<div class="x_settingsArea_1">
      <div class="x_triggerRow_1" id="hidden"></div>
      <div class="bt-settings-row" id="rail" data-rail></div>
      <div class="bt-settings-row" id="bot"></div>
    </div>`
    for (const id of ['rail', 'bot']) laidOut(root.querySelector(`#${id}`) ?? root)
    expect(findAccountRow(root)?.id).toBe('bot')
    laidOut(root.querySelector('#hidden') ?? root)
    expect(findAccountRow(root)?.id).toBe('hidden')
    expect(findAccountRow(document.createElement('div'))).toBeNull()
  })

  it('moves the expanded rings into the account row', async () => {
    document.body.innerHTML = '<div class="s_settingsArea_1"><div class="s_triggerRow_1"><span>me</span></div></div>'
    laidOut(document.querySelector('[class*="triggerRow"]') ?? document.body)
    await renderRings([claude], { wide: true })
    await flush()
    const row = document.querySelector('[class*="triggerRow"]')
    expect(row?.querySelector('.dsh-pu-host .dsh-pu[data-in-row]')).not.toBeNull()
    expect(
      within(row instanceof HTMLElement ? row : document.body).getByRole('button', { name: /^Claude/ }),
    ).toBeDefined()
  })
})
