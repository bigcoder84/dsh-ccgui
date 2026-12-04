/**
 * Class names and styles of the task bar and the session list's background badge. The bar
 * takes the geometry of the harness's queued-message dock (QueueDock in ui-conversation): as
 * wide as the composer card, tucked into its top edge, in the menu's frosted panel. The
 * fallbacks carry this plugin's guesses: the variables are the harness's own and may change.
 * @module dsh-ccgui/client/background/task-bar-styles
 */

export const TASK_BAR_CLASSES = {
  bar: 'dsh-cli-tasks',
  panel: 'dsh-cli-tasks-panel',
  head: 'dsh-cli-tasks-head',
  headline: 'dsh-cli-tasks-headline',
  chevron: 'dsh-cli-tasks-chevron',
  list: 'dsh-cli-tasks-list',
  row: 'dsh-cli-tasks-row',
  name: 'dsh-cli-tasks-name',
  step: 'dsh-cli-tasks-step',
  status: 'dsh-cli-tasks-status',
  stop: 'dsh-cli-tasks-stop',
  icon: 'dsh-cli-tasks-icon',
  spinner: 'dsh-cli-tasks-spinner',
  badge: 'dsh-cli-tasks-badge',
} as const

const C = TASK_BAR_CLASSES
const SPIN = 'dsh-cli-tasks-spin'

export const TASK_BAR_STYLES = `
.${C.bar} {
  --dsh-cli-tasks-inset: var(--dsh-composer-dock-inset, 12px);
  --dsh-cli-tasks-clearance: var(--dsh-composer-side-clearance, 0px);
  box-sizing: border-box;
  flex: none;
  width: calc(100% - 2 * var(--dsh-cli-tasks-clearance) - 2 * var(--dsh-cli-tasks-inset));
  max-width: calc(var(--dsh-composer-card-max-width, 720px) - 2 * var(--dsh-cli-tasks-inset));
  margin: 0 auto calc(0px - var(--dsh-composer-stack-gap, 6px) - 3px);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.${C.panel} {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: 2px 0 4px;
  border-radius: var(--dsw-radius-lg, 12px) var(--dsw-radius-lg, 12px) 0 0;
}
.${C.panel}::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1));
  backdrop-filter: var(--dsw-menu-backdrop-filter);
  pointer-events: none;
}
.${C.panel}::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-bottom: none;
  border-radius: inherit;
  pointer-events: none;
}
.${C.head} {
  display: flex;
  align-items: center;
  gap: 10px;
  box-sizing: border-box;
  width: 100%;
  height: 36px;
  padding: 4px 12px;
  border: none;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.${C.head}:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
@media (hover: hover) {
  .${C.head}:hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.${C.headline} { flex: 1; min-width: 0; font-size: 13px; font-weight: 500; line-height: 24px; }
.${C.chevron} {
  width: 6px; height: 6px; margin-right: 2px;
  border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg) translateY(-2px);
  opacity: 0.6;
}
.${C.head}[aria-expanded='false'] .${C.chevron} { transform: rotate(-45deg); }
.${C.list} { margin: 0; padding: 0 4px; list-style: none; max-height: 132px; overflow-y: auto; }
.${C.row} { display: flex; align-items: center; gap: 10px; min-height: 28px; padding: 0 8px; border-radius: var(--dsw-radius-sm); }
.${C.name} { flex: 1; min-width: 0; overflow: hidden; color: var(--dsw-alias-label-primary); text-overflow: ellipsis; white-space: nowrap; }
.${C.step} { flex: 0 1 auto; max-width: 40%; min-width: 0; overflow: hidden; color: var(--dsw-alias-label-tertiary); font-family: var(--dsw-font-mono, ui-monospace, monospace); text-overflow: ellipsis; white-space: nowrap; }
.${C.status} { flex: none; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.${C.stop} {
  flex: none;
  padding: 0 8px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  line-height: 20px;
  cursor: pointer;
}
.${C.stop}:disabled { cursor: default; opacity: 0.6; }
@media (hover: hover) {
  .${C.stop}:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover-danger, var(--dsw-alias-interactive-bg-hover)); color: var(--dsw-alias-state-error-primary); }
}
.${C.icon}, .${C.spinner} { flex: none; }
.${C.spinner} { color: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); animation: ${SPIN} 0.9s linear infinite; }
.${C.icon}[data-state='completed'] { color: var(--dsw-alias-state-success-primary); }
.${C.icon}[data-state='failed'] { color: var(--dsw-alias-state-error-primary); }
.${C.icon}[data-state='stopped'] { color: var(--dsw-alias-label-tertiary); }
.${C.badge} {
  display: inline-flex; align-items: center; gap: 3px; flex: none;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px; font-variant-numeric: tabular-nums; line-height: 16px;
}
@keyframes ${SPIN} { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .${C.spinner} { animation: none; }
}
`
