/// <reference lib="dom" />

/**
 * Open the settings dialog on CC GUI 设置's 插件更新 tab. DSH gives a plugin no call for this (only
 * the sidebar's account launcher is handed `openSettings(section)`), so it walks the path a user
 * would: the account menu's 设置, the section's row, then the tab. Each step waits briefly for the
 * element it needs; a host whose markup moved on answers false, and the caller says where to go.
 * @module dsh-ccgui/client/open-settings
 */

import { SETTINGS_TITLE, UPDATE_TAB_LABEL } from './settings-page.tsx'

const ACCOUNT_MENU_LABEL = '账号菜单'
const SETTINGS_ITEM_PREFIX = '设置'
/** How long one step waits for the element it clicks; the dialog animates in. */
const STEP_TIMEOUT_MS = 2000
const POLL_MS = 50

/** The name an element is announced by: its label, else its text. */
const nameOf = (element: Element): string => (element.getAttribute('aria-label') ?? element.textContent).trim()

function find(root: ParentNode, selector: string, matches: (name: string) => boolean): HTMLElement | null {
  const found = Array.from(root.querySelectorAll<HTMLElement>(selector)).find((element) => matches(nameOf(element)))
  return found ?? null
}

async function waitFor(look: () => HTMLElement | null, timeoutMs: number): Promise<HTMLElement | null> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const found = look()
    if (found !== null || Date.now() >= deadline) return found
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}

async function click(look: () => HTMLElement | null, timeoutMs: number): Promise<boolean> {
  const element = await waitFor(look, timeoutMs)
  element?.click()
  return element !== null
}

/**
 * Walk to the 插件更新 tab.
 * @param doc - the document to walk.
 * @param timeoutMs - how long each step waits.
 * @returns whether the tab was reached.
 */
export async function openPluginUpdateTab(doc: Document = document, timeoutMs = STEP_TIMEOUT_MS): Promise<boolean> {
  const tab = (): HTMLElement | null => find(doc, '[role="tab"]', (name) => name === UPDATE_TAB_LABEL)
  const section = (): HTMLElement | null => find(doc, 'button', (name) => name === SETTINGS_TITLE)
  if (section() === null) {
    const opened =
      (await click(() => find(doc, 'button', (name) => name === ACCOUNT_MENU_LABEL), timeoutMs)) &&
      (await click(() => find(doc, '[role="menuitem"]', (name) => name.startsWith(SETTINGS_ITEM_PREFIX)), timeoutMs))
    if (!opened) return false
  }
  return (await click(section, timeoutMs)) && click(tab, timeoutMs)
}
