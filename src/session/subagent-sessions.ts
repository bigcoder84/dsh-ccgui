/**
 * Subagents a CLI reports as sessions of their own. Each one gets a card of its own as it
 * starts, since nothing in the parent's turn stands for it; the calls it makes join that
 * card, and its last words become the card's result. Everything else its session reports —
 * its model, its modes, its usage — is the subagent's own and must not reach the parent's.
 * @module dsh-ccgui/session/subagent-sessions
 */

import type { ToolCallUpdate, SessionUpdate } from '@agentclientprotocol/sdk'
import type { SubagentUpdate } from '../subagent-updates.ts'
import { subagentCardId } from './subagents.ts'
import type { ToolMirror } from './tool-mirror.ts'

/** The subagents of one CLI session, by their own session id. */
export class SubagentSessions {
  /** What each running subagent has said since its last call, which ends as its report. */
  private reports: ReadonlyMap<string, string> = new Map()

  constructor(private readonly tools: ToolMirror) {}

  /**
   * @param sessionId - the session an update or request is about.
   * @returns whether it is a running subagent's.
   */
  owns(sessionId: string | undefined): sessionId is string {
    return sessionId !== undefined && this.reports.has(sessionId)
  }

  /** Take in a subagent's start or end. */
  observe(update: SubagentUpdate): void {
    const card = subagentCardId(update.sessionId)
    if (update.kind === 'spawned') {
      this.reports = new Map([...this.reports, [update.sessionId, '']])
      const input = update.task === undefined ? {} : { rawInput: { task: update.task } }
      this.tools.apply({ toolCallId: card, title: update.name, kind: 'other', status: 'in_progress', ...input }, false)
      return
    }
    if (!this.owns(update.sessionId)) return
    this.reports = new Map([...this.reports].filter(([id]) => id !== update.sessionId))
    if (!this.tools.isClaimed(card)) {
      this.tools.apply({ toolCallId: card, status: update.failed ? 'failed' : 'completed' }, false)
    }
  }

  /** Take in one update from a running subagent's session. */
  route(sessionId: string, update: SessionUpdate): void {
    const card = subagentCardId(sessionId)
    switch (update.sessionUpdate) {
      case 'tool_call':
        // What it said before a call was working notes; only what follows the last one reports.
        this.reports = new Map([...this.reports, [sessionId, '']])
        this.tools.reopen(update.toolCallId)
        this.tools.apply(update, false, card)
        return
      case 'tool_call_update':
        if (!this.tools.isClaimed(update.toolCallId)) this.tools.apply(update, false, card)
        return
      case 'agent_message_chunk':
        if (update.content.type === 'text') this.report(sessionId, card, update.content.text)
        return
      default:
    }
  }

  /** Take in a subagent's question about one of its calls. */
  ask(sessionId: string, toolCall: ToolCallUpdate): void {
    this.tools.reopen(toolCall.toolCallId)
    this.tools.apply(toolCall, true, subagentCardId(sessionId))
  }

  private report(sessionId: string, card: string, text: string): void {
    const report = `${this.reports.get(sessionId) ?? ''}${text}`
    this.reports = new Map([...this.reports, [sessionId, report]])
    if (this.tools.isClaimed(card)) return
    this.tools.apply(
      { toolCallId: card, content: [{ type: 'content', content: { type: 'text', text: report.trim() } }] },
      false,
    )
  }
}
