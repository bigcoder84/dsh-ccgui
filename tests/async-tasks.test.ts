import { describe, expect, it } from 'vitest'
import { readAsyncTaskUpdate, readStopAnswer } from '../src/async-tasks.ts'

describe('asyncTasks extension', () => {
  // Shapes as the Claude adapter sent them in a recorded run.
  it('reads a backgrounded command, its progress and its end', () => {
    expect(
      readAsyncTaskUpdate({
        sessionUpdate: 'async_task_spawned',
        asyncTaskId: 'bmfpmqv38',
        name: 'Run simulated build in background',
        taskType: 'shell',
        description: 'Run simulated build in background',
        showInTranscript: false,
        canStop: true,
        toolCallId: 'toolu_01',
      }),
    ).toEqual({
      kind: 'spawned',
      id: 'bmfpmqv38',
      name: 'Run simulated build in background',
      taskType: 'shell',
      description: 'Run simulated build in background',
      canStop: true,
      toolCallId: 'toolu_01',
    })
    expect(
      readAsyncTaskUpdate({ sessionUpdate: 'async_task_progress', asyncTaskId: 'b1', outputFilePath: '/tmp/x' }),
    ).toEqual({ kind: 'progress', id: 'b1' })
    expect(
      readAsyncTaskUpdate({ sessionUpdate: 'async_task_state_update', asyncTaskId: 'b1', state: 'completed' }),
    ).toEqual({ kind: 'state', id: 'b1', state: 'completed' })
    expect(
      readAsyncTaskUpdate({
        sessionUpdate: 'async_task_state_update',
        asyncTaskId: 'b1',
        state: 'failed',
        summary: 'exit 1',
      }),
    ).toEqual({ kind: 'state', id: 'b1', state: 'failed', summary: 'exit 1' })
  })

  it('reads a turn the CLI started on its own', () => {
    expect(
      readAsyncTaskUpdate({
        sessionUpdate: 'async_task_spawned',
        asyncTaskId: 'autonomous-turn-1',
        name: 'Claude is working',
        taskType: 'turn',
        description: 'Background command "build" completed (exit code 0)',
        showInTranscript: false,
        canStop: true,
      }),
    ).toMatchObject({
      kind: 'spawned',
      taskType: 'turn',
      description: 'Background command "build" completed (exit code 0)',
    })
  })

  it('fills in what a sparse spawn leaves out', () => {
    expect(readAsyncTaskUpdate({ sessionUpdate: 'async_task_spawned', asyncTaskId: 'a', canStop: false })).toEqual({
      kind: 'spawned',
      id: 'a',
      name: 'task',
      taskType: 'task',
      canStop: false,
    })
    expect(
      readAsyncTaskUpdate({ sessionUpdate: 'async_task_spawned', asyncTaskId: 'a', description: 'watch logs' }),
    ).toMatchObject({ name: 'watch logs', canStop: true })
  })

  it('reads a state it does not know as still running', () => {
    expect(
      readAsyncTaskUpdate({ sessionUpdate: 'async_task_state_update', asyncTaskId: 'a', state: 'paused' }),
    ).toEqual({ kind: 'state', id: 'a', state: 'running' })
  })

  it('ignores anything else', () => {
    expect(readAsyncTaskUpdate({ sessionUpdate: 'agent_message_chunk', asyncTaskId: 'a' })).toBeUndefined()
    expect(readAsyncTaskUpdate({ sessionUpdate: 'async_task_spawned' })).toBeUndefined()
    expect(readAsyncTaskUpdate({ sessionUpdate: 'async_task_spawned', asyncTaskId: ' ' })).toBeUndefined()
    expect(readAsyncTaskUpdate(null)).toBeUndefined()
    expect(readAsyncTaskUpdate('async_task_spawned')).toBeUndefined()
  })

  it('takes only an explicit stop as stopped', () => {
    expect(readStopAnswer({ stopped: true })).toBe(true)
    expect(readStopAnswer({ stopped: false })).toBe(false)
    expect(readStopAnswer({ stopped: 'yes' })).toBe(false)
    expect(readStopAnswer(null)).toBe(false)
  })
})
