/**
 * scripts/prepare.mjs: what `prepare` does in a checkout versus in the source archive pnpm
 * downloads when the plugin is installed from a GitHub URL (no `.git`, no `lib/`).
 */

import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'prepare.mjs')
const HOOKS_MARKER = 'lefthook-ran'

let dirs: string[] = []

afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  dirs = []
})

/** A package folder whose build writes the entry, with a stand-in `lefthook` on PATH. */
function makePackage(): { dir: string; bin: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ccgui-prepare-'))
  const bin = mkdtempSync(join(tmpdir(), 'ccgui-prepare-bin-'))
  dirs = [...dirs, dir, bin]
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'node build.mjs' } }))
  writeFileSync(
    join(dir, 'build.mjs'),
    "import { mkdirSync, writeFileSync } from 'node:fs'\nmkdirSync('lib', { recursive: true })\nwriteFileSync('lib/index.js', '')\n",
  )
  const lefthook = join(bin, 'lefthook')
  writeFileSync(lefthook, `#!/bin/sh\ntouch ${HOOKS_MARKER}\n`)
  chmodSync(lefthook, 0o755)
  return { dir, bin }
}

function prepare(dir: string, bin: string): void {
  const PATH = [bin, process.env.PATH ?? ''].join(delimiter)
  copyFileSync(SCRIPT, join(dir, 'prepare.mjs'))
  execFileSync(process.execPath, ['prepare.mjs'], { cwd: dir, env: { ...process.env, PATH }, stdio: 'pipe' })
}

describe('prepare script', () => {
  it('builds lib and skips the Git hooks in a source archive without .git', () => {
    const { dir, bin } = makePackage()

    prepare(dir, bin)

    expect(existsSync(join(dir, 'lib', 'index.js'))).toBe(true)
    expect(existsSync(join(dir, HOOKS_MARKER))).toBe(false)
  })

  it('installs the Git hooks in a checkout and leaves an existing build alone', () => {
    const { dir, bin } = makePackage()
    mkdirSync(join(dir, '.git'))
    mkdirSync(join(dir, 'lib'))
    writeFileSync(join(dir, 'lib', 'index.js'), 'built')
    rmSync(join(dir, 'build.mjs'))

    prepare(dir, bin)

    expect(existsSync(join(dir, HOOKS_MARKER))).toBe(true)
  })

  it('accepts the .git file a worktree has', () => {
    const { dir, bin } = makePackage()
    writeFileSync(join(dir, '.git'), 'gitdir: elsewhere\n')

    prepare(dir, bin)

    expect(existsSync(join(dir, HOOKS_MARKER))).toBe(true)
    expect(existsSync(join(dir, 'lib', 'index.js'))).toBe(true)
  })
})
