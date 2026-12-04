/**
 * The 版本记录 page for v1.0.1, from before the release notes files.
 * @module dsh-ccgui/client/release-notes/v1.0.1
 */

import type { ReleaseNote } from './types.ts'

export const V1_0_1: ReleaseNote = {
  version: '1.0.1',
  date: '2026-11-08',
  sections: [
    {
      heading: '🐛 问题修复',
      items: [
        {
          title: '设置页 GitHub 链接指向错误的仓库',
          text: 'GitHub 胶囊原本打开 desktop-cc-gui，现在指向本插件仓库；测试改为从 `package.json` 读仓库地址，避免再次漂移。',
        },
      ],
    },
    {
      heading: '🔧 维护',
      items: [{ text: '发布改用 npm Trusted Publishing，靠 `release.yml` 的 OIDC 身份发布，不再保存令牌。' }],
    },
    {
      heading: '📄 文档',
      items: [{ text: 'README 调整功能表位置并更新包描述。' }],
    },
  ],
}
