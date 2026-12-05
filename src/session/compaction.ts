/**
 * The CLI's own `/compact`, which the plugin hands it as an ordinary turn: whether the CLI
 * offers it, which prompt is one, and what to tell the user once a compaction ends.
 *
 * A CLI lists its commands in `available_commands_update`; one that does not list `/compact`
 * would pass the text to its model as a prompt. A compaction turn runs alone: input steered
 * into it would reach the CLI in the middle of rewriting its history.
 *
 * claude-agent-acp reports a compaction, the user's or its own automatic one, as a "Compact
 * conversation" call whose `_meta.jetbrains.air.contextCompaction` carries the facts for an AIR
 * client, and nothing in its content; the facts become a line at the end of the turn. A status
 * and the facts can come in separate updates, so they are gathered until the turn ends.
 * codex-acp says it in text, which reaches the user as it is.
 * @module dsh-ccgui/session/compaction
 */

import type { ContentBlock, SessionUpdate, ToolCallContent } from '@agentclientprotocol/sdk'

const COMMAND = 'compact'
const COMMAND_PROMPT = /^\/compact(?:\s|$)/u
const TOKENS_PER_K = 1000
const MS_PER_SECOND = 1000

type JsonRecord = Readonly<Record<string, unknown>>

/** One compaction call, as far as its updates have told. */
interface CompactionCall {
  readonly status?: string
  readonly trigger?: string
  readonly preTokens?: number
  readonly postTokens?: number
  readonly durationMs?: number
  readonly error?: string
}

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

function textOf(content: readonly ToolCallContent[] | null | undefined): string {
  return (content ?? [])
    .flatMap((item) => (item.type === 'content' && item.content.type === 'text' ? [item.content.text] : []))
    .join('\n')
}

function tokens(count: number): string {
  return count < TOKENS_PER_K ? String(count) : `${String(Number((count / TOKENS_PER_K).toFixed(1)))}k`
}

type CallUpdate = Extract<SessionUpdate, { sessionUpdate: 'tool_call' | 'tool_call_update' }>

/** Add what one update says to what earlier ones told; an update without a fact keeps the old one. */
function mergeCall(known: CompactionCall, reported: JsonRecord, update: CallUpdate): CompactionCall {
  const preTokens = numberAt(reported, 'preTokens')
  const postTokens = numberAt(reported, 'postTokens')
  const durationMs = numberAt(reported, 'durationMs')
  const trigger = typeof reported.trigger === 'string' ? reported.trigger : undefined
  const error = typeof reported.error === 'string' ? reported.error : textOf(update.content)
  const status = update.status ?? undefined
  return {
    ...known,
    ...(preTokens === undefined ? {} : { preTokens }),
    ...(postTokens === undefined ? {} : { postTokens }),
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(trigger === undefined ? {} : { trigger }),
    ...(status === undefined ? {} : { status }),
    ...(error === '' ? {} : { error }),
  }
}

/**
 * Put one ended compaction into words.
 * @param call - what its updates told.
 * @returns the notice, or undefined for one that has not ended.
 */
function describeCompaction(call: CompactionCall): string | undefined {
  if (call.status === 'failed') return `（压缩上下文失败${call.error === undefined ? '' : `：${call.error}`}）`
  if (call.status !== 'completed') return undefined
  const what = call.trigger === 'auto' ? '已自动压缩上下文' : '已压缩上下文'
  const { preTokens, postTokens, durationMs } = call
  const sizes =
    preTokens === undefined || postTokens === undefined
      ? ''
      : `：约 ${tokens(preTokens)} → ${tokens(postTokens)} tokens`
  const time = durationMs === undefined ? '' : `，用时 ${String(Math.round(durationMs / MS_PER_SECOND))} 秒`
  return `（${what}${sizes}${time}。）`
}

/**
 * Whether a prompt is the CLI's `/compact`, which runs alone.
 * @param blocks - the prompt.
 * @returns true for a single text block that is the command, with or without instructions.
 */
export function isCompactPrompt(blocks: readonly ContentBlock[]): boolean {
  const [first] = blocks
  return blocks.length === 1 && first?.type === 'text' && COMMAND_PROMPT.test(first.text)
}

/** What one CLI session has said about `/compact`. */
export class Compaction {
  private listed: ReadonlySet<string> | undefined
  private calls: ReadonlyMap<string, CompactionCall> = new Map()

  /** Whether the CLI offers `/compact`; undefined until it lists its commands. */
  get offered(): boolean | undefined {
    return this.listed?.has(COMMAND)
  }

  /**
   * Take in one `session/update` of the CLI's own session.
   * @param update - the update.
   * @param reading - whether a harness turn is taking the CLI's output. A compaction outside
   *   one, such as the CLI's own while idle, belongs to no turn the user is looking at.
   */
  observe(update: SessionUpdate, reading: boolean): void {
    if (update.sessionUpdate === 'available_commands_update') {
      this.listed = new Set(update.availableCommands.map((command) => command.name))
      return
    }
    if (!reading || (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update')) return
    const reported = recordAt(recordAt(update._meta, 'jetbrains'), 'air').contextCompaction
    const known = this.calls.get(update.toolCallId)
    // Only the meta says a call is a compaction; a later update of one need not repeat it.
    if (!isRecord(reported) && known === undefined) return
    const call = mergeCall(known ?? {}, isRecord(reported) ? reported : {}, update)
    this.calls = new Map([...this.calls, [update.toolCallId, call]])
  }

  /**
   * The notice for the compactions the turn just ended reported, once.
   * @returns their notices, or undefined when the turn reported none that ended.
   */
  takeNotice(): string | undefined {
    const notices = [...this.calls.values()].flatMap((call) => describeCompaction(call) ?? [])
    this.calls = new Map()
    return notices.length === 0 ? undefined : `\n\n${notices.join('\n')}\n\n`
  }
}
