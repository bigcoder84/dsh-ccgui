/**
 * The plugin's small settings files in its home: read once at startup, rewritten whole and
 * atomically on every save.
 * @module dsh-ccgui/home-file
 */

import { readFileSync } from 'node:fs'
import { AtomicFile } from './atomic-file.ts'

/** One settings file: its text when there is one, and how to rewrite it. */
export interface HomeFile {
  readonly text: string | undefined
  /** The file is there but could not be read: unlike a missing file, nothing is known about it. */
  readonly readFailed: boolean
  readonly file: AtomicFile
}

/**
 * Read one of the plugin's settings files. They are small and read once, hence synchronously.
 * @param path - where the file lives.
 * @param warn - told when the file exists but cannot be read.
 * @returns the file's text, or undefined when there is none yet, and a writer for it.
 */
export function readHomeFile(path: string, warn: (message: string) => void): HomeFile {
  let text: string | undefined
  let readFailed = false
  try {
    text = readFileSync(path, 'utf8')
  } catch (error: unknown) {
    // No file yet means no choice saved yet; the defaults stand until the first one.
    readFailed = (error as { code?: unknown }).code !== 'ENOENT'
    if (readFailed) warn(`ccgui: could not read ${path}: ${String(error)}`)
  }
  return { text, readFailed, file: new AtomicFile(path) }
}
