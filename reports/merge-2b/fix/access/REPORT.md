# Fix group access

## Fix

Commits: b01ac80 The keyboard's place shows in menus and on toasts, and questions are read out whole, db6554d Menus stay with their button and their chat, and say what they are about

### Fixed

- access-look-0: the confirm question (#confirm) is named by its title only, so a screen reader does not hear what goes and what stays (test: test/ui/look.test.js 'the question is read out whole: its title names it and its text describes it'; failed before the cure: true)
  How: index.html: the #confirm dialog gets aria-describedby="cfText" next to aria-labelledby="cfTitle". Before the cure the accessibility description was ''.
- access-look-3: the menu line the keyboard is on shows only a 1.2:1 fill (outline:0), the same as the line under the pointer (test: test/ui/look.test.js 'the line of a menu that the keyboard is on has a ring that can be seen, in both themes'; failed before the cure: true)
  How: index.html, after line 532: .menu button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}, with a why-comment. Before the cure the outline was 'none 0px'.
- access-look-5: comments in code in replies (--tok-com) are 2.9:1 and 4.1:1 on the ground of code (test: test/unit/start-script.test.js 'the comments in code reach 4.5:1 on the ground of code in both themes, also with More contrast'; failed before the cure: true)
  How: index.html lines 27 and 42: --tok-com:var(--muted) instead of #7a756b and #8d887e. The colour follows --muted, so More contrast makes it stronger too. Before the cure the dark theme measured 4.12:1.
- access-look-6: the focus ring of the close button of a toast that stays is the accent at 1.8:1 on the toast (test: test/ui/look.test.js 'the close button of a toast that stays has a ring that can be seen on the toast, in both themes'; failed before the cure: true)
  How: index.html, after .toast .toast-x:hover: .toast .toast-x:focus-visible{outline:2px solid currentColor;outline-offset:-2px}. Before the cure the ring measured 1.80:1.
- access-look-7: a new toast that stays drops the focus to the page when the close button of the old one had it (replaceChildren removes the focused button) (test: test/ui/look.test.js 'a new toast that stays keeps the focus on its close button when the one before had it'; failed before the cure: true)
  How: web/app/ui/toast.js toast(): it notes whether the toast held the focus, keeps the earlier focusBefore in that case, and after replaceChildren puts the focus on the new close button with preventScroll. Before the cure the focus was [null, null].
- settings-whole-2: a button of At a glance shows its page while the focus stays behind, so a screen reader says nothing of the new page (test: test/ui/settings-doors.test.js 'a button of At a glance shows its page with the focus on that page, as the rail does: its button on a computer, back on a phone'; failed before the cure: true)
  How: web/app/ui/settings-pages.js openSettingsTab: when Settings is already open it shows the tab and then calls focusPage(), as the rail does. Before the cure the test timed out waiting for the focus.
- settings-whole-4: Show in Passwords & keys flashes the whole section, not the key's row, and the 4px ring is cut off by the list (test: test/ui/vault.test.js "Show in Passwords & keys from a Models & keys row opens the key's row" (new assertion: [['vault-key-openai', '-2px']]); failed before the cure: true)
  How: web/app/ui/settings-pages.js openSettingsAt: .pn-row is the first selector in the closest() list of the flash. index.html: .pn-row.is-flash{outline-offset:-2px}, so the ring is drawn inside the row. Before the cure the assertion got [['', '4px']].
- shots-s1: an open menu stays where it was placed when the page under it scrolls, and lies over other rows (test: test/ui/menu-follow.test.js 'a row’s menu in Settings follows its row when the page scrolls, and closes once the row is out of sight'; failed before the cure: true)
  How: web/app/ui/menu.js openMenu: a scroll listener (capture, passive) on document. When the button is gone the menu closes. When a scroller that holds the button scrolls, the menu is placed again at its button and keeps its own scroll position and fade cue. When the button is out of sight (seen(): its middle is in the window and hit by elementFromPoint), closeMenu() closes the menu and puts the focus back on the button. menuCleanup removes the listener. Before the cure the menu stayed at y 158 while its row moved to 38.
- access-look-1: the reason a pill is greyed out is a title on its wrapper only, and the intro of its menu is a plain div that a screen reader does not tie to the menu (test: test/ui/menu-follow.test.js 'a greyed-out pill, and the menu it opens, say why to a screen reader'; failed before the cure: true)
  How: web/app/ui/modes.js drawPill puts the title on the pill's text button as well as on its wrapper. web/app/ui/menu.js gives the menu intro id menuIntro and sets aria-describedby on the menu. Before the cure the description was ''.
- composer-menus-8: Ctrl+Shift+O, /new or another chat leave an open + menu or pill menu standing, which then acts on the chat that was open before (test: test/ui/menu-follow.test.js 'Ctrl+Shift+O, and another chat, close a menu of the message box that was open'; failed before the cure: true)
  How: web/app/ui/navigation.js: openChat and newChat call closeMenu() first, with a why-comment. Before the cure the menu was still open.
- composer-menus-0: a model picked in an agent's menu after a sync pull goes to the stale agent object, so the agent keeps its old model while the menu shows the new one checked (test: test/ui/menu-follow.test.js 'a model picked in an agent’s menu after a sync pull is the model of that agent'; failed before the cure: true)
  How: web/app/features/council.js openAgentMenu pick: it finds the agent as the settings hold it now (S.council.agents.find(sameAgent(a))), sets the model there and draws the menu again from it. When the agent was removed meanwhile, the list of agents opens instead. Before the cure the agent's model was ''.
- composer-menus-4: a pill's menu keeps the greyed-out reason it was opened with after the reason is gone, and says it twice when the menu gives the same reason itself (test: test/ui/menu-follow.test.js 'the menu of a greyed-out pill drops the reason once the pill has none' and 'a menu at a greyed-out pill that gives the same reason itself says it once'; failed before the cure: true)
  How: web/app/ui/modes.js passes why as a function (() => r.p.off ? r.p.title : ''). web/app/ui/plusmenu.js subMenu asks it each time the menu is drawn at the pill and leaves out an intro that repeats the reason. Before the cure both tests failed: the reason was kept after a redraw, and it was said twice.
- composer-menus-6: in the + menu, Computer and Multi-agent have no aria-haspopup / a blank right text before their arrow, and Settings does not say it opens a dialog (test: test/ui/menu-follow.test.js 'the + menu: Computer and Multi-agent say that they open a menu, and Settings that it opens a dialog'; failed before the cure: true)
  How: web/app/sandbox/menu.js computerEntry: menu: true and right '' (not ' '). web/app/features/council.js councilEntry: right '' (not ' '). web/app/ui/settings.js settingsEntry: dialog: true. Before the cure Computer's aria-haspopup was null and its right text was ' '. test/ui/menus.test.js belongs to topbar-canvas and needs the Lines for the merge. Its test 2 fails on this branch until they are applied.

### Not fixed

- none

### Checks

All checks ran in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access at db6554d, except where a step says otherwise. Each count is compared with a base-3 (6a2a965) export run the same way.

- Lint (eslint -c scratchpad/split/eslint.config.js web/app): 0 errors and the 5 old warnings (unchanged).
- Arch (node --test test/arch.test.js): 10 of 10 pass.
- Unit (node --test test/unit/*.test.js): 234 of 234 pass. Base had 233; the 1 new test is in start-script.test.js.
- Browser (SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test, --test-concurrency=2): all 33 files in test/ui ran.
  - Changed or new files: look 20/20 (16 at base + 4 new); settings-doors 24/24 (23 + 1); vault 10/10 (one assertion added); menu-follow (new) 8/8.
  - menus: 29 of 30. The one failure is test 2, 'the + menu: its lines, group by group, before anything is switched on'. It waits only for the Lines for the merge. In the scratch copy /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access-merge-check, which holds exactly those lines, menus is 30/30 with the final code.
  - Same counts as base:
    - With todo or skipped tests: sidebar 74 pass + 8 todo; mask-plan-agents 134 pass + 6 todo; sandbox-chat 78 pass + 1 skipped (slow) + 5 todo.
    - Every test passing: menu-open 10, keyboard 9, controls 11, agents-live 21, computer-page 18, settings-save 25, tasks 25, data 13, chat 7, claude 5, replies 23, core-events 8, editor 8, env-editor 16, exports 5, links 2, mask-leaks 21, providers 11, requests 54, sandbox 3, server-work 4, services 17, start 1, thread 6, vault-safety 19.
- The last full rerun of these 24 files was at the commit before db6554d. db6554d only adds line breaks to the two + menu entries. After that change, lint, arch, unit, menu-follow, menus, computer-page, agents-live and the scratch-copy menus run were repeated with the same results.
- No test timed out.
- No todo test passes now, so none had to become a real test.
- Logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access-runs: base-*, before-*, after-*, final-*, wrap-* and merge-check-*.

### Report

All 13 findings in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/findings-2b-access.json are closed on branch fix-2b-access, in two commits on top of base-3 (6a2a965). The branch was not pushed or merged.

Each finding first got a test that failed on the code as it was. Then came the smallest cure, and then the test passed. The failures seen before the cures:
- menu-follow: 7 of 8 tests failed, each for the reason in its finding.
- look: 4 failed.
- settings-doors: 1 failed.
- vault: 1 failed.
- start-script unit test: 1 failed.

What was fixed:
- **b01ac80** (index.html, toast.js, settings-pages.js and their tests):
  - access-look-0: the confirm question gets aria-describedby="cfText", so its text is read out with its title.
  - access-look-3: a 2px accent ring on the menu line the keyboard is on.
  - access-look-5: code comments use --tok-com:var(--muted) at index.html lines 27 and 42, so they reach 4.5:1 in both themes and follow More contrast.
  - access-look-6: the close button of a toast that stays gets a currentColor ring.
  - access-look-7: a new toast that stays keeps the focus on its close button when the old one had it.
  - settings-whole-2: openSettingsTab calls focusPage() when Settings is already open.
  - settings-whole-4: .pn-row is first in the flash's closest() list, and .pn-row.is-flash has outline-offset -2px.
- **db6554d** (menu.js, modes.js, plusmenu.js, navigation.js, council.js, sandbox/menu.js, settings.js and the new test/ui/menu-follow.test.js):
  - shots-s1: a menu follows its button when a scroller that holds the button scrolls. It closes once the button is out of sight or gone, with the focus back on the button.
  - access-look-1: the reason a pill is greyed out is also the title of its text button, and the menu intro is the menu's aria-describedby.
  - composer-menus-8: openChat and newChat close an open menu first.
  - composer-menus-0: a model picked in an agent's menu is stored on the agent as the settings hold it now.
  - composer-menus-4: the pill's reason is asked for each time its menu is drawn, and is said once.
  - composer-menus-6: Computer and Multi-agent are menu lines with no blank before their arrow, and Settings says it opens a dialog.

Notes:
- **Not fixed:** none.
- **Menu closing (shots-s1):** a menu that loses its button uses closeMenu(), which is shut(true), not the shut(false) the finding proposed. That way the focus goes back to the button instead of being lost. preventScroll keeps the page still.
- **Backlog item done:** /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/backlog/PLAN.md:304 lists the agent-menu part of editor-edits-lost-after-sync@SYNC. The composer-menus-0 cure does it, and can be marked done there.
- **Scope:** no file outside the group was changed. The changed files are index.html, web/app/ui/{toast,settings-pages,menu,modes,plusmenu,navigation,settings}.js, web/app/sandbox/menu.js, web/app/features/council.js, test/ui/{look,settings-doors,vault,menu-follow}.test.js and test/unit/start-script.test.js. No wave-3 file was touched; test/ui/menus.test.js is unchanged on this branch.
- **Known failure until the merge:** test 2 of test/ui/menus.test.js, 'the + menu: its lines, group by group, before anything is switched on', fails on this branch only because of the lines below. With them it passes (menus 30/30 in the scratch copy).
- **Files:**
  - Worktree: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access
  - New test: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access/test/ui/menu-follow.test.js
  - Logs: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access-runs

## Lines for the merge

These go in test/ui/menus.test.js (owned by topbar-canvas), for composer-menus-6. The ready diff is /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access-runs/lines-for-the-merge-menus.diff.

- Lines 61-62: the comment above test 2 becomes
  `// A line that opens a menu has its arrow and says so (aria-haspopup), and the line of Settings says that it opens a`
  `// dialog.`
- Line 74: `'{terminal} Computer · Sleutel runs commands in an isolated Linux sandbox [ >]',` becomes `'{terminal} Computer · Sleutel runs commands in an isolated Linux sandbox [>]',`
- Line 77: `'{agents} Multi-agent · Several agents discuss, then one answer [ >]',` becomes `'{agents} Multi-agent · Several agents discuss, then one answer [>]',`
- Line 86: `'menuitem menu', 'menuitem menu', 'menuitem', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem']);` becomes `'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem menu', 'menuitem dialog']);`

If wave 3 changes the + menu lines or their kinds elsewhere in that test, keep its changes and apply only these three differences: no blank before the arrow of Computer and Multi-agent, Computer as 'menuitem menu', and Settings as 'menuitem dialog'.

## Check

### Findings

- **confirmed should** web/app/ui/menu.js: openMenu's follow handler (line 158, `if (!anchor.isConnected) { closeMenu(); return; }`) together with shut() (lines 26-28: `to = m._returnTo`, and `canFocus(to)` is false once that button has left the page)
  A regression from the shots-s1 cure. When a menu's button is redrawn while the menu is open, the next scroll anywhere closes the menu. The old button is no longer in the page, so shut() cannot return the focus to it, and the focus drops to the top of the page (BODY). In Settings, the next Esc then closes Settings entirely.

Two things redraw a button under an open menu:
- A pull that brings settings. The pull after this device pushes a change does this, and so does the 30 s pull when another device changed something. It triggers settings-replaced → repaintOpenPage → refreshTab(true), which refills every box on the open page that does not hold the focus. The focus is in the menu, which sits outside every box, so the box holding the button is refilled too.
- A reply. renderThread redraws the whole chat during or after a reply.

Before the cure (base-3), the menu stayed open (at a stale place) and kept the focus. The commit message's claim 'closes … with the focus back on that button' does not hold here.
  Evidence: Probe /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/access/check/adv3.js. Setup: Settings › Scheduled tasks, 30 tasks; open a task's ⋯ by mouse and by keyboard; run the page's own push+pull through __sl.sync (as after any change); then wheel 40 over #setBody.
- Fix branch (adv3-fix.txt), both opening ways: after push+pull, anchorLive false. After the wheel, menu false and focus BODY. After Esc, settingsOpen false.
- Same probe with base-3's menu.js (adv3-base.txt): after the wheel, the menu is still open (dy 78) with focus in it. Esc → focus BODY (pre-existing), and Settings stays open.
- adv1.js A1 (a Passwords & keys saved-password ⋯, refreshPart('setPasswords'), wheel 60): adv1-fix.txt shows menu false, focus BODY, and the next Esc closes Settings. adv1-base.txt shows the menu kept with focus.
- adv1.js D2 (an earlier reply's 'Download reply' menu, opened by click while a 'slow:' reply streams): adv1-fixCD.txt shows the menu follows, then closes by itself when the thread is redrawn, with focus BODY. adv1-baseD.txt shows the menu stays with focus.
  Fix: web/app/ui/menu.js:
1. Add `const live = n => n && (n.isConnected ? n : n.id ? document.getElementById(n.id) : null);`
2. In shut(): use `to = live(m._returnTo)` and the condition `back && m.contains(document.activeElement) && to && canFocus(to)`.
3. In follow(): replace line 158 with `if (!anchor.isConnected) { if (live(m._returnTo) || !m.contains(document.activeElement)) closeMenu(); return; }`.

Effect: a Settings row ⋯ has an id (vault `<row id>-more`, taskOpts-…, sbxBoxOpts-…, mine-<p>-more, councilMenu-…), so it is found again and gets the focus. The thread's id-less Download button keeps its menu open with the focus, as before the cure.

Diff: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/access/check/trial-menu-live.diff. Results of the trial in my worktree:
- adv3-trial.txt: focus lands on the new taskOpts-task-6.
- adv3-trial-esc.txt: Esc with no wheel → focus on the new ⋯, Settings stays open. This also fixes the old Esc focus loss.
- adv1-trial.txt A1: focus on 'Options for shop03.example.com'.
- adv1-trialD.txt: the D2 menu stays open with focus.
- menu-follow + menu-open 18/18, eslint 0 errors, arch 10/10.

Test to add in test/ui/menu-follow.test.js: open a task's ⋯, run __sl.sync.push() and pull(), wheel #setBody; expect no menu and document.activeElement.id === 'taskOpts-<id>'.

Lines for the merge (replies owns message-parts.js:42): give the 'Download reply' button a stable id (chat id + message index) so its menu is found again as well. topbar-canvas's #topTitleBtn menu is already covered by its id.
- **confirmed should** web/app/features/projects.js:61-68 openProjectMenu: assign() writes to `c`, captured when the menu opened. Also core/sync.js:139 takeDelete, which sets app.currentId = null without going through newChat(), so the composer-menus-8 cure (closeMenu in openChat/newChat) never runs.
  composer-menus-8 and composer-menus-0 still happen through the sync door, in the + menu's Add to project (and the project pill's menu, which uses the same code). The menu stays open across a pull, and a project picked afterwards is lost while the toast says 'Chat added to Kitchen':
(a) Another device deleted the open chat. No chat gets the project, and the next new chat does not go there either.
(b) The pull brought a new copy of the open chat. This happens when another device renamed it, and also with the page's own echo: the pull after the push that follows each reply. The project is written to the old copy, so the chat as kept here has none.

This is pre-existing (projects.js and sync.js are untouched by the branch), not a regression. The branch closes composer-menus-8 only for the doors it named.
  Evidence: Probe /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/access/check/adv4.js on the fix branch (output adv4-fix.txt):
- [deleted]: another device's delete via POST /api/batch del, then a pull. current becomes null and the menu is still open. Picking Kitchen → toast 'Chat added to Kitchen', but chats are ['Tulips:-'] and draftProject is null.
- [renamed]: another device's put, then a pull. current is 'Peonies, renamed elsewhere (no project)'. Picking Kitchen → toast 'Chat added to Kitchen', and the chat still has no project.
- [echo]: say + reply, open the menu, __sl.sync.push() then pull(). current() is now a different object. Picking Kitchen → 'Chat added to Kitchen', but the chat as kept has projectId null.
  Fix: web/app/features/projects.js openProjectMenu: assign() looks the chat up by id at pick time:
`const chat = c && app.chats.find(x => x.id === c.id); if (c && !chat) { toast('This chat was deleted on another device'); renderAll(); return false; }`
Then it writes projectId to `chat`, and a project line toasts only when assign returns true.

Diff: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/access/check/trial-projects-byid.diff. Results of the trial (adv4-trial.txt):
- [deleted] says 'This chat was deleted on another device'.
- [renamed] and [echo] keep p-kitchen on the chat.
- menu-open + sidebar: 84 pass, 8 known todo, 0 fail. eslint 0 errors.

projects.js is not owned by a wave-3 package.

Test to add in test/ui/menu-follow.test.js: + › Add to project on a chat, then __sl.sync.push() and pull(), then pick a project; expect __sl.chats.find(by id).projectId to be that project. SYNC's own-sync-echo-replaces-chat (PLAN.md 'Echoes') would remove only the echo case.
- **not confirmed nit** ux/backlog/PLAN.md:304 (editor-edits-lost-after-sync), compared with web/app/features/council.js:312-315 (the cure) and council.js:32
  composer-menus-0 tells the report to say that the PLAN.md:304 line is done. That line names two steps:
1. The agent menu writes to the agent as the settings hold it now. This is done, by find(sameAgent) and a direct write rather than setAgents.
2. Every stored agent gets an id when the settings load. This is not done.
Marking the whole backlog item done would drop step 2.
  Evidence: Seen only by reading, not in a probe:
- core/settings.js has no council or agents code.
- council.js:32 gives ids only to newly made default agents.
- editAgent gives ids only to new agents (council.js:226).
No user effect was seen, because every agent this app makes has an id. Only an id-less agent from an older stored copy would make a pick after a pull open the list of agents instead of setting the model.
  Fix: Mark only the agent-menu half of editor-edits-lost-after-sync as done, and leave 'ids on load' for SYNC. Alternatively, add after council.js:32: `S.council.agents.forEach(a => { if (!a.id) a.id = uid(); });`

### What was checked

Worked in my own detached worktree at db6554d (fix-2b-access), removed at the end with `git worktree remove --force`. All temporary edits there (base-3 menu.js, trial fixes, the merge lines in menus.test.js) were restored before removal. Nothing in fix-2b-access, wt or gui/* was touched; gui/* was only read with git diff and merge-tree.

Probes, outputs and trial diffs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/access/check/ (adv1.js to adv4.js with their *.txt outputs; reviewers' probes copied under al/, cm/, sw/; test runs run-3 to run-8; trial-menu-live.diff; trial-projects-byid.diff).

CHECKS
- eslint: 0 errors, 5 old warnings. test/arch.test.js 10/10. test/unit/*.test.js 234/234.
- menu-follow + settings-doors: 32/32. look + vault: 30/30. menu-open + keyboard: 19/19. sidebar + agents-live: 95 pass, 8 known TODO, 0 fail.
- menus + controls: 40/41. The one failure is menus.test.js:63 at the Computer and Multi-agent '[ >]' lines, as expected. With fix-2b-access-runs/lines-for-the-merge-menus.diff applied, menus.test.js passes 30/30.
- git merge-tree of the fix branch with the wave-3 heads modes 63a8a66, replies e15c6fc (which also changes ui/menu.js lineOf) and topbar-canvas e1eb502: no conflicts.

THE 13 FINDINGS, re-run on the fix branch
- access-look-0, closed (v1-confirm). #confirm reads as a dialog named 'Delete this task?' with the shown text as its description; Archive all the same; Esc gives the focus back to taskOpts-task-2.
- access-look-1, closed (v2-pills). Greyed pills' buttons and their menu get the reason as description; the menu opens on Back.
- access-look-3, closed (v4-menufocus). 2px accent ring, offset -2px, in dark, light and both contrast settings, on the + menu and the task ⋯.
- access-look-5, closed (v6-code). Code comments at 7.43, 5.00, 10.19 and 7.6:1.
- access-look-6 and -7, closed (v7-toast). Ring at 14.22 and 14.47:1. A new toast keeps the focus on Close message. My F probe: also inside Settings, Enter gives the focus back to #lookPopups and Settings stays open.
- settings-whole-2, closed (sw v1 C). Every At a glance button focuses #tab-<page>; on a phone, #setBack. My G probe: a phone tap goes to #setBack; the Security door from Passwords & keys lands on 'Encrypt with a passphrase'; openKeyFor while Settings is open lands on #key-openai.
- settings-whole-4, closed (sw v1 E). The mark is on #vault-key-openai.pn-row with offset -2px. My H probe (phone, light): the ring is inside the row and visible in adv2-fixGHI-H-phone-light-flash.png.
- shots-s1, closed for its case, with the regression in finding 1. The menu follows its button:
  - phone: dy 46 while following; closes after a 500px wheel with the focus on its ⋯; a menu low on the page opens above and follows.
  - scrolling up: follows.
  - chat list: follows, then closes with the focus back on its ⋯.
  - chat (Download reply menu): follows a scroll by code and closes once the button is out of sight, with the focus back.
- composer-menus-0, closed (p1-pull A3: the agent keeps Claude Haiku 5.5, and Settings shows it). My E probe after a pull:
  - agent removed: the list of agents opens, focus on Back;
  - agent renamed: the model is set on the renamed agent;
  - model changed elsewhere: the pick wins;
  - the agents pill as the door: works.
- composer-menus-4, closed by the builder's two pill tests.
- composer-menus-6, closed (p6-kinds). The Computer and Multi-agent lines say they open a menu, with nothing before the arrow; Settings says it opens a dialog.
- composer-menus-8, closed for the doors it named (p9-newchat: Ctrl+Shift+O closes the menu, focus goes to the input). Still open through the sync door: finding 2.

SEEN BUT NOT REPORTED
- A menu closed because its ⋯ went under the sticky page heading puts the focus on that ⋯ while it is hidden under the heading. Probe I: taskOpts-task-4 at 95–127 under H3#h-tasks at 88–134. Only after a wheel; scrolling it back would undo the wheel.
- A 'stay' toast whose Close button has the focus loses it to BODY if the next toast comes after Popups switched to 'Go away by themselves'. Only a sync of that setting can cause this; pre-existing.
- Menus closed out of sight give the focus back with preventScroll. This is by design.

## Repair

Commits: 2ae1eeb7fea8b1d594a77b5f6987299fa225e760 A menu stays open with its button when a sync or a reply draws that button anew, fd22e824ab9b47db3b9604158ab65b70821a6eed A project picked after a sync goes to the open chat, or says that it was deleted

### Fixed

- F1, web/app/ui/menu.js (regression from the shots-s1 cure): when a menu's button was drawn again while the menu was open (a Settings box refilled after a sync pull, or the chat redrawn during or after a reply), the next scroll anywhere closed the menu. The focus fell to BODY, and in Settings the next Esc closed Settings. (test: test/ui/menu-follow.test.js: 'a row’s menu in Settings stays with its ⋯ when a sync draws the row anew' (Scheduled tasks with 30 rows, task 6's ⋯ open, a sync pull refills the page, the wheel turns: the menu is still next to the new ⋯ with the focus in it, and the ⋯ says aria-expanded=true; Esc closes only the menu, the focus lands on #taskOpts-task-6 and Settings stays open; after a second sync, a click on the new ⋯ closes the menu and it says aria-expanded=false) and 'the Download menu of a reply stays open, with the focus, when the chat is drawn anew and scrolls'. The todo test 'the Download menu of a reply follows its button when the chat is drawn anew' needs the Lines for the merge; it passes in the scratch copy that has them.; failed before the cure: true)
  How: A live(n) helper returns the element itself while it is on the page, otherwise the element that now has its id. In openMenu, button() makes that stand-in the menu's button (m._anchor) and sets aria-expanded=true on it. follow() places the menu at the stand-in and closes it only once the stand-in is out of sight. onDown treats a click on the stand-in as a click on the button, so controls.js menuButton toggles the menu closed. shut() and Esc give the focus to live(returnTo). When nothing stands in for the button, a scroll leaves the menu open where it is as long as the menu has the focus (as at base-3); without the focus it still closes. Before the cure the Settings test got offset null (menu closed after the wheel) and the Download test got [false, 'BODY'].
- F2, web/app/features/projects.js openProjectMenu: assign() wrote to the chat object captured when + › Add to project opened. If a pull replaced that chat while the menu was open (renamed elsewhere, or the page's own echo after a reply), the project went to the old copy. If the chat was deleted on another device (takeDelete sets app.currentId = null without newChat), the toast still said 'Chat added to Kitchen' and no chat got the project. (test: test/ui/menu-follow.test.js: 'a project picked after a sync pull goes to the chat as it is kept now' (another device renames the open chat, the pull puts the renamed copy in place, Kitchen is picked: the kept chat is 'Roses, as named on the phone' with projectId p-kitchen, and the toast says 'Chat added to Kitchen') and 'a project picked for a chat that another device deleted meanwhile says so' (the toast says 'This chat was deleted on another device, so it was not added to Kitchen', Kitchen's chats are unchanged and draftProject stays null).; failed before the cure: true)
  How: assign(id, name) now looks the chat up by id in app.chats when the line is picked and writes to that copy. If the chat that was open is gone, it shows the toast 'This chat was deleted on another device, so it was not added to <project>' (the wording shares.js uses), changes nothing and returns false. The project toast shows only when assign returns true. New project passes the project's name as well. core/sync.js is unchanged. Before the cure the first test got projectId undefined, and the second test's toast said 'Chat added to Kitchen'.

### Not fixed

- F1, the Download reply part: the menu follows the Download reply button drawn in its place, and Esc gives the focus to it.
  Why not: The button has no id, and it is built in web/app/ui/message-parts.js, which belongs to the replies package. The exact line is under Lines for the merge in the report. It was tested in a scratch copy, where menu-follow passes 13/13 with the todo removed. Until that line is merged the test stays todo. Without it, the menu no longer closes or drops the focus on a scroll (that test passes), but it stays where it opened.
- Related, not in the two findings: row menus whose ⋯ has no id (Settings › Archived, Storage, Shared links, Agent programs, built by controls.js listRow) have nothing that stands in for them after a refill.
  Why not: Out of the findings' scope, so I kept the cure small. After a refill these menus no longer close on a scroll, but they do not follow the row. Esc or a picked line then leaves the focus on the page body, as at base-3. Two ways to cover them: give those ⋯ ids, as tasks.js, vault.js, council.js, services.js and sandbox/settings.js do, or add a row-based stand-in (data-key in the box with an id, plus the button's name) like the one ui/dialog.js uses for a dialog's opener. The second would touch ui/dialog.js or controls.js, which are outside my group.
- Related, not in F2: a project deleted on another device while + › Add to project is open can still be picked, and its id is written to the chat.
  Why not: Not part of the finding. It leaves a projectId that the project list no longer has. I noted it rather than widening the change to projects.js, a file outside my group.

### Checks

Lint (eslint with split/eslint.config.js on web/app): 0 errors, the 5 old warnings. node --test test/arch.test.js: 10/10. node --test test/unit/*.test.js: 234/234. These also pass in the scratch copy with the merge lines (lint 0 errors, arch 10/10).

Browser files, run with SLEUTEL_RUNNER_URL/TOKEN and --test-concurrency=2. Counts are tests/pass/fail/todo, at base-3 → now:
- menu-open 10/10/0/0 → same
- keyboard 9/9/0/0 → same
- controls 11/11/0/0 → same
- sidebar 82/74/0/8 → same (no todo test now passes)
- settings-doors 23/23 → 24/24 (round 1 added a test)
- vault 10/10 → same
- look 16/16 → 20/20 (round 1 added tests)
- tasks 25/25 → same
- settings-save 25/25 → same
- computer-page 18/18 → same
- agents-live 21/21 → same
- data 13/13 → same
- services 17/17 → same
- server-work 4/4 → same
- exports 5/5 → same
- mask-leaks 21/21 → same
- thread 6/6 → same
- sandbox 3/3 → same
- editor 8/8 → same
- env-editor 16/16 → same
- links 2/2 → same
- mask-plan-agents 140/134/0/6 → same
- replies 23/23 → same
- chat 7/7 → same
- sandbox-chat 84/78/0/5 → same. In the first run, one test failed with 'The sandbox service is not reachable' after 110 s. Run again alone: 78/0/5, the same as base-3.
- menus 30/30 → 30/29/1. Test 2 is the known round-1 change to the + menu lines, still waiting for its Lines for the merge; with them, the scratch copy gives 30/30.
- menu-follow: 8/8 at the start of this round → 13/12/0/1. It passed three more times in a row. The todo needs the merge line; with it the scratch copy gives 13/13.

The four new tests also run against a copy without the cures: tests 7, 8, 9 and 10 fail there for the reasons in the findings. The first commit alone also passes its own test file: 11 tests, 10 pass, 1 todo.

### Report

2b access, round 2. Branch fix-2b-access, worktree /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access. Two commits on top of db6554d:
- 2ae1eeb: menu.js plus tests 9, 10 and 11
- fd22e82: projects.js plus tests 7 and 8

Nothing was pushed or merged, and no other worktree was touched.

Both findings are fixed with tests that fail before the cure and pass after it. The only part still waiting is the Download reply menu following its redrawn button, which needs one line in a replies file (Lines for the merge below).

F1: the menu and a button drawn again (web/app/ui/menu.js)
- Cause: the menu holds the button element it opened at. A Settings refill (settings-replaced → refreshTab) or renderThread replaces that element. The follow() handler from shots-s1 then closed the menu on any scroll (!anchor.isConnected). The focus was inside the removed menu, so it fell to BODY, and in Settings the next Esc closed Settings.
- Cure, in menu.js only:
  - live(n): the element itself while it is on the page, otherwise the element that now has its id.
  - button(): that stand-in becomes the menu's button from then on. The menu follows it and closes once it is out of sight, a click on it toggles the menu closed, it gets aria-expanded, and Esc or a picked line give the focus to it.
  - With nothing standing in, a scroll leaves the menu open while the menu has the focus (as at base-3); without the focus it closes as before.
- Where I differ from the proposed fix: the proposal closed the menu at the next scroll whenever a stand-in exists. I let the menu move with the stand-in instead, because this group's goal is that a menu stays with its button while the page scrolls. The person keeps the menu they opened, next to the same row's ⋯. What the proposal guaranteed still holds: the focus never drops, Esc closes only the menu, and the focus returns to the new ⋯.

F2: the project menu after a pull (web/app/features/projects.js, outside my group and not owned by wave 3)
- This is the only file I changed outside my group. F2 cannot be closed anywhere else, because the write to the chat happens in openProjectMenu's assign().
- The fix: assign() now looks the chat up by id when the line is picked.
  - If the chat was deleted on another device, it says 'This chat was deleted on another device, so it was not added to <project>', which matches the wording of shares.js.
  - The project toast shows only when assign() actually applied the project.
- core/sync.js is unchanged.

Test changes in test/ui/menu-follow.test.js
- New tests 7–11; the three on scrolling (9–11) go before the vault test, which turns encryption on and so stays last.
- The pullBack helper now changes maxTokens by a new amount each time (window.__more) and repeats until the pull has brought new settings. Before, a second call right after the first sent settings the server already had, so nothing went up and the pull brought nothing back.
- The two project tests do the other device's step straight on the server (a rename via POST /batch put with a later updatedAt, or a del). They repeat it until the pull has taken it in, so a copy this device sends in between (for example after it names the chat) cannot make them flaky.

Lines for the merge
1. web/app/ui/message-parts.js (replies). Lines 41–42 here, 44–45 on gui-replies; the code is the same on every wave-3 branch, and message.js still passes i in the context. The diff is at /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access-runs2/lines-for-the-merge-message-parts.diff. Replace the downloadReply export with:
```
// The button has an id of its own, the chat and the place of the reply in it: when the chat is drawn anew while its menu is
// open (a sync, another reply), the menu goes on at the button drawn in its place (ui/menu.js).
export const downloadReply = ({ chat, i, text }) => {
  if (!text) return null;
  const b = actButton({ icon: I.down, text: 'Download reply', popup: 'menu', run: b => openMenu(b, replyFormats(chat, text)) });
  b.id = `download-${chat.id}-${i}`;
  return b;
};
```
   Each reply is drawn once (thread.js), so the id is unique on the page. After merging, remove the todo option from 'the Download menu of a reply follows its button when the chat is drawn anew' in test/ui/menu-follow.test.js; that diff is at /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access-runs2/lines-for-the-merge-menu-follow-todo.diff.
   I tested it in a scratch copy, /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access-runs2/merge-copy, which differs from the branch only in the three merge-line files: menu-follow 13/13, lint 0 errors, arch 10/10.
2. Still open from round 1: test/ui/menus.test.js test 2 (the + menu lines), diff at /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access-runs/lines-for-the-merge-menus.diff. It still applies cleanly and gives menus 30/30 in the same scratch copy. Until it is merged, menus test 2 fails on this branch, as after round 1.

Checks
Lint has 0 errors; arch 10/10; unit 234/234. Across 27 browser files, nothing that passed at base-3 fails, apart from the known menus test 2. The full counts are in checks. The logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-access-runs2/ (r2-*.log, final-/before3-/merge4-menu-follow.log, merge-menus.log, again-sandbox-chat.log).

Notes, outside the two findings
- Row menus whose ⋯ has no id (Archived, Storage, Shared links, Agent programs) do not follow their row after a refill. Esc there still leaves the focus on the page body, as at base-3. Ids on those ⋯, or a stand-in by row as ui/dialog.js uses, would cover them.
- A project deleted elsewhere while the menu is open can still be picked, which leaves the chat with an id the project list no longer has.
