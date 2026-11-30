/**
 * Codex usage fetcher, ported from Synara (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * apps/server/src/providerUsage/{providers/codex.ts,codexResetCredits.ts} — minus its token refresh.
 *
 * Primary source: the Codex CLI's own `codex app-server` (`account/rateLimits/read`), so the CLI
 * owns authentication and this module never touches a Codex token. It also reports banked resets.
 * Fallback when the CLI is unavailable: the usage API with auth.json read-only. That path never
 * redeems the rotating refresh token: an expired login is reported, and the Codex CLI refreshes it
 * on its next run. A 401 only triggers one re-read, in case the CLI rotated the file meanwhile.
 * @module dsh-ccgui/usage/codex
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { errorCode, withAppServer } from './app-server.ts'
import type { AppServer } from './app-server.ts'
import { credentialFingerprint, decodeKeychainJson, readJsonFile, readKeychainPassword } from './credentials.ts'
import type { ReadKeychain } from './credentials.ts'
import { EgressBlockedError } from './egress-gate.ts'
import { createRateLimitResilience, fetchJson, isAuthFailure, isRateLimited, parseRetryAfterMs } from './http.ts'
import { asRecord, asString, buildSnapshot } from './parse-values.ts'
import { parseCodexAppServer, parseCodexUsage, parseResetCredits } from './parse.ts'
import type {
  BeforeQuery,
  Env,
  FetchImpl,
  ResetInput,
  ResetResult,
  UsageFetcher,
  UsageSnapshot,
} from './usage-types.ts'

export const CODEX_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'
const KEYCHAIN_SERVICE = 'Codex Auth'
const RESET_OUTCOMES: ReadonlySet<string> = new Set(['reset', 'nothingToReset', 'noCredit', 'alreadyRedeemed'])

type CodexAuth =
  { readonly kind: 'oauth'; readonly accessToken: string; readonly accountId?: string } | { readonly kind: 'api-key' }

function readCodexAuth(record: unknown): CodexAuth | null {
  const root = asRecord(record)
  if (!root) return null
  const tokens = asRecord(root.tokens)
  const accessToken = asString(tokens?.access_token)
  const accountId = asString(tokens?.account_id)
  if (accessToken) return { kind: 'oauth', accessToken, ...(accountId ? { accountId } : {}) }
  return asString(root.OPENAI_API_KEY) ? { kind: 'api-key' } : null
}

export function codexAuthPaths(env: Env, home: string): string[] {
  const codexHome = asString(env.CODEX_HOME)
  const configHome = asString(env.XDG_CONFIG_HOME)
  return [
    ...new Set([
      ...(codexHome ? [join(codexHome, 'auth.json')] : []),
      ...(configHome ? [join(configHome, 'codex', 'auth.json')] : []),
      join(home, '.config', 'codex', 'auth.json'),
      join(home, '.codex', 'auth.json'),
    ]),
  ]
}

export interface CodexFetcherOptions {
  readonly env?: Env
  readonly home?: string
  readonly platform?: NodeJS.Platform
  readonly readJson?: (path: string) => Promise<unknown>
  readonly readKeychain?: ReadKeychain
  readonly fetchImpl?: FetchImpl
  readonly appServer?: AppServer
}

/** A Codex quota reader that can also spend one banked reset. */
export type CodexFetcher = UsageFetcher & { readonly consumeReset: (input: ResetInput) => Promise<ResetResult> }

interface CodexDeps {
  readonly env: Env
  readonly home: string
  readonly platform: NodeJS.Platform
  readonly readJson: (path: string) => Promise<unknown>
  readonly readKeychain: ReadKeychain
  readonly fetchImpl: FetchImpl
  readonly appServer: AppServer
}

async function resolveAuth(deps: CodexDeps): Promise<CodexAuth | null> {
  let apiKeyOnly = false
  for (const path of codexAuthPaths(deps.env, deps.home)) {
    const auth = readCodexAuth(await deps.readJson(path))
    if (auth?.kind === 'oauth') return auth
    if (auth?.kind === 'api-key') apiKeyOnly = true
  }
  const secret = await deps.readKeychain({ service: KEYCHAIN_SERVICE, platform: deps.platform })
  const auth = secret ? readCodexAuth(decodeKeychainJson(secret)) : null
  if (auth?.kind === 'oauth') return auth
  return apiKeyOnly || auth?.kind === 'api-key' ? { kind: 'api-key' } : null
}

type OAuth = Extract<CodexAuth, { kind: 'oauth' }>

const requestUsage = (deps: CodexDeps, auth: OAuth) =>
  fetchJson(
    CODEX_USAGE_URL,
    {
      Authorization: `Bearer ${auth.accessToken}`,
      Accept: 'application/json',
      'User-Agent': 'dsh-provider-usage',
      ...(auth.accountId ? { 'ChatGPT-Account-Id': auth.accountId } : {}),
    },
    { fetchImpl: deps.fetchImpl },
  )

/** The usage API with auth.json read-only, for when the CLI cannot answer. */
function createUsageApiFetch(deps: CodexDeps) {
  const resilience = createRateLimitResilience('codex')
  const snapshot = (nowMs: number, status: UsageSnapshot['status'], detail: string): UsageSnapshot =>
    buildSnapshot({ provider: 'codex', nowMs, status, detail })

  async function query(first: OAuth, nowMs: number, beforeQuery: BeforeQuery | undefined): Promise<UsageSnapshot> {
    let auth = first
    const key = (): string => credentialFingerprint(auth.accountId ?? auth.accessToken)
    await beforeQuery?.()
    let result = await requestUsage(deps, auth)
    if (isAuthFailure(result.status)) {
      const reread = await resolveAuth(deps)
      if (reread?.kind === 'oauth' && reread.accessToken !== auth.accessToken) {
        auth = reread
        await beforeQuery?.()
        result = await requestUsage(deps, auth)
      }
    }
    if (isAuthFailure(result.status)) return snapshot(nowMs, 'needs-auth', 'expired')
    if (isRateLimited(result.status)) {
      return resilience.enterCooldown(key(), nowMs, parseRetryAfterMs(result.headers, nowMs))
    }
    if (!result.ok) return snapshot(nowMs, 'error', 'request-failed')
    const parsed = parseCodexUsage({ json: result.json, headers: result.headers, nowMs })
    resilience.rememberLastGood(key(), parsed, nowMs)
    return parsed
  }

  return async (nowMs: number, beforeQuery: BeforeQuery | undefined): Promise<UsageSnapshot> => {
    const auth = await resolveAuth(deps)
    if (!auth) return snapshot(nowMs, 'needs-auth', 'no-credentials')
    if (auth.kind === 'api-key') return snapshot(nowMs, 'unsupported', 'api-key-only')
    const cooled = resilience.serveDuringCooldown(credentialFingerprint(auth.accountId ?? auth.accessToken), nowMs)
    if (cooled) return cooled
    try {
      return await query(auth, nowMs, beforeQuery)
    } catch (error: unknown) {
      if (error instanceof EgressBlockedError) throw error
      return snapshot(nowMs, 'error', 'unreachable')
    }
  }
}

function withDefaults(options: CodexFetcherOptions): CodexDeps {
  return {
    env: options.env ?? process.env,
    home: options.home ?? homedir(),
    platform: options.platform ?? process.platform,
    readJson: options.readJson ?? readJsonFile,
    readKeychain: options.readKeychain ?? readKeychainPassword,
    fetchImpl: options.fetchImpl ?? fetch,
    appServer: options.appServer ?? withAppServer,
  }
}

export function createCodexFetcher(options: CodexFetcherOptions = {}): CodexFetcher {
  const deps = withDefaults(options)
  const viaUsageApi = createUsageApiFetch(deps)
  // The account the browser was last shown; a reset is refused if the CLI has switched accounts.
  let shownAccountId: string | undefined
  let activeReset: { key: string; promise: Promise<ResetResult> } | undefined

  async function viaAppServer(nowMs: number, beforeQuery: BeforeQuery | undefined): Promise<UsageSnapshot> {
    await beforeQuery?.()
    const json = await deps.appServer((call) => call('account/rateLimits/read', {}), { env: deps.env, home: deps.home })
    const snapshot = parseCodexAppServer({ json, nowMs })
    if (!snapshot.limits.length) throw new Error('no rate limits reported')
    shownAccountId = asString(asRecord(json)?.accountId)
    return snapshot
  }

  const fetchCodex = async (nowMs = Date.now(), beforeQuery?: BeforeQuery): Promise<UsageSnapshot> => {
    try {
      return await viaAppServer(nowMs, beforeQuery)
    } catch (error: unknown) {
      shownAccountId = undefined
      if (error instanceof EgressBlockedError) throw error
      // CLI missing or not signed in: fall back to the usage API.
    }
    return viaUsageApi(nowMs, beforeQuery)
  }

  /**
   * Spend one banked reset after the user confirmed it in the browser. Re-reads the account first:
   * a switched account or a credit that is no longer available is refused without spending.
   * Timeouts and transport failures are reported as `unknown`: the reset may or may not be spent.
   */
  async function consumeReset({ creditId, idempotencyKey }: ResetInput): Promise<ResetResult> {
    if (activeReset) return activeReset.key === idempotencyKey ? activeReset.promise : { ok: false, code: 'busy' }
    const promise = spendReset(deps, { creditId, idempotencyKey }, () => shownAccountId)
    activeReset = { key: idempotencyKey, promise }
    try {
      return await promise
    } finally {
      activeReset = undefined
    }
  }

  return Object.assign(fetchCodex, { consumeReset })
}

async function spendReset(
  deps: CodexDeps,
  input: ResetInput,
  shownAccount: () => string | undefined,
): Promise<ResetResult> {
  try {
    return await deps.appServer(
      async (call): Promise<ResetResult> => {
        const usage = asRecord(await call('account/rateLimits/read', {}))
        const accountId = asString(usage?.accountId)
        const shownAccountId = shownAccount()
        if (!accountId || !shownAccountId || accountId !== shownAccountId) return { ok: false, code: 'account-changed' }
        const credit = parseResetCredits(usage?.rateLimitResetCredits)?.credits.find(
          (entry) => entry.id === input.creditId,
        )
        if (credit?.status !== 'available') return { ok: false, code: 'no-credit' }
        const result = asRecord(await call('account/rateLimitResetCredit/consume', { ...input }))
        const outcome = asString(result?.outcome)
        return outcome !== undefined && RESET_OUTCOMES.has(outcome)
          ? { ok: true, outcome }
          : { ok: false, code: 'unknown' }
      },
      { env: deps.env, home: deps.home },
    )
  } catch (error: unknown) {
    return { ok: false, code: errorCode(error) === 'codex-missing' ? 'codex-missing' : 'unknown' }
  }
}
