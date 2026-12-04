/**
 * Where what the CLI sends a session goes: its settings and context readings, the text and
 * calls of the turn being read, its questions, and the work of its subagents.
 * @module dsh-ccgui/session/cli-inbox
 */

import type { RequestPermissionRequest, RequestPermissionResponse, SessionUpdate } from '@agentclientprotocol/sdk'
import type { AsyncQueue } from '../async-queue.ts'
import type { SubagentUpdate } from '../subagent-updates.ts'
import type { CliSettings } from './cli-settings.ts'
import { CANCELLED } from './permission-queue.ts'
import type { PermissionQueue } from './permission-queue.ts'
import { SubagentSessions } from './subagent-sessions.ts'
import type { ToolMirror } from './tool-mirror.ts'
import type { SessionEvent } from './types.ts'
import type { UsageReadings } from './usage-readings.ts'

/** The session state the inbox delivers into. */
export interface InboxTargets {
  readonly events: AsyncQueue<SessionEvent>
  readonly tools: ToolMirror
  readonly permissions: PermissionQueue
  readonly settings: CliSettings
  readonly readings: UsageReadings
  /**
   * Whether a harness turn is taking the CLI's output right now. Outside a turn nothing is
   * reading, and stale output would surface in the next turn. While cancelling, the user has
   * already left this turn behind.
   */
  readonly reading: () => boolean
  /**
   * Told of every tool call update of the session's own, read or not; background output comes so.
   * @returns whether the call started a background task.
   */
  readonly onToolUpdate?: (update: { readonly toolCallId: string; readonly _meta?: unknown }) => boolean
}

/** Sorts what one CLI session receives. */
export class CliInbox {
  private readonly subagents: SubagentSessions

  constructor(private readonly targets: InboxTargets) {
    this.subagents = new SubagentSessions(targets.tools)
  }

  /**
   * Take in one `session/update`.
   * @param sessionId - the session it is about; a subagent's own goes to its card.
   */
  update(update: SessionUpdate, sessionId?: string): void {
    const { events, tools, settings, readings, reading } = this.targets
    if (this.subagents.owns(sessionId)) {
      if (reading()) this.subagents.route(sessionId, update)
      return
    }
    if (update.sessionUpdate === 'config_option_update') {
      settings.observe(update.configOptions)
      return
    }
    if (update.sessionUpdate === 'usage_update') {
      readings.observeContext(update)
      return
    }
    const background = update.sessionUpdate === 'tool_call_update' && this.targets.onToolUpdate?.(update) === true
    if (!reading()) return
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk':
        if (update.content.type === 'text') {
          const type = update.sessionUpdate === 'agent_message_chunk' ? 'text' : 'reasoning'
          events.push({ type, text: update.content.text })
        }
        return
      case 'tool_call':
        tools.reopen(update.toolCallId)
        tools.apply(update, false)
        return
      case 'tool_call_update':
        // A background command ends on the call that started it, often in a later turn; it
        // belongs to the task bar, not to a card in that turn.
        if (background && tools.get(update.toolCallId) === undefined) return
        if (!tools.isClaimed(update.toolCallId)) tools.apply(update, false)
        return
      default:
    }
  }

  /** Take in a subagent's start or end. One started outside a turn has no card to show in. */
  subagent(update: SubagentUpdate): void {
    if (update.kind === 'ended' || this.targets.reading()) this.subagents.observe(update)
  }

  /**
   * Take in a question from the CLI; it waits until a mirror answers.
   * @returns the answer.
   */
  permission(request: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    const { tools, permissions, reading } = this.targets
    if (!reading()) return Promise.resolve(CANCELLED)
    const { toolCall, options } = request
    const { promise, resolve } = Promise.withResolvers<RequestPermissionResponse>()
    permissions.add({ acpId: toolCall.toolCallId, options, resolve })
    if (this.subagents.owns(request.sessionId)) {
      this.subagents.ask(request.sessionId, toolCall)
      return promise
    }
    // Its mirror may have been skipped earlier. Asking again reopens the call, and
    // its later updates must reach the new mirror.
    tools.reopen(toolCall.toolCallId)
    tools.apply(toolCall, true)
    return promise
  }
}
