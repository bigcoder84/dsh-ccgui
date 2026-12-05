import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { CompactCommands, compactResult, followCompactCommand } from '../src/compact-command.ts'
import type { CommandDefinition, CompactCommandDeps } from '../src/compact-command.ts'
import type { CompactOutcome } from '../src/cli-session.ts'
import { CliSessionRegistry } from '../src/session-registry.ts'
import { fakeCommands } from './fixtures/fake-commands.ts'
import type { FakeRegistry } from './fixtures/fake-commands.ts'
import type { RegistryDeps } from '../src/session-registry.ts'

const NOT_ABORTED = new AbortController().signal

interface TestAgent {
  readonly agent: Agent
  /** Point the session at another provider, as the model picker would. */
  readonly choose: (provider: string | undefined) => void
  /** Make the next maintenance task refuse, as for a session that is busy. */
  readonly busy: () => void
}

function testAgent(id = 'dsh-1', provider: string | undefined = 'cli-claude', ctx?: Context): TestAgent {
  let current: string | undefined = provider
  let refuse = false
  const agent = {
    id,
    ctx,
    model: { current: () => (current === undefined ? undefined : { provider: current, model: 'default' }) },
    runMaintenance: <T>(task: (signal: AbortSignal) => Promise<T>): Promise<T> => {
      if (refuse) throw new Error(`agent "${id}" already has active work`)
      return task(NOT_ABORTED)
    },
  } as unknown as Agent
  return {
    agent,
    choose: (next) => {
      current = next
    },
    busy: () => {
      refuse = true
    },
  }
}

interface Installed {
  readonly agent: Agent
  readonly definition: CommandDefinition
  disposed: boolean
}

function setup(compact: CompactCommandDeps['compact'] = () => Promise.resolve({ kind: 'compacted', facts: {} })) {
  const installed: Installed[] = []
  const deps: CompactCommandDeps = {
    isCliRoute: (provider) => provider.startsWith('cli-'),
    labelFor: (provider) => (provider === 'cli-claude' ? 'Claude Code' : undefined),
    compact: vi.fn(compact),
    install: (agent, definition) => {
      const entry: Installed = { agent, definition, disposed: false }
      installed.push(entry)
      return () => {
        entry.disposed = true
        return Promise.resolve()
      }
    },
    onError: vi.fn(),
  }
  return { deps, installed, commands: new CompactCommands(deps) }
}

const live = (installed: readonly Installed[]) => installed.filter((entry) => !entry.disposed)

function onlyDefinition(installed: readonly Installed[]): CommandDefinition {
  const [entry] = live(installed)
  if (entry === undefined) throw new Error('no command installed')
  return entry.definition
}

describe('compactResult', () => {
  it('shows the token counts and the time the CLI reported', () => {
    const outcome: CompactOutcome = {
      kind: 'compacted',
      facts: { preTokens: 142_000, postTokens: 19_400, durationMs: 38_200 },
    }
    expect(compactResult('Claude Code', outcome)).toEqual({
      kind: 'success',
      text: '已压缩 Claude Code 的上下文：约 142k → 19.4k tokens，用时 38 秒。',
    })
  })

  it('says only that it compacted when the CLI gave no figures', () => {
    expect(compactResult('Codex CLI', { kind: 'compacted', facts: {} })).toEqual({
      kind: 'success',
      text: '已压缩 Codex CLI 的上下文。',
    })
  })

  it('leaves out the token counts unless both are known', () => {
    expect(compactResult('Claude Code', { kind: 'compacted', facts: { preTokens: 800, durationMs: 400 } })).toEqual({
      kind: 'success',
      text: '已压缩 Claude Code 的上下文，用时 0 秒。',
    })
  })

  it.each<[CompactOutcome, string]>([
    [{ kind: 'failed', reason: 'Not enough messages' }, 'Claude Code 压缩失败：Not enough messages'],
    [{ kind: 'unsupported' }, 'Claude Code 没有提供 /compact。'],
    [{ kind: 'not-started' }, 'Claude Code 还没在这个会话里运行，发一条消息后再用 /compact。'],
    [{ kind: 'busy' }, 'Claude Code 正在运行，等这一轮结束再压缩。'],
    [{ kind: 'cancelled' }, '已取消压缩。'],
  ])('explains %o', (outcome, text) => {
    expect(compactResult('Claude Code', outcome)).toEqual({ kind: 'error', text })
  })
})

describe('CompactCommands', () => {
  it('takes over /compact in a session on a CLI', () => {
    const { commands, installed } = setup()
    const { agent } = testAgent()
    commands.sync(agent)
    expect(live(installed).map((entry) => entry.agent)).toEqual([agent])
    expect(onlyDefinition(installed)).toMatchObject({ name: 'compact', input: { hint: expect.any(String) as string } })
  })

  it('leaves the harness its own /compact in any other session', () => {
    const { commands, installed } = setup()
    commands.sync(testAgent('dsh-1', 'deepseek').agent)
    const unset = testAgent('dsh-2')
    unset.choose(undefined)
    commands.sync(unset.agent)
    expect(installed).toEqual([])
  })

  it('installs once however often it is told', () => {
    const { commands, installed } = setup()
    const { agent } = testAgent()
    commands.sync(agent)
    commands.sync(agent)
    expect(installed).toHaveLength(1)
  })

  it('gives the command back when the session leaves the CLI, and takes it again on return', () => {
    const { commands, installed } = setup()
    const { agent, choose } = testAgent()
    commands.sync(agent)
    choose('deepseek')
    commands.sync(agent)
    expect(live(installed)).toEqual([])
    choose('cli-claude')
    commands.sync(agent)
    expect(live(installed)).toHaveLength(1)
  })

  it('removes the command of a session that closes, and of every session when the plugin stops', () => {
    const { commands, installed } = setup()
    const first = testAgent('dsh-1').agent
    commands.sync(first)
    commands.sync(testAgent('dsh-2').agent)
    commands.forget(first)
    expect(live(installed)).toHaveLength(1)
    commands.forgetAll()
    expect(live(installed)).toEqual([])
    commands.forget(first)
  })

  it('reports a removal that fails', async () => {
    const { deps } = setup()
    const commands = new CompactCommands({ ...deps, install: () => () => Promise.reject(new Error('stuck')) })
    const { agent } = testAgent()
    commands.sync(agent)
    commands.forget(agent)
    await vi.waitFor(() => {
      expect(deps.onError).toHaveBeenCalledWith(new Error('stuck'))
    })
  })

  it('compacts the CLI as maintenance of the session, passing the input on trimmed', async () => {
    const { commands, installed, deps } = setup(() =>
      Promise.resolve({ kind: 'compacted', facts: { preTokens: 5000, postTokens: 1000 } }),
    )
    const { agent } = testAgent()
    commands.sync(agent)
    const result = await onlyDefinition(installed).handler({ agent, rawInput: '  keep notes ', signal: NOT_ABORTED })
    expect(result).toEqual({ kind: 'success', text: '已压缩 Claude Code 的上下文：约 5k → 1k tokens。' })
    expect(deps.compact).toHaveBeenCalledWith('dsh-1', 'cli-claude', 'keep notes', expect.any(AbortSignal))
  })

  it('stops the compaction when the command is cancelled', async () => {
    let seen: AbortSignal | undefined
    const { commands, installed } = setup((_id, _provider, _input, signal) => {
      seen = signal
      return Promise.resolve({ kind: 'cancelled' })
    })
    const { agent } = testAgent()
    commands.sync(agent)
    const controller = new AbortController()
    await onlyDefinition(installed).handler({ agent, rawInput: '', signal: controller.signal })
    controller.abort()
    expect(seen?.aborted).toBe(true)
  })

  it('refuses while the session is busy', async () => {
    const { commands, installed, deps } = setup()
    const { agent, busy } = testAgent()
    commands.sync(agent)
    busy()
    const result = await onlyDefinition(installed).handler({ agent, rawInput: '', signal: NOT_ABORTED })
    expect(result).toEqual({ kind: 'error', text: 'Claude Code 正在运行，等这一轮结束再压缩。' })
    expect(deps.compact).not.toHaveBeenCalled()
  })

  it('names the route when the CLI has no label', async () => {
    const { commands, installed } = setup(() => Promise.resolve({ kind: 'unsupported' }))
    const { agent } = testAgent('dsh-1', 'cli-other')
    commands.sync(agent)
    const result = await onlyDefinition(installed).handler({ agent, rawInput: '', signal: NOT_ABORTED })
    expect(result).toEqual({ kind: 'error', text: 'cli-other 没有提供 /compact。' })
  })

  it('refuses a session that left the CLI before its command was withdrawn', async () => {
    const { commands, installed, deps } = setup()
    const { agent, choose } = testAgent()
    commands.sync(agent)
    choose('deepseek')
    const result = await onlyDefinition(installed).handler({ agent, rawInput: '', signal: NOT_ABORTED })
    expect(result.kind).toBe('error')
    expect(deps.compact).not.toHaveBeenCalled()
  })
})

const ROUTES = {
  isCliRoute: (provider: string) => provider.startsWith('cli-'),
  labelFor: () => 'Claude Code',
  compact: () => Promise.resolve<CompactOutcome>({ kind: 'compacted', facts: {} }),
}

/** The plugin's own session registry, whose methods live on its class rather than on the object. */
function sessionRegistry(): CliSessionRegistry {
  const deps = {
    getAgent: () => undefined,
    composedPreset: () => undefined,
    ptcWrap: () => undefined,
    onCliSelected: vi.fn(),
    ask: vi.fn(),
    warn: vi.fn(),
    createSession: vi.fn(),
  } as unknown as RegistryDeps
  return new CliSessionRegistry([{ id: 'claude', name: 'Claude Code', command: 'claude', args: [], env: {} }], deps)
}

describe('followCompactCommand', () => {
  async function load(routes: Parameters<typeof followCompactCommand>[1] = ROUTES) {
    const root = new Context()
    const warnings: string[] = []
    root.logger.exporter({
      export: (message) => {
        if (message.type === 'warn') warnings.push(String(message.args[0]))
      },
    })
    const agents = new Map<string, Agent>()
    root.provide('agents', { get: (id: string) => agents.get(id), list: () => [...agents.values()] })
    const preexisting = testAgent('dsh-0', 'cli-claude', root)
    agents.set('dsh-0', preexisting.agent)
    let fake: FakeRegistry | undefined
    await root.plugin(
      fakeCommands((registry) => {
        fake = registry
      }),
    )
    const fiber = root.plugin({ inject: ['agents'], apply: (ctx: Context) => followCompactCommand(ctx, routes) })
    await fiber
    const registry = (): readonly CommandDefinition[] => fake?.definitions ?? []
    return { root, agents, fiber, registry, warnings }
  }

  it('reads the routes off the plugin session registry, whose methods are not its own properties', async () => {
    const { registry } = await load(sessionRegistry())
    await vi.waitFor(() => {
      expect(registry()).toHaveLength(1)
    })
  })

  it('never fails the creation of a session, and says why it could not take the command over', async () => {
    const { root, warnings } = await load()
    const broken = testAgent('dsh-1', 'cli-claude')
    await expect(root.serial('agent/created', { agent: broken.agent, source: 'startup' })).resolves.toBeUndefined()
    expect(warnings.some((warning) => warning.includes('dsh-1'))).toBe(true)
  })

  const selection = (provider: string): SessionEvent =>
    ({ type: 'model/selection', data: { provider, model: 'default' } }) as unknown as SessionEvent

  it('follows the sessions open when it starts, those created later, and their model changes', async () => {
    const { root, agents, fiber, registry } = await load()
    await vi.waitFor(() => {
      expect(registry()).toHaveLength(1)
    })
    const later = testAgent('dsh-1', 'deepseek', root)
    agents.set('dsh-1', later.agent)
    await root.serial('agent/created', { agent: later.agent, source: 'startup' })
    expect(registry()).toHaveLength(1)
    later.choose('cli-claude')
    root.emit('session/event', { id: 'dsh-1' } as unknown as Session, selection('cli-claude'))
    await vi.waitFor(() => {
      expect(registry()).toHaveLength(2)
    })
    root.emit('session/event', { id: 'dsh-9' } as unknown as Session, selection('cli-claude'))
    root.emit('session/event', { id: 'dsh-1' } as unknown as Session, { type: 'turn/start' } as unknown as SessionEvent)
    root.emit('agent/disposed', { agent: later.agent })
    await vi.waitFor(() => {
      expect(registry()).toHaveLength(1)
    })
    await fiber.dispose()
    await vi.waitFor(() => {
      expect(registry()).toEqual([])
    })
  })
})
