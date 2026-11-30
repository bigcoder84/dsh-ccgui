/**
 * The quota rings' four operations, written against a small request abstraction so they can be
 * tested without a server: the snapshot read, the confirmed Codex reset, the owner-only egress
 * settings and the manual egress refresh. Every input is validated before it reaches a service,
 * a CLI or a settings file. Changing or removing a guard is not exposed as an agent operation.
 * @module dsh-ccgui/usage/usage-handlers
 */

import { compileEgressRule } from './egress-rule.ts'
import { EgressBlockedError } from './egress-gate.ts'
import type { EgressGate } from './egress-gate.ts'
import { EGRESS_HOSTS, isEgressProvider } from './egress-probe.ts'
import type { UsageService } from './usage-service.ts'
import type { ResetInput, ResetResult } from './usage-types.ts'

export const MAX_JSON_BODY = 4096
const MAX_CREDIT_ID = /^[\x21-\x7e]{1,200}$/
const IDEMPOTENCY_KEY = /^[A-Za-z0-9-]{8,100}$/

/** One request as the handlers see it. */
export interface UsageRequest {
  readonly method: string
  readonly url: URL
  header(name: string): string | undefined
  /** The body; undefined when it is far larger than any these routes take, so it was not read whole. */
  text(): Promise<string | undefined>
}

export interface UsageReply {
  readonly status: number
  readonly body: unknown
}

export type UsageHandler = (request: UsageRequest) => Promise<UsageReply>

type JsonObject = Readonly<Record<string, unknown>>

const reply = (body: unknown, status = 200): UsageReply => ({ status, body })
const invalidRequest = (status = 400): UsageReply => reply({ ok: false, code: 'invalid-request' }, status)
const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const mediaType = (request: UsageRequest): string | undefined =>
  request.header('content-type')?.split(';', 1)[0]?.trim().toLowerCase()

/** A declared length that is malformed or too large is refused before anything is read. */
function declaredTooLarge(request: UsageRequest): boolean {
  const declared = request.header('content-length')
  return declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > MAX_JSON_BODY)
}

/** Parse `text` as JSON, or undefined when it is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch (_error: unknown) {
    // A malformed request reaches no service.
    return undefined
  }
}

/** A JSON object from a bounded JSON POST, or the refusal to answer with. */
async function readJsonPost(request: UsageRequest): Promise<{ input: JsonObject } | { refusal: UsageReply }> {
  if (request.method !== 'POST') return { refusal: invalidRequest(405) }
  if (mediaType(request) !== 'application/json') return { refusal: invalidRequest(415) }
  if (declaredTooLarge(request)) return { refusal: invalidRequest(413) }
  let text
  try {
    text = await request.text()
  } catch (_error: unknown) {
    // An unreadable request reaches no service.
    return { refusal: invalidRequest() }
  }
  if (text === undefined || text.length > MAX_JSON_BODY) return { refusal: invalidRequest(413) }
  const input = parseJson(text)
  return isObject(input) ? { input } : { refusal: invalidRequest() }
}

export function createSnapshotHandler(service: Pick<UsageService, 'snapshot' | 'providers'>): UsageHandler {
  return async (request) => {
    if (request.method !== 'GET') return reply({ ok: false }, 405)
    // `?providers=claude,codex` (possibly empty) selects what the browser has enabled; absent means all.
    const param = request.url.searchParams.get('providers')
    const only =
      param === null
        ? undefined
        : [
            ...new Set(
              param
                .split(',')
                .map((provider) => provider.trim())
                .filter((provider) => service.providers.includes(provider)),
            ),
          ]
    return reply({ ok: true, providers: await service.snapshot(only) })
  }
}

/** Validate `{ creditId, idempotencyKey }`; anything else is refused before reaching the CLI. */
export function parseResetRequest(text: string): ResetInput | null {
  const body = parseJson(text)
  if (!isObject(body)) return null
  if (Object.keys(body).some((key) => key !== 'creditId' && key !== 'idempotencyKey')) return null
  const { creditId, idempotencyKey } = body
  if (typeof creditId !== 'string' || !MAX_CREDIT_ID.test(creditId)) return null
  if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(idempotencyKey)) return null
  return { creditId, idempotencyKey }
}

export function createResetHandler(
  service: Pick<UsageService, 'invalidate'>,
  consumeReset: (input: ResetInput) => Promise<ResetResult>,
): UsageHandler {
  return async (request) => {
    if (request.method !== 'POST') return invalidRequest(405)
    if (mediaType(request) !== 'application/json') return invalidRequest(415)
    if (declaredTooLarge(request)) return invalidRequest(413)
    const text = await request.text()
    const input = text !== undefined && text.length <= MAX_JSON_BODY ? parseResetRequest(text) : null
    if (!input) return invalidRequest()
    let result: ResetResult = { ok: false, code: 'unknown' }
    try {
      result = await consumeReset(input)
      return reply(result, result.ok ? 200 : 409)
    } finally {
      // An attempt that reached the CLI may have spent the reset (even with a lost reply): never keep
      // pre-attempt numbers. A `busy` refusal never got that far.
      if (result.ok || result.code !== 'busy') service.invalidate('codex')
    }
  }
}

/** What the settings handler reads and writes. */
export interface EgressSettingsAccess {
  read(provider: string): string
  autoDetect(): boolean
  saveRule(provider: string, expression: string): Promise<void>
  saveAutoDetect(enabled: boolean): Promise<void>
}

/** Owner-only settings: GET reads them all; POST saves one rule or the auto-detect switch. */
export function createEgressRulesHandler(access: EgressSettingsAccess): UsageHandler {
  const settings = (): UsageReply =>
    reply({
      ok: true,
      autoDetect: access.autoDetect(),
      rules: Object.fromEntries(Object.keys(EGRESS_HOSTS).map((provider) => [provider, access.read(provider)])),
    })
  const saved = async (save: () => Promise<void>): Promise<UsageReply> => {
    try {
      await save()
      return settings()
    } catch (_error: unknown) {
      // The file could not be written: the guard is not reported as saved.
      return reply({ ok: false, code: 'save-failed' }, 409)
    }
  }
  return async (request) => {
    if (request.method === 'GET') return settings()
    const read = await readJsonPost(request)
    if ('refusal' in read) return read.refusal
    const { input } = read
    const keys = Object.keys(input)
    if (keys.length === 1 && typeof input.autoDetect === 'boolean') {
      const enabled = input.autoDetect
      return saved(() => access.saveAutoDetect(enabled))
    }
    const { provider, expression } = input
    if (keys.some((key) => key !== 'provider' && key !== 'expression') || !isEgressProvider(provider)) {
      return invalidRequest()
    }
    if (!isValidRule(expression)) return reply({ ok: false, code: 'invalid-rule' }, 400)
    return saved(() => access.saveRule(provider, expression.trim()))
  }
}

function isValidRule(expression: unknown): expression is string {
  try {
    compileEgressRule(expression)
    return typeof expression === 'string'
  } catch (_error: unknown) {
    // A rule that does not parse is refused, never saved.
    return false
  }
}

export function createEgressRefreshHandler(service: Pick<UsageService, 'refreshEgress'>): UsageHandler {
  return async (request) => {
    const read = await readJsonPost(request)
    if ('refusal' in read) return read.refusal
    const { input } = read
    if (Object.keys(input).length !== 1 || !isEgressProvider(input.provider)) return invalidRequest()
    const result = await service.refreshEgress(input.provider)
    return result ? reply({ ok: true, ...result }) : reply({ ok: false, code: 'refresh-superseded' }, 409)
  }
}

/** Wrap the reset so it runs only after its own egress check when a rule protects Codex. */
export function guardCodexReset(
  gate: EgressGate,
  consumeReset: (input: ResetInput) => Promise<ResetResult>,
  autoDetect: () => boolean = () => true,
): (input: ResetInput) => Promise<ResetResult> {
  return async (input) => {
    // Reset is explicit, and still requires its own fresh check when protected by a rule.
    try {
      await gate('codex', { probeAllowed: () => autoDetect() || gate.hasRule('codex') }).beforeQuery()
    } catch (error: unknown) {
      if (error instanceof EgressBlockedError) return { ok: false, code: error.code }
      throw error
    }
    return consumeReset(input)
  }
}
