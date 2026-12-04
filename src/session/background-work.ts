/**
 * What `CliSession` does with the CLI's background work: it keeps the task list and each
 * task's output, takes a turn the CLI starts on its own as the turn in flight and tells the
 * harness, ends that turn when its task ends, stops tasks, that turn included, and tells a
 * CLI that does not go back to work by itself that a task ended (see `auto-continue.ts`).
 * @module dsh-ccgui/session/background-work
 */

import type { AsyncTaskUpdate } from '../async-tasks.ts'
import { appendOutput, readTerminalReport } from '../terminal-output.ts'
import type { AcpTransport } from '../transport.ts'
import { AutoContinue } from './auto-continue.ts'
import type { EndedTask } from './auto-continue.ts'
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
  /** The CLI's display name, for the user. */
  readonly label: string
  /** Whether the CLI takes input into a running turn. */
  readonly steers: () => boolean
  /** See `CliSessionOptions.autoContinue`. */
  readonly autoContinue?: () => boolean
  /** See `CliSessionOptions.onAutonomousTurn`. */
  readonly onAutonomousTurn?: (reason: string) => boolean
  readonly onError?: (error: unknown) => void
}

/** What a task's command wrote, and how it ended. */
interface TaskOutput {
  readonly output: string
  readonly exitCode?: number | null
}

/** The background side of one CLI session. */
export class BackgroundWork {
  private readonly tasks = new BackgroundTasks()
  private readonly autoContinue: AutoContinue
  /** By task id; only for tasks the CLI tied to a tool call. */
  private outputs: ReadonlyMap<string, TaskOutput> = new Map()

  constructor(private readonly hooks: BackgroundHooks) {
    this.autoContinue = new AutoContinue({
      label: hooks.label,
      enabled: () => hooks.autoContinue?.() ?? false,
      busy: () => hooks.turns.busy,
      readTask: (taskId) => this.endedTask(taskId),
      start: (prompt, reason) => this.startOwnTurn(prompt, reason),
      steer: (prompt) => this.steer(prompt),
      ...(hooks.onError === undefined ? {} : { onError: hooks.onError }),
    })
  }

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
      this.autoContinue.cliTurnStarted()
      if (turns.adopt(signal.taskId)) this.hooks.onAutonomousTurn?.(signal.reason)
    } else if (signal?.type === 'ended' && turns.adopted === signal.taskId) {
      turns.end({ type: 'turn-end', stopReason: signal.state === 'stopped' ? 'cancelled' : 'end_turn' })
    } else if (signal?.type === 'finished' && signal.state !== 'stopped') {
      // A stopped task was stopped by someone, who needs no telling.
      this.autoContinue.taskEnded(signal.taskId)
    }
  }

  /**
   * Take in a tool call update, inside a turn or not: a background command's output and exit
   * code arrive on the call that started it, often after its turn ended.
   * @param update - the update.
   * @returns whether the call started a background task.
   */
  observeToolUpdate(update: { readonly toolCallId: string; readonly _meta?: unknown }): boolean {
    const task = this.tasks.list.find((candidate) => candidate.toolCallId === update.toolCallId)
    if (task === undefined) return false
    const report = readTerminalReport(update._meta)
    if (report === undefined) return true
    const before = this.outputs.get(task.id) ?? { output: '' }
    const exitCode = report.exitCode === undefined ? before.exitCode : report.exitCode
    const next: TaskOutput = {
      output: appendOutput(before.output, report),
      ...(exitCode === undefined ? {} : { exitCode }),
    }
    const kept = this.tasks.list.map((known) => known.id)
    this.outputs = new Map([...[...this.outputs].filter(([id]) => kept.includes(id)), [task.id, next]])
    return true
  }

  /** The user wrote, which lifts the cap on turns this starts in a row. */
  userPrompted(): void {
    this.autoContinue.userPrompted()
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
    this.autoContinue.dispose()
    this.tasks.stopAll()
  }

  private endedTask(taskId: string): EndedTask | undefined {
    const task = this.tasks.list.find((candidate) => candidate.id === taskId)
    if (task?.state !== 'completed' && task?.state !== 'failed') return undefined
    const output = this.outputs.get(taskId)
    return {
      id: task.id,
      name: task.name,
      state: task.state,
      ...(output === undefined ? {} : { output: output.output }),
      ...(output?.exitCode === undefined ? {} : { exitCode: output.exitCode }),
    }
  }

  /**
   * Run a turn of this plugin's, woken in the harness first: a prompt nothing reads would
   * leave its output to surface in the user's next turn.
   */
  private startOwnTurn(prompt: string, reason: string): boolean {
    if (this.hooks.target() === undefined || this.hooks.turns.busy) return false
    if (this.hooks.onAutonomousTurn?.(reason) !== true) return false
    this.hooks.turns.submit({ ids: [], blocks: [{ type: 'text', text: prompt }] })
    return true
  }

  private async steer(prompt: string): Promise<boolean> {
    const where = this.hooks.target()
    if (where === undefined || !this.hooks.steers() || !this.hooks.turns.active) return false
    return (await where.transport.steer(where.acpSessionId, [{ type: 'text', text: prompt }])) === 'injected'
  }
}
