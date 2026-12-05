/**
 * `/compact` in a CLI session. The harness's own `/compact` compacts its copy of the history,
 * which a CLI never reads, so a session on a CLI route takes the command over. The command is
 * registered for each such session alone, which shadows the harness's command there and leaves
 * every other session with the harness's own.
 *
 * The command only hands `/compact` on as the session's next message, and the CLI compacts in
 * an ordinary turn: one that starts or reattaches the CLI as any message does, shows that it
 * runs, can be stopped, and waits behind a turn already running. The command itself returns at
 * once, so the composer is never held for as long as a compaction takes.
 * @module dsh-ccgui/compact-command
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

const COMMAND_NAME = 'compact'
const DESCRIPTION = '让 CLI 压缩它自己的对话上下文'
const INPUT_HINT = '压缩时的要求（可不填，Claude Code 支持）'
const NOT_A_CLI = '这个会话已不在 CLI 上，请重新输入 /compact。'

/** A command's outcome, as the harness's command registry takes it. */
export type CommandResult =
  { readonly kind: 'success'; readonly text?: string } | { readonly kind: 'error'; readonly text: string }

/** One run of a command, as the registry hands it to the handler. */
export interface CommandInvocation {
  readonly agent: Agent
  /** What followed the command name, separating whitespace included. */
  readonly rawInput: string
}

/** A command, as the registry takes it. */
export interface CommandDefinition {
  readonly name: string
  readonly description: string
  /** Declared so that text after the command reaches the handler instead of the model. */
  readonly input?: { readonly hint: string }
  readonly handler: (invocation: CommandInvocation) => CommandResult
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
  /** Whether the session's CLI offers `/compact`; undefined while it has not said. */
  readonly offersCompact: (sessionId: string, provider: string) => boolean | undefined
  /** Register the definition for this agent alone. @returns its removal. */
  readonly install: (agent: Agent, definition: CommandDefinition) => () => Promise<void>
  readonly onError: (error: unknown) => void
}

/** Whether the session has talked to this CLI: with nothing said, there is nothing to compact. */
function hasConversation(agent: Agent, provider: string): boolean {
  return agent.session
    .deriveMessages()
    .some((message) => message.role === 'assistant' && message.source.provider === provider)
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

  private run({ agent, rawInput }: CommandInvocation): CommandResult {
    const provider = agent.model.current()?.provider
    // The command is withdrawn when the session leaves the CLI; this covers the moment between.
    if (provider === undefined || !this.deps.isCliRoute(provider)) return { kind: 'error', text: NOT_A_CLI }
    const label = this.deps.labelFor(provider) ?? provider
    // A CLI that has not started yet has not said; it is given the benefit of the doubt.
    if (this.deps.offersCompact(agent.id, provider) === false) {
      return { kind: 'error', text: `${label} 没有提供 /compact。` }
    }
    if (!hasConversation(agent, provider)) {
      return { kind: 'error', text: `这个会话里还没有和 ${label} 的对话，没有可压缩的内容。` }
    }
    const instructions = rawInput.trim()
    const text = instructions === '' ? `/${COMMAND_NAME}` : `/${COMMAND_NAME} ${instructions}`
    // Read first: handing the message on can wake an idle session at once.
    const queued = agent.status === 'running'
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    return { kind: 'success', text: queued ? `这一轮结束后交给 ${label} 压缩。` : `已交给 ${label} 压缩。` }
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
type CompactRoutes = Pick<CompactCommandDeps, 'isCliRoute' | 'labelFor' | 'offersCompact'>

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
      offersCompact: (sessionId, provider) => routes.offersCompact(sessionId, provider),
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
