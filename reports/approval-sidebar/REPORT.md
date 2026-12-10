# approval-sidebar

## Build

Committed: true; commits: 2407c77a4548548d8140f22b6815b93afd1b44ab A command that waits for your OK says where it runs, and its chat is marked in the list

### Summary

I built and committed approval-sidebar as 2407c77 on gui-approval-sidebar, and every check passes. The question before a command now says where it would run, for example 'Runs in “Default”: open internet · a sandbox for this chat.', and has a 'When to ask…' link to Settings › Computer. While its command waits, a chat shows 'Waits for your OK' in the list, kept in app.waiting. A skipped command is no longer counted as run ('Skipped 1 command', 'Ran 1 command, skipped 1'). 'Settings (Automation)' now reads 'Settings › Computer'. The chat and project rows open their menu with Shift+F10 or the Menu key, and Esc returns the focus to the row. They also get aria-current, aria-haspopup and aria-expanded. A project or label view has an 'All chats' button, and on a phone Esc closes the list and focuses #openSide. Nothing is GONE: compare gives GONE 0, MOVED 25 and NEW 14, identical to merge-1a. The browser set gives 448 tests: 421 pass, 0 fail, 1 skipped, 26 todo. The only file outside the package is index.html: three CSS rules under the package's own marker.

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings (the base's 5, all in files this package does not touch)
arch (node --test test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (node --test test/unit/*.test.js): 181 tests, 181 pass, 0 fail (base 179 + 2 new)
api + runner (api/test/*.test.js api/test/unit/*.test.js runner/test/spec.test.js runner/test/egress.test.js): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo. Split: api 477 tests, 472 pass, 3 skipped, 2 todo (same as base); runner spec+egress 19 pass, 0 fail
browser set (--test-concurrency=3 test/ui/*.test.js, runner at 18790): 448 tests, 421 pass, 0 fail, 1 skipped, 26 todo (base 443/415/0/1/27; +5 new keyboard tests, 1 former todo now passes)
sandbox-chat.test.js alone (with runner): 78 tests, 72 pass, 0 fail, 1 skipped, 5 todo
sidebar.test.js alone (unchanged): 82 tests, 73 pass, 0 fail, 9 todo
keyboard.test.js alone: 5 tests, 5 pass, 0 fail (5 runs in a row after the last change)
inventory.js + compare.js (foundation renames): GONE 0, MOVED 25, NEW 14, identical to ux/build/merge-1a/compare.txt

```

### Deviations

- I built the context line from envName, NET_TEXT[envNet(e)] and the environment's scope, not from envSummary. envSummary names the image and the storage ('Base image · open internet · a sandbox per chat, in memory') and does not give the spec's wording. The spec's example texts are produced exactly.
- index.html: the spec says 'none', but three rules were missing for the foundation's classes to work in place. I added them in one block under /* ==== approval-sidebar ==== */ at the end of the style element.
- The 'All chats' button has the back icon before its text; the foundation's .list-exit is a flex row with a gap. It stands after the label row, right above the chat headings, outside .list-head. Leaving a project with it also clears draftProject, as a second click on the project does, so the project pill goes too. It also clears a label filter.
- aria-current on the shown project is 'true', not 'page'. The open chat is the page; the project is a filter.
- The phone Esc listener is a capture keydown listener on document, registered when ui/sidebar.js loads, because main.js may not be touched.
- Added beyond the spec: the list keeps the focus when it is redrawn, found again by data-key. Without this, 'Esc gives the focus back to the row' fails whenever the list is redrawn. For mouse users the effect is that after a click on a project or a label chip the focus stays there, so that row's ⋯ stays visible (:focus-within) until the focus moves.
- Added beyond the spec: a rename box keeps the typed text and the cursor across a redraw. tool.js now redraws the list when a question starts or ends, and that redraw's blur used to save and close a rename in progress. Enter and Esc in the box call preventDefault, so the Enter does not also press the chat name that gets the focus back, which would open that chat.

### Tests changed

- test/unit/step-lines.test.js, 'summary: one kind of step, in the singular and in the plural': the expectation summary([cmd(), cmd({ skipped: true })]) === 'Ran 2 commands' pinned the bug the spec fixes. It is now summary([cmd(), cmd()]) === 'Ran 2 commands'; the plural is still checked.
- test/unit/step-lines.test.js, new 'summary: a skipped command is counted apart from the ones that ran': 'Ran 1 command, skipped 1', 'Ran 2 commands, skipped 2', a failed command still counts as run, and the order with 'thought it through'.
- test/unit/step-lines.test.js, new 'summary: a reply whose only command was skipped does not say that it ran one': 'Skipped 1 command', 'Skipped 2 commands', and 'Searched the web, skipped 1 command'.
- test/ui/sandbox-chat.test.js, 'with "always" in Settings a command waits for the user, and Run lets it go': 'When to ask…' added to the expected buttons. New checks: the context line 'Runs in “Default”: open internet · a sandbox for this chat.'; the 'Waits for your OK' mark on that chat's row, also after New chat; a click on the marked chat reopens it with the question; 'When to ask…' opens Settings on the Computer page with #sbxApprove visible, while nothing runs; the mark goes after Run.
- test/ui/sandbox-chat.test.js, 'a reply whose only command was skipped does not say that it ran a command': the todo is removed (it passes now). Also checks that the line reads 'Skipped 1 command' and that no row is marked as waiting after Skip.
- test/ui/sandbox-chat.test.js, 'an environment picked in the menu shows in the pill and decides what the sandbox is': also checks 'Runs in “Quiet room”: no network · a sandbox for this chat.'
- test/ui/sandbox-chat.test.js, 'an environment that asks about risky commands asks before the whole workspace is deleted': also checks 'Runs in “Shared desk”: no network · one workspace for all chats.'
- test/ui/sandbox-chat.test.js, the TROUBLE table used by 'what the server says of a sandbox in trouble reaches the model, and in short the step': two texts the model is told now say 'Settings › Computer' instead of 'Settings (Automation)' (the spec's :923 and :933).
- test/ui/keyboard.test.js (new): 'Shift+F10 on a chat row opens its menu and Esc gives the focus back'; 'the open chat is marked as the current page'; 'a project view has an All chats button that shows every chat again'; 'on a phone Esc closes the sidebar'; 'the page logged no errors'.

### Files outside the package

- index.html: one block of three CSS rules under the new marker /* ==== approval-sidebar ==== */ at the end of the style element. (1) '.cmd-ask .sbx-context{flex-basis:100%}': .cmd-ask is a wrapping flex row, so without it the context line sat between the buttons. (2) '.chat-item.is-waiting .chat-link{height:auto;min-height:34px;padding-block:5px}': .chat-link has a fixed 34px height with overflow hidden, which cut off the 'Waits for your OK' line. (3) '.chat-item.is-waiting .chat-link::after{display:none}': the unread dot would otherwise land on a line of its own under the mark, which has its own dot.

### Gone

- none

### Flaky

- keyboard.test.js 'Shift+F10 on a chat row opens its menu and Esc gives the focus back' failed once, in the second of three full runs: the box held 'iper ries' instead of 'Juniper ries'. The cause was a race in this package's own code, not test noise. The rename box got the focus at once with the caret at the end, and its name was selected only one task later, so the first letters typed were selected and then replaced. Fixed in this commit: a new rename box that gets the focus from refocus is selected at once, the late focus step does nothing when the box already has the focus, and the test waits for the whole name to be selected. It has passed 6 runs since (5 alone, 1 in the full set). No other test failed or timed out in the three full runs.

### Unfinished

- 'When to ask…' calls openSettingsAt('setSandbox') as the spec says. That opens Settings › Computer and focuses the first control of that box, 'Use the computer in chats'; 'Ask before a command runs' (#sbxApprove) is just below it. The plan has the computer package point it at sbxApprove in wave 2.
- Pre-existing todos in sandbox-chat.test.js that no package of this wave covers. Three commands still read 'Ran a command' with 'exit code undefined': one that was stopped, one past the limit, and one never run because the reply was stopped. Also: the rounds of OpenAI, DeepSeek and local models are not counted, and a file the model cannot read does not reach the sandbox with its own bytes.
- A search inside a project still has the heading 'N results'. The data package makes it '1 result in Garden'.
- app.waiting is not read yet by notifications (app-pages) or the idle lock (vault-lock). The plan has those packages do it.
- Overlap to watch when merging with menu-open: that package may also set aria-haspopup and aria-expanded in ui/menu.js. Both set the same values, so the duplication is harmless. menuOnRow depends on menuEl._anchor, closeMenu and opts.onOpen/onClose of ui/menu.js.

### Builder report

# approval-sidebar

The package is built and every check passes. It is committed as `2407c77` on branch `gui-approval-sidebar`, one commit on top of `8f7c795`, and the working tree is clean.

Worktree: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/approval-sidebar`

## What was built, per part of the spec

### core/app.js
- `app.waiting = new Set()`: the ids of the chats whose command waits for Run or Skip.

### sandbox/tool.js
- **Waiting mark:**
  - When the question shows, the code runs `uiOf(st).chat = chat; app.waiting.add(chat.id); queue(); renderList();`.
  - The `finally` of the wait runs `app.waiting.delete(chat.id); renderList();`. That covers Run, Skip, Run all, Stop and every other end, so the mark cannot stay behind.
  - `renderList` comes from `ui/sidebar.js`, a downward import.
- **Context line**, drawn each time the question is drawn and never stored: `<p class="sbx-context">Runs in “<name>”: <no network | limited network | open internet> · <a sandbox for this chat | one workspace for all chats>.</p>`.
  - It is built from `envOfChat(chat)`, `envName`, `NET_TEXT[envNet(e)]` and the environment's scope.
- **'When to ask…'** is a `btn-link` after Run / Skip / Run all in this reply. It calls `openSettingsAt('setSandbox')`.
- **Texts:** the four 'Settings (Automation)' are now 'Settings › Computer'. They are the refusal about extra packages, the failed install log, the failed setup script, and the refused network hosts; the last three are texts the model is told.
  - No 'Settings (Automation)' is left anywhere in the worktree, and `requests.pinned.json` had none.

### ui/step-lines.js
- Skipped commands are counted apart:
  - 'Skipped N command(s)' when none ran;
  - otherwise 'Ran N command(s)', plus ', skipped M' when some were skipped.

### ui/sidebar.js
- **Waiting mark:** `.is-waiting` on the row, and `<span class="chat-wait">Waits for your OK</span>` in the chat's link, under its name. It is added after the search marks the name, because that rewrites the link.
- **Open chat:** its link has `aria-current="page"`.
- **Row menus:** `menuOnRow(row, more, items)` is exported and used for both chats and projects.
  - The ⋯ gets `aria-haspopup="menu"` and `aria-expanded` (false, or true while the menu is open), with `.is-menu` as before.
  - Shift+F10 or the ContextMenu key on the focused row (its name or its ⋯) opens the row's menu. `preventDefault` stops the browser's own menu. A second press while the menu is open keeps it open.
  - Esc gives the focus back to where the menu was opened from: the name or the ⋯.
  - A picked line first gives the focus back to the row and then runs, so a rename box or a dialog comes back there.
  - Controls are found again by `data-key` (`chat:<id>`, `chat-more:<id>`, `project:<id>`, `project-more:<id>`, `label:<l>`, `all-chats`, `archived`, `new-project`), because the list can be redrawn while a menu is open.
- **All chats:** `<button type="button" class="list-exit">` with a back icon and 'All chats'.
  - It shows when a project or a label filters the list, after the label row and right above the chat headings, outside `.list-head`.
  - It clears the label filter. For a project it also clears `filterProject` and `draftProject`, as a second click on the project does, then redraws.
  - With the keyboard, the focus moves on to the first chat of the full list.
- **Phone Esc:** with the list open, Esc closes it (`setSide(true)`) and focuses `#openSide`.
  - An open menu, an open dialog, the rename box and a text field with text get Esc first.
  - It is a capture listener, so one Esc does one thing.
- **Needed for the above (not in the spec):**
  - `renderList` gives the focus back to the control it was on, by `data-key`. If that control is gone, the focus goes to the first chat.
  - A rename box keeps the typed text and the cursor when the list is redrawn. The blur caused by the redraw no longer saves and closes it, and a new box is selected at once.
  - Enter and Esc in the rename box call `preventDefault`. Otherwise Enter would also press the chat name that gets the focus back, which opens that chat.

### features/projects.js
- The project ⋯ uses `menuOnRow`: the same Shift+F10, ContextMenu, Esc, `aria-haspopup` and `aria-expanded`.
- The shown project's link has `aria-current="true"`.
- The project link, its ⋯ and the New project + carry data-keys.

### What was kept, and where it is checked

| Kept | Checked by |
|---|---|
| The question is never folded and shows the full command (`.cmd-in` visible) | sandbox-chat test |
| The plain reason | sandbox-chat tests |
| Run / Skip / Run all in this reply | sandbox-chat tests |
| 'Waiting for your OK… 0:00' with its timer | sandbox-chat test (head) and thread.test.js |
| The model is told plainly when a command is skipped | Skip test, unchanged |
| The project row and the label chips still toggle | keyboard test |
| The pill × still clears a project | menus.test.js 'the cross on a pill…', passes |
| The 'Options for <chat>' label | kept; the keyboard and sidebar tests find rows by it |
| sidebar.test.js passes unchanged | 73 pass, 9 todo |

## Deviations and why
1. **Context line source:** it is built from envName, NET_TEXT and scope rather than `envSummary`.
   - `envSummary` names the image and the storage ('Base image · … · a sandbox per chat, in memory') and does not give the spec's wording.
   - The spec's example texts are produced exactly.
2. **CSS in index.html:** the spec says 'none', but three rules were missing; see "Files outside the package".
3. **All chats button:** it has a back icon (the foundation's `.list-exit` is a flex row with a gap for one). It stands below the label row, which it also undoes, and it clears `draftProject` too, so the project pill goes with it.
4. **Project `aria-current`:** the value is `"true"`, not `"page"`. The chat is the page; the project is a filter.
5. **Phone Esc listener:** it is registered on `document` when `ui/sidebar.js` loads, because `main.js` may not be touched. The arch test stays green.
6. **Focus kept across redraws** (beyond the spec): without it, "Esc returns to the row" fails after any redraw. For mouse users, the focus stays on a clicked project or label chip, so its ⋯ stays visible (`:focus-within`, foundation CSS) until the focus moves.
7. **Rename box survives a redraw** (beyond the spec): `tool.js` now redraws the list when a question starts or ends, which used to end a rename in progress.
8. **Not a deviation, but a note:** 'When to ask…' lands on the `setSandbox` box, with the focus on 'Use the computer in chats' and `#sbxApprove` just below. The plan has the computer package point it at `sbxApprove` in wave 2.

## Tests changed
- **test/unit/step-lines.test.js**
  - 'summary: one kind of step, in the singular and in the plural': `summary([cmd(), cmd({ skipped: true })]) === 'Ran 2 commands'` pinned the bug that the spec fixes. It is now `summary([cmd(), cmd()])`, and the plural is still checked.
  - New: 'summary: a skipped command is counted apart from the ones that ran'.
  - New: 'summary: a reply whose only command was skipped does not say that it ran one'.
- **test/ui/sandbox-chat.test.js**
  - 'with "always" in Settings a command waits for the user, and Run lets it go' (:534):
    - 'When to ask…' is added to the expected buttons;
    - it checks the context line 'Runs in “Default”: open internet · a sandbox for this chat.';
    - the chat's row has the 'Waits for your OK' mark, also after New chat;
    - a click on the marked chat reopens it with the question;
    - 'When to ask…' opens Settings › Computer with `#sbxApprove` visible, and nothing runs meanwhile;
    - the mark goes after Run.
  - 'a reply whose only command was skipped does not say that it ran a command' (:584): the todo is removed. It now also checks 'Skipped 1 command' and that no row waits after Skip.
  - 'an environment picked in the menu shows in the pill and decides what the sandbox is' (:814): also checks 'Runs in “Quiet room”: no network · a sandbox for this chat.'
  - 'an environment that asks about risky commands asks before the whole workspace is deleted' (:900): also checks 'Runs in “Shared desk”: no network · one workspace for all chats.'
  - The TROUBLE table (:942), used by 'what the server says of a sandbox in trouble reaches the model, and in short the step': its two texts for the model now say 'Settings › Computer'. These are the spec's :923 and :933.
- **test/ui/keyboard.test.js** (new)
  - 'Shift+F10 on a chat row opens its menu and Esc gives the focus back':
    - a Tab walk from Ctrl+K to the row;
    - Shift+F10, the ContextMenu key, Enter on the ⋯, and Shift+F10 on the ⋯, each followed by Esc back;
    - `aria-expanded` and `.is-menu`;
    - rename by keyboard across a redraw, where Enter does not open the chat;
    - the focus is kept after a redraw;
    - the project ⋯ the same way.
  - 'the open chat is marked as the current page'.
  - 'a project view has an All chats button that shows every chat again':
    - the place, type and text of the button; the pill; a click; the keyboard focus going on to the first chat;
    - the same with a label, whose chip still toggles.
  - 'on a phone Esc closes the sidebar': on a computer Esc does nothing; on 390x844 Esc closes the list and focuses `#openSide`; a menu and a rename box take Esc first.
  - 'the page logged no errors'.
- sidebar.test.js and every other test file are unchanged.

## Files outside the package
- **index.html**: one block under the new marker `/* ==== approval-sidebar ==== */` at the end of the style element, with three rules:
  - `.cmd-ask .sbx-context{flex-basis:100%}`: `.cmd-ask` is a wrapping flex row, and without this the line sat between the buttons.
  - `.chat-item.is-waiting .chat-link{height:auto;min-height:34px;padding-block:5px}`: `.chat-link` has a fixed 34px height with overflow hidden, which cut off the mark.
  - `.chat-item.is-waiting .chat-link::after{display:none}`: the unread dot would otherwise sit alone on a line under the mark, which has its own dot.

## compare.js output
Run as `node ux/inventory.js <worktree> ux/build/approval-sidebar/inventory.json`, then `node ux/compare.js ux/inventory-before.json ux/build/approval-sidebar/inventory.json ux/build/foundation/renames.json`, as the base was. The output is identical to `ux/build/merge-1a/compare.txt`, and the inventory names are identical to merge-1a's. All the moves and new lines come from earlier packages; none come from this one.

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

The inventory does not reach the states this package adds: the waiting mark, All chats, the context line and the row menus by keyboard. `keyboard.test.js` and `sandbox-chat.test.js` cover those.

## Checks
All were run from the worktree root on the final tree.

| Check | Result |
|---|---|
| lint (`eslint web/app`) | 0 errors, 5 warnings: the base's 5, in chat/versions.js, core/providers.js, features/visuals.js and features/voice.js |
| arch | 10 tests, 10 pass, 0 fail |
| unit | 181 tests, 181 pass, 0 fail |
| api + runner (the GUI-RULES command) | 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo |
| browser set (`--test-concurrency=3 test/ui/*.test.js`, runner at 18790) | 448 tests, 421 pass, 0 fail, 1 skipped, 26 todo |
| sandbox-chat.test.js alone, with the runner | 78 tests, 72 pass, 0 fail, 1 skipped, 5 todo |
| sidebar.test.js alone | 82 tests, 73 pass, 0 fail, 9 todo |
| keyboard.test.js alone | 5 pass, 5 runs in a row |

- **api + runner:** the API alone gives 477 tests, 472 pass, 3 skipped, 2 todo, as on the base. runner spec + egress gives 19 pass.
  - `runner/test/unit` was not run: `runner/test/unit/start.test.js` spawns `runner.js`, which the task forbids.
  - This package touches no runner code.
- **Browser set against the base** (443 tests, 415 pass, 1 skipped, 27 todo): +5 new keyboard tests, and 1 todo now passes.

## Flaky tests
- No test is flaky now.
- One failure was seen, in the second of three full runs: keyboard.test.js 'Shift+F10 on a chat row opens its menu and Esc gives the focus back'. The box held 'iper ries' instead of 'Juniper ries'.
  - **Cause:** a race in this package's own code, not test noise. A new rename box got the focus at once with the caret at the end, and its name was selected one task later (`setTimeout`), so the first letters typed were selected and then replaced.
  - **Fix:** a new rename box that gets the focus from `refocus` is selected at once, the late step does nothing when the box already has the focus, and the test waits for the whole name to be selected.
  - **Since the fix:** 5 runs alone and the full set, all pass.
- No other test failed or timed out in the three full runs.

## Screenshots
Viewed with Read and compared with `ux/before`. Before this package, the question had no context line and no link, and the list had no mark.

**Own set:** `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/approval-sidebar/shots-own/`. It has 24 PNGs, each view in `-dark` and `-light`, made by `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/approval-sidebar/shots-approval.js`. That script keeps the localhost abort route and stubs only the sandbox status, so no runner is touched.

| File | Shows |
|---|---|
| desk-41-question-default | The question with 'Runs in “Default”: open internet · a sandbox for this chat.', Run / Skip / Run all in this reply / When to ask…, and 'Build check' marked 'Waits for your OK' in the list |
| desk-42-waiting-other-chat | New chat open; the waiting chat is still marked |
| desk-43-question-artex | 'Runs in “ARTEX”: limited network · one workspace for all chats.' with the risky reason for `git push` |
| desk-51-project-all-chats | Garden shown; '‹ All chats' above 'Chats in Garden' |
| desk-61-shift-f10-menu | The menu of a focused row, opened with Shift+F10 |
| desk-62-esc-focus-back | The focus back on the row after Esc |
| phone-41-question-default | The question on a phone |
| phone-42-waiting-in-list | The mark in the list on a phone |
| phone-43-esc-closed-list | The list closed by Esc |
| phone-44-question-artex | The ARTEX question on a phone |
| phone-51-project-all-chats | The project view with All chats on a phone |
| phone-52-after-all-chats | The full list after All chats |

**Standard set** (`ux/shots.js`): `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/approval-sidebar/shots/`, 52 PNGs.

**Observations:**
- The toasts 'Project saved' and 'Computer on…' show in some shots, because of the script's timing.
- Already on the base, not in this package:
  - In the light theme, the dots of the steps card are not visible.
  - While a command waits, the composer of other chats shows Stop, because `app.streaming` is global.

## Not finished
- 'When to ask…' focuses 'Use the computer in chats', not `#sbxApprove` itself. The computer package points it at `sbxApprove` in wave 2.
- Pre-existing todos in sandbox-chat.test.js that are in no package of this wave:
  - three commands still read 'Ran a command' with 'exit code undefined': one that was stopped, one past the limit, and one never run because the reply was stopped;
  - the rounds of OpenAI, DeepSeek and local models are not counted;
  - a file the model cannot read does not reach the sandbox with its own bytes.
- A search inside a project still has the heading 'N results'. The data package makes it '1 result in Garden'.
- `app.waiting` is not yet read by notifications (app-pages) or the idle lock (vault-lock), as the plan says.
- A waiting chat that the current filter hides (another project, a label, the archive) shows its mark only in the full list. 'All chats' is always one click away in a filtered view.

## Notes for the merge
- **menu-open** may also set `aria-haspopup` and `aria-expanded` in `ui/menu.js`. The values are the same, so this is harmless.
- `menuOnRow` uses `menuEl._anchor`, `closeMenu` and `opts.onOpen` / `opts.onClose`.
  - Esc for a menu opened from the row's name is a keydown listener on `menuEl` that stops propagation, so the document handler in `menu.js` does not move the focus to the ⋯.
  - If menu-open changes how Esc is handled, `onClose` still gives the focus back by `data-key` whenever it falls to `body`. `keyboard.test.js` checks this.
- **KNOWN_UPWARD** did not grow. The new imports are all downward:
  - sandbox → ui/sidebar.js and ui/settings-pages.js;
  - features → ui/sidebar.js.


## Check

Verdict: fix

### Issues

- **must** web/app/sandbox/tool.js:59-60 (with :79, :90, :94, :114; comment :50-52)
  The new context line names the wrong environment. sandboxAskEl looks up envOfChat(chat) again every time the question is drawn. The command itself runs in `e`, the environment taken at :79 when the question was asked: riskOf(command, e) at :90 and env: envSpec(e) at :114 both use it. If the person changes the chat's environment while the question waits (+ › Computer, or the pill) and anything then draws the thread again (opening another chat and coming back, a sync), the question names the new environment but Run still sends the old one. Reproduced through the UI (verify/probe6.txt): asked in “Open field” (open internet), picked “Quiet room” (pill 'Computer: Quiet room'), went to another chat and back. The line read 'Runs in “Quiet room”: no network · a sandbox for this chat.' and Run sent env {id:'open', net:'open'} for `curl -s -d @notes.txt https://example.com/upload`. The reverse switch shows the same mismatch. For the person, the approval question is the safety gate, and here it says 'no network' for a command that runs with the open internet.
  Fix: Keep the environment the question was asked for with the step, in memory only. At :94 add `uiOf(st).env = e;` and at :60 draw `runsIn(uiOf(st).env)`. uiOf is not stored or synced. Default stays live in both places, because :114 and NET_TEXT[envNet(undefined)] both read S.sandbox.internet. Change the :50-52 comment to match. Alternatively, ask again when the chat's environment changes while a question waits; either way the line and the request must agree. Add a browser test in test/ui/sandbox-chat.test.js: the question waits in env A, pickEnv(B), open another chat and come back. Assert that the line still names A and that the /api/sandbox/run body carries env A (or that both say B if you choose to ask again).
- **should** web/app/sandbox/tool.js:63 (via web/app/ui/settings.js:68, web/app/main.js:103, web/app/ui/dialog.js:20-21)
  After 'When to ask…', closing Settings does not return focus to the question. openSettings calls SYNC.pull(), and the pull brings the settings back (settings-replaced, then data-changed). main.js:103 then runs renderAll, which draws the thread again and replaces the button. dialog.js remembered the old button as the opener; it is no longer in the page, so focus falls back to #input. Seen 3 times out of 3 in a plain one-device flow (verify/probe7.txt: button kept: false; events before it left: settings-replaced, data-changed; focus after Esc: input). A keyboard or screen-reader user loses the question they came from and has to Shift+Tab back up through the thread to reach Run or Skip.
  Fix: Fix it in tool.js. In the 'When to ask…' handler, after openSettingsAt('setSandbox'), add `$('settings').addEventListener('close', () => { if (st.ask) <the question's newly drawn 'When to ask…' button>.focus(); }, { once: true })`. Added later, this listener runs after dialog.js's close listener. To find the button again, have sandboxAskEl record the last-drawn button in uiOf(st), or look it up inside this step's .cmd-ask. Add an assertion to test/ui/keyboard.test.js that Esc in Settings opened from 'When to ask…' puts focus back on the question while it still waits. A general version (dialog.js finding a replaced opener again by its data-key) is foundation work.
- **should** web/app/ui/sidebar.js:60 (with :107, :141-146)
  When Rename is picked from the ⋯ menu with the keyboard, focus passes through an unrelated chat. menu.js hands focus back to the ⋯ (data-key chat-more:<id>). Rename then redraws the list with the rename box in place of that row, so keyed('chat-more:<id>') finds nothing, and refocus falls back to the first chat in the list. The setTimeout at :107 then moves focus to the box. Traced focus path (verify/probe4.js): menu > chat-more:Bravo > chat:Charlie > chat:Bravo (rename box). A screen reader announces an unrelated chat ('Charlie') before the name box, and its focus ring flashes. After merging menu-open (its shut(back) focuses the anchor first), the same happens for Rename opened from the name with Shift+F10.
  Fix: Fall back to the same row before falling back to the first chat: `const to = keyed(key) || keyed(key && key.replace(/^(chat|project)-more:/, '$1:')) || box.querySelector('.chat-link[data-key^="chat:"]');`. The rename box carries data-key chat:<id>, so it gets focus directly. In keyboard.test.js, record focusin during ⋯ > Rename and assert that no other chat receives focus.
- **nit** web/app/ui/sidebar.js:138-148
  If the list is redrawn while a row menu is open, the row loses its open-menu state. Redraws now happen more often: tool.js calls renderList when a question starts and ends (:94, :98), and sync redraws too. The new row's ⋯ gets aria-expanded="false" and no .is-menu, while the menu stays open, anchored to the detached old ⋯. onClose later updates only the detached elements. Screen readers report the menu button as collapsed while its menu is open, and the row loses its highlight.
  Fix: In menuOnRow, when `menuEl && menuEl._anchor && menuEl._anchor.dataset.key === more.dataset.key`, mark the new row (.is-menu, aria-expanded=true) and point the menu's anchor and onClose at the new elements. Or close the open menu in renderList when its anchor leaves the page.
- **nit** index.html:94 (.list-exit), package CSS block index.html:808-811
  The new 'All chats' button (sidebar.js:76) uses the foundation's .list-exit at 32px high. The plan's touch size is 40px, so on a phone it is a small tap target right above the chats.
  Fix: Under the package's own marker (index.html:808-811), add `@media (pointer:coarse){.list-exit{height:40px}}`.

### Checker checks

The package needs fixes before merge: one must (the approval question can name the wrong environment), two shoulds about focus, two nits. All checks pass; one browser test was flaky in one of two full runs, and it is not this package's.
Worktree /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/approval-sidebar: untouched, git status clean, HEAD 2407c77.

1. Spec. Every required text and id is present:
- app.waiting is a Set; tool.js marks the waiting chat and clears the mark on Run, Skip, Run all, Stop and any other end of the reply.
- The 'Runs in “X”: <net> · <scope>.' line, 'When to ask…' opening openSettingsAt('setSandbox'), and the 4 model texts now say 'Settings › Computer'.
- step-lines counts skipped commands separately.
- Sidebar: .is-waiting row with 'Waits for your OK'; Shift+F10 and ContextMenu open row menus; Esc gives focus back; aria-current; aria-haspopup and aria-expanded on the ⋯; 'All chats' as list-exit. On a phone, Esc closes the sidebar and focuses #openSide. Projects behave the same.
- Deviations are sound: runsIn instead of envSummary; aria-current='true' on project rows.
- Observation for the wave-2 'computer' package, not an issue: 'When to ask…' opens the global rule even when the chat's environment has its own approve rule, which wins at tool.js:90.

2. Nothing lost. inventory.js + compare.js with the foundation renames.json: GONE 0, MOVED 25, NEW 14, identical to merge-1a. requests.pinned.json holds none of the changed texts.

3. Correctness.
- The must and the shoulds were reproduced through the real UI (verify/probe6.txt, verify/probe7.txt, verify/probe4.js).
- Layout at 390x844 and 1280x860, dark and light, is fine (verify/shots, verify/shots2): long titles ellipsize and the waiting row grows.
- Phone Esc with text in the search field behaves as specified.
- No console errors from the package. The one page error seen came from my own status stub missing nets/storage.
- No stored or synced state is added; app.waiting is memory only. No secrets in code or tests.

4. Rules. The package touches only its own files. Its CSS is under its own marker (index.html:808-811). Arch test, KNOWN_UPWARD and modulepreload lines are unchanged, with no new modules. Tests were changed, not deleted: one step-lines assertion that pinned the bug was changed, and one sandbox-chat todo became a real test. New behaviour is tested (keyboard.test.js with 5 tests, sandbox-chat, 2 new step-lines unit tests). No real keys. The commit message has the required lines.

5. Runs.
- lint: 0 errors, 5 warnings. arch: 10 pass. unit: 181 pass.
- api + runner: 496 tests, 491 pass, 3 skipped, 2 todo.
- keyboard.test.js: 5/5 in 4 standalone runs and in both full runs.
- sandbox-chat with the runner: 78 tests, 72 pass, 0 fail, 1 skipped, 5 todo.
- Full browser set, run 1: 448 tests, 420 pass, 1 fail, 1 skipped, 26 todo. Run 2: 421 pass, 0 fail, 1 skipped, 26 todo.
- Flaky, not this package: menus.test.js:334 'opening another chat paints the list, the conversation, the pills and the canvas again'. It failed once: active chat 'Test chat' instead of 'Tulips', because the test renames the chat while the auto-title request is still out. It passed in run 2 and twice on its own.

Merge simulation of this branch with menu-open and editor:
- index.html has a trivial textual conflict, because editor and this package both append CSS after /* ==== vault-lock ==== */.
- Once resolved, lint and arch pass. keyboard, sidebar, menu-open, menus and editor: 124 tests, 113 pass, 0 fail, 11 todo. sandbox-chat and env-editor with the runner: 89 tests, 83 pass, 0 fail, 1 skipped, 5 todo.

Scratch files are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/approval-sidebar/verify/:
- probe outputs probe6.txt and probe7.txt; probe scripts probe.js through probe7.js
- browser-full-1.txt, browser-full-2.txt, keyboard-1..4.txt, sandbox-chat-1.txt
- compare.txt, inventory.json, merge-tests-1.txt, merge-tests-2.txt, and the shots/ and shots2/ folders

## Fix round

Commits: 8a34390bee2233f4c9b82ddd13f9759df0f9d8d3

### Fixed

- must, tool.js context line named the chat's environment at draw time while Run sent the one the question was asked for: the step now keeps that environment in memory (uiOf(st).env, never stored) and the line names it; the line is said anew when Settings closes, and Run or Run all first check the line against what Run would do now (if it changed: the line is said anew, a toast, nothing runs). Proved by sandbox-chat.test.js 'the question names the environment it was asked for, where Run sends the command, also after another one is picked' (:863) and 'the question says where the command runs when it is answered, also after a change in Settings' (:590); both fail on the builder's tool.js.
- should, focus after 'When to ask…': a once 'close' listener on #settings focuses the question's last-drawn 'When to ask…' while it still waits, and keepFocus keeps a focused question's button across redraws (the late reply of the SYNC.pull also redraws the thread after Settings closed). Proved by keyboard.test.js 'Settings opened from a question gives the focus back to the question when it closes' (:235, fails on the builder's tool.js).
- should, ⋯ › Rename with the keyboard passed through another chat: refocus falls back to the same row (chat-more:/project-more: key to chat:/project:) before the first chat. Proved by the focusin-path block in keyboard.test.js 'Shift+F10 on a chat row opens its menu and Esc gives the focus back' (the path is exactly chat-more:<id>, chat:<id>; fails on the builder's sidebar.js with a detour through another chat).
- nit, open row menu across a redraw: the new row takes over the ⋯ the open menu belongs to (the same element), shows .is-menu and aria-expanded=true, and a click on that ⋯ still closes the menu; the row's lines get the ⋯, so Project files still opens next to it. Proved by the open-menu and Project files blocks in keyboard.test.js 'Shift+F10 on a chat row opens its menu and Esc gives the focus back' (aria-expanded stays 'false' on the builder's sidebar.js).
- nit, All chats 32px on touch: @media (pointer:coarse){.list-exit{height:40px}} in index.html under /* ==== approval-sidebar ==== */. Proved by the touch screenshot phone-touch-51-project-all-chats (coarse pointer, button measured 40px high); CSS only, no test in the set.

### Rejected

- none

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings (the base's 5)
arch: 10 tests, 10 pass, 0 fail
unit: 181 tests, 181 pass, 0 fail
api + runner spec/egress: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo
browser set, once at the end (runner at 18790, --test-concurrency=3): 451 tests, 424 pass, 0 fail, 0 cancelled, 1 skipped, 26 todo, no timeouts
inventory.js + compare.js (with foundation/renames.json): GONE 0, MOVED 25, NEW 14, identical to the builder's
pinned outputs: no 'Settings (Automation)' in test/ui/requests.pinned.json or replies.pinned.json

```

### Fixer report

# approval-sidebar: fix round

All five issues are fixed and none is rejected. Every check of GUI-RULES.md passes on the final tree, and the whole browser set ran once at the end. The work is committed as `8a34390` on branch `gui-approval-sidebar`, one new commit on top of the builder's `2407c77`. The working tree is clean.

Worktree: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/approval-sidebar`

## Fix round, issue by issue

### 1. must: the line named a different environment from the one Run uses (fixed)

**Confirmed.** In the builder's code the line was drawn from `envOfChat(chat)` each time it was drawn. Run sends `e`, which is taken when the question is asked.

Besides the checker's probe6, the same mismatch has a second form, with the default sandbox:
- 'When to ask…' opens Settings, and the internet is turned on there.
- The line still said 'no network', while Run sent `internet: true`.

Both new tests fail on the builder's `tool.js` at exactly these points:
- **Test at :863:** expected 'Runs in “Quiet room”: no network · a sandbox for this chat.', actual 'Runs in “Shared desk”: no network · one workspace for all chats.'
- **Test at :590:** after the internet was turned off in Settings, the line still said 'open internet'.

**Fix** (`web/app/sandbox/tool.js`):
- **What the step keeps:** `sandboxTool` keeps the environment the question is about with the step, in memory only: `uiOf(st).env = e || null` (:127).
  - This replaces the builder's `uiOf(st).chat`, which only the line read.
  - `uiOf` is a WeakMap that is never stored or synced.
- **What the line shows:** `sandboxAskEl` (:59) draws `runsIn(u.env)`.
  - The default sandbox stays live in both places, because `envNet(null)` and the request's `internet:` both read `S.sandbox.internet`.
- **When the environment changes while the question waits** (in Settings, or an environment edited in place), the line and the request still agree:
  - When Settings, opened from the question, closes, the line is said anew at once.
  - Run and Run all first compare the line with what Run would do now (:67).
  - If the two differ, the line is said anew and a toast says 'Where this command runs has changed. Check it, then choose again.' Nothing runs until Run is pressed again.
  - Skip is never held back.
- **Comment:** the comment that said the line is 'drawn from the environment as it is now, never stored with the step' is rewritten (:50-58).

**Proved by** two tests in `test/ui/sandbox-chat.test.js`. Both need the runner.
- **'the question names the environment it was asked for, where Run sends the command, also after another one is picked' (:863).** This is the test the checker asked for.
  - The question waits in Quiet room, and Shared desk is then picked in the + menu.
  - Another chat is opened, and then this one again, so the question is drawn anew.
  - The line still names Quiet room, and the `/api/sandbox/run` body has `env.id === 'etest1'`.
- **'the question says where the command runs when it is answered, also after a change in Settings' (:590).**
  - 'When to ask…' is used to turn the internet off; when Settings closes, the line says 'no network'.
  - The internet is then turned on behind the page's back, with no redraw. Run shows the toast, the line says 'open internet', and nothing runs.
  - The second Run sends `internet: true`, and the command's output arrives.

### 2. should: closing Settings did not give the focus back to the question (fixed)

**Confirmed** with `fix/probe-b.js`. The redraw that the `SYNC.pull` of Settings causes replaces the opener, so dialog.js falls back to `#input`.

A second cause showed up while testing:
- The reply of that pull can arrive after Settings has closed, and it draws the thread once more.
- That took the focus from the question to `body`.
- The first version of the new test failed now and then because of this.

**Fix** (`tool.js`):
- **Close listener.** In the 'When to ask…' handler, after `openSettingsAt('setSandbox')`, there is a once 'close' listener on `#settings`.
  - It is added after dialog.js's own listener, so it runs after it.
  - While the question still waits (`u.answer` is set), it says the line anew and focuses 'When to ask…' as last drawn (`u.how`).
  - It does nothing when another dialog is open.
- **`keepFocus` (:89).** A question that has the focus keeps it, on the same button, when the thread is drawn again.
  - It remembers the button on focusin, and forgets it when the focus moves to something else.
  - A new drawing takes the focus, in a microtask, only when the focus fell to `body`.

**Proved by** `test/ui/keyboard.test.js` 'Settings opened from a question gives the focus back to the question when it closes'. It is new, at :235, and needs no runner, because the sandbox status is stubbed.
- The focus is on 'When to ask…' and Enter opens Settings › Computer.
- `renderAll` runs while Settings is open, and the test asserts that the opener is gone.
- After Esc, the focus is on the question at 'When to ask…'. It stays there after one more `renderAll`.
- Shift+Tab twice reaches Skip, Enter skips, and no chat row waits any more.
- On the builder's `tool.js` the test fails at 'on the question'.

### 3. should: ⋯ › Rename with the keyboard went through another chat (fixed)

**Confirmed.** A focusin trace on the builder's code read `menu > menu > chat-more:X > chat:Y > chat:X`.

**Fix** (`web/app/ui/sidebar.js`):
- `refocus` (:63) now looks for the same row before it falls back to the first chat: `keyed(key) || keyed(nameOf(key)) || first chat`.
- `nameOf` (:57) turns `chat-more:<id>` into `chat:<id>`, and `project-more:<id>` into `project:<id>`. The rename box carries `chat:<id>`.

**Proved by** a new block in `keyboard.test.js` 'Shift+F10 on a chat row opens its menu and Esc gives the focus back' (:61).
- It records every focusin during ⋯ › Rename. Leaving out the menu lines, the path must be exactly `chat-more:<id>`, then `chat:<id>` (the rename box).
- Esc then gives the focus to the name, and Tab moves it to the ⋯.
- On the builder's `sidebar.js` the block fails with the path above.

### 4. nit: a redraw while a row menu was open lost the open state (fixed)

**Confirmed.** After `renderAll` with a row menu open, the new ⋯ had `aria-expanded="false"` and the row had no `.is-menu`.

**Fix** (`sidebar.js` `menuOnRow` :146 and `openRowMenu` :162, plus `web/app/features/projects.js`):
- **The ⋯ is kept.** The open menu may belong to a ⋯ with the same data-key that the redraw took out of the page. In that case the new row puts that same ⋯ in place of its new one, refreshes its label, and gets `.is-menu`.
- **The ⋯ knows its row.** It keeps its current row and its lines in `_row`, so `onOpen` and `onClose` mark the row that is in the page.
- **Lines get the ⋯.** `items` is now given the ⋯. projects.js passes it on: Project files opens its own menu with `openKnowledge(pr, at)`.
  - Without this, that menu opened in the top left corner (8, 6) after a redraw. The test below caught that.

**Why not the checker's two ways:**
- **Pointing the menu at the new ⋯:** `ui/menu.js` keeps the ⋯ the menu was opened with in its outside-click and Esc handlers. A click on the new ⋯ would then close the menu and open it again.
- **Closing the menu on a redraw:** that would take the menu away while the person uses it. Redraws are now frequent: a question starting or ending, news from the server.

**Proved by** new blocks in the same keyboard test:
- **Menu across `renderAll`:** with a row menu open, `renderAll` runs.
  - The menu stays, the focus stays on its line, and the ⋯ has `aria-expanded="true"` and the row `.is-menu`.
  - Esc gives the focus back to the name and clears both.
- **A click after a redraw:** a click on the ⋯ after a redraw closes the menu and does not open it again.
- **Project files:** its menu has the same box before and after a redraw with the project's row menu open.

On the builder's `sidebar.js` the first assertion fails (`'false' !== 'true'`).

### 5. nit: All chats was 32px high on a touch screen (fixed)

**Confirmed.** The foundation's `.list-exit` has `height:32px` (index.html:94).

**Fix:** `@media (pointer:coarse){.list-exit{height:40px}}` was added in the package's own block, under `/* ==== approval-sidebar ==== */` (index.html:812).

**Proved by** the screenshot `phone-touch-51-project-all-chats`. It was taken in a touch context (`hasTouch`, `isMobile`), where the page reported a coarse pointer and the button measured 40px high. This fix is CSS only, so no test in the set checks it.

## Rejected

None. Issue 4 is fixed in a third way rather than either of the checker's two; the reasons are under issue 4.

## Checked against the builder's code

The builder's files were swapped in temporarily, and everything was restored afterwards; the diff to HEAD is empty.

- **Builder's `tool.js`, `sidebar.js` and `index.html` (stashed):**
  - keyboard test 'Shift+F10…' fails on the focus path;
  - 'Settings opened from a question…' fails at 'on the question';
  - with the rename block left out of a temporary copy of the test, the open-menu assertion fails (`'false' !== 'true'`).
- **Builder's `tool.js` only:** `sandbox-chat.test.js` gives 80 tests, 62 pass, 12 fail.
  - The two new tests fail at the assertions quoted under issue 1.
  - The ten failures after them follow from the first: it leaves its question waiting, so for example '"Run all in this reply" ends the questions for that reply' finds 3 questions instead of 2.
  - Output: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/approval-sidebar/fix/sandbox-chat-builder-tool.txt`
- **`projects.js` without the `at` change:** the Project files block fails, with the menu at x 8, y 6 instead of next to the ⋯.

## What was built, per part of the spec

Each part is the builder's from `2407c77`; changes from this round are marked "Fix round".

- **core/app.js:** `app.waiting = new Set()`, holding the ids of the chats whose command waits. Unchanged.
- **sandbox/tool.js**
  - **Waiting mark:** the chat is added when the question shows. It is removed in the `finally` of the wait (Run, Skip, Run all, Stop, any end), followed by `renderList`. Unchanged.
  - **Context line:** `<p class="sbx-context">Runs in “<name>”: <no network | limited network | open internet> · <a sandbox for this chat | one workspace for all chats>.</p>`.
    - Fix round: it names the environment the command was asked for, it is said anew when Settings closes, and Run checks it before running.
  - **'When to ask…':** calls `openSettingsAt('setSandbox')`.
    - Fix round: the focus comes back to the question when Settings closes.
  - **Texts:** the four 'Settings (Automation)' now say 'Settings › Computer'. Unchanged.
  - **Fix round:** a question that has the focus keeps it across redraws.
- **ui/step-lines.js:** 'Skipped N command(s)' when none ran, otherwise 'Ran N command(s), skipped M'. Unchanged.
- **ui/sidebar.js**
  - **Builder:** the waiting mark (`.is-waiting`, 'Waits for your OK'), `aria-current="page"`, and `menuOnRow`, which handles:
    - Shift+F10 and the ContextMenu key;
    - Esc back to the name or the ⋯;
    - `aria-haspopup` and `aria-expanded`.
  - **Builder, also:** the All chats button, Esc on a phone, the focus kept across redraws, and the rename box kept across redraws.
  - **Fix round:**
    - `refocus` falls back to the same row;
    - an open row menu stays marked across a redraw;
    - `items` gets the ⋯.
- **features/projects.js**
  - **Builder:** the project ⋯ uses `menuOnRow`, the shown project has `aria-current="true"`, and the rows carry data-keys.
  - **Fix round:** Project files opens at the ⋯ that the row's menu passes to its lines.

## Deviations from the spec and why

The builder's deviations 1 to 8 still stand:
1. The line is built from envName, NET_TEXT and scope, not envSummary.
2. A CSS block was added in index.html.
3. All chats has a back icon, sits under the label row, and also clears draftProject.
4. The project's `aria-current` is "true".
5. The phone Esc listener is registered on document.
6. The focus is kept across redraws.
7. The rename box survives a redraw.
8. 'When to ask…' lands on setSandbox.

New in this round:

9. **"Drawn at render time, not stored":** this still holds. The text is made at every drawing and nothing is stored. But it now comes from the environment the command was asked for, held with the step in memory, not from the chat's current environment. This is the checker's must: that environment is where Run sends the command.
10. **The check at Run, with its toast, goes beyond the checker's fix.** Holding on to the environment fixes which environment is meant. What that environment may reach can still change while the question waits, and the line has to say what Run would do.
11. **`keepFocus` goes beyond the checker's close listener.** The listener alone loses the focus again when the late reply of the pull redraws the thread.
12. **Issue 4 is fixed by moving the open menu's ⋯ into the new row**, and the row's lines now receive the ⋯. The reasons are under issue 4.

## Tests changed

### In this round
- **test/ui/sandbox-chat.test.js:** two new tests. They are described under issue 1, and both need the runner.
  - 'the question says where the command runs when it is answered, also after a change in Settings' (:590).
  - 'the question names the environment it was asked for, where Run sends the command, also after another one is picked' (:863). It ends by putting the chat back in Quiet room, as the tests after it expect.
- **test/ui/keyboard.test.js**
  - The header comment names the new test.
  - 'Shift+F10 on a chat row opens its menu and Esc gives the focus back' (:61) has three new blocks:
    - the focusin path of ⋯ › Rename (issue 3);
    - the menu kept open across `renderAll`, plus a click on the ⋯ after a redraw (issue 4);
    - the Project files menu's place across a redraw (issue 4).
  - New: 'Settings opened from a question gives the focus back to the question when it closes' (:235), described under issue 2.
    - It uses a `SANDBOX` constant that stubs `/api/sandbox/status`.
    - Its `finally` removes the stub and resets `S.sandbox.on` and `approve`.
- No test was deleted, and no other test file changed.

### By the builder (2407c77, unchanged in this round)
- **step-lines.test.js:**
  - 'summary: one kind of step…' now uses two commands that ran;
  - two new summary tests.
- **sandbox-chat.test.js:**
  - the :534 test checks the line, the mark, 'When to ask…', and that the mark goes away;
  - the skipped-only todo became a real test;
  - the line is checked in the :814 and :900 tests;
  - the TROUBLE texts say 'Settings › Computer'.
- **keyboard.test.js:** new, with five tests.

## Files outside the package's list
- **index.html:** one line, in the package's own block `/* ==== approval-sidebar ==== */` (issue 5). The builder's three rules there stay.
- Nothing else was touched. No file of menu-open or editor was edited.

## compare.js output

Commands, run from the scratchpad:
- `node ux/inventory.js <worktree> ux/build/approval-sidebar/inventory.json`
- `node ux/compare.js ux/inventory-before.json ux/build/approval-sidebar/inventory.json ux/build/foundation/renames.json`

`compare.txt` is byte-identical to the builder's. `inventory.json` differs only in the random test account the stack makes on each run, which shows in the account button. Every move and every new item comes from earlier packages.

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

## Checks

All were run from the worktree root on the final tree.

| Check | Result |
|---|---|
| lint (`eslint web/app`) | 0 errors, 5 warnings: the base's 5 |
| arch | 10 tests, 10 pass, 0 fail |
| unit | 181 tests, 181 pass, 0 fail |
| api + runner spec/egress (the GUI-RULES command) | 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo |
| browser set, once at the end (runner at 18790, `--test-concurrency=3`) | 451 tests, 424 pass, 0 fail, 0 cancelled, 1 skipped, 26 todo, 134 s |
| sandbox-chat.test.js alone, with the runner (during the work) | 80 tests, 74 pass, 0 fail, 1 skipped, 5 todo |
| keyboard.test.js alone | 6 tests, 6 pass, in more than three runs in a row |
| pinned outputs | no 'Settings (Automation)' in requests.pinned.json or replies.pinned.json; no text the model sees changed in this round |

- **Browser set against the builder** (448 tests, 421 pass): there are 3 new tests and 3 more passes. The skipped test is 'while the setup script of an environment runs, the reply shows how far it is', which needs SLEUTEL_SLOW. The 26 todos are those of the builder's run.
- **`runner/test/unit` was not run.** start.test.js spawns runner.js, as in the builder's round.
- **The runner was reached only through the browser tests.** One direct health check of it was refused by the permission system and was not retried.

## Flaky tests
- **Final run:** no flaky test, and no failure or timeout in the full set.
- **During the work:** the first version of 'Settings opened from a question gives the focus back to the question when it closes' failed now and then; the focus ended on `body`, not on the question.
  - **Cause:** a real race, not test noise. The late reply of the pull that Settings starts redraws the thread after Settings has closed.
  - **Fix:** `keepFocus`, plus a `renderAll` after the close in the test, so that the redraw is checked every time.
  - **Since then:** more than three runs alone, and the full set, all pass.

## Screenshots

Folder: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/approval-sidebar/shots-fix/`. It holds 10 PNGs, each in `-dark` and `-light`, all viewed with Read.

They were made by `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/approval-sidebar/fix/shots-fix.js`. The script keeps the localhost abort route and stubs the sandbox status, so it needs no runner.

| File | Shows |
|---|---|
| desk-71-line-said-anew | Run after a change the page did not draw: the line said anew, and the toast |
| phone-71-line-said-anew | The same at 390x844 |
| desk-72-focus-back-on-question | The focus ring on 'When to ask…' after Settings closed |
| desk-73-menu-open-across-redraw | A row menu still open after a redraw, with its row highlighted |
| phone-touch-51-project-all-chats | A project view on a touch phone, with All chats 40px high |

- In desk-72 and desk-73, a toast is left over from the script's previous step.
- A 'Could not read example.com' step comes from the link reader. The made-up command in the message contains an address, and the test stack cannot read it.

## Not finished
- **Still open from the builder's report:**
  - 'When to ask…' focuses 'Use the computer in chats', not `#sbxApprove`. The computer package points it there in wave 2.
  - Pre-existing todos in sandbox-chat.test.js:
    - three commands still read 'Ran a command' with 'exit code undefined';
    - the rounds of OpenAI, DeepSeek and local models are not counted;
    - a file the model cannot read does not reach the sandbox with its own bytes.
  - A search inside a project still has the heading 'N results'; the data package changes it.
  - `app.waiting` is not read yet by app-pages or vault-lock.
  - A waiting chat that the filter hides shows its mark only in the full list.
- **Seen in this round and left alone** (they existed before this package, or are outside its issues):
  - After Run or Skip the question goes away and the focus falls to `body`.
  - Other controls of the thread still lose the focus on a redraw; only the question keeps it now.
  - A general way for dialog.js to find a replaced opener again by data-key is foundation work.
  - The lines of a menu that stays open across a redraw were made before it. They act on the chat object from that moment, as before.

## Notes for the merge
- **menu-open.** I read its `menu.js` on branch `gui-menu-open` through git only and did not touch it.
  - It keeps the ⋯ it was opened with in `onDown`, `shut()` and Esc, and it adds `returnTo`.
  - The fix for issue 4 keeps that same ⋯ in the page. So after the merge, a click on it still opens or closes the menu, `shut()` still sets `aria-expanded` on the ⋯ that is in the page, and Esc still focuses it.
  - If `sidebar.js` later passes `returnTo` for a menu opened from the row's name, keep the data-key fallback in `onClose`: a redraw replaces the name link.
- **menuOnRow lines.** They receive the ⋯. A line that opens a menu of its own should open it there.
- **Imports.** `tool.js` now also imports `$` from `core/dom.js`, which is downward. KNOWN_UPWARD is unchanged, and arch passes 10 of 10.

## Commit

`8a34390` on `gui-approval-sidebar`: "A waiting command runs where its question says, and the list keeps its menus and focus". It ends with the Co-Authored-By and Claude-Session trailer. 6 files changed, 211 insertions, 38 deletions.
