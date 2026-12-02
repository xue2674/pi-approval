import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { loadSettings, settingsPaths } from "../src/settings.ts"

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "pi-approval-settings-"))
  mkdirSync(join(dir, ".pi"), { recursive: true })
  mkdirSync(join(dir, "approval"), { recursive: true })
  return dir
}

function write(path: string, value: unknown): void {
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value), "utf8")
}

test("规则按企业、本地、项目顺序拼接，先命中的先生效", () => {
  const workspace = scratch()
  const enterprise = join(workspace, "enterprise.json")
  try {
    write(enterprise, { rules: { deny: ["Bash(npm publish *)"], allow: ["Read(**/*.md)"] } })
    write(join(workspace, "approval", "policy.json"), { rules: { deny: ["Bash(git push *)"], ask: ["Edit(./src/**)"] } })
    write(join(workspace, ".pi", "approval.local.json"), { rules: { allow: ["Bash(npm test)"] } })
    const settings = loadSettings(workspace, { PI_APPROVAL_MANAGED: enterprise })
    const deny = settings.policy.rules?.deny ?? []
    assert.deepEqual(deny.slice(0, 2), ["Bash(npm publish *)", "Bash(git push *)"])
    assert.ok(deny.includes("Read(./.env)"), "包内默认拒绝规则排在最后")
    assert.deepEqual(settings.policy.rules?.ask, ["Edit(./src/**)"])
    assert.deepEqual(settings.policy.rules?.allow, ["Read(**/*.md)", "Bash(npm test)"])
    assert.deepEqual(settings.loaded.map((item) => item.name), ["enterprise", "local", "project", "package"])
    assert.deepEqual(settings.problems, [])
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
})

test("标量取优先级最高的一层，坏 JSON 只记问题不中断", () => {
  const workspace = scratch()
  try {
    write(join(workspace, "approval", "policy.json"), { defaultMode: "acceptEdits", classifierModel: "p/project", protectedNames: ["x.json"] })
    write(join(workspace, ".pi", "approval.local.json"), { defaultMode: "auto", protectedNames: ["y.json"] })
    const settings = loadSettings(workspace, {})
    assert.equal(settings.defaultMode, "auto")
    assert.equal(settings.classifierModel, "p/project")
    assert.deepEqual(settings.policy.protectedNames, ["y.json"])
    assert.deepEqual(settings.problems, [])

    write(join(workspace, ".pi", "approval.local.json"), "{ 不是 JSON")
    const broken = loadSettings(workspace, {})
    assert.equal(broken.defaultMode, "acceptEdits")
    assert.equal(broken.problems.length, 1)
    assert.match(broken.problems[0], /本地层不是合法 JSON/)
    assert.equal(broken.loaded.find((item) => item.name === "local")?.ok, false)

    write(join(workspace, ".pi", "approval.local.json"), { defaultMode: "yolo" })
    const unknown = loadSettings(workspace, {})
    assert.equal(unknown.defaultMode, "default")
    assert.match(unknown.problems[0], /defaultMode 不认识：yolo/)
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
})

test("没有项目配置时只剩包内默认，缺文件不报问题", () => {
  const workspace = scratch()
  try {
    const settings = loadSettings(workspace, {})
    assert.deepEqual(settings.loaded.map((item) => item.name), ["package"])
    assert.ok((settings.policy.rules?.deny ?? []).includes("Read(./.env)"))
    assert.deepEqual(settings.policy.rules?.ask, [])
    assert.ok(settings.policy.protectedNames.includes(".bashrc"))
    assert.equal(settings.defaultMode, "default")
    assert.deepEqual(settings.problems, [])
    assert.deepEqual(settingsPaths(workspace, {}).map((item) => item.name), ["local", "project", "user", "package"])
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
})

test("额外工作目录按层合并并展开 ~", () => {
  const workspace = scratch()
  try {
    write(join(workspace, "approval", "policy.json"), { additionalDirectories: ["sub", "~/dotfiles"] })
    write(join(workspace, ".pi", "approval.local.json"), { additionalDirectories: ["sub", "other"] })
    const dirs = loadSettings(workspace).policy.additionalDirectories ?? []
    assert.equal(dirs.length, 3)
    assert.ok(dirs.some((dir) => dir.endsWith("other")))
    assert.ok(dirs.some((dir) => dir.endsWith("dotfiles")))
    assert.ok(dirs.some((dir) => dir.includes("sub")))
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
})
