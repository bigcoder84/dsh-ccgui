import { describe, expect, it, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { wakeForCliTurn, wakeHost } from '../src/host-wake.ts'
import { unseenUserInput } from '../src/request-input.ts'

function agentWith(followup: (message: unknown) => void): Agent {
  return { followup } as unknown as Agent
}

describe('host wake-up', () => {
  it('queues a notice follow-up the harness can persist', () => {
    const followup = vi.fn()
    expect(wakeForCliTurn(agentWith(followup), '后台任务「npm run build」已完成')).toBe(true)
    const [message] = followup.mock.calls[0] as [Record<string, unknown>]
    expect(message).toMatchObject({
      role: 'user',
      content: [{ type: 'text', text: '后台任务「npm run build」已完成' }],
      source: { kind: 'dsh-ccgui', form: 'notice', summary: '后台任务「npm run build」已完成' },
    })
    expect(message.id).toEqual(expect.any(String))
  })

  it('keeps the summary within what the harness takes', () => {
    const followup = vi.fn()
    wakeForCliTurn(agentWith(followup), `后台任务「${'x'.repeat(300)}」已完成`)
    const [message] = followup.mock.calls[0] as [{ source: { summary: string } }]
    expect(message.source.summary.length).toBeLessThanOrEqual(120)
  })

  it('never forwards the notice to the CLI as a prompt', () => {
    const followup = vi.fn()
    wakeForCliTurn(agentWith(followup), 'done')
    const [message] = followup.mock.calls[0] as [Parameters<typeof unseenUserInput>[0][number]]
    expect(unseenUserInput([message], new Set())).toEqual({ ids: [], blocks: [] })
  })

  it('reports a session the harness has not loaded', () => {
    const warn = vi.fn()
    wakeHost({ getAgent: () => undefined, warn }, 'dsh-1', 'done')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('dsh-1 is not loaded'))
  })

  it('reports a harness that refuses the follow-up', () => {
    const warn = vi.fn()
    const refusing = agentWith(() => {
      throw new Error('disposed')
    })
    wakeHost({ getAgent: () => refusing, warn }, 'dsh-1', 'done')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('disposed'))
  })

  it('wakes a loaded session quietly', () => {
    const warn = vi.fn()
    const followup = vi.fn()
    wakeHost({ getAgent: () => agentWith(followup), warn }, 'dsh-1', 'done')
    expect(followup).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
  })
})
