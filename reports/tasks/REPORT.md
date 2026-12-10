# tasks

## Build

Committed: true; commits: c1b32dd490debfd99ac714484460977ebf1332d9 Scheduled tasks: a list with Run now and Options, and an editor that says what the task will do

### Summary

Package tasks is built and committed (c1b32dd on gui-tasks, from base-2b). Settings › Scheduled tasks is now a list with the columns Task and Next run, a Run now button and an Options menu (Open chat, Pause or Resume, Edit, Delete). Delete asks first, both in the list and in the editor, and puts the list back if the server refuses. '+ New task' is the section's action. With encryption on, the page shows the new note with a Security button, and the states are covered. The task editor has a Repeat select (plus the days for On these days) that builds the server's exact schedule format; any other stored schedule shows as 'Custom: …' and is saved unchanged. It also has a web-search switch and a live summary line. openEditor takes a size (s, m, l); a width of 660 or more maps to l. The editor and panels give the focus back to the menu button when a menu line opened them. Lint, arch, unit, api+runner and the browser set (538 tests: 512 pass, 0 fail, 1 skipped, 25 todo) all pass. compare.js shows GONE 0, MOVED 26, NEW 45, the same as the baseline. The only open item is the red 'Delete task': it needs the look package's confirmDialog, so its test is a todo, and the exact lines for the merge are in the report (checked in a scratch merged copy).

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings (same as base; none in this package's files)
arch (test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (test/unit/*.test.js): 185 tests, 185 pass, 0 fail
api + runner (api/test, api/test/unit, runner spec + egress): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo (no back-end file changed)
browser (test/ui/*.test.js, --test-concurrency=2): 538 tests, 512 pass, 0 fail, 0 cancelled, 1 skipped, 25 todo (ran in full three times with the same result, the last on the committed state; no timeouts)
inventory/compare: GONE 0, MOVED 26, NEW 45 (identical to baseline)

```

### Deviations

- Times follow the device's clock format, the same as the time field: '07:30' on a 24-hour clock, '07:30 AM' elsewhere.
- The no-server text no longer names the site's address, which was hard-coded: 'Scheduled tasks run on your Sleutel server. Open Sleutel through its own web address and sign in to use them.'
- The failed state ('The server could not be reached.') gets a Try again button.
- Pause/Resume now show a toast ('Task paused' / 'Task resumed'). If the server refuses, the list goes back with 'The task could not be changed. Try again.' Before, a failure was silent.
- Open chat before the first run keeps Settings open and shows the toast 'The chat appears after the first run.'. Before, Settings closed first.
- Editor Save waits for the server. On failure it shows 'The task could not be saved. Try again.' in the editor and keeps what was typed. Before, the editor closed at once and a toast came later.
- Paused shows in the Next run column ('Paused'; 'Done' for a once-task that ran; 'On hold' with encryption on), not as '(paused)' after the name.
- 'Search the web first' is a switch, not a yes/no text field. The model is named in the summary line instead of the help text.
- Free-text Repeat parsing is gone along with the text field. Schedules the select cannot build read 'Custom: <words>' and are kept. The Repeat check became 'Pick at least one day.', and the other checks now show under their fields.
- Default editor width goes from 500 to 560 px ('m'). The env editor (width 660) becomes 'l', 880 px.
- Two half fields in one editor row get the class ed-two, so they have 14 px spacing like single fields (before: 28 px, and 42 px stacked on a phone). This also changes the env editor.
- The old second encryption note ('What these tasks should do is kept readable…') is folded into the spec's note.
- confirmDialog gets { danger: true } as a 4th argument, which is ignored until the look package is merged.

### Tests changed

- test/ui/server-work.test.js › 'with encryption on, the tasks are still listed, to be paused or deleted, with a note that what they do is readable on the server' (:135): reads the new note .task-note (exact text plus a Security button) instead of the two old .pn-note texts. Rows are now [name, 'Options for Morning check'] and New task (#taskNew) is absent. Pause and Delete go through Options for <task>: its lines are Open chat, Pause, Delete, then Open chat, Resume, Delete. Paused is checked as 'Next run: Paused'. New check: the Security button opens Settings › Security (#lockRow). The question, toast, API and where() checks are unchanged.
- test/ui/settings-doors.test.js › 'after an environment edit or a task's Run, its rows repaint on their new page' (:202, :204): /last:/ becomes /Last run/ and /last: done/ becomes /Last run: done/, because the row's last-run line is now worded 'Last run: done, today at …'.
- test/ui/tasks.test.js (new file): 11 tests, 10 pass and 1 todo ('the Delete of the question is red').

### Files outside the package

- test/ui/settings-doors.test.js

### Gone

- none

### Flaky

- none

### Unfinished

- The red 'Delete task' in the question: it needs confirmDialog(title, text, action, {danger}) from the look package (ui/toast.js). features/tasks.js already passes { danger: true }. The test 'the Delete of the question is red' in test/ui/tasks.test.js is a todo until the merge, and the red check for server-work.test.js :135 is listed under 'Lines for the merge'.

### Builder report

# Package tasks: Scheduled tasks page and a task editor without guessing

Commit `c1b32dd` on branch `gui-tasks` (from `base-2b`), in worktree `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/tasks`. The working tree is clean.

## What was built

### Settings › Scheduled tasks (`web/app/features/tasks.js`)
- **The list** (`settingList`) has the columns Task and Next run, then the actions.
  - Each row shows the name and a line such as "Every weekday at 07:30 · Claude Haiku 5.5 · web search".
  - A last-run line follows: "Last run: done, today at 19:07", "Last run failed, …: <error>" in red (`.task-bad`), "Running now…", or "Last run skipped, because encryption was on".
  - The Next run column shows "Tomorrow 07:30", "Fri 18:00", "Wed 17 Dec 07:30", "Paused", "Done" (a once-task that ran), "On hold" (encryption on) or "Not planned yet".
  - Search is "Search tasks"; an empty list says "No scheduled tasks yet."
- **Run now** (`#taskRun-<id>`) says 'Running…' and stays disabled until the run ends, and keeps that through a repaint. Then a toast says how it went:
  - 'Done. The result is in the chat of the task.'
  - 'The task failed: <error>'
  - 'Still running. The result will appear in the chat of the task.'
  - 'The task did not run: encryption is on.'
  - 'The server could not be reached.'
- **'Options for <task>'** (`#taskOpts-<id>`) holds Open chat, Pause or Resume, Edit and Delete (a danger line). Pause and Resume show a toast and put the list back if the server refuses.
- **Delete** asks 'Delete this task?' with "“<name>” and what it should do are removed from the server. The chat with its results stays." and the button 'Delete task' (`{ danger: true }`).
  - Afterwards the toast says 'Task deleted', and the focus goes to the next row's Options or to New task.
  - If the server refuses, the list stays as it was and a toast says 'The task could not be deleted. Try again.'
- **'+ New task'** is the section action (`#taskNew`), shown only in the normal state.
- **Encryption note**: the spec text as a warning line `.task-note` with a Security button (`#taskSecurity`, which calls `openSettingsAt('lockRow')`). Options then keeps Open chat, Pause/Resume and Delete; Run now, Edit and New task are not shown.
- **States**:
  - No server: 'Scheduled tasks run on your Sleutel server. Open Sleutel through its own web address and sign in to use them.'
  - Loading.
  - Failed: 'The server could not be reached.' with Try again (`#taskAgain`).
  - Encryption on, normal, and an empty list.
- **Repaint** still goes through `refreshPart('setTasks')`, and the control that takes the place of the one used keeps the focus. `/tasks` and `openTasks` are kept.

### The task editor
- **Fields**:
  - Name.
  - What Sleutel should do.
  - Time and Repeat on one row. Repeat is a select: Every day, Weekdays, Weekend, Every hour, Once, On these days.
  - Days (Mon–Sun), shown only for On these days.
  - The 'Search the web first' switch.
  - A live summary line (aria-live), for example 'Runs on Mon, Wed and Fri at 07:30 with Claude Haiku 5.5, with web search. The result goes to the chat of this task.'
- **The server's schedule format**:
  - daily, weekdays, weekend, hourly and once are saved as `{repeat, days: []}`.
  - On these days is saved as `{repeat: 'weekly', days}`, sorted.
  - Any other stored schedule shows as 'Custom: <words>' and is saved exactly as it was. Examples: weekly without days, daily with days such as `[4,2]` (which the server runs only on those days), or an unknown repeat.
  - An unchanged choice keeps the stored order of the days and a time written like '7:30'.
  - This is checked against the server's own `nextRun` over a week, not only against the request.
- **Checks** under their fields: 'Give the task a name.', 'Write what Sleutel should do.', 'Pick a time.', 'Pick at least one day.'. In the editor's line: 'Add an API key for Claude, OpenAI or DeepSeek first.'
- **Save** waits for the server. On failure the editor stays open and shows 'The task could not be saved. Try again.'
- **The editor's Delete** uses the same `deleteTask`: the same question, toast and roll-back. Cancelling keeps the editor open, and a failure shows in its line.

### `web/app/ui/editor.js`
- `openEditor({ size: 's'|'m'|'l' })` sets `.dlg-s` (420 px), `.dlg-m` (560 px, the default) or `.dlg-l` (880 px). The old `width` option still works: 660 and wider maps to 'l', anything else to 'm'.
- The env editor (width 660) is now 'l'; `sandbox/editor.js` needed no change.
- New:
  - field type `'switch'`;
  - note fields whose label is a function, rewritten on every change;
  - `onSave` may return a promise; the editor stays open and busy until it settles;
  - `onDelete` may return a text, which is shown;
  - pairs of half fields get the class `ed-two`;
  - the default opener is `openerNow()`.

### `web/app/ui/dialog.js` and `web/app/ui/panel.js`
- `openerNow()`: when a line of a menu was just clicked, the opener is `lastAnchor()` (the menu's button); otherwise it is the focused element. `showModal(dialog, opener = openerNow())`.
- `openPanel(title, fill, opener = openerNow())` now uses `showModal`, so the focus returns when the panel closes. The panel's id and its uses (Shortcuts, Setup log, Sandbox activity) are unchanged.

### `index.html`
- `#editor` no longer has its inline `style` width.
- CSS sits only under `/* ==== tasks ==== */` (lines 892–917). Every class the spec names has a rule:
  - `.dlg-s`, `.dlg-m`, `.dlg-l`
  - `.field.ed-switch` (and its `label` and `.help`)
  - `.ed-two` and `.ed-two > .field`
  - the task list columns: `#setTasks .set-list{grid-template-columns:minmax(0,1fr) minmax(7.5em,max-content) auto}`, plus `#setTasks .pn-col`, `#setTasks .pn-main .task-bad`, `#setTasks .task-col-name`, `#setTasks .task-note`
  - a phone rule (max-width 560px): areas 'main main' / 'col acts', and the cell shows 'Next run: '.
- `main.js` is untouched and no new module was added.

## Deviations and why
1. Times follow the device's clock (`toLocaleTimeString`, 2-digit), the same as the time field next to them. The spec's example is a 24-hour clock.
2. The no-server text drops the site's address, which was hard-coded.
3. The failed state gets a Try again button.
4. Pause and Resume show toasts and roll back if the server refuses. Before, a failure was silent and the list showed the wrong state.
5. Open chat before the first run keeps Settings open and only shows the toast.
6. Save waits for the server and keeps what was typed when it fails.
7. Paused, Done and On hold show in the Next run column instead of '(paused)' after the name.
8. Web search is a switch, and the model is named in the summary line.
9. Free-text Repeat parsing is gone: the select builds the schedule, and anything else reads as Custom and is kept. The old Repeat check became 'Pick at least one day.'
10. The default editor goes from 500 to 560 px, and the env editor from 660 to 880 px (size l).
11. Two half fields in one editor row now sit 14 px apart, like single fields. Before it was 28 px, and 42 px stacked on a phone. This also changes the env editor.
12. The old second encryption note is folded into the spec's note.
13. The `{ danger: true }` argument to `confirmDialog` does nothing until the look package is merged.
14. 'Once' reads 'once at 07:30'; a Custom once-task with days reads 'once, on the next Mon or Wed'.

## Tests

### New: `test/ui/tasks.test.js` (11 tests: 10 pass, 1 todo)
The four tests the spec names are 1, 2, 5 and 10.
1. 'Repeat: each choice builds the schedule the server runs, and the summary says it in words': the API body, the server's `nextRun` over the week of Monday 7 Dec 2026, the summary words, and an hourly task reopened.
2. 'a schedule made before reads Custom and is kept when the task is saved'.
3. 'the editor checks the name, what it should do, the time and the days, and asks for an API key'.
4. 'the editor comes in three sizes, and the width of before still works'.
5. 'Delete asks, in the list and in the editor': cancel, a refused delete (503) that rolls back with a toast, and the focus afterwards.
6. 'the Delete of the question is red': **todo** until the look package is merged.
7. 'Run now says Running… and then how it went; Open chat, Pause and Resume'.
8. 'the states: no tasks yet, a server that does not answer, and no server'.
9. 'on a phone, each row has its next run, Run now and Options'.
10. 'the focus goes back to the button that opened the editor or a panel': also for a browser that leaves the focus nowhere when a menu line is clicked.
11. 'the page logged no errors'.

### Changed tests
- **`test/ui/server-work.test.js`, the test at :135** ('with encryption on, the tasks are still listed, to be paused or deleted, with a note that what they do is readable on the server'):
  - It reads the new note and its Security button.
  - Rows are now [name, 'Options for Morning check'], and New task is absent.
  - Pause and Delete go through Options: its lines are Open chat, Pause, Delete, then Open chat, Resume, Delete.
  - Paused is checked as 'Next run: Paused'.
  - New: Security opens Settings › Security.
  - The question, toast, API and stored-text checks are unchanged. The Usage test at :98 and the data package's tests are not touched.
- **`test/ui/settings-doors.test.js`** ('after an environment edit or a task's Run, its rows repaint on their new page', :202 and :204): `/last:/` becomes `/Last run/` and `/last: done/` becomes `/Last run: done/`, because the row's wording changed.
- `editor.test.js` (8/8) and `env-editor.test.js` (11/11) still pass unchanged.

## Files outside the package's list
- `test/ui/settings-doors.test.js`: the two regexes above. The test pinned the old wording of the last-run line.

## compare.js output
```
GONE: in no screen any more (0)

MOVED or also elsewhere (26)
  input:text Your name   settings: tab-general  ->  settings: tab-personal
  textarea Instructions for every chat   settings: tab-general  ->  settings: tab-personal
  input:checkbox Read replies aloud automatically   settings: tab-general  ->  settings: tab-voice
  select LanguageAutomaticEnglish (US)English (UK)Dutch (Belgium)Dutch (Netherlands)French (Belgium   settings: tab-general  ->  settings: tab-voice
  select Reading speedSlowNormalA bit fasterFastVery fast   settings: tab-general  ->  settings: tab-voice
  select Speech to textAutomaticBrowserOpenAI (your key)   settings: tab-general  ->  settings: tab-voice
  button Harnesses (0) -> button Look for agent programs   settings: tab-models  ->  settings: tab-computer
  input:checkbox Use memory in new chats   settings: tab-memory  ->  settings: tab-personal
  button Add something to remember   settings: tab-memory  ->  settings: tab-personal
  input:checkbox Use the computer in chats   settings: tab-auto  ->  settings: tab-tools, settings: tab-computer
  select Ask before a command runs   settings: tab-auto  ->  settings: tab-computer
  button Terminal -> button Options for Default   settings: tab-auto  ->  settings: tab-computer
  button Turn internet off -> button Options for Default   settings: tab-auto  ->  settings: tab-computer
  button Use -> button Use for new chats   settings: tab-auto  ->  settings: tab-computer
  button Edit -> button Options for ARTEX   settings: tab-auto  ->  settings: tab-computer
  button New environment   settings: tab-auto  ->  settings: tab-computer
  button From a Git repository -> button New environment   settings: tab-auto  ->  settings: tab-computer
  button Import -> button New environment   settings: tab-auto  ->  settings: tab-computer
  button Activity log   settings: tab-auto  ->  settings: tab-computer
  button Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security
  button Export chats   settings: tab-privacy  ->  settings: tab-data
  button Import chats   settings: tab-privacy  ->  settings: tab-data
  button Delete all chats   settings: tab-privacy  ->  settings: tab-data
  input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (45)
  a Your AI services / a Add a service / a On this computer / button Choose a model / button Options for Anthropic /
  summary Where your keys are kept / summary If it does not connect   (in: settings: tab-models)
  button Manage   (in: settings: tab-tools)
  a Multi-agent / a Agents / a AI services / input:checkbox Multi-agent discussion / button 1 / button 2 / button 3 /
  button Add agent / select Model for Analyst / button Options for Analyst / select Model for Critic /
  button Options for Critic / select Model for Pragmatist / button Options for Pragmatist / button Connect /
  input:checkbox Mix AI services / button Add a key to use it / input:checkbox Use Anthropic in the discussion /
  select Model for Anthropic   (in: settings: tab-modes)
  a Computer / a Environments / a Running now / a Agent programs / summary More about this /
  summary About this server   (in: settings: tab-computer)
  button All settings / Voice / Notifications / Prompts & commands / Tools / Modes / Scheduled tasks /
  Passwords & keys / Data controls / Storage / Undo / Save key   (in: settings: shell)
```
Nothing is GONE, so the user button is not GONE either. The result is the same as the baseline. The full output is in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/compare.txt`, and the inventory in `…/ux/build/tasks/inventory.json`. The task editor, its Repeat and Days, and the row menus are deeper than the inventory reaches; `tasks.test.js` covers them.

## Result line of each check
- lint: `✖ 5 problems (0 errors, 5 warnings)`. The warnings are in chat/versions.js, core/providers.js, features/visuals.js and features/voice.js, the same as on base.
- arch: `# tests 10 # pass 10 # fail 0`
- unit: `# tests 185 # pass 185 # fail 0 # skipped 0 # todo 0`
- api + runner: `# tests 496 # pass 491 # fail 0 # skipped 3 # todo 2`
- browser (concurrency 2): `# tests 538 # pass 512 # fail 0 # cancelled 0 # skipped 1 # todo 25`. The one new todo is 'the Delete of the question is red'.

## Flaky tests
None. Three full browser runs gave the same result and none timed out.

## Screenshots
In `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/`, at 1280x860 and 390x844, dark and light, made with `shots-tasks.js` (pretend stack, localhost route kept):
- `tasks-list`, `tasks-menu` and `tasks-encryption`;
- `task-editor-days` (On these days), with a phone `task-editor-days-end`;
- `task-editor-new`, `env-editor` and `env-editor-more`.

The standard set is in `standard/`. I looked at all of them and compared with `ux/before` and `ux/automation`.

## Not finished
- The red 'Delete task' depends on the look package's `confirmDialog`; see "Lines for the merge".

## Wave-2a defects
None that block this package. One observation, not fixed: `openSettingsAt(part)` focuses the first control inside the part. A section action ('+ New task') sits in the section head, outside the part, so when the list is empty nothing in it takes the focus. The focus stays where opening Settings put it.

## Lines for the merge
`features/tasks.js` already calls `confirmDialog(title, text, 'Delete task', { danger: true })`. That matches the look spec's `confirmDialog(title, text, action, {danger, alt, cancel})`, which turns `#cfYes` red with `.btn-danger-solid`. No line in look's files is needed if look builds it as specified. Once look is merged:
1. `test/ui/tasks.test.js:286`: drop the todo.
   `test('the Delete of the question is red', { todo: '…' }, async () => {` becomes `test('the Delete of the question is red', async () => {`
2. `test/ui/server-work.test.js`, in the :135 test, right after the question assertion at :157, add:
   `  assert.ok(await ui.page.$eval('#cfYes', b => b.classList.contains('btn-danger-solid')), 'Delete task is red');`

Both were tested in a scratch copy with a `confirmDialog` built to look's spec (script: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/merge-red.py`). `tasks.test.js` and `server-work.test.js` there: 15 tests, 15 pass.

## Check

Verdict: pass

### Issues

- **should** web/app/ui/editor.js:88-99 (submit) with web/app/features/tasks.js:227-241 (onSave) and web/app/core/server.js:6-8 (api, no timeout)
  While Save task or Create task waits for PUT /tasks, the editor shows nothing. Save keeps its label and stays enabled, and there is no aria-busy. Esc, Cancel and the X do nothing: cancel() returns on ed.busy, and the Esc and cancel handlers call preventDefault. api() has no timeout. On a slow or stalled connection (a phone on a bad network), the person clicks Save, sees no change, and cannot leave the dialog until the request ends. If it never ends, only a reload gets them out, and what they typed is lost. Probe1 ('slow save', PUT held): Save was {text:'Create task', disabled:false, aria-busy:null}, and after Esc, Cancel and X the editor was still open.
  Fix: While a save that returns a promise runs, show it: disable Save, set its text to 'Saving…' and aria-busy on the form, and put both back in the finally. Give the wait an end. One way is an AbortController timeout (about 20 s) on this PUT, so it fails with 'The task could not be saved. Try again.'. The other is to let Cancel and Esc close the editor with a toast that the save may still go through. Add a test that holds the PUT and checks the busy state and the way out.
- **should** web/app/features/tasks.js:111
  '+ New task' (#taskNew) is removed and made again on every fill. It sits in the section head, outside #setTasks, so refreshTab(true)'s rule that skips a box holding the focus does not protect it. With the focus on it, any repaint drops the focus to <body>. repaintOpenPage runs on every 'settings-replaced' event: another device's settings, and this device's own settings coming back after a push or a pull (for example the SYNC.pull at the end of Run now). Probe1: with the focus on #taskNew, repaintOpenPage() left activeElement on BODY. With the focus on a Run now inside the box, it stayed. A keyboard or screen-reader user waiting on New task is sent to the top of the dialog with no announcement.
  Fix: Keep the button while the state stays 'on', as services.js:134 does for Choose a model: `if (state !== 'on') sectionHead(box, { action: null }); else if (!$('taskNew')) sectionHead(box, { action: { label: '+ New task', id: 'taskNew', run: () => editTask(null) } });`. The other option is to focus the new #taskNew when the old one had the focus. Add a test: focus New task, run repaintOpenPage(), and check the focus is still on #taskNew.
- **should** test/ui/tasks.test.js (whole file; also test/ui/server-work.test.js :135)
  Some behaviour the report presents as new has no test. (a) A refused editor save keeps the editor open with 'The task could not be saved. Try again.' and keeps what was typed (deviation 6, the reason onSave became async). (b) A refused Pause or Resume puts the row back and shows 'The task could not be changed. Try again.' (deviation 4). (c) The Next run words 'On hold' (encryption on, task enabled) and 'Done' (a once-task that ran), and the last-run line 'Last run skipped, because encryption was on'. None of these texts appears in any test file. All of them work in my probes (probe1, probe2), but a later change could again lose typed text or show a task's state wrongly, and nothing would catch it.
  Fix: In tasks.test.js, route PUT /api/tasks to 503 for an editor Save and check four things: the editor stays open, the line text, the fields keep their values, and nothing is stored. Do the same for Pause: check the toast, that the row still says Pause and the next run, and that the server has enabled true. Add a case with a once-task that ran, and a task whose lastResult is 'paused: encryption is on' (for example POST /tasks/:id/run while locked, then unlock). Check 'Done', 'On hold' while locked, and 'Last run skipped, because encryption was on'.
- **nit** web/app/features/tasks.js:111
  The section heading reads 'Tasks' with no count. The plan's nav for this page says 'Tasks (2)'. The other list sections of 2a show their count through sectionHead (Environments (n), Agent programs (n)). The report does not name this difference.
  Fix: Pass the count in the same sectionHead call: `count: (state === 'on' || state === 'locked') && taskList.length ? taskList.length : null`.
- **nit** index.html:262 (the old rule `.pn-acts .btn{height:30px}`), as it applies to the tasks list
  On a touch phone, Run now is 30 px high, while the ⋯ next to it and '+ New task' are 40 px (probe2: Run now 75x30, row menu 40x40). The old rule outranks `.btn-small{height:var(--h-s)}` (:640), which @media (pointer:coarse) raises to 40 px. That leaves a small target for the button that starts a paid run. Every settingList row action has this, but in this list Run now is the main action.
  Fix: Under the tasks marker: `#setTasks .pn-acts .btn{height:var(--h-s)}`. Better, at the merge, stop the old rule from applying to .btn-small for every list.
- **nit** index.html:445-446 (.ed-days), as used by the task editor (web/app/features/tasks.js:223)
  At 390x844 the seven days do not fit on one row: Sun drops alone to a second line (phone-dark/light-task-editor-days.png; probe1: Sun at y 605, the other days at y 571). The finding automation-task-editor asks for the seven days 'in one row'.
  Fix: Under the tasks marker: `@media (max-width:560px){#editor .ed-days{flex-wrap:nowrap}#editor .ed-days label{flex:1 1 0;min-width:0;padding:0}}`. That gives each day about 40 px at a width of 390.
- **nit** web/app/features/tasks.js:88 (again → refreshPart) and :110 (draw empties the box)
  With 8 or more tasks, text typed in 'Search tasks' is cleared by any action (Pause, Resume, Delete, Save, or the end of Run now), because the list is drawn again from scratch. Probe3: 'report' filtered 12 tasks to 6. After a Pause, all 12 showed again and the search field was empty. The focus and the scroll position were kept.
  Fix: In draw(), read the value of the old search field before box.textContent = '', then put it into the new field and dispatch an input event, so the same filter applies.

### Checker checks

Worktree gui-tasks (c1b32dd), diffed against base-2b only. Nothing in the worktree was edited. Scratch files are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/verify/.

Run checks (all equal to the base):
- lint: 0 errors, 5 warnings.
- arch: 10/10 pass. KNOWN_UPWARD unchanged.
- unit: 185/185 pass.
- api + runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.

Nothing lost:
- inventory.js and compare.js against ux/inventory-before.json with ux/build/tasks/renames.json: GONE 0, MOVED 26, NEW 45. This is identical to merge-2a/compare.txt.
- The renames file is identical to merge-2a's, so it adds no renames.
- The editor, its Repeat and Days fields, the row menus and the phone layout are deeper than the inventory reaches. tasks.test.js and my probes cover them.

Browser tests:
- Changed files: tasks.test.js 10 pass and 1 todo (the red Delete waits for the look package and is listed under Lines for the merge). server-work, settings-doors, editor and env-editor: 46 pass.
- Whole set (--test-concurrency=2): 538 tests, 512 pass, 0 fail, 0 cancelled, 1 skipped, 25 todo. This is the same as the builder's run. No test timed out and none is flaky.

Spec: every part is built with the texts and ids the plan gives. Deviations 1 to 14 have sound reasons. The only part not built is the count in the section heading (nit).

Correctness, from probes on the pretend stack with the localhost route kept:
- Old stored formats are read correctly and saved back unchanged: time '7:30', weekdays with days, hourly with days, once with days, weekly with no days, and a task in another time zone.
- Keyboard: Tab goes from New task to Run now to Options. Shift+F10 opens the menu, the arrows reach Edit, and the editor opens. Esc and Save both give the focus back to Options. The delete question opens with the focus on Cancel, and Esc gives it back to Options.
- A 12-hour locale works.
- A refused Pause puts the row back and shows its toast.
- Scroll position is kept after Pause and after Save.
- Touch: inputs are 16 px, the editor's foot buttons 44 px, the day buttons 40 px, the editor fits at 390 px with no sideways scroll, and no console errors.
- Found: the save has no busy state and cannot be left while it runs; the focus is lost on New task during a repaint.

Screenshots looked at: phone and desktop, light and dark (the list, the encryption note, the editor with On these days).

Rules: only the package's own files, plus test/ui/settings-doors.test.js (named in the report, two regexes). CSS only under the tasks marker, plus the removal of #editor's inline width that the plan allows. No new modules, so no preload lines. Tests were changed, none deleted. No real keys or services were used.

## Fix round

Commits: 4e30fc9 Scheduled tasks: a save says Saving… and comes to an end, and the list keeps the focus, the search and a count

### Fixed

- should 1 (no busy state and no end to a save): while PUT /tasks waits, Save says 'Saving…', the form has aria-busy='true', and Save, Cancel, Close and Delete have aria-disabled='true'. The focus stays on Save. Esc, Cancel, X and a second Save still do nothing, so the typed text is not lost. saveList stops the PUT after 20 s (AbortController), and the editor then says 'The task could not be saved. Try again.' with the typed text kept. A new task keeps its id across Saves, so a save whose answer got lost is not added twice. Tests: 'a save the server does not answer says Saving…, and after 20 seconds stops waiting, with what was typed kept' and 'a save the server refuses, or whose answer is lost, keeps the editor with what was typed, and adds the task once'. Both fail on the builder's code c1b32dd: the first times out waiting for Saving…, the second finds the task saved twice.
- should 2 (#taskNew made again on every fill): draw() now makes '+ New task' only once while the state is 'on', and removes it in the other states. Probe: on c1b32dd the focus goes to BODY after repaintOpenPage; now the same #taskNew node keeps it. Test: 'New task keeps the focus while the list is drawn anew, and the heading counts what another device added' (fails on c1b32dd).
- should 3 (missing tests): there are now tests for a refused editor save (the lost-answer test above), a refused Pause and Resume ('a Pause or Resume the server refuses leaves the task as it was, and says so'), Done ('a task that ran once says Done, with its last run'), and 'Next run: On hold' plus 'Last run skipped, because encryption was on' (test/ui/server-work.test.js:135, 6 lines). The behaviour was already there, so these tests pass on c1b32dd.
- nit 4 (heading without a count): the heading reads 'Tasks (n)' whenever tasks are listed, also with encryption on, and 'Tasks' when the list is empty. Checked after every step of 'Delete asks, in the list and in the editor' (3, 2, 2, 1, none) and in the New task focus test (2, then 3). Fails on c1b32dd.
- nit 5 (Run now 30px on touch): added #setTasks .pn-acts .btn{height:var(--h-s)} under the tasks marker. On touch, Run now is now 40px like the ⋯ and New task. Probe on c1b32dd: 30/40/40. The phone test now runs in a touch context and checks all three are 40px (fails on c1b32dd).
- nit 6 (days wrap at 390px): under the tasks marker, @media (max-width:560px) puts the seven days on one row (nowrap, labels flex:1 1 0, min-width 0). Probe on c1b32dd: 2 rows, Sun alone; now 1 row, each label 40px. The phone test checks one row, each day at least 40px wide, and no sideways scroll.
- nit 7 (search cleared by any action): draw() keeps the search text, its focus and its caret. After Delete the focus goes to the next row the search shows, and placeFocus skips hidden controls. Test: 'a search of a long list stays while the list is drawn anew, and the focus goes to a row that it shows' (fails on c1b32dd: the search is '' after Pause).

### Rejected

- none

### Checks

```

eslint web/app: 0 errors, 5 warnings. These are the 5 warnings the base already has (chat/versions.js x2, core/providers.js, features/visuals.js, features/voice.js); none are in this package's files.
node --test test/arch.test.js: tests 10, pass 10.
node --test test/unit/*.test.js: tests 185, pass 185.
api + runner (api/test, api/test/unit, runner spec and egress): tests 496, pass 491, fail 0, skipped 3, todo 2.
Whole browser set, run once at the end with --test-concurrency=2: tests 544, pass 517, fail 1, skipped 1, todo 25 (386 s, load about 18 from other agents' browser runs). The builder had 538 tests and 512 passes; this round adds 6 tests, so 544 tests and 518 passes were expected.
The one failure was a timeout: test/ui/vault-safety.test.js 'settings taken from a device that turned encryption off leave no password readable' ('waited 30 s for the settings without a lock taken'). Run again alone: vault-safety.test.js tests 8, pass 8.
inventory.js + compare.js (with renames.json): GONE 0, MOVED 26, NEW 45. This is the same output as the builder's; the inventories differ only in the random test address.

```

### Fixer report

# Fix round: tasks

All seven issues were real and are fixed. Nothing was rejected. Every check passes, apart from one vault-safety test that timed out under load and passed when run alone.

- **Commit:** 4e30fc9 on branch gui-tasks, on top of the builder's c1b32dd.
- **Worktree:** /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/tasks, clean after the commit.

"Fails on c1b32dd" below means the test was run against the builder's code and failed for the reason given. The proof is in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/ui-tasks-oldcode.txt and the probe outputs listed at the end.

## Fixed, issue by issue

### should 1: a save had no busy state and no end
**Confirmed** in the code. `submit()` set `ed.busy`, so Esc, Cancel and X were ignored, but nothing on screen said a save was going on. `SYNC.api` had no timeout, so a PUT that never answered left the editor locked for good.

**What changed:**
- **`web/app/ui/editor.js`, new `working(ed)`.** While the save waits:
  - Save says **Saving…** and the form gets `aria-busy="true"`.
  - Save, Cancel, Close and Delete get `aria-disabled="true"`. They are not made `disabled`, because a disabled button that has the focus drops it to the page body.
  - Esc, Cancel, X and a second Save keep waiting, so the typed text is not lost while the save may still go through.
  - Everything is put back when the save ends, but only if that editor still owns the dialog. `openEditor` clears any `aria-disabled` an earlier save left behind.
  - CSS under the tasks marker dims those buttons and shows a progress cursor on Save.
- **`web/app/features/tasks.js`, `saveList`.** An `AbortController` stops the PUT after 20 s (`WAIT = 20000`). That counts as not saved, so the editor says "The task could not be saved. Try again." and keeps the typed text. Because the request is stopped, it cannot arrive after a newer list.
- **Added beyond the issue:** a new task gets its id when the editor opens, and Save replaces any task with that id. Before, a save whose answer got lost (but which the server kept) was added a second time by the next Save.
- **`web/app/core/server.js`:** `api()` takes an optional `signal`. This file is outside the package list; see "Files touched outside the package list".

**Tests:**
- New: 'a save the server does not answer says Saving…, and after 20 seconds stops waiting, with what was typed kept'. It holds the PUT and moves the Playwright clock forward by 20 s. It checks:
  - Saving…, aria-busy, all four buttons aria-disabled, focus on Save;
  - Esc, Cancel, Close and a second Save do nothing and send no second PUT;
  - after 20 s: the message shows, the text is kept, the buttons work again, the focus is still on Save;
  - Cancel then asks "Discard your changes?".

  Fails on c1b32dd: it times out waiting for Saving….
- New: 'a save the server refuses, or whose answer is lost, keeps the editor with what was typed, and adds the task once'. Fails on c1b32dd: the task is saved twice.

### should 2: + New task was made again on every fill
**Confirmed** in the code: `draw()` passed a new section action every time. A probe (`probe-focus.js`) shows the focus on BODY after `repaintOpenPage` with the builder's `tasks.js`.

**What changed:** `draw()` creates `#taskNew` only when it is missing while the state is 'on', and removes it in the other states. The probe now shows the same marked `#taskNew` node keeping the focus.

**Test:** new, 'New task keeps the focus while the list is drawn anew, and the heading counts what another device added'. It marks the button, runs `repaintOpenPage` after another device added a task, and checks that the same node still has the focus and that Enter opens the editor. Fails on c1b32dd.

### should 3: missing tests
- Refused editor save: the lost-answer test above.
- Refused Pause and Resume: new test 'a Pause or Resume the server refuses leaves the task as it was, and says so'.
- Done: new test 'a task that ran once says Done, with its last run'.
- 'On hold' and 'Last run skipped, because encryption was on': added to `test/ui/server-work.test.js:135`.

These tests pass on c1b32dd too. The behaviour was already there; only the tests were missing.

### nit 4: heading without a count
The heading uses `sectionHead({count})`. It reads 'Tasks (n)' whenever tasks are listed, including with encryption on, and 'Tasks' when the list is empty.

**Tests:** 'Delete asks…' checks the count after each step (3, 2, 2, 1, then none). The New task focus test checks 2, then 3. Fails on c1b32dd.

### nit 5: Run now was 30 px on touch
Added `#setTasks .pn-acts .btn{height:var(--h-s)}` under the tasks marker (`index.html:917-918`). A probe on c1b32dd measured Run now / ⋯ / New task at 30/40/40 px; now they are 40/40/40.

**Test:** the phone test now runs with `hasTouch` and `isMobile` and checks all three heights. Fails on c1b32dd (30 px).

### nit 6: the days wrapped at 390 px
Under the tasks marker, `@media (max-width:560px)` sets `#editor .ed-days{flex-wrap:nowrap}` and makes each label `flex:1 1 0; min-width:0; padding:0`. Only the task editor uses the 'days' field.

A probe on c1b32dd showed 2 rows with Sun alone; now there is 1 row with each day 40 px wide.

**Test:** the phone test opens On these days and checks one row, each day at least 40 px wide, and no sideways scroll in the editor body.

### nit 7: the search was cleared by any action
`draw()` keeps the search text and re-applies it, and keeps the focus and caret in the search box if it had them. `nextTo(id)` sends the focus after a Delete to the next row the search shows (else the previous one, else New task). `placeFocus` skips hidden controls.

**Test:** new, 'a search of a long list stays while the list is drawn anew, and the focus goes to a row that it shows'. With 12 tasks and the search 'report':
- Pause keeps the search and the same rows;
- Delete sends the focus to Report 5, not to the hidden News 4;
- typing in the search while the list is drawn anew keeps the focus and the caret.

Fails on c1b32dd: the search is empty after Pause.

## Rejected
None. All seven issues were confirmed and fixed. For nit 5, the fix for every list (which the checker said would be better done at merge time) is in "Lines for the merge" instead.

## Deviations
- **should 1, which way out.** The checker offered two options. I chose the 20 s end and kept the editor open and busy, rather than letting Cancel or Esc close it during a save. Closing would lose the typed text if the save then failed, and a request left running could still arrive after a newer list.
- **`aria-disabled` instead of `disabled`**, so the focus stays on Save. Playwright treats these buttons as not enabled, so the test uses `{force:true}` clicks to show they do nothing.
- **Stable id for a new task**, an addition beyond the issues (described under should 1).
- **nit 5 is fixed for the tasks list only**, under the tasks marker.

## Changed tests

`test/ui/tasks.test.js` (17 tests: 16 pass, 1 todo):
- **6 new tests:** the five named above, plus 'a task that ran once says Done, with its last run'.
- **'Delete asks, in the list and in the editor':** heading count checks added (nit 4).
- **Phone test, renamed** from 'on a phone, each row has its next run, Run now and Options' to '…, as high as a finger needs, and the days fit one row'. It now runs in a touch context and checks the heights and the row of days (nits 5 and 6).
- **'the focus goes back to the button that opened the editor or a panel':** now waits for the redrawn list ('Water the roses') before checking the focus. This removes a race; see "Flaky tests".
- **'the page logged no errors':** also allows 'Failed to load resource: net::ERR_FAILED'. Chromium logs that line for the save whose answer the lost-answer test cuts off with `route.abort('failed')`.
- **New helpers:** `sleep`, `until`, `heading`.

`test/ui/server-work.test.js:135` 'with encryption on, the tasks are still listed, to be paused or deleted, with a note that what they do is readable on the server' (scheduled-tasks test only):
- it checks 'Next run: On hold';
- `POST /tasks/task-morning/run` answers `{started:false, paused:'encryption is on'}`;
- after `refreshPart` the row says 'Last run skipped, because encryption was on'.

The data package's change in that file (the hunk at line 85, test :79) does not overlap.

## Files touched outside the package list
`web/app/core/server.js`: `api(method, path, body, signal)` passes an optional `AbortSignal` to `fetch`. This is one changed line plus a comment. It is needed so the task save can be stopped after 20 s. No other caller changes, and an absent signal changes nothing.

`index.html` changed only under `/* ==== tasks ==== */`.

## compare.js output
GONE (0), MOVED (26), NEW (45). This is identical to the builder's output. The new inventory differs only in the random test address, which compare.js normalises.

## Result line of each check
- eslint: 0 errors, 5 warnings (the base's own, in versions.js, providers.js, visuals.js and voice.js).
- arch: 10/10 pass.
- unit: 185/185 pass.
- api + runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.
- Whole browser set, once, `--test-concurrency=2`: 544 tests, 517 pass, 1 fail, 1 skipped, 25 todo. The builder had 538 tests and 512 passes; this round adds 6 tests. The failure is the vault-safety timeout below; its file passed 8/8 when run alone.

## Flaky tests
- **`test/ui/vault-safety.test.js` 'settings taken from a device that turned encryption off leave no password readable'** (not a file of this package). In the whole set it failed with 'waited 30 s for the settings without a lock taken' at a load of about 18, with other agents' browser runs going at the same time. Run alone: 8/8 pass.
- **`test/ui/tasks.test.js` 'the focus goes back to the button that opened the editor or a panel'** failed once in a run of the file this round. After Save, the old Options button keeps the focus until the list is drawn again. So `focusOn()` could pass on the old button, and `rows()` then read the old name. The test now waits for the redrawn list first. It has passed in every run since: two runs of the file and the whole set.

## Not finished
The todo test 'the Delete of the question is red' (`test/ui/tasks.test.js:298`) still waits for the look package's `confirmDialog` danger style. This is unchanged from the builder.

## Lines for the merge
1. **When look is merged** (unchanged from the builder): drop the todo at `test/ui/tasks.test.js:298`. `test('the Delete of the question is red', { todo: '…' }, async () => {` becomes `test('the Delete of the question is red', async () => {`.
2. **Optional, for every list (the checker's "better at merge"):** at `index.html:262`, change `.pn-acts .btn{height:30px;padding:0 10px;font-size:13px}` to `.pn-acts .btn{height:var(--h-s);padding:0 10px;font-size:13px}`. The tasks-only rule and its comment at `index.html:917-918` can then go.
3. **Merge warning.** The old branch fix-small (commit 4d3f991, not in base-2b) rewrites the task editor. It changes `web/app/features/tasks.js` (91 lines), `web/app/ui/editor.js` (10) and `index.html` (8), adding a model picker, day checkboxes and a web search checkbox. Whoever merges the old SMALL fixes into solid should expect conflicts with this package's `tasks.js` and `editor.js`.

## Wave-2a defects
None new. The builder's earlier observation still stands and is not this package's to fix: `openSettingsAt(part)` focuses the first control inside the part, but '+ New task' sits in the section head outside it, so with an empty list nothing takes the focus.

## Screenshots
I looked at all of them.
- All 42 package screenshots were made again after the fixes, in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/. New ones: desk/phone dark/light `task-editor-saving` and `task-editor-not-saved`, and `phone-touch-{dark,light}-tasks-list` and `phone-touch-{dark,light}-task-editor-days`.
- They show 'Tasks (4)', the dimmed Saving… state, the not-saved message with the text kept, Run now at 40 px on touch, the days on one row, and the encryption note with On hold.
- The standard set (54) was made again in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/standard/. The empty list reads 'Tasks' with no count.

## Files
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/compare.txt
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/inventory.json
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/checks/browser.txt
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/checks/vault-safety-again.txt
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/checks/api.txt
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/ui-tasks-oldcode.txt
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/probe-focus-old.txt
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/probe-focus-new.txt
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/probe-phone-old.txt
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/probe-phone-new.txt
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/probe1b.txt
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tasks/fix/commit-msg.txt
