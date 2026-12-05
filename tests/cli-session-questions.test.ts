import { describe, expect, it, vi } from 'vitest'
import type { CreateElicitationRequest, CreateElicitationResponse } from '@agentclientprotocol/sdk'
import type { AskUserQuestionAnswerItem, AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import { collect, finishOf, gate, setup, setupWith, text, textOf, user } from './fixtures/cli-session-helpers.ts'

// The form codex-acp 2.12.1 sends an AIR client for `request_user_input_async`, as captured from it.
const QUESTION: CreateElicitationRequest = {
  sessionId: 'acp-1',
  mode: 'form',
  message: 'Codex keeps working while you answer. Your answer continues the conversation.',
  requestedSchema: {
    type: 'object',
    properties: {
      question_0: {
        type: 'string',
        title: '选 A 还是 B？',
        oneOf: [
          { const: 'A', title: 'A' },
          { const: 'B', title: 'B' },
        ],
        _meta: { codex: { isOther: true, isSecret: false } },
      },
      question_0_note: {
        type: 'string',
        title: 'Additional answer or note',
        _meta: {
          codex: { questionId: 'question_0', role: 'user_note', isSecret: false },
          _askUserQuestionCustomAnswer: true,
          jetbrains: { air: { version: 1, customAnswer: true } },
        },
      },
    },
  },
}

const answering =
  (...answers: AskUserQuestionAnswerItem[]) =>
  (): Promise<readonly AskUserQuestionAnswerItem[]> =>
    Promise.resolve(answers)

/** An answerer that waits until its question is withdrawn, keeping the signal it got. */
function waitingAnswerer(): {
  readonly ask: (questions: readonly AskUserQuestionItem[], signal: AbortSignal) => Promise<never>
  readonly signals: AbortSignal[]
} {
  const signals: AbortSignal[] = []
  return {
    signals,
    ask: (_questions, signal) => {
      signals.push(signal)
      return new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new Error('withdrawn'))
        })
      })
    },
  }
}

const valueOf = (answer: CreateElicitationResponse): string =>
  answer.action === 'accept' && 'content' in answer ? JSON.stringify(answer.content) : answer.action

describe('CliSession questions from the CLI', () => {
  // The reported bug: Codex asked "A or B?", nobody could answer, and Codex slept on.
  it('puts the question to the user and gives the CLI the answer within the turn', async () => {
    const asked: (readonly AskUserQuestionItem[])[] = []
    const { fake, session } = setupWith(
      {
        askQuestions: (questions) => {
          asked.push(questions)
          return Promise.resolve([{ id: 'question_0', selected: ['B'] }])
        },
      },
      async (t) => {
        t.update(text('选 A 还是 B？'))
        t.update(text(`answer: ${valueOf(await t.elicit(QUESTION))}`))
        return 'end_turn' as const
      },
    )
    const chunks = await collect(session.stream({ messages: [user('1', '用提问工具问我')] }))
    expect(fake.takesQuestions).toBe(true)
    expect(asked).toEqual([
      [
        {
          id: 'question_0',
          question: '选 A 还是 B？',
          detail: 'Codex keeps working while you answer. Your answer continues the conversation.',
          options: [{ label: 'A' }, { label: 'B' }],
        },
      ],
    ])
    expect(textOf(chunks)).toBe('选 A 还是 B？\n\n（已回答「选 A 还是 B？」：B）\n\nanswer: {"question_0":"B"}')
    expect(finishOf(chunks)?.reason).toEqual({ kind: 'stop' })
  })

  it('records nothing in the transcript when the user skipped every question', async () => {
    const { session } = setupWith({ askQuestions: answering({ id: 'question_0', selected: [] }) }, async (t) => {
      t.update(text(`answer: ${valueOf(await t.elicit(QUESTION))}`))
      return 'end_turn' as const
    })
    expect(textOf(await collect(session.stream({ messages: [user('1', 'ask')] })))).toBe('answer: {}')
  })

  it('takes no questions when it has no way to ask the user', async () => {
    const { fake, session } = setup(() => 'end_turn')
    await collect(session.stream({ messages: [user('1', 'hi')] }))
    expect(fake.takesQuestions).toBe(false)
  })

  it('turns a question down outside a turn, without asking', async () => {
    const ask = vi.fn(answering({ id: 'question_0', selected: ['A'] }))
    const { fake, session } = setupWith({ askQuestions: ask }, () => 'end_turn')
    await collect(session.stream({ messages: [user('1', 'hi')] }))
    await expect(fake.elicit(QUESTION)).resolves.toEqual({ action: 'cancel' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('turns down a form it cannot show, without asking', async () => {
    const ask = vi.fn(answering())
    const unshowable = { ...QUESTION, requestedSchema: { type: 'object', properties: { blob: { type: 'object' } } } }
    const { session } = setupWith({ askQuestions: ask }, async (t) => {
      t.update(text(`answer: ${valueOf(await t.elicit(unshowable))}`))
      return 'end_turn' as const
    })
    expect(textOf(await collect(session.stream({ messages: [user('1', 'ask')] })))).toBe('answer: cancel')
    expect(ask).not.toHaveBeenCalled()
  })

  it('withdraws the question when the turn ends before an answer', async () => {
    const answerer = waitingAnswerer()
    let pending: Promise<CreateElicitationResponse> | undefined
    const { session } = setupWith({ askQuestions: answerer.ask }, (t) => {
      pending = t.elicit(QUESTION)
      return 'end_turn'
    })
    await collect(session.stream({ messages: [user('1', 'ask')] }))
    expect(answerer.signals.map((signal) => signal.aborted)).toEqual([true])
    await expect(pending).resolves.toEqual({ action: 'cancel' })
  })

  // DSH's answerers need not heed the abort, and the CLI must not wait on them.
  it('tells the CLI at once when the question is withdrawn, and drops a late answer', async () => {
    const late = Promise.withResolvers<readonly AskUserQuestionAnswerItem[]>()
    let pending: Promise<CreateElicitationResponse> | undefined
    const { session } = setupWith({ askQuestions: () => late.promise }, (t) => {
      pending = t.elicit(QUESTION)
      return 'end_turn'
    })
    const chunks = await collect(session.stream({ messages: [user('1', 'ask')] }))
    await expect(pending).resolves.toEqual({ action: 'cancel' })
    late.resolve([{ id: 'question_0', selected: ['B'] }])
    expect(textOf(chunks)).toBe('')
  })

  it('withdraws the question when the user stops the turn', async () => {
    const answerer = waitingAnswerer()
    const controller = new AbortController()
    const finish = gate()
    let pending: Promise<CreateElicitationResponse> | undefined
    const { session } = setupWith({ askQuestions: answerer.ask }, async (t) => {
      pending = t.elicit(QUESTION)
      await finish.wait
      return 'cancelled' as const
    })
    const reading = collect(session.stream({ messages: [user('1', 'ask')], signal: controller.signal }))
    await expect.poll(() => answerer.signals.length).toBe(1)
    controller.abort(new Error('user stop'))
    await expect(reading).rejects.toThrow('user stop')
    await expect(pending).resolves.toEqual({ action: 'cancel' })
    finish.open()
  })

  it('turns a question down while the turn is being stopped', async () => {
    const ask = vi.fn(answering({ id: 'question_0', selected: ['A'] }))
    const controller = new AbortController()
    const stopped = gate()
    let answer: CreateElicitationResponse | undefined
    const { fake, session } = setupWith({ askQuestions: ask }, async (t) => {
      await stopped.wait
      answer = await t.elicit(QUESTION)
      return 'cancelled' as const
    })
    const reading = collect(session.stream({ messages: [user('1', 'ask')], signal: controller.signal }))
    await expect.poll(() => fake.prompts.length).toBe(1)
    controller.abort(new Error('user stop'))
    await expect(reading).rejects.toThrow('user stop')
    stopped.open()
    await expect.poll(() => answer).toEqual({ action: 'cancel' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('withdraws the question when the CLI does', async () => {
    const answerer = waitingAnswerer()
    const onError = vi.fn()
    const { session } = setupWith({ askQuestions: answerer.ask, onError }, async (t) => {
      const withdrawal = new AbortController()
      const pending = t.elicit(QUESTION, withdrawal.signal)
      withdrawal.abort()
      t.update(text(`answer: ${valueOf(await pending)}`))
      return 'end_turn' as const
    })
    expect(textOf(await collect(session.stream({ messages: [user('1', 'ask')] })))).toBe('answer: cancel')
    expect(answerer.signals.map((signal) => signal.aborted)).toEqual([true])
    expect(onError).not.toHaveBeenCalled()
  })

  it('cancels the question and reports why when the user cannot be asked', async () => {
    const failure = new Error('no user-questions answerer accepted the request')
    const onError = vi.fn()
    const { session } = setupWith({ askQuestions: () => Promise.reject(failure), onError }, async (t) => {
      t.update(text(`answer: ${valueOf(await t.elicit(QUESTION))}`))
      return 'end_turn' as const
    })
    expect(textOf(await collect(session.stream({ messages: [user('1', 'ask')] })))).toBe('answer: cancel')
    expect(onError).toHaveBeenCalledWith(failure)
  })
})
