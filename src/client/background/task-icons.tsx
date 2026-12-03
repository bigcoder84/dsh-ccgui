/**
 * The small state marks of the task bar and the session list: a turning ring while a task
 * runs, then a check, a cross or a square. Each takes the text colour its place gives it.
 * @module dsh-ccgui/client/background/task-icons
 */

import type { ReactElement } from 'react'
import { TASK_BAR_CLASSES as C } from './task-bar-styles.ts'
import type { TaskState } from './task-view.ts'

const SIZE = 12

/** A ring with a gap, turned by the stylesheet. */
export function SpinnerIcon(): ReactElement {
  return (
    <svg className={C.spinner} viewBox="0 0 12 12" width={SIZE} height={SIZE} aria-hidden="true">
      <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.25" />
      <path
        d="M6 1.5a4.5 4.5 0 0 1 4.5 4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

/**
 * @param props.state - the task's state.
 * @returns its mark.
 */
export function TaskStateIcon({ state }: { readonly state: TaskState }): ReactElement {
  if (state === 'running') return <SpinnerIcon />
  const paths: Readonly<Record<Exclude<TaskState, 'running'>, ReactElement>> = {
    completed: (
      <path d="M2.5 6.5l2.2 2.2L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    ),
    failed: <path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />,
    stopped: <rect x="3" y="3" width="6" height="6" rx="1" fill="currentColor" />,
  }
  return (
    <svg className={C.icon} data-state={state} viewBox="0 0 12 12" width={SIZE} height={SIZE} aria-hidden="true">
      {paths[state]}
    </svg>
  )
}
