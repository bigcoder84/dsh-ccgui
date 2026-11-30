/**
 * Shared stand-ins for the quota ring tests: a handler request built from a Fetch `Request`,
 * and a call through the Node route adapter with a captured reply.
 * @module tests/usage/fixtures
 */

import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { UsageRequest } from '../../src/usage/usage-handlers.ts'

/** The handlers' request abstraction over a Fetch `Request`. */
export function usageRequest(request: Request): UsageRequest {
  return {
    method: request.method,
    url: new URL(request.url),
    header: (name) => request.headers.get(name) ?? undefined,
    text: () => request.text(),
  }
}

export const url = (path: string): string => `http://localhost${path}`

export interface RouteCall {
  readonly method?: string
  readonly path: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string | readonly Buffer[]
}

export interface RouteReply {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly json: unknown
}

/** Call a Node route handler with a fake request and capture what it writes. */
export async function callRoute(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  { method = 'GET', path, headers = {}, body = '' }: RouteCall,
): Promise<RouteReply> {
  const chunks = typeof body === 'string' ? (body === '' ? [] : [Buffer.from(body)]) : body
  const req = Object.assign(Readable.from(chunks), { method, url: path, headers }) as unknown as IncomingMessage
  const captured = { status: 0, headers: {} as Record<string, string>, text: '' }
  const res = {
    writeHead: (status: number, head: Record<string, string>) => {
      captured.status = status
      captured.headers = head
    },
    end: (chunk?: string) => {
      captured.text = chunk ?? ''
    },
  } as unknown as ServerResponse
  await handler(req, res)
  return { status: captured.status, headers: captured.headers, json: JSON.parse(captured.text) as unknown }
}
