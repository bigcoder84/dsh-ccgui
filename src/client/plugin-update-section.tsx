/**
 * The settings page's 插件更新 tab: for a plugin installed from a local git clone, check the
 * upstream branch for new commits and update in one click (fast-forward, reinstall dependencies
 * when they changed, build). Opens on the check the Node side kept (at most two hours old, shared
 * with the picker's notice); 检查更新 asks the remote again. Never updates on its own.
 * @module dsh-ccgui/client/plugin-update-section
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PluginUpdateApi, PluginUpdateStatus, UpdateRevision } from './plugin-update-api.ts'

const SECTION_CLASS = 'dsh-ccgui-plugin-update'
const PAGE_CLASS = 'dsh-ccgui-settings'
const SHORT_COMMIT = 7

const INTROS: Readonly<Record<'link' | 'git', string>> = {
  link: '插件从本地 clone 目录安装：检查上游分支有没有新提交，一键快进合并，依赖有变化时重新安装，再构建插件。',
  git: '插件从 Git 链接安装：检查远端默认分支的版本号，更高时一键交给 DSH 的插件管理安装，装不上会恢复原样。',
}
const CHECKING = '正在检查更新…'
const CHECK_FAILED = '检查失败'
const UPDATING: Readonly<Record<'link' | 'git', string>> = {
  link: '正在拉取、安装依赖并构建，可能需要一两分钟…',
  git: '正在由 DSH 的插件管理安装新版本，可能需要一两分钟…',
}
const CHECK = '检查更新'
const UPDATE = '更新'
const IN_STEP = '和上游一致'
const AVAILABLE_DESC = '更新会快进合并到上游，依赖有变化时重新安装，再构建插件。'
const GIT_AVAILABLE_DESC = '更新由 DSH 的插件管理安装远端的这个版本。'
const BLOCKED_REASONS: Readonly<Record<NonNullable<PluginUpdateStatus['blocked']>, string>> = {
  detached: '插件目录的 HEAD 不在分支上，请先切回一个分支。',
  'no-upstream': '当前分支没有设置上游分支（git branch -u），不知道从哪里更新。',
  diverged: '本地有上游没有的提交，不能快进，请在插件目录手动合并。',
  dirty: '插件目录有未提交的改动，为免覆盖，请先提交或暂存。',
  'no-version': '远端的 package.json 没有可比较的版本号，判断不了有没有新版本。',
}
const UNSUPPORTED =
  '插件目录不是 Git 仓库的根目录，多半是从 npm 或 Git 链接安装的，请在 DSH 的「插件」页更新；想用这里更新，请改为从本地 clone 目录安装。'
const aheadLabel = (count: number): string => `本地比上游多 ${String(count)} 个提交，不需要更新`
const behindTitle = (count: number): string => `有 ${String(count)} 个新提交`
const newVersionTitle = (version: string): string => `有新版本 ${version}`
const commitsTitle = (count: number, shown: number): string =>
  count > shown ? `上游的新提交（最近 ${String(shown)} 个，共 ${String(count)} 个）` : '上游的新提交'
const checkedLabel = (iso: string): string => {
  const time = new Date(iso)
  if (Number.isNaN(time.getTime())) return ''
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `检查于 ${pad(time.getHours())}:${pad(time.getMinutes())}`
}
const UPDATED_TAILS = {
  link: 'DSH 发现插件文件变化后会自动重新加载；如果界面没有变化，请重启 DSH。',
  applied: 'DSH 已重新加载插件。',
  'restart-required': '重启 DSH 后生效。',
} as const
const updatedLabel = (to: string, tail: keyof typeof UPDATED_TAILS): string => `已更新到 ${to}。${UPDATED_TAILS[tail]}`
const reloadLabel = (disk: string, running: string): string =>
  `插件目录已在 ${disk}，正在运行的还是 ${running}，重启 DSH 后生效。`

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
const HAIRLINE = '0.5px solid var(--dsw-alias-border-l2)'

// One card, like the rows of the neighbouring tabs: the state and its actions on top, the facts
// below a hairline, and the new commits in a block of their own.
export const PLUGIN_UPDATE_STYLES = `
.${SECTION_CLASS} { display: flex; flex-direction: column; gap: 12px; }
.${SECTION_CLASS} .${PAGE_CLASS}-intro { margin: 0; }
.${SECTION_CLASS}-card { border: ${HAIRLINE}; border-radius: 12px; overflow: hidden; }
.${SECTION_CLASS}-head { display: flex; align-items: center; gap: 12px; padding: 14px 16px; }
.${SECTION_CLASS}-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.${SECTION_CLASS}-dot[data-tone="ok"] { background: var(--dsw-alias-state-success-primary, #2da44e); }
.${SECTION_CLASS}-dot[data-tone="warn"] { background: var(--dsw-alias-state-warning-primary, #e5a03a); }
.${SECTION_CLASS}-dot[data-tone="error"] { background: var(--dsw-alias-state-error-primary, #d1242f); }
.${SECTION_CLASS}-summary { flex: 1; min-width: 0; }
.${SECTION_CLASS}-title { color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; line-height: 20px; }
.${SECTION_CLASS}-desc { margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere; }
.${SECTION_CLASS}-desc[data-tone="warn"] { color: var(--dsw-alias-state-warning-primary, #e5a03a); }
.${SECTION_CLASS}-desc[data-tone="error"] { color: var(--dsw-alias-state-error-primary); }
.${SECTION_CLASS}-actions { display: flex; flex: none; align-items: center; gap: 8px; }
.${SECTION_CLASS}-facts { margin: 0; padding: 6px 16px; border-top: ${HAIRLINE}; }
.${SECTION_CLASS}-fact { display: flex; align-items: baseline; gap: 16px; padding: 5px 0; font-size: 12px; line-height: 18px; }
.${SECTION_CLASS}-fact dt { flex: none; width: 56px; color: var(--dsw-alias-label-secondary); }
.${SECTION_CLASS}-fact dd { margin: 0; min-width: 0; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${SECTION_CLASS}-hash { margin-left: 6px; padding: 0 5px; border-radius: 4px; background: var(--dsw-alias-bg-secondary, rgba(127, 127, 127, 0.12)); color: var(--dsw-alias-label-secondary); font-family: ${MONO}; font-size: 11px; }
.${SECTION_CLASS}-commits { padding: 10px 16px 12px; border-top: ${HAIRLINE}; }
.${SECTION_CLASS}-commits h4 { margin: 0 0 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; font-weight: 400; line-height: 18px; }
.${SECTION_CLASS}-commits ul { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
.${SECTION_CLASS}-commits li { display: flex; align-items: baseline; gap: 8px; min-width: 0; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; }
.${SECTION_CLASS}-commits li .${SECTION_CLASS}-hash { flex: none; margin-left: 0; }
.${SECTION_CLASS}-commits li span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${SECTION_CLASS}-note { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; white-space: pre-wrap; }
.${SECTION_CLASS}-note[data-tone="ok"] { color: var(--dsw-alias-state-success-primary); }
.${SECTION_CLASS}-note[data-tone="warn"] { color: var(--dsw-alias-state-warning-primary, #e5a03a); }
.${SECTION_CLASS}-note[data-tone="error"] { color: var(--dsw-alias-state-error-primary); }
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

type Tone = 'ok' | 'warn' | 'error' | 'idle'

/** The card's head: a colored dot, a one-line verdict and what it means. */
interface Summary {
  readonly tone: Tone
  readonly title: string
  readonly desc?: string | undefined
  /** Colors the description too: a reason not to update, or a failed check. */
  readonly loud?: boolean
}

/** What the head says for a status. */
function summaryOf(status: PluginUpdateStatus): Summary {
  const ahead = status.latest?.ahead ?? 0
  switch (status.state) {
    case 'up-to-date':
      return { tone: 'ok', title: '已是最新', desc: ahead > 0 ? aheadLabel(ahead) : IN_STEP }
    case 'available':
      return status.kind === 'git'
        ? { tone: 'warn', title: newVersionTitle(status.latest?.version ?? ''), desc: GIT_AVAILABLE_DESC }
        : { tone: 'warn', title: behindTitle(status.latest?.behind ?? 0), desc: AVAILABLE_DESC }
    case 'blocked':
      return {
        tone: 'warn',
        title: '暂时不能更新',
        desc: status.blocked ? BLOCKED_REASONS[status.blocked] : undefined,
        loud: true,
      }
    case 'error':
      return { tone: 'error', title: CHECK_FAILED, desc: status.message, loud: true }
    default:
      return { tone: 'idle', title: '不支持在这里更新', desc: UNSUPPORTED }
  }
}

type Notice = { readonly tone: 'ok' | 'warn' | 'error'; readonly text: string } | undefined

function NoticeLine({ notice }: { readonly notice: Notice }): ReactElement | null {
  if (notice === undefined) return null
  return (
    <div
      className={`${SECTION_CLASS}-note`}
      data-tone={notice.tone}
      role={notice.tone === 'error' ? 'alert' : 'status'}
    >
      {notice.text}
    </div>
  )
}

function Head({
  summary,
  checkedAt,
  children,
}: {
  readonly summary: Summary
  readonly checkedAt?: string | undefined
  readonly children?: ReactElement | null
}): ReactElement {
  const checked = checkedAt === undefined ? '' : checkedLabel(checkedAt)
  const desc = [summary.desc, checked].filter((part) => part !== undefined && part !== '').join(' · ')
  return (
    <div className={`${SECTION_CLASS}-head`}>
      <span className={`${SECTION_CLASS}-dot`} data-tone={summary.tone} aria-hidden="true" />
      <div className={`${SECTION_CLASS}-summary`}>
        <div className={`${SECTION_CLASS}-title`} role="status">
          {summary.title}
        </div>
        {desc === '' ? null : (
          <div
            className={`${SECTION_CLASS}-desc`}
            data-tone={summary.loud === true ? summary.tone : undefined}
            role={summary.tone === 'error' ? 'alert' : undefined}
          >
            {desc}
          </div>
        )}
      </div>
      {children ?? null}
    </div>
  )
}

function Revision({ revision }: { readonly revision: UpdateRevision }): ReactElement {
  return (
    <>
      {revision.version ?? '—'}
      {revision.commit === null ? null : (
        <code className={`${SECTION_CLASS}-hash`}>{revision.commit.slice(0, SHORT_COMMIT)}</code>
      )}
    </>
  )
}

function Fact({
  label,
  title,
  children,
}: {
  readonly label: string
  readonly title?: string
  readonly children: ReactElement | string
}): ReactElement {
  return (
    <div className={`${SECTION_CLASS}-fact`}>
      <dt>{label}</dt>
      <dd title={title}>{children}</dd>
    </div>
  )
}

function Facts({ status }: { readonly status: PluginUpdateStatus }): ReactElement {
  const branch =
    status.branch === undefined ? undefined : `${status.branch}${status.upstream ? ` → ${status.upstream}` : ''}`
  return (
    <dl className={`${SECTION_CLASS}-facts`}>
      <Fact label={status.kind === 'git' ? '安装来源' : '插件目录'} title={status.dir}>
        {status.dir}
      </Fact>
      {branch === undefined ? null : <Fact label="分支">{branch}</Fact>}
      <Fact label="当前版本">
        <Revision revision={status.installed} />
      </Fact>
      {status.latest === null ? null : (
        <Fact label="上游版本">
          <Revision revision={status.latest} />
        </Fact>
      )}
    </dl>
  )
}

function Commits({ status }: { readonly status: PluginUpdateStatus }): ReactElement | null {
  const behind = status.latest?.behind ?? 0
  if (behind === 0 || status.commits.length === 0) return null
  return (
    <div className={`${SECTION_CLASS}-commits`}>
      <h4>{commitsTitle(behind, status.commits.length)}</h4>
      <ul>
        {status.commits.map((item) => (
          <li key={item.commit}>
            <code className={`${SECTION_CLASS}-hash`}>{item.commit.slice(0, SHORT_COMMIT)}</code>
            <span title={item.subject}>{item.subject}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The notice that follows a status: just updated, or a newer checkout than the running plugin. */
function afterNotice(status: PluginUpdateStatus): Notice {
  if (status.updated !== undefined) {
    return { tone: 'ok', text: updatedLabel(revisionLabel(status.updated.to), status.updated.application ?? 'link') }
  }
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
    settle('check', () => api.latest())
    return () => {
      live.current = false
    }
  }, [api, settle])
  return { status, pending, notice, check, update }
}

function Actions({
  status,
  pending,
  check,
  update,
}: {
  readonly status: PluginUpdateStatus | undefined
  readonly pending: Pending
  readonly check: () => void
  readonly update: () => void
}): ReactElement | null {
  if (status?.state === 'unsupported') return null
  return (
    <div className={`${SECTION_CLASS}-actions`}>
      <Button variant="outline" size="sm" disabled={pending !== undefined} onClick={check}>
        {pending === 'check' && status !== undefined ? CHECKING : CHECK}
      </Button>
      {status?.state === 'available' ? (
        <Button variant="primary" size="sm" disabled={pending !== undefined} onClick={update}>
          {UPDATE}
        </Button>
      ) : null}
    </div>
  )
}

/** Before the first answer: checking, or why the first check failed with a way to try again. */
function FirstCheck({
  notice,
  pending,
  check,
}: {
  readonly notice: Notice
  readonly pending: Pending
  readonly check: () => void
}): ReactElement {
  const summary: Summary =
    notice === undefined
      ? { tone: 'idle', title: CHECKING }
      : { tone: 'error', title: CHECK_FAILED, desc: notice.text, loud: true }
  return (
    <div className={`${SECTION_CLASS}-card`}>
      <Head summary={summary}>
        {notice === undefined ? null : <Actions status={undefined} pending={pending} check={check} update={check} />}
      </Head>
    </div>
  )
}

/**
 * Whether the tab applies: only to a plugin installed from a local clone or a Git URL. Asks no
 * remote; until the answer comes, and when it fails, the tab stays out.
 * @param api - the update routes, or undefined when the host has none.
 * @returns true once the plugin is known to update here.
 */
export function usePluginUpdatable(api: PluginUpdateApi | undefined): boolean {
  const [updatable, setUpdatable] = useState(false)
  useEffect(() => {
    if (api === undefined) return undefined
    let live = true
    api.kind().then(
      (kind) => {
        if (live) setUpdatable(kind === 'link' || kind === 'git')
      },
      (_error: unknown) => {
        // Nothing to show either way: an install the routes cannot read is not one to update here.
      },
    )
    return () => {
      live = false
    }
  }, [api])
  return updatable
}

/**
 * @param props.api - reads the status and runs the update.
 * @returns the tab.
 */
export function PluginUpdateSection({ api }: { readonly api: PluginUpdateApi }): ReactElement {
  const { status, pending, notice, check, update } = usePluginUpdate(api)
  const kind = status?.kind === 'git' ? 'git' : 'link'
  return (
    <section className={SECTION_CLASS}>
      <p className={`${PAGE_CLASS}-intro`}>{INTROS[kind]}</p>
      {status === undefined ? (
        <FirstCheck notice={notice} pending={pending} check={check} />
      ) : (
        <div className={`${SECTION_CLASS}-card`}>
          <Head summary={summaryOf(status)} checkedAt={status.checkedAt}>
            <Actions status={status} pending={pending} check={check} update={update} />
          </Head>
          <Facts status={status} />
          <Commits status={status} />
        </div>
      )}
      {pending === 'update' ? <div className={`${SECTION_CLASS}-note`}>{UPDATING[kind]}</div> : null}
      {status === undefined ? null : <NoticeLine notice={notice} />}
    </section>
  )
}
