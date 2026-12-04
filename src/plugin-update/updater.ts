/**
 * The plugin's own update from git, for the settings page's 插件更新 tab. It applies to a plugin
 * installed from a local clone (`link:<dir>` in the DSH profile), whose folder is the root of a
 * git checkout: fetch, fast-forward to the upstream branch, reinstall dependencies when the
 * manifest or lockfile changed, then build `lib/`, which is not committed. DSH reloads a plugin
 * whose files changed, so the new build usually takes over at once; a restart covers the rest.
 *
 * A copy installed from npm or a Git URL lives inside the profile's node_modules and is not a
 * checkout; DSH's own 插件 page updates those.
 * @module dsh-ccgui/plugin-update/updater
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startOnWindows } from '../windows-command.ts'
import { CheckoutGit, PluginUpdateError, isCheckoutRoot, readCheckout, reasonOf, versionOf } from './checkout.ts'
import type { BlockedReason, CheckoutState, LatestRevision, PendingCommit, Revision } from './checkout.ts'
import type { Run } from './run.ts'

export { PluginUpdateError } from './checkout.ts'

export interface PluginUpdateStatus {
  readonly state: 'up-to-date' | 'available' | 'blocked' | 'error' | 'unsupported'
  readonly blocked?: BlockedReason
  /** Why a check failed (`error`). */
  readonly message?: string
  /** The plugin's folder. */
  readonly dir: string
  readonly branch?: string
  readonly upstream?: string
  /** The commit this plugin was loaded from, or null when it is not a checkout. */
  readonly running: Revision
  readonly installed: Revision
  readonly latest: LatestRevision | null
  readonly commits: readonly PendingCommit[]
  /** The checkout is on another commit than the running plugin was loaded from. */
  readonly reloadPending: boolean
  readonly checkedAt: string
  /** Only on the answer to an update. */
  readonly updated?: { readonly from: Revision; readonly to: Revision; readonly reinstalled: boolean }
}

export interface PluginUpdater {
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
  readonly now?: () => number
}

/** One pnpm step after the fast-forward. */
interface PnpmStep {
  readonly args: readonly string[]
  readonly label: string
  readonly timeoutMs: number
}

const INSTALL_STEP: PnpmStep = { args: ['install', '--frozen-lockfile'], label: '安装依赖', timeoutMs: 5 * 60_000 }
const BUILD_STEP: PnpmStep = { args: ['run', 'build'], label: '构建', timeoutMs: 5 * 60_000 }
const MERGE_TIMEOUT_MS = 60_000
/** A change to either means the installed dependencies may no longer match. */
const DEPENDENCY_FILES = ['package.json', 'pnpm-lock.yaml']
const BUSY = '正在更新，请稍候'
const NOT_AVAILABLE = '现在没有可以更新的提交，请先检查更新'
const builtFailed = (commit: string, step: string, reason: string): string =>
  `代码已快进到 ${commit.slice(0, 7)}，但${step}失败，插件还在用旧的构建：${reason}\n请在插件目录运行 pnpm install && pnpm run build，再重启 DSH。`

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * Run one pnpm step in the plugin's folder; CI keeps pnpm from asking anything.
 * @throws PluginUpdateError saying the code moved on but the build did not.
 */
async function runPnpm(deps: PluginUpdaterDeps, step: PnpmStep, commit: string): Promise<void> {
  const env = { ...process.env, ...deps.env() }
  const { argv } = startOnWindows({ argv: ['pnpm', ...step.args], env: deps.env() }, deps.platform, env)
  const result = await deps
    .run(argv, { cwd: deps.pluginDir, env: { ...env, CI: '1' }, timeoutMs: step.timeoutMs })
    .catch((error: unknown) => ({ exitCode: -1, stdout: '', stderr: messageOf(error) }))
  if (result.exitCode !== 0) throw new PluginUpdateError(builtFailed(commit, step.label, reasonOf(result)))
}

const diskVersion = async (dir: string): Promise<string | null> =>
  versionOf(await readFile(join(dir, 'package.json'), 'utf8').catch(() => ''))

/** The revision the plugin is loaded from; no commit unless its folder is a checkout of its own. */
async function readLoaded(git: CheckoutGit): Promise<Revision> {
  const version = await diskVersion(git.dir)
  const checkout = await isCheckoutRoot(git).catch(() => false)
  const commit = checkout ? await git.read(['rev-parse', 'HEAD']).catch(() => '') : ''
  return { version, commit: commit === '' ? null : commit }
}

/** Where the checkout stands; a check that fails is answered as `error`, not thrown. */
async function readStatus(
  git: CheckoutGit,
  running: Revision,
  fetch: boolean,
  now: number,
): Promise<PluginUpdateStatus> {
  const common = { dir: git.dir, running, commits: [], checkedAt: new Date(now).toISOString() }
  const fallback = { ...common, installed: running, latest: null, reloadPending: false }
  if (!(await isCheckoutRoot(git).catch(() => false))) return { ...fallback, state: 'unsupported' }
  try {
    const checkout: CheckoutState = await readCheckout(git, { fetch, diskVersion: await diskVersion(git.dir) })
    const reloadPending = running.commit !== null && checkout.installed.commit !== running.commit
    return { ...common, ...checkout, reloadPending }
  } catch (error: unknown) {
    return { ...fallback, state: 'error', message: messageOf(error) }
  }
}

/**
 * Create the updater; it reads the commit the plugin was loaded from right away.
 * @param deps - the plugin's folder and how to run commands there.
 * @returns the status reader and the updater.
 */
export function createPluginUpdater(deps: PluginUpdaterDeps): PluginUpdater {
  const { pluginDir, run, now = Date.now } = deps
  const git = new CheckoutGit(run, pluginDir, deps.env)
  // The plugin is reloaded from scratch after its files change, so what is on disk now is what runs.
  const loaded = readLoaded(git)
  let updating = false
  const read = async (fetch: boolean): Promise<PluginUpdateStatus> => readStatus(git, await loaded, fetch, now())

  async function apply(current: PluginUpdateStatus): Promise<PluginUpdateStatus> {
    const from = current.installed
    const target = current.latest?.commit ?? ''
    await git.must(['merge', '--ff-only', '--quiet', target], '快进合并失败', MERGE_TIMEOUT_MS)
    const changed = await git.read(['diff', '--name-only', from.commit ?? target, target, '--', ...DEPENDENCY_FILES])
    const reinstalled = changed !== ''
    if (reinstalled) await runPnpm(deps, INSTALL_STEP, target)
    await runPnpm(deps, BUILD_STEP, target)
    const after = await read(false)
    return { ...after, updated: { from, to: after.installed, reinstalled } }
  }

  async function update(): Promise<PluginUpdateStatus> {
    if (updating) throw new PluginUpdateError(BUSY)
    updating = true
    try {
      const current = await read(true)
      if (current.state === 'error') throw new PluginUpdateError(current.message ?? NOT_AVAILABLE)
      if (current.state !== 'available') throw new PluginUpdateError(NOT_AVAILABLE)
      return await apply(current)
    } finally {
      updating = false
    }
  }

  return { status: ({ fetch }) => read(fetch), update }
}
