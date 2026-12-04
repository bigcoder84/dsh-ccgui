/**
 * The model picker's update notice: whether a Git URL install has a newer version, what the
 * one-click update is doing, and how it ended. Checks on start, then every two hours plus a random
 * offset; the Node side keeps the answer for two hours, so windows and reopened pickers share one
 * remote check.
 * What the user passed over or acknowledged is kept in the browser, per version.
 * @module dsh-ccgui/client/update-notice
 */

import type { PluginUpdateApi, PluginUpdateStatus } from './plugin-update-api.ts'
import type { Store } from './store.ts'

/** How often the notice asks at least; it matches the Node side's cache, so each ask past it checks. */
export const NOTICE_CHECK_INTERVAL_MS = 2 * 60 * 60 * 1000
/**
 * Up to this much is added to each wait, drawn again every time, so windows and installs started
 * together do not keep asking the remote at the same moment.
 */
export const NOTICE_CHECK_JITTER_MS = 15 * 60 * 1000
/** How long "the new version is in effect" stays before the strip goes away. */
export const APPLIED_SHOWN_MS = 3000
export const UPDATE_NOTICE_STORAGE_KEY = 'dsh-ccgui.update-notice'

export type UpdateNoticeView =
  | { readonly phase: 'hidden' }
  | { readonly phase: 'available'; readonly current: string | null; readonly latest: string }
  | { readonly phase: 'updating'; readonly latest: string }
  | { readonly phase: 'applied'; readonly version: string }
  | { readonly phase: 'restart'; readonly version: string }
  | { readonly phase: 'failed'; readonly latest: string; readonly message: string }

export interface UpdateNotice extends Store<UpdateNoticeView> {
  /** Check now, then every two hours plus a random offset; returns what stops it. */
  start(): () => void
  check(): Promise<void>
  /** Install the offered version, or try a failed one again. */
  update(): Promise<void>
  /** "Later" on an offer or a failure passes over that version; on a pending restart, "got it". */
  dismiss(): void
  /** Take in a status read elsewhere, such as by the settings tab. */
  accept(status: PluginUpdateStatus | null): void
}

/** The parts of `window.localStorage` used here, so tests can hand in a plain map. */
export interface UpdateNoticeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** The versions the user passed over (`dismissed`) and whose restart they acknowledged. */
interface Seen {
  readonly dismissed?: string
  readonly acknowledged?: string
}

const HIDDEN: UpdateNoticeView = { phase: 'hidden' }

function readSeen(storage: UpdateNoticeStorage): Seen {
  try {
    const value: unknown = JSON.parse(storage.getItem(UPDATE_NOTICE_STORAGE_KEY) ?? '{}')
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    const dismissed = 'dismissed' in value && typeof value.dismissed === 'string' ? value.dismissed : undefined
    const acknowledged =
      'acknowledged' in value && typeof value.acknowledged === 'string' ? value.acknowledged : undefined
    return {
      ...(dismissed === undefined ? {} : { dismissed }),
      ...(acknowledged === undefined ? {} : { acknowledged }),
    }
  } catch (_error: unknown) {
    // Blocked storage or a corrupt entry: nothing was passed over, so the notice shows again.
    return {}
  }
}

function writeSeen(storage: UpdateNoticeStorage, seen: Seen): void {
  try {
    storage.setItem(UPDATE_NOTICE_STORAGE_KEY, JSON.stringify(seen))
  } catch (_error: unknown) {
    // Blocked storage: the choice still holds until the page reloads.
  }
}

/**
 * What a status means for the notice.
 * @param status - the Node side's answer, null for an install that is not from a Git URL.
 * @param seen - what the user passed over and acknowledged.
 * @returns the view.
 */
function viewOf(status: PluginUpdateStatus | null, seen: Seen): UpdateNoticeView {
  if (status?.kind !== 'git') return HIDDEN
  const installed = status.installed.version
  if (status.reloadPending && installed !== null) {
    return installed === seen.acknowledged ? HIDDEN : { phase: 'restart', version: installed }
  }
  const latest = status.latest?.version ?? null
  if (status.state !== 'available' || latest === null || latest === seen.dismissed) return HIDDEN
  return { phase: 'available', current: installed, latest }
}

/**
 * Whether the picker's button carries the dot: while there is something to act on or watch.
 * @param view - the notice.
 * @returns whether to show the dot.
 */
export const hasUpdateDot = (view: UpdateNoticeView): boolean =>
  view.phase === 'available' || view.phase === 'updating' || view.phase === 'failed'

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The notice behind {@link createUpdateNotice}. */
class Notice implements UpdateNotice {
  private view: UpdateNoticeView = HIDDEN
  private seen: Seen
  private hideTimer: ReturnType<typeof setTimeout> | undefined
  private checkTimer: ReturnType<typeof setTimeout> | undefined
  private listeners: ReadonlySet<() => void> = new Set()

  constructor(
    private readonly api: PluginUpdateApi,
    private readonly storage: UpdateNoticeStorage,
    private readonly random: () => number,
  ) {
    this.seen = readSeen(storage)
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners = new Set([...this.listeners, listener])
    return () => {
      this.listeners = new Set([...this.listeners].filter((other) => other !== listener))
    }
  }

  readonly getSnapshot = (): UpdateNoticeView => this.view

  start(): () => void {
    void this.check()
    this.scheduleCheck()
    return () => {
      if (this.checkTimer !== undefined) clearTimeout(this.checkTimer)
      if (this.hideTimer !== undefined) clearTimeout(this.hideTimer)
      this.checkTimer = undefined
    }
  }

  private scheduleCheck(): void {
    const wait = NOTICE_CHECK_INTERVAL_MS + Math.round(this.random() * NOTICE_CHECK_JITTER_MS)
    this.checkTimer = setTimeout(() => {
      void this.check()
      this.scheduleCheck()
    }, wait)
  }

  async check(): Promise<void> {
    let status: PluginUpdateStatus | null
    try {
      status = await this.api.notice()
    } catch (_error: unknown) {
      // Offline or the route is gone: nothing the user can act on, so the notice stays as it is.
      return
    }
    this.accept(status)
  }

  accept(status: PluginUpdateStatus | null): void {
    // An update under way, or the moment after it, is not something a check replaces.
    if (this.view.phase === 'updating' || this.view.phase === 'applied') return
    this.set(viewOf(status, this.seen))
  }

  async update(): Promise<void> {
    if (this.view.phase !== 'available' && this.view.phase !== 'failed') return
    const { latest } = this.view
    this.set({ phase: 'updating', latest })
    try {
      this.finished(await this.api.update(), latest)
    } catch (error: unknown) {
      this.set({ phase: 'failed', latest, message: messageOf(error) })
    }
  }

  dismiss(): void {
    const { view } = this
    if (view.phase === 'available' || view.phase === 'failed') this.remember({ ...this.seen, dismissed: view.latest })
    else if (view.phase === 'restart') this.remember({ ...this.seen, acknowledged: view.version })
    this.set(HIDDEN)
  }

  private finished(status: PluginUpdateStatus, latest: string): void {
    const version = status.updated?.to.version ?? latest
    if (status.updated?.application === 'restart-required') {
      this.set({ phase: 'restart', version })
      return
    }
    this.set({ phase: 'applied', version })
    this.hideTimer = setTimeout(() => {
      this.hideTimer = undefined
      this.set(HIDDEN)
    }, APPLIED_SHOWN_MS)
  }

  private set(next: UpdateNoticeView): void {
    this.view = next
    for (const listener of this.listeners) listener()
  }

  private remember(next: Seen): void {
    this.seen = next
    writeSeen(this.storage, next)
  }
}

/**
 * Create the notice.
 * @param api - the plugin update routes.
 * @param storage - where the passed-over versions are kept.
 * @param random - draws each wait's offset, in [0, 1).
 * @returns the notice.
 */
export function createUpdateNotice(
  api: PluginUpdateApi,
  storage: UpdateNoticeStorage,
  random: () => number = Math.random,
): UpdateNotice {
  return new Notice(api, storage, random)
}

/**
 * The update routes for the settings tab, with every status they answer also shown by the picker's
 * notice: a newer version the tab finds, on opening or on 检查更新, flags the picker at once.
 * @param api - the plugin update routes.
 * @param notice - the picker's notice.
 * @returns the same routes, followed.
 */
export function followUpdates(api: PluginUpdateApi, notice: UpdateNotice): PluginUpdateApi {
  const follow = async (call: Promise<PluginUpdateStatus>): Promise<PluginUpdateStatus> => {
    const status = await call
    notice.accept(status)
    return status
  }
  return {
    kind: () => api.kind(),
    notice: () => api.notice(),
    status: (fetch) => follow(api.status(fetch)),
    update: () => follow(api.update()),
    latest: () => follow(api.latest()),
  }
}
