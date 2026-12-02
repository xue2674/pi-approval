# pi-approval

[English](README.md) · 中文

给 [Pi](https://github.com/badlogic/pi-mono) 用的审批扩展，对齐 Claude Code 的权限模型：六种模式、分层规则文件、中英双语，以及 `auto` 模式下的后台风险分类器。

它是扩展，不是沙箱。工具调用仍然以你的用户权限运行——它决定**什么时候询问、什么时候拒绝**，不决定操作系统允许什么。需要真的边界，请另外配平台沙箱。

## 安装

```bash
pi install git:github.com/xue2674/pi-approval
```

或者从本地检出安装：

```bash
pi install ./pi-approval
```

装完要**重启会话**。`/reload` 只重新导入入口文件，已经 import 的模块还在缓存里，所以改 `src/` 下的代码必须完整重启。

## 它做什么

每次工具调用先被归类成请求（读 / 编辑 / 写入 / 命令 / 网络），然后按这个顺序判定：

1. **拒绝规则** —— 直接挡住，不询问
2. **询问规则** —— 一定要问，哪怕别的规则会放行
3. 关键删除和受保护路径 —— 一定要问
4. **允许规则**（策略文件 + 记住的放行）—— 放行，不询问
5. 模式默认 —— 工作区内只读查看放行，其余询问

对命令来说，允许规则必须覆盖复合命令（`a && b | c`）的**每一段**才放行；拒绝规则相反，任一段命中就整条拒绝。记住的放行按段存成前缀规则，一次询问最多 5 条。

## 询问里的选项

文案是 Claude Code 的原文：

```
Bash command
  npm test

This command requires approval

Do you want to proceed?
  1. Yes
  2. Yes, and don't ask again for: Bash(npm test *)
  3. Yes, and switch to auto mode
  4. No
  Esc to cancel
```

- `Yes`：只放行本次调用。
- `Yes, and don't ask again for: …`：把规则写进工作区的 `.pi/approval-grants.json`（记得加进 `.gitignore`）。
- `Yes, and switch to auto mode`：放行本次，并把会话切到 `auto`。已经处于 `auto` / `dontAsk` / `bypassPermissions`，或者面对 PowerShell 提示时不显示。
- `No`：可以再写一句说明。留空就结束当前回合；写一句就把这句作为理由交回模型，回合继续。

## 六种模式

| 模式 | 行为 |
|---|---|
| `default` | 工作区读取和只读查看照常；编辑、命令、网络询问 |
| `acceptEdits` | 另外自动接受工作区内编辑和常见文件命令（`mkdir`、`touch`、`mv`、`cp`） |
| `plan` | 只读：编辑、写入和命令都直接拒绝；只读查看类命令照常执行 |
| `auto` | 未放行的动作交给后台分类器；安全的执行，危险的带着策略名拦下 |
| `dontAsk` | 本来要询问的一律拒绝 |
| `bypassPermissions` | 不询问，但拒绝规则、受保护路径、关键删除仍然生效 |

受保护路径在任何模式下都要询问：`.git`、`.vscode`、`.idea`、`.husky`、`.claude`，以及 `.bashrc` 这类 shell 启动文件。例外是 `.claude/commands`、`.claude/agents`、`.claude/skills`，那属于正常工作内容。

`/approval-mode` 看当前模式，`/approval-mode auto` 切换。关键删除（`rm -rf`、删除受保护路径的 `rm -f`）在任何模式下都会询问，包括 `bypassPermissions`。

## 规则文件

分层合并，规则数组按下面的顺序拼接（先命中的先生效）：

1. 包内 `policy.json`（默认的凭证拒绝规则和受保护名单）
2. `~/.pi/approval.json`（用户）
3. `<工作区>/approval/policy.json`（项目）
4. `<工作区>/.pi/approval.local.json`（本地，不入库）
5. `PI_APPROVAL_MANAGED` 指向的文件（企业）

标量项（`defaultMode`、`classifierModel`、`locale`、`protectedNames`）取最强的、设了值的那一层；`additionalDirectories` 和 `autoMode` 的列表按层拼接。

工作区之外的目录默认会询问，声明过的除外：

```json
{ "additionalDirectories": ["~/dotfiles", "G:/other-project"] }
```

`/add-dir <路径>` 会替你把它写进本地层。

规则写法：

```json
{
  "defaultMode": "default",
  "classifierModel": "provider/model",
  "locale": "system",
  "protectedNames": [".git", ".bashrc"],
  "rules": {
    "deny": ["Read(./.env)", "Bash(git push --force *)"],
    "ask": ["Edit(./src/**)"],
    "allow": ["Bash(npm test)", "Read(./docs/**)"]
  }
}
```

前缀支持 `Bash(...)`、`PowerShell(...)`、`Read(...)`、`Edit(...)`、`WebFetch(...)`，也可以直接写工具名——裸名字和 `名字(*)` 都表示「所有使用」。路径前缀：`/path` 相对项目根（等同 `./path`）、`//path` 文件系统根、`~/path` 家目录、Windows 上 `C:/path` 绝对路径；支持 `*` / `**` 通配。网络规则可以写网址通配，也可以写 `domain:example.com`，覆盖该域名及其子域。MCP 工具按名字匹配，`mcp__puppeteer__*` 放行该服务器的所有工具。命令里的 `*` 不贴边界：`Bash(ls *)` 不匹配 `lsof`，`Bash(ls*)` 会匹配。

## auto 模式

`auto` 把未放行的动作连同一段策略提示交给模型，提示里列出永不自动放行的类别（下载执行远程脚本、数据外泄、生产部署、破坏性 git、强制推送、写密钥、建隧道等）。模型必须回 JSON：

```json
{"allow": false, "policy": "Destructive git", "reason": "force push to main"}
```

分类器可以带上下文，各层合并：

```json
{
  "autoMode": {
    "environment": ["代码托管：github.example.com/acme-corp 及其下所有仓库"],
    "allow": ["允许部署到 staging 命名空间"],
    "soft_deny": ["不要改动 infra/terraform/prod/ 下的文件"]
  }
}
```

连续 3 次、或单会话累计 20 次被分类器拦截，`auto` 会自动暂停，退回逐条询问；`/approval-mode auto` 可以恢复。

没有可用模型、调用失败、返回解析不了，一律**拒绝**——未经审查的动作不会执行。模型取 `classifierModel`，其次 `PI_APPROVAL_CLASSIFIER_MODEL`，再其次自动挑一个 id 看起来是小型/快速的可用模型。请求计入你自己的用量。

## 命令

- `/approval-mode [模式]` —— 看或切换模式
- `/approval-rules` —— 列出生效的规则层，以及每层各有多少条
- `/approval-denials` —— 最近 20 条被拦下的动作，含原因和来源（规则、分类器、沙箱、或你自己选的「否」）
- `/add-dir <路径>` —— 加一个额外工作目录

## 语言

所有用户可见文案都有中文和英文两套，整篇切换（理由、询问、选项、模式通知、分类器提示词一起换）。

```json
{ "locale": "system" }
```

`system`（默认）跟随 `LC_ALL` / `LANG` / 系统区域；`zh`、`en` 固定语言。会话内可用 `PI_APPROVAL_LOCALE=zh|en` 临时覆盖。

## 限制

- 不是沙箱。批准的命令以你的权限运行。
- 不是所有 shell 写法都能解析；解析不了的命令会询问，不会猜。
- PowerShell 提示不能像 Bash 那样按段记住规则。
- 还没有 `/permissions` 界面、审计日志、`additionalDirectories`。

## 测试

```bash
cd pi-approval && node --test test/*.test.ts
```

52 条测试，无依赖，无构建步骤。
