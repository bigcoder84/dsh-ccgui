import { describe, expect, it } from 'vitest'
import { ASYNC_TASK_NOTIFICATION, relayExtensionUpdates, SUBAGENT_NOTIFICATION } from '../src/extension-relay.ts'

const encoder = new TextEncoder()

async function relay(chunks: readonly (string | Uint8Array)[]): Promise<string> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk)
      controller.close()
    },
  })
  const reader = source.pipeThrough(relayExtensionUpdates()).getReader()
  const decoder = new TextDecoder()
  let out = ''
  for (let next = await reader.read(); !next.done; next = await reader.read()) out += decoder.decode(next.value)
  return out
}

const line = (method: string, update: object): string =>
  `${JSON.stringify({ jsonrpc: '2.0', method, params: { sessionId: 's', update } })}\n`

describe('extension relay', () => {
  it('renames a subagent’s start and end, and leaves its other updates alone', async () => {
    const spawned = line('session/update', { sessionUpdate: 'subagent_spawned', subagentSessionId: 'c', name: 'n' })
    const ended = line('session/update', { sessionUpdate: 'subagent_state_update', subagentSessionId: 'c' })
    const other = line('session/update', { sessionUpdate: 'subagent_update', subagentSessionId: 'c' })
    const out = (await relay([spawned + ended + other])).split('\n')
    expect(JSON.parse(out[0] as string)).toMatchObject({ method: SUBAGENT_NOTIFICATION, params: { sessionId: 's' } })
    expect(JSON.parse(out[1] as string)).toMatchObject({ method: SUBAGENT_NOTIFICATION })
    expect(out[2]).toBe(other.trimEnd())
  })

  it('renames the extension updates and passes everything else unchanged', async () => {
    const text = line('session/update', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } })
    const task = line('session/update', {
      sessionUpdate: 'async_task_state_update',
      asyncTaskId: 'x',
      state: 'completed',
    })
    const reply = '{"jsonrpc":"2.0","id":3,"result":{"stopReason":"end_turn"}}\n'
    const out = (await relay([text + task + reply])).split('\n')
    expect(out[0]).toBe(text.trimEnd())
    expect(JSON.parse(out[1] as string)).toEqual({
      jsonrpc: '2.0',
      method: ASYNC_TASK_NOTIFICATION,
      params: {
        sessionId: 's',
        update: { sessionUpdate: 'async_task_state_update', asyncTaskId: 'x', state: 'completed' },
      },
    })
    expect(out[2]).toBe(reply.trimEnd())
  })

  it('reassembles a notification split across chunks, multibyte text included', async () => {
    const task = line('session/update', { sessionUpdate: 'async_task_spawned', asyncTaskId: 'x', name: '打包' })
    const bytes = encoder.encode(task)
    // Split inside the multibyte name, so a per-chunk decode would garble it.
    const cut = encoder.encode(task.slice(0, task.indexOf('打'))).length + 1
    const out = await relay([bytes.subarray(0, cut), bytes.subarray(cut)])
    expect(JSON.parse(out)).toMatchObject({ method: ASYNC_TASK_NOTIFICATION, params: { update: { name: '打包' } } })
  })

  it('leaves lines that only mention the extension alone', async () => {
    const quoted = line('session/update', {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'async_task_spawned' },
    })
    const request = '{"jsonrpc":"2.0","id":1,"method":"async_task_spawned"}\n'
    const broken = '{"async_task_spawned"\n'
    expect(await relay([quoted, request, broken])).toBe(quoted + request + broken)
  })

  it('passes on a last line with no newline', async () => {
    expect(await relay(['{"jsonrpc":"2.0"', ',"id":1}'])).toBe('{"jsonrpc":"2.0","id":1}')
  })
})
