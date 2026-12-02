// auto 模式的后台分类器。对齐 Claude Code 的 auto mode：拿动作交给一个分类模型判风险，
// 判定失败（没有模型、调用报错、返回不是 JSON）一律拒绝，不放行未审查的动作。
import type { Request } from "./decide.ts"
import type { AutoModeConfig } from "./settings.ts"
import { t } from "./i18n.ts"

export interface Verdict {
  allow: boolean
  policy?: string
  reason: string
}

export type Completer = (system: string, user: string) => Promise<string>

// 提示词随语言切换：中文用户看中文理由，英文用户看英文理由，判定结构相同。
export function classifierSystem(): string {
  return t("classifierSystem")
}

export function buildClassifierPrompt(request: Request, autoMode?: AutoModeConfig): string {
  const lines = [t("classifierAction", { action: request.action }), t("classifierWorkspace", { workspace: request.workspace })]
  if (request.tool) lines.push(t("classifierTool", { tool: request.tool }))
  if (request.path) lines.push(t("classifierPath", { path: request.path }))
  if (request.command) lines.push(t("classifierCommand", { shell: request.shell ?? "shell", command: request.command }))
  if (request.url) lines.push(t("classifierUrl", { url: request.url }))
  // 用户在 autoMode 里写明的环境、默许项和硬性限制，逐条带上，判定以它们为准。
  if (autoMode && autoMode.environment.length > 0) lines.push(t("classifierEnvironment", { items: autoMode.environment.join("; ") }))
  if (autoMode && autoMode.allow.length > 0) lines.push(t("classifierAllowed", { items: autoMode.allow.join("; ") }))
  if (autoMode && autoMode.softDeny.length > 0) lines.push(t("classifierSoftDeny", { items: autoMode.softDeny.join("; ") }))
  lines.push(t("classifierQuestion"))
  return lines.join("\n")
}

export function parseVerdict(text: string): Verdict | undefined {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end <= start) return undefined
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as { allow?: unknown; policy?: unknown; reason?: unknown }
    if (typeof value.allow !== "boolean") return undefined
    return {
      allow: value.allow,
      policy: typeof value.policy === "string" && value.policy.trim() ? value.policy.trim() : undefined,
      reason: typeof value.reason === "string" && value.reason.trim() ? value.reason.trim() : t("classifierNoReason"),
    }
  } catch {
    return undefined
  }
}

export async function classify(complete: Completer, request: Request, autoMode?: AutoModeConfig): Promise<Verdict> {
  let text: string
  try {
    text = await complete(classifierSystem(), buildClassifierPrompt(request, autoMode))
  } catch (error) {
    return { allow: false, reason: t("classifierCallFailed", { error: messageOf(error) }) }
  }
  const verdict = parseVerdict(text)
  if (!verdict) return { allow: false, reason: t("classifierUnparsable") }
  return verdict
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
