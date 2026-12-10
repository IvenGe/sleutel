# Fix group lists

## Fix

Commits: 2b0cec0b5bab7e7210ca3b8c0598b535459e0c45

### Fixed

- settings-whole-0 (must): Settings > Data controls > Archived chats did not change while its page was open (Delete all, Import, news from another device), and Open on a chat that was gone closed Settings onto an empty screen with app.currentId set to a missing chat (test: test/ui/data.test.js 'Archived chats follows the chats while its page is open: Delete all, Import, and what another device archived or deleted' and 'Archived chats waits while it is in use: a chat that went meanwhile is not opened, and the list catches up once the focus leaves it'; failed before the cure: true)
  How: web/app/features/archived.js: on its first fill the list starts one MutationObserver on #chatList (ui/sidebar.js draws it again for every renderAll and renderList, which Delete all, Import and sync news all run) and one focusout listener on #settings. When what the list shows changes (the id, name and line of each row, in order), the list is drawn again through drawAgain. That keeps the search text and does not move the focus. It does nothing while Settings is closed or another page is shown. While the list is in use (the focus in it, a menu or a question open) it waits, marks itself behind, and catches up a tick after the focus moves somewhere else in Settings. Open on a chat that went meanwhile shows the toast 'This chat was deleted.' and draws the list again without that chat, with the focus on the row in its place, instead of opening it. Before: 'waited 15 s for the list without the deleted chats' and 'waited 15 s for the message /^This chat was deleted\.$/'.
- settings-whole-3 (should): Archived chats > Open, Storage > Largest chats > Open, Scheduled tasks > Open chat and Computer > Running now > Open chat left the focus on the button that opened Settings instead of the chat's message box (test: test/ui/data.test.js 'Open in Archived chats or Storage puts the focus in the message box of that chat, also on a phone'; test/ui/tasks.test.js 'Run now says Running… and then how it went; Open chat, Pause and Resume' (Open chat part); test/ui/computer-page.test.js 'Running now names each sandbox after its chat, the terminal or its workspace, and Stop, Remove and Stop all ask first' (Open chat part); failed before the cure: true)
  How: One cure for the shared cause. web/app/ui/dialog.js gets closeTo(dialog, to). It records `to`, with its place, as the dialog's opener in the openers map, using base-3's { opener, place } shape, and then closes the dialog, so giveFocusBack sends the focus there. The four doors now call openChat(id); closeTo($('settings'), $('input')) in archived.js, storage-page.js, tasks.js (openTaskChat) and sandbox/settings.js. Before: the focus was on 'openSettings' where 'input' was expected, in all three files.
- settings-whole-5 (nit): a shared chat deleted from its ⋯ menu in the sidebar stayed listed in Data controls > Shared links (test: test/ui/data.test.js 'A shared chat deleted from its menu in the sidebar leaves the list of links at once, as the question said'; failed before the cure: true)
  How: In web/app/ui/chat-menu.js, deleteChat now emits 'chats-deleted' with [c.id] once the chat is gone, as Delete all does. features/shares.js already listens for it (its comment now names both senders). The explicit chatsDeleted call after a delete from Archived chats or Storage becomes a harmless second call. Before: 'Shared links (1)' where 'Shared links' was expected.
- settings-whole-6 (nit): a task name longer than 80 characters was saved cut mid-word, because the server keeps 80 (test: test/ui/tasks.test.js 'the editor checks the name, what it should do, the time and the days, and asks for an API key'; failed before the cure: true)
  How: web/app/features/tasks.js: the Name field of the task editor gets attrs: { maxlength: 80 }, with a comment that api/lib/tasks.js keeps 80 characters. Before: the field kept all 106 typed characters.
- access-look-2 (should): Run now disabled the button that had the focus, so the focus fell to the page for the whole run and the button could not get it back (test: test/ui/tasks.test.js 'Run now keeps the focus while the task runs, and a second press does not run it again' (new); 'Run now says Running… and then how it went; Open chat, Pause and Resume' (now checks aria-disabled); three other tasks tests now read aria-disabled instead of disabled; failed before the cure: true)
  How: web/app/features/tasks.js: a markRunning(b, t) helper sets aria-disabled='true', the text 'Running…' and the label 'Running… <task>' instead of disabled. draw() applies it to a row whose task isRunning, which includes a run the server reports (lastResult 'running'). runNow returns while isRunning(t), so a second Enter, or a press during a run the server reports, sends no POST. Before: the focus fell to the page ({ id: '', busy: null } where { id: 'taskRun-task-keys', busy: 'true' } was expected).
- access-look-4 (should): row buttons did not say which row they act on ('Open', 'Copy link', 'Stop sharing', 'Run now') (test: test/ui/data.test.js 'the buttons of a row name its chat: Open in Archived chats and Storage, Copy link and Stop sharing in Shared links' and 'Archived chats: open one, move it out, delete one after a question' (the focus after Move out is on 'Open Old notes'); test/ui/tasks.test.js 'Run now says Running… and then how it went; Open chat, Pause and Resume' (buttons 'Run now Quick check', aria-label 'Running… Quick check'); failed before the cure: true)
  How: Each label starts with the word the button shows and then names the row: 'Open <chat>' in archived.js and storage-page.js, 'Copy link to <chat>' and 'Stop sharing <chat>' in shares.js, 'Run now <task>' in tasks.js, and 'Running… <task>' through markRunning. Before: 'Open' where 'Open Old notes' or 'Open Fern care' was expected, and ['Run now', …] where ['Run now Quick check', …] was expected.

### Not fixed

- none

### Checks

Lint: eslint -c scratchpad/split/eslint.config.js web/app found 0 errors and the same 5 old warnings (chat/versions.js x2, core/providers.js, features/visuals.js, features/voice.js); none are in changed files. arch: node --test test/arch.test.js 10/10. Unit: node --test test/unit/*.test.js 233/233, 0 todo.

Browser tests (SLEUTEL_RUNNER_URL=http://127.0.0.1:18790, --test-concurrency=2):
- Base-3, before any change: data 13/13, computer-page 18/18, tasks 25/25 alone. In the 38-test data+tasks run under load, one tasks test, 'the focus goes back to the button that opened the editor or a panel', timed out once.
- Red run with the new and changed tests on unchanged code, data+tasks+computer-page: 62 tests, 52 pass, 10 fail. The 10 are exactly the new or changed tests, each failing for the expected reason.
- After the cures, the same three files: 62/62. tasks.test.js again after a null-guard edit to the new test: 26/26.
- Other files that reach the changed code (sidebar, server-work, settings-doors, look, keyboard, menus, mask-leaks, sandbox-chat, settings-save) in one run: 294 tests, 279 pass, 1 fail, 1 skipped (the slow setup-script test that needs SLEUTEL_SLOW), 13 todo. The 13 are old todos that still fail as their notes say; none started passing, so none became a real test.
- The one fail was settings-save.test.js 'news from another device leaves the focus on the control that has it…': on the Usage & costs page the focus was 'nothing' instead of 'Prices'. Run once more alone, settings-save.test.js passed 25/25. That page shows none of the changed code, and the Archived chats watch returns early there because other pages carry the hidden attribute.

No test that passed at base-3 fails now.

### Report

All six findings of the lists group are fixed in one commit on branch fix-2b-lists (from base-3 6a2a965): 2b0cec0. For each finding a test was written first and seen failing on the unchanged code, then the fix was made and the test passes. Nothing was pushed or merged, and no other worktree was touched.

**What a person notices now**
- **Archived chats keeps up (settings-whole-0):** Delete all, Import, or a chat archived or deleted on another device changes the rows and the count at once while the page is open. While someone works in the list it waits, and it catches up once the focus moves elsewhere in Settings. Open on a chat that was deleted meanwhile shows the toast 'This chat was deleted.' and leaves it out of the list.
- **Shared links (settings-whole-5):** a shared chat deleted from its ⋯ menu in the sidebar leaves Shared links at once.
- **Open goes into the chat (settings-whole-3):** Open in Archived chats and Storage, and Open chat in Scheduled tasks and Computer › Running now, put the focus in the chat's message box, on a computer and on a phone.
- **Row buttons name their row (access-look-4):** 'Open Fern care', 'Copy link to Moss', 'Stop sharing Moss', 'Run now Morning news', and 'Running… Morning news' while it runs.
- **Run now keeps the focus (access-look-2):** the focus stays on Run now for the whole run, and a second press starts nothing, also for a run the server reports.
- **Task names (settings-whole-6):** the Name field takes at most the 80 characters the server keeps.

**How the shared causes were fixed once**
- **One function for the four Open doors:** web/app/ui/dialog.js has a new closeTo(dialog, to), and the four doors use it. It is written for base-3's { opener, place } openers map; the reviewer's patch stored the node directly, so it could not be applied as is.
- **One event for deleted chats:** deleteChat in web/app/ui/chat-menu.js now emits 'chats-deleted', which features/shares.js already listened to for Delete all. Archived chats and Storage still call chatsDeleted([id]) after their own delete; that second call does nothing.
- **Watch scope:** the Archived chats watch only acts while Settings is open on that page. It compares what the list shows, so a reply streaming in or typing in the search does not redraw it. I added one thing beyond the reviewer's patch: the list also catches up after the focus leaves it, not only at the next change.

**Files changed:** all ten are inside the group's list.
- web/app/features/archived.js
- web/app/features/shares.js
- web/app/features/storage-page.js
- web/app/features/tasks.js
- web/app/sandbox/settings.js
- web/app/ui/chat-menu.js
- web/app/ui/dialog.js
- test/ui/data.test.js
- test/ui/tasks.test.js
- test/ui/computer-page.test.js

No file outside the group and no wave-3-owned file was changed. No CSS changed: an aria-disabled button needs no style, because the page has none for a disabled .btn.

**Lines for the merge**
None needed. One thing for whoever merges: if the access group also changes web/app/ui/dialog.js, closeTo must keep writing the same { opener, place } shape that showModal writes.

**Left as it was**
- 'Open chat' in Computer › Running now keeps its accessible name. The finding did not list it, and the computer-page tests find that button by its exact name.

**Seen, not changed (not one of the six findings)**
- Storage › Largest chats does not follow changes while its page is open either. Its Open on a chat that another device deleted meanwhile would still set currentId to a missing chat. Only sync news can cause this there, because Delete all is on another page and the sidebar cannot be used while Settings is open. The Archived chats fix would carry over if wanted.

**Flaky under load (passed when run alone)**
- settings-save.test.js 'news from another device leaves the focus on the control that has it…' failed once in the 9-file run and passed 25/25 alone.
- At base, tasks.test.js 'the focus goes back to the button that opened the editor or a panel' timed out once under load and passed 25/25 alone.

**Work files:** test outputs and the commit message are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-lists-work/ (base-*.out, red-1.out, green-1.out, others-1.out, settings-save-alone.out, tasks-final.out, lint.out, arch.out, unit.out, commit-msg.txt).

## Check

### Findings

- **confirmed should** web/app/features/storage-page.js, largestPart (the Open action of Settings › Storage › Largest chats, line ~151)
  Another device can delete a chat while Settings › Storage is open. The page does not redraw, so the chat's row stays. Pressing Open on that row closes Settings and sets app.currentId to a chat that no longer exists. The person gets an empty screen with no message, and the next message they send starts a new chat. settings-whole-0 fixed this same failure for Archived chats, where Open now says 'This chat was deleted.' and redraws the list. The fix commit changed this Open handler (it added closeTo) but did not add that existence check. The builder listed it as seen, not changed.
  Evidence: Probe /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/lists/check/x1.js step S: two devices with real sync, run on 2b0cec0. Output in x1-nofix.out: after the delete reached this device, Largest chats still showed ["Big chat","Small chat"] while this device held only ["Small chat"]. Open on Big chat gave {"settingsOpen":false,"currentId":"c-big","chatExists":false,"msgs":0}, focus on TEXTAREA#input, no toast. A send after that created a new chat, "Test chat". With the fix below (x1-S-fixed2.out): Settings stays open, the toast says 'This chat was deleted.', the list is redrawn without the chat, and the focus is on 'Open Small chat'.
  Fix: In storage-page.js add `const gone = (id, box) => { toast('This chat was deleted.'); return drawAgain(box, fillStorage, placeIn(box, id), () => $('ss-storParts')); };` and `function open(id, box) { if (!byId(id)) return gone(id, box); openChat(id); closeTo($('settings'), $('input')); }`. Change the Open action in largestPart to `run: () => open(x.c.id, box)`. Every name used here is already imported in that file. The fix is in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/lists/check/check-fixes.patch (made against 2b0cec0).
- **confirmed should** web/app/sandbox/settings.js, runningRow (the Open chat action of Settings › Computer › Running now, line ~215)
  Open chat uses the chat it captured when the list was drawn and does not check that the chat still exists. If the chat is deleted while the list shows it, its row still says 'sandbox of “<chat>” … Open chat'. Pressing Open chat closes Settings and sets app.currentId to the missing chat, which gives the same empty screen as the Storage case above. This is the same class as settings-whole-0, and the fix commit changed this line only for the focus.
  Evidence: Probe /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/lists/check/x3.js step C, on 2b0cec0. The probe removed the chat the way a pull's takeDelete does (spliced it out of app.chats, then saveChats and renderAll). Output in x3-nofix.out: the row still read 'Default · sandbox of “Sandbox chat” running … Open chat'. Open chat gave {"settingsOpen":false,"currentId":"c-sbx","chatExists":false,"msgs":0}, focus on TEXTAREA#input, no toast. With the fix (x3-fixed.out): Settings stays open, the toast says 'This chat was deleted.', the list is asked again, and the focus is on Refresh.
  Fix: In runningRow, start the Open chat run with `if (!app.chats.some(c => c.id === chat.id)) { toast('This chat was deleted.'); fillRunning(body, true); return; }` before `openChat(chat.id); closeTo(...)`. app, toast and fillRunning are already in that file. The fix is in check-fixes.patch.
- **confirmed nit** web/app/features/archived.js moveOut and remove; web/app/features/storage-page.js download and remove
  These menu actions give no feedback when the chat was deleted on another device while the list showed it. In Archived chats, 'Move out of archive' and 'Delete' just make the row disappear, while Open on the same row now says 'This chat was deleted.'. In Storage › Largest chats, 'Download as Markdown' does nothing at all: no file, no toast, and the row stays, so the press looks lost. Storage's 'Delete' removes the row without a message.
  Evidence: x1.js step M, real sync (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/lists/check/x1-M.out): for both Move out of archive and Delete, no question was asked, no toast appeared, the archived list went to ["Tulip"], and the focus landed on 'Open Tulip'. x4.js, real sync (x4-nofix.out): Download as Markdown gave no download and no toast, Largest chats stayed ["Big chat","Small chat"], and the focus stayed on 'Options for Big chat'. Delete gave no toast and the list became ["Small chat"]. With the fixes (x1-fixed.out, x4-fixed.out): all four actions say 'This chat was deleted.', the list is redrawn, and the focus goes to 'Open Tulip' or 'Open Small chat'.
  Fix: archived.js moveOut: add `else toast('This chat was deleted.');` after the `if (c) {...}` block. archived.js remove: `if (c) await deleteEntry(c, linksNote(id)).run(); else toast('This chat was deleted.');`. storage-page.js: change the menu entry to `download(x.c.id, box)`, and in `download(id, box)` replace the silent `return` with `if (!c) return gone(id, box);` (the helper from the Storage Open finding). In storage remove, add `else toast('This chat was deleted.')`. All of it is in check-fixes.patch.
- **confirmed nit** web/app/core/sync.js takeNews (the end of a pull, lines ~230-233)
  Shared links do not update when another device deletes a shared chat. A pull removes the chat through takeDelete and emits only 'data-changed', never 'chats-deleted'. So Settings › Shared links keeps listing the chat and its count, while the link already answers 404. This is the cross-device form of settings-whole-5, and it existed before this fix. The fix now covers deletes made on this device: the sidebar menu, Archived, Storage and Delete all.
  Evidence: x3.js step L, two devices with real sync (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/lists/check/x3-nofix.out): before the delete, shares ["Linked chat"] and 'Shared links (1)'. After the other device deleted the chat and the pull applied it, the list was still ["Linked chat"] and 'Shared links (1)', while the link answered 404. With the fix (x3-fixed.out): shares [], and the heading reads 'Shared links'.
  Fix: In takeNews, replace the loop with `const gone = (r.deleted || []).filter(id => takeDelete(id)); if (gone.length) changed = true;`. After `if (changed) { writeChatsLocal(); emit('data-changed'); }` add `if (gone.length) emit('chats-deleted', gone);`. Do not filter the links on 'data-changed' by app.chats instead: a relock empties app.chats. kb-lock also edits sync.js, but its copy has these same lines, only 2 lines lower, so it merges cleanly. The fix is in check-fixes.patch.
- **confirmed nit** web/app/features/tasks.js editTask, the prompt field 'What Sleutel should do' (line ~290); the server keeps 20000 characters (api/lib/tasks.js:124)
  settings-whole-6 limited the task name to the server's 80 characters. The prompt textarea has no maxlength, so a longer prompt is accepted and the server silently cuts it at 20000 characters, mid-sentence.
  Evidence: x3.js step T (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/lists/check/x3-nofix.out): the prompt had maxlength null and the field held 22805 characters. The server kept 20000, ending mid-sentence with '…ews of the day in five points '. With the fix (x3-fixed.out): maxlength is 20000 and the field holds 20000. The server keeps 19999 because it trims the trailing space, so nothing is cut without the person seeing it.
  Fix: In editTask, give the prompt field `attrs: { maxlength: 20000 }`. The editor applies attrs to a textarea the same way it does to the Name field. The fix is in check-fixes.patch.

### What was checked

All six findings are closed on fix-2b-lists (2b0cec0). Everything ran in a detached worktree at /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/check-2b-lists, which is now removed. Probes and outputs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/lists/check/.

settings-whole-0 (must), closed:
- Reviewer v1.js step A (v1-check.out): after Delete all, Archived is [] with the heading 'Archived chats', and no Open remains for a deleted chat.
- Reviewer v2.js steps B and I (v2-check.out): with real sync, after the other device archived 'Kept plain' and deleted 'Old archived', the list is [\"Kept plain\"]. After Import it is [\"Imported archived\"].
- My variants (x1.out, x2.out):
  - Phone: after Delete all the list is empty with focus on #wipeBtn; after Import it shows [\"Phone imported archived\"].
  - A search typed while the list is waiting is kept, and the list catches up when the focus leaves.
  - Real sync with the focus on Delete all: the list follows and the focus stays.
  - Real sync with the focus on 'Open Moss': the list waits. Enter says 'This chat was deleted.', Settings stays open, currentId stays null, and the focus goes to 'Open Ivy'.
  - Desktop: the focus stays on #wipeBtn after Delete all and on #importBtn after Import.

settings-whole-3 (should), closed:
- v1.js step D: Open from Settings opened by the account button and by the + menu puts the focus on TEXTAREA#input. The same holds on a phone for Data controls.
- x2 step O: on a phone, Storage Open and Tasks Open chat also land on #input.
- grep shows these four Open buttons are the only ones in Settings.

settings-whole-5 (nit), closed for deletes on this device: v1.js step F shows 0 rows at every sample and the link answers 404. The cross-device form remains (finding 4).

settings-whole-6 (nit), closed: the Name field has maxlength 80, typing stops at 80, and the server keeps 80 characters. The prompt has the same gap (finding 5).

access-look-2 (should), closed:
- al/v3-runnow.js: the focus stays on 'Running… Morning check' (aria-disabled) at 50, 300, 600 and 1500 ms, and Shift+Tab back returns to it. After the run it reads 'Run now Morning check'.
- x2 step R: a news repaint during the run keeps the focus.
- isRunning also covers a server run (lastResult 'running'), and a second press does not start a second run.

access-look-4 (should), closed: al/v5-rows.js reads 'Open Rivers', 'Copy link to Rivers', 'Stop sharing Rivers' and 'Run now Morning check'. After Move out the focus is on 'Open Trees'. Storage rows say 'Open <name>', and no button is named exactly 'Run now' any more.

Checked for anything the fix broke:
- The MutationObserver and the focusout listener are set up only once.
- inUse treats an open menu or question as in use.
- A relock cannot leave the titles showing, because showUnlock closes Settings first.
- shares.js is the only listener for 'chats-deleted', and the second chatsDeleted call returns early.
- closeTo depends on the openers entry, which Settings always has.
- openChat already focuses #input on a phone, so the new focus on a phone is consistent.
- No wave-3 worktree changes the files of this fix, and no wave-3 test relies on the old button names or on disabled.
- The access and kb-lock groups do not touch archived, storage, tasks or sandbox/settings. kb-lock's sync.js has the same pull lines, only shifted.

Test runs on 2b0cec0: lint 0 errors (5 old warnings), arch 10/10, unit 233/233, and data, tasks and computer-page together 62/62 (tests-1.out).

The five confirmed issues are variants of the same classes; the builder had noted the Storage one. I tried each fix in the worktree and re-ran the probes; every one closes: x1-fixed.out, x1-S-fixed2.out, x3-fixed.out, x4-fixed.out. With the whole patch: lint 0 errors, arch 10/10, unit 233/233, data, tasks, computer-page and server-work 66/66 (tests-fixed.out), and data 18/18 after the Storage menu part (tests-fixed2.out). The patch is check-fixes.patch in the same folder.

None of the fixes touches a wave-3 file, so no Lines for the merge are needed.

## Repair

Commits: 120fbb7688b2b88a6117661bf24580ff8f81047d Settings lists say when a chat was deleted meanwhile, and Shared links follows deletes from other devices

### Fixed

- (should) storage-page.js largestPart Open: a chat deleted elsewhere while Settings > Storage is open keeps its row. Open closed Settings and set currentId to the missing chat, leaving an empty screen with no message. (test: test/ui/data.test.js 'Storage: a chat that went since the page was drawn is not opened, downloaded or deleted: the page says so, and counts again without it' (Open round); failed before the cure: true)
  How: open(id, box) checks the chat at press time. If it has gone, gone(id, box) counts the page again without it (drawAgain with placeIn), puts the focus on the row that took its place ('Open Small chat'), and then shows 'This chat was deleted.' Settings stays open and currentId is not touched. Before: Settings closed, currentId 'c-went-big', focus in the message box, page still said '2 chats'.
- (should) sandbox/settings.js runningRow Open chat used the chat captured when the list was drawn, so Settings closed onto an empty screen for a chat that had gone. (test: test/ui/computer-page.test.js 'Open chat of a sandbox whose chat went meanwhile says so, and Running now asks the server again'; failed before the cure: true)
  How: Open chat now checks app.chats at press time. If the chat has gone, it shows 'This chat was deleted.' and calls fillRunning(body, true). Settings stays open, the focus lands on Refresh, and the sandbox is listed again without an Open chat button. Before: the test waited 10 s for the message and Settings had closed.
- (nit) archived.js moveOut/remove and storage-page.js download/remove gave no feedback for a chat that went meanwhile; Download did nothing at all. (test: test/ui/data.test.js 'Archived chats: Move out of archive and Delete of a chat that went while the list was in use say so, as its Open does' and the Download as Markdown and Delete rounds of the Storage test above; failed before the cure: true)
  How: The shared cause is cured once per list: one gone(id, box) in archived.js serves Open, Move out of archive and Delete, and one in storage-page.js serves Open, Download and Delete. It redraws the list without the chat and moves the focus before the message shows, so the message records the new focus. Nothing is moved, downloaded, deleted or asked. Before: Archived Move out and Delete said nothing. Storage Download downloaded nothing and left the focus on 'Options for Big chat', and Delete gave no message.
- (nit) core/sync.js takeNews: a pull that deletes chats emitted only 'data-changed', never 'chats-deleted', so Shared links kept a link that already answers 404. (test: test/ui/data.test.js 'A shared chat that another device deleted leaves the list of links once its news is here' (uses a real second device); failed before the cure: true)
  How: takeNews keeps the ids that takeDelete actually removed and, after 'data-changed', emits 'chats-deleted' with them. shares.js chatsDeleted, the only listener, drops their links and redraws the box unless the focus is in it, and shares.js comments now name the new source. As the checker asked, links are not filtered on 'data-changed' by app.chats: a relock empties app.chats without going through takeDelete, so nothing is emitted then. This is the one change outside the group. Before: the test waited 15 s for the link to leave the list.
- (nit) tasks.js editTask: the prompt textarea had no maxlength. The server keeps 20000 characters (api/lib/tasks.js:124) and cut the rest silently. (test: test/ui/tasks.test.js 'the editor checks the name, what it should do, the time and the days, and asks for an API key' (extended: a 23205-character text is typed and the box keeps its first 20000 characters); failed before the cure: true)
  How: The prompt field now has attrs: { maxlength: 20000 }, which ui/editor.js applies to the textarea, matching the name's maxlength 80. Before: the box held all 23205 characters.

### Not fixed

- none

### Checks

Lint (eslint with scratchpad/split/eslint.config.js on web/app): 0 errors, 5 warnings. The warnings are the old ones in chat/versions.js, core/providers.js, features/visuals.js and features/voice.js, none of them changed here.
Arch (node --test test/arch.test.js): 10/10.
Unit (node --test test/unit/*.test.js): 233/233.
Red run on the code before the cure (new and changed tests, by name pattern, files data, tasks, computer-page): 8 tests, 3 pass, 5 fail. Each of the five failed for the reason its finding gives.
Green run, same pattern: 8/8.
Group browser files together, concurrency 2: 66/66 (computer-page 20, data 21, tasks 25). At base-3 the earlier builder had data+tasks 37/38 (a tasks focus test timed out under load and passed alone) and computer-page 18/18.
Other files that open the changed screens or pull news, concurrency 2: 297 tests, 282 pass, 1 fail, 1 skip, 13 todo. Files: settings-save 24, menus 28+1 fail, controls 11, sandbox-chat 69 + 5 todo + 1 skip, server-work 4, settings-doors 22, mask-leaks 20, sidebar 72 + 8 todo, keyboard 15, core-events 8, and 9 tests the counter could not map to a file, all passing.
The one fail is menus.test.js 'opening another chat paints the list, the conversation, the pills and the canvas again': the pretend service's automatic title 'Test chat' arrived after the test had named the chat 'Tulips'. This is the race that todo 230 already describes, and nothing I changed is involved. menus.test.js alone three times: 30/30 each. It passed at base in the earlier builder's run.
The 13 todos all still fail for their own reasons, so none becomes a real test.
env-editor, vault-safety, vault, start (they pull news; two delete chats): 46/46.
git merge-tree of fix-2b-lists with fix-2b-access and with fix-2b-kb-lock: both clean.

### Report

Round 2 of the 2b lists group is done: all five findings are closed, each with a test that failed before the cure and passes after it. Everything is in one commit on fix-2b-lists, 120fbb7. Nothing was pushed or merged, and no other worktree was touched.

Fixed:
1. (should) Storage, Open of a chat that has gone. Test: data.test.js 'Storage: a chat that went since the page was drawn is not opened, downloaded or deleted: the page says so, and counts again without it'. It failed before: Settings closed onto the missing chat, with the focus in the message box. Now Settings stays open, the page says 'This chat was deleted.' and counts again without that chat, and the focus goes to the next row.
2. (should) Settings > Computer > Running now, Open chat of a chat that has gone. Test: computer-page.test.js 'Open chat of a sandbox whose chat went meanwhile says so, and Running now asks the server again'. It failed before (no message; Settings closed onto an empty screen). Now the chat is checked when the button is pressed: the page gives the message and asks the server again, and the focus goes to Refresh.
3. (nit) No feedback from Archived Move out and Delete, or from Storage Download and Delete. Tests: data.test.js 'Archived chats: Move out of archive and Delete of a chat that went while the list was in use say so, as its Open does', plus the Download and Delete rounds of the Storage test. They failed before. The shared cause is cured once per list: one gone() in archived.js and one in storage-page.js serve every row action. The list is redrawn without the chat and the message shows after that.
4. (nit) A delete pulled from another device never told Shared links. Test: data.test.js 'A shared chat that another device deleted leaves the list of links once its news is here', with a real second device. It failed before. web/app/core/sync.js takeNews now emits 'chats-deleted' with the chats the pull actually removed. As the checker warned, links are not filtered by app.chats, because a relock empties that list without going through takeDelete.
5. (nit) The box for what a task should do had no maxlength. Test: tasks.test.js 'the editor checks the name, what it should do, the time and the days, and asks for an API key', extended. It failed before (the box held 23205 characters). The box now stops at the 20000 characters the server keeps.

Not fixed: none.

File changed outside the group: web/app/core/sync.js. It is the one file changed outside the group: 6 lines in takeNews, which finding 4 cannot be closed cleanly without. fix-2b-kb-lock changes sync.js only in takeSettings and resume, and git merge-tree with both fix-2b-kb-lock and fix-2b-access is clean. 'chats-deleted' has only one listener, shares.js chatsDeleted.

Group files changed: features/archived.js, features/storage-page.js, features/tasks.js, sandbox/settings.js, features/shares.js (comments only), and test/ui/data.test.js, tasks.test.js and computer-page.test.js. ui/dialog.js and ui/chat-menu.js needed no change.

Lines for the merge: none. No wave-3 file or test was edited.

Checks:
- Lint: 0 errors; the 5 old warnings are in files not changed here.
- Arch: 10/10. Unit: 233/233.
- Red run: 8 tests, 5 fail. Green run: 8/8.
- Group browser files: 66/66.
- Other files that open these screens or pull news: 297 tests, 282 pass, 1 fail, 1 skip, 13 todo. The one fail was menus.test.js 'opening another chat paints…' in the batch: the automatic title arrived late under load. That race is already described by todo 230; the file alone passed 30/30 three times. No todo now passes.
- env-editor, vault-safety, vault and start: 46/46.

Seen but not changed (beyond the findings):
- shares.js keeps the deleted chat ids for the whole session. If another device brings such a chat back and shares it again, the new link stays hidden here until a reload. This was already true for deletes made on this device.
- Storage still does not follow the chats while it is open; it now checks when a row button is pressed.
- Shared links still does not redraw while the focus is in it, and does not catch up when the focus leaves.

Outputs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-lists-work2/ (red-1.out, green-1.out, main-1.out, others-1.out, others-2.out, menus-alone-1..3.out, lint-final.out, arch-final.out, unit-final.out, commit-msg.txt).
