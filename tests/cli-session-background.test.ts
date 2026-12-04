import { describe, expect, it, vi } from 'vitest'
import type { RequestMessage } from '@deepseek-ai/dsh-llm'
import type { AsyncTaskUpdate } from '../src/async-tasks.ts'
import type { FakeTransport } from './fixtures/fake-transport.ts'
import {
  allow,
  collect,
  finishOf,
  OPTIONS,
  setupWith,
  text,
  textOf,
  toolCall,
  toolCallOf,
  toolUpdate,
  user,
} from './fixtures/cli-session-helpers.ts'

const spawned = (id: string, taskType: string, name = id): AsyncTaskUpdate => ({
  kind: 'spawned',
  id,
  name,
  taskType,
  canStop: true,
})
const ended = (id: string, state: 'completed' | 'failed' | 'stopped' = 'completed'): AsyncTaskUpdate => ({
  kind: 'state',
  id,
  state,
})

/** The harness's wake-up message for a turn the CLI started on its own. */
const notice = (id: string): RequestMessage =>
  ({
    id,
    role: 'user',
    content: [{ type: 'text', text: 'background' }],
    source: { kind: 'dsh-ccgui', form: 'notice', summary: 'background' },
  }) as unknown as RequestMessage

const assistant = (): RequestMessage =>
  ({ id: `a-${Math.random()}`, role: 'assistant', content: [], source: { kind: 'model' } }) as unknown as RequestMessage

/** First turn: the CLI sends a build to the background and ends its turn. */
function backgroundBuild(t: FakeTransport): 'end_turn' {
  t.asyncTask(spawned('b1', 'shell', 'npm run build'))
  t.update(text('started'))
  return 'end_turn'
}

/** The build finishes and the CLI goes back to work by itself. */
function buildFinishes(fake: FakeTransport): void {
  fake.asyncTask(ended('b1'))
  fake.asyncTask(spawned('turn-1', 'turn', 'Claude is working'))
}

async function afterFirstTurn(onAutonomousTurn = vi.fn()) {
  const { fake, session } = setupWith({ onAutonomousTurn }, backgroundBuild)
  const first = await collect(session.stream({ messages: [user('1', 'build then publish')] }))
  expect(textOf(first)).toBe('started')
  return { fake, session, onAutonomousTurn }
}

describe('CliSession background work', () => {
  it('lists the background tasks the CLI reports', async () => {
    const { fake, session } = await afterFirstTurn()
    expect(session.backgroundTasks.map(({ id, state }) => ({ id, state }))).toEqual([{ id: 'b1', state: 'running' }])
    expect(session.runningBackgroundCount).toBe(1)
    fake.asyncTask(ended('b1', 'failed'))
    expect(session.backgroundTasks[0]?.state).toBe('failed')
  })

  it('wakes the harness for a turn the CLI starts on its own and streams that turn into it', async () => {
    const { fake, session, onAutonomousTurn } = await afterFirstTurn()
    buildFinishes(fake)
    expect(onAutonomousTurn).toHaveBeenCalledWith('后台任务「npm run build」已完成')
    fake.update(text('build ok, publishing'))
    fake.asyncTask(ended('turn-1'))
    const chunks = await collect(session.stream({ messages: [user('1', 'go'), assistant(), notice('n1')] }))
    expect(textOf(chunks)).toBe('build ok, publishing')
    expect(finishOf(chunks)?.reason).toEqual({ kind: 'stop' })
    // The wake-up message is the harness's, not the user's: nothing went to the CLI.
    expect(fake.prompts).toHaveLength(1)
  })

  it('reads a turn still running when the harness arrives, up to its end', async () => {
    const { fake, session } = await afterFirstTurn()
    buildFinishes(fake)
    const reading = collect(session.stream({ messages: [user('1', 'go'), assistant(), notice('n1')] }))
    fake.update(text('publishing'))
    await Promise.resolve()
    fake.asyncTask(ended('turn-1'))
    expect(textOf(await reading)).toBe('publishing')
  })

  it('takes approvals asked for in that turn to the harness', async () => {
    const { fake, session } = await afterFirstTurn()
    buildFinishes(fake)
    fake.update(toolCall('pub', { status: 'in_progress', rawInput: { command: 'npm publish' } }))
    const answered = fake.askPermission({ toolCall: { toolCallId: 'pub', title: 'npm publish' }, options: OPTIONS })
    const chunks = await collect(session.stream({ messages: [user('1', 'go'), assistant(), notice('n1')] }))
    const waiting = session.waitForTool(toolCallOf(chunks).id, allow)
    await expect(answered).resolves.toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    fake.update(toolUpdate('pub', { status: 'completed' }))
    await expect(waiting).resolves.toMatchObject({ failed: false })
    fake.asyncTask(ended('turn-1'))
    const rest = await collect(session.stream({ messages: [user('1', 'go'), assistant(), notice('n1')] }))
    expect(finishOf(rest)?.reason).toEqual({ kind: 'stop' })
  })

  it('stops such a turn through the task, not session/cancel', async () => {
    const { fake, session } = await afterFirstTurn()
    buildFinishes(fake)
    fake.stopTaskScript = (taskId) => {
      queueMicrotask(() => {
        fake.asyncTask(ended(taskId, 'stopped'))
      })
      return true
    }
    session.abandonTurn()
    await vi.waitFor(() => {
      expect(fake.stoppedTasks).toEqual(['turn-1'])
    })
    expect(fake.cancelled).toEqual([])
    expect(fake.disposed).toBe(false)
  })

  it('falls back to session/cancel when the CLI will not stop the task', async () => {
    const { fake, session } = await afterFirstTurn()
    buildFinishes(fake)
    fake.stopTaskScript = () => false
    session.abandonTurn()
    await vi.waitFor(() => {
      expect(fake.cancelled).toEqual(['acp-1'])
    })
  })

  it('holds a prompt sent during that turn until the turn ends', async () => {
    const { fake, session } = await afterFirstTurn()
    fake.scripts = [
      (t) => {
        t.update(text('second answer'))
        return 'end_turn'
      },
    ]
    buildFinishes(fake)
    fake.update(text('publishing. '))
    const reading = collect(
      session.stream({ messages: [user('1', 'go'), assistant(), notice('n1'), user('2', 'and then?')] }),
    )
    await Promise.resolve()
    expect(fake.prompts).toHaveLength(1)
    fake.asyncTask(ended('turn-1'))
    expect(textOf(await reading)).toBe('publishing. second answer')
    expect(fake.prompts).toHaveLength(2)
  })

  it('leaves the harness alone for a CLI turn that starts while its own turn runs', async () => {
    const onAutonomousTurn = vi.fn()
    const { session } = setupWith({ onAutonomousTurn }, (t) => {
      t.asyncTask(spawned('turn-x', 'turn'))
      t.update(text('answer'))
      return 'end_turn'
    })
    const chunks = await collect(session.stream({ messages: [user('1', 'go')] }))
    expect(textOf(chunks)).toBe('answer')
    expect(onAutonomousTurn).not.toHaveBeenCalled()
  })

  it('stops listing running work once the CLI is gone', async () => {
    const { fake, session } = await afterFirstTurn()
    fake.close(new Error('gone'))
    expect(session.backgroundTasks[0]?.state).toBe('stopped')
  })
})
