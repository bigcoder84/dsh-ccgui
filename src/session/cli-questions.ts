/**
 * Questions a CLI puts to the user within a turn, as ACP form elicitations: Codex's question
 * tools and Claude Code's AskUserQuestion. The harness shows them as its own question card.
 * Codex's asynchronous question does not even wait for the answer: the model sleeps and polls
 * until codex-acp steers the reply in, so a question nobody can see stalls the turn for good.
 * @module dsh-ccgui/session/cli-questions
 */

import type { CreateElicitationRequest, CreateElicitationResponse } from '@agentclientprotocol/sdk'
import type { AskUserQuestionAnswerItem, AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import { abortable } from '../abortable.ts'
import { describeAnswers, formContent, readQuestionForm } from '../elicitation.ts'

const CANCEL: CreateElicitationResponse = { action: 'cancel' }
/** Opens and closes this plugin's transcript line for the answers, and joins them. */
const ANSWER_NOTICE_OPEN = '\n\n（已回答'
const ANSWER_NOTICE_CLOSE = '）\n\n'
const ANSWER_SEPARATOR = '；'

/**
 * Asks the harness's user and waits for the answer.
 * @param questions - what to ask.
 * @param signal - withdraws the question.
 * @returns one answer per question.
 */
export type AskQuestions = (
  questions: readonly AskUserQuestionItem[],
  signal: AbortSignal,
) => Promise<readonly AskUserQuestionAnswerItem[]>

/** What relaying a question needs from its session. */
export interface QuestionTargets {
  readonly ask: AskQuestions
  /** Whether a harness turn is reading the CLI; outside one there is nobody to show a question to. */
  readonly reading: () => boolean
  /** Aborted when the CLI turn ends, which withdraws a question still open. */
  readonly turnSignal: () => AbortSignal
  /** Writes a line of this plugin's own into the turn's text. */
  readonly notice: (text: string) => void
  readonly onError?: ((error: unknown) => void) | undefined
}

function answerNotice(lines: readonly string[]): string {
  return `${ANSWER_NOTICE_OPEN}${lines.join(ANSWER_SEPARATOR)}${ANSWER_NOTICE_CLOSE}`
}

/**
 * Put one CLI question to the user. A question the harness cannot show, or one asked
 * outside a turn, is cancelled at once rather than left for nobody to answer.
 * @param targets - the session's side.
 * @param request - the CLI's request.
 * @param signal - the CLI withdrawing the request.
 * @returns the response for the CLI.
 */
export async function relayQuestion(
  targets: QuestionTargets,
  request: CreateElicitationRequest,
  signal: AbortSignal,
): Promise<CreateElicitationResponse> {
  if (!targets.reading()) return CANCEL
  const form = readQuestionForm(request)
  if (form === undefined) return CANCEL
  const lifetime = AbortSignal.any([signal, targets.turnSignal()])
  try {
    // The harness checks the signal once and then waits on its answerers, so the CLI is told
    // at once rather than whenever an answerer that ignores the abort gets round to settling.
    const answers = await abortable(targets.ask(form.questions, lifetime), lifetime)
    const lines = describeAnswers(form, answers)
    if (lines.length > 0) targets.notice(answerNotice(lines))
    return { action: 'accept', content: formContent(form, answers) }
  } catch (error: unknown) {
    // A withdrawn question is no failure: the turn ended, or the CLI stopped waiting.
    if (!lifetime.aborted) targets.onError?.(error)
    return CANCEL
  }
}
