/**
 * Git for the plugin update tests: real repositories in temporary folders, kept quiet.
 */

import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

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
 * in the background, racing the copies and pushes the tests make; switched off for every git call.
 */
export const QUIET_GIT = { PATH: PLAIN_PATH, GIT_TRACE2_EVENT: '0' }
const GIT_ENV = { ...process.env, ...QUIET_GIT, GIT_TERMINAL_PROMPT: '0' }

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV }).trim()

export function commitFile(cwd: string, file: string, content: string, message: string): string {
  writeFileSync(join(cwd, file), content)
  git(cwd, 'add', file)
  git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', message)
  return git(cwd, 'rev-parse', 'HEAD')
}

export const manifest = (version: string | undefined): string =>
  JSON.stringify(version === undefined ? { name: 'dsh-ccgui' } : { name: 'dsh-ccgui', version })
