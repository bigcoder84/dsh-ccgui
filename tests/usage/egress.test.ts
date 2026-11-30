import { describe, expect, it } from 'vitest'
import { compileEgressRule } from '../../src/usage/egress-rule.ts'
import type { EgressFacts } from '../../src/usage/egress-rule.ts'
import { createEgressGate } from '../../src/usage/egress-gate.ts'
import { parseEgressTrace, probeEgress } from '../../src/usage/egress-probe.ts'
import type { ExecFile } from '../../src/usage/exec.ts'

const evaluate = (expression: string, egress: EgressFacts): boolean | undefined => {
  const rule = compileEgressRule(expression)
  if (rule === null) throw new Error('expected a rule')
  return rule(egress)
}

describe('egress rules', () => {
  it('allow expressions normalize countries and IPv6, with AND taking precedence', () => {
    const egress = { ip: '2001:db8::7', country: 'DE' }
    expect(compileEgressRule('  ')).toBeNull()
    expect(evaluate('country == "de" && ip == "2001:0DB8:0:0:0:0:0:7"', egress)).toBe(true)
    expect(evaluate('country == "DE" || country == "SG" && ip == "203.0.113.7"', egress)).toBe(true)
    expect(evaluate('(country == "DE" || country == "SG") && ip == "203.0.113.7"', egress)).toBe(false)
  })

  it('unknown attributes do not satisfy comparisons; code and malformed rules are refused', () => {
    expect(evaluate('country != "US"', {})).toBeUndefined()
    expect(evaluate('country == "DE" && ip == "203.0.113.7"', { country: 'DE' })).toBeUndefined()
    expect(evaluate('country == "DE" || ip == "203.0.113.7"', { country: 'DE' })).toBe(true)
    expect(evaluate('country != "US" || ip == "203.0.113.7"', { country: 'US', ip: '203.0.113.8' })).toBe(false)
    for (const invalid of [
      undefined,
      'true',
      'ip == "a"',
      'ip == "999.0.0.1"',
      'ip == "fe80::1%en0"',
      'country == "FRA"',
      'country == "XX"',
      'country == "US" || true',
      'country == "US";eval("x")',
      'ip == "1.2.3.4" &&',
      '(country == "DE"',
      ' '.repeat(513),
      'ip "1.2.3.4"',
      'ip == country',
    ]) {
      expect(() => compileEgressRule(invalid), String(invalid)).toThrow(SyntaxError)
    }
  })
})

describe('egress probe', () => {
  it('trace uses the echoed host and a valid IP, not the CDN location or a placeholder country', () => {
    expect(parseEgressTrace('h=openai.com\r\nip=203.0.113.7\r\nloc=DE\r\ncolo=HKG\r\n', 'openai.com')).toEqual({
      ip: '203.0.113.7',
      country: 'DE',
    })
    for (const unknown of ['XX', 'ZZ', 'T1']) {
      expect(parseEgressTrace(`h=openai.com\nip=2001:DB8::7\nloc=${unknown}`, 'openai.com')).toEqual({
        ip: '2001:db8::7',
      })
    }
    expect(parseEgressTrace('h=chatgpt.com\nip=203.0.113.7\nloc=DE', 'openai.com')).toEqual({})
    expect(parseEgressTrace('h=openai.com\nip=bad\nloc=DE', 'openai.com')).toEqual({})
    expect(parseEgressTrace('h=openai.com\nip=203.0.113.7\nip=203.0.113.8', 'openai.com')).toEqual({})
  })

  it('official probes never accept a caller URL, send credentials, follow redirects or use cached responses', async () => {
    const hosts: string[] = []
    const fetchImpl = async (target: string, init: RequestInit): Promise<Response> => {
      const host = new URL(target).hostname
      hosts.push(host)
      expect(target).toBe(`https://${host}/cdn-cgi/trace`)
      expect([init.credentials, init.redirect, init.cache]).toEqual(['omit', 'error', 'no-store'])
      expect(Object.hasOwn(init.headers ?? {}, 'Authorization')).toBe(false)
      return new Response(`h=${host}\nip=203.0.113.7\nloc=DE`)
    }
    const opts = { platform: 'linux' as const, fetchImpl }
    expect((await probeEgress('claude', opts)).country).toBe('DE')
    expect((await probeEgress('codex', opts)).country).toBe('DE')
    expect(await probeEgress('custom', opts)).toEqual({})
    expect(hosts).toEqual(['anthropic.com', 'openai.com'])
    for (const reply of [
      Response.redirect('https://openai.com'),
      new Response('x'.repeat(5000)),
      new Response(null, { status: 204 }),
      new Response('nope', { status: 500 }),
    ]) {
      expect(await probeEgress('codex', { ...opts, fetchImpl: async () => reply })).toEqual({})
    }
    const offline = async (): Promise<Response> => {
      throw new TypeError('offline')
    }
    expect(await probeEgress('codex', { ...opts, fetchImpl: offline })).toEqual({})
  })

  it('macOS uses only the system URLSession transport with a bounded, credential-free request', async () => {
    const requests: Parameters<ExecFile>[] = []
    let nodeCalls = 0
    const runMac: ExecFile = async (binary, args, opts) => {
      requests.push([binary, args, opts])
      const host = new URL(args.at(-1) ?? '').hostname
      const status = host === 'openai.com' ? 'HTTP/2.0 200 OK' : 'HTTP/1.1 200'
      return { stdout: `${status}\r\nContent-Type: text/plain\r\n\r\nh=${host}\nip=203.0.113.7\nloc=DE\n` }
    }
    const fetchImpl = async (): Promise<Response> => {
      nodeCalls++
      return new Response('')
    }
    const opts = { platform: 'darwin' as const, runMac, fetchImpl }
    expect(await probeEgress('claude', opts)).toEqual({ ip: '203.0.113.7', country: 'DE' })
    expect(await probeEgress('codex', opts)).toEqual({ ip: '203.0.113.7', country: 'DE' })
    expect(await probeEgress('https://example.com', opts)).toEqual({})
    for (const [i, host] of ['anthropic.com', 'openai.com'].entries()) {
      const [binary, args, cmd] = requests[i] ?? []
      expect(binary).toBe('/usr/bin/nscurl')
      expect(args).toEqual([
        '--ignore-location',
        '--max-time',
        '5',
        '--dump-header',
        '-',
        '--output',
        '-',
        '--header',
        'Cache-Control: no-cache',
        '--header',
        'Accept: text/plain',
        `https://${host}/cdn-cgi/trace`,
      ])
      expect(cmd?.env).toEqual({ PATH: '/usr/bin:/bin', LANG: 'C' })
      expect(cmd?.timeout).toBe(5_500)
      expect(cmd?.maxBuffer).toBe(16_384)
    }
    expect(requests).toHaveLength(2)
    expect(nodeCalls).toBe(0)
  })

  it('macOS probe failures stay unverified, never fall back to a different route', async () => {
    let nodeCalls = 0
    const fetchImpl = async (): Promise<Response> => {
      nodeCalls++
      return new Response('')
    }
    const opts = { platform: 'darwin' as const, fetchImpl }
    const trace = 'h=openai.com\nip=203.0.113.7\nloc=DE\n'
    for (const stdout of [
      trace,
      `HTTP/2.0 302 Found\nLocation: https://chatgpt.com\n\n${trace}`,
      `HTTP/2.0 403 Forbidden\n\n${trace}`,
      `HTTP/1.1 200 Connection established\n\nHTTP/2 302 Found\n\n${trace}`,
      `HTTP/2.0 200 OK\n\n${trace}${'x'.repeat(4096)}`,
      'HTTP/2.0 200 OK\n\nh=chatgpt.com\nip=203.0.113.7\nloc=DE',
    ]) {
      expect(await probeEgress('codex', { ...opts, runMac: async () => ({ stdout }) })).toEqual({})
    }
    const failing: ExecFile = async () => {
      throw new Error('PAC timeout')
    }
    const probe = (provider: string) => probeEgress(provider, { ...opts, runMac: failing })
    const guard = createEgressGate({ probe, getRule: () => 'country == "DE"' })
    await expect(guard('codex').start()).rejects.toMatchObject({ code: 'egress-unverified' })
    expect(nodeCalls).toBe(0)
  })
})

describe('egress gate', () => {
  it('long setup forces another preflight and an updated rule is applied before leaving the Host', async () => {
    let now = 0
    let rule = 'country == "DE"'
    let probes = 0
    const gate = createEgressGate({
      now: () => now,
      getRule: () => rule,
      probe: async () => {
        probes++
        return { ip: '203.0.113.7', country: 'DE' }
      },
    })
    const action = gate('claude')
    await action.start()
    now += 5000
    rule = 'country == "SG"'
    await expect(action.beforeQuery()).rejects.toMatchObject({ code: 'egress-mismatch' })
    expect(probes).toBe(2)
  })

  it('a fresh preflight serves the first attempt; later attempts and invalid rules re-check', async () => {
    let rule: unknown = 'country == "DE"'
    let probes = 0
    const gate = createEgressGate({
      getRule: () => rule,
      probe: async () => {
        probes++
        if (probes === 2) throw new Error('probe failed')
        return { ip: '203.0.113.7', country: 'DE' }
      },
    })
    const check = gate('codex')
    await check.start()
    await check.beforeQuery()
    expect(probes).toBe(1)
    await expect(check.beforeQuery()).rejects.toMatchObject({ code: 'egress-unverified' })
    expect(check.egress).toMatchObject({ host: 'openai.com' })
    expect(check.egress?.ip).toBeUndefined()
    rule = 42
    expect(gate.hasRule('codex')).toBe(true)
    await expect(gate('codex').start()).rejects.toMatchObject({ code: 'egress-unverified' })
    rule = ''
    expect(gate.hasRule('codex')).toBe(false)
    await expect(gate('codex', { probeAllowed: () => false }).start()).resolves.toBeUndefined()
  })
})
