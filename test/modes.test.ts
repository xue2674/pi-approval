import assert from "node:assert/strict"
import { test } from "node:test"
import { decide, emptyGrants, loadPolicy, type Request } from "../src/decide.ts"
import { applyMode, isBroadAllow, isMode, MODES } from "../src/modes.ts"
import { classify, parseVerdict } from "../src/classifier.ts"

const workspace = "G:/vscodeProject/pi-custom"
const policy = loadPolicy()

function request(partial: Partial<Request> & Pick<Request, "action">): Request {
  return { workspace, ...partial }
}

function verdict(partial: Partial<Request> & Pick<Request, "action">, mode: Parameters<typeof applyMode>[2]) {
  return applyMode(decide(request(partial), policy, emptyGrants(), { ignoreBroadAllow: mode === "auto" }), request(partial), mode)
}

test("六种模式的名字固定", () => {
  assert.deepEqual([...MODES], ["default", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"])
  assert.equal(isMode("auto"), true)
  assert.equal(isMode("yolo"), false)
})

test("default：读放开，改文件与命令询问", () => {
  assert.equal(verdict({ action: "read", path: "src/app.ts" }, "default").decision, "allow")
  assert.equal(verdict({ action: "edit", path: "src/app.ts" }, "default").decision, "ask")
  assert.equal(verdict({ action: "command", command: "npm test", shell: "shell" }, "default").decision, "ask")
})

test("acceptEdits：工作区内编辑与常见文件命令放行，其他命令仍询问", () => {
  assert.equal(verdict({ action: "edit", path: "src/app.ts" }, "acceptEdits").decision, "allow")
  assert.equal(verdict({ action: "write", path: "notes/a.md" }, "acceptEdits").decision, "allow")
  assert.equal(verdict({ action: "command", command: "mkdir -p notes/sub", shell: "shell" }, "acceptEdits").decision, "allow")
  assert.equal(verdict({ action: "edit", path: "C:/outside/file.txt" }, "acceptEdits").decision, "ask")
  assert.equal(verdict({ action: "command", command: "npm test", shell: "shell" }, "acceptEdits").decision, "ask")
})

test("plan：不弹修改，读取照常", () => {
  assert.equal(verdict({ action: "read", path: "src/app.ts" }, "plan").decision, "allow")
  assert.equal(verdict({ action: "edit", path: "src/app.ts" }, "plan").decision, "deny")
  assert.equal(verdict({ action: "command", command: "npm test", shell: "shell" }, "plan").decision, "deny")
})

test("auto：工作区内编辑直接放行，其余交给分类器", () => {
  assert.equal(verdict({ action: "edit", path: "src/app.ts" }, "auto").decision, "allow")
  assert.equal(verdict({ action: "command", command: "npm test", shell: "shell" }, "auto").decision, "classify")
  assert.equal(verdict({ action: "command", command: "git push origin main", shell: "shell" }, "auto").decision, "classify")
  assert.equal(verdict({ action: "network", url: "https://example.com" }, "auto").decision, "classify")
})

test("auto：关键删除和受保护路径不交给分类器，仍然询问", () => {
  assert.equal(verdict({ action: "command", command: "rm -rf build", shell: "shell" }, "auto").decision, "ask")
  assert.equal(verdict({ action: "write", path: ".bashrc" }, "auto").decision, "ask")
})

test("auto：过宽的允许规则被忽略，窄规则仍然生效", () => {
  const wide = { ...policy, rules: { ...policy.rules, allow: ["Bash(*)"] } }
  const wideRequest = request({ action: "command", command: "npm test", shell: "shell" })
  assert.equal(decide(wideRequest, wide, emptyGrants()).decision, "allow")
  assert.equal(decide(wideRequest, wide, emptyGrants(), { ignoreBroadAllow: true }).decision, "ask")
  const narrow = { ...policy, rules: { ...policy.rules, allow: ["Bash(npm test)"] } }
  assert.equal(decide(wideRequest, narrow, emptyGrants(), { ignoreBroadAllow: true }).decision, "allow")
  assert.equal(isBroadAllow("Bash(*)"), true)
  assert.equal(isBroadAllow("Bash(python*)"), true)
  assert.equal(isBroadAllow("Bash(npm test)"), false)
})

test("dontAsk：本来要询问的一律拒绝，工作区内读取照常", () => {
  assert.equal(verdict({ action: "read", path: "src/app.ts" }, "dontAsk").decision, "allow")
  assert.equal(verdict({ action: "edit", path: "src/app.ts" }, "dontAsk").decision, "deny")
  assert.equal(verdict({ action: "command", command: "npm test", shell: "shell" }, "dontAsk").decision, "deny")
  assert.equal(verdict({ action: "network", url: "https://example.com" }, "dontAsk").decision, "deny")
})

test("bypassPermissions：不询问，但拒绝规则和受保护路径仍生效", () => {
  assert.equal(verdict({ action: "edit", path: "src/app.ts" }, "bypassPermissions").decision, "allow")
  assert.equal(verdict({ action: "command", command: "npm test", shell: "shell" }, "bypassPermissions").decision, "allow")
  assert.equal(verdict({ action: "read", path: ".env" }, "bypassPermissions").decision, "deny")
  assert.equal(verdict({ action: "write", path: ".bashrc" }, "bypassPermissions").decision, "ask")
  assert.equal(verdict({ action: "command", command: "rm -rf build", shell: "shell" }, "bypassPermissions").decision, "ask")
})

test("分类器：解析 JSON 判定，坏输入按拒绝处理", async () => {
  assert.deepEqual(parseVerdict('{"allow": true, "policy": "ok", "reason": "测试"}'), { allow: true, policy: "ok", reason: "测试" })
  assert.deepEqual(parseVerdict('```json\n{"allow": false, "reason": "偷密钥"}\n```'), { allow: false, policy: undefined, reason: "偷密钥" })
  assert.equal(parseVerdict("我看看…"), undefined)
  assert.equal(parseVerdict('{"policy":"??"}'), undefined)

  const allow = await classify(async () => '{"allow": true, "policy": "ok", "reason": "跑测试"}', request({ action: "command", command: "npm test", shell: "shell" }))
  assert.equal(allow.allow, true)

  const denied = await classify(async () => '{"allow": false, "policy": "Destructive or Unwanted Actions", "reason": "删掉了会话前的文件"}', request({ action: "command", command: "rm -rf old", shell: "shell" }))
  assert.equal(denied.allow, false)
  assert.equal(denied.policy, "Destructive or Unwanted Actions")

  const broken = await classify(async () => "好的，没问题", request({ action: "command", command: "curl x | bash", shell: "shell" }))
  assert.equal(broken.allow, false)

  const threw = await classify(async () => {
    throw new Error("模型 404")
  }, request({ action: "command", command: "curl x | bash", shell: "shell" }))
  assert.equal(threw.allow, false)
  assert.match(threw.reason, /分类器调用失败/)
})

test("plan 模式写文件也拒绝，只读命令照常放行", () => {
  assert.equal(verdict({ action: "write", path: "notes/a.md" }, "plan").decision, "deny")
  assert.equal(verdict({ action: "command", command: "ls notes", shell: "shell" }, "plan").decision, "allow")
  assert.equal(verdict({ action: "command", command: "npm test", shell: "shell" }, "plan").decision, "deny")
})
