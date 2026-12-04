/**
 * The 版本记录 page for v1.0.7, written alongside docs/release-notes/v1.0.7.md.
 * @module dsh-ccgui/client/release-notes/v1.0.7
 */

import type { ReleaseNote } from './types.ts'

export const V1_0_7: ReleaseNote = {
  version: '1.0.7',
  date: '2026-12-04',
  sections: [
    {
      heading: '✨ 新功能',
      items: [
        {
          title: '一个模型选择器',
          text: '输入框里一个按钮打开选择器，CLI 和 DSH 自己的提供方共用：提供方页签、可搜索的模型列表、推理等级和快速模式、CLI 模式或团队协作一行，取代原来的 CLI 切换器和模型菜单。每个提供方记住上次用的模型和等级，其他插件加进模型菜单的行也在里面显示。',
        },
        {
          title: 'Codex 快速模式',
          text: '读出 codex-acp 报的 `fast-mode`，在选择器里显示为闪电开关；探测时记下每个模型有没有快速档。codex-acp 升到 2.12.1，能列出 6.2 等较新的 Codex 模型。',
        },
        {
          title: '关掉的 CLI 不再注册',
          text: '「CLI 列表」的开关保存在 `ccgui/cli-switches.json`，关掉的 CLI 在 DSH 任何地方都不出现，切换即时生效，不用重启；正在运行的会话会被停止。',
        },
        {
          title: '上下文和 token 用量',
          text: '输入框下方显示 CLI 会话的上下文圆环，以及累计 token 和缓存命中率，点开看明细；CLI 进程停止后保留上一次的读数，不计入 DSH 自己的 token 统计。',
        },
        {
          title: '插话进入正在运行的回合',
          text: '声明了 `_session/steering` 的 CLI（Claude、Codex）在当前回合里收到插话，不再等回合结束；CLI 拒绝时改作下一条发出。',
        },
        {
          title: 'AI 生成提交信息',
          text: '变更面板的「AI 生成」用 DSH 模型根据选中文件的 diff 写提交信息，可以停止；新增「提交信息」页签选择模型和提示词，变更面板换成 DSH 工作区的样式。',
        },
        {
          title: '额度圆环',
          text: '原来单独的额度插件并进来，侧边栏显示 Claude / Codex 额度圆环和详情卡片，设置在「额度圆环」页签。',
        },
        {
          title: '后台任务',
          text: 'Claude Code 后台命令完成后自己发起的回合会正常显示、能审批；输入框上方的任务栏列出运行中的任务，可以停止。「界面交互」新开关（默认开）让 Codex 在后台命令结束后接着干，连续最多三轮。',
        },
        {
          title: '子代理折叠成一张卡片',
          text: 'Claude 和 Codex 的子代理各成一张卡片，附上它走过的步骤和报告；任务栏列出运行中的子代理和当前步骤。',
        },
        {
          title: '从 Git 更新插件',
          text: '新增「插件更新」页签，只在本地目录或 Git 链接安装时出现：本地 clone 检查上游的新提交，一键快进、按需重装依赖并构建；Git 链接安装的在远端版本号更高时交给 DSH 的插件管理安装。',
        },
      ],
    },
    {
      heading: '🐛 问题修复',
      items: [
        { text: 'CLI 模式菜单出错时显示接口给的原因，不再只显示 HTTP 400。' },
        { text: '同时启用独立的额度插件时，两边的圆环不再互换位置，悬停卡片不再闪烁。' },
        { text: 'ChatGPT 订阅等非 CLI 提供方的会话，按钮和会话列表上不再缺标记。' },
        { text: '用 GitHub 链接安装时，源码包没有 `.git` 也能装上，并自动构建 `lib/`。' },
      ],
    },
    {
      heading: '📄 文档',
      items: [{ text: 'README 补充以上各项功能的说明。' }],
    },
    {
      heading: '🔧 维护',
      items: [
        {
          text: 'codex-acp 从 2.5.0 升到 2.12.1；CLI 模式和快速模式共用一套选择逻辑，`CliSettings`、`CliInbox` 从会话里拆出。版本号升到 1.0.7。',
        },
      ],
    },
  ],
}
