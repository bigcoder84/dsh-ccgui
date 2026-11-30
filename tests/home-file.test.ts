import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { readHomeFile } from '../src/home-file.ts'

describe('readHomeFile', () => {
  it('reads a saved file, and treats a missing one as nothing saved without a warning', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccgui-home-file-'))
    const warn = vi.fn()
    writeFileSync(join(dir, 'saved.json'), '{"a":1}')
    expect(readHomeFile(join(dir, 'saved.json'), warn).text).toBe('{"a":1}')
    expect(readHomeFile(join(dir, 'missing.json'), warn)).toMatchObject({ text: undefined, readFailed: false })
    expect(warn).not.toHaveBeenCalled()
  })

  it('warns when the file is there but cannot be read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccgui-home-file-'))
    const warn = vi.fn()
    // A directory where the file should be cannot be read as text.
    expect(readHomeFile(dir, warn)).toMatchObject({ text: undefined, readFailed: true })
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^ccgui: could not read /))
  })
})
