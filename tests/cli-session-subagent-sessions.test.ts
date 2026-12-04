import { describe, expect, it, vi } from 'vitest'
import type { PermissionAsk } from '../src/cli-session.ts'
import type { FakeTransport } from './fixtures/fake-transport.ts'
import {
  allow,
  collect,
  finishOf,
  never,
  OPTIONS,
  setup,
  text,
  textOf,
  toolCall,
  toolCallOf,
  toolResult,
  toolUpdate,
  user,
} from './fixtures/cli-session-helpers.ts'

const go = [user('1', 'go')]
const CHILD = 'child-1'

// Recorded from codex-acp 2.12.1 and claude-agent-acp 0.101.0 with `nativeSubagentSessions`:
// the parent hears the start and the end, and the subagent's work comes under its own session.
function spawn(t: FakeTransport, name = 'Run checks'): void {
  t.subagent({ kind: 'spawned', sessionId: CHILD, name, task: 'run the checks' })
}

function childStep(t: FakeTransport, id: string, command: string, fields: object = {}): void {
  t.update(toolCall(id, { title: command, rawInput: { command }, ...fields }), CHILD)
  t.update(toolUpdate(id, { status: 'completed' }), CHILD)
}

const childSays = (t: FakeTransport, words: string): void => {
  t.update(text(words), CHILD)
}

describe('CliSession with a CLI that runs subagents in sessions of their own', () => {
  it('shows the subagent as one card from its start, ending with its steps and last words', async () => {
    const { session } = setup((t) => {
      spawn(t)
      childSays(t, 'Warning: hooks loaded twice')
      childStep(t, 'c1', 'echo SUB_OK')
      childStep(t, 'c2', 'List files', { kind: 'read', rawInput: undefined })
      childSays(t, 'SUB_OK printed; ')
      childSays(t, 'the folder is empty.')
      t.subagent({ kind: 'ended', sessionId: CHILD, failed: false })
      t.update(text('all done'))
      return 'end_turn' as const
    })
    const call = toolCallOf(await collect(session.stream({ messages: go })))
    expect(call.args).toMatchObject({ title: 'Run checks', kind: 'other', input: { task: 'run the checks' } })
    await expect(session.waitForTool(call.id, never)).resolves.toEqual({
      text: '子代理执行了 2 步：\n✓ echo SUB_OK\n✓ List files\n\nSUB_OK printed; the folder is empty.',
      failed: false,
      diffs: [],
    })
    const second = await collect(session.stream({ messages: [...go, toolResult()] }))
    expect(second.some((chunk) => chunk.type === 'block-end' && chunk.block.type === 'tool-call')).toBe(false)
    expect(textOf(second)).toBe('all done')
    expect(finishOf(second)?.reason).toEqual({ kind: 'stop' })
  })

  it('keeps a subagent’s calls on its card even when they name a parent call of their own', async () => {
    const childOf = { _meta: { claudeCode: { parentToolUseId: 'toolu_unseen' } } }
    const { session } = setup((t) => {
      spawn(t)
      childStep(t, 'c1', 'npm test', childOf)
      t.update(
        toolCall('hb', { ...childOf, title: 'SubagentHandback', kind: 'other', rawInput: { message: 'tests pass' } }),
        CHILD,
      )
      t.subagent({ kind: 'ended', sessionId: CHILD, failed: false })
      return 'end_turn' as const
    })
    const call = toolCallOf(await collect(session.stream({ messages: go })))
    await expect(session.waitForTool(call.id, never)).resolves.toMatchObject({
      text: '子代理执行了 1 步：\n✓ npm test\n\n汇报：\ntests pass',
    })
  })

  it('keeps the subagent’s own settings and readings out of the session', async () => {
    const { session } = setup((t) => {
      spawn(t)
      t.update(
        {
          sessionUpdate: 'config_option_update',
          configOptions: [
            {
              id: 'mode',
              name: 'Mode',
              category: 'mode',
              type: 'select',
              currentValue: 'auto',
              options: [{ value: 'auto', name: 'Auto' }],
            },
          ],
        },
        CHILD,
      )
      t.subagent({ kind: 'ended', sessionId: CHILD, failed: false })
      return 'end_turn' as const
    })
    const call = toolCallOf(await collect(session.stream({ messages: go })))
    await session.waitForTool(call.id, never)
    expect(session.modes).toBeUndefined()
  })

  it('asks about a subagent’s blocked call while its card waits, naming the subagent', async () => {
    const ask = vi.fn((request: PermissionAsk, signal: AbortSignal) => allow(request, signal))
    const { fake, session } = setup(async (t) => {
      spawn(t)
      t.update(toolCall('c1', { title: 'rm -rf dist', rawInput: { command: 'rm -rf dist' } }), CHILD)
      await t.askPermission({ sessionId: CHILD, toolCall: { toolCallId: 'c1' }, options: OPTIONS })
      t.update(toolUpdate('c1', { status: 'completed' }), CHILD)
      t.subagent({ kind: 'ended', sessionId: CHILD, failed: false })
      return 'end_turn' as const
    })
    const call = toolCallOf(await collect(session.stream({ messages: go })))
    await session.waitForTool(call.id, ask)
    expect(ask.mock.calls[0]?.[0]).toEqual({ reason: '子代理「Run checks」请求：\n\nrm -rf dist' })
    expect(fake.permissionAnswers).toEqual([{ outcome: { outcome: 'selected', optionId: 'once' } }])
  })

  it('lists the subagent from its start, and fails one that does not complete', async () => {
    const { session } = setup((t) => {
      spawn(t)
      t.subagent({ kind: 'ended', sessionId: CHILD, failed: true })
      return 'end_turn' as const
    })
    const call = toolCallOf(await collect(session.stream({ messages: go })))
    expect(session.backgroundTasks[0]).toMatchObject({ id: `subagent:${CHILD}`, name: '子代理：Run checks' })
    await expect(session.waitForTool(call.id, never)).resolves.toMatchObject({ failed: true })
    expect(session.backgroundTasks[0]?.state).toBe('failed')
  })

  it('ignores a subagent that starts outside a turn, and the end of one it never heard start', async () => {
    const { fake, session } = setup((t) => {
      t.update(text('hi'))
      return 'end_turn' as const
    })
    await collect(session.stream({ messages: go }))
    spawn(fake)
    fake.subagent({ kind: 'ended', sessionId: 'other', failed: false })
    fake.update(toolCall('c1', { title: 'npm test' }), CHILD)
    expect(session.backgroundTasks).toEqual([])
  })

  it('drops what a subagent says or does after its card is gone', async () => {
    const { session, fake } = setup(async (t) => {
      spawn(t)
      childStep(t, 'c1', 'npm test')
      await new Promise(() => undefined)
      return 'end_turn' as const
    })
    const call = toolCallOf(await collect(session.stream({ messages: go })))
    session.abandonTurn()
    childSays(fake, 'late words')
    fake.subagent({ kind: 'ended', sessionId: CHILD, failed: false })
    await expect(session.waitForTool(call.id, never)).rejects.toThrow()
  })
})
