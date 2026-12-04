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

/**
 * @param spec - a dependency spec as the profile records it.
 * @returns how it installs.
 */
export function parseSource(spec: string): ParsedSource {
  const value = spec.trim()
  if (value.startsWith('link:')) return { kind: 'link' }
  if (value === '' || value.startsWith('file:') || HOSTED_SHORTHAND.test(value) || TARBALL.test(value)) {
    return { kind: 'unknown' }
  }
  if (!GIT_SPEC.test(value)) return { kind: 'npm' }
  const hash = value.indexOf('#')
  const base = hash === -1 ? value : value.slice(0, hash)
  const fragment = hash === -1 ? '' : value.slice(hash + 1)
  const url = base.replace(/^git\+/i, '')
  // Never hand git something that reads as an option.
  if (url.startsWith('-')) return { kind: 'unknown' }
  return { kind: 'git', base, url, commit: FULL_COMMIT.test(fragment) ? fragment : null }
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
