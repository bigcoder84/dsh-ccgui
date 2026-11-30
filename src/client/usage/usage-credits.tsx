/**
 * The Codex card's banked resets: every credit with its status and expiry, and the button
 * that spends the one expiring first. Spending takes one confirmation, or two while the
 * tightest window still has 10% or more left; each step ignores clicks for a moment after it
 * opens, so a double click can never pass two confirmations.
 * @module dsh-ccgui/client/usage/usage-credits
 */

import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { armed, confirmationsFor, minRemaining, usableCredits } from './usage-model.ts'
import { formatDuration } from './usage-pace.ts'
import { DATE_LOCALE, t } from './usage-text.ts'
import type { ResetCredit, ResetCredits as Credits, UsageSnapshot } from './usage-types.ts'

/** Where the card's reset flow is: 'confirm' keeps the card open but dismissable; 'working' locks it. */
export type ResetPhase = 'idle' | 'confirm' | 'working'

type PinnedCredit = Pick<ResetCredit, 'id' | 'expiresAt'>
type Step =
  | { readonly kind: 'idle'; readonly at: number }
  | { readonly kind: 'confirm'; readonly count: number; readonly credit: PinnedCredit; readonly at: number }
  | { readonly kind: 'working'; readonly at: number }
  | { readonly kind: 'done'; readonly message?: string; readonly at: number }
/** A step as `go` takes it; `go` stamps the moment it opens. */
type WithoutAt<T> = T extends unknown ? Omit<T, 'at'> : never
type StepInput = WithoutAt<Step>

const formatDate = (iso: string): string =>
  new Date(iso).toLocaleDateString(DATE_LOCALE, { month: 'short', day: 'numeric' })

function expiryText(credit: ResetCredit, expiresMs: number, now: number): string | null {
  // Expiry only matters while a credit is still usable.
  if (credit.status !== 'available') return null
  if (!Number.isFinite(expiresMs) || credit.expiresAt === undefined) return t('noExpiry')
  if (expiresMs <= now) return t('expiredOn', { date: formatDate(credit.expiresAt) })
  return t('expiresIn', { time: formatDuration(expiresMs - now, t), date: formatDate(credit.expiresAt) })
}

function CreditRow({ credit, now }: { readonly credit: ResetCredit; readonly now: number }): ReactElement {
  const expiresMs = credit.expiresAt ? Date.parse(credit.expiresAt) : NaN
  const expired = Number.isFinite(expiresMs) && expiresMs <= now
  const status = expired && credit.status === 'available' ? 'expired' : credit.status
  const details = [
    credit.grantedAt ? t('grantedOn', { date: formatDate(credit.grantedAt) }) : null,
    expiryText(credit, expiresMs, now),
  ]
  return (
    <div className="dsh-pu-credit" title={credit.description}>
      <div className="dsh-pu-row-top">
        <span>{credit.title ?? t('resetTitle')}</span>
        <span className="dsh-pu-badge" data-status={status}>
          {t(`resetStatus_${status}`)}
        </span>
      </div>
      <div className="dsh-pu-muted">{details.filter(Boolean).join(' · ')}</div>
    </div>
  )
}

function ConfirmPanel({
  step,
  needed,
  remaining,
  go,
  run,
}: {
  readonly step: Extract<Step, { kind: 'confirm' }>
  readonly needed: number
  readonly remaining: number | undefined
  readonly go: (next: StepInput) => void
  readonly run: (credit: PinnedCredit) => void
}): ReactElement {
  const second = step.count === 2
  const { credit } = step
  const text = second
    ? t('confirmWaste', { percent: Math.round(remaining ?? 100) })
    : t('confirmUse', { date: credit.expiresAt ? formatDate(credit.expiresAt) : t('noExpiry') })
  const proceed = (): void => {
    if (!armed(step, Date.now())) return
    if (step.count < needed) go({ kind: 'confirm', count: step.count + 1, credit })
    else run(credit)
  }
  let label = t('confirm')
  if (second) label = t('useAnyway')
  else if (needed > 1) label = t('continue')
  return (
    <div className="dsh-pu-confirm" role="alertdialog" aria-label={text}>
      <div>{text}</div>
      <div className="dsh-pu-actions">
        <button type="button" className="dsh-pu-action" onClick={() => go({ kind: 'idle' })}>
          {t('cancel')}
        </button>
        <button type="button" className="dsh-pu-action" data-danger="" onClick={proceed}>
          {label}
        </button>
      </div>
    </div>
  )
}

function UseResetButton({
  first,
  go,
}: {
  readonly first: ResetCredit | undefined
  readonly go: (next: StepInput) => void
}) {
  return (
    <button
      type="button"
      className="dsh-pu-action"
      data-wide=""
      disabled={!first}
      onClick={() => {
        if (first) go({ kind: 'confirm', count: 1, credit: { id: first.id, expiresAt: first.expiresAt } })
      }}
    >
      {first ? t('useReset') : t('noUsableReset')}
    </button>
  )
}

/** The steps of one reset attempt; each step change also tells the ring how far the flow is. */
function useResetSteps(
  usable: readonly ResetCredit[],
  resetCodex: (creditId: string) => Promise<void>,
  setPhase: (phase: ResetPhase) => void,
) {
  const [step, setStep] = useState<Step>({ kind: 'idle', at: 0 })
  const go = (next: StepInput): void => {
    setStep({ ...next, at: Date.now() })
    setPhase(next.kind === 'confirm' || next.kind === 'working' ? next.kind : 'idle')
  }
  // The credit is fixed when the first confirmation opens; a poll cannot swap it underneath.
  const pinned = step.kind === 'confirm' ? usable.find((credit) => credit.id === step.credit.id) : undefined
  useEffect(() => {
    if (step.kind === 'confirm' && !pinned) go({ kind: 'done', message: t('resetError_no-credit') })
  })
  const run = (credit: PinnedCredit): void => {
    go({ kind: 'working' })
    void resetCodex(credit.id).then(() => go({ kind: 'done' }))
  }
  return { step, pinned, go, run }
}

/**
 * @param props.snapshot - Codex's snapshot, with its banked resets.
 * @param props.resetCodex - spends the credit; the ring shows the outcome.
 * @param props.setPhase - tells the ring how far the flow is, so it keeps the card open.
 * @param props.working - whether a reset is being spent.
 * @returns the resets section.
 */
export function ResetCredits({
  snapshot,
  resetCodex,
  setPhase,
  working,
}: {
  readonly snapshot: UsageSnapshot & { readonly resetCredits: Credits }
  readonly resetCodex: (creditId: string) => Promise<void>
  readonly setPhase: (phase: ResetPhase) => void
  readonly working: boolean
}): ReactElement {
  const now = Date.now()
  const usable = usableCredits(snapshot.resetCredits, now)
  const remaining = minRemaining(snapshot.limits)
  const { step, pinned, go, run } = useResetSteps(usable, resetCodex, setPhase)
  return (
    <div className="dsh-pu-resets">
      <div className="dsh-pu-row-top">
        <span className="dsh-pu-section">{t('resets')}</span>
        <span className="dsh-pu-muted">{t('resetsAvailable', { count: snapshot.resetCredits.availableCount })}</span>
      </div>
      {snapshot.resetCredits.credits.map((credit) => (
        <CreditRow key={credit.id} credit={credit} now={now} />
      ))}
      {!working && step.kind === 'confirm' && pinned ? (
        // A distinct key per step: the second button is a new element, not the first one relabelled.
        <ConfirmPanel
          key={`confirm-${step.count}`}
          step={step}
          needed={confirmationsFor(remaining)}
          remaining={remaining}
          go={go}
          run={run}
        />
      ) : null}
      {working ? <div className="dsh-pu-note">{t('resetting')}</div> : null}
      {step.kind === 'done' && step.message ? (
        <div className="dsh-pu-note" role="status">
          {step.message}
        </div>
      ) : null}
      {!working && (step.kind === 'idle' || step.kind === 'done') ? <UseResetButton first={usable[0]} go={go} /> : null}
    </div>
  )
}
