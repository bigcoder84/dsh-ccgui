/**
 * Reading how DSH's plugin manager says the plugin was installed (`listBundles().source`, a
 * spec pnpm accepts) and comparing versions, for the Git URL install's update.
 * @module dsh-ccgui/plugin-update/source
 */

const FULL_COMMIT = /^[0-9a-f]{40}$/
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
/** Git addresses pnpm installs from: `git+…://`, `git://`, `ssh://`, an http(s) URL, or scp-like `user@host:path`. */
const GIT_SPEC = /^(?:git\+[a-z]+:\/\/|git:\/\/|ssh:\/\/|https?:\/\/)|^[^@/:\s]+@[^:/\s]+:/i
const HOSTED_SHORTHAND = /^(?:github|gitlab|bitbucket|gist):/i
/**
 * The shorthands git can fetch over https; pnpm records a plugin installed from a GitHub link as
 * `github:owner/repo`. A gist has no owner/repo path, so it stays unknown.
 */
const HOSTED_HOSTS: Readonly<Record<string, string>> = {
  github: 'github.com',
  gitlab: 'gitlab.com',
  bitbucket: 'bitbucket.org',
}
/** `owner/repo`, neither part starting with `-`, so git never reads either as an option. */
const HOSTED_PATH = /^([A-Za-z0-9_.][A-Za-z0-9_.-]*)\/([A-Za-z0-9_.][A-Za-z0-9_.-]*?)(?:\.git)?$/
/** A tarball URL is http(s) too, but pnpm installs it from the registry's way, not git's. */
const TARBALL = /\.(?:tgz|tar\.gz)(?:[?#]|$)/i
const HTTP_USER_INFO = /^((?:git\+)?https?:\/\/)[^/@]*@/i

/** How a source spec installs. */
export type ParsedSource =
  | { readonly kind: 'link' }
  | {
      readonly kind: 'git'
      /** The spec without its `#…`. */
      readonly base: string
      /** What git fetches. */
      readonly url: string
      /** The commit the install is pinned to, or null. */
      readonly commit: string | null
    }
  | { readonly kind: 'npm' }
  | { readonly kind: 'unknown' }

/** Split `spec#fragment`, and read the fragment as a pinned commit when it is a full one. */
function splitFragment(value: string): { readonly base: string; readonly commit: string | null } {
  const hash = value.indexOf('#')
  const base = hash === -1 ? value : value.slice(0, hash)
  const fragment = hash === -1 ? '' : value.slice(hash + 1)
  return { base, commit: FULL_COMMIT.test(fragment) ? fragment : null }
}

/** A hosted shorthand: installed as written, fetched from its host over https. */
function parseHosted(value: string): ParsedSource {
  const { base, commit } = splitFragment(value)
  const colon = base.indexOf(':')
  const host = HOSTED_HOSTS[base.slice(0, colon).toLowerCase()]
  const path = HOSTED_PATH.exec(base.slice(colon + 1))
  if (host === undefined || path === null) return { kind: 'unknown' }
  return { kind: 'git', base, url: `https://${host}/${path[1] ?? ''}/${path[2] ?? ''}.git`, commit }
}

/**
 * @param spec - a dependency spec as the profile records it.
 * @returns how it installs.
 */
export function parseSource(spec: string): ParsedSource {
  const value = spec.trim()
  if (value.startsWith('link:')) return { kind: 'link' }
  if (HOSTED_SHORTHAND.test(value)) return parseHosted(value)
  if (value === '' || value.startsWith('file:') || TARBALL.test(value)) {
    return { kind: 'unknown' }
  }
  if (!GIT_SPEC.test(value)) return { kind: 'npm' }
  const { base, commit } = splitFragment(value)
  const url = base.replace(/^git\+/i, '')
  // Never hand git something that reads as an option.
  if (url.startsWith('-')) return { kind: 'unknown' }
  return { kind: 'git', base, url, commit }
}

/**
 * @param spec - a dependency spec.
 * @returns the spec without the password or token an http(s) URL may carry, for showing.
 */
export const shownSource = (spec: string): string => spec.replace(HTTP_USER_INFO, '$1')

function comparePrerelease(left: string, right: string): number {
  const a = left.split('.')
  const b = right.split('.')
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const x = a[index]
    const y = b[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const diff = /^\d+$/.test(x) && /^\d+$/.test(y) ? Number(x) - Number(y) : x.localeCompare(y)
    if (diff !== 0) return Math.sign(diff)
  }
  return 0
}

/**
 * Compare two semver versions; a pre-release sorts before its release.
 * @param a - one version.
 * @param b - the other.
 * @returns -1, 0 or 1; null when either is not a semver version.
 */
export function compareVersions(a: string | null, b: string | null): number | null {
  const x = SEMVER.exec(a ?? '')
  const y = SEMVER.exec(b ?? '')
  if (x === null || y === null) return null
  for (let index = 1; index <= 3; index += 1) {
    const diff = Number(x[index]) - Number(y[index])
    if (diff !== 0) return Math.sign(diff)
  }
  const [left, right] = [x[4], y[4]]
  if (left === right) return 0
  if (left === undefined) return 1
  if (right === undefined) return -1
  return comparePrerelease(left, right)
}
