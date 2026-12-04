import { describe, expect, it } from 'vitest'
import { appendOutput, MAX_TERMINAL_OUTPUT, readTerminalReport } from '../src/terminal-output.ts'

describe('terminal output', () => {
  // Shapes as codex-acp and claude-agent-acp sent them in recorded runs.
  it('reads a chunk, a replacement and an exit code', () => {
    expect(readTerminalReport({ terminal_output_delta: { data: 'BUILD_OK\n', terminal_id: 't' } })).toEqual({
      chunk: 'BUILD_OK\n',
      replaces: false,
    })
    expect(readTerminalReport({ terminal_output: { data: 'all', terminal_id: 't' } })).toEqual({
      chunk: 'all',
      replaces: true,
    })
    expect(
      readTerminalReport({
        terminal_output_delta: { data: 'PUBLISHED\n', terminal_id: 't' },
        terminal_exit: { exit_code: 0, signal: null, terminal_id: 't' },
      }),
    ).toEqual({ chunk: 'PUBLISHED\n', replaces: false, exitCode: 0 })
    expect(readTerminalReport({ terminal_exit: { exit_code: null, signal: 'SIGTERM' } })).toEqual({
      replaces: false,
      exitCode: null,
    })
  })

  it('reads nothing from an update about something else', () => {
    expect(readTerminalReport({ claudeCode: { toolName: 'Bash' } })).toBeUndefined()
    expect(readTerminalReport({ terminal_info: { terminal_id: 't' } })).toBeUndefined()
    expect(readTerminalReport({ terminal_output_delta: { data: 3 } })).toBeUndefined()
    expect(readTerminalReport(undefined)).toBeUndefined()
  })

  it('appends chunks, replaces on a whole output, and keeps the end of a long one', () => {
    const chunk = (text: string) => ({ chunk: text, replaces: false })
    expect(appendOutput(appendOutput('', chunk('a')), chunk('b'))).toBe('ab')
    expect(appendOutput('old', { chunk: 'new', replaces: true })).toBe('new')
    expect(appendOutput('same', { replaces: false, exitCode: 0 })).toBe('same')
    const long = appendOutput('x'.repeat(MAX_TERMINAL_OUTPUT), chunk('END'))
    expect(long).toHaveLength(MAX_TERMINAL_OUTPUT)
    expect(long.endsWith('END')).toBe(true)
  })
})
