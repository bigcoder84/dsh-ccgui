import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContentBlock } from '@agentclientprotocol/sdk'
import type { RequestMessage } from '@deepseek-ai/dsh-llm'
import type { AsyncTaskUpdate } from '../src/async-tasks.ts'
import { CONTINUE_GRACE_MS } from '../src/session/auto-continue.ts'
import type { FakeTransport } from './fixtures/fake-transport.ts'
import { collect, gate, setupWith, text, textOf, user } from './fixtures/cli-session-helpers.ts'

const spawned = (id: string, taskType = 'shell', toolCallId?: string): AsyncTaskUpdate => ({
  kind: 'spawned',
  id,
  name: 'npm run build',
  taskType,
  canStop: true,
  ...(toolCallId === undefined ? {} : { toolCallId }),
})
const ended = (id: string): AsyncTaskUpdate => ({ kind: 'state', id, state: 'completed' })

const notice = (id: string): RequestMessage =>
  ({
    id,
    role: 'user',
    content: [{ type: 'text', text: 'background' }],
    source: { kind: 'dsh-ccgui', form: 'notice', summary: 'background' },
  }) as unknown as RequestMessage
const assistant = (): RequestMessage =>
  ({ id: `a-${Math.random()}`, role: 'assistant', content: [], source: { kind: 'model' } }) as unknown as RequestMessage

const promptText = (blocks: readonly ContentBlock[] | undefined): string =>
  (blocks ?? []).flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')

/** Like Codex: a build goes to the background and the turn ends. */
function backgroundBuild(t: FakeTransport): 'end_turn' {
  t.asyncTask(spawned('b1', 'shell', 'exec-1'))
  t.update(text('started'))
  return 'end_turn'
}

/** Like Codex once the build ends: its output, its end, then its exit code, all outside a turn. */
function buildEnds(fake: FakeTransport): void {
  fake.update({
    sessionUpdate: 'tool_call_update',
    toolCallId: 'exec-1',
    _meta: { terminal_output_delta: { data: 'BUILD_OK\n', terminal_id: 'exec-1' } },
  })
  fake.asyncTask(ended('b1'))
  fake.update({
    sessionUpdate: 'tool_call_update',
    toolCallId: 'exec-1',
    status: 'completed',
    _meta: { terminal_exit: { exit_code: 0, signal: null, terminal_id: 'exec-1' } },
  })
}

async function afterFirstTurn(
  options: { autoContinue?: () => boolean; woken?: boolean; steering?: boolean } = {},
  ...more: Parameters<typeof setupWith>[1][]
) {
  const onAutonomousTurn = vi.fn(() => options.woken ?? true)
  const { fake, session } = setupWith(
    { onAutonomousTurn, autoContinue: options.autoContinue ?? (() => true) },
    backgroundBuild,
    ...more,
  )
  fake.steering = options.steering ?? false
  await collect(session.stream({ messages: [user('1', 'build, then publish')] }))
  return { fake, session, onAutonomousTurn }
}

const publishes = (t: FakeTransport): 'end_turn' => {
  t.update(text('build ok, publishing'))
  return 'end_turn'
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('CliSession auto-continue', () => {
  it('tells a CLI that stays idle that its task ended, and streams that turn into the harness', async () => {
    const { fake, session, onAutonomousTurn } = await afterFirstTurn({}, publishes)
    buildEnds(fake)
    expect(fake.prompts).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(CONTINUE_GRACE_MS)
    expect(fake.prompts).toHaveLength(2)
    const prompt = promptText(fake.prompts[1])
    expect(prompt).toContain('`npm run build`：已完成（退出码 0）')
    expect(prompt).toContain('BUILD_OK')
    expect(onAutonomousTurn).toHaveBeenCalledWith('后台任务「npm run build」已完成，已通知 OpenCode 继续')
    const chunks = await collect(session.stream({ messages: [user('1', 'go'), assistant(), notice('n1')] }))
    expect(textOf(chunks)).toBe('build ok, publishing')
  })

  it('stays quiet while switched off', async () => {
    const { fake, onAutonomousTurn } = await afterFirstTurn({ autoContinue: () => false })
    buildEnds(fake)
    await vi.advanceTimersByTimeAsync(CONTINUE_GRACE_MS * 2)
    expect(fake.prompts).toHaveLength(1)
    expect(onAutonomousTurn).not.toHaveBeenCalled()
  })

  it('leaves a CLI that goes back to work by itself alone', async () => {
    const { fake, onAutonomousTurn } = await afterFirstTurn()
    buildEnds(fake)
    fake.asyncTask(spawned('turn-1', 'turn'))
    await vi.advanceTimersByTimeAsync(CONTINUE_GRACE_MS * 2)
    expect(fake.prompts).toHaveLength(1)
    expect(onAutonomousTurn).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the harness cannot be woken to read it', async () => {
    const { fake } = await afterFirstTurn({ woken: false })
    buildEnds(fake)
    await vi.advanceTimersByTimeAsync(CONTINUE_GRACE_MS * 2)
    expect(fake.prompts).toHaveLength(1)
  })

  it('keeps a background command ending during a later turn out of that turn', async () => {
    const hold = gate()
    const { fake, session } = await afterFirstTurn({ autoContinue: () => false }, async (t) => {
      await hold.wait
      t.update(text('answer'))
      return 'end_turn' as const
    })
    const reading = collect(session.stream({ messages: [user('1', 'go'), assistant(), user('2', 'next')] }))
    await vi.advanceTimersByTimeAsync(0)
    buildEnds(fake)
    hold.open()
    const chunks = await reading
    expect(textOf(chunks)).toBe('answer')
    expect(chunks.some((chunk) => chunk.type === 'block-end' && chunk.block.type === 'tool-call')).toBe(false)
  })

  it('puts the news into a turn that is running when the task ends', async () => {
    const hold = gate()
    const { fake, session } = await afterFirstTurn({ steering: true }, async (t) => {
      await hold.wait
      t.update(text('done'))
      return 'end_turn' as const
    })
    const reading = collect(session.stream({ messages: [user('1', 'go'), assistant(), user('2', 'anything else?')] }))
    await vi.advanceTimersByTimeAsync(0)
    buildEnds(fake)
    await vi.advanceTimersByTimeAsync(CONTINUE_GRACE_MS)
    expect(fake.steered.map(promptText).join('')).toContain('`npm run build`：已完成（退出码 0）')
    expect(fake.prompts).toHaveLength(2)
    hold.open()
    expect(textOf(await reading)).toBe('done')
  })
})
