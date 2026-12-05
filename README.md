<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/01-hero-dark.webp" />
  <img alt="DSH 截图：输入框右侧的模型选择器，顶部是 Claude Code、Kimi CLI、Codex CLI、PI CLI、OMP CLI、OpenCode 的提供方标签" src="./assets/illustrations/01-hero-light.webp" />
</picture>

---
<div align="center"><a name="readme-top"></a>

<img width="120" alt="dsh-ccgui logo" src="./assets/logo.png" />

# DSH CCGUI

**在 DeepSeek Harness 里直接使用 Claude Code、Kimi、Codex、PI、OMP 等 Agent CLI**

[![CI][ci-shield]][ci-link] [![Coverage][coverage-shield]][coverage-link] [![License][license-shield]][license-link] ![DSH][dsh-shield]

![][stars-shield] ![][forks-shield] ![][issues-shield] ![][contributors-shield]

[快速开始](#快速开始) · [功能](#功能) · [接入其他 CLI](#接入其他-cli) · [已知限制](#已知限制) · [开发](#开发)

</div>

在输入框旁选一个 CLI，就像用模型一样和它对话。工具调用、审批和改动摘要都走 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的原生界面。

---

## 快速开始

需要 DSH `>=0.2.2-rc.1 <0.3.0`，以及已安装并登录的 CLI。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/02-install-dark.webp" />
  <img alt="在 DSH 的插件页点「添加插件」，对话框里输入 dsh-ccgui 后点「安装」" src="./assets/illustrations/02-install-light.webp" />
</picture>

1. 点 DSH 左侧栏的「插件」，再点右上角「添加插件」，输入 `dsh-ccgui`，点「安装」。
2. 提示“请重启 DSH 加载它”时，Cmd+Q 完全退出再打开，不要点“立即启用”，否则新旧代码混在一个进程里会启动失败。
3. 新建会话，点输入框右侧的模型选择器，在顶部的提供方标签里选一个 CLI。

<details>
<summary>用命令行安装</summary>

```sh
# DSH 桌面版：先 Cmd+Q 完全退出，再用应用内置的 dsh 安装
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add dsh-ccgui@1.0.2

# DSH 命令行版（dsh web）
dsh plugin --profile web add dsh-ccgui@1.0.2
```

卸载把 `add ...` 换成 `remove dsh-ccgui`。

</details>

> [!TIP]
> 从源码安装时先 `pnpm install && pnpm run build`，再在「添加插件」里填仓库的本地路径（命令行则把 `dsh-ccgui@1.0.2` 换成仓库路径）；pnpm 的 peerDependencies 警告可以忽略。

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>


| 功能 | Claude<br>Code | Kimi<br>CLI | Codex<br>CLI | PI<br>CLI | OMP<br>CLI | Open<br>Code |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| 真实账号验证 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 免安装（`npx` 自动拉取） | ✅ | ✅ | ✅ | ✅ | 先装 `omp` | 先装 `opencode` |
| 会话中途换模型<br><sub>输入框右侧的模型选择器</sub> | ✅ | 尚未验证 | ✅ | ✅ | ✅ | ✅ |
| 快速模式<br><sub>模型选择器里思考深度左边的闪电</sub> | — | — | 尚未验证 | — | — | — |
| 运行中插话<br><sub>DSH 里点「插话」发出的消息</sub> | 协议层已验证 | 尚未验证 | 协议层已验证 | 尚未验证 | 尚未验证 | 尚未验证 |
| CLI 提问<br><sub>CLI 用提问工具问你时弹出的提问卡片</sub> | ✅ | 尚未验证 | ✅ | 尚未验证 | 尚未验证 | 尚未验证 |
| 压缩上下文<br><sub>在 CLI 会话里输入 `/compact`</sub> | 尚未验证 | 尚未验证 | 尚未验证 | 尚未验证 | 尚未验证 | 尚未验证 |

## 功能

### 切换 CLI 和模型

提供方、模型、思考深度都在输入框右侧的一个模型选择器里，CLI 会话和 DSH 自己的会话用法一样。按钮上是当前提供方的图标、模型名和思考深度；开了快速模式时后面多一个闪电，CLI 处在「完全权限」这类不再询问的模式时多一个小圆点。点开后从上到下是：提供方标签（各个 CLI 和 DeepSeek）、搜索框、当前提供方的模型列表、思考深度滑块，最底下一行是这个提供方自己才有的设置：CLI 会话是「CLI 模式」，DSH 自己的会话是「智能体团队协作」开关。选模型、拖滑块都立即生效，选择器不关，按 `Esc` 或点外面关闭。桌面端可以用 `Control+Shift+M`（Windows、Linux 上是 `Ctrl+Shift+M`）打开，在 DSH 的快捷键设置里能改。

CLI 会话列出当前 CLI 真实可用的模型，第一项是它自己的默认模型，中途换模型下一条消息生效；CLI 报出同名的模型时，靠右侧的倍率小字区分，小字区分不了时在名字后面补上 id。模型行前是厂商图标，识别不出厂商的模型用中性的问号图标占位，不借用任何品牌的图标。DSH 自己的会话按提供方分组列出 DSH 的全部模型，包括你在模型设置里加的提供方；其他插件往 DSH 模型菜单里加的选项（比如 Codex Subscription 的「速度」「输出详略」）显示在思考深度下面，模型名也按那些插件的画法显示（比如快速档的闪电）。CLI 只能在发第一条消息前切换，会话开始后其它提供方的标签变灰，要换就新建会话。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/03-model-menu-dark.webp" />
  <img alt="模型选择器截图：Codex CLI 和 Claude Code 各自的模型列表，顶部是提供方标签和搜索框，下面是思考深度滑块和 CLI 模式" src="./assets/illustrations/03-model-menu-light.webp" />
</picture>

<details>
<summary>细节</summary>

- 没安装的 CLI 也会列出来，发消息时提示无法启动。
- 点某个提供方的标签时，会直接切到你上次在它上面用的模型和思考深度；DeepSeek 一项记住的是上次用的 DSH 自带提供方和模型。记录保存在浏览器本地。上次的模型已经不在列表里时，按原来的方式选（CLI 用它自己的默认模型，DeepSeek 用第一个模型）；上次的思考深度这个模型不支持时，只换模型，深度用模型自己的默认。
- 选中 CLI 后插件才启动它询问模型，刚选中时列表里只有它的名字，通常 1 秒左右换成真实列表；`npx` 启动的 CLI 第一次还要等下载。
- 费用和账号都走 CLI 自己的配置。比如 Codex 配了中转服务时，列表里的模型不一定都能用，错误会原样显示。
- 思考深度滑块：拖动时实时显示档位名，松手吸附到最近的一档才真正切换；也可以点轨道，或者聚焦后用方向键、Home、End。模型有三档以上时，最高一档变成蓝紫渐变并提示「用量消耗更快」。右边的 ↺ 回到这个模型自己的默认档；模型没写默认档时，最左边的「默认」表示交给提供方决定。模型没有档位时不显示滑块。
- 打开选择器时光标在搜索框里，输入即过滤，Enter 选第一个结果，上下方向键在搜索框和模型之间移动。模型列表没加载出来时会写明原因，可以点「重试」。
- 标准模式和 PTC 模式都能用。PTC 模式只接受 `run_code`，所以 CLI 的每次工具调用会包成一个 `run_code` 程序，工具卡片显示为 `run_code`，不是终端或 diff 卡片。单次工具调用（包括等你审批的时间）受 PTC 运行时的超时上限约束，超时会取消 CLI 这一轮，跑很久的构建或测试建议切回标准模式。PTC 运行时不是 TypeScript 函数体格式时无法包装，会提示切回标准模式。
- 模型名保持 CLI 给的原样，右侧小字显示 CLI 报告的简短描述，比如 CodeBuddy 的消耗倍率（如 `x0.29 credits`），所以免费档和付费档、以及其它模型的倍率都能在列表里看到；同名的模型也靠它区分。只有带数字、不超过 20 个字符、不像句子的描述才会显示，宣传语一类的长句不上屏；同名模型的描述不显示时，名字后面会补上 id。会话里显示的当前模型名不带倍率。
- 选择器底部的「CLI 模式」一行点开是该 CLI 通过 ACP 自己报告的模式（例如 accept edits、plan），id 和名字原样使用，与 DSH 的访问模式（`/permission`）无关。进程在运行时选中当场生效；进程还没起来时先记下，随下一条消息一起发出，悬停这一行会看到「下一条消息发送时生效」。CLI 不接受这个模式时，消息照常发出，回复开头会说明没切成、这条消息按哪个模式运行，这次选择随即作废，不会在之后的消息里重试。还没开始的会话显示的是 CLI 新启动时的默认模式，不受其它会话里切换的影响。CLI 一个模式都没报告时这一行不出现，输入框里照常显示 DSH 的访问模式。
- CLI 会话的输入框下方显示上下文用量：小圆环加百分比，位置和样式与 DSH 给自带模型显示的一致。悬停显示「上下文已用 45%」，点开能看到具体 token 数（如 `90K / 200K`）。数字来自 CLI 通过 ACP `usage_update` 报的「当前上下文 token 数 / 上下文窗口大小」，CLI 回复过程中每 3 秒刷新一次，回复结束时再刷新一次。DSH 原版点开后有「系统提示词 / 工具 / 对话」的组成明细，CLI 只报总数，所以这里没有。CLI 还没报过用量时（比如会话刚开始、还没发消息）不显示。这些数字不会计入 DSH 的 token 统计。
- 上下文圆环左边显示这个 CLI 用掉的 token 和缓存命中率（如 `1.2M tok · 缓存命中 92%`），样式与 DSH 给自带模型显示的一致，点开能看到未缓存输入、缓存读取、缓存写入（CLI 报了才显示）和输出的明细。统计口径：CLI 每轮结束时随 ACP `session/prompt` 的回复报一次 `usage`（这个字段在 ACP 里仍是实验性的），插件把这个会话里当前 CLI 各轮的数字加起来；CLI 进程重启后接着累计，换了 CLI 或插件重启后从零开始。缓存命中 = 缓存读取 ÷（未缓存输入 + 缓存读取 + 缓存写入）。这里按 Claude Code 和 Codex 适配器的约定，认为 `inputTokens` 不含缓存部分；不报 `usage` 的 CLI 不显示。这些数字同样不计入 DSH 的 token 统计。
- Codex CLI 的快速模式（Codex 的 fast 档，响应更快、用量更高）是思考深度左边的闪电按钮，填满表示开启，选择器按钮上也会多一个闪电。它属于当前模型：只有当前模型有 fast 档时才出现，切到没有 fast 档的模型后，那一轮结束开关就会消失，这时消息按普通速度运行。和模式一样，进程在运行时点击当场生效，进程还没起来时随下一条消息一起发出；CLI 不接受、或者这条消息用的模型没有 fast 档时，消息照常按普通速度发出，回复开头会说明，这次选择随即作废，不会在之后换到有 fast 档的模型时自动打开。还没开始的会话按选中的模型显示开关：插件读取模型列表时会让临时会话把每个模型切换一遍（只切换设置，不发消息、不消耗用量），记下每个模型有没有 fast 档；切换失败或超时没查到的模型，要等第一条消息之后才知道。新会话从 CLI 自己报告的状态开始（通常是关闭），不会沿用其它会话的开关。开关显示的是 codex-acp 报告的状态，插件不读 `~/.codex/config.toml`；codex-acp 把 Codex 报告的 `fast` 和 `priority` 速度档都算作开启，所以配置里写了 `service_tier = "priority"` 时，新会话的开关一开始就是亮的。

</details>

### 变更面板

右侧栏「变更」把改动分成已暂存、未暂存、未跟踪，可以暂存、撤销、提交、推拉、切换分支，点开文件看行内 diff。

提交框旁的「AI 生成」会把选中文件的改动交给一个 DSH 模型，写好提交信息填进输入框，生成中可以点「停止」。用哪个模型、用什么提示词在「设置 › CC GUI 设置 › 提交信息」里选，CLI 不在可选之列。不选时依次用插件配置里的 `commitProvider` / `commitModel`、`reviewProvider` / `reviewModel`，再用 DSH 的默认模型（同样不能是 CLI）；都没有时会提示去设置页选。插件不会替你挑选提供方，因为请求带着代码。改动很多时只发排在前面的文件的 diff（源码优先，锁文件、构建产物只列文件名），总量按模型的上下文窗口限制在 64 KiB 以内。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/04-changes-dark.webp" />
  <img alt="变更面板截图：改动按已暂存、未暂存、未跟踪分组，底部是提交框和「AI 生成」按钮，旁边是一个文件的行内 diff" src="./assets/illustrations/04-changes-light.webp" />
</picture>

### 启动脚本

在会话标题栏保存常用命令，按工作目录分别记住。点一下在单独的终端标签里运行，再点会先关掉上一次的。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/05-launch-scripts-dark.webp" />
  <img alt="启动脚本截图：会话标题栏的脚本菜单，和终端里运行中的 npm run dev" src="./assets/illustrations/05-launch-scripts-light.webp" />
</picture>

### 新建 Worktree

在左侧栏项目上右键「新建 Worktree…」，可以从新分支、已有分支或 PR 创建 Git worktree。worktree 默认放在仓库同级的 `<仓库名>-worktrees/<分支名>` 下，创建后可以直接在里面打开新会话。

worktree 收在所属项目下面的「Worktrees · N」分组里，展开后每个 worktree 一行，再展开是它的会话。右键 worktree 或会话弹出的是 DSH 自己的菜单，重命名、删除、置顶、归档都照常可用。

<details>
<summary>细节</summary>

- 新分支从选定的 base 创建，不跟踪 base；base 是远程分支时先 fetch。已有的远程分支会在本地建同名分支并跟踪它。
- 「从 PR 创建」接受 `123`、`#123` 或 PR 链接，从 GitHub 发布的 `refs/pull/<编号>/head` 拉取，不需要 `gh`。有 `upstream` 远程时优先用它（fork 的 PR 在那里）；填链接时按链接里的仓库匹配远程。
- 分组按 Git 判断：一个工作区是某个仓库的 worktree、且这个仓库本身也是工作区时，就收进它的分组，在插件之外（比如命令行、CC GUI）建的 worktree 也一样。仓库本身没加成工作区的 worktree 照常显示在顶层。
- 每个 worktree 仍是一个独立的 DSH 工作区，标题是「仓库名 / 分支名」，输入框上方的工作区名显示的就是它。
- DSH 的侧边栏没有给工作区留嵌套的扩展点，分组是插件按侧边栏的结构插进去的。DSH 改了侧边栏结构的话，分组会消失，worktree 退回顶层显示，不影响使用。

</details>

### 文件和终端

「工作区文件」里右键「添加到对话」，把 `@路径` 插到光标处；标题栏的终端按钮一键开关右侧栏终端。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/06-workspace-tools-dark.webp" />
  <img alt="截图：工作区文件右键菜单里的「添加到对话」，以及插入输入框的 @路径" src="./assets/illustrations/06-workspace-tools-light.webp" />
</picture>

### 会话状态

会话列表里每个会话前是它所用 CLI 的图标，DSH 自己的会话（不管用的是哪家的模型，比如 ChatGPT 订阅）是 DeepSeek 图标；回合进行中旁边多一个呼吸的蓝点。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/07-session-status-dark.webp" />
  <img alt="会话列表截图：每个会话前是所用 CLI 的图标，运行中的会话旁有蓝点" src="./assets/illustrations/07-session-status-light.webp" />
</picture>

### 后台任务

CLI 把命令放到后台跑（比如 Claude Code 的 `run_in_background`、`Monitor`）时，输入框上方会出现「后台任务」栏：运行中的任务带耗时和「停止」按钮，刚结束的显示「已完成」「失败」或「已停止」，一分钟后自动收起。会话列表里有后台任务在跑的会话，末尾显示转圈和任务数。

后台任务结束后 Claude Code 会自己接着干活，比如「打包完成后发布」。这一段会作为新的一轮实时出现在对话里，不用你再发消息，开头是一张「收到执行请求」卡片；这一轮里 CLI 要审批的操作照常弹出审批卡片，点停止也照常生效。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/09-background-tasks-dark.webp" />
  <img alt="后台任务截图：会话列表里的转圈和任务数，构建结束后 CLI 自己开始的一轮，以及输入框上方运行中和已完成的后台任务" src="./assets/illustrations/09-background-tasks-light.webp" />
</picture>

Codex CLI 自己不会接着干活（官方 CLI 也是这样），后台命令结束后要你再说一句。在「CC GUI 设置 → 界面交互」打开「后台任务结束后自动续话」后，插件会在命令结束约 2 秒、CLI 没有自己开工时，替你把结果告诉它：哪些命令结束了、退出码、输出末尾，请它继续之前的任务。效果和 Claude Code 一样，作为新的一轮出现在对话里。几个命令一起结束只发一次；CLI 正在回答时，通知直接插进当前这一轮，不另开一轮；你手动停止的任务不会通知。这项默认开启；每次会多跑一轮、消耗 token，CLI 也会在你没开口的情况下继续操作，不想要时在这里关掉。连续自动续话最多 3 轮，你发一条消息后重新计数，防止「续话时又启动后台任务」循环下去。Claude Code 会自己续话，打开这项也不会多出一轮。

目前 Claude Code 和 Codex CLI 报告后台任务（通过它们 ACP 适配器的 `asyncTasks` 扩展）；其他 CLI 不报，这一栏就不出现。

### 子代理

Claude Code 和 Codex CLI 派出的子代理，在对话里都只占一张卡片。子代理一开始，卡片就出现并保持运行状态；它执行的命令不会一条条铺进对话。结束后展开卡片，能看到它做了哪几步（✓ 成功、✗ 失败），以及它交回的汇报：Claude Code 交回的汇报原文，或 Codex 子代理最后说的话。

运行期间，输入框上方那一栏会列出「子代理：<任务名>」，显示已执行几步、当前在做哪一步和耗时，结束后同样在一分钟后收起。子代理需要审批的操作照常弹出审批卡片，开头写明是哪个子代理在请求。子代理自己的模型、模式和上下文用量不会影响当前会话的显示。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/10-subagents-dark.webp" />
  <img alt="子代理截图：运行时输入框上方显示子代理执行到第几步、正在跑的命令，结束后展开卡片看到每一步和它交回的汇报" src="./assets/illustrations/10-subagents-light.webp" />
</picture>

插件在 ACP 握手时声明 `nativeSubagentSessions`，两家的适配器都会把每个子代理作为单独的会话上报。不支持这个能力的适配器如果在调用上标了所属的子代理（`parentToolUseId`），这些调用也会归到对应的卡片下。放到后台跑的子代理（`run_in_background`）尚未用真实 CLI 验证。

### 压缩上下文

在 CLI 会话里输入 `/compact`，插件把它作为这个会话的下一条消息交给 CLI，由 CLI 压缩它自己的对话上下文；DSH 自己的会话照旧用 DSH 的压缩。`/compact` 后面的文字原样交给 CLI：Claude Code 当作压缩时的要求，Codex 不接受参数，会回它自己的用法提示。

- 压缩就是对话里普通的一轮：命令卡片写「已交给 Claude Code 压缩」，下面是 `/compact` 这条消息和 CLI 的回合。运行状态、停止按钮都和平时一样，输入框照常可用。Claude Code 这一轮会出现一张「Compact conversation」卡片，结束时补一行「（已压缩上下文：约 142k → 19k tokens，用时 38 秒。）」；Codex 自己回一句「Context compacted」。
- CLI 还没启动时（比如刚重启 DSH）也可以直接用：和发消息一样，插件先启动 CLI、接回原来的会话，再交给它压缩。
- 会话正在运行时输入 `/compact`，会排在这一轮之后。压缩那一轮里发的消息不会插话进去，等压缩完再交给 CLI。
- 这个会话还没和这个 CLI 对话过时，提示没有可压缩的内容。CLI 已经报过命令列表（ACP `available_commands_update`）、里面却没有 `/compact` 时，直接提示不支持，免得它把这行字当成普通消息交给模型；还没报过时照常交给它。Claude Code 和 Codex CLI 的适配器都提供 `/compact`，其他 CLI 尚未验证。
- Claude Code 自己自动压缩时，那一轮结束也会补一行「（已自动压缩上下文…）」。
- 压缩那一轮结束时，输入框下方的上下文用量跟着刷新。

### 额度圆环

左侧栏底部用圆环显示 Claude 与 Codex 订阅的剩余额度：外圈每周、内圈 5 小时，只有一个窗口时显示单环。圆环长度是**剩余**比例，> 50% 绿，≤ 50% 黄，≤ 25% 橙，≤ 10% 红。悬停或点击圆环查看明细。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/11-quota-rings-dark.webp" />
  <img alt="额度圆环截图（示例数据）：侧边栏底部的 Claude 与 Codex 圆环，以及各自的额度明细卡片" src="./assets/illustrations/11-quota-rings-light.webp" />
</picture>

<details>
<summary>细节</summary>

- 侧边栏展开时，圆环放进账号行，在 ds-harness-remote 的显示器图标左边；账号行重新渲染后会自动挂回，找不到账号行时退回到底部单独一行。侧边栏收起成窄栏时圆环纵向排列。
- 明细卡片列出套餐、每个窗口（含按模型的每周额度）的剩余比例与重置时间、Claude 额外用量、Codex 积分。进度条上的竖线是「按时间均匀消耗时此刻应剩多少」；只有按当前速度会在重置前用完时，才多一行红字「将在 X 后耗尽」或「已达限额」。窗口开始不到 5% 时按 5% 估算，避免早期数据抖动。
- 未登录或不支持查询的服务（API Key 登录、`claude setup-token` 令牌）不占位；查询失败时保留空环，悬停或点击可看提示。
- **Codex 重置次数**：卡片列出每一次赠送的重置（名称、状态、获得时间、过期时间）。「使用一次重置」用掉最早过期的那次：先确认一次；Codex 最紧张的窗口还剩 10% 及以上时再确认一次，提醒会浪费剩余额度。有可用次数且某个窗口已用到 90% 以上时，Codex 圆环上有一个小圆点。重置用掉无法撤销；结果不确定（超时、断连）时会提示先查看剩余次数。
- 设置在「CC GUI 设置 → 额度圆环」：可分别关闭 Claude 或 Codex（关闭后不再查询、不探测出口、不读取它的登录凭证；全部关闭时停止轮询，这两个开关保存在浏览器本地），也可关闭「自动探测出口 IP」、为每个服务设置出口规则（保存在 DSH 主目录下的 `ccgui/provider-usage.json`）。
- 查询频率：Host 端缓存 5 分钟（失败时 1 分钟）并合并并发请求；页面每 5 分钟轮询一次，页面隐藏时暂停。服务商返回 429 时按 `Retry-After` 或指数退避（5 分钟起，最长 60 分钟）暂停查询，继续显示上次的数值。
- 两个接口都是服务商未公开的私有接口，格式变化时圆环会变成空环或消失，不影响其他功能。只支持本机默认账号。每次读取 Codex 额度会启动一次 `codex app-server`（约 1–2 秒），与额度一起缓存 5 分钟。

**凭证：只读，不管理**

- **Claude**：读取 `~/.claude/.credentials.json`（或 `$CLAUDE_CONFIG_DIR`），macOS 上读取钥匙串 `Claude Code-credentials`。凭证临近过期，或用量接口返回 401/403 时，可调用 `claude auth status` 再重新读取；只有从原来源读到不同的令牌才会重试。插件本身不调用令牌刷新接口。
- **Codex**：优先通过本机的 `codex app-server`（`account/rateLimits/read`）读取额度与重置次数，认证（含令牌刷新）完全由 Codex CLI 负责。找不到 CLI 或读取失败时，才回退为只读 `~/.codex/auth.json`（或 `$CODEX_HOME`、`$XDG_CONFIG_HOME/codex`、钥匙串 `Codex Auth`）直接查询；这条路径**不刷新**令牌，401 时只重读一次文件。
- **使用重置**同样经由 `codex app-server`（`account/rateLimitResetCredit/consume`），每次确认带一个新的幂等 key。执行前会重新读取账号，账号与上次展示的不同、或该次重置已不可用时直接拒绝，不扣次数。Codex 账号 ID 只留在 Host，不发给浏览器。
- 令牌只在 Host 进程中使用，只发往 `api.anthropic.com/api/oauth/usage` 与 `chatgpt.com/backend-api/wham/usage`（拒绝重定向）。调用 `claude auth status` 与 `codex app-server` 时只传最小环境变量。浏览器只拿到额度、重置信息和官网出口探测结果。插件不写入任何凭证文件或钥匙串；首次读取钥匙串时 macOS 可能弹出授权框，选「始终允许」后不再提示。

**官网出口与放行规则**

- 卡片显示 Host 访问官网时观察到的出口（Claude：`anthropic.com`；Codex：`openai.com`）：IP、国家或地区、旗帜和探测时间。检查走官网的无凭证接口，不调用第三方归属地 API。macOS 上探测走系统网络通道，遵循系统代理与 PAC，失败时不用 Node 请求代替。**这个 IP 不保证等于 CLI 或用量接口实际使用的出口。**
- 出口规则例如 `country == "DE"` 或 `country == "DE" && ip == "203.0.113.7"`，支持 `ip`（IPv4 / IPv6）、`country`（两位代码）、`==`、`!=`、`&&`、`||` 与括号；留空保存即关闭拦截。规则不匹配或无法确认时暂停查询并显示警示，不用旧额度代替当前值；没设规则时，探测失败不影响额度查询。`ccgui/provider-usage.json` 读不了或不是合法 JSON 时，两个服务都按「无法确认出口」暂停查询，在设置里重新保存规则即可恢复。
- 卡片里「官网探测出口」旁的刷新图标按需重新探测。没设规则时只更新 IP、地区和时间；设了规则时，新探测符合规则后才刷新额度。
- 关闭「自动探测出口 IP」后，没设规则的服务照常自动查额度但不探测；设了规则的服务不再自动查询，直到手动刷新 IP 并通过规则。手动使用 Codex 重置时，设了规则也会单独重新检查。

| Claude 额度查询异常 | 怎么处理 |
| --- | --- |
| 本地用量凭证已过期 / 查询被拒绝（401） | 在已登录的 Claude CLI 里发一条消息，再等额度自动刷新；若已关闭自动探测且设了出口规则，点「刷新 IP」。不必退出或重新登录。 |
| 查询被拒绝（403） | 持续出现时，先确认同一账号能否在 [Claude 官网的用量页](https://claude.ai/settings/usage) 查看额度。403 只表示接口拒绝了这次查询，不代表凭证过期。 |
| 连不上额度接口 / 暂时无法查询 | 检查网络或代理，稍后再看。 |
| 服务商限制查询（429） | 无需重新登录，自动更新会退避后重试；有上次的额度时会暂时保留。 |
| 出口不匹配 / 无法确认出口 | 检查官网出口和放行规则；规则未通过时会暂停查询。 |

从独立插件 `@local/dsh-provider-usage` 迁移过来时，先在 DSH 的插件管理里移除它，否则侧边栏会出现两组圆环。显示开关沿用原来的浏览器存储，会自动带过来；出口规则和自动探测设置需要在「CC GUI 设置 → 额度圆环」里重新填写一次。

</details>

### CC GUI 设置

DSH 设置里的「CC GUI 设置」可以调整模型选择器里 CLI 的顺序和开关，插件加的每项界面交互也能单独关掉，恢复 DSH 原样。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/illustrations/08-settings-dark.webp" />
  <img alt="CC GUI 设置截图：CLI 列表（Claude Code、Kimi CLI、Codex CLI 等）的顺序和开关，后面是界面交互的开关" src="./assets/illustrations/08-settings-light.webp" />
</picture>

<details>
<summary>细节</summary>

- 入口在左侧栏底部的设置，排在「插件市场」后面。CLI 的开关保存在插件目录（DSH 主目录下的 `ccgui/cli-switches.json`），其余设置和 CLI 的排序保存在浏览器本地。
- DeepSeek 是内置模型提供方，始终保留，不能关闭。关掉的 CLI 不再注册为提供方，DSH 里任何地方（模型选择器、模型设置）都不会出现，行内标出「已关闭」；正在运行的这个 CLI 的会话会被停止，之后要重新打开开关才能继续。打开后立即恢复，不用重启。
- 关掉的 CLI 如果正好是新会话的默认（DSH 会把最后一次选择的模型记成新会话默认），默认会自动改到模型选择器里排在最前面、还开着的提供方。
- 旧版本在浏览器里关掉的 CLI，升级后第一次打开这个页面时会转存到插件目录，保持关闭。
- 「界面交互」页签可分别关闭：右侧栏默认打开工作区文件、右侧栏的变更页、右侧栏紧凑页签、会话顶部的终端按钮、会话顶部的启动脚本、项目右键新建 Worktree、后台任务结束后自动续话。
- 「额度圆环」页签控制侧边栏的 Claude / Codex 额度圆环，见上文[额度圆环](#额度圆环)。
- 「插件更新」页签用于从本地 clone 目录安装的插件（DSH 里填仓库路径安装的）：显示当前分支落后上游几个提交和这些提交的标题；点「更新」快进合并到上游，`package.json` 或 `pnpm-lock.yaml` 有变化时先 `pnpm install --frozen-lockfile`，再 `pnpm run build`。DSH 发现插件文件变化会自动重新加载，没有生效时重启 DSH。有未提交改动、本地有上游没有的提交、HEAD 不在分支上或分支没有上游时不更新，只说明原因；需要本机能找到 `git` 和 `pnpm`（插件读取登录 shell 的 PATH）。
- 在 DSH「插件」页用 Git 链接安装的，「插件更新」页签读远端默认分支的 `package.json`（链接带 `#分支名` 时读这个分支，比如 `github:owner/dsh-ccgui#dev`，更新后仍跟着这个分支），版本号比已装的高才算新版本（只有新提交、版本号没变不算）；点「更新」交给 DSH 的插件管理安装 `<链接>#<提交号>`。插件要在安装时构建 `lib/`，pnpm 要求每个新版本的构建脚本都单独批准；更新时如果待批准的只有本插件自己，会自动批准后再装一次，和在 DSH「插件」页点允许一样，别的包不会被代为批准。装上的包名或版本不对时会恢复原样，DSH 能热重载时直接生效，否则提示重启。
- 「插件更新」页签所有安装方式都有：上面的更新卡片只在本地目录安装和 Git 链接安装时出现（从 npm 安装的在 DSH 的「插件」页更新），下面是版本记录。
- 通过 Git 链接安装时（包括 pnpm 记成 `github:owner/repo` 简写的），有新版本会在模型弹窗底部提示，按钮上出现小圆点：「去更新」打开「设置 › CC GUI 设置 › 插件更新」（DSH 不提供让插件直接打开某个设置页的接口，插件按账号菜单 → 设置 → CC GUI 设置 → 插件更新的界面路径走过去，走不通时改为提示这条路径），「稍后」跳过这个版本。在设置页更新后，弹窗会提示需要重启时重启 DSH。插件启动时查一次，之后每 2 小时加 0～15 分钟随机偏移再查。
- 打开页签时直接显示插件记下的上一次检查结果（2 小时内有效，和模型弹窗的更新提示共用一份），超过 2 小时才重新检查；点「检查更新」立刻重新检查。这里检查或更新的结果会同步到模型弹窗：查到新版本，弹窗按钮上马上出现小圆点。
- 版本记录在「插件更新」页签的下半部分，一个版本一页，翻页查看每个版本改了什么，当前运行的版本会标出来。
- CodeBuddy CLI 尚未用真实账号验证，默认关闭，需要时在这里打开。
- CLI 列表来自插件配置里的全部 CLI，开着关着都会列出；DeepSeek 这一行来自打开过的会话，第一次使用前先打开任一会话。

</details>

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 审批与停止

> [!WARNING]
> **DSH 的沙箱管不到 CLI。** CLI 自己决定哪些操作要询问，它放行的操作不会弹审批。要拦住操作，请配置 CLI 自己的权限。
>
> CLI 报告了自己的模式时，CLI 会话的输入框里不显示 DSH 的「访问模式」，需要时可以用 `/permission` 查看和切换。访问模式不决定 CLI 问不问，但决定 CLI 问了之后由谁来答：设成「EXP 自动审查」时由审查模型代答（见[已知限制](#已知限制)）；即使设成「完全权限」，CLI 自己发起的询问照样会弹审批卡片（DSH 那条「不用问任何人、一律拒绝」的规则只对 DSH 自己发起的询问生效）。做法是只在 CLI 提问期间把这个会话临时切到「询问」，问完就恢复成「完全权限」，会话日志里能看到这两次切换；会话之后回到 DSH 自己的模型时，仍是你原来的设置。

| CLI | 写文件和执行命令 | 按停止 |
| --- | --- | --- |
| Claude Code | auto 模式不询问；手动模式走 DSH 审批卡片 | 命令结束；**放到后台的命令继续跑** |
| Kimi CLI | 尚未验证 | 尚未验证 |
| Codex CLI | 不询问，直接执行 | 回合结束；**已启动的命令继续跑** |
| PI CLI | 不询问，直接执行 | 命令结束 |
| OMP CLI | 不询问，直接执行 | 回合结束 |
| OpenCode | 按它的权限配置询问，走 DSH 审批卡片 | 命令结束 |
| CodeBuddy CLI | 尚未验证 | 尚未验证 |

继续跑的后台命令在会话关闭时才结束。表中是默认配置下在一台机器上的实测结果，配置和版本不同结果也可能不同。

CLI 用自己的提问工具问你（Codex CLI 的提问工具、Claude Code 的 AskUserQuestion）时，DSH 弹出和它自己的模型提问时一样的提问卡片，选项和自己填写的回答都能用。回答后 CLI 在同一轮里接着做，对话里留一行「（已回答「问题」：回答）」作记录。请在卡片里回答，不要用「插话」：Codex 等回答时不会调用 DSH 看得到的工具，插话要等这一轮结束才送得到（见[已知限制](#已知限制)）。这一轮结束或按了停止，卡片就收回，之后直接发消息回答即可。CLI 标为密码、密钥的回答只记作「已填写」，不写进对话。

插件只在 DSH 有提问服务、而且会话不是被委派出去的子智能体时，才向 CLI 声明自己能接 ACP 表单提问（elicitation）；否则 CLI 按没人能答处理，Claude Code 会改用普通文字提问。没有提问工具、或不走 ACP 表单提问的 CLI，提问仍是它输出的普通文字。声明之后 Claude Code 还会把另外两种询问交给这张卡片：MCP 服务器要你填的表单，以及模型拒答时「要不要换成后备模型重试」，跳过或按停止都算不换。

<details>
<summary>让 Claude Code / OpenCode 先询问再执行</summary>

Claude Code（项目的 `.claude/settings.json`，直接用 `claude` 时同样生效）：

```json
{ "permissions": { "defaultMode": "default" } }
```

OpenCode（项目的 `opencode.json`）：

```json
{ "permission": { "edit": "ask", "bash": "ask" } }
```

</details>

## 接入其他 CLI

在 profile 的 `cordis.patch.yml` 里加一个 agent，它就会作为提供方出现在模型选择器里。这段 `config` 会整体替换默认配置，所以默认的几个也要写上：

```yaml
- id: ccgui
  name: dsh-ccgui
  config:
    agents:
      - { id: claude, name: Claude Code, command: npx, args: [-y, '@agentclientprotocol/claude-agent-acp@0.101.0'] }
      - { id: kimi, name: Kimi CLI, command: npx, args: [-y, '@moonshot-ai/kimi-code@2.5.2', acp] }
      - { id: codex, name: Codex CLI, command: npx, args: [-y, '@agentclientprotocol/codex-acp@2.12.1'] }
      - { id: pi, name: PI CLI, command: npx, args: [-y, 'pi-acp@0.0.34'] }
      - { id: omp, name: OMP CLI, command: omp, args: [acp] }
      - { id: opencode, name: OpenCode, command: opencode, args: [acp] }
      - { id: codebuddy, name: CodeBuddy CLI, command: codebuddy, args: [--acp] }
      - { id: my-cli, name: My CLI, command: my-cli, args: [acp] }
```

> [!TIP]
> 用 `npx` 启动时请写死版本号。这样从第二次起插件会直接运行已缓存的包，省掉 `npx` 每次向 npm 询问的时间（实测 Pi 要多等 4 到 26 秒）。不要用 `--prefer-offline`：缓存元数据旧于固定版本时会启动失败，还会通过环境变量影响 Agent 在你项目里跑的 npm 命令。

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 已知限制

- 不支持 fork 和回滚。`/compact` 由 CLI 自己压缩，见[压缩上下文](#压缩上下文)。
- 运行中发的消息按 DSH 自己的设置排队或插话。排队的消息由 DSH 等这一轮结束后再发。插话的消息在 CLI 声明支持 `_session/steering` 扩展时（目前已知 Claude Code 和 Codex CLI）直接送进 CLI 正在跑的这一轮；不支持的 CLI 仍等这一轮结束后再发。DSH 只在 step 之间交出插话，对 CLI 会话来说就是 CLI 每次调用工具的时候，所以 CLI 一直在输出文字、没有调用工具时，插话也要等到这一轮结束。Codex 用提问工具等你回答时也是这样，请在提问卡片里回答。
- CLI 会话按 **CLI 自己的原生模式**运行，DSH 的权限预设（`/permission`）只用于 DSH 自己的模型路由，两套互不转换。插件按 CLI 维度读取并缓存它通过 ACP `category: "mode"` 报告的模式集合，option id 与名字原样保留；CLI 何时发权限请求由它自己的模式决定，插件只把请求转发给 DSH 审批卡片，不代为放行。README 开头「审批与停止」表里的 auto / 手动模式就是各 CLI 自己的模式，配置和版本不同结果也可能不同。这份集合就是模型选择器底部的「CLI 模式」：选项按 CLI 报来的名字列出，选中即把该 id 原样发给 CLI，会话里的 CLI 进程已在运行时马上生效，进程还没起来时则跟着下一条消息一起发出（悬停有标注）；CLI 一个模式都没报告时这一行不出现，DSH 的访问模式控件照常显示；报告了模式时访问模式控件让位给它，仍可用 `/permission` 切换。CLI 问不问由它自己的模式决定，访问模式只影响问了之后由谁来答（见[审批与停止](#审批与停止)）。
- 「EXP 自动审查」的 reviewer 请求会转给一个非 CLI 的 stateless 模型路由，不会进入 CLI 会话历史。这个路由必须在插件配置里用 `reviewProvider`（必填，不能是 CLI）和 `reviewModel`（可选，不填就用该提供方的第一个模型）指定；插件不会替你挑选，因为审查请求带着对话内容，自动挑选会把代码和费用交给你没选过的提供方。没配置时这个预设会提示去配置或改用其它预设。CLI 模型的推理等级不会带过去，审查模型按它自己的默认等级运行。这是请求路由的技术兼容，不代表 CLI 会话改用 DSH 权限预设。
- 只转发你自己写的消息和定时任务，DSH 写给自己模型的提醒不会发给 CLI。图片在 CLI 声明支持图片（ACP `promptCapabilities.image`，比如 Claude Code）时随消息发过去；不支持的 CLI 只收到一行说明图片被省略的文字。
- DSH 自己的 tok/s 和 token 统计不包含 CLI 会话：ACP 每轮只给一个累计用量，换算不成 DSH 按单次请求统计的口径。输入框下方的上下文用量、token 用量和缓存命中是插件按 CLI 报的数字单独显示的，见[切换 CLI 和模型](#切换-cli-和模型)的细节。CLI 自己管理上下文，向 DSH 申报的上下文窗口是 1000M，为的是让 DSH 的压缩永远不启动。
- DSH 侧的上下文压缩对 CLI 会话不生效，包括 billion-context 这类插件的自动压缩、压缩提醒和 compress / search_context 等工具。CLI 每轮只收到新发的消息，对话历史存在 CLI 自己那边，DSH 压缩的是一份 CLI 不读的副本，压了也不会让 CLI 发给模型的上下文变小。上下文由 CLI 自己压缩（比如 Claude Code 的自动压缩），也可以输入 `/compact` 让它立即压缩。如果想让 CLI 的模型请求经过某个代理，可以在 agent 配置的 `env` 里设置 CLI 认的地址变量，比如 Claude Code 的 `ANTHROPIC_BASE_URL`。
- 每个打开的会话占一个 CLI 进程，会话关闭或 DSH 退出时才结束。

<details>
<summary>更多限制</summary>

- `/model` 命令仍会列出所有提供方，包括 CLI。不要用它在同一会话里在 DeepSeek 和 CLI 之间切换：切到 CLI 时它没有之前的上下文，切出时压缩摘要可能失败。同一 CLI 内换模型没问题。
- 摘要、压缩等带 `purpose` 的辅助模型请求仍被拒绝（自动审查除外），不会被当成用户新输入转发给 CLI：否则会话历史会被当成指令，开启一个真的会执行操作的回合。
- 自动审查看到的是 CLI 通过 `cli_tool` 镜像上报的调用信息。reviewer 拒绝时，还会拒绝该调用悬着的 ACP 权限请求；若 CLI 是先执行再上报，拒绝无法撤销已经发生的改动。
- 每次启动 DSH 后第一次用到某个 CLI，会短暂启动它询问模型。临时会话放在 DSH 主目录的 `ccgui/model-probe`；能删的会删掉，OMP 只支持关闭，每次会留下约 4KB 记录。
- CLI 启动的时间上限是 `startTimeoutMs`，默认 120 秒。Claude Code 的适配器连同依赖约 400MB，实测第一次启动约 100 秒，网速慢时要先调大。
- CodeBuddy CLI 要先登录或配好 API Key，否则提示 `Authentication required`。
- Kimi CLI 通过 `npx` 拉取 `@moonshot-ai/kimi-code`，需要 Node.js 22.19 或更高版本；要先在终端运行 `npx @moonshot-ai/kimi-code@2.5.2`（或已安装的 `kimi`），在里面用 `/login` 登录。
- “默认”后面的模型名按用户级配置询问得到，项目配置（比如 `opencode.json`）指定了别的模型时名字可能对不上，但实际仍按 CLI 的设置走。
- Codex 按停止后已启动的命令留在后台，DSH 退出时才清理。Claude Code 会把预计超过 10 分钟的命令放到后台；它也拒绝单独的 `sleep`。这两种后台命令都可以在输入框上方的[后台任务](#后台任务)栏里单独停止。
- 为了拿到后台任务，插件向 CLI 声明了 JetBrains AIR 扩展。Claude Code 和 Codex 的适配器因此会把命令输出改放在终端扩展里（插件照常显示在工具卡片中），Claude Code 读文件、搜索的结果卡片只显示读了哪些文件，不再显示文件内容。
- 后台任务结束时如果 DSH 没能为这个会话开新的一轮（会话没加载），CLI 接着做的事会在你下次发消息时出现在那一轮的开头。
- 失败那一轮的消息不会自动补发（见[工作原理](#工作原理)），需要重新发送。
- CLI 的错误原文会显示并进入会话日志，可能带路径等信息。
- CLI 以 `refusal` 结束本轮时，错误提示会带上原因：先用它在本轮输出的说明文本（超过 400 字只保留末尾），没有的话再看它附在回答 `_meta` 里的错误说明（例如 CodeBuddy 的 `codebuddy.ai/errorMessage`），最后看它这一轮写到 stderr 的最后两行。模型的思考内容和插件自己插入的提示（比如模式没切成）都不算原因；整包的诊断 JSON、trace 头这类内容一律不显示。哪里都没有可读的原因时，提示会写明「未说明原因」。ACP 的 `session/prompt` 响应本身没有错误字段。
- 折叠行显示内部名 `cli_tool`，状态文字仍是 DSH 的“深度求索中”。

</details>

## 工作原理

CLI 注册为 DSH 的模型提供方，不需要改 agent loop。一轮 CLI 回合跨越多个 DSH 步骤：每遇到工具调用就结束这一步，CLI 上报结果后下一步接着读。工具都由 CLI 自己执行，DSH 侧只做记录。

<details>
<summary>展开细节</summary>

- `cli_tool` 只负责记录，只对 CLI 的步骤开放，名字也不和任何真工具相同，不会把命令再执行一遍。
- Claude Code 不上报“运行中”。插件在命令的上报停下 1 秒后就显示它，否则长命令运行时界面一片空白。其他工具要等询问审批或完成时才显示，避免冻结一张没有 diff 的卡片。
- 模型列表来自 ACP 的 `configOptions`。它只在会话上报告，所以第一次选中某个 CLI 时插件会开一个临时会话询问，不发消息、不调用模型，清理放在后台。没选过的 CLI 不会被启动。换模型在每轮开始前用 `session/set_config_option`。
- 写死版本且已缓存的 `npx` 包直接运行；缓存不完整、版本不符、`.npmrc` 改过缓存目录或在 Windows 上时仍交给 `npx`。
- Windows 上 DSH 不经过命令行启动进程，起不来 `npx`、`codebuddy` 这类 `.cmd` 包装脚本。插件按 `PATH` 和 `PATHEXT` 找到实际文件：`.exe` 直接运行，npm / pnpm 生成的 `.cmd` 读出它要运行的脚本和解释器（`node`，或 OMP CLI 这类包用的 `bun`），直接用解释器启动；解释器本身也是 `.cmd` 时会继续往下找。其他批处理脚本无法这样启动，需要把 `command` 配成 `.exe` 或脚本解释器的完整路径。
- CLI 在协议开始前就退出时（常见于 `npx` 碰到一个上次没装完的缓存目录，npm 会以退出码 -4058 退出、不再重装），它的 stderr 是唯一写明原因的地方。插件收集 stderr 的末尾，随退出码一起显示；Windows 报出的无符号退出码会附上有符号值。输出里带有 `_npx/<hash>` 路径的安装不完整错误，会提示用户删除那个目录后重试。
- macOS 上从 Dock 打开的 DSH 只有系统默认的 `PATH`，看不到 nvm、fnm、Volta 装的 node，`npx` 系的 CLI 会以退出码 127 失败。插件启动时在后台向登录 shell 读一次 `PATH`；读到之前或读取失败时，在原 `PATH` 后补上 Homebrew、nvm、Volta、bun 等常见目录。agent 配置的 `env` 里写了 `PATH` 时以配置为准。
- 权限请求转给 DSH 审批界面。CLI 的会话 ID 存在会话日志里，重启后优先用 `session/resume` 接回。
- 一条用户消息最多发给 CLI 一次，重发可能让它重复做事，所以重试是关闭的。
- DSH 这一轮一结束（包括在两步之间按停止），插件就取消 CLI 的回合并丢弃剩余输出。

</details>

## 账号和条款

插件不处理登录、不接触 token，只沿用 CLI 已有的登录状态。各 CLI 的订阅账号能否在第三方工具里使用，以它们自己的条款为准。

DSH 启动 CLI 时会去掉名字含 `KEY`、`PASSWORD`、`SECRET`、`TOKEN` 的环境变量，`ANTHROPIC_API_KEY` 这类变量要写在 agent 配置的 `env` 里。

<details>
<summary>关于 Claude Code</summary>

- **依赖**：经 [claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp)（Apache-2.0）运行，它基于 Claude Agent SDK。SDK 不是开源协议，本插件没有依赖或打包它，是 `npx` 在你机器上从 npm 下载的。
- **账号**：登录订阅账号时，用量[计入订阅额度](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)。Anthropic 的[条款](https://code.claude.com/docs/en/legal-and-compliance)要求基于 Agent SDK 开发产品的开发者使用 API Key，不允许代用户通过订阅凭据发送请求，并保留不经通知采取措施的权利。分发带这个默认项的版本前请先确认。
- **图标**：Claude 图标和 CC GUI 相同，图形来自 lobe-icons。条款允许纯文本提及 Claude Code，其他方式使用 Anthropic 的名称和 Logo 需要书面许可，分发前请一并确认。

</details>

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 开发

```sh
pnpm check           # 全量门禁：格式、类型、lint、架构、死代码、类型覆盖率、测试覆盖率
pnpm build           # 改了 src/ 就跑，生成 lib/
pnpm size            # 改文件前先看体量；标为 SPLIT SOON 的文件先拆再改

pnpm test            # 单元和集成测试
pnpm run coverage
pnpm run typecheck
```

完成标准、架构边界和代码约定见 [AGENTS.md](AGENTS.md)：改了行为要在 `tests/` 补测试或调整测试；改了 `src/client/` 的界面或交互，还要跑下面的 `node e2e/fake-cli.mjs`，跑不了要明确说明，不要声称已验证。检查不通过时改代码，不要改规则或降低门槛。

<details>
<summary>端到端测试</summary>

驱动真实的 DSH Web 界面，全程隔离在 `/tmp` 并关闭遥测。需要一份已构建的 DSH 源码（没有 `.git` 时构建要加 `DSH_CLIENT_COMMIT_HASH=0000000`）：

```sh
export DSH_REPO=/path/to/deepseek-harness
export CHROMIUM_PATH=/path/to/chromium   # Playwright 自带的浏览器版本不匹配时才需要

e2e/start-server.sh &             # 另开一个终端也可以
node e2e/fake-cli.mjs             # 脚本化的假 CLI，结果确定
node e2e/worktree.mjs             # 项目右键新建 Worktree（新分支、PR、嵌套分组、失败提示）

# 真实 CLI，会消耗对应账号的额度，只发几条短消息。选一个便宜的模型：
E2E_CLI='Claude Code' E2E_CLI_ID=claude E2E_MODEL='Haiku 5.5' node e2e/real-cli.mjs
E2E_CLI='Codex CLI' E2E_CLI_ID=codex E2E_KEEPS_BACKGROUND_COMMANDS=1 node e2e/real-cli.mjs
E2E_CLI='PI CLI' E2E_CLI_ID=pi E2E_MODEL='deepseek/DeepSeek V4.1 Flash' node e2e/real-cli.mjs
E2E_CLI='OMP CLI' E2E_CLI_ID=omp node e2e/real-cli.mjs
E2E_CLI=OpenCode E2E_CLI_ID=opencode E2E_MODEL='opencode/DeepSeek V4.1 Flash Free' node e2e/real-cli.mjs
E2E_CLI='CodeBuddy CLI' E2E_CLI_ID=codebuddy node e2e/real-cli.mjs   # 要先登录
E2E_CLI='Kimi CLI' E2E_CLI_ID=kimi node e2e/real-cli.mjs             # 要先登录

# 停掉服务后重启，验证恢复会话、且不重放失败的消息：
e2e/start-server.sh --keep &
E2E_CLI_ID=opencode node e2e/real-cli-resume.mjs   # 每个 CLI 各跑一次
node e2e/fake-cli-resume.mjs
```

真实 CLI 的测试会在它们各自的历史里留下几条工作目录在 `/tmp` 下的会话。

</details>

<details>
<summary>发版</summary>

推送 `v*` 标签才会发版，合并到 main 不会。标签推上去后，[Release 工作流](.github/workflows/release.yml)会跑 `pnpm check`、发布到 npm、创建 GitHub Release。npm 用 Trusted Publishing 认这个仓库的 `release.yml`，不需要令牌。

```sh
# 1. 在开发分支上开发，分支名不要和标签同名（用 dev/1.0.2，不用 v1.0.2）
git checkout -b dev/1.0.2
git push -u origin dev/1.0.2
# 开 PR 合到 main，CI 通过后合并

# 2. 合并后在 main 上发版
git checkout main && git pull
npm version patch -m "chore: release v%s"   # 修复用 patch，新功能用 minor，不兼容改动用 major
git push --follow-tags
```

- `npm version` 会改 `package.json` 的版本号、提交并打标签，标签和版本号对不上时工作流会拒绝发布。
- 不要在 GitHub 网页上用「Draft a new release」发版：工作流最后创建 Release 时会因为它已存在而失败。
- npm 上发布过的版本号不能重发。某次发布中途失败，修好后重跑工作流即可，已在 npm 上的版本会跳过发布、只补建 Release。
- 新版本在 npm 上可能先显示 Validating，自动审核通过后才能安装。

</details>

## 贡献者

<a href="https://github.com/zhukunpenglinyutong/dsh-ccgui/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=zhukunpenglinyutong/dsh-ccgui" alt="Contributors" />
</a>

<details>
<summary><kbd>Star History</kbd></summary>

[![Star History Chart](https://star-history.dera.page/svg?repos=zhukunpenglinyutong/dsh-ccgui&type=date&legend=top-left)](https://star-history.dera.page/#zhukunpenglinyutong/dsh-ccgui&type=date&legend=top-left)

</details>

---

## 协议

MIT。`src/stdio-transport.ts` 改编自 DSH 的 `subagent-acp`（同为 MIT），见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。ACP 行为依据[公开规范](https://agentclientprotocol.com/protocol/overview)和对真实 CLI 的抓包实现。

<!-- LINK GROUP -->

[ci-shield]: https://img.shields.io/github/actions/workflow/status/zhukunpenglinyutong/dsh-ccgui/ci.yml?branch=main&label=CI&labelColor=black&style=flat-square
[ci-link]: https://github.com/zhukunpenglinyutong/dsh-ccgui/actions/workflows/ci.yml
[coverage-shield]: https://img.shields.io/codecov/c/github/zhukunpenglinyutong/dsh-ccgui?label=coverage&labelColor=black&style=flat-square
[coverage-link]: https://codecov.io/gh/zhukunpenglinyutong/dsh-ccgui
[license-shield]: https://img.shields.io/github/license/zhukunpenglinyutong/dsh-ccgui?color=white&labelColor=black&style=flat-square
[license-link]: ./LICENSE
[dsh-shield]: https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.1%20%3C0.3.0-4d6bfe?labelColor=black&style=flat-square
[stars-shield]: https://img.shields.io/github/stars/zhukunpenglinyutong/dsh-ccgui?color=ffcb47&labelColor=black&style=flat-square
[forks-shield]: https://img.shields.io/github/forks/zhukunpenglinyutong/dsh-ccgui?color=8ae8ff&labelColor=black&style=flat-square
[issues-shield]: https://img.shields.io/github/issues/zhukunpenglinyutong/dsh-ccgui?color=ff80eb&labelColor=black&style=flat-square
[contributors-shield]: https://img.shields.io/github/contributors/zhukunpenglinyutong/dsh-ccgui?color=c4f042&labelColor=black&style=flat-square
