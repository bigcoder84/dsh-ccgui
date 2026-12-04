import { describe, expect, it } from 'vitest'
import type { AsyncTaskUpdate } from '../../src/async-tasks.ts'
import { BackgroundTasks } from '../../src/session/background-tasks.ts'

const spawned = (id: string, taskType = 'shell', name = `task ${id}`): AsyncTaskUpdate => ({
  kind: 'spawned',
  id,
  name,
  taskType,
  canStop: true,
})
const state = (
  id: string,
  value: 'running' | 'completed' | 'failed' | 'stopped',
  summary?: string,
): AsyncTaskUpdate => ({
  kind: 'state',
  id,
  state: value,
  ...(summary === undefined ? {} : { summary }),
})

function clock(): { now: () => number; advance: (ms: number) => void } {
  let at = 1000
  return {
    now: () => at,
    advance: (ms) => {
      at += ms
    },
  }
}

describe('BackgroundTasks', () => {
  it('follows a command from start to end', () => {
    const time = clock()
    const tasks = new BackgroundTasks(time.now)
    expect(tasks.apply(spawned('b1', 'shell', 'npm run build'))).toBeUndefined()
    time.advance(500)
    expect(tasks.apply({ kind: 'progress', id: 'b1', description: 'building' })).toBeUndefined()
    expect(tasks.apply(state('b1', 'failed', 'exit 1'))).toEqual({ type: 'finished', taskId: 'b1', state: 'failed' })
    expect(tasks.list).toEqual([
      {
        id: 'b1',
        name: 'npm run build',
        taskType: 'shell',
        description: 'building',
        state: 'failed',
        canStop: true,
        startedAt: 1000,
        endedAt: 1500,
        summary: 'exit 1',
      },
    ])
  })

  it('keeps the tool call that started a task, and signals its end only once', () => {
    const tasks = new BackgroundTasks()
    tasks.apply({ kind: 'spawned', id: 'b1', name: 'build', taskType: 'shell', canStop: true, toolCallId: 'exec-1' })
    expect(tasks.list[0]?.toolCallId).toBe('exec-1')
    expect(tasks.apply(state('b1', 'completed'))).toEqual({ type: 'finished', taskId: 'b1', state: 'completed' })
    expect(tasks.apply(state('b1', 'completed'))).toBeUndefined()
  })

  it('signals the turn the CLI starts after a task ends, naming that task', () => {
    const tasks = new BackgroundTasks()
    tasks.apply(spawned('b1', 'shell', 'npm run build'))
    tasks.apply(state('b1', 'completed'))
    expect(tasks.apply(spawned('turn-1', 'turn', 'Claude is working'))).toEqual({
      type: 'started',
      taskId: 'turn-1',
      reason: '后台任务「npm run build」已完成',
    })
    expect(tasks.apply(state('turn-1', 'completed'))).toEqual({ type: 'ended', taskId: 'turn-1', state: 'completed' })
    // Settled once; a repeat says nothing new.
    expect(tasks.apply(state('turn-1', 'completed'))).toBeUndefined()
  })

  it('names a failed or stopped task, and has a reason with no task behind it', () => {
    const tasks = new BackgroundTasks()
    tasks.apply(spawned('b1', 'shell', 'deploy'))
    tasks.apply(state('b1', 'stopped'))
    expect(tasks.apply(spawned('turn-1', 'turn'))).toMatchObject({ reason: '后台任务「deploy」已停止' })
    tasks.apply(state('turn-1', 'completed'))
    // The task that explained one turn does not explain the next.
    expect(tasks.apply(spawned('turn-2', 'turn'))).toMatchObject({ reason: '后台任务有新动态' })
    tasks.apply(spawned('b2', 'monitor', 'tail'))
    tasks.apply(state('b2', 'failed'))
    expect(tasks.apply(spawned('turn-3', 'turn'))).toMatchObject({ reason: '后台任务「tail」失败' })
  })

  it('takes a repeated spawn as the same task', () => {
    const tasks = new BackgroundTasks()
    tasks.apply(spawned('turn-1', 'turn'))
    expect(tasks.apply(spawned('turn-1', 'turn', 'renamed'))).toBeUndefined()
    expect(tasks.list.map((task) => task.name)).toEqual(['renamed'])
  })

  it('ignores updates for tasks it never saw, and a state that is still running', () => {
    const tasks = new BackgroundTasks()
    expect(tasks.apply(state('ghost', 'completed'))).toBeUndefined()
    tasks.apply({ kind: 'progress', id: 'ghost', name: 'x' })
    expect(tasks.list).toEqual([])
    tasks.apply(spawned('b1'))
    expect(tasks.apply(state('b1', 'running'))).toBeUndefined()
    expect(tasks.list[0]).not.toHaveProperty('endedAt')
  })

  it('stops everything still running when the CLI goes away', () => {
    const time = clock()
    const tasks = new BackgroundTasks(time.now)
    tasks.apply(spawned('b1'))
    tasks.apply(spawned('b2'))
    tasks.apply(state('b2', 'completed'))
    time.advance(10)
    tasks.stopAll()
    expect(tasks.list.map(({ id, state: value, endedAt }) => ({ id, value, endedAt }))).toEqual([
      { id: 'b1', value: 'stopped', endedAt: 1010 },
      { id: 'b2', value: 'completed', endedAt: 1000 },
    ])
  })

  it('keeps only the newest finished tasks, and every running one', () => {
    const time = clock()
    const tasks = new BackgroundTasks(time.now)
    tasks.apply(spawned('live'))
    for (let index = 0; index < 25; index += 1) {
      tasks.apply(spawned(`done-${index}`))
      time.advance(1)
      tasks.apply(state(`done-${index}`, 'completed'))
    }
    const ids = tasks.list.map((task) => task.id)
    expect(ids).toHaveLength(21)
    expect(ids[0]).toBe('live')
    expect(ids).not.toContain('done-4')
    expect(ids).toContain('done-5')
  })
})
