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
      items: [{ text: 'README 的 CLI 状态表加了「CLI 提问」一行，「审批与停止」一节说明提问卡片怎么用。' }],
    },
    {
      heading: '🔧 维护',
      items: [
        {
          text: '代表 CLI 问用户的代码拆到 src/user-prompts.ts；新增 peer 依赖 @deepseek-ai/dsh-user-questions。版本号升到 1.0.12。',
        },
      ],
    },
  ],
}
