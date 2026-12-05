/**
 * ACP form elicitations as harness questions. A CLI asking the user something (Codex's
 * `request_user_input`, Claude Code's AskUserQuestion, an MCP server's form) sends a form of
 * JSON Schema fields; the harness asks with a list of questions and options. This reads one
 * into the other, and the user's answers back into the form's content.
 * @module dsh-ccgui/elicitation
 */

import type { CreateElicitationRequest, ElicitationContentValue } from '@agentclientprotocol/sdk'
import type {
  AskUserQuestionAnswerItem,
  AskUserQuestionItem,
  AskUserQuestionOption,
} from '@deepseek-ai/dsh-user-questions'

const YES_LABEL = '是'
const NO_LABEL = '否'
/** Joins the parts of one answer in its transcript line. */
const ANSWER_PART_SEPARATOR = '、'
/** Stands in the transcript for an answer the CLI marked secret. */
const SECRET_ANSWER = '（已填写，不在此显示）'
/**
 * The `_meta` spelling of the custom-answer marker that released AIR clients read; both
 * adapters still send it beside `_meta.jetbrains.air.customAnswer`.
 */
const LEGACY_CUSTOM_ANSWER_KEY = '_askUserQuestionCustomAnswer'

type FieldKind = 'single' | 'multi' | 'boolean' | 'number' | 'integer' | 'text'

interface FieldOption extends AskUserQuestionOption {
  /** What the form gets back when the option is picked. */
  readonly value: string | boolean
}

/** One field the user is asked, and how its answer is written back. */
interface FormField {
  readonly key: string
  readonly kind: FieldKind
  readonly options: readonly FieldOption[]
  /** The field a typed answer goes into, when the form gives the question one of its own. */
  readonly companion?: string
  /** The answer must not be repeated anywhere it would be kept, such as the transcript. */
  readonly secret?: true
}

/** A form read as questions. */
export interface QuestionForm {
  readonly questions: readonly AskUserQuestionItem[]
  readonly fields: readonly FormField[]
}

type Schema = Readonly<Record<string, unknown>>

interface Property {
  readonly key: string
  readonly schema: Schema
}

type ContentEntry = readonly [string, ElicitationContentValue]

/** What one answer puts into the form, and the parts of it the transcript names. */
interface AnswerParts {
  readonly entries: readonly ContentEntry[]
  readonly shown: readonly string[]
}

const NO_PARTS: AnswerParts = { entries: [], shown: [] }

function isRecord(value: unknown): value is Schema {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function recordAt(value: unknown, key: string): Schema {
  const inner = isRecord(value) ? value[key] : undefined
  return isRecord(inner) ? inner : {}
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/**
 * codex-acp marks the fields of its question tools under `_meta.codex`, with whether the
 * answer is secret and, on a note field, which question it belongs to.
 */
function codexMeta(schema: Schema): Schema | undefined {
  const meta = recordAt(schema, '_meta')
  return isRecord(meta.codex) ? meta.codex : undefined
}

function titledOptions(list: readonly unknown[]): FieldOption[] {
  return list.flatMap((entry): FieldOption[] => {
    if (!isRecord(entry) || typeof entry.const !== 'string') return []
    const description = textOf(entry.description)
    return [
      {
        label: textOf(entry.title) ?? entry.const,
        value: entry.const,
        ...(description === undefined ? {} : { description }),
      },
    ]
  })
}

/** Titled options (`oneOf`, `anyOf`) or plain ones (`enum`), whichever the field has. */
function choices(titled: unknown, plain: unknown): FieldOption[] {
  if (Array.isArray(titled)) return titledOptions(titled)
  if (!Array.isArray(plain)) return []
  return plain.flatMap((value): FieldOption[] => (typeof value === 'string' ? [{ label: value, value }] : []))
}

function fieldShape({ key, schema }: Property): FormField | undefined {
  switch (schema.type) {
    case 'string': {
      const options = choices(schema.oneOf, schema.enum)
      return { key, kind: options.length > 0 ? 'single' : 'text', options }
    }
    case 'array': {
      const items = recordAt(schema, 'items')
      const options = choices(items.anyOf, items.enum)
      return options.length > 0 ? { key, kind: 'multi', options } : undefined
    }
    case 'boolean':
      return {
        key,
        kind: 'boolean',
        options: [
          { label: YES_LABEL, value: true },
          { label: NO_LABEL, value: false },
        ],
      }
    case 'number':
    case 'integer':
      return { key, kind: schema.type, options: [] }
    default:
      return undefined
  }
}

/**
 * Under the AIR profile both adapters mark the free-text field that belongs to a question.
 * Claude Code's marker names its question, and codex-acp names it in its own `_meta`.
 * @returns the question it names, `true` for an unnamed one, or undefined for an ordinary field.
 */
function customAnswerTarget({ schema }: Property): string | true | undefined {
  const meta = recordAt(schema, '_meta')
  const marker: unknown = recordAt(recordAt(meta, 'jetbrains'), 'air').customAnswer ?? meta[LEGACY_CUSTOM_ANSWER_KEY]
  if (marker === undefined || marker === null || marker === false) return undefined
  const named = (isRecord(marker) ? marker.questionId : undefined) ?? codexMeta(schema)?.questionId
  return typeof named === 'string' ? named : true
}

/** Each asked field's custom-answer field, keyed by the asked field. An unnamed one follows its question. */
function companionsOf(properties: readonly Property[], asked: ReadonlySet<string>): ReadonlyMap<string, Property> {
  return new Map(
    properties.flatMap((property, index): [string, Property][] => {
      const target = customAnswerTarget(property)
      if (target === undefined) return []
      const owner = target === true ? properties.slice(0, index).findLast(({ key }) => asked.has(key))?.key : target
      return owner !== undefined && asked.has(owner) ? [[owner, property]] : []
    }),
  )
}

function readField(property: Property, companion: Property | undefined): FormField | undefined {
  const shape = fieldShape(property)
  if (shape === undefined) return undefined
  const secret = [property, companion].some((part) => part !== undefined && codexMeta(part.schema)?.isSecret === true)
  return {
    ...shape,
    ...(companion === undefined ? {} : { companion: companion.key }),
    ...(secret ? { secret: true } : {}),
  }
}

/**
 * Read the way ACP means it: the message says what input is needed, a field's title labels
 * it and its description explains it, so a lone field without a description is asked with
 * the message. codex-acp's question fields are the exception: the question is the title, the
 * header the description, and the message a fixed sentence about Codex.
 */
function wording(schema: Schema, message: string | undefined, lone: boolean): { question?: string; header?: string } {
  const title = textOf(schema.title)
  const description = textOf(schema.description)
  const [question, header] =
    codexMeta(schema) === undefined
      ? [description ?? (lone ? message : undefined) ?? title, title]
      : [title ?? description, description]
  if (question === undefined) return {}
  return header === undefined || header === question ? { question } : { question, header }
}

function questionFor(
  field: FormField,
  schema: Schema,
  question: string,
  header: string | undefined,
): AskUserQuestionItem {
  return {
    id: field.key,
    question,
    ...(header === undefined ? {} : { header }),
    ...(field.kind === 'multi' ? { multiSelect: true } : {}),
    ...(field.options.length > 0
      ? {
          options: field.options.map(({ label, description }) => ({
            label,
            ...(description === undefined ? {} : { description }),
          })),
        }
      : {}),
  }
}

/** The message goes with the first question too, unless it is already that question's text. */
function withMessage(questions: readonly AskUserQuestionItem[], message: string | undefined): AskUserQuestionItem[] {
  const [first, ...rest] = questions
  if (first === undefined || message === undefined || message === first.question || message === first.header) {
    return [...questions]
  }
  return [{ ...first, detail: message }, ...rest]
}

function propertiesOf(request: CreateElicitationRequest): Property[] | undefined {
  const schema: unknown = 'requestedSchema' in request ? request.requestedSchema : undefined
  if (request.mode !== 'form' || !isRecord(schema) || !isRecord(schema.properties)) return undefined
  return Object.entries(schema.properties).flatMap(([key, value]) => (isRecord(value) ? [{ key, schema: value }] : []))
}

/**
 * Read a form elicitation as questions. Fields of a kind the harness cannot ask are left out.
 * @param request - the CLI's request, which comes from outside and is checked rather than trusted.
 * @returns the questions and how to answer them, or undefined when there is nothing to ask.
 */
export function readQuestionForm(request: CreateElicitationRequest): QuestionForm | undefined {
  const properties = propertiesOf(request)
  if (properties === undefined) return undefined
  const candidates = properties.filter((property) => customAnswerTarget(property) === undefined)
  const companions = companionsOf(properties, new Set(candidates.map(({ key }) => key)))
  const asked = candidates.flatMap((property) => {
    const field = readField(property, companions.get(property.key))
    return field === undefined ? [] : [{ field, schema: property.schema }]
  })
  if (asked.length === 0) return undefined
  const message = textOf(request.message)
  const questions = asked.map(({ field, schema }, index) => {
    const { question, header } = wording(schema, message, asked.length === 1)
    return questionFor(field, schema, question ?? (index === 0 ? message : undefined) ?? field.key, header)
  })
  return { questions: withMessage(questions, message), fields: asked.map(({ field }) => field) }
}

function pickedOptions(field: FormField, answer: AskUserQuestionAnswerItem): FieldOption[] {
  return answer.selected.flatMap((label) => {
    const option = field.options.find((candidate) => candidate.label === label)
    return option === undefined ? [] : [option]
  })
}

function numberParts(field: FormField, custom: string): AnswerParts {
  const value = custom === '' ? Number.NaN : Number(custom)
  const fits = Number.isFinite(value) && (field.kind === 'number' || Number.isInteger(value))
  return fits ? { entries: [[field.key, value]], shown: [custom] } : NO_PARTS
}

/**
 * A typed answer goes into the question's own custom-answer field. A choice without one
 * takes only its options, so the typed text is dropped rather than sent as a value the form
 * does not allow.
 */
function choiceParts(field: FormField, picked: readonly FieldOption[], custom: string): AnswerParts {
  const { key, kind, companion } = field
  const typed = custom !== '' && companion !== undefined
  const values = (kind === 'multi' ? picked : picked.slice(0, 1)).flatMap(({ value }) =>
    typeof value === 'string' ? [value] : [],
  )
  const [first] = values
  const chosen: ContentEntry[] = first === undefined ? [] : [kind === 'multi' ? [key, values] : [key, first]]
  return {
    entries: [...chosen, ...(typed ? [[companion, custom] as const] : [])],
    shown: [...picked.slice(0, values.length).map(({ label }) => label), ...(typed ? [custom] : [])],
  }
}

function answerParts(field: FormField, answer: AskUserQuestionAnswerItem): AnswerParts {
  const custom = answer.custom?.trim() ?? ''
  const picked = pickedOptions(field, answer)
  switch (field.kind) {
    case 'boolean': {
      const [option] = picked
      return option === undefined ? NO_PARTS : { entries: [[field.key, option.value]], shown: [option.label] }
    }
    case 'number':
    case 'integer':
      return numberParts(field, custom)
    case 'text':
      return custom === '' ? NO_PARTS : { entries: [[field.key, custom]], shown: [custom] }
    default:
      return choiceParts(field, picked, custom)
  }
}

function answeredFields(
  form: QuestionForm,
  answers: readonly AskUserQuestionAnswerItem[],
): { field: FormField; parts: AnswerParts }[] {
  return answers.flatMap((answer) => {
    const field = form.fields.find(({ key }) => key === answer.id)
    return field === undefined ? [] : [{ field, parts: answerParts(field, answer) }]
  })
}

/**
 * Write the user's answers back as the form's content. Skipped questions are left out.
 * @param form - the form as read.
 * @param answers - the harness's answers, one per question.
 * @returns the content of an accepting response.
 */
export function formContent(
  form: QuestionForm,
  answers: readonly AskUserQuestionAnswerItem[],
): Record<string, ElicitationContentValue> {
  return Object.fromEntries(answeredFields(form, answers).flatMap(({ parts }) => parts.entries))
}

/**
 * Describe what was sent for the user's answers, for the transcript: the answer card leaves
 * no record of its own. A secret answer is named as given but not repeated.
 * @param form - the form as read.
 * @param answers - the harness's answers.
 * @returns one line per answered question, skipped ones left out.
 */
export function describeAnswers(form: QuestionForm, answers: readonly AskUserQuestionAnswerItem[]): string[] {
  return answeredFields(form, answers).flatMap(({ field, parts }) => {
    const question = form.questions.find(({ id }) => id === field.key)
    if (question === undefined || parts.shown.length === 0) return []
    const answer = field.secret === true ? SECRET_ANSWER : parts.shown.join(ANSWER_PART_SEPARATOR)
    return [`「${question.question}」：${answer}`]
  })
}
