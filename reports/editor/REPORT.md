# editor

## Build

Committed: true; commits: b7513b23d305c32d57b5ec29e7fb8b28e6dce6f2 Editors: Enter saves, messages under their field, a question before typed text is lost

### Summary

I built the "editor" package and committed it on branch gui-editor (b7513b2, on top of 8f7c795). Every editor dialog is now a form: Enter saves, and Ctrl/⌘+Enter saves from a text area. A [fieldId, text] message from a check appears under its field, with aria-invalid, aria-describedby and the focus. Cancel, the X or Esc ask "Discard your changes?" when something changed. Delete waits for its question, and the editor stays open when the answer is false. The editor can now put its actions under the title, and has three new kinds of field: days, password and fold. The environment editor puts Duplicate, Copy as JSON and Terminal under the title; with unsaved changes, Duplicate and Terminal say "Save your changes first." The fields that most environments leave alone are in the fold "More: limits, start script and variables". A form that Sleutel filled in has a new title, a note and a "Show setup script" link. Every check now names its field. `setTab === 'auto'` was replaced by refreshPart('setSandbox'). The nested case (the editor over Settings › Computer) is handled and tested: Esc, the question, and the focus going back to Edit. All checks pass, and compare.js shows nothing GONE. I made 18 new browser tests and changed no existing test. Outside the package list I only added one CSS block in index.html.

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings (same as base)
arch (test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (test/unit/*.test.js): 179 tests, 179 pass, 0 fail
api + runner (api/test/*.test.js api/test/unit/*.test.js runner/test/spec.test.js runner/test/egress.test.js): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo (api 472 pass, 3 skipped, 2 todo, as on base; runner spec+egress 19 pass)
browser (test/ui/*.test.js, concurrency 3): 461 tests, 433 pass, 0 fail, 1 skipped, 27 todo (base 443/415/0/1/27; +18 new: editor.test.js 7, env-editor.test.js 11)

```

### Deviations

- Headings: 'Scripts and variables' is renamed 'Setup' (it now holds only the setup script), and the 'Limits' heading is removed (its four fields are in the fold). The fold is placed at the end, after 'In a chat'.
- #cfNo reads 'Keep editing' during the Discard question, the word Settings uses for its own discard question, and goes back to 'Cancel' afterwards.
- A keydown guard on #confirm makes Esc on the question click Keep editing. It is defensive: Chromium kept the editor even without it.
- With actionsAt 'top' the error line moves with the actions, between them and the form, so 'Save your changes first.' appears right under them.
- New follow-up focus in ui/editor.js and a new optional 'opener' argument to openEditor. They give the focus to the redrawn stand-in of the opener when Settings replaces it on close.
- type 'password' now adds a Show/Hide button to the existing passphrase editor (lock.js) and the connector token field (connectors.js).
- onDelete now runs before the editor closes, for every editor. The project editor now stays open when its Delete question is cancelled (deleteProject already returned false). The task editor opens Settings at Scheduled tasks just before it closes.
- The spec says 'No CSS', but I added one CSS block under /* ==== editor ==== */ in index.html: the fold, a fix for the days labels, the note link, the red edge of a focused field with a message, and days with a message.
- A field message has the id ed-<id>-err and goes away once that field is changed.
- The Git title includes the port when one is given and drops a trailing .git.

### Tests changed

- none

### Files outside the package

- index.html: one CSS block at the end of <style> under a new marker /* ==== editor ==== */. It adds the fold (.ed-fold), fixes the days labels (.field .ed-days label), colours the note link, keeps the red edge on a focused field with a message (.input:focus hid it), and shows a days message on each day.

### Gone

- none

### Flaky

- none

### Unfinished

- runner/test/unit/*.test.js was not run: its start.test.js spawns a runner, and the rules forbid starting one. The rules' runner check (spec + egress, 19 tests) passed. The task's base number 'runner 332 pass' probably refers to that unit suite, which I did not run. No runner code was changed.
- The new 'days' field kind is built and tested (editor.test.js), but no editor in the app uses it yet. The scheduled-task editor of package 'tasks' is planned to use it.

### Builder report

# Package "editor": report

Commit **b7513b2** ("Editors: Enter saves, messages under their field, a question before typed text is lost") on branch `gui-editor`, on top of 8f7c795. It is in the worktree `S/gui/editor`, where S = `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad`. The working tree is clean.

Files:
- `web/app/ui/editor.js`
- `web/app/sandbox/editor.js`
- `test/ui/editor.test.js` (new)
- `test/ui/env-editor.test.js` (new)
- `index.html` (one CSS block only; see "Files outside the package list")

## What was built

### ui/editor.js: the editor dialog
- **Form.** Each open builds a `form#edForm` (method dialog, noValidate) inside `#edBody`. `#edSave` becomes its submit button (`type=submit`, `form="edForm"`; the button stays in the footer). Only the form's `submit` is handled.
- **Enter and Ctrl/⌘+Enter.**
  - Enter in a one-line field saves, through the browser's own submission from the form's default button.
  - In a text area, Enter is a new line. Ctrl/⌘+Enter saves from anywhere in the form (`requestSubmit`).
  - Neither key saves while text is still being composed with an input method.
- **Messages under their field.**
  - When `onSave` returns `[fieldId, text]`, a `p.ed-err#ed-<id>-err` goes under the field. It goes after the label line for a checkbox and after the Show row for a password.
  - The control gets `aria-invalid="true"` and `aria-describedby`. For days, these go on the group.
  - A fold around the field opens, the field scrolls into view and gets the focus (for days, the first day).
  - The message goes as soon as that field is changed, and every message is cleared at the next save.
  - A plain string, an unknown id, or a field that is hidden right now still goes to the error line (`p.key-status.bad[role=alert]`), as before.
- **Delete.**
  - `onDelete` is awaited, and the editor closes only when it does not return `false`.
  - While it runs, Esc, Cancel and Delete do nothing, so a double click deletes once.
  - Editors whose `onDelete` returns nothing close as before.
- **Discard question.**
  - Cancel, the X, Esc, and other close requests the browser lets a page stop (the `cancel` event, such as a phone's back gesture) ask first, but only when something changed.
  - The question is "Discard your changes?", "What you typed in this dialog is lost.", with Discard / Keep editing.
  - "Changed" means the values differ from the ones the editor opened with. Typing a value back to the original counts as no change.
  - Esc on the question means Keep editing. The editor stays open with what was typed, and the focus goes back to the last field used.
- **actionsAt: 'top'.** The actions row comes first in `#edBody`, then the error line, then the form. Actions are called as `fn(close, editor)`, where `editor.changed()` says whether anything changed and `editor.say(text)` writes in the line.
- **New kinds of field.**
  - `days`: Mon to Sun as toggles. The value is a list of day numbers, 1 = Monday, as in api/lib/schedule.js.
  - `password`: a password input with a Show/Hide button (`aria-controls`).
  - `fold`: `details.ed-fold#edf-<id>` with its own fields. It opens by itself when one of those fields has a value, or when a message is put under one.
  - Notes can now end in a link (`link: { label, to }`) that shows a field.
  - The first focus goes to the first field that is visible and not folded away. The old code always focused `fields[0]`.
- **Opening the dialog.** It opens through `ui/dialog.js` `showModal(dialog, opener)`. `openEditor` takes a new optional `opener`, which defaults to `document.activeElement`. The wiring is lazy (on the first open), so the module does nothing when it loads.

### sandbox/editor.js: the environment editor
- **Actions.** Duplicate, Copy as JSON and Terminal are under the title (`actionsAt: 'top'`), for an existing environment only. With unsaved changes, Duplicate and Terminal write "Save your changes first." in the line. Copy as JSON copies the saved environment, as it already said.
- **Delete.** When the question is cancelled, Delete returns `false` and the editor stays open with what was typed.
- **Checks.** Every check returns `[fieldId, text]`:
  - name (both checks), image, apt/pip/npm (both checks), workdir, hosts (both checks), vars, setup, start;
  - From a Git repository: url and branch;
  - Import: json.
  - Every text is unchanged.
- **Fold.** Memory, Processors, Processes at the same time, Minutes without use, Start script and Variables are in the fold "More: limits, start script and variables". It is at the end of the form and opens by itself when one of them has a value or a message.
- **Variables help.** It now reads: "One per line. Every command sees them, and so does the model. A key here can be read by the model and is copied with Copy as JSON: only use a key you would give the model, ideally one with a spending limit."
- **Forms that Sleutel filled in.**
  - From a Git repository, the title is "New environment from <host/owner/project>": the host plus its port when one is given, with a trailing `.git` dropped.
  - From an import, the title is "Imported environment".
  - Both start with the note "Sleutel filled this in. Read the setup script before you create it: it runs on your server." and a "Show setup script" link. The link scrolls to the setup script and focuses it, on a computer only.
- **Redraw after Delete.** `setTab === 'auto'` is gone; Delete now calls `refreshPart('setSandbox')` once the server has stopped the sandboxes. The old condition had been dead since the foundation renamed the tab to 'computer', so the page was not drawn again after the sandboxes were removed.
- **Imports.** `refreshTab`, `setTab` and the `$` import were dropped. No new import was added.
- **Kept.**
  - Every field, help text, placeholder, default, check, toast and button.
  - Every way in: New environment, Edit, From a Git repository, Import, Duplicate, Terminal, Copy as JSON, Delete.
  - Every `#ed-<id>`. The main fields keep their order: name, image, apt, pip, npm, workdir, scope, storage, diskMb, net, registries, hosts, setup, approve, notes.

### The nested case: the environment editor over Settings › Computer
- **Esc.** The editor takes the Esc keydown itself, so the browser does not close it.
  - With no change, only the editor closes.
  - With a change, the question opens.
  - Esc on the question keeps both the editor and Settings.
  - Settings is never closed by any of these.
- **Focus.** `ui/dialog.js` gives the focus back to the opener. But Settings draws its page again when the editor closes (settings-pages.js refreshes the open page on the editor's close; `envsChanged()` → `refreshPart` on save), which replaces the Edit button. On the base, the focus ended on BODY (probe `S/ux/build/editor/work/probe-nested.js`).
  - For up to 3 s after a close, ui/editor.js watches the page. Any click or key ends this.
  - When the focus is lost in that time, it focuses the stand-in of the opener: the same box id, tag, text or aria-label, and position among those.
  - On a phone it never focuses a text field, so the keyboard stays down.
  - A form that opens right after another closed (From a Git repository → the environment form) goes back to the first one's opener.
- **Tested** in env-editor.test.js test 9. The focus ends on "Edit of ARTEX" after Esc, Discard and Save, and on "New environment" after its X. Settings stays open throughout.

## Deviations and why
1. **Headings.** "Scripts and variables" is now "Setup", because the group holds only the setup script now. The "Limits" heading is gone, because its four fields moved into the fold. I placed the fold at the end, after "In a chat"; the spec does not say where.
2. **"Keep editing".** `#cfNo` reads "Keep editing" during the Discard question and goes back to "Cancel" afterwards. The Settings discard question uses the same word, so the same thing has the same name.
3. **Esc guard on the question.** While the question is open, a keydown guard on `#confirm` clicks Keep editing on Esc. In Chromium the editor stayed open even without it (probe-esc.js), so it is defensive; the comment says so.
4. **Error line under the actions.** With `actionsAt: 'top'` the error line moves too, so "Save your changes first." appears right under the button that caused it.
5. **Follow-up focus and the `opener` option.** Both are new (see the nested case). They are needed because Settings replaces the opener when the editor closes.
6. **Password fields.** Editors that already declared `type: 'password'` now get the Show/Hide button: the passphrase editor (lock.js p1/p2) and the connector token (connectors.js).
7. **Delete order.** `onDelete` now runs before the editor closes, for every editor; the old code closed first. Effects:
   - The project editor (projects.js `deleteProject` already returned `false` on cancel) now stays open when its Delete question is cancelled.
   - The task editor's `onDelete` opens Settings at Scheduled tasks while the editor is still open, then the editor closes. The end state is the same as before.
8. **CSS.** The spec says "No CSS", but the task asked me to check the foundation's rules and correct them, so I added one block (see below).
9. **Message id.** A field message is `#ed-<id>-err`, under the field, and it goes once that field is changed.

## Tests
- **Existing tests changed: none.** Every existing test, sandbox.test.js included, is unchanged and passes. env-editor.test.js and editor.test.js did not exist on the base.
- **New: `test/ui/editor.test.js`** (7 tests; no runner needed; opens editors through the page's own module):
  - 'Enter in a one-line field saves, Ctrl+Enter saves from a text area'
  - 'an error is shown under its field, which gets the focus': covers the fold, the line for plain strings and unknown fields, a checkbox, and the message going once the field changes.
  - 'Cancel with changes asks first, and Esc on that question keeps the dialog': without a change Cancel/X/Esc close at once; the question's texts; `#cfNo` back to 'Cancel'; Discard; typed back counts as no change.
  - 'Delete waits for its question and closes only when done': false keeps the editor with the focus on Delete; an async onDelete plus a double click deletes once; no Delete without onDelete.
  - 'days, password and fold: the new kinds of field'
  - 'actions under the title, and the focus goes back to what opened the editor'
  - 'the page logged no errors'
- **New: `test/ui/env-editor.test.js`** (11 tests; needs the runner, like sandbox.test.js; skipped without SLEUTEL_RUNNER_URL).
  - I wrote tests 1–5 first against the base as characterization tests. They passed 5/5 on 8f7c795; that version is kept at `S/ux/build/editor/work/env-editor.characterization.test.js`.
  - Since then, only tests 3 and 4 gained assertions, both for the new title and note.
  - The tests:
    - 'New saves every field'
    - 'Edit shows the saved values'
    - 'From a Git repository proposes a setup script and says where it came from'
    - 'Import of Copy as JSON round-trips'
    - 'Duplicate makes “ARTEX copy”'
    - 'saving without a name puts the message under Name and focuses it': covers every field check, including a message inside the fold opening it.
    - 'Cancel at Delete “ARTEX”? keeps the editor open with the typed name': also the redraw after the stop, by holding `/api/sandbox/stop`. I confirmed it fails without the refreshPart fix.
    - 'Terminal and Duplicate with unsaved changes say Save your changes first.'
    - 'over Settings › Computer: Esc asks first, Esc on the question keeps both dialogs, and the focus goes back to Edit'
    - 'More: limits, start script and variables is folded away until one of them has a value or a message': also checks the main field order and the headings.
    - 'the page logged no errors'

## Files outside the package list
- **index.html.** One CSS block at the end of `<style>`, under a new marker `/* ==== editor ==== */` after vault-lock. I checked the foundation's `.ed-err` and `.ed-pass`; both are fine. The block:
  - `.ed-fold` with its summary and chevron: the fold had no CSS.
  - `.field .ed-days label`: `.field label` comes later in the sheet and turned the day toggles back into block labels.
  - `#edBody .pn-note a`: the colour of the "Show setup script" link.
  - `#edBody .input|textarea|select[aria-invalid='true']:focus` in red: `.input:focus` comes later and hid the red edge of the field with a message, which is the focused one.
  - `.ed-days[aria-invalid='true'] label`: the days group has no border of its own, so each day shows the red edge.

## compare.js
`node ux/compare.js ux/inventory-before.json ux/build/editor/inventory.json ux/build/foundation/renames.json`

The output below is in `S/ux/build/editor/compare.txt`. It is the same, line for line, as the output for the base's inventory (ux/build/merge-1a). Compared directly with that inventory, the result is GONE 0, MOVED 0, NEW 0 (`compare-vs-base.txt`). The inventory does not open editors, so the browser tests above cover the editor's controls.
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
  button All settings / Voice / Notifications / Prompts & commands / Tools / Modes / Scheduled tasks /
         Passwords & keys / Data controls / Storage / Undo / Save key   (each: in: settings: shell)
```

## Checks (final code, from the worktree root)
- lint: 0 errors, 5 warnings (same as base)
- arch: 10 tests, 10 pass, 0 fail
- unit: 179 tests, 179 pass, 0 fail
- api + runner (the rules' command): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo. That is api 472/3/2, as on base, plus runner spec+egress 19 pass.
- browser: 461 tests, 433 pass, 0 fail, 1 skipped, 27 todo. The base had 443/415/0/1/27; the 18 extra are the new tests.
- Not run: runner/test/unit, whose start.test.js spawns a runner, which the rules forbid.
- `grep 'setTab ===' web/app/sandbox/editor.js` finds nothing.

## Flaky tests
None. Two full browser runs and the earlier runs of the files that use the editor (sidebar, mask-plan-agents, menus, settings-doors) had no failure and no timeout.

## Screenshots
- **After:** `S/ux/build/editor/after/`, 68 PNGs at 1280x860 and 390x844, dark and light, with no page errors. Each shows one of these 17 states:
  - New: top, bottom, an error under Name, an error inside the fold.
  - Edit: actions at the top, the fold open, the bottom.
  - The Discard question.
  - "Save your changes first."
  - From a Git repository: an error in its first form, the filled-in form, after "Show setup script".
  - The import form.
  - The new field kinds, with a password error and with a days error.
  - The passphrase editor.
- **Before:** `S/ux/build/editor/before/`, 48 PNGs of the base.
- **Script:** `S/ux/build/editor/work/edshots.js`.
- I made two line-wrap edits after these screenshots and the inventory; they change no behaviour, and all checks ran again after them.

## Not finished, and notes
- runner/test/unit was not run (see Checks).
- The `days` kind has no user in the app yet. The scheduled-task editor of package 'tasks' is planned to use it.
- Limit of the focus stand-in: it finds the redrawn button by its box, text and position. If a save changes the order of the rows, the focus can land on the Edit of a neighbouring row.

## Check

Verdict: pass

### Issues

- **should** web/app/ui/editor.js:109-116 (remove) and 248-262 (followUp, standIn at 242-247). Triggered by web/app/features/tasks.js:45, which calls openTasks(), which reaches web/app/ui/settings-pages.js:304.
  Delete now waits for onDelete before the editor closes, as the spec asks. The task editor's onDelete ends with openTasks(), which calls openSettingsAt. That redraws Scheduled tasks under the editor and tries to focus a control while the editor is still modal, so the focus does not move. The redraw also removes the Edit button that opened the editor. When the editor then closes, dialog.js cannot focus #input behind the modal Settings, and the follow-up finds no stand-in if no Edit button is left. What the person sees: delete the last (or only) scheduled task from its editor, and Settings stays open with the focus on the page body. Before this change the focus went to 'New task' (probe2/probe3, base vs branch). With two tasks the neighbour's Edit gets the focus, which is fine. Keyboard and screen-reader users lose their place; one Tab brings them back. The builder's report says the end state is unchanged, but it is not in this case. The tasks package plans to route this Delete through deleteTask (question, toast, openTasks), so it will hit the same gap. The same fix would also help when the last own environment is deleted: focus goes to BODY there on both base and branch.
  Fix: In followUp, when standIn finds nothing, focus the first usable control in the address's box. Change the line to `const n = standIn(address) || firstIn(address)`. firstIn returns the first usable, enabled button, link, input, select, textarea or summary in $(a.scope), skipping text fields on a phone. I tried this in a scratch copy: the last task then ends on 'New task', two tasks still end on the neighbour's Edit, and editor.test.js passes 7/7. The diff is verify/fix-followup.diff and the probe is verify/probe3.js. Add a browser test for it, for example in editor.test.js with an onDelete that redraws the opener's list.
- **nit** index.html:808-823
  The plan gives this package no part of index.html ('index.html: none', 'No CSS'). The commit adds a 16-line block under a new /* ==== editor ==== */ marker. The reasons hold; I checked the rule order. `.field label` (line 556) overrides the foundation's `.ed-days label` (446), so without this block the days would be stacked block labels. `.input:focus` (560) hides `.field [aria-invalid='true']` (444) on the very field the error focuses. `.ed-fold` had no styles at all. For merging: the approval-sidebar worktree (uncommitted) adds its own block at exactly the same place, right after the vault-lock marker, so the two branches conflict in index.html.
  Fix: Keep the block as the editor's and resolve the merge by keeping both blocks. Or move these rules next to the foundation's .ed-* rules at index.html:443-451, so wave-1 CSS stays in one place. Tell the foundation that its .ed-days label and aria-invalid border rules are overridden by later rules.

### Checker checks

Worktree: S/gui/editor at b7513b2, made from 8f7c795. It was left untouched and is clean. My scratch work is in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/editor/verify/.

1) Spec. Every item is built as written:
- runtime form #edForm with #edSave as its submit button (editor.js:36,57)
- Enter saves through implicit submission; Ctrl/Cmd+Enter in a text area saves (line 53, with an isComposing guard)
- [fieldId, text] errors: the message goes under the field, which gets aria-invalid, aria-describedby and the focus, and the fold around it opens. A plain string still goes to the role=alert line.
- onDelete is awaited and returning false keeps the editor open
- Cancel, X and Esc with changes ask 'Discard your changes?' / 'What you typed in this dialog is lost.' / 'Discard'. Esc on that question keeps the editor, and the guard against grouped close requests is removed in a finally block.
- actionsAt 'top'; field types days, password and fold
- sandbox/editor.js:
  - Duplicate, Copy as JSON and Terminal sit under the title (edit only). Terminal and Duplicate say 'Save your changes first.'
  - onDelete returns false when its question is cancelled
  - every check returns [fieldId, text], including those of the Git and import forms
  - the fold 'More: limits, start script and variables' holds the six fields, closed for a new environment and open when one of them has a value
  - Git and import titles and the 'Sleutel filled this in…' note with 'Show setup script' are there only for presets
  - the new Variables help text is in place
  - refreshPart('setSandbox') is at line 87; no `setTab ===` is left
  - the main field order and every #ed-<id> are kept
Deviations, all with a sound reason:
- The heading 'Scripts and variables' became 'Setup' and the 'Limits' heading went, because their fields moved into the fold.
- The question's No button says 'Keep editing' (restored afterwards).
- The lock passphrase and the connector token gained Show/Hide through the new password type.
- The Git title keeps a port, e.g. gitlab.example.com:8443/group/sub/proj.
- The CSS block in index.html: see the nit.

2) Nothing lost:
- inventory.js + compare.js against inventory-before.json with foundation/renames.json: GONE 0, MOVED 25, NEW 14. This matches the builder's run; against merge-1a it is 0/0/0.
- My own catalogue (catalogue.js) of every editor field on base vs branch compared labels, placeholders, help, options, values, min/max/step and order. The only differences are the planned ones listed above.
- The 5 characterization tests of env-editor.test.js pass on the base.

3) Correctness, with my own Playwright probes on base vs branch (probe.js, probe2.js, probe3.js):
- Esc over Settings › Computer asks first. Esc on the question keeps both dialogs (the base closed the editor and lost the edit). The focus goes back to Edit ARTEX. A second Esc closes Settings.
- Enter in an empty Name puts the message under Name and keeps the focus there. Enter in Name saves and focuses Edit ARTEX.
- Deleting an environment from its editor focuses the neighbour's Edit (base: BODY). Cancel at its question keeps the typed name.
- The Git chain followed by Cancel returns the focus to 'From a Git repository'.
- Terminal puts the focus in the panel input. Labels: Enter saves.
- On the phone (390x844), X then Discard returns the focus to Edit ARTEX.
- Enter on a checkbox submits, as standard; Enter on a select does not.
- Every onSave caller is synchronous. No backdrop or other path closes the editor past the question.
- No console errors.
- Screenshots: I reviewed the builder's 68 after-shots and 48 before-shots at 1280x860 and 390x844, light and dark: actions at the top, field errors with red edges, the fold, the days, the password Show button, the Git title wrapping on the phone. All look right.
- Only problem found: the focus after deleting the last task (the should).

4) Rules:
- Own files plus index.html (the nit).
- arch 10/10; KNOWN_UPWARD unchanged; no new modules or preload lines.
- No real keys in the tests (only 'zq-fake-token'). Comments follow the house style.

5) Runs:
- lint: 0 errors, 5 warnings, the same as the base
- arch: 10 pass
- unit: 179/179
- api plus the runner's spec/egress files: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo (the api part is the base's 472)
- the package's browser files, with the runner: 18/18 (editor 7, env-editor 11)
- the whole browser set once: 461 tests, 433 pass, 0 fail, 1 skipped (SLEUTEL_SLOW), 27 todo. The base had 443 tests and 415 passes; the 18 new tests account for the difference.
- No timeouts and no flaky tests.
- Not run: runner/test/unit, because it spawns a runner; this package touches no runner code.

Merge note: the index.html block conflicts with approval-sidebar's block at the same spot.

## Fix round

Commits: e8faf0ae2a21be2047e11e377e2967f8bc9e55bb

### Fixed

- should: web/app/ui/editor.js followUp: after Delete took the last row of a list under the editor (the last scheduled task, the last environment), the focus was lost on BODY. Now it goes to the first control of the opener's box (firstIn), as in the checker's diff. Proved by the new test 'Delete that took the last row of the list under the editor: the focus goes to the first control of that list' in test/ui/editor.test.js. It fails without the fix (actual 'nothing', expected 'New plant') and passes with it. probe3 on the real Scheduled tasks page now ends on 'New task' (was BODY).

### Rejected

- nit: the CSS block in index.html under /* ==== editor ==== */ stays where it is. This package's task told me to add missing or wrong rules 'in one block at the end of the style element under a marker /* ==== <your package id> ==== */'. Moving them into the foundation's .ed-* rules at index.html:443-451 would edit another package's CSS, which GUI-RULES forbids. I confirmed the block's reasons. For the merge: keep both blocks, each under its own marker. For the foundation: its .ed-days label (446) and .field [aria-invalid='true'] (444) rules are overridden by the later .field label (556) and .input:focus / .field textarea:focus / .field select:focus (560).

### Checks

```

lint 0 errors, 5 warnings (same as base); arch 10 tests, 10 pass; unit 179 tests, 179 pass, 0 fail; api+runner spec/egress 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo; whole browser set (once, at the end) 462 tests, 434 pass, 0 fail, 1 skipped, 27 todo, exit 0. Single runs: editor.test.js 8/8, env-editor.test.js (runner) 11/11. compare.js against ux/inventory-before.json with renames.json: GONE 0, MOVED 25, NEW 14 (identical to round 1). Against the base inventory (ux/build/merge-1a): GONE 0, MOVED 0, NEW 0. No flaky tests.

```

### Fixer report

# Package "editor": fix round

Commit **e8faf0a** ("Editors: when Delete took the last row of a list, the focus goes to the start of that list") on branch `gui-editor`, on top of b7513b2. The worktree is `S/gui/editor` (S = `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad`), and its working tree is clean. The commit changes only `web/app/ui/editor.js` and `test/ui/editor.test.js`.

## What was built
Round 1 built everything the spec asks for (report of b7513b2). This round changes one thing only: where the focus goes after an editor closes, when the button that opened it is gone and its list has no stand-in left.

## Fixed

### 1. (should) The focus was lost when Delete took the last row of a list
**Confirmed.** On b7513b2, `S/ux/build/editor/verify/probe3.js` gave:
- two tasks: the focus ends on the Edit of the other task;
- one task: the focus ends on BODY.

My trace `S/ux/build/editor/fix/timeline.js` shows why:
1. The task editor's `onDelete` calls `openTasks()`, and that call focuses "New task" (91 ms).
2. Settings then draws the page again for the editor's close (settings-pages.js:78). That removes "New task" (100 ms), so the focus falls to BODY.
3. The follow-up in ui/editor.js only looked for a stand-in "Edit". With the last task gone there is none, so nothing got the focus.

**Fix (`web/app/ui/editor.js`).** This is the checker's diff, with the selector a way into Settings uses for a part's first control, plus `summary`:
- New `firstIn(address)`: the first control in the opener's box that is usable and enabled (`button, a[href], input, select, textarea, summary`, or `tabindex` ≥ 0). On a phone it skips text fields, so the keyboard stays down.
- `followUp` now uses `standIn(address) || firstIn(address)`.
- The comment above it now names this second choice.

**Proof:**
- **New test** in `test/ui/editor.test.js`: 'Delete that took the last row of the list under the editor: the focus goes to the first control of that list'.
  - It builds a list in a modal dialog of its own, like Settings: Delete draws it again while the editor is open, and it is drawn again after the editor closes.
  - Deleting one of two plants: the focus ends on 'Edit of Fern'. Deleting the last one: it ends on 'New plant'. The list's dialog stays open throughout.
  - Without the fix it fails ("actual: 'nothing', expected: 'New plant'"); with the fix it passes.
- **probe3** on the real Settings › Scheduled tasks page:
  - two tasks: the other task's Edit;
  - one task: "New task" (it was BODY);
  - one Tab after that: "Done", as on the base.
- **`S/ux/build/editor/fix/probe-last-env.js`**: deleting the last environment over Settings › Computer now ends on "Use the computer in chats". That is the first control of #setSandbox, and the same one `openSettingsAt('setSandbox')` focuses. It was BODY on both base and branch.

## Rejected

### 2. (nit) The CSS block in index.html stays as it is
This package's task said to check the foundation's rules for my classes, and to add or correct missing or wrong ones "in one block at the end of the style element under a marker /* ==== editor ==== */". The plan's "index.html: none" was written before that instruction. Moving the rules next to the foundation's `.ed-*` rules (index.html:443-451) would edit the foundation's CSS, which GUI-RULES forbids.

I checked the block's three reasons, and all hold:
- `.field label` (line 556) overrides `.ed-days label` (446).
- `.input:focus, .field textarea:focus, .field select:focus` (560) hide `.field [aria-invalid='true']` (444) on the focused field, which is the one with the message.
- `.ed-fold` had no rule at all.

**For the merge:** approval-sidebar adds its block at the same spot, after the vault-lock marker, so index.html will conflict. Resolve it by keeping both blocks, one after the other, each under its own marker.

**For the foundation:** its `.ed-days label` and `aria-invalid` border rules lose to those later rules. If it moves them below lines 556 and 560, or makes them more specific, the two matching corrections in the editor block can go.

## Tests changed
- `test/ui/editor.test.js`: one new test (above), and `sleep` is now imported from `./lib`. No existing test was changed.
- `test/ui/env-editor.test.js` and every other test file are unchanged.

## Files outside the package list
None in this round. The index.html block from round 1 stays (see issue 2).

## compare.js
`node ux/compare.js ux/inventory-before.json ux/build/editor/inventory.json ux/build/foundation/renames.json`, saved in `S/ux/build/editor/compare.txt`. The result is the same, line for line, as in round 1:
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
  input:checkbox Use the computer in chats   settings: tab-auto  ->  settings: tab-computer
  select Ask before a command runs   settings: tab-auto  ->  settings: tab-computer
  button Terminal / Turn internet off / Use / Edit / New environment / From a Git repository / Import / Activity log / Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security
  button Export chats / Import chats / Delete all chats, input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (14)
  a Add a service, a On this computer   (in: settings: tab-models)
  button All settings / Voice / Notifications / Prompts & commands / Tools / Modes / Scheduled tasks / Passwords & keys / Data controls / Storage / Undo / Save key   (in: settings: shell)
```
Against the base's inventory (`ux/build/merge-1a`), in `compare-vs-base.txt`: GONE 0, MOVED 0, NEW 0.

## Checks (final code, from the worktree root)
- lint: 0 errors, 5 warnings (same as the base)
- arch: 10 tests, 10 pass, 0 fail
- unit: 179 tests, 179 pass, 0 fail
- api + runner spec/egress: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo
- browser, the whole set once at the end: 462 tests, 434 pass, 0 fail, 1 skipped, 27 todo (exit 0). That is round 1's 461/433 plus the new test.
- Single files while working: `editor.test.js` 8/8; `env-editor.test.js` with the runner 11/11.
- Logs: `S/ux/build/editor/fix/api.txt` and `S/ux/build/editor/fix/browser-full.txt`.

## Flaky tests
None. There was no failure and no timeout in the full run or in the single-file runs. The only "not ok" lines are the 27 known todo tests.

## Not finished, and notes
- **Where the focus lands.** When no stand-in is left, the focus goes to the first control of the box, the same one a way into that Settings page focuses. On Settings › Computer that is "Use the computer in chats" at the top of the page, not "New environment" near the deleted row.
- **Limit.** The first control gets the focus as soon as the box has one. A list drawn in several steps, with other controls drawn before the rows, would keep the focus on that first control when the Edit buttons arrive. No current list is drawn that way:
  - Scheduled tasks shows only "Loading…" first;
  - the environment list is drawn in one go, and the server part of the Computer page comes after it.
- **Not run:** runner/test/unit, because its start.test.js starts a runner, which the rules forbid (same as round 1).
- **No new screenshots:** this round changes where the focus goes, not the layout or the styles.
- **Scratch files** are in `S/ux/build/editor/fix/`: timeline.js, probe-last-env.js, commit-msg.txt and the logs above.
