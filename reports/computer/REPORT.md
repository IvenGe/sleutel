# computer

## Build

Committed: true; commits: 27bb722 Settings › Computer: the computer, its environments and what runs, on one page

### Summary

I built the package "computer" on branch gui-computer and committed it as 27bb722 (base 322651e). Every check passes. The last whole browser run on the committed code: 494 tests, 467 pass, 0 fail, 1 skipped, 26 todo. compare.js with the renames shows 0 GONE, 26 MOVED and 21 NEW.

What it does:
- Settings › Computer has three sections: Computer, Environments (n) and Running now (n). An environment's row has Use for new chats or the badge Default for new chats, and its other actions sit under 'Options for <name>'. '+ New' holds New environment, From a Git repository, Import and Add ARTEX again. Running now names each sandbox after its chat, the terminal or its shared workspace. Stop, Reset, Remove and Stop all ask first, and the server's limits are folded under About this server.
- Use for new chats only sets where new chats start. The open chat stays in its environment, and the message says where to change it.
- + › Computer has the new order: Back, then the Computer switch (a menuitemcheckbox), then Terminal, then the way to Settings. After those come the environments 'for this chat and new chats', then New environment and New environment from a Git repository. The note is last.
- Agent programs replace Harnesses.
- Tools › Computer has the same switch and Manage.
- 'When to ask…' opens the choice itself.
- The terminal says it counts as one of your 3 sandboxes.
- On a phone each row takes two lines.

Two fixes I found while testing:
- Settings pulls from sync when it opens, and that redraws the open page. Running now used to blink 'Loading…' each time, and that made one test fail now and then. It now keeps its list until the server answers, and marks itself with aria-busy while it waits.
- The page index is kept working after a redraw.

### Checks

```

lint (eslint web/app): ✖ 5 problems (0 errors, 5 warnings), the same 5 warnings as at the base
arch (node --test test/arch.test.js): # tests 10 # pass 10 # fail 0
unit (node --test test/unit/*.test.js): # tests 181 # pass 181 # fail 0 # skipped 0 # todo 0
api + runner (api/test, api/test/unit, runner spec + egress): # tests 496 # pass 491 # fail 0 # cancelled 0 # skipped 3 # todo 2
browser, whole set (--test-concurrency=3, runner env vars, final committed code): # tests 494 # pass 467 # fail 0 # cancelled 0 # skipped 1 # todo 26
browser, computer-page.test.js + sandbox-chat.test.js (final code): # tests 93 # pass 87 # fail 0 # skipped 1 # todo 5
browser, mask-plan-agents.test.js re-run after one flaky failure: # tests 81 # pass 71 # fail 0 # skipped 0 # todo 10
inventory + compare (with renames.json): GONE 0, MOVED 26, NEW 21

```

### Deviations

- Stop on a running shared workspace asks first ('Stop this workspace?' / 'What runs in it stops. Its files are kept; the next command starts it again.' / 'Stop workspace'). The spec only names questions for Stop all and Remove.
- Remove on the terminal's sandbox has its own text: 'Its files go. The terminal gets a new sandbox at its next command.' The chat text would be wrong there.
- The 'About this server' fold opens by itself when it warns: an environment this server cannot run, or an older server. A fold the person opened stays open when the list is drawn again.
- An older server (no images in its status) gets no rows in Running now. It gets only the note and 'Remove my sandboxes' in the fold, as before.
- Use for new chats saves the open chat's current environment in it when it had none (envId undefined becomes '' or the id), so the chat really stays where it is. Undo focuses the row's 'Options for <name>', because the Use button goes away with the change.
- The Running now count is hidden at 0: the heading reads 'Running now', not 'Running now (0)'.
- The + › Computer line 'Environments, sandboxes and log' has the sub 'Settings › Computer'.
- The switch on Tools › Computer has the id 'computerToolOn'. The one on the Computer page keeps 'sbxOn'.
- A Running now row's detail keeps 'last used HH:MM', next to its state, memory, disk and network.
- CSS under my marker: on a computer, a section's action ('+ New', Refresh, Look for agent programs) stands to the right of its title and description. On a phone it goes under them.
- fillSandbox reuses the heading nodes of the sections it replaces, because the foundation's page index caches heading nodes. Without this the index pointed at removed nodes after a redraw.
- New behaviour, not in the spec: Running now keeps its list while the page is drawn again with Settings open (aria-busy='true' while it asks), and only the newest answer is drawn. Settings opened anew (seen through the dialog's open attribute) starts from 'Loading…'. Reason: openSettings calls SYNC.pull(), whose 'settings-replaced' redraws the open page, so the list blinked and the page could jump. This also caused a flaky failure of a computer-page test.
- sandbox/editor.js is outside my list. I changed two texts there to keep words the same everywhere: the risky choice reads 'Risky only: commands that send data out or delete kept work', and the setup help points to 'Settings › Computer, under Running now' instead of “On the server”.
- compare shows nothing GONE at all. The spec expected the user button to be gone; it is not gone in this branch.
- sandbox.test.js needed no change. The spec suggested checking there that the Computer line is a menuitemcheckbox; sandbox-chat.test.js checks it instead, including that it flips while the menu stays open.
- Some new computer-page test names differ a little from the names the spec suggested; the meaning is the same.

### Tests changed

- test/ui/sandbox-chat.test.js helpers: settings() now waits until Running now has heard from the server (no 'Loading…', no aria-busy). It used to wait for 'Limits of this server', which is now in a fold. New rowMenu(name, line) and rowMenuLines(name) for the 'Options for <name>' menus.
- test/ui/sandbox-chat.test.js 'the + menu has the computer, and switching it on puts a pill under the message box': checks the new order of + › Computer (first 5 lines, last 2) and the heading 'Environment · for this chat and new chats'. The Computer line is a menuitemcheckbox whose aria-checked flips while the menu stays open with the focus on it. The menu reopens on the checked menuitemradio 'Default'.
- test/ui/sandbox-chat.test.js 'with the internet turned off in Settings the sandbox has no network, and the model is told so': turns the internet off and on through Options for Default (lines ['Terminal', 'Turn internet off'], then '…on'). The Default row ends with the badge 'Default for new chats'.
- test/ui/sandbox-chat.test.js 'with "always" in Settings a command waits for the user, and Run lets it go': uses the new option texts. 'When to ask…' now lands on #sbxApprove.
- test/ui/sandbox-chat.test.js 'the question says where the command runs when it is answered, also after a change in Settings': reaches the environment actions through rowMenu.
- test/ui/sandbox-chat.test.js 'Settings lists the sandboxes that run and the limits of the server, and Stop all ends them': rows are named after their chat and have 'Open chat'. The Options lines are ['Setup log', 'Remove'], and the description is 'At most 3…'. The limits show only after opening 'About this server'. Stop all answers its question (title and text checked). '.list-empty' replaces '.pn-note'. Stop all is gone once nothing runs.
- test/ui/sandbox-chat.test.js 'Remove in Settings takes a sandbox away with its files': Setup log and Remove go through Options for the row's name. Remove answers 'Remove this sandbox?', and its texts are checked. Uses '.list-empty'.
- test/ui/sandbox-chat.test.js 'on a server without a sandbox …' and 'on a server whose sandbox does not answer …' (the NO_SANDBOX pair, 'the computer can be switched on, and a command fails with the reason'): Running now's '.list-empty' reads 'The sandbox computer could not be reached.' It used to read 'On the server … could not be reached'.
- test/ui/computer-page.test.js 'Harnesses: what an environment brings and what Detect finds on the sandbox computer, each with a terminal' was renamed 'Agent programs: what an environment brings and what Look for agent programs finds on the sandbox computer, each with a terminal'. It checks the heading counts (1) then (2), the rows '… | in environment “X” · try: … in the terminal', the key text, Options for Claude Code › Edit environment, and that a program of the default environment has no ⋯.
- test/ui/computer-page.test.js 'Computer and Scheduled tasks are two pages, and Shared links is on Data controls': compares section titles without their counts and checks the section ids ss-sbxComputer, ss-sbxEnvs and ss-sbxRunning.
- test/ui/computer-page.test.js: 10 new tests, listed in the report. The helpers are new too: OFFERS with defaults and limits, RUNNING, playStatus, a beforeEach that closes open dialogs, and computer(), which waits for Running now.
- test/ui/env-editor.test.js helpers: computer() waits for #sbxNewEnv. edit(name) goes through 'Options for <name>' › Edit, and foot(label) through + New. focusOn and focusStays prefer aria-label. Every test that edits or adds an environment is affected through these helpers.
- test/ui/env-editor.test.js 'Cancel at Delete “ARTEX”? keeps the editor open with the typed name': the mark is on #sbxNewEnv, and 'Add ARTEX again' is reached through the + New menu.
- test/ui/env-editor.test.js 'over Settings › Computer: Esc asks first, Esc on the question keeps both dialogs, and the focus goes back to Edit' was renamed '…goes back to Options for ARTEX'. Its focusStays('Edit of ARTEX') checks now read 'Options for ARTEX'.
- test/ui/settings-doors.test.js 'after an environment edit or a task's Run, its rows repaint on their new page': opens the editor through Options for Garden project › Edit.
- test/ui/menus.test.js 'Settings: the pages in their groups and what stands on each': the Tools page now lists '## Computer: #setComputerTool'.

### Files outside the package

- web/app/sandbox/editor.js (editor, wave 1; vault-use, wave 4): askText.risky now reads 'Risky only: commands that send data out or delete kept work'; the setup help now says 'reset the workspace in Settings › Computer, under Running now'.
- test/ui/env-editor.test.js (editor, wave 1): the helpers go through 'Options for <name>' › Edit and the + New menu; one test is renamed.
- test/ui/settings-doors.test.js (foundation): it opens the editor through 'Options for Garden project' › Edit.
- test/ui/menus.test.js (foundation; plus-menu-pills, wave 2; topbar-canvas, wave 3): the Tools page lists '## Computer: #setComputerTool'.

### Gone

- none

### Flaky

- test/ui/menus.test.js 'opening another chat paints the list, the conversation, the pills and the canvas again': failed once in a full run. The pretend model named the chat 'Test chat' after the test had named it 'Tulips'. It passed in its re-run and in all 4 later full runs. It does not involve this package's code.
- test/ui/mask-plan-agents.test.js 'while the agents discuss the screen shows who is at work, and stopping ends the discussion without a final answer': failed once in a full run. It read the round-2 step rows before they were drawn. It passed in its re-run (81 tests: 71 pass, 0 fail, 10 todo) and in the other full runs. The file belongs to multi-agent.

### Unfinished

- Look for agent programs runs through detectHarnesses in features/services.js, which belongs to models-keys. It uses session 'terminal' and does not hand back the sandbox (box) it ran in. Running now therefore names that sandbox 'sandbox of one chat', or 'terminal sandbox' when the terminal used the same box. Fixing it needs services.js to return r.box (see Lines for the merge).
- The terminal learns its box from the answer to its first command, and termBoxes is kept in memory only. In two cases its sandbox reads 'sandbox of one chat' in Running now: a terminal closed before that first answer, and a page that is loaded again.

### Builder report

# Package computer: Settings › Computer, + › Computer and Agent programs

- Commit: 27bb722 on branch `gui-computer`. Base: 322651e.
- Worktree: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/computer`.
- `main.js` is unchanged. No stored format changed: `S.sandbox.on`, `env`, `approve` and `internet` keep their values.

## What was built

### sandbox/settings.js (Settings › Computer)

The box draws three sections with `settingSection`.

**Computer** (`ss-sbxComputer`)
- The switch 'Use the computer in chats' (`#sbxOn`), with the fold 'More about this'.
- 'Ask before a command runs' (`#sbxApprove`), with three options:
  - 'Never: the model works on its own'
  - 'Risky only: commands that send data out or delete kept work'
  - 'Always: you approve every command'
- Without a server the switch says 'Needs the Sleutel server.' and the select is left out.
- Both save through `bindField`/`saveSetting`: the foot says 'Saved: …' and offers Undo.

**Environments (n)** (`ss-sbxEnvs`)
- The action '+ New ▾' (`#sbxNewEnv`, aria-label 'New environment'). Its menu: New environment, From a Git repository, Import, and 'Add ARTEX again' (only after ARTEX was deleted).
- Each row has the badge 'Default for new chats' or the button 'Use for new chats', plus 'Options for <name>' (id `sbxOpts-<id|default>`):
  - Default: Terminal, Turn internet off/on. This saves through `saveSetting`, with Undo.
  - Own environments: Terminal, Edit.
- A search shows from 8 rows; the kit does this.

**Running now (n)** (`ss-sbxRunning`)
- Refresh (`#sbxRefresh`), and the line 'At most 3 at a time. A new one replaces the one unused longest: a chat's sandbox goes with its files; a shared workspace keeps its files.'
- Row names:
  - '<env> · sandbox of “<chat title>”'
  - '<env> · terminal sandbox'
  - '<env> · shared workspace'
  - '<env> · sandbox of one chat'
  - 'An environment that was deleted · …'
- A chat's sandbox has Open chat. A running shared workspace has Stop, which asks first.
- Options:
  - Setup log
  - Reset (shared, asks first)
  - Remove, which asks 'Remove this sandbox?' – 'Its files go. The chat stays and gets a new sandbox at its next command.' The terminal's sandbox has its own text.
- Stop all (red, only when something runs, asks first) and Activity log.
- The fold 'About this server': limits and images, environments this server cannot run, and the older-server note with 'Remove my sandboxes'.
- States: 'Loading…', 'The sandbox computer could not be reached.', 'No sandboxes right now. One is made when a command runs.'
- Where the names come from: the chat from `msg.sandboxBox`, the terminal from `termBoxes`.
- Drawn again while Settings stays open, Running now keeps what it shows until the server answers:
  - `aria-busy` marks it meanwhile, and only the newest answer is drawn.
  - When the button that had the focus goes away with the list, the focus goes to Refresh.
  - Settings opened anew starts from 'Loading…'.

**Tools › Computer** (`computerToolSettings`)
- The same switch (`#computerToolOn`).
- The text 'new chats use “X”'.
- Manage, which leads to the Computer page.

### sandbox/envs.js
- `useForNewChats(id, el)` sets only `S.sandbox.env`, through `saveSetting`.
- The computer stays on or off. The open chat stays in its environment.
- The toast reads: 'New chats use “ARTEX”. This chat stays in “Default”: change it in + › Computer.'

### sandbox/menu.js (+ › Computer)
The lines, in order:
1. Back
2. Computer: a menuitemcheckbox; the menu is drawn again and stays open with the focus on it.
3. Terminal
4. 'Environments, sandboxes and log'
5. The heading 'Environment · for this chat and new chats', with the environments as menuitemradio. The menu opens on the checked one.
6. New environment
7. New environment from a Git repository
8. The note

### sandbox/agents.js
- 'Agent programs (n)' with the action 'Look for agent programs'.
- Rows read '<program> | in environment “X” · try: <cmd> in the terminal', with Open terminal. Own environments add 'Edit environment' under Options.
- The key text sits under the list.

### sandbox/tool.js
'When to ask…' goes to `openSettingsAt('sbxApprove')`.

### sandbox/terminal.js
- The note of a sandbox of its own adds 'It counts as one of your 3 sandboxes.'; the number comes from the server.
- `termBoxes` records the boxes the terminal used without a chat.

### CSS (`/* ==== computer ==== */`)
- On a phone, a row of `#setSandbox` and `#setAgents` takes two lines: name and detail on the first, buttons under it.
- `.sbx-note`, and the spacing of the fold.
- A section's action stands to the right of its title on a computer, and under it on a phone.

### Screenshots
- 28 PNGs at 1280x860 and 390x844, light and dark: + › Computer; the top, middle and bottom of Settings › Computer; the row menu; the + New menu; Tools › Computer.
- Folder: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/computer/`.
- The setup has two own environments plus Default, and three sandboxes: a chat's, the terminal's and a shared workspace.
- On the phone each row name is 332 px wide, so no row breaks one letter per line.
- The later changes (redraw and line wrapping) change nothing visible.

## Deviations
See the `deviations` list. The main ones:
- Stop of a workspace and Remove of the terminal's sandbox ask first, with texts of their own.
- The server fold opens by itself when it warns.
- Use for new chats saves the open chat's environment in it, and Undo focuses the row's ⋯.
- Running now keeps its list during a redraw.
- The heading nodes are reused for the page index.
- Two texts in `sandbox/editor.js` changed.

## Changed tests
See `testsChanged`. The 10 new tests in `test/ui/computer-page.test.js`:
- 'Use for new chats only sets where new chats start: the open chat stays in its environment, and the computer stays off'
- 'an environment row has its other actions under Options for its name, and + New has the ways to add one'
- 'Running now names each sandbox after its chat, the terminal or its workspace, and Stop, Remove and Stop all ask first'
- 'Running now says when it is loading, when the server cannot be reached, when nothing runs, and what an older server lacks'
- 'Running now keeps its list while the page is drawn again with Settings open, and says it is loading when Settings opens anew'
- 'the terminal of a sandbox of its own says it counts as one of the 3, and its sandbox is listed as the terminal sandbox'
- 'on a phone a row of these lists takes two lines: its name and what it is over the whole width, its buttons under it'
- 'the index of the page still leads to its sections after the page was drawn again'
- 'Tools › Computer has the same switch, says where new chats run, and Manage leads to the Computer page'
- 'the page logged no errors'

`sandbox.test.js` is unchanged and passes.

## Files outside the list
- `web/app/sandbox/editor.js`: two texts.
- `test/ui/env-editor.test.js`
- `test/ui/settings-doors.test.js`
- `test/ui/menus.test.js`

The `outsideFiles` list says what changed in each and why: the buttons they used moved under Options and + New.

## compare.js (with renames.json)
```
GONE: in no screen any more (0)
MOVED or also elsewhere (26)
  input:text Your name   tab-general -> tab-personal
  textarea Instructions for every chat   tab-general -> tab-personal
  input:checkbox Read replies aloud automatically   tab-general -> tab-voice
  select Language…   tab-general -> tab-voice
  select Reading speed…   tab-general -> tab-voice
  select Speech to text…   tab-general -> tab-voice
  button Harnesses (0) -> button Look for agent programs   tab-models -> tab-computer
  input:checkbox Use memory in new chats   tab-memory -> tab-personal
  button Add something to remember   tab-memory -> tab-personal
  input:checkbox Use the computer in chats   tab-auto -> tab-tools, tab-computer
  select Ask before a command runs   tab-auto -> tab-computer
  button Terminal -> button Options for Default   tab-auto -> tab-computer
  button Turn internet off -> button Options for Default   tab-auto -> tab-computer
  button Use -> button Use for new chats   tab-auto -> tab-computer
  button Edit -> button Options for ARTEX   tab-auto -> tab-computer
  button New environment   tab-auto -> tab-computer
  button From a Git repository -> button New environment   tab-auto -> tab-computer
  button Import -> button New environment   tab-auto -> tab-computer
  button Activity log   tab-auto -> tab-computer
  button Refresh   tab-auto -> tab-computer
  button New task   tab-auto -> tab-tasks
  button Encrypt with a passphrase   tab-privacy -> tab-security
  button Export chats / Import chats / Delete all chats, input:file importFile   tab-privacy -> tab-data
NEW (21)
  a Add a service, a On this computer (tab-models); button Manage (tab-tools)
  a Computer, a Environments, a Running now, a Agent programs, summary More about this, summary About this server (tab-computer)
  shell: All settings, Voice, Notifications, Prompts & commands, Tools, Modes, Scheduled tasks, Passwords & keys, Data controls, Storage, Undo, Save key
counts: tab-general 9->3, tab-look 22->21, tab-memory 2->0, tab-auto 13->0, tab-privacy 5->0, shell 11->24, tab-personal 0->4,
        tab-voice 0->4, tab-tools 0->2, tab-computer 0->15, tab-tasks 0->1, tab-security 0->1, tab-data 0->4
```

## Checks
| Suite | Result |
|---|---|
| lint | `✖ 5 problems (0 errors, 5 warnings)`, the same as the base |
| arch | `# tests 10 # pass 10 # fail 0` |
| unit | `# tests 181 # pass 181 # fail 0` |
| api + runner | `# tests 496 # pass 491 # fail 0 # cancelled 0 # skipped 3 # todo 2` |
| browser, whole set, final code | `# tests 494 # pass 467 # fail 0 # cancelled 0 # skipped 1 # todo 26` |

The api and runner run came after the last changes to the package logic and before the final line wrapping; they do not load `web/app`.

## Flaky
Each failed once in a full run and passed in its re-run and in the later full runs. Neither is in this package's code.
- `menus.test.js` 'opening another chat paints the list, the conversation, the pills and the canvas again': the pretend model's name for the chat arrived after the test had renamed it.
- `mask-plan-agents.test.js` 'while the agents discuss the screen shows who is at work, and stopping ends the discussion without a final answer': it read the round-2 rows before they were drawn.

One of my own tests failed once and is now fixed: 'Running now says when it is loading…'. The cause was in the app. The sync pull that Settings makes when it opens redrew Running now to 'Loading…'.

## Not finished
- **Agent program sandboxes are not named.** Look for agent programs does not record the box it runs in, so that sandbox reads 'sandbox of one chat'. This needs a change in `services.js`, which belongs to models-keys.
- **Some terminal sandboxes are not named.** A terminal closed before its first answer, or a page loaded again, leaves its sandbox unnamed.

## Lines for the merge
- **`test/ui/menus.test.js`** (plus-menu-pills, wave 2; topbar-canvas, wave 3): keep '## Computer: #setComputerTool' in the Tools entry of 'Settings: the pages in their groups and what stands on each'. It sits next to the Models & keys entry, so expect a merge conflict there.
- **`features/services.js`** (models-keys): keep the exports `allHarnesses`, `detectHarnesses` and `found`; `agents.js` imports them. Optional: have `detectHarnesses` return the box it ran in, so `agents.js` can add it to `termBoxes`.
- **`ui/settings-pages.js`** (foundation): `paintIndex` caches heading nodes.
  - Suggested fix: in `paintIndex`, `else if (made) indexHeads = heads;`, and in the indexNav click look the heading up by id with `$(h.id) || h`.
  - After that, the reuse of heading nodes in `fillSandbox` may go. It does no harm if it stays.
- **vault-use** (wave 4) takes over `sandbox/envs.js`, `tool.js`, `terminal.js`, `agents.js` and `editor.js`. Build on:
  - `useForNewChats` in `envs.js`
  - `termBoxes` and `says()` in `terminal.js`
  - the `#sbxApprove` target in `tool.js`
  - the new list in `agents.js`
- **editor package:** `sandbox/editor.js` has two texts changed, and `test/ui/env-editor.test.js` has new helpers and one renamed test.
- **multi-agent:** the flaky test above could wait until `steps().length === 6` before it reads the rows. I did not change it; the file is not mine.

## Check

Verdict: fix

### Issues

- **must** index.html:783-796 (the /* ==== computer ==== */ block) together with web/app/sandbox/settings.js:60-63 (selectEl #sbxApprove inside settingRow)
  On a phone the Computer page scrolls sideways. At 390x844, and at any width below about 530px, #setBody on Settings › Computer scrolls 122px sideways. The cause is select#sbxApprove ('Ask before a command runs'): it is 494px wide, the width of its longest option at the phone's 16px font ('Risky only: commands that send data out or delete kept work'). It sits in the kit's inline-flex .select-wrap, where max-width:100% is measured against the wrap, and the wrap itself takes its width from the select. As a flex item with min-width:auto it never shrinks. What the person sees, in light and dark: the main choice of the page runs off the right edge, its border and dropdown arrow are cut off, so it looks like a text field rather than a choice, and the whole page can be dragged 122px sideways. The other Settings pages scroll 0px, and the page fits from 561px to 1280px. This is new with this package: before, it was a .field select with width:100%. No test catches it, because the phone test in computer-page.test.js only measures the list rows.
  Fix: Add CSS under the computer marker: @media (max-width:560px){#setSandbox .set-row-ctl > .select-wrap{flex:1 1 100%;min-width:0}#setSandbox .set-row-ctl > .select-wrap select{width:100%;min-width:0}}. I tried this in a scratch run: the sideways scroll drops to 0, the select is 356px (x 17 to 373) with its arrow visible, and at 1280px it stays 300px. Also extend the phone test in test/ui/computer-page.test.js: assert #setBody.scrollWidth <= #setBody.clientWidth and that #sbxApprove's right edge is inside #setBody at 390x844.
- **should** web/app/features/services.js:57 (the models-keys package's file; shown through web/app/sandbox/agents.js:20-23)
  An old button name stays in a message. If the sandbox computer is still being set up when the person chooses 'Look for agent programs', the note under that button ends with 'The sandbox computer is still being set up. Detect again in a minute.' This package renamed the button from Detect to 'Look for agent programs', so the note names a button that no longer exists on this page. That breaks the rule 'the same word for the same thing'. It happens often on first use, while an environment that brings an npm agent program is still installing. The gui-models-keys branch has the same text, so merging does not fix it.
  Fix: At the merge with gui-models-keys, change the note to 'The sandbox computer is still being set up. Look for agent programs again in a minute.' Name this one-line change in the merge report. Alternatively, agents.js can write the note itself instead of passing h.note through.
- **nit** web/app/sandbox/agents.js:35 (empty text) with web/app/sandbox/settings.js:43-46 (computerSwitch)
  After the person turns the computer on with the 'Use the computer in chats' switch at the top of the same page, Agent programs still says 'Agent programs run on the sandbox computer. Turn the computer on above, then choose Look for agent programs.' I checked this in a browser: the text stays the same after the click. The action still works, but the text asks for something the person has just done.
  Fix: Redraw the Agent programs part when the switch changes, e.g. call refreshPart('setAgents') in the set of computerSwitch's bindField. Add a computer-page test that the empty text changes when the switch is turned on.
- **nit** test/ui/menus.test.js:172
  Trial merges (git merge-tree) conflict in this file with both gui-models-keys (its Models & keys and Tools lines) and gui-multi-agent (its Modes line '## Multi-agent: #setCouncil'). The builder only predicted the models-keys conflict. Nothing else conflicts: the merges with gui-editor, gui-approval-sidebar and gui-menu-open are clean.
  Fix: When merging, keep all three changes: the Tools line with '## Computer: #setComputerTool', the Models & keys lines from models-keys, and the Modes line with '## Multi-agent: #setCouncil'.

### Checker checks

Worktree gui-computer at 27bb722, base 322651e. I edited nothing in the worktree. Scratch files are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/computer/verify/: phone-check.js, wide-check.js, mid-check.js, fix-check.js, stale-check.js, the result .txt files and shots/.

1 Spec: the page has the sections Computer, Environments (n) and Running now, with Agent programs under them. The ASK option texts, the ids (sbxApprove, sbxNewEnv, sbxOpts-<id|default>, agentsDetect, computerToolOn), the order of + › Computer, the Tools › Computer row with Manage, the terminal note ('It counts as one of your 3 sandboxes.'), the 'Use for new chats' toast, and the questions for Stop, Remove and Stop all all match the spec.

2 Nothing lost: inventory.js + compare.js against inventory-before.json give GONE 0, MOVED 26, NEW 21, the same as the builder. renames.json is the foundation's list plus exactly the 7 acceptance renames.

3 Correctness:
- Settings save through bindField or saveSetting with Undo: the switch, the approve select, and internet in the default environment (focus goes back to the ⋯ by id).
- 'Use for new chats' pins the open chat's environment first. Old chats without envId keep working.
- No secrets are shown or stored.
- ⋯ menus open with Shift+F10 and return focus by id. Menus open inside the open Settings dialog.
- The running list keeps its rows during a redraw (asked counter, aria-busy). The index still works after a redraw.
- No console errors, apart from a 503 in a scratch run without the runner.
- Layout at 390x844 and 1280x860, light and dark: list rows are fine (names 332px wide, at most 2 lines, buttons under the text) and section heads are fine. The + › Computer menu fits without scrolling (72 to 757 of 844). The only defect is the sideways scroll of the approval select (must above).
- The stale Agent programs text is confirmed in a browser.

4 Rules:
- Files: all inside the package's list, except two short text lines in web/app/sandbox/editor.js (the editor package's file): the risky option text and 'Settings › Computer, under Running now'. Both are minimal and match the new texts, and the trial merge with gui-editor is clean.
- Tests outside the list (env-editor, menus, settings-doors) only changed expectations. No test was deleted. computer-page.test.js went from 2 to 12 tests, and sandbox-chat.test.js was adapted with rowMenu helpers.
- CSS only under its own marker. main.js not touched. No new module, so no modulepreload line is needed. arch.test.js and KNOWN_UPWARD are unchanged.
- The texts are plain English without exclamation marks, apart from the 'Detect' word left in services.js.

5 Checks:
- lint: 0 errors, 5 warnings (same as the base).
- arch: 10 of 10 pass.
- unit: 181 of 181 pass.
- api + runner spec/egress: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.
- The six browser files of the package (computer-page, sandbox-chat, sandbox, env-editor, settings-doors, menus): 146 tests, 138 pass, 0 fail, 1 skipped, 7 todo.
- Whole browser set, run once: 494 tests, 466 pass, 1 fail, 1 skipped, 26 todo. The failure was menus.test.js 'opening another chat paints the list, the conversation, the pills and the canvas again' (active chat 'Test chat' instead of 'Tulips', an auto-title race). menus.test.js passed on its one rerun (19 pass, 2 todo), so it is flaky and not caused by this package.

## Fix round

Commits: 57138b7

### Fixed

- must: Settings › Computer scrolled sideways on a phone because the 'Ask before a command runs' select (#sbxApprove) was 494px wide. Fixed with CSS under /* ==== computer ==== */. The test 'on a phone the page does not scroll sideways, and a row of these lists takes two lines, its buttons under its name' fails on the old code (122px) and passes now (0px).
- should: the note while the sandbox computer is being set up still said 'Detect again in a minute.' The text is in features/services.js (models-keys' file), so the one-line change is written under Lines for the merge. A new test marked todo waits for it, and it passes in a scratch copy of the merge with gui-models-keys (computer-page.test.js: 14 pass, 0 fail).
- nit: Agent programs kept saying 'Turn the computer on above' after the switch above it was turned on. The switch, Undo included, now redraws only the Agent programs part (repaintAgents, exported from agents.js), so the switch keeps the focus. The new test 'Agent programs says what to do next as soon as the computer is switched on or off above it, and the switch keeps the focus' fails on the old code and passes now.
- nit: test/ui/menus.test.js conflicts with gui-models-keys and gui-multi-agent; git merge-tree confirmed it. The exact resolution (keep all three changes) is under Lines for the merge. The Settings pages test passes in both trial merges.

### Rejected

- none

### Checks

```

lint: ✖ 5 problems (0 errors, 5 warnings), the same as the base | arch: # tests 10 # pass 10 # fail 0 | unit: # tests 181 # pass 181 # fail 0 | api + runner: # tests 496 # pass 491 # fail 0 # cancelled 0 # skipped 3 # todo 2 | browser, whole set once at the end: # tests 496 # pass 468 # fail 0 # cancelled 0 # skipped 1 # todo 27 (the base's 26 todo plus the new one that waits for the services.js line) | compare.js with ux/build/computer/renames.json: GONE 0, MOVED 26, NEW 21, the same as the build | trial merges of the committed tree with gui-models-keys (line applied): computer-page 14/14 pass, menus 'Settings: the pages in their groups' 1/1 pass; with gui-multi-agent: menus 1/1 pass

```

### Fixer report

# Package computer: fix round

- **Commit:** 57138b7 on `gui-computer`, after the build commit 27bb722. Base: 322651e.
- **Worktree:** `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/computer`
- **Files changed in this round:**
  - `index.html`: CSS only, under `/* ==== computer ==== */`
  - `web/app/sandbox/settings.js`
  - `web/app/sandbox/agents.js`
  - `test/ui/computer-page.test.js`

  All are in the package's list. `main.js` is unchanged, and no stored format changed.

## Fixed

### 1. must: on a phone the Computer page scrolled sideways
**Confirmed.** At 390x844, `#setBody` scrolled 122px sideways, and `#sbxApprove` was 494px wide (x 17 to 511).
- I measured 12 widths. The overflow starts below about 528px: 152px at 360px, 192px at 320px.
- From 561px to 820px it fit only because of how wide the web font is. With the select's text at 24px, the page scrolled 137px at 600px (313px with a monospace font).

**Fix.** CSS under the computer marker:
```css
@media (max-width:820px){
  #setSandbox .set-row-ctl{max-width:100%}
  #setSandbox .set-row-ctl > .select-wrap{min-width:0}
}
@media (max-width:560px){
  #setSandbox .set-row-ctl > .select-wrap{flex:1 1 100%}
  #setSandbox .set-row-ctl > .select-wrap select{width:100%}
}
#setSandbox .set-row-ctl > .select-wrap select{text-overflow:ellipsis}
```
What it does at each width:
- **560px and below:** as the checker proposed. The select takes the whole row: 356px at 390 (x 17 to 373), with its arrow in sight. Sideways scroll is 0 at 560, 530, 390, 360 and 320.
- **561px to 820px:** this goes beyond the proposal. The select may not be wider than its row, whatever the font; with the 24px text it now scrolls 0.
  - The fallback fonts in `--sans` are system-ui, Segoe UI and Roboto, so other devices measure differently.
- **Every width:** a choice that does not fit ends in "…" (Chromium draws it).
  - On a computer the kit's 300px cap stays. 'Risky only: …' now reads 'Risky only: commands that send data …' instead of being cut at '… data ou'.
  - The open list still shows every choice in full.

**Test.** `test/ui/computer-page.test.js`, 'on a phone the page does not scroll sideways, and a row of these lists takes two lines, its buttons under its name' (renamed and extended).
- At 390x844: no sideways scroll, and the select fills the row inside the page.
- At 600x844 with the select's text at 24px: no sideways scroll, and the select stays inside the page.
- It failed on the old code (122) and passes now.
- In a scratch copy without the 820px block it fails (137), so the check at 600px guards that block.

**Screenshots** in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/computer/`:
- The 28 standard shots, remade with the builder's `probe.js`: 2 environments of one's own plus Default, and 3 real sandboxes, which the stack removed afterwards. Every phone row name is still 332px wide.
- 4 new shots with the longest choice selected: `{desk,phone}-{dark,light}-settings-computer-ask-risky.png`. Sideways scroll is 0 in all four.

### 2. should: the note still names 'Detect'
**Confirmed.** When the run answers `setup: 'running'`, `#agentsFound` reads 'Found no agent program on the sandbox computer. The sandbox computer is still being set up. Detect again in a minute.'

The text is in `web/app/features/services.js`: line 57 here, line 60 on gui-models-keys. That is models-keys' file in this wave, so the change goes under Lines for the merge.

I did not make `agents.js` write the note itself:
- `agents.js` only gets `{ list, note }`. It would have to recognise the text, which breaks silently when the text changes, or get a flag from `services.js`, which is the same file anyway.
- `detectHarnesses` has no other caller: Detect on Models & keys only looks for model servers. So the text itself is the right place to fix.

**Test.** New, marked todo: 'Look for agent programs while the sandbox computer is still being set up says to look again in a minute'.
- Its todo reason: needs the line for the merge in `web/app/features/services.js` (models-keys).
- I tested it in a scratch copy of the merge:
  - I made a throwaway commit object of the committed tree with a temporary index; no ref moved and the worktree's index was not touched.
  - I ran `git merge-tree` of it with gui-models-keys, applied the line, resolved `menus.test.js` as below and removed the todo mark.
  - Result: `computer-page.test.js` 14 pass, 0 fail. The scripts are `trial-merge.sh` and `resolve.py` in `ux/build/computer/fix/`.

### 3. nit: Agent programs did not follow the switch
**Confirmed** by the new test on the old code: after the click it still read 'Turn the computer on above, then choose Look for agent programs.'

**Fix.**
- `agents.js` exports `repaintAgents()` (it was the private `repaint`), which draws only `#setAgents`.
- The `set` of `computerSwitch` in `settings.js` now calls it after `renderModes()`. Undo goes through the same `set`.
- I did not use `refreshPart('setAgents')` as suggested. `refreshPart` fills the whole page again (`refreshTab`), so `fillSandbox` would draw the switch anew and the focus on it would fall to the page body.
- On Tools › Computer the call fills the hidden Agent programs part, which does no harm.

**Test.** New: 'Agent programs says what to do next as soon as the computer is switched on or off above it, and the switch keeps the focus'.
- It checks: the text with the computer off; the click on `#sbxOn`; the text with it on, with the focus still on `#sbxOn`; Undo; the text with it off again.
- It sets aside what an earlier look found (`found.harnesses`, through a dynamic import, as other tests do) and puts it back afterwards.
- With the computer on it accepts either of the two texts for a computer that is on. Which one shows depends on whether an earlier test already looked, and `agents.js` keeps that privately.

### 4. nit: conflicts in menus.test.js
**Confirmed** with `git merge-tree` from the committed tree:
- Only `test/ui/menus.test.js` conflicts, with gui-models-keys and with gui-multi-agent.
- The merges with gui-editor, gui-approval-sidebar and gui-menu-open are clean.

The exact resolution is under Lines for the merge. 'Settings: the pages in their groups and what stands on each' passes in both trial merges.

## Rejected
None. For issue 2 I chose the merge line over changing `agents.js`, and for issue 3 a redraw of only Agent programs over `refreshPart`. The reasons are above.

## Deviations from the spec
None. The spec says nothing on the select's width. The rule for 561px to 820px and the ellipsis go beyond the checker's proposal and apply only inside `#setSandbox`.

## Changed tests
All in `test/ui/computer-page.test.js`:
- **Renamed and extended:** 'on a phone a row of these lists takes two lines: its name and what it is over the whole width, its buttons under it' is now 'on a phone the page does not scroll sideways, and a row of these lists takes two lines, its buttons under its name'. The row checks are unchanged; it adds the sideways-scroll and select checks at 390px and at 600px.
- **New:** 'Agent programs says what to do next as soon as the computer is switched on or off above it, and the switch keeps the focus'.
- **New, todo:** 'Look for agent programs while the sandbox computer is still being set up says to look again in a minute'.

## Files outside the list
None in this round. The build's files outside the list are unchanged: `sandbox/editor.js`, `test/ui/env-editor.test.js`, `test/ui/settings-doors.test.js` and `test/ui/menus.test.js`.

## compare.js (with ux/build/computer/renames.json)
```
GONE: in no screen any more (0)
MOVED or also elsewhere (26)
  input:text Your name   tab-general -> tab-personal
  textarea Instructions for every chat   tab-general -> tab-personal
  input:checkbox Read replies aloud automatically   tab-general -> tab-voice
  select Language…, select Reading speed…, select Speech to text…   tab-general -> tab-voice
  button Harnesses (0) -> button Look for agent programs   tab-models -> tab-computer
  input:checkbox Use memory in new chats   tab-memory -> tab-personal
  button Add something to remember   tab-memory -> tab-personal
  input:checkbox Use the computer in chats   tab-auto -> tab-tools, tab-computer
  select Ask before a command runs   tab-auto -> tab-computer
  button Terminal -> button Options for Default   tab-auto -> tab-computer
  button Turn internet off -> button Options for Default   tab-auto -> tab-computer
  button Use -> button Use for new chats   tab-auto -> tab-computer
  button Edit -> button Options for ARTEX   tab-auto -> tab-computer
  button New environment   tab-auto -> tab-computer
  button From a Git repository -> button New environment   tab-auto -> tab-computer
  button Import -> button New environment   tab-auto -> tab-computer
  button Activity log, button Refresh   tab-auto -> tab-computer
  button New task   tab-auto -> tab-tasks
  button Encrypt with a passphrase   tab-privacy -> tab-security
  button Export chats, button Import chats, button Delete all chats, input:file importFile   tab-privacy -> tab-data
NEW (21)
  a Add a service, a On this computer (tab-models); button Manage (tab-tools)
  a Computer, a Environments, a Running now, a Agent programs, summary More about this, summary About this server (tab-computer)
  shell: All settings, Voice, Notifications, Prompts & commands, Tools, Modes, Scheduled tasks, Passwords & keys, Data controls, Storage, Undo, Save key
```
The full output is in `ux/build/computer/compare-out.txt`.

## Checks
| Suite | Result |
|---|---|
| lint | `✖ 5 problems (0 errors, 5 warnings)`, the same as the base |
| arch | `# tests 10 # pass 10 # fail 0` |
| unit | `# tests 181 # pass 181 # fail 0` |
| api + runner | `# tests 496 # pass 491 # fail 0 # cancelled 0 # skipped 3 # todo 2` |
| browser, whole set once at the end | `# tests 496 # pass 468 # fail 0 # cancelled 0 # skipped 1 # todo 27` |

The only new todo is the test for the services.js line. The outputs are in `ux/build/computer/fix/check-*.txt`.

## Flaky
None in this round. One of my new tests failed once in a trial-merge run because it depended on test order: it ran after the first Agent programs test, which leaves a found program behind. I fixed the test before the commit by setting aside and restoring `found.harnesses`.

## Not finished
Unchanged from the build:
- **Agent program sandboxes are not named.** They read 'sandbox of one chat', because `detectHarnesses` does not report the sandbox it ran in. That needs a change in `services.js`.
- **Some terminal sandboxes are not named:** one whose terminal closed before its first answer, or after the page was loaded again.

## Lines for the merge
This list replaces the build's.

1. **`web/app/features/services.js`** (models-keys; line 60 on gui-models-keys).
   - Replace `if (r.setup === 'running') return { list: [], note: 'The sandbox computer is still being set up. Detect again in a minute.' };`
   - with `if (r.setup === 'running') return { list: [], note: 'The sandbox computer is still being set up. Look for agent programs again in a minute.' };`
   - Then, in `test/ui/computer-page.test.js`, remove from 'Look for agent programs while the sandbox computer is still being set up says to look again in a minute' the options argument `{ todo: 'needs the line for the merge in web/app/features/services.js (models-keys): "… Look for agent programs again in a minute."', }`, and the two comment lines above that test.
   - Tested in the trial merge: 14 of 14 pass.
2. **`test/ui/menus.test.js`**, test 'Settings: the pages in their groups and what stands on each'. It conflicts with models-keys and multi-agent. Keep all three changes, so the lines read:
   ```js
       ['AI › {key} Models & keys', 'Models & keys: The AI services you use and the model on your own computer. A service is saved as soon as it is added.',
         '## Your AI services: #setMine', '## Add a service: .set-rows #keyBlocks #key-anthropic-n, #setServices',
         '## On this computer (Sleutel has one local model; add other servers by their address.): .set-rows #fLocal-n #fLocal-d, #setFound', foot],
       ['AI › {plug} Tools', 'Tools: What Sleutel can use in a chat. These are the same switches as in the + menu. What you turn on stays on for every chat.', '## Computer: #setComputerTool', foot],
       ['AI › {agents} Modes', 'Modes: Ways of answering. These are the same switches as in the + menu. What you turn on stays on for every chat.', '## Multi-agent: #setCouncil', foot],
   ```
   - Each two-way merge was tested and passes.
   - The Tools line is also touched by plus-menu-pills (wave 2) and topbar-canvas (wave 3).
3. **`features/services.js`** (models-keys): keep the exports `allHarnesses`, `detectHarnesses` and `found`.
   - `agents.js` imports them. The new test also reaches `found.harnesses` through `import('/app/features/services.js')`.
   - Optional: have `detectHarnesses` return the sandbox it ran in, so that `agents.js` can add it to `termBoxes`.
4. **`ui/settings-pages.js`** (foundation): `paintIndex` caches heading nodes.
   - Suggested fix: in `paintIndex`, `else if (made) indexHeads = heads;`, and in the indexNav click, look the heading up by id with `$(h.id) || h`.
   - After that, the reuse of heading nodes in `fillSandbox` may go; it does no harm if it stays.
5. **vault-use** (wave 4) takes over `sandbox/envs.js`, `tool.js`, `terminal.js`, `agents.js` and `editor.js`. Build on:
   - `useForNewChats`
   - `termBoxes` and `says()`
   - the `#sbxApprove` target
   - the list in `agents.js`
   - `repaintAgents()`, which the computer switch in `settings.js` calls
6. **editor package:** `sandbox/editor.js` has two texts changed, and `test/ui/env-editor.test.js` has new helpers and one renamed test.
7. **multi-agent:** the flaky `mask-plan-agents.test.js` test from the build could wait until `steps().length === 6` before it reads the rows. That file is not mine.
