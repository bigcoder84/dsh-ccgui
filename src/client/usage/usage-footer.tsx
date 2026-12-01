/**
 * The rings' place in the left sidebar. The harness offers the `sidebar.footer.action` slot,
 * but no slot in the account row, where the rings belong while the sidebar is expanded; so,
 * like ds-harness-remote's compact entry, the expanded rings are portalled into that row's DOM
 * (the native `triggerRow`, or DS Bot's `.bt-settings-row`) and put back whenever the row
 * re-renders. Without a row they stay in the footer slot; in the narrow rail they stack there.
 * @module dsh-ccgui/client/usage/usage-footer
 */

import { createPortal } from 'react-dom'
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { useStore } from '../store.ts'
import { isVisible } from './usage-model.ts'
import { ProviderRing } from './usage-ring.tsx'
import type { UsageStore } from './usage-store.ts'
import { isProvider } from './usage-types.ts'

const ACCOUNT_ROW_SELECTORS = [
  '[class*="settingsArea"] [class*="triggerRow"]',
  '[class*="settingsArea"] .bt-settings-row',
] as const
const REMOTE_ENTRY = '.dshRemoteAccountEntry'
const HOST_CLASS = 'dsh-pu-host'
/** The account row can mount a moment after the sidebar; look again for about two seconds. */
const ROW_RETRY = { intervalMs: 50, attempts: 40 } as const

/** First laid-out, expanded account row, preferring the native DSH row. */
export function findAccountRow(root: Pick<ParentNode, 'querySelectorAll'>): Element | null {
  for (const selector of ACCOUNT_ROW_SELECTORS) {
    for (const row of Array.from(root.querySelectorAll(selector))) {
      if (row.getClientRects().length > 0 && !row.hasAttribute('data-rail')) return row
    }
  }
  return null
}

/**
 * Keep `host` before ds-harness-remote's entry (the monitor icon), else at the row's end. Being
 * anywhere before the entry is enough: another plugin placing its own node the same way (the
 * standalone provider-usage plugin does) would otherwise swap places with `host` on every
 * mutation, moving the rings under the pointer each frame.
 */
export function placeInRow(row: Element, host: Element): void {
  const remote = Array.from(row.children).find(
    (child) => child !== host && (child.matches(REMOTE_ENTRY) || child.querySelector(REMOTE_ENTRY) !== null),
  )
  if (remote) {
    const beforeRemote = (host.compareDocumentPosition(remote) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    if (host.parentElement !== row || !beforeRemote) row.insertBefore(host, remote)
  } else if (host.parentElement !== row) row.append(host)
}

/** Follows the account row: finds it, retries while it is missing, and re-places the host when it re-renders. */
function followRow(host: HTMLElement, setContainer: (container: HTMLElement | null) => void): () => void {
  let attached = false
  let attempts = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame: number | undefined
  const sync = (): void => {
    timer = undefined
    const row = findAccountRow(document)
    if (!row) {
      host.remove()
      if (attached) setContainer(null)
      attached = false
      if (attempts++ < ROW_RETRY.attempts) timer = setTimeout(sync, ROW_RETRY.intervalMs)
      return
    }
    attempts = 0
    placeInRow(row, host)
    if (!attached) setContainer(host)
    attached = true
  }
  // Rows re-render without React knowing about this node; re-resolve at most once per frame.
  const observer = new MutationObserver(() => {
    if (frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      const row = host.parentElement
      if (host.isConnected && row && row.getClientRects().length > 0) placeInRow(row, host)
      else sync()
    })
  })
  sync()
  observer.observe(document.body, { childList: true, subtree: true })
  return () => {
    clearTimeout(timer)
    if (frame !== undefined) cancelAnimationFrame(frame)
    observer.disconnect()
    host.remove()
  }
}

/** A node kept inside the account row while `enabled`, or null (render in the footer). */
function useAccountRow(enabled: boolean): HTMLElement | null {
  const [container, setContainer] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!enabled) return undefined
    const host = document.createElement('span')
    host.className = HOST_CLASS
    const stop = followRow(host, setContainer)
    return () => {
      stop()
      setContainer(null)
    }
  }, [enabled])
  return container
}

/**
 * @param props.wide - whether the sidebar is expanded (the slot's own prop).
 * @param props.store - the rings' state.
 * @returns the rings, in the account row when it can be found, else in the footer.
 */
export function UsageFooter({
  wide,
  store,
}: {
  readonly wide?: boolean
  readonly store: UsageStore
}): ReactElement | null {
  const { providers, egressRefresh, savingRule, savingAutoDetect } = useStore(store)
  const expanded = wide ?? false
  const refreshOf = (provider: string) => (isProvider(provider) ? egressRefresh[provider] : undefined)
  // A provider whose manual probe just succeeded stays, so its open card is not pulled away.
  const visible = providers.filter((snapshot) => isVisible(snapshot) || refreshOf(snapshot.provider) === 'ok')
  const row = useAccountRow(expanded && visible.length > 0)
  if (!visible.length) return null
  const rings = (
    <span className="dsh-pu" data-rail={expanded ? undefined : ''} data-in-row={row ? '' : undefined}>
      {visible.map((snapshot) => (
        <ProviderRing
          key={snapshot.provider}
          snapshot={snapshot}
          wide={expanded}
          resetCodex={store.resetCodex}
          refreshUsage={store.load}
          refreshEgress={store.refreshEgress}
          egressRefreshState={refreshOf(snapshot.provider)}
          egressLocked={
            Boolean(savingAutoDetect) || savingRule === snapshot.provider || snapshot.status === 'refreshing'
          }
        />
      ))}
    </span>
  )
  return row ? createPortal(rings, row) : rings
}
