/**
 * The 版本记录 page for v1.0.12, written alongside docs/release-notes/v1.0.12.md.
 * @module dsh-ccgui/client/release-notes/v1.0.12
 */

import type { ReleaseNote } from './types.ts'

export const V1_0_12: ReleaseNote = {
  version: '1.0.12',
  date: '2026-12-05',
  sections: [
    {
      heading: '✨ 新功能',
      items: [
        {
          title: 'CLI 会话里的 /compact 交给 CLI 自己压缩',
          text: '以前 CLI 会话里的 /compact 压的是 DSH 那份 CLI 不读的副本；现在由 CLI 压缩它自己的上下文，完成后显示一条命令结果（Claude Code 带压缩前后的 token 数和用时）。后面的文字原样交给 CLI，DSH 自己的会话照旧。压缩期间输入框上方的后台任务栏显示「压缩上下文」、已用时间和「停止」按钮，不再像卡住了。Claude Code 已用真实账号验证，Codex 尚未验证。',
        },
        {
          title: '不会误发给模型',
          text: '会话正在运行、CLI 还没启动、CLI 没有提供 /compact 时分别提示，不把这行字当普通消息发出去。压缩期间发的消息等压缩完再发。',
        },
      ],
    },
    {
      heading: '🐛 修复',
      items: [
        {
          title: 'CLI 的提问工具弹出 DSH 的提问卡片',
          text: 'Codex CLI 用提问工具问你时，以前只输出文字，会话一直显示运行中，插话也送不到；现在弹出 DSH 的提问卡片，选完答案直接交给 Codex，它在同一轮里接着做。对话里留一行「已回答」记录，密码、密钥类回答只记作「已填写」。',
        },
        {
          title: '只在有人能回答时声明',
          text: '插件只在 DSH 有提问服务、会话不是被委派的子智能体时，才向 CLI 声明能接表单提问。Claude Code 的 AskUserQuestion 也弹这张卡片；MCP 表单和拒答后换模型重试也会走它，这两种尚未用真实账号验证。',
        },
      ],
    },
    {
      heading: '📄 文档',
      items: [
        { text: 'README 的 CLI 状态表加了「CLI 提问」一行，「审批与停止」一节说明提问卡片怎么用。' },
        { text: 'README 新增「压缩上下文」一节，状态表加了「压缩上下文」一行。' },
      ],
    },
    {
      heading: '🔧 维护',
      items: [
        {
          text: '代表 CLI 问用户的代码拆到 src/user-prompts.ts；新增 peer 依赖 @deepseek-ai/dsh-user-questions。启动 CLI 的代码拆到 src/session/cli-startup.ts。版本号升到 1.0.12。',
        },
      ],
    },
  ],
}
