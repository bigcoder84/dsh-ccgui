/**
 * The update of a plugin installed from a Git URL in DSH's 插件 page (e.g.
 * `https://github.com/owner/dsh-ccgui.git`, or `…#branch` to follow a branch). pnpm put the copy
 * inside the profile, so it is no checkout to pull: the followed branch's (by default the remote
 * default branch's) `package.json` is read by a shallow fetch into a temporary repository, and
 * only a higher `version` counts as new, since a release bumps it. DSH's plugin manager then
 * installs `<url>#<commit>` (or `<url>#<branch>`) over the installed copy; it checks that
 * exactly this package at this version came in and restores the profile otherwise. pnpm runs a
 * Git-hosted package's `prepare` (which builds `lib/`) only once the profile allows that exact
 * tarball, so a new version first fails with its build pending; the update then approves this
 * plugin's own build, as DSH's 插件 page does once the user allows it, and installs again.
 * @module dsh-ccgui/plugin-update/git-install
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CheckoutGit, PluginUpdateError, versionOf } from './checkout.ts'
import type { Revision } from './checkout.ts'
import type { Run } from './run.ts'
import { compareVersions } from './source.ts'
import type { Application, PluginUpdateStatus } from './status.ts'

/** One entry of `listBundles()`, as far as this module reads it. */
export interface InstalledBundle {
  readonly name?: unknown
  readonly source?: unknown
  readonly version?: unknown
  readonly enabled?: unknown
}

/** DSH's plugin manager service (`ctx.get('pluginManager')`), narrowed to the two calls made here. */
export interface PluginManager {
  listBundles(): Promise<unknown>
  installBundle(
    spec: string,
    options: {
      readonly enabled: boolean
      readonly expected: { readonly name: string; readonly version: string }
      /** Exact `allowBuilds` keys a failed install reported pending, approved before installing again. */
      readonly approvedBuilds?: readonly string[]
    },
  ): Promise<unknown>
}

/** The Git install a status was read for. */
export interface GitInstall {
  readonly base: string
  readonly url: string
  readonly commit: string | null
  /** The branch or tag the install follows, or null for the remote's default branch. */
  readonly ref: string | null
  readonly enabled: boolean
  /** The version of the copy on disk, which differs from the running one until a restart. */
  readonly version: string | null
}

const FETCH_TIMEOUT_MS = 60_000
const UNKNOWN_REASON = '未知原因'
const MAX_REASON = 800
const notInstalled = (reason: string): string => `更新没有装上，已保持原来的版本：${reason.slice(0, MAX_REASON)}`

/**
 * Find this plugin among the installed bundles.
 * @param manager - DSH's plugin manager.
 * @param name - this plugin's package name.
 * @returns its entry, or undefined when it is not listed.
 */
export async function findBundle(manager: PluginManager, name: string): Promise<InstalledBundle | undefined> {
  const bundles: unknown = await manager.listBundles()
  if (!Array.isArray(bundles)) return undefined
  return bundles.find(
    (item: unknown): item is InstalledBundle =>
      typeof item === 'object' && item !== null && 'name' in item && item.name === name,
  )
}

/** The head and version of the followed branch (or the default one), from a shallow fetch into a temporary repository. */
async function remoteHead(
  run: Run,
  env: () => Readonly<Record<string, string>>,
  install: Pick<GitInstall, 'url' | 'ref'>,
): Promise<{ readonly commit: string; readonly version: string | null }> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ccgui-update-'))
  try {
    const git = new CheckoutGit(run, dir, env)
    await git.must(['init', '--quiet'], '准备临时仓库失败')
    await git.must(
      ['fetch', '--quiet', '--depth', '1', '--no-tags', '--', install.url, install.ref ?? 'HEAD'],
      '拉取远端失败',
      FETCH_TIMEOUT_MS,
    )
    const commit = await git.must(['rev-parse', 'FETCH_HEAD'], '读取远端提交失败')
    return { commit, version: versionOf(await git.read(['show', 'FETCH_HEAD:package.json'])) }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

type GitState = Pick<PluginUpdateStatus, 'state' | 'blocked' | 'installed' | 'latest'>

/**
 * Compare the installed copy with the remote default branch.
 * @param install - the installed copy.
 * @param run - runs git.
 * @param env - the environment git runs with.
 * @returns where it stands; a remote that cannot be read throws.
 */
export async function readGitInstall(
  install: GitInstall,
  run: Run,
  env: () => Readonly<Record<string, string>>,
): Promise<GitState> {
  const installed: Revision = { version: install.version, commit: install.commit }
  const head = await remoteHead(run, env, install)
  const latest = { ...head, behind: 0, ahead: 0 }
  const order = compareVersions(head.version, install.version)
  if (order === null) return { state: 'blocked', blocked: 'no-version', installed, latest }
  return { state: order > 0 ? 'available' : 'up-to-date', installed, latest }
}

function failureOf(result: unknown): string {
  if (typeof result !== 'object' || result === null) return UNKNOWN_REASON
  const error = 'error' in result && typeof result.error === 'object' && result.error !== null ? result.error : {}
  const reason = [
    'diagnostic' in error ? error.diagnostic : undefined,
    'code' in error ? error.code : undefined,
    'application' in result ? result.application : undefined,
  ].find((value) => typeof value === 'string' && value !== '')
  return typeof reason === 'string' ? reason : UNKNOWN_REASON
}

function applicationOf(result: unknown): unknown {
  return typeof result === 'object' && result !== null && 'application' in result ? result.application : undefined
}

/**
 * The builds a failed install left pending, when every one is this plugin's own; otherwise none,
 * since approving another package's scripts is the user's call.
 */
function ownPendingBuilds(result: unknown, name: string): readonly string[] {
  const pending =
    typeof result === 'object' && result !== null && 'pendingBuilds' in result ? result.pendingBuilds : undefined
  if (!Array.isArray(pending) || pending.length === 0) return []
  const keys = pending.filter((key): key is string => typeof key === 'string')
  return keys.length === pending.length && keys.every((key) => key.startsWith(`${name}@`)) ? keys : []
}

/**
 * Have the plugin manager install the remote head over the installed copy.
 * @param manager - DSH's plugin manager.
 * @param install - the installed copy.
 * @param target - the package name and the version and commit to install.
 * @returns how the new version came in.
 * @throws PluginUpdateError when it did not; the manager has restored the profile.
 */
export async function installGit(
  manager: PluginManager,
  install: GitInstall,
  target: { readonly name: string; readonly version: string; readonly commit: string },
): Promise<Application> {
  // A followed branch stays in the spec, so the profile keeps following it; the manager still checks
  // that the expected version came in, which a branch moved on since the check would fail.
  const spec = `${install.base}#${install.ref ?? target.commit}`
  const options = { enabled: install.enabled, expected: { name: target.name, version: target.version } }
  let result: unknown = await manager.installBundle(spec, options)
  const approvedBuilds = ownPendingBuilds(result, target.name)
  if (applicationOf(result) === 'failed' && approvedBuilds.length > 0) {
    result = await manager.installBundle(spec, { ...options, approvedBuilds })
  }
  const application = applicationOf(result)
  if (application === 'applied' || application === 'restart-required') return application
  throw new PluginUpdateError(notInstalled(failureOf(result)))
}
