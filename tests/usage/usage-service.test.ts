import { describe, expect, it } from 'vitest'
import { CACHE_TTL_MS, DEGRADED_CACHE_TTL_MS, UsageService } from '../../src/usage/usage-service.ts'
import { createEgressGate } from '../../src/usage/egress-gate.ts'
import type { BeforeQuery, UsageSnapshot } from '../../src/usage/usage-types.ts'

const ok = (provider: string): UsageSnapshot => ({ provider, status: 'ok', fetchedAt: '', limits: [], lines: [] })
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
/** A beforeQuery the guarded fetchers below call; it is always present when a gate is set. */
const required = (beforeQuery: BeforeQuery | undefined): BeforeQuery => {
  if (beforeQuery === undefined) throw new Error('expected a guarded fetch')
  return beforeQuery
}

describe('usage service cache', () => {
  it('caches ok snapshots for 5 minutes and degraded ones for 1 minute', async () => {
    let now = 0
    const counts = { claude: 0, codex: 0 }
    const service = new UsageService({
      now: () => now,
      fetchers: {
        claude: async () => {
          counts.claude++
          return ok('claude')
        },
        codex: async () => {
          counts.codex++
          return { ...ok('codex'), status: 'error' }
        },
      },
    })
    await service.snapshot()
    now = DEGRADED_CACHE_TTL_MS - 1
    await service.snapshot()
    expect(counts).toEqual({ claude: 1, codex: 1 })
    now = DEGRADED_CACHE_TTL_MS
    await service.snapshot()
    expect(counts).toEqual({ claude: 1, codex: 2 })
    now = CACHE_TTL_MS
    await service.snapshot()
    expect(counts).toEqual({ claude: 2, codex: 3 })
  })

  it('coalesces concurrent requests and turns a throwing fetcher into an error snapshot', async () => {
    let calls = 0
    const gate = Promise.withResolvers<undefined>()
    const service = new UsageService({
      fetchers: {
        claude: async () => {
          calls++
          await gate.promise
          return ok('claude')
        },
        codex: async () => {
          throw new Error('boom')
        },
      },
    })
    const pending = [service.snapshot(), service.snapshot()]
    gate.resolve(undefined)
    const [first, second] = await Promise.all(pending)
    expect(calls).toBe(1)
    expect(first).toEqual(second)
    expect([first?.[1]?.status, first?.[1]?.detail]).toEqual(['error', 'unreachable'])
  })

  it('invalidate drops an in-flight fetch: pre-reset numbers are never cached', async () => {
    let calls = 0
    const gate = Promise.withResolvers<undefined>()
    const service = new UsageService({
      fetchers: {
        codex: async () => {
          const n = ++calls
          if (n === 1) await gate.promise
          return { ...ok('codex'), lines: [{ label: 'n', value: String(n) }] }
        },
      },
    })
    const stale = service.snapshot(['codex'])
    await tick()
    service.invalidate('codex')
    const fresh = await service.snapshot(['codex'])
    gate.resolve(undefined)
    expect((await stale)[0]?.lines[0]?.value).toBe('2')
    expect(fresh[0]?.lines[0]?.value).toBe('2')
    expect((await service.snapshot(['codex']))[0]?.lines[0]?.value).toBe('2')
    expect(calls).toBe(2)
  })

  it('ignores unknown providers and has no manual refresh without a gate', async () => {
    const service = new UsageService({ fetchers: { claude: async () => ok('claude') } })
    expect(await service.snapshot(['evil', '__proto__'])).toEqual([])
    expect(service.refreshEgress('claude')).toBeNull()
  })
})

describe('usage service egress guard', () => {
  it('refresh probes only enabled providers, and never authorizes a new query with cached probe data', async () => {
    let now = 0
    let country = 'DE'
    const events: string[] = []
    const gate = createEgressGate({
      now: () => now,
      getRule: () => 'country == "DE"',
      probe: async (provider) => {
        events.push(`probe:${provider}`)
        return { ip: '203.0.113.7', country }
      },
    })
    const service = new UsageService({
      now: () => now,
      gate,
      fetchers: {
        claude: async () => {
          throw new Error('disabled')
        },
        codex: async (_now, beforeQuery) => {
          await required(beforeQuery)()
          events.push('quota:codex')
          return ok('codex')
        },
      },
    })
    expect((await service.snapshot(['codex']))[0]?.egress?.country).toBe('DE')
    country = 'SG'
    await service.snapshot(['codex'])
    expect(events).toEqual(['probe:codex', 'quota:codex'])
    now = CACHE_TTL_MS
    const [blocked] = await service.snapshot(['codex'])
    expect([
      blocked?.status,
      blocked?.detail,
      blocked?.egress?.host,
      blocked?.egress?.country,
      blocked?.limits.length,
    ]).toEqual(['blocked', 'egress-mismatch', 'openai.com', 'SG', 0])
    expect(events).toEqual(['probe:codex', 'quota:codex', 'probe:codex'])
  })

  it('an independent quota retry re-probes; if location is unknown it cannot run', async () => {
    const calls: string[] = []
    const gate = createEgressGate({
      getRule: () => 'country != "US"',
      probe: async () => {
        const first = calls.length === 0
        calls.push('probe')
        return first ? { ip: '203.0.113.7', country: 'DE' } : { ip: '203.0.113.7' }
      },
    })
    const service = new UsageService({
      gate,
      fetchers: {
        claude: async (_now, beforeQuery) => {
          await required(beforeQuery)()
          calls.push('first quota request')
          await required(beforeQuery)()
          calls.push('retry')
          return ok('claude')
        },
      },
    })
    const [blocked] = await service.snapshot()
    expect(blocked?.detail).toBe('egress-unverified')
    expect(calls).toEqual(['probe', 'first quota request', 'probe'])
  })

  it('a broken trace is display-only without rules', async () => {
    const gate = createEgressGate({
      getRule: () => '',
      probe: async () => {
        throw new Error('probe timeout')
      },
    })
    const service = new UsageService({ gate, fetchers: { claude: async () => ok('claude') } })
    const [snap] = await service.snapshot()
    expect(snap?.status).toBe('ok')
    expect(snap?.egress?.host).toBe('anthropic.com')
    expect(snap?.egress?.ip).toBeUndefined()
  })

  it('manual-only mode polls unguarded quota without probing and never polls guarded quota', async () => {
    let time = 0
    let country = 'DE'
    let autoDetect = false
    const events: string[] = []
    const gate = createEgressGate({
      now: () => time,
      getRule: (p) => (p === 'claude' ? 'country == "DE"' : ''),
      probe: async (p) => {
        events.push(`probe:${p}`)
        return { ip: '203.0.113.7', country }
      },
    })
    const fetcher = (p: string) => async (_now?: number, beforeQuery?: BeforeQuery) => {
      await required(beforeQuery)()
      events.push(`quota:${p}`)
      return ok(p)
    }
    const service = new UsageService({
      now: () => time,
      gate,
      autoDetect: () => autoDetect,
      fetchers: { claude: fetcher('claude'), codex: fetcher('codex') },
    })

    const [paused, codex] = await service.snapshot()
    expect(paused).toStrictEqual({
      provider: 'claude',
      status: 'manual',
      limits: [],
      lines: [],
      quotaManual: true,
      egress: { host: 'anthropic.com' },
    })
    expect(codex?.egress).toEqual({ host: 'openai.com' })
    expect(events).toEqual(['quota:codex'])
    const codexRefresh = await service.refreshEgress('codex')
    expect(codexRefresh?.egress.country).toBe('DE')
    expect(codexRefresh?.snapshot).toBeUndefined()
    const first = await service.refreshEgress('claude')
    expect(first?.snapshot?.status).toBe('ok')
    expect(first?.snapshot?.quotaManual).toBe(true)
    expect(events).toEqual(['quota:codex', 'probe:codex', 'probe:claude', 'quota:claude'])

    country = 'US'
    time = CACHE_TTL_MS + 1
    const [last, stillLastCodex] = await service.snapshot()
    expect(last).toEqual(first?.snapshot)
    expect(stillLastCodex?.egress).toEqual(codexRefresh?.egress)
    expect(events).toEqual(['quota:codex', 'probe:codex', 'probe:claude', 'quota:claude', 'quota:codex'])
    const blocked = await service.refreshEgress('claude')
    expect([blocked?.snapshot?.status, blocked?.snapshot?.detail, blocked?.egress.country]).toEqual([
      'blocked',
      'egress-mismatch',
      'US',
    ])
    expect(events.at(-1)).toBe('probe:claude')
    expect(events.filter((e) => e === 'quota:claude')).toHaveLength(1)
    expect((await service.snapshot(['claude']))[0]).toEqual(blocked?.snapshot)

    country = 'DE'
    autoDetect = true
    service.invalidate('claude')
    const [resumed] = await service.snapshot(['claude'])
    expect(events.slice(-2)).toEqual(['probe:claude', 'quota:claude'])
    expect(resumed?.egress?.country).toBe('DE')
    expect(resumed?.quotaManual).toBeUndefined()
  })

  it('a mode change supersedes a running automatic probe and does not consume protected credentials', async () => {
    let enabled = true
    let calls = 0
    const probe = Promise.withResolvers<{ country: string; ip: string }>()
    const gate = createEgressGate({ getRule: () => 'country == "DE"', probe: () => probe.promise })
    const service = new UsageService({
      gate,
      autoDetect: () => enabled,
      fetchers: {
        claude: async () => {
          calls++
          return ok('claude')
        },
      },
    })
    const stale = service.snapshot()
    enabled = false
    service.invalidate('claude')
    probe.resolve({ country: 'DE', ip: '203.0.113.7' })
    const [current] = await stale
    expect(calls).toBe(0)
    expect([current?.status, current?.egress?.checkedAt]).toEqual(['manual', undefined])
  })

  it('manual refresh bypasses the quota cache, coalesces clicks and waits for a running poll', async () => {
    const release = Promise.withResolvers<undefined>()
    let held = false
    const events: string[] = []
    const gate = createEgressGate({
      getRule: () => 'country == "DE"',
      probe: async () => {
        events.push('probe')
        return { ip: '203.0.113.7', country: 'DE' }
      },
    })
    const service = new UsageService({
      gate,
      fetchers: {
        claude: async (_now, beforeQuery) => {
          await required(beforeQuery)()
          events.push('quota')
          if (!held) {
            held = true
            await release.promise
          }
          return ok('claude')
        },
      },
    })
    const poll = service.snapshot()
    const manual = service.refreshEgress('claude')
    expect(service.refreshEgress('claude')).toBe(manual)
    await tick()
    expect(events).toEqual(['probe', 'quota'])
    release.resolve(undefined)
    await poll
    expect((await manual)?.snapshot?.status).toBe('ok')
    expect(events).toEqual(['probe', 'quota', 'probe', 'quota'])
    await service.snapshot()
    expect(events).toHaveLength(4)
  })

  it('a poll waits for a running manual refresh, and a superseded refresh reports nothing', async () => {
    const probe = Promise.withResolvers<{ ip: string }>()
    const gate = createEgressGate({ getRule: () => '', probe: () => probe.promise })
    const service = new UsageService({ gate, fetchers: { codex: async () => ok('codex') } })
    const manual = service.refreshEgress('codex')
    const poll = service.snapshot(['codex'])
    service.invalidate('codex')
    probe.resolve({ ip: '203.0.113.7' })
    expect(await manual).toBeNull()
    expect((await poll)[0]?.status).toBe('ok')
  })
})
