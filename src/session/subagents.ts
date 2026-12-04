/**
 * A CLI's subagents, seen through the calls they make in their parent's session: the result
 * their parent's card shows once one ends, how a question from one is worded, and the list
 * the composer's task bar shows while they run.
 * @module dsh-ccgui/session/subagents
 */

import { commandOf, isFinished, toolOutcome } from '../tool-record.ts'
import type { ToolOutcome, ToolRecord } from '../tool-record.ts'
import type { BackgroundTask } from './background-tasks.ts'

/** The task type the task bar sees a subagent under. */
const SUBAGENT_TASK_TYPE = 'subagent'

/**
 * The call through which claude-agent-acp's subagent hands its report to its caller. It is the
 * subagent's answer rather than a step of its work.
 */
const HANDBACK_TITLE = 'SubagentHandback'

/** Marks the id of the card that stands for a subagent reported as a session of its own. */
const CARD_PREFIX = 'subagent:'

/**
 * @param sessionId - the subagent's own session id.
 * @returns the id of the card that stands for it among the parent's calls.
 */
export function subagentCardId(sessionId: string): string {
  return `${CARD_PREFIX}${sessionId}`
}

/** Ended subagents kept for the task bar; the oldest go first. */
const KEPT_ENDED = 20

const STEP_MARKS: Readonly<Record<ToolRecord['status'], string>> = {
  pending: '…',
  in_progress: '…',
  completed: '✓',
  failed: '✗',
}

function handbackOf(record: ToolRecord): string | undefined {
  if (record.title !== HANDBACK_TITLE || typeof record.rawInput !== 'object' || record.rawInput === null) {
    return undefined
  }
  const message = (record.rawInput as { message?: unknown }).message
  return typeof message === 'string' ? message : undefined
}

const isStep = (record: ToolRecord): boolean => handbackOf(record) === undefined

const stepTitle = (record: ToolRecord): string => commandOf(record) ?? record.title

/**
 * The result a subagent's card shows: each step it took, then its report.
 * @param parent - the finished call that ran the subagent.
 * @param children - the calls the subagent made, oldest first.
 * @returns the outcome, failed when the parent call failed.
 */
export function subagentOutcome(parent: ToolRecord, children: readonly ToolRecord[]): ToolOutcome {
  const own = toolOutcome(parent)
  const steps = children.filter(isStep)
  const report = children.map(handbackOf).findLast((message) => message !== undefined)
  const lines = steps.map((step) => `${STEP_MARKS[step.status]} ${stepTitle(step)}`)
  const sections = [
    ...(steps.length === 0 ? [] : [`子代理执行了 ${steps.length} 步：\n${lines.join('\n')}`]),
    report === undefined ? own.text : `汇报：\n${report}`,
  ]
  return { ...own, text: sections.join('\n\n') }
}

/**
 * What the person deciding is told about a subagent's blocked call. The call has no card of
 * its own, so the question names the subagent that asks.
 * @param parent - the call that runs the subagent.
 * @param reason - what the call would do.
 * @returns the reason, headed by the subagent's name.
 */
export function subagentReason(parent: ToolRecord, reason: string): string {
  return `子代理「${parent.title}」请求：\n\n${reason}`
}

interface Step {
  readonly title: string
  readonly finished: boolean
}

interface Entry {
  readonly task: BackgroundTask
  /** By the call's own id, in the order the subagent made them. */
  readonly steps: ReadonlyMap<string, Step>
}

/** The subagents of one CLI session, as the task bar lists them. */
export class SubagentLog {
  private entries: ReadonlyMap<string, Entry> = new Map()

  constructor(private readonly now: () => number = Date.now) {}

  /** Every known subagent, oldest first. */
  get list(): readonly BackgroundTask[] {
    return [...this.entries.values()].map((entry) => entry.task)
  }

  /**
   * Take in the latest state of one call.
   * @param record - the call.
   * @param parent - the call that runs the subagent that made it, while that call is live.
   */
  observe(record: ToolRecord, parent: ToolRecord | undefined): void {
    const own = this.entries.get(record.acpId)
    if (own !== undefined) {
      this.settle(own, record)
      return
    }
    // A subagent with a session of its own shows from its start, before its first step.
    if (parent === undefined && record.acpId.startsWith(CARD_PREFIX) && !isFinished(record)) {
      this.put(this.start(record))
      return
    }
    if (parent === undefined) return
    const entry = this.entries.get(parent.acpId) ?? this.start(parent)
    if (entry.task.state !== 'running' || !isStep(record)) return
    const steps = new Map([...entry.steps, [record.acpId, { title: stepTitle(record), finished: isFinished(record) }]])
    this.put({ task: { ...entry.task, ...progress(steps) }, steps })
  }

  /** The turn is over, and so is every subagent still running in it. */
  settleOpen(): void {
    const at = this.now()
    for (const entry of this.entries.values()) {
      if (entry.task.state === 'running') this.put({ ...entry, task: { ...entry.task, state: 'stopped', endedAt: at } })
    }
  }

  private start(parent: ToolRecord): Entry {
    return {
      task: {
        id: parent.acpId,
        name: `子代理：${parent.title}`,
        taskType: SUBAGENT_TASK_TYPE,
        state: 'running',
        canStop: false,
        startedAt: this.now(),
      },
      steps: new Map(),
    }
  }

  private settle(entry: Entry, record: ToolRecord): void {
    if (entry.task.state !== 'running') return
    const named = { ...entry.task, name: `子代理：${record.title}` }
    const task: BackgroundTask = isFinished(record)
      ? { ...named, state: record.status === 'failed' ? 'failed' : 'completed', endedAt: this.now() }
      : named
    this.put({ ...entry, task })
  }

  private put(entry: Entry): void {
    const entries = new Map([...this.entries, [entry.task.id, entry]])
    const ended = [...entries.values()].filter((each) => each.task.state !== 'running')
    const dropped = new Set(ended.slice(0, Math.max(0, ended.length - KEPT_ENDED)).map((each) => each.task.id))
    this.entries = new Map([...entries].filter(([id]) => !dropped.has(id)))
  }
}

/** How far a subagent has got: its step count, and the step it is on or last took. */
function progress(steps: ReadonlyMap<string, Step>): Pick<BackgroundTask, 'description' | 'summary'> {
  const all = [...steps.values()]
  const current = all.findLast((step) => !step.finished) ?? all.at(-1)
  return { summary: `${all.length} 步`, ...(current === undefined ? {} : { description: current.title }) }
}
