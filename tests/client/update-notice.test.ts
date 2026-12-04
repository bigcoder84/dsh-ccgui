import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginUpdateApi, PluginUpdateStatus } from '../../src/client/plugin-update-api.ts'
import {
  APPLIED_SHOWN_MS,
  NOTICE_CHECK_INTERVAL_MS,
  NOTICE_CHECK_JITTER_MS,
  UPDATE_NOTICE_STORAGE_KEY,
  createUpdateNotice,
  followUpdates,
  hasUpdateDot,
} from '../../src/client/update-notice.ts'
import type { UpdateNoticeView } from '../../src/client/update-notice.ts'

const LATEST = { version: '1.0.8', commit: 'b'.repeat(40), behind: 0, ahead: 0 }

const AVAILABLE: PluginUpdateStatus = {
  kind: 'git',
  state: 'available',
  dir: 'git+https://github.com/example/dsh-ccgui.git',
  running: { version: '1.0.7', commit: null },
  installed: { version: '1.0.7', commit: 'a'.repeat(40) },
  latest: LATEST,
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

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

function fakeApi(notice: PluginUpdateStatus | null = AVAILABLE, overrides: Partial<PluginUpdateApi> = {}) {
  return {
    kind: vi.fn(async () => 'git' as const),
    status: vi.fn(async () => AVAILABLE),
    update: vi.fn<PluginUpdateApi['update']>(overrides.update ?? (async () => updatedTo('restart-required'))),
    notice: vi.fn<PluginUpdateApi['notice']>(async () => notice),
    latest: vi.fn<PluginUpdateApi['latest']>(async () => notice ?? AVAILABLE),
  } satisfies PluginUpdateApi
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the update notice', () => {
  it('stays hidden until checked, and offers a newer Git URL install once it is', async () => {
    const notice = createUpdateNotice(fakeApi(), memory())
    expect(notice.getSnapshot()).toEqual({ phase: 'hidden' })
    await notice.check()
    expect(notice.getSnapshot()).toEqual({ phase: 'available', current: '1.0.7', latest: '1.0.8' })
  })

  it.each<[string, PluginUpdateStatus | null]>([
    ['an install that is not from a Git URL', null],
    ['a local clone', { ...AVAILABLE, kind: 'link' }],
    ['an install already up to date', { ...AVAILABLE, state: 'up-to-date' }],
    ['a check that failed', { ...AVAILABLE, state: 'error', latest: null, message: 'offline' }],
    ['a remote without a version', { ...AVAILABLE, latest: { ...LATEST, version: null } }],
  ])('stays hidden for %s', async (_case, status) => {
    const notice = createUpdateNotice(fakeApi(status), memory())
    await notice.check()
    expect(notice.getSnapshot()).toEqual({ phase: 'hidden' })
  })

  it('keeps what it showed when the check cannot be reached', async () => {
    const api = fakeApi()
    const notice = createUpdateNotice(api, memory())
    await notice.check()
    api.notice.mockRejectedValueOnce(new Error('网络错误'))
    await notice.check()
    expect(notice.getSnapshot().phase).toBe('available')
  })

  it('checks every two hours, plus a random offset drawn again each time', () => {
    expect(NOTICE_CHECK_INTERVAL_MS).toBe(2 * 60 * 60 * 1000)
    expect(NOTICE_CHECK_JITTER_MS).toBeGreaterThan(0)
  })

  it('checks on start and then after each interval and its offset, until stopped', async () => {
    const api = fakeApi()
    const offsets = [0.5, 1]
    const random = vi.fn(() => offsets.shift() ?? 0)
    const notice = createUpdateNotice(api, memory(), random)
    const stop = notice.start()
    expect(api.notice).toHaveBeenCalledTimes(1)
    const first = NOTICE_CHECK_INTERVAL_MS + NOTICE_CHECK_JITTER_MS * 0.5
    await vi.advanceTimersByTimeAsync(first - 1)
    expect(api.notice).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(api.notice).toHaveBeenCalledTimes(2)
    // The next wait draws its own offset, so windows opened together drift apart.
    const second = NOTICE_CHECK_INTERVAL_MS + NOTICE_CHECK_JITTER_MS
    await vi.advanceTimersByTimeAsync(second - 1)
    expect(api.notice).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(api.notice).toHaveBeenCalledTimes(3)
    stop()
    await vi.advanceTimersByTimeAsync(NOTICE_CHECK_INTERVAL_MS + NOTICE_CHECK_JITTER_MS)
    expect(api.notice).toHaveBeenCalledTimes(3)
  })

  it('tells its listeners when it changes', async () => {
    const notice = createUpdateNotice(fakeApi(), memory())
    const listener = vi.fn()
    const off = notice.subscribe(listener)
    await notice.check()
    expect(listener).toHaveBeenCalled()
    off()
  })
})

describe('later', () => {
  it('passes over this version only, remembered across loads', async () => {
    const storage = memory()
    const notice = createUpdateNotice(fakeApi(), storage)
    await notice.check()
    notice.dismiss()
    expect(notice.getSnapshot()).toEqual({ phase: 'hidden' })
    const again = createUpdateNotice(fakeApi(), storage)
    await again.check()
    expect(again.getSnapshot()).toEqual({ phase: 'hidden' })
    const newer = createUpdateNotice(fakeApi({ ...AVAILABLE, latest: { ...LATEST, version: '1.0.9' } }), storage)
    await newer.check()
    expect(newer.getSnapshot()).toEqual({ phase: 'available', current: '1.0.7', latest: '1.0.9' })
  })

  it('reads a corrupt or foreign entry as nothing passed over', async () => {
    for (const raw of ['{', '[]', '{"dismissed":1}']) {
      const notice = createUpdateNotice(fakeApi(), memory({ [UPDATE_NOTICE_STORAGE_KEY]: raw }))
      await notice.check()
      expect(notice.getSnapshot().phase).toBe('available')
    }
  })

  it('still hides when the browser refuses to store it', async () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('blocked')
      },
    }
    const notice = createUpdateNotice(fakeApi(), storage)
    await notice.check()
    notice.dismiss()
    expect(notice.getSnapshot()).toEqual({ phase: 'hidden' })
  })
})

describe('updating', () => {
  it('shows the update under way, then asks for a restart until acknowledged', async () => {
    let finish: (status: PluginUpdateStatus) => void = () => undefined
    const api = fakeApi(AVAILABLE, {
      update: vi.fn(
        () =>
          new Promise<PluginUpdateStatus>((resolve) => {
            finish = resolve
          }),
      ),
    })
    const storage = memory()
    const notice = createUpdateNotice(api, storage)
    await notice.check()
    const running = notice.update()
    expect(notice.getSnapshot()).toEqual({ phase: 'updating', latest: '1.0.8' })
    // A check landing mid-update does not take the progress away.
    await notice.check()
    expect(notice.getSnapshot().phase).toBe('updating')
    finish(updatedTo('restart-required'))
    await running
    expect(notice.getSnapshot()).toEqual({ phase: 'restart', version: '1.0.8' })
    notice.dismiss()
    expect(notice.getSnapshot()).toEqual({ phase: 'hidden' })
    // What the Node side remembers after the update still waits for the restart; it was seen.
    const later = createUpdateNotice(fakeApi({ ...updatedTo('restart-required'), updated: undefined }), storage)
    await later.check()
    expect(later.getSnapshot()).toEqual({ phase: 'hidden' })
  })

  it('shows a restart another window or the settings page left pending', async () => {
    const notice = createUpdateNotice(fakeApi({ ...updatedTo('restart-required'), updated: undefined }), memory())
    await notice.check()
    expect(notice.getSnapshot()).toEqual({ phase: 'restart', version: '1.0.8' })
  })

  it('says the reloaded version is in effect, then goes away on its own', async () => {
    const notice = createUpdateNotice(fakeApi(AVAILABLE, { update: vi.fn(async () => updatedTo('applied')) }), memory())
    await notice.check()
    await notice.update()
    expect(notice.getSnapshot()).toEqual({ phase: 'applied', version: '1.0.8' })
    await vi.advanceTimersByTimeAsync(APPLIED_SHOWN_MS)
    expect(notice.getSnapshot()).toEqual({ phase: 'hidden' })
  })

  it('reports a failed update, and tries again from there', async () => {
    const api = fakeApi()
    api.update.mockRejectedValueOnce(new Error('安装失败：网络超时'))
    const notice = createUpdateNotice(api, memory())
    await notice.check()
    await notice.update()
    expect(notice.getSnapshot()).toEqual({ phase: 'failed', latest: '1.0.8', message: '安装失败：网络超时' })
    await notice.update()
    expect(notice.getSnapshot()).toEqual({ phase: 'restart', version: '1.0.8' })
  })

  it('passes over a failed version on later', async () => {
    const api = fakeApi(AVAILABLE, { update: vi.fn(() => Promise.reject(new Error('boom'))) })
    const notice = createUpdateNotice(api, memory())
    await notice.check()
    await notice.update()
    notice.dismiss()
    expect(notice.getSnapshot()).toEqual({ phase: 'hidden' })
  })

  it('does nothing when there is nothing to update', async () => {
    const api = fakeApi(null)
    const notice = createUpdateNotice(api, memory())
    await notice.check()
    await notice.update()
    expect(api.update).not.toHaveBeenCalled()
  })

  it('stops the timer that hides the applied state when stopped', async () => {
    const notice = createUpdateNotice(fakeApi(AVAILABLE, { update: vi.fn(async () => updatedTo('applied')) }), memory())
    const stop = notice.start()
    await vi.advanceTimersByTimeAsync(0)
    await notice.update()
    stop()
    await vi.advanceTimersByTimeAsync(APPLIED_SHOWN_MS)
    expect(notice.getSnapshot().phase).toBe('applied')
  })
})

describe('followUpdates', () => {
  it('shows in the picker what the settings tab found, on opening or on 检查更新', async () => {
    const api = fakeApi(null)
    const notice = createUpdateNotice(api, memory())
    const followed = followUpdates(api, notice)
    await expect(followed.latest()).resolves.toEqual(AVAILABLE)
    expect(notice.getSnapshot()).toEqual({ phase: 'available', current: '1.0.7', latest: '1.0.8' })
    notice.dismiss()
    api.status.mockResolvedValueOnce({ ...AVAILABLE, latest: { ...LATEST, version: '1.0.9' } })
    await followed.status(true)
    expect(notice.getSnapshot()).toEqual({ phase: 'available', current: '1.0.7', latest: '1.0.9' })
  })

  it('takes in an update the settings tab ran', async () => {
    const api = fakeApi()
    const notice = createUpdateNotice(api, memory())
    await notice.check()
    await followUpdates(api, notice).update()
    expect(notice.getSnapshot()).toEqual({ phase: 'restart', version: '1.0.8' })
  })

  it('leaves the picker as it is for a local clone, and passes the rest through', async () => {
    const api = fakeApi(null)
    api.latest.mockResolvedValue({ ...AVAILABLE, kind: 'link' })
    const notice = createUpdateNotice(api, memory())
    const followed = followUpdates(api, notice)
    await followed.latest()
    expect(notice.getSnapshot()).toEqual({ phase: 'hidden' })
    await expect(followed.kind()).resolves.toBe('git')
    await expect(followed.notice()).resolves.toBeNull()
  })

  it('does not take a check over an update the picker is running', async () => {
    let finish: (status: PluginUpdateStatus) => void = () => undefined
    const api = fakeApi(AVAILABLE, {
      update: () =>
        new Promise<PluginUpdateStatus>((resolve) => {
          finish = resolve
        }),
    })
    const notice = createUpdateNotice(api, memory())
    await notice.check()
    const running = notice.update()
    await followUpdates(api, notice).latest()
    expect(notice.getSnapshot().phase).toBe('updating')
    finish(updatedTo('restart-required'))
    await running
  })
})

describe('hasUpdateDot', () => {
  it('marks the button while there is something to act on or watch', () => {
    const views: [UpdateNoticeView, boolean][] = [
      [{ phase: 'hidden' }, false],
      [{ phase: 'available', current: '1.0.7', latest: '1.0.8' }, true],
      [{ phase: 'updating', latest: '1.0.8' }, true],
      [{ phase: 'failed', latest: '1.0.8', message: 'x' }, true],
      [{ phase: 'applied', version: '1.0.8' }, false],
      [{ phase: 'restart', version: '1.0.8' }, false],
    ]
    expect(views.map(([view]) => hasUpdateDot(view))).toEqual(views.map(([, dot]) => dot))
  })
})
