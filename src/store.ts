import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

export interface GrantFile {
  allow: string[]
}

export function grantsPath(workspace: string): string {
  return join(workspace, ".pi", "approval-grants.json")
}

export function loadGrantRules(workspace: string): string[] {
  const file = grantsPath(workspace)
  if (!existsSync(file)) return []
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as Partial<GrantFile>
    if (!Array.isArray(data.allow)) return []
    return data.allow.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
  } catch {
    return []
  }
}

export function saveGrantRule(workspace: string, rule: string): void {
  const file = grantsPath(workspace)
  const current = loadGrantRules(workspace)
  if (current.some((item) => item === rule)) return
  const next: GrantFile = { allow: [...current, rule] }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, "utf8")
}

export function nextGrantRules(workspace: string, rule: string): string[] {
  const current = loadGrantRules(workspace)
  return current.some((item) => item === rule) ? current : [...current, rule]
}
