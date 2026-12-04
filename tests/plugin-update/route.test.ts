import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { PLUGIN_UPDATE_ROUTE } from '../../src/constants.ts'
import { runCommand } from '../../src/plugin-update/run.ts'
import { pluginUpdateHandler, registerPluginUpdateRoute } from '../../src/plugin-update/route.ts'
import { PluginUpdateError } from '../../src/plugin-update/updater.ts'
import type { PluginUpdateStatus } from '../../src/plugin-update/updater.ts'
import type { NoticeUpdater } from '../../src/plugin-update/notice.ts'

const STATUS: PluginUpdateStatus = {
  kind: 'link',
  state: 'up-to-date',
  dir: '/plugin',
  running: { version: '1.0.0', commit: 'a'.repeat(40) },
  installed: { version: '1.0.0', commit: 'a'.repeat(40) },
  latest: { version: '1.0.0', commit: 'a'.repeat(40), behind: 0, ahead: 0 },
  commits: [],
  reloadPending: false,
  checkedAt: '2026-12-04T00:00:00.000Z',
}

class FakeResponse extends EventEmitter {
  status = 0
  body = ''
  headers: Record<string, string> = {}
  writeHead(status: number, headers: Record<string, string> = {}): this {
    this.status = status
    this.headers = headers
    return this
  }
  end(chunk?: string): this {
    this.body = chunk ?? ''
    return this
  }
  json(): { success: boolean; data?: unknown; error?: string } {
    return JSON.parse(this.body) as { success: boolean; data?: unknown; error?: string }
  }
}

function request(path: string, body: string, method = 'POST'): IncomingMessage {
  return Object.assign(Readable.from([Buffer.from(body)]), { url: path, method, headers: {} }) as IncomingMessage
}

function fakeUpdater(overrides: Partial<NoticeUpdater> = {}): NoticeUpdater {
  return {
    kind: vi.fn(async () => 'link' as const),
    status: vi.fn(async () => STATUS),
    update: vi.fn(async () => STATUS),
    notice: vi.fn(async () => null),
    latest: vi.fn(async () => STATUS),
    ...overrides,
  }
}

async function call(
  updater: NoticeUpdater,
  path: string,
  body = '{}',
  options: { method?: string; rejection?: 401 | 403; warn?: (message: string) => void } = {},
): Promise<FakeResponse> {
  const res = new FakeResponse()
  const handler = pluginUpdateHandler(
    updater,
    { requestRejection: () => options.rejection },
    options.warn ?? (() => undefined),
  )
  await handler(request(path, body, options.method), res as unknown as ServerResponse)
  return res
}

describe('pluginUpdateHandler', () => {
  it('reads the status, fetching unless told not to', async () => {
    const updater = fakeUpdater()
    const res = await call(updater, `${PLUGIN_UPDATE_ROUTE}/status`)
    expect(res.status).toBe(200)
    expect(res.json()).toEqual({ success: true, data: STATUS })
    await call(updater, `${PLUGIN_UPDATE_ROUTE}/status`, '{"fetch":false}')
    expect(updater.status).toHaveBeenNthCalledWith(1, { fetch: true })
    expect(updater.status).toHaveBeenNthCalledWith(2, { fetch: false })
  })

  it('says how the plugin was installed', async () => {
    const res = await call(fakeUpdater({ kind: vi.fn(async () => 'git' as const) }), `${PLUGIN_UPDATE_ROUTE}/kind`)
    expect(res.json()).toEqual({ success: true, data: { kind: 'git' } })
  })

  it('reads the notice, which is null for an install that is not from a Git URL', async () => {
    const res = await call(fakeUpdater(), `${PLUGIN_UPDATE_ROUTE}/notice`)
    expect(res.json()).toEqual({ success: true, data: null })
    const git = await call(fakeUpdater({ notice: vi.fn(async () => STATUS) }), `${PLUGIN_UPDATE_ROUTE}/notice`)
    expect(git.json()).toEqual({ success: true, data: STATUS })
  })

  it('reads the kept check for the settings tab', async () => {
    const updater = fakeUpdater()
    const res = await call(updater, `${PLUGIN_UPDATE_ROUTE}/latest`)
    expect(res.json()).toEqual({ success: true, data: STATUS })
    expect(updater.latest).toHaveBeenCalledOnce()
    expect(updater.status).not.toHaveBeenCalled()
  })

  it('runs the update', async () => {
    const updater = fakeUpdater()
    const res = await call(updater, `${PLUGIN_UPDATE_ROUTE}/update`)
    expect(res.json().success).toBe(true)
    expect(updater.update).toHaveBeenCalledOnce()
  })

  it('answers a refused update with 409 and its message', async () => {
    const updater = fakeUpdater({ update: vi.fn(() => Promise.reject(new PluginUpdateError('正在更新，请稍候'))) })
    const res = await call(updater, `${PLUGIN_UPDATE_ROUTE}/update`)
    expect(res.status).toBe(409)
    expect(res.json()).toEqual({ success: false, error: '正在更新，请稍候' })
  })

  it('logs and answers 500 for anything unexpected', async () => {
    const warn = vi.fn()
    const updater = fakeUpdater({ status: vi.fn(() => Promise.reject(new Error('boom'))) })
    const res = await call(updater, `${PLUGIN_UPDATE_ROUTE}/status`, '{}', { warn })
    expect(res.status).toBe(500)
    expect(warn).toHaveBeenCalledWith('ccgui: plugin update failed: boom')
  })

  it('rejects bad requests', async () => {
    const updater = fakeUpdater()
    expect((await call(updater, `${PLUGIN_UPDATE_ROUTE}/status`, '{"fetch":"yes"}')).status).toBe(400)
    expect((await call(updater, `${PLUGIN_UPDATE_ROUTE}/status`, '[1]')).status).toBe(400)
    expect((await call(updater, `${PLUGIN_UPDATE_ROUTE}/status`, 'not json')).json().error).toBe('请求格式不正确')
    expect((await call(updater, `${PLUGIN_UPDATE_ROUTE}/other`)).status).toBe(400)
    expect((await call(updater, `${PLUGIN_UPDATE_ROUTE}/status`, 'x'.repeat(5000))).status).toBe(413)
  })

  it('checks trust and method before anything else', async () => {
    const updater = fakeUpdater()
    expect((await call(updater, `${PLUGIN_UPDATE_ROUTE}/update`, '{}', { rejection: 403 })).status).toBe(403)
    const get = await call(updater, `${PLUGIN_UPDATE_ROUTE}/status`, '', { method: 'GET' })
    expect(get.status).toBe(405)
    expect(get.headers.allow).toBe('POST')
    expect(updater.update).not.toHaveBeenCalled()
    expect(updater.status).not.toHaveBeenCalled()
  })
})

describe('registerPluginUpdateRoute', () => {
  it('serves the prefix route', () => {
    const dispose = vi.fn()
    const register = vi.fn(() => dispose)
    const off = registerPluginUpdateRoute({ register }, { requestRejection: () => undefined }, fakeUpdater(), vi.fn())
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ kind: 'prefix', path: PLUGIN_UPDATE_ROUTE }))
    expect(off).toBe(dispose)
  })
})

describe('runCommand', () => {
  const options = { cwd: process.cwd(), env: process.env, timeoutMs: 10_000 }

  it('reports the exit code of a command that fails', async () => {
    const ok = await runCommand(['git', '--version'], options)
    expect(ok.exitCode).toBe(0)
    expect(ok.stdout).toMatch(/^git version/)
    const failed = await runCommand(['git', 'no-such-subcommand'], options)
    expect(failed.exitCode).not.toBe(0)
  })

  it('rejects when the program cannot start', async () => {
    await expect(runCommand(['ccgui-no-such-program'], options)).rejects.toThrow('ccgui-no-such-program 运行失败')
  })
})
