import { describe, expect, it } from 'vitest'
import type { SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import type { RequestMessage, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { CliSession } from '../src/cli-session.ts'
import type { PromptScript } from './fixtures/fake-transport.ts'
import {
  collect,
  gate,
  never,
  setupWith,
  text,
  textOf,
  toolCall,
  toolCallOf,
  toolResult,
  toolUpdate,
  user,
} from './fixtures/cli-session-helpers.ts'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

const commands = (...names: string[]): SessionUpdate => ({
  sessionUpdate: 'available_commands_update',
  availableCommands: names.map((name) => ({ name, description: name })),
})

/** The facts claude-agent-acp puts on its "Compact conversation" call for an AIR client. */
const compactionMeta = (facts: object) => ({
  jetbrains: { air: { version: 1, contextCompaction: { version: 1, ...facts } } },
})

const compactionStarted = (id = 'compact-1'): SessionUpdate =>
  toolCall(id, { title: 'Compact conversation', kind: 'think', status: 'in_progress', _meta: compactionMeta({}) })

/** Run a whole harness turn, answering each mirrored call, as the agent loop would. */
async function runTurn(session: CliSession, messages: readonly RequestMessage[]): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  let history = [...messages]
  for (;;) {
    const step = await collect(session.stream({ messages: history }))
    chunks.push(...step)
    const call = step.find((chunk) => chunk.type === 'block-end' && chunk.block.type === 'tool-call')
    if (call?.type !== 'block-end' || call.block.type !== 'tool-call') return chunks
    await session.waitForTool(call.block.id, never)
    history = [...history, toolResult()]
  }
}

describe("CliSession running the CLI's /compact", () => {
  it('ends the turn with the compaction Claude Code reported, its status and facts arriving apart', async () => {
    const { session } = setupWith({}, (t) => {
      t.update(compactionStarted())
      t.update(toolUpdate('compact-1', { status: 'completed', _meta: compactionMeta({ trigger: 'manual' }) }))
      t.update(
        toolUpdate('compact-1', {
          _meta: compactionMeta({ trigger: 'manual', preTokens: 142_000, postTokens: 19_400, durationMs: 38_200 }),
        }),
      )
      return 'end_turn'
    })
    const chunks = await runTurn(session, [user('1', '/compact')])
    expect(textOf(chunks)).toContain('（已压缩上下文：约 142k → 19.4k tokens，用时 38 秒。）')
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
  })

  it('says so when the CLI compacted on its own', async () => {
    const { session } = setupWith({}, (t) => {
      t.update(text('working'))
      t.update(compactionStarted())
      t.update(toolUpdate('compact-1', { status: 'completed', _meta: compactionMeta({ trigger: 'auto' }) }))
      return 'end_turn'
    })
    expect(textOf(await runTurn(session, [user('1', 'go')]))).toContain('（已自动压缩上下文。）')
  })

  it('reports a compaction that failed, with the error it gave', async () => {
    const { session } = setupWith({}, (t) => {
      t.update(compactionStarted())
      t.update(
        toolUpdate('compact-1', {
          status: 'failed',
          _meta: compactionMeta({ trigger: 'manual', error: 'Not enough messages to compact.' }),
        }),
      )
      return 'end_turn'
    })
    expect(textOf(await runTurn(session, [user('1', '/compact')]))).toContain(
      '（压缩上下文失败：Not enough messages to compact.）',
    )
  })

  it('takes the error from the call itself when the facts carry none', async () => {
    const { session } = setupWith({}, (t) => {
      t.update(compactionStarted())
      t.update(
        toolUpdate('compact-1', {
          status: 'failed',
          content: [
            { type: 'content', content: { type: 'text', text: 'Compaction failed: API error' } },
            { type: 'diff', path: '/repo/a', oldText: null, newText: '' },
          ],
        }),
      )
      return 'end_turn'
    })
    expect(textOf(await runTurn(session, [user('1', '/compact')]))).toContain(
      '（压缩上下文失败：Compaction failed: API error）',
    )
  })

  it('leaves the text of a CLI that says it in words, as Codex does, as it is', async () => {
    const { session } = setupWith({}, (t) => {
      t.update(text('*Context compacted.*'))
      return 'end_turn'
    })
    expect(textOf(await runTurn(session, [user('1', '/compact')]))).toBe('*Context compacted.*')
  })

  it('says nothing of a compaction still running, or of a call that is no compaction', async () => {
    const { session } = setupWith({}, (t) => {
      t.update(compactionStarted())
      t.update(toolCall('a', { status: 'completed' }))
      return 'end_turn'
    })
    expect(textOf(await runTurn(session, [user('1', '/compact')]))).toBe('')
  })

  it('keeps a compaction from a turn that was stopped out of the next one', async () => {
    const stopped = gate()
    const { fake, session } = setupWith(
      {},
      async (t): Promise<StopReason> => {
        t.update(compactionStarted())
        t.update(toolUpdate('compact-1', { status: 'completed', _meta: compactionMeta({ trigger: 'manual' }) }))
        await stopped.wait
        return 'cancelled'
      },
      (t) => {
        t.update(text('next'))
        return 'end_turn'
      },
    )
    // The harness reads the first step, then the user stops the turn and it reads no more.
    await collect(session.stream({ messages: [user('1', '/compact')] }))
    session.abandonTurn()
    expect(fake.cancelled).toEqual(['acp-1'])
    stopped.open()
    await tick()
    const next = await runTurn(session, [user('1', '/compact'), user('2', 'go on')])
    expect(textOf(next)).toBe('next')
  })

  it('ignores a compaction outside a turn, and one of a subagent', async () => {
    const { fake, session } = setupWith(
      {},
      (t) => {
        t.update(text('hi'))
        return 'end_turn'
      },
      (t) => {
        t.update(compactionStarted('sub-compact'))
        t.update(
          toolUpdate('sub-compact', { status: 'completed', _meta: compactionMeta({ trigger: 'auto' }) }),
          'sub-1',
        )
        t.update(text('done'))
        return 'end_turn'
      },
    )
    await runTurn(session, [user('1', 'hi')])
    fake.update(compactionStarted('idle'))
    fake.update(toolUpdate('idle', { status: 'completed', _meta: compactionMeta({ trigger: 'auto' }) }))
    const next = await runTurn(session, [user('1', 'hi'), user('2', 'go')])
    expect(textOf(next)).not.toContain('压缩')
  })

  /**
   * A turn that reports one finished call, then waits for `more`. The harness hands over a
   * message sent meanwhile at the step after that call, the only point it does so.
   */
  function callThenWait(prompt: string, call: SessionUpdate, finished: SessionUpdate) {
    const more = gate()
    const { fake, session } = setupWith(
      {},
      async (t): Promise<StopReason> => {
        t.update(call)
        t.update(finished)
        await more.wait
        return 'end_turn'
      },
      (t) => {
        t.update(text('after it'))
        return 'end_turn'
      },
    )
    fake.steering = true
    const messages = [user('1', prompt)]
    const secondStep = async (): Promise<StreamChunk[]> => {
      const first = await collect(session.stream({ messages }))
      await session.waitForTool(toolCallOf(first).id, never)
      return collect(session.stream({ messages: [...messages, toolResult(), user('2', 'more')] }))
    }
    return { fake, more, secondStep }
  }

  it('runs /compact alone: a message sent meanwhile waits for it instead of being steered in', async () => {
    const { fake, more, secondStep } = callThenWait(
      '/compact keep the API notes',
      compactionStarted(),
      toolUpdate('compact-1', { status: 'completed', _meta: compactionMeta({ trigger: 'manual' }) }),
    )
    const second = secondStep()
    await tick()
    await tick()
    expect(fake.steered).toEqual([])
    more.open()
    expect(textOf(await second)).toContain('after it')
    expect(fake.prompts).toEqual([
      [{ type: 'text', text: '/compact keep the API notes' }],
      [{ type: 'text', text: 'more' }],
    ])
  })

  it('still steers into a turn whose message only starts like the command', async () => {
    const { fake, more, secondStep } = callThenWait(
      '/compactness of the code',
      toolCall('a', { status: 'in_progress' }),
      toolUpdate('a', { status: 'completed' }),
    )
    fake.steerScript = () => {
      setImmediate(more.open)
      return 'injected'
    }
    await secondStep()
    expect(fake.steered).toEqual([[{ type: 'text', text: 'more' }]])
  })
})

describe('CliSession knowing whether the CLI offers /compact', () => {
  async function listing(...updates: [SessionUpdate, string?][]) {
    const script: PromptScript = (t) => {
      for (const [update, sessionId] of updates) t.update(update, sessionId)
      return 'end_turn'
    }
    const { fake, session } = setupWith({}, script)
    await runTurn(session, [user('1', 'hi')])
    return { fake, session }
  }

  it('does not know before the CLI lists its commands', async () => {
    const { session } = await listing()
    expect(session.offersCompact).toBeUndefined()
  })

  it('follows the list the CLI gives, and a later one', async () => {
    const { fake, session } = await listing([commands('init', 'compact')])
    expect(session.offersCompact).toBe(true)
    fake.update(commands('init'))
    expect(session.offersCompact).toBe(false)
  })

  it('ignores the list of a subagent session', async () => {
    const { fake, session } = await listing([commands('compact')])
    fake.update(commands('init'), 'sub-1')
    expect(session.offersCompact).toBe(true)
  })
})
