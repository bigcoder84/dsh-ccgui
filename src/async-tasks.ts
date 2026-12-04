/**
 * The `asyncTasks` extension: work a CLI keeps running after its turn ends — a command it
 * sent to the background, a monitor — and the turns it starts on its own when such work
 * finishes. Core ACP has no such updates. The Claude adapter sends them, under the
 * JetBrains AIR profile, to a client that asks for them in `initialize` (see
 * `client-extensions.ts`). The SDK rejects them as unknown `session/update` kinds, so they
 * are renamed on the wire (see `extension-relay.ts`) and checked here field by field.
 * @module dsh-ccgui/async-tasks
 */

/** The extension request that stops one task, or interrupts a turn the CLI started on its own. */
export const ASYNC_TASK_STOP_METHOD = '_session/async_task/stop'

/** Every update kind of the extension starts with this. */
export const ASYNC_TASK_UPDATE_PREFIX = 'async_task_'

/** The task type of a turn the CLI started on its own, with no prompt to answer. */
export const AUTONOMOUS_TURN_TYPE = 'turn'

/** Where a task is. A state the extension adds later reads as still running. */
export type AsyncTaskState = 'running' | 'completed' | 'failed' | 'stopped'

/** One update of the extension, checked. */
export type AsyncTaskUpdate =
  | {
      readonly kind: 'spawned'
      readonly id: string
      readonly name: string
      /** `shell`, `monitor`, `turn`, or another type the CLI names. */
      readonly taskType: string
      readonly description?: string
      readonly canStop: boolean
      /** The tool call that started it, whose later updates carry its output and exit code. */
      readonly toolCallId?: string
    }
  | { readonly kind: 'progress'; readonly id: string; readonly name?: string; readonly description?: string }
  | { readonly kind: 'state'; readonly id: string; readonly state: AsyncTaskState; readonly summary?: string }

const TERMINAL_STATES: ReadonlySet<string> = new Set(['completed', 'failed', 'stopped'])

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** Optional text fields go in only when present, so an absent one never reads as empty. */
function optional<K extends string>(key: K, value: unknown): Partial<Record<K, string>> {
  const found = text(value)
  return found === undefined ? {} : ({ [key]: found } as Record<K, string>)
}

function readState(value: unknown): AsyncTaskState {
  return typeof value === 'string' && TERMINAL_STATES.has(value) ? (value as AsyncTaskState) : 'running'
}

/**
 * Read one update, which comes from outside this plugin and is checked rather than trusted.
 * @param update - the `update` of a `session/update` notification.
 * @returns the update, or undefined when it is not one of the extension's or is malformed.
 */
export function readAsyncTaskUpdate(update: unknown): AsyncTaskUpdate | undefined {
  if (!isRecord(update)) return undefined
  const id = text(update.asyncTaskId)
  if (id === undefined) return undefined
  switch (update.sessionUpdate) {
    case 'async_task_spawned': {
      const taskType = text(update.taskType) ?? 'task'
      const name = text(update.name) ?? text(update.description) ?? taskType
      return {
        kind: 'spawned',
        id,
        name,
        taskType,
        ...optional('description', update.description),
        canStop: update.canStop !== false,
        ...optional('toolCallId', update.toolCallId),
      }
    }
    case 'async_task_progress':
      return { kind: 'progress', id, ...optional('name', update.name), ...optional('description', update.description) }
    case 'async_task_state_update':
      return { kind: 'state', id, state: readState(update.state), ...optional('summary', update.summary) }
    default:
      return undefined
  }
}

/**
 * Read the answer to a stop request.
 * @param answer - the response's result.
 * @returns whether the CLI stopped the task.
 */
export function readStopAnswer(answer: unknown): boolean {
  return isRecord(answer) && answer.stopped === true
}
