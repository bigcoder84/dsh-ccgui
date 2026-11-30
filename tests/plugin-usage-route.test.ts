import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { harness, load, stopStarted } from './fixtures/plugin-harness.ts'
import type { Harness } from './fixtures/plugin-harness.ts'
import { callRoute } from './usage/fixtures.ts'

afterEach(stopStarted)

interface Route {
  readonly path: string
  handler(req: IncomingMessage, res: ServerResponse): Promise<void>
}

const RULES = '/dsh-ccgui/usage/egress-rules'
const settingsFile = (h: Harness): string => join(h.dshHome, 'ccgui', 'provider-usage.json')

/** The quota route, once the plugin's web dependencies are there. */
async function usageRoute(h: Harness): Promise<Route> {
  const routes: Route[] = []
  h.root.provide('webServer', {
    register: (route: Route) => {
      routes.push(route)
      return () => undefined
    },
  })
  h.root.provide('connection', {
    requestRejection: () => undefined,
    admit: () => ({ peer: { principal: { kind: 'owner' } } }),
  })
  await vi.waitFor(() => {
    expect(routes.some((route) => route.path === '/dsh-ccgui/usage')).toBe(true)
  })
  const route = routes.find((candidate) => candidate.path === '/dsh-ccgui/usage')
  if (route === undefined) throw new Error('no usage route')
  return route
}

describe('CliBridge quota rings route', () => {
  it('reads the egress settings saved by an earlier run from the plugin home', async () => {
    const h = harness()
    mkdirSync(join(h.dshHome, 'ccgui'), { recursive: true })
    writeFileSync(settingsFile(h), JSON.stringify({ codexEgressRule: 'country == "DE"', egressAutoDetect: false }))
    await load(h)
    const route = await usageRoute(h)
    expect((await callRoute(route.handler, { path: RULES })).json).toEqual({
      ok: true,
      autoDetect: false,
      rules: { claude: '', codex: 'country == "DE"' },
    })
  })

  it('saves a rule to the plugin home', async () => {
    const h = harness()
    await load(h)
    const route = await usageRoute(h)
    const reply = await callRoute(route.handler, {
      method: 'POST',
      path: RULES,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'claude', expression: 'ip == "203.0.113.7"' }),
    })
    expect(reply.status).toBe(200)
    expect(JSON.parse(readFileSync(settingsFile(h), 'utf8'))).toEqual({
      claudeEgressRule: 'ip == "203.0.113.7"',
      codexEgressRule: '',
      egressAutoDetect: true,
    })
  })
})
