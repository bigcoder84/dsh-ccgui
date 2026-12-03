import { describe, expect, it, vi } from 'vitest'
import {
  backgroundApiFor,
  createBackgroundApi,
  readRunningTasks,
} from '../../../src/client/background/background-api.ts'
import type { PostJson } from '../../../src/client/mode-api.ts'

function poster(body: unknown, status = 200): PostJson {
  return vi.fn(() =>
    Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) } as unknown as Response),
  )
}

const bodyOf = (post: PostJson): unknown => {
  const [, init] = vi.mocked(post).mock.calls[0] ?? ['', {}]
  return typeof init.body === 'string' ? JSON.parse(init.body) : undefined
}

describe('background API', () => {
  it('lists the session’s tasks, keeping only well-formed ones', async () => {
    const good = { id: 'b1', name: 'build', taskType: 'shell', state: 'running', canStop: true, startedAt: 5 }
    const ended = { ...good, id: 'b2', state: 'failed', endedAt: 9, summary: 'exit 1', description: 'npm run build' }
    const post = poster({
      success: true,
      data: { tasks: [good, ended, { ...good, state: 'paused' }, { ...good, startedAt: 'x' }, null] },
    })
    await expect(createBackgroundApi(post, 'dsh-1').list('cli-claude')).resolves.toEqual([
      good,
      { ...good, id: 'b2', state: 'failed', endedAt: 9, summary: 'exit 1', description: 'npm run build' },
    ])
    expect(vi.mocked(post).mock.calls[0]?.[0]).toBe('/dsh-ccgui/background/list')
    expect(bodyOf(post)).toEqual({ sessionId: 'dsh-1', provider: 'cli-claude' })
  })

  it('reads a missing list as empty', async () => {
    await expect(createBackgroundApi(poster({ success: true }), 'dsh-1').list('cli-claude')).resolves.toEqual([])
  })

  it('stops a task', async () => {
    const post = poster({ success: true, data: { stopped: true } })
    await expect(createBackgroundApi(post, 'dsh-1').stop('cli-claude', 'b1')).resolves.toBe(true)
    expect(bodyOf(post)).toEqual({ sessionId: 'dsh-1', provider: 'cli-claude', taskId: 'b1' })
  })

  it('reports a failure with the server’s reason, or its status', async () => {
    await expect(
      createBackgroundApi(poster({ success: false, error: 'gone' }, 502), 'dsh-1').stop('cli-claude', 'b1'),
    ).rejects.toThrow('停止后台任务失败：gone')
    const html: PostJson = () =>
      Promise.resolve({ status: 500, json: () => Promise.reject(new SyntaxError('html')) } as unknown as Response)
    await expect(createBackgroundApi(html, 'dsh-1').list('cli-claude')).rejects.toThrow('读取后台任务失败：HTTP 500')
  })

  it('reads the running counts, dropping anything that is not a count', async () => {
    const post = poster({ success: true, data: { running: { a: 2, b: 0, c: 'x' } } })
    await expect(readRunningTasks(post)).resolves.toEqual({ a: 2 })
    expect(vi.mocked(post).mock.calls[0]).toEqual(['/dsh-ccgui/background/running', { method: 'GET' }])
    await expect(readRunningTasks(poster({ success: true, data: {} }))).resolves.toEqual({})
  })

  it('keeps one API per session', () => {
    const post = poster({})
    expect(backgroundApiFor(post, 's1')).toBe(backgroundApiFor(post, 's1'))
    expect(backgroundApiFor(post, 's1')).not.toBe(backgroundApiFor(post, 's2'))
  })
})
