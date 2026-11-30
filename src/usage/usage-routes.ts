/**
 * The quota rings' HTTP plumbing under `/dsh-ccgui/usage/<operation>`: adapts the harness web
 * server's Node request to the handlers' request abstraction and writes their reply. The web
 * server leaves authentication to each route, so every request is first admitted by
 * `connection` (its Host/Origin fence and login-token check), and, like the standalone plugin's
 * exact Connection routes, only the owner Peer gets through: these spend a Codex reset and
 * change the egress guard.
 * @module dsh-ccgui/usage/usage-routes
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { USAGE_OPERATIONS, USAGE_ROUTE_PREFIX } from '../constants.ts'
import { MAX_JSON_BODY } from './usage-handlers.ts'
import type { UsageHandler, UsageReply, UsageRequest } from './usage-handlers.ts'

// UTF-8 spends at most 3 bytes per UTF-16 unit, so a body cut off past this many bytes is still
// longer than MAX_JSON_BODY characters: it gets the same refusal without being buffered whole.
const MAX_BODY_BYTES = 4 * MAX_JSON_BODY
// Only the URL's path and query are read; the base just makes it parseable.
const URL_BASE = 'http://localhost'

type UsageOperation = (typeof USAGE_OPERATIONS)[keyof typeof USAGE_OPERATIONS]

/** One handler per operation. */
export type UsageHandlers = Readonly<Record<UsageOperation, UsageHandler>>

/** The parts of the harness's `webServer` service the route uses. */
export interface UsageWebServer {
  register(route: {
    kind: 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>
  }): () => void
}

/** The parts of the harness's `connection` service the route uses. */
export interface UsageConnection {
  admit(request: {
    readonly headers: IncomingMessage['headers']
  }): { readonly peer: { readonly principal: { readonly kind: string } } } | { readonly rejection: 401 | 403 }
}

/** The connection's verdict: undefined lets the request through. */
function rejectionOf(connection: UsageConnection, req: IncomingMessage): 401 | 403 | undefined {
  const admission = connection.admit(req)
  if ('rejection' in admission) return admission.rejection
  return admission.peer.principal.kind === 'owner' ? undefined : 403
}

/** Read the body up to the cap; undefined past it. */
async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length
    if (size > MAX_BODY_BYTES) return undefined
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function requestOf(req: IncomingMessage): UsageRequest {
  return {
    method: req.method ?? 'GET',
    url: new URL(req.url ?? '/', URL_BASE),
    header: (name) => {
      const value = req.headers[name.toLowerCase()]
      return Array.isArray(value) ? value[0] : value
    },
    text: () => readBody(req),
  }
}

function send(res: ServerResponse, { status, body }: UsageReply): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** Only `<prefix>/<operation>` (a trailing slash allowed) reaches a handler, as with exact routes. */
function operationOf(req: IncomingMessage, handlers: UsageHandlers): UsageHandler | undefined {
  const path = new URL(req.url ?? '/', URL_BASE).pathname.replace(/\/$/, '')
  const operation = Object.values(USAGE_OPERATIONS).find((name) => path === `${USAGE_ROUTE_PREFIX}/${name}`)
  return operation === undefined ? undefined : handlers[operation]
}

/**
 * Build the handler for every quota ring route.
 * @param handlers - one handler per operation.
 * @param connection - the harness's trust check.
 * @param warn - logs failures that are not the caller's doing.
 * @returns the request handler.
 */
export function usageHandler(
  handlers: UsageHandlers,
  connection: UsageConnection,
  warn: (message: string) => void,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const rejection = rejectionOf(connection, req)
    if (rejection !== undefined) {
      send(res, { status: rejection, body: { ok: false, code: 'unauthorized' } })
      return
    }
    const handler = operationOf(req, handlers)
    if (handler === undefined) {
      send(res, { status: 404, body: { ok: false, code: 'not-found' } })
      return
    }
    try {
      send(res, await handler(requestOf(req)))
    } catch (error: unknown) {
      warn(`ccgui: quota route failed: ${error instanceof Error ? error.message : String(error)}`)
      send(res, { status: 500, body: { ok: false, code: 'unknown' } })
    }
  }
}
