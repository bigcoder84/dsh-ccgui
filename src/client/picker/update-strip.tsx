/**
 * The picker's last block when the plugin has a newer version: what is out and where to install
 * it (the settings tab's 插件更新; a plugin cannot open the settings dialog on a section), with
 * 稍后; and, once installed there, that a restart brings it in. One row, so the picker keeps its
 * height. Only the harness's theme tokens, so it follows light, dark and the user's palette.
 * @module dsh-ccgui/client/picker/update-strip
 */

import type { ReactElement, ReactNode } from 'react'
import { useStore } from '../store.ts'
import type { UpdateNotice, UpdateNoticeView } from '../update-notice.ts'

const S = 'dsh-cli-picker-update'
export const UPDATE_STRIP_CLASS = S

const LATER = '稍后'
const GOT_IT = '知道了'
const AVAILABLE_TITLE = '插件有新版本'
const WHERE_TO_UPDATE = '到「设置 › CC GUI 设置 › 插件更新」更新'
const currentLabel = (version: string | null): string =>
  version === null ? WHERE_TO_UPDATE : `当前 ${version}，${WHERE_TO_UPDATE}`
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
  readonly tone?: 'success'
}

function shownOf(view: Exclude<UpdateNoticeView, { phase: 'hidden' }>): Shown {
  if (view.phase === 'restart') {
    return { icon: 'check', title: updatedTitle(view.version), desc: RESTART_DESC, action: GOT_IT, tone: 'success' }
  }
  const title = (
    <>
      {AVAILABLE_TITLE} <span className={`${S}-version`}>{view.latest}</span>
    </>
  )
  return { icon: 'up', title, desc: currentLabel(view.current), action: LATER }
}

/**
 * Render the strip, or nothing while there is no newer version.
 * @param props.notice - the update notice.
 * @returns the strip.
 */
export function UpdateStrip({ notice }: { readonly notice: UpdateNotice }): ReactElement | null {
  const view = useStore(notice)
  if (view.phase === 'hidden') return null
  const shown = shownOf(view)
  return (
    <div className={S} data-tone={shown.tone} role="status" aria-live="polite">
      <Icon path={shown.icon} />
      <span className={`${S}-text`}>
        <span className={`${S}-title`}>{shown.title}</span>
        <span className={`${S}-desc`}>{shown.desc}</span>
      </span>
      <button
        type="button"
        className={`${S}-button`}
        onClick={() => {
          notice.dismiss()
        }}
      >
        {shown.action}
      </button>
    </div>
  )
}
