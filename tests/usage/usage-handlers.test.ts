import { describe, expect, it } from 'vitest'
import {
  createEgressRefreshHandler,
  createEgressRulesHandler,
  createResetHandler,
  createSnapshotHandler,
  guardCodexReset,
  parseResetRequest,
} from '../../src/usage/usage-handlers.ts'
import type { EgressSettingsAccess, UsageHandler } from '../../src/usage/usage-handlers.ts'
import { createEgressGate } from '../../src/usage/egress-gate.ts'
import { UsageService } from '../../src/usage/usage-service.ts'
import type { ResetInput, ResetResult, UsageSnapshot } from '../../src/usage/usage-types.ts'
import { url, usageRequest } from './fixtures.ts'

const ok = (provider: string): UsageSnapshot => ({ provider, status: 'ok', fetchedAt: '', limits: [], lines: [] })
const SNAPSHOT = url('/dsh-ccgui/usage/snapshot')
const RESET = url('/dsh-ccgui/usage/codex-reset')
const RULES = url('/dsh-ccgui/usage/egress-rules')
const REFRESH = url('/dsh-ccgui/usage/egress-refresh')
const JSON_TYPE = { 'content-type': 'application/json' }

const call = (handler: UsageHandler, target: string, init?: RequestInit) =>
  handler(usageRequest(new Request(target, init)))
const post = (handler: UsageHandler, target: string, body: string, headers: Record<string, string> = JSON_TYPE) =>
  call(handler, target, { method: 'POST', headers, body })

describe('snapshot handler', () => {
  it('returns snapshots only, GET only', async () => {
    const handler = createSnapshotHandler({ providers: [], snapshot: async () => [ok('claude')] })
    expect(await call(handler, SNAPSHOT)).toEqual({ status: 200, body: { ok: true, providers: [ok('claude')] } })
    expect((await call(handler, SNAPSHOT, { method: 'POST' })).status).toBe(405)
  })

  it('fetches only the providers the browser enabled', async () => {
    const calls: string[] = []
    const service = new UsageService({
      fetchers: {
        claude: async () => {
          calls.push('claude')
          return ok('claude')
        },
        codex: async () => {
          calls.push('codex')
          return ok('codex')
        },
      },
    })
    const handler = createSnapshotHandler(service)
    const get = async (query: string) =>
      ((await call(handler, `${SNAPSHOT}${query}`)).body as { providers: UsageSnapshot[] }).providers.map(
        (p) => p.provider,
      )
    expect(await get('?providers=codex')).toEqual(['codex'])
    expect(calls).toEqual(['codex'])
    expect(await get('?providers=')).toEqual([])
    expect(await get('?providers=evil,codex,codex')).toEqual(['codex'])
    expect(await get('')).toEqual(['claude', 'codex'])
  })
})

describe('reset handler', () => {
  it('validates nothing but a credit id and an idempotency key', () => {
    expect(parseResetRequest('{"creditId":"c-1","idempotencyKey":"0f8f6c3e-1111-2222-3333-444455556666"}')).toEqual({
      creditId: 'c-1',
      idempotencyKey: '0f8f6c3e-1111-2222-3333-444455556666',
    })
    for (const bad of [
      '',
      'nope',
      '[]',
      '{"creditId":"c 1","idempotencyKey":"key-12345678"}',
      '{"creditId":"c-1","idempotencyKey":"short"}',
      '{"creditId":"c-1","idempotencyKey":"key-12345678","extra":1}',
      `{"creditId":"${'x'.repeat(201)}","idempotencyKey":"key-12345678"}`,
    ]) {
      expect(parseResetRequest(bad), bad).toBeNull()
    }
  })

  it('JSON POST only, always invalidates the Codex cache', async () => {
    const invalidated: string[] = []
    const consumed: ResetInput[] = []
    const service = { invalidate: (p: string) => invalidated.push(p) }
    const handler = createResetHandler(service, async (input): Promise<ResetResult> => {
      consumed.push(input)
      return input.creditId === 'ok' ? { ok: true, outcome: 'reset' } : { ok: false, code: 'no-credit' }
    })
    const body = (creditId: string) => `{"creditId":"${creditId}","idempotencyKey":"key-12345678"}`
    expect(await post(handler, RESET, body('ok'))).toEqual({ status: 200, body: { ok: true, outcome: 'reset' } })
    expect(await post(handler, RESET, body('gone'))).toEqual({ status: 409, body: { ok: false, code: 'no-credit' } })
    expect((await post(handler, RESET, body('ok'), { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await post(handler, RESET, '{"creditId":"ok"}')).status).toBe(400)
    expect((await post(handler, RESET, 'x'.repeat(5000))).status).toBe(400)
    expect((await call(handler, RESET)).status).toBe(405)
    expect(consumed).toHaveLength(2)
    expect(invalidated).toEqual(['codex', 'codex'])
  })

  it('busy refusals keep the cache; oversized declared bodies are refused unread', async () => {
    const invalidated: string[] = []
    const handler = createResetHandler({ invalidate: (p) => invalidated.push(p) }, async () => ({
      ok: false,
      code: 'busy',
    }))
    const busy = await post(handler, RESET, '{"creditId":"c","idempotencyKey":"key-12345678"}')
    expect(busy.status).toBe(409)
    expect(invalidated).toEqual([])
    const big = await post(handler, RESET, '{}', { ...JSON_TYPE, 'content-length': '999999' })
    expect(big.status).toBe(413)
    const lost = await handler({
      method: 'POST',
      url: new URL(RESET),
      header: (name) => (name === 'content-type' ? 'application/json' : undefined),
      text: async () => undefined,
    })
    expect(lost.status).toBe(400)
  })

  it('a throwing reset still invalidates the cache', async () => {
    const invalidated: string[] = []
    const handler = createResetHandler({ invalidate: (p) => invalidated.push(p) }, async () => {
      throw new Error('lost')
    })
    await expect(post(handler, RESET, '{"creditId":"c","idempotencyKey":"key-12345678"}')).rejects.toThrow('lost')
    expect(invalidated).toEqual(['codex'])
  })
})

describe('reset guard', () => {
  it('a broken trace blocks a guarded reset before the CLI; without a rule it runs', async () => {
    let rule = 'country == "DE"'
    const gate = createEgressGate({
      getRule: () => rule,
      probe: async () => {
        throw new Error('probe timeout')
      },
    })
    let resetCalls = 0
    const reset = guardCodexReset(gate, async () => {
      resetCalls++
      return { ok: true, outcome: 'reset' }
    })
    const input = { creditId: 'c', idempotencyKey: 'key-12345678' }
    expect(await reset(input)).toEqual({ ok: false, code: 'egress-unverified' })
    expect(resetCalls).toBe(0)
    rule = ''
    expect(await reset(input)).toEqual({ ok: true, outcome: 'reset' })
    expect(resetCalls).toBe(1)
  })

  it('in manual-only mode only probes when protected by a rule', async () => {
    let rule = ''
    let probes = 0
    let resets = 0
    const gate = createEgressGate({
      getRule: () => rule,
      probe: async () => {
        probes++
        return { ip: '203.0.113.7', country: 'US' }
      },
    })
    const reset = guardCodexReset(
      gate,
      async () => {
        resets++
        return { ok: true, outcome: 'reset' }
      },
      () => false,
    )
    const input = { creditId: 'c', idempotencyKey: 'key-12345678' }
    expect(await reset(input)).toEqual({ ok: true, outcome: 'reset' })
    expect(probes).toBe(0)
    rule = 'country == "DE"'
    expect(await reset(input)).toEqual({ ok: false, code: 'egress-mismatch' })
    expect(probes).toBe(1)
    expect(resets).toBe(1)
  })

  it('other gate failures propagate', async () => {
    const gate = Object.assign(
      () => ({
        egress: undefined,
        observe: async () => ({ host: 'openai.com' }),
        start: async () => undefined,
        beforeQuery: async () => {
          throw new Error('gate broke')
        },
      }),
      { hasRule: () => true },
    )
    const reset = guardCodexReset(gate, async () => ({ ok: true, outcome: 'reset' }))
    await expect(reset({ creditId: 'c', idempotencyKey: 'key-12345678' })).rejects.toThrow('gate broke')
  })
})

describe('egress rules handler', () => {
  function rules(initial: Record<string, string> = {}, failSaves = false) {
    const state = { claude: '', codex: '', ...initial, autoDetect: true, saves: 0 }
    const access: EgressSettingsAccess = {
      read: (provider) => (provider === 'claude' ? state.claude : state.codex),
      autoDetect: () => state.autoDetect,
      saveRule: async (provider, expression) => {
        if (failSaves) throw new Error('disk full')
        state.saves++
        if (provider === 'claude') state.claude = expression
        else state.codex = expression
      },
      saveAutoDetect: async (enabled) => {
        state.saves++
        state.autoDetect = enabled
      },
    }
    return { state, handler: createEgressRulesHandler(access) }
  }

  it('validates updates before saving and answers with every setting', async () => {
    const { state, handler } = rules({ codex: 'ip == "203.0.113.7"' })
    const send = (body: unknown, type = 'application/json') =>
      post(handler, RULES, JSON.stringify(body), { 'content-type': type })
    expect((await call(handler, RULES)).body).toEqual({
      ok: true,
      autoDetect: true,
      rules: { claude: '', codex: 'ip == "203.0.113.7"' },
    })
    expect((await send({ provider: 'claude', expression: '' }, 'text/plain')).status).toBe(415)
    expect((await send({ provider: ['codex'], expression: '' })).status).toBe(400)
    expect((await send({ provider: '__proto__', expression: '' })).status).toBe(400)
    expect(await send({ provider: 'claude', expression: 'eval(1)' })).toEqual({
      status: 400,
      body: { ok: false, code: 'invalid-rule' },
    })
    expect((await send({ provider: 'claude', expression: 7 })).status).toBe(400)
    expect(state.saves).toBe(0)
    expect((await send({ provider: 'claude', expression: ' country == "DE" ' })).body).toEqual({
      ok: true,
      autoDetect: true,
      rules: { claude: 'country == "DE"', codex: 'ip == "203.0.113.7"' },
    })
    expect((await send({ autoDetect: 'false' })).status).toBe(400)
    expect((await send({ autoDetect: false, provider: 'codex', expression: '' })).status).toBe(400)
    expect(state.saves).toBe(1)
    expect((await send({ autoDetect: false })).body).toMatchObject({ ok: true, autoDetect: false })
    expect(state.saves).toBe(2)
  })

  it('refuses unreadable bodies and a failed save', async () => {
    const { handler } = rules({}, true)
    expect((await call(handler, RULES, { method: 'PUT', body: '{}' })).status).toBe(405)
    expect((await post(handler, RULES, ' '.repeat(5000))).status).toBe(413)
    expect((await post(handler, RULES, '{}', { ...JSON_TYPE, 'content-length': 'x' })).status).toBe(413)
    expect((await post(handler, RULES, '{')).status).toBe(400)
    const unreadable = await handler({
      method: 'POST',
      url: new URL(RULES),
      header: (name) => (name === 'content-type' ? 'application/json; charset=utf-8' : undefined),
      text: async () => {
        throw new Error('socket reset')
      },
    })
    expect(unreadable.status).toBe(400)
    expect(await post(handler, RULES, JSON.stringify({ provider: 'codex', expression: '' }))).toEqual({
      status: 409,
      body: { ok: false, code: 'save-failed' },
    })
  })
})

describe('egress refresh handler', () => {
  it('accepts only a known provider in a bounded JSON POST', async () => {
    const calls: string[] = []
    const egress = { host: 'anthropic.com', ip: '203.0.113.7' }
    const handler = createEgressRefreshHandler({
      refreshEgress(provider) {
        calls.push(provider)
        return Promise.resolve(provider === 'claude' ? { egress } : null)
      },
    })
    expect((await call(handler, REFRESH)).status).toBe(405)
    expect((await post(handler, REFRESH, '{"provider":"claude"}', { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await post(handler, REFRESH, ' '.repeat(5000))).status).toBe(413)
    for (const bad of [
      '{',
      'null',
      '[]',
      '{"provider":"__proto__"}',
      '{"provider":["claude"]}',
      '{"provider":"claude","host":"example.org"}',
    ]) {
      expect((await post(handler, REFRESH, bad)).status, bad).toBe(400)
    }
    expect(await post(handler, REFRESH, '{"provider":"claude"}')).toEqual({ status: 200, body: { ok: true, egress } })
    expect(await post(handler, REFRESH, '{"provider":"codex"}')).toEqual({
      status: 409,
      body: { ok: false, code: 'refresh-superseded' },
    })
    expect(calls).toEqual(['claude', 'codex'])
  })
})
