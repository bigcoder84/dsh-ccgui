/**
 * One harness session's live CLI session. The harness thinks in steps, each one
 * model request plus its tools; a CLI thinks in turns that run many tools before
 * `session/prompt` returns. This class holds a CLI turn open across harness steps:
 * a step ends at every tool call, the mirror tool waits for the CLI's result, and
 * the next step resumes reading the same turn.
 * @module dsh-ccgui/cli-session
 */

import { randomUUID } from 'node:crypto'
import type {
  ContentBlock as AcpContentBlock,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionUpdate,
} from '@agentclientprotocol/sdk'
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { RequestMessage, StreamChunk } from '@deepseek-ai/dsh-llm'
import { abortable } from './abortable.ts'
import { AsyncQueue } from './async-queue.ts'
import type { CliModeList, CliSpeedList } from './model-options.ts'
import { nativeReplayState, readNativeSession, unseenUserInput } from './request-input.ts'
import type { UserInput } from './request-input.ts'
import { toPromptBlocks } from './prompt-images.ts'
import { openSession, withinStartTimeout } from './session/connect.ts'
import { UsageReadings } from './session/usage-readings.ts'
import type { ContextUsage, TokenUsage } from './session/usage-readings.ts'
import { driveTool } from './session/drive-tool.ts'
import type { AskPermission } from './session/drive-tool.ts'
import type { BackgroundTask } from './session/background-tasks.ts'
import { BackgroundWork } from './session/background-work.ts'
import { CliSettings } from './session/cli-settings.ts'
import type { ModelTarget } from './session/model-state.ts'
import { errorMessage } from './session/outcomes.ts'
import type { ReplayFields } from './session/outcomes.ts'
import { CANCELLED, PermissionQueue } from './session/permission-queue.ts'
import type { PtcWrap } from './session/ptc-call.ts'
import { readStep } from './session/read-step.ts'
import { SubagentLog } from './session/subagents.ts'
import { startHint } from './session/start-hint.ts'
import { ToolMirror } from './session/tool-mirror.ts'
import { TurnQueue } from './session/turn-queue.ts'
import type { CliSessionOptions, SessionEvent, StreamRequest } from './session/types.ts'
import type { ToolOutcome } from './tool-record.ts'
import type { AcpTransport } from './transport.ts'

export type { AskPermission, PermissionAsk } from './session/drive-tool.ts'
export type { CliSessionOptions, StreamRequest } from './session/types.ts'

const DEFAULT_CANCEL_GRACE_MS = 10_000
const DEFAULT_START_TIMEOUT_MS = 120_000
const DEFAULT_TOOL_SETTLE_MS = 1_000
const NEVER_ABORTED = new AbortController().signal

/** Live bridge between one harness session and one CLI session. */
export class CliSession {
  private readonly events = new AsyncQueue<SessionEvent>()
  private readonly label: string
  private readonly startTimeoutMs: number
  private readonly tools: ToolMirror
  private readonly permissions = new PermissionQueue()
  private readonly settings: CliSettings
  private readonly turns: TurnQueue
  private seen: ReadonlySet<string>
  private transport: AcpTransport | undefined
  private started: Promise<void> | undefined
  private acpSessionId: string | undefined
  /** Whether the CLI declared image support when it connected. */
  private acceptsImages = false
  /** Whether the CLI declared it takes input into a running turn. */
  private acceptsSteering = false
  /** The CLI cannot see this conversation, and the user has not been told yet. */
  private owesFreshNotice = false
  private failure: LlmError | undefined
  private disposeRequested = false
  /** This dead session holds user input it can no longer deliver. */
  private owesInput = false
  private readonly readings = new UsageReadings()
  private readonly background: BackgroundWork
  private readonly subagents = new SubagentLog()

  constructor(private readonly options: CliSessionOptions) {
    this.label = options.label
    this.startTimeoutMs = options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS
    this.seen = options.sentMessageIds ?? new Set()
    this.settings = new CliSettings(options)
    this.tools = new ToolMirror({
      mintCallId: options.mintCallId ?? (() => `cli-${randomUUID()}`),
      settleMs: options.toolSettleMs ?? DEFAULT_TOOL_SETTLE_MS,
      onReady: (acpId) => {
        this.events.push({ type: 'tool-ready', acpId })
      },
      onRecord: (record, parent) => {
        this.subagents.observe(record, parent)
      },
    })
    this.turns = new TurnQueue({
      target: () => {
        const { transport, acpSessionId } = this
        if (this.failure !== undefined || transport === undefined || acpSessionId === undefined) return undefined
        return { transport, acpSessionId }
      },
      onSend: (prompt) => {
        this.seen = new Set([...this.seen, ...prompt.ids])
      },
      onEnd: (event, report) => {
        this.tools.failOpen()
        this.subagents.settleOpen()
        this.permissions.cancelAll()
        this.settings.releaseEfforts()
        if (event.type === 'turn-end') this.readings.addTurn(event.usage)
        if (report) this.events.push(event)
      },
      steers: () => this.acceptsSteering,
      onSteerError: (error) => this.options.onError?.(error),
      onCancelTimeout: () => {
        this.dispose(true).catch((error: unknown) => this.options.onError?.(error))
      },
      cancelGraceMs: options.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS,
    })
    this.background = new BackgroundWork({
      turns: this.turns,
      target: () => this.target(),
      ...(options.onAutonomousTurn === undefined ? {} : { onAutonomousTurn: options.onAutonomousTurn }),
      ...(options.onError === undefined ? {} : { onError: options.onError }),
    })
  }

  /** Whether this session can no longer run turns. */
  get dead(): boolean {
    return this.failure !== undefined
  }

  /**
   * Whether a dead session can be replaced. While its failure is unread it stays,
   * so the next step reports why the CLI died instead of quietly starting another.
   */
  get replaceable(): boolean {
    return this.dead && this.events.size === 0
  }

  /** Ids of the user messages this session or its predecessors sent to a CLI. */
  get sentMessageIds(): ReadonlySet<string> {
    return this.seen
  }

  /** How full the CLI last said its context is; undefined until it says so. */
  get contextUsage(): ContextUsage | undefined {
    return this.readings.contextUsage
  }

  /** Tokens this process's turns have spent; undefined until a turn reports any. */
  get tokenUsage(): TokenUsage | undefined {
    return this.readings.tokenUsage
  }

  /** The CLI's background work and subagents, each oldest first; empty for a CLI that reports none. */
  get backgroundTasks(): readonly BackgroundTask[] {
    return [...this.background.list, ...this.subagents.list]
  }

  /**
   * How many background tasks run, for the session list. Subagents are left out: they run
   * within a turn, which the session list already shows.
   */
  get runningBackgroundCount(): number {
    return this.background.list.filter((task) => task.state === 'running').length
  }

  /**
   * Stop one of the CLI's background tasks, as the task bar asks.
   * @param taskId - the task, as the CLI reported it.
   * @returns whether the CLI stopped it; false for a task not running, or one it cannot stop.
   */
  stopBackgroundTask(taskId: string): Promise<boolean> {
    return this.background.stop(taskId)
  }

  /** The CLI's own modes, exactly as it last reported them. */
  get modes(): CliModeList | undefined {
    return this.settings.modes
  }

  /** A mode the user picked that the CLI has not confirmed yet. */
  get pendingMode(): string | undefined {
    return this.settings.pendingMode
  }

  /** The active model's fast mode, as the CLI last reported it; undefined while it has none. */
  get speed(): CliSpeedList | undefined {
    return this.settings.speed
  }

  /** A fast mode the user picked that the CLI has not confirmed yet. */
  get pendingSpeed(): string | undefined {
    return this.settings.pendingSpeed
  }

  /**
   * Switch the CLI to one of its own modes, by the id the CLI itself reported. Before the
   * CLI has started there is nothing to change, so the pick waits for the first step.
   * @param mode - the mode id, unchanged.
   * @param signal - cancellation for the wait.
   * @returns the modes as the CLI now reports them, or the known list when it has not started.
   * @throws when the CLI never offered that mode, or refuses the change.
   */
  async switchMode(mode: string, signal?: AbortSignal): Promise<CliModeList | undefined> {
    return this.settings.switchMode(mode, this.target(), signal)
  }

  /**
   * Turn the CLI's fast mode on or off, by the value the CLI itself reported. Like a mode,
   * a pick made before the CLI has started waits for the first step.
   * @param value - the value, unchanged.
   * @param signal - cancellation for the wait.
   * @returns the fast mode as the CLI now reports it, or the known one when it has not started.
   * @throws when the CLI never offered that value, or refuses the change.
   */
  async switchSpeed(value: string, signal?: AbortSignal): Promise<CliSpeedList | undefined> {
    return this.settings.switchSpeed(value, this.target(), signal)
  }

  /**
   * Run one harness step: send any new user input, then read until the next tool
   * call or the end of the CLI turn.
   * @param request - the derived history and cancellation for this step.
   * @yields the step's stream chunks, ending with `finish`.
   */
  async *stream(request: StreamRequest): AsyncGenerator<StreamChunk> {
    const { signal, ptc } = request
    signal?.throwIfAborted()
    if (this.failure === undefined) {
      await this.prepareStep(request)
      yield* this.readStep(signal, ptc)
      return
    }
    if (this.events.size === 0) throw this.failure
    // The turn being read may look finished. If this request's input never reached
    // the CLI, a clean finish would swallow the message with nothing on screen. This
    // is remembered because a tool call read here moves the message out of the window
    // `unseenUserInput` looks at, and the next step could no longer tell.
    this.owesInput ||= this.unsentInput(request).blocks.length > 0
    yield* this.readStep(signal, ptc)
  }

  /**
   * Wait for the CLI's result of a published call. This is the body of the mirror
   * tool. It answers every open permission request, not only its own: a parent call
   * can be waiting on a child whose mirror cannot start until this one returns.
   * @param callId - the call id from the harness log.
   * @param ask - asks the harness about a blocked call.
   * @param signal - cancellation; aborting abandons the CLI turn.
   * @returns the finished call's outcome.
   */
  async waitForTool(callId: string, ask: AskPermission, signal?: AbortSignal): Promise<ToolOutcome> {
    const acpId = this.tools.acpIdFor(callId)
    if (acpId === undefined) throw new Error(`ccgui: 调用 ${callId} 不是这个 CLI 会话发出的`)
    this.tools.startMirror(acpId)
    try {
      const context = {
        tools: this.tools,
        permissions: this.permissions,
        label: this.label,
        turnSignal: () => this.turns.signal,
      }
      return await driveTool(context, { acpId, callId }, ask, signal ?? NEVER_ABORTED)
    } catch (error: unknown) {
      this.abandonTurn()
      throw error
    } finally {
      this.tools.forget(acpId)
    }
  }

  /**
   * Stop whatever the CLI is doing for a harness turn that is over. The harness can
   * end a turn between steps, when no stream or mirror is there to notice, so this
   * is driven by the end of the harness turn. It does nothing on an idle session.
   */
  abandonTurn(): void {
    this.events.clear()
    this.turns.clearPending()
    this.permissions.cancelAll()
    this.tools.dropUnmirrored()
    const { acpSessionId } = this
    if (this.turns.active && !this.turns.cancelling && acpSessionId !== undefined) {
      this.turns.beginCancel(() => {
        this.background.cancelTurn()
      })
    }
    this.turns.abortLifetime()
    this.tools.failOpen()
  }

  /**
   * Stop the CLI process and fail anything still waiting on it.
   * @param force - skip the wait for the CLI to exit by itself.
   * @param reason - why it is being stopped, shown to a turn it cuts off.
   */
  async dispose(force = false, reason?: string): Promise<void> {
    this.disposeRequested = true
    this.failure ??= new LlmError(
      reason === undefined ? `${this.label} 会话已关闭。` : `${this.label} 已停止：${reason}`,
      'CLI_START_FAILED',
    )
    this.settleFailure(this.failure)
    await this.transport?.dispose(force)
  }

  private async prepareStep(request: StreamRequest): Promise<void> {
    const { messages, signal } = request
    this.rejectSkippedMirrors()
    await abortable(this.ensureStarted(messages), signal)
    if (this.turns.cancelling) {
      await abortable(this.turns.untilEnded(), signal)
      if (this.failure !== undefined) {
        throw new LlmError(`${this.label} 没有响应取消，已被结束。这条消息没有发送，请重新发送。`, 'CLI_PROMPT_FAILED')
      }
    }
    // The CLI can exit during either wait above, and a prompt queued on a dead
    // session would never go out, leaving this step waiting forever.
    if (this.failure !== undefined) throw this.failure
    const input = this.unsentInput(request)
    if (input.blocks.length === 0) return
    // Read before anything is committed, so a failed read leaves the step as if never run.
    const blocks = await this.promptBlocks(input, signal)
    // Steering joins a turn already under way, so only a fresh prompt can switch.
    if (!this.turns.busy) {
      await this.applySelection(request, signal)
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/only-throw-error -- a callback may set failure during the await, which narrowing cannot see
      if (this.failure !== undefined) throw this.failure
    }
    // Told only now because a failed switch ends the harness turn, which clears the queue,
    // and the user still needs to hear this when they send again.
    if (this.owesFreshNotice) {
      this.owesFreshNotice = false
      this.pushFreshSessionNotice()
    }
    this.turns.submit({ ids: input.ids, blocks })
  }

  private async promptBlocks(input: UserInput, signal: AbortSignal | undefined): Promise<AcpContentBlock[]> {
    const resolution = { acceptsImages: this.acceptsImages, readImage: this.options.readImage }
    const blocks = await abortable(toPromptBlocks(input.blocks, resolution, signal), signal)
    // The CLI can exit while the images are read; a prompt queued then would never go out.
    if (this.failure !== undefined) throw this.failure
    return blocks
  }

  /** Where a change is sent, once the CLI has started. */
  private target(): ModelTarget | undefined {
    const { transport, acpSessionId, label } = this
    return transport === undefined || acpSessionId === undefined ? undefined : { transport, acpSessionId, label }
  }

  /** The model goes first: switching it can change which reasoning levels and speeds exist. */
  private async applySelection(request: StreamRequest, signal: AbortSignal | undefined): Promise<void> {
    const where = this.target()
    if (where === undefined) return
    for (const notice of await this.settings.apply(request, where, signal)) {
      this.events.push({ type: 'text', notice: true, text: notice })
    }
  }

  /** Steering still in the queue is not sent yet, but must not be queued a second time. */
  private unsentInput({ messages, currentTurnMessageIds }: StreamRequest): UserInput {
    const handled = new Set([...this.seen, ...this.turns.queuedIds])
    return unseenUserInput(messages, handled, currentTurnMessageIds)
  }

  private ensureStarted(messages: readonly RequestMessage[]): Promise<void> {
    if (this.started !== undefined) return this.started
    // A conversation the new CLI session never saw: a replacement process, a fork, or
    // a session that started on another model. The user should know it starts blank.
    const startsBlind = this.seen.size > 0 || messages.some((message) => message.role === 'assistant')
    const nativeSessionId = readNativeSession(messages, this.options.dshSessionId, this.options.provider)
    this.started = this.connectInTime(nativeSessionId, startsBlind).catch((error: unknown) => {
      // Being stopped during startup is not a startup failure, and needs no install hint.
      const failure =
        this.disposeRequested && this.failure !== undefined
          ? this.failure
          : new LlmError(
              `无法启动 ${this.label}：${errorMessage(error)}。${startHint(errorMessage(error))}`,
              'CLI_START_FAILED',
              { cause: error },
            )
      this.failure = failure
      this.transport?.dispose(true).catch((disposeError: unknown) => this.options.onError?.(disposeError))
      throw failure
    })
    // An aborted step stops waiting for this; the rejection must not go unobserved.
    this.started.catch(() => {
      /* whoever awaits this.started handles the rejection */
    })
    return this.started
  }

  private connectInTime(nativeSessionId: string | undefined, startsBlind: boolean): Promise<void> {
    return withinStartTimeout(() => this.connect(nativeSessionId, startsBlind), this.startTimeoutMs)
  }

  private async connect(nativeSessionId: string | undefined, startsBlind: boolean): Promise<void> {
    await this.options.after
    // The registry no longer holds a session stopped during that wait, so a CLI
    // started now would have nobody to stop it.
    if (this.failure !== undefined) throw this.failure
    const { acpSessionId, reattachFailed, acceptsImages, acceptsSteering } = await openSession({
      openTransport: this.options.openTransport,
      handlers: {
        onUpdate: (update) => this.handleUpdate(update),
        onAsyncTask: (update) => {
          this.background.observe(update)
        },
        onPermission: (request) => this.handlePermission(request),
        onClosed: (error) => this.handleClosed(error),
      },
      cwd: this.options.cwd,
      nativeSessionId,
      model: this.settings.model,
      onTransport: (transport) => {
        this.transport = transport
      },
      onError: this.options.onError,
    })
    this.acpSessionId = acpSessionId
    this.acceptsImages = acceptsImages
    this.acceptsSteering = acceptsSteering
    this.owesFreshNotice = reattachFailed || (nativeSessionId === undefined && startsBlind)
  }

  private pushFreshSessionNotice(): void {
    this.events.push({
      type: 'text',
      notice: true,
      text: `（${this.label} 无法恢复之前的会话，已开始新会话，它不记得之前的内容。）\n\n`,
    })
  }

  private handleUpdate(update: SessionUpdate): void {
    if (update.sessionUpdate === 'config_option_update') {
      this.settings.observe(update.configOptions)
      return
    }
    if (update.sessionUpdate === 'usage_update') {
      this.readings.observeContext(update)
      return
    }
    // Outside a turn nothing is reading, and stale output would surface in the next
    // turn. While cancelling, the user has already left this turn behind.
    if (!this.turns.active || this.turns.cancelling) return
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk':
        if (update.content.type === 'text') {
          const type = update.sessionUpdate === 'agent_message_chunk' ? 'text' : 'reasoning'
          this.events.push({ type, text: update.content.text })
        }
        return
      case 'tool_call':
        this.tools.reopen(update.toolCallId)
        this.tools.apply(update, false)
        return
      case 'tool_call_update':
        if (!this.tools.isClaimed(update.toolCallId)) this.tools.apply(update, false)
        return
      default:
    }
  }

  private handlePermission(request: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    if (!this.turns.active || this.turns.cancelling) return Promise.resolve(CANCELLED)
    const { toolCall, options } = request
    const { promise, resolve } = Promise.withResolvers<RequestPermissionResponse>()
    this.permissions.add({ acpId: toolCall.toolCallId, options, resolve })
    // Its mirror may have been skipped earlier. Asking again reopens the call, and
    // its later updates must reach the new mirror.
    this.tools.reopen(toolCall.toolCallId)
    this.tools.apply(toolCall, true)
    return promise
  }

  private handleClosed(error: Error): void {
    this.failure ??= new LlmError(`${this.label} 已退出：${error.message}`, 'CLI_PROMPT_FAILED', { cause: error })
    this.settleFailure(this.failure)
  }

  private settleFailure(failure: LlmError): void {
    this.background.stopAll()
    this.turns.clearPending()
    this.turns.end({ type: 'failure', error: failure })
    this.tools.failOpen()
    this.permissions.cancelAll()
  }

  /**
   * A mirror can be denied by a policy or skipped by a stop before it runs, leaving
   * the CLI blocked on an answer nobody would give. By the next step the harness has
   * finished with the call, so a request still open for it is refused.
   */
  private rejectSkippedMirrors(): void {
    for (const acpId of this.tools.skippedMirrors()) {
      // A skipped subagent card also leaves its subagent's questions with nobody to answer them.
      for (const child of this.tools.childrenOf(acpId)) this.permissions.rejectFor(child.acpId)
      this.permissions.rejectFor(acpId)
      this.tools.forget(acpId)
    }
  }

  private hasWork(): boolean {
    return this.turns.busy || this.events.size > 0
  }

  private replayFields(): ReplayFields {
    return this.acpSessionId === undefined
      ? {}
      : { replayState: nativeReplayState(this.acpSessionId, this.options.dshSessionId) }
  }

  private readStep(signal: AbortSignal | undefined, ptc: PtcWrap | undefined): AsyncGenerator<StreamChunk> {
    return readStep(
      {
        label: this.label,
        nextEvent: (stepSignal) => this.nextEvent(stepSignal),
        hasWork: () => this.hasWork(),
        owesInput: () => this.owesInput,
        failure: () => this.failure,
        handOff: (acpId) => {
          const record = this.tools.get(acpId)
          if (record !== undefined) this.tools.handOff(acpId)
          return record
        },
        replay: () => this.replayFields(),
        ...(ptc === undefined ? {} : { ptc }),
      },
      signal,
    )
  }

  private async nextEvent(signal: AbortSignal | undefined): Promise<SessionEvent> {
    try {
      return await this.events.next(signal)
    } catch (error: unknown) {
      this.abandonTurn()
      throw error
    }
  }
}
