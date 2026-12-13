// 规则来源分层，对齐 Claude Code 的 settings 层级：
// 企业 > (命令行，Pi 没有扩展命令行参数，留空) > 本地 > 项目 > 用户。
// 规则数组按这个顺序拼接，先命中的先生效；deny 仍然是任意一层命中就拒绝。
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import type { Policy, RuleSets } from "./decide.ts"
import { isLocalePreference, t, type LocalePreference } from "./i18n.ts"
import { isMode, type Mode } from "./modes.ts"

export interface AutoModeConfig {
  environment: string[]
  allow: string[]
  softDeny: string[]
}

interface RawSettings {
  additionalDirectories?: string[]
  defaultMode?: string
  autoMode?: { environment?: string[]; allow?: string[]; soft_deny?: string[] }
  classifierModel?: string
  locale?: string
  protectedNames?: string[]
  rules?: RuleSets
}

export interface Settings {
  policy: Policy
  defaultMode: Mode
  classifierModel?: string
  locale: LocalePreference
  autoMode: AutoModeConfig
  loaded: { name: string; path: string; ok: boolean }[]
  problems: string[]
}

export function settingsPaths(workspace: string, env: NodeJS.ProcessEnv = process.env): { name: string; path: string }[] {
  const list: { name: string; path: string }[] = []
  const managed = env.PI_APPROVAL_MANAGED
  if (managed && managed.trim()) list.push({ name: "enterprise", path: resolve(managed.trim()) })
  list.push({ name: "local", path: join(workspace, ".pi", "approval.local.json") })
  list.push({ name: "project", path: join(workspace, ".pi", "approval.json") })
  list.push({ name: "user", path: join(homedir(), ".pi", "approval.json") })
  // 包内自带默认策略，最弱的一层：没有它，装完包也没有凭证拒绝规则。
  list.push({ name: "package", path: fileURLToPath(new URL("../policy.json", import.meta.url)) })
  return list
}

export function loadSettings(workspace: string, env: NodeJS.ProcessEnv = process.env): Settings {
  const layers: { name: string; path: string; data: RawSettings }[] = []
  const loaded: Settings["loaded"] = []
  const problems: string[] = []
  for (const source of settingsPaths(workspace, env)) {
    let text: string
    try {
      text = readFileSync(source.path, "utf8")
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === "ENOENT") continue
      problems.push(t("settingsUnreadable", { layer: layerName(source.name), path: source.path, error: messageOf(error) }))
      loaded.push({ ...source, ok: false })
      continue
    }
    try {
      layers.push({ ...source, data: JSON.parse(text) as RawSettings })
      loaded.push({ ...source, ok: true })
    } catch (error) {
      problems.push(t("settingsBadJson", { layer: layerName(source.name), path: source.path, error: messageOf(error) }))
      loaded.push({ ...source, ok: false })
    }
  }

  // Scalar overrides stop at the first defined value (including false).
  // Rule lists instead accumulate so a higher layer cannot hide a lower deny.
  const pick = <T>(read: (data: RawSettings) => T | undefined): T | undefined => {
    for (const layer of layers) {
      const value = read(layer.data)
      if (value !== undefined) return value
    }
    return undefined
  }

  const rules: RuleSets = {
    deny: collect(layers, (data) => data.rules?.deny),
    ask: collect(layers, (data) => data.rules?.ask),
    allow: collect(layers, (data) => data.rules?.allow),
  }
  const protectedNames = pick((data) => (data.protectedNames && data.protectedNames.length > 0 ? data.protectedNames : undefined)) ?? []
  // 额外目录按层拼接：声明过一次就生效，重复的去掉。
  const additionalDirectories = [...new Set(collect(layers, (data) => data.additionalDirectories).map((item) => expandDir(item, workspace)))]
  const rawMode = pick((data) => data.defaultMode)
  const defaultMode: Mode = rawMode && isMode(rawMode) ? rawMode : "default"
  if (rawMode && !isMode(rawMode)) problems.push(t("settingsUnknownMode", { mode: rawMode }))
  const rawLocale = pick((data) => data.locale)
  const locale: LocalePreference = rawLocale && isLocalePreference(rawLocale) ? rawLocale : "system"
  if (rawLocale && !isLocalePreference(rawLocale)) problems.push(t("settingsUnknownLocale", { locale: rawLocale }))

  return {
    policy: { protectedNames, additionalDirectories, rules },
    defaultMode,
    classifierModel: pick((data) => data.classifierModel),
    locale,
    autoMode: {
      environment: collect(layers, (data) => data.autoMode?.environment),
      allow: collect(layers, (data) => data.autoMode?.allow),
      softDeny: collect(layers, (data) => data.autoMode?.soft_deny),
    },
    loaded,
    problems,
  }
}

function expandDir(value: string, workspace: string): string {
  const text = value.trim()
  if (text.startsWith("~/")) return resolve(homedir(), text.slice(2))
  if (text === "~") return homedir()
  if (/^[A-Za-z]:[\/]/.test(text) || text.startsWith("\\\\")) return resolve(text)
  return resolve(workspace, text)
}

export interface Layer {
  name: string
  path: string
  ok: boolean
  present: boolean
  data?: RawSettings
}

export function loadLayers(workspace: string, env: NodeJS.ProcessEnv = process.env): Layer[] {
  return settingsPaths(workspace, env).map((source) => {
    let text: string
    try {
      text = readFileSync(source.path, "utf8")
    } catch (error) {
      const code = (error as { code?: string }).code
      return { ...source, ok: code === "ENOENT", present: false }
    }
    try {
      return { ...source, ok: true, present: true, data: JSON.parse(text) as RawSettings }
    } catch {
      return { ...source, ok: false, present: true }
    }
  })
}

function collect(
  layers: { name: string; data: RawSettings }[],
  read: (data: RawSettings) => string[] | undefined,
): string[] {
  return layers.flatMap((layer) => read(layer.data) ?? [])
}

function layerName(name: string): string {
  if (name === "enterprise") return t("layerEnterprise")
  if (name === "local") return t("layerLocal")
  if (name === "project") return t("layerProject")
  if (name === "user") return t("layerUser")
  return name
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
