// 模式轴：与 Claude Code 的六种权限模式一一对应。
// 规则（deny/ask/allow）先在 decide() 里判，模式只在“本来要询问”的场合改结果。
import type { Request, Result } from "./decide.ts"
import { t, type MessageKey } from "./i18n.ts"
import { pathInsideWorkspace } from "./decide.ts"

export const MODES = ["default", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"] as const

export type Mode = (typeof MODES)[number]

const MODE_LABEL_KEYS: Record<Mode, MessageKey> = {
  default: "modeDefault",
  acceptEdits: "modeAcceptEdits",
  plan: "modePlan",
  auto: "modeAuto",
  dontAsk: "modeDontAsk",
  bypassPermissions: "modeBypass",
}

export function modeLabel(mode: Mode): string {
  return t(MODE_LABEL_KEYS[mode])
}

// 兼容旧调用点：按当前语言给出模式名。
export const MODE_LABELS: Record<Mode, string> = new Proxy({} as Record<Mode, string>, {
  get: (_target, key) => (typeof key === "string" && isMode(key) ? modeLabel(key) : undefined),
})

// acceptEdits 额外放行的常见文件操作命令（Claude 文档列的 mkdir/touch/mv/cp 一类）。
const FILE_COMMANDS = new Set([
  "mkdir", "touch", "mv", "cp", "ln", "rmdir", "chmod", "chown",
  "New-Item", "ni", "Copy-Item", "cp", "Move-Item", "mv", "Set-Content", "Add-Content",
  "Remove-Item", "ri", "Update-Item",
])

// 任何模式都不自动放行的判定：关键删除、受保护路径（由 decide() 打上 neverAuto 标记）。

export function isMode(value: string): value is Mode {
  return (MODES as readonly string[]).includes(value)
}

export function isBroadAllow(pattern: string): boolean {
  // 进入 auto 后 Claude 会丢掉这些过宽的允许规则。
  const body = pattern.replace(/^\s*[A-Za-z]+\(/, "").replace(/\)\s*$/, "").trim()
  if (body === "" || body === "*") return true
  if (body.startsWith("*")) return true
  if (/^\$HOME[\\/]bin[\\/]\*/.test(body)) return true
  const words = body.split(/\s+/).filter(Boolean)
  if (words.length === 1 && words[0].endsWith("*") && !words[0].includes("/")) return true
  if (words.length === 2 && words[0].endsWith("*")) return true
  if (/^(Agent|Monitor)$/i.test(body) || /^(Agent|Monitor)\(/i.test(body)) return true
  return false
}

export function isEditableRequest(request: Request): boolean {
  if (request.action === "edit" || request.action === "write") return true
  if (request.action !== "command" || !request.command) return false
  const verb = request.command.trim().split(/\s+/)[0] ?? ""
  return FILE_COMMANDS.has(verb) || FILE_COMMANDS.has(verb.toLowerCase())
}

function staysInWorkspace(request: Request): boolean {
  if (request.action === "edit" || request.action === "write") {
    return request.path === undefined || pathInsideWorkspace(request.path, request.workspace)
  }
  if (request.action !== "command" || !request.command) return false
  const words = request.command.trim().split(/\s+/).filter(Boolean).slice(1)
  return words.every((word) => {
    if (word.startsWith("-") || word.includes("=")) return true
    if (/^[a-zA-Z]:[\\/]/.test(word) || word.startsWith("/") || word.startsWith("~") || word.split(/[\\/]/).includes("..")) {
      return pathInsideWorkspace(word, request.workspace)
    }
    return true
  })
}

export function applyMode(result: Result, request: Request, mode: Mode): Result {
  if (result.decision !== "ask") return result
  if (result.neverAuto) {
    if (mode === "dontAsk") return { decision: "deny", reason: t("dontAskDeny", { reason: result.reason }) }
    return result
  }
  if (mode === "auto") {
    if (isEditableRequest(request) && staysInWorkspace(request)) {
      return { decision: "allow", reason: t("autoEditAllow", { reason: result.reason }) }
    }
    return { decision: "classify", reason: result.reason }
  }
  // plan 模式对齐 Claude：不改文件，也不执行命令；只读查看类命令在 decide() 里已经被放行，
  // 走不到这里，所以这里拒绝的都是需要动手的命令。
  if (mode === "plan") {
    if (request.action === "edit" || request.action === "write") return { decision: "deny", reason: t("planReadonly") }
    if (request.action === "command") return { decision: "deny", reason: t("planCommandDenied") }
  }
  if (mode === "bypassPermissions") return { decision: "allow", reason: t("bypassAllow", { reason: result.reason }) }
  if (mode === "dontAsk") return { decision: "deny", reason: t("dontAskDenyUngranted", { reason: result.reason }) }
  if (mode === "acceptEdits" && isEditableRequest(request) && staysInWorkspace(request)) {
    return { decision: "allow", reason: t("acceptEditsAllow", { reason: result.reason }) }
  }
  return result
}
