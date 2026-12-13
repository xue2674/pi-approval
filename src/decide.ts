import { readFileSync } from "node:fs"
import { dirname, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { listText, t } from "./i18n.ts"
import { isBroadAllow } from "./modes.ts"
import {
  POWERSHELL_ALIASES,
  canonicalizeWord,
  commandRuleMatches,
  networkRuleMatches,
  parseRule,
  pathRuleMatches,
  toolRuleMatches,
  type Rule,
  type ShellKind,
} from "./rules.ts"

export type { ShellKind }

export type OptionKey = "yes" | "remember" | "switchAuto" | "no"

export interface Option {
  key: OptionKey
  label: string
}

export function optionLabel(key: OptionKey, items: string[] = []): string {
  if (key === "yes") return t("optYes")
  if (key === "no") return t("optNo")
  if (key === "switchAuto") return t("optSwitchAuto")
  return t("optRemember", { items: items.join(", ") })
}

export function rememberSession(): string {
  return t("rememberSession")
}
export const MAX_GRANT_RULES = 5

export type Decision = "allow" | "ask" | "deny" | "classify"

export interface RuleSets {
  deny?: string[]
  ask?: string[]
  allow?: string[]
}

export interface Policy {
  protectedNames: string[]
  // 额外工作目录：声明过的目录按工作区对待，不再因为「在工作区外」而询问。
  additionalDirectories?: string[]
  rules?: RuleSets
}

export interface Request {
  action: "read" | "write" | "edit" | "command" | "network"
  path?: string
  command?: string
  shell?: ShellKind
  workspace: string
  tool?: string
  url?: string
}

export interface Grants {
  operations: string[]
  allow: string[]
}

export interface Result {
  decision: Decision
  reason: string
  // 关键删除、受保护路径：任何模式都不会因为「不询问」就放行。
  neverAuto?: boolean
}

const READONLY_VERBS = new Set([
  "cd", "pwd", "ls", "dir", "type", "cat", "head", "tail", "wc", "grep", "rg", "egrep", "fgrep", "find", "tree",
  "stat", "file", "du", "df", "which", "where", "whoami", "hostname", "date", "uname",
  "echo", "printf", "diff", "cmp", "comm", "basename", "dirname", "realpath", "readlink", "git",
  "Set-Location", "Get-Location", "Get-ChildItem", "Get-Content", "Get-Item", "Get-Command",
  "Select-String", "Measure-Object", "Write-Output", "Get-Unique", "gci",
  "Select-Object", "Sort-Object", "Where-Object", "Group-Object", "Format-Table", "Format-List", "Out-String",
])

const GLOB_UNSAFE = new Set(["find", "git", "sort", "sed"])

const WRAPPERS = new Set(["timeout", "time", "nice", "nohup", "stdbuf", "command", "builtin", "noglob"])

const GIT_READONLY = new Set(["status", "log", "diff", "show", "blame", "rev-parse", "ls-files", "version", "help"])

const FIND_WRITE_FLAGS = /(?:^|\s)-(?:delete|exec|execdir|ok|okdir|fprint\d*|fls)(?:\s|$)/

const READER_VERBS = new Set([
  "cat", "head", "tail", "more", "less", "type", "sed", "grep", "rg", "egrep", "fgrep",
  "Get-Content", "Select-String", "gc", "Get-Item", "Get-FileHash", "get-content", "select-string",
])

const REDIRECT_OPS = ["&>>", "&>", ">>>", "<<<", ">>", "<<", ">", "<"]

const NULL_TARGETS = new Set(["/dev/null", "nul", "$null", "-"])

interface MatchContext {
  request: Request
  shell: ShellKind
  segments: string[]
  readTargets: string[]
  writeTargets: string[]
}

interface SegmentAnalysis {
  clean: string
  inputs: string[]
  outputs: string[]
  heredoc: boolean
}

export function isReadOnlyBrowse(segment: string, shell: ShellKind, workspace: string, policy: Policy): boolean {
  const text = segment.trim()
  if (!text) return false
  if (/\$\(|`/.test(text)) return false
  let words = text.split(/\s+/).filter(Boolean)
  let verb = canonicalizeWord(words[0] ?? "", shell).toLowerCase()
  if (WRAPPERS.has(verb) || verb === "xargs") {
    const inner = unwrap(words, verb, shell)
    if (!inner) return false
    words = inner
    verb = canonicalizeWord(words[0] ?? "", shell).toLowerCase()
  }
  if (verb === "git" && !GIT_READONLY.has(words[1] ?? "")) return false
  if (GLOB_UNSAFE.has(verb) && words.slice(1).some((word) => !word.startsWith("-") && !/^["'][^"']*["']$/.test(word) && /[*?]/.test(word))) return false
  if (verb === "find" && FIND_WRITE_FLAGS.test(text)) return false
  if (verb === "file" && words.some((word) => /^(-m|-f|--magic-file|--files-from)(?:=|$)/i.test(word))) return false
  if (verb === "which" && words.slice(1).some((word) => word.startsWith("-") && !/^(-a|--all)$/.test(word))) return false
  const canonical = canonicalizeWord(words[0] ?? "", shell)
  if (!READONLY_VERBS.has(verb) && !READONLY_VERBS.has(canonical)) return false
  for (const word of words.slice(1)) {
    if (word.startsWith("-")) continue
    if (!isPathLike(word)) continue
    const literal = stripQuotes(word)
    const resolved = resolvePath(literal, workspace)
    if (!insideScopes(resolved, workspace, policy.additionalDirectories)) return false
    if (isProtected(resolved, policy)) return false
  }
  return true
}

function unwrap(words: string[], verb: string, shell: ShellKind): string[] | undefined {
  if (verb === "xargs") {
    if (words.length < 2 || words[1].startsWith("-")) return undefined
    const inner = words.slice(1)
    const innerVerb = canonicalizeWord(inner[0] ?? "", shell).toLowerCase()
    return READONLY_VERBS.has(innerVerb) || innerVerb === "git" ? inner : undefined
  }
  for (let index = 1; index < words.length; index += 1) {
    const innerVerb = canonicalizeWord(words[index], shell).toLowerCase()
    if (READONLY_VERBS.has(innerVerb) || innerVerb === "git") return words.slice(index)
  }
  return undefined
}

function isPathLike(word: string): boolean {
  return !word.includes("=") || /^[a-zA-Z]:[\\/]/.test(word)
}

export function loadPolicy(path = new URL("../policy.json", import.meta.url)): Policy {
  return JSON.parse(readFileSync(fileURLToPath(path), "utf8")) as Policy
}

/**
 * Evaluate the base policy before mode handling. Shell targets are inferred
 * from text, not observed filesystem accesses; an allow is not OS isolation.
 */
export function decide(
  request: Request,
  policy: Policy,
  grants: Grants = emptyGrants(),
  options: { ignoreBroadAllow?: boolean } = {},
): Result {
  const shell = request.shell ?? "shell"
  const segments = request.command ? splitCommand(request.command, shell) : []
  const analyses = segments.map(analyzeSegment)
  const pathTargets = request.path ? [resolvePath(request.path, request.workspace)] : []
  const readTargets = [
    ...(request.action === "read" ? pathTargets : []),
    ...analyses.flatMap((item) => item.inputs.map((target) => resolvePath(target, request.workspace))),
    ...segments.flatMap((segment) => commandReadPaths(segment, shell, request.workspace)),
  ]
  const writeTargets = [
    ...(request.action === "write" || request.action === "edit" ? pathTargets : []),
    ...analyses.flatMap((item) => item.outputs.map((target) => resolvePath(target, request.workspace))),
  ]
  const context: MatchContext = {
    request,
    shell,
    segments: analyses.map((item) => item.clean),
    readTargets,
    writeTargets,
  }

  const deny = parseRules(policy.rules?.deny ?? [])
  const askRules = parseRules(policy.rules?.ask ?? [])
  const allowRules = [...parseRules(policy.rules?.allow ?? []), ...parseRules(grants.allow)]

  // A deny or ask on one target applies to the entire invocation. Remembered
  // grants participate only in the later allow phase, never in this ordering.
  for (const rule of deny) {
    if (matches(rule, context)) return { decision: "deny", reason: t("denyRule", { rule: rule.raw }) }
  }
  for (const rule of askRules) {
    if (matches(rule, context)) return ask(t("askRule", { rule: rule.raw }))
  }

  if (segments.some(isCriticalDelete)) return ask(t("criticalDelete"), true)
  if (writeTargets.some((path) => isProtected(path, policy))) return ask(t("protectedPath"), true)
  if (analyses.some((item) => deleteTargets(item.clean).some((path) => isProtected(path, policy)))) {
    return ask(t("protectedPath"), true)
  }
  if (readTargets.some((path) => isProtected(path, policy))) return ask(t("protectedPath"), true)

  const redirectProblem = findRedirectProblem(analyses, request.workspace, policy)
  if (redirectProblem) return ask(redirectProblem)

  const allowReason = allowedByCoverage(request, analyses, shell, allowRules, policy, context, options.ignoreBroadAllow === true)
  if (allowReason) return { decision: "allow", reason: allowReason }
  if (sessionGranted(request, grants)) return { decision: "allow", reason: t("sessionGranted") }

  return defaultDecision(request, analyses, shell, pathTargets, policy)
}

function defaultDecision(request: Request, analyses: SegmentAnalysis[], shell: ShellKind, pathTargets: string[], policy: Policy): Result {
  if (request.action === "command") {
    const sawCd = analyses.some((item) => /^(?:cd|Set-Location)\s/i.test(item.clean))
    const sawGit = analyses.some((item) => /^git\s/i.test(item.clean))
    if (sawCd && sawGit) return ask(t("cdThenGit"))
    if (analyses.length > 0 && analyses.every((item) => isReadOnlyBrowse(item.clean, shell, request.workspace, policy))) {
      return { decision: "allow", reason: t("readonlyBrowse") }
    }
    return ask(t("commandAsk"))
  }
  if (request.action === "read") {
    return pathTargets.every((path) => insideScopes(path, request.workspace, policy.additionalDirectories))
      ? { decision: "allow", reason: t("workspaceRead") }
      : ask(t("outsideRead"))
  }
  if (request.action === "write" || request.action === "edit") {
    return ask(
      pathTargets.some((path) => !insideScopes(path, request.workspace, policy.additionalDirectories))
        ? t("outsideWrite")
        : t("editAsk"),
    )
  }
  if (request.action === "network") return ask(t("networkAsk"))
  return ask(t("defaultAsk"))
}

function allowedByCoverage(
  request: Request,
  analyses: SegmentAnalysis[],
  shell: ShellKind,
  allowRules: Rule[],
  policy: Policy,
  context: MatchContext,
  ignoreBroadAllow: boolean,
): string | undefined {
  if (ignoreBroadAllow) allowRules = allowRules.filter((rule) => !isBroadAllow(rule.raw))
  if (request.action !== "command" || analyses.length === 0) {
    const hit = allowRules.find((rule) => rule.kind !== "command" && matches(rule, context))
    return hit ? t("allowRule", { rule: hit.raw }) : undefined
  }
  const sawCd = analyses.some((item) => /^(?:cd|Set-Location)\s/i.test(item.clean))
  const sawGit = analyses.some((item) => /^git\s/i.test(item.clean))
  // A directory change can move Git into a different repository. Decline
  // this allow shortcut rather than assuming all segments share the initial cwd.
  if (sawCd && sawGit) return undefined

  const covered = analyses.map((item) => {
    const hit = allowRules.find((rule) => rule.kind === "command" && commandRuleMatches(rule, item.clean, shell))
    return hit?.raw
  })
  // At least one explicit match is required. Only read-only browsing can
  // fill gaps; matching a single segment must not authorize its neighbors.
  if (!covered.some((raw) => raw !== undefined)) return undefined
  const allCovered = analyses.every(
    (item, index) => covered[index] !== undefined || isReadOnlyBrowse(item.clean, shell, request.workspace, policy),
  )
  if (!allCovered) return undefined
  const raws = [...new Set(covered.filter((raw): raw is string => raw !== undefined))]
  return t("coverage", { rules: listText(raws) })
}

function matches(rule: Rule, context: MatchContext): boolean {
  if (rule.kind === "command") {
    return context.segments.some((segment) => commandRuleMatches(rule, segment, context.shell))
  }
  if (rule.kind === "read") {
    return context.readTargets.some((path) => pathRuleMatches(rule, path, context.request.workspace))
  }
  if (rule.kind === "edit") {
    return context.writeTargets.some((path) => pathRuleMatches(rule, path, context.request.workspace))
  }
  if (rule.kind === "network") {
    return context.request.action === "network" && networkRuleMatches(rule, context.request.url ?? "")
  }
  return toolRuleMatches(rule, context.request.tool)
}

function parseRules(list: string[]): Rule[] {
  return list.map((item) => parseRule(item)).filter((rule): rule is Rule => rule !== undefined)
}

export function emptyGrants(): Grants {
  return { operations: [], allow: [] }
}

export function rememberLabel(items: string[]): string {
  return optionLabel("remember", items)
}

export function optionsFor(request: Request, remember: string[] = [], allowSwitchAuto = true): Option[] {
  const list: Option[] = [{ key: "yes", label: optionLabel("yes") }]
  if (remember.length > 0) list.push({ key: "remember", label: optionLabel("remember", remember) })
  if (allowSwitchAuto) list.push({ key: "switchAuto", label: optionLabel("switchAuto") })
  list.push({ key: "no", label: optionLabel("no") })
  void request
  return list
}

// 复合命令给每个需要放行的段各存一条规则（Claude 的行为），最多 MAX_GRANT_RULES 条。
export function grantRules(request: Request, policy: Policy = loadPolicy(), grants?: Grants): string[] {
  if (!request.command) return []
  const shell = request.shell ?? "shell"
  const segments = splitCommand(request.command, shell)
  const allowRules = [...parseRules(policy.rules?.allow ?? []), ...parseRules(grants?.allow ?? [])]
  const name = shell === "powershell" ? "PowerShell" : "Bash"
  const rules: string[] = []
  for (const segment of segments) {
    if (isReadOnlyBrowse(segment, shell, request.workspace, policy)) continue
    if (allowRules.some((rule) => rule.kind === "command" && commandRuleMatches(rule, segment, shell))) continue
    const words = segment.split(/\s+/).filter(Boolean)
    if (words.length === 0) continue
    const rule = `${name}(${commandPrefixWords(words, shell)} *)`
    if (!rules.includes(rule)) rules.push(rule)
    if (rules.length >= MAX_GRANT_RULES) break
  }
  return rules
}

export function grantRule(request: Request, policy: Policy = loadPolicy(), grants?: Grants): string | undefined {
  return grantRules(request, policy, grants)[0]
}

const MULTI_WORD = new Set([
  "git", "npm", "pnpm", "yarn", "docker", "kubectl", "cargo", "go", "uv", "pip", "brew", "gh", "make", "dotnet",
])

function commandPrefixWords(words: string[], shell: ShellKind): string {
  const verb = canonicalizeWord(words[0] ?? "", shell)
  const second = words[1]
  if (second === undefined || second.startsWith("-")) return verb
  if (MULTI_WORD.has(verb.toLowerCase()) && !/^[|;&>]/.test(second)) return `${verb} ${second}`
  return verb
}

export function remember(option: OptionKey, request: Request, grants: Grants, rules: string[] = []): void {
  if (option !== "remember") return
  if (request.command) {
    for (const rule of rules) if (!grants.allow.includes(rule)) grants.allow.push(rule)
    return
  }
  const operation = operationClass(request)
  if (operation && !grants.operations.includes(operation)) grants.operations.push(operation)
}

function ask(reason: string, neverAuto = false): Result {
  return neverAuto ? { decision: "ask", reason, neverAuto: true } : { decision: "ask", reason }
}

export function operationClass(request: Request): string | undefined {
  if (request.action === "edit" || request.action === "write") return "file-edit"
  return undefined
}

function sessionGranted(request: Request, grants: Grants): boolean {
  const operation = operationClass(request)
  return operation !== undefined && grants.operations.includes(operation)
}

// This is a lexical approximation, not a shell interpreter. Changes to
// segment boundaries affect both approval checks and the rules we remember.
export function splitCommand(command: string, _shell: ShellKind): string[] {
  const parts: string[] = []
  let buffer = ""
  let quote: string | undefined
  const flush = () => {
    const part = buffer.trim()
    if (part) parts.push(part)
    buffer = ""
  }
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]
    if (quote) {
      buffer += char
      if (char === quote) quote = undefined
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      buffer += char
      continue
    }
    if (char === "\\" && index + 1 < command.length) {
      buffer += char + command[index + 1]
      index += 1
      continue
    }
    if (char === "<" && command[index + 1] === "<") break
    if (char === "\n" || char === ";") {
      flush()
      continue
    }
    if (char === "|") {
      flush()
      if (command[index + 1] === "|" || command[index + 1] === "&") index += 1
      continue
    }
    if (char === "&" && (command[index - 1] === ">" || command[index - 1] === "<")) {
      buffer += char
      continue
    }
    if (char === "&") {
      if (command[index + 1] === "&") {
        flush()
        index += 1
        continue
      }
      if (command[index + 1] === ">") {
        buffer += "&>"
        index += 1
        continue
      }
      flush()
      continue
    }
    buffer += char
  }
  flush()
  return parts
}

function analyzeSegment(segment: string): SegmentAnalysis {
  let clean = ""
  const inputs: string[] = []
  const outputs: string[] = []
  let heredoc = false
  let index = 0
  while (index < segment.length) {
    if (heredoc) break
    const char = segment[index]
    if (char === "'" || char === '"') {
      const quote = char
      let end = index + 1
      while (end < segment.length && segment[end] !== quote) end += 1
      clean += segment.slice(index, end + 1)
      index = end + 1
      continue
    }
    const op = REDIRECT_OPS.find((candidate) => segment.startsWith(candidate, index))
    if (!op) {
      clean += char
      index += 1
      continue
    }
    clean = clean.replace(/\d+$/, "")
    index += op.length
    if (op.startsWith("<<")) {
      heredoc = true
      break
    }
    while (index < segment.length && (segment[index] === " " || segment[index] === "\t")) index += 1
    if (segment[index] === "&") {
      index += 1
      while (index < segment.length && /[0-9-]/.test(segment[index])) index += 1
      continue
    }
    let target = ""
    if (segment[index] === "'" || segment[index] === '"') {
      const quote = segment[index]
      let end = index + 1
      while (end < segment.length && segment[end] !== quote) end += 1
      target = segment.slice(index + 1, end)
      index = end + 1
    } else {
      let end = index
      while (end < segment.length && !/[\s|;&<>]/.test(segment[end])) end += 1
      target = segment.slice(index, end)
      index = end
    }
    if (target.length > 0 && !NULL_TARGETS.has(target.toLowerCase())) {
      if (op.includes(">")) outputs.push(target)
      else inputs.push(target)
    }
    clean += " "
  }
  return { clean: clean.trim(), inputs, outputs, heredoc }
}

function findRedirectProblem(analyses: SegmentAnalysis[], workspace: string, policy: Policy): string | undefined {
  for (const item of analyses) {
    for (const target of item.outputs) {
      if (/[*?]/.test(target)) return t("redirectGlob")
      if (/^~/.test(target)) return t("redirectHome")
      const path = resolvePath(target, workspace)
      if (!insideScopes(path, workspace, policy.additionalDirectories)) return t("redirectOutside")
      if (isProtected(path, policy)) return t("protectedPath")
    }
    for (const target of item.inputs) {
      if (/^~/.test(target)) return t("inputHome")
      const path = resolvePath(target, workspace)
      if (!insideScopes(path, workspace, policy.additionalDirectories)) return t("inputOutside")
    }
  }
  return undefined
}

function commandReadPaths(segment: string, shell: ShellKind, workspace: string): string[] {
  const words = segment.trim().split(/\s+/).filter(Boolean)
  const verb = canonicalizeWord(words[0] ?? "", shell)
  if (!READER_VERBS.has(verb) && !READER_VERBS.has(verb.toLowerCase())) return []
  return words
    .slice(1)
    .filter((word) => !word.startsWith("-") && !word.includes("=") && isPathLike(word))
    .map((word) => resolvePath(stripQuotes(word), workspace))
}

const DELETE_VERBS = new Set(["rm", "del", "erase", "rmdir", "unlink", "Remove-Item", "ri", "del"])

// 删除命令的操作数：受保护路径连删除也要询问（Claude 没有这一项，是我们的额外保护）。
export function deleteTargets(part: string): string[] {
  const words = part.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const name = words[0]
  const verb = POWERSHELL_ALIASES[name.toLowerCase()] ?? name
  if (!DELETE_VERBS.has(name) && !DELETE_VERBS.has(verb)) return []
  return words.slice(1).filter((word) => !word.startsWith("-") && !word.startsWith("/"))
}

function isCriticalDelete(part: string): boolean {
  const words = part.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return false
  const name = words[0]
  const rest = words.slice(1).join(" ")
  const powershellName = POWERSHELL_ALIASES[name.toLowerCase()] ?? name
  if (/^remove-item$/i.test(powershellName) && /(?:^|\s)-r(?:ecurse)?(?:\s|$)/i.test(` ${rest} `)) return true
  if (name === "rm" && /(?:^|\s)-[a-zA-Z]*r/.test(rest)) return true
  return false
}

// Claude 的受保护目录里，.claude 的 commands/agents/skills 是例外：那是正常的工作内容。
const PROTECTED_EXCEPTIONS: Record<string, string[]> = {
  ".claude": ["commands", "agents", "skills"],
}

function isProtected(path: string, policy: Policy): boolean {
  const parts = path.split(/[\\/]/).filter(Boolean).map((part) => part.toLowerCase())
  for (let index = 0; index < parts.length; index += 1) {
    const hit = policy.protectedNames.some((name) => name.toLowerCase() === parts[index])
    if (!hit) continue
    const exceptions = PROTECTED_EXCEPTIONS[parts[index]]
    if (exceptions && exceptions.includes(parts[index + 1] ?? "")) continue
    return true
  }
  return false
}

export function pathInsideWorkspace(path: string, workspace: string): boolean {
  return insideWorkspace(path, workspace)
}

export function insideScopes(path: string, workspace: string, additional: string[] = []): boolean {
  return insideWorkspace(path, workspace) || additional.some((dir) => insideWorkspace(path, dir))
}

function insideWorkspace(path: string, workspace: string): boolean {
  const root = resolve(workspace)
  const full = resolve(path)
  return samePath(full, root) || full.toLowerCase().startsWith(`${root.toLowerCase()}${sep}`)
}

export function resolvePath(path: string, workspace: string): string {
  if (/^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("\\\\") || path.startsWith("/")) return resolve(path)
  return resolve(workspace, path)
}

function stripQuotes(word: string): string {
  return word.length > 1 && /^["'].*["']$/.test(word) ? word.slice(1, -1) : word
}

function samePath(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase()
}

export function policyDir(): string {
  return dirname(fileURLToPath(new URL("./policy.json", import.meta.url)))
}
