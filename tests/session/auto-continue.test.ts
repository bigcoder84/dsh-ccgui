import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutoContinue, CONTINUE_GRACE_MS, MAX_AUTO_CONTINUES } from '../../src/session/auto-continue.ts'
import type { AutoContinueHooks, EndedTask } from '../../src/session/auto-continue.ts'

const BUILD: EndedTask = { id: 'b1', name: 'npm run build', state: 'completed', exitCode: 0, output: 'BUILD_OK\n' }

function setup(fields: Partial<AutoContinueHooks> = {}, tasks: readonly EndedTask[] = [BUILD]) {
  const start = vi.fn<AutoContinueHooks['start']>(() => true)
  const steer = vi.fn<AutoContinueHooks['steer']>(() => Promise.resolve(true))
  const hooks: AutoContinueHooks = {
    label: 'Codex CLI',
    enabled: () => true,
    busy: () => false,
    readTask: (id) => tasks.find((task) => task.id === id),
    start,
    steer,
    ...fields,
  }
  return { auto: new AutoContinue(hooks), start, steer }
}

const prompts = (start: ReturnType<typeof setup>['start']) => start.mock.calls.map(([prompt]) => prompt)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('AutoContinue', () => {
  it('tells the CLI a task ended once the grace period passes with no turn of its own', () => {
    const { auto, start } = setup()
    auto.taskEnded('b1')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS - 1)
    expect(start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(start).toHaveBeenCalledTimes(1)
    const [prompt, reason] = start.mock.calls[0] ?? []
    expect(prompt).toContain('`npm run build`：已完成（退出码 0）')
    expect(prompt).toContain('BUILD_OK')
    expect(prompt).toContain('请根据结果继续之前的任务')
    expect(reason).toBe('后台任务「npm run build」已完成，已通知 Codex CLI 继续')
  })

  it('leaves it to a CLI that goes back to work by itself', () => {
    const { auto, start } = setup()
    auto.taskEnded('b1')
    auto.cliTurnStarted()
    vi.advanceTimersByTime(CONTINUE_GRACE_MS * 2)
    expect(start).not.toHaveBeenCalled()
  })

  it('tells of tasks ending together in one turn', () => {
    const test: EndedTask = { id: 't1', name: 'npm test', state: 'failed', exitCode: 1, output: 'FAIL a.test.ts' }
    const { auto, start } = setup({}, [BUILD, test])
    auto.taskEnded('b1')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS / 2)
    auto.taskEnded('t1')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    expect(start).toHaveBeenCalledTimes(1)
    const [prompt, reason] = start.mock.calls[0] ?? []
    expect(prompt).toContain('`npm test`：失败（退出码 1）')
    expect(reason).toBe('2 个后台任务已结束，已通知 Codex CLI 继续')
  })

  it('says so when a task wrote nothing, and keeps only the end of a long output', () => {
    const quiet: EndedTask = { id: 'q', name: 'sleep 5', state: 'completed', exitCode: null }
    const loud: EndedTask = { id: 'l', name: 'yes', state: 'completed', output: `${'x'.repeat(5000)}\r\nEND\r\n` }
    const { auto, start } = setup({}, [quiet, loud])
    auto.taskEnded('q')
    auto.taskEnded('l')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    const [prompt = ''] = prompts(start)
    expect(prompt).toContain('`sleep 5`：已完成')
    expect(prompt).not.toContain('退出码 null')
    expect(prompt).toContain('（没有输出）')
    expect(prompt).toContain('…\nxx')
    expect(prompt).not.toContain('\r')
    expect(prompt.length).toBeLessThan(3000)
  })

  it('puts the news into a turn already running instead of starting another', async () => {
    const { auto, start, steer } = setup({ busy: () => true })
    auto.taskEnded('b1')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    await Promise.resolve()
    expect(steer).toHaveBeenCalledTimes(1)
    expect(start).not.toHaveBeenCalled()
  })

  it('reports a steer that fails, and drops the news a busy CLI turns away', async () => {
    const onError = vi.fn()
    const failing = setup({ busy: () => true, steer: () => Promise.reject(new Error('gone')), onError })
    failing.auto.taskEnded('b1')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'gone' }))
    })
    const declined = setup({ busy: () => true, steer: () => Promise.resolve(false) })
    declined.auto.taskEnded('b1')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    await Promise.resolve()
    expect(declined.start).not.toHaveBeenCalled()
  })

  it('stops after a few turns in a row, until the user writes again', () => {
    const { auto, start } = setup()
    for (let round = 0; round < MAX_AUTO_CONTINUES + 1; round += 1) {
      auto.taskEnded('b1')
      vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    }
    expect(start).toHaveBeenCalledTimes(MAX_AUTO_CONTINUES)
    auto.userPrompted()
    auto.taskEnded('b1')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    expect(start).toHaveBeenCalledTimes(MAX_AUTO_CONTINUES + 1)
  })

  it('does not count a turn nothing could read', () => {
    const start = vi.fn<AutoContinueHooks['start']>(() => false)
    const { auto } = setup({ start })
    for (let round = 0; round < MAX_AUTO_CONTINUES + 1; round += 1) {
      auto.taskEnded('b1')
      vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    }
    expect(start).toHaveBeenCalledTimes(MAX_AUTO_CONTINUES + 1)
  })

  it('does nothing while switched off, read when the grace period ends', () => {
    let on = false
    const { auto, start } = setup({ enabled: () => on })
    auto.taskEnded('b1')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    expect(start).not.toHaveBeenCalled()
    on = true
    auto.taskEnded('b1')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('skips a task it can no longer read, and anything after it is disposed', () => {
    const { auto, start } = setup()
    auto.taskEnded('ghost')
    vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    expect(start).not.toHaveBeenCalled()
    auto.taskEnded('b1')
    auto.dispose()
    vi.advanceTimersByTime(CONTINUE_GRACE_MS)
    expect(start).not.toHaveBeenCalled()
  })
})
