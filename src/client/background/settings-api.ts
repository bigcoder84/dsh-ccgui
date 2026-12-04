/**
 * The browser side of the background settings: read what is saved and save a new choice. The
 * Node half checks what is saved and acts on it.
 * @module dsh-ccgui/client/background/settings-api
 */

import { BACKGROUND_OPERATIONS, BACKGROUND_ROUTE_PREFIX } from '../../constants.ts'
import type { PostJson } from '../mode-api.ts'

interface BackgroundSettingsValue {
  /** Tell a CLI that does not go back to work by itself that a background task ended. */
  readonly autoContinue: boolean
}

export interface BackgroundSettingsApi {
  read(): Promise<BackgroundSettingsValue>
  /** @returns the settings as saved. */
  save(next: BackgroundSettingsValue): Promise<BackgroundSettingsValue>
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

async function settingsOf(response: Response, what: string): Promise<BackgroundSettingsValue> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    // A proxy's error page has no JSON; only the status is left to report.
    body = undefined
  }
  if (isObject(body) && body.success === true && isObject(body.data) && typeof body.data.autoContinue === 'boolean') {
    return { autoContinue: body.data.autoContinue }
  }
  const reason = isObject(body) && typeof body.error === 'string' ? body.error : `HTTP ${response.status}`
  throw new Error(`${what}失败：${reason}`)
}

/**
 * @param post - the fetch to call with.
 * @returns the settings calls.
 */
export function createBackgroundSettingsApi(post: PostJson): BackgroundSettingsApi {
  const path = (name: string): string => `${BACKGROUND_ROUTE_PREFIX}/${name}`
  return {
    read: async () => settingsOf(await post(path(BACKGROUND_OPERATIONS.settings), { method: 'GET' }), '读取设置'),
    save: async (next) =>
      settingsOf(
        await post(path(BACKGROUND_OPERATIONS.save), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(next),
        }),
        '保存设置',
      ),
  }
}
