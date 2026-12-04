/**
 * The 版本记录 page for v1.0.0, from before the release notes files.
 * @module dsh-ccgui/client/release-notes/v1.0.0
 */

import type { ReleaseNote } from './types.ts'

export const V1_0_0: ReleaseNote = {
  version: '1.0.0',
  date: '2026-11-08',
  sections: [
    {
      heading: '✨ 新功能',
      items: [
        {
          title: '接入 Agent CLI',
          text: 'Claude Code、Codex CLI、PI CLI、OMP CLI、OpenCode、CodeBuddy CLI 经 ACP 注册成 DSH 的模型提供方，工具调用、审批和改动都走 DSH 原生界面。',
        },
        {
          title: 'CLI 与模型菜单',
          text: '输入框旁切换 CLI；模型菜单列出 CLI 真实可用的模型，会话中途换模型下一条消息生效。',
        },
        {
          title: '变更面板',
          text: '右侧栏把改动分成已暂存、未暂存、未跟踪，可以暂存、撤销、提交、推拉、切换分支，点开文件看行内 diff。',
        },
        {
          title: '启动脚本与终端',
          text: '会话标题栏保存常用命令，一键在终端标签里运行；标题栏的终端按钮开关右侧栏终端。',
        },
        {
          title: '文件和会话状态',
          text: '工作区文件右键「添加到对话」插入 `@路径`；会话列表显示所用 CLI 的图标和运行中的蓝点。',
        },
        {
          title: 'CC GUI 设置',
          text: 'CLI 菜单的顺序和开关、界面交互开关、更多功能预告都集中在一个设置页里。',
        },
      ],
    },
  ],
}
