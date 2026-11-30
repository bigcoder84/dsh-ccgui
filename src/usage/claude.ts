/**
 * Claude usage fetcher, ported from Synara (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * apps/server/src/providerUsage/providers/claude.ts.
 *
 * Reads the Claude Code OAuth token read-only (~/.claude/.credentials.json or the macOS keychain).
 * Token freshness is delegated to the Claude CLI via `claude auth status`: Anthropic rotates the
 * single-use refresh token on every redemption, so this process never calls the token endpoint.
 * @module dsh-ccgui/usage/claude
 */

import { access, constants, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { claudeKeychainService, decodeKeychainJson, readJsonFile, readKeychainPassword } from './credentials.ts'
import type { ReadKeychain } from './credentials.ts'
import { execFileText } from './exec.ts'
import type { ExecFile } from './exec.ts'
import { ClaudeFetch } from './claude-fetch.ts'
import type { ClaudeCreds, ClaudeSource } from './claude-fetch.ts'
import { createRateLimitResilience, fetchJson } from './http.ts'
import type { JsonReply } from './http.ts'
import { asFiniteNumber, asRecord, asString, buildSnapshot } from './parse-values.ts'
import { claudePlanName } from './parse.ts'
import type { BeforeQuery, Env, FetchImpl, UsageFetcher } from './usage-types.ts'

export const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const AUTH_NUDGE_TIMEOUT_MS = 20_000
const AUTH_NUDGE_MAX_BUFFER = 256 * 1024
// Bounds how often a *failing* nudge (logged out, missing binary) can re-spawn the CLI.
const AUTH_NUDGE_COOLDOWN_MS = 5 * 60 * 1000
const NUDGE_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
// Only what the CLI needs to find its store and reach the network; Harness secrets stay behind.
const NUDGE_ENV_KEYS = [
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_SECURESTORAGE_CONFIG_DIR',
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'https_proxy',
  'http_proxy',
  'no_proxy',
  'all_proxy',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
]

function readScopes(oauth: Readonly<Record<string, unknown>> | null): string[] {
  if (Array.isArray(oauth?.scopes)) return (oauth.scopes as unknown[]).filter((scope) => typeof scope === 'string')
  return asString(oauth?.scope)?.split(/\s+/).filter(Boolean) ?? []
}

function readClaudeCreds(record: unknown, source: ClaudeSource): ClaudeCreds | null {
  const oauth = asRecord(asRecord(record)?.claudeAiOauth)
  const accessToken = asString(oauth?.accessToken)
  if (!accessToken) return null
  return {
    accessToken,
    source,
    refreshToken: asString(oauth?.refreshToken),
    expiresAtMs: asFiniteNumber(oauth?.expiresAt),
    planName: claudePlanName(oauth?.subscriptionType, oauth?.rateLimitTier),
    scopes: readScopes(oauth),
  }
}

/** Well-known install locations first; PATH only contributes absolute entries, last. */
export function claudeBinaryCandidates(env: Env, home: string): string[] {
  const fixed = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.local', 'bin'),
    join(home, '.claude', 'local'),
    join(home, '.npm-global', 'bin'),
  ]
  const fromPath = (env.PATH ?? '').split(delimiter).filter((dir) => isAbsolute(dir))
  return [...new Set([...fixed, ...fromPath])].map((dir) => join(dir, 'claude'))
}

export function nudgeEnv(env: Env, home: string): Record<string, string> {
  const picked = Object.fromEntries(
    NUDGE_ENV_KEYS.flatMap((key) => {
      const value = env[key]
      return value ? [[key, value]] : []
    }),
  )
  return { ...picked, HOME: home, PATH: NUDGE_PATH }
}

type RunAuthStatus = (input: { env: Env; home: string }) => Promise<void>

/**
 * Run `claude auth status` from the first installed candidate, with a minimal environment, so the
 * CLI refreshes its own credential.
 * @throws when no candidate is installed, or the CLI fails or times out.
 */
export async function runClaudeAuthStatus(
  candidates: readonly string[],
  { env, home }: { env: Env; home: string },
  run: ExecFile = execFileText,
): Promise<void> {
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK)
    } catch (_error: unknown) {
      // Not installed here; try the next location.
      continue
    }
    await run(await realpath(candidate), ['auth', 'status'], {
      cwd: home,
      env: nudgeEnv(env, home),
      timeout: AUTH_NUDGE_TIMEOUT_MS,
      maxBuffer: AUTH_NUDGE_MAX_BUFFER,
    })
    return
  }
  throw new Error('claude CLI not found')
}

const defaultRunAuthStatus: RunAuthStatus = (input) =>
  runClaudeAuthStatus(claudeBinaryCandidates(input.env, input.home), input)

export interface ClaudeFetcherOptions {
  readonly env?: Env
  readonly home?: string
  readonly platform?: NodeJS.Platform
  readonly readJson?: (path: string) => Promise<unknown>
  readonly readKeychain?: ReadKeychain
  readonly fetchImpl?: FetchImpl
  readonly runAuthStatus?: RunAuthStatus
}

/** Let the CLI refresh its own credential; resolves true when it ran (the store may have changed). */
function createNudger(env: Env, home: string, runAuthStatus: RunAuthStatus) {
  let notBeforeMs = 0
  let queue: Promise<unknown> = Promise.resolve()
  return (nowMs: number, beforeQuery: BeforeQuery | undefined): Promise<boolean> => {
    if (nowMs < notBeforeMs) return Promise.resolve(false)
    const run = queue.then(async () => {
      if (nowMs < notBeforeMs) return false
      await beforeQuery?.()
      notBeforeMs = nowMs + AUTH_NUDGE_COOLDOWN_MS
      try {
        await runAuthStatus({ env, home })
      } catch (_error: unknown) {
        // Missing binary or logged-out user: an expired token surfaces as needs-auth.
      }
      return true
    })
    queue = run.catch((_error: unknown) => {
      // A blocked egress check fails only the fetch that asked; the next nudge still runs.
    })
    return run
  }
}

/** Where the Claude CLI keeps its login, as the fetcher reads it. */
interface ClaudeStores {
  readonly env: Env
  readonly home: string
  readonly platform: NodeJS.Platform
  readonly readJson: (path: string) => Promise<unknown>
  readonly readKeychain: ReadKeychain
}

/** Every credential found: the config dir's and the default file first, then the keychain item. */
async function readCandidates({ env, home, platform, readJson, readKeychain }: ClaudeStores): Promise<ClaudeCreds[]> {
  const configDir = asString(env.CLAUDE_CONFIG_DIR)
  const paths = [
    ...new Set([
      ...(configDir ? [join(configDir, '.credentials.json')] : []),
      join(home, '.claude', '.credentials.json'),
    ]),
  ]
  const found: ClaudeCreds[] = []
  for (const path of paths) {
    const creds = readClaudeCreds(await readJson(path), { kind: 'file', path })
    if (creds) found.push(creds)
  }
  const service = claudeKeychainService(configDir)
  const account = asString(env.USER) ?? asString(env.LOGNAME)
  const secret =
    (account ? await readKeychain({ service, account, platform }) : null) ?? (await readKeychain({ service, platform }))
  const creds = secret ? readClaudeCreds(decodeKeychainJson(secret), { kind: 'keychain' }) : null
  return creds ? [...found, creds] : found
}

const requestUsage = (token: string, fetchImpl: FetchImpl): Promise<JsonReply> =>
  fetchJson(
    CLAUDE_USAGE_URL,
    {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'anthropic-beta': 'oauth-2025-04-20',
      'User-Agent': 'claude-code/2.1.69',
    },
    { fetchImpl },
  )

export function createClaudeFetcher(options: ClaudeFetcherOptions = {}): UsageFetcher {
  const stores: ClaudeStores = {
    env: options.env ?? process.env,
    home: options.home ?? homedir(),
    platform: options.platform ?? process.platform,
    readJson: options.readJson ?? readJsonFile,
    readKeychain: options.readKeychain ?? readKeychainPassword,
  }
  const fetchImpl = options.fetchImpl ?? fetch
  const resilience = createRateLimitResilience('claude')
  const nudge = createNudger(stores.env, stores.home, options.runAuthStatus ?? defaultRunAuthStatus)
  const candidates = (): Promise<ClaudeCreds[]> => readCandidates(stores)
  const request = (token: string): Promise<JsonReply> => requestUsage(token, fetchImpl)

  return async (nowMs = Date.now(), beforeQuery) => {
    if (asString(stores.env.CLAUDE_CODE_OAUTH_TOKEN)) {
      return buildSnapshot({ provider: 'claude', nowMs, status: 'unsupported', detail: 'env-token' })
    }
    const found = await candidates()
    if (found.length === 0) {
      return buildSnapshot({ provider: 'claude', nowMs, status: 'needs-auth', detail: 'no-credentials' })
    }
    const tools = { resilience, request, candidates, nudge: () => nudge(nowMs, beforeQuery) }
    return new ClaudeFetch(tools, nowMs, beforeQuery).run(found)
  }
}
