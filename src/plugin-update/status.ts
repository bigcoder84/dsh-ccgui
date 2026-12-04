/**
 * What the 插件更新 routes answer, shared by the two ways the plugin can update itself: a local
 * clone (link-install.ts) and a Git URL install (git-install.ts).
 * @module dsh-ccgui/plugin-update/status
 */

import type { BlockedReason as CheckoutBlocked, LatestRevision, PendingCommit, Revision } from './checkout.ts'

/**
 * How the plugin was installed: from a local clone (`link:<dir>`), from a Git URL, from npm, or
 * not known (no plugin manager to ask). Only the first two can update here.
 */
export type InstallKind = 'link' | 'git' | 'npm' | 'unknown'

/** A local clone's reasons, and a Git install whose remote names no comparable version. */
type BlockedReason = CheckoutBlocked | 'no-version'

/** How a Git install's new version came in, as DSH's plugin manager answered. */
export type Application = 'applied' | 'restart-required'

export interface PluginUpdateStatus {
  readonly kind: InstallKind
  readonly state: 'up-to-date' | 'available' | 'blocked' | 'error' | 'unsupported'
  readonly blocked?: BlockedReason
  /** Why a check failed (`error`). */
  readonly message?: string
  /** The plugin's folder, or the Git URL it was installed from. */
  readonly dir: string
  readonly branch?: string
  readonly upstream?: string
  /** What the running plugin was loaded from. */
  readonly running: Revision
  readonly installed: Revision
  readonly latest: LatestRevision | null
  readonly commits: readonly PendingCommit[]
  /** What is installed is not what runs yet: a restart (or DSH's reload) will bring it in. */
  readonly reloadPending: boolean
  readonly checkedAt: string
  /** Only on the answer to an update. */
  readonly updated?: {
    readonly from: Revision
    readonly to: Revision
    readonly reinstalled: boolean
    readonly application?: Application
  }
}

/**
 * @param error - anything thrown.
 * @returns its message.
 */
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
