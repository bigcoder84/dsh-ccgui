/**
 * The background work of one CLI session, as its `asyncTasks` updates report it: commands
 * and monitors running past the turn that started them, and the turns the CLI starts on
 * its own when one of them finishes. The composer's task bar reads the list; the session
 * reads the turn signals to take such a turn into the harness.
 * @module dsh-ccgui/session/background-tasks
 */

import { AUTONOMOUS_TURN_TYPE } from '../async-tasks.ts'
import type { AsyncTaskState, AsyncTaskUpdate } from '../async-tasks.ts'

/** One task as the task bar shows it. */
export interface BackgroundTask {
  readonly id: string
  readonly name: string
  /** `shell`, `monitor`, `turn`, or another type the CLI names. */
  readonly taskType: string
  readonly description?: string
  readonly state: AsyncTaskState
  readonly canStop: boolean
  /** Epoch milliseconds. */
  readonly startedAt: number
  readonly endedAt?: number
  readonly summary?: string
  /** The tool call that started it, whose later updates carry its output. */
  readonly toolCallId?: string
}

/**
 * What an update means for the CLI's turns: a turn of its own started or ended, or a task
 * of any other kind finished, which may call for a turn the CLI does not start itself.
 */
export type TurnSignal =
  | { readonly type: 'started'; readonly taskId: string; readonly reason: string }
  | { readonly type: 'ended'; readonly taskId: string; readonly state: AsyncTaskState }
  | { readonly type: 'finished'; readonly taskId: string; readonly state: AsyncTaskState }

/** Finished tasks kept for the task bar; the oldest go first. */
const KEPT_FINISHED = 20

const STATE_WORDS: Readonly<Record<AsyncTaskState, string>> = {
  running: '仍在运行',
  completed: '已完成',
  failed: '失败',
  stopped: '已停止',
}

const isTurn = (task: BackgroundTask): boolean => task.taskType === AUTONOMOUS_TURN_TYPE

/** Every finished task beyond the newest {@link KEPT_FINISHED} is dropped. */
function trimmed(tasks: readonly BackgroundTask[]): readonly BackgroundTask[] {
  const finished = tasks.filter((task) => task.state !== 'running')
  if (finished.length <= KEPT_FINISHED) return tasks
  const dropped = new Set(
    [...finished]
      .sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0))
      .slice(0, finished.length - KEPT_FINISHED)
      .map((task) => task.id),
  )
  return tasks.filter((task) => !dropped.has(task.id))
}

/** The background tasks of one CLI session. */
export class BackgroundTasks {
  private tasks: readonly BackgroundTask[] = []
  /** The last task that ended, which usually is why the CLI starts a turn next. */
  private lastEnded: BackgroundTask | undefined

  constructor(private readonly now: () => number = Date.now) {}

  /** Every known task, oldest first. */
  get list(): readonly BackgroundTask[] {
    return this.tasks
  }

  /**
   * Take in one update.
   * @param update - the update, checked.
   * @returns what it means for the CLI's turns, if anything.
   */
  apply(update: AsyncTaskUpdate): TurnSignal | undefined {
    switch (update.kind) {
      case 'spawned':
        return this.spawn(update)
      case 'progress':
        this.patch(update.id, (task) => ({
          ...task,
          ...(update.name === undefined ? {} : { name: update.name }),
          ...(update.description === undefined ? {} : { description: update.description }),
        }))
        return undefined
      case 'state':
        return this.settle(update)
    }
  }

  /** The CLI is gone, and its background work with it. */
  stopAll(): void {
    const at = this.now()
    this.tasks = this.tasks.map((task) =>
      task.state === 'running' ? { ...task, state: 'stopped', endedAt: at } : task,
    )
  }

  private spawn(update: Extract<AsyncTaskUpdate, { kind: 'spawned' }>): TurnSignal | undefined {
    const task: BackgroundTask = {
      id: update.id,
      name: update.name,
      taskType: update.taskType,
      ...(update.description === undefined ? {} : { description: update.description }),
      state: 'running',
      canStop: update.canStop,
      startedAt: this.now(),
      ...(update.toolCallId === undefined ? {} : { toolCallId: update.toolCallId }),
    }
    // A repeated spawn re-announces a task; it keeps its place in the list.
    const known = this.tasks.some((existing) => existing.id === task.id)
    this.tasks = trimmed(
      known ? this.tasks.map((existing) => (existing.id === task.id ? task : existing)) : [...this.tasks, task],
    )
    if (!isTurn(task) || known) return undefined
    return { type: 'started', taskId: task.id, reason: this.reasonForTurn() }
  }

  private settle(update: Extract<AsyncTaskUpdate, { kind: 'state' }>): TurnSignal | undefined {
    const before = this.tasks.find((task) => task.id === update.id)
    if (before === undefined) return undefined
    const settled: BackgroundTask = {
      ...before,
      state: update.state,
      ...(update.state === 'running' ? {} : { endedAt: this.now() }),
      ...(update.summary === undefined ? {} : { summary: update.summary }),
    }
    this.tasks = trimmed(this.tasks.map((task) => (task.id === update.id ? settled : task)))
    if (update.state === 'running' || before.state !== 'running') return undefined
    if (!isTurn(settled)) {
      this.lastEnded = settled
      return { type: 'finished', taskId: settled.id, state: update.state }
    }
    return { type: 'ended', taskId: settled.id, state: update.state }
  }

  private patch(id: string, change: (task: BackgroundTask) => BackgroundTask): void {
    this.tasks = this.tasks.map((task) => (task.id === id ? change(task) : task))
  }

  /** Why the CLI went back to work, in the user's words; the CLI's own reason is English. */
  private reasonForTurn(): string {
    const ended = this.lastEnded
    this.lastEnded = undefined
    return ended === undefined ? '后台任务有新动态' : `后台任务「${ended.name}」${STATE_WORDS[ended.state]}`
  }
}
