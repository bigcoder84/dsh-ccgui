import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CLAUDE_USAGE_URL,
  claudeBinaryCandidates,
  createClaudeFetcher,
  nudgeEnv,
  runClaudeAuthStatus,
} from '../../src/usage/claude.ts'
import { execFileText } from '../../src/usage/exec.ts'
import type { ExecOptions } from '../../src/usage/exec.ts'
import { decodeKeychainJson, readJsonFile, readKeychainPassword } from '../../src/usage/credentials.ts'
import { EgressBlockedError } from '../../src/usage/egress-gate.ts'
import type { Env } from '../../src/usage/usage-types.ts'
import { NOW, home, network } from './fetch-fixtures.ts'
import type { Reply } from './fetch-fixtures.ts'

const claudeFile = `${home}/.claude/.credentials.json`
const claudeBody = {
  five_hour: { utilization: 20, resets_at: '2026-11-21T15:00:00Z' },
  seven_day: { utilization: 40 },
}

const claudeRecord = (token: string, extra: Record<string, unknown> = {}) => ({
  claudeAiOauth: {
    accessToken: token,
    refreshToken: `r-${token}`,
    subscriptionType: 'max',
    rateLimitTier: 'default_claude_max_20x',
    ...extra,
  },
})

interface ClaudeSetup {
  files?: Record<string, unknown>
  keychain?: string | null
  replies?: Reply[]
  env?: Env
  /** Files the CLI rewrites when nudged. */
  onNudge?: () => Record<string, unknown>
}

function claude({ files = {}, keychain = null, replies = [[200, claudeBody]], env = {}, onNudge }: ClaudeSetup = {}) {
  const store: Record<string, unknown> = { ...files }
  const net = network(replies)
  const nudges: number[] = []
  const fetcher = createClaudeFetcher({
    env: { USER: 'u', ...env },
    home,
    platform: 'darwin',
    fetchImpl: net.fetchImpl,
    readJson: async (path) => store[path] ?? null,
    readKeychain: async ({ service, account }) =>
      service === 'Claude Code-credentials' && account === 'u' ? keychain : null,
    runAuthStatus: async () => {
      nudges.push(1)
      Object.assign(store, onNudge?.())
    },
  })
  return { fetcher, ...net, nudges }
}

describe('Claude usage fetcher', () => {
  it('reads the keychain item (hex encoded) and maps windows and plan', async () => {
    const hex = Buffer.from(JSON.stringify(claudeRecord('kc'))).toString('hex')
    const { fetcher, calls } = claude({ keychain: hex })
    const snapshot = await fetcher(NOW)
    expect(snapshot.status).toBe('ok')
    expect(snapshot.planName).toBe('Max (20x)')
    expect(snapshot.limits.map((l) => [l.window, l.usedPercent])).toEqual([
      ['5h', 20],
      ['Weekly', 40],
    ])
    expect(calls.map((c) => [c.url, c.auth, c.redirect])).toEqual([[CLAUDE_USAGE_URL, 'Bearer kc', 'error']])
  })

  it('near-expiry delegates refresh to `claude auth status`, then re-reads the store', async () => {
    const { fetcher, calls, nudges } = claude({
      files: { [claudeFile]: claudeRecord('old', { expiresAt: NOW + 60_000 }) },
      onNudge: () => ({ [claudeFile]: claudeRecord('new', { expiresAt: NOW + 3_600_000 }) }),
    })
    expect((await fetcher(NOW)).status).toBe('ok')
    expect(nudges).toHaveLength(1)
    expect(calls.map((c) => c.auth)).toEqual(['Bearer new'])
    expect(calls.every((c) => c.url === CLAUDE_USAGE_URL)).toBe(true)
  })

  it('a 401 nudges the CLI once and retries only with a different token', async () => {
    const rotated = claude({
      files: { [claudeFile]: claudeRecord('a') },
      replies: [[401], [200, claudeBody]],
      onNudge: () => ({ [claudeFile]: claudeRecord('b') }),
    })
    expect((await rotated.fetcher(NOW)).status).toBe('ok')
    expect(rotated.calls.map((c) => c.auth)).toEqual(['Bearer a', 'Bearer b'])

    const unchanged = claude({ files: { [claudeFile]: claudeRecord('a') }, replies: [[401]] })
    const snapshot = await unchanged.fetcher(NOW)
    expect([snapshot.status, snapshot.detail]).toEqual(['error', 'claude-http-401'])
    expect(unchanged.calls).toHaveLength(1)
    expect(unchanged.nudges).toHaveLength(1)
  })

  it('an expired local credential is reported only when there is no request failure', async () => {
    const expired = claudeRecord('expired', { expiresAt: NOW })
    const local = claude({ files: { [claudeFile]: expired } })
    const snapshot = await local.fetcher(NOW)
    expect([snapshot.status, snapshot.detail]).toEqual(['needs-auth', 'claude-credential-expired'])
    expect(local.calls).toHaveLength(0)
    expect(local.nudges).toHaveLength(1)

    const mixed = claude({
      files: { [claudeFile]: claudeRecord('current') },
      keychain: JSON.stringify(expired),
      replies: [[403]],
    })
    expect((await mixed.fetcher(NOW)).detail).toBe('claude-http-403')
    expect(mixed.calls).toHaveLength(1)
    expect(mixed.nudges).toHaveLength(1)
  })

  it('reports the retried HTTP status without exposing the response body', async () => {
    const { fetcher, calls } = claude({
      files: { [claudeFile]: claudeRecord('a') },
      replies: [[401], [403, { reason: 'raw provider message' }]],
      onNudge: () => ({ [claudeFile]: claudeRecord('b') }),
    })
    expect(await fetcher(NOW)).toStrictEqual({
      provider: 'claude',
      fetchedAt: new Date(NOW).toISOString(),
      status: 'error',
      detail: 'claude-http-403',
      limits: [],
      lines: [],
    })
    expect(calls.map((call) => call.auth)).toEqual(['Bearer a', 'Bearer b'])
  })

  it('keeps transport failures separate from other query failures', async () => {
    const cases: [Reply, string][] = [
      [
        new TypeError('raw network error', {
          cause: Object.assign(new Error('raw socket error'), { code: 'ECONNRESET' }),
        }),
        'claude-unreachable',
      ],
      [new DOMException('raw timeout error', 'TimeoutError'), 'claude-unreachable'],
      [new TypeError('raw invalid header error'), 'claude-request-failed'],
      [new Error('unexpected failure'), 'claude-request-failed'],
      [[500, { error: 'raw provider error' }], 'claude-request-failed'],
    ]
    for (const [reply, detail] of cases) {
      const app = claude({ files: { [claudeFile]: claudeRecord('a') }, replies: [reply] })
      const snapshot = await app.fetcher(NOW)
      expect([snapshot.status, snapshot.detail]).toEqual(['error', detail])
      expect(JSON.stringify(snapshot)).not.toMatch(/raw|unexpected/)
      expect(app.nudges).toHaveLength(0)
    }
  })

  it('429 serves the last good values during cooldown without new requests', async () => {
    const { fetcher, calls } = claude({
      files: { [claudeFile]: claudeRecord('a') },
      replies: [
        [200, claudeBody],
        [429, {}, { 'retry-after': '600' }],
      ],
    })
    expect((await fetcher(NOW)).status).toBe('ok')
    const limited = await fetcher(NOW + 1000)
    expect([limited.status, limited.stale, limited.detail]).toEqual(['ok', true, 'rate-limited'])
    expect(limited.limits[0]?.usedPercent).toBe(20)
    const cooled = await fetcher(NOW + 5 * 60_000)
    expect(cooled.stale).toBe(true)
    expect(calls).toHaveLength(2)
  })

  it('a first 429 without a last good value backs off with an error, by date or exponentially', async () => {
    const retryAt = new Date(NOW + 10 * 60_000).toUTCString()
    const { fetcher, calls } = claude({
      files: { [claudeFile]: claudeRecord('a') },
      replies: [[429, {}, { 'retry-after': retryAt }], [429], [429, {}, { 'retry-after': 'soon' }]],
    })
    const first = await fetcher(NOW)
    expect([first.status, first.detail, first.retryAt]).toEqual([
      'error',
      'rate-limited',
      new Date(NOW + 600_000).toISOString(),
    ])
    const second = await fetcher(NOW + 600_000)
    expect(second.retryAt).toBe(new Date(NOW + 600_000 + 10 * 60_000).toISOString())
    const third = await fetcher(NOW + 1_800_000)
    expect(third.retryAt).toBe(new Date(NOW + 1_800_000 + 20 * 60_000).toISOString())
    expect(calls).toHaveLength(3)
  })

  it('unsupported auth modes and missing logins never hit the network', async () => {
    const env = claude({ env: { CLAUDE_CODE_OAUTH_TOKEN: 'x' } })
    expect([(await env.fetcher(NOW)).status, env.calls.length]).toEqual(['unsupported', 0])
    const scope = claude({ files: { [claudeFile]: claudeRecord('a', { scopes: ['user:inference'] }) } })
    const scoped = await scope.fetcher(NOW)
    expect([scoped.status, scoped.detail, scope.calls.length]).toEqual(['unsupported', 'missing-scope', 0])
    const spaced = claude({ files: { [claudeFile]: claudeRecord('a', { scope: 'user:inference user:profile' }) } })
    expect((await spaced.fetcher(NOW)).status).toBe('ok')
    const none = claude()
    expect([(await none.fetcher(NOW)).detail, none.calls.length]).toEqual(['no-credentials', 0])
  })

  it('CLAUDE_CONFIG_DIR selects its own file and hashed keychain service', async () => {
    const services: string[] = []
    const fetcher = createClaudeFetcher({
      env: { CLAUDE_CONFIG_DIR: '/cfg' },
      home,
      platform: 'darwin',
      fetchImpl: network([[200, claudeBody]]).fetchImpl,
      readJson: async (path) => (path === '/cfg/.credentials.json' ? claudeRecord('cfg') : null),
      readKeychain: async ({ service }) => {
        services.push(service)
        return null
      },
      runAuthStatus: async () => undefined,
    })
    expect((await fetcher(NOW)).status).toBe('ok')
    expect(services[0]).toMatch(/^Claude Code-credentials-[0-9a-f]{8}$/)
  })

  it('a failing nudge still counts, and its cooldown keeps the CLI from re-spawning', async () => {
    let nudges = 0
    const fetcher = createClaudeFetcher({
      env: {},
      home,
      platform: 'darwin',
      fetchImpl: network([[200, claudeBody]]).fetchImpl,
      readJson: async () => claudeRecord('a', { expiresAt: NOW }),
      readKeychain: async () => null,
      runAuthStatus: async () => {
        nudges++
        throw new Error('claude CLI not found')
      },
    })
    expect((await fetcher(NOW)).detail).toBe('claude-credential-expired')
    expect((await fetcher(NOW + 1000)).detail).toBe('claude-credential-expired')
    expect(nudges).toBe(1)
  })

  it('egress: Claude checks before its auth nudge and the quota retry after a 401', async () => {
    const { fetcher, calls, nudges } = claude({
      files: { [claudeFile]: claudeRecord('before') },
      replies: [[401], [200, claudeBody]],
      onNudge: () => ({ [claudeFile]: claudeRecord('after') }),
    })
    let checks = 0
    const run = fetcher(NOW, async () => {
      checks++
      if (checks === 3) throw new EgressBlockedError('egress-unverified')
    })
    await expect(run).rejects.toMatchObject({ code: 'egress-unverified' })
    expect(checks).toBe(3)
    expect(nudges).toHaveLength(1)
    expect(calls.map((call) => call.auth)).toEqual(['Bearer before'])
  })
})

describe('credential helpers', () => {
  it('decodeKeychainJson accepts raw JSON, hex and 0x-hex, rejects junk', () => {
    const hex = Buffer.from('{"a":1}').toString('hex')
    expect(decodeKeychainJson('{"a":1}')).toEqual({ a: 1 })
    expect(decodeKeychainJson(hex)).toEqual({ a: 1 })
    expect(decodeKeychainJson(`0x${hex}`)).toEqual({ a: 1 })
    expect(decodeKeychainJson('zz')).toBeNull()
    expect(decodeKeychainJson(undefined)).toBeNull()
  })

  it('reads the keychain only on macOS, through /usr/bin/security, and treats failures as no login', async () => {
    const runs: [string, readonly string[]][] = []
    const run = async (file: string, args: readonly string[]) => {
      runs.push([file, args])
      return { stdout: ' secret \n' }
    }
    expect(await readKeychainPassword({ service: 's', platform: 'linux', run })).toBeNull()
    expect(await readKeychainPassword({ service: 's', account: 'u', platform: 'darwin', run })).toBe('secret')
    expect(runs).toEqual([['/usr/bin/security', ['find-generic-password', '-s', 's', '-w', '-a', 'u']]])
    const empty = async () => ({ stdout: '  ' })
    expect(await readKeychainPassword({ service: 's', platform: 'darwin', run: empty })).toBeNull()
    const denied = async (): Promise<{ stdout: string }> => {
      throw new Error('denied')
    }
    expect(await readKeychainPassword({ service: 's', platform: 'darwin', run: denied })).toBeNull()
    expect(await readJsonFile('/nonexistent/usage-test.json')).toBeNull()
  })

  it('claude CLI lookup prefers fixed dirs, ignores relative PATH entries, and passes a minimal env', () => {
    const candidates = claudeBinaryCandidates({ PATH: '.:bin::/custom/bin:/opt/homebrew/bin' }, home)
    expect(candidates[0]).toBe('/opt/homebrew/bin/claude')
    expect(candidates.at(-1)).toBe('/custom/bin/claude')
    expect(candidates.every((path) => path.startsWith('/'))).toBe(true)
    expect(candidates.filter((path) => path === '/opt/homebrew/bin/claude')).toHaveLength(1)
    const env = nudgeEnv(
      {
        USER: 'u',
        HTTPS_PROXY: 'http://proxy',
        DEEPSEEK_API_KEY: 'secret',
        PATH: '.:/evil',
        CLAUDE_CONFIG_DIR: '/cfg',
      },
      home,
    )
    expect(env).toEqual({
      USER: 'u',
      CLAUDE_CONFIG_DIR: '/cfg',
      HTTPS_PROXY: 'http://proxy',
      HOME: home,
      PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    })
  })
})

describe('claude auth status nudge', () => {
  it('runs the first installed candidate with a minimal env, and fails when none is installed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'usage-claude-'))
    const binary = join(dir, 'claude')
    writeFileSync(binary, '#!/bin/sh\n', { mode: 0o755 })
    const runs: [string, readonly string[], ExecOptions][] = []
    const run = async (file: string, args: readonly string[], options: ExecOptions) => {
      runs.push([file, args, options])
      return { stdout: '' }
    }
    const env = { USER: 'u', DEEPSEEK_API_KEY: 'secret' }
    await runClaudeAuthStatus([join(dir, 'missing'), binary], { env, home: dir }, run)
    expect(runs).toHaveLength(1)
    expect(runs[0]?.[0]).toBe(realpathSync(binary))
    expect(runs[0]?.[1]).toEqual(['auth', 'status'])
    expect(runs[0]?.[2]).toMatchObject({ cwd: dir, env: { USER: 'u', HOME: dir } })
    expect(runs[0]?.[2].env?.DEEPSEEK_API_KEY).toBeUndefined()
    await expect(runClaudeAuthStatus([join(dir, 'missing')], { env, home: dir }, run)).rejects.toThrow(/not found/)
  })

  it('runs a real binary through execFile and reads its output', async () => {
    const { stdout } = await execFileText(process.execPath, ['-e', 'process.stdout.write("hi")'], {
      timeout: 10_000,
      maxBuffer: 1024,
    })
    expect(stdout).toBe('hi')
  })
})
