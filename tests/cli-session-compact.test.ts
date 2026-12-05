import { describe, expect, it } from 'vitest'
import type { SessionUpdate, StopReason } from '@agentclientprotocol/sdk'
import type { PromptScript } from './fixtures/fake-transport.ts'
import { collect, gate, setupWith, text, textOf, toolCall, toolUpdate, user } from './fixtures/cli-session-helpers.ts'

const NOT_ABORTED = new AbortController().signal

const commands = (...names: string[]): SessionUpdate => ({
  sessionUpdate: 'available_commands_update',
  availableCommands: names.map((name) => ({ name, description: name })),
})

/** The compaction facts claude-agent-acp puts on its "Compact conversation" call for an AIR client. */
const compactionMeta = (facts: object) => ({
  jetbrains: { air: { version: 1, contextCompaction: { version: 1, ...facts } } },
})

const compactionStarted = (): SessionUpdate =>
  toolCall('compact-1', {
    title: 'Compact conversation',
    kind: 'think',
    status: 'in_progress',
    _meta: compactionMeta({}),
  })

/** A session whose CLI has started and listed `offered` as its commands. */
async function startedWith(offered: readonly string[], scripts: readonly PromptScript[], steering = false) {
  const listing: PromptScript = (t) => {
    t.update(commands(...offered))
    return 'end_turn'
  }
  const harness = setupWith({}, listing, ...scripts)
  harness.fake.steering = steering
  await collect(harness.session.stream({ messages: [user('1', 'hi')] }))
  return harness
}

const started = (...scripts: PromptScript[]) => startedWith(['init', 'compact'], scripts)

describe('CliSession compaction', () => {
  it('sends /compact as a turn of its own and reads the facts Claude Code reports', async () => {
    const { fake, session } = await started((t) => {
      t.update(compactionStarted())
      t.update(
        toolUpdate('compact-1', {
          status: 'completed',
          _meta: compactionMeta({ trigger: 'manual', preTokens: 142_000, postTokens: 19_000, durationMs: 38_000 }),
        }),
      )
      return 'end_turn'
    })
    const outcome = await session.compact('', NOT_ABORTED)
    expect(outcome).toEqual({
      kind: 'compacted',
      facts: { preTokens: 142_000, postTokens: 19_000, durationMs: 38_000 },
    })
    expect(fake.prompts.at(-1)).toEqual([{ type: 'text', text: '/compact' }])
  })

  it('passes what follows the command on to the CLI unchanged', async () => {
    const { fake, session } = await started(() => 'end_turn')
    await session.compact('keep the API notes', NOT_ABORTED)
    expect(fake.prompts.at(-1)).toEqual([{ type: 'text', text: '/compact keep the API notes' }])
  })

  it('counts a CLI that only says so in text, as Codex does, as compacted', async () => {
    const { session } = await started((t) => {
      t.update(text("*Context compacted to fit the model's context window.*\n\n"))
      return 'end_turn'
    })
    expect(await session.compact('', NOT_ABORTED)).toEqual({ kind: 'compacted', facts: {} })
  })

  it('keeps the compaction turn out of the next harness turn', async () => {
    const { session } = await started(
      (t) => {
        t.update(compactionStarted())
        t.update(text('Compacted.'))
        return 'end_turn'
      },
      (t) => {
        t.update(text('next answer'))
        return 'end_turn'
      },
    )
    await session.compact('', NOT_ABORTED)
    const next = await collect(session.stream({ messages: [user('1', 'hi'), user('2', 'go on')] }))
    expect(textOf(next)).toBe('next answer')
    expect(next.some((chunk) => chunk.type === 'block-end' && chunk.block.type === 'tool-call')).toBe(false)
  })

  it('reports the error of a compaction the CLI says failed', async () => {
    const { session } = await started((t) => {
      t.update(compactionStarted())
      t.update(
        toolUpdate('compact-1', {
          status: 'failed',
          content: [{ type: 'content', content: { type: 'text', text: 'Compaction failed: Not enough messages' } }],
          _meta: compactionMeta({ trigger: 'manual', error: 'Not enough messages to compact.' }),
        }),
      )
      return 'end_turn'
    })
    expect(await session.compact('', NOT_ABORTED)).toEqual({
      kind: 'failed',
      reason: 'Not enough messages to compact.',
    })
  })

  it('takes the error from the call itself when the facts carry none', async () => {
    const { session } = await started((t) => {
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
    expect(await session.compact('', NOT_ABORTED)).toEqual({ kind: 'failed', reason: 'Compaction failed: API error' })
  })

  it('falls back to the stop reason for a failure reported with no words at all', async () => {
    const { session } = await started((t) => {
      t.update(compactionStarted())
      t.update(toolUpdate('compact-1', { status: 'failed' }))
      return 'end_turn'
    })
    expect(await session.compact('', NOT_ABORTED)).toEqual({ kind: 'failed', reason: 'end_turn' })
  })

  it('falls back to what the CLI said when a turn ends some other way', async () => {
    const { session } = await started((t): StopReason => {
      t.update(text('Usage: /compact (no arguments)'))
      return 'refusal'
    })
    expect(await session.compact('now', NOT_ABORTED)).toEqual({
      kind: 'failed',
      reason: 'Usage: /compact (no arguments)',
    })
  })

  it('names the stop reason when the CLI says nothing', async () => {
    const { session } = await started(() => 'max_turn_requests')
    expect(await session.compact('', NOT_ABORTED)).toEqual({ kind: 'failed', reason: 'max_turn_requests' })
  })

  it('does nothing before the CLI has started', async () => {
    const { fake, session } = setupWith({})
    expect(await session.compact('', NOT_ABORTED)).toEqual({ kind: 'not-started' })
    expect(fake.prompts).toEqual([])
  })

  it('refuses a CLI that does not offer /compact, rather than sending the text to its model', async () => {
    const { fake, session } = await startedWith(['init'], [])
    expect(await session.compact('', NOT_ABORTED)).toEqual({ kind: 'unsupported' })
    expect(fake.prompts).toHaveLength(1)
  })

  it('refuses a CLI that never listed its commands', async () => {
    const { fake, session } = setupWith({}, () => 'end_turn')
    await collect(session.stream({ messages: [user('1', 'hi')] }))
    expect(await session.compact('', NOT_ABORTED)).toEqual({ kind: 'unsupported' })
    expect(fake.prompts).toHaveLength(1)
  })

  it('follows a later list of commands', async () => {
    const { fake, session } = await startedWith(['compact'], [() => 'end_turn'])
    fake.update(commands('init'))
    expect(await session.compact('', NOT_ABORTED)).toEqual({ kind: 'unsupported' })
  })

  it('ignores a list of commands from a subagent session', async () => {
    const { fake, session } = await started(() => 'end_turn')
    fake.update(commands('init'), 'sub-1')
    expect(await session.compact('', NOT_ABORTED)).toEqual({ kind: 'compacted', facts: {} })
  })

  it('refuses while a turn is running', async () => {
    const release = gate()
    const { fake, session } = await started(async (): Promise<StopReason> => {
      await release.wait
      return 'end_turn'
    })
    const turn = collect(session.stream({ messages: [user('1', 'hi'), user('2', 'work')] }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(await session.compact('', NOT_ABORTED)).toEqual({ kind: 'busy' })
    release.open()
    await turn
    expect(fake.prompts).toHaveLength(2)
  })

  it('cancels the CLI turn when the command is cancelled', async () => {
    const cancelled = gate()
    const { fake, session } = await started(async (): Promise<StopReason> => {
      await cancelled.wait
      return 'cancelled'
    })
    const controller = new AbortController()
    const outcome = session.compact('', controller.signal)
    await new Promise((resolve) => setTimeout(resolve, 0))
    controller.abort()
    expect(fake.cancelled).toEqual(['acp-1'])
    cancelled.open()
    expect(await outcome).toEqual({ kind: 'cancelled' })
  })

  it('sends nothing for a command cancelled before it started', async () => {
    const { fake, session } = await started()
    const controller = new AbortController()
    controller.abort()
    expect(await session.compact('', controller.signal)).toEqual({ kind: 'cancelled' })
    expect(fake.prompts).toHaveLength(1)
  })

  it('reports a CLI that exits during the compaction', async () => {
    const exited = gate()
    const { fake, session } = await started(async (): Promise<StopReason> => {
      await exited.wait
      return 'end_turn'
    })
    const outcome = session.compact('', NOT_ABORTED)
    await new Promise((resolve) => setTimeout(resolve, 0))
    fake.close(new Error('killed'))
    const result = await outcome
    expect(result.kind).toBe('failed')
    expect(result.kind === 'failed' ? result.reason : '').toContain('killed')
  })

  it('reports a dead session without sending anything', async () => {
    const { fake, session } = await started()
    fake.close(new Error('gone'))
    const result = await session.compact('', NOT_ABORTED)
    expect(result.kind).toBe('failed')
    expect(fake.prompts).toHaveLength(1)
  })

  it('queues a message sent during the compaction instead of steering it into the compaction', async () => {
    const release = gate()
    const held: PromptScript = async (): Promise<StopReason> => {
      await release.wait
      return 'end_turn'
    }
    const after: PromptScript = (t) => {
      t.update(text('after compaction'))
      return 'end_turn'
    }
    const { fake, session } = await startedWith(['compact'], [held, after], true)
    const compaction = session.compact('', NOT_ABORTED)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const next = collect(session.stream({ messages: [user('1', 'hi'), user('2', 'more')] }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fake.steered).toEqual([])
    release.open()
    await compaction
    expect(textOf(await next)).toBe('after compaction')
    expect(fake.prompts.at(-1)).toEqual([{ type: 'text', text: 'more' }])
  })
})

describe('CliSession compaction in the task bar', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('shows a running compaction, so the wait does not look like a hang, and stops it on request', async () => {
    const cancelled = gate()
    const { fake, session } = await started(async (): Promise<StopReason> => {
      await cancelled.wait
      return 'cancelled'
    })
    const outcome = session.compact('', NOT_ABORTED)
    await tick()
    const [task] = session.backgroundTasks
    expect(task).toMatchObject({
      name: '压缩上下文',
      taskType: 'compaction',
      state: 'running',
      canStop: true,
      startedAt: expect.any(Number) as number,
    })
    expect(task?.description).toContain('OpenCode')
    expect(session.runningBackgroundCount).toBe(1)
    expect(await session.stopBackgroundTask(task?.id ?? '')).toBe(true)
    expect(fake.cancelled).toEqual(['acp-1'])
    cancelled.open()
    expect(await outcome).toEqual({ kind: 'cancelled' })
    expect(session.backgroundTasks).toMatchObject([{ state: 'stopped', endedAt: expect.any(Number) as number }])
    expect(session.runningBackgroundCount).toBe(0)
    expect(await session.stopBackgroundTask(task?.id ?? '')).toBe(false)
  })

  it('names what the user asked for in the description', async () => {
    const release = gate()
    const { session } = await started(async (): Promise<StopReason> => {
      await release.wait
      return 'end_turn'
    })
    const outcome = session.compact('keep the API notes', NOT_ABORTED)
    await tick()
    expect(session.backgroundTasks[0]?.description).toContain('keep the API notes')
    release.open()
    await outcome
  })

  it('leaves a finished compaction in the bar as completed', async () => {
    const { session } = await started(() => 'end_turn')
    await session.compact('', NOT_ABORTED)
    expect(session.backgroundTasks).toMatchObject([{ taskType: 'compaction', state: 'completed' }])
    expect(session.runningBackgroundCount).toBe(0)
  })

  it('keeps the reason of a failed compaction', async () => {
    const { session } = await started((t): StopReason => {
      t.update(text('Usage: /compact (no arguments)'))
      return 'refusal'
    })
    await session.compact('now', NOT_ABORTED)
    expect(session.backgroundTasks).toMatchObject([{ state: 'failed', summary: 'Usage: /compact (no arguments)' }])
  })

  it('shows only the latest compaction', async () => {
    const { session } = await started(
      () => 'end_turn',
      () => 'end_turn',
    )
    await session.compact('', NOT_ABORTED)
    await session.compact('', NOT_ABORTED)
    expect(session.backgroundTasks).toHaveLength(1)
  })

  it('adds nothing for a compaction that never reached the CLI', async () => {
    const { session } = await startedWith(['init'], [])
    await session.compact('', NOT_ABORTED)
    expect(session.backgroundTasks).toEqual([])
  })

  it('still hands a stop for any other task to the CLI', async () => {
    const { fake, session } = await started()
    expect(await session.stopBackgroundTask('task-1')).toBe(false)
    expect(fake.stoppedTasks).toEqual([])
  })
})
