/**
 * Keeps the task bar's list current. A task starts only within a turn, so the bar asks while
 * a turn runs and while any task still runs, once more as a turn ends, and not at all on an
 * idle session with nothing running. The session list's running count backs this up: a new
 * session's facts can be missing when the bar mounts, and the count still tells it work
 * started. A clock ticks while tasks are shown, for their times and for ended ones to leave
 * on schedule.
 * @module dsh-ccgui/client/background/use-background-tasks
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { BackgroundApi } from './background-api.ts'
import type { TaskView } from './task-view.ts'

/** How often to ask while anything may change. */
export const TASK_POLL_MS = 2000
/** How often shown times move on. */
const TASK_CLOCK_MS = 1000

const NO_TASKS: readonly TaskView[] = []

/** What the bar renders from. */
export interface TaskList {
  readonly tasks: readonly TaskView[]
  /** Epoch milliseconds, moving while tasks are shown. */
  readonly now: number
  /** Ask again, as after a stop. */
  readonly refresh: () => void
}

function useTicking(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    setNow(Date.now())
    const timer = setInterval(() => {
      setNow(Date.now())
    }, TASK_CLOCK_MS)
    return () => {
      clearInterval(timer)
    }
  }, [active])
  return now
}

/** What the bar watches to know when to ask. */
export interface TaskTriggers {
  /** Whether a turn is under way. */
  readonly running: boolean
  /** How many of the session's tasks the session list last saw running. */
  readonly runningCount: number
}

/**
 * @param api - the background routes, absent when the harness offers none.
 * @param provider - the CLI route the session is on, or undefined off a CLI.
 * @param triggers - what tells the bar to ask.
 * @returns the session's tasks, and the time to show them at.
 */
export function useBackgroundTasks(
  api: BackgroundApi | undefined,
  provider: string | undefined,
  { running, runningCount }: TaskTriggers,
): TaskList {
  const [tasks, setTasks] = useState<readonly TaskView[]>(NO_TASKS)
  const refresh = useCallback(() => {
    if (api === undefined || provider === undefined) return
    api.list(provider).then(setTasks, () => {
      /* keep the last list; the bar only reads, and the next ask may succeed */
    })
  }, [api, provider])
  useEffect(() => {
    setTasks(NO_TASKS)
    refresh()
  }, [refresh])
  const wasRunning = useRef(running)
  const seenCount = useRef(runningCount)
  const anyRunning = tasks.some((task) => task.state === 'running')
  useEffect(() => {
    if ((wasRunning.current && !running) || seenCount.current !== runningCount) refresh()
    wasRunning.current = running
    seenCount.current = runningCount
    if (!running && !anyRunning && runningCount === 0) return undefined
    const timer = setInterval(refresh, TASK_POLL_MS)
    return () => {
      clearInterval(timer)
    }
  }, [running, runningCount, anyRunning, refresh])
  return { tasks, now: useTicking(tasks.length > 0), refresh }
}
