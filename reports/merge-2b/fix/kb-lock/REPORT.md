# Fix group kb-lock

## Fix

Commits: b77800abebde7cb739b6f2277d8a40668c624993 The text of project files follows encryption and leaves with the account (branch fix-2b-kb-lock, on base-3 6a2a965)

### Fixed

- secrets-data-0 (must): the server copy of a project file kept the form it had when it was added. It stayed readable after Encrypt, and stayed sealed after Turn encryption off or Change passphrase, so other devices could no longer read it. (test: test/ui/lock-keeps.test.js. Real test: 'a file another device added with the lock it still had goes up readable once that device takes in that encryption went off'. Todo until the Lines for the merge (all four pass in the scratch copy that has them): 'a project file added before encryption is sealed on the server and in this browser once encryption is on', 'after Change passphrase this device, and another one unlocked with the new passphrase, read the files', 'turning encryption off keeps the files readable again, in this browser and on the server', 'that device reads the files that were there before as well, as the device that turned encryption off does'.; failed before the cure: true)
  How: core/sync.js takeSettings now tells 'encryption-off-elsewhere' with the key just before the key is dropped. On that event, features/kb.js kbOpenAgain opens every copy this browser sealed with that key and keeps it readable. It also sends the file up readable where the server copy is still sealed or cannot be checked; a file already deleted from the server stays deleted. For the lock changing on this device, kb.js exports kbFiles() and kbKeep(files). kbFiles takes the current key and the list of files right away, and reads every file this browser keeps, plus the listed files that are only on the server, with that key. kbKeep then stores them again under the new lock, here and on the server. Each file is marked unsynced first, so kbGet retries an upload that fails. ui/lock.js and main.js must call these two (Lines for the merge).
- secrets-data-1 (must): Sign out, Forget this device and another account signing in left the IndexedDB database 'sleutel-kb-<e-mail>' readable. Forget everything without an account left 'sleutel-kb-local'. (test: test/ui/lock-keeps.test.js. Real tests: 'Sign out deletes the text of the project files from this browser' and 'another account signing in deletes the text of the project files of the one before from this browser'. Todo until the line for ui/lock.js (passes in the scratch copy): 'Forget everything on the unlock screen of a browser without an account deletes the text of its project files'.; failed before the cure: true)
  How: core/storage.js: new kbBase(acct) names the database. core/account.js: new export forgetFiles(email = ACCT) deletes it and waits until it is gone, until another tab is found to hold it open, or 3 s at most. forget() waits for this before it removes the localStorage keys. switchAccount and forgetDevice are now async; their callers do not wait for them, and both leave the page at the end. features/kb.js: KBDB opens kbBase() and closes its connection on versionchange, so the open page does not block the delete. Forget everything calls forgetFiles() (Lines for the merge).
- secrets-data-2 (should): with encryption on, the text of every project file was kept readable in IndexedDB, also while Sleutel was locked. (test: test/ui/lock-keeps.test.js, all real tests: 'a file added with encryption on is kept sealed in this browser and on the server, also while Sleutel is locked', 'a file left readable from before is sealed in this browser and on the server once a chat here reads it', 'a file left readable from before is sealed in this browser and on the server at the next unlock, before a chat reads it'.; failed before the cure: true)
  How: features/kb.js: KBDB.put stores through SYNC.wrap. While encryption is on the copy is sealed; while Sleutel is locked the seal fails, and the file is held in memory only (the same fallback as before for a failing database). Reads open the copy with the current key. kbGet seals a copy left readable from before: it marks it unsynced, seals it here, then sends a sealed copy up where the server copy is readable or cannot be checked. It also sends up sealed a readable server copy that it reads. Uploads no longer carry the unsynced mark. core/sync.js resume() is called only at the end of a successful unlock in ui/lock.js; it now tells 'unlocked'. On that event kbSealKept stores what was held in memory and seals the copies left readable. Work on one file (read, seal, open again, store) runs one step at a time, and each step looks at the file as it is then (inTurn). ids() no longer creates the database when it does not exist, so unlocking does not make an empty one.

### Not fixed

- secrets-data-0, the part on this device: Encrypt with a passphrase, Change passphrase and Turn encryption off here.
  Why not: This needs lines in web/app/ui/lock.js (vault-lock) and web/app/main.js (modes), which belong to wave 3. They are given under Lines for the merge in the report and in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/kb-lock-runs/merge-lines.patch, and were tested in a scratch copy (lock-keeps 12/12). Until they are in, tests 1, 5, 6 and 8 stay todo. Do not ship the branch without these lines: until then, Change passphrase or Turn encryption off on this device leaves this device's copies sealed with a key that no longer exists.
- secrets-data-1, Forget everything on a browser without an account.
  Why not: This needs one line in web/app/ui/lock.js (wave 3's vault-lock): forgetFiles() after localStorage.removeItem(LS_VAULT). The line is given and tested in the scratch copy. Test 11 stays todo until then.
- Observation, not one of the three findings: project files added before the first sign-in in a browser.
  Why not: Not changed, because it is outside the confirmed findings. adopt() in core/account.js moves the chats, projects and settings to the account, but not the 'sleutel-kb-local' database. Those files were never uploaded (kbAdd marks a file unsynced only when sync is on). So the account lists them but no device can read them, and their text stays readable in 'sleutel-kb-local' after Sign out. Suggested fix: in adopt, copy the records into kbBase(email) marked unsynced, then delete 'sleutel-kb-local'.
- Observation: narrow cases that are still open.
  Why not: Left as they are, since they are small and outside the findings. (1) Change passphrase while a listed file that this browser does not keep cannot be fetched (offline): that file keeps the old seal on the server. On base-3 this happened to every file. (2) A file still being read by kbAdd at the moment the lock changes is not in kbFiles' list and keeps the lock it was stored with. (3) The passages index (kbIndex) of files read in this page stays in memory while locked; it is not written to storage.

### Checks

All three findings are closed in my files. Five tests stay todo until the Lines for the merge are in; with those lines all 12 new tests pass.

- **Lint** (eslint -c scratchpad/split/eslint.config.js web/app): 0 errors and the same 5 old warnings as base-3 (chat/versions.js twice, core/providers.js, features/visuals.js, features/voice.js).
- **Arch** (node --test test/arch.test.js): 10/10 pass on base-3 and on b77800a.
- **Unit** (node --test test/unit/*.test.js): 233/233 pass on base-3 and on b77800a.
- **Browser files**, with SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test and --test-concurrency=2: data, mask-leaks, sidebar, keyboard, menus, core-events, vault-safety, vault, server-work, settings-save, start, plus the new lock-keeps.

| Run | Tests | Pass | Fail | Todo |
|---|---|---|---|---|
| base-3, 11 files | 222 | 214 | 0 | 8 |
| b77800a, 12 files, final run | 234 | 221 | 0 | 13 |
| lock-keeps alone on base-3 | 12 | 1 | 6 | 5 |
| lock-keeps alone on the branch | 12 | 7 | 0 | 5 |
| scratch copy with the Lines for the merge, 9 files | 113 | 113 | 0 | 0 |

- **Todo tests on the branch:** the same 8 old todo tests as base-3, plus the 5 lock-keeps tests that need the Lines for the merge. None of the todo tests passes.
- **lock-keeps on base-3:** tests 2, 3, 4, 7, 9 and 10 fail at their main assertions.
- **Scratch copy:** /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/kb-lock-runs/merge-trial. Lint 0 errors and 5 warnings, arch 10/10, lock-keeps 12/12. The 113 tests cover lock-keeps, vault-safety, core-events, server-work, mask-leaks, settings-save, vault, start and data.
- **First full branch run** (before the last two changes): 234 tests, 219 pass, 2 fail, 13 todo.
  - lock-keeps test 7 failed because of a race in the test itself: device B's own pull after unlocking could pick up A's passphrase change. Fixed in two places: unlockAfterPull now waits for that pull, and work on one file now runs one step at a time.
  - vault-safety 'Lock now while a pull opens the vault of settings another device changed loses no key...' failed on timing, not a timeout. Run alone right after, vault-safety passed 19/19, and the test passed in the final full run.

Run outputs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/kb-lock-runs/: base-browser.out, branch-browser.2.out, lock-keeps.final-on-base.out, merge-trial.browser.1.out, vault-safety.alone.1.out.

### Report

## kb-lock fix round (wave 2b review, lens secrets-data)

All three findings are fixed in my files. Two parts still need lines in wave 3's ui/lock.js and main.js. Those lines are given below and were tested in a scratch copy, where all 12 new tests pass.

**Do not ship this branch without the Lines for the merge.** On this branch alone, files are kept sealed with the passphrase key, but nothing re-seals them when the key changes on this device. So until the lines are in:
- After Change passphrase, this device can no longer read its project files (test 5 shows this). On base-3 it still could, because the files were kept readable there.
- After Turn encryption off here, this device's copies stay sealed with a key that no longer exists. They come back only from a readable server copy.

Merge kb-lock together with the lines when wave 3 is merged. If kb-lock goes into solid first, apply the lines at the same time.

- **Branch:** fix-2b-kb-lock, one commit b77800a on base-3 (6a2a965).
- **Worktree:** /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix-2b-kb-lock
- **Changed:**
  - web/app/features/kb.js
  - web/app/core/sync.js
  - web/app/core/account.js
  - web/app/core/storage.js
  - new: test/ui/lock-keeps.test.js
- **Not touched:** no file outside the group, and no wave 3 file. Not pushed, not merged.

### What a person notices
- **Encryption on:** the text of project files is kept sealed in this browser, also while Sleutel is locked, and goes to the server sealed. A file left readable from before is sealed, here and on the server, once a chat reads it or at the next unlock. (secrets-data-2)
- **Encryption turned off on another device:** this device opens what it sealed with the key it had and keeps it readable. It also sends up readable any file it had added under the lock it still had. (secrets-data-0, the part about other devices)
- **Sign out, Forget this device, another account signing in:** the project-file database of that account is deleted from this browser. (secrets-data-1)
- **With the Lines for the merge:** Encrypt with a passphrase, Change passphrase and Turn encryption off on this device store every file again, here and on the server, so every device reads them. Forget everything without an account deletes 'sleutel-kb-local'.

### How it works
- **core/storage.js:** new `kbBase(acct)` names the database.
- **core/account.js:**
  - New `forgetFiles(email = ACCT)` deletes the database. It waits until it is gone, until another tab is found to hold it open, or 3 s at most.
  - `forget()` waits for it before removing the localStorage keys.
  - `switchAccount` and `forgetDevice` are now async.
- **core/sync.js:**
  - `takeSettings` tells 'encryption-off-elsewhere' with the key, just before the key is dropped.
  - `resume()` tells 'unlocked'. Only showUnlock's go calls it, at the end of a successful unlock.
- **features/kb.js:**
  - KBDB stores through SYNC.wrap: sealed while encryption is on, and held in memory only while locked. It reads with the key in hand.
  - It closes its connection on versionchange, so the open page does not block a delete.
  - `ids()` does not create a database that does not exist.
  - kbGet seals copies left readable, here and on the server.
  - `kbFiles()` and `kbKeep(files)` are the hand-over for a lock change on this device.
  - The listeners: 'unlocked' runs kbSealKept, and 'encryption-off-elsewhere' runs kbOpenAgain(key).
  - Work on one file runs one step at a time (inTurn).

### Where I did not follow the review's suggested fix
1. **'unlocked' comes from SYNC.resume() in core/sync.js, not from a new line in ui/lock.js.** resume is called only at the end of a successful unlock, so lock.js needs no extra line and test 4 is already a real test. If vault-lock stops calling SYNC.resume() there, test 4 fails.
2. **Forget everything uses `forgetFiles()`**, the same code as Sign out, instead of a bare deleteDatabase.
3. **kbFiles takes the key synchronously and returns a promise.** lock.js calls it before the key changes and does not need to wait for it, so there is no moment where the key has changed but the files were not read yet.

### Lines for the merge
As a patch: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/kb-lock-runs/merge-lines.patch. `git apply --check` passes on b77800a. It covers lock.js, main.js and the todo marks in the test.

**web/app/ui/lock.js (vault-lock):**
1. Add the import:
   `import { forgetFiles } from '../core/account.js';`
2. Above `function setPassphrase(change) {`, add:
   ```js
   // The text of the project files follows the lock (features/kb.js; main.js hands over these two): read right before the
   // lock changes, with the key in hand then, and kept again once it changed.
   let lockFiles = { read: () => Promise.resolve([]), keep: () => {} };
   export function setLockFiles(read, keep) { lockFiles = { read, keep }; }
   ```
3. In enableLock:
   - The first line becomes:
     `const salt = b64(crypto.getRandomValues(new Uint8Array(16))), files = lockFiles.read();`
   - Inside the try, after `saveSettings(); paintLock(); toast('Encryption is on');`, add:
     `lockFiles.keep(files);`
4. In turnLockOff:
   - Right after the confirmDialog line, add:
     `const files = lockFiles.read();`
   - After `saveSettings(); paintLock(); toast('Encryption is off');`, add:
     `lockFiles.keep(files);`
5. In ulWipe, in the branch without an account (Forget everything), the start becomes:
   `localStorage.removeItem(LS_VAULT); forgetFiles(); delete S.lock; ...`

If vault-lock has reshaped these functions, keep two rules:
- Call `lockFiles.read()` synchronously, before `app.vaultKey` or `S.lock` changes.
- Call `lockFiles.keep(files)` once the new lock is fully in place: both set, or both gone.

Also keep `SYNC.resume()` as the last call of a successful unlock.

**web/app/main.js (modes):**
- `import { filesCommand, kbFiles, kbKeep, projectFilesEntry } from './features/kb.js';`
- `import { idleSettings, setLockFiles, showUnlock, wireIdleLock } from './ui/lock.js';`
- After the on(...) listeners, add:
  `setLockFiles(kbFiles, kbKeep);                  // the text of the project files follows the lock when it changes here`

**test/ui/lock-keeps.test.js** (my file), once those lines are in:
- Remove `{ todo: NOT_HANDED }` from tests 1, 5, 6 and 8.
- Remove `{ todo: NOT_WIPED }` from test 11.
- Remove the two constants and the comment above them.
- Header lines 13-14 can go as well.

Scratch copy with all of this applied: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/kb-lock-runs/merge-trial. lock-keeps passes 12/12. Together with the lock-related files (vault-safety, core-events, server-work, mask-leaks, settings-save, vault, start, data): 113 tests, 113 pass, 0 fail.

### Tests (test/ui/lock-keeps.test.js, 12 tests)

| # | Test | Kind | base-3 | Branch | With the merge lines |
|---|---|---|---|---|---|
| 1 | Encrypt seals the file here and on the server | todo, needs the hand-over | fails | fails | passes |
| 2 | A file added with encryption on is sealed here and on the server, also while locked | real | fails | passes | passes |
| 3 | A file left readable is sealed once a chat reads it, also when only the server copy is readable | real | fails | passes | passes |
| 4 | A file left readable is sealed at the next unlock | real | fails | passes | passes |
| 5 | After Change passphrase, both devices read the files | todo, needs the hand-over | fails | fails | passes |
| 6 | Turn encryption off makes the files readable here and on the server | todo, needs the hand-over | fails | fails | passes |
| 7 | A file the other device added with its old lock goes up readable once it takes in that encryption is off | real | fails | passes | passes |
| 8 | That device also reads the earlier files | todo, needs the hand-over | fails | fails | passes |
| 9 | Sign out deletes the text | real | fails | passes | passes |
| 10 | Another account signing in deletes the text of the previous one | real | fails | passes | passes |
| 11 | Forget everything without an account | todo, needs the Forget everything line | fails | fails | passes |
| 12 | The pages logged no errors | real | passes | passes | passes |

The real tests (2, 3, 4, 7, 9 and 10) fail on base-3 at their main assertions.

### Other issues I saw but did not change
- **Files added before the first sign-in:** `adopt()` in core/account.js does not move 'sleutel-kb-local' to the account. Those files were never uploaded, so the account lists them but no device can read them, and their text stays readable after Sign out. Suggested fix: on adopt, copy the records into `kbBase(email)` marked unsynced, then delete 'sleutel-kb-local'.
- **Change passphrase while offline:** a listed file that this browser does not keep, and cannot fetch at that moment, keeps the old seal on the server. On base-3 this happened to every file.
- **A file being added during a lock change:** a file still being read by kbAdd at that moment keeps the lock it was stored with.
- **Passages in memory while locked:** the passages index (kbIndex) of files read in this page stays in memory while locked. It is never written to storage.

## Check

### Findings

- **confirmed must** Merge order: b77800a without /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/kb-lock-runs/merge-lines.patch (web/app/ui/lock.js enableLock, turnLockOff and ulWipe; web/app/main.js). Task #126 is merging the 2b fix groups into solid now.
  On its own, the branch makes Change passphrase and Turn encryption off on the device that makes the change permanently lose every project file. kb.js now keeps the local copy sealed, but without the merge lines nothing seals it again when the key changes. solid is at 6d6213d: lists is merged, kb-lock is not yet.
  Evidence: I ran p3-change-here.js on the branch alone. After Change passphrase the device reads [] right away, and still [] after a reload and an unlock with passphrase two. After Turn encryption off it reads [] right away and [] after a reload (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p3.branch.out). base-3 reads the file in all four cases (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p3.base.out). On the branch, lock-keeps tests 1, 5, 6, 8 and 11 fail; they are marked todo (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/t-lock-keeps.branch.1.out). A dry run shows that b77800a, and then merge-lines.patch, apply cleanly to solid as it is now.
  Fix: Merge b77800a only in the same commit as merge-lines.patch, with the await change of the fourth finding. The patch adds to lock.js setLockFiles, plus lockFiles.read() and keep() in enableLock and turnLockOff, and forgetFiles() in ulWipe; to main.js it adds setLockFiles(kbFiles, kbKeep). When wave 3's vault-lock rewrite of ui/lock.js lands (#184, in progress), carry the same calls into its enableLock, turnLockOff and the Forget button on the unlock screen. Otherwise keep kb-lock out of solid until wave 3 is in.
- **confirmed must** web/app/core/sync.js relock(); web/app/features/kb.js (nothing handles a relock)
  When another device changes the passphrase, any file this browser holds only under the old key is lost on every device. Two cases: (a) a file added here while the server could not be reached (still marked unsynced); (b) a file sent up from here with the old key after the other device changed the passphrase but before this device pulled again. relock() forgets the old key, while both the local record and the server copy stay sealed with it. In base-3, this device could still read both kinds of file.
  Evidence: I ran p2-unsynced-relock.js on the merge copy (b77800a + merge lines). B lists offline.txt but reads [], A reads [], and the server has no copy (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p2.merge.out). On base-3, B and A both read it (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p2.base.out). I ran p10-between.js (read form) on the merge copy: B lists between.txt and reads [], A reads [], and the server copy is sealed with the old key (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p10.merge.read.out). On base-3, B still reads it (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p10.base.read.out). With the fix below, B and A both read the file in P2 and in P10 (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p2.merge-fix3.out, /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p10.merge-fix3.read.out). A copy that holds only the unsynced files still loses P10 (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p10.merge-fix2.read.out).
  Fix: sync.js relock(): add `const key = app.vaultKey;` before takeSettings, and `emit('relocked', key);` after saveMeta(). kb.js: add KBDB.hold(id, v) (keep in memory) and KBDB.drop(id) (delete from the database only). Make KBDB.put keep the unsynced mark outside the seal: `if (kept.enc && v.unsynced) kept.unsynced = true;`. Add kbRelocked(key) and register it with on('relocked'). For each kept record that opens with that key, it holds the record in memory, adds the id to a `recheck` Set unless the record is unsynced, and drops it from the database. kbSealKept, after the flush: a sealed record marked unsynced goes up through goUp; an id in `recheck` goes through keepAsLock with the check of the sixth finding, so the server copy is sent again only when it does not open with the new key, and a file that answers 404 stays gone. The full diff is in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/proposed-branch-fixes.patch. Limit: case (b) is held in memory only, so a reload while still locked loses it.
- **confirmed should** web/app/core/sync.js relock(); web/app/features/kb.js
  secrets-data-2 is not closed on the relock path. When another device turns encryption on, this device shows the unlock screen and its chats leave localStorage, but the text of its project files stays readable in IndexedDB until it is unlocked, also after a reload.
  Evidence: I ran p1-relock-readable.js on the merge copy. With B's unlock screen open, IndexedDB holds 0 sealed records and the word is readable; the same after a reload while still locked (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p1.merge.out). With the fix, the database holds 0 records while locked and after a reload, and B reads the file after unlock (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p1.merge-fix3.out).
  Fix: Use the same kbRelocked as in the second finding. It drops every readable or old-key copy from the database at once and holds it in memory until unlock. With encryption newly on, the key it gets is null, so only the readable copies open, and kbSealKept seals and checks them at unlock.
- **confirmed should** merge-lines.patch: web/app/ui/lock.js enableLock() and turnLockOff()
  lockFiles.read() is started but not awaited before the key changes. If the page is closed or reloaded while files are still downloading, the new lock is already saved and kbKeep never runs. Every file is then lost: the local copy and the server copies stay sealed with a key that is gone.
  Evidence: I ran p4-change-then-close.js on the merge copy, with the download of a file A never opened slowed by 5 s, then Change passphrase followed by a reload. Afterwards A reads [] and B reads [] (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p4.merge.slow.out). On base-3, A and B read their files (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p4.base.slow.out). Without the delay, the merge copy keeps them (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p4.merge.fast.out). With the await, A and B read both files (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p4.merge-fix.slow.out), and lock-keeps passes 12/12 (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/t-lock-keeps.merge-fix.1.out).
  Fix: Change the merge lines in two places. In enableLock, make `const files = await lockFiles.read();` the first line inside try, before deriveKey. In turnLockOff, put `const files = await lockFiles.read();` right after the confirm, before dropAllPasswords(). The diff is in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/proposed-merge-lines-lock.patch. Whoever writes the new lock.js for wave 3 (vault-lock) needs the same order.
- **confirmed should** web/app/features/kb.js kbKeep(), kbFiles(), KBDB.put, kbSealKept()
  secrets-data-0 is not closed when Sleutel is locked during the hand-over. If the user encrypts and then taps Lock now while files are still downloading, the server copies stay readable for good. kbKeep calls listedIds() after awaiting the read, and while Sleutel is locked app.projects is empty. So nothing is marked or sent up, and the records kept at unlock carry unsynced:false. If the uploads are slow instead, a copy stays readable on the server until a chat reads the file.
  Evidence: I ran p5-encrypt-then-lock.js with a 3 s slow download on the merge copy. Both server copies are readable while locked, after unlock, and still after a chat read the files (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p5.merge.slow.out). The debug run shows the records with unsynced:false after unlock and no PUT (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p5.merge.debug.out). With slow uploads, remote.txt is readable on the server after unlock until a chat reads it (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p5.merge.put.out). With the fixes, the copies are sealed while locked in the slow-download case, and sealed at unlock before any read in the slow-upload case (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p5.merge-fix2.slow.out, /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p5.merge-fix2.put.out).
  Fix: kbFiles: mark a listed file unsynced when it reads it: `if (SYNC.on() && listed.has(id)) d.unsynced = true;`. kbKeep: remove the second listedIds() and send up `docs.filter(x => x.unsynced)`. KBDB.put: keep the unsynced mark outside the seal. kbSealKept: send a sealed record marked unsynced up through goUp. Optional: seal every body before the first upload in kbKeep, so that a Lock now in between does not leave the rest readable on the server until the next unlock.
- **confirmed should** web/app/features/kb.js keepAsLock()
  A server copy sealed with a key that no longer exists is never repaired, even by a device that still holds the text. base-3 left every file in this state after Change passphrase. keepAsLock only asks whether the server copy is sealed, not whether the current key opens it. With encryption off, a server copy that is still sealed is never looked at.
  Evidence: I ran p9-old-server-seal.js on the merge copy. B reads the file and seals its own copy, but A still reads [] (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p9.merge.out). In the off form, B reads it, also after a reload, and A reads [] (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p9.merge.off.out). With the check below, A reads the file after B's read (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p9.merge-fix2.out).
  Fix: keepAsLock: `const x = r && r.data; other = !!x && (S.lock ? !x.enc || !(await openWith(x, app.vaultKey)) : !!x.enc);`. For the off case (not tested): when SYNC.on() and !S.lock, kbGet calls keepAsLock once per page load for a file it holds, using a Set of ids already checked.
- **confirmed should** web/app/core/account.js forget(); web/app/features/kb.js KBDB.db()
  secrets-data-1 stays open in one case: Sign out (or another account signing in) while a chat is reading a project file. The read finishes after the database was deleted, while the page is still waiting for the answer from the sign-out address. kb.js then creates the database again and writes the text back: readable with encryption off, sealed with it on. account.js assumes the page is left at once, but leaving takes as long as that answer takes.
  Evidence: I ran p12-signout-read.js on a phone (390x844, touch, taps), with a 1.5 s download and a 3 s answer from the sign-out address. On the merge copy, after Sign out, at /cdn-cgi/access/logout, IndexedDB holds sleutel-kb-<email> with the readable word (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p12.merge.plain.out). With encryption on, it holds a sealed copy (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p12.merge.enc.out). With the fix, no database is left (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p12.merge-fix4.plain.out), and lock-keeps passes 12/12 (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/t-lock-keeps.merge-fix4.1.out).
  Fix: account.js: import emit from ./events.js, and call `emit('forgetting');` in forget() before forgetFiles. kb.js KBDB: add `let gone = false; on('forgetting', () => { gone = true; });`, and make db() return `Promise.reject(new Error('forgotten'))` once gone; put then keeps the file in memory while the page is leaving. Do not put the emit in forgetFiles: after Forget everything without an account, the page stays in use.
- **confirmed should** web/app/core/account.js adopt() / switchAccount() (first sign-in in a browser)
  Project files added before the first sign-in are lost to the account. The account lists them but reads nothing, because their text stays in sleutel-kb-local and is never uploaded. sleutel-kb-local also stays readable after Sign out. This is not new (the builder noted it), but it is one more way the text survives Sign out, the leftover secrets-data-1 describes.
  Evidence: I ran p6-before-sign-in.js on the merge copy. After sign-in, the account lists [will.txt], reads [], and the server has nothing. After Sign out, IndexedDB still holds sleutel-kb-local with the readable word (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p6.merge.out).
  Fix: Not tested. In switchAccount, when !ACCT, before the reload: copy the records of sleutel-kb-local into kbBase(email), marked unsynced so they go up at the next read or unlock, then call forgetFiles(''). The smallest change that only removes the leftover: forget() also calls forgetFiles('').
- **confirmed nit** web/app/ui/lock.js unlock screen #ulWipe (wave 3 vault-lock's file; not new)
  When an account is signed in, the button on the unlock screen says 'Forget everything', but the dialog it opens is titled 'Forget this device?' and its button says 'Forget and sign out'.
  Evidence: I ran p7-forget-on-unlock.js using only the keyboard. Focus reached ulWipe with the text "Forget everything", and the dialog text starts "Forget this device? ..." (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p7.merge.out).
  Fix: For vault-lock's lock.js: when SYNC.on() || ACCT, label the button 'Forget this device'.

### What was checked

My own worktree was /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/check-2b-kb-lock, detached at b77800a. I removed it at the end with the given command. I did not change the builder's worktree or any wave 3 worktree.

All my copies, probes and outputs are under /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check. The copies in that folder:
- base: base-3, 6a2a965.
- merge: b77800a plus merge-lines.patch.
- merge-fix: merge plus the awaited read in lock.js.
- merge-fix2: merge-fix plus the kb.js and sync.js fixes (unsynced mark at read time, mark outside the seal, kbSealKept sends up, relocked event, keepAsLock opens the server copy).
- merge-fix3: merge-fix2, where kbRelocked holds every copy that opens with the old key.
- merge-fix4: merge-fix3 plus the 'forgetting' event.
The proposed diffs are proposed-branch-fixes.patch and proposed-merge-lines-lock.patch in the same folder.

**The three findings, on their main paths, with the merge lines:**
- lock-keeps on the branch alone: 7 pass; tests 1, 5, 6, 8 and 11 fail and are marked todo.
- lock-keeps passes 12/12 on merge, merge-fix, merge-fix2, merge-fix3 and merge-fix4.
- The verifier's probes on the merge copy show the findings closed:
  - v1: sealed after Encrypt, readable after Turn off, and the second device reads both.
  - v2: B reads the file after Change passphrase. The trailing FAILED for device C also appears in the verifier's own run.
  - v3: sealed while on and while locked; no database left after Sign out.
  - v9: no database left after Forget everything without an account.
- So the three findings are closed on their main paths once the merge lines are in. The findings above are the paths still open.

**Variants that passed:**
- P7: keyboard only, Forget this device on the unlock screen. The database is gone and no account keys are left.
- P8: encryption turned off on A while B is locked with one loose copy, then B is unlocked, so the 'unlocked' and 'encryption-off-elsewhere' handlers race. Everything ends readable on both devices.
- P11: phone viewport (390x844, touch, taps):
  - Forget everything on the unlock screen leaves no database.
  - Sign out while a read waits, with a fast sign-out answer, leaves no database.
- P5 and P9 re-run on merge-fix2, and P1, P2 and P10 on merge-fix3, all pass.

**Checks:**
- On the branch: eslint shows 0 errors and the 5 old warnings; arch 10/10; unit 233/233.
- Neighbouring browser files on the branch:
  - vault-safety, core-events, settings-save: 52/52.
  - data, server-work, start, vault, mask-leaks: 49/49.
- On merge-fix4 (all proposed fixes):
  - eslint 0 errors and 5 warnings; arch 10/10; unit 233/233.
  - core-events, vault-safety, settings-save: 52/52.
  - data, server-work, start: 18/18.
  - lock-keeps: 12/12.
- No test timed out.
- A dry run shows b77800a, then merge-lines.patch, applying cleanly to solid at 6d6213d. gui-vault-lock still has no commits, so the merge lines will have to be carried into its rewrite of lock.js.

**Outside this branch: also on base-3, so not caused by b77800a.** A device that has not yet taken in a passphrase change can push its project list sealed with the old key. Once unlocked with the new passphrase, it shows no projects, and the file list can then be lost on the other device too (p10-debug.js and p10-between.js in the add form: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/merge-2b/fix/kb-lock/check/probes/p10.base.debug.out, p10.base.add.out and p10.merge.add.out in the same folder). This belongs to task #18 (sync correctness) rather than kb-lock.

**Suspected but not probed, so not reported as findings:**
- A second tab of the same account keeps the database open. After the deletion it closes it, but its next write creates the database again.
- A file removed while kbKeep is still re-sealing it can be put back as an unlisted copy, locally and on the server.

The memory hold in the proposed kbRelocked keeps file text in page memory while the unlock screen is shown. Nothing readable is in IndexedDB at that time, but a reload while locked loses what was held.

## Repair

Commits: 9124053 Project files stay readable on every device when the lock changes elsewhere (on branch fix-2b-kb-lock, on top of the earlier builder's b77800a; not pushed, not merged)

### Fixed

- F2 (must): when another device changes the passphrase, a file this browser held only under the old key was lost on every device. Two cases: (a) a file added here while the server could not be reached, (b) a file sent up from here with the old passphrase before this device pulled. (test: test/ui/lock-relock.test.js (new): 'a file added while the server could not be reached is not lost when another device changes the passphrase: both read it once this device is unlocked with the new one' and 'a file sent up from here with the passphrase from before, after another device changed it, is sent up again with the new one once this device is unlocked'; failed before the cure: true)
  How: On b77800a, with soft checks so each test starts from the state it expects: (a) B read nothing, the server had no copy and A read nothing; (b) neither B nor A could read the file. The cure: core/sync.js relock() keeps the key it had and tells 'relocked' with that key once it is done. In features/kb.js, kbRelocked opens every record that key opens, holds it in memory and drops it from IndexedDB. resume() in sync.js now waits for the pull that unlocking starts before it tells 'unlocked'. At that point kbSettle stores each held file sealed with the new key and checks the server copy with keepAsLock: the file is sent again unless the server copy opens with the new key, and a file the server answers 404 for stays gone. KBDB.put now keeps the unsynced mark next to the seal instead of inside it, so a marked file also goes up at unlock. kbSettle first waits for a relock that is still being worked through.
- F3 (should): when another device turns encryption on, this browser kept the text of its project files readable in IndexedDB while it asked for the passphrase, also after a reload. (test: test/ui/lock-relock.test.js: 'when another device turns encryption on, this browser keeps no readable text of the project files while it asks for the passphrase, also after a reload'; failed before the cure: true)
  How: On b77800a, B's IndexedDB held the made-up word while it asked for the passphrase and again after a reload. The cure is the same kbRelocked. With encryption newly on, the key it gets is null, so only the readable copies open: they leave the database at once and are held in memory. At unlock, kbSettle seals them here and on the server.
- F5 (should): unsynced marks were lost, and server copies stayed readable after Encrypt followed by Lock now. This entry covers the part in the branch's own files. (test: test/ui/lock-keeps.test.js: 'a file added while the server could not be reached goes up sealed at the next unlock, before a chat reads it' (real test). The Encrypt-then-Lock-now case is test/ui/lock-relock.test.js 'Encrypt followed by Lock now while the files go up: once unlocked, every file is sealed on the server before a chat reads it', which stays todo until the Lines for the merge are in.; failed before the cure: true)
  How: Before: on b77800a the lock-keeps test found no copy on the server ('none' where 'sealed' was expected). The lock-relock test, run on b77800a with round 1's lines, left two server copies readable; on the branch without lines, five stayed readable. The cure: the unsynced mark now sits outside the seal. kbFiles takes the key and the projects list at once and marks every listed file when it reads it. kbKeep stores all files first, then sends up the marked ones. At unlock, kbSettle sends up every sealed record that is still marked. In the scratch merge with the lines, the lock-relock test passes. The optional step of sealing every body before the first upload was not done: while Sleutel is locked nothing is sent, and the next unlock on any device sends them up sealed before a chat reads them.
- F6 (should): a server copy sealed with a passphrase that is gone was never repaired, even by a device that still held the text. keepAsLock only asked whether the copy was sealed, and with encryption off a sealed copy was never looked at. (test: test/ui/lock-relock.test.js: 'a copy on the server sealed with a passphrase that is gone is sealed again by a device that keeps the text, once a chat there reads it' and 'with encryption off, a copy on the server still sealed with a passphrase that is gone is sent up readable by a device that keeps the text, once it opened'; failed before the cure: true)
  How: On b77800a: in the first test B still read nothing after A read the file; in the second, the server copy stayed sealed after A reloaded and B read nothing. The cure: keepAsLock now uses fits(), which accepts a server copy only when it is sealed and opens with the key in hand (encryption on), or is readable (encryption off). Otherwise the file is sent again. For the off case, kbSettle runs once per page after the first pull with encryption off. It asks the server for its list of files with sizes (GET /kb, one request). It then looks only at files whose server size is large enough to be sealed and differs from the readable copy kept here; those go through keepAsLock.
- F7 (should): Sign out, or another account signing in, while a chat read a project file created the deleted database again and wrote the text back. (test: test/ui/lock-keeps.test.js: 'Sign out on a phone while a chat reads a project file deletes its text from the browser all the same' (a phone-sized device; the file list and the sign-out answer are slowed down); failed before the cure: true)
  How: On b77800a, the database sleutel-kb-<e-mail> was there again after Sign out. The cure: core/account.js forget() first tells 'leaving'. From then on, KBDB in features/kb.js refuses its database: a file read after that is held in memory only and nothing creates the database again. Sign out, Forget this device and another account signing in all go through forget().
- F8 (should): project files added in a browser before its first sign-in were lost to the account: it listed them but read nothing. sleutel-kb-local also stayed readable after Sign out. (test: test/ui/lock-keeps.test.js: 'a project file added in a browser before its first sign-in is the account's: read there and on another device, and gone from the browser after Sign out'; failed before the cure: true)
  How: On b77800a, the browser read nothing as the account. The cure: the first time KBDB opens the account's database, it adopts sleutel-kb-local. Each record is copied in marked unsynced, a record the account already has stays as it is, and sleutel-kb-local is deleted. If the copy fails, sleutel-kb-local is kept and both connections are closed, so a later delete is not held up. At the first pull or unlock, kbSettle sends the marked files up, so other devices read them. forget() deletes sleutel-kb-local as well.

### Not fixed

- F1 (must): merge order. On its own, the branch loses the project files of the device that changes the lock here.
  Why not: The fix needs lines in wave 3's web/app/ui/lock.js (vault-lock) and web/app/main.js (modes). They are given under Lines for the merge in the report and in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/kb-lock-runs/r2/merge-lines.patch. The lines are written against solid as it is now (ee254af, which already holds vault-lock's lock.js). They were tested in a scratch merge of solid with this branch: lock-keeps and lock-relock 24/24, and 14 browser files 211/211. Merge fix-2b-kb-lock only together with these lines, in the same merge commit. Until then, lock-keeps tests 1, 6, 7, 9 and 14 and lock-relock tests 6 to 8 stay todo.
- F4 (should): the merge lines must wait for the read of the files before the key changes.
  Why not: This is part of the same Lines for the merge in ui/lock.js. In enableLock, `files = await lockFiles.read()` is now the first step inside the try, followed by a check of the lock by its salt. In turnLockOff, the read comes right after the question and before dropAllPasswords, with the same check. Tests: lock-relock 'a reload while Change passphrase still reads the files changes nothing...' and 'Lock now while Change passphrase still reads the files changes nothing...'. Both are todo on the branch. With round 1's lines on b77800a, both failed on their own: after a reload, and after Lock now, the passphrase from before no longer unlocked (15 s timeout). Both pass in the scratch merge with the new lines.
- F9 (nit): the unlock screen button said 'Forget everything' while its dialog said 'Forget this device?'.
  Why not: Nothing left to change here. vault-lock's lock.js, now in solid (ee254af), already labels #ulWipe 'Forget this device' whenever SYNC.on() || ACCT, and 'Delete everything' otherwise. vault-lock's test/ui/security.test.js checks the label. Only the name of the lock-keeps wipe test was changed, so that it names the 'Delete everything' button.
- Limit: a page that is closed or reloaded after another device changed the passphrase (or turned encryption on), and before it is unlocked.
  Why not: A file only that page held is lost: one that never reached the server, or one it sent up with the passphrase from before. Such files are held in memory only, as core/sync.js does with the chats it carries over a relock. On b77800a they were lost in every case. There is no key at hand to keep them sealed until the new passphrase is typed.
- Limits that are unchanged from round 1.
  Why not: (1) Change passphrase while a listed file that this browser does not keep cannot be fetched: that file keeps the old seal on the server until a device that keeps it reads it (the F6 path). (2) A file that kbAdd is still adding at the moment the lock changes is not in kbFiles' list. (3) The passages index (kbIndex) of files read in this page stays in memory while Sleutel is locked.

### Checks

Branch fix-2b-kb-lock at 9124053, with SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test and --test-concurrency=2:
- Lint (eslint -c scratchpad/split/eslint.config.js web/app): 0 errors, the 5 old warnings.
- Arch (node --test test/arch.test.js): 10 tests, 10 pass.
- Unit (node --test test/unit/*.test.js): 233 tests, 233 pass.
- Browser, 17 files (lock-keeps, lock-relock, data, core-events, vault-safety, vault, settings-save, server-work, mask-leaks, menus, start, sidebar, keyboard, look, computer-page, env-editor, sandbox-chat): 380 tests, 357 pass, 1 fail, 1 skipped (needs SLEUTEL_SLOW), 21 todo. The one failure was settings-save 'news from another device leaves the focus on the control that has it...' (focus on 'nothing' where 'Prices' was expected). Run alone right after, settings-save passed 25/25. The 21 todo are the 8 lock tests that need the Lines for the merge plus 13 that are marked todo at base-3. No todo test passes.
- Base-3 (round 1's run of 11 of these files): 222 tests, 214 pass, 0 fail, 8 todo. The four added files (look, computer-page, env-editor, sandbox-chat) are unchanged since base-3, and none of their tests fails on the branch.
- lock-keeps and lock-relock alone on the branch: 24 tests, 16 pass, 0 fail, 8 todo.
- Before the cure, on b77800a plus the new tests: 24 tests, 8 pass, 8 fail, 8 todo. lock-keeps tests 5, 12 and 13 and lock-relock tests 1 to 5 failed. The soft-check run on b77800a shows that each of lock-relock 1 to 5 fails on its own checks.
- b77800a with round 1's lines: lock-relock tests 6 and 7 fail. Test 8 fails on its own once B is unlocked first.
- Scratch merge (git merge-tree of solid ee254af and the branch, plus merge-lines.patch applied with git apply): lint 0 errors and 4 old warnings, arch 10/10, unit 260/260. 14 browser files (lock-keeps, lock-relock, security, vault-safety, core-events, data, look, mask-leaks, menus, notify, server-work, settings-save, vault-move, vault): 211 tests, 211 pass, 0 fail, 0 todo.

### Report

## kb-lock fix round 2 (wave 2b review)

Branch fix-2b-kb-lock, commit 9124053 on top of the earlier builder's b77800a. Not pushed or merged.

**Findings fixed in my files** (core/sync.js, core/account.js, features/kb.js, tests):
- F2: a file held only under the old passphrase is no longer lost when another device changes it.
- F3: no readable text stays in the browser while it asks for the passphrase.
- F5: unsynced marks survive and go up at unlock.
- F6: a server copy sealed with a passphrase that is gone is repaired, with encryption on or off.
- F7: Sign out during a read no longer creates the database again.
- F8: files added before the first sign-in become the account's.

Each finding has a test that failed on b77800a and passes now. The new test file is test/ui/lock-relock.test.js, and lock-keeps has three new tests.

**Not in the branch:**
- F1 and F4 need lines in wave 3's ui/lock.js and main.js. They are given below.
- F9 is already closed in solid by vault-lock.

What a person notices after this round:
- When another device turns encryption on or changes the passphrase, this browser keeps no readable text of project files while it asks for the passphrase, also after a reload.
- A file it held only under the passphrase from before is kept and sent up with the new one once it is unlocked. That covers a file added offline and one sent up with the old passphrase.
- A file added offline goes up sealed at the next unlock.
- A copy on the server sealed with a passphrase that is gone is sent up again by a device that keeps the text.
- Sign out on a phone while a chat reads a file still deletes the text.
- Files added before the first sign-in can be read on every device, and are deleted at Sign out.

### Lines for the merge

**Merge fix-2b-kb-lock only together with these lines, in the same merge commit.** Without them, Change passphrase, Encrypt or Turn encryption off on the device that makes the change leave its files under a lock that no longer opens them.

The lines are written against solid ee254af, which already holds vault-lock's ui/lock.js. They apply cleanly with `git apply` to the merge of solid and this branch. The whole patch, including the test part, is at /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/kb-lock-runs/r2/merge-lines.patch; the code part alone is merge-lines.code.patch in the same folder.

They were tested in a scratch merge at /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/kb-lock-runs/r2/merged: 14 browser files, 211/211.

**web/app/ui/lock.js**
- (a) After the storage.js import: `import { forgetFiles } from '../core/account.js';`
- (b) After `const synced = () => SYNC.on() || !!ACCT;`:
```js
// The lock by its salt, which every passphrase set anew changes ('' without a lock). A pull brings the settings as new
// objects, also when the lock in them is the same: a wait compares this, not the object S.lock.
const lockTag = () => S.lock ? S.lock.salt : '';
// The text of the project files follows the lock changed here (features/kb.js, a layer above: main.js hands in its two
// steps). read gives every file readable with the key in hand, before anything changes; keep keeps them again once the
// lock changed, here and on the server: sealed with the new key, or readable without a lock.
let lockFiles = { read: async () => [], keep: () => {} };
export function setLockFiles(read, keep) { lockFiles = { read, keep }; }
```
- (c) enableLock:
  - `const was = lockState(), before = S.lock, change = was === 'on';` becomes `const was = lockState(), tag = lockTag(), change = was === 'on';`
  - `let key, lock, vault;` becomes `let files, before, key, lock, vault;`
  - First inside the try, before deriveKey:
```js
    // The project files are read first, with the key from before, while nothing has changed: a reload meanwhile changes
    // nothing, and a lock changed meanwhile (another device, Lock now) is not changed here. A pull may bring the same one.
    files = await lockFiles.read();
    if (lockTag() !== tag || lockState() !== was) { paintLock(); return; }
    before = S.lock;
```
  - After `armIdle(true);` at the end: `lockFiles.keep(files);`
- (d) turnLockOff: after the guard `if (answer !== true || S.lock !== lock || lockState() !== 'on') { paintLock(); return; }`:
```js
  // The project files are read with the key before it goes (a pull meanwhile may bring the same lock anew).
  const files = await lockFiles.read();
  if (lockTag() !== lock.salt || lockState() !== 'on') { paintLock(); return; }
```
  and after `saveSettings(); paintLock(); toast('Encryption is off');`: `lockFiles.keep(files);`
- (e) Delete everything on the unlock screen (the branch without an account): `localStorage.removeItem(LS_VAULT); forgetFiles(); delete S.lock; ...`

**web/app/main.js**
- `import { filesCommand, kbFiles, kbKeep, projectFilesEntry } from './features/kb.js';`
- `import { idleSettings, setLockFiles, showUnlock, wireIdleLock } from './ui/lock.js';`
- After `on('claude-route-known', ensureModel);`: `setLockFiles(kbFiles, kbKeep);                  // the text of the project files follows the lock when it changes here`

**Tests (in the same merge commit)**
- In test/ui/lock-keeps.test.js:
  - remove `, { todo: NOT_HANDED }` (four tests) and `, { todo: NOT_WIPED }` (one test);
  - remove the constants NOT_HANDED and NOT_WIPED and the comment above them;
  - remove the header sentence 'Some tests need lines in ui/lock.js and main.js ... do not lean on what they do.'
- In test/ui/lock-relock.test.js:
  - remove `, { todo: NOT_HANDED }` (the last three tests);
  - remove the constant NOT_HANDED and its comment;
  - remove the sentence 'The last three tests need lines ... no test before them leans on them.'

Why the order and the salt check matter (F4):
- The files are read before anything changes. A reload, or Lock now, during the read then changes nothing. With round 1's lines (no await), both left a new lock in place that the files did not follow: lock-relock tests 7 and 8 failed.
- The check compares the salt, not the S.lock object, because any pull with news of the settings replaces that object. During a longer read this would otherwise cancel the change without a word.
- vault-lock's own identity check after sealing the vault stays as it was.

### How it works (my files)
- **core/sync.js:**
  - relock() takes `const key = app.vaultKey` before takeSettings and tells `emit('relocked', key)` after saveMeta.
  - `resume()` now waits for the pull before it tells 'unlocked', so kb.js follows the lock as the server has it.
- **core/account.js:** forget() tells 'leaving', then deletes the account's database and sleutel-kb-local.
- **features/kb.js, storage and marks:**
  - KBDB refuses its database once the page is leaving.
  - It adopts sleutel-kb-local into the account's database on first use.
  - It keeps the unsynced mark next to the seal.
  - It has hold, drop and unmark.
  - kbFiles marks listed files when it reads them; kbKeep stores all files, then sends up the marked ones.
- **features/kb.js, handlers:**
  - kbRelocked (on 'relocked') holds in memory what the old key opens and drops it from the database.
  - kbSettle (on 'unlocked', and once per page after the first pull with encryption off) does this:
    - it waits for a relock that is still being worked through;
    - it stores and checks what was held in memory;
    - it seals copies left readable;
    - it sends up marked files;
    - with encryption off, it repairs server copies sealed with a passphrase that is gone, found by size from one GET /kb.
  - keepAsLock now checks that the server copy opens with the key in hand (fits()).

### Limits (not changed)
- A page closed or reloaded after a relock and before the unlock loses what only it held. That is a file added offline, or one sent up with the passphrase from before. These are held in memory only, as sync.js does with the chats it carries over a relock; before this round they were lost in every case.
- After Encrypt and then Lock now, server copies not yet sent stay readable until the next unlock on any device. They are sealed then, before a chat reads them. The optional sealing of every body before the first upload was not done, because nothing is sent while locked.
- Unchanged from round 1:
  - Change passphrase while a listed file cannot be fetched keeps its old seal on the server until a device that keeps the file reads it.
  - A file kbAdd is adding at the moment of the change is not in the hand-over.
  - The passages index stays in memory while locked.

### Checks
- **Lint:** 0 errors and the 5 old warnings on the branch. The scratch merge has 0 errors and solid's 4 old warnings.
- **Arch:** 10/10 on the branch and the scratch merge.
- **Unit:** 233/233 on the branch; 260/260 on the scratch merge.
- **Browser, branch (17 files):** 380 tests, 357 pass, 1 fail, 1 skipped, 21 todo.
  - The one failure was a settings-save focus check under load. Run alone right after, settings-save passed 25/25.
  - The 21 todo are the 8 tests waiting for the lines plus 13 that are marked todo at base-3. No todo test passes.
- **Base-3:** round 1's run of 11 of these files gave 222 tests, 214 pass, 0 fail, 8 todo.
- **Before the cure (b77800a plus the new tests):** 24 tests, 8 pass, 8 fail, 8 todo. A soft-check run shows each of lock-relock 1 to 5 failing on its own checks. With round 1's lines, lock-relock 6, 7 and 8 fail.
- **Scratch merge with the lines (14 files):** 211/211.

Run outputs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/kb-lock-runs/r2/:
- cure.1.out
- before.1.out
- before-soft.1.out
- r1lines-soft.1.out
- r1lines-soft-r8.1.out
- branch.browser.1.out
- branch.settings-save.alone.1.out
- merged.lock.1.out
- merged.browser.1.out
