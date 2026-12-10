# topbar-canvas

## Build

Committed: true; commits: e1eb502 The title of a chat opens its menu, and the canvas asks before it loses work

### Summary

topbar-canvas is built and committed as e1eb502 on gui-topbar-canvas, on top of base-3 6a2a965. What the package adds:
- The title above the conversation opens the same menu as the chat's ⋯, through the new openChatMenu.
- A Canvas button brings back a closed canvas.
- Opening something new over a canvas with work asks first: add as a new version, show it, or replace it.
- Canvas typing is kept and saved into the chat it was typed in.
- An open edit box survives redraws and server pulls.
- Chat rows take the arrow keys, F2, Delete and right click.
- Code and canvas headers fit a narrow conversation.
All checks pass:
- Browser: 749 tests, 729 pass, 0 fail.
- compare.js: GONE 0, MOVED 54, NEW 59. The two new entries are topTitleBtn and canvasBtn.
The merge needs one change in a file of the data package: remove the todo at test/ui/sidebar.test.js:198. That test passes with this package.

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings. These are the same 5 as on base-3, in chat/versions.js, core/providers.js, features/visuals.js and features/voice.js; none are in this package's files.
arch (test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (test/unit/*.test.js): 233 tests, 233 pass, 0 fail
api + runner (api/test, api/test/unit, runner spec + egress): 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo
browser, whole set (test/ui/*.test.js, --test-concurrency=2): 749 tests, 729 pass, 0 fail, 0 cancelled, 1 skipped, 19 todo. No timeouts. base-3 had 727 tests and 707 pass; the difference is the 22 tests this package adds.
browser, the 3 new files run alone after the last test-only edits (line wraps and one added test): 21 tests, 21 pass, 0 fail
scratch copy with the Line for the merge (sidebar.test.js with the todo at :198 removed): 82 tests, 75 pass, 0 fail, 7 todo

```

### Deviations

- 'Add as a new version' is offered only when the new text is the same kind as the canvas (document and document, or code and code). One canvas has one kind, with its own editor and view or file name and language. Code opened over a document canvas offers only Show and Replace.
- A canvas 'holds work' once it has more than its Start version; typed work ('Your edit') counts. A canvas with only its Start version is replaced without asking, as before. Opening the same text that is on screen only shows the canvas. A call without a clicked button shows the canvas and does not replace it.
- Rename from the title does more than show the sidebar. It closes the sidebar again after Enter or Esc if it had been closed, and gives the focus back to the title. If the list hides the chat, it clears the search, the label filter or another project's filter, or shows archived chats.
- Added focus moves: the Canvas button puts the focus in the canvas (the text box on a computer, the first tool on a phone), and Close the canvas gives it back to the Canvas button.
- In a narrow thread the icon-only code tools get no tooltip. Modes' test/ui/thread.test.js reads innerText plus title and pins 'Copy, Download Word file, Canvas', so a title would break it. The names stay for screen readers.
- Extra CSS in the container query: the row under a reply wraps, and its usage line takes its own row. With the required .act{white-space:nowrap}, that row overflowed next to the open canvas and hid Retry; on base-3 Retry was already half cut off.
- Delete and right click work on project rows as well as chat rows, because both use the shared menuOnRow. Delete on a project asks 'Delete this project?'.
- Send in an edit box that was kept during a reply waits until the reply is finished and shows the 'Wait until the reply is finished' toast. The box now outlives the redraws a reply causes, so this check is needed.

### Tests changed

- test/ui/menus.test.js 'opening another chat paints the list, the conversation, the pills and the canvas again': screen() now also checks whether #canvasBtn shows. Two steps were added: close the Roses canvas, then check the button shows for Roses and not for Tulips. The test now waits for each new chat's automatic name before giving its own name (helper named(), used in openRoses and for Tulips). It had been reported flaky: 'Test chat' instead of 'Tulips'.
- test/ui/menus.test.js new test 'the list with the keyboard: the arrow keys go from row to row, F2 renames a chat, Delete asks first'
- test/ui/menus.test.js new test 'a right click on a row opens the menu of that row at its ⋯, not the menu of the browser'
- test/ui/topbar.test.js (new): 6 tests
- test/ui/canvas.test.js (new): 10 tests
- test/ui/thread-redraw.test.js (new): 5 tests

### Files outside the package

- web/app/ui/versions.js

### Gone

- none

### Flaky

- none

### Unfinished

- canvas-wrong-chat, the cut-off part: a rewrite that stops at the length limit still replaces the canvas. Keeping it out needs the stop reason from chat/api.js, which the backlog assigns to CANVAS-VOICE after SEND.
- Line for the merge, still to apply: remove the todo option from test/ui/sidebar.test.js:198. The data package owns that file in this wave.

### Builder report

# topbar-canvas: the chat menu from the title, a Canvas button, and canvas work that is kept

- **Commit:** `e1eb502` ("The title of a chat opens its menu, and the canvas asks before it loses work") on `gui-topbar-canvas`, on base-3 `6a2a965`.
- **Worktree:** `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/topbar-canvas`.
- **Size:** 9 files against base-3, +1030 −67 lines.
- **Scratch:** `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/topbar-canvas/` holds the logs, the inventory, compare.txt, the screenshots and the scripts.

## What was built

### The title opens the chat menu (main-open-chat-menu)
- **Markup:** in `index.html`, `span#topTitle` is wrapped in `<button type="button" id="topTitleBtn" class="top-title" aria-haspopup="menu" aria-expanded="false">`. `ui/thread.js` adds the chevron (`I.chev`) at load.
- **The menu:** `ui/sidebar.js` exports `openChatMenu(chat, anchor)`. It builds the lines from the list main.js gives to `setChatMenu` (helper `chatLines`), the same list the ⋯ of a row uses. The ⋯ menu itself is unchanged.
- **Wiring:** `ui/thread.js` wires `#topTitleBtn` once, at module load, to `openChatMenu` for the open chat.
  - `paintTop` only sets the text, the tab title and `disabled`.
  - The button is disabled when no chat is open and in a private chat.
  - CSS makes the disabled button look like plain text: default cursor, no chevron. On the start screen it is hidden, as `#topTitle` already was.
  - `#topTitle` keeps its text and the tab keeps its title.
- **Rename from the title:**
  - It opens a closed sidebar, over the chat on a phone.
  - If the list does not show the chat, it first clears the search, the label filter or another project's filter, or shows archived chats.
  - Then it opens the inline name box.
  - After Enter or Esc, a sidebar that was closed closes again and the focus goes back to the title.
- **main.js:** unchanged. No export is named `wire…`, and the arch test passes.

### The Canvas button
- **Markup:** in `index.html`, `<button type="button" class="btn btn-small" id="canvasBtn" hidden>` sits right after `#planBtn`.
- **Wiring:** `features/canvas.js` wires it once, at module load. A click does what `/canvas` does, then puts the focus in the canvas.
- **Painting:** `paintCanvas` calls `paintButton`, which only sets the button's content (icon + "Canvas"), its title and `hidden`.
  - The title reads like `Show the canvas: Notes on trees, 3 versions`.
  - The button shows while the open chat has a canvas that is not in view.
  - On a phone (max-width 820px, the app's `isSmall`) it shows only the icon; its name stays for screen readers.
- **Close:** "Close the canvas" moves the focus to the button when the focus was inside the canvas.

### The canvas asks before it loses work (conversation-canvas-keep-work)
`openCanvas(chat, what, at)` first saves any pending typing. Then:
- **Same text as on screen:** it shows the canvas.
- **No canvas, or only its Start version:** it opens the new text without asking, as before.
- **Work in the canvas, opened from a button:** a menu opens at that button:
  - heading: `The canvas holds “Notes on trees” (3 versions)`
  - `Add as a new version`: note "From the reply"; offered only when the kinds match
  - `Show the canvas`
  - `Replace the canvas`: danger, with the sub-line `Its 3 versions are removed`

Each line acts on the chat as it is when picked, looked up by id. Three kinds of button pass themselves as the anchor:
- the Canvas button of a code block
- the Canvas button of a document card
- "Open in canvas" under a reply

Copy in the canvas now shows the check mark: it uses `copyText(text, button)`.

### Narrow labels (conversation-narrow-labels): CSS under `/* ==== topbar-canvas ==== */`
- **No breaks inside words:** `.code-tools button,.act{white-space:nowrap}` and `.code-head{flex-wrap:wrap;gap:4px 8px}`; the tools stay at the right.
- **Narrow thread:** `.thread{container:thread / inline-size}` with `@container thread (max-width:520px)`:
  - The secondary code tools (Run, Copy, Download, Canvas) show only their icon; their names stay for screen readers.
  - "Download Word file" keeps its words.
  - The file name wraps, so it stays whole with its extension.
- **Phone (max-width 820px):**
  - The canvas title gets its own line.
  - The canvas tools show only their icons.
  - The Canvas button shows only its icon.
- The `.top-title` styles are under the same marker.

### Backlog items
1. **canvas-typing-lost**
   - Pending typing is held as `{chatId, ta, timer}`.
   - `canvasFlush()` saves it into the canvas of that chat. Every place that reads or redraws the canvas calls it first:
     - drawing: `paintCanvas`
     - opening and asking: `openCanvas`, `canvasAsk`, `canvasNote`, `canvasWords`
     - the header controls: Copy, Download, the version buttons, Preview/Edit and Close
   - `paintCanvas` skips a repaint when nothing the canvas shows has changed.
   - When it does repaint, it keeps:
     - the cursor, selection and scroll of the text box
     - the change request being typed, in the same chat
     - the focused header control
2. **canvas-wrong-chat**, the part in this package's files
   - `canvasSave(chat, …)` saves into a given chat, and typing is saved into the chat of the box.
   - The busy state is kept per chat id.
   - After the answer arrives, `canvasAsk` looks its chat up again by id, and uses the selection only when the box belongs to that chat.
3. **sync-echo-redraw**, the thread part
   - `renderThread` keeps an open edit box for the same chat: its place, its text, the focus, the selection and both scroll positions.
   - This holds when a pull replaces the chat object, both for this device's own echo and for a newer copy from another device.
   - `ui/versions.js` (outside the package) gained three things:
     - the box removes itself on Cancel, Esc and Send
     - Send finds the chat again by id
     - Send waits while a reply is being written, with the toast that Edit message already uses
4. **sidebar-keys**
   - On a row, ArrowDown and ArrowUp go to the next or previous row.
   - F2 renames the chat.
   - Delete runs the Delete line of the row's menu, which asks first.
   - A right click opens the row's menu at its ⋯.
   - All of these work on project rows too.

### Extras
- **Todo sidebar.test.js:198:** `ui/sidebar.js` now redraws the list on `sync-state-changed` when the sync state differs from the one the list was drawn with. The test already passes in the full run (it shows as "ok … # TODO"). Removing the todo is under "Lines for the merge".
- **2b review nit composer-menus 10:** `renderThread` sets `aria-busy` only for the chat whose reply is being written. The test uses the TF11 text and is in thread-redraw.test.js.
- **exports.test.js :86 and :101:** still pass; the whole file passes in the full run.

## Deviations and why
- **"Add as a new version" only for the same kind.** A canvas has one kind:
  - a document has its editor and Preview
  - code has its file name, language and Tab handling

  Code opened over a document canvas therefore offers only Show and Replace.
- **When a canvas "holds work":** when it has more than its Start version. A version saved from typing ("Your edit") counts, and so does a rewrite. Opening the exact text on screen only shows the canvas. A call without a clicked button shows the canvas and does not replace it.
- **Rename from the title does more than the spec says.** It closes the sidebar again after Enter or Esc and gives the focus back to the title. It also clears a search or filter that hides the chat, so the name box can be seen.
- **Focus moves.** The Canvas button puts the focus into the canvas (the text box on a computer, the first tool on a phone), and Close gives it back to the Canvas button. Without this, the focus would be lost when the button hides itself.
- **No tooltip on icon-only code tools.** In a narrow thread these tools get no `title`. Modes' `test/ui/thread.test.js` reads `innerText` plus the title and pins 'Copy, Download Word file, Canvas', so a title would break it. The names stay for screen readers.
- **Extra container-query CSS for the row under a reply.** `.msg-actions{flex-wrap:wrap}`, and the usage line takes its own row.
  - Why: with the required `.act{white-space:nowrap}`, that row overflowed next to the open canvas and hid Retry.
  - Probe on this branch before the fix: the thread's right edge was at 691 and Retry at 697–763.
  - On base-3, Retry was already half cut off: Retry at 627–693, usage at 703–750.
  - After the fix every item is inside the thread, and the canvas test asserts it.
- **Delete and right click on project rows.** Both work there too, through the shared `menuOnRow`; Delete asks 'Delete this project?'. The new menus tests cover this.
- **Send in a kept edit box waits during a reply.** The box now survives the redraws a reply causes, so this check is needed.

## Tests changed
### test/ui/menus.test.js
- **'opening another chat paints the list, the conversation, the pills and the canvas again'** (the test the spec points to at :313):
  - `screen()` now also checks whether `#canvasBtn` shows.
  - Two steps were added: close the Roses canvas, then check that the button shows for Roses and not for Tulips.
  - Before giving a new chat its own name, the test now waits for the chat's automatic name. The helper is `named()`, used in `openRoses` and for Tulips. Earlier builders reported this test as flaky, showing 'Test chat' instead of 'Tulips', because the automatic name arrived after the test's own. The wait in `openRoses` only runs once, when Roses is first made, inside this test.
- **New:** 'the list with the keyboard: the arrow keys go from row to row, F2 renames a chat, Delete asks first'.
- **New:** 'a right click on a row opens the menu of that row at its ⋯, not the menu of the browser'.

### New files
- **test/ui/topbar.test.js** (6 tests):
  - the 4 tests the spec names
  - 'on a phone, Rename from the title opens the list over the chat and closes it after the new name'
  - 'the page logged no errors'
- **test/ui/canvas.test.js** (10 tests):
  - the 5 tests the spec names
  - 'typing in the canvas is kept, with the cursor, when the page is drawn again at once'
  - 'typing in one chat and opening another within the pause keeps the text in the first chat'
  - 'a change asked in one chat lands in that chat when another chat is open by then'
  - 'the canvas on a phone has its title on a line of its own and its tools as icons'
  - 'the page logged no errors'
- **test/ui/thread-redraw.test.js** (5 tests):
  - 'an open edit box keeps what was typed and the cursor when the server sends the chat back'
  - 'Esc and Cancel close the box, and another chat does not show it'
  - 'the thread is busy only while it shows the chat whose reply is being written' (the TF11 text)
  - 'an edited question is sent only once the reply in its chat is finished'
  - 'the page logged no errors'

The new tests were checked against code without the fix, in scratch copies:
- Tests 1 and 3 of thread-redraw failed against base-3's thread.js and versions.js.
- Test 4 failed with the Send check removed.

No other existing test was changed. sidebar.test.js appears only under "Lines for the merge".

## Files outside the package
- **web/app/ui/versions.js** is from an earlier wave, and no wave-3 package owns it. `editMessage` changed in three ways, all needed for sync-echo-redraw:
  - Cancel, Esc and Send remove the box with `close()`, because the thread now keeps the box while it redraws.
  - Send finds the chat again by id (`app.chats.find`), because a pull replaces the chat object.
  - Send waits while a reply is being written.
- **index.html** is shared. This package changed only the markup and the CSS under its marker, as its shared line allows.

## compare.js output
Compared against `ux/inventory-before.json`, with the renames.json from merge-2b:
```
GONE: in no screen any more (0)
MOVED or also elsewhere (54)
NEW (59)
  button topTitleBtn   (in: main screen)
  button canvasBtn   (in: main screen, a chat: the main screen)
```
- **MOVED:** the 54 lines are identical to base-3's.
- **NEW:** base-3's 57 plus the two buttons above. In a chat, the title button is listed under the chat's title ("button Test chat").
- **Counts:** main screen 16 → 18; a chat 54 → 29 (base-3: 27).

Nothing is GONE. The full output is in `ux/build/topbar-canvas/compare.txt`.

## Checks
| Suite | Result |
|---|---|
| lint (eslint web/app) | ✖ 5 problems (0 errors, 5 warnings) |
| arch (test/arch.test.js) | 10 tests, 10 pass, 0 fail |
| unit (test/unit) | 233 tests, 233 pass, 0 fail |
| api + runner (api/test, api/test/unit, runner spec + egress) | 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo |
| browser, whole set (`--test-concurrency=2`) | 749 tests, 729 pass, 0 fail, 0 cancelled, 1 skipped, 19 todo |
| browser, the 3 new files alone | 21 tests, 21 pass, 0 fail |
| scratch copy with the Line for the merge, sidebar.test.js | 82 tests, 75 pass, 0 fail, 7 todo |

- **lint:** the 5 warnings are the same as on base-3, in chat/versions.js, core/providers.js, features/visuals.js and features/voice.js.
- **browser, whole set:** base-3 had 727 tests and 707 pass; the 22 new tests account for the difference. No test timed out and none needed a second run.
- **browser, 3 new files alone:** this run came after the whole-set run. In between, the only changes were test-only: wrapped long lines in the three new files, and one added test in thread-redraw.

## Flaky tests
None in this round. The two tests reported flaky before both passed:
- 'opening another chat paints the list, the conversation, the pills and the canvas again' now waits for the automatic name.
- 'agents of one round show as answering at the same time, then answered, under a round heading' passed.

## Not finished
- **canvas-wrong-chat, the cut-off part.** A rewrite cut off at the length limit (stop_reason max_tokens, finish_reason length, Responses incomplete) still replaces the canvas. Keeping it out needs the stop reason from chat/api.js. The backlog assigns this to CANVAS-VOICE, after SEND.

## Lines for the merge
**test/ui/sidebar.test.js:198** (the data package owns this file in this wave): remove the todo option.
```diff
-test('an account without chats says from the first moment that chats are kept on the other devices as well', { todo: 'the list is drawn before the page knows who is signed in, and not again when it does' }, async () => {
+test('an account without chats says from the first moment that chats are kept on the other devices as well', async () => {
```
This was tested in a fresh scratch copy of the final files, where the test passes and sidebar.test.js gives 82 tests, 75 pass, 0 fail, 7 todo. No other file of a wave-3 package needs a change.

## Wave-2b defects not fixed
No wave-3 package owns these, and none are in this package's files:
- computerEntry's `right: ' '` (sandbox/menu.js:30)
- Home and End in menus
- 'chats-deleted' from deleteChat
- the focus on '+ New task' in an empty list
- `.pn-row` in the door flash of ui/settings-pages.js
- the takeChat race in core/sync.js

## Notes
- **Stale test hook.** `window.__sl.chats` in the test hook (testhook.js) is set once through Object.assign. After `app.chats` is reassigned, for example by deleteChat, it holds an old array. The new tests use `window.__sl.app.chats`.
- **Container query.** `.thread` is now a size container. A probe confirmed that `.vis.is-max{position:fixed}` still works.
- **Private chat tab title.** The tab still shows the name of a private chat (sidebar.test.js todo :861). The spec says "#topTitle keeps its text and the tab title", so this package leaves it.
- **Canvas footer on a phone.** The placeholder of the canvas footer is cut off on a phone. This was already so on base-3 and was not touched.

## Screenshots
- **`ux/build/topbar-canvas/shots/`:** 32 files, `{desk,phone}-{dark,light}-01…08`, at 1280x860 and 390x844, deviceScaleFactor 1:
  - title-and-canvas-button
  - title-menu
  - rename-from-title
  - canvas-replace-question
  - canvas-open-code-heads
  - canvas-copied
  - code-heads (390 wide)
  - private-chat-title
- **`ux/build/topbar-canvas/standard/`:** the 60 standard shots from `ux/shots.js`.

Each was opened with Read and compared with `ux/before`:
- the ⋯ menu is unchanged, and the title menu has the same lines
- the title has gained a chevron
- the start screen is unchanged
- next to the canvas, the row under a reply wraps and Retry stays in view

## Check

Verdict: pass

### Issues

- **should** web/app/ui/thread.js:26 (paintTop), with web/app/ui/chat-menu.js:21 and :35
  Archiving or deleting the open chat from the title menu loses the keyboard focus. The menu, or the Delete confirm dialog, gives the focus back to #topTitleBtn. Then toggleArchive or deleteChat sets currentId to null and calls renderAll, so paintTop disables the title button, and `.main.is-home .top-title{display:none}` hides it. The focus falls to <body>. How it shows: a keyboard or screen-reader user who archives or deletes a chat from the title ends up nowhere, and the next Tab starts at the top of the page. The same actions from the row's ⋯ leave the focus in the list. Seen in a probe at 1280x860: Enter on the title, then Archive, gives activeElement BODY; Delete, then 'Delete chat', also gives BODY.
  Fix: In paintTop, note whether titleBtn has the focus before setting `disabled`. When it becomes disabled or hidden, move the focus the way the dialog rule does: #input on a computer, nothing on a phone. For example: `const had = document.activeElement === titleBtn; titleBtn.disabled = !c || !!c.private; if (had && titleBtn.disabled && !isSmall()) $('input').focus();`. Add a check to topbar.test.js that Archive and Delete from the title leave the focus on the message box.
- **should** web/app/features/canvas.js:75 (doc block's Canvas button) and web/app/ui/markdown.js:45 (copyButton); CSS at index.html:1078-1080
  Some tools become icon-only and have no tooltip. In a narrow thread (on a phone, or next to the open canvas on a computer) the container query reduces the secondary tools to icons. Run, Download and the code Canvas keep their titles. The Copy of every code block and the document card's Copy and Canvas have no title or aria-label. The finding conversation-narrow-labels named this risk: 'Check that every tool has a title/aria-label; the document card's Copy and Canvas need one added.' How it shows: with the canvas open on a computer, pointing at these icons shows no tip, and the document card's canvas icon has no label for mouse users. Screen-reader names survive through the sr-only spans. The reason given for leaving this out (modes' thread.test.js:75 pins 'code.doc-card | Copy, Download Word file, Canvas') does not block it: a Line for the merge can change that expectation.
  Fix: Add `title: 'Open in the canvas to edit with Sleutel'` to the doc button in canvasBlock (canvas.js:75). Give copyButton a title such as 'Copy' (markdown.js:45): a one-line change outside the file list, named in the report. Under Lines for the merge, give the new expected strings of thread.test.js:73-77 (for example 'Copy (Copy)' and 'Canvas (Open in the canvas to edit with Sleutel)'). In canvas.test.js 'narrow code headers keep their labels on one line', also assert that every icon-only tool has a title.
- **nit** web/app/features/canvas.js:37 and :42 ('same' check); addVersion :93-97
  'Add as a new version' is offered for code in another language, and the canvas keeps its old title, lang and file. Probe: a python canvas 'file-1.py' with 2 versions; Canvas on a ```js block, then Add as a new version. Result: the versions end with console.log("elms"), title and file stay 'file-1.py', lang stays 'python'. How it shows: Download saves the JavaScript as file-1.py, and a change request tells the model it edits a 'code file (python)'.
  Fix: For code, offer the line only when the language (or the file extension) matches, e.g. `same = cv.kind === k && (k !== 'code' || (cv.lang || '') === (what.lang || ''))`. Otherwise offer only Show and Replace, as for a document over code.

### Checker checks

Worktree gui/topbar-canvas, commit e1eb502, diffed against base-3 (6a2a965). Nothing in the worktree was edited.

1. Spec: met.
- Title menu: #topTitleBtn opens openChatMenu, built from the same chatLines list as the row's ⋯. Rename shows the sidebar and its name box; Enter or Esc closes the sidebar again and gives the focus back to the title. The title is disabled and plain on the start screen and in a private chat.
- #canvasBtn: text 'Canvas', title 'Show the canvas: <title>, N versions', icon-only at 820px and below, hidden while the canvas is in view, wired at module load (no wire* export).
- Replace menu: heading, the three lines, the sub text and danger flag are exact. Copy in the canvas shows the check mark.
- CSS rules and the 520px container query are as specified.
- Backlog items canvas-typing-lost (canvasFlush), canvas-wrong-chat (canvasSave by chat id, busy per chat), sync-echo-redraw (the open edit box is kept), sidebar-keys (arrows, F2, Delete asks first, right click), aria-busy only for the streaming chat, and the empty-list text after sign-in: all present and tested.
- One deviation, with a sound reason: a canvas holding only its start version is replaced without a question, because its text is still in the chat. This is documented and tested.

2. Nothing lost: inventory.js and compare.js against ux/inventory-before.json give GONE 0, MOVED 54 (same as base-3) and NEW 59 (base-3's 57 plus topTitleBtn and canvasBtn). renames.json is the same as merge-2b's.

3. Correctness probes (scripts in verify/):
- Long titles end in an ellipsis next to Canvas at 1280 and 390.
- position:fixed inside #thread (Full screen) still covers the viewport under the container query.
- Canvas typing keeps its text, focus and caret through renderAll and a pull.
- Esc in the canvas menu gives the focus back to its button.
- The three issues above were each reproduced.
- Rename from the title finished by a click elsewhere leaves the sidebar open; this is by design, since only Enter and Esc close it.
- No console errors in the probes.

4. Rules:
- CSS only under its own marker; markup exactly as the plan's shared line.
- No new modules, so no preload lines are needed. Arch is green and KNOWN_UPWARD is unchanged. The thread.js–sidebar.js import cycle stays in one layer and is used only in handlers.
- ui/versions.js is not in the package's file list: 13 lines, needed so Cancel and Esc close the kept edit box. It must stay named in the report.
- Tests were only added or extended: menus.test.js waits for the automatic title, and no check was removed.
- No real keys; git diff --check is clean; the commit trailers are present.

5. Runs:
- lint: 0 errors, 5 warnings (the same as base-3).
- arch: 10/10.
- unit: 233/233.
- api and runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo (as base-3).
- Package browser files (topbar, canvas, thread-redraw, menus) at --test-concurrency=2: 53/53 pass.
- Whole browser set, run once at --test-concurrency=2: 750 tests, 730 pass, 0 fail, 0 cancelled, 1 skipped, 19 todo. No timeouts and no flaky tests.
- sidebar.test.js:198 ('an account without chats says from the first moment…') now passes under its todo marker. The removal of that marker belongs under Lines for the merge, because sidebar.test.js is data's file.

Logs and probes are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/topbar-canvas/verify/.

## Fix round

Commits: e989196431680372b700730417d10d5ed20e6393 Archive or Delete from the title keeps the focus, and narrow code tools have tips

### Fixed

- should, web/app/ui/thread.js:26 paintTop (with chat-menu.js:21/:35): Archive or Delete of the open chat from its title lost the focus. paintTop now notes whether the title had the focus before it sets disabled. If the title ends up disabled or hidden, paintTop blurs it, then focuses #input on a computer and nothing on a phone (the same rule as a closing dialog). Proved by test/ui/topbar.test.js 'Archive and Delete from the title give the focus to the message box'. Before the cure it failed with the focus on topTitleBtn instead of input.
- should, web/app/features/canvas.js:75 and web/app/ui/markdown.js:45: in a narrow conversation, the Copy of every block and the Copy and Canvas of a document card showed only an icon with no tip. Fixes: the document Canvas now has the title 'Open in the canvas to edit with Sleutel'. copyButton(raw, title) now takes a tip: 'Copy the code' for a code block, 'Copy the text' for a document card. markdown.js is outside the file list and is named in the report. A cheap extra: the canvas version arrows got the tips 'Previous version' and 'Next version'. Proved by test/ui/canvas.test.js 'narrow code headers keep their labels on one line', which checks the title of every icon-only tool on a phone and next to the open canvas; before the cure these were ''. Also by 'the canvas on a phone has its title on a line of its own and its tools as icons', which checks that each tip equals the tool's name. Two modes tests in thread.test.js are marked todo, and their new strings are under Lines for the merge (scratch copy: 6/6 pass).
- nit, web/app/features/canvas.js:37/:42: 'Add as a new version' was offered for code in another language, so a Python canvas named file-1.py took JavaScript and kept the python language. It is now offered only when the file kinds match: the file extension (so javascript and js agree), or else the block language. Otherwise the question offers only Show the canvas and Replace the canvas. Proved by test/ui/canvas.test.js 'code in another language is no new version of the code in the canvas'. Before the cure, the JavaScript block's question offered 'Add as a new version'.

### Rejected

- none

### Checks

```

lint: ✖ 5 problems (0 errors, 5 warnings), the same as base-3. arch: 10 tests, 10 pass, 0 fail. unit: 233 tests, 233 pass, 0 fail. api+runner: 504 tests, 499 pass, 0 fail, 0 cancelled, 3 skipped, 2 todo. Whole browser set, run once at the end with --test-concurrency=2: 752 tests, 729 pass, 1 fail, 0 cancelled, 1 skipped, 21 todo. The 1 fail is flaky: mask-plan-agents.test.js:482 'while the agents discuss the screen shows who is at work, and stopping ends the discussion without a final answer'. Its file passed alone: 140 tests, 134 pass, 0 fail, 6 todo. While working, topbar.test.js + canvas.test.js: 18 tests, 18 pass. Scratch copy with the thread.test.js Lines for the merge: 6 tests, 6 pass. inventory.js: errors []. compare.js: GONE 0, MOVED 54 (the same as base-3), NEW 59 (base-3's 57 plus topTitleBtn and canvasBtn).

```

### Fixer report

# topbar-canvas: fix round

- **Commit:** `e989196` ("Archive or Delete from the title keeps the focus, and narrow code tools have tips") on `gui-topbar-canvas`. It follows the builder's `e1eb502`, on base-3 `6a2a965`.
- **Worktree:** `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/topbar-canvas`.
- **Size:** this round changed 6 files, +97 −17. The whole package against base-3 is 11 files, +1117 −74.
- **Scratch:** `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/topbar-canvas/` holds the logs (`fix-*.log`), `compare.txt`, `inventory.json`, `thread-test-merge.diff`, `merge-copy/`, `shots/` and `scripts/shots-fix.js`.

## Fixed

### 1. Archive or Delete from the title lost the focus (should)
- **Confirmed** by running it. After Archive or Delete from the title's menu, the focus stayed on the title, which was now hidden and disabled; the checker's probe saw BODY. The cause: the menu gives the focus back to the title, then `renderAll` disables the title and the start screen hides it.
- **Cure** in `web/app/ui/thread.js` `paintTop`:
  - Before setting `disabled`, it notes whether the title has the focus.
  - If the title is then disabled or not shown, it blurs it. On a computer the focus then goes to the message box (`#input`).
  - On a phone the focus goes nowhere, so the keyboard stays down. This is the same rule as when a dialog closes.
- **Test:** `test/ui/topbar.test.js` 'Archive and Delete from the title give the focus to the message box'. It picks the lines with the keyboard, using the new helper `pickByKeys`.
  - Archive of 'Asters' leaves the focus in `input`.
  - Delete of 'Irises' asks 'Delete this chat?'. Tab goes to `cfYes`, Enter deletes the chat, and the focus is in `input`.
  - On a phone, Archive of 'Poppies' leaves the focus outside `input`.
  - Before the cure the test failed: the focus was on `topTitleBtn`.

### 2. Icon-only tools without a tip in a narrow conversation (should)
- **Confirmed.** When the thread is 520px or narrower (a phone, or next to the open canvas), some tools show only their icon and had no `title`: the Copy of every block, and the Copy and Canvas of a document card.
- **Cure:**
  - `web/app/features/canvas.js` `canvasBlock`: the Canvas of a document card now has the title 'Open in the canvas to edit with Sleutel', as the Canvas of code already had.
  - `web/app/ui/markdown.js` (outside the file list): `copyButton(raw, title)` now takes a tip. A code block passes 'Copy the code' and a document card passes 'Copy the text'. I chose these over the suggested 'Copy' because they say what gets copied, the way 'Download file-1.py' names its file.
  - A cheap extra in `canvas.js` `paintCanvas`: the two arrows between canvas versions show only icons everywhere. They now have their names as tips: 'Previous version' and 'Next version'.
- **Tests:**
  - `test/ui/canvas.test.js` 'narrow code headers keep their labels on one line' now reads the tip of every tool that shows only its icon. It does this on a phone and next to the open canvas. It expects `['Run this Python code in your browser', 'Copy the code', 'Download file-1.py', 'Open in the canvas to edit with Sleutel', 'Copy the text', 'Open in the canvas to edit with Sleutel', 'Copy the code', 'Download trees-and-their-leaves.js', 'Open in the canvas to edit with Sleutel']`. Before the cure, the Copy and document-Canvas tips were ''.
  - `test/ui/canvas.test.js` 'the canvas on a phone has its title on a line of its own and its tools as icons' now also expects each header tool's tip to equal its name.
  - Two tests in modes' `test/ui/thread.test.js` check the old strings. In this branch they carry a todo option. Their new strings are under "Lines for the merge" and were tested in a scratch copy.

### 3. 'Add as a new version' offered for code in another language (nit)
- **Confirmed** by running it. The canvas held Python (`file-1.py`, 2 versions), and the Canvas of a JavaScript block offered 'Add as a new version'. After that, the canvas kept the name `file-1.py` and the language python while it held JavaScript. Download would then save JavaScript as `file-1.py`.
- **Cure** in `canvas.js` `openCanvas`: code becomes a new version only of code of the same kind of file. The kind is the file's extension, so `javascript` and `js` blocks agree (both `.js`). Without an extension it is the block's language. For other code, the question offers only Show the canvas and Replace the canvas.
- **Test:** `test/ui/canvas.test.js` 'code in another language is no new version of the code in the canvas'.
  - The question at the JavaScript block offers only Show and Replace.
  - The question at a second Python block offers 'Add as a new version'. Picking it adds `print("elms")` as version 3 ('From the reply'), still under `file-1.py`.
  - Before the cure, the first question offered 'Add as a new version'.

## Rejected
None. All three issues were real.

## Checks
| Suite | Result |
|---|---|
| lint | ✖ 5 problems (0 errors, 5 warnings), the same 5 as base-3 |
| arch | 10 tests, 10 pass, 0 fail |
| unit | 233 tests, 233 pass, 0 fail |
| api + runner | 504 tests, 499 pass, 0 fail, 0 cancelled, 3 skipped, 2 todo |
| browser, whole set, once at the end (`--test-concurrency=2`) | 752 tests, 729 pass, 1 fail, 0 cancelled, 1 skipped, 21 todo |
| mask-plan-agents.test.js alone, for the 1 fail | 140 tests, 134 pass, 0 fail, 6 todo |
| topbar.test.js + canvas.test.js, while working | 18 tests, 18 pass, 0 fail |
| scratch copy with the thread.test.js Lines for the merge | thread.test.js: 6 tests, 6 pass, 0 fail |

- **Test count:** the whole set has 3 more tests than in the build round (752 against 749). Two are the new tests of this round. The third is 'an edited question is sent only once the reply in its chat is finished', which the builder added after its whole-set run.
- **todo is 21:** base-3's 19, plus the two thread.test.js tests marked in this round. sidebar.test.js:198 is one of the 19, and it passes ('ok … # TODO').
- **Timeouts:** none.

## Flaky tests
- **`test/ui/mask-plan-agents.test.js:482`** 'while the agents discuss the screen shows who is at work, and stopping ends the discussion without a final answer'.
  - In the whole set it read 'Round 1 of 2 · Analyst, Critic and Pragmatist are answering… 0:00' where it expects round 2.
  - The test reads that line once, right after the pretend service saw the three requests of round 2. Under load the page had not drawn round 2 yet.
  - Run alone with its file, it passed.
  - The file belongs to modes, and this package does not touch the agents.

## What was built in this round, per part of the spec
- **main-open-chat-menu:** Archive and Delete from the title keep the focus in the page (fix 1).
- **conversation-narrow-labels:** every tool that shows only its icon has a tip (fix 2).
- **conversation-canvas-keep-work:** 'Add as a new version' is offered only for the same kind of document or file (fix 3).

Everything else is as in the builder's report.

## Deviations and why
- **Withdrawn:** the build round's "No tooltip on icon-only code tools". The tools now have tips. The expected strings in modes' thread.test.js change through the Lines for the merge.
- **Narrowed:** "'Add as a new version' only for the same kind" now also requires the same kind of file for code. That way the canvas never holds code under a file name of another language.
- **Tip texts:** I used 'Copy the code' and 'Copy the text' instead of the checker's 'Copy' (see fix 2).
- The other deviations of the build round stand.

## Tests changed in this round
- **`test/ui/topbar.test.js`:**
  - New helper `pickByKeys(label, p)`: Enter on the title, ArrowDown to the line, then Enter.
  - New test 'Archive and Delete from the title give the focus to the message box' (fix 1).
- **`test/ui/canvas.test.js`:**
  - New test 'code in another language is no new version of the code in the canvas' (fix 3).
  - 'narrow code headers keep their labels on one line': new helper `tips()` and a `TIPS` list, checked on the phone and next to the open canvas (fix 2).
  - 'the canvas on a phone has its title on a line of its own and its tools as icons': now also reads each header button's `title` and expects it to equal the button's name. This covers the arrows' new tips.
- **`test/ui/thread.test.js`** (modes' file): I only added a todo option to two tests:
  - 'the blocks of a finished reply: their buttons, and the blocks that are shown as something else'
  - 'a block while its reply is still being written can only be copied; once stopped, the reply is whole'

  The reason given is 'Copy and the Canvas of a document have a tip: Lines for the merge of topbar-canvas'. These tests expect the tools without tips. What they check does not change.

## Files outside the package
- **`web/app/ui/markdown.js`** is from an earlier wave, and no wave-3 package owns it. `copyButton` now takes a tip, and `docCard` and `codeFrame` pass one. Fix 2 needs this because the Copy button is drawn here.
- **`test/ui/thread.test.js`** is owned by modes in wave 3. I only added the two todo options, so the set stays green until the merge.
- Unchanged since the build round: `web/app/ui/versions.js`, and `index.html` (markup, and CSS under the marker).

## compare.js output
inventory.js and compare.js were run again. The output went into `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/topbar-canvas/` as `inventory.json` and `compare.txt`. compare.js ran against `ux/inventory-before.json`, with `ux/build/topbar-canvas/renames.json`:
```
GONE: in no screen any more (0)
MOVED or also elsewhere (54)
NEW (59)
  button topTitleBtn   (in: main screen)
  button canvasBtn   (in: main screen, a chat: the main screen)
```
- **MOVED:** the same 54 lines as base-3.
- **NEW:** base-3's 57 plus the two buttons above. This is the same as the build round, because the tips add no new control.
- **Counts:** main screen 16 -> 18; a chat: the main screen 54 -> 29 (base-3: 27).
- **inventory.js errors:** [].

## Screenshots
`scripts/shots-fix.js` added 8 files to `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/topbar-canvas/shots/`: `{desk,phone}-{dark,light}-09-archived-from-title` and `-10-code-other-language-question`, at 1280x860 and 390x844. I opened them with Read:
- **09:** after Archive from the title, the start screen shows with its toast. The script logged the focus in `input` on a computer and on BODY on a phone.
- **10:** the question at the Canvas of a JavaScript block, over the Python canvas, offers only 'Show the canvas' and 'Replace the canvas · Its 2 versions are removed'. The toast from shot 09 still shows here because both shots are taken in one page.

## Not finished
- **canvas-wrong-chat, the cut-off part** (as in the build round): a rewrite cut off at the length limit still replaces the canvas. Fixing it needs the stop reason from chat/api.js. The backlog gives this to CANVAS-VOICE, after SEND.
- **Wave-2b defects not fixed.** No wave-3 package owns them, and none are in this package's files:
  - computerEntry's `right: ' '` (sandbox/menu.js:30)
  - Home and End in menus
  - 'chats-deleted' from deleteChat
  - the focus on '+ New task' in an empty list
  - `.pn-row` in the door flash of ui/settings-pages.js
  - the takeChat race in core/sync.js

## Lines for the merge
1. **test/ui/sidebar.test.js:198** (data's file). This line is from the build round and still applies: remove the todo option.
```diff
-test('an account without chats says from the first moment that chats are kept on the other devices as well', { todo: 'the list is drawn before the page knows who is signed in, and not again when it does' }, async () => {
+test('an account without chats says from the first moment that chats are kept on the other devices as well', async () => {
```
2. **test/ui/thread.test.js** (modes' file), new in this round: remove the two todo options (:68 and :87) and add the tips to six expected strings.

   If modes changed these lines, apply this rule:
   - every Copy of a code block reads 'Copy (Copy the code)'
   - the Copy of a document card reads 'Copy (Copy the text)'
   - the Canvas of a document card reads 'Canvas (Open in the canvas to edit with Sleutel)'
```diff
-test('the blocks of a finished reply: their buttons, and the blocks that are shown as something else', { todo: 'Copy and the Canvas of a document have a tip: Lines for the merge of topbar-canvas' }, async () => {
+test('the blocks of a finished reply: their buttons, and the blocks that are shown as something else', async () => {
@@ :73-77
-    'code | Run (Run this Python code in your browser), Copy, Download (Download file-1.py), Canvas (Open in the canvas to edit with Sleutel)',
-    'vis | Code (Show or hide the code), Full screen, HTML, PNG (Download as a picture) | folded true: Copy, Download (Download file-2.html), Canvas (Open in the canvas to edit with Sleutel)',
-    'code.doc-card | Copy, Download Word file, Canvas',
+    'code | Run (Run this Python code in your browser), Copy (Copy the code), Download (Download file-1.py), Canvas (Open in the canvas to edit with Sleutel)',
+    'vis | Code (Show or hide the code), Full screen, HTML, PNG (Download as a picture) | folded true: Copy (Copy the code), Download (Download file-2.html), Canvas (Open in the canvas to edit with Sleutel)',
+    'code.doc-card | Copy (Copy the text), Download Word file, Canvas (Open in the canvas to edit with Sleutel)',
     'vis.vis-image | Description',
-    'code | Copy, Download (Download app.js), Canvas (Open in the canvas to edit with Sleutel)',
+    'code | Copy (Copy the code), Download (Download app.js), Canvas (Open in the canvas to edit with Sleutel)',
@@ :87
-test('a block while its reply is still being written can only be copied; once stopped, the reply is whole', { todo: 'Copy and the Canvas of a document have a tip: Lines for the merge of topbar-canvas' }, async () => {
+test('a block while its reply is still being written can only be copied; once stopped, the reply is whole', async () => {
@@ :92
-  assert.deepEqual(await blocks(lastReply().locator('.prose')), ['code | Copy', 'code | Copy', 'vis.vis-image | Description']);
+  assert.deepEqual(await blocks(lastReply().locator('.prose')), ['code | Copy (Copy the code)', 'code | Copy (Copy the code)', 'vis.vis-image | Description']);
@@ :98
-    'code | Run (Run this Python code in your browser), Copy, Download (Download file-1.py), Canvas (Open in the canvas to edit with Sleutel)',
+    'code | Run (Run this Python code in your browser), Copy (Copy the code), Download (Download file-1.py), Canvas (Open in the canvas to edit with Sleutel)',
```
I tested this in the scratch copy `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/topbar-canvas/merge-copy` (the final files with these lines): thread.test.js gave 6 tests, 6 pass. The diff against base-3's file (which has no todo options) is in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/topbar-canvas/thread-test-merge.diff`.

No other file of a wave-3 package needs a change.

