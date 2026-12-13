import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import {
  decide,
  emptyGrants,
  grantRules,
  operationClass,
  optionsFor,
  remember,
  rememberSession,
  type Option,
  type Request,
} from "./decide.ts"
import { resolveLocale, setLocale, t } from "./i18n.ts"
import { grantsPath, loadGrantRules, saveGrantRule } from "./store.ts"
import { classify } from "./classifier.ts"
import { MODES, applyMode, isMode, modeLabel, type Mode } from "./modes.ts"
import { loadLayers, loadSettings, settingsPaths, type Settings } from "./settings.ts"

let settings: Settings = loadSettings(process.cwd())
let mode: Mode = settings.defaultMode
// auto 的熔断：连续 3 次或累计 20 次被拦截就暂停，退回逐条询问（Claude 的做法）。
let autoStreak = 0
let autoTotal = 0
let autoPaused = false
let grants = emptyGrants()
// 「最近拦下」列表，给 /approval-denials 用；只留最近 20 条。
interface Denial {
  at: string
  tool: string
  source: string
  reason: string
}
const denials: Denial[] = []
let loadedFor: string | undefined
let loadedSignature = ""

function debugLog(cwd: string, line: string): void {
  const flag = join(cwd, ".pi", "approval-debug")
  if (!existsSync(flag)) return
  appendFileSync(join(cwd, ".pi", "approval-log.txt"), `${new Date().toISOString()} ${line}\n`)
}

function signatureOf(workspace: string): string {
  return [...settingsPaths(workspace).map((item) => item.path), grantsPath(workspace)]
    .map((path) => {
      try {
        const stat = statSync(path)
        return `${path}:${stat.mtimeMs}:${stat.size}`
      } catch {
        return `${path}:-`
      }
    })
    .join("|")
}

function ensureFor(workspace: string): void {
  // 规则文件改了不用重启会话：签名（mtime+size）变了就重新读。
  const signature = signatureOf(workspace)
  if (loadedFor !== workspace || signature !== loadedSignature) {
    const sameWorkspace = loadedFor === workspace
    loadedFor = workspace
    loadedSignature = signature
    settings = loadSettings(workspace)
    // 记忆文件同样按签名重读：手改 .pi/approval-grants.json 不用重启会话。
    grants = { ...grants, allow: loadGrantRules(workspace) }
    if (!sameWorkspace) {
      mode = settings.defaultMode
      grants = { ...emptyGrants(), allow: loadGrantRules(workspace) }
    }
  }
  // 语言每次工具调用重算：改了 locale 或环境变量不用等重启。
  setLocale(resolveLocale(settings.locale))
  debugLog(workspace, `settings layers ${JSON.stringify(settings.loaded)} mode ${mode}`)
}

export interface ApprovalOptions {
  // 叫法：需要别的扩展先拦一道时用它，比如平台沙箱。包里不带隔离实现。
  guard?: (request: Request) => { block: true; reason: string } | undefined
}

let guard: ApprovalOptions["guard"]

export function createApproval(options: ApprovalOptions = {}): (pi: ExtensionAPI) => void {
  guard = options.guard
  return approvalExtension
}

function approvalExtension(pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    grants = emptyGrants()
    loadedFor = undefined
    loadedSignature = ""
    ensureFor(ctx.cwd)
    const layers =
      settings.loaded.filter((item) => item.ok).map((item) => item.name).join(", ") || t("layersNone")
    ctx.ui.notify(t("sessionMode", { mode: modeLabel(mode), layers }), settings.problems.length > 0 ? "warning" : "info")
    for (const problem of settings.problems) ctx.ui.notify(problem, "warning")
  })

  pi.registerCommand("approval-rules", {
    description: t("rulesHeader", { count: "N" }),
    handler: async (_args, ctx) => {
      ensureFor(ctx.cwd)
      const layers = loadLayers(ctx.cwd).filter((layer) => layer.present)
      const lines = [t("rulesHeader", { count: String(layers.length) })]
      for (const layer of layers) {
        if (!layer.ok) {
          lines.push(t("rulesLayer", { layer: layer.name, deny: "?", ask: "?", allow: "?" }))
          continue
        }
        const rules = layer.data?.rules
        const size = (list?: string[]) => (list && list.length > 0 ? String(list.length) : t("rulesLayerEmpty"))
        lines.push(
          t("rulesLayer", {
            layer: layer.name,
            deny: size(rules?.deny),
            ask: size(rules?.ask),
            allow: size(rules?.allow),
          }),
        )
      }
      const dirs = settings.policy.additionalDirectories ?? []
      if (dirs.length > 0) lines.push(t("rulesDirs", { dirs: dirs.join(", ") }))
      ctx.ui.notify(lines.join(String.fromCharCode(10)), "info")
    },
  })

  pi.registerCommand("approval-denials", {
    description: t("denialsHeader", { count: "N" }),
    handler: async (_args, ctx) => {
      if (denials.length === 0) {
        ctx.ui.notify(t("denialsEmpty"), "info")
        return
      }
      const lines = [t("denialsHeader", { count: String(denials.length) })]
      for (const item of denials) {
        lines.push(t("denialEntry", { time: item.at, tool: item.tool, source: item.source, reason: item.reason }))
      }
      ctx.ui.notify(lines.join(String.fromCharCode(10)), "info")
    },
  })

  pi.registerCommand("add-dir", {
    description: t("addDirUsage"),
    handler: async (args, ctx) => {
      const wanted = (args ?? "").trim()
      if (!wanted) {
        ctx.ui.notify(t("addDirUsage"), "warning")
        return
      }
      const target = resolve(ctx.cwd, wanted.startsWith("~") ? wanted.replace("~", process.env.USERPROFILE ?? process.env.HOME ?? "~") : wanted)
      const file = settingsPaths(ctx.cwd).find((item) => item.name === "local")?.path
      if (!file) {
        ctx.ui.notify(t("addDirFailed", { error: "local layer path" }), "warning")
        return
      }
      try {
        const current = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {}
        const list = Array.isArray(current.additionalDirectories) ? (current.additionalDirectories as string[]) : []
        if (!list.includes(target)) list.push(target)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, `${JSON.stringify({ ...current, additionalDirectories: list }, null, 2)}` + String.fromCharCode(10), "utf8")
        ensureFor(ctx.cwd)
        ctx.ui.notify(t("addDirAdded", { path: target }), "info")
      } catch (error) {
        ctx.ui.notify(t("addDirFailed", { error: error instanceof Error ? error.message : String(error) }), "warning")
      }
    },
  })

  pi.registerCommand("approval-mode", {
    description: t("modeUsage", { modes: MODES.join(" | ") }),
    handler: async (args, ctx) => {
      const wanted = (args ?? "").trim()
      if (!wanted) {
        const text = autoPaused
          ? t("modeCurrentPaused", { mode: modeLabel(mode), modes: MODES.join(" | ") })
          : t("modeCurrent", { mode: modeLabel(mode), modes: MODES.join(" | ") })
        ctx.ui.notify(text, "info")
        return
      }
      if (!isMode(wanted)) {
        ctx.ui.notify(t("modeUnknown", { name: wanted, modes: MODES.join(" | ") }), "warning")
        return
      }
      mode = wanted
      autoPaused = false
      autoStreak = 0
      autoTotal = 0
      ctx.ui.notify(t("modeChanged", { mode: modeLabel(mode) }), "info")
      if (mode === "bypassPermissions") {
        ctx.ui.notify(t("bypassWarning"), "warning")
      }
    },
  })

  pi.on("tool_call", async (event, ctx) => {
    ensureFor(ctx.cwd)
    const request = toRequest(event.toolName, event.input, ctx.cwd)
    if (!request) return undefined

    // The host guard is independent of approval modes, including bypass.
    // Passing this hook only permits evaluation; it does not confine execution.
    const blocked = guard?.(request)
    if (blocked) {
      recordDenial(request, t("denialSourceSandbox"), blocked.reason ?? "")
      return blocked
    }

    // Pause auto decisions without losing the configured mode. The mode
    // command explicitly clears the pause and its denial counters.
    const currentMode: Mode = autoPaused && mode === "auto" ? "default" : mode
    const base = decide(request, settings.policy, grants, { ignoreBroadAllow: currentMode === "auto" })
    const result = applyMode(base, request, currentMode)
    debugLog(ctx.cwd, `decide ${result.decision} ${result.reason} (mode ${mode}) :: ${JSON.stringify(request)}`)
    if (result.decision === "allow") return undefined
    if (result.decision === "deny") {
      recordDenial(request, t("denialSourceRule"), result.reason)
      return { block: true, reason: result.reason }
    }

    if (result.decision === "classify") {
      const verdict = await classify(completer(ctx), request, settings.autoMode)
      debugLog(ctx.cwd, `classifier ${JSON.stringify(verdict)}`)
      if (verdict.allow) {
        autoStreak = 0
        return undefined
      }
      autoStreak += 1
      autoTotal += 1
      recordDenial(request, t("denialSourceClassifier"), verdict.reason)
      if (autoStreak >= 3 || autoTotal >= 20) {
        autoPaused = true
        ctx.ui.notify(t("autoPaused", { reason: autoStreak >= 3 ? t("autoPauseStreak") : t("autoPauseTotal") }), "warning")
      }
      const policy = verdict.policy ? `［${verdict.policy}］` : ""
      return { block: true, reason: t("classifierBlocked", { policy, reason: verdict.reason }) }
    }

    if (!ctx.hasUI) {
      return { block: true, reason: t("noUiAsk", { reason: result.reason }) }
    }

    const rememberItems = rememberItemsFor(request)
    const allowSwitchAuto = currentMode !== "auto" && currentMode !== "dontAsk" && currentMode !== "bypassPermissions" && request.tool !== "powershell"
    const options: Option[] = optionsFor(request, rememberItems, allowSwitchAuto)
    const choice = await ctx.ui.select(`${result.reason}

${describe(request)}`, options.map((option) => option.label))
    const picked = options.find((option) => option.label === choice)
    debugLog(ctx.cwd, `choice ${JSON.stringify(picked?.key ?? choice)}`)
    if (!picked) {
      return { block: true, terminate: true, reason: t("questionCancelled") }
    }
    if (picked.key === "switchAuto") {
      mode = "auto"
      autoPaused = false
      autoStreak = 0
      autoTotal = 0
      ctx.ui.notify(t("switchedAuto"), "info")
      return undefined
    }
    if (picked.key === "no") {
      recordDenial(request, t("denialSourceUser"), result.reason)
      const feedback = (await ctx.ui.input(t("denyFeedbackTitle"), t("denyFeedbackPlaceholder")))?.trim()
      if (feedback) return { block: true, reason: t("deniedWithNote", { note: feedback }) }
      return { block: true, terminate: true, reason: t("deniedEnd") }
    }
    if (picked.key === "remember") {
      const rules = request.command ? grantRules(request, settings.policy, grants) : []
      debugLog(ctx.cwd, `grant rules ${JSON.stringify(rules)}`)
      for (const rule of rules) saveGrantRule(ctx.cwd, rule)
      remember(picked.key, request, grants, rules)
    }
    return undefined
  })
}

function recordDenial(request: Request, source: string, reason: string): void {
  const tool = request.command ? `${request.tool}: ${request.command}` : (request.path ?? request.url ?? request.tool)
  denials.unshift({ at: new Date().toLocaleTimeString(), tool, source, reason })
  if (denials.length > 20) denials.length = 20
}

type ModelChoice = { provider: string; id: string }

function completer(ctx: { model?: ModelChoice; modelRegistry: unknown }): (system: string, user: string) => Promise<string> {
  return async (system, user) => {
    const registry = ctx.modelRegistry as {
      getAvailable(): ModelChoice[]
      find(provider: string, id: string): ModelChoice | undefined
      hasConfiguredAuth(model: ModelChoice): boolean
      complete(model: unknown, context: unknown, options?: unknown): Promise<{ content: unknown[] }>
    }
    const picked = pickClassifierModel(registry, settings.classifierModel ?? process.env.PI_APPROVAL_CLASSIFIER_MODEL)
    if (!picked) throw new Error(t("classifierNoModel"))
    const message = await registry.complete(
      picked,
      { systemPrompt: system, messages: [{ role: "user", content: user, timestamp: Date.now() }] },
      {},
    )
    return textOf(message.content)
  }
}

function pickClassifierModel(
  registry: { getAvailable(): ModelChoice[]; find(provider: string, id: string): ModelChoice | undefined; hasConfiguredAuth(model: ModelChoice): boolean },
  configured: string | undefined,
): ModelChoice | undefined {
  const available = registry.getAvailable()
  if (configured && configured.trim()) {
    const text = configured.trim()
    const slash = text.indexOf("/")
    const model = slash > 0 ? registry.find(text.slice(0, slash), text.slice(slash + 1)) : undefined
    return model ?? available.find((item) => `${item.provider}/${item.id}` === text || item.id === text)
  }
  const fast = available.find((item) => /flash|mini|haiku|nano|small|fast/i.test(item.id))
  return fast
}

function textOf(content: unknown[]): string {
  return content
    .map((part) => (typeof part === "object" && part !== null && (part as { type?: string }).type === "text" ? String((part as { text?: string }).text ?? "") : ""))
    .join("")
}

function toRequest(toolName: string, input: Record<string, unknown>, cwd: string): Request | undefined {
  const path = typeof input.path === "string" ? input.path : undefined
  const command = typeof input.command === "string" ? input.command : undefined
  const url = typeof input.url === "string" ? input.url : undefined
  if (toolName === "read" || toolName === "grep" || toolName === "find" || toolName === "ls") {
    return { action: "read", path: path ?? cwd, workspace: cwd, tool: toolName }
  }
  if (toolName === "write" || toolName === "edit") {
    return { action: toolName, path, workspace: cwd, tool: toolName }
  }
  if (toolName === "bash" || toolName === "powershell") {
    return { action: "command", command, shell: toolName === "powershell" ? "powershell" : "shell", workspace: cwd, tool: toolName }
  }
  if (/fetch|web|http/i.test(toolName)) {
    return { action: "network", workspace: cwd, tool: toolName, url }
  }
  return undefined
}

function isolationAction(request: Request): IsolationAction {
  if (request.action === "write" || request.action === "edit") return "patch"
  if (request.action === "command" || request.action === "network" || request.action === "read") return request.action
  return "other"
}

function rememberItemsFor(request: Request): string[] {
  if (request.command) return grantRules(request, settings.policy, grants)
  return operationClass(request) ? [rememberSession()] : []
}

function describe(request: Request): string {
  if (request.command) return request.command
  if (request.path) return resolve(request.workspace, request.path)
  return request.action
}

export default createApproval()
