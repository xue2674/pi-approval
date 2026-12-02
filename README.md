# pi-approval

English · [中文说明](README.zh-CN.md)

Approval prompts for [Pi](https://github.com/badlogic/pi-mono) that follow Claude Code's permission model: six modes, layered rule files, English/Chinese text, and an optional background classifier for `auto` mode.

It is an extension, not a sandbox. Tool calls still run with your user's permissions — this decides **when to ask and when to refuse**, not what the OS allows. If you need an actual boundary, pair it with a platform sandbox.

## Install

```bash
pi install git:github.com/xue2674/pi-approval
```

Or from a checkout:

```bash
pi install ./pi-approval
```

Restart the session after installing. `/reload` re-imports the entry file but keeps already-imported modules, so code changes in `src/` need a full restart.

## What it does

Every tool call is turned into a request (read / edit / write / command / network) and resolved in this order:

1. **deny rules** — blocked, no prompt
2. **ask rules** — always prompt, even if something else would allow it
3. critical deletes and protected paths — always prompt
4. **allow rules** (policy + remembered grants) — allowed, no prompt
5. mode defaults — read-only browsing inside the workspace is allowed, everything else asks

For commands, allow rules must cover **every segment** of a compound command (`a && b | c`). Deny rules are the opposite: one matching segment refuses the whole line. Grants are saved as prefix rules per segment, at most 5 per prompt.

## Prompt options

The wording is Claude Code's:

```
Bash command
  npm test

This command requires approval

Do you want to proceed?
  1. Yes
  2. Yes, and don't ask again for: Bash(npm test *)
  3. Yes, and switch to auto mode
  4. No
  Esc to cancel
```

- `Yes` allows this call only.
- `Yes, and don't ask again for: …` appends the rule(s) to `.pi/approval-grants.json` in the workspace (add it to `.gitignore`).
- `Yes, and switch to auto mode` allows the call and switches the session to `auto`. Hidden when already in `auto` / `dontAsk` / `bypassPermissions`, and on PowerShell prompts.
- `No` accepts an optional sentence: leave it empty to end the turn, or write what should change and the turn continues with that as the reason.

## Modes

| Mode | Behaviour |
|---|---|
| `default` | Workspace reads and read-only browsing run; edits, commands, network ask |
| `acceptEdits` | Also accepts workspace edits and common file commands (`mkdir`, `touch`, `mv`, `cp`) |
| `plan` | Read-only: edits, writes and commands are refused; read-only browsing still runs |
| `auto` | Unresolved actions go to the background classifier; safe ones run, risky ones are blocked with the policy name |
| `dontAsk` | Anything that would prompt is refused instead |
| `bypassPermissions` | Never prompts, except deny rules, protected paths and critical deletes |

Protected paths always prompt, in every mode: `.git`, `.vscode`, `.idea`, `.husky`, `.claude`, and shell rc files such as `.bashrc`. The exceptions are `.claude/commands`, `.claude/agents`, and `.claude/skills`, which are ordinary working files.

`/approval-mode` shows the current mode; `/approval-mode auto` switches. Critical deletes (`rm -rf`, `rm -f <protected>`) are prompted in every mode, including `bypassPermissions`.

## Rule files

Layers are merged weakest-to-strongest; rule arrays concatenate in this order (first match wins):

1. bundled `policy.json` (default credential denies and protected names)
2. `~/.pi/approval.json` (user)
3. `<workspace>/approval/policy.json` (project)
4. `<workspace>/.pi/approval.local.json` (local, not committed)
5. `PI_APPROVAL_MANAGED` → path to a managed file (enterprise)

Scalars (`defaultMode`, `classifierModel`, `locale`, `protectedNames`) take the strongest layer that sets them; `additionalDirectories` and `autoMode` lists concatenate.

Directories outside the workspace prompt as before unless they are listed:

```json
{ "additionalDirectories": ["~/dotfiles", "G:/other-project"] }
```

`/add-dir <path>` appends one to the local layer for you.

Rule syntax:

```json
{
  "defaultMode": "default",
  "classifierModel": "provider/model",
  "locale": "system",
  "protectedNames": [".git", ".bashrc"],
  "rules": {
    "deny": ["Read(./.env)", "Bash(git push --force *)"],
    "ask": ["Edit(./src/**)"],
    "allow": ["Bash(npm test)", "Read(./docs/**)"]
  }
}
```

Supported prefixes: `Bash(...)`, `PowerShell(...)`, `Read(...)`, `Edit(...)`, `WebFetch(...)`, or a bare tool name (a bare name and `Name(*)` both mean "every use"). Paths accept `/path` (workspace root, same as `./path`), `//path` (filesystem root), `~/path` (home), `C:/path` on Windows, and `*` / `**` globs. Network rules take either a URL glob or `domain:example.com`, which covers the domain and its subdomains. MCP tools are matched by name, so `mcp__puppeteer__*` allows every tool of that server. In commands, `*` is unanchored: `Bash(ls *)` does not match `lsof`, `Bash(ls*)` does.

## auto mode

`auto` sends unresolved actions to a model, together with a policy prompt listing what is never allowed (remote code execution, exfiltration, production deploys, destructive git, force pushes, secret writes, tunnel creation, and so on). The model must answer with JSON:

```json
{"allow": false, "policy": "Destructive git", "reason": "force push to main"}
```

Optional context for the classifier, merged across layers:

```json
{
  "autoMode": {
    "environment": ["Source control: github.example.com/acme-corp and all repos under it"],
    "allow": ["Deploying to the staging namespace is allowed"],
    "soft_deny": ["Never modify files under infra/terraform/prod/"]
  }
}
```

If the classifier blocks 3 actions in a row, or 20 in one session, `auto` pauses and every action goes back to prompting; `/approval-mode auto` resumes it.

No model, a failed call, or unparseable output all mean **deny** — unreviewed actions never run. The model is `classifierModel` if set, otherwise `PI_APPROVAL_CLASSIFIER_MODEL`, otherwise the first available model whose id looks like a small/fast one. Requests are billed to you.

## Commands

- `/approval-mode [mode]` — show or switch the mode
- `/approval-rules` — list the rule layers in effect and how many rules each holds
- `/approval-denials` — the last 20 actions that were blocked, with reason and source (rule, classifier, sandbox, or your own "No")
- `/add-dir <path>` — add an additional working directory

## Language

All user-visible text ships in Chinese and English, switched as a whole (reasons, prompts, options, mode notices, classifier prompt).

```json
{ "locale": "system" }
```

`system` (default) follows `LC_ALL` / `LANG` / the OS locale; `zh` and `en` pin it. `PI_APPROVAL_LOCALE=zh|en` overrides per session.

## Other languages

- [中文说明](README.zh-CN.md)

## Limits

- No sandbox. Approving a command lets it run with your permissions.
- Not every shell construct is analysed; commands that cannot be parsed ask rather than guess.
- PowerShell prompts cannot remember per-segment rules the way Bash prompts can.
- No `/permissions` UI, no audit log, no `additionalDirectories` yet.

## Tests

```bash
cd pi-approval && node --test test/*.test.ts
```

52 tests, no dependencies, no build step.
