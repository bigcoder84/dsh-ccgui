import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { backgroundHandler, registerBackgroundRoutes } from '../src/background-route.ts'
import type { BackgroundRoutes } from '../src/background-route.ts'
import type { BackgroundTask } from '../src/session/background-tasks.ts'

const TASK: BackgroundTask = {
  id: 'b1',
  name: 'npm run build',
  taskType: 'shell',
  state: 'running',
  canStop: true,
  startedAt: 1000,
}

function routes(stop: BackgroundRoutes['stopBackgroundTask'] = () => Promise.resolve(true)) {
  return {
    backgroundTasksFor: vi.fn((sessionId: string, provider: string) =>
      sessionId === 'dsh-1' && provider === 'cli-claude' ? [TASK] : [],
    ),
    stopBackgroundTask: vi.fn(stop),
    runningBackgroundTasks: () => ({ 'dsh-1': 1 }),
  }
}

interface Call {
  readonly path: string
  readonly body?: unknown
  readonly method?: string
  readonly rejection?: 401
  readonly using?: ReturnType<typeof routes>
}

async function call({ path, body = {}, method = 'POST', rejection, using = routes() }: Call) {
  const captured = { status: 0, body: '', headers: {} as Record<string, string> }
  const res = {
    writeHead: (status: number, headers: Record<string, string>) => {
      captured.status = status
      captured.headers = headers
    },
    end: (chunk?: string) => {
      captured.body = chunk ?? ''
    },
  } as unknown as ServerResponse
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const req = Object.assign(Readable.from([Buffer.from(text)]), {
    method,
    url: `/dsh-ccgui/background/${path}`,
    headers: {},
  }) as unknown as IncomingMessage
  await backgroundHandler(using, { requestRejection: () => rejection })(req, res)
  return { status: captured.status, headers: captured.headers, json: JSON.parse(captured.body) as unknown, using }
}

const SESSION = { sessionId: 'dsh-1', provider: 'cli-claude' }

describe('background routes', () => {
  it('lists the tasks of the session the composer shows', async () => {
    expect((await call({ path: 'list', body: SESSION })).json).toEqual({ success: true, data: { tasks: [TASK] } })
    expect((await call({ path: 'list', body: { ...SESSION, provider: 'cli-codex' } })).json).toEqual({
      success: true,
      data: { tasks: [] },
    })
  })

  it('stops a task and says whether the CLI did', async () => {
    const result = await call({ path: 'stop', body: { ...SESSION, taskId: 'b1' } })
    expect(result.json).toEqual({ success: true, data: { stopped: true } })
    expect(result.using.stopBackgroundTask).toHaveBeenCalledWith('dsh-1', 'cli-claude', 'b1')
  })

  it('reports a stop the CLI failed', async () => {
    const using = routes(() => Promise.reject(new Error('gone')))
    const result = await call({ path: 'stop', body: { ...SESSION, taskId: 'b1' }, using })
    expect(result.status).toBe(502)
    expect(result.json).toEqual({ success: false, error: '停止后台任务失败：gone' })
  })

  it('counts running work by session', async () => {
    expect((await call({ path: 'running', method: 'GET' })).json).toEqual({
      success: true,
      data: { running: { 'dsh-1': 1 } },
    })
  })

  it('refuses a request the connection rejects', async () => {
    const result = await call({ path: 'list', body: SESSION, rejection: 401 })
    expect(result.status).toBe(401)
    expect(result.using.backgroundTasksFor).not.toHaveBeenCalled()
  })

  it.each([
    ['an unknown operation', { path: 'nope' }, 404],
    ['GET on a POST operation', { path: 'list', method: 'GET' }, 405],
    ['POST on the count', { path: 'running' }, 405],
    ['a body without a session', { path: 'list', body: { provider: 'cli-claude' } }, 400],
    ['a stop without a task', { path: 'stop', body: SESSION }, 400],
    ['a body that is not JSON', { path: 'list', body: '{nope' }, 400],
    ['a body too large', { path: 'list', body: { ...SESSION, pad: 'x'.repeat(5000) } }, 413],
  ])('rejects %s', async (_name, request, status) => {
    expect((await call(request)).status).toBe(status)
  })

  it('names the allowed method', async () => {
    expect((await call({ path: 'running' })).headers.allow).toBe('GET')
  })

  it('registers under its prefix', () => {
    const register = vi.fn(() => () => undefined)
    registerBackgroundRoutes({ register }, routes(), { requestRejection: () => undefined })
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ kind: 'prefix', path: '/dsh-ccgui/background' }))
  })
})
