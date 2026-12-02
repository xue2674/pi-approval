import assert from "node:assert/strict"
import { test } from "node:test"
import { MESSAGES, listText, locale, resolveLocale, setLocale, t } from "../src/i18n.ts"
import { decide, emptyGrants, loadPolicy, optionLabel, optionsFor, rememberSession, type Request } from "../src/decide.ts"
import { classifierSystem, buildClassifierPrompt } from "../src/classifier.ts"
import { modeLabel } from "../src/modes.ts"

const policy = loadPolicy()
const workspace = "G:/vscodeProject/pi-custom"

function request(partial: Partial<Request> & Pick<Request, "action">): Request {
  return { workspace, ...partial }
}

test("每条文案中文和英文都有内容", () => {
  for (const [key, entry] of Object.entries(MESSAGES)) {
    assert.ok(entry.zh.trim().length > 0, `${key} 缺中文`)
    assert.ok(entry.en.trim().length > 0, `${key} 缺英文`)
    assert.notEqual(entry.zh, entry.en, `${key} 中英一样，检查是不是漏翻`)
  }
})

test("占位符按语言替换，缺参数时保留原样", () => {
  setLocale("zh")
  assert.equal(t("denyRule", { rule: "Read(./.env)" }), "拒绝规则 Read(./.env) 匹配")
  setLocale("en")
  assert.equal(t("denyRule", { rule: "Read(./.env)" }), "Deny rule Read(./.env) matched")
  assert.equal(t("noUiAsk"), "{reason}. No UI is available, so the prompt cannot be shown; denied")
  setLocale("zh")
})

test("列表连接符跟着语言走", () => {
  setLocale("zh")
  assert.equal(listText(["A", "B"]), "A、B")
  setLocale("en")
  assert.equal(listText(["A", "B"]), "A, B")
  setLocale("zh")
})

test("同一判定在两种语言下只差文案", () => {
  const edit = request({ action: "edit", path: "C:/outside/a.txt" })
  setLocale("zh")
  const zh = decide(edit, policy, emptyGrants())
  setLocale("en")
  const en = decide(edit, policy, emptyGrants())
  setLocale("zh")
  assert.equal(zh.decision, en.decision)
  assert.equal(zh.decision, "ask")
  assert.equal(zh.reason, "工作区外写入")
  assert.equal(en.reason, "Write outside the workspace")
})

test("选项标签两种语言都是四项，键不变", () => {
  const edit = request({ action: "edit", path: "src/app.ts" })
  setLocale("zh")
  const zh = optionsFor(edit, [rememberSession()])
  setLocale("en")
  const en = optionsFor(edit, [rememberSession()])
  setLocale("zh")
  assert.deepEqual(zh.map((item) => item.key), ["yes", "remember", "switchAuto", "no"])
  assert.deepEqual(en.map((item) => item.key), zh.map((item) => item.key))
  assert.equal(zh[0].label, "是")
  assert.equal(en[0].label, "Yes")
  assert.equal(en[3].label, "No")
  assert.equal(en[2].label, "Yes, and switch to auto mode")
  assert.equal(en[1].label, 'Yes, and don\'t ask again for: file edits this session')
  assert.equal(optionLabel("remember", ["Bash(git push *)"]), "是，并且不再询问：Bash(git push *)")
})

test("模式名跟着语言走", () => {
  setLocale("en")
  assert.equal(modeLabel("auto"), "auto (background classifier)")
  setLocale("zh")
  assert.equal(modeLabel("auto"), "auto（后台分类器判定）")
})

test("分类器提示词按语言切换，动作说明结构一致", () => {
  const command = request({ action: "command", command: "npm test", shell: "shell" })
  setLocale("zh")
  assert.match(classifierSystem(), /权限分类器/)
  const zhPrompt = buildClassifierPrompt(command)
  setLocale("en")
  assert.match(classifierSystem(), /coding agent/)
  const enPrompt = buildClassifierPrompt(command)
  setLocale("zh")
  assert.match(zhPrompt, /命令（shell）：npm test/)
  assert.match(enPrompt, /Command \(shell\): npm test/)
  assert.equal(zhPrompt.split("\n").length, enPrompt.split("\n").length)
})

test("语言来源优先级：环境变量 > 设置 > 系统区域", () => {
  assert.equal(resolveLocale("zh", { LANG: "en_US.UTF-8" }), "zh")
  assert.equal(resolveLocale("en", { LANG: "zh_CN.UTF-8" }), "en")
  assert.equal(resolveLocale("system", { LANG: "zh_CN.UTF-8" }), "zh")
  assert.equal(resolveLocale(undefined, { LANG: "en_US.UTF-8" }), "en")
  assert.equal(resolveLocale("system", { LC_ALL: "zh_TW.UTF-8" }), "zh")
  assert.equal(resolveLocale("system", { PI_APPROVAL_LOCALE: "en", LANG: "zh_CN.UTF-8" }), "en")
  assert.equal(resolveLocale("zh", { PI_APPROVAL_LOCALE: "en" }), "en")
  assert.equal(resolveLocale("system", {}), locale() === "zh" ? "zh" : "en")
})
