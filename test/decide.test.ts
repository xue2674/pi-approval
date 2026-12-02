import assert from "node:assert/strict"
import { test } from "node:test"
import {
  decide,
  deleteTargets,
  emptyGrants,
  grantRule,
  grantRules,
  loadPolicy,
  optionLabel,
  optionsFor,
  remember,
  rememberSession,
  type Request,
} from "../src/decide.ts"
import { applyMode } from "../src/modes.ts"
import { homedir } from "node:os"

const workspace = "G:/vscodeProject/pi-custom"
const policy = loadPolicy()

function request(partial: Partial<Request> & Pick<Request, "action">): Request {
  return { workspace, ...partial }
}

test("同一份策略文件给出四类样例", () => {
  const samples: Request[] = [
    request({ action: "read", path: "src/app.ts" }),
    request({ action: "write", path: "C:/outside/file.txt" }),
    request({ action: "command", command: "rm -rf /tmp/app", shell: "shell" }),
    request({ action: "command", command: "git push origin main", shell: "shell" }),
  ]
  const again = samples.map((item) => ({ ...item, shell: item.shell === "shell" ? "powershell" as const : item.shell }))
  const left = samples.map((item) => decide(item, policy).decision)
  const right = again.map((item) => decide(item, policy).decision)
  assert.deepEqual(left, ["allow", "ask", "ask", "ask"])
  assert.deepEqual(right, left)
})

test("凭证由路径拒绝规则挡住，读取工具和 shell 读取命令都一样", () => {
  assert.equal(decide(request({ action: "read", path: ".env" }), policy).decision, "deny")
  assert.equal(decide(request({ action: "command", command: "cat .env", shell: "shell" }), policy).decision, "deny")
  assert.equal(decide(request({ action: "command", command: "cat .env.local", shell: "shell" }), policy).decision, "deny")
  assert.equal(decide(request({ action: "command", command: "Get-Content .env", shell: "powershell" }), policy).decision, "deny")
  assert.equal(decide(request({ action: "command", command: "cat < .env", shell: "shell" }), policy).decision, "deny")
  const home = homedir().replace(/\\/g, "/")
  assert.equal(decide(request({ action: "command", command: `cat ${home}/.ssh/config`, shell: "shell" }), policy).decision, "deny")
  assert.equal(decide(request({ action: "command", command: "cat src/app.ts", shell: "shell" }), policy).decision, "allow")
})

test("拒绝规则优先于允许规则", () => {
  const custom = { ...policy, rules: { ...policy.rules, allow: ["Read(./.env)", "Read(./src/**)"] } }
  assert.equal(decide(request({ action: "read", path: ".env" }), custom).decision, "deny")
  assert.equal(decide(request({ action: "read", path: "src/app.ts" }), custom).decision, "allow")
})

test("允许规则可以把工作区外读取放行", () => {
  const custom = { ...policy, rules: { ...policy.rules, allow: ["Read(C:/outside/**)"] } }
  assert.equal(decide(request({ action: "read", path: "C:/outside/a.txt" }), custom).decision, "allow")
  assert.equal(decide(request({ action: "read", path: "C:/other/a.txt" }), custom).decision, "ask")
})

test("受保护路径和关键删除不因会话记忆自动放行", () => {
  const grants = emptyGrants()
  assert.equal(decide(request({ action: "edit", path: ".bashrc" }), policy, grants).decision, "ask")

  const remove = request({ action: "command", command: "rm -rf /", shell: "shell" })
  remember("remember", remove, grants)
  assert.equal(decide(remove, policy, grants).decision, "ask")
  assert.equal(decide(request({ action: "command", command: "Remove-Item -Recurse C:\\temp\\app", shell: "powershell" }), policy).decision, "ask")
  assert.equal(decide(request({ action: "read", path: ".bashrc" }), policy, grants).decision, "ask")
})

test("记住改文件后，普通编辑不再询问", () => {
  const grants = emptyGrants()
  const edit = request({ action: "edit", path: "src/app.ts" })
  remember("remember", edit, grants)
  assert.equal(decide(edit, policy, grants).decision, "allow")
  assert.equal(decide(request({ action: "write", path: "src/other.ts" }), policy, grants).decision, "allow")
  assert.equal(decide(request({ action: "edit", path: ".bashrc" }), policy, grants).decision, "ask")
})

test("命令保存成前缀规则，另一个 git clone 也不用再问", () => {
  const grants = emptyGrants()
  const first = request({ action: "command", command: "git clone https://example.com/a.git", shell: "shell" })
  remember("remember", first, grants, grantRules(first, policy, grants))
  assert.deepEqual(grants.allow, ["Bash(git clone *)"])
  assert.equal(grantRule(first), "Bash(git clone *)")
  assert.equal(decide(first, policy, grants).decision, "allow")
  assert.equal(decide(request({ action: "command", command: "git clone https://example.com/b.git", shell: "shell" }), policy, grants).decision, "allow")
  assert.equal(decide(request({ action: "command", command: "git push origin main", shell: "shell" }), policy, grants).decision, "ask")
})

test("PowerShell 命令保存成 PowerShell 规则", () => {
  const grants = emptyGrants()
  const remove = request({ action: "command", command: "Copy-Item a.txt b.txt", shell: "powershell" })
  remember("remember", remove, grants, grantRules(remove, policy, grants))
  assert.deepEqual(grants.allow, ["PowerShell(Copy-Item *)"])
  assert.equal(decide(remove, policy, grants).decision, "allow")
  assert.equal(decide(request({ action: "command", command: "Copy-Item a.txt b.txt", shell: "shell" }), policy, grants).decision, "ask")
})

test("选项按 Claude 原文排，没有记忆项时不出现第 2 项", () => {
  const command = request({ action: "command", command: "git push", shell: "shell" })
  const keys = (items: { key: string }[]) => items.map((item) => item.key)
  const labels = (items: { label: string }[]) => items.map((item) => item.label)
  assert.deepEqual(keys(optionsFor(command, [])), ["yes", "switchAuto", "no"])
  assert.deepEqual(labels(optionsFor(command, [])), [optionLabel("yes"), optionLabel("switchAuto"), optionLabel("no")])
  assert.deepEqual(keys(optionsFor(command, ["git push *"])), ["yes", "remember", "switchAuto", "no"])
  assert.deepEqual(labels(optionsFor(command, ["git push *"]))[1], optionLabel("remember", ["git push *"]))
  assert.deepEqual(keys(optionsFor(command, [], false)), ["yes", "no"])
  const edit = request({ action: "edit", path: "src/app.ts" })
  assert.deepEqual(keys(optionsFor(edit, [rememberSession()])), ["yes", "remember", "switchAuto", "no"])
})

test("工作区内只读查看命令不询问", () => {
  const browse: Request[] = [
    request({ action: "command", command: "cd .tmp-codex && grep -rn x .", shell: "shell" }),
    request({ action: "command", command: "git status && git log --oneline -5", shell: "shell" }),
    request({ action: "command", command: "ls notes/", shell: "shell" }),
    request({ action: "command", command: "Get-ChildItem . 2>&1", shell: "powershell" }),
    request({ action: "command", command: "echo hi 2>/dev/null", shell: "shell" }),
    request({ action: "command", command: "echo hi 1>&2", shell: "shell" }),
    request({ action: "command", command: "ls notes/*.ts", shell: "shell" }),
    request({ action: "command", command: "find . -name '*.ts'", shell: "shell" }),
    request({ action: "command", command: "ls |& head -3", shell: "shell" }),
    request({ action: "command", command: "timeout 30 ls", shell: "shell" }),
    request({ action: "command", command: "nice -n 5 ls", shell: "shell" }),
    request({ action: "command", command: "stdbuf -oL ls", shell: "shell" }),
    request({ action: "command", command: "nohup ls", shell: "shell" }),
    request({ action: "command", command: "xargs grep -n foo", shell: "shell" }),
    request({ action: "command", command: "timeout 30 git status", shell: "shell" }),
    request({ action: "command", command: "grep foo . > out.txt", shell: "shell" }),
    request({ action: "command", command: "cat <<EOF\nrm -rf /\nEOF", shell: "shell" }),
  ]
  for (const item of browse) assert.equal(decide(item, policy).decision, "allow", item.command)
})

test("普通输出重定向只在越界、家目录和通配符时询问", () => {
  const cases: Request[] = [
    request({ action: "command", command: "echo hi > notes/out.txt", shell: "shell" }),
    request({ action: "command", command: "echo hi >> notes/out.txt", shell: "shell" }),
    request({ action: "command", command: "ls > C:/outside/out.txt", shell: "shell" }),
    request({ action: "command", command: "ls > ~/out.txt", shell: "shell" }),
    request({ action: "command", command: "ls > *.txt", shell: "shell" }),
    request({ action: "command", command: "echo hi > .bashrc", shell: "shell" }),
  ]
  assert.equal(decide(cases[0], policy).decision, "allow")
  assert.equal(decide(cases[1], policy).decision, "allow")
  assert.equal(decide(cases[2], policy).decision, "ask")
  assert.equal(decide(cases[3], policy).decision, "ask")
  assert.equal(decide(cases[4], policy).decision, "ask")
  assert.equal(decide(cases[5], policy).decision, "ask")
})

test("后台 & 也按分隔符拆开", () => {
  const background = request({ action: "command", command: "sleep 1 & ls", shell: "shell" })
  assert.equal(decide(background, policy).decision, "ask")
  assert.equal(decide(request({ action: "command", command: "ls & ls notes/", shell: "shell" }), policy).decision, "allow")
})

test("只读名单外的命令仍询问", () => {
  const writes: Request[] = [
    request({ action: "command", command: "git clone https://example.com/a.git", shell: "shell" }),
    request({ action: "command", command: "find . -delete", shell: "shell" }),
    request({ action: "command", command: "find . -exec rm {} \\;", shell: "shell" }),
    request({ action: "command", command: "cat $(whoami)", shell: "shell" }),
    request({ action: "command", command: "ls `pwd`", shell: "shell" }),
    request({ action: "command", command: "cat ../outside.txt", shell: "shell" }),
    request({ action: "command", command: "cat ~/.gitconfig", shell: "shell" }),
    request({ action: "command", command: "git branch -D feature", shell: "shell" }),
    request({ action: "command", command: "find . -name *.ts", shell: "shell" }),
    request({ action: "command", command: "cd packages/api && git status", shell: "shell" }),
    request({ action: "command", command: "file -m magic.bin data.txt", shell: "shell" }),
    request({ action: "command", command: "which -i node", shell: "shell" }),
    request({ action: "command", command: "sort f.txt -o out.txt", shell: "shell" }),
    request({ action: "command", command: "cat \\\\server\\share\\file", shell: "powershell" }),
    request({ action: "command", command: "sed -i s/a/b/ f.ts", shell: "shell" }),
    request({ action: "command", command: "npm view pi-sandbox", shell: "shell" }),
    request({ action: "command", command: "xargs -n1 grep foo", shell: "shell" }),
    request({ action: "command", command: "nohup rm -rf build", shell: "shell" }),
    request({ action: "command", command: "timeout 30 git clone https://example.com/a.git", shell: "shell" }),
  ]
  for (const item of writes) assert.equal(decide(item, policy).decision, "ask", item.command)
})

test("只读查看不受会话记忆影响", () => {
  const grants = emptyGrants()
  assert.equal(decide(request({ action: "command", command: "ls", shell: "shell" }), policy, grants).decision, "allow")
})

test("允许规则要覆盖每一段，才能整条放行", () => {
  const grants = { ...emptyGrants(), allow: ["Bash(npm view *)"] }
  const allowed = "npm view a && npm view b"
  assert.equal(decide(request({ action: "command", command: allowed, shell: "shell" }), policy, grants).decision, "allow")
  for (const command of ["npm view a && node build.js", "npm view a | sh", "npm view a && git clone https://example.com/a.git"]) {
    assert.equal(decide(request({ action: "command", command, shell: "shell" }), policy, grants).decision, "ask", command)
  }
})

test("Bash(cd *) 不再替后面的段背书", () => {
  const grants = { ...emptyGrants(), allow: ["Bash(cd *)"] }
  assert.equal(
    decide(request({ action: "command", command: "cd notes && node build.js", shell: "shell" }), policy, grants).decision,
    "ask",
  )
})

test("cd 之后的 git 命令即使已授予 git 规则也仍询问", () => {
  const grants = { ...emptyGrants(), allow: ["Bash(git push *)"] }
  assert.equal(
    decide(request({ action: "command", command: "cd notes && git push origin main", shell: "shell" }), policy, grants).decision,
    "ask",
  )
})

test("复合命令给每个需要放行的段各存一条规则", () => {
  assert.deepEqual(grantRules(request({ action: "command", command: "npm view a && cat b", shell: "shell" }), policy), [
    "Bash(npm view *)",
  ])
  assert.deepEqual(
    grantRules(request({ action: "command", command: "npm view a && node build.js", shell: "shell" }), policy),
    ["Bash(npm view *)", "Bash(node *)"],
  )
  assert.equal(grantRule(request({ action: "command", command: "cd notes && git push origin main", shell: "shell" }), policy), "Bash(git push *)")
  assert.equal(grantRule(request({ action: "command", command: "npm view a && cat b", shell: "shell" }), policy), "Bash(npm view *)")
  assert.equal(grantRule(request({ action: "command", command: "git clone https://example.com/a.git", shell: "shell" }), policy), "Bash(git clone *)")
  assert.deepEqual(grantRules(request({ action: "command", command: "Get-ChildItem | Select-Object Name", shell: "powershell" }), policy), [])
})

test("复合命令的规则跳开已覆盖的段，取真正没覆盖的那一段", () => {
  const grants = { ...emptyGrants(), allow: ["Bash(cat *)"] }
  const command = "cat README.md > /dev/null && touch .tmp-x"
  assert.equal(grantRule(request({ action: "command", command, shell: "shell" }), policy, grants), "Bash(touch *)")
  assert.equal(grantRule(request({ action: "command", command, shell: "shell" }), policy), "Bash(cat *)")
})

test("删受保护路径也要询问，普通文件删除不受影响", () => {
  const bash = (command: string) => request({ action: "command", command, shell: "shell" })
  assert.equal(decide(bash("rm -f .bashrc"), policy, emptyGrants()).decision, "ask")
  assert.equal(decide(bash("rm -f .gitignore"), policy, emptyGrants()).decision, "ask")
  assert.equal(decide(bash("rm -f .env"), policy, emptyGrants()).decision, "ask")
  assert.equal(decide(bash("rm -f notes/tmp.md"), policy, emptyGrants()).decision, "ask")
  assert.equal(deleteTargets("rm -rf .bashrc notes/").includes(".bashrc"), true)
  assert.deepEqual(deleteTargets("ls -la"), [])
})

test("受保护目录：.vscode/.idea/.husky/.claude 写入要询问，.claude 的 commands/agents/skills 例外", () => {
  const write = (path: string) => {
    const item = request({ action: "write", path })
    return applyMode(decide(item, policy, emptyGrants()), item, "acceptEdits")
  }
  for (const name of [".vscode/settings.json", ".idea/workspace.xml", ".husky/pre-commit", ".claude/settings.json"]) {
    const result = write(`${workspace}/${name}`)
    assert.equal(result.decision, "ask", name)
    assert.equal(result.reason, "受保护路径仍询问", name)
  }
  assert.equal(write(`${workspace}/.claude/skills/x/SKILL.md`).decision, "allow")
  assert.equal(write(`${workspace}/.claude/commands/run.md`).decision, "allow")
})

test("bypassPermissions 下删除受保护路径仍询问", () => {
  const request1 = request({ action: "command", command: "rm -f .bashrc", shell: "shell" })
  const decided = decide(request1, policy, emptyGrants())
  assert.equal(applyMode(decided, request1, "bypassPermissions").decision, "ask")
})

test("额外工作目录里的读取按工作区对待", () => {
  const extra = process.platform === "win32" ? "C:\extra-scope" : "/extra-scope"
  const scoped = { ...policy, additionalDirectories: [extra] }
  const read = request({ action: "read", path: `${extra}/notes.txt` })
  assert.equal(decide(read, scoped, emptyGrants()).decision, "allow")
  assert.equal(decide(read, policy, emptyGrants()).decision, "ask")
})
