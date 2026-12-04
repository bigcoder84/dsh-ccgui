import { describe, expect, it } from 'vitest'
import { SubagentLog, subagentOutcome, subagentReason } from '../../src/session/subagents.ts'
import type { ToolRecord } from '../../src/tool-record.ts'

const call = (acpId: string, fields: Partial<ToolRecord> = {}): ToolRecord => ({
  acpId,
  callId: `cli-${acpId}`,
  title: acpId,
  kind: 'execute',
  status: 'pending',
  content: [],
  diffs: [],
  locations: [],
  permissionRequested: false,
  ...fields,
})

const parent = call('agent', { title: 'Run checks', kind: 'think' })
const step = (acpId: string, command: string, status: ToolRecord['status'] = 'completed'): ToolRecord =>
  call(acpId, { title: command, rawInput: { command }, status, parentId: 'agent' })
const handback = (message: unknown): ToolRecord =>
  call('hb', {
    title: 'SubagentHandback',
    kind: 'other',
    rawInput: { message },
    status: 'completed',
    parentId: 'agent',
  })

describe('subagent outcome', () => {
  it('lists the steps by state, then the last report', () => {
    const done = { ...parent, status: 'completed' as const }
    const outcome = subagentOutcome(done, [
      step('a', 'npm test'),
      step('b', 'npm run lint', 'failed'),
      step('c', 'sleep 1', 'in_progress'),
      handback('first'),
      handback('last'),
    ])
    expect(outcome).toEqual({
      text: '子代理执行了 3 步：\n✓ npm test\n✗ npm run lint\n… sleep 1\n\n汇报：\nlast',
      failed: false,
      diffs: [],
    })
  })

  it('keeps the call’s own result and failure without steps or a readable report', () => {
    const failed = { ...parent, status: 'failed' as const, rawOutput: 'interrupted' }
    expect(subagentOutcome(failed, [handback(42)])).toEqual({
      text: '子代理执行了 1 步：\n✓ SubagentHandback\n\ninterrupted',
      failed: true,
      diffs: [],
    })
    expect(subagentOutcome(failed, [call('x', { title: 'SubagentHandback', parentId: 'agent' })]).text).toBe(
      '子代理执行了 1 步：\n… SubagentHandback\n\ninterrupted',
    )
  })

  it('names the subagent in a question', () => {
    expect(subagentReason(parent, 'rm -rf dist')).toBe('子代理「Run checks」请求：\n\nrm -rf dist')
  })
})

describe('subagent log', () => {
  const clock = () => {
    let at = 0
    return { now: () => at, set: (value: number) => (at = value) }
  }

  it('starts a subagent at its first step and follows its progress', () => {
    const time = clock()
    const log = new SubagentLog(time.now)
    log.observe(parent, undefined)
    expect(log.list).toEqual([])
    time.set(5)
    log.observe(step('a', 'npm test', 'pending'), parent)
    log.observe(step('a', 'npm test'), parent)
    log.observe(step('b', 'npm run lint', 'pending'), parent)
    log.observe(handback('ok'), parent)
    expect(log.list).toEqual([
      {
        id: 'agent',
        name: '子代理：Run checks',
        taskType: 'subagent',
        state: 'running',
        canStop: false,
        startedAt: 5,
        description: 'npm run lint',
        summary: '2 步',
      },
    ])
    log.observe(step('b', 'npm run lint'), parent)
    expect(log.list[0]?.description).toBe('npm run lint')
  })

  it('ends a subagent with its call, and ignores what comes after', () => {
    const time = clock()
    const log = new SubagentLog(time.now)
    log.observe(step('a', 'npm test'), parent)
    log.observe({ ...parent, title: 'Checks' }, undefined)
    expect(log.list[0]).toMatchObject({ name: '子代理：Checks', state: 'running' })
    time.set(9)
    log.observe({ ...parent, status: 'failed' }, undefined)
    log.observe({ ...parent, status: 'completed' }, undefined)
    log.observe(step('b', 'late'), parent)
    expect(log.list[0]).toMatchObject({ state: 'failed', endedAt: 9, summary: '1 步' })
    log.settleOpen()
    expect(log.list[0]?.state).toBe('failed')
  })

  it('stops the subagents still running when their turn is over', () => {
    const time = clock()
    const log = new SubagentLog(time.now)
    log.observe(step('a', 'npm test'), parent)
    time.set(3)
    log.settleOpen()
    expect(log.list[0]).toMatchObject({ state: 'stopped', endedAt: 3 })
  })

  it('keeps only the latest ended subagents', () => {
    const log = new SubagentLog()
    for (let index = 0; index < 22; index += 1) {
      const agent = call(`agent-${index}`, { title: `n${index}` })
      log.observe({ ...step(`s-${index}`, 'ls'), parentId: agent.acpId }, agent)
      log.observe({ ...agent, status: 'completed' }, undefined)
    }
    expect(log.list).toHaveLength(20)
    expect(log.list[0]?.id).toBe('agent-2')
  })
})
