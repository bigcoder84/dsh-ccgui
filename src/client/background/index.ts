/**
 * A CLI's background work in the browser: the task bar above the composer and the badge in
 * the session list. This is the package's only entry; it reaches the Node half only through
 * the routes named in src/constants.ts.
 * @module dsh-ccgui/client/background
 */

import type { PostJson } from '../mode-api.ts'
import { backgroundApiFor, readRunningTasks } from './background-api.ts'
import { BackgroundBadge, RUNNING_BADGE_STYLES, RunningTasksStore, startRunningPolling } from './running-tasks.tsx'
import { CliTaskBar } from './task-bar.tsx'
import type { TaskBarInjected } from './task-bar.tsx'
import { TASK_BAR_STYLES } from './task-bar-styles.ts'

export { AutoContinueRow } from './auto-continue-row.tsx'
export { createBackgroundSettingsApi } from './settings-api.ts'
export type { BackgroundSettingsApi } from './settings-api.ts'

export const BACKGROUND_STYLES = `${TASK_BAR_STYLES}${RUNNING_BADGE_STYLES}`

/** Above the input, where the harness shows queued messages. */
const INPUT_DOCK_SLOT = 'conversation.input.dock'
/** Ahead of the harness's queued messages (order 20), which sit nearest the input. */
const TASK_BAR_ORDER = 10
/** Rendered by every session row that has a first prompt. */
const ROW_TRAILING_SLOT = 'sidebar.session.row.trailing'

/** The parts of the harness's client context the background views use. */
export interface BackgroundContext {
  effect(run: () => () => void, label?: string): void
  slots: {
    inject(name: string, add: () => unknown): void
    register(
      options: { name: string; id: string; order?: number; inject(sessionId: string): unknown },
      component: unknown,
    ): unknown
  }
}

/**
 * Register the task bar and the session list badge.
 * @param ctx - the plugin's client context.
 * @param face - what the bar reads of a session other than its tasks.
 * @param post - the fetch to call the routes with.
 */
export function registerBackground(
  ctx: BackgroundContext,
  face: (sessionId: string) => { directory: TaskBarInjected['directory']; session: TaskBarInjected['facts'] },
  post: PostJson,
): void {
  const running = new RunningTasksStore(() => readRunningTasks(post))
  ctx.effect(() => startRunningPolling(running), 'ccgui: background task counts')
  ctx.slots.inject(INPUT_DOCK_SLOT, () =>
    ctx.slots.register(
      {
        name: INPUT_DOCK_SLOT,
        id: 'dsh-ccgui.background-tasks',
        order: TASK_BAR_ORDER,
        inject: (sessionId): TaskBarInjected => {
          const { directory, session } = face(sessionId)
          return {
            directory,
            facts: session,
            background: backgroundApiFor(post, sessionId),
            sessionId,
            counts: running,
          }
        },
      },
      CliTaskBar,
    ),
  )
  ctx.slots.inject(ROW_TRAILING_SLOT, () =>
    ctx.slots.register(
      { name: ROW_TRAILING_SLOT, id: 'dsh-ccgui.background-badge', inject: () => ({ running }) },
      BackgroundBadge,
    ),
  )
}
