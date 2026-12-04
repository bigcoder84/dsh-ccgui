/**
 * The settings page's 插件更新 tab: for a plugin installed from a local git clone, check the
 * upstream branch for new commits and update in one click (fast-forward, reinstall dependencies
 * when they changed, build). Checks once when opened; never updates on its own.
 * @module dsh-ccgui/client/plugin-update-section
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PluginUpdateApi, PluginUpdateStatus, UpdateRevision } from './plugin-update-api.ts'

const SECTION_CLASS = 'dsh-ccgui-plugin-update'
const PAGE_CLASS = 'dsh-ccgui-settings'
const SHORT_COMMIT = 7

const INTRO =
  '从插件所在的 Git 仓库拉取上游分支的新提交：快进合并，依赖有变化时重新安装，再构建插件。只适用于从本地 clone 目录安装的插件；从 npm 安装的请在 DSH 的「插件」页更新。'
const CHECKING = '正在检查更新…'
const UPDATING = '正在拉取、安装依赖并构建，可能需要一两分钟…'
const CHECK = '检查更新'
const UPDATE = '更新'
const STATE_LABELS: Readonly<Record<PluginUpdateStatus['state'], string>> = {
  'up-to-date': '已是最新',
  available: '有新提交',
  blocked: '无法更新',
  error: '检查失败',
  unsupported: '不支持',
}
const BLOCKED_REASONS: Readonly<Record<NonNullable<PluginUpdateStatus['blocked']>, string>> = {
  detached: '插件目录的 HEAD 不在分支上，请先切回一个分支。',
  'no-upstream': '当前分支没有设置上游分支（git branch -u），不知道从哪里更新。',
  diverged: '本地有上游没有的提交，不能快进，请在插件目录手动合并。',
  dirty: '插件目录有未提交的改动，为免覆盖，请先提交或暂存。',
}
const UNSUPPORTED =
  '插件目录不是 Git 仓库的根目录，多半是从 npm 或 Git 链接安装的，请在 DSH 的「插件」页更新；想用这里更新，请改为从本地 clone 目录安装。'
const behindLabel = (count: number, shown: number): string =>
  count > shown
    ? `上游有 ${String(count)} 个新提交（显示最近 ${String(shown)} 个）：`
    : `上游有 ${String(count)} 个新提交：`
const updatedLabel = (to: string): string =>
  `已更新到 ${to}。DSH 发现插件文件变化后会自动重新加载；如果界面没有变化，请重启 DSH。`
const reloadLabel = (disk: string, running: string): string =>
  `插件目录已在 ${disk}，正在运行的还是 ${running}，重启 DSH 后生效。`

export const PLUGIN_UPDATE_STYLES = `
.${SECTION_CLASS} { display: flex; flex-direction: column; gap: 12px; }
.${SECTION_CLASS}-facts { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 0; font-size: 13px; line-height: 20px; }
.${SECTION_CLASS}-facts dt { color: var(--dsw-alias-label-secondary); }
.${SECTION_CLASS}-facts dd { margin: 0; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.${SECTION_CLASS}-badge { align-self: flex-start; padding: 1px 8px; border-radius: 6px; border: 0.5px solid var(--dsw-alias-border-l2); font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.${SECTION_CLASS}-badge[data-state="available"] { color: var(--dsw-alias-state-warning-primary, #e5a03a); border-color: currentColor; }
.${SECTION_CLASS}-badge[data-state="up-to-date"] { color: var(--dsw-alias-state-success-primary, #2da44e); border-color: currentColor; }
.${SECTION_CLASS}-hint { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.${SECTION_CLASS}-warn { color: var(--dsw-alias-state-warning-primary, #e5a03a); font-size: 12px; line-height: 18px; white-space: pre-wrap; }
.${SECTION_CLASS}-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; white-space: pre-wrap; }
.${SECTION_CLASS}-ok { color: var(--dsw-alias-state-success-primary); font-size: 12px; line-height: 18px; }
.${SECTION_CLASS}-commits { margin: 0; padding-left: 18px; font-size: 12px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.${SECTION_CLASS}-commits code { margin-right: 8px; color: var(--dsw-alias-label-secondary); }
.${SECTION_CLASS}-actions { display: flex; align-items: center; gap: 8px; }
`

/**
 * @param revision - a version and commit.
 * @returns `1.0.6 (abc1234)`, or whichever of them is known, or `—`.
 */
export function revisionLabel(revision: UpdateRevision | null | undefined): string {
  const commit = revision?.commit?.slice(0, SHORT_COMMIT) ?? null
  const version = revision?.version ?? null
  if (version !== null && commit !== null) return `${version} (${commit})`
  return version ?? commit ?? '—'
}

/** The one line saying why the plugin cannot update, or undefined. */
function reasonOf(status: PluginUpdateStatus): string | undefined {
  if (status.state === 'unsupported') return UNSUPPORTED
  if (status.state === 'error') return status.message
  return status.state === 'blocked' && status.blocked !== undefined ? BLOCKED_REASONS[status.blocked] : undefined
}

type Notice = { readonly tone: 'ok' | 'warn' | 'error'; readonly text: string } | undefined

function NoticeLine({ notice }: { readonly notice: Notice }): ReactElement | null {
  if (notice === undefined) return null
  return (
    <div className={`${SECTION_CLASS}-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
      {notice.text}
    </div>
  )
}

function Facts({ status }: { readonly status: PluginUpdateStatus }): ReactElement {
  const branch =
    status.branch === undefined ? undefined : `${status.branch}${status.upstream ? ` → ${status.upstream}` : ''}`
  return (
    <dl className={`${SECTION_CLASS}-facts`}>
      <dt>插件目录</dt>
      <dd>{status.dir}</dd>
      {branch === undefined ? null : (
        <>
          <dt>分支</dt>
          <dd>{branch}</dd>
        </>
      )}
      <dt>当前版本</dt>
      <dd>{revisionLabel(status.installed)}</dd>
      {status.latest === null ? null : (
        <>
          <dt>上游版本</dt>
          <dd>{revisionLabel(status.latest)}</dd>
        </>
      )}
    </dl>
  )
}

function Commits({ status }: { readonly status: PluginUpdateStatus }): ReactElement | null {
  const behind = status.latest?.behind ?? 0
  if (behind === 0 || status.commits.length === 0) return null
  return (
    <div>
      <div className={`${SECTION_CLASS}-hint`}>{behindLabel(behind, status.commits.length)}</div>
      <ul className={`${SECTION_CLASS}-commits`}>
        {status.commits.map((item) => (
          <li key={item.commit}>
            <code>{item.commit.slice(0, SHORT_COMMIT)}</code>
            {item.subject}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The notice that follows a status: just updated, or a newer checkout than the running plugin. */
function afterNotice(status: PluginUpdateStatus): Notice {
  if (status.updated !== undefined) return { tone: 'ok', text: updatedLabel(revisionLabel(status.updated.to)) }
  if (status.reloadPending) {
    return { tone: 'warn', text: reloadLabel(revisionLabel(status.installed), revisionLabel(status.running)) }
  }
  return undefined
}

type Pending = 'check' | 'update' | undefined

const textOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const ignoreSecondFailure = (_error: unknown): void => {
  // The failure that led here is already shown; a second one adds nothing.
}

function usePluginUpdate(api: PluginUpdateApi) {
  const [status, setStatus] = useState<PluginUpdateStatus | undefined>()
  const [pending, setPending] = useState<Pending>()
  const [notice, setNotice] = useState<Notice>()
  const live = useRef(true)
  /** Run one call; its answer replaces the status, its failure becomes the notice. */
  const settle = useCallback(
    (kind: NonNullable<Pending>, call: () => Promise<PluginUpdateStatus>): void => {
      setPending(kind)
      setNotice(undefined)
      call().then(
        (next) => {
          if (!live.current) return
          setStatus(next)
          setNotice(afterNotice(next))
          setPending(undefined)
        },
        (error: unknown) => {
          if (!live.current) return
          setNotice({ tone: 'error', text: textOf(error) })
          setPending(undefined)
          // An update's answer may be lost because DSH reloaded the updated plugin; show where things stand now.
          if (kind === 'update') void api.status(false).then(setStatus, ignoreSecondFailure)
        },
      )
    },
    [api],
  )
  const check = useCallback((): void => {
    settle('check', () => api.status(true))
  }, [api, settle])
  const update = (): void => {
    settle('update', () => api.update())
  }
  useEffect(() => {
    live.current = true
    check()
    return () => {
      live.current = false
    }
  }, [check])
  return { status, pending, notice, check, update }
}

function Actions({
  status,
  pending,
  check,
  update,
}: {
  readonly status: PluginUpdateStatus
  readonly pending: Pending
  readonly check: () => void
  readonly update: () => void
}): ReactElement | null {
  if (status.state === 'unsupported') return null
  return (
    <div className={`${SECTION_CLASS}-actions`}>
      <Button variant="outline" size="sm" disabled={pending !== undefined} onClick={check}>
        {pending === 'check' ? CHECKING : CHECK}
      </Button>
      {status.state === 'available' ? (
        <Button variant="primary" size="sm" disabled={pending !== undefined} onClick={update}>
          {UPDATE}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * @param props.api - reads the status and runs the update.
 * @returns the tab.
 */
export function PluginUpdateSection({ api }: { readonly api: PluginUpdateApi }): ReactElement {
  const { status, pending, notice, check, update } = usePluginUpdate(api)
  if (status === undefined) {
    return (
      <section className={SECTION_CLASS}>
        <p className={`${PAGE_CLASS}-intro`}>{INTRO}</p>
        {notice === undefined ? (
          <div className={`${SECTION_CLASS}-hint`}>{CHECKING}</div>
        ) : (
          <>
            <NoticeLine notice={notice} />
            <div className={`${SECTION_CLASS}-actions`}>
              <Button variant="outline" size="sm" disabled={pending !== undefined} onClick={check}>
                {CHECK}
              </Button>
            </div>
          </>
        )}
      </section>
    )
  }
  const reason = reasonOf(status)
  return (
    <section className={SECTION_CLASS}>
      <p className={`${PAGE_CLASS}-intro`}>{INTRO}</p>
      <Facts status={status} />
      <span className={`${SECTION_CLASS}-badge`} data-state={status.state} role="status">
        {STATE_LABELS[status.state]}
      </span>
      {reason === undefined ? null : (
        <div className={`${SECTION_CLASS}-${status.state === 'error' ? 'error' : 'warn'}`}>{reason}</div>
      )}
      <Commits status={status} />
      <Actions status={status} pending={pending} check={check} update={update} />
      {pending === 'update' ? <div className={`${SECTION_CLASS}-hint`}>{UPDATING}</div> : null}
      <NoticeLine notice={notice} />
    </section>
  )
}
