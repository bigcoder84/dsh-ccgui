/**
 * The quota rings' styles: the rings in the sidebar, the floating details card, and the
 * 额度圆环 tab of the settings page. Every class starts with `dsh-pu`, as in the standalone
 * plugin, so nothing here reaches the rest of CC GUI.
 * @module dsh-ccgui/client/usage/usage-styles
 */

const RING_STYLES = `
.dsh-pu { display:flex; gap:2px; align-items:center; }
.dsh-pu[data-rail] { flex-direction:column; }
.dsh-pu-host { display:inline-flex; align-items:center; flex:none; margin:0 2px; }
.dsh-pu-host .dsh-pu-btn { width:34px; height:34px; }
.dsh-pu-btn { position:relative; display:inline-flex; align-items:center; justify-content:center; width:36px; height:36px; padding:0; border:0; border-radius:var(--dsw-radius-sm, 8px); background:transparent; color:var(--dsw-alias-label-primary); cursor:pointer; }
.dsh-pu-btn:hover,.dsh-pu-btn:focus-visible,.dsh-pu-btn[aria-expanded="true"] { background:var(--dsw-alias-interactive-bg-hover); }
.dsh-pu-btn:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:1px; }
.dsh-pu-btn svg.dsh-pu-ring { transform:rotate(-90deg); }
.dsh-pu-ring circle.dsh-pu-arc { transition:stroke-dasharray .5s; }
@media (prefers-reduced-motion: reduce) { .dsh-pu-ring circle.dsh-pu-arc { transition:none; } }
.dsh-pu-glyph { position:absolute; display:flex; pointer-events:none; }
.dsh-pu-glyph[data-dim] { opacity:.5; }
.dsh-pu-dot { position:absolute; top:3px; right:3px; width:7px; height:7px; border-radius:50%; background:var(--dsw-alias-brand-primary, #4d6bfe); box-shadow:0 0 0 1.5px var(--dsw-alias-bg-base, #fff); pointer-events:none; }
.dsh-pu-btn[data-blocked], .dsh-pu-card[data-blocked] { --dsh-pu-warning:var(--dsw-alias-state-warn-primary, #d97706); }
.dsh-pu-ring .dsh-pu-block-track { stroke:var(--dsh-pu-warning); }
.dsh-pu-warning-icon { flex:none; color:var(--dsw-alias-label-primary); }
.dsh-pu-btn .dsh-pu-warning-icon { position:absolute; right:0; bottom:0; border-radius:4px; background:var(--dsw-alias-bg-base); }
`

const CARD_STYLES = `
.dsh-pu-card { position:fixed; z-index:1000; width:280px; max-height:calc(100vh - 16px); overflow:auto; box-sizing:border-box; padding:10px; border:1px solid var(--dsw-alias-border-l1); border-radius:10px; background:var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base)); color:var(--dsw-alias-label-primary); box-shadow:0 8px 24px rgba(0,0,0,.18); font-size:12px; line-height:1.45; }
.dsh-pu-card:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:1px; }
.dsh-pu-card[data-blocked] { border-color:var(--dsh-pu-warning); }
.dsh-pu-head { display:flex; justify-content:space-between; gap:8px; margin-bottom:8px; font-weight:600; font-size:13px; }
.dsh-pu-plan, .dsh-pu-muted { color:var(--dsw-alias-label-secondary); font-weight:400; }
.dsh-pu-row { margin-top:8px; }
.dsh-pu-row-top { display:flex; justify-content:space-between; gap:8px; }
.dsh-pu-bar { position:relative; height:6px; margin:4px 0 3px; border-radius:3px; background:var(--dsw-alias-border-l1); overflow:hidden; }
.dsh-pu-fill { display:block; height:100%; border-radius:3px; }
.dsh-pu-mark { position:absolute; top:0; bottom:0; width:6px; transform:translateX(-50%); display:flex; justify-content:center; background:var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base)); }
.dsh-pu-mark > i { display:block; width:2px; height:100%; border-radius:1px; }
.dsh-pu-verdict { font-weight:500; }
.dsh-pu-resets { margin-top:10px; padding-top:8px; border-top:1px solid var(--dsw-alias-border-l1); }
.dsh-pu-section { font-weight:600; }
.dsh-pu-credit { margin-top:6px; }
.dsh-pu-badge { font-size:11px; color:var(--dsw-alias-label-secondary); }
.dsh-pu-badge[data-status="available"] { color:#10b981; }
.dsh-pu-badge[data-status="expired"], .dsh-pu-badge[data-status="redeemed"] { color:var(--dsw-alias-label-tertiary, #999); }
.dsh-pu-confirm { margin-top:8px; padding:8px; border-radius:8px; background:var(--dsw-alias-interactive-bg-hover); }
.dsh-pu-actions { display:flex; justify-content:flex-end; gap:6px; margin-top:6px; }
.dsh-pu-action { height:26px; padding:0 10px; border:1px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1)); border-radius:6px; background:transparent; color:inherit; font:inherit; cursor:pointer; }
.dsh-pu-action[data-wide] { width:100%; margin-top:8px; }
.dsh-pu-action[data-danger] { border-color:transparent; background:#ef4444; color:#fff; }
.dsh-pu-action:disabled, .dsh-pu-action[aria-disabled="true"] { opacity:.5; cursor:default; }
.dsh-pu-action:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:1px; }
.dsh-pu-note { margin-top:8px; color:var(--dsw-alias-label-secondary); }
.dsh-pu-warning { display:flex; align-items:flex-start; gap:6px; padding:6px 8px; border-radius:6px; background:var(--dsw-alias-interactive-bg-hover); }
`

const EGRESS_STYLES = `
.dsh-pu-egress { margin-top:8px; padding-top:8px; border-top:1px solid var(--dsw-alias-border-l1); }
.dsh-pu-egress-head { display:flex; flex-wrap:wrap; align-items:center; gap:2px; }
.dsh-pu-egress-refresh { display:grid; place-items:center; flex:none; width:24px; height:24px; padding:0; border:0; border-radius:5px; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; }
.dsh-pu-egress-refresh:hover:not([aria-disabled]), .dsh-pu-egress-refresh:focus-visible { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-interactive-bg-hover); }
.dsh-pu-egress-refresh:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:1px; }
.dsh-pu-egress-refresh[aria-disabled] { cursor:default; }
.dsh-pu-egress-refresh[data-refreshing] { color:var(--dsw-alias-brand-primary); }
.dsh-pu-egress-silent { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
@media (prefers-reduced-motion:no-preference) { .dsh-pu-egress-refresh[data-refreshing] svg { animation:dsh-pu-egress-spin .9s linear infinite; } }
@media (prefers-reduced-motion:reduce) { .dsh-pu-egress-silent[data-refreshing] { position:static; width:auto; height:auto; clip-path:none; white-space:normal; } }
@keyframes dsh-pu-egress-spin { to { transform:rotate(360deg); } }
.dsh-pu-egress dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:2px 8px; margin:4px 0 0; }
.dsh-pu-egress dd { margin:0; overflow-wrap:anywhere; }
`

// The tab sits among CC GUI's other settings tabs, so its rows reuse their look
// (settings-page.tsx); only the rule fields need styles of their own.
const SETTINGS_STYLES = `
.dsh-pu-settings { display:flex; flex-direction:column; gap:12px; }
.dsh-pu-settings-note { margin:0; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }
.dsh-pu-settings [role="alert"] { margin:0; color:var(--dsw-alias-state-error-primary); font-size:12px; line-height:18px; }
.dsh-pu-settings [role="status"] { margin:0; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }
.dsh-pu-rule-help { display:flex; flex-direction:column; gap:4px; padding-top:12px; border-top:0.5px solid var(--dsw-alias-border-l2); color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }
.dsh-pu-rule-help p { margin:0; }
.dsh-pu-rule-title { color:var(--dsw-alias-label-primary); font-size:13px; font-weight:500; line-height:20px; }
.dsh-pu-rule { display:flex; flex-direction:column; gap:6px; }
.dsh-pu-rule label { color:var(--dsw-alias-label-primary); font-size:13px; font-weight:500; line-height:20px; }
.dsh-pu-rule-row { display:flex; align-items:center; gap:8px; }
.dsh-pu-rule-row input { flex:1; min-width:0; height:32px; box-sizing:border-box; padding:0 10px; border:.5px solid var(--dsw-alias-border-l3); border-radius:var(--dsw-radius-sm, 8px); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:13px; outline:none; }
.dsh-pu-rule-row input:focus { border-color:var(--dsw-alias-state-business-primary); }
.dsh-pu-rule-row input[aria-invalid="true"] { border-color:var(--dsw-alias-state-error-primary); }
.dsh-pu-rule-retry { align-self:flex-start; }
`

export const USAGE_STYLES = `${RING_STYLES}${CARD_STYLES}${EGRESS_STYLES}${SETTINGS_STYLES}`
