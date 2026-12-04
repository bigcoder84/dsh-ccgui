import { describe, expect, it } from 'vitest'
import {
  currentStep,
  ENDED_VISIBLE_MS,
  formatElapsed,
  headline,
  statusText,
  visibleTasks,
} from '../../../src/client/background/task-view.ts'
import type { TaskView } from '../../../src/client/background/task-view.ts'

const task = (fields: Partial<TaskView> & Pick<TaskView, 'id'>): TaskView => ({
  name: fields.id,
  taskType: 'shell',
  state: 'running',
  canStop: true,
  startedAt: 0,
  ...fields,
})

describe('task view', () => {
  it('shows running tasks first, then those that just ended, and leaves out the CLI’s own turns', () => {
    const now = 100_000
    const tasks = [
      task({ id: 'old', state: 'completed', endedAt: now - ENDED_VISIBLE_MS }),
      task({ id: 'done', state: 'failed', endedAt: now - 1000 }),
      task({ id: 'turn', taskType: 'turn' }),
      task({ id: 'build' }),
    ]
    expect(visibleTasks(tasks, now).map((shown) => shown.id)).toEqual(['build', 'done'])
  })

  it.each([
    [0, '0s'],
    [45_900, '45s'],
    [65_000, '1m 05s'],
    [3_599_000, '59m 59s'],
    [3_720_000, '1h 02m'],
    [-5, '0s'],
  ])('writes %d ms as %s', (ms, text) => {
    expect(formatElapsed(ms)).toBe(text)
  })

  it('words each state with its time, or a failure with its reason', () => {
    expect(statusText(task({ id: 'a', startedAt: 1000 }), 81_000)).toBe('运行中 · 1m 20s')
    expect(statusText(task({ id: 'a', state: 'completed', endedAt: 36_000 }), 99_000)).toBe('已完成 · 36s')
    expect(statusText(task({ id: 'a', state: 'stopped', endedAt: 2000 }), 99_000)).toBe('已停止 · 2s')
    expect(statusText(task({ id: 'a', state: 'failed', endedAt: 2000, summary: 'exit 1' }), 0)).toBe('失败 · exit 1')
    expect(statusText(task({ id: 'a', state: 'failed', endedAt: 2000 }), 0)).toBe('失败 · 2s')
  })

  it('heads the bar with what runs and what ended', () => {
    expect(headline([task({ id: 'a' }), task({ id: 'b' }), task({ id: 'c', state: 'completed' })])).toBe(
      '后台任务 · 2 个运行中 · 1 个已结束',
    )
    expect(headline([task({ id: 'c', state: 'failed' })])).toBe('后台任务 · 1 个已结束')
    expect(headline([task({ id: 'a' })])).toBe('后台任务 · 1 个运行中')
  })

  it('words a subagent with how far it got, even when it failed', () => {
    const subagent = task({ id: 's', taskType: 'subagent', summary: '3 步', startedAt: 1000 })
    expect(statusText(subagent, 21_000)).toBe('运行中 · 3 步 · 20s')
    expect(statusText({ ...subagent, state: 'failed', endedAt: 6000 }, 99_000)).toBe('失败 · 3 步 · 5s')
    expect(statusText(task({ id: 's', taskType: 'subagent', startedAt: 1000 }), 21_000)).toBe('运行中 · 20s')
  })

  it('shows the step a running subagent is on, and nothing for other work', () => {
    const subagent = task({ id: 's', taskType: 'subagent', description: 'npm test' })
    expect(currentStep(subagent)).toBe('npm test')
    expect(currentStep({ ...subagent, state: 'completed' })).toBeUndefined()
    expect(currentStep(task({ id: 'b', description: 'npm run build' }))).toBeUndefined()
  })

  it('heads the bar with what it shows', () => {
    const subagent = task({ id: 's', taskType: 'subagent' })
    expect(headline([subagent])).toBe('子代理 · 1 个运行中')
    expect(headline([subagent, task({ id: 'b' })])).toBe('后台任务与子代理 · 2 个运行中')
  })
})
