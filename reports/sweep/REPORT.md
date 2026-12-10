# sweep

## Build

Commits: a53ac48 Sweep: loose ends of the chat, the sidebar and Stop of a discussion (on gui-sweep, parent bae6b0b = base-4)

## Sweep (wave 4): report

The branch is **gui-sweep**, with one commit, **a53ac48**, on base-4 (bae6b0b). Worktree: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/sweep`. The build files are in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sweep/` (inventory.json, compare.txt, renames.json, browser-full.log, shots/, shots-base/, shots-sweep.js, scratch/).

### What was built

**1. labels-dialog-stale** (ui/search.js)
- Save finds the chat again by its id, so labels go to the copy that news from the server put in the list.
- If the chat was deleted on another device meanwhile, a toast says 'This chat was deleted meanwhile' and the chat is not brought back.

**2. fence-lang-crash**
- ui/block-names.js looks EXT and docKinds up as own properties only.
- files/save.js builds KINDS and KIND_OF with `Object.create(null)`.
- ui/thread.js draws each message inside a try/catch. A message that throws is logged ('A message could not be drawn') and shown as plain text (`.msg.is-raw`). It keeps `_steps`/`_prose`, so chat/send.js can still write into it.

**3. window-drop-blocks-text** (ui/events.js)
- The window's dragover and drop handlers call preventDefault only when the drag carries Files, so dragged text goes into the box or field it is dropped on.

**4. Keyboard reach**
- ui/theme.js setSide sets `#side.inert` while the sidebar is closed. If the focus was inside the sidebar, it moves to #openSide.
- The foot button is called 'Settings, <name>' (aria-label), and #userState is its description.
- The name and state lines are blocks that end in an ellipsis; the `<br>` between them is gone.

**5. access-phone-2** (ui/steps.js)
- The summary line holds only the words and the clock. A live discussion is wrapped in `div.steps-wrap`, with the one Stop of the reply after the details, drawn over the right end of the line.
- On a coarse pointer, Stop is 40px high.
- updateSteps diffs inside the wrapper and moves the one Stop back, or removes it once it is no longer wanted.
- send.js needs no change.

**6. look-left**
- One localSize: storage-page.js exports LOCAL_MAX, sizeOf and localSize, and glance.js uses them.
- The closed phone sidebar casts no shadow.
- A guard test checks 4.5:1 for every light sidebar text.
- The sidebar labels tests use a toast helper.

**7. harness**
- lib.js: SLEUTEL_NO_CDN=1, `locale: 'en-US'`, and exports post, freePort and ROOT.
- The mock server answers 'answer: <json>' with that JSON.
- testhook.js defines `__sl.chats` and `__sl.shares` as getters with Object.defineProperties, so they stay live after unlocking.

**Wave-3 findings**
- Edit boxes: several open boxes all stay through a redraw, and `questionKey(c, i)` is exported for versions.js.
- Copy buttons named by aria-label say 'Copied' while the check shows. A WeakMap keeps their first name, so two quick clicks still restore it.
- `#greetText{min-width:0;overflow-wrap:anywhere}`.
- `#replyNews{top:0;left:0}`.

### Lines for the merge

**web/app/ui/versions.js** (keep-place's file)
- Change the import to `import { questionKey, renderThread } from './thread.js';`
- After the comment about keeping the box, add `wrap.question = questionKey(chat, i);`
- Replace `const close = () => { wrap.remove(); renderThread(); };` with `const close = () => { wrap.question = null; renderThread(); };`. Keep any focus step that keep-place adds after renderThread().
- In go(), change the check to `if (!c || !c.messages[i] || questionKey(c, i) !== wrap.question) return;`
- With these lines, the sweep.test.js todos 'Cancel in one of two open edit boxes…' and 'an edit box goes when an earlier question shows another version' pass (scratch copy: 22/22 with canvas).

**test/ui/canvas.test.js** (the full patch is `ux/build/merge-3/review/access-look/verify/test5.diff`)
- :179 becomes `page.locator('#canvas .cv-head [data-key="copy"]')`.
- :184's waitForFunction uses `'#canvas [data-key="copy"] svg'`.
- Add asserts that aria-label is 'Copied', then 'Copy', and the Copy reply part of the patch.
- On gui-sweep, 'Copy in the canvas shows a check mark' fails until these lines go in. In the scratch copy it passes. I could not mark it todo because the file is not mine.

**index.html**
- The rules `.steps-head .step-stop{…}` (index.html:878) and `@media (pointer:coarse){.steps-head .step-stop{…}}` (:881), under the multi-agent marker, match nothing any more and can go.

**Stale comments**
- web/app/ui/step-lines.js:120 and web/app/ui/shortcuts.js:60 still say Stop is 'in the line'. It is now beside it.
- I left them alone because other fix rounds may touch shortcuts.js.

### Todo tests and why
- sweep.test.js 'Cancel in one of two open edit boxes leaves the other one where it is': needs the versions.js lines (close() keeps the box in its place until the thread is drawn anew).
- sweep.test.js 'an edit box goes when an earlier question shows another version': needs the versions.js lines (the box keeps the questionKey of its question).
- look.test.js 'in the light theme the labels of the selected chat reach 4.5:1 on its fill': not this package. `.chat-tags` is --muted #66625a, which gives 4.34:1 on --sel #dcdad3 (look, wave 2b).

### Defects noticed outside the package
- Light theme: the labels of the selected chat (`.chat-tags`) reach 4.34:1 on --sel, below 4.5:1 (look). There is a todo test for it.
- The comments in step-lines.js:120 and shortcuts.js:60 are stale (see above).

### Checks

| Check | Result | Baseline |
|---|---|---|
| lint | 0 errors, 4 warnings | 0 errors, 4 warnings |
| arch | 10 pass | 10 |
| unit | 268 pass | 267 |
| api+runner | 504 tests: 499 pass, 0 fail, 3 skipped, 2 todo | same |
| browser full set (concurrency 2) | 943 tests: 937 pass, 2 fail, 1 skipped, 3 todo | 923: 920 pass, 1 fail, 1 skipped, 1 todo |

The two browser fails:
- **canvas Copy test**: expected; it needs the Lines for the merge above.
- **security.test.js notification-while-locked**: flaky under load, as on base. security.test.js alone gives 18 pass.

Scratch copy with the Lines for the merge:
- sweep + canvas: 22 pass, 0 fail, 0 todo
- thread-redraw + chat: 19 pass
- sidebar: 83 pass

Before the cures, the new tests fail on base: sweep.test.js 8 of 9 real tests, the new keyboard, look and sidebar tests, and the unit test (9 pass, 1 fail).

### Inventory and compare
- GONE 0, MOVED 54, NEW 129, and the counts per screen are identical to base-4 (ux/build/base-4/compare.txt).
- The foot button was GONE under its old name ('T test-@example.comAnthropic included'), because it is now called 'Settings, test-@example.com' as the spec asks. That rename is in ux/build/sweep/renames.json; the merge-3 copy is kept as renames-merge-3.json.

### Screenshots
- The standard set is in `ux/build/sweep/shots/` (ux/shots.js) and looks the same as ux/before.
- The sweep set, from `ux/build/sweep/shots-sweep.js`, covers desk 1280x860 and phone 390x844 (touch), light and dark:
  - 41-discussion-stop: Stop at the right end of the line, the same place as before
  - 42-odd-fences: constructor, __proto__ and toString blocks are drawn and named, and so is the title
  - 43-side-long-name: the name ends in … and the gear stays in sight
  - 44-side-closed (phone): no shadow, no stray name
- The same script on a copy of base-4 is in `ux/build/sweep/shots-base/`. There, the thread stops drawing at the odd fences (page error 'reading label'), the long name runs over the gear on a computer, and on a phone it sticks out of the closed sidebar.
- Every screenshot was looked at with Read.

### Files
- **Package**: web/app/ui/search.js, ui/block-names.js, ui/thread.js, ui/events.js, ui/theme.js, ui/steps.js, files/save.js, features/storage-page.js, features/glance.js, testhook.js; index.html (sweep marker and the #openSettings markup); test/ui/sweep.test.js (new), sidebar.test.js, keyboard.test.js, look.test.js, lib.js; test/mock/server.js; test/unit/block-names.test.js.
- **Outside the package**: test/ui/agents-live.test.js (Stop selectors and three titles).
- **Not touched**: vault-use's files, main.js, versions.js and canvas.test.js. No upward import was added and KNOWN_UPWARD did not grow.

## Check

Verdict: "pass"

- **should** web/app/ui/steps.js:197 (stepsEl: wrap.appendChild(stopEl(ui))) and :215 (updateSteps: old.appendChild(stop))
  Stop of a discussion now comes after the whole <details> in the DOM. While a discussion runs, its steps are open (the default), so Tab from the line above the steps first goes through every agent row that has a body, and only then reaches Stop. A screen reader also meets Stop after all the steps, yet Stop is drawn at the top right of that line. On base-4, Stop came right after the line. Probe ux/build/sweep/verify/probes/stop-order.js, on desk and phone with the box open and one agent answered: line → 'Analyst' row → Stop. In round 2 there are three or more rows in between. The new sweep.test.js test folds the box before it presses Tab, so it does not see this. For the person: a keyboard or screen-reader user has to go through the whole discussion to reach the Stop they can see next to the line.
  
  Fix: Put Stop first in the wrapper instead of last: wrap.prepend(stopEl(ui)) in stepsEl, and old.prepend(stop) in updateSteps. The :scope > .step-stop lookups and the CSS (.steps-wrap > .step-stop, .steps-wrap:has(> .step-stop)) work in either order. Stop is then one key away from the line, whether the box is open or folded. In sweep.test.js, check the order with the box open as well (Shift+Tab from the line, or Tab from the element before Stop).
- **should** web/app/ui/events.js:127-129 (wireDrop: const files = e => { if (types.includes('Files')) e.preventDefault(); })
  The window now leaves every drag that carries no files to the browser, also outside any field. The old blanket preventDefault also kept the browser from taking over a dropped link. When a page does not accept a drag that carries a URL (text/uri-list), Blink's navigate-on-drop loads that URL in the tab. Drags that start inside Sleutel itself are exempt. For the person: a link dragged from another tab, the bookmarks bar or another app and dropped a little beside the message box, on the thread or on the sidebar, would take the Sleutel tab away to that link, and a reply in progress goes with it. I could not reproduce this here: Playwright's Chromium does not navigate on a CDP drop, headless or headful, with or without --blink-settings=navigateOnDragDrop=true (probes drop-link.js, drop-nav-min.js, drop-nav-headful.js under verify/probes). So this rests on how Chrome and Firefox treat an unhandled link drop. Text dropped into the box works as the spec asks, and files still attach.
  
  Fix: Hand the drop to the browser only where a field takes it: const field = e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]:not([contenteditable=false])'); if (e.dataTransfer?.types?.includes('Files') || !field) e.preventDefault(); on both dragover and drop. Add a test: a text/uri-list drop on #thread is defaultPrevented, and text on #input still goes in.
- **nit** index.html:1224 (.steps-wrap > .step-stop{position:absolute;top:1px;height:39px}), coarse rule :1227
  On a phone, the line of a live discussion wraps to two rows (61px high in the stop-order probe). Stop now sits on the first row, while the dot and chevron stay centred on the line. On base-4 Stop was centred in the line (see shots/phone-light-41 against shots-base/phone-light-41). The builder named this deviation. It is small, but the spec says 'the same place on a computer and a phone'.
  
  Fix: Either align the whole discussion head to its first row (.steps-head.is-discussion{align-items:flex-start} and the same for the dot and chevron, under the sweep marker), or accept it and keep the note in the report.
- **nit** test/ui/canvas.test.js:176-189 ('Copy in the canvas shows a check mark')
  This test fails on gui-sweep. It passed on base-4, and the acceptance says nothing that passed at the base may fail. The cause: Copy is now called Copied while the check mark shows, and the test finds Copy by [aria-label="Copy"]. The spec deliberately puts this change under Lines for the merge, and the builder said so. I checked it in a scratch copy with access-look verify/test5.diff and the versions.js lines: sweep, canvas and thread-redraw give 27 pass with the two sweep todos made real, and thread with chat gives 20 pass.
  
  Fix: Apply test5.diff to canvas.test.js in the same merge commit as this branch (it applies with offset -34), together with the four versions.js lines, and remove the two todo marks in sweep.test.js then.
- **nit** ux/build/sweep/renames.json (last entry)
  Without the added rename 'button T test-@example.comAnthropic included' → 'button Settings, test-@example.com', compare.js shows GONE 1: the foot button. The acceptance says 'nothing GONE' and names no rename. The spec's aria-label 'Settings, <name>' forces this one, and it is the same button.
  
  Fix: Keep the rename, and carry it into the merge's renames file so that later compares do not report the button as GONE.

### Checks

Worktree gui/sweep at a53ac48 (parent bae6b0b = base-4), working tree clean; the commit message ends with the two attribution lines.

1. Spec. Each part checked against the code. (1) editLabels finds the chat by id at Save and toasts 'This chat was deleted meanwhile'; the sidebar.test.js todo is now a real test, plus one new test. (2) EXT and docKinds are looked up with Object.hasOwn; KINDS and KIND_OF are Object.create(null); renderThread catches per message and shows .msg.is-raw with _steps and _prose. Other lookups keyed by a fence language (canvas codeKind, hljs.getLanguage inside a try, visuals) are safe. (3) Drops: see the issue. (4) setSide sets #side.inert and gives the focus to #openSide; aria-label is 'Settings, <name>' or 'Settings'; aria-describedby is #userState; .user-name and .user-state are blocks with an ellipsis; the <br> is gone. Ctrl+K and rename-from-title open the sidebar before they focus in it. (5) The summary holds the words and the clock, with aria-label set to the words; Stop sits in div.steps-wrap; updateSteps diffs inside the wrapper; Stop is 40px on a coarse pointer. Focus order: see the issue. (6) One localSize (exported from storage-page.js); no shadow on the closed phone sidebar; no accent-coloured text is left in the light sidebar (checked every color:var(--accent) rule); the toast helper consumes toasts in order. (7) lib.js: en-US, post, freePort, SLEUTEL_NO_CDN. Mock: 'answer: <json>'. testhook: getters through defineProperties; no test assigns __sl.chats or __sl.shares. Wave-3 findings: questionKey, several edit boxes kept, Copied through a WeakMap, #greetText, #replyNews top and left.

2. Nothing lost. inventory.js and compare.js against inventory-before.json with ux/build/sweep/renames.json: GONE 0, MOVED 54, NEW 129, identical to ux/build/base-4/compare.txt. With merge-3/renames.json alone: GONE 1, the renamed foot button.

3. Correctness: see the issues. Labels, raw messages, edit boxes, inert sidebar focus (phone Settings, chat link, Esc), Copy timers and paintUser callers were checked and found sound.

4. Rules. Only package files changed, plus agents-live.test.js (selectors and three titles, assertions kept) and index.html (the #openSettings markup and the sweep marker, which the builder added because base-4 had none). CSS is only under the sweep marker. No new module, so no preload line is needed. Arch is green.

5. Runs:
- lint: 0 errors, 4 warnings.
- arch: 10 pass.
- unit: 268 pass.
- api and runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo.
- Changed browser files (sweep, keyboard, look, sidebar, agents-live) at concurrency 2: 152 tests, 149 pass, 0 fail, 3 todo.
- Whole browser set at concurrency 2: 943 tests, 937 pass, 2 fail, 1 skipped, 3 todo. The fails are canvas.test.js 'Copy in the canvas shows a check mark' (expected until the Lines for the merge) and tools-page.test.js 'a picture keeps its height once drawn' ('Frame was detached'). The tools-page failure is flaky under load: tools-page.test.js alone gives 23 of 23. security.test.js 'notification while locked' passed this time.
- Scratch copy with the versions.js lines and canvas test5.diff (ux/build/sweep/verify/scratch): sweep, canvas and thread-redraw give 27 of 27 with the todos made real; thread and chat give 20 of 20.

Probes, logs and screenshots are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sweep/verify/.

## Fix round

Commits: e9fd840 Sweep fix round: Stop of a discussion next to its line for Tab, and no dropped link takes Sleutel away

Rejected: ["nit: canvas.test.js 'Copy in the canvas shows a check mark' fails on gui-sweep. Not fixed on the branch, because the spec puts this change under Lines for the merge. test5.diff still applies (offset -34) and goes in at the merge together with the versions.js lines.","nit: renames.json rename of the foot button. Nothing to change. Confirmed: without it compare.js shows GONE 1 (the same button under its new name), so it is kept and must be carried into the merge's renames file."]

## Sweep fix round

I fixed both shoulds and one nit. The other two nits need nothing on the branch: both are for the merge. New commit **e9fd840** on gui-sweep (after a53ac48, base bae6b0b). Worktree: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/sweep`.

### What I fixed

**1. Stop came after every agent row for Tab and a screen reader (should).** Confirmed on the old code: Shift+Tab from the open line went to the question's 'Save as prompt', not to Stop.
- `web/app/ui/steps.js`: `stepsEl` now puts Stop first in `div.steps-wrap` (`wrap.prepend(stopEl(ui))`).
- `updateSteps` puts it back first (`old.prepend(stop)`).
- `boxOf` finds the box with `:scope > details.steps`. `firstElementChild` would now be Stop.
- The CSS (absolute position, `:has(> .step-stop)`) works in either order.
- Result: Stop is one key from the line (Shift+Tab), with the steps open or folded, and a screen reader meets it just before the line.
- Test: sweep.test.js 'the line above a live discussion is named by its words alone, Enter on it only folds the steps, and Stop is next to it for Tab, open or folded'.
  - It was 'Tab goes on to Stop'. Now the Analyst answers and the other two are held, so an agent row can be opened.
  - With the box open, it checks: Shift+Tab from the line goes to Stop, Tab goes back to the line, the next Tab goes to the Analyst's row.
  - After Enter folds the box, Shift+Tab goes to Stop, and Enter there stops the discussion.
  - The words now read 'Critic and Pragmatist are still answering…'.

**2. A dropped link could take the tab away (should).** The checker could not show the navigation in headless Chromium, and neither could I. But Blink's PerformDrag only navigates when dragover and drop were not prevented and no edit took the drop, so the cure is clear.
- `web/app/ui/events.js` wireDrop: the window's dragover and drop now call preventDefault unless the drag carries no files and the target takes text (`takesText(t)`).
- `takesText(t)` is true for editable content, a textarea, or an input of type text, search, url, email, tel or password that is not disabled or read-only.
- Dropped files still attach through #composer.
- New test: sweep.test.js 'a link dragged onto a reply or the list of chats does nothing, so Sleutel stays, and text goes into any field'.
  - A real CDP drag of text/uri-list onto a reply and onto a chat in the list: dragover and drop are both defaultPrevented, the URL and the reply stay.
  - Text dragged onto #search goes in and is not prevented.
  - It failed on the old code (dragover not prevented, no drop event).
- The existing drop test now uses the shared helpers `dragOnto`, `watchDrops` and `drops`. It checks the same things.

**3. Stop on the first row, dot and arrow between the rows on a phone (nit).**
- Under the sweep marker, while Stop stands there: `.steps-head{align-items:flex-start}`, the live dot `margin-top:7px` and the arrow `margin-top:3.5px`, which centres them on the 21px first row.
- A one-row line looks as before.
- Test: an added check in sweep.test.js 'on a touch screen Stop beside the line of a discussion is a 40px target inside that line, and a tap on it stops the discussion'. The line must take two rows, and the centres of Stop, the dot and the arrow must be within 2px of the first row of words. Before the cure it failed: '184,194,194 … at 183'.
- Screenshots `ux/build/sweep/shots/*-41-discussion-stop.png` were made again with shots-sweep.js and looked at. On a phone the dot, the first row of words, the arrow and Stop are now in one row.

### What I left, and why

**4. canvas.test.js 'Copy in the canvas shows a check mark' fails on gui-sweep (nit).**
- The spec puts this change under Lines for the merge, so the branch keeps it that way.
- `git apply --check` of `ux/build/merge-3/review/access-look/verify/test5.diff` passes on the branch (hunk at offset -34).
- At the merge, apply it together with the four versions.js lines from the first report, then remove the two todo marks in sweep.test.js.

**5. The foot-button rename in renames.json (nit).**
- I kept it. With only the merge-3 renames, compare.js gives GONE 1, 'button T test-@example.comAnthropic included', which is the same button under its new name 'Settings, test-@example.com'.
- The merge must carry it into its renames file.

### Lines for the merge
These are unchanged from the first report:
- web/app/ui/versions.js: the four lines (questionKey import, `wrap.question`, close(), the go() check).
- canvas.test.js: test5.diff.
- index.html: the multi-agent rules `.steps-head .step-stop{…}` (:878) and their coarse media rule (:881) match nothing any more and can go.

Also for the merge:
- Add the foot-button rename to the merge's renames file.
- The probe `ux/build/sweep/verify/probes/stop-order.js` presses Tab forward from the line. Since Stop now comes before the line, the probe no longer reaches Stop. That is expected.

### Tests changed
All in test/ui/sweep.test.js:
- The Stop test is renamed and widened, as described in issue 1.
- The touch Stop test has the new alignment check.
- One new drop test.
- The existing drop test now uses the shared helpers.

### Files
- Package: `web/app/ui/steps.js`, `web/app/ui/events.js`, `index.html` (sweep marker only), `test/ui/sweep.test.js`.
- Nothing outside the package.

### Checks
| Check | Result |
|---|---|
| lint | 0 errors, 4 warnings |
| arch | 10 pass |
| unit | 268 pass |
| api + runner | 504 tests: 499 pass, 0 fail, 3 skipped, 2 todo |
| browser set, concurrency 2 (log `ux/build/sweep/browser-full-fix.log`) | 944 tests: 937 pass, 3 fail, 1 skipped, 3 todo |
| sweep.test.js alone, final | 12 tests: 10 pass, 2 todo |
| agents-live.test.js | 21/21 |

The three browser fails:
- canvas Copy: expected, it waits for the Lines for the merge.
- env-editor.test.js 'after the settings came back from the server, Save, Copy as JSON and Delete reach the environment': timed out; alone it gives 16/16.
- notify.test.js 'a chat named in the address of a locked Sleutel opens once it is unlocked': timed out; alone it gives 10/10.

The three todos are the two sweep edit-box todos (they need the versions.js lines) and look.test.js '.chat-tags 4.34:1' (look's, not this package).

**Flaky under load:** the env-editor and notify tests above.

### Inventory and compare
Run again into `ux/build/sweep/inventory.json` and `ux/build/sweep/compare.txt`, with `ux/build/sweep/renames.json` as the third argument:
- GONE: in no screen any more (0)
- MOVED or also elsewhere (54)
- NEW (129)

These headings and counts are identical to base-4's compare.

### Not finished
Nothing in this package. Still outside it:
- `.chat-tags` contrast in the light theme (look).
- Stale 'in the line' comments at step-lines.js:120 and shortcuts.js:60.

### Checks

lint 0 errors, 4 warnings; arch 10 pass; unit 268 pass; api+runner 504 tests: 499 pass, 0 fail, 3 skipped, 2 todo; browser set at concurrency 2: 944 tests, 937 pass, 3 fail, 1 skipped, 3 todo. The 3 fails: canvas Copy (expected, Lines for the merge); env-editor.test.js and notify.test.js timeouts, which pass alone (16/16 and 10/10), so flaky under load. sweep.test.js alone: 12 tests, 10 pass, 2 todo. agents-live.test.js 21/21. compare.js: GONE 0, MOVED 54, NEW 129, same counts as base-4.
