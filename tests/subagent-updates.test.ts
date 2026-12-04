import { describe, expect, it } from 'vitest'
import { readSubagentUpdate } from '../src/subagent-updates.ts'

describe('readSubagentUpdate', () => {
  it('reads a start, with its task when it has one', () => {
    const spawned = { sessionUpdate: 'subagent_spawned', subagentSessionId: 'c', name: 'Probe', task: 'run it' }
    expect(readSubagentUpdate(spawned)).toEqual({ kind: 'spawned', sessionId: 'c', name: 'Probe', task: 'run it' })
    expect(readSubagentUpdate({ ...spawned, name: ' ', task: 3 })).toEqual({
      kind: 'spawned',
      sessionId: 'c',
      name: 'subagent',
    })
  })

  it('reads an end, and anything short of completion as a failure', () => {
    const ended = (state: unknown) =>
      readSubagentUpdate({ sessionUpdate: 'subagent_state_update', subagentSessionId: 'c', state })
    expect(ended('completed')).toEqual({ kind: 'ended', sessionId: 'c', failed: false })
    expect(ended('cancelled')).toEqual({ kind: 'ended', sessionId: 'c', failed: true })
    expect(ended('failed')).toEqual({ kind: 'ended', sessionId: 'c', failed: true })
    expect(ended('running')).toBeUndefined()
    expect(ended(undefined)).toBeUndefined()
  })

  it('reads nothing from anything else', () => {
    for (const update of [
      null,
      'x',
      { sessionUpdate: 'subagent_spawned' },
      { sessionUpdate: 'subagent_update', subagentSessionId: 'c' },
    ]) {
      expect(readSubagentUpdate(update)).toBeUndefined()
    }
  })
})
