/**
 * Tells a CLI that its background work finished, for a CLI that does not go back to work by
 * itself: Codex reports the end of a background command and leaves the result unread until
 * the user asks. When the user has switched this on, a task's end is followed, after a
 * short wait for the CLI's own turn, by a prompt that says which commands ended and how,
 * sent as a turn of this plugin's. It follows the harness's own background jobs
 * (`dsh-tool-jobs`): a busy CLI gets the news in its running turn, and turns in a row are
 * capped until the user writes again, since such a turn may start the next background job.
 * @module dsh-ccgui/session/auto-continue
 */

/** A task that ended, as the prompt describes it. */
export interface EndedTask {
  readonly id: string
  readonly name: string
  readonly state: 'completed' | 'failed'
  /** Null when it ended without a code. */
  readonly exitCode?: number | null
  readonly output?: string
}

/** What auto-continuing needs from its session. */
export interface AutoContinueHooks {
  /** The CLI's display name, for the user. */
  readonly label: string
  /** Read when the wait ends, so switching off takes effect for tasks already ended. */
  readonly enabled: () => boolean
  /** Whether a turn is running or waiting. */
  readonly busy: () => boolean
  readonly readTask: (taskId: string) => EndedTask | undefined
  /**
   * Start a turn of the plugin's with this prompt, and wake the harness to read it.
   * @returns false when nothing would read it, so no turn started.
   */
  readonly start: (prompt: string, reason: string) => boolean
  /** @returns whether the running turn took the prompt. */
  readonly steer: (prompt: string) => Promise<boolean>
  readonly onError?: (error: unknown) => void
}

/**
 * How long to wait for the CLI's own turn after a task ends. claude-agent-acp starts one
 * within a tenth of a second; tasks ending within the wait share one prompt.
 */
export const CONTINUE_GRACE_MS = 2000
/** Turns in a row this starts before it waits for the user. */
export const MAX_AUTO_CONTINUES = 3
/** Output quoted per task: the end of a log is where a build says how it went. */
const OUTPUT_TAIL_CHARS = 1500

const STATE_WORDS: Readonly<Record<EndedTask['state'], string>> = { completed: '已完成', failed: '失败' }

function outputTail(output: string | undefined): string {
  const text = (output ?? '').replaceAll('\r\n', '\n').replaceAll('\r', '\n').trim()
  if (text === '') return '（没有输出）'
  return text.length > OUTPUT_TAIL_CHARS ? `…\n${text.slice(-OUTPUT_TAIL_CHARS)}` : text
}

function describeTask(task: EndedTask): string {
  const code = typeof task.exitCode === 'number' ? `（退出码 ${task.exitCode}）` : ''
  return `- \`${task.name}\`：${STATE_WORDS[task.state]}${code}\n  输出末尾：\n\`\`\`\n${outputTail(task.output)}\n\`\`\``
}

/** The prompt to the CLI. It reads like the notices CLIs give their models, not like the user. */
function noticePrompt(tasks: readonly EndedTask[]): string {
  return [
    '[后台任务通知] 你之前在后台启动的命令已经结束：',
    ...tasks.map(describeTask),
    '请根据结果继续之前的任务；如果不需要后续操作，简短说明即可。',
  ].join('\n')
}

/** What the user sees on the harness's card for the turn. */
function reasonFor(tasks: readonly EndedTask[], label: string): string {
  const [only] = tasks
  const what =
    tasks.length === 1 && only !== undefined
      ? `后台任务「${only.name}」${STATE_WORDS[only.state]}`
      : `${tasks.length} 个后台任务已结束`
  return `${what}，已通知 ${label} 继续`
}

/** Auto-continuing for one CLI session. */
export class AutoContinue {
  private pending: readonly string[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  /** Turns started since the user last wrote. */
  private started = 0

  constructor(private readonly hooks: AutoContinueHooks) {}

  /**
   * A task other than a turn finished, completed or failed.
   * @param taskId - the task.
   */
  taskEnded(taskId: string): void {
    this.pending = [...this.pending, taskId]
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.fire()
    }, CONTINUE_GRACE_MS)
    this.timer.unref()
  }

  /** The CLI went back to work by itself; it needs no telling. */
  cliTurnStarted(): void {
    this.drop()
  }

  /** The user wrote, which lifts the cap on turns in a row. */
  userPrompted(): void {
    this.started = 0
  }

  dispose(): void {
    this.drop()
  }

  private drop(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.pending = []
  }

  private fire(): void {
    const ids = this.pending
    this.drop()
    const tasks = ids.flatMap((id) => this.hooks.readTask(id) ?? [])
    if (tasks.length === 0 || !this.hooks.enabled()) return
    const prompt = noticePrompt(tasks)
    if (this.hooks.busy()) {
      // A CLI that will not take it now hears of it no later: its running turn may look on its own.
      this.hooks.steer(prompt).catch((error: unknown) => this.hooks.onError?.(error))
      return
    }
    if (this.started >= MAX_AUTO_CONTINUES) return
    if (this.hooks.start(prompt, reasonFor(tasks, this.hooks.label))) this.started += 1
  }
}
