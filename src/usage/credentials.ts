/**
 * Read-only credential access, ported from Synara (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * apps/server/src/providerUsage/credentials.ts. This module never writes, refreshes or redeems
 * a credential; token rotation stays with the owning CLI.
 * @module dsh-ccgui/usage/credentials
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { execFileText } from './exec.ts'
import type { ExecFile } from './exec.ts'

const KEYCHAIN_TIMEOUT_MS = 5000
const KEYCHAIN_MAX_BUFFER = 64 * 1024
const FINGERPRINT_LENGTH = 16
const SERVICE_SUFFIX_LENGTH = 8

/** The parsed file, or null for a missing or unreadable one. */
export async function readJsonFile(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch (_error: unknown) {
    // A missing or half-written file is the same as no login.
    return null
  }
}

interface KeychainQuery {
  readonly service: string
  readonly account?: string | undefined
  readonly platform?: NodeJS.Platform
  readonly run?: ExecFile
}

export type ReadKeychain = (query: KeychainQuery) => Promise<string | null>

export const readKeychainPassword: ReadKeychain = async ({
  service,
  account,
  platform = process.platform,
  run = execFileText,
}) => {
  if (platform !== 'darwin') return null
  const args = ['find-generic-password', '-s', service, '-w', ...(account ? ['-a', account] : [])]
  try {
    const { stdout } = await run('/usr/bin/security', args, {
      timeout: KEYCHAIN_TIMEOUT_MS,
      maxBuffer: KEYCHAIN_MAX_BUFFER,
    })
    const value = stdout.trim()
    return value || null
  } catch (_error: unknown) {
    // No item, a locked keychain or a denied prompt all mean no credential from here.
    return null
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch (_error: unknown) {
    // Not JSON: the caller tries the hex spelling next.
    return null
  }
}

/** Claude Code stores keychain JSON hex-encoded on some versions; accept both spellings. */
export function decodeKeychainJson(value: unknown): unknown {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  const direct = parseJson(trimmed)
  if (direct !== null) return direct
  const hex = /^0x/i.test(trimmed) ? trimmed.slice(2) : trimmed
  return hex.length % 2 === 0 && /^[0-9a-f]+$/i.test(hex) ? parseJson(Buffer.from(hex, 'hex').toString('utf8')) : null
}

/** Non-secret, stable key for per-account caches (never logged or sent to the browser). */
export const credentialFingerprint = (secret: string): string =>
  createHash('sha256').update(secret).digest('hex').slice(0, FINGERPRINT_LENGTH)

export const claudeKeychainService = (configDir: string | undefined): string =>
  configDir
    ? `Claude Code-credentials-${createHash('sha256').update(configDir.normalize('NFC')).digest('hex').slice(0, SERVICE_SUFFIX_LENGTH)}`
    : 'Claude Code-credentials'
