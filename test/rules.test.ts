import assert from "node:assert/strict"
import { test } from "node:test"
import { commandRuleMatches, networkRuleMatches, parseRule, pathRuleMatches, toolRuleMatches } from "../src/rules.ts"

const WS = process.platform === "win32" ? "G:\\work\\proj" : "/work/proj"
const OUTSIDE = process.platform === "win32" ? "G:\\etc\\a.ts" : "/etc/a.ts"

function need(raw: string) {
  const rule = parseRule(raw)
  assert.ok(rule, `rule should parse: ${raw}`)
  return rule
}

test("路径前缀：/ 是项目根，// 是文件系统根", () => {
  assert.equal(pathRuleMatches(need("Edit(/src/**)"), `${WS}/src/a.ts`, WS), true)
  assert.equal(pathRuleMatches(need("Edit(/src/**)"), OUTSIDE, WS), false)
  const rootFile = process.platform === "win32" ? "\\tmp\\x" : "/tmp/x"
  assert.equal(pathRuleMatches(need("Read(//tmp/x)"), rootFile, WS), true)
})

test("路径前缀：./ 和裸路径都相对工作区", () => {
  assert.equal(pathRuleMatches(need("Read(./docs/*.md)"), `${WS}/docs/a.md`, WS), true)
  assert.equal(pathRuleMatches(need("Read(docs/*.md)"), `${WS}/docs/a.md`, WS), true)
  assert.equal(pathRuleMatches(need("Read(./*.env)"), `${WS}/a.env`, WS), true)
})

test("WebFetch(domain:) 匹配域名和子域，不放行无关域名", () => {
  assert.equal(networkRuleMatches(need("WebFetch(domain:example.com)"), "https://example.com/a"), true)
  assert.equal(networkRuleMatches(need("WebFetch(domain:example.com)"), "https://api.example.com/a"), true)
  assert.equal(networkRuleMatches(need("WebFetch(domain:example.com)"), "https://evil.com/example.com"), false)
  assert.equal(networkRuleMatches(need("WebFetch(domain:*.corp.example.com)"), "https://ci.corp.example.com/x"), true)
})

test("工具规则：裸名字、*、以及 mcp__server__tool 通配", () => {
  assert.equal(toolRuleMatches(need("Agent(Plan)"), "plan"), false)
  assert.equal(toolRuleMatches(need("mcp__puppeteer"), "mcp__puppeteer"), true)
  assert.equal(toolRuleMatches(need("mcp__puppeteer__*"), "mcp__puppeteer__navigate"), true)
  assert.equal(toolRuleMatches(need("mcp__puppeteer__*"), "mcp__other__navigate"), false)
})

test("命令通配：空格决定边界", () => {
  assert.equal(commandRuleMatches(need("Bash(ls*)"), "lsof", "shell"), true)
  assert.equal(commandRuleMatches(need("Bash(ls *)"), "lsof", "shell"), false)
  assert.equal(commandRuleMatches(need("Bash(git * main)"), "git checkout main", "shell"), true)
  assert.equal(commandRuleMatches(need("Bash(* --version)"), "npm --version", "shell"), true)
})
