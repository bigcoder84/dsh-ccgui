/**
 * Running a fixed binary and reading its text output: the keychain, `claude auth status` and
 * macOS's `nscurl` go through this, so tests can hand in a stand-in.
 * @module dsh-ccgui/usage/exec
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface ExecOptions {
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string>>
  readonly timeout: number
  readonly maxBuffer: number
}

export type ExecFile = (
  file: string,
  args: readonly string[],
  options: ExecOptions,
) => Promise<{ readonly stdout: string }>

/** `execFile`, decoded as UTF-8; it rejects on a non-zero exit, a timeout or an oversized output. */
export const execFileText: ExecFile = async (file, args, options) => {
  const { stdout } = await execFileAsync(file, [...args], { ...options, encoding: 'utf8' })
  return { stdout }
}
