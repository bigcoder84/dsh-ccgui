/**
 * Asking the harness's user on a CLI's behalf: its permission requests go to the approval
 * service, its questions to the user-questions service. Both belong to other plugins and can
 * come and go while this one runs, so each is looked up when it is needed.
 * @module dsh-ccgui/user-prompts
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ApprovalOutcome, ApprovalService } from '@deepseek-ai/dsh-user-approval'
import type {
  AskUserQuestionAnswerItem,
  AskUserQuestionItem,
  UserQuestionService,
} from '@deepseek-ai/dsh-user-questions'
import { CLI_TOOL_NAME } from './constants.ts'
import type { PermissionAsk } from './session/drive-tool.ts'
import { CliAskPolicy } from './session/approval-policy.ts'

/** How a session started by delegation to a subagent is marked in its header. */
const SUBAGENT_ORIGIN = 'subagent'

/** Where the harness's services and agents are found. */
export interface PromptServices {
  readonly approval: () => ApprovalService | undefined
  readonly userQuestions: () => UserQuestionService | undefined
  readonly getAgent: (sessionId: string) => Agent | undefined
  readonly warn: (message: string) => void
}

/** Puts a CLI's permission requests and questions to the harness's user. */
export class CliUserPrompts {
  private readonly askPolicy: CliAskPolicy

  constructor(private readonly services: PromptServices) {
    this.askPolicy = new CliAskPolicy(services.warn)
  }

  /**
   * Answer one CLI permission request. The CLI decided to ask; the harness's own access
   * mode must not answer it on the user's behalf, so a "never ask" stance is lifted while
   * the question is open (see session/approval-policy.ts).
   * @param agent - the agent the CLI asks on behalf of.
   * @param ask - the request, with the call it is about.
   * @param signal - withdraws the request.
   * @returns the outcome; `unavailable` without an approval service.
   */
  approve(agent: Agent, { reason, callId }: PermissionAsk, signal: AbortSignal): Promise<ApprovalOutcome> {
    const approval = this.services.approval()
    if (approval === undefined) return Promise.resolve('unavailable')
    return this.askPolicy.asking(approval, agent, () =>
      approval.request({
        agent,
        toolName: CLI_TOOL_NAME,
        reason,
        signal,
        ...(callId === undefined ? {} : { callId: callId as ToolRunContext['callId'] }),
      }),
    )
  }

  /**
   * Whether a CLI working for this session can put questions to the user. A CLI told it may
   * ask goes on to rely on it: Claude Code then offers its question tool instead of asking in
   * plain text, so it is told only when there is a service to ask through and an agent the
   * harness takes questions from: the harness refuses them from a subagent's session. That is
   * read from the session itself, as the harness reads it; not every harness release has a
   * registry that can list its root agents.
   * @param sessionId - the harness session.
   * @returns whether to offer the CLI questions.
   */
  canAsk(sessionId: string): boolean {
    const agent = this.services.getAgent(sessionId)
    return (
      this.services.userQuestions() !== undefined &&
      agent !== undefined &&
      agent.session.header.origin !== SUBAGENT_ORIGIN
    )
  }

  /**
   * Put a CLI's questions to the user of one harness session, as the harness's own question card.
   * @param sessionId - the harness session the CLI works for.
   * @param questions - what to ask.
   * @param signal - withdraws the questions.
   * @returns one answer per question.
   * @throws when the harness has no user-questions service or no live agent for the session.
   */
  async question(
    sessionId: string,
    questions: readonly AskUserQuestionItem[],
    signal: AbortSignal,
  ): Promise<readonly AskUserQuestionAnswerItem[]> {
    const userQuestions = this.services.userQuestions()
    if (userQuestions === undefined) throw new Error('user-questions service is not available')
    const agent = this.services.getAgent(sessionId)
    if (agent === undefined) throw new Error(`no live agent for session ${sessionId}`)
    const { answers } = await userQuestions.ask({ questions: [...questions], agent, signal })
    return answers
  }
}
