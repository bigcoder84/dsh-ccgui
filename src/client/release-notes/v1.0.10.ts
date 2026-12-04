/**
 * The 版本记录 page for v1.0.10, written alongside docs/release-notes/v1.0.10.md.
 * @module dsh-ccgui/client/release-notes/v1.0.10
 */

import type { ReleaseNote } from './types.ts'

export const V1_0_10: ReleaseNote = {
  version: '1.0.10',
  date: '2026-12-04',
  sections: [
    {
      heading: '✨ 新功能',
      items: [
        {
          title: '模型弹窗只提示，不在弹窗里更新',
          text: '有新版本时，弹窗底部说明版本号，并提示到「设置 › CC GUI 设置 › 插件更新」更新，「稍后」跳过这个版本；在设置页更新后需要重启时，弹窗会提示。',
        },
      ],
    },
    {
      heading: '🐛 问题修复',
      items: [
        {
          text: '从 Git 链接更新插件不再因为 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED` 失败：待批准的只有本插件自己的构建脚本时，自动批准后再装一次。',
        },
      ],
    },
    {
      heading: '📄 文档',
      items: [{ text: 'README 更新模型弹窗的提示方式和构建脚本的批准。' }],
    },
    {
      heading: '🔧 维护',
      items: [{ text: '版本号升到 1.0.10。' }],
    },
  ],
}
