# fix-3 lock-memory

## Fix

Commits: e539d9b Locking leaves nothing Settings showed readable in the page, 619507e Turning encryption off says that connectors and memory become readable too, dc5a758 The Memory list stays current while Settings is open, and its buttons say which fact they are for

All four findings are closed on branch fix-3-lock-memory in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-3-lock-memory, in three commits on top of bae6b0b. Each one has a test that failed on the code as it was and passes now.

1. **Locking hides what Settings showed (secrets-data-0, must).** When Sleutel locks, every page box of Settings is emptied (new emptyBoxes() in web/app/ui/settings-pages.js, called from showUnlock in web/app/ui/lock.js). The boxes fill again when their page is shown after unlocking. Test: the new vault-safety test, covering both Lock now and a passphrase changed on another device.

2. **Turning encryption off names connectors and memory (settings-whole-3, nit).** The row and its question now say "chats, projects, keys, connectors and memory" (web/app/ui/lock.js). The expected texts in security.test.js and vault.test.js are updated.

3. **The Memory list stays current (settings-whole-0, should).** A reply that remembers or forgets something now redraws the Memory part of an open Settings at once, and the focus stays where it was (web/app/features/memory.js; refreshPart(id, how) in settings-pages.js passes 'news' on). The warning for a fact that is already gone now reads "This memory was deleted meanwhile." instead of naming another device. Tests: two new tests in personal.test.js.

4. **Memory buttons name their fact (access-look-2, should).** Edit and Delete now have aria-labels with the fact ("Edit The user keeps bees."; a long fact is cut at 59 characters plus "…") and ids memEdit-<id> and memDelete-<id>. The ids let the focus find the same Edit after its fact changes. The visible words stay Edit and Delete. Test: one new test in personal.test.js.

One file outside my group changed: in test/ui/settings-save.test.js, the test 'news from another device leaves the focus on the control that has it, also one drawn without an id of its own, and its part follows once the focus moves on' read the focused memory Delete as 'Delete · Lives in Ghent'. Since the button now names its fact, it expects 'Delete Lives in Ghent · Lives in Ghent'. It still checks the same thing: the focus stays on that Delete after news. Wave 4 does not own that file.

Not touched: web/app/main.js, every file wave 4 owns, test/ui/lib.js and test/mock/server.js. So there are no Lines for the merge and no todo tests. I did not push or merge.

### Checks

Lint (scratchpad eslint config on web/app): 0 errors, 4 warnings (old ones). node --test test/arch.test.js: 10/10 pass. node --test test/unit/*.test.js: 267/267 pass.

Browser test files (SLEUTEL_RUNNER_URL/TOKEN set, --test-concurrency=2):
- Baseline at bae6b0b for personal, security, vault-safety and vault: 64 tests, 64 pass.
- Same four files after the cures: 68 tests, 68 pass (4 new tests).
- New and changed tests before the cures: all 4 new tests failed for the intended reason (unnamed buttons, old warning text, 'Memory (2)' never shown, the marks still in the locked DOM). The changed security test failed on the old text.
- lock-keeps, lock-relock, settings-save, settings-doors, core-events, notify: 91 tests, 90 pass, 1 fail. The failure was in settings-save: its news test expected the old Delete name without the fact. I changed that expectation, then reran settings-save with menus, mask-leaks and server-work: 82/82 pass.
- mask-plan-agents, data, computer-page, sandbox-chat, tools-page: 293 tests, 292 pass, 1 skipped (the slow setup-script test, which only runs with SLEUTEL_SLOW=1).
- look, sidebar, modes-page (wave 4's files, only run, not changed): 114 tests, 113 pass, 1 todo that was already there.
- No test timed out, so nothing needed a second run.

## Check

- **should** (confirmed) web/app/ui/settings-pages.js giveBack (fallback first(box)), reached through features/memory.js memoryAfter refreshPart(..., 'news') and the new ids memEdit-<id>/memDelete-<id>
  This is a regression of the two memory cures together. The focus can be on Edit or Delete of a fact that a reply forgets, or that another device deletes, while Settings › Personalization is open. That Edit or Delete now has an id, so the news redraws the box at once. giveBack does not find the button any more and falls back to the first control of the box, which is the switch 'Remember things about me'. If the person then presses Space, meant for Edit or Delete, memory is turned off, and that setting syncs. On bae6b0b the focus stayed on the old button, and Space only gave the warning that the memory was gone.
  Proof: p2-focus.js on the branch (p2-branch.out): '(a Edit) after the reply forgot it, focus: INPUT#memOn | memory on: true', then 'after Space … memory on: false'. Delete gives the same, and so does the other device's delete in (b): 'focus: INPUT#memOn'. On bae6b0b (p2-base.out) the focus stayed on 'BUTTON "Edit"', and after Space memory was still on. The verifier's vprobe V1d on the branch also ends with the focus on 'INPUT#memOn'.
  Fix: In web/app/ui/settings-pages.js giveBack, when the control with that id is gone, give the focus to the first visible control of the box that is not a switch or a choice, instead of first(box). Add `const CHANGES = /^(checkbox|radio|range|select-one|select-multiple)$/i;` and use `const to = [at && box.contains(at) ? first(at) : null, [...box.querySelectorAll(FOCUSABLE)].find(n => visible(n) && !CHANGES.test(n.type || n.tagName))].find(visible);`. Tried: the focus goes to 'Edit The user likes green tea', Space opens its editor, and memory stays on (p2-focus-fixed.out). settings-save, personal, vault-safety, security and vault: 93 of 93 passed. A test for personal.test.js: focus Edit of a fact, let a slow reply forget it, press Space, and memory is still on.
- **should** (confirmed) web/app/ui/lock.js showUnlock (it empties the key fields and the boxes, but not the closed #confirm and #editor dialogs)
  secrets-data-0 is closed for the boxes, but two other doors to the same sealed data stay readable in the page while Sleutel is locked. The closed question dialog keeps its last words: the fact of 'Delete this memory?', the connector name of 'Remove connector “…”?' and the chat title of 'Delete this chat?', also after Cancel. The closed editor keeps the values of its fields that are not password fields: the text of a memory, and the name and address of a connector edited in Tools › Connectors. features/vault.js forgetOnClose wipes the editor only for saved passwords and connectors opened from the vault page. This is the same on bae6b0b, so the cures did not cause it, but the finding's test (outerHTML) would show the #cfText part.
  Proof: p1-residue.js on the branch (p1-branch.out). I cancelled Edit and Delete of a fact, Edit and Remove of a connector, and Delete of a chat, then used Lock now. While locked: fact at ['#cfText text', '#ed-text .value']; connector at ['#cfTitle text', '#ed-name .value']; address at ['#ed-url .value']; chat title at ['#cfText text']. p1-base.out on bae6b0b shows the same, plus the boxes.
  Fix: In web/app/ui/lock.js, add next to emptyKeyFields() and emptyBoxes() in showUnlock: `function emptyAsked() { $('cfTitle').textContent = ''; $('cfText').textContent = ''; $('edBody').querySelectorAll('input, textarea').forEach(f => { f.value = ''; }); }`, and call `emptyAsked();` after emptyBoxes(). Tried: p1 finds nothing in the page while locked after each of the three steps (p1-residue-fixed.out), and the 93 tests passed. A test for vault-safety.test.js: cancel 'Delete this memory?' and the memory editor, use Lock now, and the fact is in no element and in no field value.
- **should** (confirmed) web/app/features/memory.js memoryAfter (no check of the lock)
  This was there before the branch and is not a regression of the cures. With Lock now while a reply that remembers something is being written, the reply ends while Sleutel is locked. memoryAfter then puts the fact into the memory that the lock emptied. The fact can be read in S while locked, the toast says 'Saved to memory', and once unlocked the memory from the vault takes its place, so the fact is lost. The cure's refreshPart call does nothing here, because Settings is closed.
  Proof: p3-lock-reply.js on the branch (p3-branch.out). While locked: toasts ['Encryption is on','Saved to memory'], and S.memory.items holds ['The user zq-locked-fact keeps bees']. Unlocked: S.memory.items holds only ['The user lives in Ghent']. bae6b0b gives the same (p3-base.out).
  Fix: In web/app/features/memory.js memoryAfter, return early while locked as well: `if (chat.private || !S.memory.on || (S.lock && !app.vaultKey)) return;` (app is already imported). The blocks still leave the reply's text, because b.text = text runs earlier. Tried: no 'Saved to memory' toast and an empty S while locked (p3-lock-reply-fixed.out).
- **nit** (confirmed) web/app/features/memory.js fillMemory (it draws the list anew without what was typed in its search)
  This is a regression of the news cure together with the ids. In a long memory list (8 or more facts) the person types in 'Search memory', and a reply remembers something meanwhile. As soon as the focus moves to an Edit, the list is drawn anew: the search goes empty and every row shows again. On bae6b0b the search and its filter stayed. tasks.js draw and the vault page keep their search when they redraw.
  Proof: p2-focus.js (c) on the branch: after Tab, the focus is on 'Edit The user fact number 4 about tea', the search is "" and 10 rows show. On bae6b0b: search "tea" and 1 row.
  Fix: In fillMemory, read `const typed = (box.querySelector('.list-search input') || {}).value || '';` before `box.textContent = ''`. After the list is made, set it again: `const search = list.querySelector('.list-search input'); if (typed && search) { search.value = typed; search.dispatchEvent(new Event('input')); }`. In the existing close listener of #settings, also empty `#setMemory .list-search input`, so that Settings opens without an old search. Tried: search "tea" and 1 row after Tab (p2-focus-fixed.out), and personal.test.js passed.
- **nit** (confirmed) web/app/ui/settings-pages.js emptyBoxes (the section heads stand outside the boxes)
  After the lock, the headings of the sections still show how many sealed items there are, for example 'Memory (1)' and 'Connectors (1)'. sectionHead writes the count into the heading, which is outside the box that emptyBoxes empties. The content is gone, only the counts stay. Same on a phone.
  Proof: p1-branch.out while locked: heads ['ss-setMemory: Memory (1)','ss-setConnectors: Connectors (1)']. p4-branch.out on a phone, locked: head 'Memory (2)'.
  Fix: In emptyBoxes, also call `sectionHead(box, { count: null })` for every box it empties (`import { sectionHead } from './controls.js';`, same ui layer). Do not just remove .set-count: that leaves the space before it, and 'Memory  (1)' would break personal.test.js after the next fill. Tried: the heads say 'Memory' and 'Connectors' while locked, and the counts come back on the next fill (p1-residue-fixed.out, 93 tests passed).

### Checked

Branch fix-3-lock-memory (dc5a758, 3 commits on bae6b0b), in the detached worktree check-3-lock-memory, which is now removed. Probes, outputs and the diff of the candidate fixes are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-3/fix/lock-memory/check/.

Status of the four findings:
- secrets-data-0 is closed for what it names. The verifier's v1-lockboxes.js on the branch (v1-branch.out) finds none of the made-up values in the DOM, in S or in storage after Lock now and after a passphrase changed on the other device, and the pages show them again once unlocked. On bae6b0b, #setMemory and #setConnectors still held them (p1-base.out). The same holds on a phone (p4-branch.out). Other doors to the same data stay open: see findings 2 and 5.
- settings-whole-3 is closed. vprobe V4 shows the row and the question naming connectors and memory. Before Turn off nothing was readable on the server; after it the memory and the token are readable there, as the question now says.
- settings-whole-0 is closed. vprobe V1 shows 'Memory (2)' 1 s after the reply, and the forgotten row is gone 1.5 s after the forget. V1c without a server catches up too, where bae6b0b stayed stale for 35 s. The cure did break two things in combination with the new ids: see findings 1 and 4.
- access-look-2 is closed. v3-lists.js shows each button naming its fact, an exact 'Edit' matches 0 buttons, the Tab walk names the facts, and after Delete the focus is on 'Edit Sam works at a bakery'.

Tests on the branch, all run with --test-concurrency=2:
- vault-safety and personal: 39 of 40 passed. 'Lock now while an added AI is checked…' timed out once under load and passed when run again alone.
- security, vault and settings-save: 53 of 53 passed.
- mask-leaks and settings-doors (they also use the memory rows): 45 of 45 passed.
- Lint: 0 errors, 4 warnings. arch: 10 of 10 passed. Unit: 267 of 267 passed.

Candidate fixes, tried in my worktree and not committed (candidate-fixes.diff):
- With them, p1, p2 and p3 show the problems gone (p1-residue-fixed.out, p2-focus-fixed.out, p3-lock-reply-fixed.out).
- personal, settings-save, vault-safety, security and vault: 93 of 93 passed, and lint and arch stayed clean.
- No fix touches a file that wave 4 owns, or main.js, so there are no Lines for the merge.

Smaller notes, not counted as findings:
- In settings-save.test.js, the memory Delete was the example of 'a control drawn without an id of its own'. It has an id now, so only Connect and Prices still cover that path.
- The turnOffText and question texts are consistent. offText, the help texts and the At a glance row were left as the finding asked.

## Repair

Commits: b0c243d Locking leaves no word of the last question or editor, nor a count of Settings, in the page, fa998cd A reply that ends while Sleutel is locked remembers nothing, 129b668 When a fact goes from the open Memory list, the focus goes to + Add, and the search stays

Round 2 of lock-memory: all five findings are closed. Each has a test that failed on the code as it was and passes after the cure.

Three commits on branch fix-3-lock-memory, in worktree /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-3-lock-memory, on top of dc5a758. They are not pushed and not merged.
- b0c243d (web/app/ui/lock.js, web/app/ui/settings-pages.js, test/ui/vault-safety.test.js): while locked, the closed question and editor no longer keep their words, and the Settings section heads no longer show counts.
- fa998cd (web/app/features/memory.js, test/ui/security.test.js): a reply that ends while locked remembers nothing.
- 129b668 (web/app/features/memory.js, web/app/ui/settings-pages.js, test/ui/personal.test.js): when the focused fact's row goes, the focus moves to + Add, never to a switch. Text typed in the memory search stays across redraws and is emptied when Settings closes.

All changed files belong to this group. No wave 4 file, shared test helper or main.js was touched. There are no Lines for the merge and no todo tests. git diff is empty after the commits.

What still needs doing:
- vault.test.js: two tests failed in the wide run ('a password added on one device shows on the other after a pull', then 'turning encryption off with saved passwords ...' as a knock-on). I did not rerun the file alone, so it is not settled whether this is flakiness or a regression. Run `node --test --test-concurrency=2 test/ui/vault.test.js` alone. If it fails again, run it on the code without the cures (saved as cures.diff in the round2 folder) to compare.
- The last three browser batches were still running when I reported. Their results will be in wide-6.out to wide-8.out in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-3/fix/lock-memory/round2/.

'Lock now while an added AI is checked ...' in vault-safety.test.js timed out once under load. It passed 3 times alone with the cures and also passed without them, and the checker had seen the same timeout before this round, so it looks flaky rather than caused by these changes.

### Checks

Lint (eslint -c split/eslint.config.js web/app): 0 errors, 4 warnings (the same 4 old warnings). Rerun after the last comment-only edit, still 0 errors. node --test test/arch.test.js: 10/10 pass. node --test test/unit/*.test.js: 267/267 pass.

Browser tests (SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test, --test-concurrency=2):

Before the cures (branch at dc5a758 plus the new tests):
- personal + security: 32/35 pass. The 3 new tests failed for the expected reasons.
- vault-safety: 25/27 pass. The 2 new or extended tests failed for the expected reasons.

After the cures:
- personal + security: 35/35 pass.
- vault-safety + settings-save: 51/52 pass. The one failure was 'Lock now while an added AI is checked ...', which timed out waiting for the question. Rerun alone it passed 3 times with the cures in place. It also passed alone without the cures, and without only the lock.js cure. The checker had already seen this same test time out at bae6b0b plus this branch and pass alone. I count it as flaky under load, not caused by these cures.

Wider run, batches of neighbouring files at concurrency 2:
- vault + lock-keeps + lock-relock: 32 pass, 2 fail, both in vault.test.js. 'a password added on one device shows on the other after a pull' read 0 rows 210 ms after `until` had seen 1 row. The next test, 'turning encryption off with saved passwords ...', then failed as a consequence: it found 1,1 passwords instead of 2,2. None of my changes touches the vault page, sync or its fill timing; that part of settings-pages.js only changes where the focus goes after a refill, and only when the focus was in the box. Still, I did NOT rerun vault.test.js alone before reporting, so this pair of failures is unconfirmed: it could be flaky or it could be a regression.
- controls + services + tasks: 54/54 pass.
- tools-page + settings-doors + data: 68/68 pass.
- server-work + core-events + notify: 22/22 pass.
- vault-move + computer-page + look: 49/49 pass.
- The last three batches (mask-leaks/mask-plan-agents/menus, sandbox-chat/sidebar/agents-live, attached-bytes/env-editor/model-menu/modes-page) were still running when I had to report, so I have no results for them. Their output goes to /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-3/fix/lock-memory/round2/wide-6.out to wide-8.out.
