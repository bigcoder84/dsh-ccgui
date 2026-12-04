// @vitest-environment jsdom
/// <reference lib="dom" />

import { act, cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BackgroundApi } from '../../../src/client/background/background-api.ts'
import type { RunningCounts } from '../../../src/client/background/running-tasks.tsx'
import { CliTaskBar } from '../../../src/client/background/task-bar.tsx'
import { TASK_BAR_CLASSES, TASK_BAR_STYLES } from '../../../src/client/background/task-bar-styles.ts'
import type { TaskView } from '../../../src/client/background/task-view.ts'
import { ENDED_VISIBLE_MS } from '../../../src/client/background/task-view.ts'
import { TASK_POLL_MS } from '../../../src/client/background/use-background-tasks.ts'
import type { DirectoryState } from '../../../src/client/choices.ts'
import { createStore } from '../../fixtures/client-store.ts'

const CLAUDE: DirectoryState = {
  groups: [{ id: 'cli-claude', name: 'Claude Code', models: [{ id: 'default', name: 'Opus' }] }],
  current: { provider: 'cli-claude', model: 'default' },
}
const DEEPSEEK: DirectoryState = {
  groups: [{ id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'chat', name: 'Chat' }] }],
  current: { provider: 'deepseek-official', model: 'chat' },
}

const task = (fields: Partial<TaskView> & Pick<TaskView, 'id'>): TaskView => ({
  name: fields.id,
  taskType: 'shell',
  state: 'running',
  canStop: true,
  startedAt: Date.now() - 80_000,
  ...fields,
})

function bar({
  tasks = [task({ id: 'b1', name: 'npm run build' })],
  state = CLAUDE,
  running = false,
  stop = () => Promise.resolve(true),
}: {
  tasks?: readonly TaskView[]
  state?: DirectoryState
  running?: boolean
  stop?: BackgroundApi['stop']
} = {}) {
  const list = vi.fn<BackgroundApi['list']>(() => Promise.resolve(tasks))
  const stopFn = vi.fn<BackgroundApi['stop']>(stop)
  const session = createStore({ blank: false, running })
  const counts = createStore<RunningCounts>({})
  render(
    <CliTaskBar
      directory={createStore(state)}
      facts={session}
      background={{ list, stop: stopFn }}
      sessionId="s1"
      counts={counts}
    />,
  )
  return { list, stop: stopFn, session, counts }
}

const settle = () =>
  act(async () => {
    await Promise.resolve()
  })

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('CliTaskBar', () => {
  it('lists running work with its time and a stop button', async () => {
    bar()
    const region = await screen.findByRole('region', { name: '后台任务' })
    expect(region.textContent).toContain('后台任务 · 1 个运行中')
    expect(region.textContent).toContain('npm run build')
    expect(region.textContent).toMatch(/运行中 · 1m 2\ds/)
    expect(screen.getByRole('button', { name: '停止 npm run build' })).not.toBeNull()
  })

  it('shows a task that just ended, without a stop button', async () => {
    bar({ tasks: [task({ id: 'b1', state: 'failed', endedAt: Date.now() - 1000, summary: 'exit 1' })] })
    const region = await screen.findByRole('region', { name: '后台任务' })
    expect(region.textContent).toContain('失败 · exit 1')
    expect(screen.queryByRole('button', { name: /^停止/ })).toBeNull()
  })

  it('shows the step a subagent is on, and no stop button for it', async () => {
    bar({
      tasks: [
        task({
          id: 'agent',
          name: '子代理：Run checks',
          taskType: 'subagent',
          canStop: false,
          description: 'npm test',
        }),
      ],
    })
    const region = await screen.findByRole('region', { name: '后台任务' })
    expect(region.textContent).toContain('子代理 · 1 个运行中')
    expect(screen.getByText('npm test').getAttribute('title')).toBe('npm test')
    expect(screen.queryByRole('button', { name: /^停止/ })).toBeNull()
  })

  it('shows nothing with nothing to show', async () => {
    const { list } = bar({
      tasks: [task({ id: 'turn', taskType: 'turn' }), task({ id: 'old', state: 'completed', endedAt: 0 })],
    })
    await vi.waitFor(() => {
      expect(list).toHaveBeenCalledWith('cli-claude')
    })
    await settle()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('shows nothing, and asks nothing, on a session the harness runs', async () => {
    const { list } = bar({ state: DEEPSEEK })
    await settle()
    expect(list).not.toHaveBeenCalled()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('stops a task and asks again', async () => {
    const { stop, list } = bar()
    await userEvent.setup().click(await screen.findByRole('button', { name: '停止 npm run build' }))
    expect(stop).toHaveBeenCalledWith('cli-claude', 'b1')
    await vi.waitFor(() => {
      expect(list).toHaveBeenCalledTimes(2)
    })
  })

  it('says so when the stop fails or the CLI declines it', async () => {
    bar({ stop: () => Promise.reject(new Error('停止后台任务失败：gone')) })
    await userEvent.setup().click(await screen.findByRole('button', { name: '停止 npm run build' }))
    expect(await screen.findByText('停止后台任务失败：gone')).not.toBeNull()
    cleanup()
    bar({ stop: () => Promise.resolve(false) })
    await userEvent.setup().click(await screen.findByRole('button', { name: '停止 npm run build' }))
    expect(await screen.findByText('任务已结束或无法停止')).not.toBeNull()
  })

  it('folds to its heading and back', async () => {
    bar()
    const user = userEvent.setup()
    const head = await screen.findByRole('button', { name: /后台任务/ })
    await user.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('npm run build')).toBeNull()
    await user.click(head)
    expect(screen.getByText('npm run build')).not.toBeNull()
  })

  it('asks while work runs, and stops asking once nothing does', async () => {
    vi.useFakeTimers()
    const { list } = bar()
    // Polling starts once the first answer shows something running.
    await settle()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TASK_POLL_MS * 2)
    })
    expect(list).toHaveBeenCalledTimes(3)
    list.mockResolvedValue([task({ id: 'b1', state: 'completed', endedAt: Date.now() })])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TASK_POLL_MS)
    })
    const asked = list.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TASK_POLL_MS * 3)
    })
    expect(list).toHaveBeenCalledTimes(asked)
    // The ended task leaves on schedule.
    expect(screen.queryByRole('region')).not.toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ENDED_VISIBLE_MS)
    })
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('asks while a turn runs, and once more as it ends', async () => {
    vi.useFakeTimers()
    const { list, session } = bar({ tasks: [], running: true })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TASK_POLL_MS)
    })
    expect(list).toHaveBeenCalledTimes(2)
    session.set({ blank: false, running: false })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TASK_POLL_MS * 3)
    })
    expect(list).toHaveBeenCalledTimes(3)
  })

  // A new session's facts can be missing when the bar mounts; the session list still sees work start.
  it('asks again when the session list sees work start, without the session’s facts', async () => {
    const list = vi.fn<BackgroundApi['list']>(() => Promise.resolve([]))
    const counts = createStore<RunningCounts>({})
    render(
      <CliTaskBar
        directory={createStore(CLAUDE)}
        facts={undefined}
        background={{ list, stop: () => Promise.resolve(true) }}
        sessionId="s1"
        counts={counts}
      />,
    )
    await vi.waitFor(() => {
      expect(list).toHaveBeenCalledTimes(1)
    })
    list.mockResolvedValue([task({ id: 'b1', name: 'npm run build' })])
    counts.set({ other: 1 })
    await settle()
    expect(list).toHaveBeenCalledTimes(1)
    counts.set({ s1: 1 })
    expect(await screen.findByText('npm run build')).not.toBeNull()
  })

  it('keeps the last list when an ask fails', async () => {
    vi.useFakeTimers()
    const { list } = bar()
    await settle()
    list.mockRejectedValue(new Error('offline'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TASK_POLL_MS)
    })
    expect(screen.getByText('npm run build')).not.toBeNull()
  })

  it('styles every class it renders', () => {
    for (const name of Object.values(TASK_BAR_CLASSES)) expect(TASK_BAR_STYLES).toContain(`.${name}`)
  })
})
