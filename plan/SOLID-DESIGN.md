# Sleutel front end: the SOLID restructuring (design for the agents that carry it out)

The owner asked for the code to follow the SOLID principles. The front end was one 4,400-line script in
`index.html`. Step one is done and committed on branch `solid`: the script was split mechanically into 78 native ES
modules under `web/app/` (nothing but moves; imports/exports computed from scopes). Step two, which this document
describes, turns the moved code into a structure that actually follows the principles. It is done by several agents
at once, each on its own package of files, each in its own git worktree.

Read `AGENT-NOTES.md` (same folder as this file) first: the project, the house rules, the test stack.

## What "SOLID" means here (plain JavaScript modules, no classes needed, no dependencies, no build step)

- **S, one reason to change.** A module does one thing and its first lines say what. A function that does five
  things in a row becomes five named steps. Logic that needs no screen (building a request, reading a stream event,
  judging a command) lives in modules that touch neither the DOM nor `localStorage`, so Node can import and test them.
- **O, open for extension.** Adding a provider, a request format, a tool for the model, a + menu entry, a pill, a
  slash command, a Settings page or a kind of block in a reply means writing a new module and adding it to a list in
  `main.js`, not editing an `if/else` chain in a central function.
- **L, substitutable.** Everything that plays the same role has the same shape and can stand in for the others:
  the three request formats, the tools, the menu entries. The caller never asks "which one are you?".
- **I, small interfaces.** A part receives only what it needs (a function, three fields), not a whole feature.
- **D, depend on abstractions.** Lower layers never import higher ones. The send loop does not import the privacy
  mask or the sandbox; the + menu does not import the features. Instead the lower module exposes a way to be given
  things (`setX([...])`, or an event to listen to), and `main.js`, the composition root, hands them over.

### The layers (enforced by `test/arch.test.js`; run `node --test test/arch.test.js`)

```
core/              settings, storage, state shared by the app, sync, events. Knows nothing of the screen.
chat/              talking to the models: providers, request formats, the send loop. May import core.
ui/  files/        the general parts of the screen; files made from a reply. May import core and chat.
features/ sandbox/ what Sleutel can do. May import everything below (and each other, sparingly).
main.js            the composition root: imports everything, hands features to the generic parts, starts the app.
testhook.js        test-only; may import anything.
```

`test/arch.test.js` holds `KNOWN_UPWARD`: the 75 imports that still point up after the mechanical split. Your job
includes removing the ones in your package: fix the import, then delete its line from that list (the test fails if a
listed import is gone but still listed, and if a new upward import appears). The goal of the whole effort: an empty list.

### The two tools for turning an upward import around

1. **A list set by `main.js`** when the lower module needs to *ask* the higher ones for something, in a fixed order:
   ```js
   // ui/modes.js (generic): knows what a pill is, not which features exist
   let pills = [];
   export function setPills(list) { pills = list; }
   export function renderModes() { ... for (const make of pills) for (const p of [].concat(make(ctx) || [])) draw(p); }

   // features/plan.js: exports its own pill
   export const planPill = () => S.planMode && { text: 'Work plan', title: '...', remove() { S.planMode = false; } };

   // main.js
   setPills([projectPill, saveTokensPill, planPill, councilPill, computerPill, comparePill, maskPill, webPill, skillPills, connectorPills]);
   ```
   The order of every such list in `main.js` must reproduce today's order exactly (menu entries, pills, slash
   commands, Settings pages, painters, steps of the send loop). Do not use numeric priorities or registration at
   import time: order must be readable in one place.
2. **An event** (`core/events.js`: `on(name, fn)`, `emit(name, ...args)`, synchronous, handlers run in the order they
   were added) when the lower module only needs to *tell* that something happened and does not care who listens:
   ```js
   // core/sync.js
   emit('notice', 'Sync is paused: ...');        // was: toast('...')
   // main.js
   on('notice', toast);
   ```
   Name events after what happened (`'chats-changed'`), not after what the listener should do (`'render'`).
   `core/events.js` is created by the "core" package; if you need it before that package is merged, create the same
   file with exactly this content (identical files merge cleanly):
   ```js
   // A notice board: one part of the app says that something happened, and the parts that asked to hear about it
   // are told, in the order they asked. The teller does not know who listens.
   const listeners = new Map();
   export function on(name, fn) { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(fn); return () => { const l = listeners.get(name), i = l.indexOf(fn); if (i > -1) l.splice(i, 1); }; }
   export function emit(name, ...args) { for (const fn of (listeners.get(name) || []).slice()) fn(...args); }
   ```

## Rules for every package

- **No change in behaviour.** What the user sees, the text of every message and label, the order of things on
  screen, what is stored, and every request that leaves the browser (URL, headers, JSON body) stay the same. The
  browser tests compare requests. Where the old code has a quirk you would rather not reproduce, reproduce it anyway
  and mention it in your report, unless it is whitespace at the very start or end of the system text.
- You are improving structure, not fixing bugs or adding features. If you find a bug, leave the behaviour and report it.
- Stay in your package (the list of files your task gives you). Other agents are changing the other files at the same
  moment, and everything is merged afterwards. If you must touch a file outside your package (for example to export
  something), keep that edit to a few lines and list it in your report. `main.js` and `test/arch.test.js` are edited
  by every package: add your own block there, do not reorder or reformat what is there.
- House style: no dependencies, no build step, no TypeScript, no classes unless they earn it. Functions and plain
  objects. Comments are plain English sentences that say why. Lines up to about 160 characters; the existing code
  uses long lines and you need not reflow code you only move. Text the user sees stays exactly as it is.
- New module: starts with a comment of one to three lines that says what it is for. Add it to the
  `<link rel="modulepreload">` lines of `index.html` (the arch test checks this) in a sensible place.
- Shared state lives in `app` (`core/app.js`) and settings in `S` (`core/settings.js`); keep using them.
- Keep `window.__sl` (in `testhook.js`) working: the tests use it. If you rename or move something it exposes,
  update `testhook.js` so the same property names keep working.
- Work in small steps and run the checks after each: a missing import only fails when that line runs.

## Checks (run them from the root of YOUR worktree)

```bash
S=/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad
$S/tools/node_modules/.bin/eslint -c $S/split/eslint.config.js web/app          # must report 0 errors (no-undef catches a missing import)
node --test test/arch.test.js                                                    # layers, preload list
SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/*.test.js   # browser tests, incl. the sandbox (name the files: this Node does not take a folder)
```
- The browser tests start their own servers on free ports and serve the page of the worktree they are run from.
- This machine is shared with a dozen other agents. If a browser test times out, run it again once before you
  conclude that you broke something.
- Other agents are writing more browser tests right now in `/home/user/sleutel/test/ui/` (the unsplit page). Before
  you finish, copy the `*.test.js` files that exist there and that your worktree lacks into your `test/ui/` and run
  them (`cp -n /home/user/sleutel/test/ui/*.test.js test/ui/`), then DELETE those copies again: do not commit them.
  A copied test that fails may also fail on the commit you started from; check that (`git stash` or a second look
  at `$S/wt-base`, a read-only checkout of the starting commit) before you blame your change, and report what you found.
- To look at the page yourself: `bash $S/agent-stack.sh <your number> <your worktree>` (see AGENT-NOTES.md).
- Commit in your worktree, on the branch it is on, when the checks pass: `git add -A && git -c user.name=Claude
  -c user.email=noreply@anthropic.com commit -m "<what and why>"`. Never push, never switch branches, never touch
  `/home/user/sleutel` or another agent's worktree.

## What you return

A report: what you changed (modules created, moved, removed; the lists and events you introduced, with their
shapes), which `KNOWN_UPWARD` lines you removed and which of your package remain and why, every edit outside your
package, quirks you reproduced, bugs you noticed but left alone, and the exact results of the three checks.
