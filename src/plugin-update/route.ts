/**
 * The plugin update routes, under `/dsh-ccgui/plugin-update`: `status` reads where the plugin's
 * checkout stands against its upstream, `update` fast-forwards and builds it, and `notice` and
 * `latest` answer the model picker and the opening settings tab with a check at most two hours
 * old. Like the other routes, every request first asks `connection` for a rejection.
 * @module dsh-ccgui/plugin-update/route
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { PLUGIN_UPDATE_OPERATIONS, PLUGIN_UPDATE_ROUTE } from '../constants.ts'
import { BodyTooLarge, isObject, messageOf, readJson, sendJson } from '../route-json.ts'
import type { NoticeUpdater } from './notice.ts'
import { PluginUpdateError } from './updater.ts'

const MAX_BODY_BYTES = 4 * 1024

export interface UpdateWebServer {
  register(route: {
    kind: 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>
  }): () => void
}
export interface UpdateConnection {
  requestRejection(request: { readonly headers: IncomingMessage['headers'] }): 401 | 403 | undefined
}

/** A request the page got wrong; answered with 400. */
class UpdateRequestError extends Error {
  override name = 'UpdateRequestError'
}

function statusOf(error: unknown): number {
  if (error instanceof BodyTooLarge) return 413
  if (error instanceof UpdateRequestError || error instanceof SyntaxError) return 400
  if (error instanceof PluginUpdateError) return 409
  return 500
}

async function answer(updater: NoticeUpdater, req: IncomingMessage): Promise<unknown> {
  const segment =
    (req.url ?? '')
      .split('?')[0]
      ?.split('/')
      .filter((part) => part !== '')
      .pop() ?? ''
  const body = await readJson(req, MAX_BODY_BYTES)
  if (!isObject(body) || Array.isArray(body)) throw new UpdateRequestError('请求格式不正确')
  if (segment === PLUGIN_UPDATE_OPERATIONS.status) {
    if (body.fetch !== undefined && typeof body.fetch !== 'boolean') throw new UpdateRequestError('fetch 必须是布尔值')
    return updater.status({ fetch: body.fetch !== false })
  }
  if (segment === PLUGIN_UPDATE_OPERATIONS.kind) return { kind: await updater.kind() }
  if (segment === PLUGIN_UPDATE_OPERATIONS.notice) return updater.notice()
  if (segment === PLUGIN_UPDATE_OPERATIONS.latest) return updater.latest()
  if (segment === PLUGIN_UPDATE_OPERATIONS.update) return updater.update()
  throw new UpdateRequestError('不支持的操作')
}

/**
 * Build the handler for the plugin update routes.
 * @param updater - reads and runs the update.
 * @param connection - the harness's trust check.
 * @param warn - logs an unexpected failure.
 * @returns the request handler.
 */
export function pluginUpdateHandler(
  updater: NoticeUpdater,
  connection: UpdateConnection,
  warn: (message: string) => void,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const rejection = connection.requestRejection(req)
    if (rejection !== undefined) {
      sendJson(res, rejection, { success: false, error: '未授权' })
      return
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { success: false, error: '只支持 POST' }, { allow: 'POST' })
      return
    }
    try {
      sendJson(res, 200, { success: true, data: await answer(updater, req) })
    } catch (error: unknown) {
      const status = statusOf(error)
      if (status === 500) warn(`ccgui: plugin update failed: ${messageOf(error)}`)
      sendJson(res, status, {
        success: false,
        error: error instanceof SyntaxError ? '请求格式不正确' : messageOf(error),
      })
    }
  }
}

/**
 * Serve the plugin update routes on the harness's web server.
 * @param server - the harness's web server.
 * @param connection - the harness's trust check.
 * @param updater - reads and runs the update.
 * @param warn - logs an unexpected failure.
 * @returns a disposer that unregisters the routes.
 */
export function registerPluginUpdateRoute(
  server: UpdateWebServer,
  connection: UpdateConnection,
  updater: NoticeUpdater,
  warn: (message: string) => void,
): () => void {
  return server.register({
    kind: 'prefix',
    path: PLUGIN_UPDATE_ROUTE,
    handler: pluginUpdateHandler(updater, connection, warn),
  })
}
