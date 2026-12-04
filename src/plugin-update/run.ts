/**
 * Runs git and pnpm in the plugin's own folder for its self-update. Not through the harness's
 * subprocess service: the plugin's files live on the machine this Node process runs on, whatever
 * execution world the CLIs are sent to.
 * @module dsh-ccgui/plugin-update/run
 */

import { execFile } from 'node:child_process'

/** What a finished command reported. */
export interface RunResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

interface RunOptions {
  readonly cwd: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly timeoutMs: number
}

/** Runs a program with its arguments, never through a shell. */
export type Run = (argv: readonly string[], options: RunOptions) => Promise<RunResult>

/** A build's log can be long; only its tail is shown, but the whole of it must fit. */
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024

/**
 * Run a command to its end. A non-zero exit is reported, not thrown.
 * @param argv - program and arguments.
 * @param options - working directory, environment and deadline.
 * @returns the exit code and output.
 * @throws Error when the program cannot start, runs past its deadline or floods its output.
 */
export const runCommand: Run = (argv, { cwd, env, timeoutMs }) => {
  const [program = '', ...args] = argv
  return new Promise((resolve, reject) => {
    const child = execFile(
      program,
      args,
      { cwd, env, timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8', windowsHide: true },
      (error, stdout, stderr) => {
        if (error === null) resolve({ exitCode: 0, stdout, stderr })
        else if (typeof error.code === 'number' && error.killed !== true)
          resolve({ exitCode: error.code, stdout, stderr })
        else reject(new Error(`${program} 运行失败：${error.message}`, { cause: error }))
      },
    )
    // Nothing is ever typed into these commands; an open stdin would only let one wait forever.
    child.stdin?.end()
  })
}
