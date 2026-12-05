import { describe, expect, it, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { CliSession } from '../src/cli-session.ts'
import { DEFAULT_MODEL_ID } from '../src/adapter.ts'
import { CliSessionRegistry } from '../src/session-registry.ts'
import type { CliAgentConfig, RegistryDeps } from '../src/session-registry.ts'

const AGENTS: CliAgentConfig[] = [
  { id: 'x', name: 'X CLI', command: 'x', args: ['acp'], env: {} },
  { id: 'y', name: 'Y CLI', command: 'y', args: [], env: {} },
]

function fakeAgent(id = 'dsh-1', cwd: string | null = '/repo'): Agent {
  return {
    id,
    session: { header: cwd === null ? {} : { cwd } },
    model: { select: vi.fn(), current: vi.fn(() => undefined) },
  } as unknown as Agent
}

function fakeSession(fields: Partial<CliSession> = {}): CliSession {
  return {
    dead: false,
    replaceable: false,
    sentMessageIds: new Set<string>(),
    abandonTurn: vi.fn(),
    dispose: vi.fn(() => Promise.resolve()),
    waitForTool: vi.fn(() => Promise.resolve({ text: 'ok', failed: false, diffs: [] })),
    modes: undefined,
    pendingMode: undefined,
    switchMode: vi.fn(() => Promise.resolve(undefined)),
    speed: undefined,
    pendingSpeed: undefined,
    switchSpeed: vi.fn(() => Promise.resolve(undefined)),
    ...fields,
  } as unknown as CliSession
}

function setup(overrides: Partial<RegistryDeps> = {}) {
  const agent = fakeAgent()
  const sessions: CliSession[] = []
  const deps: RegistryDeps = {
    getAgent: (id) => (id === agent.id ? agent : undefined),
    composedPreset: () => undefined,
    ptcWrap: () => ({ timeoutMs: 600_000 }),
    onCliSelected: vi.fn(),
    ask: vi.fn(() => Promise.resolve('allowed-once' as const)),
    warn: vi.fn(),
    createSession: vi.fn(() => {
      const session = fakeSession()
      sessions.push(session)
      return session
    }),
    ...overrides,
  }
  return { agent, sessions, deps, registry: new CliSessionRegistry(AGENTS, deps) }
}

const execFor = (agent: Agent | undefined, callId = 'cli-1'): ToolRunContext =>
  ({
    agent,
    callId,
    signal: new AbortController().signal,
  }) as unknown as ToolRunContext

describe('catalog', () => {
  it('derives a provider route from each agent id', () => {
    expect(setup().registry.providers).toEqual(['cli-x', 'cli-y'])
  })

  it('labels known routes only', () => {
    const { registry } = setup()
    expect(registry.labelFor('cli-x')).toBe('X CLI')
    expect(registry.labelFor('deepseek')).toBeUndefined()
  })
})

describe('isCliRoute', () => {
  it('recognizes configured routes only', () => {
    const { registry } = setup()
    expect(registry.isCliRoute('cli-x')).toBe(true)
    expect(registry.isCliRoute('deepseek-official')).toBe(false)
  })
})

describe('configFor', () => {
  it('finds the agent behind a route', () => {
    const { registry } = setup()
    expect(registry.configFor('cli-y')).toBe(AGENTS[1])
    expect(registry.configFor('nope')).toBeUndefined()
  })
})

// Starting a CLI to read its models is only acceptable once someone has chosen that CLI.
describe('noticing a chosen CLI', () => {
  it('reports a selection of a CLI', () => {
    const { deps, registry } = setup()
    registry.observeEvent('dsh-1', { type: 'model/selection', data: { provider: 'cli-x', model: 'default' } })
    expect(deps.onCliSelected).toHaveBeenCalledWith('cli-x')
  })

  it.each([
    ['another provider', { provider: 'deepseek', model: 'x' }],
    ['no provider', { model: 'x' }],
    ['no data', undefined],
  ])('ignores a selection of %s', (_name, data) => {
    const { deps, registry } = setup()
    registry.observeEvent('dsh-1', { type: 'model/selection', data })
    expect(deps.onCliSelected).not.toHaveBeenCalled()
  })

  it('reports a session that opens on a CLI', () => {
    const { agent, deps, registry } = setup()
    vi.mocked(agent.model.current).mockReturnValue({ provider: 'cli-x', model: 'default' })
    registry.routeAgent(agent)
    expect(deps.onCliSelected).toHaveBeenCalledWith('cli-x')
  })

  it('ignores a session that opens on anything else', () => {
    const { agent, deps, registry } = setup()
    vi.mocked(agent.model.current).mockReturnValue({ provider: 'deepseek', model: 'x' })
    registry.routeAgent(agent)
    expect(deps.onCliSelected).not.toHaveBeenCalled()
  })
})

describe('routeAgent', () => {
  it('selects the CLI for an agent in its preset', () => {
    const { agent, registry } = setup({ composedPreset: () => 'cli-x' })
    registry.routeAgent(agent)
    expect(agent.model.select).toHaveBeenCalledWith({ provider: 'cli-x', model: DEFAULT_MODEL_ID })
  })

  // A resumed session must keep the model the user picked on this CLI.
  it('keeps a model already chosen on this CLI', () => {
    const { agent, registry } = setup({ composedPreset: () => 'cli-x' })
    vi.mocked(agent.model.current).mockReturnValue({ provider: 'cli-x', model: 'large' })
    registry.routeAgent(agent)
    expect(agent.model.select).not.toHaveBeenCalled()
  })

  // A CLI switched off is no longer a provider, so selecting it would leave the agent on nothing.
  it('leaves an agent alone when its preset names a CLI that is switched off', () => {
    const { agent, registry } = setup({ composedPreset: () => 'cli-x', isEnabled: () => false })
    registry.routeAgent(agent)
    expect(agent.model.select).not.toHaveBeenCalled()
  })

  it('leaves agents in other presets alone', () => {
    const { agent, registry } = setup({ composedPreset: () => 'standard' })
    registry.routeAgent(agent)
    expect(agent.model.select).not.toHaveBeenCalled()
  })

  it('leaves agents with no preset alone', () => {
    const { agent, registry } = setup()
    registry.routeAgent(agent)
    expect(agent.model.select).not.toHaveBeenCalled()
  })
})

describe('resolveSession', () => {
  it('creates a session with the agent config and working directory', () => {
    const { deps, registry, sessions } = setup()
    expect(registry.resolveSession('cli-x', 'dsh-1')).toBe(sessions[0])
    expect(deps.createSession).toHaveBeenCalledWith(
      AGENTS[0],
      'dsh-1',
      '/repo',
      expect.objectContaining({ sentMessageIds: new Set() }),
    )
  })

  it('hands what a dead session sent to its replacement', () => {
    const { registry, deps } = setup({
      createSession: vi
        .fn()
        .mockReturnValueOnce(fakeSession({ replaceable: true, sentMessageIds: new Set(['1']) }))
        .mockReturnValueOnce(fakeSession()),
    })
    registry.resolveSession('cli-x', 'dsh-1')
    registry.resolveSession('cli-x', 'dsh-1')
    expect(deps.createSession).toHaveBeenLastCalledWith(
      AGENTS[0],
      'dsh-1',
      '/repo',
      expect.objectContaining({ sentMessageIds: new Set(['1']) }),
    )
  })

  it('reuses a live session', () => {
    const { registry } = setup()
    const first = registry.resolveSession('cli-x', 'dsh-1')
    expect(registry.resolveSession('cli-x', 'dsh-1')).toBe(first)
  })

  it('replaces a dead session', () => {
    const { registry, deps } = setup({
      createSession: vi
        .fn()
        .mockReturnValueOnce(fakeSession({ replaceable: true }))
        .mockReturnValueOnce(fakeSession()),
    })
    const first = registry.resolveSession('cli-x', 'dsh-1')
    const second = registry.resolveSession('cli-x', 'dsh-1')
    expect(second).not.toBe(first)
    expect(first.dispose).toHaveBeenCalled()
    expect(deps.createSession).toHaveBeenCalledTimes(2)
  })

  it('stops the old CLI when the session moves to another one', () => {
    const { registry, sessions } = setup()
    registry.resolveSession('cli-x', 'dsh-1')
    registry.resolveSession('cli-y', 'dsh-1')
    expect(sessions).toHaveLength(2)
    expect(sessions[0]?.dispose).toHaveBeenCalled()
  })

  it('rejects an unknown route', () => {
    expect(() => setup().registry.resolveSession('nope', 'dsh-1')).toThrow(
      expect.objectContaining({ code: 'CLI_START_FAILED' }),
    )
  })

  it('rejects an unknown session', () => {
    expect(() => setup().registry.resolveSession('cli-x', 'nope')).toThrow(
      expect.objectContaining({ code: 'CLI_START_FAILED' }),
    )
  })

  // The harness runs PTC sessions' mirror calls inside run_code, so the CLI can start there too.
  it('runs in PTC mode', () => {
    const { registry, deps } = setup({ composedPreset: () => 'ptc' })
    registry.resolveSession('cli-x', 'dsh-1')
    expect(deps.createSession).toHaveBeenCalledTimes(1)
  })

  // A harness permission preset belongs to harness routes. CLI sessions run under
  // their own native modes, so such an event must not gate or change their startup.
  it('ignores harness permission presets when starting a CLI', () => {
    const { registry, deps } = setup()
    registry.observeEvent('dsh-1', { type: 'permission/preset', data: { preset: 'auto' } })
    registry.observeEvent('dsh-1', { type: 'permission/preset', data: { preset: 'danger-full-access' } })
    registry.resolveSession('cli-x', 'dsh-1')
    expect(deps.createSession).toHaveBeenCalledTimes(1)
  })

  it('runs in any other mode', () => {
    const { registry, deps } = setup({ composedPreset: () => 'standard' })
    registry.resolveSession('cli-x', 'dsh-1')
    expect(deps.createSession).toHaveBeenCalledTimes(1)
  })

  it('rejects a session with no working directory', () => {
    const agent = fakeAgent('dsh-1', null)
    const { registry } = setup({ getAgent: () => agent })
    expect(() => registry.resolveSession('cli-x', 'dsh-1')).toThrow(
      expect.objectContaining({ code: 'CLI_START_FAILED' }),
    )
  })
})

describe('waitForTool', () => {
  it('delegates to the session and asks through the harness', async () => {
    const { agent, deps, registry, sessions } = setup()
    registry.resolveSession('cli-x', 'dsh-1')
    const exec = execFor(agent)
    await expect(registry.waitForTool(exec)).resolves.toMatchObject({ text: 'ok' })
    const session = sessions[0] as CliSession
    const [callId, ask, signal] = vi.mocked(session.waitForTool).mock.calls[0] as Parameters<CliSession['waitForTool']>
    expect(callId).toBe('cli-1')
    expect(signal).toBe(exec.signal)
    const askSignal = new AbortController().signal
    await expect(ask({ reason: 'rm x', callId: 'cli-1' }, askSignal)).resolves.toBe('allowed-once')
    expect(deps.ask).toHaveBeenCalledWith(agent, { reason: 'rm x', callId: 'cli-1' }, askSignal)
  })

  // The CLI decides whether to ask; the bridge forwards whatever it receives. A harness
  // permission preset must never make the bridge grant a call on the CLI's behalf.
  it.each(['auto', 'danger-full-access', 'workspace-write'])(
    'still forwards a permission request after a %s preset event',
    async (preset) => {
      const { agent, deps, registry, sessions } = setup()
      registry.observeEvent('dsh-1', { type: 'permission/preset', data: { preset } })
      registry.resolveSession('cli-x', 'dsh-1')
      await expect(registry.waitForTool(execFor(agent))).resolves.toMatchObject({ text: 'ok' })
      const session = sessions[0] as CliSession
      const [, ask] = vi.mocked(session.waitForTool).mock.calls[0] as Parameters<CliSession['waitForTool']>
      await ask({ reason: 'write' }, new AbortController().signal)
      expect(deps.ask).toHaveBeenCalledTimes(1)
    },
  )

  it('rejects a call outside a CLI session', async () => {
    const { agent, registry } = setup()
    await expect(registry.waitForTool(execFor(agent))).rejects.toThrow('cli_tool')
  })

  it('rejects a call with no agent', async () => {
    await expect(setup().registry.waitForTool(execFor(undefined))).rejects.toThrow('cli_tool')
  })
})

const MODES = {
  configId: 'permission_mode',
  current: 'acceptEdits',
  options: [
    { value: 'acceptEdits', name: 'Accept edits' },
    { value: 'plan', name: 'Plan' },
  ],
}

// A CLI's modes are its own: the registry stores and forwards the ids, per route, and
// never turns one into a harness preset.
describe('native modes', () => {
  it('reads a live CLI modes on its own route only', () => {
    const live = fakeSession({ modes: MODES })
    const { registry } = setup({ createSession: () => live })
    expect(registry.modeStateFor('dsh-1', 'cli-x')).toEqual({})
    registry.resolveSession('cli-x', 'dsh-1')
    expect(registry.modeStateFor('dsh-1', 'cli-x')).toEqual({ modes: MODES })
    expect(registry.modeStateFor('dsh-1', 'cli-y')).toEqual({})
  })

  it('sends a pick to the live CLI unchanged', async () => {
    const live = fakeSession({ modes: MODES, switchMode: vi.fn(() => Promise.resolve(MODES)) })
    const { registry } = setup({ createSession: () => live })
    registry.resolveSession('cli-x', 'dsh-1')
    await expect(registry.switchMode('dsh-1', 'cli-x', 'plan')).resolves.toEqual(MODES)
    expect(live.switchMode).toHaveBeenCalledWith('plan')
  })

  it('shows a pick the live CLI has not confirmed yet', () => {
    const live = fakeSession({ modes: MODES, pendingMode: 'plan' })
    const { registry } = setup({ createSession: () => live })
    registry.resolveSession('cli-x', 'dsh-1')
    expect(registry.modeStateFor('dsh-1', 'cli-x')).toEqual({ modes: MODES, pending: 'plan' })
  })

  it('stops calling a pick pending once the live CLI has it', async () => {
    const live = fakeSession({ modes: MODES, switchMode: vi.fn(() => Promise.resolve({ ...MODES, current: 'plan' })) })
    const { registry } = setup({ createSession: () => live })
    registry.resolveSession('cli-x', 'dsh-1')
    await registry.switchMode('dsh-1', 'cli-x', 'plan')
    expect(registry.modeStateFor('dsh-1', 'cli-x')).toEqual({ modes: MODES })
  })

  it('starts a replacement on the mode picked while it ran', async () => {
    const live = fakeSession({ modes: MODES, replaceable: true, switchMode: vi.fn(() => Promise.resolve(MODES)) })
    const { deps, registry } = setup({ createSession: vi.fn(() => live) })
    registry.resolveSession('cli-x', 'dsh-1')
    await registry.switchMode('dsh-1', 'cli-x', 'plan')
    registry.resolveSession('cli-x', 'dsh-1')
    expect(vi.mocked(deps.createSession).mock.calls[1]?.[3]).toMatchObject({ initialMode: 'plan' })
  })

  it('keeps a pick until the CLI starts, and starts it on that mode', async () => {
    const { deps, registry } = setup()
    await expect(registry.switchMode('dsh-1', 'cli-x', 'plan')).resolves.toBeUndefined()
    expect(registry.modeStateFor('dsh-1', 'cli-x')).toEqual({ pending: 'plan' })
    registry.resolveSession('cli-x', 'dsh-1')
    expect(vi.mocked(deps.createSession).mock.calls[0]?.[3]).toMatchObject({ initialMode: 'plan' })
  })

  it('does not carry a pick over to another CLI', async () => {
    const { deps, registry } = setup()
    await registry.switchMode('dsh-1', 'cli-y', 'plan')
    registry.resolveSession('cli-x', 'dsh-1')
    expect(vi.mocked(deps.createSession).mock.calls[0]?.[3]).not.toHaveProperty('initialMode')
  })

  it('rejects a route that is not a CLI', async () => {
    await expect(setup().registry.switchMode('dsh-1', 'nope', 'plan')).rejects.toMatchObject({
      code: 'CLI_MODE_FAILED',
    })
  })

  it('drops a pick the CLI refused', async () => {
    const live = fakeSession({ switchMode: vi.fn(() => Promise.reject(new Error('refused'))) })
    const { registry } = setup({ createSession: () => live })
    registry.resolveSession('cli-x', 'dsh-1')
    await expect(registry.switchMode('dsh-1', 'cli-x', 'plan')).rejects.toThrow('refused')
    expect(registry.modeStateFor('dsh-1', 'cli-x')).toEqual({})
  })

  // The session tells the registry when the CLI would not take a pick made before it
  // started; a replacement must not start on it again.
  it('forgets a pick the CLI refused at its first step', async () => {
    const { deps, registry } = setup({ createSession: vi.fn(() => fakeSession({ replaceable: true })) })
    await registry.switchMode('dsh-1', 'cli-x', 'plan')
    registry.resolveSession('cli-x', 'dsh-1')
    const start = vi.mocked(deps.createSession).mock.calls[0]?.[3]
    start?.onModeRefused?.('plan')
    registry.resolveSession('cli-x', 'dsh-1')
    expect(vi.mocked(deps.createSession).mock.calls[1]?.[3]).not.toHaveProperty('initialMode')
  })

  it('keeps a newer pick when an older one is refused', async () => {
    const { deps, registry } = setup({ createSession: vi.fn(() => fakeSession({ replaceable: true })) })
    await registry.switchMode('dsh-1', 'cli-x', 'plan')
    registry.resolveSession('cli-x', 'dsh-1')
    const start = vi.mocked(deps.createSession).mock.calls[0]?.[3]
    await registry.switchMode('dsh-1', 'cli-x', 'acceptEdits')
    start?.onModeRefused?.('plan')
    registry.resolveSession('cli-x', 'dsh-1')
    expect(vi.mocked(deps.createSession).mock.calls[1]?.[3]).toMatchObject({ initialMode: 'acceptEdits' })
  })

  it('forgets a pick with its session', async () => {
    const { registry } = setup()
    await registry.switchMode('dsh-1', 'cli-x', 'plan')
    registry.disposeSession('dsh-1')
    expect(registry.modeStateFor('dsh-1', 'cli-x')).toEqual({})
  })

  it('starts a replacement on the same mode', async () => {
    const replaced = fakeSession({ replaceable: true })
    const { deps, registry } = setup({ createSession: vi.fn(() => replaced) })
    await registry.switchMode('dsh-1', 'cli-x', 'plan')
    registry.resolveSession('cli-x', 'dsh-1')
    registry.resolveSession('cli-x', 'dsh-1')
    const calls = vi.mocked(deps.createSession).mock.calls
    expect(calls[0]?.[3]).toMatchObject({ initialMode: 'plan' })
    expect(calls[1]?.[3]).toMatchObject({ initialMode: 'plan' })
  })
})

const FAST = {
  configId: 'fast-mode',
  current: 'off',
  options: [
    { value: 'off', name: 'Off' },
    { value: 'on', name: 'On' },
  ],
}

// Fast mode is held and handed over like a mode, but apart from it: picking one must
// never drop or replace the other.
describe('fast mode', () => {
  it('reads the model a session has selected', () => {
    const agent = fakeAgent()
    vi.mocked(agent.model.current).mockReturnValue({ provider: 'cli-x', model: 'big' })
    const { registry } = setup({ getAgent: (id) => (id === 'dsh-1' ? agent : undefined) })
    expect(registry.selectedModel('dsh-1')).toBe('big')
    expect(registry.selectedModel('dsh-2')).toBeUndefined()
  })

  it('knows which route a session has a CLI on', () => {
    const { registry } = setup()
    expect(registry.isLive('dsh-1', 'cli-x')).toBe(false)
    registry.resolveSession('cli-x', 'dsh-1')
    expect(registry.isLive('dsh-1', 'cli-x')).toBe(true)
    expect(registry.isLive('dsh-1', 'cli-y')).toBe(false)
    registry.disposeSession('dsh-1')
    expect(registry.isLive('dsh-1', 'cli-x')).toBe(false)
  })

  it('reads a live CLI fast mode on its own route only', () => {
    const live = fakeSession({ speed: FAST, pendingSpeed: 'on' })
    const { registry } = setup({ createSession: () => live })
    expect(registry.speedStateFor('dsh-1', 'cli-x')).toEqual({})
    registry.resolveSession('cli-x', 'dsh-1')
    expect(registry.speedStateFor('dsh-1', 'cli-x')).toEqual({ speed: FAST, pending: 'on' })
    expect(registry.speedStateFor('dsh-1', 'cli-y')).toEqual({})
  })

  it('sends a pick to the live CLI unchanged', async () => {
    const live = fakeSession({ speed: FAST, switchSpeed: vi.fn(() => Promise.resolve(FAST)) })
    const { registry } = setup({ createSession: () => live })
    registry.resolveSession('cli-x', 'dsh-1')
    await expect(registry.switchSpeed('dsh-1', 'cli-x', 'on')).resolves.toEqual(FAST)
    expect(live.switchSpeed).toHaveBeenCalledWith('on')
  })

  it('keeps a pick until the CLI starts, and starts it with that pick', async () => {
    const { deps, registry } = setup()
    await expect(registry.switchSpeed('dsh-1', 'cli-x', 'on')).resolves.toBeUndefined()
    expect(registry.speedStateFor('dsh-1', 'cli-x')).toEqual({ pending: 'on' })
    registry.resolveSession('cli-x', 'dsh-1')
    expect(vi.mocked(deps.createSession).mock.calls[0]?.[3]).toMatchObject({ initialSpeed: 'on' })
  })

  it('keeps a mode and a fast mode picked before the CLI started side by side', async () => {
    const { deps, registry } = setup()
    await registry.switchMode('dsh-1', 'cli-x', 'plan')
    await registry.switchSpeed('dsh-1', 'cli-x', 'on')
    expect(registry.modeStateFor('dsh-1', 'cli-x')).toEqual({ pending: 'plan' })
    registry.resolveSession('cli-x', 'dsh-1')
    expect(vi.mocked(deps.createSession).mock.calls[0]?.[3]).toMatchObject({ initialMode: 'plan', initialSpeed: 'on' })
  })

  it('does not carry a pick over to another CLI', async () => {
    const { deps, registry } = setup()
    await registry.switchSpeed('dsh-1', 'cli-y', 'on')
    registry.resolveSession('cli-x', 'dsh-1')
    expect(vi.mocked(deps.createSession).mock.calls[0]?.[3]).not.toHaveProperty('initialSpeed')
  })

  it('rejects a route that is not a CLI', async () => {
    await expect(setup().registry.switchSpeed('dsh-1', 'nope', 'on')).rejects.toMatchObject({
      code: 'CLI_SPEED_FAILED',
    })
  })

  it('drops a pick the live CLI refused, so no replacement starts on it', async () => {
    const live = fakeSession({ replaceable: true, switchSpeed: vi.fn(() => Promise.reject(new Error('refused'))) })
    const { deps, registry } = setup({ createSession: vi.fn(() => live) })
    registry.resolveSession('cli-x', 'dsh-1')
    await expect(registry.switchSpeed('dsh-1', 'cli-x', 'on')).rejects.toThrow('refused')
    registry.resolveSession('cli-x', 'dsh-1')
    expect(vi.mocked(deps.createSession).mock.calls[1]?.[3]).not.toHaveProperty('initialSpeed')
  })

  // The session exists from the first step, but its CLI may still be starting: a pick made
  // then is settled with the first message, and a refusal there must reach the registry too.
  it('forgets a pick made while its CLI was starting, once the CLI refuses it', async () => {
    const { deps, registry } = setup({ createSession: vi.fn(() => fakeSession({ replaceable: true })) })
    registry.resolveSession('cli-x', 'dsh-1')
    await registry.switchSpeed('dsh-1', 'cli-x', 'on')
    await registry.switchMode('dsh-1', 'cli-x', 'plan')
    const start = vi.mocked(deps.createSession).mock.calls[0]?.[3]
    start?.onSpeedRefused?.('on')
    start?.onModeRefused?.('plan')
    registry.resolveSession('cli-x', 'dsh-1')
    const next = vi.mocked(deps.createSession).mock.calls[1]?.[3]
    expect(next).not.toHaveProperty('initialSpeed')
    expect(next).not.toHaveProperty('initialMode')
  })

  it('forgets a pick the CLI refused at its first step, and leaves the mode alone', async () => {
    const { deps, registry } = setup({ createSession: vi.fn(() => fakeSession({ replaceable: true })) })
    await registry.switchMode('dsh-1', 'cli-x', 'plan')
    await registry.switchSpeed('dsh-1', 'cli-x', 'on')
    registry.resolveSession('cli-x', 'dsh-1')
    vi.mocked(deps.createSession).mock.calls[0]?.[3].onSpeedRefused?.('on')
    registry.resolveSession('cli-x', 'dsh-1')
    const next = vi.mocked(deps.createSession).mock.calls[1]?.[3]
    expect(next).not.toHaveProperty('initialSpeed')
    expect(next).toMatchObject({ initialMode: 'plan' })
  })

  it('forgets a pick with its session', async () => {
    const { registry } = setup()
    await registry.switchSpeed('dsh-1', 'cli-x', 'on')
    registry.disposeSession('dsh-1')
    expect(registry.speedStateFor('dsh-1', 'cli-x')).toEqual({})
  })
})

// Switching a CLI off stops what it is running; other CLIs carry on.
describe('contextUsageFor', () => {
  it("reads a live CLI's context on its own route only", () => {
    const live = fakeSession({ contextUsage: { used: 40_000, size: 200_000 } })
    const { registry } = setup({ createSession: () => live })
    expect(registry.contextUsageFor('dsh-1', 'cli-x')).toBeUndefined()
    registry.resolveSession('cli-x', 'dsh-1')
    expect(registry.contextUsageFor('dsh-1', 'cli-x')).toEqual({ used: 40_000, size: 200_000 })
    expect(registry.contextUsageFor('dsh-1', 'cli-y')).toBeUndefined()
  })

  // A CLI that died or was stopped takes its figures with it, and a resumed one reports
  // nothing until its next turn: the meter vanished in between.
  it('keeps the last reading once the CLI stops, until a successor on the route reports', () => {
    const first = fakeSession({ contextUsage: { used: 40_000, size: 200_000 } })
    const successor = { contextUsage: undefined as { used: number; size: number } | undefined }
    const second = fakeSession()
    Object.defineProperty(second, 'contextUsage', { get: () => successor.contextUsage })
    const created = [first, second]
    const { registry } = setup({ createSession: () => created.shift() ?? fakeSession() })
    registry.resolveSession('cli-x', 'dsh-1')
    registry.stopProvider('cli-x', 'off')
    expect(registry.contextUsageFor('dsh-1', 'cli-x')).toEqual({ used: 40_000, size: 200_000 })
    expect(registry.contextUsageFor('dsh-1', 'cli-y')).toBeUndefined()
    registry.resolveSession('cli-x', 'dsh-1')
    expect(registry.contextUsageFor('dsh-1', 'cli-x')).toEqual({ used: 40_000, size: 200_000 })
    successor.contextUsage = { used: 1_000, size: 200_000 }
    expect(registry.contextUsageFor('dsh-1', 'cli-x')).toEqual({ used: 1_000, size: 200_000 })
  })

  it('does not carry a reading over to another CLI, nor past the harness session', () => {
    const { registry } = setup({ createSession: () => fakeSession({ contextUsage: { used: 5, size: 10 } }) })
    registry.resolveSession('cli-x', 'dsh-1')
    registry.resolveSession('cli-y', 'dsh-1')
    expect(registry.contextUsageFor('dsh-1', 'cli-x')).toBeUndefined()
    registry.disposeSession('dsh-1')
    expect(registry.contextUsageFor('dsh-1', 'cli-y')).toBeUndefined()
  })
})

describe('tokenUsageFor', () => {
  const spent = (input: number) => ({ input, cachedRead: input * 10, cachedWrite: 0, output: input })

  // A restarted CLI starts counting from zero; the session's sum should not.
  it('adds what stopped processes of the CLI spent to the live one', () => {
    const created = [fakeSession({ tokenUsage: spent(1) }), fakeSession({ tokenUsage: spent(2) })]
    const { registry } = setup({ createSession: () => created.shift() ?? fakeSession() })
    expect(registry.tokenUsageFor('dsh-1', 'cli-x')).toBeUndefined()
    registry.resolveSession('cli-x', 'dsh-1')
    registry.stopProvider('cli-x', 'off')
    expect(registry.tokenUsageFor('dsh-1', 'cli-x')).toEqual(spent(1))
    registry.resolveSession('cli-x', 'dsh-1')
    expect(registry.tokenUsageFor('dsh-1', 'cli-x')).toEqual(spent(3))
    expect(registry.tokenUsageFor('dsh-1', 'cli-y')).toBeUndefined()
  })

  it('does not carry the sum over to another CLI, nor past the harness session', () => {
    const { registry } = setup({ createSession: () => fakeSession({ tokenUsage: spent(1) }) })
    registry.resolveSession('cli-x', 'dsh-1')
    registry.resolveSession('cli-y', 'dsh-1')
    expect(registry.tokenUsageFor('dsh-1', 'cli-x')).toBeUndefined()
    expect(registry.tokenUsageFor('dsh-1', 'cli-y')).toEqual(spent(1))
    registry.disposeSession('dsh-1')
    expect(registry.tokenUsageFor('dsh-1', 'cli-y')).toBeUndefined()
  })
})

describe('stopProvider', () => {
  it('stops every session on that CLI and only those, with the reason', () => {
    const agents = new Map([
      ['dsh-1', fakeAgent('dsh-1')],
      ['dsh-2', fakeAgent('dsh-2')],
      ['dsh-3', fakeAgent('dsh-3')],
    ])
    const sessions: CliSession[] = []
    const { registry } = setup({
      getAgent: (id) => agents.get(id),
      createSession: vi.fn(() => {
        const session = fakeSession()
        sessions.push(session)
        return session
      }),
    })
    registry.resolveSession('cli-x', 'dsh-1')
    registry.resolveSession('cli-x', 'dsh-2')
    registry.resolveSession('cli-y', 'dsh-3')
    registry.stopProvider('cli-x', '已在设置里关闭')
    expect(sessions.map((session) => vi.mocked(session.dispose).mock.calls)).toEqual([
      [[false, '已在设置里关闭']],
      [[false, '已在设置里关闭']],
      [],
    ])
    expect(registry.isLive('dsh-1', 'cli-x')).toBe(false)
    expect(registry.isLive('dsh-3', 'cli-y')).toBe(true)
  })
})

describe('resolveSession replacement order', () => {
  it('keeps a dead session whose failure has not been read', () => {
    const dying = fakeSession({ dead: true, replaceable: false })
    const { registry } = setup({ createSession: vi.fn(() => dying) })
    expect(registry.resolveSession('cli-x', 'dsh-1')).toBe(dying)
    expect(registry.resolveSession('cli-x', 'dsh-1')).toBe(dying)
  })

  it('makes a replacement wait until the old process has stopped', async () => {
    const stopped = Promise.withResolvers<void>()
    const create = vi
      .fn()
      .mockReturnValueOnce(fakeSession({ replaceable: true, dispose: () => stopped.promise }))
      .mockReturnValueOnce(fakeSession())
    const { registry } = setup({ createSession: create })
    registry.resolveSession('cli-x', 'dsh-1')
    registry.resolveSession('cli-x', 'dsh-1')
    const { after } = create.mock.calls[1]?.[3] as { after: Promise<void> }
    let settled = false
    void after.then(() => {
      settled = true
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(settled).toBe(false)
    stopped.resolve()
    await after
    expect(settled).toBe(true)
  })
})

describe('resolveSession consecutive replacements', () => {
  // If each stop overwrote the last, a third CLI could start while the first still
  // runs, with both working on the same directory.
  it('keeps waiting for the oldest process', async () => {
    const stopped = Promise.withResolvers<void>()
    const create = vi
      .fn()
      .mockReturnValueOnce(fakeSession({ replaceable: true, dispose: () => stopped.promise }))
      .mockReturnValueOnce(fakeSession({ replaceable: true }))
      .mockReturnValueOnce(fakeSession())
    const { registry } = setup({ createSession: create })
    registry.resolveSession('cli-x', 'dsh-1')
    registry.resolveSession('cli-x', 'dsh-1')
    registry.resolveSession('cli-x', 'dsh-1')
    const { after } = create.mock.calls[2]?.[3] as { after: Promise<void> }
    let settled = false
    void after.then(() => {
      settled = true
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(settled).toBe(false)
    stopped.resolve()
    await after
    expect(settled).toBe(true)
  })
})

describe('turn tracking', () => {
  const message = (id: string) => ({ type: 'user/message', data: { id } })
  const turnStart = { type: 'turn/start', data: { turn: 1 } }
  const turnEnd = { type: 'turn/end', data: { turn: 1 } }

  it('collects the user messages of the open turn', () => {
    const { registry } = setup()
    registry.observeEvent('dsh-1', turnStart)
    registry.observeEvent('dsh-1', message('a'))
    registry.observeEvent('dsh-1', message('b'))
    expect(registry.currentTurnMessageIds('dsh-1')).toEqual(new Set(['a', 'b']))
  })

  it('forgets earlier turns when a new one starts', () => {
    const { registry } = setup()
    registry.observeEvent('dsh-1', turnStart)
    registry.observeEvent('dsh-1', message('old'))
    registry.observeEvent('dsh-1', turnEnd)
    registry.observeEvent('dsh-1', turnStart)
    registry.observeEvent('dsh-1', message('new'))
    expect(registry.currentTurnMessageIds('dsh-1')).toEqual(new Set(['new']))
  })

  it('reports no messages outside a turn', () => {
    expect(setup().registry.currentTurnMessageIds('dsh-1')).toEqual(new Set())
  })

  it('keeps sessions apart', () => {
    const { registry } = setup()
    registry.observeEvent('dsh-1', turnStart)
    registry.observeEvent('dsh-2', turnStart)
    registry.observeEvent('dsh-2', message('other'))
    expect(registry.currentTurnMessageIds('dsh-1')).toEqual(new Set())
  })

  it('ignores a user message event with no id', () => {
    const { registry } = setup()
    registry.observeEvent('dsh-1', turnStart)
    registry.observeEvent('dsh-1', { type: 'user/message', data: {} })
    expect(registry.currentTurnMessageIds('dsh-1')).toEqual(new Set())
  })

  it('abandons the CLI turn when the harness turn ends', () => {
    const { registry, sessions } = setup()
    registry.resolveSession('cli-x', 'dsh-1')
    registry.observeEvent('dsh-1', turnEnd)
    expect(sessions[0]?.abandonTurn).toHaveBeenCalledTimes(1)
  })

  it('ignores the end of a turn in a session with no CLI', () => {
    expect(() => setup().registry.observeEvent('deepseek-session', turnEnd)).not.toThrow()
  })

  it('forgets a disposed session', () => {
    const { registry } = setup()
    registry.resolveSession('cli-x', 'dsh-1')
    registry.observeEvent('dsh-1', turnStart)
    registry.observeEvent('dsh-1', message('a'))
    registry.disposeSession('dsh-1')
    expect(registry.currentTurnMessageIds('dsh-1')).toEqual(new Set())
  })
})

describe('disposal', () => {
  it('stops the session and forgets it', () => {
    const { agent, registry, sessions, deps } = setup()
    registry.resolveSession('cli-x', 'dsh-1')
    registry.disposeSession('dsh-1')
    expect(sessions[0]?.dispose).toHaveBeenCalled()
    registry.resolveSession('cli-x', agent.id)
    expect(deps.createSession).toHaveBeenCalledTimes(2)
  })

  it('ignores a session it does not know', () => {
    expect(() => setup().registry.disposeSession('nope')).not.toThrow()
  })

  it('stops every session', () => {
    const second = fakeAgent('dsh-2')
    const first = fakeAgent('dsh-1')
    const { registry, sessions } = setup({ getAgent: (id) => (id === 'dsh-1' ? first : second) })
    registry.resolveSession('cli-x', 'dsh-1')
    registry.resolveSession('cli-x', 'dsh-2')
    registry.disposeAll()
    expect(sessions[0]?.dispose).toHaveBeenCalled()
    expect(sessions[1]?.dispose).toHaveBeenCalled()
  })

  it('passes the reason on to every session it stops', () => {
    const { registry, sessions } = setup()
    registry.resolveSession('cli-x', 'dsh-1')
    registry.disposeAll('插件已重新加载')
    expect(sessions[0]?.dispose).toHaveBeenCalledWith(false, '插件已重新加载')
  })

  it('reports a CLI that fails to stop', async () => {
    const { registry, deps } = setup({
      createSession: () => fakeSession({ dispose: () => Promise.reject(new Error('stuck')) }),
    })
    registry.resolveSession('cli-x', 'dsh-1')
    registry.disposeSession('dsh-1')
    await vi.waitFor(() => expect(deps.warn).toHaveBeenCalledWith(expect.stringContaining('stuck')))
  })
})

describe('ptcWrapFor', () => {
  it('wraps nothing outside PTC mode', () => {
    const { registry } = setup({ composedPreset: () => 'standard' })
    expect(registry.ptcWrapFor('cli-x', 'dsh-1')).toBeUndefined()
    expect(registry.ptcWrapFor('cli-x', 'nope')).toBeUndefined()
  })

  it('wraps by the PTC runtime in PTC mode', () => {
    const { registry } = setup({ composedPreset: () => 'ptc' })
    expect(registry.ptcWrapFor('cli-x', 'dsh-1')).toEqual({ timeoutMs: 600_000 })
  })

  // Unwrapped, every mirrored call would be refused while the CLI carried on unseen.
  it('refuses a PTC runtime that cannot run the wrapping program', () => {
    const { registry } = setup({ composedPreset: () => 'ptc', ptcWrap: () => undefined })
    const refuse = () => registry.ptcWrapFor('cli-x', 'dsh-1')
    expect(refuse).toThrow(expect.objectContaining({ code: 'CLI_WRONG_PRESET' }))
    expect(refuse).toThrow('X CLI 不支持当前的 PTC 运行时')
  })
})

describe('compact', () => {
  const signal = new AbortController().signal

  it('hands the command to the CLI the session runs on', async () => {
    const compact = vi.fn(() => Promise.resolve({ kind: 'compacted' as const, facts: {} }))
    const { registry } = setup({ createSession: vi.fn(() => fakeSession({ compact })) })
    registry.resolveSession('cli-x', 'dsh-1')
    expect(await registry.compact('dsh-1', 'cli-x', 'keep notes', signal)).toEqual({ kind: 'compacted', facts: {} })
    expect(compact).toHaveBeenCalledWith('keep notes', signal)
  })

  it('reports a session whose CLI has not been started', async () => {
    const { registry } = setup()
    expect(await registry.compact('dsh-1', 'cli-x', '', signal)).toEqual({ kind: 'not-started' })
  })

  it('does not hand it to a CLI the session has since left', async () => {
    const compact = vi.fn()
    const { registry } = setup({ createSession: vi.fn(() => fakeSession({ compact })) })
    registry.resolveSession('cli-x', 'dsh-1')
    expect(await registry.compact('dsh-1', 'cli-y', '', signal)).toEqual({ kind: 'not-started' })
    expect(compact).not.toHaveBeenCalled()
  })
})
