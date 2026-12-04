/**
 * The picker's last block when the plugin has a newer version: the offer with 稍后 and 更新,
 * the update under way, and how it ended, all in one row so the picker keeps its height. Only
 * the harness's theme tokens, so it follows light, dark and the user's palette.
 * @module dsh-ccgui/client/picker/update-strip
 */

import type { ReactElement, ReactNode } from 'react'
import { useStore } from '../store.ts'
import type { UpdateNotice, UpdateNoticeView } from '../update-notice.ts'

const S = 'dsh-cli-picker-update'
export const UPDATE_STRIP_CLASS = S

const LATER = '稍后'
const UPDATE = '更新'
const RETRY = '重试'
const GOT_IT = '知道了'
const AVAILABLE_TITLE = '插件有新版本'
const currentLabel = (version: string | null): string => (version === null ? '' : `当前 ${version}`)
const UPDATING_TITLE = '正在更新到'
const UPDATING_DESC = '由 DSH 插件管理安装，约需一两分钟'
const updatedTitle = (version: string): string => `已更新到 ${version}`
const APPLIED_DESC = '新版本已生效'
const RESTART_DESC = '重启 DSH 后生效'
const FAILED_TITLE = '更新失败，已恢复原版本'

const ACCENT = 'var(--dsw-alias-state-business-primary)'
const SUCCESS = 'var(--dsw-alias-state-success-primary, #2da44e)'
const ERROR = 'var(--dsw-alias-state-error-primary, #d1242f)'
const tint = (color: string, percent: number): string => `color-mix(in srgb, ${color} ${String(percent)}%, transparent)`

// The strip always draws its own rule: it sits under whichever settings block came last.
export const UPDATE_STRIP_STYLES = `
.${S} { position: relative; display: flex; align-items: center; gap: 8px; min-height: 40px; box-sizing: border-box; padding: 8px 8px 8px 12px; border-top: 1px solid var(--dsw-alias-border-l2); background: ${tint(ACCENT, 8)}; font-size: 12px; line-height: 16px; }
.${S}[data-tone='success'] { background: ${tint(SUCCESS, 7)}; }
.${S}[data-tone='error'] { background: ${tint(ERROR, 6)}; }
.${S}-icon { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; background: ${ACCENT}; color: #fff; }
.${S}[data-tone='success'] .${S}-icon { background: ${SUCCESS}; }
.${S}[data-tone='error'] .${S}-icon { background: ${ERROR}; }
.${S}-spinner { flex: none; box-sizing: border-box; width: 18px; height: 18px; border: 2px solid ${tint(ACCENT, 20)}; border-top-color: ${ACCENT}; border-radius: 50%; animation: ${S}-spin 0.8s linear infinite; }
@keyframes ${S}-spin { to { transform: rotate(360deg); } }
.${S}-progress { position: absolute; top: -1px; left: 0; right: 0; height: 2px; overflow: hidden; }
.${S}-progress::after { content: ''; position: absolute; top: 0; bottom: 0; width: 38%; border-radius: 2px; background: ${ACCENT}; animation: ${S}-slide 1.4s ease-in-out infinite; }
@keyframes ${S}-slide { from { left: -38%; } to { left: 100%; } }
.${S}-text { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
.${S}-title, .${S}-desc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${S}-title { color: var(--dsw-alias-label-primary); font-weight: 500; }
.${S}-version { color: ${ACCENT}; font-weight: 600; font-variant-numeric: tabular-nums; }
.${S}-desc { color: var(--dsw-alias-label-tertiary); font-size: 11px; }
.${S}-actions { display: flex; flex: none; align-items: center; gap: 2px; }
.${S}-button { height: 24px; padding: 0 8px; border: none; border-radius: 6px; background: none; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 12px; cursor: pointer; }
.${S}-button:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
.${S}-button[data-kind='primary'] { padding: 0 10px; background: ${ACCENT}; color: #fff; font-weight: 500; }
.${S}-button[data-kind='primary']:hover { background: color-mix(in srgb, ${ACCENT} 88%, #000); color: #fff; }
.${S}-button[data-kind='link'] { color: ${ACCENT}; font-weight: 500; }
.${S}-button:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, ${ACCENT}); }
@media (prefers-reduced-motion: reduce) { .${S}-spinner, .${S}-progress::after { animation: none; } }
`

const PATHS = {
  up: 'M8 12.5v-9M4.5 7 8 3.5 11.5 7',
  check: 'm4 8.3 2.6 2.6L12 5.4',
  bang: 'M8 4.2v4.6M8 11.6v.1',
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

function Text({ title, desc, hint }: { readonly title: ReactNode; readonly desc: string; readonly hint?: string }) {
  return (
    <span className={`${S}-text`}>
      <span className={`${S}-title`}>{title}</span>
      {desc === '' ? null : (
        <span className={`${S}-desc`} title={hint}>
          {desc}
        </span>
      )}
    </span>
  )
}

function Action(props: { readonly label: string; readonly kind?: 'primary' | 'link'; readonly onClick: () => void }) {
  return (
    <button type="button" className={`${S}-button`} data-kind={props.kind} onClick={props.onClick}>
      {props.label}
    </button>
  )
}

const Version = ({ value }: { readonly value: string }) => <span className={`${S}-version`}>{value}</span>

type ShownView = Exclude<UpdateNoticeView, { phase: 'hidden' }>
type ActionId = 'later' | 'update' | 'retry' | 'gotIt'

/** What one state of the strip shows: its lead, its two lines and its buttons. */
interface Shown {
  readonly lead: ReactElement
  readonly title: ReactNode
  readonly desc: string
  readonly hint?: string
  readonly actions: readonly ActionId[]
}

const SPINNER = (
  <>
    <span className={`${S}-progress`} />
    <span className={`${S}-spinner`} aria-hidden="true" />
  </>
)

function shownOf(view: ShownView): Shown {
  switch (view.phase) {
    case 'available': {
      const title = (
        <>
          {AVAILABLE_TITLE} <Version value={view.latest} />
        </>
      )
      return { lead: <Icon path="up" />, title, desc: currentLabel(view.current), actions: ['later', 'update'] }
    }
    case 'updating': {
      const title = (
        <>
          {UPDATING_TITLE} <Version value={view.latest} />…
        </>
      )
      return { lead: SPINNER, title, desc: UPDATING_DESC, actions: [] }
    }
    case 'applied':
      return { lead: <Icon path="check" />, title: updatedTitle(view.version), desc: APPLIED_DESC, actions: [] }
    case 'restart':
      return { lead: <Icon path="check" />, title: updatedTitle(view.version), desc: RESTART_DESC, actions: ['gotIt'] }
    case 'failed':
      return {
        lead: <Icon path="bang" />,
        title: FAILED_TITLE,
        desc: view.message,
        hint: view.message,
        actions: ['later', 'retry'],
      }
  }
}

const ACTIONS: Readonly<
  Record<ActionId, { readonly label: string; readonly kind?: 'primary' | 'link'; readonly run: 'update' | 'dismiss' }>
> = {
  later: { label: LATER, run: 'dismiss' },
  update: { label: UPDATE, kind: 'primary', run: 'update' },
  retry: { label: RETRY, kind: 'link', run: 'update' },
  gotIt: { label: GOT_IT, run: 'dismiss' },
}

function Body({ view, notice }: { readonly view: ShownView; readonly notice: UpdateNotice }) {
  const shown = shownOf(view)
  return (
    <>
      {shown.lead}
      <Text title={shown.title} desc={shown.desc} {...(shown.hint === undefined ? {} : { hint: shown.hint })} />
      {shown.actions.length === 0 ? null : (
        <span className={`${S}-actions`}>
          {shown.actions.map((id) => {
            const action = ACTIONS[id]
            return (
              <Action
                key={id}
                label={action.label}
                {...(action.kind === undefined ? {} : { kind: action.kind })}
                onClick={() => {
                  if (action.run === 'update') void notice.update()
                  else notice.dismiss()
                }}
              />
            )
          })}
        </span>
      )}
    </>
  )
}

const TONES: Readonly<Record<UpdateNoticeView['phase'], string | undefined>> = {
  hidden: undefined,
  available: undefined,
  updating: undefined,
  applied: 'success',
  restart: 'success',
  failed: 'error',
}

/**
 * Render the strip, or nothing while there is no newer version.
 * @param props.notice - the update notice.
 * @returns the strip.
 */
export function UpdateStrip({ notice }: { readonly notice: UpdateNotice }): ReactElement | null {
  const view = useStore(notice)
  if (view.phase === 'hidden') return null
  return (
    <div className={S} data-tone={TONES[view.phase]} role="status" aria-live="polite">
      <Body view={view} notice={notice} />
    </div>
  )
}
