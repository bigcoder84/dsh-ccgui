/**
 * Native subagent sessions: a CLI that runs a subagent reports it as a session of its own.
 * The parent session hears when one starts and when it ends; everything the subagent does
 * arrives as ordinary updates under its own session id. Core ACP v1 has neither update, so
 * the SDK drops them as unknown kinds; they are renamed on the wire (see `extension-relay.ts`)
 * and checked here field by field. Both claude-agent-acp and codex-acp send this form to a
 * client that asks for `nativeSubagentSessions` in `initialize`.
 * @module dsh-ccgui/subagent-updates
 */

/** The update kinds of the extension that come in the parent's session. */
export const SUBAGENT_UPDATE_KINDS: ReadonlySet<string> = new Set(['subagent_spawned', 'subagent_state_update'])

/** One update about a subagent, checked. */
export type SubagentUpdate =
  | { readonly kind: 'spawned'; readonly sessionId: string; readonly name: string; readonly task?: string }
  | { readonly kind: 'ended'; readonly sessionId: string; readonly failed: boolean }

const DEFAULT_NAME = 'subagent'

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/**
 * Read one update, which comes from outside this plugin and is checked rather than trusted.
 * @param update - the `update` of a `session/update` notification.
 * @returns the update, or undefined when it is not one of the extension's, is malformed, or
 *   reports a state that is not an end.
 */
export function readSubagentUpdate(update: unknown): SubagentUpdate | undefined {
  if (!isRecord(update)) return undefined
  const sessionId = text(update.subagentSessionId)
  if (sessionId === undefined) return undefined
  if (update.sessionUpdate === 'subagent_spawned') {
    const task = text(update.task)
    return {
      kind: 'spawned',
      sessionId,
      name: text(update.name) ?? DEFAULT_NAME,
      ...(task === undefined ? {} : { task }),
    }
  }
  if (update.sessionUpdate !== 'subagent_state_update' || typeof update.state !== 'string') return undefined
  // Codex reports `completed` or `cancelled`; anything else short of completion is a failure.
  if (update.state === 'running') return undefined
  return { kind: 'ended', sessionId, failed: update.state !== 'completed' }
}
