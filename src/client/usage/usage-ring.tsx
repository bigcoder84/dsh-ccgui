/**
 * One provider's ring button: the outer track is the weekly window and the inner one the
 * 5-hour window (a single ring when there is one window), the arc's length is what is left,
 * and its color steps down as it runs out. Hovering or clicking opens the details card,
 * which is portalled to the body so a transformed sidebar cannot clip it.
 * @module dsh-ccgui/client/usage/usage-ring
 */

import { createPortal } from 'react-dom'
import { useId } from 'react'
import type { ReactElement } from 'react'
import { UsageCard } from './usage-card.tsx'
import { Glyph, WarningIcon } from './usage-icons.tsx'
import { TONES, isVisible, nameOf, remainingOf, ringPresentation, tone } from './usage-model.ts'
import { useRingCard } from './usage-ring-card.ts'
import type { RingCard } from './usage-ring-card.ts'
import type { EgressRefreshState } from './usage-store.ts'
import { t } from './usage-text.ts'
import type { ResetResult, UsageLimit, UsageSnapshot } from './usage-types.ts'

/** One geometry for every provider, so a single-window ring is as large as a double one. */
const RING = { size: 34, stroke: 2.25, glyph: 12 } as const
const RING_SPACING = 4.5
/** An empty track is drawn faintly; a blocked one is dashed in the warning color. */
const TRACK_OPACITY = 0.15

function Track({
  row,
  index,
  blocked,
}: {
  readonly row: UsageLimit | null
  readonly index: number
  readonly blocked: boolean
}) {
  const center = RING.size / 2
  const r = (RING.size - RING.stroke) / 2 - index * RING_SPACING
  const remaining = row ? (remainingOf(row) ?? 0) : 0
  return (
    <g>
      <circle
        cx={center}
        cy={center}
        r={r}
        strokeWidth={RING.stroke}
        stroke="currentColor"
        opacity={blocked ? 1 : TRACK_OPACITY}
        className={blocked ? 'dsh-pu-block-track' : undefined}
        strokeDasharray={blocked ? '3 3' : undefined}
      />
      {remaining > 0 ? (
        <circle
          className="dsh-pu-arc"
          cx={center}
          cy={center}
          r={r}
          strokeWidth={RING.stroke}
          stroke={TONES[tone(remaining)]}
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${remaining} 100`}
        />
      ) : null}
    </g>
  )
}

function Ring({ rows, blocked }: { readonly rows: readonly UsageLimit[]; readonly blocked: boolean }): ReactElement {
  const tracks = rows.length ? rows : [null]
  return (
    <svg
      className="dsh-pu-ring"
      width={RING.size}
      height={RING.size}
      viewBox={`0 0 ${RING.size} ${RING.size}`}
      fill="none"
      aria-hidden
    >
      {tracks.map((row, index) => (
        <Track key={row?.window ?? 'empty'} row={row} index={index} blocked={blocked} />
      ))}
    </svg>
  )
}

export interface ProviderRingProps {
  readonly snapshot: UsageSnapshot
  readonly wide: boolean
  readonly resetCodex: (creditId: string) => Promise<ResetResult | null>
  readonly refreshUsage: () => Promise<void>
  readonly refreshEgress: (provider: string) => Promise<void>
  readonly egressRefreshState: EgressRefreshState | undefined
  readonly egressLocked: boolean
}

function RingButton({
  snapshot,
  card,
  cardId,
}: {
  readonly snapshot: UsageSnapshot
  readonly card: RingCard
  readonly cardId: string
}): ReactElement {
  const { blocked, warning, rows, summary, dot } = ringPresentation(snapshot, t, Date.now())
  const { anchor, cardRef } = card
  const label = t('aria', { name: nameOf(snapshot.provider), summary }) + (dot ? ` · ${t('resetReady')}` : '')
  return (
    <button
      type="button"
      className="dsh-pu-btn"
      data-blocked={blocked ?? undefined}
      ref={card.buttonRef}
      aria-expanded={Boolean(anchor)}
      aria-haspopup="dialog"
      aria-controls={anchor ? cardId : undefined}
      aria-label={label}
      onMouseEnter={card.show}
      onFocus={card.focus}
      onMouseLeave={card.scheduleClose}
      onBlur={(event) => {
        const next = event.relatedTarget instanceof Node ? event.relatedTarget : null
        if (!cardRef.current?.contains(next)) card.scheduleClose()
      }}
      onClick={(event) => {
        event.stopPropagation()
        card.click(event.detail === 0)
      }}
    >
      <Ring rows={rows} blocked={Boolean(blocked)} />
      <span className="dsh-pu-glyph" data-dim={rows.length || blocked ? undefined : ''}>
        <Glyph provider={snapshot.provider} size={RING.glyph} />
      </span>
      {warning ? <WarningIcon /> : null}
      {dot ? <span className="dsh-pu-dot" aria-hidden /> : null}
    </button>
  )
}

/**
 * @param props - the provider's snapshot and what its card can do.
 * @returns the ring, and its card while open; nothing for a signed-out or unsupported provider.
 */
export function ProviderRing(props: ProviderRingProps): ReactElement | null {
  const { snapshot, wide } = props
  const card = useRingCard(snapshot, props.resetCodex)
  const cardId = useId()
  // A manual probe can succeed while quota is unavailable; keep its open card and focus until dismissed.
  if (!card.anchor && !isVisible(snapshot)) return null
  return (
    <>
      <RingButton snapshot={snapshot} card={card} cardId={cardId} />
      {card.anchor
        ? createPortal(
            <UsageCard
              snapshot={snapshot}
              anchor={card.anchor}
              wide={wide}
              resetCodex={card.runReset}
              resetResult={card.resetResult}
              phase={card.phase}
              setPhase={card.updatePhase}
              refreshUsage={props.refreshUsage}
              egressRefreshState={props.egressRefreshState}
              egressLocked={props.egressLocked}
              refreshEgress={() => {
                card.cancelClose()
                card.pin()
                void props.refreshEgress(snapshot.provider)
              }}
              cardRef={card.cardRef}
              cardId={cardId}
              onEnter={card.cancelClose}
              onLeave={card.scheduleClose}
            />,
            document.body,
          )
        : null}
    </>
  )
}
