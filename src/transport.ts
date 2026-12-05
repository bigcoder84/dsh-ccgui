/**
 * The ACP operations a CLI session needs, separated from process and SDK details.
 * @module dsh-ccgui/transport
 */

import type {
  ContentBlock,
  CreateElicitationRequest,
  CreateElicitationResponse,
  InitializeResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionUpdate,
  StopReason,
  Usage,
} from '@agentclientprotocol/sdk'
import type { AsyncTaskUpdate } from './async-tasks.ts'
import type { SubagentUpdate } from './subagent-updates.ts'
import type { SteerOutcome } from './steering.ts'

export type { SteerOutcome } from './steering.ts'

/** Callbacks from the CLI to its session. */
export interface TransportHandlers {
  /**
   * One `session/update` notification.
   * @param sessionId - the session it is about, which is a subagent's for its work.
   */
  onUpdate(update: SessionUpdate, sessionId?: string): void
  /** One update of the `asyncTasks` extension, in order with the `session/update`s around it. */
  onAsyncTask?(update: AsyncTaskUpdate): void
  /** A subagent started or ended, in order with the `session/update`s around it. */
  onSubagent?(update: SubagentUpdate): void
  /** One `session/request_permission` request; the CLI blocks until this settles. */
  onPermission(request: RequestPermissionRequest): Promise<RequestPermissionResponse>
  /**
   * One `elicitation/create` request: a question for the user. Its presence is what declares
   * form elicitation to the CLI.
   * @param signal - aborted when the CLI withdraws the request.
   */
  onElicitation?(request: CreateElicitationRequest, signal: AbortSignal): Promise<CreateElicitationResponse>
  /** The process or connection ended, expectedly or not. */
  onClosed(error: Error): void
}

/** What a CLI reports when it opens a session. */
export interface SessionInfo {
  readonly sessionId: string
  readonly configOptions?: readonly SessionConfigOption[] | null | undefined
}

/** How a CLI turn ended, as the CLI reported it. */
export interface PromptOutcome {
  readonly stopReason: StopReason
  /** Cumulative token usage for the turn; many CLIs do not report it, and the plugin does not forward it. */
  readonly usage?: Usage | null | undefined
  /**
   * What the CLI attached to its answer. A refusal has no field of its own in ACP, so a
   * CLI that explains itself at all may put the reason here instead of streaming text.
   */
  readonly meta?: Readonly<Record<string, unknown>> | null
  /** The CLI's own stderr tail when the turn ended; some CLIs say nothing anywhere else. */
  readonly stderr?: string
}

/** Client side of one ACP connection. */
export interface AcpTransport {
  initialize(): Promise<InitializeResponse>
  newSession(cwd: string): Promise<SessionInfo>
  resumeSession(sessionId: string, cwd: string): Promise<readonly SessionConfigOption[] | null | undefined>
  loadSession(sessionId: string, cwd: string): Promise<readonly SessionConfigOption[] | null | undefined>
  /** Resolves with the options as the CLI now reports them, so a change can be confirmed. */
  setConfigOption(
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<readonly SessionConfigOption[] | null | undefined>
  deleteSession(sessionId: string): Promise<void>
  closeSession(sessionId: string): Promise<void>
  /** Resolves when the whole CLI turn ends, however many tools it ran. */
  prompt(sessionId: string, blocks: readonly ContentBlock[]): Promise<PromptOutcome>
  /**
   * Send input into the running turn through the `_session/steering` extension. Only for a
   * CLI that announced it; the answer arrives before the turn goes on to act on the input.
   */
  steer(sessionId: string, blocks: readonly ContentBlock[]): Promise<SteerOutcome>
  cancel(sessionId: string): void
  /**
   * Stop one task of the `asyncTasks` extension; for a turn the CLI started on its own, that
   * interrupts the turn. Only for a task the CLI reported.
   * @returns whether the CLI stopped it.
   */
  stopAsyncTask(sessionId: string, taskId: string): Promise<boolean>
  /** Stops the CLI. `force` skips the wait for it to exit by itself. */
  dispose(force?: boolean): Promise<void>
}
