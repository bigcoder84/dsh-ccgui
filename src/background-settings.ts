/**
 * The background work settings, chosen on the plugin's settings page and kept in a small file
 * in the plugin's home. They are read on the Node side, where a task's end is seen, so they
 * cannot live in the browser like the interface switches.
 * @module dsh-ccgui/background-settings
 */

export interface BackgroundSettings {
  /** Tell a CLI that does not go back to work by itself that a background task ended. */
  readonly autoContinue: boolean
}

/**
 * On until turned off: a CLI that waits to be asked would otherwise sit idle after its command
 * ends. Each such turn spends tokens, so the switch stays one click away and turns are capped.
 */
export const DEFAULT_BACKGROUND_SETTINGS: BackgroundSettings = { autoContinue: true }

/**
 * Check settings from the page or the file.
 * @param value - parsed JSON.
 * @returns the settings, or undefined when they are not valid.
 */
export function asBackgroundSettings(value: unknown): BackgroundSettings | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { autoContinue } = value as Record<string, unknown>
  return typeof autoContinue === 'boolean' ? { autoContinue } : undefined
}

/**
 * Read the saved file's text.
 * @param text - the file, or undefined when there is none yet.
 * @returns the settings; anything unreadable counts as nothing saved.
 */
export function parseBackgroundSettings(text: string | undefined): BackgroundSettings {
  if (text === undefined) return DEFAULT_BACKGROUND_SETTINGS
  try {
    return asBackgroundSettings(JSON.parse(text)) ?? DEFAULT_BACKGROUND_SETTINGS
  } catch (_error: unknown) {
    // A hand-edited file that is not JSON: the page shows the defaults and saving repairs it.
    return DEFAULT_BACKGROUND_SETTINGS
  }
}

/** The settings, held in memory and written through on every save. */
export class BackgroundSettingsStore {
  constructor(
    private settings: BackgroundSettings,
    private readonly write: (text: string) => Promise<void>,
  ) {}

  current(): BackgroundSettings {
    return this.settings
  }

  async save(next: BackgroundSettings): Promise<void> {
    await this.write(`${JSON.stringify(next, null, 2)}\n`)
    this.settings = next
  }
}
