/**
 * The CLI's own `/compact`, run for the harness's `/compact` command: whether the CLI offers
 * it, the turn that runs it outside any harness turn, and what the CLI reports of it. A CLI
 * offers its commands in `available_commands_update`; one that does not offer `/compact`
 * would pass the text to its model as an ordinary prompt, so it is never sent there.
 *
 * claude-agent-acp reports the compaction as a "Compact conversation" call that carries the
 * facts in `_meta.jetbrains.air.contextCompaction` for an AIR client; codex-acp says it in
 * text only.
 * @module dsh-ccgui/session/compact-turn
 */

import type { ContentBlock, SessionUpdate, ToolCallContent } from '@agentclientprotocol/sdk'
import type { LlmError } from '@deepseek-ai/dsh-llm'
import type { TurnEnd, TurnQueue } from './turn-queue.ts'

const COMMAND = 'compact'

/** What the CLI reported about a finished compaction; each fact only when it said so. */
interface CompactionFacts {
  readonly preTokens?: number
  readonly postTokens?: number
  readonly durationMs?: number
}

/** How a `/compact` ended. */
export type CompactOutcome =
  | { readonly kind: 'compacted'; readonly facts: CompactionFacts }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'not-started' | 'unsupported' | 'busy' | 'cancelled' }

/** What the compaction needs from its session. */
export interface CompactHooks {
  readonly turns: TurnQueue
  readonly acpSessionId: () => string | undefined
  /** Why the session can no longer run turns, once it cannot. */
  readonly failure: () => LlmError | undefined
  /** Ask the CLI to stop the turn in flight. */
  readonly cancel: () => void
}

type JsonRecord = Readonly<Record<string, unknown>>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function recordAt(value: unknown, key: string): JsonRecord {
  const inner = isRecord(value) ? value[key] : undefined
  return isRecord(inner) ? inner : {}
}

function numberAt(record: JsonRecord, key: string): number | undefined {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function readFacts(reported: JsonRecord): CompactionFacts {
  const preTokens = numberAt(reported, 'preTokens')
  const postTokens = numberAt(reported, 'postTokens')
  const durationMs = numberAt(reported, 'durationMs')
  return {
    ...(preTokens === undefined ? {} : { preTokens }),
    ...(postTokens === undefined ? {} : { postTokens }),
    ...(durationMs === undefined ? {} : { durationMs }),
  }
}

function textOf(content: readonly ToolCallContent[] | null | undefined): string {
  return (content ?? [])
    .flatMap((item) => (item.type === 'content' && item.content.type === 'text' ? [item.content.text] : []))
    .join('\n')
}

/** What one compaction turn said, collected while it runs. */
class CompactionReport {
  private facts: CompactionFacts = {}
  private failed = false
  private error: string | undefined
  private said = ''

  observe(update: SessionUpdate): void {
    if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
      this.said += update.content.text
      return
    }
    if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return
    const reported = recordAt(recordAt(recordAt(update._meta, 'jetbrains'), 'air'), 'contextCompaction')
    // The terminal report adds the facts; an update without them keeps what came before.
    this.facts = { ...this.facts, ...readFacts(reported) }
    if (update.status !== 'failed') return
    this.failed = true
    const error = typeof reported.error === 'string' ? reported.error : textOf(update.content)
    if (error !== '') this.error = error
  }

  outcome(end: TurnEnd, aborted: boolean): CompactOutcome {
    if (end.type === 'failure') return aborted ? { kind: 'cancelled' } : { kind: 'failed', reason: end.error.message }
    if (aborted || end.stopReason === 'cancelled') return { kind: 'cancelled' }
    const said = this.said.trim()
    if (this.failed) return { kind: 'failed', reason: this.error ?? (said === '' ? end.stopReason : said) }
    if (end.stopReason !== 'end_turn') return { kind: 'failed', reason: said === '' ? end.stopReason : said }
    return { kind: 'compacted', facts: this.facts }
  }
}

/** Runs the CLI's `/compact` for one session. */
export class CompactTurn {
  /** Undefined until the CLI lists its commands. */
  private offered: boolean | undefined
  private report: CompactionReport | undefined

  constructor(private readonly hooks: CompactHooks) {}

  /**
   * Take in one `session/update`. The commands list is followed at any time; the rest only
   * while a compaction runs, since no harness step reads that turn.
   * @param sessionId - the session it is about; a subagent's own is not the CLI's list.
   */
  observe(update: SessionUpdate, sessionId?: string): void {
    const own = this.hooks.acpSessionId()
    if (sessionId !== undefined && own !== undefined && sessionId !== own) return
    if (update.sessionUpdate === 'available_commands_update') {
      this.offered = update.availableCommands.some((command) => command.name === COMMAND)
      return
    }
    if (this.hooks.turns.own) this.report?.observe(update)
  }

  /**
   * Run `/compact` as a turn of the plugin's own and wait for it.
   * @param instructions - what followed the command, passed on unchanged; empty for none.
   * @param signal - stops the compaction; the CLI is asked to cancel the turn.
   * @returns how it ended.
   */
  async run(instructions: string, signal: AbortSignal): Promise<CompactOutcome> {
    const { turns, failure, acpSessionId, cancel } = this.hooks
    const dead = failure()
    if (dead !== undefined) return { kind: 'failed', reason: dead.message }
    if (acpSessionId() === undefined) return { kind: 'not-started' }
    if (this.offered !== true) return { kind: 'unsupported' }
    if (signal.aborted) return { kind: 'cancelled' }
    const text = instructions === '' ? `/${COMMAND}` : `/${COMMAND} ${instructions}`
    const prompt: ContentBlock[] = [{ type: 'text', text }]
    const ended = turns.runOwn(prompt)
    if (ended === undefined) return { kind: 'busy' }
    const report = new CompactionReport()
    this.report = report
    signal.addEventListener('abort', cancel, { once: true })
    try {
      return report.outcome(await ended, signal.aborted)
    } finally {
      signal.removeEventListener('abort', cancel)
      this.report = undefined
    }
  }
}
