/**
 * What the composer's task bar shows of a CLI's background tasks, and how it words them:
 * the tasks still running, the ones that ended a moment ago, and each one's state and time.
 * @module dsh-ccgui/client/background/task-view
 */

/** Where a task is, as the plugin's background route reports it. */
export type TaskState = 'running' | 'completed' | 'failed' | 'stopped'

/** One task, as the plugin's background route reports it. */
export interface TaskView {
  readonly id: string
  readonly name: string
  readonly taskType: string
  readonly description?: string
  readonly state: TaskState
  readonly canStop: boolean
  /** Epoch milliseconds. */
  readonly startedAt: number
  readonly endedAt?: number
  readonly summary?: string
}

/** How long an ended task stays in the bar, so its end is seen before it goes. */
export const ENDED_VISIBLE_MS = 60_000

/**
 * The type of a turn the CLI starts on its own. That turn shows in the conversation, with
 * the harness's own stop button, so the bar leaves it out.
 */
const TURN_TYPE = 'turn'

const STATE_LABELS: Readonly<Record<TaskState, string>> = {
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  stopped: '已停止',
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

/**
 * Pick the tasks the bar shows: every running one and those that ended within
 * {@link ENDED_VISIBLE_MS}, running first, each group oldest first.
 * @param tasks - the session's tasks.
 * @param now - epoch milliseconds.
 * @returns the tasks to show.
 */
export function visibleTasks(tasks: readonly TaskView[], now: number): readonly TaskView[] {
  const shown = tasks.filter(
    (task) =>
      task.taskType !== TURN_TYPE &&
      (task.state === 'running' || now - (task.endedAt ?? task.startedAt) < ENDED_VISIBLE_MS),
  )
  return [...shown.filter((task) => task.state === 'running'), ...shown.filter((task) => task.state !== 'running')]
}

/**
 * A duration as the bar writes it: seconds, then minutes and seconds, then hours and minutes.
 * @param ms - the duration.
 * @returns such as `45s`, `3m 05s`, `1h 02m`.
 */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, ms)
  if (total < MINUTE) return `${Math.floor(total / SECOND)}s`
  const pad = (value: number): string => String(value).padStart(2, '0')
  if (total < HOUR) return `${Math.floor(total / MINUTE)}m ${pad(Math.floor((total % MINUTE) / SECOND))}s`
  return `${Math.floor(total / HOUR)}h ${pad(Math.floor((total % HOUR) / MINUTE))}m`
}

/**
 * A task's state and how long it ran, or has been running.
 * @param task - the task.
 * @param now - epoch milliseconds.
 * @returns such as `运行中 · 1m 20s` or `失败 · exit 1`.
 */
export function statusText(task: TaskView, now: number): string {
  const label = STATE_LABELS[task.state]
  if (task.state === 'failed' && task.summary !== undefined) return `${label} · ${task.summary}`
  return `${label} · ${formatElapsed((task.endedAt ?? now) - task.startedAt)}`
}

/**
 * The bar's heading: how many tasks run, and how many just ended.
 * @param tasks - the tasks the bar shows.
 * @returns such as `后台任务 · 2 个运行中 · 1 个已结束`.
 */
export function headline(tasks: readonly TaskView[]): string {
  const running = tasks.filter((task) => task.state === 'running').length
  const ended = tasks.length - running
  return ['后台任务', running > 0 ? `${running} 个运行中` : '', ended > 0 ? `${ended} 个已结束` : '']
    .filter((part) => part !== '')
    .join(' · ')
}
