import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { runCommand } from '../../src/plugin-update/run.ts'
import type { Run, RunResult } from '../../src/plugin-update/run.ts'
import { PluginUpdateError, createPluginUpdater } from '../../src/plugin-update/updater.ts'
import type { PluginUpdaterDeps } from '../../src/plugin-update/updater.ts'

let root = ''
let plugin = ''
let upstream = ''

/**
 * PATH without git wrappers such as git-ai, which can add a good part of a second to every call;
 * these tests make dozens of them.
 */
const PLAIN_PATH = (process.env.PATH ?? '')
  .split(delimiter)
  .filter((dir) => !dir.includes('.git-ai'))
  .join(delimiter)
/**
 * A trace2 event target (git-ai sets one globally) lets a daemon write notes into these repositories
 * in the background, racing the copies and pushes below; switched off for every git call here.
 */
const QUIET_GIT = { PATH: PLAIN_PATH, GIT_TRACE2_EVENT: '0' }
const GIT_ENV = { ...process.env, ...QUIET_GIT, GIT_TERMINAL_PROMPT: '0' }

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV }).trim()

function commitFile(cwd: string, file: string, content: string, message: string): string {
  writeFileSync(join(cwd, file), content)
  git(cwd, 'add', file)
  git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', message)
  return git(cwd, 'rev-parse', 'HEAD')
}

const manifest = (version: string): string => JSON.stringify({ name: 'dsh-ccgui', version })

/** Publish a commit upstream, as a teammate pushing to the remote would. */
function publish(file: string, content: string, message: string): string {
  const commit = commitFile(upstream, file, content, message)
  git(upstream, 'push', '-q', 'origin', 'main')
  return commit
}

/**
 * A bare remote, a clone that publishes to it and the plugin's own clone, built once and copied
 * for each test: git can take a while to start, so the fewer calls the better. The clones name
 * their remote by a relative path, so a copy of the whole folder still points at its own.
 */
let fixture = ''
/** Several git calls; under a full parallel run, starting processes is slow. */
const FIXTURE_TIMEOUT_MS = 60_000

beforeAll(() => {
  fixture = mkdtempSync(join(tmpdir(), 'ccgui-plugin-update-fixture-'))
  const origin = join(fixture, 'remote.git')
  git(fixture, 'init', '-q', '--bare', '-b', 'main', origin)
  git(fixture, 'init', '-q', '-b', 'main', 'upstream')
  const up = join(fixture, 'upstream')
  git(up, 'remote', 'add', 'origin', '../remote.git')
  commitFile(up, 'package.json', manifest('1.0.0'), 'first')
  git(up, 'push', '-q', '-u', 'origin', 'main')
  git(fixture, 'clone', '-q', origin, 'plugin')
  git(join(fixture, 'plugin'), 'remote', 'set-url', 'origin', '../remote.git')
}, FIXTURE_TIMEOUT_MS)

afterAll(() => {
  rmSync(fixture, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ccgui-plugin-update-'))
  cpSync(fixture, root, { recursive: true })
  upstream = join(root, 'upstream')
  plugin = join(root, 'plugin')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

interface Harness {
  readonly deps: PluginUpdaterDeps
  readonly pnpmCalls: string[][]
}

/** Real git; pnpm answers with `pnpm` (exit 0 by default) and is recorded. */
function harness(
  pnpm: (args: readonly string[]) => RunResult = () => ({ exitCode: 0, stdout: '', stderr: '' }),
): Harness {
  const pnpmCalls: string[][] = []
  const run: Run = async (argv, options) => {
    if (argv[0] !== 'pnpm') return runCommand(argv, options)
    pnpmCalls.push([...argv.slice(1)])
    return pnpm(argv.slice(1))
  }
  const deps: PluginUpdaterDeps = {
    pluginDir: plugin,
    run,
    env: () => QUIET_GIT,
    platform: 'darwin',
    now: () => Date.UTC(2026, 11, 4),
  }
  return { deps, pnpmCalls }
}

describe('createPluginUpdater status', () => {
  it('reports a checkout level with its upstream as up to date', async () => {
    const status = await createPluginUpdater(harness().deps).status({ fetch: true })
    expect(status).toMatchObject({
      state: 'up-to-date',
      dir: plugin,
      branch: 'main',
      upstream: 'origin/main',
      installed: { version: '1.0.0' },
      latest: { version: '1.0.0', behind: 0, ahead: 0 },
      commits: [],
      reloadPending: false,
      checkedAt: '2026-12-04T00:00:00.000Z',
    })
  })

  it('lists the upstream commits the checkout lacks, newest first', async () => {
    const first = publish('a.txt', 'a', 'add a')
    const second = publish('package.json', manifest('1.1.0'), 'release 1.1.0')
    const status = await createPluginUpdater(harness().deps).status({ fetch: true })
    expect(status.state).toBe('available')
    expect(status.latest).toEqual({ version: '1.1.0', commit: second, behind: 2, ahead: 0 })
    expect(status.commits).toEqual([
      { commit: second, subject: 'release 1.1.0' },
      { commit: first, subject: 'add a' },
    ])
  })

  it('compares with what was fetched before when asked not to fetch', async () => {
    publish('a.txt', 'a', 'add a')
    const status = await createPluginUpdater(harness().deps).status({ fetch: false })
    expect(status.state).toBe('up-to-date')
  })

  it('does not apply to a folder that is not the root of a checkout', async () => {
    // A copy pnpm unpacked under node_modules sits inside the profile's folder, not a checkout of its own.
    const nested = join(plugin, 'node_modules', 'dsh-ccgui')
    mkdirSync(nested, { recursive: true })
    const status = await createPluginUpdater({ ...harness().deps, pluginDir: nested }).status({ fetch: true })
    expect(status).toMatchObject({ state: 'unsupported', latest: null, running: { commit: null } })
  })

  it('refuses a checkout with uncommitted changes to tracked files', async () => {
    publish('a.txt', 'a', 'add a')
    writeFileSync(join(plugin, 'package.json'), manifest('9.9.9'))
    const status = await createPluginUpdater(harness().deps).status({ fetch: true })
    expect(status).toMatchObject({ state: 'blocked', blocked: 'dirty' })
  })

  it('refuses a checkout with commits of its own', async () => {
    publish('a.txt', 'a', 'add a')
    commitFile(plugin, 'b.txt', 'b', 'local work')
    const status = await createPluginUpdater(harness().deps).status({ fetch: true })
    expect(status).toMatchObject({ state: 'blocked', blocked: 'diverged', latest: { ahead: 1, behind: 1 } })
  })

  it('refuses a detached HEAD and a branch without an upstream', async () => {
    git(plugin, 'checkout', '-q', '--detach')
    expect(await createPluginUpdater(harness().deps).status({ fetch: true })).toMatchObject({
      state: 'blocked',
      blocked: 'detached',
    })
    git(plugin, 'checkout', '-q', '-b', 'local')
    expect(await createPluginUpdater(harness().deps).status({ fetch: true })).toMatchObject({
      state: 'blocked',
      blocked: 'no-upstream',
      branch: 'local',
    })
  })

  it('reports a fetch that fails as an error with git reason', async () => {
    git(plugin, 'remote', 'set-url', 'origin', join(root, 'missing.git'))
    const status = await createPluginUpdater(harness().deps).status({ fetch: true })
    expect(status.state).toBe('error')
    expect(status.message).toMatch(/^拉取远端失败：/)
  })

  it('says a reload is pending once the checkout moved past the commit the plugin was loaded from', async () => {
    const updater = createPluginUpdater(harness().deps)
    const loadedFrom = (await updater.status({ fetch: false })).running.commit
    const moved = commitFile(plugin, 'c.txt', 'c', 'pulled by hand')
    const status = await updater.status({ fetch: false })
    expect(status.running.commit).toBe(loadedFrom)
    expect(status.installed.commit).toBe(moved)
    expect(status.reloadPending).toBe(true)
  })
})

describe('createPluginUpdater update', () => {
  it('fast-forwards, reinstalls when the manifest changed, and builds', async () => {
    const target = publish('package.json', manifest('1.1.0'), 'release 1.1.0')
    const { deps, pnpmCalls } = harness()
    const status = await createPluginUpdater(deps).update()
    expect(git(plugin, 'rev-parse', 'HEAD')).toBe(target)
    expect(pnpmCalls).toEqual([
      ['install', '--frozen-lockfile'],
      ['run', 'build'],
    ])
    expect(status).toMatchObject({
      state: 'up-to-date',
      reloadPending: true,
      updated: { from: { version: '1.0.0' }, to: { version: '1.1.0', commit: target }, reinstalled: true },
    })
  })

  it('only builds when dependencies did not change', async () => {
    publish('a.txt', 'a', 'add a')
    const { deps, pnpmCalls } = harness()
    const status = await createPluginUpdater(deps).update()
    expect(pnpmCalls).toEqual([['run', 'build']])
    expect(status.updated?.reinstalled).toBe(false)
  })

  it('says the code moved on but the build failed', async () => {
    const target = publish('a.txt', 'a', 'add a')
    const { deps } = harness(() => ({ exitCode: 1, stdout: '', stderr: 'error TS2304: Cannot find name x' }))
    const failure = createPluginUpdater(deps).update()
    await expect(failure).rejects.toBeInstanceOf(PluginUpdateError)
    await expect(failure).rejects.toThrow(`代码已快进到 ${target.slice(0, 7)}，但构建失败`)
    await expect(failure).rejects.toThrow('Cannot find name x')
  })

  it('reports a pnpm that cannot start', async () => {
    publish('a.txt', 'a', 'add a')
    const { deps } = harness()
    const run: Run = async (argv, options) => {
      if (argv[0] === 'pnpm') throw new Error('spawn pnpm ENOENT')
      return deps.run(argv, options)
    }
    await expect(createPluginUpdater({ ...deps, run }).update()).rejects.toThrow('spawn pnpm ENOENT')
  })

  it('refuses when there is nothing to update, or the check failed', async () => {
    await expect(createPluginUpdater(harness().deps).update()).rejects.toThrow('现在没有可以更新的提交')
    git(plugin, 'remote', 'set-url', 'origin', join(root, 'missing.git'))
    await expect(createPluginUpdater(harness().deps).update()).rejects.toThrow('拉取远端失败')
  })

  it('refuses a second update while one runs', async () => {
    publish('a.txt', 'a', 'add a')
    const updater = createPluginUpdater(harness().deps)
    const first = updater.update()
    await expect(updater.update()).rejects.toThrow('正在更新')
    await first
  })
})
