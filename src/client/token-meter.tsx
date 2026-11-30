/// <reference lib="dom" />

/**
 * The token meter of a CLI session, beside its context meter where the harness shows its own:
 * the tokens spent and the cache hit rate, opening a panel that breaks them down and says how
 * they were counted. It looks like the harness's meter; the figures are the sum of the `usage`
 * each CLI turn reports, kept apart from the harness's token accounting.
 * @module dsh-ccgui/client/token-meter
 */

import { useCallback, useId, useRef, useState } from 'react'
import type { CSSProperties, ReactElement, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TokenUsage } from './context-api.ts'
import { METER_CLASS, METER_PANEL_CLASS, METER_TRIGGER_CLASS } from './context-meter-styles.ts'
import { useDismiss } from './meter-dismiss.ts'
import { formatTokens, formatTokensInFull } from './token-format.ts'
import {
  TOKEN_DIVIDER_CLASS,
  TOKEN_HEADER_CLASS,
  TOKEN_ICON_CLASS,
  TOKEN_NOTE_CLASS,
  TOKEN_PANEL_CLASS,
  TOKEN_ROW_CLASS,
  TOKEN_TOTAL_CLASS,
} from './token-meter-styles.ts'

const TITLE = 'Token 用量'
const HIT_LABEL = '缓存命中'
/** How the figures were counted, which the harness's own meter does not need to say. */
const SCOPE_NOTE =
  '统计口径：这个会话里当前 CLI 每轮结束时报告的用量之和，CLI 进程重启后接着累计，插件重启后从零开始。' +
  '缓存命中 = 缓存读取 ÷（未缓存输入 + 缓存读取 + 缓存写入）。'

/** The figures the meter shows, worked out once per render. */
interface Totals {
  readonly total: number
  /** Whole percent, or undefined when no input was counted at all. */
  readonly hitPercent: number | undefined
}

/**
 * Total the tokens and work out the share of input read from the cache.
 * @param tokens - what the CLI's turns spent.
 * @returns the total and the hit rate.
 */
export function totalsOf({ input, cachedRead, cachedWrite, output }: TokenUsage): Totals {
  const prompt = input + cachedRead + cachedWrite
  return {
    total: prompt + output,
    hitPercent: prompt === 0 ? undefined : Math.round((cachedRead / prompt) * 100),
  }
}

/** A database, as the harness draws its token meter's mark. */
function TokenIcon(): ReactElement {
  return (
    <svg className={TOKEN_ICON_CLASS} viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <ellipse cx="8" cy="3.5" rx="5.5" ry="2" />
      <path d="M2.5 3.5v9c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2v-9" />
      <path d="M2.5 8c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2" />
    </svg>
  )
}

function Row({ label, value }: { readonly label: string; readonly value: string }): ReactElement {
  return (
    <div className={TOKEN_ROW_CLASS}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  )
}

interface PanelProps {
  readonly tokens: TokenUsage
  readonly totals: Totals
  readonly anchorStyle: CSSProperties
  readonly panelRef: RefObject<HTMLDivElement>
}

function TokenPanel({ tokens, totals, anchorStyle, panelRef }: PanelProps): ReactElement {
  const full = (value: number): string => `${formatTokensInFull(value)} tok`
  return (
    <div
      ref={panelRef}
      className={`${METER_PANEL_CLASS} ${TOKEN_PANEL_CLASS}`}
      style={anchorStyle}
      role="dialog"
      aria-label={TITLE}
    >
      <div className={TOKEN_HEADER_CLASS}>
        <TokenIcon />
        <span>{TITLE}</span>
        <span className={TOKEN_TOTAL_CLASS}>{full(totals.total)}</span>
      </div>
      <div className={TOKEN_DIVIDER_CLASS} />
      {totals.hitPercent === undefined ? null : <Row label={HIT_LABEL} value={`${totals.hitPercent}%`} />}
      <Row label="未缓存输入" value={full(tokens.input)} />
      <Row label="缓存读取" value={full(tokens.cachedRead)} />
      {tokens.cachedWrite > 0 ? <Row label="缓存写入" value={full(tokens.cachedWrite)} /> : null}
      <Row label="输出" value={full(tokens.output)} />
      <div className={TOKEN_DIVIDER_CLASS} />
      <p className={TOKEN_NOTE_CLASS}>{SCOPE_NOTE}</p>
    </div>
  )
}

/**
 * Render the token meter for what a CLI's turns have spent.
 * @param props - the CLI's figures.
 * @param props.tokens - the tokens spent, by kind.
 * @returns the meter.
 */
export function TokenMeter({ tokens }: { readonly tokens: TokenUsage }): ReactElement {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => {
    setOpen(false)
  }, [])
  useDismiss(open, close, rootRef, panelRef)
  const anchorStyle = {
    '--dsh-cli-context-anchor': `--dsh-cli-tokens-${useId().replaceAll(':', '')}`,
  } as CSSProperties
  const totals = totalsOf(tokens)
  const hit = totals.hitPercent === undefined ? '' : ` · ${HIT_LABEL} ${totals.hitPercent}%`
  const reading = `${formatTokens(totals.total)} tok${hit}`
  return (
    <span ref={rootRef} className={METER_CLASS} style={anchorStyle}>
      <Tooltip label={TITLE} side="top" delayMs={200} disabled={open}>
        <button
          type="button"
          className={METER_TRIGGER_CLASS}
          aria-label={`${TITLE} ${reading}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
          }}
        >
          <TokenIcon />
          <span>{reading}</span>
        </button>
      </Tooltip>
      {open &&
        createPortal(
          <TokenPanel tokens={tokens} totals={totals} anchorStyle={anchorStyle} panelRef={panelRef} />,
          document.body,
        )}
    </span>
  )
}
