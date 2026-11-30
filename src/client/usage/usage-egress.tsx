/**
 * The card's 官网探测出口 block: the public IP, region and time the Host saw when it last asked
 * the provider's website, and the icon that probes again. The observation is the website's,
 * not necessarily the usage API's or the CLI's, and the card says so.
 * @module dsh-ccgui/client/usage/usage-egress
 */

import type { ReactElement } from 'react'
import { RefreshIcon } from './usage-icons.tsx'
import { egressFeedback, egressRegion } from './usage-model.ts'
import { DATE_LOCALE, t } from './usage-text.ts'
import type { EgressObservation } from './usage-types.ts'
import type { EgressRefreshState } from './usage-store.ts'

function CheckedAt({ egress }: { readonly egress: EgressObservation }): ReactElement {
  const checked = Date.parse(egress.checkedAt ?? '')
  if (!Number.isFinite(checked)) return <dd>{t('egressUnknown')}</dd>
  return (
    <dd>
      <time dateTime={egress.checkedAt}>
        {new Date(checked).toLocaleString(DATE_LOCALE, { dateStyle: 'short', timeStyle: 'medium' })}
      </time>
    </dd>
  )
}

function EgressFields({ egress }: { readonly egress: EgressObservation }): ReactElement {
  const region = egressRegion(egress.country, DATE_LOCALE)
  const unknown = t('egressUnknown')
  return (
    <dl>
      <dt className="dsh-pu-muted">{t('egressHost')}</dt>
      <dd>{egress.host || unknown}</dd>
      <dt className="dsh-pu-muted">{t('egressIp')}</dt>
      <dd>{egress.ip || unknown}</dd>
      <dt className="dsh-pu-muted">{t('egressCountry')}</dt>
      <dd>
        {region ? (
          <>
            <span aria-hidden>{region.flag}</span> {region.name}
          </>
        ) : (
          unknown
        )}
      </dd>
      <dt className="dsh-pu-muted">{t('egressCheckedAt')}</dt>
      <CheckedAt egress={egress} />
    </dl>
  )
}

function RefreshButton({
  disabled,
  refreshing,
  describedBy,
  onRefresh,
}: {
  readonly disabled: boolean
  readonly refreshing: boolean
  readonly describedBy: string | undefined
  readonly onRefresh: () => void
}) {
  const label = t('refreshEgress')
  return (
    <button
      type="button"
      className="dsh-pu-egress-refresh"
      title={label}
      aria-label={label}
      aria-disabled={disabled || undefined}
      data-refreshing={refreshing ? '' : undefined}
      aria-describedby={describedBy}
      onClick={() => {
        if (!disabled) onRefresh()
      }}
    >
      <RefreshIcon />
    </button>
  )
}

/**
 * @param props.egress - the last observation.
 * @param props.refreshEgress - probes again.
 * @param props.refreshState - how the last manual probe went.
 * @param props.locked - whether a settings save or a reset holds the probe back.
 * @param props.cardId - the card's id, to name the status line.
 * @returns the block.
 */
export function EgressDetails({
  egress,
  refreshEgress,
  refreshState,
  locked,
  cardId,
}: {
  readonly egress: EgressObservation
  readonly refreshEgress: () => void
  readonly refreshState: EgressRefreshState | undefined
  readonly locked: boolean
  readonly cardId: string
}): ReactElement {
  const feedback = egressFeedback(egress, refreshState)
  const statusId = `${cardId}-egress-status`
  const refreshing = refreshState === 'pending'
  const showFeedback = feedback === 'egressRefreshFailed' || feedback === 'egressRefreshUnknown'
  return (
    <div className="dsh-pu-egress">
      <div className="dsh-pu-egress-head">
        <div className="dsh-pu-section">{t('egressTitle')}</div>
        <RefreshButton
          disabled={locked || refreshing}
          refreshing={refreshing}
          describedBy={feedback ? statusId : undefined}
          onRefresh={refreshEgress}
        />
      </div>
      <div
        id={statusId}
        role="status"
        className={showFeedback ? 'dsh-pu-note' : 'dsh-pu-egress-silent'}
        data-refreshing={refreshing ? '' : undefined}
      >
        {feedback ? t(feedback) : null}
      </div>
      <div className="dsh-pu-muted">{t('egressDisclaimer')}</div>
      <EgressFields egress={egress} />
    </div>
  )
}
