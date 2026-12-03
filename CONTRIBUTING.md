# Contributing

Issues and pull requests are welcome. The package is also developed inside a private workspace; changes land here either way.

## Setup

```bash
git clone https://github.com/xue2674/pi-approval.git
cd pi-approval
node --test test/*.test.ts
```

No install step and no build. Tests use `node --test` and need Node 20 or newer.

## Layout

- `src/` is the extension. `src/index.ts` is the entry Pi loads.
- `policy.json` is the weakest settings layer, shipped with the package. It holds the default credential deny rules and the protected-path list.
- `test/` mirrors `src/`. Add a test next to the code you change.

## What to know before changing behavior

- The decision order is deny rules, ask rules, critical deletes and protected paths, allow rules, then the mode default. A deny wins over an allow.
- For commands, an allow rule must cover every segment of a compound command. A deny matches if any segment matches.
- `plan` mode refuses edits, writes and commands. Read-only browsing commands are allowed earlier, in `decide()`, so they never reach the mode check.
- The auto-mode classifier fails closed: no model, a failed call, or an unparseable reply all mean deny.

## Checks

Run the tests before opening a pull request. If you add a user-visible behavior, add a sentence to [CHANGELOG.md](CHANGELOG.md) under `[Unreleased]` and a test that fails without your change.

## Loading it in Pi

Pi resolves the package through `pi install`. While developing, point Pi at this checkout. After editing `src/`, restart the Pi session. `/reload` re-imports only the entry file; modules it imports stay cached.
