import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { registerUsageRoutes } from '../../src/usage/index.ts'
import { usageHandler } from '../../src/usage/usage-routes.ts'
import type { UsageHandlers } from '../../src/usage/usage-routes.ts'
import type { UsageHandler, UsageRequest } from '../../src/usage/usage-handlers.ts'
import { parseUsageSettings, UsageSettings } from '../../src/usage/usage-settings.ts'
import { callRoute } from './fixtures.ts'

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

const echo: UsageHandler = async (request) => ({
  status: 200,
  body: {
    method: request.method,
    query: request.url.searchParams.get('q'),
    type: request.header('content-type') ?? null,
    text: (await request.text()) ?? null,
  },
})

/** A browser connection's owner Peer, which the original exact routes admitted. */
const OWNER = { admit: () => ({ peer: { principal: { kind: 'owner' } } }) }

function handlers(overrides: Partial<UsageHandlers> = {}): UsageHandlers {
  return { snapshot: echo, 'codex-reset': echo, 'egress-rules': echo, 'egress-refresh': echo, ...overrides }
}

describe('usage route adapter', () => {
  it('asks the connection first and refuses a rejected request without running a handler', async () => {
    const snapshot = vi.fn(echo)
    const handler = usageHandler(handlers({ snapshot }), { admit: () => ({ rejection: 401 }) }, () => undefined)
    const reply = await callRoute(handler, { path: '/dsh-ccgui/usage/snapshot' })
    expect(reply).toMatchObject({ status: 401, json: { ok: false, code: 'unauthorized' } })
    expect(snapshot).not.toHaveBeenCalled()
  })

  it('refuses an authenticated Peer that is not the owner, like the exact routes it replaces', async () => {
    const reset = vi.fn(echo)
    const viewer = { admit: () => ({ peer: { principal: { kind: 'viewer' } } }) }
    const handler = usageHandler(handlers({ 'codex-reset': reset }), viewer, () => undefined)
    const reply = await callRoute(handler, { method: 'POST', path: '/dsh-ccgui/usage/codex-reset' })
    expect(reply).toMatchObject({ status: 403, json: { ok: false, code: 'unauthorized' } })
    expect(reset).not.toHaveBeenCalled()
  })

  it('serves only the exact operation paths', async () => {
    const reset = vi.fn(echo)
    const handler = usageHandler(handlers({ 'codex-reset': reset }), OWNER, () => undefined)
    for (const path of ['/dsh-ccgui/usage/a/codex-reset', '/elsewhere/codex-reset', '/dsh-ccgui/usage']) {
      expect(await callRoute(handler, { method: 'POST', path })).toMatchObject({ status: 404 })
    }
    expect(reset).not.toHaveBeenCalled()
  })

  it('dispatches by the operation path, with the query, headers and body, uncached', async () => {
    const handler = usageHandler(handlers(), OWNER, () => undefined)
    const reply = await callRoute(handler, {
      method: 'POST',
      path: '/dsh-ccgui/usage/egress-rules/?q=1',
      headers: { 'content-type': 'application/json' },
      body: [Buffer.from('{"a":'), Buffer.from('1}')],
    })
    expect(reply.status).toBe(200)
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.json).toEqual({ method: 'POST', query: '1', type: 'application/json', text: '{"a":1}' })
    const unknown = await callRoute(handler, { path: '/dsh-ccgui/usage/credentials' })
    expect(unknown).toMatchObject({ status: 404, json: { ok: false, code: 'not-found' } })
  })

  it('stops reading a body far past the limit, and takes the first of repeated headers', async () => {
    let seen: UsageRequest | undefined
    const capture: UsageHandler = async (request) => {
      seen = request
      return { status: 200, body: { text: (await request.text()) ?? null } }
    }
    const handler = usageHandler(handlers({ 'egress-refresh': capture }), OWNER, () => undefined)
    const reply = await callRoute(handler, {
      method: 'POST',
      path: '/dsh-ccgui/usage/egress-refresh',
      headers: { 'x-many': ['a', 'b'] } as unknown as Record<string, string>,
      body: [Buffer.alloc(10_000, 0x20), Buffer.alloc(10_000, 0x20)],
    })
    expect(reply.json).toEqual({ text: null })
    expect(seen?.header('X-Many')).toBe('a')
  })

  it('logs a failing handler and answers 500 without its message', async () => {
    const warn = vi.fn()
    const broken: UsageHandler = async () => {
      throw new Error('secret detail')
    }
    const handler = usageHandler(handlers({ 'codex-reset': broken }), OWNER, warn)
    const reply = await callRoute(handler, { method: 'POST', path: '/dsh-ccgui/usage/codex-reset' })
    expect(reply).toMatchObject({ status: 500, json: { ok: false, code: 'unknown' } })
    expect(JSON.stringify(reply.json)).not.toContain('secret')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('secret detail'))
  })
})

describe('usage settings', () => {
  it('reads defaults for a missing or partial file', () => {
    const defaults = { claudeEgressRule: '', codexEgressRule: '', egressAutoDetect: true }
    expect(parseUsageSettings(undefined)).toEqual(defaults)
    expect(parseUsageSettings('{"codexEgressRule":"country == \\"DE\\"","egressAutoDetect":"no"}')).toEqual({
      ...defaults,
      codexEgressRule: 'country == "DE"',
    })
    expect(parseUsageSettings('{"egressAutoDetect":false}').egressAutoDetect).toBe(false)
  })

  it('keeps both guards closed for a damaged or unreadable file, and a save keeps the other one closed', async () => {
    const closed = { claudeEgressRule: null, codexEgressRule: null, egressAutoDetect: true }
    expect(parseUsageSettings('{nope')).toEqual(closed)
    expect(parseUsageSettings('[]')).toEqual(closed)
    expect(parseUsageSettings('null')).toEqual(closed)
    const writes: string[] = []
    const settings = new UsageSettings({
      text: undefined,
      readFailed: true,
      write: async (text) => {
        writes.push(text)
      },
    })
    expect([settings.rawRule('claude'), settings.rawRule('codex'), settings.autoDetect()]).toEqual([null, null, true])
    await settings.saveRule('claude', 'country == "DE"')
    expect(settings.rawRule('codex')).toBeNull()
    expect(JSON.parse(writes.at(-1) ?? '{}')).toMatchObject({
      claudeEgressRule: 'country == "DE"',
      codexEgressRule: null,
    })
  })

  it('keeps a damaged rule for the guard but shows no rule; a failed write changes nothing', async () => {
    const settings = new UsageSettings({
      text: '{"claudeEgressRule":42}',
      write: async () => {
        throw new Error('disk full')
      },
    })
    expect([settings.rawRule('claude'), settings.rule('claude'), settings.rule('other')]).toEqual([42, '', ''])
    await expect(settings.saveRule('claude', '')).rejects.toThrow('disk full')
    await expect(settings.saveRule('other', '')).rejects.toThrow(/unknown provider/)
    expect(settings.rawRule('claude')).toBe(42)
  })
})

describe('registerUsageRoutes', () => {
  function serve(text: string | undefined, write: (text: string) => Promise<void> = async () => undefined) {
    const dispose = vi.fn()
    const routes: { kind: string; path: string; handler: Handler }[] = []
    const unregister = registerUsageRoutes(
      {
        register: (route) => {
          routes.push(route)
          return dispose
        },
      },
      OWNER,
      { settings: { text, write }, warn: () => undefined },
    )
    const route = routes[0]
    if (route === undefined) throw new Error('no route')
    return { routes, route, unregister, dispose }
  }

  it('registers one prefix route and hands back its disposer', () => {
    const { routes, unregister, dispose } = serve(undefined)
    expect(routes.map(({ kind, path }) => [kind, path])).toEqual([['prefix', '/dsh-ccgui/usage']])
    unregister()
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('saves rules and the auto-detect switch to the settings file without dropping other values', async () => {
    const writes: string[] = []
    const { route } = serve(JSON.stringify({ codexEgressRule: 'ip == "203.0.113.7"' }), async (text) => {
      writes.push(text)
    })
    const path = '/dsh-ccgui/usage/egress-rules'
    const post = (body: unknown) =>
      callRoute(route.handler, {
        method: 'POST',
        path,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    const saved = () => JSON.parse(writes.at(-1) ?? '{}') as Record<string, unknown>
    expect((await callRoute(route.handler, { path })).json).toEqual({
      ok: true,
      autoDetect: true,
      rules: { claude: '', codex: 'ip == "203.0.113.7"' },
    })
    expect((await post({ provider: 'claude', expression: 'eval(1)' })).json).toEqual({
      ok: false,
      code: 'invalid-rule',
    })
    expect(writes).toHaveLength(0)
    expect((await post({ provider: 'claude', expression: ' country == "DE" ' })).json).toEqual({
      ok: true,
      autoDetect: true,
      rules: { claude: 'country == "DE"', codex: 'ip == "203.0.113.7"' },
    })
    expect(saved()).toEqual({
      claudeEgressRule: 'country == "DE"',
      codexEgressRule: 'ip == "203.0.113.7"',
      egressAutoDetect: true,
    })
    await post({ provider: 'codex', expression: '' })
    expect(saved().codexEgressRule).toBe('')
    expect((await post({ autoDetect: true })).json).toMatchObject({ ok: true, autoDetect: true })
    expect(writes).toHaveLength(2)
    expect((await post({ autoDetect: false })).json).toMatchObject({ ok: true, autoDetect: false })
    expect(saved()).toEqual({ claudeEgressRule: 'country == "DE"', codexEgressRule: '', egressAutoDetect: false })
    expect(((await callRoute(route.handler, { path })).json as { autoDetect: boolean }).autoDetect).toBe(false)
  })

  it('an unwritable settings file does not report a guard as saved', async () => {
    const { route } = serve(JSON.stringify({ codexEgressRule: 'country == "SG"' }), async () => {
      throw new Error('read-only home')
    })
    const path = '/dsh-ccgui/usage/egress-rules'
    const reply = await callRoute(route.handler, {
      method: 'POST',
      path,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'codex', expression: '' }),
    })
    expect(reply).toMatchObject({ status: 409, json: { ok: false, code: 'save-failed' } })
    expect(((await callRoute(route.handler, { path })).json as { rules: { codex: string } }).rules.codex).toBe(
      'country == "SG"',
    )
    const toggled = await callRoute(route.handler, {
      method: 'POST',
      path,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ autoDetect: false }),
    })
    expect(toggled).toMatchObject({ status: 409, json: { ok: false, code: 'save-failed' } })
  })
})

describe('usage route adapter edge cases', () => {
  it('reads string chunks, defaults a missing method and URL, and logs non-Error failures', async () => {
    const warn = vi.fn()
    const handler = usageHandler(
      handlers({
        snapshot: async () => {
          throw 'plain failure' // eslint-disable-line @typescript-eslint/only-throw-error -- a non-Error thrown value must still be logged
        },
      }),
      OWNER,
      warn,
    )
    const req = Object.assign(Readable.from(['{"a":', '1}']), { headers: {} }) as unknown as IncomingMessage
    const res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse
    await handler(req, res)
    expect(res.writeHead).toHaveBeenCalledWith(404, expect.anything())

    const echoed = await callRoute(usageHandler(handlers(), OWNER, warn), {
      method: 'POST',
      path: '/dsh-ccgui/usage/snapshot',
      body: [Buffer.from('x')],
    })
    expect(echoed.json).toMatchObject({ text: 'x' })
    const strings = Object.assign(Readable.from(['{"a":', '1}']), {
      method: 'POST',
      url: '/dsh-ccgui/usage/egress-rules',
      headers: {},
    }) as unknown as IncomingMessage
    let written = ''
    await usageHandler(
      handlers(),
      OWNER,
      warn,
    )(strings, {
      writeHead: () => undefined,
      end: (chunk: string) => {
        written = chunk
      },
    } as unknown as ServerResponse)
    expect(JSON.parse(written)).toMatchObject({ text: '{"a":1}' })

    await callRoute(handler, { path: '/dsh-ccgui/usage/snapshot' })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('plain failure'))
  })
})
