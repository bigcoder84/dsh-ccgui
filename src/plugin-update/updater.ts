/**
 * The plugin's own update, for the settings page's 插件更新 tab. How the plugin was installed
 * decides how it updates: a folder that is the root of a git checkout is a local clone
 * (link-install.ts); otherwise DSH's plugin manager says where it came from, and a Git URL
 * install updates through that manager (git-install.ts). An npm install is DSH's 插件 page's to
 * update, and the tab is not shown for it.
 * @module dsh-ccgui/plugin-update/updater
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CheckoutGit, PluginUpdateError, isCheckoutRoot, versionOf } from './checkout.ts'
import type { Revision } from './checkout.ts'
import { findBundle, installGit, readGitInstall } from './git-install.ts'
import type { GitInstall, PluginManager } from './git-install.ts'
import { applyLinkInstall, readLinkInstall } from './link-install.ts'
import type { Run } from './run.ts'
import { parseSource, shownSource } from './source.ts'
import { messageOf } from './status.ts'
import type { InstallKind, PluginUpdateStatus } from './status.ts'

export { PluginUpdateError } from './checkout.ts'
export type { PluginManager } from './git-install.ts'
export type { PluginUpdateStatus } from './status.ts'

export interface PluginUpdater {
  /** How the plugin was installed; asks no remote. */
  kind(): Promise<InstallKind>
  status(options: { readonly fetch: boolean }): Promise<PluginUpdateStatus>
  update(): Promise<PluginUpdateStatus>
}

export interface PluginUpdaterDeps {
  /** The folder the running plugin was loaded from. */
  readonly pluginDir: string
  readonly run: Run
  /** The environment to run git and pnpm with: the login shell's PATH, so pnpm is found. */
  readonly env: () => Readonly<Record<string, string>>
  readonly platform: NodeJS.Platform
  /** DSH's plugin manager, read per call: it is another plugin's service and may come and go. */
  readonly pluginManager?: () => PluginManager | undefined
  readonly now?: () => number
}

/** The running plugin: its package, and the commit when its folder is a checkout of its own. */
interface Loaded extends Revision {
  readonly name: string | null
  readonly checkout: boolean
}

/** How the plugin was installed, with what its update needs. */
type Install =
  | { readonly kind: 'link' }
  | { readonly kind: 'git'; readonly install: GitInstall; readonly shown: string }
  | { readonly kind: 'npm' | 'unknown' }

const BUSY = '正在更新，请稍候'
const NOT_AVAILABLE = '现在没有可以更新的版本，请先检查更新'
const NO_MANAGER = '当前 DSH 没有提供插件管理服务，无法更新'

function nameOf(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null && 'name' in parsed && typeof parsed.name === 'string'
      ? parsed.name
      : null
  } catch (_error: unknown) {
    // No readable package.json: the plugin manager cannot be asked about it by name.
    return null
  }
}

async function readLoaded(git: CheckoutGit): Promise<Loaded> {
  const text = await readFile(join(git.dir, 'package.json'), 'utf8').catch(() => '')
  const name = nameOf(text)
  const checkout = await isCheckoutRoot(git).catch(() => false)
  const commit = checkout ? await git.read(['rev-parse', 'HEAD']).catch(() => '') : ''
  return { name, version: versionOf(text), commit: commit === '' ? null : commit, checkout }
}

async function resolveInstall(loaded: Loaded, manager: PluginManager | undefined): Promise<Install> {
  if (loaded.checkout) return { kind: 'link' }
  if (manager === undefined || loaded.name === null) return { kind: 'unknown' }
  const bundle = await findBundle(manager, loaded.name).catch(() => undefined)
  const source = typeof bundle?.source === 'string' ? parseSource(bundle.source) : { kind: 'unknown' as const }
  // A `link:` to a folder that is not a checkout's root has nothing to pull either.
  if (source.kind !== 'git') return { kind: source.kind === 'npm' ? 'npm' : 'unknown' }
  const version = typeof bundle?.version === 'string' ? bundle.version : loaded.version
  const install = { ...source, enabled: bundle?.enabled !== false, version }
  return { kind: 'git', install, shown: shownSource(typeof bundle?.source === 'string' ? bundle.source : source.base) }
}

const NOT_LOADED: Loaded = { name: null, version: null, commit: null, checkout: false }

/** The updater behind the routes; one per plugin load. */
class Updater implements PluginUpdater {
  private readonly git: CheckoutGit
  /** The plugin is reloaded from scratch after its files change, so what is on disk now is what runs. */
  private readonly loaded: Promise<Loaded>
  private updating = false
  /** Set once a Git install's new version waits for a restart. */
  private restartPending = false

  constructor(private readonly deps: PluginUpdaterDeps) {
    this.git = new CheckoutGit(deps.run, deps.pluginDir, deps.env)
    this.loaded = readLoaded(this.git).catch(() => NOT_LOADED)
  }

  async kind(): Promise<InstallKind> {
    return (await this.install()).kind
  }

  status({ fetch }: { readonly fetch: boolean }): Promise<PluginUpdateStatus> {
    return this.read(fetch)
  }

  async update(): Promise<PluginUpdateStatus> {
    if (this.updating) throw new PluginUpdateError(BUSY)
    this.updating = true
    try {
      const target = await this.install()
      const current = await this.read(true, target)
      if (current.state === 'error') throw new PluginUpdateError(current.message ?? NOT_AVAILABLE)
      if (current.state !== 'available') throw new PluginUpdateError(NOT_AVAILABLE)
      return target.kind === 'git' ? await this.applyGit(current, target) : await this.applyLink(current)
    } finally {
      this.updating = false
    }
  }

  private async install(): Promise<Install> {
    return resolveInstall(await this.loaded, this.deps.pluginManager?.())
  }

  private checkedAt(): string {
    return new Date((this.deps.now ?? Date.now)()).toISOString()
  }

  /** Where the install stands; a check that fails is answered as `error`, not thrown. */
  private async read(fetch: boolean, found?: Install): Promise<PluginUpdateStatus> {
    const running = await this.loaded
    const target = found ?? (await this.install())
    const dir = target.kind === 'git' ? target.shown : this.deps.pluginDir
    const common = { kind: target.kind, dir, running, commits: [], checkedAt: this.checkedAt() }
    const fallback = { ...common, installed: running, latest: null, reloadPending: false }
    try {
      if (target.kind === 'link') return { ...common, ...(await this.readLink(fetch, running)) }
      if (target.kind !== 'git') return { ...fallback, state: 'unsupported' }
      const state = await readGitInstall(target.install, this.deps.run, this.deps.env)
      const reloadPending = this.restartPending || state.installed.version !== running.version
      return { ...common, running: { ...running, commit: null }, ...state, reloadPending }
    } catch (error: unknown) {
      return { ...fallback, state: 'error', message: messageOf(error) }
    }
  }

  private async readLink(fetch: boolean, running: Revision) {
    const disk = versionOf(await readFile(join(this.deps.pluginDir, 'package.json'), 'utf8'))
    const state = await readLinkInstall(this.git, fetch, disk)
    return { ...state, reloadPending: running.commit !== null && state.installed.commit !== running.commit }
  }

  private async applyLink(current: PluginUpdateStatus): Promise<PluginUpdateStatus> {
    const from = current.installed
    const reinstalled = await applyLinkInstall(this.git, this.deps, from, current.latest?.commit ?? '')
    const after = await this.read(false, { kind: 'link' })
    return { ...after, updated: { from, to: after.installed, reinstalled } }
  }

  private async applyGit(
    current: PluginUpdateStatus,
    target: Extract<Install, { kind: 'git' }>,
  ): Promise<PluginUpdateStatus> {
    const manager = this.deps.pluginManager?.()
    if (manager === undefined) throw new PluginUpdateError(NO_MANAGER)
    const from = current.installed
    const to = { version: current.latest?.version ?? null, commit: current.latest?.commit ?? '' }
    const name = (await this.loaded).name ?? ''
    const application = await installGit(manager, target.install, {
      name,
      version: to.version ?? '',
      commit: to.commit,
    })
    // No second network read: the manager checked that exactly this version came in.
    this.restartPending = this.restartPending || application === 'restart-required'
    const reloadPending = application === 'restart-required'
    const updated = { from, to, reinstalled: true, application }
    return { ...current, state: 'up-to-date', installed: to, checkedAt: this.checkedAt(), reloadPending, updated }
  }
}

/**
 * Create the updater; it reads what the plugin was loaded from right away.
 * @param deps - the plugin's folder, how to run commands there and DSH's plugin manager.
 * @returns the kind reader, the status reader and the updater.
 */
export function createPluginUpdater(deps: PluginUpdaterDeps): PluginUpdater {
  return new Updater(deps)
}
