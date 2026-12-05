/**
 * `/compact` in a CLI session. The harness's own `/compact` compacts its copy of the history,
 * which a CLI never reads, so a session on a CLI route takes the command over and has the
 * CLI compact its own context. The command is registered for each such session alone, which
 * shadows the harness's command there and leaves every other session with the harness's own.
 *
 * It runs as maintenance of the session, as the harness's own compaction does: the harness
 * refuses it while a turn runs, and holds a message sent meanwhile until it is done.
 * @module dsh-ccgui/compact-command
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CompactOutcome } from './session/compact-turn.ts'

const COMMAND_NAME = 'compact'
const DESCRIPTION = '让 CLI 压缩它自己的对话上下文'
const INPUT_HINT = '压缩时的要求（可不填，Claude Code 支持）'
const NOT_A_CLI = '这个会话已不在 CLI 上，请重新输入 /compact。'
const TOKENS_PER_K = 1000
const MS_PER_SECOND = 1000

/** A command's outcome, as the harness's command registry takes it. */
export type CommandResult =
  { readonly kind: 'success'; readonly text?: string } | { readonly kind: 'error'; readonly text: string }

/** One run of a command, as the registry hands it to the handler. */
export interface CommandInvocation {
  readonly agent: Agent
  /** What followed the command name, separating whitespace included. */
  readonly rawInput: string
  /** Owned by the request that dispatched the command. */
  readonly signal: AbortSignal
}

/** A command, as the registry takes it. */
export interface CommandDefinition {
  readonly name: string
  readonly description: string
  /** Declared so that text after the command reaches the handler instead of the model. */
  readonly input?: { readonly hint: string }
  readonly handler: (invocation: CommandInvocation) => Promise<CommandResult>
}

/**
 * The harness's command registry (`@deepseek-ai/dsh-commands`), narrowed to the one call this
 * plugin makes so the package does not have to depend on it. A definition registered through
 * a context scoped to an agent shadows a global one of its name for that agent alone.
 */
interface CommandRegistry {
  register(definition: CommandDefinition): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    commands: CommandRegistry
  }
}

/** What taking the command over needs. */
export interface CompactCommandDeps {
  readonly isCliRoute: (provider: string) => boolean
  readonly labelFor: (provider: string) => string | undefined
  readonly compact: (
    sessionId: string,
    provider: string,
    instructions: string,
    signal: AbortSignal,
  ) => Promise<CompactOutcome>
  /** Register the definition for this agent alone. @returns its removal. */
  readonly install: (agent: Agent, definition: CommandDefinition) => () => Promise<void>
  readonly onError: (error: unknown) => void
}

function tokens(count: number): string {
  return count < TOKENS_PER_K ? String(count) : `${String(Number((count / TOKENS_PER_K).toFixed(1)))}k`
}

/**
 * Put how a `/compact` ended into words for the command's result.
 * @param label - the CLI's display name.
 * @param outcome - how it ended.
 * @returns the result the harness shows.
 */
export function compactResult(label: string, outcome: CompactOutcome): CommandResult {
  switch (outcome.kind) {
    case 'compacted': {
      const { preTokens, postTokens, durationMs } = outcome.facts
      const sizes =
        preTokens === undefined || postTokens === undefined
          ? ''
          : `：约 ${tokens(preTokens)} → ${tokens(postTokens)} tokens`
      const time = durationMs === undefined ? '' : `，用时 ${String(Math.round(durationMs / MS_PER_SECOND))} 秒`
      return { kind: 'success', text: `已压缩 ${label} 的上下文${sizes}${time}。` }
    }
    case 'failed':
      return { kind: 'error', text: `${label} 压缩失败：${outcome.reason}` }
    case 'unsupported':
      return { kind: 'error', text: `${label} 没有提供 /compact。` }
    case 'not-started':
      return { kind: 'error', text: `${label} 还没在这个会话里运行，发一条消息后再用 /compact。` }
    case 'busy':
      return { kind: 'error', text: busyText(label) }
    case 'cancelled':
      return { kind: 'error', text: '已取消压缩。' }
  }
}

function busyText(label: string): string {
  return `${label} 正在运行，等这一轮结束再压缩。`
}

/** The sessions whose `/compact` is the CLI's, kept in step with the provider each is on. */
export class CompactCommands {
  private installed: ReadonlyMap<Agent, () => Promise<void>> = new Map()

  constructor(private readonly deps: CompactCommandDeps) {}

  /**
   * Take the command over in a session on a CLI, or give it back to the harness.
   * @param agent - a session whose provider may have changed.
   */
  sync(agent: Agent): void {
    const provider = agent.model.current()?.provider
    const onCli = provider !== undefined && this.deps.isCliRoute(provider)
    if (onCli && !this.installed.has(agent)) {
      this.installed = new Map([...this.installed, [agent, this.deps.install(agent, this.definition())]])
    } else if (!onCli) {
      this.forget(agent)
    }
  }

  /**
   * Give a session's command back to the harness.
   * @param agent - the session.
   */
  forget(agent: Agent): void {
    const remove = this.installed.get(agent)
    if (remove === undefined) return
    this.installed = new Map([...this.installed].filter(([held]) => held !== agent))
    remove().catch((error: unknown) => {
      this.deps.onError(error)
    })
  }

  /** Give every session's command back, as when the plugin stops. */
  forgetAll(): void {
    for (const agent of this.installed.keys()) this.forget(agent)
  }

  private definition(): CommandDefinition {
    return {
      name: COMMAND_NAME,
      description: DESCRIPTION,
      input: { hint: INPUT_HINT },
      handler: (invocation) => this.run(invocation),
    }
  }

  private async run({ agent, rawInput, signal }: CommandInvocation): Promise<CommandResult> {
    const provider = agent.model.current()?.provider
    // The command is withdrawn when the session leaves the CLI; this covers the moment between.
    if (provider === undefined || !this.deps.isCliRoute(provider)) return { kind: 'error', text: NOT_A_CLI }
    const label = this.deps.labelFor(provider) ?? provider
    let running: Promise<CompactOutcome>
    try {
      running = agent.runMaintenance((agentSignal) =>
        this.deps.compact(agent.id, provider, rawInput.trim(), AbortSignal.any([agentSignal, signal])),
      )
    } catch (_error: unknown) {
      // The harness refuses maintenance at once while the session already has work; that
      // refusal is the answer, so the error itself has nothing more to tell the user.
      return { kind: 'error', text: busyText(label) }
    }
    return compactResult(label, await running)
  }
}

/** Register a definition through a context scoped to the agent, so it applies there alone. */
function installFor(agent: Agent, definition: CommandDefinition): () => Promise<void> {
  const fiber = agent.ctx.inject(['commands'], (scope) => {
    scope.commands.register(definition)
  })
  return () => fiber.dispose()
}

/** The routes and the compaction, as the plugin's session registry offers them. */
type CompactRoutes = Pick<CompactCommandDeps, 'isCliRoute' | 'labelFor' | 'compact'>

/**
 * Keep `/compact` the CLI's in every session on a CLI route, for as long as the harness offers
 * commands at all.
 * @param ctx - the plugin's context.
 * @param routes - the routes and the compaction itself.
 */
export function followCompactCommand(ctx: Context, routes: CompactRoutes): void {
  ctx.inject(['commands'], (child) => {
    const warn = (message: string): void => {
      child.logger.warn(message)
    }
    const commands = new CompactCommands({
      // Called through the object, never copied off it: the registry's methods live on its class.
      isCliRoute: (provider) => routes.isCliRoute(provider),
      labelFor: (provider) => routes.labelFor(provider),
      compact: (sessionId, provider, instructions, signal) => routes.compact(sessionId, provider, instructions, signal),
      install: installFor,
      onError: (error) => {
        warn(`ccgui: could not withdraw /compact: ${String(error)}`)
      },
    })
    // `agent/created` is serial and a listener that throws fails the creation of the session,
    // so a session must never be lost to the command: at worst it keeps the harness's own.
    const follow = (agent: Agent, action: (agent: Agent) => void): void => {
      try {
        action(agent)
      } catch (error: unknown) {
        warn(`ccgui: could not update /compact for ${agent.id}: ${String(error)}`)
      }
    }
    const sync = (agent: Agent): void => {
      follow(agent, (held) => {
        commands.sync(held)
      })
    }
    for (const agent of child.agents.list()) sync(agent)
    child.on('agent/created', ({ agent }) => {
      sync(agent)
      return undefined
    })
    // A session picks its CLI after it is created, and may leave it later.
    child.on('session/event', (session, event) => {
      if (event.type !== 'model/selection') return
      const agent = child.agents.get(session.id)
      if (agent !== undefined) sync(agent)
    })
    child.on('agent/disposed', ({ agent }) => {
      follow(agent, (held) => {
        commands.forget(held)
      })
    })
    child.effect(
      () => () => {
        commands.forgetAll()
      },
      'cliBridge.compactCommand()',
    )
  })
}
