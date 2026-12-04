/**
 * Reads where the plugin's git checkout stands against its upstream branch: the commits it is
 * behind and ahead, the version each side's `package.json` names, and why a fast-forward is
 * refused (detached HEAD, no upstream, local commits, uncommitted changes to tracked files).
 * @module dsh-ccgui/plugin-update/checkout
 */

import { realpath } from 'node:fs/promises'
import type { Run, RunResult } from './run.ts'

/** One side of the comparison; null where it could not be read. */
export interface Revision {
  readonly version: string | null
  readonly commit: string | null
}

export interface LatestRevision extends Revision {
  readonly behind: number
  readonly ahead: number
}

/** One upstream commit the checkout does not have yet. */
export interface PendingCommit {
  readonly commit: string
  readonly subject: string
}

export type BlockedReason = 'detached' | 'no-upstream' | 'diverged' | 'dirty'

/** What {@link readCheckout} found; `state` is only `available` when a fast-forward can run. */
export interface CheckoutState {
  readonly state: 'up-to-date' | 'available' | 'blocked'
  readonly blocked?: BlockedReason
  readonly branch?: string
  readonly upstream?: string
  readonly installed: Revision
  readonly latest: LatestRevision | null
  readonly commits: readonly PendingCommit[]
}

/** Thrown with a message ready to show. */
export class PluginUpdateError extends Error {
  override name = 'PluginUpdateError'
}

const FETCH_TIMEOUT_MS = 60_000
const LOCAL_TIMEOUT_MS = 15_000
/** The tab lists the newest ones; the count says how many there are in all. */
const MAX_LISTED_COMMITS = 20
const NO_UPSTREAM = '@{u}'
/** A field separator git never prints in a subject line. */
const FIELD = '\u001f'

/** Runs git in the checkout. */
export class CheckoutGit {
  constructor(
    private readonly run: Run,
    readonly dir: string,
    private readonly env: () => Readonly<Record<string, string | undefined>>,
  ) {}

  /** Runs git; a non-zero exit is reported, not thrown. */
  exec(args: readonly string[], timeoutMs = LOCAL_TIMEOUT_MS): Promise<RunResult> {
    // HOME and the rest carry git's own config and credentials; nothing may wait on a password
    // prompt nobody sees.
    const env = { ...process.env, ...this.env(), GIT_TERMINAL_PROMPT: '0' }
    return this.run(['git', ...args], { cwd: this.dir, env, timeoutMs })
  }

  /** Runs git and returns its trimmed stdout; any other exit than 0 throws `failure` with git's reason. */
  async must(args: readonly string[], failure: string, timeoutMs?: number): Promise<string> {
    const result = await this.exec(args, timeoutMs)
    if (result.exitCode !== 0) throw new PluginUpdateError(`${failure}：${reasonOf(result)}`)
    return result.stdout.trim()
  }

  /** Trimmed stdout, or '' when git exits with anything but 0. */
  async read(args: readonly string[]): Promise<string> {
    const result = await this.exec(args)
    return result.exitCode === 0 ? result.stdout.trim() : ''
  }
}

/**
 * The tail of what git or pnpm said, for an error message.
 * @param result - the failed command.
 * @returns its last lines.
 */
export function reasonOf(result: RunResult): string {
  const text = result.stderr.trim() === '' ? result.stdout : result.stderr
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('hint:'))
  return lines.slice(-8).join('\n') || `退出码 ${String(result.exitCode)}`
}

/**
 * Read the `version` of a `package.json` text.
 * @param text - the file's content.
 * @returns the version, or null.
 */
export function versionOf(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text)
    const version = typeof parsed === 'object' && parsed !== null && 'version' in parsed ? parsed.version : undefined
    return typeof version === 'string' ? version : null
  } catch (_error: unknown) {
    // An empty or broken package.json just has no version to show.
    return null
  }
}

/**
 * Whether the folder is the root of a git checkout, as a link install from a clone is. A copy
 * pnpm unpacked into node_modules is not, even inside another repository.
 * @param git - git in the folder.
 * @returns true for the root of a checkout.
 */
export async function isCheckoutRoot(git: CheckoutGit): Promise<boolean> {
  const top = await git.read(['rev-parse', '--show-toplevel'])
  if (top === '') return false
  const [real, own] = await Promise.all([realpath(top), realpath(git.dir)])
  return real === own
}

async function pendingCommits(git: CheckoutGit): Promise<readonly PendingCommit[]> {
  const log = await git.read([
    'log',
    `--max-count=${String(MAX_LISTED_COMMITS)}`,
    `--format=%H${FIELD}%s`,
    'HEAD..@{u}',
  ])
  return log
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [commit = '', subject = ''] = line.split(FIELD)
      return { commit, subject }
    })
}

async function compare(git: CheckoutGit, installed: Revision): Promise<Omit<CheckoutState, 'state' | 'branch'>> {
  const counts = await git.must(['rev-list', '--left-right', '--count', 'HEAD...@{u}'], '比较提交失败')
  const [ahead = 0, behind = 0] = counts.split(/\s+/).map(Number)
  const latest = {
    commit: await git.must(['rev-parse', '@{u}'], '读取上游提交失败'),
    version: versionOf(await git.read(['show', '@{u}:package.json'])),
    behind,
    ahead,
  }
  const upstream = await git.read(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
  return { installed, latest, upstream, commits: behind > 0 ? await pendingCommits(git) : [] }
}

/**
 * Compare the checkout with its upstream branch.
 * @param git - git in the checkout, which must be the root of one ({@link isCheckoutRoot}).
 * @param options.fetch - ask the remote first; false compares with what was fetched before.
 * @param options.diskVersion - the version the checkout's own package.json names.
 * @returns where it stands.
 */
export async function readCheckout(
  git: CheckoutGit,
  { fetch, diskVersion }: { readonly fetch: boolean; readonly diskVersion: string | null },
): Promise<CheckoutState> {
  const installed = { version: diskVersion, commit: await git.must(['rev-parse', 'HEAD'], '读取当前提交失败') }
  const blocked = (reason: BlockedReason, extra: Partial<CheckoutState> = {}): CheckoutState => ({
    state: 'blocked',
    blocked: reason,
    installed,
    latest: null,
    commits: [],
    ...extra,
  })
  const branch = await git.read(['symbolic-ref', '--quiet', '--short', 'HEAD'])
  if (branch === '') return blocked('detached')
  const upstream = await git.read(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
  if (upstream === '' || upstream === NO_UPSTREAM) return blocked('no-upstream', { branch })
  if (fetch)
    await git.must(['fetch', '--quiet', '--no-tags', '--no-recurse-submodules'], '拉取远端失败', FETCH_TIMEOUT_MS)
  const compared = await compare(git, installed)
  const base = { ...compared, branch }
  if ((compared.latest?.behind ?? 0) === 0) return { ...base, state: 'up-to-date' }
  if ((compared.latest?.ahead ?? 0) > 0) return { ...base, state: 'blocked', blocked: 'diverged' }
  const dirty = (await git.read(['status', '--porcelain', '--untracked-files=no'])) !== ''
  return dirty ? { ...base, state: 'blocked', blocked: 'dirty' } : { ...base, state: 'available' }
}
