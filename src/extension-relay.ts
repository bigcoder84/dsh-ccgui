/**
 * Carries the CLI's extension updates past the ACP SDK: `asyncTasks` and native subagent
 * sessions. The SDK checks every `session/update` against the core schema before any
 * handler runs and drops those kinds as invalid. This stream sits between the CLI's stdout
 * and the SDK and renames just those notifications to methods of this plugin's own, which
 * the SDK hands to a handler unchecked. Going through the SDK, rather than around it, keeps
 * them in order with the updates around them: a turn's end must not overtake its last words.
 * @module dsh-ccgui/extension-relay
 */

import { ASYNC_TASK_UPDATE_PREFIX } from './async-tasks.ts'
import { SUBAGENT_UPDATE_KINDS } from './subagent-updates.ts'

/** The method the `asyncTasks` updates arrive under once renamed. */
export const ASYNC_TASK_NOTIFICATION = '_ccgui/async_task'
/** The method a subagent's start and end arrive under once renamed. */
export const SUBAGENT_NOTIFICATION = '_ccgui/subagent'

/** Only a line naming one of these can hold an update to rename. */
const MARKERS = [ASYNC_TASK_UPDATE_PREFIX, 'subagent_']

const SESSION_UPDATE = 'session/update'
const NEWLINE = 0x0a
// Shared: a whole line is decoded at once, so no decode carries state over to the next.
const decoder = new TextDecoder()
const encoder = new TextEncoder()

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

/** The method an update goes on under, or undefined for one the SDK takes as it is. */
function renamedMethod(message: unknown): string | undefined {
  if (!isRecord(message) || message.method !== SESSION_UPDATE || !isRecord(message.params)) return undefined
  const { update } = message.params
  if (!isRecord(update) || typeof update.sessionUpdate !== 'string') return undefined
  if (update.sessionUpdate.startsWith(ASYNC_TASK_UPDATE_PREFIX)) return ASYNC_TASK_NOTIFICATION
  return SUBAGENT_UPDATE_KINDS.has(update.sessionUpdate) ? SUBAGENT_NOTIFICATION : undefined
}

/**
 * One line as it goes on to the SDK. Most lines are never parsed: only one naming an
 * extension can be one of its updates.
 */
function relayLine(line: Uint8Array): Uint8Array {
  const text = decoder.decode(line)
  if (!MARKERS.some((marker) => text.includes(marker))) return line
  let message: unknown
  try {
    message = JSON.parse(text)
  } catch {
    // Not JSON after all; the SDK reports a malformed line itself.
    return line
  }
  const method = renamedMethod(message)
  if (method === undefined) return line
  return encoder.encode(`${JSON.stringify({ ...(message as object), method })}\n`)
}

function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  parts.reduce((offset, part) => {
    joined.set(part, offset)
    return offset + part.length
  }, 0)
  return joined
}

/**
 * Build the stream. Bytes pass through a line at a time, since a notification can be split
 * across chunks; a line still incomplete when the CLI stops goes on as it is.
 * @returns a transform from the CLI's stdout to the SDK's input.
 */
export function relayExtensionUpdates(): TransformStream<Uint8Array, Uint8Array> {
  let partial: readonly Uint8Array[] = []
  return new TransformStream({
    transform(chunk, controller) {
      let start = 0
      for (let end = chunk.indexOf(NEWLINE); end !== -1; end = chunk.indexOf(NEWLINE, start)) {
        const line = joinBytes([...partial, chunk.subarray(start, end + 1)])
        partial = []
        controller.enqueue(relayLine(line))
        start = end + 1
      }
      if (start < chunk.length) partial = [...partial, chunk.slice(start)]
    },
    flush(controller) {
      if (partial.length > 0) controller.enqueue(joinBytes(partial))
    },
  })
}
