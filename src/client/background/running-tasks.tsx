/**
 * The session list's background badge: how many CLI tasks still run in each session, read
 * by one poller for the whole list. A session whose turn shows its own status hides the
 * badge, so a row says either "working" or "working in the background", not both.
 * @module dsh-ccgui/client/background/running-tasks
 */

import { useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import type { Store } from '../store.ts'
import { TASK_BAR_CLASSES as C } from './task-bar-styles.ts'
import { SpinnerIcon } from './task-icons.tsx'

/** How often the list asks. Tasks start and end in any session, and a list never sees turns. */
export const RUNNING_POLL_MS = 4000

/** Running task counts by harness session. */
export type RunningCounts = Readonly<Record<string, number>>

const NONE: RunningCounts = {}

const sameCounts = (a: RunningCounts, b: RunningCounts): boolean => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

/** The counts, shared by every row. */
export class RunningTasksStore implements Store<RunningCounts> {
  private snapshot: RunningCounts = NONE
  private listeners: readonly (() => void)[] = []

  constructor(private readonly read: () => Promise<RunningCounts>) {}

  getSnapshot(): RunningCounts {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners = [...this.listeners, listener]
    return () => {
      this.listeners = this.listeners.filter((candidate) => candidate !== listener)
    }
  }

  /** Ask once; a failed ask keeps the last counts, since the badge only reads. */
  async load(): Promise<void> {
    let next: RunningCounts
    try {
      next = await this.read()
    } catch {
      // The plugin's server half may be restarting; the next ask tells.
      return
    }
    if (sameCounts(next, this.snapshot)) return
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}

/**
 * Poll while the page is visible.
 * @param store - the counts.
 * @returns stops polling.
 */
export function startRunningPolling(store: RunningTasksStore): () => void {
  void store.load()
  const timer = setInterval(() => {
    if (document.visibilityState !== 'hidden') void store.load()
  }, RUNNING_POLL_MS)
  return () => {
    clearInterval(timer)
  }
}

/**
 * The badge of one session row.
 * @param props.sessionId - the row's session.
 * @param props.running - the shared counts.
 * @returns the badge, or null while nothing runs there.
 */
export function BackgroundBadge({
  sessionId,
  running,
}: {
  readonly sessionId: string
  readonly running: Store<RunningCounts>
}): ReactElement | null {
  const count = useSyncExternalStore(
    (listener) => running.subscribe(listener),
    () => running.getSnapshot()[sessionId] ?? 0,
  )
  if (count === 0) return null
  const label = `${count} 个后台任务运行中`
  return (
    <span className={C.badge} title={label} aria-label={label}>
      <SpinnerIcon />
      {count}
    </span>
  )
}

/** A row whose turn shows the harness's own status has no need of the badge. */
export const RUNNING_BADGE_STYLES = `
[data-row-key^="session:"]:has([data-state="ongoing"]) .${C.badge} { display: none; }
`
