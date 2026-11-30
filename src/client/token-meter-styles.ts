/**
 * Class names and styles of the CLI token meter. The trigger and the panel's frame and
 * placement are the context meter's (context-meter-styles), so both read as the harness's
 * pair; these are only the panel's contents, after the harness's token panel.
 * @module dsh-ccgui/client/token-meter-styles
 */

export const TOKEN_PANEL_CLASS = 'dsh-cli-tokens-panel'
export const TOKEN_HEADER_CLASS = 'dsh-cli-tokens-header'
export const TOKEN_TOTAL_CLASS = 'dsh-cli-tokens-total'
export const TOKEN_ICON_CLASS = 'dsh-cli-tokens-icon'
export const TOKEN_DIVIDER_CLASS = 'dsh-cli-tokens-divider'
export const TOKEN_ROW_CLASS = 'dsh-cli-tokens-row'
export const TOKEN_NOTE_CLASS = 'dsh-cli-tokens-note'

export const TOKEN_METER_STYLES = `
.${TOKEN_PANEL_CLASS} { width: min(300px, calc(100vw - 24px)); padding: 12px 16px; }
.${TOKEN_ICON_CLASS} {
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.3;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.${TOKEN_HEADER_CLASS} {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.${TOKEN_TOTAL_CLASS} { margin-left: auto; font-variant-numeric: tabular-nums; }
.${TOKEN_DIVIDER_CLASS} { height: 1px; margin: 8px 0; background: var(--dsw-alias-border-l2); }
.${TOKEN_ROW_CLASS} {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
.${TOKEN_ROW_CLASS} > :last-child { color: var(--dsw-alias-label-secondary); }
.${TOKEN_NOTE_CLASS} { margin: 0; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
`
