/**
 * The 界面交互 tab's switch for auto-continuing: whether the plugin tells a CLI that does not
 * go back to work by itself, such as Codex, that a background task ended. The choice is kept
 * on the Node side, where tasks end, so the row reads it when shown and saves each change.
 * @module dsh-ccgui/client/background/auto-continue-row
 */

import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { BackgroundSettingsApi } from './settings-api.ts'

const TITLE = '后台任务结束后自动续话'
const DESCRIPTION =
  'CLI 自己不会接着干活时（比如 Codex），后台命令结束后由插件把结果告诉它，让它继续之前的任务。每次会多跑一轮、消耗 token；连续最多 3 轮，你发一条消息后重新计数。Claude Code 会自己续话，不受这项影响。'
const PAGE_CLASS = 'dsh-ccgui-settings'

/**
 * @param props.api - the background settings calls.
 * @returns the row.
 */
export function AutoContinueRow({ api }: { readonly api: BackgroundSettingsApi }): ReactElement {
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  useEffect(() => {
    api.read().then(
      (settings) => {
        setEnabled(settings.autoContinue)
      },
      (failure: unknown) => {
        setError(failure instanceof Error ? failure.message : String(failure))
      },
    )
  }, [api])
  const change = (next: boolean): void => {
    setSaving(true)
    setError(undefined)
    api.save({ autoContinue: next }).then(
      (saved) => {
        setEnabled(saved.autoContinue)
        setSaving(false)
      },
      (failure: unknown) => {
        setError(failure instanceof Error ? failure.message : String(failure))
        setSaving(false)
      },
    )
  }
  return (
    <li className={`${PAGE_CLASS}-row`}>
      <div>
        <div className={`${PAGE_CLASS}-title`}>{TITLE}</div>
        <div className={`${PAGE_CLASS}-desc`}>{error ?? DESCRIPTION}</div>
      </div>
      <Switch checked={enabled === true} label={TITLE} disabled={enabled === undefined || saving} onChange={change} />
    </li>
  )
}
