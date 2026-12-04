/// <reference lib="dom" />

/**
 * The composer's task bar: above the input, the CLI's background work for this session —
 * what still runs, with its time and a stop button, and what ended a moment ago. It shows
 * only while there is something to show, and folds to its heading on a click.
 * @module dsh-ccgui/client/background/task-bar
 */

import { useState, useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import { isCliRoute } from '../../constants.ts'
import type { DirectoryState } from '../choices.ts'
import { menuModels } from '../menu-models.ts'
import type { SessionFacts } from '../session-facts.ts'
import { useRunning } from '../session-facts.ts'
import type { Store } from '../store.ts'
import { useStore } from '../store.ts'
import type { BackgroundApi } from './background-api.ts'
import type { RunningCounts } from './running-tasks.tsx'
import { TASK_BAR_CLASSES as C } from './task-bar-styles.ts'
import { TaskStateIcon } from './task-icons.tsx'
import { currentStep, headline, statusText, visibleTasks } from './task-view.ts'
import type { TaskView } from './task-view.ts'
import { useBackgroundTasks } from './use-background-tasks.ts'

/** What the input dock slot hands the bar. */
export interface TaskBarInjected {
  /** The session's model directory, which names the provider it is on. */
  directory: Store<DirectoryState>
  /**
   * What the harness publishes about the session. Not named `session`: this slot also hands
   * its entries the harness's own `{ session, input }`, which would take that name's place.
   */
  facts: SessionFacts | undefined
  /** Absent where the harness offers no route. */
  background?: BackgroundApi
  sessionId: string
  /** The session list's running counts, shared by every session. */
  counts: Store<RunningCounts>
}

interface RowProps {
  readonly task: TaskView
  readonly now: number
  /** Absent for a task that cannot be stopped. */
  readonly onStop?: () => Promise<void>
}

function TaskRow({ task, now, onStop }: RowProps): ReactElement {
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const stop = (): void => {
    if (onStop === undefined) return
    setStopping(true)
    setError(undefined)
    onStop().then(
      () => {
        setStopping(false)
      },
      (failure: unknown) => {
        setStopping(false)
        setError(failure instanceof Error ? failure.message : String(failure))
      },
    )
  }
  const step = currentStep(task)
  return (
    <li className={C.row} data-state={task.state}>
      <TaskStateIcon state={task.state} />
      <span className={C.name} title={task.description ?? task.name}>
        {task.name}
      </span>
      {step === undefined ? null : (
        <span className={C.step} title={step}>
          {step}
        </span>
      )}
      <span className={C.status}>{error ?? statusText(task, now)}</span>
      {task.state === 'running' && onStop !== undefined ? (
        <button type="button" className={C.stop} disabled={stopping} onClick={stop} aria-label={`停止 ${task.name}`}>
          {stopping ? '停止中' : '停止'}
        </button>
      ) : null}
    </li>
  )
}

/**
 * Render the bar for a session on a CLI, while it has background work to show.
 * @param props - what the slot injected.
 * @returns the bar, or null.
 */
export function CliTaskBar({ directory, facts, background, sessionId, counts }: TaskBarInjected): ReactElement | null {
  const state = useStore(directory)
  const running = useRunning(facts)
  const runningCount = useSyncExternalStore(
    (listener) => counts.subscribe(listener),
    () => counts.getSnapshot()[sessionId] ?? 0,
  )
  const [open, setOpen] = useState(true)
  const current = menuModels(state).current?.provider
  const provider = isCliRoute(current) ? current : undefined
  const { tasks, now, refresh } = useBackgroundTasks(background, provider, { running, runningCount })
  const shown = visibleTasks(tasks, now)
  if (provider === undefined || background === undefined || shown.length === 0) return null
  const stopperFor = (task: TaskView): (() => Promise<void>) | undefined =>
    task.canStop
      ? async () => {
          const stopped = await background.stop(provider, task.id)
          refresh()
          if (!stopped) throw new Error('任务已结束或无法停止')
        }
      : undefined
  return (
    <section className={C.bar} aria-label="后台任务">
      <div className={C.panel}>
        <button
          type="button"
          className={C.head}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
          }}
        >
          <TaskStateIcon state={shown.some((task) => task.state === 'running') ? 'running' : 'completed'} />
          <span className={C.headline}>{headline(shown)}</span>
          <span className={C.chevron} aria-hidden="true" />
        </button>
        {open ? (
          <ul className={C.list}>
            {shown.map((task) => {
              const onStop = stopperFor(task)
              return <TaskRow key={task.id} task={task} now={now} {...(onStop === undefined ? {} : { onStop })} />
            })}
          </ul>
        ) : null}
      </div>
    </section>
  )
}
