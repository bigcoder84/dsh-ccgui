// @vitest-environment jsdom
/// <reference lib="dom" />

/** 去更新 in the picker's update strip, and the walk to the settings tab it takes. */

import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openPluginUpdateTab } from '../../src/client/open-settings.ts'
import { UpdateStrip } from '../../src/client/picker/update-strip.tsx'
import type { UpdateNotice, UpdateNoticeView } from '../../src/client/update-notice.ts'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

function noticeShowing(view: UpdateNoticeView): UpdateNotice {
  return {
    subscribe: () => () => undefined,
    getSnapshot: () => view,
    start: () => () => undefined,
    check: async () => undefined,
    dismiss: vi.fn(),
    accept: vi.fn(),
  }
}

const OFFER: UpdateNoticeView = { phase: 'available', current: '1.0.10', latest: '1.0.11' }

describe('去更新', () => {
  it('closes the picker once the settings tab is reached', async () => {
    const close = vi.fn()
    const openSettings = vi.fn(async () => true)
    render(<UpdateStrip notice={noticeShowing(OFFER)} close={close} openSettings={openSettings} />)
    await userEvent.click(screen.getByRole('button', { name: '去更新' }))
    expect(openSettings).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
  })

  it('says where to go when the walk there fails, and keeps the picker open', async () => {
    const close = vi.fn()
    render(<UpdateStrip notice={noticeShowing(OFFER)} close={close} openSettings={async () => false} />)
    await userEvent.click(screen.getByRole('button', { name: '去更新' }))
    expect(await screen.findByText('没能打开设置，请到「设置 › CC GUI 设置 › 插件更新」更新')).toBeDefined()
    expect(close).not.toHaveBeenCalled()
  })

  it('is not offered on a pending restart', () => {
    render(<UpdateStrip notice={noticeShowing({ phase: 'restart', version: '1.0.11' })} close={vi.fn()} />)
    expect(screen.queryByRole('button', { name: '去更新' })).toBeNull()
  })
})

/** A stand-in for DSH's account menu and settings dialog: each click adds what the next step needs. */
function host(): { readonly tab: () => HTMLElement | null } {
  const add = (html: string): void => {
    document.body.insertAdjacentHTML('beforeend', html)
  }
  add('<button aria-label="账号菜单" id="menu"></button>')
  document.getElementById('menu')?.addEventListener('click', () => {
    add('<div role="menuitem" id="settings">设置 ⌘,</div>')
    document.getElementById('settings')?.addEventListener('click', () => {
      add('<div role="dialog"><button id="section"><svg></svg>CC GUI 设置</button></div>')
      document.getElementById('section')?.addEventListener('click', () => {
        add('<button role="tab" id="update">插件更新</button>')
      })
    })
  })
  return { tab: () => document.getElementById('update') }
}

describe('openPluginUpdateTab', () => {
  it('walks the account menu, 设置, the section and the tab', async () => {
    const { tab } = host()
    await expect(openPluginUpdateTab(document, 500)).resolves.toBe(true)
    expect(tab()).not.toBeNull()
  })

  it('goes straight to the section when the dialog is already open', async () => {
    document.body.innerHTML = '<button id="section">CC GUI 设置</button>'
    document.getElementById('section')?.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<button role="tab">插件更新</button>')
    })
    await expect(openPluginUpdateTab(document, 500)).resolves.toBe(true)
  })

  it('answers false when the host has no account menu', async () => {
    await expect(openPluginUpdateTab(document, 60)).resolves.toBe(false)
  })
})
