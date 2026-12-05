import { describe, expect, it } from 'vitest'
import type { CreateElicitationRequest } from '@agentclientprotocol/sdk'
import { describeAnswers, formContent, readQuestionForm } from '../src/elicitation.ts'
import type { QuestionForm } from '../src/elicitation.ts'

const form = (properties: Record<string, unknown>, message = 'Need input.'): CreateElicitationRequest => ({
  sessionId: 's1',
  mode: 'form',
  message,
  requestedSchema: { type: 'object', properties },
})

function read(request: CreateElicitationRequest): QuestionForm {
  const result = readQuestionForm(request)
  if (result === undefined) throw new Error('no form')
  return result
}

/** The custom-answer companion both adapters mark under the AIR profile. */
const AIR_CUSTOM = { _askUserQuestionCustomAnswer: true, jetbrains: { air: { customAnswer: true } } }

/** What codex-acp puts on a question field of its own question tools. */
const codexQuestion = (isSecret = false) => ({ codex: { isOther: true, isSecret } })
const codexNote = (questionId: string, isSecret = false) => ({
  ...AIR_CUSTOM,
  codex: { questionId, role: 'user_note', isSecret },
})

// codex-acp 2.12.1, `request_user_input_async`, AIR client: the question is the title.
const CODEX_ASYNC = form(
  {
    question_0: {
      type: 'string',
      title: '选 A 还是 B？',
      oneOf: [
        { const: 'A', title: 'A' },
        { const: 'B', title: 'B' },
      ],
      _meta: codexQuestion(),
    },
    question_0_note: { type: 'string', title: 'Additional answer or note', _meta: codexNote('question_0') },
  },
  'Codex keeps working while you answer. Your answer continues the conversation.',
)

// claude-agent-acp 0.101.0, AskUserQuestion with two questions: the header is the title.
const CLAUDE_TWO = form(
  {
    question_0: {
      type: 'string',
      title: 'Auth',
      description: 'Which auth method should we use?',
      oneOf: [
        { const: 'OAuth', title: 'OAuth', description: 'Sign in with a provider' },
        { const: 'Password', title: 'Password' },
      ],
    },
    question_0_custom: {
      type: 'string',
      title: 'Other',
      _meta: { jetbrains: { air: { customAnswer: { questionId: 'question_0', isCustomAnswer: true } } } },
    },
    question_1: {
      type: 'array',
      title: 'Features',
      description: 'Which features do you want?',
      items: {
        anyOf: [
          { const: 'Logs', title: 'Logs' },
          { const: 'Metrics', title: 'Metrics' },
        ],
      },
    },
    question_1_custom: {
      type: 'string',
      title: 'Other',
      _meta: { jetbrains: { air: { customAnswer: { questionId: 'question_1', isCustomAnswer: true } } } },
    },
  },
  'Please answer the following questions.',
)

describe('readQuestionForm', () => {
  it('asks a Codex question with its own text, and the CLI’s message as the detail', () => {
    expect(read(CODEX_ASYNC).questions).toEqual([
      {
        id: 'question_0',
        question: '选 A 还是 B？',
        detail: 'Codex keeps working while you answer. Your answer continues the conversation.',
        options: [{ label: 'A' }, { label: 'B' }],
      },
    ])
  })

  // codex-acp's synchronous `request_user_input`: the header goes in the description.
  it('reads a Codex question field’s description as its header', () => {
    const request = form(
      {
        database: {
          type: 'string',
          title: 'Which database should we use?',
          description: 'Database',
          oneOf: [{ const: 'Postgres', title: 'Postgres' }],
          _meta: codexQuestion(),
        },
      },
      'Codex needs your input to continue.',
    )
    expect(read(request).questions).toEqual([
      {
        id: 'database',
        question: 'Which database should we use?',
        header: 'Database',
        detail: 'Codex needs your input to continue.',
        options: [{ label: 'Postgres' }],
      },
    ])
  })

  it('reads other fields the ACP way: the description is the question and the title its header', () => {
    expect(read(CLAUDE_TWO).questions).toEqual([
      {
        id: 'question_0',
        question: 'Which auth method should we use?',
        header: 'Auth',
        detail: 'Please answer the following questions.',
        options: [{ label: 'OAuth', description: 'Sign in with a provider' }, { label: 'Password' }],
      },
      {
        id: 'question_1',
        question: 'Which features do you want?',
        header: 'Features',
        multiSelect: true,
        options: [{ label: 'Logs' }, { label: 'Metrics' }],
      },
    ])
  })

  // claude-agent-acp puts a lone question in the message and its header in the title.
  it('asks a lone field without a description with the message, under the field’s title', () => {
    const claudeOne = form(
      {
        question_0: { type: 'string', title: 'Auth', oneOf: [{ const: 'OAuth', title: 'OAuth' }] },
        question_0_custom: {
          type: 'string',
          title: 'Other',
          _meta: { jetbrains: { air: { customAnswer: { questionId: 'question_0', isCustomAnswer: true } } } },
        },
      },
      'Which auth method should we use?',
    )
    expect(read(claudeOne).questions).toEqual([
      { id: 'question_0', question: 'Which auth method should we use?', header: 'Auth', options: [{ label: 'OAuth' }] },
    ])
  })

  // claude-agent-acp's refusal-fallback dialog, asked once the client declares form elicitation.
  it('asks an untitled lone choice with the message', () => {
    const refusal = form(
      {
        choice: {
          type: 'string',
          oneOf: [
            { const: 'retry_fallback', title: 'Retry with Sonnet', description: 'The session continues on Sonnet.' },
            { const: 'keep_refusal', title: 'Keep the refusal' },
          ],
        },
      },
      'Opus declined this request. Retry with Sonnet?',
    )
    expect(read(refusal).questions).toEqual([
      {
        id: 'choice',
        question: 'Opus declined this request. Retry with Sonnet?',
        options: [
          { label: 'Retry with Sonnet', description: 'The session continues on Sonnet.' },
          { label: 'Keep the refusal' },
        ],
      },
    ])
  })

  it('leaves out a message that only repeats the question', () => {
    const request = form({ q: { type: 'string', oneOf: [{ const: 'x', title: 'X' }] } }, 'Pick one?')
    expect(read(request).questions).toEqual([{ id: 'q', question: 'Pick one?', options: [{ label: 'X' }] }])
  })

  it('falls back to the field name when nothing else names the question', () => {
    expect(read(form({ name: { type: 'string' } }, '')).questions).toEqual([{ id: 'name', question: 'name' }])
  })

  it('offers untitled enums, booleans, numbers and free text', () => {
    const { questions } = read(
      form(
        {
          color: { type: 'string', title: 'Color', enum: ['red', 'blue'] },
          tags: { type: 'array', title: 'Tags', items: { type: 'string', enum: ['a', 'b'] } },
          ok: { type: 'boolean', title: 'Proceed?' },
          count: { type: 'integer', title: 'How many?' },
          note: { type: 'string', title: 'Anything else?' },
        },
        '',
      ),
    )
    expect(questions).toEqual([
      { id: 'color', question: 'Color', options: [{ label: 'red' }, { label: 'blue' }] },
      { id: 'tags', question: 'Tags', multiSelect: true, options: [{ label: 'a' }, { label: 'b' }] },
      { id: 'ok', question: 'Proceed?', options: [{ label: '是' }, { label: '否' }] },
      { id: 'count', question: 'How many?' },
      { id: 'note', question: 'Anything else?' },
    ])
  })

  it('skips fields of a kind it cannot ask, and has no form when none is left', () => {
    const mixed = read(form({ blob: { type: 'object' }, name: { type: 'string', title: 'Name' } }, ''))
    expect(mixed.questions.map((question) => question.id)).toEqual(['name'])
    expect(readQuestionForm(form({ blob: { type: 'object' } }))).toBeUndefined()
    expect(readQuestionForm(form({}))).toBeUndefined()
  })

  it('has no form for a request that is not a form', () => {
    const url = { sessionId: 's1', mode: 'url', message: 'Open', url: 'https://x', elicitationId: 'e' }
    expect(readQuestionForm(url as CreateElicitationRequest)).toBeUndefined()
    const noSchema = { sessionId: 's1', mode: 'form', message: 'x' } as unknown
    expect(readQuestionForm(noSchema as CreateElicitationRequest)).toBeUndefined()
  })
})

describe('formContent', () => {
  it('sends a picked option as its value', () => {
    expect(formContent(read(CODEX_ASYNC), [{ id: 'question_0', selected: ['B'] }])).toEqual({ question_0: 'B' })
    const titled = read(form({ db: { type: 'string', oneOf: [{ const: 'pg', title: 'PostgreSQL' }] } }))
    expect(formContent(titled, [{ id: 'db', selected: ['PostgreSQL'] }])).toEqual({ db: 'pg' })
  })

  it('puts a typed answer into the question’s custom-answer field', () => {
    expect(formContent(read(CODEX_ASYNC), [{ id: 'question_0', selected: [], custom: '都不要' }])).toEqual({
      question_0_note: '都不要',
    })
    expect(
      formContent(read(CLAUDE_TWO), [
        { id: 'question_0', selected: ['OAuth'] },
        { id: 'question_1', selected: ['Logs', 'Metrics'], custom: 'Traces' },
      ]),
    ).toEqual({ question_0: 'OAuth', question_1: ['Logs', 'Metrics'], question_1_custom: 'Traces' })
  })

  // The harness's card always offers a typed answer; a choice without a field for one
  // takes only its options, and a strict MCP server would refuse anything else.
  it('drops typed text on a choice that has no custom-answer field', () => {
    const request = form({
      pick: { type: 'string', oneOf: [{ const: 'a', title: 'A' }] },
      many: { type: 'array', items: { anyOf: [{ const: 'x', title: 'X' }] } },
      note: { type: 'string' },
    })
    expect(
      formContent(read(request), [
        { id: 'pick', selected: [], custom: 'something else' },
        { id: 'many', selected: ['X'], custom: 'y' },
        { id: 'note', selected: [], custom: 'hello' },
      ]),
    ).toEqual({ many: ['x'], note: 'hello' })
  })

  // JavaScript lists integer-like keys first, so a note can come after the wrong question.
  it('gives a Codex note to the question it names, wherever it comes in the form', () => {
    const request = form({
      '1': { type: 'string', title: 'First?', oneOf: [{ const: 'a', title: 'a' }], _meta: codexQuestion() },
      '1_note': { type: 'string', _meta: codexNote('1') },
      '2': { type: 'string', title: 'Second?', oneOf: [{ const: 'b', title: 'b' }], _meta: codexQuestion() },
      '2_note': { type: 'string', _meta: codexNote('2') },
    })
    expect(
      formContent(read(request), [
        { id: '1', selected: [], custom: 'one' },
        { id: '2', selected: [], custom: 'two' },
      ]),
    ).toEqual({ '1_note': 'one', '2_note': 'two' })
  })

  it('reads booleans and numbers back into their own types, dropping what does not parse', () => {
    const request = form({
      ok: { type: 'boolean' },
      no: { type: 'boolean' },
      ratio: { type: 'number' },
      count: { type: 'integer' },
      bad: { type: 'number' },
      half: { type: 'integer' },
    })
    expect(
      formContent(read(request), [
        { id: 'ok', selected: ['是'] },
        { id: 'no', selected: ['否'] },
        { id: 'ratio', selected: [], custom: ' 0.5 ' },
        { id: 'count', selected: [], custom: '3' },
        { id: 'bad', selected: [], custom: 'many' },
        { id: 'half', selected: [], custom: '2.5' },
      ]),
    ).toEqual({ ok: true, no: false, ratio: 0.5, count: 3 })
  })

  it('leaves out skipped questions, blank text, unknown labels and unknown ids', () => {
    expect(
      formContent(read(CLAUDE_TWO), [
        { id: 'question_0', selected: [] },
        { id: 'question_1', selected: ['Nope'], custom: '  ' },
        { id: 'elsewhere', selected: ['A'] },
      ]),
    ).toEqual({})
  })
})

describe('describeAnswers', () => {
  it('names each answered question with what the user chose or wrote', () => {
    expect(describeAnswers(read(CODEX_ASYNC), [{ id: 'question_0', selected: ['B'] }])).toEqual([
      '「选 A 还是 B？」：B',
    ])
    expect(
      describeAnswers(read(CLAUDE_TWO), [
        { id: 'question_0', selected: [], custom: 'Passkey' },
        { id: 'question_1', selected: ['Logs', 'Metrics'], custom: 'Traces' },
      ]),
    ).toEqual([
      '「Which auth method should we use?」：Passkey',
      '「Which features do you want?」：Logs、Metrics、Traces',
    ])
  })

  it('leaves out questions the user skipped', () => {
    expect(describeAnswers(read(CODEX_ASYNC), [{ id: 'question_0', selected: [], custom: ' ' }])).toEqual([])
  })

  it('names only what was sent to the CLI', () => {
    const request = form({
      ok: { type: 'boolean', title: 'Proceed?' },
      count: { type: 'integer', title: 'How many?' },
      pick: { type: 'string', title: 'Pick one', oneOf: [{ const: 'a', title: 'A' }] },
    })
    expect(
      describeAnswers(read(request), [
        { id: 'ok', selected: [], custom: 'maybe' },
        { id: 'count', selected: [], custom: 'many' },
        { id: 'pick', selected: [], custom: 'B' },
      ]),
    ).toEqual([])
  })

  // codex-acp marks a question asking for a token or password as secret.
  it('does not repeat a secret answer', () => {
    const request = form({
      token: { type: 'string', title: 'API token?', _meta: codexQuestion(true) },
      choice: { type: 'string', title: 'Which key?', oneOf: [{ const: 'k', title: 'k' }], _meta: codexQuestion() },
      choice_note: { type: 'string', _meta: codexNote('choice', true) },
    })
    const answers = [
      { id: 'token', selected: [], custom: 'sk-secret' },
      { id: 'choice', selected: [], custom: 'sk-other' },
    ]
    expect(describeAnswers(read(request), answers)).toEqual([
      '「API token?」：（已填写，不在此显示）',
      '「Which key?」：（已填写，不在此显示）',
    ])
    expect(formContent(read(request), answers)).toEqual({ token: 'sk-secret', choice_note: 'sk-other' })
  })
})
