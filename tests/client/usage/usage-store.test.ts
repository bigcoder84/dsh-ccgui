import { afterEach, describe, expect, it } from 'vitest'
import { DISABLED_STORAGE_KEY, UsageStore } from '../../../src/client/usage/usage-store.ts'
import type { UsageStorage } from '../../../src/client/usage/usage-store.ts'
import { visibleQuota, egressFeedback, ringPresentation } from '../../../src/client/usage/usage-model.ts'
import { t } from '../../../src/client/usage/usage-text.ts'
import type { EgressObservation, UsageSnapshot } from '../../../src/client/usage/usage-types.ts'

const SNAPSHOT = '/dsh-ccgui/usage/snapshot'
const ALL = `${SNAPSHOT}?providers=claude,codex`
const RULES = '/dsh-ccgui/usage/egress-rules'
const REFRESH = '/dsh-ccgui/usage/egress-refresh'
const RESET = '/dsh-ccgui/usage/codex-reset'

const ready = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

type Reply = (url: string, init: RequestInit) => Response | Promise<Response>
type Fetched = [url: string, credentials: unknown, method: string, body: string | undefined, contentType: unknown]

interface Options {
  readonly storage?: Map<string, string>
  readonly failWrites?: boolean
  readonly timeout?: (ms: number) => AbortSignal
}

const live: UsageStore[] = []
afterEach(() => {
  for (const store of live.splice(0)) store.dispose()
})

/** A store over a scripted fetch; like the plugin's start, it polls once right away. */
function install(reply: Reply, { storage = new Map<string, string>(), failWrites = false, timeout }: Options = {}) {
  const fetches: Fetched[] = []
  const memory: UsageStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => {
      if (failWrites) throw new Error('quota')
      storage.set(key, value)
    },
  }
  const store = new UsageStore({
    fetch: async (url, init) => {
      const headers = init.headers as Record<string, string> | undefined
      fetches.push([
        url,
        init.credentials,
        init.method ?? 'GET',
        typeof init.body === 'string' ? init.body : undefined,
        headers?.['content-type'],
      ])
      return reply(url, init)
    },
    storage: memory,
    newKey: () => crypto.randomUUID(),
    timeout,
  })
  live.push(store)
  void store.load()
  return { store, fetches, storage, providers: () => store.getSnapshot().providers }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

const snapshot = (provider: string, extra: Partial<UsageSnapshot> = {}): UsageSnapshot => ({
  provider,
  status: 'ok',
  fetchedAt: '',
  limits: [],
  lines: [],
  ...extra,
})
const claudeOnly = { providers: [snapshot('claude', { limits: [{ window: '5h', usedPercent: 30 }] })] }
const both = { providers: [snapshot('claude'), snapshot('codex')] }
const json = (body: unknown, status = 200): Response => Response.json(body, { status })
const expression = 'country == "DE" && ip == "203.0.113.7"'
const originalRules = { claude: '', codex: 'country != "US"' }
const settingsReply = (rules = originalRules, autoDetect = true): Response => json({ ok: true, rules, autoDetect })
const observation = (minute: string, ip?: string, host = 'claude.ai'): EgressObservation => ({
  host,
  checkedAt: `2026-11-22T02:${minute}:00.000Z`,
  ...(ip ? { ip, country: 'DE' } : {}),
})
const replyWithEgress = (egress: EgressObservation, usage?: UsageSnapshot): Response =>
  json({ ok: true, egress, snapshot: usage })

describe('polling', () => {
  it('asks the snapshot route for every enabled provider', async () => {
    const app = install(() => json(claudeOnly))
    await ready()
    expect(app.fetches.map((entry) => entry.slice(0, 2))).toEqual([[ALL, 'same-origin']])
    expect(app.providers()).toEqual(claudeOnly.providers)
    void app.store.load()
    await ready()
    expect(app.fetches).toHaveLength(2)
    expect(app.store.lastLoad).toBeGreaterThan(0)
  })

  it('keeps the previous rings when the route fails', async () => {
    let fail = false
    const app = install(() => (fail ? new Response('no', { status: 500 }) : json(claudeOnly)))
    await ready()
    fail = true
    await app.store.load()
    expect(app.providers()).toEqual(claudeOnly.providers)
  })

  it('drops a provider the reply leaves out, and ignores malformed entries', async () => {
    let body: unknown = both
    const app = install(() => json(body))
    await ready()
    body = { providers: [snapshot('claude'), { provider: 'codex', status: 'ok' }] }
    await app.store.load()
    expect(app.providers()).toEqual([snapshot('claude')])
  })

  it('stops for good once disposed', async () => {
    const app = install(() => json(both))
    await ready()
    app.store.dispose()
    await app.store.load()
    expect(app.fetches).toHaveLength(1)
    expect(app.store.isDisposed()).toBe(true)
  })
})

describe('provider switches', () => {
  it('stop requesting a disabled provider, and send nothing with everything off', async () => {
    const app = install(() => json(both))
    await ready()
    const { store } = app
    store.setEnabled('codex', false)
    expect(store.getSnapshot().disabled).toEqual(['codex'])
    expect(app.providers().map((p) => p.provider)).toEqual(['claude'])
    await ready()
    expect(app.fetches.at(-1)?.slice(0, 2)).toEqual([`${SNAPSHOT}?providers=claude`, 'same-origin'])
    // A stale codex in a reply is dropped.
    expect(app.providers().map((p) => p.provider)).toEqual(['claude'])
    expect(app.storage.get(DISABLED_STORAGE_KEY)).toBe('["codex"]')

    store.setEnabled('claude', false)
    const count = app.fetches.length
    await ready()
    await store.load()
    expect(app.fetches).toHaveLength(count)
    expect(app.providers()).toEqual([])

    store.setEnabled('codex', true)
    await ready()
    expect(app.fetches.at(-1)?.[0]).toBe(`${SNAPSHOT}?providers=codex`)
    store.setEnabled('nope', false)
    expect(store.getSnapshot().disabled).toEqual(['claude'])
    // Applying the same list again changes nothing.
    const before = app.fetches.length
    store.applyDisabled(['claude'])
    await ready()
    expect(app.fetches).toHaveLength(before)
  })

  it('are read at start, follow other windows, and report a failed save', async () => {
    const app = install(() => json(both), { storage: new Map([[DISABLED_STORAGE_KEY, '["claude","x"]']]) })
    await ready()
    expect(app.fetches.map((entry) => entry.slice(0, 2))).toEqual([[`${SNAPSHOT}?providers=codex`, 'same-origin']])
    app.store.applyDisabled([])
    await ready()
    expect(app.fetches.at(-1)?.[0]).toBe(ALL)

    const broken = install(() => json(both), { failWrites: true })
    broken.store.setEnabled('codex', false)
    expect(broken.store.getSnapshot().saveFailed).toBe(true)
    expect(broken.store.getSnapshot().disabled).toEqual([])
  })

  it('clear a reported failure on the next successful save', async () => {
    let fail = true
    const storage = new Map<string, string>()
    const app = install(() => json(both), { storage })
    const original = storage.set.bind(storage)
    storage.set = (key, value) => {
      if (fail) throw new Error('quota')
      return original(key, value)
    }
    app.store.setEnabled('codex', false)
    expect(app.store.getSnapshot().saveFailed).toBe(true)
    fail = false
    app.store.setEnabled('codex', false)
    expect(app.store.getSnapshot().saveFailed).toBe(false)
    await ready()
  })

  it('default to all on when storage cannot be read', () => {
    const store = new UsageStore({
      fetch: () => Promise.resolve(json(both)),
      storage: {
        getItem: () => {
          throw new Error('blocked')
        },
        setItem: () => undefined,
      },
      newKey: () => 'key-00000000',
    })
    expect(store.getSnapshot().disabled).toEqual([])
  })
})

describe('Codex reset', () => {
  it('posts the chosen credit with a fresh idempotency key, then reads quota again', async () => {
    const app = install((_url, init) => (init.method === 'POST' ? json({ ok: true, outcome: 'reset' }) : json(both)))
    await ready()
    expect(await app.store.resetCodex('c-1')).toEqual({ ok: true, outcome: 'reset' })
    const post = app.fetches.find((entry) => entry[2] === 'POST')
    expect(post?.[0]).toBe(RESET)
    expect(post?.[4]).toBe('application/json')
    const body = JSON.parse(String(post?.[3])) as { creditId: string; idempotencyKey: string }
    expect(body.creditId).toBe('c-1')
    expect(body.idempotencyKey).toMatch(/^[A-Za-z0-9-]{8,100}$/)
    await ready()
    expect(app.fetches.at(-1)?.[2]).toBe('GET')
  })

  it('reports an unknown outcome for a lost reply, and refuses while Codex is off', async () => {
    const offline = install(() => {
      throw new Error('offline')
    })
    expect(await offline.store.resetCodex('c-1')).toEqual({ ok: false, code: 'unknown' })
    const garbled = install((_url, init) => (init.method === 'POST' ? new Response('<html>') : json(both)))
    expect(await garbled.store.resetCodex('c-1')).toEqual({ ok: false, code: 'unknown' })
    const off = install(() => json(both), { storage: new Map([[DISABLED_STORAGE_KEY, '["codex"]']]) })
    expect(await off.store.resetCodex('c-1')).toEqual({ ok: false, code: 'unknown' })
  })

  it('reports an unknown outcome when no key can be made, without posting', async () => {
    const fetches: string[] = []
    const store = new UsageStore({
      fetch: (_url, init) => {
        fetches.push(init.method ?? 'GET')
        return Promise.resolve(json(both))
      },
      storage: { getItem: () => null, setItem: () => undefined },
      newKey: () => {
        throw new Error('no randomness')
      },
    })
    live.push(store)
    await expect(store.resetCodex('c-1')).resolves.toEqual({ ok: false, code: 'unknown' })
    expect(fetches).not.toContain('POST')
  })

  for (const code of ['egress-mismatch', 'egress-unverified']) {
    it(`drops stale Codex quota at once when the reset is refused (${code})`, async () => {
      const stale = snapshot('codex', {
        egress: { host: 'openai.com', country: 'DE' },
        limits: [{ window: '5h', usedPercent: 95 }],
      })
      const egress = { host: 'openai.com', checkedAt: '2026-11-22T02:12:23.000Z' }
      const blocked = snapshot('codex', { status: 'blocked', detail: code, egress, fetchedAt: egress.checkedAt })
      const fresh = deferred<Response>()
      let loads = 0
      const app = install((_url, init) => {
        if (init.method === 'POST') return json({ ok: false, code }, 409)
        return ++loads === 1 ? json({ providers: [snapshot('claude'), stale] }) : fresh.promise
      })
      await ready()
      expect(await app.store.resetCodex('c-1')).toEqual({ ok: false, code })
      expect(app.providers()).toEqual([
        snapshot('claude'),
        { provider: 'codex', status: 'blocked', detail: code, limits: [], lines: [] },
      ])
      expect(app.fetches.at(-1)?.slice(0, 3)).toEqual([ALL, 'same-origin', 'GET'])
      fresh.resolve(json({ providers: [snapshot('claude'), blocked] }))
      await ready()
      expect(app.providers()).toEqual([snapshot('claude'), blocked])
    })
  }

  it('drops an egress refusal that newer settings made moot', async () => {
    const post = deferred<Response>()
    const app = install((url, init) => {
      if (url === RESET) return post.promise
      if (url === RULES) return settingsReply(originalRules, init.method !== 'POST')
      return json(both)
    })
    await ready()
    await app.store.loadRules()
    const reset = app.store.resetCodex('c-1')
    await app.store.setAutoDetect(false)
    post.resolve(json({ ok: false, code: 'egress-mismatch' }, 409))
    expect(await reset).toBeNull()
  })
})

describe('egress settings', () => {
  it('load when the settings open, retry errors, and leave all-off polling idle', async () => {
    let succeed = false
    const app = install(() => (succeed ? settingsReply(originalRules, false) : new Response(null, { status: 401 })), {
      storage: new Map([[DISABLED_STORAGE_KEY, '["claude","codex"]']]),
    })
    await ready()
    expect(app.fetches).toHaveLength(0)
    const { store } = app
    expect(store.getSnapshot().autoDetect).toBe(true)
    await store.setAutoDetect(false)
    // The switch cannot be saved before the settings are loaded.
    expect(app.fetches).toHaveLength(0)
    const pending = store.loadRules()
    expect(store.getSnapshot().ruleLoad).toBe('loading')
    await store.loadRules()
    await pending
    expect(app.fetches.map((entry) => entry.slice(0, 3))).toEqual([[RULES, 'same-origin', 'GET']])
    expect(store.getSnapshot().ruleLoad).toBe('error')
    expect(store.getSnapshot().rules).toBeUndefined()
    succeed = true
    await store.loadRules()
    expect(store.getSnapshot().ruleLoad).toBe('ready')
    expect(store.getSnapshot().autoDetect).toBe(false)
    expect(store.getSnapshot().rules).toEqual(originalRules)
    await store.load()
    expect(app.fetches).toHaveLength(2)
  })

  it('saving a rule hides old quota, reloads, and can clear a rule', async () => {
    let rules = originalRules
    let loads = 0
    const oldReply = deferred<Response>()
    const freshReply = deferred<Response>()
    const observed = { host: 'anthropic.com', checkedAt: '2026-11-22T02:12:23.000Z', ip: '203.0.113.7', country: 'JP' }
    const blocked = snapshot('claude', { status: 'blocked', detail: 'egress-mismatch', egress: observed })
    const app = install((url, init) => {
      if (url === RULES) {
        if (init.method === 'POST') {
          const saved = JSON.parse(typeof init.body === 'string' ? init.body : 'null') as {
            provider: string
            expression: string
          }
          rules = { ...rules, [saved.provider]: saved.expression }
        }
        return settingsReply(rules)
      }
      loads += 1
      if (loads === 2) return oldReply.promise
      if (loads === 3) return freshReply.promise
      if (loads === 4) return json({ providers: [blocked, snapshot('codex')] })
      return json(both)
    })
    await ready()
    const { store } = app
    await store.loadRules()
    void store.load()
    const result = await store.saveRule('claude', expression)
    expect(result).toEqual({ ok: true, rules: { ...originalRules, claude: expression }, autoDetect: true })
    expect(app.fetches.at(-2)).toEqual([
      RULES,
      'same-origin',
      'POST',
      JSON.stringify({ provider: 'claude', expression }),
      'application/json',
    ])
    expect(app.fetches.at(-1)?.slice(0, 3)).toEqual([ALL, 'same-origin', 'GET'])
    const pending = { provider: 'claude', status: 'refreshing', limits: [], lines: [] }
    expect(app.providers()).toEqual([pending, snapshot('codex')])
    // A poll started before the save must not restore old quota.
    oldReply.resolve(json(both))
    await ready()
    expect(app.providers()).toEqual([pending, snapshot('codex')])
    freshReply.resolve(new Response(null, { status: 500 }))
    await ready()
    const [failed] = app.providers()
    expect(failed).toEqual({ ...pending, status: 'refresh-failed' })
    expect(failed && visibleQuota(failed)).toBeNull()
    // The card's retry restores what the Host says.
    await store.load()
    expect(app.providers()).toEqual([blocked, snapshot('codex')])

    await store.saveRule('codex', '')
    expect(JSON.parse(app.fetches.at(-2)?.[3] ?? 'null')).toEqual({ provider: 'codex', expression: '' })
    expect(store.getSnapshot().rules).toEqual({ claude: expression, codex: '' })
  })

  it('caps the rule length here and reports Host errors without changing quota or rules', async () => {
    let code = 'invalid-rule'
    const app = install((url, init) => {
      if (url !== RULES) return json(both)
      return init.method === 'POST' ? json({ ok: false, code }, 400) : settingsReply()
    })
    await ready()
    const { store } = app
    await store.loadRules()
    const initially = app.fetches.length
    expect(await store.saveRule('claude', 'a'.repeat(511) + '🇩🇪')).toEqual({ ok: false, code: 'too-long' })
    expect(app.fetches).toHaveLength(initially)
    for (code of ['invalid-rule', 'invalid-request', 'save-failed']) {
      expect(await store.saveRule('claude', 'a'.repeat(512))).toEqual({ ok: false, code })
      expect(store.getSnapshot().savingRule).toBeNull()
      expect(store.getSnapshot().rules).toEqual(originalRules)
      expect(app.providers()).toEqual(both.providers)
    }
    expect(app.fetches.slice(initially).map((entry) => [entry[0], entry[2]])).toEqual(Array(3).fill([RULES, 'POST']))
    expect(await store.saveRule('nope', '')).toEqual({ ok: false, code: 'invalid-request' })
    // A code the page has no message for cannot confirm the save.
    code = 'teapot'
    expect(await store.saveRule('claude', 'x')).toEqual({ ok: false, code: 'save-unconfirmed' })
  })

  it('saves the auto-detect switch one write at a time, reloads, and drops replies from the old mode', async () => {
    const previous = observation('01', '203.0.113.1', 'chatgpt.com')
    const cached = snapshot('codex', { egress: previous, limits: [{ window: '5h', usedPercent: 80 }] })
    const manual = snapshot('codex', { status: 'manual', quotaManual: true, egress: previous })
    const oldPoll = deferred<Response>()
    const newPoll = deferred<Response>()
    const post = deferred<Response>()
    const oldProbe = deferred<Response>()
    let poll = 0
    let probeSignal: AbortSignal | undefined
    let changed = false
    const app = install((url, init) => {
      if (url === RULES) return init.method === 'POST' ? post.promise : settingsReply(originalRules, !changed)
      if (url === REFRESH) {
        probeSignal = init.signal ?? undefined
        return oldProbe.promise
      }
      poll += 1
      if (poll === 2) return oldPoll.promise
      if (poll === 3) return newPoll.promise
      return json({ providers: [claudeOnly.providers[0], cached] })
    })
    await ready()
    const { store } = app
    await store.loadRules()
    const probing = store.refreshEgress('codex')
    const oldLoading = store.load()
    const saving = store.setAutoDetect(false)
    expect(store.getSnapshot().savingAutoDetect).toBe(true)
    // An unconfirmed choice is not shown.
    expect(store.getSnapshot().autoDetect).toBe(true)
    expect(app.fetches.at(-1)).toEqual([RULES, 'same-origin', 'POST', '{"autoDetect":false}', 'application/json'])
    expect(await store.saveRule('claude', expression)).toEqual({ ok: false, code: 'save-failed' })
    await Promise.all([store.loadRules(), store.setAutoDetect(false), store.refreshEgress('claude')])
    expect(app.fetches.filter((entry) => entry[2] === 'POST')).toHaveLength(2)

    changed = true
    post.resolve(settingsReply(originalRules, false))
    await saving
    expect(store.getSnapshot().autoDetect).toBe(false)
    expect(store.getSnapshot().savingAutoDetect).toBe(false)
    expect(probeSignal?.aborted).toBe(true)
    expect(app.fetches.at(-1)?.slice(0, 3)).toEqual([ALL, 'same-origin', 'GET'])
    // Old quota is hidden, but the last IP stays.
    expect(app.providers()).toEqual([
      { provider: 'claude', status: 'refreshing', limits: [], lines: [] },
      { provider: 'codex', status: 'refreshing', limits: [], lines: [], egress: previous },
    ])
    await store.refreshEgress('codex')
    // A probe cannot interrupt the reload under the new settings.
    expect(app.fetches.filter((entry) => entry[0] === REFRESH)).toHaveLength(1)
    oldPoll.resolve(json({ providers: [claudeOnly.providers[0], cached] }))
    oldProbe.resolve(replyWithEgress(observation('02', '203.0.113.2', 'chatgpt.com'), cached))
    await Promise.all([oldLoading, probing])
    expect(app.providers()[1]?.status).toBe('refreshing')
    expect(store.getSnapshot().egressRefresh).toEqual({})
    newPoll.resolve(json({ providers: [claudeOnly.providers[0], manual] }))
    await ready()
    expect(app.providers()).toEqual([claudeOnly.providers[0], manual])
    expect(ringPresentation(manual, t, 0).summary).toBe('手动更新额度')
    await store.loadRules()
    expect(store.getSnapshot().autoDetect).toBe(false)
    // Reading unchanged settings does not reload quota again.
    expect(poll).toBe(3)
  })

  it('keeps the confirmed switch and quota when saving it fails, and can retry', async () => {
    let fail = true
    const app = install((url, init) => {
      if (url !== RULES) return json(both)
      if (init.method !== 'POST') return settingsReply()
      return fail ? json({ ok: false, code: 'save-failed' }, 500) : settingsReply(originalRules, false)
    })
    await ready()
    const { store } = app
    await store.loadRules()
    await store.setAutoDetect(false)
    expect(store.getSnapshot().autoDetectSaveFailed).toBe(true)
    expect(store.getSnapshot().autoDetect).toBe(true)
    expect(app.providers()).toEqual(both.providers)
    fail = false
    await store.setAutoDetect(false)
    expect(store.getSnapshot().autoDetectSaveFailed).toBe(false)
    expect(store.getSnapshot().autoDetect).toBe(false)
  })
})

describe('manual egress refresh', () => {
  it('keeps quota and shields just that provider from overlapping polls', async () => {
    const original = snapshot('claude', {
      limits: [{ window: '5h', usedPercent: 30 }],
      planName: 'Pro',
      egress: observation('01', '203.0.113.1'),
    })
    const stale = snapshot('claude', { egress: observation('00', '203.0.113.2') })
    const newest = observation('03', '203.0.113.3')
    const before = deferred<Response>()
    const during = deferred<Response>()
    const post = deferred<Response>()
    const codex = (usedPercent: number) => snapshot('codex', { limits: [{ window: '5h', usedPercent }] })
    let poll = 0
    const app = install((url) => {
      if (url === REFRESH) return post.promise
      poll += 1
      if (poll === 1) return json({ providers: [original, codex(10)] })
      return poll === 2 ? before.promise : during.promise
    })
    await ready()
    const { store } = app
    const firstPoll = store.load()
    const probing = store.refreshEgress('claude')
    await store.refreshEgress('claude')
    expect(app.fetches.filter((entry) => entry[0] === REFRESH)).toEqual([
      [REFRESH, 'same-origin', 'POST', '{"provider":"claude"}', 'application/json'],
    ])
    expect(store.getSnapshot().egressRefresh.claude).toBe('pending')
    expect(app.providers()).toEqual([original, codex(10)])
    before.resolve(json({ providers: [stale, codex(20)] }))
    await firstPoll
    expect(app.providers()).toEqual([original, codex(20)])
    const racing = store.load()
    post.resolve(replyWithEgress(newest))
    await probing
    during.resolve(json({ providers: [stale, codex(30)] }))
    await racing
    expect(app.providers()).toEqual([{ ...original, egress: newest }, codex(30)])
    expect(egressFeedback(newest, store.getSnapshot().egressRefresh.claude)).toBe('egressRefreshed')
  })

  it('keeps the observation on a timeout; a retry tells an unknown trace apart and applies rule results', async () => {
    const previous = observation('01', '203.0.113.1')
    const unknown = observation('02')
    const newest = observation('03', '203.0.113.3')
    const initial = snapshot('claude', { limits: [{ window: '5h', usedPercent: 30 }], egress: previous })
    const blocked = snapshot('claude', {
      egress: unknown,
      quotaManual: true,
      status: 'blocked',
      detail: 'egress-unverified',
    })
    const manualQuota = { ...initial, egress: newest, quotaManual: true, limits: [{ window: '5h', usedPercent: 42 }] }
    let probe = 0
    let deadline = new AbortController()
    const app = install(
      (url, init) => {
        if (url !== REFRESH) return json({ providers: [initial, snapshot('codex')] })
        probe += 1
        if (probe === 1) {
          return new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          })
        }
        return probe === 2 ? replyWithEgress(unknown, blocked) : replyWithEgress(newest, manualQuota)
      },
      {
        timeout: (ms) => {
          if (ms !== 90_000) return AbortSignal.timeout(ms)
          deadline = new AbortController()
          return deadline.signal
        },
      },
    )
    await ready()
    const { store } = app
    const attempt = store.refreshEgress('claude')
    expect(store.getSnapshot().egressRefresh.claude).toBe('pending')
    deadline.abort()
    await attempt
    expect(store.getSnapshot().egressRefresh.claude).toBe('error')
    expect(app.providers()[0]).toEqual(initial)
    expect(egressFeedback(previous, 'error')).toBe('egressRefreshFailed')
    await store.refreshEgress('claude')
    // An unknown trace still came back over a working connection.
    expect(store.getSnapshot().egressRefresh.claude).toBe('ok')
    expect(app.providers()[0]).toEqual(blocked)
    expect(egressFeedback(unknown, 'ok')).toBe('egressRefreshUnknown')
    expect(visibleQuota(blocked)).toBeNull()
    await store.refreshEgress('claude')
    const [result] = app.providers()
    expect(result).toEqual(manualQuota)
    // Manual mode shows a successful quota check.
    expect(result && visibleQuota(result)).toBe(result)
  })

  it('stops when a provider is switched off and cannot bring back its stale reply', async () => {
    const old = deferred<Response>()
    const other = deferred<Response>()
    const newest = observation('05', '203.0.113.5')
    const newCodexEgress = observation('06', '203.0.113.6', 'chatgpt.com')
    const stale = snapshot('claude', { status: 'blocked', detail: 'egress-mismatch' })
    const reenabled = snapshot('claude', { limits: [{ window: '5h', usedPercent: 30 }], egress: newest })
    let polls = 0
    let claudeSignal: AbortSignal | undefined
    const app = install((url, init) => {
      if (url === REFRESH) {
        if (
          (JSON.parse(typeof init.body === 'string' ? init.body : 'null') as { provider: string }).provider === 'claude'
        ) {
          claudeSignal = init.signal ?? undefined
          return old.promise
        }
        return other.promise
      }
      polls += 1
      return polls === 1 ? json(both) : json({ providers: [reenabled, snapshot('codex')] })
    })
    await ready()
    const { store } = app
    const pending = store.refreshEgress('claude')
    const otherPending = store.refreshEgress('codex')
    store.setEnabled('claude', false)
    await store.refreshEgress('claude')
    expect(claudeSignal?.aborted).toBe(true)
    expect(app.providers()).toEqual([snapshot('codex')])
    expect(app.fetches.filter((entry) => entry[0] === REFRESH)).toHaveLength(2)
    other.resolve(replyWithEgress(newCodexEgress))
    await otherPending
    expect(app.providers()).toEqual([{ ...snapshot('codex'), egress: newCodexEgress }])
    store.setEnabled('claude', true)
    await ready()
    old.resolve(replyWithEgress(observation('01', '203.0.113.1'), stale))
    await pending
    expect(app.providers()[0]).toEqual(reenabled)
    expect(store.getSnapshot().egressRefresh.claude).toBeUndefined()
  })

  it('refuses unknown providers and replies that are not for the asked provider', async () => {
    const app = install((url) =>
      url === REFRESH ? replyWithEgress(observation('01', '203.0.113.1'), snapshot('codex')) : json(both),
    )
    await ready()
    await app.store.refreshEgress('nope')
    expect(app.fetches.filter((entry) => entry[0] === REFRESH)).toHaveLength(0)
    await app.store.refreshEgress('claude')
    expect(app.store.getSnapshot().egressRefresh.claude).toBe('error')
    expect(app.providers()).toEqual(both.providers)
  })
})
