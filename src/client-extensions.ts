/**
 * The ACP extensions this plugin asks a CLI for, in the `_meta` of `initialize`'s client
 * capabilities under the JetBrains AIR profile, which claude-agent-acp and codex-acp read.
 * `asyncTasks` reports background work and the turns a CLI starts on its own;
 * `nativeSubagentSessions` reports each subagent as a session of its own, whose work would
 * otherwise reach the client mixed into its parent's turn, or not at all.
 * @module dsh-ccgui/client-extensions
 */

export const CLIENT_EXTENSIONS_META = {
  jetbrains: { air: { version: 1, capabilities: ['asyncTasks', 'nativeSubagentSessions'] } },
} as const
