/**
 * Asks a provider's official website which public IP and country this machine reaches it from,
 * through Cloudflare's credential-free `/cdn-cgi/trace`. No provider credentials, externally
 * configured URLs, redirects or GeoIP API are involved.
 * @module dsh-ccgui/usage/egress-probe
 */

import { execFileText } from './exec.ts'
import type { ExecFile } from './exec.ts'
import { normalizeCountry, normalizeIp } from './egress-rule.ts'
import type { FetchImpl } from './usage-types.ts'

/** Each provider's official website, the only hosts a probe ever contacts. */
export const EGRESS_HOSTS: Readonly<Record<string, string>> = Object.freeze({
  claude: 'anthropic.com',
  codex: 'openai.com',
})
const TRACE_TIMEOUT_MS = 5_000
const MAX_TRACE_BYTES = 4_096
const MAC_TRACE_GRACE_MS = 500
const MAC_MAX_BUFFER = 16_384

/** What a probe saw; empty when the website did not report a usable address. */
export interface ProbeResult {
  readonly ip?: string
  readonly country?: string
}

/** A provider with an official website to probe. */
export const isEgressProvider = (provider: unknown): provider is string =>
  typeof provider === 'string' && Object.hasOwn(EGRESS_HOSTS, provider)

/** The website a provider's probe contacts. */
export const egressHost = (provider: string): string | undefined =>
  isEgressProvider(provider) ? EGRESS_HOSTS[provider] : undefined

/** Read `h`, `ip` and `loc`; a repeated field or a different echoed host makes the trace unusable. */
export function parseEgressTrace(text: string, host: string): ProbeResult {
  const fields = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const match = /^(h|ip|loc)=([^\s=]+)$/.exec(line)
    if (!match) continue
    const [, key = '', value = ''] = match
    if (fields.has(key)) return {}
    fields.set(key, value)
  }
  const ip = normalizeIp(fields.get('ip'))
  if (fields.get('h') !== host || !ip) return {}
  const country = normalizeCountry(fields.get('loc'))
  return country ? { ip, country } : { ip }
}

async function readTrace(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return text + decoder.decode()
      bytes += value.byteLength
      if (bytes > MAX_TRACE_BYTES) {
        reader.cancel().catch((_error: unknown) => {
          // The probe already failed; a stream that will not cancel cannot make it worse.
        })
        return ''
      }
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}

async function readMacTrace(url: string, runMac: ExecFile): Promise<string> {
  // nscurl uses macOS URLSession, which resolves the system proxy (including PAC) for this URL.
  // Do not pass the Host's secrets or switch to Node fetch on failure: it can see a different IP.
  const { stdout } = await runMac(
    '/usr/bin/nscurl',
    [
      '--ignore-location',
      '--max-time',
      String(TRACE_TIMEOUT_MS / 1000),
      '--dump-header',
      '-',
      '--output',
      '-',
      '--header',
      'Cache-Control: no-cache',
      '--header',
      'Accept: text/plain',
      url,
    ],
    {
      timeout: TRACE_TIMEOUT_MS + MAC_TRACE_GRACE_MS,
      maxBuffer: MAC_MAX_BUFFER,
      env: { PATH: '/usr/bin:/bin', LANG: 'C' },
    },
  )
  const boundary = /\r?\n\r?\n/.exec(stdout)
  if (!boundary) return ''
  const header = stdout.slice(0, boundary.index)
  const body = stdout.slice(boundary.index + boundary[0].length)
  const statusLine = header.split('\n', 1)[0] ?? ''
  if (
    !/^HTTP\/\d+(?:\.\d+)?[ \t]+200(?:[ \t]|\r?$)/.test(statusLine) ||
    /^\s*HTTP\/\d/.test(body) ||
    Buffer.byteLength(body) > MAX_TRACE_BYTES
  )
    return ''
  return body
}

async function readNodeTrace(url: string, fetchImpl: FetchImpl): Promise<string> {
  const reply = await fetchImpl(url, {
    method: 'GET',
    headers: { 'cache-control': 'no-cache', accept: 'text/plain' },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(TRACE_TIMEOUT_MS),
  })
  if (!reply.ok) {
    reply.body?.cancel().catch((_error: unknown) => {
      // Only the status mattered; an unread body that will not cancel is harmless.
    })
    return ''
  }
  return readTrace(reply)
}

export interface ProbeOptions {
  readonly platform?: NodeJS.Platform
  readonly runMac?: ExecFile
  readonly fetchImpl?: FetchImpl
}

/** Probe one provider's website; any failure is an empty (unknown) result. */
export async function probeEgress(
  provider: string,
  { platform = process.platform, runMac = execFileText, fetchImpl = fetch }: ProbeOptions = {},
): Promise<ProbeResult> {
  const host = egressHost(provider)
  if (host === undefined) return {}
  const url = `https://${host}/cdn-cgi/trace`
  try {
    const text = platform === 'darwin' ? await readMacTrace(url, runMac) : await readNodeTrace(url, fetchImpl)
    return parseEgressTrace(text, host)
  } catch (_error: unknown) {
    // Unreachable, timed out or refused: the egress is unknown, which the rules treat as such.
    return {}
  }
}
