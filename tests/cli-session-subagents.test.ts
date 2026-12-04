import { describe, expect, it, vi } from 'vitest'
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
import type { PermissionAsk } from '../src/cli-session.ts'

const go = [user('1', 'go')]

// Recorded from claude-agent-acp 0.101.0: the subagent's call stays pending until it ends,
// and every call the subagent makes names it in `_meta.claudeCode.parentToolUseId`.
const childOf = (parent: string, toolName = 'Bash') => ({
  _meta: { claudeCode: { toolName, parentToolUseId: parent } },
})

function startAgent(t: FakeTransport): void {
  t.update(
    toolCall('agent', {
      _meta: { claudeCode: { toolName: 'Agent' }, jetbrains: { air: { version: 1, subagent: true } } },
      title: 'Task',
      kind: 'think',
    }),
  )
  t.update(toolUpdate('agent', { title: 'Run checks', rawInput: { description: 'Run checks', prompt: 'run them' } }))
}

function runChild(t: FakeTransport, id: string, command: string, status = 'completed'): void {
  t.update(toolCall(id, { ...childOf('agent'), title: command, rawInput: { command } }))
  t.update(toolUpdate(id, { status, content: [{ type: 'content', content: { type: 'text', text: `${id} out` } }] }))
}

function handBack(t: FakeTransport, message: string): void {
  t.update(
    toolCall('handback', {
      ...childOf('agent', 'SubagentHandback'),
      title: 'SubagentHandback',
      kind: 'other',
      rawInput: { message },
    }),
  )
  t.update(toolUpdate('handback', { status: 'completed' }))
}

function finishAgent(t: FakeTransport): void {
  t.update(
    toolUpdate('agent', {
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'This agent’s report was delivered to you.' } }],
    }),
  )
}

describe('CliSession with a CLI that runs subagents', () => {
  it('shows the subagent as one call, with its steps and report as the result', async () => {
    const { session } = setup((t) => {
      startAgent(t)
      runChild(t, 'c1', 'npm test')
      runChild(t, 'c2', 'npm run lint', 'failed')
      handBack(t, 'tests pass, lint fails')
      finishAgent(t)
      t.update(text('summary'))
      return 'end_turn' as const
    })
    const first = await collect(session.stream({ messages: go }))
    const call = toolCallOf(first)
    expect(call.args).toMatchObject({ title: 'Run checks' })
    const outcome = await session.waitForTool(call.id, never)
    expect(outcome.failed).toBe(false)
    expect(outcome.text).toBe('子代理执行了 2 步：\n✓ npm test\n✗ npm run lint\n\n汇报：\ntests pass, lint fails')
    const second = await collect(session.stream({ messages: [...go, toolResult()] }))
    expect(second.some((chunk) => chunk.type === 'block-end' && chunk.block.type === 'tool-call')).toBe(false)
    expect(textOf(second)).toBe('summary')
    expect(finishOf(second)?.reason).toEqual({ kind: 'stop' })
  })

  it('falls back to the call’s own result when the subagent hands nothing back', async () => {
    const { session } = setup((t) => {
      startAgent(t)
      runChild(t, 'c1', 'npm test')
      finishAgent(t)
      return 'end_turn' as const
    })
    const call = toolCallOf(await collect(session.stream({ messages: go })))
    await expect(session.waitForTool(call.id, never)).resolves.toMatchObject({
      text: '子代理执行了 1 步：\n✓ npm test\n\nThis agent’s report was delivered to you.',
    })
  })

  it('asks about a subagent’s blocked call while the subagent’s card waits, naming the subagent', async () => {
    const ask = vi.fn((_request: PermissionAsk, signal: AbortSignal) => allow(_request, signal))
    const { fake, session } = setup(async (t) => {
      startAgent(t)
      t.update(toolCall('c1', { ...childOf('agent'), title: 'rm -rf dist', rawInput: { command: 'rm -rf dist' } }))
      await t.askPermission({ toolCall: { toolCallId: 'c1', title: 'rm -rf dist' }, options: OPTIONS })
      t.update(toolUpdate('c1', { status: 'completed' }))
      finishAgent(t)
      return 'end_turn' as const
    })
    const call = toolCallOf(await collect(session.stream({ messages: go })))
    expect(call.args).toMatchObject({ title: 'Run checks' })
    await session.waitForTool(call.id, ask)
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0]?.[0]).toEqual({ reason: '子代理「Run checks」请求：\n\nrm -rf dist' })
    expect(fake.permissionAnswers).toEqual([{ outcome: { outcome: 'selected', optionId: 'once' } }])
  })

  it('lists the subagent with the task bar’s work while it runs, and as ended after', async () => {
    const { fake, session } = setup(async (t) => {
      startAgent(t)
      runChild(t, 'c1', 'npm test')
      t.update(toolCall('c2', { ...childOf('agent'), title: 'npm run lint', rawInput: { command: 'npm run lint' } }))
      await t.askPermission({ toolCall: { toolCallId: 'c2' }, options: OPTIONS })
      finishAgent(t)
      return 'end_turn' as const
    })
    const call = toolCallOf(await collect(session.stream({ messages: go })))
    expect(session.backgroundTasks).toEqual([
      expect.objectContaining({
        id: 'agent',
        name: '子代理：Run checks',
        taskType: 'subagent',
        state: 'running',
        canStop: false,
        description: 'npm run lint',
        summary: '2 步',
      }),
    ])
    expect(session.runningBackgroundCount).toBe(0)
    await session.waitForTool(call.id, allow)
    expect(fake.permissionAnswers).toHaveLength(1)
    expect(session.backgroundTasks[0]?.state).toBe('completed')
    expect(typeof session.backgroundTasks[0]?.endedAt).toBe('number')
  })

  it('fails a subagent whose turn ends before it does', async () => {
    const { session } = setup((t) => {
      startAgent(t)
      runChild(t, 'c1', 'npm test')
      return 'end_turn' as const
    })
    const call = toolCallOf(await collect(session.stream({ messages: go })))
    await expect(session.waitForTool(call.id, never)).resolves.toMatchObject({ failed: true })
    expect(session.backgroundTasks[0]?.state).toBe('failed')
  })

  it('stops a subagent whose turn the user abandons before its card runs', async () => {
    const { session } = setup(async (t) => {
      startAgent(t)
      runChild(t, 'c1', 'npm test')
      await new Promise(() => undefined)
      return 'end_turn' as const
    })
    await collect(session.stream({ messages: go }))
    session.abandonTurn()
    await vi.waitFor(() => {
      expect(session.backgroundTasks[0]?.state).toBe('stopped')
    })
  })

  // A subagent sent to the background ends its own call at once; its later calls have no card to join.
  it('shows the calls of a subagent whose own call is over as calls of their own', async () => {
    const { session } = setup((t) => {
      startAgent(t)
      finishAgent(t)
      t.update(toolCall('c1', { ...childOf('agent'), title: 'npm test', rawInput: { command: 'npm test' } }))
      t.update(toolUpdate('c1', { status: 'completed' }))
      return 'end_turn' as const
    })
    const first = toolCallOf(await collect(session.stream({ messages: go })))
    await session.waitForTool(first.id, never)
    const second = toolCallOf(await collect(session.stream({ messages: [...go, toolResult()] })))
    expect(second.args).toMatchObject({ title: 'npm test' })
  })
})
