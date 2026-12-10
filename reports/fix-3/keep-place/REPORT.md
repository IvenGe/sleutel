# fix-3 keep-place

## Fix

Commits: ae6a412 Canvas: the keyboard can leave code, a change keeps later versions, 244956c Save tokens can be switched off while no local model can answer, 3c04b5b The keyboard keeps its place in the work plan, the edit box and Compare

All seven findings are fixed on branch fix-3-keep-place in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-3-keep-place, in three commits on bae6b0b. Nothing was pushed or merged.

Each finding got a test first, and every one of those tests failed on the unchanged code.

Changed files, all owned by this group:
- web/app/features/canvas.js
- web/app/ui/versions.js
- web/app/features/compare.js
- web/app/features/plan.js
- web/app/features/save-tokens.js
- test/ui/canvas.test.js
- test/ui/thread-redraw.test.js
- test/ui/modes-page.test.js
- test/ui/menus.test.js

One existing expectation changed: in test/ui/menus.test.js, the Save tokens pill menu now also shows the 'Save tokens · On, but waiting for a local model (on)' line. The old expectation pinned the menu without a switch, which was the bug.

Lines for the merge: none. No finding needed a change in a wave-4 file or in shared test files. Two things to know at the merge:
1. Sweep changes close() in web/app/ui/versions.js (wrap.question = null instead of wrap.remove()). The new focus step after renderThread() in close() must stay: Esc and Cancel focus that question's Edit message button, and Send focuses #input except on a phone.
2. The panel buttons in plan.js now carry data-key, the house way of finding a control again after a redraw. This also lets the editor.js stand-in find 'Edit steps' without any change to editor.js.

Logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/keep-place-logs (base-*.log, red-*.log, green-*.log, canvas-1..3.log). A screenshot script was written but not run: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/fix-3-keep-place/shots.js.

Not added: a phone test that Send in the edit box does not focus the message box on a phone. That branch is a single isSmall() check, the same one plan.js and compare.js use.

### Checks

Baseline at bae6b0b (scratch copy keep-place-base): canvas + thread-redraw + modes-page + menus 60 tests, 60 pass; neighbours (chat, mask-plan-agents, menu-open, settings-doors, sidebar, thread, topbar, replies, keyboard, services) 338 tests, 337 pass, 0 fail, 1 todo. Red run, new tests on unchanged code: canvas + thread-redraw 20 tests, 14 pass, 6 fail; modes-page + menus 47 tests, 43 pass, 4 fail (every new or changed test failed for its finding). With the cures: canvas + thread-redraw + modes-page + menus 67 tests: 67 pass in one run; in a later run 66 pass and 1 fail, a timing race in my own new versions test (it waited for '.cv-busy' on a change that was not held back, so the pretend model could answer first). I fixed the test by holding back that change too, and canvas.test.js then passed 13/13 three runs in a row. The other 54 tests of that run passed. Neighbours with the cures: 338 tests, 337 pass, 0 fail, 1 todo, the same as the baseline; the todo is the same sidebar test, which still does not pass. Lint (eslint web/app): 0 errors, 4 warnings, the old ones. node --test test/arch.test.js: 10/10. node --test test/unit/*.test.js: 267/267, 0 todo. Working tree clean after the three commits; the middle commit's modes-page.test.js parses.

## Check

- **nit** (confirmed) web/app/features/compare.js pickCompare (the focus step after renderThread)
  The cure of access-look-7 sends the focus to the first button anywhere in the card drawn in place of the chosen reply. When the reply before contains a code block, that is the code block's Copy button inside the prose, not 'Use this answer'. A keyboard user lands mid-card on a control that copies code, and Enter does not choose the reply before again, which the code comment promises.
  Proof: p1-desktop.js part D1 (p1.log): the main reply had a js code block; Enter on Haiku's 'Use this answer' left the focus on '[card Claude Sonnet 5] [in code block] button "Copy"'. The card's buttons in order were Copy, Download, Use this answer, Copy. With the fix (p1-fixed.log) the focus lands on 'Use this answer', and Enter switches back to Sonnet with the toast 'Continuing with Claude Sonnet 5'.
  Fix: In pickCompare, change `card.querySelector('button')` to `card.querySelector('.cmp-actions button')`. The fallbacks (the reply's .msg-actions button, then #input except on a phone) stay as they are.
- **nit** (confirmed) web/app/features/canvas.js paintCanvas, the code keydown handler (letGo)
  New with the cure of access-look-0: after Esc, only a key or a new focus takes the let-go back. Pressing Esc, then clicking back into the code and pressing Tab moves the focus to 'Change request' instead of indenting at the click.
  Proof: p5-esc-click.js on the branch: Esc, a click at 80px into #cvText, then Tab gave 'focus Change request text "print(1)"'. With a pointerdown reset, the same steps gave 'focus Canvas text text "  print(1)"', and canvas.test.js still passed 13 of 13.
  Fix: In paintCanvas, next to `ta.addEventListener('focus', () => { letGo = false; })`, add `ta.addEventListener('pointerdown', () => { letGo = false; })`.
- **nit** (confirmed) web/app/features/plan.js paintPlan (`if (!show) return;` comes before the focus is read) and #planBtn
  Not covered by the cure of access-look-1, and already the case at bae6b0b. A sync from another device that hides, removes or shows the plan, while the focus is in the panel or on #planBtn, drops the focus to BODY. The panel or button that had it is hidden before any focus step runs.
  Proof: p2-more.js part B2 (p2.log on the branch, p2-base.log on bae6b0b): with the focus on 'Edit steps', another device hid the plan and the focus went to BODY. With the focus on #planBtn, another device showed it again: BODY. With the focus on 'Edit steps', another device removed the plan: BODY. With the fix (p2-fixed.log) the focus went to #planBtn, to 'Start', and to #input respectively, and modes-page.test.js still passed.
  Fix: At the top of paintPlan, read `had = document.activeElement` and `back = box.contains(had) ? had.dataset.key || '-' : had === btn ? '-' : ''`, before box.hidden and btn.hidden change. Replace `if (!show) return;` with `if (!show) { if (back && had !== btn) { if (!btn.hidden) btn.focus({ preventScroll: true }); else if (!isSmall()) $('input').focus({ preventScroll: true }); } return; }`. Remove the later `const had …, back …` line. The existing restore (key, first action, fold, x) then also covers a panel shown by a sync.
- **nit** (confirmed) web/app/features/canvas.js canvasAsk finally, with canvasFlush and the count() closure
  Already the case at bae6b0b, in the flow composer-replies-0 touches. If the person types in the canvas less than 0.7 s before a change lands, 'Sleutel is rewriting…' stays on screen. paintCanvas first flushes the typing, which calls ta._shown() (count). That sets `shown` to the new signature, already without the busy flag, so the redraw is skipped. Nothing is lost: the rewrite is the version before the typed one.
  Proof: p2-more.js part A4 on the branch and on bae6b0b, identical results. 2.5 s after the answer the busy line was still on screen; versions were [Start: print(1), print two: print(2), Your edit: print(1)  # mine]. With the fix (A4 re-run) the busy line count was 0.
  Fix: canvasAsk: `finally { busy.delete(id); canvasFlush(); shown = ''; paintCanvas(); }`. Flush first, then force the redraw; keep() keeps the cursor and the focus.
- **should** (confirmed) web/app/features/canvas.js canvasFlush (the in-place 'Your edit' update)
  Already the case at bae6b0b and outside the seven findings (topbar-canvas typing), but it is version loss through sync. The person types in the canvas, and within the 0.7 s pause a copy of the chat arrives whose last version is another device's own 'Your edit'. The flush takes that version for the edit being typed and overwrites it, so the other device's edit is gone, on every device after the next push.
  Proof: p4-canvas-sync.js (p4.log on the branch, p4-base.log on bae6b0b, identical): the canvas was [Start: print(1)]. ' # mine' was typed, then a copy arrived with an added 'Your edit: print(1) # theirs'. Afterwards the versions were [Start: print(1), Your edit: print(1) # mine], so 'theirs' was lost. With the fix: [Start, Your edit: print(1) # theirs, Your edit: print(1) # mine]. canvas and topbar tests passed.
  Fix: Remember which version the box edits. In paintCanvas set `ta._at = v.at`. In canvasFlush update in place only when `cur.at === ta._at` (cur = cv.versions[cv.vi], still the last version and a 'Your edit'); otherwise canvasSave. After either branch set `ta._at = cv.versions[cv.vi].at`.
- **nit** web/app/features/canvas.js, the 'press Esc, then Tab' way out of a code canvas
  Suspected, not seen. NVDA and JAWS take Esc themselves to leave focus or forms mode, so the page may never get it. In browse mode, Tab can still reach the textarea's keydown and indent. The forward way out named in the note may then fail with a screen reader. Shift+Tab always leaves, so there is no trap.
  Proof: None. There is no screen reader on this machine; Chromium headless delivers Esc to the page.
  Fix: None needed for WCAG 2.1.2. If it turns out to matter, the note could also name Shift+Tab ('… press Esc, then Tab, or Shift+Tab, to move on').

### Checked

All seven findings are closed on fix-3-keep-place (3c04b5b, three commits on bae6b0b). I re-ran each reviewer's probe against the branch in a detached worktree at /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/check-3-keep-place, which is now removed. Notes, probes and logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-3/fix/keep-place/check/.

**What each reviewer probe showed on the branch**
- **access-look-0** (v1-after.txt): in a code canvas, Tab indents. Shift+Tab leaves for 'Close the canvas' and types nothing. Esc then Tab moves to 'Change request'. The textarea's description ends with 'Tab indents; press Esc, then Tab, to move on.' A doc canvas has no description. Ctrl+K still works.
- **access-look-3** (v1-after.txt): the replace menu now has aria-describedby=menuIntro and the description 'The canvas holds “file-1.py” (2 versions)'. It looks the same as before (replace-menu-fix.png next to replace-menu-bae6b0b.png).
- **access-look-1** (v2-after.txt): after the steps run, 'Pause after this step' hands the focus to 'Remove plan'. 'N earlier steps' leads to 'Fold finished steps', Hide to #planBtn, Show to 'Hide the work plan', and Remove plan to #input.
- **access-look-7** (v2-after.txt): Esc and Cancel go back to 'Edit message', Send goes to #input (also after the reply), and 'Use this answer' goes to the 'Use this answer' button of the card drawn in its place.
- **composer-replies-0** (cr-v1.log): looking back with the mouse or the keyboard while a rewrite runs keeps all three versions, and the rewrite becomes version 4 of 4.
- **composer-replies-5** (cr-v56.log): Ctrl+Shift+E, from the box or from the message box, keeps the typed text.
- **settings-whole-1** (vprobe V2, vprobe-run.log): the + submenu has a 'Save tokens · On, but waiting for a local model' line (menuitemcheckbox, checked). Modes has a #saveOn row, and the Modes button of At a glance reaches it.

**Variants I tried that hold** (p1.log, p2.log, p3.log)
- **Desktop edit box:** Esc after a sync of the chat, Cancel on an earlier question after a sync, and a reply that failed before 'Use this answer' (focus goes to 'Copy reply').
- **Canvas rewrites:** a selection rewrite while looking back, and typing that is saved during a rewrite. Both keep every version.
- **Work plan:** Pause leads to Keep going and back. A sync keeps the focus on the same button. Edit steps → Save plan returns to 'Edit steps', and so does Esc. Continue, Cancel and Start of a draft plan each leave the focus on a sensible control.
- **Save tokens:** switching it off from the + menu by keyboard, and from the greyed pill's menu, leaves the focus on Back in the menu drawn again, with no pill left.
- **Phone (390x844, touch):** Cancel goes to Edit message. Send focuses nothing, as intended, so the phone keyboard stays down. The fold keeps the focus while steps end, Hide goes to #planBtn, and Show goes to the fold. The code-canvas note still fits on two lines.

**Test runs**
- Builder's files (canvas, thread-redraw, modes-page, menus): 67 of 67 pass.
- Neighbouring files (chat, mask-plan-agents, menu-open, replies, requests, services, settings-doors, sidebar, thread, keyboard): 384 pass, 1 todo that was already there, none failed.
- Lint: 0 errors and 4 warnings, the same old ones.
- Architecture test: 10 of 10. Unit tests: 267 of 267.

**Trial fixes**
I tried all the fixes below together; the diff is trial-fixes.diff. With them, canvas, modes-page, thread-redraw and topbar pass (42 of 42), the canvas test file passes on its own after the last change (13 of 13), and lint and the architecture test stay clean.

**Notes for the merge**
- gui-sweep has no commits past bae6b0b yet, so I could not check its change to close() in versions.js. The focus step after renderThread() must survive that merge, as the builder says.
- No lines for wave-4 files are needed.

## Repair

Commits: 6dd9d0b The keyboard keeps its place after Use this answer and when another device changes the work plan, 33aea97 Canvas: a click after Esc lets Tab indent again, and typing during a change or a sync loses nothing

All five findings are fixed on branch fix-3-keep-place in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-3-keep-place, in two commits on top of 3c04b5b (6dd9d0b, 33aea97). Each finding first got a test, and every new test failed on the unchanged code. Nothing was pushed or merged.

Changed files, all owned by this group:
- web/app/features/compare.js
- web/app/features/plan.js
- web/app/features/canvas.js
- test/ui/modes-page.test.js (2 new tests)
- test/ui/canvas.test.js (4 new tests)

No existing test or expectation was changed. No file outside the group was touched.

Where I did not follow the proposed fixes exactly:
1. Busy line after typing: instead of `canvasFlush(); shown = ''; paintCanvas()` in canvasAsk, I fixed the shared cause. count() claimed the whole new signature as drawn, including parts it does not draw (busy line, title, kind, view). The signature is now split into the look and the version shown, and count() only claims it when the look is unchanged. This also stops a server copy with another title from leaving the old title on screen while the person types; there is an extra test for that, which also fails without the cure.
2. Work plan: the proposed `if (back && had !== btn)` left the focus on a hidden #planBtn when another device removed a plan whose panel was put away. The condition is now `!back || (had === btn && !btn.hidden)` → stay; otherwise go to #planBtn, or #input except on a phone.
3. Work plan: #planBtn maps to the key 'hide'. A panel shown by a sync then gives the focus where a click on Show the work plan does: Hide the work plan on a computer, the fold on a phone. The verifier's run landed on 'Start'.

Lines for the merge: none. Nothing needed a wave-4 file, main.js, test/ui/lib.js or test/mock/server.js.

At the merge:
- The canvas typing tests depend on the 0.7 s save pause: the copy from 'another device' is sent right after the last key, as the existing 'typing in one chat and opening another within the pause' test does.
- The busy-line test passes either way if the machine is so slow that the pause runs out before the answer. On this machine it failed without the cure and passed with it.

### Checks

Lint (scratchpad eslint config on web/app): 0 errors, 4 warnings (below the 5 old ones). node --test test/arch.test.js: 10/10 pass. node --test test/unit/*.test.js: 267/267 pass, 0 todo.
Browser tests (SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test, --test-concurrency=2). Logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/keep-place-logs/r2/.
- head.log, at branch HEAD 3c04b5b before any change: canvas, modes-page, thread-redraw, menus, topbar and mask-plan-agents, 220/220 pass.
- red.log and red-2.log: the 5 new tests on the unchanged code, all 5 fail for the reasons in the findings.
- red-look.log: with only the old count() line put back, the busy-line test and the title test both fail.
- green.log: the new tests with the cures, 7/7 pass (including 'logged no errors').
- final.log, on the committed code: the same six files, 226/226 pass (220 + 6 new), 0 todo, 0 skipped.
- neighbours.log: mask-leaks, settings-doors, thread, requests, menu-open and look, 135/135 pass.
No test timed out, so none needed a second run.
