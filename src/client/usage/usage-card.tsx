/**
 * The details card a ring opens: plan, every window with its remaining share, reset time and
 * pace, extra lines, Codex's banked resets, the notes explaining a failure or pause, and the
 * website egress block. Positioned fixed beside (rail) or above (wide sidebar) its ring.
 * @module dsh-ccgui/client/usage/usage-card
 */

import type { MouseEventHandler, ReactElement, RefObject } from 'react'
import { ResetCredits } from './usage-credits.tsx'
import type { ResetPhase } from './usage-credits.tsx'
import { EgressDetails } from './usage-egress.tsx'
import { WarningIcon } from './usage-icons.tsx'
import {
  PACE_TONES,
  TONES,
  blockedReason,
  cardPosition,
  claudeFailureNote,
  isEgressBlock,
  nameOf,
  refreshStatus,
  remainingOf,
  tone,
  visibleQuota,
  windowName,
} from './usage-model.ts'
import type { CardAnchor } from './usage-model.ts'
import { derivePace, formatDuration, paceWarning } from './usage-pace.ts'
import type { EgressRefreshState } from './usage-store.ts'
import { DATE_LOCALE, hasText, t } from './usage-text.ts'
import type { ResetResult, UsageLimit, UsageSnapshot } from './usage-types.ts'

/** Under a minute to go reads as "soon" rather than a countdown. */
const SOON_MS = 60_000

function LimitRow({
  limit,
  remaining,
  now,
}: {
  readonly limit: UsageLimit
  readonly remaining: number
  readonly now: number
}) {
  const resetMs = limit.resetsAt ? Date.parse(limit.resetsAt) - now : NaN
  const pace = derivePace({
    nowMs: now,
    remainingPercent: remaining,
    resetsAt: limit.resetsAt,
    windowDurationMins: limit.windowDurationMins,
  })
  const warning = pace ? paceWarning(pace, t) : null
  return (
    <div className="dsh-pu-row">
      <div className="dsh-pu-row-top">
        <span>{windowName(limit.window, t)}</span>
        <span>{t('remaining', { percent: Math.round(remaining) })}</span>
      </div>
      <div className="dsh-pu-bar">
        <span className="dsh-pu-fill" style={{ width: `${remaining}%`, background: TONES[tone(remaining)] }} />
        {pace && remaining > 0 && remaining < 100 ? (
          <span className="dsh-pu-mark" style={{ left: `${pace.expectedRemainingPercent}%` }}>
            <i style={{ background: PACE_TONES[pace.status] }} />
          </span>
        ) : null}
      </div>
      {Number.isFinite(resetMs) ? (
        <div className="dsh-pu-muted">
          {resetMs > SOON_MS ? t('resetIn', { time: formatDuration(resetMs, t) }) : t('soon')}
        </div>
      ) : null}
      {warning ? (
        <div className="dsh-pu-verdict" style={{ color: PACE_TONES.behind }}>
          {warning}
        </div>
      ) : null}
    </div>
  )
}

function ResetOutcome({ result, blocked }: { readonly result: ResetResult; readonly blocked: string | null }) {
  let message: string
  if (!result.ok && isEgressBlock(result.code)) {
    message =
      result.code === blocked ? t('egressResetStopped') : t('egressResetBlocked', { reason: t(result.code ?? '') })
  } else {
    const key = result.ok ? `outcome_${result.outcome ?? ''}` : `resetError_${result.code ?? ''}`
    message = t(hasText(key) ? key : 'resetError_unknown')
  }
  const done = result.ok && result.outcome === 'reset'
  return (
    <div className="dsh-pu-note" role="status" style={done ? { color: PACE_TONES.ahead } : undefined}>
      {message}
    </div>
  )
}

/** Which note explains the card: a failure, a manual-mode hint, a throttled empty card, or the Host's detail. */
function noteFor(snapshot: UsageSnapshot, quota: UsageSnapshot | null, failure: string | null, empty: boolean) {
  const detail = failure ?? quota?.detail ?? (quota?.status === 'unsupported' ? 'usageUnsupported' : null)
  const manualNote = snapshot.quotaManual ? `manual-${detail ?? ''}` : null
  if (manualNote && hasText(manualNote)) return manualNote
  return detail === 'rate-limited' && empty ? 'rate-limited-empty' : detail
}

export interface CardProps {
  readonly snapshot: UsageSnapshot
  readonly anchor: CardAnchor
  readonly wide: boolean
  readonly resetCodex: ((creditId: string) => Promise<void>) | undefined
  readonly resetResult: ResetResult | null
  readonly phase: ResetPhase
  readonly setPhase: (phase: ResetPhase) => void
  readonly refreshUsage: () => Promise<void>
  readonly refreshEgress: () => void
  readonly egressRefreshState: EgressRefreshState | undefined
  readonly egressLocked: boolean
  readonly cardRef: RefObject<HTMLDivElement>
  readonly cardId: string
  readonly onEnter: MouseEventHandler
  readonly onLeave: MouseEventHandler
}

function CardStatus({ snapshot, cardRef, refreshUsage }: Pick<CardProps, 'snapshot' | 'cardRef' | 'refreshUsage'>) {
  const blocked = blockedReason(snapshot)
  const refresh = refreshStatus(snapshot)
  return (
    <>
      {blocked ? (
        <div className="dsh-pu-warning" role="status">
          <WarningIcon />
          <div>
            <strong>{t(blocked)}</strong>
            <div>{t('egressPaused')}</div>
            <div>{t('egressRecovery')}</div>
          </div>
        </div>
      ) : null}
      {refresh ? (
        <div role="status" className="dsh-pu-note">
          {t(refresh)}
        </div>
      ) : null}
      {refresh === 'refresh-failed' ? (
        <button
          type="button"
          className="dsh-pu-action"
          data-wide=""
          onClick={() => {
            cardRef.current?.focus()
            void refreshUsage()
          }}
        >
          {t('refreshUsage')}
        </button>
      ) : null}
    </>
  )
}

function CardResets({ quota, props }: { readonly quota: UsageSnapshot | null; readonly props: CardProps }) {
  const { resetCodex, phase, setPhase, resetResult, snapshot } = props
  const credits = quota?.provider === 'codex' ? quota.resetCredits : undefined
  let section: ReactElement | null = null
  if (quota && credits && resetCodex) {
    section = (
      <ResetCredits
        snapshot={{ ...quota, resetCredits: credits }}
        resetCodex={resetCodex}
        setPhase={setPhase}
        working={phase === 'working'}
      />
    )
  } else if (phase === 'working') {
    section = (
      <div className="dsh-pu-note" role="status">
        {t('resetting')}
      </div>
    )
  }
  return (
    <>
      {section}
      {resetResult && phase === 'idle' ? <ResetOutcome result={resetResult} blocked={blockedReason(snapshot)} /> : null}
    </>
  )
}

function CardNotes({
  props,
  quota,
  limits,
}: {
  readonly props: CardProps
  readonly quota: UsageSnapshot | null
  readonly limits: readonly UsageLimit[]
}) {
  const { snapshot, cardId } = props
  const failure = claudeFailureNote(snapshot)
  const note = noteFor(snapshot, quota, failure, !limits.length)
  const fetchedAt = new Date(quota?.fetchedAt ?? '')
  const time = fetchedAt.toLocaleTimeString(DATE_LOCALE, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return (
    <>
      {quota && !limits.length && !note ? <div className="dsh-pu-note">{t('noData')}</div> : null}
      {note && hasText(note) ? (
        <div
          id={failure ? `${cardId}-failure` : undefined}
          className="dsh-pu-note"
          role={failure ? 'status' : undefined}
        >
          {t(note)}
        </div>
      ) : null}
      {quota ? <div className="dsh-pu-note">{t('updated', { time })}</div> : null}
      {snapshot.quotaManual || snapshot.status === 'manual' ? (
        <div className="dsh-pu-note">{t('manualQuotaHint')}</div>
      ) : null}
    </>
  )
}

/**
 * @param props - the snapshot, where the ring is, and the actions the card offers.
 * @returns the card.
 */
export function UsageCard(props: CardProps): ReactElement {
  const { snapshot, anchor, wide, cardRef, cardId, onEnter, onLeave } = props
  const style = cardPosition(anchor, wide, window.innerWidth, window.innerHeight)
  const now = Date.now()
  const failure = claudeFailureNote(snapshot)
  const quota = visibleQuota(snapshot)
  const limits = quota && !failure ? quota.limits.filter((limit) => remainingOf(limit) !== undefined) : []
  const name = nameOf(snapshot.provider)
  return (
    <div
      id={cardId}
      className="dsh-pu-card"
      data-blocked={blockedReason(snapshot) ?? undefined}
      role="dialog"
      aria-label={t('usageDialog', { name })}
      aria-describedby={failure ? `${cardId}-failure` : undefined}
      tabIndex={-1}
      style={style}
      ref={cardRef}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <div className="dsh-pu-head">
        <span>{name}</span>
        {quota?.planName ? <span className="dsh-pu-plan">{quota.planName}</span> : null}
      </div>
      <CardStatus snapshot={snapshot} cardRef={cardRef} refreshUsage={props.refreshUsage} />
      {limits.map((limit) => (
        <LimitRow key={limit.window} limit={limit} remaining={remainingOf(limit) ?? 0} now={now} />
      ))}
      {quota?.lines.map((line) => (
        <div key={line.label} className="dsh-pu-row dsh-pu-row-top">
          <span>{t(line.label)}</span>
          <span>{line.value}</span>
        </div>
      ))}
      <CardResets quota={quota} props={props} />
      <CardNotes props={props} quota={quota} limits={limits} />
      {snapshot.egress ? (
        <EgressDetails
          egress={snapshot.egress}
          refreshEgress={props.refreshEgress}
          refreshState={props.egressRefreshState}
          locked={props.egressLocked || props.phase === 'working'}
          cardId={cardId}
        />
      ) : null}
    </div>
  )
}
