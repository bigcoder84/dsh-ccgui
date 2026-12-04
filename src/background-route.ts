/**
 * The background task routes, under `/dsh-ccgui/background`: the composer's task bar lists
 * a session's CLI tasks and stops one, the session list asks which sessions have work
 * running, and the settings page reads and saves the background settings. Like the other
 * routes, the harness's web server leaves authentication to each route, so every request
 * first asks `connection` for a rejection.
 * @module dsh-ccgui/background-route
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { asBackgroundSettings } from './background-settings.ts'
import type { BackgroundSettings } from './background-settings.ts'
import { BACKGROUND_OPERATIONS, BACKGROUND_ROUTE_PREFIX } from './constants.ts'
import { BodyTooLarge, isObject, isText, messageOf, readJson, sendJson } from './route-json.ts'
import type { BackgroundTask } from './session/background-tasks.ts'

/** What the routes read from, and act through. */
export interface BackgroundRoutes {
  backgroundTasksFor(sessionId: string, provider: string): readonly BackgroundTask[]
  stopBackgroundTask(sessionId: string, provider: string, taskId: string): Promise<boolean>
  runningBackgroundTasks(): Readonly<Record<string, number>>
}

/** Where the settings are kept. */
export interface BackgroundSettingsAccess {
  current(): BackgroundSettings
  save(next: BackgroundSettings): Promise<void>
}

/** The method each operation takes. */
const METHODS: Readonly<Record<string, 'GET' | 'POST'>> = {
  [BACKGROUND_OPERATIONS.list]: 'POST',
  [BACKGROUND_OPERATIONS.stop]: 'POST',
  [BACKGROUND_OPERATIONS.running]: 'GET',
  [BACKGROUND_OPERATIONS.settings]: 'GET',
  [BACKGROUND_OPERATIONS.save]: 'POST',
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

async function saveSettings(settings: BackgroundSettingsAccess, req: IncomingMessage, res: ServerResponse) {
  const next = asBackgroundSettings(await readJson(req, MAX_BODY_BYTES))
  if (next === undefined) {
    sendJson(res, 400, { success: false, error: '设置格式不正确' })
    return
  }
  try {
    await settings.save(next)
    sendJson(res, 200, { success: true, data: settings.current() })
  } catch (error: unknown) {
    sendJson(res, 500, { success: false, error: `保存设置失败：${messageOf(error)}` })
  }
}

/** The answer to a GET, which reads and needs no body. */
function readAnswer(routes: BackgroundRoutes, operation: string, settings: BackgroundSettingsAccess): unknown {
  return operation === BACKGROUND_OPERATIONS.settings
    ? settings.current()
    : { running: routes.runningBackgroundTasks() }
}

/**
 * Build the handler for the background task routes.
 * @param routes - the session registry.
 * @param connection - the harness's trust check.
 * @param settings - where the background settings are kept.
 * @returns the request handler.
 */
export function backgroundHandler(
  routes: BackgroundRoutes,
  connection: BackgroundConnection,
  settings: BackgroundSettingsAccess,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const rejection = connection.requestRejection(req)
    if (rejection !== undefined) {
      sendJson(res, rejection, { success: false, error: '未授权' })
      return
    }
    const operation = operationOf(req)
    const method = METHODS[operation]
    if (method === undefined) {
      sendJson(res, 404, { success: false, error: '没有这个操作' })
      return
    }
    if (req.method !== method) {
      sendJson(res, 405, { success: false, error: `只支持 ${method}` }, { allow: method })
      return
    }
    if (method === 'GET') {
      sendJson(res, 200, { success: true, data: readAnswer(routes, operation, settings) })
      return
    }
    try {
      if (operation === BACKGROUND_OPERATIONS.save) await saveSettings(settings, req, res)
      else await answerPost(routes, operation, req, res)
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
 * @param settings - where the background settings are kept.
 * @returns a disposer that unregisters the routes.
 */
export function registerBackgroundRoutes(
  server: BackgroundWebServer,
  routes: BackgroundRoutes,
  connection: BackgroundConnection,
  settings: BackgroundSettingsAccess,
): () => void {
  return server.register({
    kind: 'prefix',
    path: BACKGROUND_ROUTE_PREFIX,
    handler: backgroundHandler(routes, connection, settings),
  })
}
