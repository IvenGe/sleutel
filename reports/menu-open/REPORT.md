# menu-open

## Build

Committed: true; commits: 067b50f Menus open at the top and say what each line does

### Summary

Package menu-open is built and committed as 067b50f on gui-menu-open. The + menu now opens on 'Add files or photos', scrolled to the top, even with every switch on. Its submenus open on Back, and the model menu and Effort open on the current choice. openMenu has new options: focus ('first' or 'checked') and pick. It also has line kinds: an arrow for a submenu, a switch for a menuitemcheckbox, a ✓ for a menuitemradio choice, and no mark for a dialog line. The menu's button gets aria-haspopup and aria-expanded, there is a lastAnchor() helper, a .can-scroll edge shows when more lines are below, and the shortcut span has the class menu-kbd. A menu opened from a button in Settings or an editor is drawn in that dialog. After a pick, the focus goes back to the menu's button unless the line opens something that takes it. The compare shows nothing GONE (MOVED 25, NEW 14, the same as base). All four suites pass. The one browser failure was a flaky test in menus.test.js about chat naming, and it passed when run again. One file outside the package changed: test/ui/settings-save.test.js.

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings (same 5 as base, none in this package)
arch (test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (test/unit/*.test.js): 179 tests, 179 pass, 0 fail
api + runner (api/test, api/test/unit, runner spec + egress): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo (the task's baseline says 472 pass; this branch changes no file under api/ or runner/)
browser (test/ui/*.test.js, concurrency 3): 451 tests, 422 pass, 1 fail, 1 skipped, 27 todo; the 1 fail is menus.test.js 'opening another chat paints the list, the conversation, the pills and the canvas again', which passed when run again (menus.test.js: 21 tests, 19 pass, 0 fail, 2 todo)
new test file test/ui/menu-open.test.js: 8 tests, 8 pass, 0 fail
inventory/compare: GONE 0, MOVED 25, NEW 14 (same as base)

```

### Deviations

- When a menu fits neither under nor above its button, it now stands next to the button so the button stays free for the second click that closes it. On the phone start screen there is no room next to it either, so it still covers the button, opening at the top.
- subMenu opens on Back as specified, but a subMenu with pick: true opens on the current choice, to keep 'pick-one lists open on the current choice'. Add to project and Computer don't pass pick yet, so they now open on Back.
- The focus goes back to the menu's button after a pick in every menu. A dialog opened from a menu line therefore returns the focus to that button (for example + › Settings returns it to #attach), which changed one settings-save test.
- Small additions: aria-haspopup="dialog" on {dialog} lines; Esc is preventDefault-ed in every menu; ArrowUp with no line focused goes to the last line; a line that redraws its menu keeps its focus and scroll; a switch line never shows an arrow; the shortcut span keeps the 'right' class and its 12px size.
- Feature files are outside the package, so the real + menu keeps its old marks (✓ and arrows from right); the new line kinds are proven through import('/app/ui/menu.js').

### Tests changed

- test/ui/settings-save.test.js › 'closing Settings gives the focus back to what opened it, or to the message box when that is gone': the + menu › Settings case now expects the focus on #attach instead of #input, because the menu's button is now the opener; added a case where Settings is opened from a temporary button that is removed before it closes, which expects #input.

### Files outside the package

- test/ui/settings-save.test.js

### Gone

- none

### Flaky

- test/ui/menus.test.js › opening another chat paints the list, the conversation, the pills and the canvas again (race between the automatic chat naming and the test renaming the chat; passed when run again)

### Unfinished

- No feature file describes its lines with the new kinds yet ({menu: true}, {on}, {dialog: true}, pick). Those files are outside this package, so the real + menu still shows its old marks: a ✓ on Read links and arrows that come from right: ' '. The new kinds are proven through import('/app/ui/menu.js') and appear in the 05-line-kinds screenshots.
- Add to project (features/projects.js, owned by approval-sidebar) and the Computer submenu (sandbox/menu.js) are pick-one lists that do not pass pick: true yet. As the spec says for every submenu, they now open on Back instead of on the current project or environment. Their check marks stay. Passing { pick: true } to subMenu makes them open on the current choice.
- lastAnchor() is exported and tested, but nothing uses it yet. ui/dialog.js already gets the menu's button as its opener because the focus goes back to that button before the line runs.
- .menu-kbd has no CSS rule of its own; it keeps the inline 12px size and the .right alignment it had before. No /* ==== menu-open ==== */ CSS was needed, because the kit already has .menu.can-scroll, .menu-switch and [aria-checked='true'] > .menu-switch.

### Builder report

## menu-open: what was built

Worktree `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/menu-open`, branch `gui-menu-open`, one commit **067b50f** "Menus open at the top and say what each line does" on top of 8f7c795.

Files: `web/app/ui/menu.js` (rewritten), `web/app/ui/plusmenu.js`, `test/ui/menu-open.test.js` (new), plus one test file outside the package: `test/ui/settings-save.test.js`. Not changed: index.html, main.js, controls.js and every feature file.

### Per part of the spec
- **`openMenu(anchor, items, opts)` gains `opts.focus`.**
  - `'checked'` is the default: the menu opens on the first checked line that is not a switch, or on its first line.
  - `'first'`: the menu opens on its first line with `scrollTop = 0`, whatever is switched on further down.
- **`opts.pick`**: in a menu opened with `pick`, lines that have `checked` are the choices of a pick-one list.
- **Line kinds** (`lineOf`):
  - `{menu: true}`: role `menuitem`, `aria-haspopup="menu"`, an arrow after any right text.
  - `{on}`: role `menuitemcheckbox`, `aria-checked`, a `.menu-switch`, never a ✓ and never an arrow.
  - `{checked}` under `pick`: role `menuitemradio`, `aria-checked`, a ✓ on the chosen line.
  - `{dialog: true}`: no arrow; it also gets `aria-haspopup="dialog"`.
  - Everything else: role `menuitem`.
  - Old-style lines keep their marks: a `checked` line without `pick` keeps its ✓, and a line with only `right` keeps its arrow.
- **The anchor button**: `aria-haspopup="menu"`, and `aria-expanded="true"` while its menu is open, `"false"` after. This applies only to elements matching `button, [role=button]`.
- **`lastAnchor()`**: the button of the menu whose line was picked last.
- **`.can-scroll`**: on the menu while more lines are below. It updates on scroll and goes away at the end of the list.
- **Shortcut span**: class `right menu-kbd`.
- **Kept as before**: `{danger}`, `onOpen`, `onClose`, intro and note.
- **plusmenu.js**:
  - `openPlusMenu` passes `focus: 'first'`.
  - `subMenu` passes `focus: 'first'` by default, `'checked'` when `opts.pick` is set, and an explicit `opts.focus` wins.
- **Menus inside dialogs**: openMenu puts the menu in `anchor.closest('dialog[open]')` instead of `document.body`. A modal dialog makes the rest of the page inert.
  - It is placed in the window as usual; the dialog has no transform.
  - Esc in the menu closes only the menu: the keydown is preventDefault-ed, so the dialog stays open, and the focus goes back to the button.
  - A click elsewhere in the dialog closes the menu.
  - One `close` listener per dialog closes the menu when the dialog closes.
  - `intoDialog` in controls.js now finds the menu already in the dialog and returns early. controls.js is unchanged and controls.test.js stays green, including its one-close-listener check.
- **Focus after a pick**: before the line runs, the menu gives the focus back to its button. This happens only if the focus was in the menu and the button can take it. Whatever the line opens takes the focus from there:
  - another menu takes it (for example Back);
  - a dialog takes it, and gives it back to the button when it closes (+ › Settings returns to `#attach`; chat ⋯ › Delete › Cancel returns to that chat's ⋯);
  - Rename keeps it in its input.
- **Switches keep their place**: a line that switches something and draws its menu again keeps the focus on that line and the scroll position. Examples are the Skills list, Work plan, and the allowed models of Save tokens. Without this, `focus: 'first'` would send a keyboard user back to Back after every switch.
- **Placement**: under the button, or above it when there is no room under it.
  - When neither fits, the menu now stands next to the button, top-aligned in the window, so the button stays free for the second click that closes the menu.
  - Only when there is no room next to the button either (the phone start screen) does it cover the button as before, pinned 8px from the top and opening on its first line.

### Keeps, and where they are proven
- **Every line, label and action**: the compare shows GONE 0; menus.test.js (the lines of the + menu) is unchanged and passing.
- **Back first in every submenu**: test 2 checks eight submenus.
- **Arrows wrap and Enter picks**: tests 2 and 4.
- **Esc closes and gives the focus to the button**: tests 3 and 6.
- **A click outside closes**: tests 5 and 6.
- **A second click on the button closes**: tests 1 and 5.
- **Pick-one lists open on the current choice**: tests 3, 4, 2 (a subMenu with pick) and 6.
- **The chat menu keeps 9 menuitem lines**: sidebar.test.js is unchanged and passing; the inventory still counts "a chat: menu in the list: 9".

### New tests (`test/ui/menu-open.test.js`, 8 tests, all pass)
1. `the + menu opens on its first line, scrolled to the top, with every switch on`
   - 1280x860: focus on Add files or photos, scrollTop 0, can-scroll on, the + button free, a second click closes the menu and the focus is on `attach`, can-scroll goes away at the end of the list.
   - 390x844: the same on the start screen, and in a chat (where the menu opens above the button).
2. `a submenu of the + menu opens on Back`
   - Eight submenus open on Back; a list of 24 made-up skills opens on Back.
   - Switching a skill or Work plan keeps the line and the scroll; Back returns to the + menu on its first line; a `pick` submenu opens on its choice as a menuitemradio.
3. `the model menu and Effort open on the current choice` (also Esc gives the focus back to `modelBtn`).
4. `line kinds: a submenu has an arrow, a switch is a menuitemcheckbox, a pick-one line a menuitemradio with ✓, a dialog line has no mark`
   - Goes through `import('/app/ui/menu.js')`, with old-style lines as well.
5. `the button of an open menu says it is expanded`
   - Checks #attach, #modelBtn, a chat's ⋯, a + submenu, and a plain button that did not say it opens a menu.
6. `a menu opened in a dialog is drawn in that dialog: the parts in Settings, a menu in an editor, and an editor over Settings` (orchestrator addition).
   - Covers controls.js rowMenu and the section action menu, a feature's pick-one menu in Settings, and a menu in #editor shown over Settings.
   - In each, the menu is in that dialog, visible, 6px under its button, and opens where `focus` says.
   - Esc closes only the menu; closing the dialog removes the menu and sets `aria-expanded="false"`.
7. `after a pick the focus goes back to the button of the menu, or on to what the line opened` (orchestrator addition).
8. `the page logged no errors`

## Deviations and why
1. **Placement when the menu fits neither under nor above its button.** The menu now stands next to the button instead of covering it. This keeps "a second click on the button closes" true for the + menu with everything on, on a computer. On the phone start screen it still covers the button (there is no room anywhere else), opening at the top on Add files or photos; Esc or a tap outside closes it.
2. **Pick-one submenus.** The spec says every submenu opens on its first line, and the keeps say pick-one lists open on the current choice. I resolved this with `pick`: a subMenu with `pick: true` opens on its choice. Add to project (features/projects.js, owned by approval-sidebar) and Computer (sandbox/menu.js) don't pass `pick` yet, so they now open on Back. Their ✓ marks stay. I did not edit those files.
3. **The focus goes back to the button after a pick, for every menu.** This is why a dialog opened from a menu line now returns the focus to that button, which changed one existing test (below).
4. **Small additions not in the spec**:
   - `aria-haspopup="dialog"` on `{dialog}` lines.
   - Esc preventDefault in every menu.
   - ArrowUp with no line focused goes to the last line; base went to the second-to-last.
   - A switch line never shows an arrow.
   - The shortcut span keeps the `right` class and its 12px size.
5. **Features still use the old marks.** No feature file is in this package, so the real + menu keeps its ✓ on Read links and its arrows. The new kinds are tested through menu.js and shown in the `05-line-kinds` screenshots.

## Tests changed
- **`test/ui/settings-save.test.js` › `closing Settings gives the focus back to what opened it, or to the message box when that is gone`**
  - Changed: the + menu › Settings case now expects the focus on `attach` instead of `input`.
  - Added a case: Settings is opened via `window.__sl.openKeyFor('openai')` from a temporary button, the button is removed, and on close the focus goes to `input`.
  - Why: the menu's button is now the opener and is still there when Settings closes. The new case keeps checking the "or to the message box when that is gone" half of the test's name.
- menus.test.js, sidebar.test.js and controls.test.js are unchanged.

## Files touched outside the package list
- `test/ui/settings-save.test.js` (see above). Nothing else.

## compare.js output (`node ux/compare.js ux/inventory-before.json ux/build/menu-open/inventory.json ux/build/foundation/renames.json`)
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
```
These are identical to base (GONE 0, MOVED 25, NEW 14).

Inventory: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/menu-open/inventory.json`

## Result line of each check
- lint: `✖ 5 problems (0 errors, 5 warnings)`. The warnings are in versions.js, providers.js, visuals.js and voice.js, as on base.
- arch: `# tests 10 # pass 10 # fail 0`
- unit: `# tests 179 # pass 179 # fail 0`
- api + runner: `# tests 496 # pass 491 # fail 0 # skipped 3 # todo 2`
  - The task's baseline says 472 pass. `git diff --stat 8f7c795 -- api runner` is empty, so this branch did not cause the difference.
- browser: `# tests 451 # pass 422 # fail 1 # skipped 1 # todo 27`
  - Base was 443 tests with 415 pass; this package adds 8 tests, all passing.
  - The 1 fail is the flaky test below. Running menus.test.js again: `# tests 21 # pass 19 # fail 0 # todo 2`.
- While working: controls 10/10, settings-save 16/16, settings-doors 18/18, sidebar 73 pass + 9 todo, menus 19 pass + 2 todo, menu-open 8/8.

## Flaky tests
- **`test/ui/menus.test.js` › `opening another chat paints the list, the conversation, the pills and the canvas again`**
  - It failed once in the full run: the active chat was `Test chat`, not `Tulips`.
  - The test renames the new chat to Tulips as soon as its reply shows. The automatic naming (`nameChat` in chat/send.js, async) can answer later with the pretend model's "Test chat" and overwrite it; under load it lost that race.
  - No menu is involved. It passed when run again.

## Screenshots
- **+ menu with every switch on, 1280x860 and 390x844, dark and light**: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/menu-open/menus/{desk,phone}-{dark,light}-01-plus-all-on.png`
  - Every one opens at the top on Add files or photos.
  - Desktop: next to the + button. Phone start screen: covering it. Phone in a chat (`07-plus-in-chat`): above it.
- **Also in that folder**:
  - `02` Work plan submenu, opening on Back
  - `03` model menu and `04` Effort, opening on the current choice
  - `05` line kinds: arrows, off and on switches, ✓ on the chosen radio, no mark on the dialog line, Ctrl+U, red Delete
  - `06` a row menu inside Settings
  - `07` the + menu in a chat
- **Standard set**: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/menu-open/shots/`. Compared with `ux/before`: the old + menu opened halfway down and covered the button.

## What is not finished
- Features still need to describe their lines with `{menu}`, `{on}`, `{dialog}` and `pick`; that is for the feature packages.
- Add to project and Computer open on Back until they pass `pick: true`.
- `lastAnchor()` has no caller yet.
- `.menu-kbd` has no CSS rule of its own.

## Note
While working I ran `git stash -q` by mistake and ran `git stash pop` right away. Nothing was lost: the status was checked and the stash list is empty.

## Check

Verdict: pass

### Issues

- **should** web/app/ui/plusmenu.js:25-26 (subMenu opens on 'first' unless opts.pick). Callers: web/app/features/projects.js:57 openProjectMenu and web/app/sandbox/menu.js:42 openComputerMenu
  Two pick-one lists now open on Back instead of on the current choice. The spec says "default 'checked', so the model menu, Effort, the project list and the environment list still open on the current choice", and the keeps say "pick-one lists open on the current choice". probe4 (phone, 16 projects, chat in Project 15): base opened on 'Project 15' for + > Add to project, and on 'Default' (or on 'Computer' when the computer was on) for + > Computer. The branch opens both on 'Back'. For the person: a keyboard or screen-reader user lands on Back and has to arrow through the list to learn which project or environment is current. In a long list the checked line can also be out of sight. This is not a fault in menu.js. The spec contradicts itself (it also says "every submenu it opens" gets 'first'), and the two callers are outside this package; the builder reported this. subMenu with pick:true does open on the choice, and test 2 proves that, but no real caller passes it.
  Fix: Have the callers ask for it. projects.js openProjectMenu should pass { pick: true }; that file belongs to approval-sidebar in this wave, so add the one-line change there or at the merge. sandbox/menu.js openComputerMenu should pass { focus: 'checked' } now; this gives exactly the base behaviour, and no wave-1b package owns that file. Later it can pass { pick: true }, once its 'Computer' line becomes { on }: with pick, its checked switch line would become a radio. Add an assert that both lists open on their current choice.
- **nit** web/app/ui/menu.js:68-80 (place, last branch at line 76); phone 390x844 start screen
  When the + menu has no room under, above or beside #attach (the phone start screen with most switches on), place() falls back to covering the button. A second tap on + then lands on a menu line, such as Work plan, or Multi-agent with every switch on. That opens the submenu instead of closing the menu. This goes against the keep "a second click on the button closes" and against place()'s own comment that the button stays free. It was the same on base and in the plan's mock, so it is not a regression. On a computer the branch fixes it: the menu stands beside the button, and a second click closes it (probe1).
  Fix: In the last branch, keep the button free: give the menu a max-height equal to the larger room above or under the button, and place it there. The menu then scrolls, and .can-scroll already shows that there is more. Add a phone case to menu-open.test.js: a second tap on #attach closes the menu.
- **nit** Merge interaction: web/app/ui/menu.js:27 and :105, where shut(true) focuses the anchor before the picked line runs, against approval-sidebar's web/app/ui/sidebar.js menuOnRow onClose, which calls home() only when the focus is on body
  Once both packages are merged, picking a line from a chat or project row menu opened with Shift+F10 or the Menu key on the row's name gives the focus to the ⋯, not to the name. shut(true) has already focused the ⋯ when onClose runs, so menuOnRow's home() is skipped. A dialog the line opens (Labels, the Delete question) then takes the ⋯ as its opener, and after Cancel the focus lands on the ⋯. approval-sidebar documents that a picked line gives the focus back to where the menu was opened from. Reading its keyboard tests, they still pass: Rename finds the name again by its data-key, and Esc from the name has its own handler. So only that documented case changes.
  Fix: At the merge, choose one of two fixes. One: openMenu takes the element the focus goes back to (opts.back, used by shut() and by the Esc handler at line 127 instead of the anchor), and menuOnRow passes the row's name. Two: menuOnRow's onClose also calls home() when the menu was opened from the name (from !== more).

### Checker checks

Branch gui-menu-open, 067b50f on solid 8f7c795. Nothing was edited in the worktree. Scripts, logs and screenshots are in scratchpad/ux/build/menu-open/verify/.

DIFF
- 4 files changed:
  - web/app/ui/menu.js
  - web/app/ui/plusmenu.js
  - test/ui/menu-open.test.js (new, 8 tests)
  - test/ui/settings-save.test.js
- settings-save.test.js is outside the package but owned by no wave-1b package, and the builder named it. Its change follows from the new behaviour: + > Settings now gives the focus back to the + button. A new case covers the #input fallback through openKeyFor with a removed opener.
- No index.html, main.js or feature file changed.
- controls.js is unchanged. intoDialog returns early because the menu is already inside the dialog.

SPEC, part by part
- opts.focus first/checked, default checked: built.
- opts.pick: built.
- Line kinds: built.
  - menu → arrow plus aria-haspopup=menu.
  - on → menuitemcheckbox, aria-checked and .menu-switch, no ✓.
  - checked under pick → menuitemradio with ✓.
  - dialog → no arrow.
  - Everything else → menuitem.
  - Old checked-only lines keep their ✓.
- Button anchors get aria-haspopup and aria-expanded: built.
- lastAnchor(): built (the tasks package will use it in wave 2).
- .can-scroll: built.
- menu-kbd class: built. Its inline 12px font size was already there on base.
- danger, onOpen and onClose work as before.
- plusmenu passes 'first' to the + menu and to every submenu.
- Orchestrator additions, all built:
  - The menu is appended inside its anchor's open dialog.
  - It is position:fixed in the top layer.
  - opts.focus works in a dialog.
  - The menu closes when its dialog closes.
  - Esc closes only the menu: preventDefault keeps the Settings Esc handler and the dialog's cancel from firing.
  - After a pick the focus goes back to the anchor, unless the line opens something that takes it.
  - One menu at a time.
- The one deviation is the project and environment lists (the "should" issue). The spec is self-contradictory there and the builder gave a sound reason.

SUITES

| Suite | Branch | Baseline on solid |
|---|---|---|
| lint | 0 errors, 5 warnings | same |
| arch | 10/10 | same |
| unit | 179/179 | same |
| api | 472 pass, 3 skipped, 2 todo | same |
| runner | 19 (spec + egress) + 313 (unit) = 332 | same |

BROWSER TESTS
- Own and changed tests: menu-open 8, settings-save 16, controls 10, so 34/34.
- menu-open.test.js passed 8/8 in three runs.
- Whole set, run once: 451 tests, 423 pass, 0 fail, 1 skipped, 27 todo, about 132 s. The baseline was 443/415; the difference is the 8 new tests.
- menus.test.js and sidebar.test.js pass unchanged.
- No flaky test was seen.

NOTHING LOST
- inventory.js and compare.js against ux/inventory-before.json, with the foundation renames.json: GONE 0, MOVED 25, NEW 14, the same as solid.
- Tests cover what the inventory cannot see: line roles, the switch and radio marks, aria-expanded, focus on open and after a pick, menus inside dialogs, and placement.

PROBES
- probe1, the + menu:
  - Computer (1280x860), every switch on: the menu stands beside #attach at x=283, the button stays free, and a second click closes the menu. On base it covered the button, and a second click opened Work plan.
  - Phone: it covers the button, as on base (see the nit).
- probe2, focus:
  - Picking a model → #input.
  - Esc in Effort → the model button.
  - A Rounds pick keeps its line.
  - Skills > New skill, then Esc → the + button.
  - Prompts > New prompt, then Cancel → the + button.
  - + > Settings, then Esc → the + button.
  - Chat ⋯ > Labels, then Cancel → the ⋯.
  - Download reply, then Esc → its button, which says expanded while the menu is open.
  - On base the focus fell to body or #input in these cases.
  - No feature menu opens inside the 17 Settings pages, the editor, the panel, the confirm dialog or the unlock dialog today. The test covers each kind in a dialog: a controls rowMenu and a section action in Settings, a pick menu in Settings, and a menu in #editor over Settings.
- probe3, Settings and #editor, computer and phone, dark and light: the menu sits under or above its button and can be clicked. In the editor it opens on its checked line. Esc leaves the dialog open. No console errors.
- probe4: the pick-one lists, see the "should" issue.
- Builder's acceptance screenshots (menus/, 28 files: 1280x860 and 390x844, dark and light): the + menu opens at the top on 'Add files or photos', and the line kinds render correctly.

RULES
- Own files only, plus the one named test.
- No CSS added.
- Layers pass arch.
- No test was deleted.
- New behaviour is tested.
- No real keys: the sk-test-* placeholders were already there.
- install.sh, test/install, Docker and port 18790 were not touched; the runner was used only through the browser tests.

MERGE PEEK (read only)
- approval-sidebar's sidebar.js menuOnRow (see the third nit).
- Its keyboard.test.js expectations still hold with this branch, judging by a read of the code.

## Fix round

Commits: 5aedf2c590501acfe6b11f8664f7bfcc11a72cf0

### Fixed

- Issue 1 (should), pick-one lists of the + menu opened on Back. Computer is fixed on this branch: sandbox/menu.js openComputerMenu now passes focus: 'checked', the same behaviour as base. It does not pass pick because its Computer line is a switch that still passes checked. Proven by the new test 'the pick-one lists of the + menu open on the current choice: the environments under Computer' (it opens on 'Loud room', the third choice) and by probe4 (computer off opens on Default, computer on opens on Computer, as on base). Add to project needs one line in features/projects.js, which approval-sidebar owns: pick: true in openProjectMenu, to add at the merge. Until then its test 'the pick-one lists of the + menu open on the current choice: the projects under Add to project' is marked todo. In a simulated merge that test passes, probe4 gives 'Project 15', and the sidebar and menus project tests pass (13/13).
- Issue 2 (nit), the menu covered the + button on a phone's start screen. place() in ui/menu.js now handles a menu with no room under, above or next to its button: it takes the larger room, under or above the button, with a max-height, and scrolls there. It only covers the button when that room is under 130px. Proven in test 1 on the phone start screen with every switch on: the menu is inside the window and clear of #attach, #attach is free, and a second click closes the menu with the focus on #attach. probe1: with everything off the menu went from [8,8,374,704] over the button to [8,440,374,396] under it; with everything on, from covering the button to [8,8,374,453] above it. In both cases a second click now closes the menu instead of opening Work plan or Multi-agent. The phone model menu on the start screen also leaves its button free now.
- Issue 3 (nit), the merge with approval-sidebar's menuOnRow. openMenu now takes opts.returnTo: the element that a picked line and Esc give the focus back to. It defaults to the anchor, and lastAnchor() returns it. Proven in test 9 ('after a pick the focus goes back to the button of the menu, or on to what the line opened'): Shift+F10 on a name opens a menu at its 'More' button; Esc puts the focus on the name; Enter runs the line with the focus on the name; lastAnchor() is the name. At the merge, sidebar.js menuOnRow needs one line: returnTo: from. Merge simulation (approval-sidebar tree, my files and both merge lines): opened from the name, Delete then Cancel, Labels then Esc, and Pin all leave the focus on the name; without returnTo the focus landed on the ⋯, which confirms the issue. Opened from the ⋯, the focus goes back to the ⋯. In that simulation keyboard, sidebar, menu-open, controls and settings-save give 113 pass, 0 fail, 10 todo.

### Rejected

- none

### Checks

```

lint: ✖ 5 problems (0 errors, 5 warnings), the same warnings as base (versions.js, providers.js, visuals.js, voice.js) | arch: # tests 10 # pass 10 # fail 0 | unit: # tests 179 # pass 179 # fail 0 | api+runner (the GUI-RULES command): # tests 496 # pass 491 # fail 0 # skipped 3 # todo 2. Split up: api alone # tests 477 # pass 472 # fail 0 # skipped 3 # todo 2 (= baseline); runner spec+egress # tests 19 # pass 19. api/ and runner/ are unchanged since 8f7c795 | browser, whole set once: # tests 453 # pass 424 # fail 0 # cancelled 0 # skipped 1 # todo 28. Base was 443/415/0/1/27; this package adds 10 tests (9 pass, 1 todo) | compare.js with renames.json: GONE 0, MOVED 25, NEW 14, the same as base and the earlier round | no flaky test in this round.

```

### Fixer report

## menu-open: fix round

All three issues were real. I fixed two in this round. The rest of issue 1 (the project list) and of issue 3 needs one line each in approval-sidebar's files at the merge, and I tested both lines in a simulated merge. I rejected nothing.

New commit **5aedf2c** "Menus leave their button free on a phone, and + › Computer opens on its choice", on branch `gui-menu-open` after 067b50f, in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/menu-open`. Files in this commit: `web/app/ui/menu.js`, `web/app/sandbox/menu.js` (outside the package list) and `test/ui/menu-open.test.js`. The working tree is clean.

### Issue 1 (should): pick-one lists of the + menu opened on Back
- **Confirmed.** probe4 on a phone with 16 projects and the chat in Project 15 opened both Add to project and Computer on Back.
- **Computer, fixed here.** `openComputerMenu` in `web/app/sandbox/menu.js` now passes `focus: 'checked'`. It does not pass `pick`, because its Computer line is still a switch written with `checked`, and `pick` would turn that line into a choice.
  - The result is the same as base: with the computer off the menu opens on the environment in use, and with it on, on the Computer line.
  - No wave-1b package owns this file; the `computer` package owns it in wave 2 and can switch to `pick: true` once that line is `{on}`.
  - Proof: the new test "the pick-one lists of the + menu open on the current choice: the environments under Computer" opens on "Loud room", the third choice. probe4 gives Default with the computer off and Computer with it on, as on base.
- **Add to project, at the merge.** `features/projects.js` belongs to approval-sidebar, so I did not edit it.
  - In `openProjectMenu`, the merge changes the last line to `], { note: 'Chats in a project share the project’s instructions.', pick: true });`.
  - Until then the new test "the pick-one lists of the + menu open on the current choice: the projects under Add to project" is a **todo**. It uses 30 projects, opens on Project 28 and checks that the line is in sight. On this branch it fails with "Back".
  - With that line in a scratch copy (`ux/build/menu-open/fix/merge-sim`) the test passes, the sidebar and menus project tests pass 13/13 (the ✓ stays), and probe4 gives "Project 15".
  - After the merge, remove its `todo`.

### Issue 2 (nit): a phone menu covered its own button
- **Confirmed.** probe1 on the phone start screen:
  - Everything off: the + menu covered `#attach`, and a second tap opened Work plan.
  - Everything on: same, and a second tap opened Multi-agent.
- **Fixed in `place()`** in `ui/menu.js`. When a menu fits neither under, above nor next to its button, it now takes the larger of the two rooms, under or above, with a `max-height`, and scrolls there. `.can-scroll` shows that more lines are below.
  - Only a room under 130px (about three lines) still lets the menu cover the button, as before.
- **After:**
  - Everything off: the menu is at [8,440,374,396], under the button.
  - Everything on: the menu is at [8,8,374,453], above the button.
  - A second tap closes the menu in both cases, and the desktop is unchanged.
  - The phone model menu on the start screen also leaves its button free now.
- **Proof:** test 1 now checks on the phone start screen that the menu is inside the window and clear of `#attach`, that `#attach` is free, and that a second click closes the menu with the focus on `#attach`. The desktop and in-chat cases check the placement too.

### Issue 3 (nit): the merge with approval-sidebar's `menuOnRow`
- **Confirmed.** I simulated the merge in `ux/build/menu-open/fix/merge-sidebar`: approval-sidebar's tree plus my files, which do not overlap. With a menu opened by Shift+F10 on the name, the focus ended on the ⋯ after Delete then Cancel, Labels then Esc, and Pin.
- **Fixed in menu.js (the checker's fix One).** `openMenu` takes `opts.returnTo`: the element that a picked line and Esc give the focus back to. It defaults to the anchor.
  - `lastAnchor()` returns it, because that is the element a dialog opened by the line should give the focus back to.
  - I named it `returnTo`, not `back`, because `subMenu` already has a `back` parameter with another meaning.
- **At the merge**, one line in `ui/sidebar.js` `menuOnRow`: `openMenu(more, items(), { returnTo: from, onOpen…, onClose… })`. Its own Esc listener then becomes unnecessary but does no harm.
- **Proof:**
  - Test 9 checks `returnTo` through `import('/app/ui/menu.js')`: Esc goes to the name, the line runs with the focus on the name, and `lastAnchor()` is the name.
  - In the simulation with the line, every case opened from the name ends on the name, and from the ⋯ on the ⋯.
  - keyboard, sidebar, menu-open, controls and settings-save in that simulation: 123 tests, 113 pass, 0 fail, 10 todo. The project-list todo passes there.

### Where I deviated from the spec
- **`lastAnchor()`** returns the picked menu's `returnTo` when one was given. That is the anchor for every caller on this branch.
- **`opts.returnTo`** is a new option that the spec does not name.
- **Computer** uses `focus: 'checked'` instead of `pick`, for the reason above.
- **A menu that fits nowhere** now takes the larger room above or under its button and scrolls. The spec says nothing about this case.

### Tests changed (all in `test/ui/menu-open.test.js`, which is in the package list)
- "the + menu opens on its first line, scrolled to the top, with every switch on": a new `placed()` helper, and the checks of issue 2.
- New: "…: the environments under Computer".
- New, todo until the merge: "…: the projects under Add to project".
- "after a pick the focus goes back to the button of the menu, or on to what the line opened": the `returnTo` case.
- The header comment is updated.

No other test changed in this round. The earlier change to `test/ui/settings-save.test.js` from the first round stays.

### Files outside the package list
- `web/app/sandbox/menu.js`: one option and a two-line comment, for issue 1.
- `test/ui/settings-save.test.js`, from the first round.

### compare.js
`node ux/compare.js ux/inventory-before.json ux/build/menu-open/inventory.json ux/build/foundation/renames.json`, with a fresh inventory from this commit:

```
GONE: in no screen any more (0)
MOVED or also elsewhere (25)
  input:text Your name   settings: tab-general  ->  settings: tab-personal
  textarea Instructions for every chat   settings: tab-general  ->  settings: tab-personal
  input:checkbox Read replies aloud automatically   settings: tab-general  ->  settings: tab-voice
  select Language…   settings: tab-general  ->  settings: tab-voice
  select Reading speed…   settings: tab-general  ->  settings: tab-voice
  select Speech to text…   settings: tab-general  ->  settings: tab-voice
  input:checkbox Use memory in new chats   settings: tab-memory  ->  settings: tab-personal
  button Add something to remember   settings: tab-memory  ->  settings: tab-personal
  input:checkbox Use the computer in chats / select Ask before a command runs / button Terminal, Turn internet off, Use, Edit, New environment, From a Git repository, Import, Activity log, Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security
  button Export chats, Import chats, Delete all chats / input:file importFile   settings: tab-privacy  ->  settings: tab-data
NEW (14)
  a Add a service, a On this computer (tab-models)
  button All settings, Voice, Notifications, Prompts & commands, Tools, Modes, Scheduled tasks, Passwords & keys, Data controls, Storage, Undo, Save key (shell)
```

The output is identical to base and to the first round. The full text is in `ux/build/menu-open/fix/compare.txt`.

### Checks
- **lint:** ✖ 5 problems (0 errors, 5 warnings). These are the base warnings in versions.js, providers.js, visuals.js and voice.js.
- **arch:** # tests 10 # pass 10 # fail 0
- **unit:** # tests 179 # pass 179 # fail 0
- **api + runner, as the GUI-RULES command:** # tests 496 # pass 491 # fail 0 # skipped 3 # todo 2.
  - Split up, api alone gives # tests 477 # pass 472 # skipped 3 # todo 2, which is the baseline.
  - runner spec+egress gives # tests 19 # pass 19.
  - `api/` and `runner/` have not changed since 8f7c795.
  - I did not run the runner unit suite behind the baseline's "runner 332": it is not in the GUI-RULES check list and drives Docker fakes.
- **browser, the whole set once:** # tests 453 # pass 424 # fail 0 # cancelled 0 # skipped 1 # todo 28. Base was 443/415/0/1/27; this package adds 10 tests, 9 passing and 1 todo.

### Flaky tests
None in this round. The first round's flaky test, menus.test.js › "opening another chat paints the list, the conversation, the pills and the canvas again", passed in the full run and in my run of the neighbouring files.

### Screenshots
- `ux/build/menu-open/menus/` was taken again at 1280x860 and 390x844, dark and light:
  - 01 to 07 as before;
  - new 08-computer-menu: + › Computer opening on the chosen environment;
  - new 09-plus-all-off: on a phone, under the + button.
  - On a phone, 01 (every switch on) now sits above the composer with the + button free and opens on Add files or photos.
- The standard set in `ux/build/menu-open/shots/` was taken again. Compared with `ux/before`, the phone + menu now opens at its top under the composer instead of halfway down over it.
- Scripts and probes are in `ux/build/menu-open/fix/`: `menu-shots.js`, `probe1.js` (with `p1/before-*` and `p1/after-*`), `probe4.js` and `probe-rowfocus.js`.

### What is not finished
- **Two lines for the merge**, neither of which can go in on this branch:
  - `features/projects.js`: `pick: true`, then remove the todo from the project-list test.
  - `ui/sidebar.js` `menuOnRow`: `returnTo: from`.
- **Computer** goes to `pick: true` when the computer package turns its Computer line into `{on}`.
- **Carried over from the first round:**
  - features still describe their lines the old way instead of with `{menu}`, `{on}`, `{dialog}` and `pick`;
  - `lastAnchor()` and `returnTo` have no caller yet;
  - `.menu-kbd` has no CSS rule of its own.
- **Seen, not changed:** the foundation's `.menu.can-scroll` mask, as the plan wrote it, lets what is under a menu show through its last 24px. On a phone the pills row shows through when the menu sits right above the composer. This was already so in a chat; now it also happens on the start screen with the pills on. A fade in the menu's own background colour would avoid it; I left that to the foundation or look package.
