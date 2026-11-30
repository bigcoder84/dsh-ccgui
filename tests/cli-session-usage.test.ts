import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import {
  collect,
  gate,
  never,
  setup,
  text,
  toolCall,
  toolCallOf,
  toolResult,
  toolUpdate,
  user,
} from './fixtures/cli-session-helpers.ts'

const usageOf = (chunks: readonly StreamChunk[]) => chunks.filter((chunk) => chunk.type === 'usage')

// ACP reports one cumulative usage per CLI turn, while the harness reads each step's usage
// as one model request; forwarding it inflated speed and context figures (issue #4).
describe('CliSession token usage', () => {
  it('does not forward the usage a CLI reports with its turn', async () => {
    const { session } = setup((t) => {
      t.update(text('ok'))
      return {
        stopReason: 'end_turn',
        usage: { totalTokens: 130, inputTokens: 10, outputTokens: 20, cachedReadTokens: 100 },
      }
    })
    const chunks = await collect(session.stream({ messages: [user('1', 'hi')] }))
    expect(usageOf(chunks)).toEqual([])
    expect(chunks.at(-1)).toEqual(expect.objectContaining({ type: 'finish' }))
  })

  it('does not forward usage after a tool call step either', async () => {
    const released = gate()
    const { session } = setup(async (t) => {
      t.update(toolCall('a', { status: 'in_progress' }))
      await released.wait
      t.update(toolUpdate('a', { status: 'completed' }))
      return { stopReason: 'end_turn', usage: { totalTokens: 3, inputTokens: 1, outputTokens: 2 } }
    })
    const messages = [user('1', 'go')]
    const first = await collect(session.stream({ messages }))
    released.open()
    await session.waitForTool(toolCallOf(first).id, never)
    const second = await collect(session.stream({ messages: [...messages, toolResult()] }))
    expect(usageOf([...first, ...second])).toEqual([])
    expect(second.at(-1)).toEqual(expect.objectContaining({ type: 'finish' }))
  })
})

// ACP's usage_update says how full the context is; the composer shows it on its own meter.
describe('CliSession context usage', () => {
  it('keeps the latest context the CLI reports, in a turn or out of one', async () => {
    const { fake, session } = setup((t) => {
      t.update({ sessionUpdate: 'usage_update', used: 40_000, size: 200_000 })
      t.update(text('ok'))
      return 'end_turn'
    })
    expect(session.contextUsage).toBeUndefined()
    await collect(session.stream({ messages: [user('1', 'hi')] }))
    expect(session.contextUsage).toEqual({ used: 40_000, size: 200_000 })
    fake.update({ sessionUpdate: 'usage_update', used: 52_000, size: 200_000 })
    expect(session.contextUsage).toEqual({ used: 52_000, size: 200_000 })
  })

  it('keeps the last good report over one it cannot show', async () => {
    const { fake, session } = setup((t) => {
      t.update({ sessionUpdate: 'usage_update', used: 40_000, size: 200_000 })
      return 'end_turn'
    })
    await collect(session.stream({ messages: [user('1', 'hi')] }))
    fake.update({ sessionUpdate: 'usage_update', used: 1, size: 0 })
    expect(session.contextUsage).toEqual({ used: 40_000, size: 200_000 })
  })
})

// The composer's token meter sums what each turn reports, kept apart from the harness's own.
describe('CliSession spent tokens', () => {
  it('sums the usage of every turn, cache counters included', async () => {
    const turn = () => ({
      stopReason: 'end_turn' as const,
      usage: { totalTokens: 135, inputTokens: 10, outputTokens: 20, cachedReadTokens: 100, cachedWriteTokens: 5 },
    })
    const { session } = setup(turn, turn)
    expect(session.tokenUsage).toBeUndefined()
    await collect(session.stream({ messages: [user('1', 'hi')] }))
    await collect(session.stream({ messages: [user('1', 'hi'), user('2', 'again')] }))
    expect(session.tokenUsage).toEqual({ input: 20, cachedRead: 200, cachedWrite: 10, output: 40 })
  })

  it('leaves the sum alone for a turn that reports no usage', async () => {
    const { session } = setup(() => ({ stopReason: 'end_turn', usage: null }))
    await collect(session.stream({ messages: [user('1', 'hi')] }))
    expect(session.tokenUsage).toBeUndefined()
  })
})
