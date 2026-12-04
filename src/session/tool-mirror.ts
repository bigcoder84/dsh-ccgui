/**
 * The CLI's tool calls as the harness sees them: what each call has reported, which
 * ones were handed to the harness, which have a mirror tool waiting on them, and which
 * the harness is finished with.
 * @module dsh-ccgui/session/tool-mirror
 */

import type { ToolCallUpdate } from '@agentclientprotocol/sdk'
import { commandOf, isFinished, isReadyToPublish, mergeToolUpdate } from '../tool-record.ts'
import type { ToolRecord } from '../tool-record.ts'
import { mirroredCallId } from './ptc-call.ts'

const INTERRUPTED_OUTPUT = 'CLI 在这个工具完成之前结束了本轮。'

/** Construction inputs for a tool mirror. */
export interface ToolMirrorOptions {
  readonly mintCallId: () => string
  /** How long a pending command's reports must stay quiet before it counts as started. */
  readonly settleMs: number
  /** Told once per call when the harness should receive it as a tool call. */
  readonly onReady: (acpId: string) => void
  /** Told every call's latest state, with the live call of the subagent that made it. */
  readonly onRecord?: (record: ToolRecord, parent: ToolRecord | undefined) => void
}

/** Tool-call bookkeeping for one CLI session. */
export class ToolMirror {
  private tools: ReadonlyMap<string, ToolRecord> = new Map()
  /** Pending commands waiting for their reports to go quiet. */
  private settling: ReadonlyMap<string, NodeJS.Timeout> = new Map()
  private callIds: ReadonlyMap<string, string> = new Map()
  /** Calls already announced through `onReady`; each is announced once. */
  private published: ReadonlySet<string> = new Set()
  /** Calls the harness received as tool calls; their mirrors may or may not run. */
  private handedOff: ReadonlySet<string> = new Set()
  /** Calls whose mirror is running right now. */
  private mirrors: ReadonlySet<string> = new Set()
  /** Calls the harness is finished with; their late updates are ignored. */
  private claimed: ReadonlySet<string> = new Set()
  private changeWaiters: readonly (() => void)[] = []

  constructor(private readonly options: ToolMirrorOptions) {}

  get(acpId: string): ToolRecord | undefined {
    return this.tools.get(acpId)
  }

  /** A PTC session runs the mirror tool inside `run_code`, under an id nested in the call's own. */
  acpIdFor(callId: string): string | undefined {
    const direct = this.callIds.get(callId)
    if (direct !== undefined) return direct
    const outer = mirroredCallId(callId)
    return outer === undefined ? undefined : this.callIds.get(outer)
  }

  isClaimed(acpId: string): boolean {
    return this.claimed.has(acpId)
  }

  /** A call the CLI reports again, or asks permission for, is live once more. */
  reopen(acpId: string): void {
    this.claimed = new Set([...this.claimed].filter((id) => id !== acpId))
  }

  handOff(acpId: string): void {
    this.handedOff = new Set([...this.handedOff, acpId])
  }

  startMirror(acpId: string): void {
    this.mirrors = new Set([...this.mirrors, acpId])
  }

  /** Calls handed to the harness whose mirror never started: denied by a policy or skipped by a stop. */
  skippedMirrors(): readonly string[] {
    return [...this.handedOff].filter((acpId) => !this.mirrors.has(acpId))
  }

  /**
   * Take in one update of a call.
   * @param update - the update.
   * @param permission - whether the CLI is blocked on a question about the call.
   * @param parentId - the card of the subagent that made it, when its session says so
   *   rather than the call itself.
   */
  apply(update: ToolCallUpdate, permission: boolean, parentId?: string): void {
    const previous = this.tools.get(update.toolCallId)
    const merged = mergeToolUpdate(previous, update, this.options.mintCallId)
    const tagged = parentId === undefined ? merged : { ...merged, parentId }
    const { record, parent } = this.joined(previous, permission ? { ...tagged, permissionRequested: true } : tagged)
    this.tools = new Map([...this.tools, [record.acpId, record]])
    this.callIds = new Map([...this.callIds, [record.callId, record.acpId]])
    // A subagent's calls show in its own card, which waits for the subagent and answers its
    // questions meanwhile. The CLI leaves that call pending until the subagent ends, so the
    // card goes out with the first sign of work.
    if (parent !== undefined) this.publish(parent.acpId)
    else if (isReadyToPublish(record)) this.publish(record.acpId)
    else this.publishOnceQuiet(record)
    this.options.onRecord?.(record, parent)
    this.notifyChange()
  }

  /**
   * A call joins its subagent's card when it first shows up, and stays with it after. A
   * subagent sent to the background ends its own call at once, so a call it makes later has
   * no card to join and shows on its own.
   */
  private joined(previous: ToolRecord | undefined, record: ToolRecord): { record: ToolRecord; parent?: ToolRecord } {
    if (record.parentId === undefined) return { record }
    const parent = this.tools.get(record.parentId)
    if (previous?.parentId !== undefined) return parent === undefined ? { record } : { record, parent }
    if (parent !== undefined && !isFinished(parent)) return { record, parent }
    const { parentId: _detached, ...own } = record
    return { record: own }
  }

  /** @returns the calls made by the subagent that `acpId` runs, oldest first. */
  childrenOf(acpId: string): readonly ToolRecord[] {
    return [...this.tools.values()].filter((record) => record.parentId === acpId)
  }

  /**
   * A turn can end with calls still open. Their mirrors would otherwise wait forever,
   * so they finish as failed; an unpublished call is still published so the log shows
   * what the CLI attempted.
   */
  failOpen(): void {
    for (const record of this.tools.values()) {
      if (isFinished(record)) continue
      this.apply({ toolCallId: record.acpId, status: 'failed', rawOutput: INTERRUPTED_OUTPUT }, false)
    }
  }

  dropUnmirrored(): void {
    for (const acpId of this.tools.keys()) {
      if (!this.mirrors.has(acpId)) this.forget(acpId)
    }
  }

  /** Forgets the call together with the calls of its subagent, which only its card showed. */
  forget(acpId: string): void {
    const gone = new Set([acpId, ...this.childrenOf(acpId).map((child) => child.acpId)])
    for (const id of gone) this.stopSettling(id)
    const callIds = new Set([...gone].map((id) => this.tools.get(id)?.callId))
    this.tools = new Map([...this.tools].filter(([id]) => !gone.has(id)))
    this.callIds = new Map([...this.callIds].filter(([callId]) => !callIds.has(callId)))
    this.published = new Set([...this.published].filter((id) => !gone.has(id)))
    this.handedOff = new Set([...this.handedOff].filter((id) => !gone.has(id)))
    this.mirrors = new Set([...this.mirrors].filter((id) => !gone.has(id)))
    this.claimed = new Set([...this.claimed, ...gone])
  }

  /** @returns a promise that settles at the next change to any call. */
  nextChange(): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    this.changeWaiters = [...this.changeWaiters, resolve]
    return promise
  }

  private publish(acpId: string): void {
    this.stopSettling(acpId)
    if (this.published.has(acpId)) return
    this.published = new Set([...this.published, acpId])
    this.options.onReady(acpId)
  }

  /**
   * claude-agent-acp goes from pending straight to completed, so a long command would show
   * nothing until it ended. Its input arrives over several updates with nothing marking the
   * end, so a command counts as started once they stop. Only commands, because a file write
   * reports its path and then goes quiet while its content is generated: showing it then
   * would freeze a card with no diff in it.
   */
  private publishOnceQuiet(record: ToolRecord): void {
    const { acpId } = record
    this.stopSettling(acpId)
    if (this.published.has(acpId) || commandOf(record) === undefined) return
    const timer = setTimeout(() => {
      this.publish(acpId)
    }, this.options.settleMs)
    timer.unref()
    this.settling = new Map([...this.settling, [acpId, timer]])
  }

  private stopSettling(acpId: string): void {
    clearTimeout(this.settling.get(acpId))
    this.settling = new Map([...this.settling].filter(([id]) => id !== acpId))
  }

  private notifyChange(): void {
    const waiters = this.changeWaiters
    this.changeWaiters = []
    for (const wake of waiters) wake()
  }
}
