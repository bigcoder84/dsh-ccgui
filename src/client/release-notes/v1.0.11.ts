/**
 * The 版本记录 page for v1.0.11, written alongside docs/release-notes/v1.0.11.md.
 * @module dsh-ccgui/client/release-notes/v1.0.11
 */

import type { ReleaseNote } from './types.ts'

export const V1_0_11: ReleaseNote = {
  version: '1.0.11',
  date: '2026-12-04',
  sections: [
    {
      heading: '✨ 新功能',
      items: [
        {
          title: '插件更新跟着安装链接里的分支走',
          text: '用带 `#分支名` 的 Git 链接安装时，「插件更新」页签和模型弹窗读这个分支上的版本号；更新后安装来源仍带着这个分支。',
        },
        {
          title: '模型弹窗的「去更新」',
          text: '有新版本时，弹窗底部的提示多了「去更新」，点一下打开「设置 › CC GUI 设置 › 插件更新」；走不通时提示里写出这条路径。',
        },
        {
          title: '版本记录并入「插件更新」页签',
          text: '去掉单独的「版本记录」页签，版本记录放在「插件更新」页签下半部分；这个页签所有安装方式都有，从 npm 安装的只显示版本记录。',
        },
      ],
    },
    {
      heading: '📄 文档',
      items: [{ text: 'README 说明安装链接带 `#分支名` 时的检查和更新，以及版本记录的新位置。' }],
    },
    {
      heading: '🔧 维护',
      items: [{ text: '版本记录的数据拆成每个版本一个文件。版本号升到 1.0.11。' }],
    },
  ],
}
