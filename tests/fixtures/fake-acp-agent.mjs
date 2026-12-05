#!/usr/bin/env node
// A scripted ACP agent speaking JSON-RPC over stdio, written from the public ACP
// spec. The prompt text selects a scenario:
//   WRITE <file>   ask permission, then create the file
//   AUTO <file>    create the file without asking
//   READ           run a read tool that reports no permission request
//   HANG           run until session/cancel
//   BACKGROUND <ms>  start a background task, end the turn, and after <ms> finish the task
//   BACKGROUND_QUIET <ms>  like codex-acp: start a background command tied to its tool call,
//                  end the turn, and after <ms> report its output, its end and its exit code,
//                  without a turn of its own
//                  and run a follow-up turn of its own, as the Claude adapter does. Task
//                  updates go out only to a client that asked for `asyncTasks`.
//   SUBAGENT <ms>  run a subagent that makes two commands, <ms> apart, then reports. To a
//                  client that asked for `nativeSubagentSessions` it is a session of its own,
//                  as claude-agent-acp and codex-acp report one; otherwise its calls come in
//                  the parent's session naming its pending call as their parent
//   ASK            put a question to the user as a form elicitation, shaped as codex-acp shapes
//                  `request_user_input_async` for an AIR client, and report the answer. To a
//                  client that did not declare form elicitation it can only go on without one,
//                  as codex-acp does
//   CRASH          exit with code 3
//   WHICH MODEL    report the selected model
//   WHICH SPEED    report whether fast mode is on, as the turn would run
//   anything else  echo the prompt
// Every turn reports the same token usage, as real CLIs do; the plugin does not forward it.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const capabilities = {
  loadSession: true,
  sessionCapabilities: { resume: {}, delete: {}, close: {} },
}
const sessions = new Map()
let currentModel = 'fake-small'
let currentMode = 'default'
// Like codex-acp: the option exists only while the model has a fast tier, and a turn on a
// model without one runs at normal speed whatever was picked.
const FAST_MODELS = new Set(['fake-small'])
let fastMode = 'off'
const TURN_USAGE = { totalTokens: 1200, inputTokens: 150, outputTokens: 50, cachedReadTokens: 1000 }
const configOptions = () => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: currentModel,
    options: [
      { value: 'fake-small', name: 'Fake Small' },
      { value: 'fake-large', name: 'Fake Large' },
    ],
  },
  {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: currentMode,
    options: [
      { value: 'default', name: 'Default' },
      { value: 'plan', name: 'Plan' },
    ],
  },
  ...(FAST_MODELS.has(currentModel)
    ? [
        {
          id: 'fast-mode',
          name: 'Fast mode',
          description: '1.5x speed, increased usage',
          category: 'speed',
          type: 'select',
          currentValue: fastMode,
          options: [
            { value: 'off', name: 'Off' },
            { value: 'on', name: 'On' },
          ],
        },
      ]
    : []),
]
const waiting = new Map()
let nextRequestId = 1000
let nextToolId = 1
let cancelTurn
let asyncTasks = false
let nativeSubagents = false
let formElicitation = false
let nextTaskId = 1
/** Running background tasks and follow-up turns, by task id, with how to stop each. */
const tasks = new Map()

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
const respond = (id, result) => send({ id, result })
const update = (sessionId, body) => send({ method: 'session/update', params: { sessionId, update: body } })
const say = (sessionId, text) =>
  update(sessionId, {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text },
  })

function request(method, params) {
  const id = nextRequestId++
  send({ id, method, params })
  return new Promise((resolve) => waiting.set(id, resolve))
}

async function writeWithPermission(sessionId, file) {
  const toolCallId = `tool-${nextToolId++}`
  const path = join(sessions.get(sessionId).cwd, file)
  update(sessionId, {
    sessionUpdate: 'tool_call',
    toolCallId,
    title: 'write',
    kind: 'edit',
    status: 'pending',
    rawInput: {},
  })
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId,
    status: 'in_progress',
    rawInput: { path, content: 'hi\n' },
    locations: [{ path }],
  })
  const { outcome } = await request('session/request_permission', {
    sessionId,
    toolCall: {
      toolCallId,
      title: path,
      kind: 'edit',
      status: 'pending',
      content: [{ type: 'diff', path, oldText: null, newText: 'hi\n' }],
    },
    options: [
      { optionId: 'once', name: 'Allow once', kind: 'allow_once' },
      { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
    ],
  })
  if (outcome.outcome === 'cancelled') return 'cancelled'
  if (outcome.optionId !== 'once') {
    update(sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId,
      status: 'failed',
      rawOutput: 'rejected by user',
    })
    say(sessionId, 'The write was rejected.')
    return 'end_turn'
  }
  writeFileSync(path, 'hi\n')
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId,
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: `Created ${file}` } }],
  })
  say(sessionId, 'done')
  return 'end_turn'
}

function writeWithoutAsking(sessionId, file) {
  const toolCallId = `tool-${nextToolId++}`
  const path = join(sessions.get(sessionId).cwd, file)
  update(sessionId, {
    sessionUpdate: 'tool_call',
    toolCallId,
    title: 'write',
    kind: 'edit',
    status: 'in_progress',
    rawInput: { path },
  })
  writeFileSync(path, 'hi\n')
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId,
    status: 'completed',
    rawOutput: { output: `Created ${file}` },
  })
  say(sessionId, 'done')
  return 'end_turn'
}

function readTool(sessionId) {
  const toolCallId = `tool-${nextToolId++}`
  update(sessionId, {
    sessionUpdate: 'tool_call',
    toolCallId,
    title: 'cat a.txt',
    kind: 'execute',
    status: 'in_progress',
    rawInput: { command: 'cat a.txt' },
  })
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId,
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: 'contents' } }],
  })
  // Deliberately no text afterwards: the final harness step then has no blocks.
  return 'end_turn'
}

function hang(sessionId) {
  say(sessionId, 'working')
  return new Promise((resolve) => {
    cancelTurn = () => resolve('cancelled')
  })
}

function taskUpdate(sessionId, body) {
  if (asyncTasks) update(sessionId, body)
}

function endTask(sessionId, taskId, state) {
  if (!tasks.delete(taskId)) return false
  taskUpdate(sessionId, { sessionUpdate: 'async_task_state_update', asyncTaskId: taskId, state })
  return true
}

/** The turn the CLI starts by itself once its background task is done. */
function followUp(sessionId, name) {
  const turnId = `autonomous-turn-${nextTaskId++}`
  const description = `Background command "${name}" completed (exit code 0)`
  taskUpdate(sessionId, {
    sessionUpdate: 'async_task_spawned',
    asyncTaskId: turnId,
    name: 'Claude is working',
    taskType: 'turn',
    description,
    canStop: true,
  })
  const timer = setTimeout(() => {
    say(sessionId, `${name} finished, publishing`)
    endTask(sessionId, turnId, 'completed')
  }, 30)
  tasks.set(turnId, () => clearTimeout(timer))
}

function background(sessionId, delay) {
  const taskId = `bg-${nextTaskId++}`
  const name = 'fake build'
  update(sessionId, {
    sessionUpdate: 'tool_call',
    toolCallId: `tool-${nextToolId++}`,
    title: 'npm run build',
    kind: 'execute',
    status: 'completed',
    rawInput: { command: 'npm run build', run_in_background: true },
  })
  taskUpdate(sessionId, {
    sessionUpdate: 'async_task_spawned',
    asyncTaskId: taskId,
    name,
    taskType: 'shell',
    canStop: true,
  })
  const timer = setTimeout(() => {
    if (endTask(sessionId, taskId, 'completed')) followUp(sessionId, name)
  }, delay)
  tasks.set(taskId, () => clearTimeout(timer))
  say(sessionId, 'started in background')
  return 'end_turn'
}

/** A background command that ends without the CLI going back to work, as Codex does. */
function quietBackground(sessionId, delay) {
  const taskId = `bg-${nextTaskId++}`
  const toolCallId = `exec-${nextToolId++}`
  update(sessionId, {
    sessionUpdate: 'tool_call',
    toolCallId,
    title: 'npm run build',
    kind: 'execute',
    status: 'in_progress',
    rawInput: { command: 'npm run build' },
  })
  taskUpdate(sessionId, {
    sessionUpdate: 'async_task_spawned',
    asyncTaskId: taskId,
    name: 'npm run build',
    taskType: 'shell',
    canStop: true,
    toolCallId,
  })
  const timer = setTimeout(() => {
    update(sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId,
      _meta: { terminal_output_delta: { data: 'BUILD_OK\n', terminal_id: toolCallId } },
    })
    endTask(sessionId, taskId, 'completed')
    update(sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId,
      status: 'completed',
      _meta: { terminal_exit: { exit_code: 0, signal: null, terminal_id: toolCallId } },
    })
  }, delay)
  tasks.set(taskId, () => clearTimeout(timer))
  say(sessionId, 'started in background')
  return 'end_turn'
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** One command of a subagent, finishing <ms> after it starts. */
async function subagentStep(sessionId, parentToolUseId, command, ms) {
  const toolCallId = `tool-${nextToolId++}`
  update(sessionId, {
    ...(parentToolUseId === undefined ? {} : { _meta: { claudeCode: { toolName: 'Bash', parentToolUseId } } }),
    sessionUpdate: 'tool_call',
    toolCallId,
    title: command,
    kind: 'execute',
    status: 'pending',
    rawInput: { command },
  })
  await sleep(ms)
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId,
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: `${command} ok` } }],
  })
}

/** The form both adapters use for a client that asks: the subagent is a session of its own. */
async function nativeSubagent(sessionId, ms) {
  const childId = `${sessionId}-sub-${nextToolId++}`
  update(sessionId, {
    sessionUpdate: 'subagent_spawned',
    subagentSessionId: childId,
    name: 'Run checks',
    task: 'run the checks',
    capabilities: {},
  })
  await subagentStep(childId, undefined, 'npm test', ms)
  await subagentStep(childId, undefined, 'npm run lint', ms)
  say(childId, 'fake checks all pass')
  update(sessionId, { sessionUpdate: 'subagent_state_update', subagentSessionId: childId, state: 'completed' })
  say(sessionId, 'subagent says all checks pass')
  return 'end_turn'
}

async function subagent(sessionId, ms) {
  if (nativeSubagents) return nativeSubagent(sessionId, ms)
  const agentId = `tool-${nextToolId++}`
  update(sessionId, {
    _meta: { claudeCode: { toolName: 'Agent' }, jetbrains: { air: { version: 1, subagent: true } } },
    sessionUpdate: 'tool_call',
    toolCallId: agentId,
    title: 'Task',
    kind: 'think',
    status: 'pending',
  })
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId: agentId,
    title: 'Run checks',
    rawInput: { description: 'Run checks', subagent_type: 'general-purpose', prompt: 'run the checks' },
  })
  await subagentStep(sessionId, agentId, 'npm test', ms)
  await subagentStep(sessionId, agentId, 'npm run lint', ms)
  const handbackId = `tool-${nextToolId++}`
  update(sessionId, {
    _meta: { claudeCode: { toolName: 'SubagentHandback', parentToolUseId: agentId } },
    sessionUpdate: 'tool_call',
    toolCallId: handbackId,
    title: 'SubagentHandback',
    kind: 'other',
    status: 'pending',
    rawInput: { message: 'fake checks all pass' },
  })
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: handbackId, status: 'completed' })
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId: agentId,
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: 'The report was delivered to you.' } }],
  })
  say(sessionId, 'subagent says all checks pass')
  return 'end_turn'
}

/** The form codex-acp 2.12.1 sends an AIR client for `request_user_input_async`, as captured from it. */
const QUESTION_FORM = {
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
}

async function ask(sessionId) {
  say(sessionId, '选 A 还是 B？')
  if (!formElicitation) {
    say(sessionId, 'answer: none')
    return 'end_turn'
  }
  const answer = await request('elicitation/create', {
    sessionId,
    mode: 'form',
    message: 'Codex keeps working while you answer. Your answer continues the conversation.',
    requestedSchema: QUESTION_FORM,
  })
  say(sessionId, `answer: ${answer.action === 'accept' ? JSON.stringify(answer.content) : answer.action}`)
  return 'end_turn'
}

function stopTask(id, { sessionId, asyncTaskId }) {
  const stop = tasks.get(asyncTaskId)
  stop?.()
  respond(id, { stopped: endTask(sessionId, asyncTaskId, 'stopped') })
}

// What CodeBuddy actually returns for an exhausted free-model quota: a stringified
// JSON-RPC error on `codebuddy.ai/errorMessage`, plus ids that are not a reason.
const QUOTA_MESSAGE =
  '当前您在Hy4模型的免费使用量已超出频率限制，可在2026-11-12 12:21:09重置后使用。您可消耗积分继续使用该模型或切换至其他模型。'

function runPrompt(sessionId, text) {
  if (text.trim() === 'WHICH SPEED') {
    say(sessionId, `fast=${FAST_MODELS.has(currentModel) ? fastMode : 'off'}`)
    return 'end_turn'
  }
  if (text.trim() === 'WHICH MODEL') {
    say(sessionId, `model=${currentModel}`)
    return 'end_turn'
  }
  if (text.trim().startsWith('REFUSE')) {
    // Real CLIs refuse without streaming a word. Three shapes: the reason on stderr,
    // the reason attached as a stringified request error, and a telemetry dump with
    // no reason at all (which must fall back to the plain failure, not to the dump).
    if (text.includes('NOISE')) {
      process.stderr.write(
        `${JSON.stringify({ traceparent: '00-78d02baf', 'codebuddy.ai/outcome': 'FAILED_MODEL_REQUEST' })}\n`,
      )
    } else if (!text.includes('META')) {
      process.stderr.write('codebuddy: quota exceeded for hy4-free\n')
    }
    return 'refusal'
  }
  if (text.trim() === 'WHICH MODE') {
    say(sessionId, `mode=${currentMode}`)
    return 'end_turn'
  }
  const [command, argument] = text.trim().split(/\s+/)
  switch (command) {
    case 'WRITE':
      return writeWithPermission(sessionId, argument)
    case 'AUTO':
      return writeWithoutAsking(sessionId, argument)
    case 'READ':
      return readTool(sessionId)
    case 'HANG':
      return hang(sessionId)
    case 'BACKGROUND_QUIET':
      return quietBackground(sessionId, Number(argument ?? 50))
    case 'BACKGROUND':
      return background(sessionId, Number(argument ?? 50))
    case 'SUBAGENT':
      return subagent(sessionId, Number(argument ?? 50))
    case 'ASK':
      return ask(sessionId)
    case 'CRASH':
      return process.exit(3)
    default:
      update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } })
      say(sessionId, `echo: ${text}`)
      return 'end_turn'
  }
}

async function handleRequest({ id, method, params }) {
  switch (method) {
    case 'initialize':
      asyncTasks = params.clientCapabilities?._meta?.jetbrains?.air?.capabilities?.includes('asyncTasks') === true
      nativeSubagents =
        params.clientCapabilities?._meta?.jetbrains?.air?.capabilities?.includes('nativeSubagentSessions') === true
      formElicitation = params.clientCapabilities?.elicitation?.form != null
      return respond(id, { protocolVersion: 1, agentCapabilities: capabilities, authMethods: [] })
    case 'session/new': {
      const sessionId = `fake-${sessions.size + 1}`
      sessions.set(sessionId, { cwd: params.cwd })
      return respond(id, { sessionId, configOptions: configOptions() })
    }
    case 'session/resume':
    case 'session/load':
      sessions.set(params.sessionId, { cwd: params.cwd })
      return respond(id, { configOptions: configOptions() })
    case 'session/set_config_option':
      if (params.configId === 'model') currentModel = params.value
      if (params.configId === 'mode') currentMode = params.value
      if (params.configId === 'fast-mode') fastMode = params.value
      return respond(id, { configOptions: configOptions() })
    case '_session/async_task/stop':
      return stopTask(id, params)
    case 'session/delete':
    case 'session/close':
      sessions.delete(params.sessionId)
      return respond(id, {})
    case 'session/prompt': {
      const text = params.prompt.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(' ')
      const stopReason = await runPrompt(params.sessionId, text)
      const meta = text.includes('NOISE')
        ? {
            _meta: {
              traceparent: '00-78d02baf9da0044cd66da266d8900326-6c51ee98c30947fc-01',
              baggage: 'codebuddy.session_id=01a1ca7f-8949-71d1-ba52-df0cdb8298f3',
              'codebuddy.ai/traceparent': '00-78d02baf9da0044cd66da266d8900326',
              'codebuddy.ai/outcome': 'FAILED_MODEL_REQUEST',
            },
          }
        : text.includes('META')
          ? {
              _meta: {
                'codebuddy.ai/requestId': '01a1ca7f8cf27b6281cea546289f2394',
                'codebuddy.ai/traceId': '1d22272f7805058ce6335d06cdd862a7',
                'codebuddy.ai/finishReason': 'error',
                'codebuddy.ai/errorMessage': JSON.stringify({
                  code: -32003,
                  message: 'Quota exceeded: Request failed with status code 429',
                  data: { statusCode: 429, code: 6004, category: 'quota', details: QUOTA_MESSAGE },
                }),
              },
            }
          : {}
      return respond(id, { stopReason, usage: TURN_USAGE, ...meta })
    }
    default:
      return send({ id, error: { code: -32601, message: `unknown method ${method}` } })
  }
}

createInterface({ input: process.stdin })
  .on('line', (line) => {
    const message = JSON.parse(line)
    if (message.method === 'session/cancel') {
      cancelTurn?.()
      return
    }
    if (message.method === undefined) {
      waiting.get(message.id)?.(message.result)
      waiting.delete(message.id)
      return
    }
    void handleRequest(message)
  })
  .on('close', () => process.exit(0))
