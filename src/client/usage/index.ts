/**
 * The quota rings, browser half: Claude and Codex subscription quota as rings in the left
 * sidebar (ported from the standalone `@local/dsh-provider-usage` plugin), and their settings
 * as a tab of the CC GUI settings page. This is the package's only entry: the rest of the
 * client reaches the rings through what is exported here, and the rings reach the Node half
 * (src/usage/) only through the routes named in src/constants.ts.
 * @module dsh-ccgui/client/usage
 */

import { UsageFooter } from './usage-footer.tsx'
import { parseDisabled } from './usage-model.ts'
import { DISABLED_STORAGE_KEY, UsageStore } from './usage-store.ts'
import type { UsageStorage } from './usage-store.ts'
import type { UsageFetch } from './usage-api.ts'

export { USAGE_STYLES } from './usage-styles.ts'
export { UsageSettingsSection } from './usage-settings-section.tsx'
export { UsageStore } from './usage-store.ts'
export type { UsageStorage } from './usage-store.ts'

/** The left sidebar's footer actions; the slot passes `wide`. */
const FOOTER_SLOT = 'sidebar.footer.action'
const FOOTER_ID = 'dsh-ccgui.usage'
/** Every page funnels through the Host's 5-minute cache, so polling faster gains nothing. */
const POLL_MS = 5 * 60 * 1000

/** The parts of the harness's client context the rings use. */
export interface UsageContext {
  effect(run: () => () => void, label?: string): void
  slots: {
    inject(name: string, add: () => unknown): void
    register(options: { name: string; id: string; inject(): unknown }, component: unknown): unknown
  }
}

/**
 * One key per confirmed reset, hex like the Host's validator expects. `randomUUID` exists only in
 * secure contexts, so a harness opened over plain HTTP on a LAN address falls back to raw bytes.
 */
function newIdempotencyKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * @param fetchFn - the fetch to use.
 * @param storage - where the provider switches are kept; the browser's localStorage in the harness.
 * @returns the rings' state, shared by the sidebar and the settings tab.
 */
export function createUsageStore(fetchFn: UsageFetch, storage: UsageStorage): UsageStore {
  return new UsageStore({ fetch: fetchFn, storage, newKey: newIdempotencyKey })
}

/**
 * Poll while the page is visible, catch up when it comes back, and follow the provider
 * switches other windows make.
 * @param store - the rings' state.
 * @returns stops everything and ends the store.
 */
export function startPolling(store: UsageStore): () => void {
  void store.load()
  const timer = setInterval(() => {
    if (document.visibilityState !== 'hidden') void store.load()
  }, POLL_MS)
  const wake = (): void => {
    if (document.visibilityState === 'visible' && Date.now() - store.lastLoad >= POLL_MS) void store.load()
  }
  const sync = (event: StorageEvent): void => {
    if (event.key === DISABLED_STORAGE_KEY || event.key === null) store.applyDisabled(parseDisabled(event.newValue))
  }
  document.addEventListener('visibilitychange', wake)
  window.addEventListener('storage', sync)
  return () => {
    store.dispose()
    clearInterval(timer)
    document.removeEventListener('visibilitychange', wake)
    window.removeEventListener('storage', sync)
  }
}

/**
 * Put the rings in the sidebar footer and start polling.
 * @param ctx - the plugin's client context.
 * @param store - the rings' state.
 */
export function registerUsage(ctx: UsageContext, store: UsageStore): void {
  ctx.effect(() => startPolling(store), 'ccgui: usage polling')
  ctx.slots.inject(FOOTER_SLOT, () =>
    ctx.slots.register({ name: FOOTER_SLOT, id: FOOTER_ID, inject: () => ({ store }) }, UsageFooter),
  )
}
