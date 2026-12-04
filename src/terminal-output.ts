/**
 * The terminal extension of a tool call update (Zed's convention, which claude-agent-acp and
 * codex-acp follow): a command's output and exit code, carried in `_meta` instead of the
 * call's content. `terminal_output_delta` appends a chunk, `terminal_output` replaces what
 * came before, and `terminal_exit` reports how the command ended.
 * @module dsh-ccgui/terminal-output
 */

/** What one update says about a command's terminal. */
export interface TerminalReport {
  /** Text to add to the output, or to replace it with when `replaces` is set. */
  readonly chunk?: string
  readonly replaces: boolean
  /** Present once the command ended; null when it ended without a code, such as by a signal. */
  readonly exitCode?: number | null
}

/** Output kept per command; a long build's log is read from its end. */
export const MAX_TERMINAL_OUTPUT = 64 * 1024

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

function dataOf(value: unknown): string | undefined {
  return isRecord(value) && typeof value.data === 'string' ? value.data : undefined
}

function exitOf(value: unknown): number | null | undefined {
  if (!isRecord(value)) return undefined
  const code = value.exit_code
  return typeof code === 'number' && Number.isFinite(code) ? code : null
}

/**
 * Read the terminal fields of an update's `_meta`, which come from outside this plugin.
 * @param meta - the update's `_meta`.
 * @returns what it reports, or undefined when it reports nothing about a terminal.
 */
export function readTerminalReport(meta: unknown): TerminalReport | undefined {
  if (!isRecord(meta)) return undefined
  const delta = dataOf(meta.terminal_output_delta)
  const whole = dataOf(meta.terminal_output)
  const exitCode = exitOf(meta.terminal_exit)
  const chunk = delta ?? whole
  if (chunk === undefined && exitCode === undefined) return undefined
  return {
    ...(chunk === undefined ? {} : { chunk }),
    replaces: delta === undefined && whole !== undefined,
    ...(exitCode === undefined ? {} : { exitCode }),
  }
}

/**
 * Add a report's output to what a command has written so far, keeping the end of a long one.
 * @param output - the output so far.
 * @param report - the report.
 * @returns the output after it.
 */
export function appendOutput(output: string, report: TerminalReport): string {
  if (report.chunk === undefined) return output
  const next = report.replaces ? report.chunk : output + report.chunk
  return next.length > MAX_TERMINAL_OUTPUT ? next.slice(-MAX_TERMINAL_OUTPUT) : next
}
