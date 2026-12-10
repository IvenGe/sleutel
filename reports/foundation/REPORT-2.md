# foundation: build report (resumed run)

# Foundation package: report

Branch `gui-foundation` (made from `solid`), worktree `scratchpad/gui/foundation`. There are eleven commits, and the checks passed at each one.

- The earlier agent made the first six commits (steps 1 to 8, including 7 and 10). I reviewed them and kept them.
- I made steps 9, 11 and 12, and two commits of corrections.
- Writing `ux/build/foundation/REPORT.md` was refused by the tool, so this report is only here.

| Commit | What |
|---|---|
| bc57456 | (1) Tokens, the new Settings CSS, the kit of controls, the package markers in index.html |
| 7e824c9 | (2) Icons: sun, moon, monitor, bell, storage |
| 8419ba0 | (3) ui/settings-save.js, the one write path; writeSettingsLocal says whether the browser kept the write |
| 8f56886 | (4) ui/dialog.js: Settings opens over the page and gives the focus back to its opener |
| c845875 | (5, 6, 8) Wiring, markup, save rule: no Save and no Cancel, every change saved as it is made |
| d1b8461 | (7, 10) Seventeen pages in four groups, the phone page list, the stubs of later packages |
| 82b026e | (9) The doors: openSettingsAt and openKeyFor, every key door lands on its field |
| 3b32621 | Corrections: the kit CSS for ui/controls.js (the four gaps), empty lists, the stale-form data loss |
| d665ae1 | (11) Wiring: settings-replaced repaints the open page, reply-done, the notify and idle-lock stubs |
| f3e4d9c | (12) Tests: settings-save, settings-doors, start |
| 20f97a8 | Corrections: a door right after a close keeps its field, a mark lasts its time, the phone list fits two lines |

## What was built, per part of the spec

1. **Tokens and CSS (bc57456)**
   - The sizes, radii and state colours of the plan on `:root`, for dark and light.
   - The new Settings CSS: the shell, the rail with group headings, and the phone page list (`#settings.is-index`, `#setBack`).
   - Also the sticky page head with `is-scrolled`, the sections, rows, key fields, the foot and the flash.
   - The kit for ui/controls.js, between `/* ==== kit: ui/controls.js ==== */` and `/* ==== end of the kit ==== */`.
   - The markers for the packages of waves 2 to 4, from `/* ==== models-keys ==== */` to `/* ==== vault-lock ==== */`.
   - The chat row's ⋯ keeps its place in the row. It shows on hover or focus, and always on touch screens.
2. **Icons (7e824c9).** sun, moon, monitor, bell and storage, added to core/icons.js.
3. **Write path (8419ba0)**
   - ui/settings-save.js provides `saveSetting` and `bindField`.
   - The foot texts:
     - 'Saved: <label>' with Undo for 10 s;
     - 'Saved on this device. It syncs when your server can be reached.';
     - 'Not saved: browser storage is full.' with Storage.
   - `markUnsaved` and `clearUnsaved` handle typed keys.
   - core/save.js returns what writeSettingsLocal returns.
   - Without a lock, passwords are never written to local storage.
4. **Focus (8f56886).** ui/dialog.js `showModal(dialog, opener)`. When the dialog closes, the focus goes back to the opener. If the opener is gone, it goes to the message box on a computer, and nowhere on a phone.
5. **Wiring (c845875).** The gear and the key hint open Settings; X, Done and Esc close it. Esc first puts back a field's saved value, or closes an open menu.
6. **Markup (c845875)**
   - Added: `#setBack`; `.set-wrap` holding `nav#setTabs` and `#setBody`; the static blocks marked `data-part`; the new foot; `#startHint`.
   - Removed: `#setCancel`, the hidden `#fTheme` and `hr.rule`.
7. **Pages (d1b8461)**
   - ui/settings-pages.js is written anew. Every export is kept, and these are added: `repaintOpenPage`, `PAGE_ALIAS` (memory to personal, auto to computer, privacy to security), `pageWith` and `refreshPart`.
   - The rail is one Tab stop. The arrows, Home and End move the focus; Enter or Space opens the page.
   - The five long pages get a section index, built only when the page has two or more sections in sight.
   - Boxes say what they draw (`holds`), and the fills run together (`Promise.all`).
   - A section is hidden when it has no filled box or only empty ones.
   - `when()` hides a page, and its group heading when the group is empty.
   - An unknown or hidden page id shows General.
8. **Save rule (c845875)**
   - fName, fSystem, fMax (clamped), fTitles and fFiles go through bindField. Text saves 400 ms after typing stops, on blur, on Enter and on close; switches save at once.
   - Keys are saved through Check key or Enter, with Save anyway after a failed check and a question when a key field is emptied.
   - A typed key that is not saved puts a dot on its page and shows 'Unsaved: OpenAI key' with Discard and Save key.
   - Closing then asks 'Discard the OpenAI key you typed?' with Discard and Keep editing.
   - A close from code keeps the typed key and says 'Key not saved'.
9. **Doors (82b026e)**
   - `openSettingsAt(target)` waits for the fills, then scrolls to the target, focuses it and flashes it. If the target is missing it uses the target's section, and failing that the top of the page.
   - `openKeyFor(p)` in ui/settings.js:
     - 'local' goes to fLocal;
     - a service goes to `key-<p>`;
     - an added AI goes to its row;
     - an added AI that is gone goes to the form to add one.
   - Users of openKeyFor: the model menu, the key hint, Send without a ready service, Multi-agent, Save tokens, Canvas and the image card.
   - ui/settings.js hands on openSettingsAt, so chat/send.js still reaches Settings only through ui/settings.js. KNOWN_UPWARD is unchanged.
   - The gear opens General, or the page list on a phone. While no service has a key, it opens the Anthropic key field instead.
   - The test hook gains openSettingsAt, openKeyFor, pageWith, refreshPart and an `app` getter.
10. **Page list (d1b8461)**
    - The 17 pages are defined in main.js (`setSettingsPages`) under App, AI, Automation and Data & privacy. Account shows only while the account syncs.
    - The later packages get stub modules and stub exports: features/glance.js, notify.js, storage-page.js, archived.js, vault.js, vault-import.js, vault-formats.js and sandbox/secrets.js. Every stub is used in main.js and has its preload line.
    - The agent programs moved to Computer (sandbox/agents.js). Models & keys lost the Providers / Harnesses switch.
11. **Wiring (d665ae1)**
    - `on('settings-replaced', repaintOpenPage)` is added last, after ensureModel.
    - `emit('reply-done', chat.id)` is the last line of runAssistant, and notifyReplyDone hears it.
    - `on('data-changed', notifyTaskResults)`.
    - `wireNotify()` and `wireIdleLock()` run at the start. The stubs do nothing until their packages come.
12. **Tests (f3e4d9c).** See "Tests added" below.

**Corrections (3b32621), after reviewing the earlier work**
- **The kit CSS for ui/controls.js.** I read the file with `git -C scratchpad/gui/parts show HEAD:web/app/ui/controls.js` and did not copy it into the branch. Every class it draws has CSS. The four gaps are closed:
  1. A `.btn` icon beside its words: `.btn{display:inline-flex;align-items:center;gap:6px}`, `.btn > svg` and `.btn[hidden]{display:none}`.
  2. The list header aligned with its columns:
     - `.set-list` is a grid, and each row and the header is a `subgrid` row;
     - a plain-grid declaration comes first, for browsers without subgrid;
     - on a phone, `.set-list{display:block}` and each row places name, detail, column and actions with grid areas.
  3. `.set-row.is-stacked .set-row-ctl > .meter-row{flex:1 1 100%}`.
  4. `.key-status{display:block}` with an inline svg. On a phone the mark stays at the start of the words, and Save anyway follows the words.
- **Empty boxes.** A box whose children are all hidden now counts as empty, so its section stays hidden. This is what ui/controls.js leaves when a list has no rows and no empty line: a hidden wrapper.
- **The stale-form data loss (settings-stale-form).**
  - A text field that kept the focus while another device changed the same setting wrote its old value back on blur.
  - bindField's commit now saves only what was typed since the field last showed the setting.
  - The two-browser test proves the fix; it fails when the old file is put back.

**Corrections (20f97a8), found by running the tests under load and by looking at the screenshots**
- **ui/dialog.js reopen race.**
  - The browser sends a dialog's close event a moment after the close.
  - A door right after Settings closed reopened it in that moment. The late close event then ran the new opening's listener, whose opener was the field that still had the focus in the closed dialog, and moved the focus there.
  - This showed as a flaky door test: the focus landed on key-openai instead of key-gemini.
  - Now each dialog has one close listener. A close event that arrives while the dialog is open again is ignored, and a field of the dialog itself is never taken as its opener.
- **Flash timer.** A part marked again within 1200 ms kept the timer of the first mark, which cut the second mark short. The old timer is cleared now.
- **Phone page list.** The rows shrank to 56 px inside the scrolling list, so the two-line description of Modes ran into the next row. Fixed with `.set-tab{flex:none}`.

## Deviations and why

- **`.set-tab{flex:none}`** is not in the plan's CSS. Without it the flex column shrinks every row to its min-height, and a two-line description runs over the next row (Modes at 390 px).
- **ui/dialog.js keeps one close listener per dialog**, instead of one per opening. The behaviour is otherwise the same; the change is needed for the reopen race.
- **bindField's commit saves only typed values.** The plan's rule is kept (paintFields skips the focused field and any field with a pending timer). This guard is added on top, so a focused field never writes back an old value.
- **An "empty" box** includes a box whose element children are all hidden, to match how ui/controls.js hides an empty list.
- **The kit list layout** uses CSS subgrid (with a plain-grid fallback) to align the header. The plan gave no rule for it.
- I know of no other deviation from the plan. The texts are the plan's.

## Tests changed (existing tests changed with the change)

| File | Test | What changed | Why |
|---|---|---|---|
| test/ui/claude.test.js | a person with a key of their own: Claude is called at api.anthropic.com itself, never through the site | The check now says 'Key works and is saved. 2 models available.'; Done closes | A key is saved by its check; there is no Save changes |
| test/ui/claude.test.js | a server with neither road: Claude needs a key like every other service, and nothing says it is included | Enter in #key-openai checks and saves the key; Done closes | Same |
| test/ui/menus.test.js | the constant PLUS_END (used by the + menu tests) | The Settings line's sub-text is now 'Models and keys, memory, appearance, privacy' | The plan's new text for that line |
| test/ui/menus.test.js | 'Settings: the pages in the order of their tabs, what stands on each, and whether changes wait for Save', renamed to 'Settings: the pages in their groups and what stands on each' | Reads every page with its group, its sections in sight and the foot; no Cancel and no hidden theme list | Pages in groups; no Save or Cancel |
| test/ui/menus.test.js | without the server Settings has no Account page, and asking for that page shows General | Expects the sixteen other pages | Seventeen pages, Account only while syncing |
| test/ui/menus.test.js | Settings › Models & keys: Show keys, and the Check button and the presets of the local model | The presets check and save; the test puts the settings back | Every change is saved as it is made |
| test/ui/services.test.js | Found on this computer: two cards with a key field, and the menu names neither service before it is added | No Providers / Harnesses switch | The switch is gone; agent programs are on Computer |
| test/ui/services.test.js | Gemini: a key Google refuses says so; a good key adds its chat models, newest first, and a message goes to Gemini | Done closes Settings (no Save changes) and leaves alone a key that has no field | Save rule |
| test/ui/services.test.js | Detect: a model server that lets this page in can be used as the local model; one that does not is named with what to do | No Providers / Harnesses count | The switch is gone |
| test/ui/services.test.js | Harnesses: what an environment brings and what Detect finds on the sandbox computer, each with a terminal | Moved to test/ui/computer-page.test.js, with the same checks on the Computer page | The agent programs moved to Computer |
| test/ui/sidebar.test.js | with "Name chats automatically" off, a chat keeps the start of its first message and the model is not asked | Unchecking saves at once; no 'Changes saved' toast; Done closes | Save rule |
| test/ui/sidebar.test.js | the instructions of a project go to the model with every message, after the general instructions | The instructions are on Personalization (#tab-personal); Done saves what was typed | Page list; save rule |
| test/ui/sidebar.test.js | a private chat is not in the file of exported chats | Export is on Data controls (#tab-data) | Page list |
| test/ui/sidebar.test.js | the menu of a chat: its entries, the keyboard, and how it closes | The ⋯ is checked by its opacity (0, then 1 on hover) instead of being hidden | The ⋯ keeps its place in the row (plan) |

The Harnesses test is the only one taken out of its file: its function moved to Computer, and the test moved with it.

## Tests added

- **test/ui/computer-page.test.js**
  - 'Harnesses: what an environment brings and what Detect finds on the sandbox computer, each with a terminal' (moved from services.test.js).
  - 'Computer and Scheduled tasks are two pages, and Shared links is on Data controls'.
- **test/ui/settings-save.test.js (13 tests)**
  - Browser storage full: the settings are not kept, and passwords are never stored without encryption.
  - The focus goes back to the opener, or to the message box when the opener is gone.
  - A switch saves at once, with Undo.
  - A text field saves 400 ms after typing stops, on blur, on Enter and on close; Esc puts back the saved value.
  - Longest Claude reply is clamped.
  - Undo works, and is dropped when another device's settings arrive.
  - Storage full: the foot says Not saved and offers Storage.
  - A typed key: the dot, Discard and Save key, and X asks (Esc keeps editing).
  - A close from code keeps the typed key and says Key not saved.
  - **The two-browser stale-form test:** 'what another device changed survives: B changes the theme while A has Settings open, A receives it, then changes its name, and both changes are kept'. B also changes the instructions and the Gemini key, while A has the focus in the instructions.
  - No Save and no Cancel; Done closes.
  - Settings kept before this version still work: keys, local address, connectors, memory, and the lock after a reload and an unlock.
  - No page errors.
- **test/ui/settings-doors.test.js (13 tests)**
  - The model menu doors: OpenAI, DeepSeek and the local model.
  - The key hint.
  - The doors of Multi-agent, Save tokens, Canvas and the image card.
  - A door that waits for the fill (Gemini, OpenRouter).
  - The fallback to the section, then to the top of the page.
  - Old page ids.
  - The phone page list and the back button.
  - The repaint after an environment edit or a task's Run.
  - **'a door right after Settings closed keeps its field focused, and closing gives the focus back to what opened Settings'** (fails without 20f97a8).
  - **'a field that a door marks again while its mark still shows keeps the new mark its full time'** (fails without 20f97a8).
  - No page errors.
- **test/ui/start.test.js:** 'the page starts without a page error and wires everything, on a computer and on a phone'.

## Files touched outside the package list

None.
- The 53 files changed against solid are exactly the package's file list.
- The CSS in index.html is only in the foundation's own blocks.
- ui/controls.js and core/passwords.js are not created and not imported.
- The preload lines of core/secrets.js and ui/menu.js and their neighbours are identical to solid's (solid lines 758-780 match lines 980-1002 now).

## compare.js output (GONE, MOVED, NEW)

The command was `node ux/compare.js ux/inventory-before.json ux/build/foundation/inventory.json ux/build/foundation/renames.json`, with 8 renames in renames.json. The inventory was taken again on 20f97a8, with the same output.

The renames:
- 'button SettingsMemory, usage and costs, appearance, voice, scheduled tasks' -> 'button SettingsModels and keys, memory, appearance, privacy'
- 'select Appearance' -> 'button Dark'
- 'button Memory' -> 'button Personalization'
- 'button Automation' -> 'button Computer'
- 'button Privacy & data' -> 'button Security'
- 'button Cancel' -> 'button Discard'
- 'button Providers (2)' -> 'button Detect'
- 'button Harnesses (0)' -> 'button Detect'

```
GONE: in no screen any more (0)

MOVED or also elsewhere (25)
  input:text Your name   settings: tab-general  ->  settings: tab-personal
  textarea Instructions for every chat   settings: tab-general  ->  settings: tab-personal
  input:checkbox Read replies aloud automatically   settings: tab-general  ->  settings: tab-voice
  select LanguageAutomaticEnglish (US)English (UK)Dutch (Belgium)Dutch (Netherlands)French (Belgium   settings: tab-general  ->  settings: tab-voice
  select Reading speedSlowNormalA bit fasterFastVery fast   settings: tab-general  ->  settings: tab-voice
  select Speech to textAutomaticBrowserOpenAI (your key)   settings: tab-general  ->  settings: tab-voice
  input:checkbox Use memory in new chats   settings: tab-memory  ->  settings: tab-personal
  button Add something to remember   settings: tab-memory  ->  settings: tab-personal
  input:checkbox Use the computer in chats   settings: tab-auto  ->  settings: tab-computer
  select Ask before a command runs   settings: tab-auto  ->  settings: tab-computer
  button Terminal   settings: tab-auto  ->  settings: tab-computer
  button Turn internet off   settings: tab-auto  ->  settings: tab-computer
  button Use   settings: tab-auto  ->  settings: tab-computer
  button Edit   settings: tab-auto  ->  settings: tab-computer
  button New environment   settings: tab-auto  ->  settings: tab-computer
  button From a Git repository   settings: tab-auto  ->  settings: tab-computer
  button Import   settings: tab-auto  ->  settings: tab-computer
  button Activity log   settings: tab-auto  ->  settings: tab-computer
  button Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security
  button Export chats   settings: tab-privacy  ->  settings: tab-data
  button Import chats   settings: tab-privacy  ->  settings: tab-data
  button Delete all chats   settings: tab-privacy  ->  settings: tab-data
  input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (14)
  a Add a service   (in: settings: tab-models)
  a On this computer   (in: settings: tab-models)
  button All settings   (in: settings: shell)
  button Voice   (in: settings: shell)
  button Notifications   (in: settings: shell)
  button Prompts & commands   (in: settings: shell)
  button Tools   (in: settings: shell)
  button Modes   (in: settings: shell)
  button Scheduled tasks   (in: settings: shell)
  button Passwords & keys   (in: settings: shell)
  button Data controls   (in: settings: shell)
  button Storage   (in: settings: shell)
  button Undo   (in: settings: shell)
  button Save key   (in: settings: shell)
count settings: tab-general: 9 -> 3
count settings: tab-look: 22 -> 21
count settings: tab-memory: 2 -> 0
count settings: tab-auto: 13 -> 0
count settings: tab-privacy: 5 -> 0
count settings: shell: 11 -> 24
count settings: tab-personal: 0 -> 4
count settings: tab-voice: 0 -> 4
count settings: tab-computer: 0 -> 13
count settings: tab-tasks: 0 -> 1
count settings: tab-security: 0 -> 1
count settings: tab-data: 0 -> 4
```

## Checks (final run on 20f97a8)

- lint (eslint web/app): 0 errors, 5 warnings. They are the same 5 that solid has: chat/versions.js versions and vi, core/providers.js LEVEL, features/visuals.js fs, features/voice.js openVoiceMenu.
- arch: 10 tests, 10 pass, 0 fail.
- unit: 151 tests, 151 pass, 0 fail.
- api + runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.
- browser (test/ui/*.test.js, concurrency 3): 419 tests, 391 pass, 0 fail, 1 skipped (SLEUTEL_SLOW), 27 todo (all already in solid).
- test/install/*.test.js (named in the plan's acceptance) was not run, because it runs install.sh, which GUI-RULES forbids. What it would catch for this package is that every module has its preload line, so the kept offline page can start. I checked that directly: all 117 modules under web/app have their modulepreload line.

## Flaky tests

Two tests failed only under load, before 20f97a8. Both causes were found and fixed. After the fix there were 80 runs of the door tests under the same load with 0 failures, and the final full run had 0 failures.
- **settings-doors.test.js 'a door to a field that a fill creates (Gemini, OpenRouter) waits for the fill'.**
  - It failed once in a run of four files at concurrency 3: the focus was on key-openai.
  - With a focus log, it failed once in 61 runs under artificial CPU load.
  - Cause: the late close event in ui/dialog.js.
- **settings-doors.test.js 'the doors of Multi-agent, Save tokens, Canvas and the image card open their key or local-model field'.**
  - It failed once under artificial CPU load: the image card's field was not marked.
  - Cause: the flash timer of an earlier mark on the same field.

## Looked at

- **Screenshots** in ux/build/foundation/, compared with ux/before/:
  - `shots/`: from ux/shots.js.
  - `settings-shots/` (102 images): every page, top and bottom; the phone page list; the door landing at Add an OpenAI key; the foot Saved and Unsaved; the discard question. At desk and phone size, dark and light.
  - `kitcheck/shots/` (18 images): the real ui/controls.js of the parts branch, drawn with this branch's kit CSS. It shows rows, switches, segments, select, key status lines, badges, meters, lists with search, the no-match line, the empty line and row menus.
- **What the kit check shows:** the list header lines up with its columns, + New task has its icon, the status lines are right on a phone, and the meters fill stacked rows.
- **Layout probe** (all 17 pages, at desk and phone size): nothing sticks out sideways on any page.
- **Keyboard walk** (1280x860; the walk was re-run on 20f97a8):
  - Settings opens with the focus on General in the rail; Shift+Tab goes to X.
  - Tab goes from the rail to the page (fMax, fTitles, fFiles), then to the foot (Done), then out to the browser (the body), and back to X.
  - In the rail, ArrowDown, End, Home and ArrowUp (which wraps) move the focus without opening the page. Enter or Space opens it, as the plan says.
  - Esc in Your name after typing puts back the saved value and keeps Settings open. Esc again closes Settings, and the focus is back on the gear.
  - No page errors.
- **Rail at 1280x860:** 17 pages and 4 headings fill 714 px of a 714 px rail, with no scrolling, on 16 of the 17 pages. Models & keys is covered under "Not finished".

## Not finished, and notes for the plan owner and the next packages

- **Rail fit on pages with a section index.**
  - On Models & keys, the index under its rail button (Add a service, On this computer) adds 58 px, so the rail scrolls there. Account falls below the fold; the shown page stays in view.
  - The plan asks for both the rail index and all 17 pages in view at 1280x860. With its sizes the rail is already 714 of 714 px without an index, so both cannot hold.
  - Modes, Prompts & commands, Computer and Passwords & keys will do the same once their sections are drawn.
  - I did not change it. It needs a decision in the plan: smaller rows, or no index in the rail.
- **--warn equals --accent.**
  - The plan's tokens set --warn to #d2a95a in dark (the same as the accent), and to #7d5a12 in light (close to the accent #8a6316).
  - So `.meter.is-warn` looks like a normal meter.
  - I kept it as the plan says. It is worth a token change before Storage and At a glance use the warning colour.
- **Page title twice on a phone.** An open page has its name in the head (#setTitle) and again as the page's own sticky h3. The plan keeps the h3 because tests read it; a later package may hide it on phones.
- **Pages that show only their head until their packages come:** Notifications, Prompts & commands, Tools, Modes, Passwords & keys and Storage. All their sections are stub boxes, hidden as required. Other pages hide their stub sections:
  - General: At a glance, This app;
  - Appearance: Accessibility;
  - Models & keys: Your AI services;
  - Security: Locking;
  - Data controls: Archived chats.
- **sandbox/editor.js:73** (the editor package's file) still compares `setTab === 'auto'`. After stopping a sandbox, its second refresh no longer runs; the refreshPart of envsChanged still runs first.
- **ux/shots.js** stops on the phone after the first Settings page, because it clicks rail buttons that a phone hides while a page is open. settings-shots covers every phone page through the page list and the back button.
- **'Failed to load resource: 503'.** The console shows this when Computer is opened on a stack without a runner, because the sandbox API answers 503. It is not an error of the page and is the same as before.

## Checks (builder)

lint (eslint web/app): 0 errors, 5 warnings (the same 5 as solid: chat/versions.js versions and vi, core/providers.js LEVEL, features/visuals.js fs, features/voice.js openVoiceMenu)
arch (test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (test/unit/*.test.js): 151 tests, 151 pass, 0 fail
api + runner (api/test/*.test.js api/test/unit/*.test.js runner/test/spec.test.js runner/test/egress.test.js): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo
browser (test/ui/*.test.js, concurrency 3, with SLEUTEL_RUNNER_URL/TOKEN set): 419 tests, 391 pass, 0 fail, 1 skipped (the setup-script test that needs SLEUTEL_SLOW), 27 todo (all already in solid)
test/install/*.test.js (named in the plan's acceptance): not run, because it runs install.sh, which GUI-RULES forbids

## Unfinished

- Rail fit on pages with a section index. At 1280x860 the rail holds all 17 pages and 4 headings without scrolling (714 of 714 px) on 16 of the 17 pages. On Models & keys, the section index under its rail button adds 58 px and the rail scrolls (Account falls below the fold; the shown page stays in view). The plan asks for both the index and no scrolling, and with its sizes both cannot hold; it needs a plan decision. Modes, Prompts & commands, Computer and Passwords & keys will do the same once their sections are drawn.
- --warn equals --accent in the plan's tokens (#d2a95a in dark; #7d5a12 against #8a6316 in light), so .meter.is-warn looks like a normal meter. Kept as the plan says; this should be fixed before Storage and At a glance use the warning colour.
- Six pages show only their head until their packages come: Notifications, Prompts & commands, Tools, Modes, Passwords & keys and Storage. All their sections are stub boxes and stay hidden, as required. Stub sections are also hidden on General (At a glance, This app), Appearance (Accessibility), Models & keys (Your AI services), Security (Locking) and Data controls (Archived chats).
- On a phone, an open page shows its name twice: in the head (#setTitle) and as the page's own sticky h3. The plan keeps the h3 because tests read it; a later package could hide it on phones.
- sandbox/editor.js:73 (editor package's file, not mine) still compares setTab === 'auto', so its second refresh after stopping a sandbox never runs. The refreshPart in envsChanged still runs first.
- ux/shots.js (the shared script) stops on the phone after the first Settings page, because it clicks rail buttons that a phone hides while a page is open. My settings-shots set covers every phone page through the page list and the back button.
- test/install/*.test.js was not run (GUI-RULES forbids running install.sh). The thing it would catch for this package, that every module has its preload line, was checked directly: 117 modules, all preloaded.

# foundation: adversarial check — verdict fix

- **must** web/app/ui/settings.js:116 (settingsEntry): When nothing is set up, + › Settings no longer opens Models & keys at #key-anthropic. settingsEntry runs openSettings(), which now always shows the home page: General on a computer, the page list on a phone. Only #openSettings (events.js:35), the key hint and Send got the openKeyFor('anthropic') branch. The plan's move line says '+ › Settings -> General on a computer, the page list on a phone, Models & keys at #key-anthropic when nothing is set up', the keeps say 'First run opens Models & keys at #key-anthropic', and solid did this. I ran verify/probe1.js on a site with no road to Claude (SITE_ANTHROPIC_KEY empty and no hand-made block). HEAD: + › Settings shows General with the focus on the General rail button (1280x860) and the page list (390x844). Solid: Models & keys with the focus in #key-anthropic at both sizes. What the user sees: a new person who opens Settings from the + menu finds no key field and has to know where Models & keys is.
  - fix: In settingsEntry use run: () => hasAnyKey() ? openSettings() : openKeyFor('anthropic'), the same test as events.js:35 (or one helper that both call). Add a settings-doors.test.js case on a site with no road: + › Settings at 1280x860 and at 390x844 lands on #key-anthropic with the focus in it.
- **must** index.html:146-149 and 170-171 (rail and .set-index CSS); web/app/ui/settings-pages.js:232: The acceptance line 'At 1280x860 the rail shows all 17 pages and the 4 group headings without scrolling' fails on Models & keys. paintIndex puts the 'On this page' index (Add a service, On this computer) into the rail under the page button, and the rail then overflows by 58px (scrollHeight 772, clientHeight 714, measured by verify/probe2.js). The Account button is below the visible part, under Storage. Every other page fits exactly (714/714). What the user sees: on Models & keys the last rail row is cut off, and Account can only be reached by scrolling the rail. The builder reported this but did not fix it.
  - fix: Make 17 pages, 4 headings and the longest index fit in the 714px rail. Either show the index only on the page (as on a phone) when it would make the rail overflow, or lower the rail's row and heading heights. Then assert #setTabs.scrollHeight <= clientHeight on every page at 1280x860 in menus.test.js or settings-doors.test.js.
- **should** web/app/ui/settings.js:182 and 185 (checkKey, keepKey); 130 and 137 (checkLocal, keepLocal): A key or local address typed while the previous one is being checked is dropped without the question. checkKey reads the field, awaits fetchModels, then keepKey saves the value that was read and clearUnsaved('key-'+p) removes the mark on the newer text. I ran verify/probe5.js with the OpenAI models call delayed by 1.5 s: type sk-test-first, press Enter, then type sk-test-second while it says 'Checking…'. Afterwards the field shows sk-test-second, but S.keys.openai is sk-test-first. The status says 'Key works and is saved. 2 models available.', the foot says 'Changes are saved as you make them.', and Models & keys has no dot. Done closes without 'Discard the OpenAI key you typed?', and on reopening the field shows sk-test-first. #fLocal behaves the same way (verify/probe8.js): checkLocal and keepLocal clear both marks. What the user sees: they believe the second key is in use, but every request uses the first one.
  - fix: After the await, and in the Save anyway callback, compare the field with the value that was checked. If it changed, mark it unsaved again (call typedKey(p) or typedLocal(id) after saving) and say that the earlier value was checked, for example 'The key changed while it was being checked. Check it again.' Add a test to settings-save.test.js with a delayed models route.
- **should** web/app/ui/settings-pages.js:276-278 (openSettingsAt): A door to a box taller than the visible page lands in the middle of the box, with the focused control out of sight. scrollIntoView({block:'center'}) centres the whole box, then the first control at its top gets the focus with preventScroll. I ran verify/probe4.js with 40 remembered items and /memory (openSettingsAt('setMemory')) at 1280x860. setBody.scrollTop is 1334 of 2307, and the list shows items 24 down to 14. The focused 'Use memory in new chats' switch is 918px above the view; on a phone it is 1688px above. 'Remembered (40)' and 'Add something to remember' are also out of sight. In solid, /memory opened Personalization at its top. The same happens with /environments when there are many environments, and with Usage when many models are listed.
  - fix: Centre only targets that fit. For example: at.scrollIntoView({ block: at.offsetHeight > $('setBody').clientHeight / 2 ? 'start' : 'center' }), or after focusing, scroll the focused control into view with block:'nearest'. Add a door to a tall memory list to settings-doors.test.js.
- **should** web/app/features/costs.js:92 (fillCosts); web/app/ui/settings-pages.js:268-279 (openSettingsAt): When a door's box is drawn again after the door focused a control in it, the focus falls to <body>. /costs (openCosts): fillCosts paints, openSettingsAt focuses 'Set a monthly budget', then loadServerSpend resolves outside the promise the door awaits. paintCosts then empties the box about 10 ms later, and document.activeElement is body. This happened in every run of verify/probe3*.js with an account. /tasks: SYNC.pull in openSettings emits settings-replaced when the server copy differs, which is usual right after a reply because addSpend changes the settings. repaintOpenPage then starts a second fillTasks while the focus is still on the rail. The door focuses 'New task' from the first fill, and the second fill's redraw removes it, leaving the focus on body. What the user sees: the focus ring flashes and vanishes, Enter does nothing, and a screen reader announces nothing. In solid the focus stayed on the X.
  - fix: Make fillCosts return loadServerSpend().then(...) so that the door waits for the last paint. Make openSettingsAt wait until no fill of the page's boxes is running (the filling map) before it focuses; alternatively, make refreshTab give the focus back to the same control after redrawing the box that held it. Check document.activeElement after /costs and /tasks in settings-doors.test.js.
- **should** test/ui/settings-doors.test.js or test/ui/menus.test.js (missing tests for settings-pages.js:201-245): Some new behaviour has no test: the rail as one Tab stop with ArrowUp, ArrowDown, Home and End (railKeys), and the 'On this page' index (paintIndex, watchSections). No test reads the rail's scroll size either, so the keyboard walk in the acceptance is not checked automatically. verify/probe6.js shows it works today. Shift+Tab from the rail reaches X; Tab goes rail > fMax > fTitles > fFiles > Done. The arrow keys wrap, End reaches Account. Esc restores a typed value, a second Esc closes Settings, and the focus returns to the gear.
  - fix: Add one test that walks the keyboard as the acceptance describes and clicks an index link, together with the rail-fits assertion from the rail issue.
- **nit** web/app/ui/settings-save.js:34 (undoLast): Undo of a change made on another page sends the focus to <body>. The field is on the hidden page, so focus() does nothing, and paintFoot hides the Undo button that had the focus. verify/probe8.js: switch 'Name chats automatically' on General, open Personalization, click Undo. The value is restored, but document.activeElement is body.
  - fix: When the field is not visible, focus #setSave instead: const t = $(f && f.id); (t && t.getClientRects().length ? t : $('setSave')).focus();
- **nit** web/app/ui/settings-pages.js:227 and 239-243 (index click, watchSections): Clicking the last index link ('On this computer' on Models & keys) scrolls to the end of the page, but the rail keeps 'Add a service' marked. That tall section still reaches into the top 40% band, and the last section can never reach it. Shown by verify/probe9.js and its screenshot. The rail names the wrong section as the one shown.
  - fix: Mark the link that was clicked, and mark the last section when #setBody is scrolled to its end.

## Checks (checker)

Spec: built as written, except the + › Settings first-run door and the rail fit at 1280x860 (both "must" above). The CSS items, icons, dialog.js, save rule, doors, page list, main.js wiring, testhook, stubs and the 11 modulepreload lines (in order, after /app/main.js) are all present.

Nothing lost: I ran inventory.js and compare.js myself against ux/inventory-before.json with renames.json: GONE 0, MOVED 25 (all page moves the plan names), NEW 14 (rail buttons, the 2 index links, Undo, Save key, All settings). The 8 renames match the acceptance list exactly. tab-look 22→21 is the hidden #fTheme select. Things the inventory cannot see I checked with nine scripts that follow the ux/shots.js and test/ui/lib.js pattern and keep the localhost abort route: verify/probe1.js to probe9.js (plus variants), screenshots in verify/probe/. They cover:
- first-run doors on a site with no road, at both sizes, compared with solid;
- door landings for costs, tasks, shares, look, environments, memory, voice, OpenAI, local and Gemini;
- rail size on all 17 pages;
- the keyboard walk, Esc and focus return;
- the offline foot text;
- the section index;
- the phone page list in dark (rows hold their 2 lines after 20f97a8);
- Undo across pages;
- the check races.
The builder's 102 screenshots (desk and phone, dark and light) were also reviewed.

Correctness: no console errors in any probe except the expected 404s of the site with no road. No keyboard trap found. Passwords are dropped without a lock, and writeSettingsLocal returns false when the write is refused (tested). The old stored formats test passes. Problems found are listed above.

Rules:
- All 53 changed files are in the package list, and the worktree is clean.
- test/arch.test.js and KNOWN_UPWARD are unchanged; nothing changed under api, runner, sandbox or install.
- The 16 markers are in order, each followed by 2 blank lines.
- No saveSettingsForm, #setCancel, #fTheme or 'Changes saved' is left.
- No `setTab ===` is left in settings.js, envs.js or tasks.js (sandbox/editor.js:73 belongs to the editor package).
- Nothing imports ui/controls.js or core/passwords.js.
- Tests were changed, not deleted: only the harness test moved to computer-page.test.js, and menus :137 was renamed.
- Tests use pretend keys only.
- notifyWaiting, openImport and openExport are not used yet; the spec gives them to later packages.

Runs:
- lint: 0 errors, 5 warnings, the same 5 as solid.
- arch: 10/10.
- unit: 151/151.
- api+runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.
- package browser tests (settings-save, settings-doors, start, computer-page, menus, claude, sidebar, services): 145 tests, 134 pass, 0 fail, 11 todo, all todos already in solid.
- whole browser set once: 419 tests, 391 pass, 0 fail, 1 skipped, 27 todo (the same todo/skip markers as solid). No timeouts and no flaky test seen.
- test/install not run: install.sh is off-limits and the package touches no install file.

Scratch files are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/foundation/verify/.

# foundation: fixes

# Foundation package: report

Branch `gui-foundation` (made from `solid`), worktree `scratchpad/gui/foundation`. There are eleven commits, and the checks passed at each one.

- The earlier agent made the first six commits (steps 1 to 8, including 7 and 10). I reviewed them and kept them.
- I made steps 9, 11 and 12, and two commits of corrections.
- Writing `ux/build/foundation/REPORT.md` was refused by the tool, so this report is only here.

| Commit | What |
|---|---|
| bc57456 | (1) Tokens, the new Settings CSS, the kit of controls, the package markers in index.html |
| 7e824c9 | (2) Icons: sun, moon, monitor, bell, storage |
| 8419ba0 | (3) ui/settings-save.js, the one write path; writeSettingsLocal says whether the browser kept the write |
| 8f56886 | (4) ui/dialog.js: Settings opens over the page and gives the focus back to its opener |
| c845875 | (5, 6, 8) Wiring, markup, save rule: no Save and no Cancel, every change saved as it is made |
| d1b8461 | (7, 10) Seventeen pages in four groups, the phone page list, the stubs of later packages |
| 82b026e | (9) The doors: openSettingsAt and openKeyFor, every key door lands on its field |
| 3b32621 | Corrections: the kit CSS for ui/controls.js (the four gaps), empty lists, the stale-form data loss |
| d665ae1 | (11) Wiring: settings-replaced repaints the open page, reply-done, the notify and idle-lock stubs |
| f3e4d9c | (12) Tests: settings-save, settings-doors, start |
| 20f97a8 | Corrections: a door right after a close keeps its field, a mark lasts its time, the phone list fits two lines |

## What was built, per part of the spec

1. **Tokens and CSS (bc57456)**
   - The sizes, radii and state colours of the plan on `:root`, for dark and light.
   - The new Settings CSS: the shell, the rail with group headings, and the phone page list (`#settings.is-index`, `#setBack`).
   - Also the sticky page head with `is-scrolled`, the sections, rows, key fields, the foot and the flash.
   - The kit for ui/controls.js, between `/* ==== kit: ui/controls.js ==== */` and `/* ==== end of the kit ==== */`.
   - The markers for the packages of waves 2 to 4, from `/* ==== models-keys ==== */` to `/* ==== vault-lock ==== */`.
   - The chat row's ⋯ keeps its place in the row. It shows on hover or focus, and always on touch screens.
2. **Icons (7e824c9).** sun, moon, monitor, bell and storage, added to core/icons.js.
3. **Write path (8419ba0)**
   - ui/settings-save.js provides `saveSetting` and `bindField`.
   - The foot texts:
     - 'Saved: <label>' with Undo for 10 s;
     - 'Saved on this device. It syncs when your server can be reached.';
     - 'Not saved: browser storage is full.' with Storage.
   - `markUnsaved` and `clearUnsaved` handle typed keys.
   - core/save.js returns what writeSettingsLocal returns.
   - Without a lock, passwords are never written to local storage.
4. **Focus (8f56886).** ui/dialog.js `showModal(dialog, opener)`. When the dialog closes, the focus goes back to the opener. If the opener is gone, it goes to the message box on a computer, and nowhere on a phone.
5. **Wiring (c845875).** The gear and the key hint open Settings; X, Done and Esc close it. Esc first puts back a field's saved value, or closes an open menu.
6. **Markup (c845875)**
   - Added: `#setBack`; `.set-wrap` holding `nav#setTabs` and `#setBody`; the static blocks marked `data-part`; the new foot; `#startHint`.
   - Removed: `#setCancel`, the hidden `#fTheme` and `hr.rule`.
7. **Pages (d1b8461)**
   - ui/settings-pages.js is written anew. Every export is kept, and these are added: `repaintOpenPage`, `PAGE_ALIAS` (memory to personal, auto to computer, privacy to security), `pageWith` and `refreshPart`.
   - The rail is one Tab stop. The arrows, Home and End move the focus; Enter or Space opens the page.
   - The five long pages get a section index, built only when the page has two or more sections in sight.
   - Boxes say what they draw (`holds`), and the fills run together (`Promise.all`).
   - A section is hidden when it has no filled box or only empty ones.
   - `when()` hides a page, and its group heading when the group is empty.
   - An unknown or hidden page id shows General.
8. **Save rule (c845875)**
   - fName, fSystem, fMax (clamped), fTitles and fFiles go through bindField. Text saves 400 ms after typing stops, on blur, on Enter and on close; switches save at once.
   - Keys are saved through Check key or Enter, with Save anyway after a failed check and a question when a key field is emptied.
   - A typed key that is not saved puts a dot on its page and shows 'Unsaved: OpenAI key' with Discard and Save key.
   - Closing then asks 'Discard the OpenAI key you typed?' with Discard and Keep editing.
   - A close from code keeps the typed key and says 'Key not saved'.
9. **Doors (82b026e)**
   - `openSettingsAt(target)` waits for the fills, then scrolls to the target, focuses it and flashes it. If the target is missing it uses the target's section, and failing that the top of the page.
   - `openKeyFor(p)` in ui/settings.js:
     - 'local' goes to fLocal;
     - a service goes to `key-<p>`;
     - an added AI goes to its row;
     - an added AI that is gone goes to the form to add one.
   - Users of openKeyFor: the model menu, the key hint, Send without a ready service, Multi-agent, Save tokens, Canvas and the image card.
   - ui/settings.js hands on openSettingsAt, so chat/send.js still reaches Settings only through ui/settings.js. KNOWN_UPWARD is unchanged.
   - The gear opens General, or the page list on a phone. While no service has a key, it opens the Anthropic key field instead.
   - The test hook gains openSettingsAt, openKeyFor, pageWith, refreshPart and an `app` getter.
10. **Page list (d1b8461)**
    - The 17 pages are defined in main.js (`setSettingsPages`) under App, AI, Automation and Data & privacy. Account shows only while the account syncs.
    - The later packages get stub modules and stub exports: features/glance.js, notify.js, storage-page.js, archived.js, vault.js, vault-import.js, vault-formats.js and sandbox/secrets.js. Every stub is used in main.js and has its preload line.
    - The agent programs moved to Computer (sandbox/agents.js). Models & keys lost the Providers / Harnesses switch.
11. **Wiring (d665ae1)**
    - `on('settings-replaced', repaintOpenPage)` is added last, after ensureModel.
    - `emit('reply-done', chat.id)` is the last line of runAssistant, and notifyReplyDone hears it.
    - `on('data-changed', notifyTaskResults)`.
    - `wireNotify()` and `wireIdleLock()` run at the start. The stubs do nothing until their packages come.
12. **Tests (f3e4d9c).** See "Tests added" below.

**Corrections (3b32621), after reviewing the earlier work**
- **The kit CSS for ui/controls.js.** I read the file with `git -C scratchpad/gui/parts show HEAD:web/app/ui/controls.js` and did not copy it into the branch. Every class it draws has CSS. The four gaps are closed:
  1. A `.btn` icon beside its words: `.btn{display:inline-flex;align-items:center;gap:6px}`, `.btn > svg` and `.btn[hidden]{display:none}`.
  2. The list header aligned with its columns:
     - `.set-list` is a grid, and each row and the header is a `subgrid` row;
     - a plain-grid declaration comes first, for browsers without subgrid;
     - on a phone, `.set-list{display:block}` and each row places name, detail, column and actions with grid areas.
  3. `.set-row.is-stacked .set-row-ctl > .meter-row{flex:1 1 100%}`.
  4. `.key-status{display:block}` with an inline svg. On a phone the mark stays at the start of the words, and Save anyway follows the words.
- **Empty boxes.** A box whose children are all hidden now counts as empty, so its section stays hidden. This is what ui/controls.js leaves when a list has no rows and no empty line: a hidden wrapper.
- **The stale-form data loss (settings-stale-form).**
  - A text field that kept the focus while another device changed the same setting wrote its old value back on blur.
  - bindField's commit now saves only what was typed since the field last showed the setting.
  - The two-browser test proves the fix; it fails when the old file is put back.

**Corrections (20f97a8), found by running the tests under load and by looking at the screenshots**
- **ui/dialog.js reopen race.**
  - The browser sends a dialog's close event a moment after the close.
  - A door right after Settings closed reopened it in that moment. The late close event then ran the new opening's listener, whose opener was the field that still had the focus in the closed dialog, and moved the focus there.
  - This showed as a flaky door test: the focus landed on key-openai instead of key-gemini.
  - Now each dialog has one close listener. A close event that arrives while the dialog is open again is ignored, and a field of the dialog itself is never taken as its opener.
- **Flash timer.** A part marked again within 1200 ms kept the timer of the first mark, which cut the second mark short. The old timer is cleared now.
- **Phone page list.** The rows shrank to 56 px inside the scrolling list, so the two-line description of Modes ran into the next row. Fixed with `.set-tab{flex:none}`.

## Deviations and why

- **`.set-tab{flex:none}`** is not in the plan's CSS. Without it the flex column shrinks every row to its min-height, and a two-line description runs over the next row (Modes at 390 px).
- **ui/dialog.js keeps one close listener per dialog**, instead of one per opening. The behaviour is otherwise the same; the change is needed for the reopen race.
- **bindField's commit saves only typed values.** The plan's rule is kept (paintFields skips the focused field and any field with a pending timer). This guard is added on top, so a focused field never writes back an old value.
- **An "empty" box** includes a box whose element children are all hidden, to match how ui/controls.js hides an empty list.
- **The kit list layout** uses CSS subgrid (with a plain-grid fallback) to align the header. The plan gave no rule for it.
- I know of no other deviation from the plan. The texts are the plan's.

## Tests changed (existing tests changed with the change)

| File | Test | What changed | Why |
|---|---|---|---|
| test/ui/claude.test.js | a person with a key of their own: Claude is called at api.anthropic.com itself, never through the site | The check now says 'Key works and is saved. 2 models available.'; Done closes | A key is saved by its check; there is no Save changes |
| test/ui/claude.test.js | a server with neither road: Claude needs a key like every other service, and nothing says it is included | Enter in #key-openai checks and saves the key; Done closes | Same |
| test/ui/menus.test.js | the constant PLUS_END (used by the + menu tests) | The Settings line's sub-text is now 'Models and keys, memory, appearance, privacy' | The plan's new text for that line |
| test/ui/menus.test.js | 'Settings: the pages in the order of their tabs, what stands on each, and whether changes wait for Save', renamed to 'Settings: the pages in their groups and what stands on each' | Reads every page with its group, its sections in sight and the foot; no Cancel and no hidden theme list | Pages in groups; no Save or Cancel |
| test/ui/menus.test.js | without the server Settings has no Account page, and asking for that page shows General | Expects the sixteen other pages | Seventeen pages, Account only while syncing |
| test/ui/menus.test.js | Settings › Models & keys: Show keys, and the Check button and the presets of the local model | The presets check and save; the test puts the settings back | Every change is saved as it is made |
| test/ui/services.test.js | Found on this computer: two cards with a key field, and the menu names neither service before it is added | No Providers / Harnesses switch | The switch is gone; agent programs are on Computer |
| test/ui/services.test.js | Gemini: a key Google refuses says so; a good key adds its chat models, newest first, and a message goes to Gemini | Done closes Settings (no Save changes) and leaves alone a key that has no field | Save rule |
| test/ui/services.test.js | Detect: a model server that lets this page in can be used as the local model; one that does not is named with what to do | No Providers / Harnesses count | The switch is gone |
| test/ui/services.test.js | Harnesses: what an environment brings and what Detect finds on the sandbox computer, each with a terminal | Moved to test/ui/computer-page.test.js, with the same checks on the Computer page | The agent programs moved to Computer |
| test/ui/sidebar.test.js | with "Name chats automatically" off, a chat keeps the start of its first message and the model is not asked | Unchecking saves at once; no 'Changes saved' toast; Done closes | Save rule |
| test/ui/sidebar.test.js | the instructions of a project go to the model with every message, after the general instructions | The instructions are on Personalization (#tab-personal); Done saves what was typed | Page list; save rule |
| test/ui/sidebar.test.js | a private chat is not in the file of exported chats | Export is on Data controls (#tab-data) | Page list |
| test/ui/sidebar.test.js | the menu of a chat: its entries, the keyboard, and how it closes | The ⋯ is checked by its opacity (0, then 1 on hover) instead of being hidden | The ⋯ keeps its place in the row (plan) |

The Harnesses test is the only one taken out of its file: its function moved to Computer, and the test moved with it.

## Tests added

- **test/ui/computer-page.test.js**
  - 'Harnesses: what an environment brings and what Detect finds on the sandbox computer, each with a terminal' (moved from services.test.js).
  - 'Computer and Scheduled tasks are two pages, and Shared links is on Data controls'.
- **test/ui/settings-save.test.js (13 tests)**
  - Browser storage full: the settings are not kept, and passwords are never stored without encryption.
  - The focus goes back to the opener, or to the message box when the opener is gone.
  - A switch saves at once, with Undo.
  - A text field saves 400 ms after typing stops, on blur, on Enter and on close; Esc puts back the saved value.
  - Longest Claude reply is clamped.
  - Undo works, and is dropped when another device's settings arrive.
  - Storage full: the foot says Not saved and offers Storage.
  - A typed key: the dot, Discard and Save key, and X asks (Esc keeps editing).
  - A close from code keeps the typed key and says Key not saved.
  - **The two-browser stale-form test:** 'what another device changed survives: B changes the theme while A has Settings open, A receives it, then changes its name, and both changes are kept'. B also changes the instructions and the Gemini key, while A has the focus in the instructions.
  - No Save and no Cancel; Done closes.
  - Settings kept before this version still work: keys, local address, connectors, memory, and the lock after a reload and an unlock.
  - No page errors.
- **test/ui/settings-doors.test.js (13 tests)**
  - The model menu doors: OpenAI, DeepSeek and the local model.
  - The key hint.
  - The doors of Multi-agent, Save tokens, Canvas and the image card.
  - A door that waits for the fill (Gemini, OpenRouter).
  - The fallback to the section, then to the top of the page.
  - Old page ids.
  - The phone page list and the back button.
  - The repaint after an environment edit or a task's Run.
  - **'a door right after Settings closed keeps its field focused, and closing gives the focus back to what opened Settings'** (fails without 20f97a8).
  - **'a field that a door marks again while its mark still shows keeps the new mark its full time'** (fails without 20f97a8).
  - No page errors.
- **test/ui/start.test.js:** 'the page starts without a page error and wires everything, on a computer and on a phone'.

## Files touched outside the package list

None.
- The 53 files changed against solid are exactly the package's file list.
- The CSS in index.html is only in the foundation's own blocks.
- ui/controls.js and core/passwords.js are not created and not imported.
- The preload lines of core/secrets.js and ui/menu.js and their neighbours are identical to solid's (solid lines 758-780 match lines 980-1002 now).

## compare.js output (GONE, MOVED, NEW)

The command was `node ux/compare.js ux/inventory-before.json ux/build/foundation/inventory.json ux/build/foundation/renames.json`, with 8 renames in renames.json. The inventory was taken again on 20f97a8, with the same output.

The renames:
- 'button SettingsMemory, usage and costs, appearance, voice, scheduled tasks' -> 'button SettingsModels and keys, memory, appearance, privacy'
- 'select Appearance' -> 'button Dark'
- 'button Memory' -> 'button Personalization'
- 'button Automation' -> 'button Computer'
- 'button Privacy & data' -> 'button Security'
- 'button Cancel' -> 'button Discard'
- 'button Providers (2)' -> 'button Detect'
- 'button Harnesses (0)' -> 'button Detect'

```
GONE: in no screen any more (0)

MOVED or also elsewhere (25)
  input:text Your name   settings: tab-general  ->  settings: tab-personal
  textarea Instructions for every chat   settings: tab-general  ->  settings: tab-personal
  input:checkbox Read replies aloud automatically   settings: tab-general  ->  settings: tab-voice
  select LanguageAutomaticEnglish (US)English (UK)Dutch (Belgium)Dutch (Netherlands)French (Belgium   settings: tab-general  ->  settings: tab-voice
  select Reading speedSlowNormalA bit fasterFastVery fast   settings: tab-general  ->  settings: tab-voice
  select Speech to textAutomaticBrowserOpenAI (your key)   settings: tab-general  ->  settings: tab-voice
  input:checkbox Use memory in new chats   settings: tab-memory  ->  settings: tab-personal
  button Add something to remember   settings: tab-memory  ->  settings: tab-personal
  input:checkbox Use the computer in chats   settings: tab-auto  ->  settings: tab-computer
  select Ask before a command runs   settings: tab-auto  ->  settings: tab-computer
  button Terminal   settings: tab-auto  ->  settings: tab-computer
  button Turn internet off   settings: tab-auto  ->  settings: tab-computer
  button Use   settings: tab-auto  ->  settings: tab-computer
  button Edit   settings: tab-auto  ->  settings: tab-computer
  button New environment   settings: tab-auto  ->  settings: tab-computer
  button From a Git repository   settings: tab-auto  ->  settings: tab-computer
  button Import   settings: tab-auto  ->  settings: tab-computer
  button Activity log   settings: tab-auto  ->  settings: tab-computer
  button Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security
  button Export chats   settings: tab-privacy  ->  settings: tab-data
  button Import chats   settings: tab-privacy  ->  settings: tab-data
  button Delete all chats   settings: tab-privacy  ->  settings: tab-data
  input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (14)
  a Add a service   (in: settings: tab-models)
  a On this computer   (in: settings: tab-models)
  button All settings   (in: settings: shell)
  button Voice   (in: settings: shell)
  button Notifications   (in: settings: shell)
  button Prompts & commands   (in: settings: shell)
  button Tools   (in: settings: shell)
  button Modes   (in: settings: shell)
  button Scheduled tasks   (in: settings: shell)
  button Passwords & keys   (in: settings: shell)
  button Data controls   (in: settings: shell)
  button Storage   (in: settings: shell)
  button Undo   (in: settings: shell)
  button Save key   (in: settings: shell)
count settings: tab-general: 9 -> 3
count settings: tab-look: 22 -> 21
count settings: tab-memory: 2 -> 0
count settings: tab-auto: 13 -> 0
count settings: tab-privacy: 5 -> 0
count settings: shell: 11 -> 24
count settings: tab-personal: 0 -> 4
count settings: tab-voice: 0 -> 4
count settings: tab-computer: 0 -> 13
count settings: tab-tasks: 0 -> 1
count settings: tab-security: 0 -> 1
count settings: tab-data: 0 -> 4
```

## Checks (final run on 20f97a8)

- lint (eslint web/app): 0 errors, 5 warnings. They are the same 5 that solid has: chat/versions.js versions and vi, core/providers.js LEVEL, features/visuals.js fs, features/voice.js openVoiceMenu.
- arch: 10 tests, 10 pass, 0 fail.
- unit: 151 tests, 151 pass, 0 fail.
- api + runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.
- browser (test/ui/*.test.js, concurrency 3): 419 tests, 391 pass, 0 fail, 1 skipped (SLEUTEL_SLOW), 27 todo (all already in solid).
- test/install/*.test.js (named in the plan's acceptance) was not run, because it runs install.sh, which GUI-RULES forbids. What it would catch for this package is that every module has its preload line, so the kept offline page can start. I checked that directly: all 117 modules under web/app have their modulepreload line.

## Flaky tests

Two tests failed only under load, before 20f97a8. Both causes were found and fixed. After the fix there were 80 runs of the door tests under the same load with 0 failures, and the final full run had 0 failures.
- **settings-doors.test.js 'a door to a field that a fill creates (Gemini, OpenRouter) waits for the fill'.**
  - It failed once in a run of four files at concurrency 3: the focus was on key-openai.
  - With a focus log, it failed once in 61 runs under artificial CPU load.
  - Cause: the late close event in ui/dialog.js.
- **settings-doors.test.js 'the doors of Multi-agent, Save tokens, Canvas and the image card open their key or local-model field'.**
  - It failed once under artificial CPU load: the image card's field was not marked.
  - Cause: the flash timer of an earlier mark on the same field.

## Looked at

- **Screenshots** in ux/build/foundation/, compared with ux/before/:
  - `shots/`: from ux/shots.js.
  - `settings-shots/` (102 images): every page, top and bottom; the phone page list; the door landing at Add an OpenAI key; the foot Saved and Unsaved; the discard question. At desk and phone size, dark and light.
  - `kitcheck/shots/` (18 images): the real ui/controls.js of the parts branch, drawn with this branch's kit CSS. It shows rows, switches, segments, select, key status lines, badges, meters, lists with search, the no-match line, the empty line and row menus.
- **What the kit check shows:** the list header lines up with its columns, + New task has its icon, the status lines are right on a phone, and the meters fill stacked rows.
- **Layout probe** (all 17 pages, at desk and phone size): nothing sticks out sideways on any page.
- **Keyboard walk** (1280x860; the walk was re-run on 20f97a8):
  - Settings opens with the focus on General in the rail; Shift+Tab goes to X.
  - Tab goes from the rail to the page (fMax, fTitles, fFiles), then to the foot (Done), then out to the browser (the body), and back to X.
  - In the rail, ArrowDown, End, Home and ArrowUp (which wraps) move the focus without opening the page. Enter or Space opens it, as the plan says.
  - Esc in Your name after typing puts back the saved value and keeps Settings open. Esc again closes Settings, and the focus is back on the gear.
  - No page errors.
- **Rail at 1280x860:** 17 pages and 4 headings fill 714 px of a 714 px rail, with no scrolling, on 16 of the 17 pages. Models & keys is covered under "Not finished".

## Not finished, and notes for the plan owner and the next packages

- **Rail fit on pages with a section index.**
  - On Models & keys, the index under its rail button (Add a service, On this computer) adds 58 px, so the rail scrolls there. Account falls below the fold; the shown page stays in view.
  - The plan asks for both the rail index and all 17 pages in view at 1280x860. With its sizes the rail is already 714 of 714 px without an index, so both cannot hold.
  - Modes, Prompts & commands, Computer and Passwords & keys will do the same once their sections are drawn.
  - I did not change it. It needs a decision in the plan: smaller rows, or no index in the rail.
- **--warn equals --accent.**
  - The plan's tokens set --warn to #d2a95a in dark (the same as the accent), and to #7d5a12 in light (close to the accent #8a6316).
  - So `.meter.is-warn` looks like a normal meter.
  - I kept it as the plan says. It is worth a token change before Storage and At a glance use the warning colour.
- **Page title twice on a phone.** An open page has its name in the head (#setTitle) and again as the page's own sticky h3. The plan keeps the h3 because tests read it; a later package may hide it on phones.
- **Pages that show only their head until their packages come:** Notifications, Prompts & commands, Tools, Modes, Passwords & keys and Storage. All their sections are stub boxes, hidden as required. Other pages hide their stub sections:
  - General: At a glance, This app;
  - Appearance: Accessibility;
  - Models & keys: Your AI services;
  - Security: Locking;
  - Data controls: Archived chats.
- **sandbox/editor.js:73** (the editor package's file) still compares `setTab === 'auto'`. After stopping a sandbox, its second refresh no longer runs; the refreshPart of envsChanged still runs first.
- **ux/shots.js** stops on the phone after the first Settings page, because it clicks rail buttons that a phone hides while a page is open. settings-shots covers every phone page through the page list and the back button.
- **'Failed to load resource: 503'.** The console shows this when Computer is opened on a stack without a runner, because the sandbox API answers 503. It is not an error of the page and is the same as before.

## Fix round

The check of 20f97a8 named eight issues: two musts, four shoulds and two nits. I confirmed all eight, with the checker's probes (ux/build/foundation/verify/probe*.js) and with new tests that fail on the code of 20f97a8. All eight are fixed in one new commit on `gui-foundation`:

| Commit | What |
|---|---|
| c604643 | Settings fixes: a first visit opens at the Anthropic key, the rail shows every page, a key typed during its check is not lost |

None was rejected. The builder's report above is kept as it was (it is also in ux/build/foundation/builder-report.md). Its line about REPORT.md is about the build round: this round writes the file.

### What was fixed, per issue

1. **MUST: + › Settings on a first visit (ui/settings.js, settingsEntry).**
   - Confirmed: on a site without a road to Claude (no site key, no hand-made block), + › Settings opened General on a computer and the page list on a phone. Only the gear opened the Anthropic key.
   - Fix: one helper that both doors call, `openSettingsHome()` in ui/settings.js: `hasAnyKey() ? openSettings() : openKeyFor('anthropic')`. The gear (ui/events.js) and the + menu line both use it. ui/events.js no longer imports hasAnyKey and openSettings.
   - Now both land on Models & keys with the focus in #key-anthropic, marked, at 1280x860 and at 390x844. On a phone that is the page with its back button, not the page list.
2. **MUST: the rail scrolls on Models & keys (index.html, ui/settings-pages.js).**
   - Confirmed: scrollHeight 772 against clientHeight 714. Storage and Account were cut off.
   - Fix: `placeIndex()` puts the index on the page whenever the rail copy would make the rail scroll on a computer.
     - It sets `#settings.index-on-page`. That hides the rail copy and shows the page copy under the intro, in the phone's style (pills).
     - It runs each time the index is painted and when the window is resized.
     - The rail copy is still built, and it shows when the rail has room, for example with fewer pages or lower rows.
   - With the plan's sizes the 17 pages and 4 headings take 712 of 714 px, so at 1280x860 every index now stands on the page.
     - Today that is only Models & keys.
     - Modes, Prompts & commands, Computer and Passwords & keys get the same once their packages draw two or more sections with a heading.
   - Now the rail is 714 of 714 px on all 17 pages, with nothing cut off.
   - CSS: three `#settings.index-on-page` lines, in the foundation's Settings block, after `.set-sec > .set-index{display:none}`.
3. **SHOULD: a key typed while the key before it is being checked (checkKey/keepKey, checkLocal/keepLocal).**
   - Confirmed: typing sk-test-second during the check of sk-test-openai had these results:
     - sk-test-openai was saved;
     - the unsaved mark was cleared;
     - the line said 'Key works and is saved.' while the field showed the new key.
   - Fix: every check gets a number (`nextCheck`), per key field (`key-openai`) and for the local model (`local`).
     - Every step that saves or discards what was typed there also takes a number: keepKey, removeKey and the foot's Discard, and keepLocal with its Discard.
     - After each await, a check stops without a word when a later step came.
     - It also stops when the field no longer holds what was checked. Then nothing is saved. The line says 'The key changed since you checked it. Check it again.' For the local model it says 'The address changed since you checked it. Check it again.' or 'The key changed since you checked it. Check it again.'
     - The field is marked unsaved again, so the dot, the foot (Discard, Save key) and the question of Done and X all come back.
     - Save anyway makes the same comparison. The model list of the service (S.models[p]) is set only after the comparison.
   - Also hardened: typedLocal compares with `(S.localUrl or S.localKey) || ''`. Now an empty key field is never marked unsaved when the setting is missing.
4. **SHOULD: a door to a tall part lands in the middle of it (openSettingsAt).**
   - Confirmed: with 40 memory items, the door to setMemory centred the box. 'Use memory in new chats' and the Memory heading were above the view.
   - Fix: a part taller than half the page is scrolled to the top of its section.
     - It uses block 'start' and lands under the sticky head through scroll-margin-top, which `.set-box` now has too.
     - A smaller part is centred as before.
     - The focused control is then brought into view with block 'nearest'.
   - Now the heading and the first control are in view, on a computer (scrollTop 327) and on a phone.
5. **SHOULD: the focus falls to the body after a redraw (costs.js fillCosts, openSettingsAt).**
   - Confirmed on /costs: the door focused a button of the first drawing, and the late paint after loadServerSpend replaced it.
   - Confirmed on /tasks: the door focused a button of the first fill. A second fill, started by settings-replaced while the first waited for /api/tasks, replaced it.
   - Fix:
     - fillCosts returns its promise, which ends after the second drawing.
     - refreshTab keeps the running fills with their page.
     - `filled(page)` waits until no fill of that page runs, also one that started while it waited.
     - openSettingsAt waits for it before it scrolls, focuses and marks. It stops when the page shown or the dialog changed meanwhile.
   - Now the focus stays on 'Set a monthly budget' after /costs and on a button of the task list after /tasks.
6. **SHOULD: no tests for railKeys, paintIndex and watchSections, and the rail size.** Tests added; see below.
7. **NIT: Undo of a change on a page that is not shown (settings-save.js, undoLast).** The focus goes to the field when it can be seen, and otherwise to Done (#setSave), instead of to the body.
8. **NIT: the index marks the wrong section after a click on the last link.**
   - Confirmed: the IntersectionObserver (rootMargin -60% at the bottom) never saw the short last section in the top part of the page, so an earlier link stayed marked.
   - Fix: `markSection()` runs on every scroll of the page and on each paint. It marks:
     - the link that was clicked, for as long as the page stays where that click took it;
     - otherwise the last section, when the page is scrolled to its end;
     - otherwise the last section whose top has come up to the head of the page (64 px).
   - The IntersectionObserver is gone.

### Deviations and why (this round)

- **The section index on a computer stands on the page** in the phone's style whenever the rail would have to scroll for it. At the plan's sizes with 17 pages, that is always.
  - The plan puts it in the rail, under the button of the shown page.
  - With the plan's sizes the rail index and the acceptance line ('the rail shows all 17 pages and the 4 group headings without scrolling') cannot both hold. The acceptance line wins, as the checker proposed.
- **The index is marked from a scroll handler**, instead of the plan's IntersectionObserver, so that a clicked link and a short last section are marked (issue 8).
- **A key that changed during its check: neither key is saved.** The checked key is not the one the person wants any more, and the new one is not checked. The line asks to check again, and the field stays marked unsaved (issue 3).

### Tests changed and added

No existing test was changed. The header comment of test/ui/settings-doors.test.js got one sentence, because the file now also covers the rail, the keyboard and the index.

Added to **test/ui/settings-doors.test.js** (13 to 18 tests):
- **'while no service is ready, + › Settings and the gear open the Anthropic key field, on a computer and on a phone'** (issue 1).
  - A stack of its own: SITE_ANTHROPIC_KEY empty, no hand-made road.
  - At 1280x860 and at 390x844, both doors land on #key-anthropic: focused, marked and in view, and not on the page list.
  - The 404s of the road check are not counted as page errors, as in claude.test.js.
- **'the keyboard goes X, rail, page, foot; arrows move in the rail; Esc puts back a field, then closes; at 1280x860 the rail shows every page'** (issues 2 and 6).
  - The acceptance's keyboard walk, from the gear with Enter:
    - Shift+Tab goes to X; Tab goes through the rail as one stop, then the page, then the foot.
    - ArrowDown, End, Home and ArrowUp (which wraps) move in the rail; Enter shows the page.
    - Esc in Your name puts back its value; Esc again closes Settings, and the gear has the focus.
  - Then every page: 17 pages and 4 headings, no scrolling, nothing cut off.
- **'the index of a long page stands on the page while the rail is full, and in the rail when it has room; it marks the section it took you to'** (issues 2, 6 and 8).
  - On Models & keys the index is on the page, not in the rail.
  - A click on the last link brings its section into view and marks it. Scrolled to the top, the first link is marked; scrolled to the end, the last.
  - A style in the test makes the rail rows lower. On resize the index moves into the rail:
    - ArrowDown goes from the page's button through its links to the next page's button;
    - Enter on a link scrolls the page and marks it;
    - without the style, the index goes back to the page.
- **'a door to a part taller than the page shows the top of its section, with its first control focused and in view'** (issue 4). 40 memory items, on a computer and on a phone (a second tab).
- **'a door to a part that is drawn again while the door waits (Usage & costs, Scheduled tasks) focuses a control of the last drawing'** (issue 5).
  - /api/spend is answered a second late.
  - /api/tasks is answered 800 ms late, and a second fill starts while the first waits.

Added to **test/ui/settings-save.test.js** (13 to 16 tests):
- **'a key typed while the key before it is being checked is not saved: its line says it changed, and it stays marked as not saved'** (issue 3).
  - The OpenAI model list comes 1.5 s late.
  - Nothing is saved; the line, the dot and the foot show it, and Done asks.
  - Checked again, the new key is saved.
- **'an address of the local model typed while the address before it is being checked is not saved either'** (issue 3). It ends with Discard.
- **'Undo gives the focus to the field it changed, or to Done when that field is on a page that is no longer shown'** (issue 7).

Each of the eight new tests fails on the code of 20f97a8: the new tests were run against the old web/ and index.html. The failures:
- first visit: TimeoutError, because the focus never reaches #key-anthropic;
- keyboard and rail: the rail scrolls, and tab-storage and tab-account are cut off;
- index: the index is in the rail, and the rail scrolls;
- tall door: the focused control and the heading are not in view;
- redraw: the focus is not in the box;
- key typed during the check: sk-test-openai is saved, there is no dot, and the line says 'Key works and is saved. 2 models available.';
- address typed during the check: 'Connected and saved. 1 model found: local-test-model';
- Undo on another page: the focus is on the body.

### Files touched outside the package list

None. This round changed 8 files, all in the package's list:
- index.html (only the foundation's Settings CSS block);
- web/app/ui/settings.js, web/app/ui/events.js, web/app/ui/settings-pages.js, web/app/ui/settings-save.js and web/app/features/costs.js;
- test/ui/settings-doors.test.js and test/ui/settings-save.test.js.

There is no new module and no new import across layers (arch 10 of 10, KNOWN_UPWARD unchanged).

### compare.js output (this round)

- inventory.js on c604643 wrote ux/build/foundation/inventory.json. It reported no errors.
- `node ux/compare.js ux/inventory-before.json ux/build/foundation/inventory.json ux/build/foundation/renames.json` (8 renames) wrote ux/build/foundation/compare.txt.
- The output is the same as on 20f97a8: GONE 0, MOVED 25, NEW 14. The two index links are still under tab-models; they are now the copy on the page.

```
GONE: in no screen any more (0)

MOVED or also elsewhere (25)
  input:text Your name   settings: tab-general  ->  settings: tab-personal
  textarea Instructions for every chat   settings: tab-general  ->  settings: tab-personal
  input:checkbox Read replies aloud automatically   settings: tab-general  ->  settings: tab-voice
  select LanguageAutomaticEnglish (US)English (UK)Dutch (Belgium)Dutch (Netherlands)French (Belgium   settings: tab-general  ->  settings: tab-voice
  select Reading speedSlowNormalA bit fasterFastVery fast   settings: tab-general  ->  settings: tab-voice
  select Speech to textAutomaticBrowserOpenAI (your key)   settings: tab-general  ->  settings: tab-voice
  input:checkbox Use memory in new chats   settings: tab-memory  ->  settings: tab-personal
  button Add something to remember   settings: tab-memory  ->  settings: tab-personal
  input:checkbox Use the computer in chats   settings: tab-auto  ->  settings: tab-computer
  select Ask before a command runs   settings: tab-auto  ->  settings: tab-computer
  button Terminal   settings: tab-auto  ->  settings: tab-computer
  button Turn internet off   settings: tab-auto  ->  settings: tab-computer
  button Use   settings: tab-auto  ->  settings: tab-computer
  button Edit   settings: tab-auto  ->  settings: tab-computer
  button New environment   settings: tab-auto  ->  settings: tab-computer
  button From a Git repository   settings: tab-auto  ->  settings: tab-computer
  button Import   settings: tab-auto  ->  settings: tab-computer
  button Activity log   settings: tab-auto  ->  settings: tab-computer
  button Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security
  button Export chats   settings: tab-privacy  ->  settings: tab-data
  button Import chats   settings: tab-privacy  ->  settings: tab-data
  button Delete all chats   settings: tab-privacy  ->  settings: tab-data
  input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (14)
  a Add a service   (in: settings: tab-models)
  a On this computer   (in: settings: tab-models)
  button All settings   (in: settings: shell)
  button Voice   (in: settings: shell)
  button Notifications   (in: settings: shell)
  button Prompts & commands   (in: settings: shell)
  button Tools   (in: settings: shell)
  button Modes   (in: settings: shell)
  button Scheduled tasks   (in: settings: shell)
  button Passwords & keys   (in: settings: shell)
  button Data controls   (in: settings: shell)
  button Storage   (in: settings: shell)
  button Undo   (in: settings: shell)
  button Save key   (in: settings: shell)
count settings: tab-general: 9 -> 3
count settings: tab-look: 22 -> 21
count settings: tab-memory: 2 -> 0
count settings: tab-auto: 13 -> 0
count settings: tab-privacy: 5 -> 0
count settings: shell: 11 -> 24
count settings: tab-personal: 0 -> 4
count settings: tab-voice: 0 -> 4
count settings: tab-computer: 0 -> 13
count settings: tab-tasks: 0 -> 1
count settings: tab-security: 0 -> 1
count settings: tab-data: 0 -> 4
```

### Checks (final run on c604643)

The outputs are in ux/build/foundation/fix/final-*.txt.
- lint (eslint web/app): `✖ 5 problems (0 errors, 5 warnings)`. These are the same 5 as before: chat/versions.js versions and vi, core/providers.js LEVEL, features/visuals.js fs, features/voice.js openVoiceMenu.
- arch (test/arch.test.js): 10 tests, 10 pass, 0 fail.
- unit (test/unit/*.test.js): 151 tests, 151 pass, 0 fail.
- api + runner (api/test/*.test.js api/test/unit/*.test.js runner/test/spec.test.js runner/test/egress.test.js): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.
- browser (test/ui/*.test.js, concurrency 3, with the runner variables): 427 tests, 399 pass, 0 fail, 0 cancelled, 1 skipped (SLEUTEL_SLOW), 27 todo.
- The whole browser set ran twice.
  - The first run had the same result. After it I only shortened long lines in the two new test files and the title of the keyboard test. The second run is the final one.
  - The commit message was then amended (the same tree).
- test/install/*.test.js was not run, because it runs install.sh, which GUI-RULES forbids. This round adds no module.

### Flaky tests

None in this round. Both full runs and every run of a single file passed with 0 failures.

### Looked at

- **28 screenshots** in ux/build/foundation/fix-shots/, at 1280x860 and 390x844, dark and light.
  - Made by ux/build/foundation/fix/fixshots.js, which follows ux/shots.js and keeps the localhost route.
  - The first visit (+ › Settings at the Anthropic key, marked); Models & keys with the index as pills under the intro and all 17 pages in the rail; the page after a click on its last link; Prompts & commands, Modes, Computer and Passwords & keys; the key that changed during its check (the line, the dot, 'Unsaved: OpenAI key' with Discard and Save key); the tall memory door (the Memory heading and 'Use memory in new chats' at the top); the /costs door after the late count.
  - Prompts & commands, Modes and Passwords & keys show only their head, as the builder's report says, until their packages come.
- **The checker's probes**, run on the fixed code (verify/probe1 to probe8):
  - the four doors of a first visit land on key-anthropic at both sizes;
  - the rail is 714 of 714 px on all 17 pages, and every door has its focused control in view;
  - after /costs and /tasks the focus stays on a button;
  - the tall memory door shows the heading and the control;
  - the key and the address typed during a check are not saved and stay marked;
  - Undo on another page focuses Done;
  - the keyboard walk is unchanged.

### Not finished

- The builder's first 'Not finished' item (the rail fit on pages with a section index) is settled by this round. The line 'Models & keys is covered under "Not finished"' under 'Rail at 1280x860' is settled too: it is now 17 of 17 pages.
- The other notes of the builder still stand:
  - --warn equals --accent;
  - the page title shows twice on a phone;
  - the pages that show only their head until their packages come;
  - sandbox/editor.js:73;
  - ux/shots.js on a phone;
  - the 503 of Computer without a runner.
- A door waits until the fills of its page end. A fill that waits for a server that does not answer holds the focus and the mark until it ends, because SYNC.api has no time-out. The page itself shows at once.
  - This was already so for the first fill of a page.
  - It now also holds for the second drawing of /costs, and for a fill that starts while the door waits.
- The index on the page scrolls away with the intro, as on a phone. It is not sticky.


## Checks (fixer)

lint (eslint web/app): ✖ 5 problems (0 errors, 5 warnings), the same 5 as before (chat/versions.js versions and vi, core/providers.js LEVEL, features/visuals.js fs, features/voice.js openVoiceMenu)
arch (test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (test/unit/*.test.js): 151 tests, 151 pass, 0 fail
api + runner (api/test/*.test.js api/test/unit/*.test.js runner/test/spec.test.js runner/test/egress.test.js): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo
browser (test/ui/*.test.js, concurrency 3, SLEUTEL_RUNNER_URL/TOKEN set): 427 tests, 399 pass, 0 fail, 0 cancelled, 1 skipped (SLEUTEL_SLOW), 27 todo. The whole set ran twice with the same result; the second run is the final one, after only long lines in the two new test files were shortened.
inventory.js on c604643: no errors. compare.js: GONE 0, MOVED 25, NEW 14, the same as on 20f97a8.
The 8 new tests each fail when run against the web/ and index.html of 20f97a8.
Flaky tests: none in this round.
Outputs: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/foundation/fix/final-{lint,arch,unit,api,ui}.txt

Rejected: []
