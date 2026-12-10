# Sleutel: rules for the agents that build the new GUI

The user asked (in Dutch): "Do not lose any functionality, but make the GUIs more thought-out", then sent screenshots of
the settings of two other chat apps: "make and add this, use general terms, rethink the structure: it should work
together, not separated", asked for a live view of multi-agent discussions and a local model for agents, and, last,
a vault of Sleutel's own with migration from Bitwarden, 1Password and the like. Six audits, three designs, two
judges and a checker turned that into one plan: `ux/plan.json` in this folder (principles, nav, components, save rule,
multi-agent, vault, packages). You build ONE package of it, in a git worktree of your own.

Read first, all in this folder (the scratchpad):
- `AGENT-NOTES.md`: the project, the house rules, the test stack, the pretend models.
- `SOLID-DESIGN.md`: how the front end is built (layers, lists handed over by `main.js`, events).
- `ux/plan.json`: read `principles`, `components`, `saveRule`, `nav` and YOUR package (by id) in full; skim the others,
  so that you know what is built next to you and what comes later.
- `ux/reference.md`: the user's requests and the reference screenshots (`../images/*.png`; open them with Read).
- `ux/findings.md`: the findings your package names (search for their ids).

## What a package is
- **Build what the spec says.** Exact texts, ids and behaviour are in the spec; where the spec is silent, follow the
  principles and the components, and the way the code around you already does it. If the spec is wrong or cannot be
  built as written, build the closest thing that keeps its intent and say so in your report.
- **Keep every function.** Every control your package moves, merges or renames must be reachable after it, by mouse,
  keyboard and touch, on a computer and a phone. The package's `keeps` says where each one goes. Prove it:
  `node ux/inventory.js <your worktree> ux/build/<id>/inventory.json` then
  `node ux/compare.js ux/inventory-before.json ux/build/<id>/inventory.json`; nothing may be GONE except the renames
  your package names (paths relative to this folder; run node with `SLEUTEL_RUNNER_URL=http://127.0.0.1:18790
  SLEUTEL_RUNNER_TOKEN=test` set). The inventory only sees some screens: for controls deeper down (sub-pages, editors,
  submenus) write a browser test.
- **Own your files.** Edit only the files your package lists (new files included). CSS goes only right under your
  own marker comment `/* ==== <package id> ==== */` in `index.html` (the foundation package makes the markers;
  if you are the foundation, you make them). Touch `main.js` only where your package says so. If you must touch
  another file, keep the change as small as possible and name it in your report.
- **Tests.** Existing tests that pinned the old structure are changed with your change: change the expectation, keep
  what the test checks, and name each changed test in your report. Delete a test only when the function it checked
  moved and the test moved with it. Every new behaviour gets a test (browser tests in `test/ui/`, Node tests in
  `test/unit/`). Never call a real AI service or use a real key; the test stack has pretend services and keys like
  `AIza-test-key` (Gemini) and `sk-or-test` (OpenRouter). Password-manager files in tests are made up.
- **The layers hold.** No new upward import (`node --test test/arch.test.js` stays green and `KNOWN_UPWARD` does not
  grow). A new module starts with a one-to-three-line comment that says what it is for and gets its
  `<link rel="modulepreload">` line in `index.html`.
- **Data that exists keeps working**: settings, chats and vaults on real devices and on a real server. Read old formats.
- **Texts** the user sees: plain English, short, general terms (never the name of another chat product), no
  exclamation marks; the same word for the same thing everywhere.
- **House style**: no dependencies, no build step, no TypeScript; small functions and plain objects; comments are
  English sentences that say why; lines up to about 160 characters.

## Checks (from the root of YOUR worktree; all must pass before you commit)
```bash
S=/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad
$S/tools/node_modules/.bin/eslint -c $S/split/eslint.config.js web/app      # 0 errors
node --test test/arch.test.js
node --test test/unit/*.test.js
node --test api/test/*.test.js api/test/unit/*.test.js runner/test/spec.test.js runner/test/egress.test.js
SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=3 test/ui/*.test.js
```
- The machine has 4 processors and two agents build at the same time: run the single test file you work on while you
  work, and the whole browser set once at the end. A browser test that times out gets one more run before you
  conclude anything; report flaky tests by name.
- Never run `runner/test/e2e.test.js`, never start a runner, never touch Docker, never run `install.sh`.

## Look at what you built
- Screenshots of every page or menu your package touches, at 1280x860 and 390x844, in the dark and the light theme,
  in `ux/build/<id>/` (deviceScaleFactor 1). `ux/shots.js <worktree> <dir>` makes the standard set; write your own
  small script for the rest (copy the pattern of `ux/shots.js`: it uses `test/ui/lib.js`). Look at each screenshot
  with Read. Compare with `ux/before/*.png`.
- Keep `page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'))` in your scripts.

## Commit
In your worktree, on the branch it is on, when every check passes. One or a few commits. The message says what
changed for the person who uses Sleutel and ends with these two lines (after a blank line):
```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_014bbyztD6LN11VWVZzMCcm8
```
`git add -A && git -c user.name=Claude -c user.email=noreply@anthropic.com commit -F <message file>`.
Never push, never switch branches, never touch `/home/user/sleutel` or another worktree.
