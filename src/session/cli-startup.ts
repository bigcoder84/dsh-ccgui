/**
 * Starting the CLI of one session, once: within the start time limit, continuing the native
 * session the harness history names, and keeping what the CLI declared when it connected. A
 * start that fails becomes the session's failure, with a hint at the likely cause.
 * @module dsh-ccgui/session/cli-startup
 */

import { LlmError } from '@deepseek-ai/dsh-llm'
import type { RequestMessage } from '@deepseek-ai/dsh-llm'
import { readNativeSession } from '../request-input.ts'
import type { AcpTransport, TransportHandlers } from '../transport.ts'
import { openSession, withinStartTimeout } from './connect.ts'
import type { OpenedSession } from './connect.ts'
import type { ModelState } from './model-state.ts'
import { errorMessage } from './outcomes.ts'
import { startHint } from './start-hint.ts'
import type { CliSessionOptions } from './types.ts'

/** What starting needs from its session. */
export interface StartupHooks {
  readonly options: CliSessionOptions
  readonly startTimeoutMs: number
  readonly handlers: TransportHandlers
  readonly model: ModelState
  /** The session's failure so far; a session stopped before the CLI is up never starts it. */
  readonly failure: () => LlmError | undefined
  /** A failed start is the session's failure from then on. */
  readonly fail: (failure: LlmError) => void
  /** Whether the session was stopped, which makes a failed start no startup failure. */
  readonly stopping: () => boolean
}

/** The CLI process and session of one harness session, once started. */
export class CliStartup {
  private started: Promise<void> | undefined
  private opened: OpenedSession | undefined
  private owesFreshNotice = false
  /** Set as soon as the process exists, so a stop during startup can still close it. */
  transport: AcpTransport | undefined

  constructor(private readonly hooks: StartupHooks) {}

  /** The CLI's session, once it has opened one. */
  get acpSessionId(): string | undefined {
    return this.opened?.acpSessionId
  }

  /** Whether the CLI declared image support when it connected. */
  get acceptsImages(): boolean {
    return this.opened?.acceptsImages ?? false
  }

  /** Whether the CLI declared it takes input into a running turn. */
  get acceptsSteering(): boolean {
    return this.opened?.acceptsSteering ?? false
  }

  /**
   * Whether the user has yet to hear that the CLI cannot see this conversation. Asking
   * counts as telling, so the notice goes out once.
   * @returns true the first time after a start that lost the conversation.
   */
  takeFreshNotice(): boolean {
    const owed = this.owesFreshNotice
    this.owesFreshNotice = false
    return owed
  }

  /**
   * Start the CLI unless it is already starting.
   * @param messages - the harness history, which names the native session to continue.
   * @returns the start, shared by every caller.
   */
  ensure(messages: readonly RequestMessage[]): Promise<void> {
    if (this.started !== undefined) return this.started
    const { options } = this.hooks
    // A conversation the new CLI session never saw: a replacement process, a fork, or
    // a session that started on another model. The user should know it starts blank.
    const startsBlind = (options.sentMessageIds?.size ?? 0) > 0 || messages.some((m) => m.role === 'assistant')
    const nativeSessionId = readNativeSession(messages, options.dshSessionId, options.provider)
    this.started = withinStartTimeout(
      () => this.connect(nativeSessionId, startsBlind),
      this.hooks.startTimeoutMs,
    ).catch((error: unknown) => {
      throw this.startFailed(error)
    })
    // An aborted step stops waiting for this; the rejection must not go unobserved.
    this.started.catch(() => {
      /* whoever awaits the start handles the rejection */
    })
    return this.started
  }

  private startFailed(error: unknown): LlmError {
    const { failure, fail, stopping, options } = this.hooks
    // Being stopped during startup is not a startup failure, and needs no install hint.
    const stopped = stopping() ? failure() : undefined
    const reason = errorMessage(error)
    const startFailure =
      stopped ??
      new LlmError(`无法启动 ${options.label}：${reason}。${startHint(reason)}`, 'CLI_START_FAILED', { cause: error })
    fail(startFailure)
    this.transport?.dispose(true).catch((disposeError: unknown) => options.onError?.(disposeError))
    return startFailure
  }

  private async connect(nativeSessionId: string | undefined, startsBlind: boolean): Promise<void> {
    const { options, handlers, model, failure } = this.hooks
    await options.after
    // The registry no longer holds a session stopped during that wait, so a CLI
    // started now would have nobody to stop it.
    const stopped = failure()
    if (stopped !== undefined) throw stopped
    const opened = await openSession({
      openTransport: options.openTransport,
      handlers,
      cwd: options.cwd,
      nativeSessionId,
      model,
      onTransport: (transport) => {
        this.transport = transport
      },
      onError: options.onError,
    })
    this.opened = opened
    this.owesFreshNotice = opened.reattachFailed || (nativeSessionId === undefined && startsBlind)
  }
}
