import type {
  AgentCapabilities,
  ContentBlock,
  CreateElicitationRequest,
  CreateElicitationResponse,
  InitializeResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionUpdate,
  StopReason,
} from '@agentclientprotocol/sdk'
import type { AsyncTaskUpdate } from '../../src/async-tasks.ts'
import type { SubagentUpdate } from '../../src/subagent-updates.ts'
import type { AcpTransport, PromptOutcome, SessionInfo, SteerOutcome, TransportHandlers } from '../../src/transport.ts'

/** Script for one `session/prompt`: drive the fake, then return the stop reason, with usage if it matters. */
export type PromptScript = (fake: FakeTransport) => Promise<StopReason | PromptOutcome> | StopReason | PromptOutcome

/** Answer to one `_session/steering` request. */
export type SteerScript = (blocks: readonly ContentBlock[]) => Promise<SteerOutcome> | SteerOutcome

const toOutcome = (result: StopReason | PromptOutcome): PromptOutcome =>
  typeof result === 'string' ? { stopReason: result } : result

/** In-memory transport whose prompts are driven by per-test scripts. */
export class FakeTransport implements AcpTransport {
  readonly prompts: (readonly ContentBlock[])[] = []
  readonly promptSessions: string[] = []
  readonly cancelled: string[] = []
  readonly stoppedTasks: string[] = []
  /** Answers `stopAsyncTask`; a test that stops tasks scripts what the CLI then reports. */
  stopTaskScript: (taskId: string) => boolean = () => true
  readonly newSessions: string[] = []
  readonly resumed: string[] = []
  readonly loaded: string[] = []
  readonly permissionAnswers: RequestPermissionResponse[] = []
  scripts: PromptScript[] = []
  capabilities: AgentCapabilities = {}
  /** Declares `_session/steering` support in the initialize response. */
  steering = false
  readonly steered: (readonly ContentBlock[])[] = []
  steerScript: SteerScript = () => 'injected'
  initializeError: Error | undefined
  resumeError: Error | undefined
  loadReplay: readonly SessionUpdate[] = []
  disposed = false
  disposedForcefully = false
  configOptions: readonly SessionConfigOption[] | undefined
  readonly setConfigCalls: { sessionId: string; configId: string; value: string }[] = []
  setConfigError: Error | undefined
  setConfigResult: readonly SessionConfigOption[] | undefined
  /** Answers a change by its value, as a CLI reporting the switched-to model's own options. */
  setConfigAnswer: ((value: string) => Promise<readonly SessionConfigOption[] | undefined>) | undefined
  readonly operations: string[] = []
  readonly deletedSessions: string[] = []
  readonly closedSessions: string[] = []
  discardError: Error | undefined
  private handlers!: TransportHandlers
  private abortPrompt: ((error: Error) => void) | undefined

  /**
   * Bind the session's callbacks.
   * @param handlers - callbacks supplied by the session.
   * @returns this transport.
   */
  attach(handlers: TransportHandlers): this {
    this.handlers = handlers
    return this
  }

  initialize(): Promise<InitializeResponse> {
    if (this.initializeError !== undefined) return Promise.reject(this.initializeError)
    return Promise.resolve({
      protocolVersion: 1,
      agentCapabilities: this.capabilities,
      ...(this.steering ? { _meta: { steering: { supported: true } } } : {}),
    })
  }

  newSession(cwd: string): Promise<SessionInfo> {
    this.newSessions.push(cwd)
    return Promise.resolve({ sessionId: `acp-${this.newSessions.length}`, configOptions: this.configOptions })
  }

  resumeSession(sessionId: string): Promise<readonly SessionConfigOption[] | undefined> {
    this.resumed.push(sessionId)
    return this.resumeError === undefined ? Promise.resolve(this.configOptions) : Promise.reject(this.resumeError)
  }

  async loadSession(sessionId: string): Promise<readonly SessionConfigOption[] | undefined> {
    this.loaded.push(sessionId)
    for (const update of this.loadReplay) this.handlers.onUpdate(update)
    await Promise.resolve()
    return this.configOptions
  }

  setConfigOption(
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<readonly SessionConfigOption[] | undefined> {
    this.operations.push(`set:${value}`)
    this.setConfigCalls.push({ sessionId, configId, value })
    if (this.setConfigAnswer !== undefined) return this.setConfigAnswer(value)
    return this.setConfigError === undefined
      ? Promise.resolve(this.setConfigResult)
      : Promise.reject(this.setConfigError)
  }

  deleteSession(sessionId: string): Promise<void> {
    this.deletedSessions.push(sessionId)
    return this.discardError === undefined ? Promise.resolve() : Promise.reject(this.discardError)
  }

  closeSession(sessionId: string): Promise<void> {
    this.closedSessions.push(sessionId)
    return this.discardError === undefined ? Promise.resolve() : Promise.reject(this.discardError)
  }

  prompt(sessionId: string, blocks: readonly ContentBlock[]): Promise<PromptOutcome> {
    this.operations.push('prompt')
    this.promptSessions.push(sessionId)
    this.prompts.push(blocks)
    const [script, ...rest] = this.scripts
    this.scripts = rest
    if (script === undefined) throw new Error('FakeTransport: no script for this prompt')
    return new Promise<PromptOutcome>((resolve, reject) => {
      this.abortPrompt = reject
      void Promise.resolve()
        .then(() => script(this))
        .then((result) => {
          resolve(toOutcome(result))
        }, reject)
    })
  }

  steer(sessionId: string, blocks: readonly ContentBlock[]): Promise<SteerOutcome> {
    this.operations.push('steer')
    this.steered.push(blocks)
    return Promise.resolve().then(() => this.steerScript(blocks))
  }

  cancel(sessionId: string): void {
    this.cancelled.push(sessionId)
  }

  stopAsyncTask(sessionId: string, taskId: string): Promise<boolean> {
    this.stoppedTasks.push(taskId)
    return Promise.resolve().then(() => this.stopTaskScript(taskId))
  }

  dispose(force = false): Promise<void> {
    this.disposed = true
    this.disposedForcefully ||= force
    this.abortPrompt?.(new Error('transport disposed'))
    return Promise.resolve()
  }

  /**
   * Send one `session/update` to the session.
   * @param update - the update.
   * @param sessionId - the session it is about, when it is a subagent's.
   */
  update(update: SessionUpdate, sessionId?: string): void {
    this.handlers.onUpdate(update, sessionId)
  }

  /**
   * Report that a subagent started or ended.
   * @param update - the update.
   */
  subagent(update: SubagentUpdate): void {
    this.handlers.onSubagent?.(update)
  }

  /**
   * Send one update of the `asyncTasks` extension.
   * @param update - the update.
   */
  asyncTask(update: AsyncTaskUpdate): void {
    this.handlers.onAsyncTask?.(update)
  }

  /**
   * Send `session/request_permission` and record the answer.
   * @param request - the fields that matter to the test.
   * @returns the answer.
   */
  async askPermission(
    request: Pick<RequestPermissionRequest, 'toolCall' | 'options'> & { sessionId?: string },
  ): Promise<RequestPermissionResponse> {
    const answer = await this.handlers.onPermission({ sessionId: 'acp-1', ...request })
    this.permissionAnswers.push(answer)
    return answer
  }

  /** Whether the session can take a question, which is what declares form elicitation. */
  get takesQuestions(): boolean {
    return this.handlers.onElicitation !== undefined
  }

  /**
   * Send `elicitation/create`, as a CLI asking the user.
   * @param request - the question form.
   * @param signal - the CLI withdrawing the request.
   * @returns the session's answer.
   */
  elicit(request: CreateElicitationRequest, signal = new AbortController().signal): Promise<CreateElicitationResponse> {
    const { onElicitation } = this.handlers
    if (onElicitation === undefined) throw new Error('FakeTransport: the session takes no questions')
    return onElicitation(request, signal)
  }

  /**
   * Report that the process or connection went away.
   * @param error - why.
   */
  close(error: Error): void {
    this.abortPrompt?.(error)
    this.handlers.onClosed(error)
  }
}
