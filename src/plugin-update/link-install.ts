/**
 * The update of a plugin installed from a local clone (`link:<dir>` in the DSH profile), whose
 * folder is the root of a git checkout: fetch, fast-forward to the upstream branch, reinstall
 * dependencies when the manifest or lockfile changed, then build `lib/`, which is not
 * committed. DSH reloads a plugin whose files changed, so the new build usually takes over at
 * once; a restart covers the rest.
 * @module dsh-ccgui/plugin-update/link-install
 */

import { startOnWindows } from '../windows-command.ts'
import { PluginUpdateError, readCheckout, reasonOf } from './checkout.ts'
import type { CheckoutGit, CheckoutState, Revision } from './checkout.ts'
import type { Run } from './run.ts'
import { messageOf } from './status.ts'

/** How to run pnpm in the plugin's folder. */
export interface PnpmDeps {
  readonly run: Run
  readonly env: () => Readonly<Record<string, string>>
  readonly platform: NodeJS.Platform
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
const builtFailed = (commit: string, step: string, reason: string): string =>
  `代码已快进到 ${commit.slice(0, 7)}，但${step}失败，插件还在用旧的构建：${reason}\n请在插件目录运行 pnpm install && pnpm run build，再重启 DSH。`

/**
 * Run one pnpm step in the plugin's folder; CI keeps pnpm from asking anything.
 * @throws PluginUpdateError saying the code moved on but the build did not.
 */
async function runPnpm(deps: PnpmDeps, dir: string, step: PnpmStep, commit: string): Promise<void> {
  const env = { ...process.env, ...deps.env() }
  const { argv } = startOnWindows({ argv: ['pnpm', ...step.args], env: deps.env() }, deps.platform, env)
  const result = await deps
    .run(argv, { cwd: dir, env: { ...env, CI: '1' }, timeoutMs: step.timeoutMs })
    .catch((error: unknown) => ({ exitCode: -1, stdout: '', stderr: messageOf(error) }))
  if (result.exitCode !== 0) throw new PluginUpdateError(builtFailed(commit, step.label, reasonOf(result)))
}

/**
 * Compare the checkout with its upstream branch.
 * @param git - git in the plugin's folder, the root of a checkout.
 * @param fetch - ask the remote first.
 * @param diskVersion - the version the checkout's package.json names.
 * @returns where it stands; a check that fails throws.
 */
export function readLinkInstall(git: CheckoutGit, fetch: boolean, diskVersion: string | null): Promise<CheckoutState> {
  return readCheckout(git, { fetch, diskVersion })
}

/**
 * Fast-forward to the upstream commit the check saw, reinstall when dependencies changed, and build.
 * @param git - git in the plugin's folder.
 * @param pnpm - how to run pnpm there.
 * @param from - the revision before.
 * @param target - the upstream commit.
 * @returns whether dependencies were reinstalled.
 */
export async function applyLinkInstall(
  git: CheckoutGit,
  pnpm: PnpmDeps,
  from: Revision,
  target: string,
): Promise<boolean> {
  await git.must(['merge', '--ff-only', '--quiet', target], '快进合并失败', MERGE_TIMEOUT_MS)
  const changed = await git.read(['diff', '--name-only', from.commit ?? target, target, '--', ...DEPENDENCY_FILES])
  const reinstalled = changed !== ''
  if (reinstalled) await runPnpm(pnpm, git.dir, INSTALL_STEP, target)
  await runPnpm(pnpm, git.dir, BUILD_STEP, target)
  return reinstalled
}
