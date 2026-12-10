# fix-3 keys-touch

## Fix

Commits: 0599c35 Ctrl+, opens the key field on a first visit, and the shortcut list names the keys of the chat list, 75946c8 On a touch screen the folds of Settings, the chat title, the Canvas button and two lines of Import are 40 px high, 5cf46fd Check the key gets the focus back after Settings, and an earlier interrupted reply no longer asks for Retry

All five findings are closed on branch fix-3-keys-touch (worktree /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-3-keys-touch) in three commits on top of bae6b0b. Each finding got a test first, and each of those tests failed on bae6b0b.

1. Ctrl+, (settings-whole-2) and the shortcut list (access-look-8), in web/app/ui/shortcuts.js:
   - On a first visit Ctrl+, now opens Settings at the Anthropic key field, as the gear and + > Settings do (it calls openSettingsHome).
   - The Ctrl+/ panel and Settings > Prompts & commands now name the keys of the chat list: Up/Down, F2 to rename, and Delete, which asks first.

2. Touch sizes (access-look-5), in index.html: all rules are under (pointer:coarse), so a mouse sees no change.
   - The four small things are now 40 px on a touch screen: the folds of Settings, the chat title, the Canvas button (also 40 px wide), and Import's 'All items' and 'Use as … key'.
   - The fold rule now stands once in the kit, where .set-more is defined. It replaces the two copies under the computer and vault-lock markers rather than adding a third.
   - The other rules sit under the topbar-canvas and vault-move markers. No vault-use or sweep marker was touched.
   - The fold test goes through every page of Settings, so its title is true.

3. The reply notes (access-look-6 and composer-replies-3), in web/app/ui/message-parts.js:
   - 'Check the key' and 'Check the local model' now say they open a dialog. They also get an id made of the chat and the reply's place, so the focus comes back to them when Settings closes, even after the chat was drawn again.
   - The interrupted-reply note says 'Choose Retry.' only under the last reply, where the Retry button is.
   - Both use chat, i and isLast, which ui/message.js already hands to these notes. So no line was needed in message.js (sweep's) or in any other wave 4 file, and there are no Lines for the merge.

Files changed: only the group's own (shortcuts.js, index.html, message-parts.js, and the test files settings-doors, tools-page, topbar, vault-move, model-menu and chat).

Existing tests I changed:
- In tools-page.test.js, 'Keyboard shortcuts lists Ctrl+, and Ctrl+, opens Settings' now expects the three new rows, and its comment says a service is ready there.
- In tools-page.test.js, 'on a Mac the shortcuts are written with ⇧ and ⌘…' now expects ↑ ↓ F2 Delete in its key list.
- In settings-doors.test.js, 'while no service is ready, + › Settings, the gear and Ctrl+, open the Anthropic key field…' now also checks Ctrl+,.

Not fixed (a related observation outside these findings): some saved error texts from chat/api.js also say 'Choose Retry' under a reply that is no longer the last.

Flaky under load, each passed when run alone: tools-page 'a picture keeps its height once drawn' and security 'a chat that a notification names while Sleutel is locked opens once it is unlocked'.

Nothing was pushed or merged, and no other worktree was touched.

### Checks

Lint (eslint web/app): 0 errors, 4 old warnings. node --test test/arch.test.js: 10/10. node --test test/unit/*.test.js: 267/267. Browser, all with SLEUTEL_RUNNER_URL/TOKEN and --test-concurrency=2. Own six files (settings-doors, tools-page, topbar, vault-move, model-menu, chat) at bae6b0b with the new tests: 90 tests, 83 pass, 7 fail, and all 7 are the new or extended tests (assertion failures; the Ctrl+, one fails by a 10 s wait for the key field). After the cures: 89/90. The Mac shortcuts test failed because it pinned the old key list; I added the four keys to its list and it passes. Final run on the committed state: 89/90. The one failure was 'a picture keeps its height once drawn' ('Frame was detached'). It is not near these changes and passed in the earlier cured run. Run again alone, tools-page.test.js is 23/23. Neighbouring files (agents-live, canvas, computer-page, controls, data, lock-keeps, look, menus, modes-page, security, services, sidebar, tasks, keyboard): 314 tests, 312 pass, 1 todo, 1 fail. The todo is the old 'labels typed in a dialog that was open while news came in from the server are kept', and it still fails as a todo. The fail was a 5 s timeout in security.test.js 'a chat that a notification names while Sleutel is locked opens once it is unlocked'; run again alone, security.test.js is 18/18. No todo test now passes. I also took phone screenshots of the top bar and Settings > Voice to look at the result: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-3-keys-touch-logs/shots/.

## Check

- **nit** (confirmed) web/app/ui/message-parts.js errorNote({ chat, m, i }) (line ~95); the texts come from web/app/chat/api.js explain() lines 43, 50, 55-58
  The same defect as composer-replies-3, in the other note under a reply. Under a reply that is no longer the last, an error note still tells the person to choose Retry, but that reply has no Retry button. This happens for a 500 ('Choose Retry to send the message again.'), a 529 or 503 ('Wait a moment, then choose Retry.'), a 402 ('..., then choose Retry.'), a failed connection, a dropped connection and the default text. The builder listed this as not fixed because it is outside chat/api.js and the text is saved with the message. It can still be fixed when the note is drawn, in the group's own file: errorNote already receives isLast in ctx (ui/message.js:72), and features/council.js whyNot already strips this advice for agents.
  Proof: Probe /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-3/fix/keys-touch/check/probes/p-check4.js part C on the branch (log: .../check/p-check4.log). For 'fail: 500 boom', the note under the last reply was "Anthropic's API had a problem. Choose Retry to send the message again." with 1 Retry button. After 'say: Next question' the same text was still there and the reply had 0 Retry buttons. 'fail: 529 Overloaded' gave the same result ('... Wait a moment, then choose Retry.' with 0 Retry). With the fix applied in the check worktree (.../check/candidate-fixes-2.diff, log .../check/p-with-fixes.log): under an earlier reply the notes read "Anthropic's API had a problem.", "Anthropic's servers are busy right now." and "Your Anthropic account has no credit left. Add credit at Anthropic.", each with 0 Retry. The last reply keeps its full text. A 401 keeps 'Check the key in Settings.' and its button. With the fix, chat.test.js, model-menu.test.js and topbar.test.js passed 31/31, and eslint reported 0 errors.
  Fix: In web/app/ui/message-parts.js, change errorNote to take ({ chat, m, i, isLast }). Find the step kind with errorKindOf(m.error) on the stored text as now. Draw the note with isLast ? m.error : withoutRetry(m.error), where withoutRetry = t => t.replace(/\s*(?:Wait a moment, then c|C)hoose Retry[^.]*\./g, '').replace(/,? then choose Retry/g, '').trim(). These are the regexes of features/council.js whyNot. Better still, export withoutRetry once from chat/api.js next to explain() and use it in both places. No wave 4 file is needed. Add a test in chat.test.js beside 'an interrupted reply that is no longer the last does not ask for Retry'.
- **nit** (confirmed) web/app/ui/shortcuts.js SHORTCUTS row '[Delete] in the list of chats' (new); web/app/ui/sidebar.js menuOnRow keydown (line ~201: only e.key === 'Delete')
  On a Mac the new shortcut row in the Ctrl+/ panel and in Settings > Prompts & commands reads 'Delete in the list of chats'. On a Mac laptop the key labelled delete sends Backspace, and Backspace on a chat row does nothing. Only fn+delete (forward Delete) asks to delete the chat. The access-look-8 fix now names this key, so a Mac person who follows the list presses delete and nothing happens.
  Proof: Probe .../check/probes/p-check4.js part B (navigator.platform MacIntel, 1280x860, log .../check/p-check4.log). The panel's last rows are ['⇧F10 or the Menu key', '↑ or ↓ in the list of chats', 'F2 in the list of chats', 'Delete in the list of chats']. Backspace on a focused chat row gives dialog null. Delete gives 'Delete this chat? “Test chat”'. The earlier run of p-look.js B3 (.../check/p-look.log) found the same, and Cmd+Backspace also gives null. With Backspace accepted in menuOnRow (.../check/candidate-fixes-2.diff, log .../check/p-with-fixes.log): Backspace on a row and on its ⋯ opens 'Delete this chat?', which still asks first. Backspace in the F2 rename box still deletes a character ('Test cha'), and in the search field too ('Ne'). topbar and chat tests pass.
  Fix: In web/app/ui/sidebar.js menuOnRow, make the row keydown branch `else if (e.key === 'Delete' || e.key === 'Backspace') { ... del.run() ... }` and update its comment (a Mac laptop calls Backspace delete). The SHORTCUTS text can stay. sidebar.js is not a wave 4 file. Its test does not belong in sidebar.test.js (sweep's): extend the Mac test in tools-page.test.js, or add one in the group's own file, so that on a Mac Backspace on a chat row asks 'Delete this chat?'.
- **nit** (confirmed) index.html: .priv-btn{height:32px} (line ~323), used by #planBtn (and #privBtn); the access-look-5 cure under /* ==== topbar-canvas ==== */ (@media (pointer:coarse){.top-title{height:40px} #canvasBtn{min-width:40px}})
  On a touch phone the access-look-5 cure makes the title and Canvas 40 px 'as the button of the sidebar next to them'. In a chat with a hidden work plan, 'Show the work plan' (#planBtn) stands between them and stays 32 px high, so the bar reads 40, 40, 32, 40. #planBtn is an older control that wave 3 (modes) reworked. The reviewer's own phone probe already marked it SMALL 127x32 (review/access-look/p6-phone-light.txt), but the confirmed finding did not list it. Private (#privBtn) on the start screen is 84x32 as well, which is older still.
  Proof: Probe .../check/probes/p-plan-top.js on the branch at 390x844 with hasTouch and isMobile, coarse true (log .../check/p-plan-top.log; screenshot .../check/shots/p-plan-top-phone.png). The start screen top bar is ['openSide 40x40', 'privBtn 84x32']. A chat after a two-step plan with the plan hidden gives ['openSide 40x40', 'topTitleBtn 94x40', 'planBtn 127x32']; with the canvas button too, it adds 'canvasBtn 40x40'. With `@media (pointer:coarse){#planBtn{height:40px}}` under the modes marker, planBtn measures 127x40 (.../check/p-with-fixes.log), and topbar.test.js still passes.
  Fix: In index.html under /* ==== modes ==== */, next to '#planBtn svg{flex:none}', add `@media (pointer:coarse){#planBtn{height:40px}}`. To cover Private as well, put `.priv-btn{height:40px}` under (pointer:coarse) where .priv-btn is defined. Extend topbar.test.js 'on a touch screen the title and the Canvas button are as large as the button of the sidebar, 40px' with a chat that has a hidden plan.

### Checked

All five findings are closed on fix-3-keys-touch (5cf46fd, three commits on bae6b0b). I checked them in a detached worktree, /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/check-3-keys-touch, which is now removed. fix-3-keys-touch is untouched and clean. Notes, logs, probes and screenshots are under /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-3/fix/keys-touch/check/.

settings-whole-2 (Ctrl+, on a first visit):
- The reviewer's V3 probe (check/v3.log) now shows the gear, + > Settings and Ctrl+, all focusing INPUT#key-anthropic, at 1280 and at 390.
- Variants (check/p-doors.log): Ctrl+, from the message box, over an open + menu (the menu closes, Esc returns to #attach), pressed twice, and Meta+, on a Mac all reach the key field. On a phone with a key saved, Ctrl+, opens the list of pages (tab-general).

access-look-8 (shortcut rows):
- The panel and Settings > Prompts & commands now name ↑/↓, F2 and Delete.
- At 1280x860 the whole panel fits. At 1280x600 the panel body scrolls: Tab reaches #pnBody and End brings the last row and the note into view (check/p-check4.log part A).
- On a phone the rows wrap cleanly with no sideways scroll (check/p-look.log B2).
- The keys do what the rows say: projects are in #chatList, so ↑/↓ reach them, and Delete always asks first, for chats (chat-menu.js deleteChat) and projects. The one gap is the Mac delete key (Backspace), finding 2.

access-look-5 (touch sizes):
- Phone top bar: openSide, title and Canvas are all 40 px. On a tablet the title and Canvas are 40 px high and the folds of Models and Voice are 40 px.
- A tapped fold still opens, and Enter and Space still toggle it.
- With a mouse nothing changes: title 32, folds 19 px as list-item (check/p-look.log).
- Every .set-more summary in the app has plain text and is inside Settings, so display:flex on touch is safe.
- The computer-page and security fold tests still pass with the shared kit rule.
- The one gap is the work plan button between title and Canvas, finding 3.

access-look-6 (Check the key):
- The button gets an id and aria-haspopup=dialog. Esc gives the focus back to it after a sync redraw, and also for the local-model note.
- With two notes in one chat the focus returns to the right one, and no id is duplicated. On a phone the focus comes back to it after a tap.
- The 'Choose a model' step keeps aria-haspopup=menu (check/p-notes.log).
- errorNote is only reached through ui/message.js replyEl, whose ctx always has chat, so chat.id cannot be undefined.

composer-replies-3 (interrupted reply):
- After a reload the note reads '... Choose Retry.' with a Retry button. After a new question it reads '... ended.' with no Retry, also when the reply had no text.
- After a question synced from another device it reads '... ended.' with 0 Retry (check/v4-interrupted.log, check/p-notes.log E2).
- The same class of text remains in the error notes, finding 1.

Tests:
- On the branch: settings-doors, tools-page, topbar, vault-move, chat and model-menu all pass. computer-page and security pass, security 18/18 when run alone. menus, data, canvas and controls pass 75/75. These four had not been run by the builder.
- A scratch merge with gui-sweep passed chat, model-menu, sweep, keyboard and sidebar, apart from sweep's own two todo tests (check/run-merged-sweep.log).
- With the three candidate fixes applied (check/candidate-fixes-2.diff), chat, model-menu and topbar pass 31/31.

Flaky under load, each passed when run alone:
- tools-page 'a picture keeps its height once drawn' (Frame was detached).
- tools-page 'Skills: add, switch, edit and delete (it asks)' (failed once even in an alone run with actual undefined, then passed alone; it does not touch the changed code).
- security 'a chat that a notification names while Sleutel is locked opens once it is unlocked' (5 s timeout).

Checks: eslint 0 errors (4 warnings), node --test test/arch.test.js 10/10, node --test test/unit/*.test.js 267/267.

Lines for the merge: none needed. All three proposed fixes stay in files of no wave 4 owner: message-parts.js (or chat/api.js plus council.js for a shared helper), sidebar.js, and index.html under the modes marker.

## Repair

Commits: b3b1b84 An error under an earlier reply no longer asks for a Retry it does not have, b1f7c14 On a Mac the delete key on a chat in the list asks to delete it, as the shortcut list says, 257687e On a touch screen Private and Show the work plan are 40 px high, as the rest of the top bar

All three confirmed findings are closed on branch fix-3-keys-touch (worktree /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-3-keys-touch), in three new commits on top of the earlier three (b3b1b84, b1f7c14, 257687e). Each fix came after a test that failed on the code before it.

1. Error notes (web/app/ui/message-parts.js): under an earlier reply, an error note no longer says "choose Retry", because only the last reply has a Retry button. It now reads, for example, "Anthropic's API had a problem." or "Your Anthropic account has no credit left. Add credit at Anthropic." The last reply keeps its full text and its Retry, and a 401 keeps "Check the key in Settings." with its button. The saved text does not change. I applied the same rule to the dropped-connection, failed-connection and default texts: they become "...on an unstable connection.", "Check your internet connection. If the connection is fine, ..." and "Something went wrong."

2. Mac delete key (web/app/ui/sidebar.js menuOnRow, outside my group): this one cannot be closed without that file, and it is not a wave 4 file. Backspace on a chat or project row, or on its ⋯, now asks first, the same as Delete. The rename box and the search field are not affected. The SHORTCUTS text stays "Delete".

3. Touch sizes (index.html): one rule `@media (pointer:coarse){.priv-btn{height:40px}}` under the .priv-btn definition makes both Private and Show the work plan 40 px on a touch screen. With a mouse nothing changes.

Existing tests I changed:
- topbar.test.js: the touch test is renamed from 'on a touch screen the title and the Canvas button are as large as the button of the sidebar, 40px' to '...the buttons of the top bar are as large as the button of the sidebar, 40px'. It still checks the title and Canvas, and now also checks the start screen (Private) and a chat whose work plan is put away (planBtn).
- tools-page.test.js: the existing Mac shortcuts test now gets its Mac page from a macPage() helper, which the new test shares. What it checks is unchanged.

Files changed this round: web/app/ui/message-parts.js, web/app/ui/sidebar.js (outside my group, see above), index.html, test/ui/chat.test.js, test/ui/tools-page.test.js and test/ui/topbar.test.js.

Lines for the merge: none. No wave 4 file and no main.js line was needed.

Two choices made differently from the proposed fixes:
- withoutRetry is a small function in message-parts.js. It is not exported from chat/api.js and shared with features/council.js, because both of those files are outside my group and the finding closes without them. The two regexes are now in two places (message-parts.js and council.js whyNot). A later change could move one copy next to explain() in chat/api.js.
- Backspace asks to delete on every platform, not only on a Mac, as the proposed fix does. It always asks first, so nothing can be lost by accident.

Nothing was pushed or merged, and no other worktree was touched.

### Checks

Lint (eslint web/app): 0 errors, 4 warnings, all old. node --test test/arch.test.js: 10/10 pass. node --test test/unit/*.test.js: 267/267 pass. Browser files at --test-concurrency=2 with SLEUTEL_RUNNER_URL and SLEUTEL_RUNNER_TOKEN set: (1) my group's files chat, model-menu, topbar, tools-page, settings-doors and vault-move: 92 tests, 92 pass, 0 fail. (2) The neighbouring files for the changed code (sidebar keys, plan and Private buttons, error notes): sidebar, keyboard, menus, data, thread, canvas, modes-page, agents-live, mask-plan-agents and sandbox-chat: 424 tests, 422 pass, 0 fail, 1 skipped, 1 todo. Both of those are already in bae6b0b: the skip is the SLEUTEL_SLOW setup-script test, and the todo is sidebar.test.js 'labels typed in a dialog…'. No test timed out. Before the cures, the three new tests were run alone on the unchanged code and all three failed (log before.log); after the cures they pass (after.log). Logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-3/fix/keys-touch/round2/.
