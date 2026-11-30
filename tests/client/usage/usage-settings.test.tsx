// @vitest-environment jsdom
/// <reference lib="dom" />

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createUsageStore, registerUsage, startPolling } from '../../../src/client/usage/index.ts'
import type { UsageContext } from '../../../src/client/usage/index.ts'
import { UsageSettingsSection } from '../../../src/client/usage/usage-settings-section.tsx'
import { DISABLED_STORAGE_KEY, UsageStore } from '../../../src/client/usage/usage-store.ts'

const RULES = '/dsh-ccgui/usage/egress-rules'
const json = (body: unknown, status = 200): Response => Response.json(body, { status })
const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
  })
}

const live: UsageStore[] = []
afterEach(() => {
  cleanup()
  for (const store of live.splice(0)) store.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

interface Server {
  rules: Record<string, string>
  autoDetect: boolean
  failLoad: boolean
  saveCode?: string
}

function settingsStore(server: Server, storage = new Map<string, string>()) {
  const posts: unknown[] = []
  const store = new UsageStore({
    fetch: async (url, init) => {
      if (url !== RULES) return json({ providers: [] })
      if (init.method !== 'POST') return server.failLoad ? new Response(null, { status: 401 }) : settingsReply(server)
      const body = JSON.parse(typeof init.body === 'string' ? init.body : 'null') as Record<string, unknown>
      posts.push(body)
      if (server.saveCode) return json({ ok: false, code: server.saveCode }, 400)
      // The fake Host keeps what it saved, as the real one does.
      Object.assign(
        server,
        typeof body.autoDetect === 'boolean'
          ? { autoDetect: body.autoDetect }
          : { rules: { ...server.rules, [String(body.provider)]: String(body.expression).trim() } },
      )
      return settingsReply(server)
    },
    storage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => void storage.set(key, value) },
    newKey: () => 'key-00000001',
  })
  live.push(store)
  return { store, posts, storage }
}
const settingsReply = (server: Server): Response =>
  json({ ok: true, rules: server.rules, autoDetect: server.autoDetect })

describe('UsageSettingsSection', () => {
  it('switches providers on and off and keeps the choice in this browser', async () => {
    const server = { rules: { claude: '', codex: '' }, autoDetect: true, failLoad: false }
    const { store, storage } = settingsStore(server)
    render(<UsageSettingsSection store={store} />)
    await flush()
    const codex = screen.getByRole('switch', { name: '显示 Codex 额度' })
    expect(codex.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(codex)
    expect(screen.getByRole('switch', { name: '显示 Codex 额度' }).getAttribute('aria-checked')).toBe('false')
    expect(storage.get(DISABLED_STORAGE_KEY)).toBe('["codex"]')
    expect(screen.getByText(/关闭服务后，不再查询用量/)).toBeDefined()
  })

  it('reports a provider switch that could not be saved', async () => {
    const store = new UsageStore({
      fetch: () => Promise.resolve(json({ ok: true, rules: { claude: '', codex: '' }, autoDetect: true })),
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota')
        },
      },
      newKey: () => 'key-00000001',
    })
    live.push(store)
    render(<UsageSettingsSection store={store} />)
    fireEvent.click(screen.getByRole('switch', { name: '显示 Claude 额度' }))
    expect(screen.getByRole('alert').textContent).toBe('无法保存额度显示设置。')
    await flush()
  })

  it('loads the egress settings on open, retries a failed load, and saves the auto-detect switch', async () => {
    const server = { rules: { claude: '', codex: 'country != "US"' }, autoDetect: true, failLoad: true }
    const { store, posts } = settingsStore(server)
    render(<UsageSettingsSection store={store} />)
    expect(screen.getByText('正在加载出口规则…')).toBeDefined()
    await flush()
    expect(screen.getByText('无法加载出口规则。')).toBeDefined()
    const auto = screen.getByRole('switch', { name: '自动探测出口 IP' })
    expect(auto instanceof HTMLButtonElement && auto.disabled).toBe(true)
    server.failLoad = false
    fireEvent.click(screen.getByRole('button', { name: '重试加载规则' }))
    await flush()
    expect(screen.getByLabelText<HTMLInputElement>('Codex 出口规则').value).toBe('country != "US"')
    fireEvent.click(screen.getByRole('switch', { name: '自动探测出口 IP' }))
    await flush()
    expect(posts).toEqual([{ autoDetect: false }])
    expect(screen.getByRole('switch', { name: '自动探测出口 IP' }).getAttribute('aria-checked')).toBe('false')
  })

  it('saves a rule with its button or Enter, and shows why a rule is refused', async () => {
    const server: Server = { rules: { claude: '', codex: '' }, autoDetect: true, failLoad: false }
    const { store, posts } = settingsStore(server)
    render(<UsageSettingsSection store={store} />)
    await flush()
    const input = screen.getByLabelText<HTMLInputElement>('Claude 出口规则')
    const save = screen.getByRole('button', { name: '保存 Claude 出口规则' })
    expect(save instanceof HTMLButtonElement && save.disabled).toBe(true)
    fireEvent.change(input, { target: { value: 'country == "DE"' } })
    fireEvent.click(screen.getByRole('button', { name: '保存 Claude 出口规则' }))
    await flush()
    expect(posts).toEqual([{ provider: 'claude', expression: 'country == "DE"' }])
    expect(screen.getByText('规则已保存。').getAttribute('role')).toBe('status')
    expect(input.value).toBe('country == "DE"')

    server.saveCode = 'invalid-rule'
    const codex = screen.getByLabelText<HTMLInputElement>('Codex 出口规则')
    fireEvent.change(codex, { target: { value: 'nonsense' } })
    const form = codex.closest('form')
    if (form) fireEvent.submit(form)
    await flush()
    expect(within(form ?? document.body).getByRole('alert').textContent).toBe('规则无效，请参照示例检查语法和取值。')
    expect(codex.getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(codex, { target: { value: 'country == "US"' } })
    expect(within(form ?? document.body).queryByRole('alert')).toBeNull()
  })

  it('stops a rule longer than the Host takes before sending it', async () => {
    const server = { rules: { claude: '', codex: '' }, autoDetect: true, failLoad: false }
    const { store, posts } = settingsStore(server)
    render(<UsageSettingsSection store={store} />)
    await flush()
    const input = screen.getByLabelText<HTMLInputElement>('Claude 出口规则')
    fireEvent.change(input, { target: { value: 'a'.repeat(513) } })
    fireEvent.click(screen.getByRole('button', { name: '保存 Claude 出口规则' }))
    await flush()
    expect(posts).toEqual([])
    expect(screen.getByText('最多输入 512 个字符。')).toBeDefined()
  })
})

describe('registration and polling', () => {
  function context() {
    const effects: (() => void)[] = []
    const registered: { options: { name: string; id: string; inject(): unknown }; component: unknown }[] = []
    const ctx: UsageContext = {
      effect: (run) => {
        effects.push(run())
      },
      slots: {
        inject: (_name, add) => {
          add()
        },
        register: (options, component) => {
          registered.push({ options, component })
          return undefined
        },
      },
    }
    return { ctx, effects, registered }
  }

  it('puts the rings in the sidebar footer and polls every five minutes while visible', async () => {
    vi.useFakeTimers()
    const fetchFn = vi.fn(() => Promise.resolve(json({ providers: [] })))
    const store = createUsageStore(fetchFn, { getItem: () => null, setItem: () => undefined })
    live.push(store)
    const { ctx, effects, registered } = context()
    registerUsage(ctx, store)
    expect(registered.map(({ options }) => [options.name, options.id])).toEqual([
      ['sidebar.footer.action', 'dsh-ccgui.usage'],
    ])
    expect(registered[0]?.options.inject()).toEqual({ store })
    expect(fetchFn).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(fetchFn).toHaveBeenCalledTimes(2)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(fetchFn).toHaveBeenCalledTimes(2)
    // Coming back after a missed poll catches up at once.
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(fetchFn).toHaveBeenCalledTimes(3)
    for (const stop of effects) stop()
    expect(store.isDisposed()).toBe(true)
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(fetchFn).toHaveBeenCalledTimes(3)
  })

  it('makes hex reset keys where randomUUID is missing (pages served over plain HTTP)', async () => {
    const real = crypto
    vi.stubGlobal('crypto', { getRandomValues: (array: Uint8Array) => real.getRandomValues(array) })
    const bodies: string[] = []
    const fetchFn = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && typeof init.body === 'string') bodies.push(init.body)
      return Promise.resolve(json({ ok: true, outcome: 'reset' }))
    })
    const store = createUsageStore(fetchFn, { getItem: () => null, setItem: () => undefined })
    live.push(store)
    await store.resetCodex('c-1')
    vi.unstubAllGlobals()
    const body = JSON.parse(bodies[0] ?? '{}') as { idempotencyKey?: string }
    expect(body.idempotencyKey).toMatch(/^[0-9a-f]{32}$/)
  })

  it('follows the switches another window makes', () => {
    const fetchFn = vi.fn(() => Promise.resolve(json({ providers: [] })))
    const store = createUsageStore(fetchFn, { getItem: () => null, setItem: () => undefined })
    live.push(store)
    const stop = startPolling(store)
    window.dispatchEvent(new StorageEvent('storage', { key: DISABLED_STORAGE_KEY, newValue: '["claude"]' }))
    expect(store.getSnapshot().disabled).toEqual(['claude'])
    window.dispatchEvent(new StorageEvent('storage', { key: 'other', newValue: '[]' }))
    expect(store.getSnapshot().disabled).toEqual(['claude'])
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }))
    expect(store.getSnapshot().disabled).toEqual([])
    stop()
  })
})
