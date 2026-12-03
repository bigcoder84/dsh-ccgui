/**
 * The browser side of the background task routes: the task bar lists a session's CLI
 * tasks and stops one, and the session list reads how many tasks run in each session.
 * Answers come from the plugin's own server half and are still checked field by field.
 * @module dsh-ccgui/client/background/background-api
 */

import { BACKGROUND_OPERATIONS, BACKGROUND_ROUTE_PREFIX } from '../../constants.ts'
import type { PostJson } from '../mode-api.ts'
import type { TaskState, TaskView } from './task-view.ts'

/** What the task bar calls. */
export interface BackgroundApi {
  /** @returns the tasks of the session's CLI on that route. */
  list(provider: string): Promise<readonly TaskView[]>
  /** @returns whether the CLI stopped the task. */
  stop(provider: string, taskId: string): Promise<boolean>
}

const STATES: ReadonlySet<string> = new Set(['running', 'completed', 'failed', 'stopped'])

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function optionalText<K extends string>(key: K, value: unknown): Partial<Record<K, string>> {
  return isText(value) ? ({ [key]: value } as Record<K, string>) : {}
}

function taskOf(value: unknown): TaskView[] {
  if (!isObject(value)) return []
  const { id, name, taskType, state, canStop, startedAt, endedAt } = value
  if (!isText(id) || !isText(name) || !isText(taskType) || !isTime(startedAt)) return []
  if (typeof state !== 'string' || !STATES.has(state)) return []
  return [
    {
      id,
      name,
      taskType,
      ...optionalText('description', value.description),
      state: state as TaskState,
      canStop: canStop === true,
      startedAt,
      ...(isTime(endedAt) ? { endedAt } : {}),
      ...optionalText('summary', value.summary),
    },
  ]
}

/** A failing answer may carry no JSON at all, such as a proxy's error page. */
async function bodyOf(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown
  } catch {
    // Only the status is left to report, which dataOf does.
    return undefined
  }
}

async function dataOf(response: Response, what: string): Promise<Record<string, unknown>> {
  const body = await bodyOf(response)
  if (!isObject(body) || body.success !== true) {
    const reason = isObject(body) && isText(body.error) ? body.error : `HTTP ${response.status}`
    throw new Error(`${what}失败：${reason}`)
  }
  return isObject(body.data) ? body.data : {}
}

const operation = (name: string): string => `${BACKGROUND_ROUTE_PREFIX}/${name}`

const postJson = (post: PostJson, name: string, body: object): Promise<Response> =>
  post(operation(name), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

/**
 * @param post - the fetch to post with.
 * @param sessionId - the harness session whose CLI the bar speaks for.
 * @returns the task bar's calls.
 */
export function createBackgroundApi(post: PostJson, sessionId: string): BackgroundApi {
  return {
    list: async (provider) => {
      const data = await dataOf(
        await postJson(post, BACKGROUND_OPERATIONS.list, { sessionId, provider }),
        '读取后台任务',
      )
      return Array.isArray(data.tasks) ? data.tasks.flatMap(taskOf) : []
    },
    stop: async (provider, taskId) => {
      const data = await dataOf(
        await postJson(post, BACKGROUND_OPERATIONS.stop, { sessionId, provider, taskId }),
        '停止后台任务',
      )
      return data.stopped === true
    },
  }
}

/** One API per session: the bar reads in an effect, which a new object each render would re-run. */
const perSession = new Map<string, BackgroundApi>()

/**
 * @param post - the fetch to post with.
 * @param sessionId - the harness session whose CLI the bar speaks for.
 * @returns the API for that session, the same object on every call.
 */
export function backgroundApiFor(post: PostJson, sessionId: string): BackgroundApi {
  const known = perSession.get(sessionId)
  if (known !== undefined) return known
  const created = createBackgroundApi(post, sessionId)
  perSession.set(sessionId, created)
  return created
}

/**
 * Read how many tasks run in each session.
 * @param post - the fetch to call with.
 * @returns the count by harness session, for sessions with any.
 */
export async function readRunningTasks(post: PostJson): Promise<Readonly<Record<string, number>>> {
  const data = await dataOf(await post(operation(BACKGROUND_OPERATIONS.running), { method: 'GET' }), '读取后台任务')
  const running = isObject(data.running) ? data.running : {}
  return Object.fromEntries(
    Object.entries(running).filter((entry): entry is [string, number] => isTime(entry[1]) && entry[1] > 0),
  )
}
