/**
 * Stand-ins for the fetcher tests: a scripted network and a scripted `codex app-server`.
 * @module tests/usage/fetch-fixtures
 */

import type { AppServer } from '../../src/usage/app-server.ts'

export const NOW = Date.parse('2026-11-21T12:00:00Z')
export const home = '/home/u'

/** A reply status with an optional body and headers, or a thrown error. */
export type Reply = readonly [number, unknown?, Record<string, string>?] | Error

interface NetworkCall {
  readonly url: string
  readonly auth: string | undefined
  readonly redirect: RequestRedirect | undefined
  readonly account: string | undefined
}

export interface Network {
  readonly calls: NetworkCall[]
  readonly fetchImpl: (url: string, init: RequestInit) => Promise<Response>
}

/** Replies in order; the last one repeats. */
export function network(replies: readonly Reply[]): Network {
  const queue = [...replies]
  const calls: NetworkCall[] = []
  const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
    const headers = (init.headers ?? {}) as Record<string, string>
    calls.push({ url, auth: headers.Authorization, redirect: init.redirect, account: headers['ChatGPT-Account-Id'] })
    const next = queue.length > 1 ? queue.shift() : queue[0]
    if (next === undefined) throw new Error('no reply scripted')
    if (next instanceof Error) throw next
    const [status, body = {}, responseHeaders = {}] = next
    return new Response(JSON.stringify(body), { status, headers: responseHeaders })
  }
  return { calls, fetchImpl }
}

/** A fixed result, an Error to throw, or a function of the params. */
type Responder = unknown

export interface CliSession {
  readonly calls: [string, unknown][]
  readonly appServer: AppServer
}

/** A `codex app-server` that answers each method from `responses`, recording every call. */
export function cliSession(responses: Readonly<Record<string, Responder>>): CliSession {
  const calls: [string, unknown][] = []
  const appServer: AppServer = async (fn) =>
    fn(async (method, params) => {
      calls.push([method, params])
      const next = responses[method]
      if (next instanceof Error) throw next
      return typeof next === 'function' ? (next as (params: unknown) => unknown)(params) : next
    })
  return { calls, appServer }
}
