import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Message } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { CompactCommands, followCompactCommand } from '../src/compact-command.ts'
import type { CommandDefinition, CompactCommandDeps } from '../src/compact-command.ts'
import { CliSessionRegistry } from '../src/session-registry.ts'
import type { RegistryDeps } from '../src/session-registry.ts'
import { fakeCommands } from './fixtures/fake-commands.ts'
import type { FakeRegistry } from './fixtures/fake-commands.ts'

const reply = (provider: string): Message =>
  ({
    id: `a-${provider}`,
    role: 'assistant',
    content: [{ type: 'text', text: 'hi' }],
    source: { kind: 'model', provider, model: 'default' },
  }) as unknown as Message

interface TestAgent {
  readonly agent: Agent
  /** The messages the command handed on as follow-up turns. */
  readonly followups: readonly Message[]
  /** Point the session at another provider, as the model picker would. */
  readonly choose: (provider: string | undefined) => void
  /** Mark a turn as running, or not. */
  readonly running: (value: boolean) => void
}

function testAgent(
  id = 'dsh-1',
  provider: string | undefined = 'cli-claude',
  ctx?: Context,
  history: readonly Message[] = [reply('cli-claude')],
): TestAgent {
  let current: string | undefined = provider
  let status: 'idle' | 'running' = 'idle'
  const followups: Message[] = []
  const agent = {
    id,
    ctx,
    model: { current: () => (current === undefined ? undefined : { provider: current, model: 'default' }) },
    session: { deriveMessages: () => history },
    get status() {
      return status
    },
    followup: (message: Message) => {
      followups.push(message)
    },
  } as unknown as Agent
  return {
    agent,
    followups,
    choose: (next) => {
      current = next
    },
    running: (value) => {
      status = value ? 'running' : 'idle'
    },
  }
}

interface Installed {
  readonly agent: Agent
  readonly definition: CommandDefinition
  disposed: boolean
}

function setup(offersCompact: CompactCommandDeps['offersCompact'] = () => undefined) {
  const installed: Installed[] = []
  const deps: CompactCommandDeps = {
    isCliRoute: (provider) => provider.startsWith('cli-'),
    labelFor: (provider) => (provider === 'cli-claude' ? 'Claude Code' : undefined),
    offersCompact: vi.fn(offersCompact),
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

/** Take the command over for `test`'s agent and run it with `rawInput`. */
function runFor(test: TestAgent, rawInput = '', offersCompact?: CompactCommandDeps['offersCompact']) {
  const { commands, installed, deps } = setup(offersCompact)
  commands.sync(test.agent)
  return { result: onlyDefinition(installed).handler({ agent: test.agent, rawInput }), deps }
}

describe('CompactCommands taking the command over', () => {
  it('takes over /compact in a session on a CLI, with a hint for what may follow it', () => {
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
})

describe('CompactCommands running /compact', () => {
  it("hands /compact on as the session's next message from the user, and returns at once", () => {
    const test = testAgent()
    const { result } = runFor(test)
    expect(result).toEqual({ kind: 'success', text: '已交给 Claude Code 压缩。' })
    expect(test.followups).toMatchObject([
      { role: 'user', content: [{ type: 'text', text: '/compact' }], source: { kind: 'user' } },
    ])
  })

  it('passes what followed the command on, trimmed', () => {
    const test = testAgent()
    runFor(test, '  keep the API notes ')
    expect(test.followups).toMatchObject([{ content: [{ type: 'text', text: '/compact keep the API notes' }] }])
  })

  it('says it waits for a turn already running', () => {
    const test = testAgent()
    test.running(true)
    expect(runFor(test).result).toEqual({ kind: 'success', text: '这一轮结束后交给 Claude Code 压缩。' })
    expect(test.followups).toHaveLength(1)
  })

  it('goes ahead while the CLI has not said whether it offers /compact', () => {
    const test = testAgent()
    const { deps } = runFor(test, '', () => undefined)
    expect(deps.offersCompact).toHaveBeenCalledWith('dsh-1', 'cli-claude')
    expect(test.followups).toHaveLength(1)
  })

  it('refuses a CLI that does not offer /compact, rather than sending the text to its model', () => {
    const test = testAgent('dsh-1', 'cli-other')
    expect(runFor(test, '', () => false).result).toEqual({ kind: 'error', text: 'cli-other 没有提供 /compact。' })
    expect(test.followups).toEqual([])
  })

  it('refuses a session that has not talked to this CLI, since there is nothing to compact', () => {
    const fresh = testAgent('dsh-1', 'cli-claude', undefined, [])
    expect(runFor(fresh).result).toEqual({
      kind: 'error',
      text: '这个会话里还没有和 Claude Code 的对话，没有可压缩的内容。',
    })
    const elsewhere = testAgent('dsh-2', 'cli-claude', undefined, [reply('deepseek')])
    expect(runFor(elsewhere).result.kind).toBe('error')
    expect([...fresh.followups, ...elsewhere.followups]).toEqual([])
  })

  it('refuses a session that left the CLI before its command was withdrawn', () => {
    const { commands, installed } = setup()
    const test = testAgent()
    commands.sync(test.agent)
    test.choose('deepseek')
    expect(onlyDefinition(installed).handler({ agent: test.agent, rawInput: '' }).kind).toBe('error')
    expect(test.followups).toEqual([])
  })
})

const ROUTES = {
  isCliRoute: (provider: string) => provider.startsWith('cli-'),
  labelFor: () => 'Claude Code',
  offersCompact: () => undefined,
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
