/**
 * Wakes the harness for a turn a CLI started on its own. The harness reads a CLI only while
 * one of its own turns runs, so the CLI's turn needs one: a follow-up from this plugin,
 * shaped like the harness's own wake-ups when a background subagent settles. It is a
 * notice, not a prompt: the CLI already has its work, and `request-input.ts` keeps the
 * message from going out to it.
 * @module dsh-ccgui/host-wake
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'

/**
 * Names this plugin as the producer of its messages. The harness's session format takes a
 * producer's own kind and refuses the retired `kind: 'plugin'` wrapper.
 */
const SOURCE_KIND = 'dsh-ccgui'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'dsh-ccgui': { readonly kind: typeof SOURCE_KIND; readonly form: 'notice'; readonly summary: string }
  }
}

/** The harness facilities a wake-up uses. */
export interface WakeDeps {
  getAgent(sessionId: SessionId): Agent | undefined
  warn(message: string): void
}

/**
 * Wake a harness session for its CLI's own turn, reporting what keeps that from happening.
 * Without a wake-up the CLI's output waits for the next prompt, so a failure here is a
 * warning, not an error for anyone.
 * @param deps - the harness facilities.
 * @param sessionId - the harness session.
 * @param reason - why the CLI went back to work, for the user.
 * @returns whether the harness took the wake-up.
 */
export function wakeHost(deps: WakeDeps, sessionId: string, reason: string): boolean {
  try {
    if (wakeForCliTurn(deps.getAgent(sessionId as SessionId), reason)) return true
    deps.warn(`ccgui: ${sessionId} is not loaded; the CLI's own turn shows with the next prompt`)
  } catch (error: unknown) {
    deps.warn(`ccgui: could not wake ${sessionId} for the CLI's own turn: ${String(error)}`)
  }
  return false
}

/**
 * Queue the follow-up that runs the CLI's turn in the harness.
 * @param agent - the harness session, undefined when it is not loaded.
 * @param reason - why the CLI went back to work, for the user.
 * @returns whether the harness took the follow-up; without it the CLI's output waits for the next prompt.
 */
export function wakeForCliTurn(agent: Agent | undefined, reason: string): boolean {
  if (agent === undefined) return false
  agent.followup(
    createUserMessage({
      content: [{ type: 'text', text: reason }],
      source: { kind: SOURCE_KIND, form: 'notice', summary: boundContextSummary(reason) },
    }),
  )
  return true
}
