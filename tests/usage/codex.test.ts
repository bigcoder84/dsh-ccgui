import { describe, expect, it } from 'vitest'
import { CODEX_USAGE_URL, codexAuthPaths, createCodexFetcher } from '../../src/usage/codex.ts'
import { EgressBlockedError } from '../../src/usage/egress-gate.ts'
import type { AppServer } from '../../src/usage/app-server.ts'
import { NOW, cliSession, home, network } from './fetch-fixtures.ts'
import type { Reply } from './fetch-fixtures.ts'

const codexFile = `${home}/.codex/auth.json`
const codexBody = {
  plan_type: 'plus',
  rate_limit: { primary_window: { used_percent: 10, limit_window_seconds: 18000 } },
}

// The usage-API fallback path: the Codex CLI is unavailable.
const noCli: AppServer = async () => {
  throw Object.assign(new Error('codex CLI not found'), { code: 'codex-missing' })
}

function codex({
  files = {},
  replies = [[200, codexBody]],
}: { files?: Record<string, unknown>; replies?: Reply[] } = {}) {
  const store: Record<string, unknown> = { ...files }
  const net = network(replies)
  const fetcher = createCodexFetcher({
    env: {},
    home,
    platform: 'darwin',
    fetchImpl: net.fetchImpl,
    readJson: async (p) => store[p] ?? null,
    readKeychain: async () => null,
    appServer: noCli,
  })
  return { fetcher, store, ...net }
}
const codexAuth = (token: string, account = 'acct') => ({
  tokens: { access_token: token, refresh_token: 'never-used', account_id: account },
})

const appServerRead = (overrides: Record<string, unknown> = {}) => ({
  accountId: 'acct-1',
  rateLimitsByLimitId: {
    codex: {
      primary: { usedPercent: 92, windowDurationMins: 10080, resetsAt: 1795828820 },
      secondary: null,
      credits: { hasCredits: false, balance: null },
      planType: 'plus',
    },
  },
  rateLimitResetCredits: {
    availableCount: 2,
    credits: [
      { id: 'c-late', status: 'available', expiresAt: 1797113884, title: 'Full reset' },
      { id: 'c-used', status: 'redeemed', expiresAt: 1796068068, title: 'Full reset' },
    ],
  },
  ...overrides,
})

const KEY = 'key-12345678'

describe('Codex usage API fallback', () => {
  it('reads auth.json read-only and sends the account header', async () => {
    const { fetcher, calls } = codex({ files: { [codexFile]: codexAuth('t') } })
    const snapshot = await fetcher(NOW)
    expect([snapshot.status, snapshot.planName]).toEqual(['ok', 'Plus'])
    expect(calls).toEqual([{ url: CODEX_USAGE_URL, auth: 'Bearer t', redirect: 'error', account: 'acct' }])
  })

  it('a 401 never redeems the refresh token; it re-reads once then reports expired', async () => {
    const { fetcher, calls } = codex({ files: { [codexFile]: codexAuth('t') }, replies: [[401]] })
    const snapshot = await fetcher(NOW)
    expect([snapshot.status, snapshot.detail]).toEqual(['needs-auth', 'expired'])
    expect(calls.every((c) => c.url === CODEX_USAGE_URL)).toBe(true)
    expect(calls).toHaveLength(1)
  })

  it('picks up a token the CLI rotated between reads', async () => {
    const net = network([[401], [200, codexBody]])
    let first = true
    const fetcher = createCodexFetcher({
      env: {},
      home,
      platform: 'darwin',
      readKeychain: async () => null,
      appServer: noCli,
      readJson: async (p) => {
        if (p !== codexFile) return null
        const token = first ? 'old' : 'new'
        first = false
        return codexAuth(token)
      },
      fetchImpl: net.fetchImpl,
    })
    expect((await fetcher(NOW)).status).toBe('ok')
    expect(net.calls.map((c) => c.auth)).toEqual(['Bearer old', 'Bearer new'])
  })

  it('API-key-only login is unsupported, errors are reported without throwing', async () => {
    const key = codex({ files: { [codexFile]: { OPENAI_API_KEY: 'sk' } } })
    expect([(await key.fetcher(NOW)).detail, key.calls.length]).toEqual(['api-key-only', 0])
    const down = codex({ files: { [codexFile]: codexAuth('t') }, replies: [new Error('offline')] })
    expect([(await down.fetcher(NOW)).status, (await down.fetcher(NOW)).detail]).toEqual(['error', 'unreachable'])
    const failed = codex({ files: { [codexFile]: codexAuth('t') }, replies: [[500]] })
    expect((await failed.fetcher(NOW)).detail).toBe('request-failed')
    const none = codex()
    expect((await none.fetcher(NOW)).detail).toBe('no-credentials')
  })

  it('429 serves the last good values without a new request; the keychain is the last store', async () => {
    const { fetcher, calls } = codex({
      files: { [codexFile]: codexAuth('t') },
      replies: [[200, codexBody], [429]],
    })
    expect((await fetcher(NOW)).status).toBe('ok')
    expect((await fetcher(NOW + 1000)).stale).toBe(true)
    expect((await fetcher(NOW + 2000)).stale).toBe(true)
    expect(calls).toHaveLength(2)

    const keychain = createCodexFetcher({
      env: {},
      home,
      platform: 'darwin',
      readJson: async () => null,
      readKeychain: async ({ service }) => (service === 'Codex Auth' ? JSON.stringify({ OPENAI_API_KEY: 'sk' }) : null),
      appServer: noCli,
    })
    expect((await keychain(NOW)).detail).toBe('api-key-only')
  })

  it('looks for auth.json under CODEX_HOME and XDG_CONFIG_HOME first', () => {
    expect(codexAuthPaths({ CODEX_HOME: '/c', XDG_CONFIG_HOME: '/x' }, home)).toEqual([
      '/c/auth.json',
      '/x/codex/auth.json',
      `${home}/.config/codex/auth.json`,
      `${home}/.codex/auth.json`,
    ])
  })
})

describe('Codex app-server path', () => {
  it('app-server is the primary source; auth.json and the network are never touched', async () => {
    const net = network([[500]])
    const reads: string[] = []
    const { calls, appServer } = cliSession({ 'account/rateLimits/read': appServerRead() })
    const fetcher = createCodexFetcher({
      env: {},
      home,
      platform: 'darwin',
      fetchImpl: net.fetchImpl,
      readKeychain: async () => null,
      readJson: async (path) => {
        reads.push(path)
        return null
      },
      appServer,
    })
    const snapshot = await fetcher(NOW)
    expect([snapshot.status, snapshot.planName, snapshot.limits[0]?.window, snapshot.limits[0]?.usedPercent]).toEqual([
      'ok',
      'Plus',
      'Weekly',
      92,
    ])
    expect(snapshot.resetCredits?.credits.map((c) => [c.id, c.status])).toEqual([
      ['c-late', 'available'],
      ['c-used', 'redeemed'],
    ])
    expect(snapshot.resetCredits?.credits[0]?.expiresAt).toBe(new Date(1797113884 * 1000).toISOString())
    expect('accountId' in snapshot).toBe(false)
    expect([calls.map((c) => c[0]), reads, net.calls]).toEqual([['account/rateLimits/read'], [], []])
  })

  it('falls back to the usage API when the CLI fails or reports no limits', async () => {
    for (const response of [new Error('boom'), appServerRead({ rateLimitsByLimitId: {}, rateLimits: null })]) {
      const net = network([[200, codexBody]])
      const { appServer } = cliSession({ 'account/rateLimits/read': response })
      const fetcher = createCodexFetcher({
        env: {},
        home,
        platform: 'darwin',
        fetchImpl: net.fetchImpl,
        readKeychain: async () => null,
        readJson: async (p) => (p === codexFile ? codexAuth('t') : null),
        appServer,
      })
      expect((await fetcher(NOW)).status).toBe('ok')
      expect(net.calls).toHaveLength(1)
    }
  })

  it('egress: Codex probes before CLI and cannot bypass a blocked guard through HTTP fallback', async () => {
    let checks = 0
    const net = network([[200, codexBody]])
    const { appServer, calls } = cliSession({ 'account/rateLimits/read': new Error('CLI failed') })
    const fetcher = createCodexFetcher({
      env: {},
      home,
      appServer,
      fetchImpl: net.fetchImpl,
      readJson: async (p) => (p === codexFile ? codexAuth('t') : null),
      readKeychain: async () => null,
    })
    const run = fetcher(NOW, async () => {
      expect(calls).toHaveLength(checks)
      if (++checks === 2) throw new EgressBlockedError('egress-mismatch')
    })
    await expect(run).rejects.toMatchObject({ code: 'egress-mismatch' })
    expect(calls).toHaveLength(1)
    expect(net.calls).toHaveLength(0)
  })
})

describe('Codex reset', () => {
  it('re-checks account and credit, then consumes with the idempotency key', async () => {
    const { calls, appServer } = cliSession({
      'account/rateLimits/read': appServerRead(),
      'account/rateLimitResetCredit/consume': { outcome: 'reset' },
    })
    const fetcher = createCodexFetcher({ env: {}, home, appServer })
    await fetcher(NOW)
    const result = await fetcher.consumeReset({ creditId: 'c-late', idempotencyKey: KEY })
    expect(result).toEqual({ ok: true, outcome: 'reset' })
    expect(calls.at(-1)).toEqual(['account/rateLimitResetCredit/consume', { idempotencyKey: KEY, creditId: 'c-late' }])
  })

  it('refuses without spending when the account changed or the credit is not available', async () => {
    const cases: [ReturnType<typeof appServerRead>, string, string][] = [
      [appServerRead({ accountId: 'someone-else' }), 'c-late', 'account-changed'],
      [appServerRead(), 'c-used', 'no-credit'],
      [appServerRead(), 'missing', 'no-credit'],
    ]
    for (const [later, creditId, code] of cases) {
      let first = true
      const session = cliSession({
        'account/rateLimits/read': () => {
          const reply = first ? appServerRead() : later
          first = false
          return reply
        },
      })
      const fetcher = createCodexFetcher({ env: {}, home, appServer: session.appServer })
      await fetcher(NOW)
      expect(await fetcher.consumeReset({ creditId, idempotencyKey: KEY })).toEqual({ ok: false, code })
      expect(session.calls.some((c) => c[0] === 'account/rateLimitResetCredit/consume')).toBe(false)
    }
    // Never shown an account (CLI unavailable at read time): refuse.
    const session = cliSession({ 'account/rateLimits/read': appServerRead() })
    const fetcher = createCodexFetcher({ env: {}, home, appServer: session.appServer })
    expect(await fetcher.consumeReset({ creditId: 'c-late', idempotencyKey: KEY })).toEqual({
      ok: false,
      code: 'account-changed',
    })
  })

  it('unknown outcomes and failures are reported as unknown; concurrent attempts are refused', async () => {
    const weird = cliSession({
      'account/rateLimits/read': appServerRead(),
      'account/rateLimitResetCredit/consume': { outcome: 'surprise' },
    })
    const a = createCodexFetcher({ env: {}, home, appServer: weird.appServer })
    await a(NOW)
    expect(await a.consumeReset({ creditId: 'c-late', idempotencyKey: KEY })).toEqual({ ok: false, code: 'unknown' })

    const lost = cliSession({
      'account/rateLimits/read': appServerRead(),
      'account/rateLimitResetCredit/consume': new Error('timeout'),
    })
    const b = createCodexFetcher({ env: {}, home, appServer: lost.appServer })
    await b(NOW)
    expect(await b.consumeReset({ creditId: 'c-late', idempotencyKey: KEY })).toEqual({ ok: false, code: 'unknown' })

    const gate = Promise.withResolvers<undefined>()
    const slow = cliSession({
      'account/rateLimits/read': appServerRead(),
      'account/rateLimitResetCredit/consume': async () => {
        await gate.promise
        return { outcome: 'reset' }
      },
    })
    const c = createCodexFetcher({ env: {}, home, appServer: slow.appServer })
    await c(NOW)
    const first = c.consumeReset({ creditId: 'c-late', idempotencyKey: 'key-aaaaaaaa' })
    const same = c.consumeReset({ creditId: 'c-late', idempotencyKey: 'key-aaaaaaaa' })
    expect(await c.consumeReset({ creditId: 'c-late', idempotencyKey: 'key-bbbbbbbb' })).toEqual({
      ok: false,
      code: 'busy',
    })
    gate.resolve(undefined)
    expect([await first, await same]).toEqual([
      { ok: true, outcome: 'reset' },
      { ok: true, outcome: 'reset' },
    ])
    expect(slow.calls.filter((call) => call[0] === 'account/rateLimitResetCredit/consume')).toHaveLength(1)
  })

  it('a missing CLI is reported as such', async () => {
    const fetcher = createCodexFetcher({ env: {}, home, appServer: noCli })
    expect(await fetcher.consumeReset({ creditId: 'c-late', idempotencyKey: KEY })).toEqual({
      ok: false,
      code: 'codex-missing',
    })
  })
})
