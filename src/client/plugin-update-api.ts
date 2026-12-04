/**
 * The browser side of the 插件更新 tab: ask where the plugin's git checkout stands against its
 * upstream, and fast-forward and build it. The Node half (src/plugin-update/) does the work.
 * @module dsh-ccgui/client/plugin-update-api
 */

import { PLUGIN_UPDATE_OPERATIONS, PLUGIN_UPDATE_ROUTE } from '../constants.ts'
import { postJson } from './git-post.ts'
import type { Fetch } from './git-post.ts'

export interface UpdateRevision {
  readonly version: string | null
  readonly commit: string | null
}

interface LatestUpdateRevision extends UpdateRevision {
  readonly behind: number
  readonly ahead: number
}

type UpdateBlockedReason = 'detached' | 'no-upstream' | 'diverged' | 'dirty' | 'no-version'

/** How the plugin was installed; only `link` (a local clone) and `git` (a Git URL) update here. */
type InstallKind = 'link' | 'git' | 'npm' | 'unknown'

/** What the Node half answers; see src/plugin-update/updater.ts. */
export interface PluginUpdateStatus {
  readonly kind: InstallKind
  readonly state: 'up-to-date' | 'available' | 'blocked' | 'error' | 'unsupported'
  readonly blocked?: UpdateBlockedReason
  readonly message?: string
  readonly dir: string
  readonly branch?: string
  readonly upstream?: string
  readonly running: UpdateRevision
  readonly installed: UpdateRevision
  readonly latest: LatestUpdateRevision | null
  readonly commits: readonly { readonly commit: string; readonly subject: string }[]
  readonly reloadPending: boolean
  readonly checkedAt: string
  readonly updated?: {
    readonly from: UpdateRevision
    readonly to: UpdateRevision
    readonly reinstalled: boolean
    /** A Git install: whether DSH reloaded the plugin, or a restart brings it in. */
    readonly application?: 'applied' | 'restart-required'
  }
}

export interface PluginUpdateApi {
  /** How the plugin was installed; asks no remote. */
  kind(): Promise<InstallKind>
  /** `fetch: false` compares with what was fetched before, without the network. */
  status(fetch: boolean): Promise<PluginUpdateStatus>
  update(): Promise<PluginUpdateStatus>
  /** A Git URL install's status, checked at most once every two hours on the Node side; null for other installs. */
  notice(): Promise<PluginUpdateStatus | null>
  /** The install's status, checked at most once every two hours on the Node side; what the tab opens on. */
  latest(): Promise<PluginUpdateStatus>
}

/**
 * Bind the routes.
 * @param fetchFn - the fetch to use.
 * @returns the status reader and the updater; each rejects with a message ready to show.
 */
export function createPluginUpdateApi(fetchFn: Fetch): PluginUpdateApi {
  return {
    kind: async () =>
      (
        await postJson<{ readonly kind: InstallKind }>(
          fetchFn,
          `${PLUGIN_UPDATE_ROUTE}/${PLUGIN_UPDATE_OPERATIONS.kind}`,
          {},
        )
      ).kind,
    status: (fetch) => postJson(fetchFn, `${PLUGIN_UPDATE_ROUTE}/${PLUGIN_UPDATE_OPERATIONS.status}`, { fetch }),
    update: () => postJson(fetchFn, `${PLUGIN_UPDATE_ROUTE}/${PLUGIN_UPDATE_OPERATIONS.update}`, {}),
    notice: () => postJson(fetchFn, `${PLUGIN_UPDATE_ROUTE}/${PLUGIN_UPDATE_OPERATIONS.notice}`, {}),
    latest: () => postJson(fetchFn, `${PLUGIN_UPDATE_ROUTE}/${PLUGIN_UPDATE_OPERATIONS.latest}`, {}),
  }
}
