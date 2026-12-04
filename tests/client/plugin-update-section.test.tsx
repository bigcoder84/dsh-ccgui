// @vitest-environment jsdom
/// <reference lib="dom" />

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCliPrefs } from '../../src/client/cli-prefs.ts'
import { createCliSwitches } from '../../src/client/cli-switches.ts'
import { createFeatureSettings } from '../../src/client/feature-settings.ts'
import type { Fetch } from '../../src/client/git-post.ts'
import { createPluginUpdateApi } from '../../src/client/plugin-update-api.ts'
import type { PluginUpdateApi, PluginUpdateStatus } from '../../src/client/plugin-update-api.ts'
import { PluginUpdateSection, revisionLabel } from '../../src/client/plugin-update-section.tsx'
import { SettingsPage } from '../../src/client/settings-page.tsx'

const OLD = 'a'.repeat(40)
const NEW = 'b'.repeat(40)

const UP_TO_DATE: PluginUpdateStatus = {
  kind: 'link',
  state: 'up-to-date',
  dir: '/work/dsh-ccgui',
  branch: 'main',
  upstream: 'origin/main',
  running: { version: '1.0.6', commit: OLD },
  installed: { version: '1.0.6', commit: OLD },
  latest: { version: '1.0.6', commit: OLD, behind: 0, ahead: 0 },
  commits: [],
  reloadPending: false,
  checkedAt: '2026-12-04T00:00:00.000Z',
}

const AVAILABLE: PluginUpdateStatus = {
  ...UP_TO_DATE,
  state: 'available',
  latest: { version: '1.0.7', commit: NEW, behind: 25, ahead: 0 },
  commits: [{ commit: NEW, subject: 'feat: something new' }],
}

/** The kept check answers what `status` would, unless a test says otherwise. */
function fakeApi(overrides: Partial<PluginUpdateApi> = {}): PluginUpdateApi {
  const status = overrides.status ?? vi.fn(async () => UP_TO_DATE)
  return {
    kind: vi.fn(async () => 'link' as const),
    update: vi.fn(async () => UP_TO_DATE),
    notice: vi.fn(async () => null),
    latest: vi.fn(() => status(true)),
    ...overrides,
    status,
  }
}

afterEach(() => {
  cleanup()
})

describe('revisionLabel', () => {
  it('shows the version with the short commit, or whichever is known', () => {
    expect(revisionLabel({ version: '1.0.6', commit: OLD })).toBe('1.0.6 (aaaaaaa)')
    expect(revisionLabel({ version: null, commit: OLD })).toBe('aaaaaaa')
    expect(revisionLabel({ version: '1.0.6', commit: null })).toBe('1.0.6')
    expect(revisionLabel(null)).toBe('—')
  })
})

describe('PluginUpdateSection', () => {
  it('opens on the kept check, and asks the remote only on 检查更新', async () => {
    const status = vi.fn(async () => AVAILABLE)
    const latest = vi.fn(async () => UP_TO_DATE)
    render(<PluginUpdateSection api={fakeApi({ status, latest })} />)
    expect(await screen.findByText('已是最新')).toBeDefined()
    expect(latest).toHaveBeenCalledOnce()
    expect(status).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '检查更新' }))
    expect(await screen.findByText('有 25 个新提交')).toBeDefined()
    expect(status).toHaveBeenCalledWith(true)
  })

  it('shows where the checkout stands', async () => {
    const api = fakeApi()
    render(<PluginUpdateSection api={api} />)
    expect(screen.getByText('正在检查更新…')).toBeDefined()
    expect(await screen.findByText('已是最新')).toBeDefined()
    expect(screen.getByText('/work/dsh-ccgui')).toBeDefined()
    expect(screen.getByText('main → origin/main')).toBeDefined()
    expect(screen.getByText(/^和上游一致 · 检查于 \d{2}:\d{2}$/)).toBeDefined()
    expect(screen.getAllByText('aaaaaaa')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: '更新' })).toBeNull()
    expect(api.latest).toHaveBeenCalledOnce()
  })

  it('says a checkout ahead of its upstream needs no update', async () => {
    const ahead: PluginUpdateStatus = { ...UP_TO_DATE, latest: { version: '1.0.6', commit: NEW, behind: 0, ahead: 5 } }
    render(<PluginUpdateSection api={fakeApi({ status: vi.fn(async () => ahead) })} />)
    expect(await screen.findByText(/^本地比上游多 5 个提交，不需要更新/)).toBeDefined()
    expect(screen.queryByRole('button', { name: '更新' })).toBeNull()
  })

  it('lists the new commits and updates on click', async () => {
    const updated: PluginUpdateStatus = {
      ...UP_TO_DATE,
      installed: { version: '1.0.7', commit: NEW },
      reloadPending: true,
      updated: { from: UP_TO_DATE.installed, to: { version: '1.0.7', commit: NEW }, reinstalled: false },
    }
    const api = fakeApi({ status: vi.fn(async () => AVAILABLE), update: vi.fn(async () => updated) })
    render(<PluginUpdateSection api={api} />)
    expect(await screen.findByText('有 25 个新提交')).toBeDefined()
    expect(screen.getByText('上游的新提交（最近 1 个，共 25 个）')).toBeDefined()
    expect(screen.getByText('feat: something new')).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: '更新' }))
    expect(await screen.findByText(/已更新到 1\.0\.7 \(bbbbbbb\)/)).toBeDefined()
    expect(api.update).toHaveBeenCalledOnce()
  })

  it('says why it cannot update', async () => {
    const blocked: PluginUpdateStatus = { ...AVAILABLE, state: 'blocked', blocked: 'dirty' }
    render(<PluginUpdateSection api={fakeApi({ status: vi.fn(async () => blocked) })} />)
    expect(await screen.findByText('暂时不能更新')).toBeDefined()
    expect(screen.getByText(/^插件目录有未提交的改动，为免覆盖，请先提交或暂存。/)).toBeDefined()
    expect(screen.queryByRole('button', { name: '更新' })).toBeNull()
    cleanup()
    const failed: PluginUpdateStatus = { ...UP_TO_DATE, state: 'error', message: '拉取远端失败：timeout', latest: null }
    render(<PluginUpdateSection api={fakeApi({ status: vi.fn(async () => failed) })} />)
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringMatching(/^拉取远端失败：timeout · /),
    )
    expect(screen.getByText('检查失败')).toBeDefined()
  })

  it('offers no buttons for an install that is not a checkout', async () => {
    const unsupported: PluginUpdateStatus = { ...UP_TO_DATE, state: 'unsupported', latest: null }
    render(<PluginUpdateSection api={fakeApi({ status: vi.fn(async () => unsupported) })} />)
    expect(await screen.findByText(/插件目录不是 Git 仓库的根目录/)).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('warns when the checkout is ahead of the running plugin', async () => {
    const pending: PluginUpdateStatus = {
      ...UP_TO_DATE,
      installed: { version: '1.0.7', commit: NEW },
      reloadPending: true,
    }
    render(<PluginUpdateSection api={fakeApi({ status: vi.fn(async () => pending) })} />)
    expect(
      await screen.findByText('插件目录已在 1.0.7 (bbbbbbb)，正在运行的还是 1.0.6 (aaaaaaa)，重启 DSH 后生效。'),
    ).toBeDefined()
  })

  it('shows a failed first check with a way to try again', async () => {
    const status = vi.fn().mockRejectedValueOnce(new Error('无法连接到 DSH 服务')).mockResolvedValue(UP_TO_DATE)
    render(<PluginUpdateSection api={fakeApi({ status })} />)
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '无法连接到 DSH 服务')
    await userEvent.click(screen.getByRole('button', { name: '检查更新' }))
    expect(await screen.findByText('已是最新')).toBeDefined()
  })

  it('reads the status again without the network after a failed update', async () => {
    const status = vi.fn().mockResolvedValueOnce(AVAILABLE).mockResolvedValue(UP_TO_DATE)
    const update = vi.fn(() => Promise.reject(new Error('代码已快进到 bbbbbbb，但构建失败')))
    render(<PluginUpdateSection api={fakeApi({ status, update })} />)
    await userEvent.click(await screen.findByRole('button', { name: '更新' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '代码已快进到 bbbbbbb，但构建失败')
    await waitFor(() => {
      expect(status).toHaveBeenLastCalledWith(false)
    })
    expect(await screen.findByText('已是最新')).toBeDefined()
  })

  it('ignores answers that arrive after it closed', async () => {
    let answer: (value: PluginUpdateStatus) => void = () => undefined
    const status = vi.fn(() => new Promise<PluginUpdateStatus>((resolve) => (answer = resolve)))
    const { unmount } = render(<PluginUpdateSection api={fakeApi({ status })} />)
    unmount()
    answer(UP_TO_DATE)
    await Promise.resolve()
    expect(status).toHaveBeenCalledOnce()
  })
})

describe('createPluginUpdateApi', () => {
  it('posts to the status, update, kind, notice and latest routes', async () => {
    const fetchFn = vi.fn<Fetch>(async () => Response.json({ success: true, data: UP_TO_DATE }))
    const api = createPluginUpdateApi(fetchFn)
    expect(await api.status(false)).toEqual(UP_TO_DATE)
    await api.update()
    fetchFn.mockResolvedValueOnce(Response.json({ success: true, data: { kind: 'git' } }))
    expect(await api.kind()).toBe('git')
    fetchFn.mockResolvedValueOnce(Response.json({ success: true, data: null }))
    expect(await api.notice()).toBeNull()
    expect(await api.latest()).toEqual(UP_TO_DATE)
    expect(fetchFn.mock.calls.map(([url, init]) => [url, init.body])).toEqual([
      ['/dsh-ccgui/plugin-update/status', '{"fetch":false}'],
      ['/dsh-ccgui/plugin-update/update', '{}'],
      ['/dsh-ccgui/plugin-update/kind', '{}'],
      ['/dsh-ccgui/plugin-update/notice', '{}'],
      ['/dsh-ccgui/plugin-update/latest', '{}'],
    ])
  })
})

describe('SettingsPage', () => {
  it('puts the update above the release notes when the plugin can update itself', async () => {
    const storage = { getItem: () => null, setItem: () => undefined }
    render(
      <SettingsPage
        settings={createFeatureSettings(storage)}
        cliPrefs={createCliPrefs(storage)}
        cliSwitches={createCliSwitches(
          { read: () => new Promise(() => undefined), set: vi.fn(), adopt: vi.fn() },
          () => [],
        )}
        pluginUpdate={fakeApi()}
      />,
    )
    await userEvent.click(await screen.findByRole('tab', { name: '插件更新' }))
    expect(await screen.findByText('已是最新')).toBeDefined()
    const panel = screen.getByRole('tabpanel', { name: '插件更新' })
    const card = panel.querySelector('.dsh-ccgui-plugin-update')
    const notes = screen.getByRole('heading', { name: '版本记录' })
    expect(card?.compareDocumentPosition(notes)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })
})

describe('a plugin installed from a Git URL', () => {
  const GIT: PluginUpdateStatus = {
    ...UP_TO_DATE,
    kind: 'git',
    state: 'available',
    dir: 'https://github.com/o/dsh-ccgui.git',
    branch: undefined,
    upstream: undefined,
    running: { version: '1.0.6', commit: null },
    installed: { version: '1.0.6', commit: null },
    latest: { version: '1.0.7', commit: NEW, behind: 0, ahead: 0 },
  }

  it('offers the higher version and says how it came in', async () => {
    const updated: PluginUpdateStatus = {
      ...GIT,
      state: 'up-to-date',
      installed: { version: '1.0.7', commit: NEW },
      reloadPending: true,
      updated: {
        from: GIT.installed,
        to: { version: '1.0.7', commit: NEW },
        reinstalled: true,
        application: 'restart-required',
      },
    }
    const api = fakeApi({ status: vi.fn(async () => GIT), update: vi.fn(async () => updated) })
    render(<PluginUpdateSection api={api} />)
    expect(await screen.findByText('有新版本 1.0.7')).toBeDefined()
    expect(screen.getByText('安装来源')).toBeDefined()
    expect(screen.getByText(/^插件从 Git 链接安装/)).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: '更新' }))
    expect(await screen.findByText('已更新到 1.0.7 (bbbbbbb)。重启 DSH 后生效。')).toBeDefined()
  })

  it('cannot judge a remote without a version', async () => {
    const blocked: PluginUpdateStatus = { ...GIT, state: 'blocked', blocked: 'no-version' }
    render(<PluginUpdateSection api={fakeApi({ status: vi.fn(async () => blocked) })} />)
    expect(await screen.findByText(/^远端的 package.json 没有可比较的版本号/)).toBeDefined()
  })
})

describe('the 插件更新 tab', () => {
  const storage = { getItem: () => null, setItem: () => undefined }
  const page = (api: PluginUpdateApi) =>
    render(
      <SettingsPage
        settings={createFeatureSettings(storage)}
        cliPrefs={createCliPrefs(storage)}
        cliSwitches={createCliSwitches(
          { read: () => new Promise(() => undefined), set: vi.fn(), adopt: vi.fn() },
          () => [],
        )}
        pluginUpdate={api}
      />,
    )

  it('shows the update for a Git URL install', async () => {
    page(fakeApi({ kind: vi.fn(async () => 'git' as const) }))
    await userEvent.click(screen.getByRole('tab', { name: '插件更新' }))
    expect(await screen.findByText('已是最新')).toBeDefined()
  })

  it('leaves only the release notes for an npm install, an unknown one, and when the question fails', async () => {
    for (const kind of [
      vi.fn(async () => 'npm' as const),
      vi.fn(async () => 'unknown' as const),
      vi.fn(() => Promise.reject(new Error('offline'))),
    ]) {
      const api = fakeApi({ kind })
      page(api)
      await waitFor(() => {
        expect(kind).toHaveBeenCalled()
      })
      await Promise.resolve()
      await userEvent.click(screen.getByRole('tab', { name: '插件更新' }))
      expect(screen.getByRole('heading', { name: '版本记录' })).toBeDefined()
      expect(document.querySelector('.dsh-ccgui-plugin-update')).toBeNull()
      expect(api.latest).not.toHaveBeenCalled()
      cleanup()
    }
  })
})
