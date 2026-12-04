import { describe, expect, it, vi } from 'vitest'
import { NOTICE_MAX_AGE_MS, withUpdateNotice } from '../../src/plugin-update/notice.ts'
import type { InstallKind, PluginUpdateStatus } from '../../src/plugin-update/status.ts'
import type { PluginUpdater } from '../../src/plugin-update/updater.ts'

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

const UPDATED: PluginUpdateStatus = {
  ...AVAILABLE,
  state: 'up-to-date',
  installed: { version: '1.0.8', commit: 'b'.repeat(40) },
  reloadPending: true,
  updated: {
    from: AVAILABLE.installed,
    to: { version: '1.0.8', commit: 'b'.repeat(40) },
    reinstalled: true,
    application: 'restart-required',
  },
}

function fakeUpdater(kind: InstallKind = 'git', status: PluginUpdateStatus = AVAILABLE) {
  return {
    kind: vi.fn(async () => kind),
    status: vi.fn(async () => status),
    update: vi.fn(async () => UPDATED),
  } satisfies PluginUpdater
}

function clock(start = 0) {
  let time = start
  return {
    now: () => time,
    advance: (ms: number) => {
      time += ms
    },
  }
}

describe('withUpdateNotice', () => {
  it('answers nothing, and asks no remote, for an install that is not from a Git URL', async () => {
    const updater = fakeUpdater('link')
    const notice = withUpdateNotice(updater)
    await expect(notice.notice()).resolves.toBeNull()
    expect(updater.status).not.toHaveBeenCalled()
  })

  it('checks the remote once every two hours at most, and again once they are up', async () => {
    expect(NOTICE_MAX_AGE_MS).toBe(2 * 60 * 60 * 1000)
    const updater = fakeUpdater()
    const time = clock()
    const notice = withUpdateNotice(updater, time.now)
    await expect(notice.notice()).resolves.toEqual(AVAILABLE)
    time.advance(NOTICE_MAX_AGE_MS - 1)
    await notice.notice()
    expect(updater.status).toHaveBeenCalledTimes(1)
    expect(updater.status).toHaveBeenCalledWith({ fetch: true })
    time.advance(1)
    await notice.notice()
    expect(updater.status).toHaveBeenCalledTimes(2)
  })

  it('shares one check between windows that ask at the same time', async () => {
    const updater = fakeUpdater()
    const notice = withUpdateNotice(updater)
    await Promise.all([notice.notice(), notice.notice(), notice.notice()])
    expect(updater.status).toHaveBeenCalledTimes(1)
  })

  it('takes in a check the settings page ran, but not a read without the network', async () => {
    const updater = fakeUpdater()
    const time = clock()
    const notice = withUpdateNotice(updater, time.now)
    await notice.status({ fetch: false })
    expect(updater.status).toHaveBeenCalledTimes(1)
    await notice.notice()
    expect(updater.status).toHaveBeenCalledTimes(2)
    await notice.status({ fetch: true })
    await notice.notice()
    expect(updater.status).toHaveBeenCalledTimes(3)
  })

  it('remembers what an update left behind, without the update itself', async () => {
    const updater = fakeUpdater()
    const notice = withUpdateNotice(updater)
    await expect(notice.update()).resolves.toEqual(UPDATED)
    const { updated: _updated, ...after } = UPDATED
    await expect(notice.notice()).resolves.toEqual(after)
    expect(updater.status).not.toHaveBeenCalled()
  })

  it('tries again on the next request after a check that threw', async () => {
    const updater = fakeUpdater()
    updater.status.mockRejectedValueOnce(new Error('boom'))
    const notice = withUpdateNotice(updater)
    await expect(notice.notice()).rejects.toThrow('boom')
    await expect(notice.notice()).resolves.toEqual(AVAILABLE)
  })

  it('answers the settings tab from the same kept check, for a local clone too', async () => {
    const link = { ...AVAILABLE, kind: 'link' as const }
    const updater = fakeUpdater('link', link)
    const time = clock()
    const notice = withUpdateNotice(updater, time.now)
    await expect(notice.latest()).resolves.toEqual(link)
    await expect(notice.latest()).resolves.toEqual(link)
    expect(updater.status).toHaveBeenCalledTimes(1)
    // The picker's notice is still only for a Git URL install.
    await expect(notice.notice()).resolves.toBeNull()
    time.advance(NOTICE_MAX_AGE_MS)
    await notice.latest()
    expect(updater.status).toHaveBeenCalledTimes(2)
  })

  it('shares one kept check between the settings tab and the picker', async () => {
    const updater = fakeUpdater()
    const notice = withUpdateNotice(updater)
    await notice.latest()
    await notice.notice()
    expect(updater.status).toHaveBeenCalledTimes(1)
  })

  it('passes the kind through', async () => {
    await expect(withUpdateNotice(fakeUpdater('npm')).kind()).resolves.toBe('npm')
  })
})
