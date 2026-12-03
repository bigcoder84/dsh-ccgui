/**
 * The background task routes, under `/dsh-ccgui/background`: the composer's task bar lists
 * a session's CLI tasks and stops one, and the session list asks which sessions have work
 * running. Like the other routes, the harness's web server leaves authentication to each
 * route, so every request first asks `connection` for a rejection.
 * @module dsh-ccgui/background-route
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { BACKGROUND_OPERATIONS, BACKGROUND_ROUTE_PREFIX } from './constants.ts'
import { BodyTooLarge, isObject, isText, messageOf, readJson, sendJson } from './route-json.ts'
import type { BackgroundTask } from './session/background-tasks.ts'

/** What the routes read from, and act through. */
export interface BackgroundRoutes {
  backgroundTasksFor(sessionId: string, provider: string): readonly BackgroundTask[]
  stopBackgroundTask(sessionId: string, provider: string, taskId: string): Promise<boolean>
  runningBackgroundTasks(): Readonly<Record<string, number>>
}

/** The parts of the harness's `webServer` and `connection` services this module uses. */
interface BackgroundWebServer {
  register(route: {
    kind: 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>
  }): () => void
}
interface BackgroundConnection {
  requestRejection(request: { readonly headers: IncomingMessage['headers'] }): 401 | 403 | undefined
}

/** A body is a few ids; anything larger is not a request these routes take. */
const MAX_BODY_BYTES = 4 * 1024

interface TaskRequest {
  readonly sessionId: string
  readonly provider: string
  readonly taskId?: string
}

async function fieldsOf(req: IncomingMessage): Promise<TaskRequest | undefined> {
  const body = await readJson(req, MAX_BODY_BYTES)
  if (!isObject(body) || !isText(body.sessionId) || !isText(body.provider)) return undefined
  return { sessionId: body.sessionId, provider: body.provider, ...(isText(body.taskId) ? { taskId: body.taskId } : {}) }
}

function operationOf(req: IncomingMessage): string {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname
  return path.startsWith(`${BACKGROUND_ROUTE_PREFIX}/`) ? path.slice(BACKGROUND_ROUTE_PREFIX.length + 1) : ''
}

async function answerPost(
  routes: BackgroundRoutes,
  operation: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const fields = await fieldsOf(req)
  if (fields === undefined) {
    sendJson(res, 400, { success: false, error: '请求缺少会话或 CLI' })
    return
  }
  const { sessionId, provider, taskId } = fields
  if (operation === BACKGROUND_OPERATIONS.list) {
    sendJson(res, 200, { success: true, data: { tasks: routes.backgroundTasksFor(sessionId, provider) } })
    return
  }
  if (taskId === undefined) {
    sendJson(res, 400, { success: false, error: '请求缺少任务' })
    return
  }
  try {
    const stopped = await routes.stopBackgroundTask(sessionId, provider, taskId)
    sendJson(res, 200, { success: true, data: { stopped } })
  } catch (error: unknown) {
    sendJson(res, 502, { success: false, error: `停止后台任务失败：${messageOf(error)}` })
  }
}

/**
 * Build the handler for the background task routes.
 * @param routes - the session registry.
 * @param connection - the harness's trust check.
 * @returns the request handler.
 */
export function backgroundHandler(
  routes: BackgroundRoutes,
  connection: BackgroundConnection,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const rejection = connection.requestRejection(req)
    if (rejection !== undefined) {
      sendJson(res, rejection, { success: false, error: '未授权' })
      return
    }
    const operation = operationOf(req)
    const method = operation === BACKGROUND_OPERATIONS.running ? 'GET' : 'POST'
    if (
      operation !== BACKGROUND_OPERATIONS.running &&
      operation !== BACKGROUND_OPERATIONS.list &&
      operation !== BACKGROUND_OPERATIONS.stop
    ) {
      sendJson(res, 404, { success: false, error: '没有这个操作' })
      return
    }
    if (req.method !== method) {
      sendJson(res, 405, { success: false, error: `只支持 ${method}` }, { allow: method })
      return
    }
    if (method === 'GET') {
      sendJson(res, 200, { success: true, data: { running: routes.runningBackgroundTasks() } })
      return
    }
    try {
      await answerPost(routes, operation, req, res)
    } catch (error: unknown) {
      const tooLarge = error instanceof BodyTooLarge
      sendJson(res, tooLarge ? 413 : 400, { success: false, error: tooLarge ? '请求内容过大' : '请求格式不正确' })
    }
  }
}

/**
 * Serve the background task routes on the harness's web server.
 * @param server - the harness's web server.
 * @param routes - the session registry.
 * @param connection - the harness's trust check.
 * @returns a disposer that unregisters the routes.
 */
export function registerBackgroundRoutes(
  server: BackgroundWebServer,
  routes: BackgroundRoutes,
  connection: BackgroundConnection,
): () => void {
  return server.register({
    kind: 'prefix',
    path: BACKGROUND_ROUTE_PREFIX,
    handler: backgroundHandler(routes, connection),
  })
}
