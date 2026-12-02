import assert from "node:assert/strict"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"

// 测试固定用英文，标签与 Claude 原文一致；真实会话按设置里的 locale 选。
process.env.PI_APPROVAL_LOCALE = "en"
const { default: approval } = await import("../src/index.ts")

const REMEMBER = "Yes, and don't ask again for: "
const workspace = mkdtempSync(join(tmpdir(), "pi-approval-"))
mkdirSync(join(workspace, "approval"), { recursive: true })
copyFileSync(new URL("../policy.json", import.meta.url), join(workspace, "approval", "policy.json"))

// 文案语言由 <ws>/approval/policy.json 的 locale 决定，测试里显式改写，不依赖本机设置。
function setPolicyLocale(locale: "zh" | "en"): void {
  const file = join(workspace, "approval", "policy.json")
  const policy = JSON.parse(readFileSync(file, "utf8")) as { locale?: string }
  writeFileSync(file, JSON.stringify({ ...policy, locale }, null, 2))
}
setPolicyLocale("en")
after(() => rmSync(workspace, { recursive: true, force: true }))

interface Hook {
  tool_call: (event: { toolName: string; input: Record<string, unknown> }, ctx: unknown) => Promise<unknown>
  commands: Record<string, (args: string, ctx: unknown) => Promise<unknown>>
}

function load(): Hook {
  const handlers: Record<string, unknown> = {}
  const commands: Record<string, (args: string, ctx: unknown) => Promise<unknown>> = {}
  approval({
    on: (name: string, handler: unknown) => {
      handlers[name] = handler
    },
    registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => Promise<unknown> }) => {
      commands[name] = command.handler
    },
  } as never)
  return { ...(handlers as unknown as Hook), commands }
}

function context(choice: string | undefined, calls: string[], feedback?: string) {
  return {
    cwd: workspace,
    hasUI: true,
    ui: {
      select: async (prompt: string, options: string[]) => {
        calls.push(prompt)
        assert.ok(options[0] === "Yes" && options[options.length - 1] === "No", JSON.stringify(options))
        return choice
      },
      input: async (prompt: string) => {
        calls.push(`input:${prompt}`)
        return feedback
      },
      notify: () => undefined,
    },
    modelRegistry: {
      getAvailable: () => [],
      find: () => undefined,
      hasConfiguredAuth: () => false,
      complete: async () => {
        throw new Error("测试里不该调用分类器")
      },
    },
  }
}

test("拒绝规则直接挡住读取，不弹询问", async () => {
  const hook = load()
  const calls: string[] = []
  const result = (await hook.tool_call(
    { toolName: "read", input: { path: ".env" } },
    context("Yes", calls),
  )) as { block?: boolean; reason?: string }
  assert.equal(result.block, true)
  assert.match(result.reason ?? "", /Deny rule Read\(\.\/\.env\) matched/)
  assert.equal(calls.length, 0)
})

test("拒绝后留空会结束回合", async () => {
  const hook = load()
  const calls: string[] = []
  const result = (await hook.tool_call(
    { toolName: "bash", input: { command: "git push origin main" } },
    context("No", calls),
  )) as { block?: boolean; terminate?: boolean; reason?: string }
  assert.equal(result.block, true)
  assert.equal(result.terminate, true)
  assert.match(result.reason ?? "", /ending the turn/)
  assert.equal(calls.length, 2)
  assert.match(calls[1], /^input:/)
})

test("拒绝后写一句说明，说明回给模型且回合继续", async () => {
  const hook = load()
  const calls: string[] = []
  const result = (await hook.tool_call(
    { toolName: "bash", input: { command: "rm -rf build" } },
    context("No", calls, "只清理 build 下的缓存"),
  )) as { block?: boolean; terminate?: boolean; reason?: string }
  assert.equal(result.block, true)
  assert.equal(result.terminate, undefined)
  assert.match(result.reason ?? "", /Denied: 只清理 build 下的缓存/)
})

test("规则拒绝不弹窗也不结束回合，模型可以继续", async () => {
  const hook = load()
  const calls: string[] = []
  const result = (await hook.tool_call(
    { toolName: "bash", input: { command: "cat .env" } },
    context("Yes", calls),
  )) as { block?: boolean; terminate?: boolean }
  assert.equal(result.block, true)
  assert.equal(result.terminate, undefined)
  assert.equal(calls.length, 0)
})

test("选 Yes 只放行本次调用", async () => {
  const hook = load()
  const calls: string[] = []
  const result = await hook.tool_call(
    { toolName: "bash", input: { command: "npm view pi-sandbox" } },
    context("Yes", calls),
  )
  assert.equal(result, undefined)
  const again = (await hook.tool_call(
    { toolName: "bash", input: { command: "npm view pi-sandbox" } },
    context("No", calls),
  )) as { block?: boolean }
  assert.equal(again.block, true)
})

test("选 Yes, and don't ask again 会把命令规则写进工作区记忆文件", async () => {
  const hook = load()
  const calls: string[] = []
  const result = await hook.tool_call(
    { toolName: "bash", input: { command: "git clone https://example.com/a.git" } },
    context(REMEMBER + "Bash(git clone *)", calls),
  )
  assert.equal(result, undefined)
  const saved = JSON.parse(readFileSync(join(workspace, ".pi", "approval-grants.json"), "utf8")) as { allow: string[] }
  assert.deepEqual(saved.allow, ["Bash(git clone *)"])

  const other = await hook.tool_call(
    { toolName: "bash", input: { command: "git clone https://example.com/b.git" } },
    context("No", calls),
  )
  assert.equal(other, undefined)
  assert.equal(calls.length, 1)
})

test("工作区内普通读取不弹询问", async () => {
  const hook = load()
  const calls: string[] = []
  const result = await hook.tool_call({ toolName: "read", input: { path: "src/app.ts" } }, context(undefined, calls))
  assert.equal(result, undefined)
  assert.equal(calls.length, 0)
})

test("auto 模式把未放行的动作交给分类器，按判定放行或拦截", async () => {
  const hook = load()
  const calls: string[] = []
  let answer = '{"allow": true, "policy": "ok", "reason": "跑测试没有风险"}'
  const ctx = {
    ...context("Yes", calls),
    modelRegistry: {
      getAvailable: () => [{ provider: "demo", id: "demo-flash" }],
      find: () => undefined,
      hasConfiguredAuth: () => true,
      complete: async () => ({ content: [{ type: "text", text: answer }] }),
    },
  }
  await hook.commands["approval-mode"]("auto", ctx)

  const allowed = await hook.tool_call({ toolName: "bash", input: { command: "npm test" } }, ctx)
  assert.equal(allowed, undefined)
  assert.equal(calls.length, 0)

  answer = '{"allow": false, "policy": "Destructive or Unwanted Actions", "reason": "会把会话前的文件删掉"}'
  const blocked = (await hook.tool_call({ toolName: "bash", input: { command: "npm run clean:all" } }, ctx)) as {
    block?: boolean
    reason?: string
  }
  assert.equal(blocked.block, true)
  assert.match(blocked.reason ?? "", /Classifier blocked［Destructive or Unwanted Actions］/)

  await hook.commands["approval-mode"]("default", ctx)
})

test("设置 zh 后询问文字和选项都是中文", async () => {
  setPolicyLocale("zh")
  process.env.PI_APPROVAL_LOCALE = "zh"
  try {
    const hook = load()
    const seen: string[][] = []
    const ctx = {
      cwd: workspace,
      hasUI: true,
      ui: {
        select: async (_prompt: string, options: string[]) => {
          seen.push(options)
          return options[options.length - 1]
        },
        input: async () => undefined,
        notify: () => undefined,
      },
      modelRegistry: { getAvailable: () => [], find: () => undefined, hasConfiguredAuth: () => false, complete: async () => ({ content: [] }) },
    }
    const result = (await hook.tool_call({ toolName: "bash", input: { command: "git push origin main" } }, ctx)) as {
      block?: boolean
      terminate?: boolean
      reason?: string
    }
    assert.deepEqual(seen[0], ["是", "是，并且不再询问：Bash(git push *)", "是，并切换到 auto 模式", "否"])
    assert.equal(result.terminate, true)
    assert.equal(result.reason, "已拒绝，回合结束")
  } finally {
    process.env.PI_APPROVAL_LOCALE = "en"
    setPolicyLocale("en")
  }
})
