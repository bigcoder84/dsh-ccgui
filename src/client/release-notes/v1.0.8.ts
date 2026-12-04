/**
 * The 版本记录 page for v1.0.8, written alongside docs/release-notes/v1.0.8.md.
 * @module dsh-ccgui/client/release-notes/v1.0.8
 */

import type { ReleaseNote } from './types.ts'

export const V1_0_8: ReleaseNote = {
  version: '1.0.8',
  date: '2026-12-04',
  sections: [
    {
      heading: '✨ 新功能',
      items: [
        {
          title: '模型弹窗里提示插件更新',
          text: '通过 Git 链接安装、远端有更高版本时，模型按钮上出现小圆点，弹窗底部提示新版本：「更新」原地安装，「稍后」跳过这个版本；更新后说明已生效或需要重启，失败时可以重试。启动时查一次，之后每 2 小时加随机偏移再查。',
        },
      ],
    },
    {
      heading: '🐛 问题修复',
      items: [
        {
          text: '用 GitHub 链接安装、被 pnpm 记成 `github:owner/repo` 简写的插件，「插件更新」页签不再缺失。',
        },
      ],
    },
    {
      heading: '🔧 维护',
      items: [{ text: '版本号升到 1.0.8。' }],
    },
  ],
}
