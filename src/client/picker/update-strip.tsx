/**
 * The picker's last block when the plugin has a newer version: what is out, with 去更新, which
 * opens the settings dialog on 插件更新 where it installs (saying where to go if the walk there
 * fails), and 稍后; and, once installed there, that a restart brings it in. One row, so the picker
 * keeps its height. Only the harness's theme tokens, so it follows light, dark and the user's palette.
 * @module dsh-ccgui/client/picker/update-strip
 */

import { useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { openPluginUpdateTab } from '../open-settings.ts'
import { useStore } from '../store.ts'
import type { UpdateNotice, UpdateNoticeView } from '../update-notice.ts'

const S = 'dsh-cli-picker-update'
export const UPDATE_STRIP_CLASS = S

const LATER = '稍后'
const GO_UPDATE = '去更新'
const GOT_IT = '知道了'
const AVAILABLE_TITLE = '插件有新版本'
const WHERE_TO_UPDATE = '没能打开设置，请到「设置 › CC GUI 设置 › 插件更新」更新'
const currentLabel = (version: string | null): string => (version === null ? '' : `当前 ${version}`)
const updatedTitle = (version: string): string => `已更新到 ${version}`
const RESTART_DESC = '重启 DSH 后生效'

const ACCENT = 'var(--dsw-alias-state-business-primary)'
const SUCCESS = 'var(--dsw-alias-state-success-primary, #2da44e)'
const tint = (color: string, percent: number): string => `color-mix(in srgb, ${color} ${String(percent)}%, transparent)`

// The strip always draws its own rule: it sits under whichever settings block came last. The
// second line may take two lines, since it names where to update.
export const UPDATE_STRIP_STYLES = `
.${S} { display: flex; align-items: center; gap: 8px; min-height: 40px; box-sizing: border-box; padding: 8px 8px 8px 12px; border-top: 1px solid var(--dsw-alias-border-l2); background: ${tint(ACCENT, 8)}; font-size: 12px; line-height: 16px; }
.${S}[data-tone='success'] { background: ${tint(SUCCESS, 7)}; }
.${S}-icon { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; background: ${ACCENT}; color: #fff; }
.${S}[data-tone='success'] .${S}-icon { background: ${SUCCESS}; }
.${S}-text { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
.${S}-title { overflow: hidden; color: var(--dsw-alias-label-primary); font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.${S}-version { color: ${ACCENT}; font-weight: 600; font-variant-numeric: tabular-nums; }
.${S}-desc { display: -webkit-box; overflow: hidden; color: var(--dsw-alias-label-tertiary); font-size: 11px; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.${S}-button { flex: none; height: 24px; padding: 0 8px; border: none; border-radius: 6px; background: none; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 12px; cursor: pointer; }
.${S}-button:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
.${S}-button[data-kind='primary'] { padding: 0 10px; background: ${ACCENT}; color: #fff; font-weight: 500; }
.${S}-button[data-kind='primary']:hover { background: color-mix(in srgb, ${ACCENT} 88%, #000); color: #fff; }
.${S}-button:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, ${ACCENT}); }
`

const PATHS = {
  up: 'M8 12.5v-9M4.5 7 8 3.5 11.5 7',
  check: 'm4 8.3 2.6 2.6L12 5.4',
} as const

function Icon({ path }: { readonly path: keyof typeof PATHS }): ReactElement {
  return (
    <span className={`${S}-icon`} aria-hidden="true">
      <svg width={11} height={11} viewBox="0 0 16 16" fill="none">
        <path d={PATHS[path]} stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  )
}

/** What one state of the strip shows. */
interface Shown {
  readonly icon: keyof typeof PATHS
  readonly title: ReactNode
  readonly desc: string
  readonly action: string
  /** 去更新, on an offer. */
  readonly go: boolean
  readonly tone?: 'success'
}

function shownOf(view: Exclude<UpdateNoticeView, { phase: 'hidden' }>, lost: boolean): Shown {
  if (view.phase === 'restart') {
    const title = updatedTitle(view.version)
    return { icon: 'check', title, desc: RESTART_DESC, action: GOT_IT, go: false, tone: 'success' }
  }
  const title = (
    <>
      {AVAILABLE_TITLE} <span className={`${S}-version`}>{view.latest}</span>
    </>
  )
  return { icon: 'up', title, desc: lost ? WHERE_TO_UPDATE : currentLabel(view.current), action: LATER, go: true }
}

function Button(props: { readonly label: string; readonly primary?: boolean; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      className={`${S}-button`}
      data-kind={props.primary === true ? 'primary' : undefined}
      onClick={props.onClick}
    >
      {props.label}
    </button>
  )
}

/**
 * Render the strip, or nothing while there is no newer version.
 * @param props.notice - the update notice.
 * @param props.close - closes the picker once 去更新 reached the settings tab.
 * @param props.openSettings - walks to the settings tab; tests hand in a stand-in.
 * @returns the strip.
 */
export function UpdateStrip({
  notice,
  close,
  openSettings = () => openPluginUpdateTab(),
}: {
  readonly notice: UpdateNotice
  readonly close: () => void
  readonly openSettings?: () => Promise<boolean>
}): ReactElement | null {
  const view = useStore(notice)
  const [lost, setLost] = useState(false)
  if (view.phase === 'hidden') return null
  const shown = shownOf(view, lost)
  const go = (): void => {
    void openSettings().then((reached) => {
      if (reached) close()
      else setLost(true)
    })
  }
  return (
    <div className={S} data-tone={shown.tone} role="status" aria-live="polite">
      <Icon path={shown.icon} />
      <span className={`${S}-text`}>
        <span className={`${S}-title`}>{shown.title}</span>
        {shown.desc === '' ? null : <span className={`${S}-desc`}>{shown.desc}</span>}
      </span>
      <Button
        label={shown.action}
        onClick={() => {
          notice.dismiss()
        }}
      />
      {shown.go ? <Button label={GO_UPDATE} primary onClick={go} /> : null}
    </div>
  )
}
