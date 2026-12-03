# Changelog

本文件记录 `pi-approval` 的用户可见变化，格式遵循 [Keep a Changelog](https://keepachangelog.com/)，版本号遵循语义化版本。

包还没发布到 npm，下面的版本号对应 git 标签，标签打在 `pi-approval/` 这个独立仓库上。

## [Unreleased]

### Added

- 项目设置层改为 `<工作区>/.pi/approval.json`，与本地层 `.pi/approval.local.json` 放在一起。企业层、用户层 `~/.pi/approval.json`、包内 `policy.json` 不变。（`fc4b34e`）
- `/approval-rules` 列出每层规则数，`/approval-denials` 列出最近 20 条被拦下的动作及来源（规则、分类器、沙箱、你拒绝），`/add-dir <路径>` 把目录追加进本地层。（`f91a5a6`）
- `additionalDirectories`：声明过的目录按工作区对待，不再因为在工作区外而询问；各层拼接，`~/` 会展开。
- `autoMode.environment`、`autoMode.allow`、`autoMode.soft_deny`：按层合并后写进分类器提示词。
- 中文 README `README.zh-CN.md`，英文 README 顶部链到它。（`a85cbdd`）

### Changed

- `plan` 模式拒绝命令，不只拒绝编辑和写入。只读查看类命令仍放行。（`63940ec`）
- 规则语法对齐 Claude Code：裸工具名与 `Tool(*)` 等价；`Bash(ls *)` 不匹配 `lsof`，`Bash(ls*)` 匹配；单个 `/` 开头的路径相对项目根，`//` 开头相对文件系统根；`WebFetch(domain:example.com)` 匹配该域及其子域；`mcp__server__*` 形式的工具通配可用。（`f195e93`）
- 受保护目录补齐 `.vscode`、`.idea`、`.husky`、`.claude`，其中 `.claude/commands`、`.claude/agents`、`.claude/skills` 例外。
- `auto` 模式连续 3 次或累计 20 次拦截后暂停，退回逐条询问，用 `/approval-mode auto` 恢复。

### Fixed

- 允许规则必须覆盖复合命令的每一段才放行；之前一条 `Bash(cd *)` 就能替后面的段背书。
- 记住规则时跳过只读段和已被覆盖的段，取真正没覆盖的那段做前缀；复合命令按段各存一条，一次最多 5 条。

## [0.1.0] - 2026-12-03

首个版本，对齐 Claude Code 的权限模型。（`40f5e59`）

### Added

- 六种模式：`default`、`acceptEdits`、`plan`、`auto`、`dontAsk`、`bypassPermissions`。`/approval-mode` 查看和切换。
- 拒绝、询问、允许三层规则，规则数组按层拼接、先命中先生效。分层顺序：企业（`PI_APPROVAL_MANAGED`）> 本地 > 项目 > 用户 > 包内默认。
- 包内默认拒绝规则挡住凭证读取（`.env`、`id_rsa`、`*.pem`、`~/.ssh/**` 等），以及受保护路径名单。
- 询问选项用 Claude Code 原文：`Yes`、`Yes, and don't ask again for: …`、`Yes, and switch to auto mode`、`No`。选 `No` 后可写一句说明，留空结束回合，写了就交回模型继续。
- `auto` 模式把未放行的动作交给后台分类器，调用失败或返回解析不了就拒绝。
- 中英文案整篇切换：`PI_APPROVAL_LOCALE` > 设置 `locale` > 系统区域。
- 记住的放行写进 `<工作区>/.pi/approval-grants.json`。

[Unreleased]: https://github.com/xue2674/pi-approval/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/xue2674/pi-approval/releases/tag/v0.1.0
