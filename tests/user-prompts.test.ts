import { describe, expect, it, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ApprovalService } from '@deepseek-ai/dsh-user-approval'
import type { UserQuestionService } from '@deepseek-ai/dsh-user-questions'
import { CLI_TOOL_NAME } from '../src/constants.ts'
import { CliUserPrompts } from '../src/user-prompts.ts'
import type { PromptServices } from '../src/user-prompts.ts'

const agent = { id: 'dsh-1', session: { header: {} } } as unknown as Agent
const subagent = { id: 'dsh-2', session: { header: { origin: 'subagent' } } } as unknown as Agent
const QUESTIONS = [{ id: 'q', question: '选 A 还是 B？', options: [{ label: 'A' }, { label: 'B' }] }]

function prompts(services: Partial<PromptServices>): CliUserPrompts {
  return new CliUserPrompts({
    approval: () => undefined,
    userQuestions: () => undefined,
    getAgent: () => undefined,
    warn: vi.fn(),
    ...services,
  })
}

describe('CliUserPrompts.canAsk', () => {
  const userQuestions = () => ({ ask: vi.fn() }) as unknown as UserQuestionService

  it('offers questions for a root agent when the harness has a user-questions service', () => {
    expect(prompts({ userQuestions, getAgent: () => agent }).canAsk('dsh-1')).toBe(true)
  })

  it('does not offer questions without a service, an agent, or for a subagent’s session', () => {
    expect(prompts({ getAgent: () => agent }).canAsk('dsh-1')).toBe(false)
    expect(prompts({ userQuestions }).canAsk('dsh-1')).toBe(false)
    expect(prompts({ userQuestions, getAgent: () => subagent }).canAsk('dsh-2')).toBe(false)
  })
})

describe('CliUserPrompts.question', () => {
  it('asks the user-questions service for the session’s live agent', async () => {
    const ask = vi.fn(() => Promise.resolve({ answers: [{ id: 'q', selected: ['B'] }] }))
    const getAgent = vi.fn(() => agent)
    const signal = new AbortController().signal
    const answers = await prompts({
      userQuestions: () => ({ ask }) as unknown as UserQuestionService,
      getAgent,
    }).question('dsh-1', QUESTIONS, signal)
    expect(answers).toEqual([{ id: 'q', selected: ['B'] }])
    expect(getAgent).toHaveBeenCalledWith('dsh-1')
    expect(ask).toHaveBeenCalledWith({ questions: QUESTIONS, agent, signal })
  })

  it('fails without a user-questions service', async () => {
    await expect(prompts({ getAgent: () => agent }).question('dsh-1', QUESTIONS, AbortSignal.abort())).rejects.toThrow(
      'user-questions service is not available',
    )
  })

  it('fails without a live agent for the session', async () => {
    const userQuestions = () => ({ ask: vi.fn() }) as unknown as UserQuestionService
    await expect(prompts({ userQuestions }).question('gone', QUESTIONS, AbortSignal.abort())).rejects.toThrow(
      'no live agent for session gone',
    )
  })
})

describe('CliUserPrompts.approve', () => {
  it('is unavailable without an approval service', async () => {
    await expect(prompts({}).approve(agent, { reason: 'write' }, AbortSignal.abort())).resolves.toBe('unavailable')
  })

  it('asks the approval service about the mirrored call', async () => {
    const request = vi.fn(() => Promise.resolve('allowed-once' as const))
    const signal = new AbortController().signal
    const outcome = await prompts({ approval: () => ({ request }) as unknown as ApprovalService }).approve(
      agent,
      { reason: 'write out.txt', callId: 'call-1' },
      signal,
    )
    expect(outcome).toBe('allowed-once')
    expect(request).toHaveBeenCalledWith({
      agent,
      toolName: CLI_TOOL_NAME,
      reason: 'write out.txt',
      signal,
      callId: 'call-1',
    })
  })
})
