// @vitest-environment jsdom
/// <reference lib="dom" />

import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BackgroundBadge,
  RUNNING_BADGE_STYLES,
  RUNNING_POLL_MS,
  RunningTasksStore,
  startRunningPolling,
} from '../../../src/client/background/running-tasks.tsx'
import type { RunningCounts } from '../../../src/client/background/running-tasks.tsx'
import { TASK_BAR_CLASSES } from '../../../src/client/background/task-bar-styles.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('running task badge', () => {
  it('shows how many tasks run in its session, and nothing in another', async () => {
    const store = new RunningTasksStore(() => Promise.resolve({ s1: 2 }))
    render(
      <>
        <BackgroundBadge sessionId="s1" running={store} />
        <BackgroundBadge sessionId="s2" running={store} />
      </>,
    )
    expect(screen.queryByLabelText(/后台任务运行中/)).toBeNull()
    await act(() => store.load())
    expect(screen.getByLabelText('2 个后台任务运行中').textContent).toBe('2')
    expect(screen.getAllByLabelText(/后台任务运行中/)).toHaveLength(1)
  })

  it('tells its rows only when the counts change, and keeps them when an ask fails', async () => {
    const read = vi.fn((): Promise<RunningCounts> => Promise.resolve({ s1: 1 }))
    const store = new RunningTasksStore(read)
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    await store.load()
    await store.load()
    expect(listener).toHaveBeenCalledTimes(1)
    read.mockRejectedValueOnce(new Error('offline'))
    await store.load()
    expect(store.getSnapshot()).toEqual({ s1: 1 })
    read.mockResolvedValueOnce({})
    await store.load()
    expect(listener).toHaveBeenCalledTimes(2)
    unsubscribe()
    read.mockResolvedValueOnce({ s1: 3 })
    await store.load()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('polls while the page is visible, until stopped', async () => {
    vi.useFakeTimers()
    const read = vi.fn(() => Promise.resolve({}))
    const stop = startRunningPolling(new RunningTasksStore(read))
    await vi.advanceTimersByTimeAsync(RUNNING_POLL_MS * 2)
    expect(read).toHaveBeenCalledTimes(3)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await vi.advanceTimersByTimeAsync(RUNNING_POLL_MS * 2)
    expect(read).toHaveBeenCalledTimes(3)
    visibility.mockRestore()
    stop()
    await vi.advanceTimersByTimeAsync(RUNNING_POLL_MS * 2)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('gives way to the row’s own status while its turn runs', () => {
    expect(RUNNING_BADGE_STYLES).toContain(`[data-state="ongoing"]) .${TASK_BAR_CLASSES.badge}`)
  })
})
