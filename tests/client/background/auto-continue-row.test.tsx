// @vitest-environment jsdom
/// <reference lib="dom" />

import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AutoContinueRow } from '../../../src/client/background/auto-continue-row.tsx'
import { createBackgroundSettingsApi } from '../../../src/client/background/settings-api.ts'
import type { BackgroundSettingsApi } from '../../../src/client/background/settings-api.ts'
import type { PostJson } from '../../../src/client/mode-api.ts'

afterEach(cleanup)

function row(api: Partial<BackgroundSettingsApi> = {}) {
  const full: BackgroundSettingsApi = {
    read: vi.fn(() => Promise.resolve({ autoContinue: false })),
    save: vi.fn((next: { autoContinue: boolean }) => Promise.resolve(next)),
    ...api,
  }
  render(
    <ul>
      <AutoContinueRow api={full} />
    </ul>,
  )
  return full
}

const toggle = () => screen.getByRole('switch', { name: '后台任务结束后自动续话' })

describe('AutoContinueRow', () => {
  it('shows the saved choice, and saves a change', async () => {
    const api = row()
    await vi.waitFor(() => {
      expect(toggle().getAttribute('aria-checked')).toBe('false')
    })
    await userEvent.setup().click(toggle())
    expect(api.save).toHaveBeenCalledWith({ autoContinue: true })
    await vi.waitFor(() => {
      expect(toggle().getAttribute('aria-checked')).toBe('true')
    })
  })

  it('cannot be switched before the saved choice is known', () => {
    row({ read: () => new Promise(() => undefined) })
    expect(toggle().hasAttribute('disabled') || toggle().getAttribute('aria-disabled') === 'true').toBe(true)
  })

  it('says why when reading or saving fails', async () => {
    row({ read: () => Promise.reject(new Error('读取设置失败：HTTP 500')) })
    expect(await screen.findByText('读取设置失败：HTTP 500')).not.toBeNull()
    cleanup()
    row({ save: () => Promise.reject(new Error('保存设置失败：disk full')) })
    await vi.waitFor(() => {
      expect(toggle().getAttribute('aria-checked')).toBe('false')
    })
    await userEvent.setup().click(toggle())
    expect(await screen.findByText('保存设置失败：disk full')).not.toBeNull()
    expect(toggle().getAttribute('aria-checked')).toBe('false')
  })
})

describe('background settings API', () => {
  function poster(body: unknown, status = 200): PostJson {
    return vi.fn(() =>
      Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) } as unknown as Response),
    )
  }

  it('reads and saves through the background route', async () => {
    const read = poster({ success: true, data: { autoContinue: true } })
    await expect(createBackgroundSettingsApi(read).read()).resolves.toEqual({ autoContinue: true })
    expect(vi.mocked(read).mock.calls[0]).toEqual(['/dsh-ccgui/background/settings', { method: 'GET' }])
    const save = poster({ success: true, data: { autoContinue: false } })
    await expect(createBackgroundSettingsApi(save).save({ autoContinue: false })).resolves.toEqual({
      autoContinue: false,
    })
    const [url, init] = vi.mocked(save).mock.calls[0] ?? ['', {}]
    expect(url).toBe('/dsh-ccgui/background/save')
    expect(init.body).toBe('{"autoContinue":false}')
  })

  it('reports the server’s reason, or its status', async () => {
    await expect(
      createBackgroundSettingsApi(poster({ success: false, error: 'disk full' }, 500)).save({ autoContinue: true }),
    ).rejects.toThrow('保存设置失败：disk full')
    const html: PostJson = () =>
      Promise.resolve({ status: 502, json: () => Promise.reject(new SyntaxError('html')) } as unknown as Response)
    await expect(createBackgroundSettingsApi(html).read()).rejects.toThrow('读取设置失败：HTTP 502')
  })
})
