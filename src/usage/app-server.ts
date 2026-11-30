/**
 * Short-lived `codex app-server` JSON-RPC sessions. The Codex CLI owns authentication
 * (including token refresh); this module only asks it for rate limits and, after explicit
 * confirmation, to spend one banked reset. No model turn is ever started.
 * @module dsh-ccgui/usage/app-server
 */

import { spawn } from 'node:child_process'
import type { SpawnOptions } from 'node:child_process'
import { access, constants, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import type { Env } from './usage-types.ts'

const SESSION_TIMEOUT_MS = 20_000
const KILL_GRACE_MS = 1_000
const MAX_LINE_BYTES = 1024 * 1024
const METHOD_NOT_FOUND = -32601
const CLIENT_INFO = { name: 'dsh-provider-usage', title: 'DSH provider usage', version: '0.1.0' }
// What the CLI needs to find its login and reach the network; Harness secrets and API-key
// overrides (which would switch Codex away from the ChatGPT login) stay behind.
const ENV_KEYS = [
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'CODEX_HOME',
  'XDG_CONFIG_HOME',
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'https_proxy',
  'http_proxy',
  'no_proxy',
  'all_proxy',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
]
const SYSTEM_PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']

/** A failure with a code the callers branch on (`codex-missing`, `rejected`, `timeout`). */
class AppServerError extends Error {
  override name = 'AppServerError'

  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message)
  }
}

/** The `code` of anything thrown, whatever built it. */
export function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}

/** The parts of a child process the session uses. */
interface AppServerChild {
  readonly pid?: number | undefined
  readonly exitCode: number | null
  readonly signalCode: string | null
  readonly stdin: {
    write(chunk: string, callback: (error?: Error | null) => void): unknown
    end(): unknown
    on(event: 'error', listener: (error: Error) => void): unknown
  }
  readonly stdout: {
    setEncoding?(encoding: BufferEncoding): unknown
    on(event: 'data', listener: (chunk: string) => void): unknown
  }
  readonly stderr?: { resume(): unknown } | null
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'exit', listener: () => void): unknown
  once(event: 'exit', listener: () => void): unknown
  kill(signal: NodeJS.Signals): boolean
}

type SpawnAppServer = (binary: string, args: string[], options: SpawnOptions) => AppServerChild
export type AppServerCall = (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>

export interface AppServerOptions {
  readonly env?: Env
  readonly home?: string
  readonly spawnImpl?: SpawnAppServer
  readonly findBinary?: (env: Env, home: string) => Promise<string | null>
  readonly timeoutMs?: number
}

export type AppServer = <T>(fn: (call: AppServerCall) => Promise<T>, options?: AppServerOptions) => Promise<T>

/** Well-known install locations first; PATH only contributes absolute entries, last. */
export function codexBinaryCandidates(env: Env, home: string): string[] {
  const fixed = [
    join(home, '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
  ]
  const fromPath = (env.PATH ?? '').split(delimiter).filter((dir) => isAbsolute(dir))
  return [...new Set([...fixed, ...fromPath])].map((dir) => join(dir, 'codex'))
}

export function appServerEnv(env: Env, home: string, binaryDir: string): Record<string, string> {
  const picked = Object.fromEntries(
    ENV_KEYS.flatMap((key) => {
      const value = env[key]
      return value ? [[key, value]] : []
    }),
  )
  // An npm-installed `codex` is a node script; its own directory usually holds that node.
  const path = [...new Set([binaryDir, ...SYSTEM_PATH].filter(Boolean))].join(':')
  return { ...picked, HOME: home, PATH: path }
}

export async function findCodexBinary(env: Env, home: string): Promise<string | null> {
  for (const candidate of codexBinaryCandidates(env, home)) {
    try {
      await access(candidate, constants.X_OK)
    } catch (_error: unknown) {
      // Not installed here; try the next location.
      continue
    }
    return realpath(candidate)
  }
  return null
}

const spawnAppServer: SpawnAppServer = (binary, args, options) =>
  spawn(binary, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] })

interface Waiter {
  resolve(value: unknown): void
  reject(error: Error): void
}

/** The JSON-RPC exchange over one child's stdio. */
class RpcSession {
  private readonly pending = new Map<number, Waiter>()
  private readonly failure = Promise.withResolvers<never>()
  private nextId = 0
  private buffer = ''
  private stopped = false

  constructor(private readonly child: AppServerChild) {
    this.failure.promise.catch((_error: unknown) => {
      // Observed through the race in withAppServer; a failure after it settled is moot.
    })
  }

  /** Rejects once the session fails, so the caller can race it against the work. */
  get failed(): Promise<never> {
    return this.failure.promise
  }

  get closed(): boolean {
    return this.stopped
  }

  fail(cause: unknown): void {
    const error = cause instanceof Error ? cause : new Error(String(cause))
    for (const waiter of this.pending.values()) waiter.reject(error)
    this.pending.clear()
    this.failure.reject(error)
  }

  write(message: object): void {
    if (this.stopped) return
    this.child.stdin.write(`${JSON.stringify(message)}\n`, (error) => {
      if (error) this.fail(error)
    })
  }

  request(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
    if (this.stopped) return Promise.reject(new Error('app-server session closed'))
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.write({ id, method, params })
    })
  }

  receive(chunk: string): void {
    this.buffer += chunk
    if (this.buffer.length > MAX_LINE_BYTES) {
      this.fail(new Error('codex app-server line too long'))
      return
    }
    let index
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      if (line) this.onLine(line)
    }
  }

  close(): void {
    this.stopped = true
    for (const waiter of this.pending.values()) waiter.reject(new Error('app-server session closed'))
    this.pending.clear()
  }

  private onLine(line: string): void {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch (_error: unknown) {
      // Not a JSON-RPC line (a log, say): nothing waits on it.
      return
    }
    if (typeof message !== 'object' || message === null) return
    const { id, method, error, result } = message as Record<string, unknown>
    if (typeof method === 'string' && id !== undefined) {
      // Approvals and interactive login need a person; this probe cannot service them.
      this.write({
        id,
        error: { code: METHOD_NOT_FOUND, message: 'Interactive requests are unsupported by this usage probe.' },
      })
      return
    }
    const waiter = typeof id === 'number' ? this.pending.get(id) : undefined
    if (!waiter || typeof id !== 'number') return
    this.pending.delete(id)
    if (error !== undefined) waiter.reject(new AppServerError('codex app-server rejected the request', 'rejected'))
    else waiter.resolve(result)
  }
}

function signalGroup(child: AppServerChild, name: NodeJS.Signals): void {
  try {
    if (child.pid) {
      process.kill(-child.pid, name)
      return
    }
  } catch (_error: unknown) {
    // The group is gone: try the child itself.
  }
  try {
    child.kill(name)
  } catch (_error: unknown) {
    // Already exited.
  }
}

function teardown(child: AppServerChild): void {
  try {
    child.stdin.end()
  } catch (_error: unknown) {
    // Already closed.
  }
  signalGroup(child, 'SIGTERM')
  const killTimer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) signalGroup(child, 'SIGKILL')
  }, KILL_GRACE_MS)
  killTimer.unref()
  child.once('exit', () => {
    clearTimeout(killTimer)
  })
}

function wire(child: AppServerChild, session: RpcSession): void {
  child.on('error', (error) => {
    session.fail(error)
  })
  child.stdin.on('error', (error) => {
    session.fail(error)
  })
  child.stderr?.resume()
  child.on('exit', () => {
    if (!session.closed) session.fail(new Error('codex app-server exited'))
  })
  child.stdout.setEncoding?.('utf8')
  child.stdout.on('data', (chunk) => {
    session.receive(chunk)
  })
}

/**
 * Run `fn(call)` against a fresh app-server and always tear the process down. Server-initiated
 * requests (approvals, interactive login) are refused: this probe cannot service them.
 */
export async function withAppServer<T>(
  fn: (call: AppServerCall) => Promise<T>,
  options: AppServerOptions = {},
): Promise<T> {
  const env = options.env ?? process.env
  const home = options.home ?? homedir()
  const binary = await (options.findBinary ?? findCodexBinary)(env, home)
  if (!binary) throw new AppServerError('codex CLI not found', 'codex-missing')
  // Own process group, so teardown also reaches a native binary launched by an npm `codex` script.
  const child = (options.spawnImpl ?? spawnAppServer)(binary, ['app-server'], {
    cwd: home,
    env: appServerEnv(env, home, dirname(binary)),
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
  })
  const session = new RpcSession(child)
  wire(child, session)
  const timer = setTimeout(() => {
    session.fail(new AppServerError('codex app-server timed out', 'timeout'))
  }, options.timeoutMs ?? SESSION_TIMEOUT_MS)
  try {
    const work = (async () => {
      await session.request('initialize', { clientInfo: CLIENT_INFO, capabilities: { experimentalApi: true } })
      session.write({ method: 'initialized' })
      return fn((method, params) => session.request(method, params))
    })()
    return await Promise.race([session.failed, work])
  } finally {
    clearTimeout(timer)
    session.close()
    teardown(child)
  }
}
