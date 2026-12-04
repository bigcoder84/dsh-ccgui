import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findBundle, installGit } from '../../src/plugin-update/git-install.ts'
import { runCommand } from '../../src/plugin-update/run.ts'
import { createPluginUpdater } from '../../src/plugin-update/updater.ts'
import type { PluginManager, PluginUpdaterDeps } from '../../src/plugin-update/updater.ts'
import { QUIET_GIT, commitFile, git, manifest } from './git-fixture.ts'

let root = ''
let remote = ''
let upstream = ''
/** The copy pnpm put into the profile: no checkout of its own. */
let copy = ''

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ccgui-git-install-'))
  remote = join(root, 'remote.git')
  upstream = join(root, 'upstream')
  copy = join(root, 'profile', 'node_modules', 'dsh-ccgui')
  git(root, 'init', '-q', '--bare', '-b', 'main', remote)
  git(root, 'init', '-q', '-b', 'main', upstream)
  git(upstream, 'remote', 'add', 'origin', remote)
  mkdirSync(copy, { recursive: true })
  writeFileSync(join(copy, 'package.json'), manifest('1.0.0'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** Publish a version to the remote's default branch. */
function release(version: string | undefined): string {
  const commit = commitFile(upstream, 'package.json', manifest(version), `release ${version ?? 'nothing'}`)
  git(upstream, 'push', '-q', 'origin', 'main')
  return commit
}

const spec = (): string => `git+file://${remote}`

/** A plugin manager that lists the copy as installed from `source` and answers installs with `answer`. */
function fakeManager(source: string, answer: unknown = { application: 'applied' }) {
  return {
    listBundles: vi.fn(async () => [{ name: 'other' }, { name: 'dsh-ccgui', source, version: '1.0.0', enabled: true }]),
    installBundle: vi.fn<PluginManager['installBundle']>(async () => answer),
  }
}

function deps(manager: PluginManager | undefined): PluginUpdaterDeps {
  return {
    pluginDir: copy,
    run: runCommand,
    env: () => QUIET_GIT,
    platform: 'darwin',
    pluginManager: () => manager,
    now: () => Date.UTC(2026, 11, 4),
  }
}

describe('a plugin installed from a Git URL', () => {
  it('is told apart from an npm install and from a host without a plugin manager', async () => {
    expect(await createPluginUpdater(deps(fakeManager(spec()))).kind()).toBe('git')
    expect(await createPluginUpdater(deps(fakeManager('1.0.0'))).kind()).toBe('npm')
    expect(await createPluginUpdater(deps(fakeManager('file:../x'))).kind()).toBe('unknown')
    expect(await createPluginUpdater(deps(undefined)).kind()).toBe('unknown')
    const npm = await createPluginUpdater(deps(fakeManager('1.0.0'))).status({ fetch: true })
    expect(npm).toMatchObject({ kind: 'npm', state: 'unsupported' })
  })

  it('finds a higher version on the remote default branch and installs that commit', async () => {
    const head = release('1.1.0')
    const manager = fakeManager(`${spec()}#${'a'.repeat(40)}`)
    const updater = createPluginUpdater(deps(manager))
    const status = await updater.status({ fetch: true })
    expect(status).toMatchObject({
      kind: 'git',
      state: 'available',
      dir: spec() + '#' + 'a'.repeat(40),
      installed: { version: '1.0.0', commit: 'a'.repeat(40) },
      latest: { version: '1.1.0', commit: head },
    })
    const updated = await updater.update()
    expect(manager.installBundle).toHaveBeenCalledWith(`${spec()}#${head}`, {
      enabled: true,
      expected: { name: 'dsh-ccgui', version: '1.1.0' },
    })
    expect(updated).toMatchObject({
      state: 'up-to-date',
      reloadPending: false,
      installed: { version: '1.1.0', commit: head },
      updated: { application: 'applied', from: { version: '1.0.0' }, to: { version: '1.1.0' } },
    })
  })

  it('follows the branch the install names, and keeps it when updating', async () => {
    release('1.1.0')
    git(upstream, 'checkout', '-q', '-b', 'dev')
    const dev = commitFile(upstream, 'package.json', manifest('1.2.0'), 'release 1.2.0 on dev')
    git(upstream, 'push', '-q', 'origin', 'dev')
    const manager = fakeManager(`${spec()}#dev`)
    const updater = createPluginUpdater(deps(manager))
    expect(await updater.status({ fetch: true })).toMatchObject({
      state: 'available',
      latest: { version: '1.2.0', commit: dev },
    })
    await updater.update()
    expect(manager.installBundle).toHaveBeenCalledWith(`${spec()}#dev`, {
      enabled: true,
      expected: { name: 'dsh-ccgui', version: '1.2.0' },
    })
  })

  it('says a restart is due when the manager could not reload the plugin', async () => {
    release('1.1.0')
    const updater = createPluginUpdater(deps(fakeManager(spec(), { application: 'restart-required' })))
    expect(await updater.update()).toMatchObject({ reloadPending: true, updated: { application: 'restart-required' } })
    expect((await updater.status({ fetch: true })).reloadPending).toBe(true)
  })

  it('keeps the old version and says why when the install fails', async () => {
    release('1.1.0')
    const failed = { application: 'failed', error: { code: 'operation-error', diagnostic: 'ERR_PNPM_FETCH_404' } }
    await expect(createPluginUpdater(deps(fakeManager(spec(), failed))).update()).rejects.toThrow(
      '更新没有装上，已保持原来的版本：ERR_PNPM_FETCH_404',
    )
    await expect(createPluginUpdater(deps(fakeManager(spec(), 'nonsense'))).update()).rejects.toThrow('未知原因')
  })

  it('counts only a higher version, and cannot judge a remote without one', async () => {
    release('1.0.0')
    expect(await createPluginUpdater(deps(fakeManager(spec()))).status({ fetch: true })).toMatchObject({
      state: 'up-to-date',
    })
    release(undefined)
    expect(await createPluginUpdater(deps(fakeManager(spec()))).status({ fetch: true })).toMatchObject({
      state: 'blocked',
      blocked: 'no-version',
    })
  })

  it('reports a remote it cannot read', async () => {
    const status = await createPluginUpdater(deps(fakeManager(`git+file://${join(root, 'missing.git')}`))).status({
      fetch: true,
    })
    expect(status.state).toBe('error')
    expect(status.message).toMatch(/^拉取远端失败：/)
  })

  it('refuses to update once the plugin manager is gone', async () => {
    release('1.1.0')
    const manager = fakeManager(spec())
    let present = true
    const updater = createPluginUpdater({ ...deps(manager), pluginManager: () => (present ? manager : undefined) })
    const read = vi.spyOn(manager, 'listBundles').mockImplementation(async () => {
      present = false
      return [{ name: 'dsh-ccgui', source: spec(), version: '1.0.0', enabled: true }]
    })
    await expect(updater.update()).rejects.toThrow('没有提供插件管理服务')
    expect(read).toHaveBeenCalled()
  })
})

describe('findBundle', () => {
  it('reads nothing from a listing that is not a list', async () => {
    const manager = { listBundles: async () => ({}), installBundle: vi.fn() }
    expect(await findBundle(manager, 'dsh-ccgui')).toBeUndefined()
  })
})

describe('installGit', () => {
  const install = {
    base: 'github:o/dsh-ccgui',
    url: 'https://github.com/o/dsh-ccgui.git',
    commit: null,
    ref: null,
    enabled: true,
    version: '1.0.8',
  }
  const target = { name: 'dsh-ccgui', version: '1.0.9', commit: 'c'.repeat(40) }
  const ownBuild = 'dsh-ccgui@https://codeload.github.com/o/dsh-ccgui/tar.gz/' + 'c'.repeat(40)
  const notAllowed = {
    application: 'failed',
    error: { code: 'operation-error', diagnostic: 'ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED' },
    pendingBuilds: [ownBuild],
  }
  const managerAnswering = (...answers: unknown[]) => ({
    listBundles: async () => [],
    installBundle: vi.fn<PluginManager['installBundle']>(async () => answers.shift()),
  })

  it('approves its own build script once pnpm asks, and installs again', async () => {
    const manager = managerAnswering(notAllowed, { application: 'applied' })
    await expect(installGit(manager, install, target)).resolves.toBe('applied')
    expect(manager.installBundle).toHaveBeenCalledTimes(2)
    expect(manager.installBundle).toHaveBeenLastCalledWith(`github:o/dsh-ccgui#${target.commit}`, {
      enabled: true,
      expected: { name: 'dsh-ccgui', version: '1.0.9' },
      approvedBuilds: [ownBuild],
    })
  })

  it('never approves another package, and says why the install failed', async () => {
    const other = { ...notAllowed, pendingBuilds: [ownBuild, 'esbuild@0.25.0'] }
    const manager = managerAnswering(other)
    await expect(installGit(manager, install, target)).rejects.toThrow('ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED')
    expect(manager.installBundle).toHaveBeenCalledOnce()
  })

  it('tries the approval once, and reports the second failure', async () => {
    const manager = managerAnswering(notAllowed, notAllowed)
    await expect(installGit(manager, install, target)).rejects.toThrow('更新没有装上')
    expect(manager.installBundle).toHaveBeenCalledTimes(2)
  })

  it('does not retry a failure with nothing awaiting approval', async () => {
    for (const pendingBuilds of [undefined, [], 'dsh-ccgui@x', [1]]) {
      const manager = managerAnswering({ ...notAllowed, pendingBuilds })
      await expect(installGit(manager, install, target)).rejects.toThrow('更新没有装上')
      expect(manager.installBundle).toHaveBeenCalledOnce()
    }
  })
})
