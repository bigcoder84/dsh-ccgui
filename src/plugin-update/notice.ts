/**
 * The kept update check: where the install stands against its remote, checked at most once every
 * two hours. The answer is kept here, on the Node side, so every window, every reopened picker and
 * the settings tab when it opens share one check; a check or an update the settings tab runs
 * refreshes it. The picker's notice reads it only for a Git URL install.
 * @module dsh-ccgui/plugin-update/notice
 */

import type { PluginUpdateStatus } from './status.ts'
import type { PluginUpdater } from './updater.ts'

/** How long a remote check answers the notice before it asks again. */
export const NOTICE_MAX_AGE_MS = 2 * 60 * 60 * 1000

export interface NoticeUpdater extends PluginUpdater {
  /** The latest check, at most two hours old; null for an install that is not from a Git URL. */
  notice(): Promise<PluginUpdateStatus | null>
  /** The latest check, at most two hours old, for any install; what the settings tab opens on. */
  latest(): Promise<PluginUpdateStatus>
}

interface Checked {
  readonly status: PluginUpdateStatus
  readonly at: number
}

/**
 * Wrap the updater so its checks and updates also answer the notice.
 * @param updater - the plugin's updater.
 * @param now - the clock.
 * @param maxAgeMs - how long a check stays fresh.
 * @returns the updater, with the notice added.
 */
export function withUpdateNotice(
  updater: PluginUpdater,
  now: () => number = Date.now,
  maxAgeMs: number = NOTICE_MAX_AGE_MS,
): NoticeUpdater {
  let checked: Checked | undefined
  let pending: Promise<PluginUpdateStatus> | undefined
  // An update's own report is for the page that ran it, not for a notice read later.
  const remember = ({ updated: _updated, ...status }: PluginUpdateStatus): void => {
    checked = { status, at: now() }
  }
  const check = (): Promise<PluginUpdateStatus> => {
    pending ??= updater
      .status({ fetch: true })
      .then((status) => {
        remember(status)
        return status
      })
      .finally(() => {
        pending = undefined
      })
    return pending
  }
  const latest = async (): Promise<PluginUpdateStatus> =>
    checked !== undefined && now() - checked.at < maxAgeMs ? checked.status : check()
  return {
    kind: () => updater.kind(),
    status: async (options) => {
      const status = await updater.status(options)
      if (options.fetch) remember(status)
      return status
    },
    update: async () => {
      const status = await updater.update()
      remember(status)
      return status
    },
    notice: async () => ((await updater.kind()) === 'git' ? latest() : null),
    latest,
  }
}
