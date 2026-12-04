/**
 * The 版本记录 page for v1.0.2, written alongside docs/release-notes/v1.0.2.md.
 * @module dsh-ccgui/client/release-notes/v1.0.2
 */

import type { ReleaseNote } from './types.ts'

export const V1_0_2: ReleaseNote = {
  version: '1.0.2',
  date: '2026-11-08',
  sections: [
    {
      heading: '✨ 新功能',
      items: [
        {
          title: '设置页版本记录',
          text: 'CC GUI 设置新增「版本记录」页签：一个版本一页，用左右箭头或圆点翻看每个版本的更新说明，当前运行的版本会标出来。',
        },
        {
          title: '打包 Kimi CLI',
          text: 'Kimi Code 自带 `acp` 子命令，用固定版本 `npx -y @moonshot-ai/kimi-code@2.5.2 acp` 启动，不需要适配器；真实账号已验证。',
        },
        {
          title: '模型座位接管每个会话',
          text: 'CLI 会话列 CLI 自己的模型，其他会话只列 DSH 自己运行的提供方，旁边是推理等级菜单；同名的模型用说明或 id 区分。',
        },
        {
          title: 'CLI 会话上报 token 用量',
          text: '把 ACP 每次响应里的 usage 映射成 DSH 的 TokenUsage，CLI 会话也能显示速度和缓存命中。',
        },
        {
          title: '设置页提示新版本',
          text: '有更新的 Release 时，版本胶囊变成指向该 Release 说明的链接。',
        },
        {
          title: '切换器里 harness 只列一条',
          text: '所有非 CLI 提供方合并成一条「DeepSeek」，不再逐个列出。',
        },
      ],
    },
    {
      heading: '🐛 问题修复',
      items: [
        {
          title: 'Windows 上 `.cmd` 启动器起不来',
          text: '读出 shim 里的脚本和解释器直接运行；解释器不一定是 node，会沿 `PATH` 最多追 4 层。',
        },
        {
          title: 'macOS / Linux 从 Dock 启动时找不到 node',
          text: '启动时向登录 shell 读一次 `PATH`，读到之前补上常见安装目录，`npx` 系 CLI 不再以退出码 127 失败。',
        },
        {
          title: 'npx 缓存不完整时给出正确提示',
          text: '认出 `_npx` 缓存目录并提示删除后重试，而不是让用户重装。',
        },
      ],
    },
    {
      heading: '🔧 重构',
      items: [
        { text: '模型菜单拆出 `menu-models.ts` 和 `effort-menu.tsx`，渲染行为不变。' },
        { text: '切换器的内置项判断改为 `isBuiltInChoice`，设置页锁定与偏好清理共用同一套规则。' },
      ],
    },
    {
      heading: '📄 文档',
      items: [
        { text: '发版约定写进 AGENTS.md 与 README。' },
        { text: 'README 补充 Kimi CLI 的 Node.js 22.19 要求与登录步骤。' },
      ],
    },
  ],
}
