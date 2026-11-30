import { EventEmitter } from 'node:events'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { SpawnOptions } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import {
  appServerEnv,
  codexBinaryCandidates,
  errorCode,
  findCodexBinary,
  withAppServer,
} from '../../src/usage/app-server.ts'
import type { AppServerOptions } from '../../src/usage/app-server.ts'

type Message = Record<string, unknown>
type Respond = (message: Message, reply: (body: Message) => void) => void

/** A fake `codex app-server`: answers requests via `respond(message, reply)`. */
class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  exitCode: number | null = null
  signalCode: string | null = null
  readonly written: Message[] = []
  readonly signals: string[] = []
  spawned: { binary: string; args: string[]; options: SpawnOptions } | undefined

  constructor(respond: Respond) {
    super()
    let buffer = ''
    this.stdin.on('data', (chunk: Buffer) => {
      buffer += chunk.toString()
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const message = JSON.parse(buffer.slice(0, index)) as Message
        buffer = buffer.slice(index + 1)
        this.written.push(message)
        respond(message, (body) => this.stdout.write(`${JSON.stringify(body)}\n`))
      }
    })
  }

  recordSpawn(binary: string, args: string[], options: SpawnOptions): this {
    this.spawned = { binary, args, options }
    return this
  }

  kill(signal: NodeJS.Signals): boolean {
    this.signals.push(signal)
    this.signalCode = signal
    this.emit('exit', null, signal)
    return true
  }
}

const options = (child: FakeChild, extra: AppServerOptions = {}): AppServerOptions => ({
  env: { PATH: '/usr/bin', USER: 'u', DEEPSEEK_API_KEY: 'secret', OPENAI_API_KEY: 'sk', CODEX_HOME: '/c' },
  home: '/home/u',
  findBinary: async () => '/opt/codex/bin/codex',
  spawnImpl: (binary, args, spawnOptions) => child.recordSpawn(binary, args, spawnOptions),
  ...extra,
})

describe('codex app-server session', () => {
  it('initializes, runs requests, refuses server-initiated prompts, then terminates the CLI', async () => {
    const child = new FakeChild((message, reply) => {
      if (message.method === 'initialize') reply({ id: message.id, result: {} })
      if (message.method === 'account/rateLimits/read') {
        // A server-side request in the middle (e.g. an approval) must be refused, not hang the probe.
        reply({ id: 99, method: 'item/approval', params: {} })
        reply({ id: message.id, result: { accountId: 'a' } })
      }
    })
    const result = await withAppServer((call) => call('account/rateLimits/read', {}), options(child))
    expect(result).toEqual({ accountId: 'a' })
    expect(child.spawned?.args).toEqual(['app-server'])
    expect(child.spawned?.binary).toBe('/opt/codex/bin/codex')
    expect(child.written.map((m) => m.method ?? `reply:${String(m.id)}`)).toEqual([
      'initialize',
      'initialized',
      'account/rateLimits/read',
      'reply:99',
    ])
    expect(child.written.find((m) => m.id === 99)?.error).toMatchObject({ code: -32601 })
    expect(child.signals).toEqual(['SIGTERM'])
    const env = child.spawned?.options.env ?? {}
    expect(env.DEEPSEEK_API_KEY).toBeUndefined()
    expect(env.OPENAI_API_KEY).toBeUndefined()
    expect([env.HOME, env.CODEX_HOME, env.USER]).toEqual(['/home/u', '/c', 'u'])
    expect(env.PATH?.startsWith('/opt/codex/bin:')).toBe(true)
    expect(child.spawned?.options.detached).toBe(true)
  })

  it('a JSON-RPC error rejects; a silent CLI times out; both still kill the process', async () => {
    const rejecting = new FakeChild((message, reply) => {
      if (message.method === 'initialize') reply({ id: message.id, result: {} })
      else if (message.id) reply({ id: message.id, error: { code: 1, message: 'nope' } })
    })
    await expect(withAppServer((call) => call('account/rateLimits/read'), options(rejecting))).rejects.toMatchObject({
      code: 'rejected',
    })
    expect(rejecting.signals).toEqual(['SIGTERM'])

    const silent = new FakeChild(() => undefined)
    await expect(withAppServer((call) => call('x'), options(silent, { timeoutMs: 30 }))).rejects.toMatchObject({
      code: 'timeout',
    })
    expect(silent.signals).toEqual(['SIGTERM'])
  })

  it('an exiting CLI fails the session; a missing CLI is reported without spawning', async () => {
    const dying: FakeChild = new FakeChild((message) => {
      if (message.method === 'initialize') setImmediate(() => dying.emit('exit', 1, null))
    })
    await expect(withAppServer((call) => call('x'), options(dying))).rejects.toThrow(/exited/)
    let spawned = false
    const missing = withAppServer((call) => call('x'), {
      findBinary: async () => null,
      spawnImpl: () => {
        spawned = true
        return new FakeChild(() => undefined)
      },
    })
    await expect(missing).rejects.toMatchObject({ code: 'codex-missing' })
    expect(spawned).toBe(false)
  })

  it('ignores noise and unknown replies, and fails on an endless line or a broken pipe', async () => {
    const noisy = new FakeChild((message, reply) => {
      if (message.method !== 'initialize') return
      noisy.stdout.write('not json\n\n42\n')
      reply({ id: 12345, result: 'stray' })
      reply({ id: message.id, result: {} })
    })
    await expect(withAppServer(async () => 'done', options(noisy))).resolves.toBe('done')

    const flood = new FakeChild(() => {
      flood.stdout.write('x'.repeat(1024 * 1024 + 1))
    })
    await expect(withAppServer((call) => call('x'), options(flood))).rejects.toThrow(/too long/)

    const broken = new FakeChild(() => undefined)
    broken.stdin.write = ((_chunk: string, callback: (error?: Error | null) => void) => {
      callback(new Error('EPIPE'))
      return false
    }) as typeof broken.stdin.write
    await expect(withAppServer((call) => call('x'), options(broken))).rejects.toThrow(/EPIPE/)

    const crashed = new FakeChild(() => {
      crashed.emit('error', 'spawn failed')
    })
    await expect(withAppServer((call) => call('x'), options(crashed))).rejects.toThrow(/spawn failed/)
  })

  it('binary lookup prefers fixed dirs and ignores relative PATH entries', async () => {
    const candidates = codexBinaryCandidates({ PATH: '.:bin:/custom/bin' }, '/home/u')
    expect(candidates[0]).toBe('/home/u/.local/bin/codex')
    expect(candidates.at(-1)).toBe('/custom/bin/codex')
    expect(candidates.every((path) => path.startsWith('/'))).toBe(true)
    expect(appServerEnv({}, '/h', '/x').PATH?.split(':')[0]).toBe('/x')
    await expect(findCodexBinary({ PATH: '' }, '/nonexistent-home-for-test')).resolves.toSatisfy(
      (found: string | null) => found === null || found.endsWith('codex'),
    )
  })

  it('reads an error code from anything thrown', () => {
    expect([errorCode({ code: 'x' }), errorCode(new Error('y')), errorCode(null)]).toEqual(['x', undefined, undefined])
  })
})

/** A real `codex app-server` stand-in: a Node script that answers over stdio. */
function fakeCodexBinary(ignoreTerm: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), 'usage-codex-'))
  const binary = join(dir, 'codex')
  const script = `#!${process.execPath}
${ignoreTerm ? "process.on('SIGTERM', () => {})" : ''}
let buffer = ''
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let index
  while ((index = buffer.indexOf('\\n')) >= 0) {
    const message = JSON.parse(buffer.slice(0, index))
    buffer = buffer.slice(index + 1)
    if (message.id === undefined) continue
    const result = message.method === 'initialize' ? {} : { pid: process.pid, home: process.env.HOME }
    process.stdout.write(JSON.stringify({ id: message.id, result }) + '\\n')
  }
})
setInterval(() => {}, 1000)
`
  writeFileSync(binary, script, { mode: 0o755 })
  return binary
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (_error: unknown) {
    return false
  }
}

describe.skipIf(process.platform === 'win32')('codex app-server process', () => {
  it('spawns the CLI in its own group, finds it on PATH, and stops it after the session', async () => {
    const binary = fakeCodexBinary(false)
    const home = mkdtempSync(join(tmpdir(), 'usage-home-'))
    const env = { PATH: dirname(binary) }
    expect(await findCodexBinary(env, home)).toBe(realpathSync(binary))
    const result = (await withAppServer((call) => call('account/rateLimits/read'), { env, home })) as {
      pid: number
      home: string
    }
    expect(result.home).toBe(home)
    await vi.waitFor(() => {
      expect(alive(result.pid)).toBe(false)
    })
  })

  it('kills a CLI that ignores SIGTERM once the grace period ends', async () => {
    const binary = fakeCodexBinary(true)
    const result = (await withAppServer((call) => call('account/rateLimits/read'), {
      env: {},
      home: tmpdir(),
      findBinary: async () => binary,
    })) as { pid: number }
    expect(alive(result.pid)).toBe(true)
    await vi.waitFor(
      () => {
        expect(alive(result.pid)).toBe(false)
      },
      { timeout: 5_000 },
    )
  })
})
