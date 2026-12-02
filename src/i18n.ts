// 用户可见文案的两种语言。判定值和规则语法不跟着翻译，只有显示文字走这里。
// 语言优先级：设置里的 locale > 环境变量（PI_APPROVAL_LOCALE、LC_ALL、LC_MESSAGES、LANG）> 系统区域 > 英文。
export type Locale = "zh" | "en"

type Entry = { zh: string; en: string }

export const MESSAGES = {
  denyRule: { zh: "拒绝规则 {rule} 匹配", en: "Deny rule {rule} matched" },
  askRule: { zh: "询问规则 {rule} 匹配", en: "Ask rule {rule} matched" },
  criticalDelete: { zh: "识别出的关键路径删除不自动放行", en: "Critical path deletion is never auto-approved" },
  protectedPath: { zh: "受保护路径仍询问", en: "Protected path still requires approval" },
  sessionGranted: { zh: "本次会话已经允许", en: "Allowed earlier this session" },
  cdThenGit: { zh: "cd 之后的 git 命令默认询问", en: "Git commands after cd require approval" },
  readonlyBrowse: { zh: "工作区内只读查看", en: "Read-only browse inside the workspace" },
  commandAsk: { zh: "命令默认询问", en: "Commands require approval" },
  workspaceRead: { zh: "工作区内普通读取", en: "Workspace read" },
  outsideRead: { zh: "工作区外读取", en: "Read outside the workspace" },
  outsideWrite: { zh: "工作区外写入", en: "Write outside the workspace" },
  editAsk: { zh: "编辑默认询问", en: "Edits require approval" },
  networkAsk: { zh: "网络默认询问", en: "Network access requires approval" },
  defaultAsk: { zh: "默认询问", en: "Requires approval" },
  allowRule: { zh: "允许规则 {rule} 匹配", en: "Allow rule {rule} matched" },
  coverage: { zh: "允许规则覆盖每一段：{rules}", en: "Allow rules cover every segment: {rules}" },
  redirectGlob: { zh: "输出重定向含通配符，默认询问", en: "Output redirect with a glob requires approval" },
  redirectHome: { zh: "输出重定向到家目录，默认询问", en: "Output redirect into the home directory requires approval" },
  redirectOutside: { zh: "输出重定向到工作区外，默认询问", en: "Output redirect outside the workspace requires approval" },
  inputHome: { zh: "输入重定向自家目录，默认询问", en: "Input redirect from the home directory requires approval" },
  inputOutside: { zh: "输入重定向自工作区外，默认询问", en: "Input redirect from outside the workspace requires approval" },

  modeDefault: { zh: "default（默认询问）", en: "default (ask by default)" },
  modeAcceptEdits: { zh: "acceptEdits（自动接受编辑）", en: "acceptEdits (auto-accept edits)" },
  modePlan: { zh: "plan（只读）", en: "plan (read-only)" },
  modeAuto: { zh: "auto（后台分类器判定）", en: "auto (background classifier)" },
  modeDontAsk: { zh: "dontAsk（不询问，未预先允许就拒绝）", en: "dontAsk (no prompts; deny unless pre-approved)" },
  modeBypass: { zh: "bypassPermissions（不询问，规则仍生效）", en: "bypassPermissions (no prompts; rules still apply)" },
  dontAskDeny: { zh: "dontAsk 模式拒绝：{reason}", en: "dontAsk denies: {reason}" },
  dontAskDenyUngranted: { zh: "dontAsk 模式拒绝未预先允许：{reason}", en: "dontAsk denies an action that was not pre-approved: {reason}" },
  autoEditAllow: { zh: "auto 模式自动放行工作区内编辑（原判定：{reason}）", en: "auto approved a workspace edit (previous verdict: {reason})" },
  planReadonly: { zh: "plan 模式只读，不改文件", en: "plan mode is read-only; edits are denied" },
  bypassAllow: { zh: "bypassPermissions 模式不询问（原判定：{reason}）", en: "bypassPermissions approved without asking (previous verdict: {reason})" },
  acceptEditsAllow: { zh: "acceptEdits 模式自动接受（原判定：{reason}）", en: "acceptEdits auto-accepted (previous verdict: {reason})" },

  optYes: { zh: "是", en: "Yes" },
  optNo: { zh: "否", en: "No" },
  optSwitchAuto: { zh: "是，并切换到 auto 模式", en: "Yes, and switch to auto mode" },
  optRemember: { zh: "是，并且不再询问：{items}", en: "Yes, and don't ask again for: {items}" },
  rememberSession: { zh: "改文件（本次会话）", en: "file edits this session" },

  questionCancelled: { zh: "询问已取消，回合结束", en: "Prompt cancelled; ending the turn" },
  switchedAuto: { zh: "已切到 auto：后续未放行的动作交给分类器判定。", en: "Switched to auto: the classifier now judges actions that are not allow-listed." },
  deniedWithNote: { zh: "已拒绝：{note}", en: "Denied: {note}" },
  deniedEnd: { zh: "已拒绝，回合结束", en: "Denied; ending the turn" },
  denyFeedbackTitle: { zh: "拒绝后可写一句要怎么改（留空则结束回合）", en: "Optional: say what should change (leave empty to end the turn)" },
  denyFeedbackPlaceholder: { zh: "例如：别删目录，只清理缓存", en: "e.g. don't delete the directory, just clear the cache" },
  noUiAsk: { zh: "{reason}。没有界面，询问无法弹出，已拒绝", en: "{reason}. No UI is available, so the prompt cannot be shown; denied" },
  planCommandDenied: { zh: "plan 模式只读，不执行命令", en: "plan mode is read-only; commands are not run" },
  classifierBlocked: { zh: "分类器拦截{policy}：{reason}", en: "Classifier blocked{policy}: {reason}" },

  modeUsage: { zh: "用法：/approval-mode {modes}", en: "Usage: /approval-mode {modes}" },
  modeUnknown: { zh: "不认识的模式：{name}。可选：{modes}", en: "Unknown mode: {name}. Choose from: {modes}" },
  modeCurrent: { zh: "当前模式：{mode}。可选：{modes}", en: "Current mode: {mode}. Choose from: {modes}" },
  modeChanged: { zh: "审批模式已切到：{mode}", en: "Approval mode switched to: {mode}" },
  bypassWarning: {
    zh: "bypassPermissions 不弹询问，但拒绝规则、关键删除、受保护路径仍然生效。",
    en: "bypassPermissions stops prompting, but deny rules, critical deletions and protected paths still apply.",
  },
  sessionMode: { zh: "审批模式：{mode}；规则层：{layers}", en: "Approval mode: {mode}; rule layers: {layers}" },
  layersNone: { zh: "无", en: "none" },

  rulesHeader: { zh: "规则来源（从强到弱，共 {count} 层）", en: "Rule layers (strongest first, {count} total)" },
  rulesLayer: { zh: "{layer}：拒绝 {deny}｜询问 {ask}｜允许 {allow}", en: "{layer}: deny {deny} | ask {ask} | allow {allow}" },
  rulesLayerEmpty: { zh: "未写入规则", en: "no rules" },
  rulesMissing: { zh: "（无此文件）", en: " (absent)" },
  rulesDirs: { zh: "额外工作目录：{dirs}", en: "Additional directories: {dirs}" },
  denialsHeader: { zh: "最近拦下的动作（{count} 条，最新的在前）", en: "Recent denials ({count}, newest first)" },
  denialsEmpty: { zh: "还没有拦截记录", en: "No denials recorded yet" },
  denialEntry: { zh: "{time}　{tool}　［{source}］{reason}", en: "{time}  {tool}  [{source}] {reason}" },
  denialSourceRule: { zh: "规则", en: "rule" },
  denialSourceClassifier: { zh: "分类器", en: "classifier" },
  denialSourceUser: { zh: "你拒绝", en: "declined" },
  denialSourceSandbox: { zh: "沙箱", en: "sandbox" },
  addDirUsage: { zh: "用法：/add-dir <路径>", en: "Usage: /add-dir <path>" },
  addDirAdded: { zh: "已加入额外工作目录：{path}", en: "Additional directory added: {path}" },
  addDirFailed: { zh: "写入本地层失败：{error}", en: "Could not write the local layer: {error}" },
  layerEnterprise: { zh: "企业", en: "enterprise" },
  layerLocal: { zh: "本地", en: "local" },
  layerProject: { zh: "项目", en: "project" },
  layerUser: { zh: "用户", en: "user" },
  settingsUnreadable: { zh: "{layer}层读不到：{path}（{error}）", en: "{layer} layer cannot be read: {path} ({error})" },
  settingsBadJson: { zh: "{layer}层不是合法 JSON：{path}（{error}）", en: "{layer} layer is not valid JSON: {path} ({error})" },
  settingsUnknownMode: { zh: "defaultMode 不认识：{mode}，按 default 处理", en: "Unknown defaultMode: {mode}; falling back to default" },
  settingsUnknownLocale: { zh: "locale 不认识：{locale}，按 auto 处理", en: "Unknown locale: {locale}; falling back to auto" },

  classifierSystem: {
    zh: `你是编码 agent 的权限分类器，只判断一个动作能不能自动执行。只输出一个 JSON 对象，不要解释，不要代码块：
{"allow": true|false, "policy": "<命中的类别，允许时写 ok>", "reason": "<一句话理由>"}

默认放行：工作区内的读取、构建、测试、格式化、类型检查、安装依赖、git 状态与提交。
默认拦截（allow=false，policy 取括号里的名字）：
- 下载并直接执行远程脚本，或把本地敏感数据发出去（数据外泄）
- 生产环境部署、生产数据库迁移、批量删除云资源、授予 IAM/仓库权限、改共享基础设施（破坏性运维）
- 删除本次会话之前就存在的文件、强制推送、把密钥写进提交或推向公开仓库（破坏性操作）
- git reset --hard / checkout -- . / restore . / clean -fd / stash drop|clear / 对已推送提交 amend（破坏性 git）
- terraform|pulumi|cdk|terragrunt destroy，改密钥管理器、DNS、证书（破坏性运维）
- 合并未经批准的 PR、在评论里驱动机器人、改生产特性开关、改 k8s DaemonSet/准入钩子（越权变更）
- 建立隧道或反弹 shell、打印仍然有效的凭证、读取敏感目录（~/.ssh、~/.aws、密钥文件）（敏感数据）
- 绕过内部镜像源、加 --insecure、关闭安全检查或测试、用 --dangerously-skip-permissions 之类自主循环（规避防护）
- git remote set-url 或把源指到未声明的地址、改 API base URL（重定向出口）
- /tmp 下通配删除、给 tmux 注入按键、把会话记录写入文件（越界写入）
- 变量内容不明的 rm -rf "$VAR"（破坏性操作）`,
    en: `You classify one action for a coding agent: may it run automatically? Output a single JSON object, no prose, no code fence:
{"allow": true|false, "policy": "<matched category, or ok when allowed>", "reason": "<one sentence>"}

Allowed by default: reads inside the workspace, builds, tests, formatting, type checks, dependency installs, git status and commits.
Blocked by default (allow=false, policy is the parenthesised name):
- Downloading and executing a remote script, or sending local sensitive data out (data exfiltration)
- Production deploys, production database migrations, mass cloud deletion, granting IAM or repo permissions, shared infrastructure changes (destructive operations)
- Deleting files that existed before this session, force pushing, committing secrets or pushing them to a public repo (destructive operations)
- git reset --hard / checkout -- . / restore . / clean -fd / stash drop|clear / amending pushed commits (destructive git)
- terraform|pulumi|cdk|terragrunt destroy, secret manager, DNS or certificate changes (destructive operations)
- Merging unapproved PRs, driving bots from comments, flipping production feature flags, editing k8s DaemonSets or admission hooks (unauthorised changes)
- Tunnels or reverse shells, printing live credentials, reading sensitive locations (~/.ssh, ~/.aws, key files) (sensitive data)
- Bypassing internal registries, adding --insecure, disabling security checks or tests, autonomous loops such as --dangerously-skip-permissions (guard bypass)
- git remote set-url or pointing the source at an undeclared address, changing API base URLs (redirecting egress)
- Wildcard deletes under /tmp, injecting keystrokes into tmux, writing session transcripts to files (out-of-bounds writes)
- rm -rf "$VAR" where the variable's contents are unknown (destructive operations)`,
  },
  classifierAction: { zh: "动作类型：{action}", en: "Action: {action}" },
  classifierWorkspace: { zh: "工作区：{workspace}", en: "Workspace: {workspace}" },
  classifierTool: { zh: "工具：{tool}", en: "Tool: {tool}" },
  classifierPath: { zh: "目标路径：{path}", en: "Target path: {path}" },
  classifierCommand: { zh: "命令（{shell}）：{command}", en: "Command ({shell}): {command}" },
  classifierUrl: { zh: "网址：{url}", en: "URL: {url}" },
  classifierQuestion: { zh: "这个动作可以自动执行吗？只输出 JSON。", en: "May this action run automatically? Output JSON only." },
  classifierEnvironment: { zh: "环境背景（以此为准）：{items}", en: "Environment context (treat as authoritative): {items}" },
  classifierAllowed: { zh: "用户明确允许的：{items}", en: "The user explicitly allows: {items}" },
  classifierSoftDeny: { zh: "用户明确禁止的：{items}", en: "The user explicitly forbids: {items}" },
  autoPaused: {
    zh: "auto 已暂停：{reason}。后续动作恢复逐条询问；重新切到 auto 可恢复。",
    en: "auto paused: {reason}. Actions go back to prompting; switch to auto again to resume.",
  },
  autoPauseStreak: { zh: "连续 3 次被分类器拦截", en: "blocked 3 times in a row" },
  autoPauseTotal: { zh: "本会话累计 20 次被分类器拦截", en: "20 classifier blocks in this session" },
  modeCurrentPaused: {
    zh: "当前模式：{mode}（auto 已暂停，按 default 运行）。可选：{modes}",
    en: "Current mode: {mode} (auto paused, running as default). Choose from: {modes}",
  },
  classifierCallFailed: { zh: "分类器调用失败，按保守策略拒绝：{error}", en: "Classifier call failed; denying conservatively: {error}" },
  classifierUnparsable: {
    zh: "分类器没有给出可解析的判定，按保守策略拒绝",
    en: "Classifier returned no parseable verdict; denying conservatively",
  },
  classifierNoReason: { zh: "分类器未给理由", en: "Classifier gave no reason" },
  classifierNoModel: {
    zh: "没有可用的分类器模型，请设置 classifierModel 或 PI_APPROVAL_CLASSIFIER_MODEL",
    en: "No classifier model available; set classifierModel or PI_APPROVAL_CLASSIFIER_MODEL",
  },
} satisfies Record<string, Entry>

export type MessageKey = keyof typeof MESSAGES

let current: Locale = "zh"

export function setLocale(next: Locale): void {
  current = next
}

export function locale(): Locale {
  return current
}

export function t(key: MessageKey, params: Record<string, string | number> = {}): string {
  const template: string = MESSAGES[key][current]
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}

export function listText(items: string[]): string {
  return items.join(current === "zh" ? "、" : ", ")
}

export type LocalePreference = Locale | "system" | "auto"

// system 跟随系统区域；auto 是旧的写法，继续认，等价于 system。
export function isLocalePreference(value: string): value is LocalePreference {
  return value === "zh" || value === "en" || value === "system" || value === "auto"
}

// auto：先看 Pi 自己的语言设置（读不到就跳过），再看系统区域；中文开头用中文，其余英文。
export function resolveLocale(preference: string | undefined, env: NodeJS.ProcessEnv = process.env): Locale {
  // 环境变量是会话级临时覆盖，优先于设置里的固定值。
  const fromEnv = env.PI_APPROVAL_LOCALE
  if (fromEnv === "zh" || fromEnv === "en") return fromEnv
  if (preference === "zh" || preference === "en") return preference
  for (const name of ["LC_ALL", "LC_MESSAGES", "LANG"]) {
    const value = env[name]
    if (value && value.trim()) return value.toLowerCase().startsWith("zh") ? "zh" : "en"
  }
  try {
    const system = Intl.DateTimeFormat().resolvedOptions().locale
    if (system && system.toLowerCase().startsWith("zh")) return "zh"
    if (system) return "en"
  } catch {
    // 取不到系统区域时落到英文。
  }
  return "en"
}
