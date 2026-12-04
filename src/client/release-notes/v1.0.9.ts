/**
 * The 版本记录 page for v1.0.9, written alongside docs/release-notes/v1.0.9.md.
 * @module dsh-ccgui/client/release-notes/v1.0.9
 */

import type { ReleaseNote } from './types.ts'

export const V1_0_9: ReleaseNote = {
  version: '1.0.9',
  date: '2026-12-04',
  sections: [
    {
      heading: '✨ 新功能',
      items: [
        {
          title: '插件更新页签和模型弹窗共用检查结果',
          text: '打开「插件更新」页签直接显示上一次的检查结果（2 小时内有效），不再每次请求远端，点「检查更新」才重新检查；这里查到的新版本和更新结果会同步到模型弹窗的提示。',
        },
      ],
    },
    {
      heading: '🗑️ 移除',
      items: [{ text: '去掉「更多功能」页签，它只列了还没开放的功能。' }],
    },
    {
      heading: '📄 文档',
      items: [{ text: 'README 补充模型弹窗的更新提示、`github:` 简写安装和页签读已有检查结果的说明。' }],
    },
    {
      heading: '🔧 维护',
      items: [{ text: '版本号升到 1.0.9。' }],
    },
  ],
}
