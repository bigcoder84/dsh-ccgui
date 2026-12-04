/**
 * Shared names.
 * @module dsh-ccgui/constants
 */

/**
 * The only tool a CLI session calls in the harness. The name is deliberately not
 * one the harness ships, so a CLI call can never reach a real tool body and run a
 * command the CLI already ran.
 */
export const CLI_TOOL_NAME = 'cli_tool'

/** Every CLI's provider route starts with this; the rest is its configured id. */
export const CLI_ROUTE_PREFIX = 'cli-'

/**
 * Name a CLI's provider route.
 * @param id - the configured agent id.
 * @returns its route.
 */
export const cliRoute = (id: string): string => `${CLI_ROUTE_PREFIX}${id}`

/**
 * Whether a provider route is a CLI's rather than one of the harness's own.
 * @param provider - a provider route, or nothing before one is chosen.
 * @returns true for a CLI route.
 */
export const isCliRoute = (provider: string | undefined): boolean => provider?.startsWith(CLI_ROUTE_PREFIX) ?? false

/** A one-line menu row has room for a short numeric label, not a sentence of marketing copy. */
const MAX_COMPACT_DESCRIPTION = 20
/** A decimal point is not prose punctuation: it belongs to a cost multiplier like x0.00. */
const PROSE_PUNCTUATION = /[,;:!?，。；：！？]/

/**
 * The part of a model's description the menu shows beside its name: a compact label such as
 * CodeBuddy's `x0.29 credits`, which tells apart tiers that share a name. Sentences about what
 * a model is good at are left out. The server side decides with the same rule whether such
 * labels can tell same-named rows apart, so a row never relies on text the menu hides.
 * @param description - what the CLI said about the model.
 * @returns the label to show, or undefined when there is none worth showing.
 */
export function compactDescription(description: string | undefined): string | undefined {
  const text = description?.trim() ?? ''
  if (text.length === 0 || text.length > MAX_COMPACT_DESCRIPTION) return undefined
  return PROSE_PUNCTUATION.test(text) || !/\d/.test(text) ? undefined : text
}

/** Model id meaning whatever the CLI itself is set to. */
export const DEFAULT_MODEL_ID = 'default'

/**
 * Follows the name of the model the CLI is set to, on the row standing for that setting. The
 * harness shows it as it is; the plugin's picker marks that row by its place instead.
 */
export const DEFAULT_MODEL_SUFFIX = '（默认）'

/** Path prefix of the 变更 panel's git routes; the browser posts to `<prefix>/<operation>`. */
export const GIT_ROUTE_PREFIX = '/dsh-ccgui/git'

/**
 * The route the composer's mode control posts to. It only lists the modes a CLI reported
 * and sends the chosen id back to that CLI, unchanged.
 */
export const MODE_ROUTE_PREFIX = '/dsh-ccgui/modes'

/**
 * Codex's fast mode, as codex-acp reports it: a select whose values are these two. The
 * composer shows it as one toggle, so both ends of it must be known by value.
 */
export const FAST_MODE_ON = 'on'
export const FAST_MODE_OFF = 'off'

/**
 * The route the settings page's CLI list posts to: it lists every configured CLI with its
 * switch, and switches one on or off.
 */
export const CLI_SWITCH_ROUTE = '/dsh-ccgui/clis'

/** The route the composer's context meter reads: how full a CLI session says its context is. */
export const CONTEXT_ROUTE = '/dsh-ccgui/context'

/**
 * Prefix of the background task routes: the composer's task bar and the session list call
 * `<prefix>/<operation>`, one of {@link BACKGROUND_OPERATIONS}.
 */
export const BACKGROUND_ROUTE_PREFIX = '/dsh-ccgui/background'

/** The background task operations under {@link BACKGROUND_ROUTE_PREFIX}. */
export const BACKGROUND_OPERATIONS = {
  /** POST `{ sessionId, provider }`: the tasks of that session's CLI. */
  list: 'list',
  /** POST `{ sessionId, provider, taskId }`: stop one of them. */
  stop: 'stop',
  /** GET: how many tasks are running in each session, by session id. */
  running: 'running',
  /** GET: the background settings. */
  settings: 'settings',
  /** POST `{ autoContinue }`: save the background settings. */
  save: 'save',
} as const

/** The route the 变更 panel's AI button posts to: a commit message for the selected files. */
export const COMMIT_MESSAGE_ROUTE = '/dsh-ccgui/commit-message'

/**
 * Prefix of the quota rings' routes; the browser calls `<prefix>/<operation>`, where the
 * operation is one of {@link USAGE_OPERATIONS}. The quota rings' Node and browser halves
 * share nothing else.
 */
export const USAGE_ROUTE_PREFIX = '/dsh-ccgui/usage'

/** The quota rings' operations under {@link USAGE_ROUTE_PREFIX}. */
export const USAGE_OPERATIONS = {
  /** GET `?providers=claude,codex`: one snapshot per provider asked for. */
  snapshot: 'snapshot',
  /** POST `{ creditId, idempotencyKey }`: spend one banked Codex reset. */
  codexReset: 'codex-reset',
  /** GET the egress rules and the auto-detect switch; POST one rule or the switch. */
  egressRules: 'egress-rules',
  /** POST `{ provider }`: probe that provider's website egress again. */
  egressRefresh: 'egress-refresh',
} as const

/**
 * Prefix of the settings page's 插件更新 routes: the browser posts to `<prefix>/<operation>`,
 * one of {@link PLUGIN_UPDATE_OPERATIONS}.
 */
export const PLUGIN_UPDATE_ROUTE = '/dsh-ccgui/plugin-update'

/** The self-update operations under {@link PLUGIN_UPDATE_ROUTE}. */
export const PLUGIN_UPDATE_OPERATIONS = {
  /** POST `{}`: how the plugin was installed (`link`, `git`, `npm` or `unknown`); asks no remote. */
  kind: 'kind',
  /** POST `{ fetch? }`: where the plugin's checkout stands against its upstream; `fetch: false` skips the network. */
  status: 'status',
  /** POST `{}`: fast-forward to the upstream, reinstall dependencies when they changed, and build. */
  update: 'update',
  /** POST `{}`: a Git URL install's status, checked at most once every two hours; null for other installs. */
  notice: 'notice',
  /** POST `{}`: the install's status, checked at most once every two hours; what the settings tab opens on. */
  latest: 'latest',
} as const
