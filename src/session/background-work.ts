/**
 * What `CliSession` does with the CLI's background work: it keeps the task list, takes a
 * turn the CLI starts on its own as the turn in flight and tells the harness, ends that
 * turn when its task ends, and stops tasks, that turn included.
 * @module dsh-ccgui/session/background-work
 */

import type { AsyncTaskUpdate } from '../async-tasks.ts'
import type { AcpTransport } from '../transport.ts'
import { BackgroundTasks } from './background-tasks.ts'
import type { BackgroundTask } from './background-tasks.ts'
import type { TurnQueue } from './turn-queue.ts'

/** Where a stop is sent, once the CLI has started. */
interface StopTarget {
  readonly transport: AcpTransport
  readonly acpSessionId: string
}

/** What background work needs from its session. */
export interface BackgroundHooks {
  readonly turns: TurnQueue
  readonly target: () => StopTarget | undefined
  /** See `CliSessionOptions.onAutonomousTurn`. */
  readonly onAutonomousTurn?: (reason: string) => void
  readonly onError?: (error: unknown) => void
}

/** The background side of one CLI session. */
export class BackgroundWork {
  private readonly tasks = new BackgroundTasks()

  constructor(private readonly hooks: BackgroundHooks) {}

  /** Every known task, oldest first. */
  get list(): readonly BackgroundTask[] {
    return this.tasks.list
  }

  /**
   * Take in one update. A turn the CLI starts on its own becomes the turn in flight, so its
   * output and its approvals reach the harness like any turn's.
   * @param update - the update, checked.
   */
  observe(update: AsyncTaskUpdate): void {
    const { turns } = this.hooks
    const signal = this.tasks.apply(update)
    if (signal?.type === 'started') {
      if (turns.adopt(signal.taskId)) this.hooks.onAutonomousTurn?.(signal.reason)
    } else if (signal?.type === 'ended' && turns.adopted === signal.taskId) {
      turns.end({ type: 'turn-end', stopReason: signal.state === 'stopped' ? 'cancelled' : 'end_turn' })
    }
  }

  /**
   * Cancel the turn in flight. A turn the CLI started on its own answers no prompt, so
   * `session/cancel` may not reach it; stopping its task does. If the CLI will not, the
   * cancel goes out after all.
   */
  cancelTurn(): void {
    const where = this.hooks.target()
    const taskId = this.hooks.turns.adopted
    if (where === undefined) return
    const { transport, acpSessionId } = where
    if (taskId === undefined) {
      transport.cancel(acpSessionId)
      return
    }
    transport.stopAsyncTask(acpSessionId, taskId).then(
      (stopped) => {
        if (!stopped) transport.cancel(acpSessionId)
      },
      (error: unknown) => {
        this.hooks.onError?.(error)
        transport.cancel(acpSessionId)
      },
    )
  }

  /**
   * Stop one task, as the task bar asks.
   * @param taskId - the task, as the CLI reported it.
   * @returns whether the CLI stopped it; false for a task not running, or one it cannot stop.
   */
  async stop(taskId: string): Promise<boolean> {
    const task = this.tasks.list.find((candidate) => candidate.id === taskId)
    const where = this.hooks.target()
    if (task?.state !== 'running' || !task.canStop || where === undefined) return false
    return where.transport.stopAsyncTask(where.acpSessionId, taskId)
  }

  /** The CLI is gone, and its background work with it. */
  stopAll(): void {
    this.tasks.stopAll()
  }
}
