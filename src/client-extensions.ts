/**
 * The ACP extensions this plugin asks a CLI for, in the `_meta` of `initialize`'s client
 * capabilities. Under the JetBrains AIR profile, which claude-agent-acp and codex-acp read,
 * `asyncTasks` reports background work and the turns a CLI starts on its own, and
 * `nativeSubagentSessions` reports each subagent as a session of its own, whose work would
 * otherwise reach the client mixed into its parent's turn, or not at all.
 *
 * Declaring AIR also moves command output out of a tool call's content: both adapters then
 * send it only to a client that takes the terminal extension (Zed's convention), so that is
 * asked for too, in its delta form, which appends every chunk; see `terminal-output.ts`.
 * @module dsh-ccgui/client-extensions
 */

export const CLIENT_EXTENSIONS_META = {
  jetbrains: { air: { version: 1, capabilities: ['asyncTasks', 'nativeSubagentSessions'] } },
  terminal_output: true,
  terminal_output_delta: true,
} as const
