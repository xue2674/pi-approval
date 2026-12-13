import { homedir } from "node:os"
import { resolve } from "node:path"

export type ShellKind = "powershell" | "shell"

export const POWERSHELL_ALIASES: Record<string, string> = {
  rm: "Remove-Item",
  del: "Remove-Item",
  ri: "Remove-Item",
  rmdir: "Remove-Item",
  ls: "Get-ChildItem",
  dir: "Get-ChildItem",
  gci: "Get-ChildItem",
  cat: "Get-Content",
  gc: "Get-Content",
  type: "Get-Content",
  curl: "Invoke-WebRequest",
  wget: "Invoke-WebRequest",
  iwr: "Invoke-WebRequest",
}

export function canonicalizeWord(word: string, shell: ShellKind): string {
  if (shell !== "powershell") return word
  return POWERSHELL_ALIASES[word.toLowerCase()] ?? word
}

export type RuleKind = "command" | "read" | "edit" | "network" | "tool"

export interface Rule {
  raw: string
  kind: RuleKind
  shell: ShellKind
  pattern: string
}

const RULE_NAMES: Record<string, RuleKind> = {
  Bash: "command",
  PowerShell: "command",
  Read: "read",
  Glob: "read",
  Grep: "read",
  Edit: "edit",
  Write: "edit",
  WebFetch: "network",
  WebSearch: "network",
}

export function parseRule(raw: string, shellHint: ShellKind = "shell"): Rule | undefined {
  const text = raw.trim()
  if (!text || text.startsWith("#")) return undefined
  const match = /^([A-Za-z_][A-Za-z0-9_]*(?:\*)?)\s*(?:\(\s*(.*?)\s*\))?$/.exec(text)
  if (!match) return undefined
  const name = match[1]
  const kind = RULE_NAMES[name]
  if (!kind) return { raw: text, kind: "tool", shell: shellHint, pattern: name }
  return {
    raw: text,
    kind,
    shell: name === "PowerShell" ? "powershell" : shellHint,
    pattern: match[2] && match[2].length > 0 ? match[2] : "*",
  }
}

export function normalizePath(path: string): string {
  const normalized = path.replace(/\\/g, "/")
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized
}

function pathKey(path: string): string {
  return normalizePath(path).toLowerCase()
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function globToRegex(glob: string): RegExp {
  let source = ""
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index]
    if (char === "*") {
      if (glob[index + 1] === "*") {
        source += ".*"
        index += 1
      } else {
        source += "[^/]*"
      }
      continue
    }
    if (char === "?") {
      source += "[^/]"
      continue
    }
    source += escapeRegex(char)
  }
  return new RegExp(`^${source}$`, "i")
}

function expandPathPattern(pattern: string, workspace: string): string {
  const text = pattern.trim()
  if (text.startsWith("//")) return `/${text.slice(2)}`
  if (text.startsWith("~/")) return resolve(homedir(), text.slice(2))
  if (text.startsWith("~")) return resolve(homedir(), text.slice(1))
  if (text.startsWith("./")) return resolve(workspace, text.slice(2))
  if (/^[A-Za-z]:[\\/]/.test(text) || text.startsWith("\\\\")) return text
  // Claude 的写法：单个 / 开头是相对项目根目录，// 才是文件系统绝对路径。
  if (text.startsWith("/")) return resolve(workspace, text.slice(1))
  return resolve(workspace, text)
}

export function pathRuleRegex(pattern: string, workspace: string): RegExp {
  return globToRegex(pathKey(expandPathPattern(pattern, workspace)))
}

export function pathRuleMatches(rule: Rule, path: string, workspace: string): boolean {
  return pathRuleRegex(rule.pattern, workspace).test(pathKey(path))
}

// A final standalone '*' allows zero or more arguments. Within a token,
// '*' cannot cross whitespace but '**' can. Shell identity is checked separately.
export function commandRuleRegex(pattern: string, shell: ShellKind): RegExp {
  const tokens = pattern.trim().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return /^.*$/i
  const trailingStar = tokens[tokens.length - 1] === "*"
  const used = trailingStar ? tokens.slice(0, -1) : tokens
  if (used.length === 0) return /^.*$/i
  const body = used
    .map((token) => escapeRegex(canonicalizeWord(token, "shell")).replace(/\\\*\\\*/g, ".*").replace(/\\\*/g, "[^\\s]*"))
    .join("\\s+")
  const tail = trailingStar ? "(?:\\s.*)?" : ""
  return new RegExp(`^${body}${tail}$`, "i")
}

export function commandRuleMatches(rule: Rule, segment: string, shell: ShellKind): boolean {
  if (rule.kind !== "command") return false
  if (rule.shell !== shell) return false
  return commandRuleRegex(rule.pattern, shell).test(segment.trim())
}

export function networkRuleMatches(rule: Rule, url: string): boolean {
  if (rule.kind !== "network") return false
  const pattern = rule.pattern.trim()
  if (pattern === "*" || pattern === "") return true
  if (/^WebSearch/i.test(rule.raw)) return url.length > 0
  if (/^domain:/i.test(pattern)) return domainMatches(pattern.slice("domain:".length), url)
  const target = url.toLowerCase()
  const lowered = pattern.toLowerCase()
  return target.includes(lowered) || globToRegex(lowered).test(target)
}

// WebFetch(domain:example.com)：匹配该域名及其子域，和 Claude 的写法一致。
function domainMatches(spec: string, url: string): boolean {
  const want = spec.trim().toLowerCase().replace(/^\*\./, "").replace(/^\*/, "")
  if (!want) return false
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return false
  }
  return host === want || host.endsWith(`.${want}`)
}

export function toolRuleMatches(rule: Rule, toolName: string): boolean {
  if (rule.kind !== "tool") return false
  const pattern = rule.pattern.trim().toLowerCase()
  if (pattern === "*" || pattern === "") return true
  const target = toolName.toLowerCase()
  if (pattern.includes("*")) return globToRegex(pattern).test(target)
  return target === pattern
}
