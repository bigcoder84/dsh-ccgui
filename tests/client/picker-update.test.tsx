// @vitest-environment jsdom
/// <reference lib="dom" />

/** The plugin's update notice in the picker: the dot on the button and the strip in the popover. */

import { act, cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PluginUpdateApi, PluginUpdateStatus } from '../../src/client/plugin-update-api.ts'
import { PICKER_UPDATE_DOT_CLASS } from '../../src/client/picker/picker-styles.ts'
import { UPDATE_STRIP_CLASS } from '../../src/client/picker/update-strip.tsx'
import { createUpdateNotice } from '../../src/client/update-notice.ts'
import type { UpdateNotice } from '../../src/client/update-notice.ts'
import { openPicker, renderPicker, trigger } from '../fixtures/picker-harness.tsx'

afterEach(cleanup)

const AVAILABLE: PluginUpdateStatus = {
  kind: 'git',
  state: 'available',
  dir: 'git+https://github.com/example/dsh-ccgui.git',
  running: { version: '1.0.7', commit: null },
  installed: { version: '1.0.7', commit: 'a'.repeat(40) },
  latest: { version: '1.0.8', commit: 'b'.repeat(40), behind: 0, ahead: 0 },
  commits: [],
  reloadPending: false,
  checkedAt: '2026-12-04T00:00:00.000Z',
}

const updatedTo = (application: 'applied' | 'restart-required'): PluginUpdateStatus => ({
  ...AVAILABLE,
  state: 'up-to-date',
  installed: { version: '1.0.8', commit: 'b'.repeat(40) },
  reloadPending: application === 'restart-required',
  updated: {
    from: AVAILABLE.installed,
    to: { version: '1.0.8', commit: 'b'.repeat(40) },
    reinstalled: true,
    application,
  },
})
const RESTART = updatedTo('restart-required')

function fakeApi(update: PluginUpdateApi['update'] = async () => RESTART) {
  return {
    kind: vi.fn(async () => 'git' as const),
    status: vi.fn(async () => AVAILABLE),
    update: vi.fn<PluginUpdateApi['update']>(update),
    notice: vi.fn<PluginUpdateApi['notice']>(async () => AVAILABLE),
    latest: vi.fn<PluginUpdateApi['latest']>(async () => AVAILABLE),
  } satisfies PluginUpdateApi
}

async function checkedNotice(api: PluginUpdateApi): Promise<UpdateNotice> {
  const notice = createUpdateNotice(api, { getItem: () => null, setItem: () => undefined })
  await notice.check()
  return notice
}

const dot = (): Element | null => trigger().querySelector(`.${PICKER_UPDATE_DOT_CLASS}`)
const strip = (): HTMLElement | null => document.querySelector<HTMLElement>(`.${UPDATE_STRIP_CLASS}`)

describe('the update notice in the picker', () => {
  it('shows neither the dot nor the strip without a notice', async () => {
    const h = renderPicker()
    expect(dot()).toBeNull()
    await openPicker(h)
    expect(strip()).toBeNull()
  })

  it('flags a newer version on the button and names it in its labels', async () => {
    const notice = await checkedNotice(fakeApi())
    renderPicker({ overrides: { updateNotice: notice } })
    expect(dot()).not.toBeNull()
    expect(trigger().getAttribute('title')).toBe('选择模型和思考深度（插件有新版本 1.0.8）')
    expect(trigger().getAttribute('aria-label')).toContain('插件有新版本 1.0.8')
  })

  it('reads the notice again when the popover opens', async () => {
    const api = fakeApi()
    const notice = await checkedNotice(api)
    const h = renderPicker({ overrides: { updateNotice: notice } })
    await openPicker(h)
    expect(api.notice).toHaveBeenCalledTimes(2)
  })

  it('offers the update at the bottom of the popover and passes over it on 稍后', async () => {
    const notice = await checkedNotice(fakeApi())
    const h = renderPicker({ overrides: { updateNotice: notice } })
    await openPicker(h)
    const row = strip()
    expect(row?.textContent).toContain('插件有新版本 1.0.8')
    expect(row?.textContent).toContain('当前 1.0.7')
    if (row === null) throw new Error('no strip')
    await h.user.click(within(row).getByRole('button', { name: '稍后' }))
    expect(strip()).toBeNull()
    expect(dot()).toBeNull()
  })

  it('updates in place, shows progress, and then the restart it needs', async () => {
    let finish: (status: PluginUpdateStatus) => void = () => undefined
    const api = fakeApi(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const notice = await checkedNotice(api)
    const h = renderPicker({ overrides: { updateNotice: notice } })
    await openPicker(h)
    await h.user.click(screen.getByRole('button', { name: '更新' }))
    expect(strip()?.textContent).toContain('正在更新到 1.0.8')
    expect(strip()?.querySelector('button')).toBeNull()
    await act(async () => {
      finish(RESTART)
      await Promise.resolve()
    })
    expect(strip()?.getAttribute('data-tone')).toBe('success')
    expect(strip()?.textContent).toContain('重启 DSH 后生效')
    expect(dot()).toBeNull()
    await h.user.click(screen.getByRole('button', { name: '知道了' }))
    expect(strip()).toBeNull()
  })

  it('reports a failed update with its reason, and tries again on 重试', async () => {
    const api = fakeApi()
    api.update.mockRejectedValueOnce(new Error('git fetch 超时'))
    const notice = await checkedNotice(api)
    const h = renderPicker({ overrides: { updateNotice: notice } })
    await openPicker(h)
    await h.user.click(screen.getByRole('button', { name: '更新' }))
    expect(strip()?.getAttribute('data-tone')).toBe('error')
    expect(strip()?.textContent).toContain('更新失败，已恢复原版本')
    expect(screen.getByTitle('git fetch 超时')).toBeDefined()
    expect(dot()).not.toBeNull()
    await h.user.click(screen.getByRole('button', { name: '重试' }))
    expect(api.update).toHaveBeenCalledTimes(2)
    expect(strip()?.textContent).toContain('重启 DSH 后生效')
  })

  it('says the reloaded version is in effect', async () => {
    const notice = await checkedNotice(fakeApi(async () => updatedTo('applied')))
    const h = renderPicker({ overrides: { updateNotice: notice } })
    await openPicker(h)
    await h.user.click(screen.getByRole('button', { name: '更新' }))
    expect(strip()?.textContent).toContain('新版本已生效')
  })
})
