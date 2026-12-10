# Sleutel: rules for the agents that fix the review findings

A dozen reviewers went through the whole of Sleutel and reproduced about a hundred defects. The findings are sorted
into packages; you get one package. Your brief is `fix/<PACKAGE>.md` in the same folder as this file: the full text
of every finding (where, scenario, evidence, a proposed fix), sometimes the reviewer's design notes and summary.

Read first: `AGENT-NOTES.md` (the project, the house rules, the test stack) and `SOLID-DESIGN.md` (how the front end
is built since the restructuring: layers, lists handed over by `main.js`, events). Both are in this folder.

## What a fix is

- **Cure the cause.** The proposed fix in the brief is a suggestion by someone who had less time than you. If a
  better cure exists (one that also closes the neighbouring holes), take it and say why. If a finding turns out to be
  wrong or already cured by the restructuring, prove that with a test and report it; do not "fix" what is not broken.
- **Reproduce first, then fix, then show it is gone.** Every finding you fix gets a test that fails before your
  change and passes after it:
  - logic that needs no screen: a Node test (`node --test`), next to the other unit tests (see "Where tests live");
  - behaviour in the page: a browser test in `test/ui/<area>.test.js` (helpers in `test/ui/lib.js`, pretend models in
    `test/mock/server.js`; read two existing test files before you write one);
  - the API: `api/test/*.test.js`; the runner: `runner/test/*.test.js`.
  The reviewers' own scripts are in `agents/<number>/` in this folder (the brief names the number). They were
  written against the old one-file page on a private stack; use them as a recipe, not as a test to copy blindly.
- **Line numbers in the brief** are those of the old one-file `index.html` (commit 638bdb8). The code now lives in
  modules under `web/app/`. Find it by name: `grep -rn "function writeChatsLocal" web/app`. To read the old lines:
  `git show 638bdb8:index.html | sed -n '900,920p'`.
- **Keep the structure.** New logic goes into small functions in the layer where it belongs; logic without a screen
  into modules that touch neither the DOM nor `localStorage`. No new upward import (`node --test test/arch.test.js`
  must stay green and `KNOWN_UPWARD` must not grow). A new module starts with a one-to-three-line comment that says
  what it is for and is added to the `<link rel="modulepreload">` lines of `index.html`.
- **Behaviour changes on purpose now**, but only where a finding asks for it. Everything else stays as it is. Tests
  that pinned the old, wrong behaviour (the characterization tests were written before the fixes) must be changed
  along with the fix: change the expectation, keep the test, and name each such test in your report.
- **Tests marked todo.** The people who wrote the characterization tests marked a test `todo` wherever the page
  does the wrong thing today (the test states what should happen and fails). List them with
  `grep -n "todo" test/ui/*.test.js api/test/*.test.js`. If one describes a defect in your package, cure it, remove
  the todo mark so the test counts, and name it in your report. Their bug lists are in `fix/TEST-BUGS.md`.
- **Text the user sees**: plain English sentences in the tone of the existing texts; no jargon, no exclamation
  marks. A message that reports a failure says what happened and what the user can do.
- **Data that exists must keep working.** Chats, settings, vaults and server files written by the current version are
  on real devices and on a real server. A fix may change a format only with code that still reads the old one, and
  you test exactly that (old data in, new code, nothing lost).
- **House style**: no dependencies, no build step, no TypeScript; functions and plain objects; comments are English
  sentences that say why; long lines are fine (up to about 160 characters).
- Stay inside the files your task names where you can. Other agents fix other packages at the same moment in their
  own worktrees and everything is merged afterwards; `main.js`, `index.html`, `test/arch.test.js` and `testhook.js`
  are touched by many: add your lines, do not reorder or reformat what is there.

## Checks (run from the root of YOUR worktree, all must pass before you commit)

```bash
S=/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad
$S/tools/node_modules/.bin/eslint -c $S/split/eslint.config.js web/app      # 0 errors
node --test test/arch.test.js                                                # layers, preload list
node --test test/unit/*.test.js                                                       # front-end logic under Node (if the folder exists)
node --test api/test/*.test.js runner/test/*.test.js                                           # back end from outside (the runner's Docker test is skipped without SLEUTEL_E2E=1; leave it skipped)
node --test api/test/unit/*.test.js                                                            # the parts of the API one by one (and runner/test/unit/*.test.js when that folder exists)
SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/*.test.js   # browser tests (name the files: this Node does not take a folder)
```

- The machine is shared with many agents and is slow. A browser test that times out gets one more run before you
  conclude anything. Run the single file you are working on (`node --test test/ui/<file>`) while you work and the
  whole set once at the end.
- To look at the page yourself: `bash $S/agent-stack.sh <your number> <your worktree>` (see AGENT-NOTES.md); stop it
  when you are done (`bash $S/agent-stack.sh <your number> stop`).
- Commit in your worktree on the branch it is on, one commit per finding or per group of findings that share a
  cure: `git add -A && git -c user.name=Claude -c user.email=noreply@anthropic.com commit -m "<what was wrong for the
  user, and what changed>"`. Never push, never switch branches, never touch `/home/user/sleutel` or another worktree.

## What you return

Per finding: fixed / not a defect / not fixed (why), the cure in two sentences, the test that proves it (file and
test name), and anything a user will notice. Then: tests you changed because they pinned old behaviour, every edit
outside your package, defects you saw but left alone, and the exact results of the checks (numbers of tests passed
and failed, not "all green").
