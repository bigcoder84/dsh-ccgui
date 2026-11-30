/**
 * The quota rings' Host settings: one egress rule per provider and whether egress is probed
 * automatically. Kept in a small file the plugin's home provides, held in memory and written
 * through on every save; the browser-only display switches live in the browser instead.
 * @module dsh-ccgui/usage/usage-settings
 */

/** The settings file as the host hands it over: its text when there is one, and how to rewrite it. */
export interface UsageSettingsFile {
  readonly text: string | undefined
  /** The file is there but could not be read. */
  readonly readFailed?: boolean
  write(text: string): Promise<void>
}

/** The saved values. A rule is kept as found, so a hand-edited non-string still guards (and blocks). */
interface UsageSettingsValue {
  readonly claudeEgressRule: unknown
  readonly codexEgressRule: unknown
  readonly egressAutoDetect: boolean
}

const RULE_KEYS: Readonly<Record<string, 'claudeEgressRule' | 'codexEgressRule'>> = {
  claude: 'claudeEgressRule',
  codex: 'codexEgressRule',
}
const DEFAULTS: UsageSettingsValue = { claudeEgressRule: '', codexEgressRule: '', egressAutoDetect: true }
/**
 * A file that cannot be read or parsed may hold rules: both guards stay closed (a non-string
 * rule blocks) until each rule is saved again, rather than quietly letting queries through.
 */
const DAMAGED: UsageSettingsValue = { claudeEgressRule: null, codexEgressRule: null, egressAutoDetect: true }

/**
 * Read the saved file's text.
 * @param text - the file, or undefined when there is none yet.
 * @returns the settings; a missing key keeps its default, and a damaged file keeps both guards closed.
 */
export function parseUsageSettings(text: string | undefined): UsageSettingsValue {
  if (text === undefined) return DEFAULTS
  let saved: unknown
  try {
    saved = JSON.parse(text)
  } catch (_error: unknown) {
    // A hand-edited file that is not JSON: each save repairs one rule.
    return DAMAGED
  }
  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return DAMAGED
  const record = saved as Readonly<Record<string, unknown>>
  return {
    claudeEgressRule: Object.hasOwn(record, 'claudeEgressRule') ? record.claudeEgressRule : '',
    codexEgressRule: Object.hasOwn(record, 'codexEgressRule') ? record.codexEgressRule : '',
    // Anything but an explicit false keeps detection on, so a damaged value never loosens it.
    egressAutoDetect: record.egressAutoDetect !== false,
  }
}

export class UsageSettings {
  private value: UsageSettingsValue

  constructor(private readonly file: UsageSettingsFile) {
    this.value = file.readFailed === true ? DAMAGED : parseUsageSettings(file.text)
  }

  /** The saved rule as found, for the guard: an invalid one must keep blocking. */
  rawRule(provider: string): unknown {
    const key = RULE_KEYS[provider]
    return key === undefined ? '' : this.value[key]
  }

  /** The saved rule for display; a value that is not text shows as no rule. */
  rule(provider: string): string {
    const raw = this.rawRule(provider)
    return typeof raw === 'string' ? raw : ''
  }

  autoDetect(): boolean {
    return this.value.egressAutoDetect
  }

  /** Save one provider's rule; the caller has already checked it compiles. */
  saveRule(provider: string, expression: string): Promise<void> {
    const key = RULE_KEYS[provider]
    if (key === undefined) return Promise.reject(new Error(`unknown provider ${provider}`))
    return this.save({ ...this.value, [key]: expression })
  }

  saveAutoDetect(enabled: boolean): Promise<void> {
    return this.save({ ...this.value, egressAutoDetect: enabled })
  }

  /** Written first, adopted after: a failed write leaves the guard as it was. */
  private async save(next: UsageSettingsValue): Promise<void> {
    await this.file.write(`${JSON.stringify(next, null, 2)}\n`)
    this.value = next
  }
}
