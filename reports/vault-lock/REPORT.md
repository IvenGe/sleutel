# vault-lock

## Build

Committed: true; commits: 36a5a7eb5fdd98ddb17fdb84e4804d3dfedf8200 Security: encryption as rows, a warning before saved passwords go, and Lock when idle

### Summary

vault-lock is built and committed on gui-vault-lock (36a5a7e, from base-3 6a2a965).

What changed for the user:
- Settings › Security shows Encryption as rows: Encrypt with a passphrase (still the primary button), or Change passphrase, Lock now and a red Turn encryption off. The help sits in a "More about this" fold.
- Turn encryption off asks with a red button. With saved passwords it says how many are deleted on all devices and offers Export first. Passwords are dropped before the lock goes, and leaveVault writes no private chat readable.
- Locking › Lock when idle is set per device. A timer locks Sleutel after the chosen time, never while a reply is written or a command waits.
- The unlock dialog cannot be dismissed and closes every other dialog. #ulWipe reads "Forget this device" with an account and "Delete everything" without.
- Backlog cures:
  - Encryption is no longer left half on when storage is full.
  - A device that lost its encrypted copy no longer opens empty.
  - Passphrases are kept as typed.
  - The editor and the passphrase question close under the unlock.

Checks:
- Every suite passes.
- Browser set: 742 tests, 720 pass, 0 fail, 1 skipped, 21 todo. The two new todos are the menus test (waits for its merge line) and the Export-first subtest (waits for vault-move).
- compare: GONE 0, MOVED 54, NEW 57.
- All three merge lines pass in scratch copies.

### Checks

```

lint (eslint -c split/eslint.config.js web/app): 0 errors, 5 warnings (base-3: 0 errors, 5 warnings)
arch (test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (test/unit/*.test.js): 233 tests, 233 pass, 0 fail
api + runner (api/test, api/test/unit, runner spec + egress): 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo
browser set (test/ui/*.test.js, concurrency 2): 742 tests, 720 pass, 0 fail, 0 cancelled, 1 skipped, 21 todo (base-3: 727 tests, 707 pass, 0 fail, 1 skipped, 19 todo)
inventory/compare: GONE 0, MOVED 54, NEW 57; inventory errors []

```

### Deviations

- The rows have a third state, 'locked': one Encryption row with 'Locked: type your passphrase to unlock Sleutel.' and an Unlock button. Every lock button checks the state again when clicked. While locked nothing of the lock may change, and a row left over from before another device changed the lock must do nothing.
- 'Encrypt with a passphrase' is a hand-made button (#lockEncrypt, btn btn-small btn-primary) passed to settingRow as its control. An action control of ui/controls.js would be btn-small without btn-primary, and server-work's lockOn presses '#lockRow button.btn-primary'.
- NO_COPY shows only when sync is on and the sync point (LS_SYNC since) is above 0. A passphrase set on another device removes the local copy and resets since to 0 (core/sync.js relock); that device must unlock and pull everything again, not be stopped.
- The 8-character rule counts the trimmed passphrase, so a passphrase of only spaces is refused, while the passphrase itself is kept raw.
- New failure toasts. When storage is full: 'Browser storage is full, so encryption was not turned on' (or 'so the passphrase was not changed') + '. Export and delete old chats, then try again.' Other errors: 'Encryption could not be turned on in this browser.' / 'The passphrase could not be changed in this browser.'
- Texts for cases the spec does not spell out: without a server the question ends '…stored readable again on this device.' One password is named in the singular. Without passwords the red button is 'Turn off' and there is no Export first. With passwords the question also says 'Export them first if you want a copy.'
- keyFor(typed, lock) is exported from ui/lock.js and used by features/vault.js for its passphrase check, so both accept the same passphrase. features to ui is a downward import; KNOWN_UPWARD is unchanged.
- features/vault.js askPassphrase now ends as Cancel when its dialog is closed from elsewhere. showUnlock closes every dialog, and the question would otherwise wait for an answer forever.
- Idle details: while a reply is written or a command waits, the timer looks again every 15 s, and the idle time starts when the work ends. pointermove counts as use, at most once a second. A use that comes after the time was up locks first.
- The Locking section is hidden while encryption is off or Sleutel is locked; the spec only says 'only while encryption is on'.
- The help fold is a details.set-more 'More about this', as on the other pages. The help texts and the unlock help are unchanged.

### Tests changed

- test/ui/core-events.test.js 'the Encryption row of an open Settings follows the lock another device removed or set, and a Lock now left over empties nothing': the expected ON buttons are now ['Change passphrase', 'Lock now', 'Turn encryption off'] (the spec's row order); what it checks is unchanged
- test/ui/vault.test.js 'turning encryption off with saved passwords says how many go, and deletes them here and on the other device': the expected question is now the spec's text with 'Export them first if you want a copy. ' and 'Your chats, projects and keys will be stored readable again, on this device and on your Sleutel server.'
- test/ui/menus.test.js 'Settings: the pages in their groups and what stands on each' (topbar-canvas's file): marked todo with the line it needs at the merge; nothing else changed
- test/ui/vault-safety.test.js 'a passphrase changed on another device closes the open Settings of this one: no key stays to be read while it is locked, and once unlocked it has its own keys back': its passphrase(pass) helper moved to file scope for the new tests; steps unchanged. The file's header comment now describes the new order.
- new: test/ui/security.test.js (9 tests + 1 todo subtest)
- new in test/ui/vault-safety.test.js: 5 tests (editor under the lock, turning off deletes the passwords everywhere, no private chat readable, vault that cannot be written, device that lost its copy)

### Files outside the package

- web/app/ui/editor.js (earlier wave, no wave-3 owner): valueOf returns the raw value for a field with raw: true, plus one header comment line. Needed for passphrase-trimmed-on-set. tools-prompts' hunks in this file do not overlap.
- web/app/features/vault.js (vault-page, wave 2b): imports keyFor from ui/lock.js for its passphrase check. askPassphrase ends as Cancel when the dialog is closed from elsewhere, which the 'Editor under unlock' item needs. vault-move's patch applies cleanly on top.
- test/ui/core-events.test.js (earlier wave): one expectation, the order of the ON buttons
- test/ui/vault.test.js (vault-page, wave 2b): one expectation, the new question text. vault-move's patch applies cleanly on top.
- test/ui/menus.test.js (topbar-canvas, wave 3): only the todo mark the rules ask for; the line itself is under Lines for the merge

### Gone

- none

### Flaky

- none

### Unfinished

- Export first lands on #vaultExport only once vault-move is merged: the subtest 'Export first opens the export on the page of the saved passwords' in test/ui/security.test.js is todo until then. It passes without the todo in a scratch copy with vault-move's patch.
- test/ui/menus.test.js 'Settings: the pages in their groups and what stands on each' (topbar-canvas's file) is todo until its Encryption line is changed at the merge (see Lines for the merge). vault-move also marks it todo for its own line.
- kb-lock's lines for web/app/ui/lock.js are not added, as the spec says. A line-by-line mapping onto the reshaped file is under Lines for the merge, tested in a scratch copy.

### Builder report

# vault-lock

Branch `gui-vault-lock`, made from base-3 (`6a2a965`). One commit: `36a5a7e` "Security: encryption as rows, a warning before saved passwords go, and Lock when idle". It changes 9 files: +796, −93.

## What was built

### Encryption as rows: `[data-part=lockRow]`, `lockRows`, `paintLock`
- **index.html:** the part is now `.set-rows` with `#lockRow` in it. `#lockHelp` sits in a `details.set-more` fold called "More about this". The CSS under `/* ==== vault-lock ==== */` keeps the line under the last row.
- **Off:** one row, "Encryption".
  - Its text: "Off: chats, projects and keys are stored readable on this device and on your Sleutel server." Without a server it ends "…on this device."
  - Its button is the primary "Encrypt with a passphrase" (`#lockEncrypt`). It still matches `#lockRow button.btn-primary`.
- **On:** three rows, all built with `settingRow` from ui/controls.js.
  - "Encryption": "On: chats, projects, keys and passwords are encrypted with your passphrase." Button: Change passphrase (`#lockChange`).
  - "Lock now" (`#lockNow`): closes Settings, then locks.
  - "Turn encryption off" (`#lockOff`), in red: "Stores chats, projects and keys readable again. Saved passwords are deleted on all your devices."
- **Locked (new):** one row, "Locked: type your passphrase to unlock Sleutel.", with an Unlock button.
- **How the rows are drawn:**
  - `#lockRow` keeps `data-lock` (off, on or locked).
  - It is drawn anew only when the state changes, and keeps the focus.
  - The server words are written on every paint, because sign-in can come after Settings opened.

### Turn encryption off: `turnLockOff`
- It asks with `confirmDialog(…, { danger: true })`.
- With saved passwords (`itemCount()`) the text is: "Your 12 saved passwords are deleted on all your devices, because they are only kept encrypted. Export them first if you want a copy. Your chats, projects and keys will be stored readable again, on this device and on your Sleutel server."
- The red button is "Delete passwords and turn off". The alt "Export first" closes the question and calls `openSettingsAt('vaultExport')`.
- After a yes:
  1. It checks that the lock did not change while the question was open.
  2. `dropAllPasswords()`.
  3. `delete S.lock; leaveVault();`
  4. `saveSettings()`.
  5. The toast "Encryption is off".
- ui/lock.js names no `S.passwords`.

### Locking: `idleSettings` and `wireIdleLock`
- **The setting:** `idleSettings = { box: 'setIdle', holds: ['idleLock'], fill }` draws "Lock when idle".
  - Choices: Never, After 5 minutes, After 15 minutes, After 1 hour.
  - Kept in `LSK('idle.v1')`, per device and not on the server.
  - Saved with `saveSetting`, which shows "Saved: Lock when idle" with Undo.
  - Shown only while encryption is on and Sleutel is unlocked.
- **The timer:** `wireIdleLock()` resets it on pointerdown, pointermove, keydown, wheel and touchstart (capture, passive), and on visibilitychange.
  - It never locks while `app.streaming` or `app.waiting.size > 0`.
  - A use that comes after the time was up locks first. This covers a timer held up in a background tab.
  - Locking is the same `lockNow()`.

### The unlock dialog
- `#ulWipe` reads "Forget this device" with an account or sync, and "Delete everything" without. Both questions are unchanged.

### Kept
- Encrypt, Lock now and Change passphrase, with their editors and toasts ("Encryption is on").
- The unlock dialog, its error and its passphrase rules: at least 8 characters, and the two must match.
- Encryption turned on or off on another device behaves as before. The core-events test 'encryption turned on on another device…' and server-work's `lockOn` helper are unchanged and pass.

### Backlog
- **unlock-dialog-escapable:**
  - `closedby="none"`, and `cancel` is prevented.
  - A close from elsewhere opens the dialog again while locked.
  - While locked, no lock button changes anything.
- **enable-lock-half-on:**
  - `enableLock` builds the key, the check and the vault in locals, writes the vault and reads it back. Only then does it take the key and the lock.
  - If the settings cannot be saved, it rolls back, and the toast says why.
  - The unlock shows NO_COPY when a synced device has no encrypted copy.
- **passphrase-trimmed-on-set:**
  - Editor fields with `raw: true` keep what was typed.
  - `keyFor` tries what was typed first, then the trimmed value, so vaults kept by the old version still open.
- **lock-resets-model:** the test only. It passes on the old code as well.
- **Editor under unlock:**
  - `showUnlock` closes every dialog except `#unlock`, and empties the key fields.
  - features/vault.js `askPassphrase` ends as Cancel on that close.
- **secrets-data 3:** `delete S.lock; leaveVault();`, with the test 'Turn encryption off writes no private chat readable'.

## Deviations
- **A third row state, 'locked'** (Unlock button). Every lock button checks the state again when clicked: while locked nothing of the lock may change, and a row left over from before another device changed the lock must do nothing.
- **A hand-made primary Encrypt button.** An action control of ui/controls.js is `btn-small` without `btn-primary`, and server-work's `lockOn` presses `#lockRow button.btn-primary`.
- **NO_COPY needs `since > 0`, not only sync on.** A passphrase set on another device removes the local copy and resets `since` to 0 (core/sync.js relock). That device must unlock and pull everything again.
- **The 8-character rule counts the trimmed passphrase.** A passphrase of only spaces is refused. The passphrase itself is kept raw.
- **New failure toasts:**
  - Storage full: "Browser storage is full, so encryption was not turned on" (or "…so the passphrase was not changed") + ". Export and delete old chats, then try again."
  - Other errors: "Encryption could not be turned on in this browser." / "The passphrase could not be changed in this browser."
- **Texts for cases the spec does not spell out:**
  - Without a server: "…stored readable again on this device."
  - One password is named in the singular.
  - Without passwords the red button is "Turn off", with no Export first.
- **`keyFor` is exported** and used by features/vault.js, so both accept the same passphrase. features → ui is a downward import; KNOWN_UPWARD is unchanged.
- **`askPassphrase` in features/vault.js ends as Cancel** on a close from elsewhere. Without this the question would wait forever under the unlock.
- **Idle details:** while a reply is written or a command waits, the timer looks again every 15 s, and the idle time restarts when the work ends. pointermove counts as use, at most once a second. A use after the time was up locks first.
- **Locking is hidden** while encryption is off or Sleutel is locked.
- **The help fold** is `details.set-more`, as on the other pages. The help texts and the unlock help are unchanged.

## Tests changed
- **test/ui/core-events.test.js**, 'the Encryption row of an open Settings follows the lock another device removed or set, and a Lock now left over empties nothing': the ON order is now Change passphrase, Lock now, Turn encryption off, as the spec orders the rows. What it checks is unchanged.
- **test/ui/vault.test.js**, 'turning encryption off with saved passwords says how many go, and deletes them here and on the other device': the expected question is the spec's new text. The device in that test is synced, so the text names the server.
- **test/ui/menus.test.js**, 'Settings: the pages in their groups and what stands on each': marked todo with its merge line. This is topbar-canvas's file.
- **test/ui/vault-safety.test.js**, 'a passphrase changed on another device closes the open Settings of this one: no key stays to be read while it is locked, and once unlocked it has its own keys back': its `passphrase(pass)` helper moved to file scope so the new tests can use it. Its steps are unchanged. The header comment now describes the new order.

New tests:
- **test/ui/security.test.js (new file):**
  1. 'Turn encryption off names the server and asks with a red button'.
  2. 'with saved passwords it names their count on all devices and offers Export first, which opens the export'. It has the todo subtest 'Export first opens the export on the page of the saved passwords'.
  3. 'the unlock dialog's button says what it does'.
  4. 'the unlock dialog stays open while Sleutel is locked, and the lock cannot be changed then'.
  5. 'a question that is open when Sleutel locks ends as Cancel, and is asked anew once it is unlocked'.
  6. 'a passphrase that ends in a space unlocks as it was typed, and one kept without that space still opens with it'.
  7. 'with encryption on, the chosen service and model stay through Lock now, a reload and the unlock, here and on the server'.
  8. 'Lock when idle locks after the time, not while a reply is written or a command waits'. It uses `page.clock` and covers Never, the time kept per device and not on the server, mouse use, an open editor closed with no text left, a reply being written, and `app.waiting`.
  9. 'the pages logged no errors'.
- **test/ui/vault-safety.test.js, five new tests:**
  - 'an editor of a saved password that is open when another device locks this one closes: what was typed in it is in no element, also not once unlocked'
  - 'turning encryption off here deletes the saved passwords: the fake string is in neither localStorage, nor a request body, nor the API's data folder, and the other device drops them at its next pull'
  - 'Turn encryption off writes no private chat readable'
  - 'a vault that cannot be written leaves encryption off: the toast says why, and after a reload the chats and keys are there as before'
  - 'a device that lost its encrypted copy is not unlocked empty: it says so, and no chat is deleted on the server'

### On the old code
This is a copy of the base-3 code with the new tests: 33 tests, 20 pass, 13 fail.
- security 1–8 fail. Tests 5–7 fail partly in a cascade: on the old code the question stays open over the lock.
- vault-safety: the editor, private chat, vault-cannot-be-written, lost copy and errors tests fail.
  - Encryption was left on with an empty vault, and after a reload it was locked with no chats and no keys.
  - The page logged 'QuotaExceededError'.
  - The lost copy opened empty and deleted every chat on the server.
- 'turning encryption off here deletes…' also passes on the old code. It pins behaviour that already worked.
- lock-resets-model, run alone on the old code (a probe), passes as well, as the backlog's "test only" expects.

## Files outside the package
- **web/app/ui/editor.js** (earlier wave, no wave-3 owner): `valueOf` keeps the raw value for `raw: true`, plus one comment line. tools-prompts' hunks in this file do not overlap.
- **web/app/features/vault.js** (vault-page, 2b): uses `keyFor`; `askPassphrase` ends as Cancel on an outside close. vault-move's patch applies cleanly on top.
- **test/ui/core-events.test.js** and **test/ui/vault.test.js**: one expectation each (see above).
- **test/ui/menus.test.js** (topbar-canvas): the todo mark only.

## compare.js output
`node ux/compare.js ux/inventory-before.json ux/build/vault-lock/inventory.json ux/build/vault-lock/renames.json` (renames.json is merge-2b's, 26 entries):
```
GONE: in no screen any more (0)
MOVED or also elsewhere (54)
NEW (57)
```
The only differences from base-3's compare:
- `summary More about this` is now also in settings: tab-security.
- `count settings: tab-security: 0 -> 2` (base-3: 0 -> 1).

The user button is not gone. Inventory errors: []. Full output: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-lock/compare.txt

## Screenshots
32 shots of the package are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-lock/shots/.
- Sizes: desk 1280x860 and phone 390x844, dark and light.
- Shots:
  - 1 Security off, with the fold closed and open
  - 2 the passphrase editor
  - 3 Security on
  - 4 the turn-off question with 12 fake passwords
  - 5 the unlock dialog, and with a wrong passphrase
  - 6 the unlock dialog without an account
- The standard ux/shots.js set (60 shots) is in std/. Both runs logged errors [].
- Compared with ux/before: the help moved into the "More about this" fold, and the rows line up with the other pages.

## Checks
| Suite | Result |
|---|---|
| lint | 0 errors, 5 warnings (as on base-3) |
| arch | 10 tests, 10 pass, 0 fail |
| unit | 233 tests, 233 pass, 0 fail |
| api + runner | 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo |
| browser set, concurrency 2 | 742 tests, 720 pass, 0 fail, 0 cancelled, 1 skipped, 21 todo |

- **Browser set against base-3:** base-3 had 727 tests, 707 pass, 1 skipped, 19 todo.
  - security.test.js adds 10 tests: 9 pass, 1 todo.
  - vault-safety adds 5 tests.
  - The menus test goes from pass to todo.
- **Runs alone:** security.test.js 10 tests, 9 pass, 1 todo. vault-safety.test.js 24 of 24.

## Flaky
None. No test timed out, so nothing was run again. The agents-live test that once failed on base-3 under load passed.

## Not finished
- Export first lands on `#vaultExport` only after vault-move is merged. Its subtest is todo until then.
- The menus test is todo until its line is changed at the merge.
- kb-lock's lines are not in lock.js, as the spec says. The mapping is below.

## Lines for the merge
1. **test/ui/menus.test.js** (topbar-canvas), 'Settings: the pages in their groups and what stands on each':
   - Remove my todo.
   - In the Security line (base-3 line 191), change `'## Encryption: .field #lockRow #lockHelp'` to `'## Encryption: .set-rows #lockRow #lockEncrypt-n'`.
   - vault-move marks the same test todo for its own Passwords & keys line, so both changes are needed.
   - Tested in a scratch copy with this line: menus.test.js passed 30 of 30.
2. **test/ui/security.test.js** (mine), once vault-move is in:
   - Remove `{ todo: NO_EXPORT }, ` from the subtest 'Export first opens the export on the page of the saved passwords'.
   - Remove the `NO_EXPORT` const (line 22).
   - Tested in a scratch copy with vault-move's patch (`git diff base-3 gui-vault-move`) and the todo removed: security, vault and vault-move together ran 25 tests, 25 pass. vault-move's patch applies cleanly onto my features/vault.js and test/ui/vault.test.js.
3. **kb-lock's lines in web/app/ui/lock.js.** These come from kb-lock's report and `kb-lock-runs/merge-lines.patch`, whose lock.js hunks do not apply to the reshaped file. Line numbers are of `36a5a7e`.
   - **Imports:** after `import { SYNC } from '../core/sync.js';` (line 12), add `import { forgetFiles } from '../core/account.js';`.
   - **The hand-over:** directly above the comment `// The passphrase is kept as it was typed (raw)…` (line 77, above `function setPassphrase`), add kb-lock's 4-line block: the comment, `let lockFiles = { read: () => Promise.resolve([]), keep: () => {} };` and `export function setLockFiles(read, keep) { lockFiles = { read, keep }; }`.
   - **enableLock:**
     - Line 96 becomes `const salt = b64(crypto.getRandomValues(new Uint8Array(16))), files = lockFiles.read();`. This is before any await and before `app.vaultKey` or `S.lock` change (line 121).
     - After line 128 (`paintLock(); toast('Encryption is on');`), add `lockFiles.keep(files);`. Only success reaches it; the failure and "lock changed" returns never keep.
   - **turnLockOff:**
     - Add `const files = lockFiles.read();` between line 145 (the check after the question) and line 146 (`dropAllPasswords();`). It is not right after the confirmDialog line as kb-lock wrote it: Export first, Cancel and a lock that changed while the question was open all return without a change.
     - After line 150 (`saveSettings(); paintLock(); toast('Encryption is off');`), add `lockFiles.keep(files);`.
   - **#ulWipe, the branch without an account** (line 229): it becomes `localStorage.removeItem(LS_VAULT); forgetFiles(); delete S.lock; saveSettings(); d.close(); paintLock(); paintUser(); renderAll();`.
   - **The unlock:** `SYNC.resume()` stays the last call of a successful unlock (line 207).
   - **main.js (modes) and test/ui/lock-keeps.test.js:** as in kb-lock's report, the `setLockFiles` import and `setLockFiles(kbFiles, kbKeep);`.
   - **Tested** in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-lock/merged-kb: my commit, plus `git diff base-3 fix-2b-kb-lock`, plus these lines, plus kb-lock's main.js and test lines.
     - lock-keeps.test.js with its todos removed, security, vault-safety, core-events and vault together: 64 tests, 63 pass, 0 fail, 1 todo (Export first).
     - lint 0 errors; arch 10 of 10.
   - If a later kb-lock round changes its lines, kb-lock's two rules still place them: `read()` runs synchronously before the key or the lock changes, and `keep(files)` runs once the new lock is fully in place.
4. **main.js** needs nothing from vault-lock. It already imports `idleSettings, showUnlock, wireIdleLock` and calls `wireIdleLock()`.

## Seen, not fixed
- **web/app/testhook.js:31:** `Object.assign(window.__sl, { get chats() {…} })` copies the getter's value once. `window.__sl.chats` therefore stays the array of the moment the hook was installed, and is stale after an unlock or a reload of the chats. Tests use `__sl.app.chats`. This comes from 82b026e "Settings doors (9/12)", not wave 2b. It was not needed, so it was not fixed.
- **A 2b defect that was needed and fixed:** features/vault.js `askPassphrase` never answered when its dialog was closed from elsewhere. See Deviations.

## Check

Verdict: fix

### Issues

- **must** web/app/ui/lock.js:156-163 (lockNow), reached by idleLook/used at 269-280
  Lock when idle writes a stale tab's chats over the vault that another tab wrote. lockNow always seals what its own tab holds and writes it to LS_VAULT. Before this package, a tab that nobody touched never wrote anything. Now an idle tab (in the background, or a second window) writes by itself once the chosen time has passed. Probe verify/probe-two-tabs-offline.js (no server): tab two adds 'Made in tab two' and its vault is written. Tab one is idle for 6 minutes and locks. The vault then holds only ['Both tabs'], and after tab two is reloaded and unlocked, 'Made in tab two' is gone. Probe verify/probe-two-tabs-synced.js (signed in, tab one hidden so it does not pull): the server had ['Both tabs','Made in tab two']. Tab one locks when idle and tab two is closed. A new tab unlocks with ['Both tabs'], and its push deletes 'Made in tab two' on the server: deletedHere finds the id in the shared sync notes but not in the stale vault. What the user sees: work done in one tab is gone on every device, because a forgotten tab locked itself. A manual Lock now in a stale tab does the same, but someone has to click it.
  Fix: lockNow should write only what this tab has not written yet. Give core/vault.js a flag that saveVault sets and that writeVault clears once the vault is stored (export something like vaultPending()). lockNow then seals and writes only when a write is waiting or under way; otherwise it only calls forgetKey(). Name that small core/vault.js change in the report. Another way: compare LS_VAULT with the last value this tab wrote or read, and never write over a vault another tab wrote since then. Add a browser test with two pages of one context, offline and signed in. One page adds a chat; the other locks when idle (page.clock is shared by the context, so keep the first page in use with a pointer event while the clock runs). The chat must still be there after a reload, and still on the server.
- **must** web/app/ui/lock.js:200 (with web/app/main.js:239 and 244)
  The fix for 'a device that lost its encrypted copy is not unlocked empty' only works once /api/me has answered. The guard is `!v && SYNC.on() && since > 0`, and SYNC.on() stays false until SYNC.init() gets /api/me. main.js calls showUnlock() before SYNC.init(), and offline init retries every 20 s. So the device is unlocked empty when it opens offline, on a slow network, or when a password manager fills in and submits the passphrase before /api/me returns. It also happens on devices an earlier version left half-locked (lock without vault), and that data is already on real devices. Once the server answers, init runs pull, then schedule(0), then push, and the push deletes every synced chat. Probe verify/probe-no-copy-offline.js: 2 chats synced, then a reload with /api/ aborted and the vault removed. syncOnAtUnlock was false, the device unlocked with chats [], and NO_COPY was not shown. After /api/ was reachable again, the server listed titles [] and deleted ['c-two','c-one']. What the user sees: every chat is deleted on every device.
  Fix: Decide from what this browser knows without the server: `!v && synced() && read(LS_SYNC, {}).since > 0` (synced() = SYNC.on() || !!ACCT is already at line 27). Checking for a non-empty sig in the sync notes would also work. Add the offline case to vault-safety's 'a device that lost its encrypted copy…' test: reload with /api/ aborted, remove the vault, unlock and expect NO_COPY. Then unroute and check that no chat is deleted on the server.
- **should** web/app/ui/lock.js:262-268 (armIdle) and 282-285 (wireIdleLock)
  Lock when idle chosen in one tab does not reach the other open tabs or windows of the same browser, even though the setting is kept per device (LS_IDLE is shared). A tab arms its timer only at its own unlock, when encryption is turned on there, or when its own select changes. A tab unlocked while the setting was Never never locks by itself, and its chats stay on screen. Probe verify/probe-idle-other-tab.js: tab two is unlocked, then tab one sets 'After 5 minutes'. After 20 minutes without use, tab one is locked and tab two is not (chats readable, key in memory). Tab two locks only at the next pointer move. What the user sees: after walking away, the second window stays open and readable.
  Fix: In wireIdleLock, listen for the storage event of LS_IDLE and arm the timer again: `addEventListener('storage', e => { if (e.key === LS_IDLE) armIdle(); })`. Re-reading the setting on a slow interval would also work. Add a test with two pages of one context.
- **nit** web/app/ui/lock.js:258 (busy) and 156-163 (lockNow)
  busy() counts only app.streaming and app.waiting. Some answers do not set app.streaming: Compare's other answers (features/compare.js:26 askOnce), a canvas edit (features/canvas.js:105) and a picture being made. An idle lock while they wait empties app.chats, so the answer that arrives later is dropped although it was paid for (compare.js:31 saves only if app.chats.includes(chat)). The sealed card then shows 'Writing…' for good. Read aloud (features/voice.js, speechSynthesis) does not count as use either, and lockNow does not stop it: a long reply someone is listening to gets locked after 5 minutes and is still read out behind the lock.
  Fix: Count speechSynthesis.speaking and the Compare, canvas and picture jobs as busy, for example with a counter on app that those jobs raise and lower. Call speechSynthesis.cancel() in lockNow.
- **nit** index.html:1186 (CSS under /* ==== vault-lock ==== */ at 1070)
  On a touch phone (390x844, hasTouch) the 'More about this' summary of the Encryption fold is 356x19 px. The buttons and the select on the same page are 40 px high, and the Computer page's fold gets min-height 40px under (pointer:coarse) (index.html:858).
  Fix: Under the vault-lock marker: `@media (pointer:coarse){[data-part=lockRow] .set-more > summary{display:flex;align-items:center;min-height:40px}}`.
- **nit** ux/build/vault-lock/REPORT.md, Lines for the merge (vault-move's features/vault-import.js opens(), vault-move.patch:2651-2655; its test at vault-move.patch:399-406)
  After the merge Sleutel checks the passphrase in two different ways. The unlock and 'Ask for my passphrase' (features/vault.js) use keyFor: the text as typed, and else trimmed. vault-move's Export checks only the text as typed, and its test asserts that PASS + ' ' is refused. Take a person whose passphrase an earlier version kept trimmed, and who types the space: Sleutel unlocks, and then Export says 'That passphrase does not unlock the vault.' The merge lines do not mention this.
  Fix: Add a merge line: opens() in vault-import.js uses keyFor from ui/lock.js, and vault-move's test drops PASS + ' ' from the passphrases it expects to be refused.
- **nit** web/app/ui/lock.js:162 (lockNow: app.currentId = null)
  After Lock when idle and the unlock, the chat that was open does not come back. The person lands on the start screen, while the half-typed message and the attached files stay in the message box (and in the page while it is locked). Pressing Enter sends them to a new chat without its history. An open private chat ends without a word. Probe verify/probe-what-shows-locked.js: after the unlock the typed text is kept, pending is ['notes-q3.txt'], and currentId is null. The dialog covers the box, so nothing could be read behind it in the desk-dark and phone-light shots.
  Fix: lockNow remembers the open chat's id (unless the chat is private), and showUnlock's go opens that chat again after the unlock. Or empty the box and its attachments at the lock. The Lock when idle description could say that a private chat ends.

### Checker checks

Scope: I read the diff base-3...36a5a7e (9 files, +796/−93), the vault-lock spec, the keeps, the tests and the acceptance in plan.json, GUI-RULES and the builder's REPORT. I did not edit or commit anything in the worktree. It was clean at the end, and no probe processes are left. My scripts and outputs are in ux/build/vault-lock/verify/.

1) Spec: built as written. The texts match the nav and the vault design. The deviations have sound reasons: a 'Locked' row, a hand-made primary #lockEncrypt (still matches '#lockRow button.btn-primary'), the since>0 guard, the 8-character rule on the trimmed raw passphrase, the failure toasts, a singular text for one password, keyFor exported, and askPassphrase ending as Cancel when the dialog is closed from elsewhere. The files outside the package are small and named in the report: ui/editor.js, features/vault.js, and the core-events, vault and menus tests. The menus test 'Settings: the pages in their groups and what stands on each' is marked todo in topbar-canvas's file. I ran menus.test.js: 29 pass, 1 todo, and the only difference is the Encryption line the merge note gives.

2) Nothing lost: I ran inventory.js and compare.js myself (verify/inventory.json, compare.txt). Result: GONE 0, MOVED 54, NEW 57, the same as base-3 and the builder's run. renames.json is unchanged. The controls the inventory cannot see are covered by security.test.js and my probes: Change passphrase, Lock now, Turn encryption off, Lock when idle, the Unlock row, the unlock dialog and Export first.

3) Correctness:
- Turning encryption off with saved passwords: dropAllPasswords runs before the lock goes and before leaveVault and saveSettings (lock.js:146-148). The vault-safety test covering localStorage, the request body, the API data folder and the other device at its next pull passes.
- Unlock dialog: closedby none, Esc prevented, and a close from elsewhere opens it again. The error and the 8-character rule are kept (tests and probe).
- Idle lock: busy() covers app.streaming and app.waiting as the spec asks, and its test passes. Gaps: two musts (the stale-tab vault overwrite, and the NO_COPY guard skipped while the server cannot be reached) plus a should and nits, all reproduced by probes: probe-two-tabs-offline.js, probe-two-tabs-synced.js, probe-no-copy-offline.js, probe-idle-other-tab.js, probe-what-shows-locked.js and its phone variant.
- Keyboard alone, from probe-keyboard-phone.js. Tab order with encryption off: #lockEncrypt, fold, Done. With it on: #lockChange, #lockNow, #lockOff, fold, #idleLock, Done. Enter opens the fold. The editor works by Enter. The question starts on Cancel, and Esc returns the focus to #lockOff. ArrowDown on #idleLock saves ('Saved: Lock when idle'). The unlock focuses #ulPass, a wrong passphrase keeps the focus and the error, and the focus goes to #input after the unlock. The focus ring is 2px.
- Phone 390x844 touch, light: buttons and select are 40 px and there is no sideways scroll; the fold summary is 19 px high.
- I viewed my screenshots (desk dark, phone light) and the builder's 32 shots (desk and phone, light and dark): the layouts are fine. No console errors in any probe.

4) Rules: CSS only under the vault-lock marker. arch 10/10, with KNOWN_UPWARD unchanged (features→ui is a downward import). Tests were changed, not deleted. New behaviour has tests. Pretend keys and example.com only.

5) Runs:
- lint: 0 errors, 5 warnings (as base).
- arch: 10/10.
- unit: 233/233.
- api+runner: 504 tests, 499 pass, 3 skipped, 2 todo.
- security.test.js alone: 9 pass, 1 todo.
- vault-safety.test.js + core-events.test.js: 32/32.
- vault.test.js: 10/10.
- menus.test.js: 29 pass, 1 todo.
- Whole browser set once, concurrency 2, with load average up to 19 from other agents: 742 tests, 719 pass, 1 fail, 1 skipped, 21 todo. The one failure was settings-save.test.js 'news from another device reaches the part of Settings with the focus, which keeps it; a part being typed in follows once the focus leaves it': the key status read 'Key works. 2 models available.' where '' was expected. Run on its own, settings-save.test.js passed 25/25, and the test touches nothing this package changed. I report it as flaky under load.

## Fix round

Commits: 641978183444a1ee81b19e6264bb26a34e0c9dac Lock when idle keeps other tabs' chats and brings back the open chat

### Fixed

- Issue 1 (must), a stale tab's lock wrote its old chats over the vault: core/vault.js has a new lockVault(). It forgets the key and seals only when this tab's copy is the newest: a write of this tab is waiting or under way, or the stored copy's iv is the one this tab last wrote or opened (vaultOpened). lockNow uses it, for Lock now and for Lock when idle. Proved by security.test.js 'a tab that locks when idle writes nothing over what another tab saved since: the chat is in the copy, there after a reload, and stays on the server' (two pages of one context, signed in) and 'without a server too, a tab that locks when idle writes nothing over what another tab saved since'. Both failed before with copy:false. The checker's two-tab probes now keep 'Made in tab two' in the vault, after a reload and on the server.
- Issue 2 (must), the NO_COPY guard did not hold offline: the guard in ui/lock.js is now `!v && synced() && read(LS_SYNC, {}).since > 0`. Proved by vault-safety.test.js 'a device that lost its encrypted copy is not unlocked empty: it says so, and no chat is deleted on the server', which gains an offline part: reload with /api/ aborted, remove the vault, unlock, expect NO_COPY with sync off, unroute, unlock again, and the server chats are unchanged. It failed before with {asked:false, err:''}. probe-no-copy-offline now gives NO_COPY and the server unchanged.
- Issue 3 (should), the idle time chosen in one tab did not reach the others: wireIdleLock adds a storage listener for LS_IDLE (or a cleared storage). It re-arms the timer and sets an open #idleLock. Proved by security.test.js 'Lock when idle chosen in one tab counts in the other tabs of this browser, and an open Settings there shows it'. It failed before with a waitForFunction timeout. probe-idle-other-tab now gives t2Locked:true.
- Issue 4 (nit), busy() missed some work and the lock did not stop speech: core/app.js has a new app.asking counter. features/council.js askOnce raises it while its answer is on the way, which covers agents, Compare, canvas edits and plan. busy() also counts speechSynthesis.speaking, and lockNow calls speechSynthesis.cancel(). Proved by security.test.js 'Lock when idle also waits for an answer asked outside a reply and while the page reads aloud, and a lock stops the reading'; before, it locked while the answer was held. Pictures are counted only with the visuals.js line for the merge. Its subtest 'a picture being made counts as well' is todo on the branch and passes in a scratch copy with tools-prompts and that line.
- Issue 5 (nit), the touch fold was 19px high: index.html, under the vault-lock marker only, adds `@media (pointer:coarse){ [data-part=lockRow] .set-more > summary{display:flex;align-items:center;min-height:40px} }`. Proved by security.test.js 'on a touch screen the fold under the rows of Encryption is 40px high, as the other touch targets of Settings', which failed before with high:false. Screenshots measure 40px on touch and 19px on desktop.
- Issue 6 (nit), merge line: vault-move's opens() uses keyFor from ui/lock.js, and its test no longer expects `PASS + ' '` to be refused. Written under Lines for the merge and tested in a scratch copy with vault-move's patch: vault-move, security and vault tests gave 37 tests, 36 pass, 0 fail, 1 todo (the picture).
- Issue 7 (nit), the open chat did not come back after an unlock: lockNow puts away the open chat (unless private), the typed text and the attached files. While locked the message box is empty. After the unlock the chat opens again with them, if the vault still holds it. A private chat ends, and the idle row now says so. Proved by security.test.js 'the chat that was open comes back once unlocked, with what was being written in it; a private chat ends with the lock', which failed before because the box kept the draft and file while locked. probe-what-shows-locked agrees. Merged with app-pages, the chat that came back stopped a notification's chat from opening. A line for app-pages' openWhenThere fixes that, with a todo test on the branch; it passes in a scratch copy with app-pages and the line.

### Rejected

- none

### Checks

```

Lint (eslint web/app): 0 errors, 5 warnings, the same 5 as base-3. Arch: 10 tests, 10 pass, 0 fail. Unit: 233 tests, 233 pass, 0 fail. API + runner: 504 tests, 499 pass, 0 fail, 0 cancelled, 3 skipped, 2 todo. Browser set at concurrency 2 was run twice. Run 1, before the todo notification test was added: 749 tests, 726 pass, 0 fail, 0 cancelled, 1 skipped, 22 todo (378 s). Run 2, the final code: 750 tests, 725 pass, 1 fail, 0 cancelled, 1 skipped, 23 todo (414 s). The one failure is flaky: look.test.js 'confirmDialog: danger makes the button red, alt resolves alt, Esc resolves false and the focus starts on Cancel' read the chat title before the model renamed it ('say: hello' then 'Test chat'). It passed in run 1 and alone (look.test.js 16 of 16). My files alone: security.test.js 18 tests, 15 pass, 0 fail, 3 todo; vault-safety.test.js 24 of 24. inventory.js ran without errors. compare.js: GONE 0, MOVED 54, NEW 57, the same as at 36a5a7e.

```

### Fixer report

# vault-lock: fix round

All seven issues are fixed and nothing was rejected. Two of the fixes only work in full after the merge, through Lines for the merge that I tested in scratch copies. Fixing issue 7 also turned up a clash with app-pages that needs one more line for the merge.

The commit is **6419781** (`641978183444a1ee81b19e6264bb26a34e0c9dac`) on `gui-vault-lock`, on top of the builder's 36a5a7e: "Lock when idle keeps other tabs' chats and brings back the open chat" (7 files, +373 −36). I amended my own unpushed fix-round commit once, to add one todo test, so the fix round is a single commit.

Scratch outputs are in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-lock/fix/`:
- runs before and after each fix;
- `probes/` (the checker's probes re-run, plus one of mine);
- `shots/` (screenshots);
- the scratch copies `merged-move`, `merged-tools`, `merged-kb` and `merged-pages`.

## Fixed, issue by issue

### 1. must: a stale tab's lock wrote its old chats over the vault
- **Confirmed.** On 36a5a7e, the checker's probe-two-tabs-offline left only ['Both tabs'] in the vault. My two new tests failed with `copy: false`.
- **Fix, in core/vault.js (outside the package) and ui/lock.js.**
  - New `lockVault()`. It forgets the key at once. It seals and writes what the tab holds only when that is the newest copy:
    - a write of this tab is waiting or under way (`asked > written`), or
    - the copy in localStorage is the one this tab wrote or opened last. Every sealing has a new `iv`, kept as `mine`.
  - Otherwise another tab saved since, and the lock writes nothing.
  - New `vaultOpened(raw)`. The unlock and the turning on of encryption tell it which copy this tab has.
  - Bookkeeping that `lockVault` relies on:
    - `writeVault` records `mine` and `written`;
    - `saveVault` counts `asked`;
    - `forgetKey` sets `written = asked`;
    - `removeVault` clears `mine`;
    - `contents()` and `FULL` are shared.
  - `lockNow` (Lock now and Lock when idle) now calls `lockVault()`.
  - One tab on its own behaves as before, including sealing a reply that is still coming in at Lock now.
- **Tests** (security.test.js), both failing before and passing now. Each uses two pages of one context; the idle page is kept untouched while pointer events go to the other page as the shared clock runs.
  - 'a tab that locks when idle writes nothing over what another tab saved since: the chat is in the copy, there after a reload, and stays on the server': signed in, tab one in the background.
  - 'without a server too, a tab that locks when idle writes nothing over what another tab saved since'.
- **Probes re-run.**
  - probe-two-tabs-offline: the vault and the reloaded page both have 'Made in tab two'.
  - probe-two-tabs-synced: the server and the new tab keep it.
- **Limit.** A stale tab that has its own unsaved change still writes at the lock. Its ordinary save 150 ms later would write too, so the last writer still wins between tabs, as before this package.

### 2. must: the "no encrypted copy" guard did not hold before /api/me answered
- **Confirmed.** vault-safety's extended test failed with `{asked:false, err:''}`.
- **Fix:** `!v && synced() && read(LS_SYNC, {}).since > 0`. The comment says why.
- **Test** (vault-safety.test.js), 'a device that lost its encrypted copy is not unlocked empty: it says so, and no chat is deleted on the server':
  - reload with `/api/` aborted, remove the vault, unlock;
  - expect `{asked:true, err:NO_COPY, sync:false}`;
  - put the copy back and unroute, then reload and unlock;
  - the server chats are unchanged.
- **Probe:** probe-no-copy-offline now gives NO_COPY and no deletions.

### 3. should: Lock when idle chosen in one tab did not reach the others
- **Fix:** `wireIdleLock` listens to `storage` for LS_IDLE (or a cleared storage). It calls `armIdle()` and sets an open `#idleLock`.
- **Test:** 'Lock when idle chosen in one tab counts in the other tabs of this browser, and an open Settings there shows it'. It failed before with a timeout.
- **Probe:** probe-idle-other-tab gives `t2Locked: true`.

### 4. nit: busy() missed answers outside a reply, pictures and reading aloud; the lock did not stop speech
- **Fix.**
  - core/app.js: new `asking: 0`.
  - features/council.js: `askOnce` is a small wrapper that counts in `app.asking`. The original body is unchanged, renamed `askModel`. Agents, Compare, canvas edits and plan all use it.
  - `busy()` also counts `speechSynthesis.speaking`, and `lockNow` calls `speechSynthesis.cancel()`.
- **Test:** 'Lock when idle also waits for an answer asked outside a reply and while the page reads aloud, and a lock stops the reading'. It holds an askOnce request and a stubbed `speaking`; Lock now gives `{stopped:1, speaking:false}`.
- **Pictures:** features/visuals.js belongs to tools-prompts, so that part is a line for the merge. The subtest 'a picture being made counts as well' is todo (NO_PICTURE) on the branch and passes with the line.

### 5. nit: the "More about this" fold was 356x19 on a touch phone
- **Fix:** the suggested CSS, under the vault-lock marker.
- **Test:** 'on a touch screen the fold under the rows of Encryption is 40px high, as the other touch targets of Settings'. It failed before with high:false.
- **Screenshots** (`fix/shots/`, 8 files): 40px on touch, 19px on desktop, light and dark.

### 6. nit: vault-move should check the export passphrase with keyFor
- This is a merge line only, given below and tested in `fix/merged-move`.

### 7. nit: the open chat did not come back after a lock and unlock
- **Fix.**
  - `lockNow` calls `putAway()`: it remembers the open chat (not a private one), the typed text and the attached files, and empties the box.
  - The unlock calls `takeBack()`: if the vault still holds the chat, it opens again with its text and files and scrolls to the bottom. If the chat is gone, the box stays empty.
  - A private chat ends with the lock. The idle row now says: "Locks after this long without use, never while a reply is written or read aloud or a command waits for your OK. A private chat that is open ends."
- **Test:** 'the chat that was open comes back once unlocked, with what was being written in it; a private chat ends with the lock'. It failed before: the box kept the draft and the file while locked.
- **Probe:** probe-what-shows-locked shows an empty box while locked, and the draft, the file and the chat back after the unlock.
- **Clash with app-pages, found while checking the merge.** app-pages' `openWhenThere` takes the chat that comes back to mean the person has gone on. So a notification clicked while Sleutel is locked would not open its chat after the unlock.
  - My probe `probes/probe-notify-locked.js`: with app-pages merged, the chat that was open still shows instead of the notification's; with the line, the notification's chat opens.
  - The fix is a line for app-pages' `ui/install.js` (below). On the branch the test is todo.

## Rejected
None. Every issue was confirmed by a failing test or a probe before the fix.

## Deviations
- **Issue 1** combines both suggested ways: a pending-write count, and the stored iv compared with the last one this tab wrote or read. A manual Lock now in a stale tab is covered too.
- **Issue 4, pictures:** a todo subtest until visuals.js has its line.
- **Issue 7:** "remember and reopen" was chosen over "empty box". While locked, the draft and files sit only in the page's memory; they are not on screen and not in storage.
- **Issue 7, notification after the unlock:** the merge line in app-pages' install.js and its todo test go beyond the seven issues. If the notification's chat opens, the text typed in the other chat stays in the box, as when any chat is opened while something is typed. The files are dropped.

## Tests changed
**test/ui/security.test.js**
- Header comment extended.
- New helpers: serverSync, sealing, chatsOnServer, vaultTitles, secondTab, idleFor, toBackground, makeChat, titlesOf, vaultOf. serverSettings now builds on serverSync.
- New constants: tabErrors, NO_PICTURE, NO_NOTICE, DOT.
- New tests (issue in brackets):
  - 'Lock when idle chosen in one tab counts in the other tabs of this browser, and an open Settings there shows it' (3)
  - 'a tab that locks when idle writes nothing over what another tab saved since: …stays on the server' (1)
  - 'without a server too, a tab that locks when idle writes nothing over what another tab saved since' (1)
  - 'Lock when idle also waits for an answer asked outside a reply and while the page reads aloud, and a lock stops the reading' (4), with the todo subtest 'a picture being made counts as well'
  - 'the chat that was open comes back once unlocked, with what was being written in it; a private chat ends with the lock' (7)
  - 'a chat that a notification names while Sleutel is locked opens once it is unlocked, in place of the one that was open' (todo NO_NOTICE)
  - 'on a touch screen the fold under the rows of Encryption is 40px high, as the other touch targets of Settings' (5)
- 'the pages logged no errors' now also checks the second tabs.

**test/ui/vault-safety.test.js**
- Header comment extended.
- 'a device that lost its encrypted copy is not unlocked empty: it says so, and no chat is deleted on the server' gains the offline part (2).

## Files touched outside the package
All three are earlier-wave files. None of the other wave-3 branches touches them, nor fix-2b-kb-lock (`git diff --stat base-3 <branch>`). Each change is kept small.
- **web/app/core/vault.js** (issue 1): lockVault, vaultOpened and the bookkeeping. Only vault.js knows which writes are waiting and which copy this tab wrote.
- **web/app/core/app.js** (issue 4): `asking: 0`.
- **web/app/features/council.js** (issue 4): the askOnce wrapper.
- index.html is changed only under the vault-lock marker.
- The checks still hold: arch passes with KNOWN_UPWARD unchanged, and the unit vault-safety allow-list (MAY_NAME) is unchanged and passes.

## compare.js
```
GONE: in no screen any more (0)
MOVED or also elsewhere (54)
NEW (57)
```
This is the same output as at 36a5a7e. Against base-3 the only differences are `summary More about this` also in settings: tab-security, and `count settings: tab-security: 0 -> 2`. inventory.json and compare.txt were written again into `ux/build/vault-lock/`.

## Checks
| Check | Result |
|---|---|
| lint | 0 errors, 5 warnings (the same as base-3) |
| arch | 10 tests, 10 pass, 0 fail |
| unit | 233 tests, 233 pass, 0 fail |
| api + runner | 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo |
| browser set, run 1 (before the NO_NOTICE todo test) | 749 tests, 726 pass, 0 fail, 1 skipped, 22 todo |
| browser set, run 2 (final code) | 750 tests, 725 pass, 1 fail (flaky, below), 1 skipped, 23 todo |
| look.test.js alone | 16 of 16 |
| security.test.js alone | 18 tests, 15 pass, 3 todo |
| vault-safety.test.js alone | 24 of 24 |

## Flaky
- **look.test.js 'confirmDialog: danger makes the button red, alt resolves alt, Esc resolves false and the focus starts on Cancel'** failed once in run 2. It read the chat title before the model renamed the chat: it expected 'say: hello' and got 'Test chat'. Chat naming uses chat/api.js `ask`, which this round did not touch. It passed in run 1 and alone.
- **settings-save 'news from another device…'**, the test the checker saw fail once, passed in both runs.

## Not finished
- These todos wait for their Lines for the merge: Export first (vault-move), the picture subtest (tools-prompts), the notification after an unlock (app-pages), and the menus test.
- The limit of issue 1 described above stays.
- The builder's "seen, not fixed" note about the testhook `chats` getter stays.

## Lines for the merge
1. **test/ui/menus.test.js** (topbar-canvas), test 'Settings: the pages in their groups and what stands on each':
   - Drop the todos of vault-lock, vault-move and app-pages.
   - The Security line becomes `'## Encryption: .set-rows #lockRow #lockEncrypt-n'`.
   - The Passwords & keys line gets vault-move's `'## Move to and from other password managers: #setVaultMove'` before `foot`.
   - Add app-pages' own lines.
   - Tested with vault-move's patch and both of those lines: menus.test.js 30 of 30.
2. **vault-move** (issue 6), on 74d97ba.
   - features/vault-import.js:
     - drop `import { deriveKey, unseal } from '../core/vault.js';`;
     - add `import { keyFor } from '../ui/lock.js';` after the ui/controls.js import;
     - `opens` becomes `async function opens(pass) { return !!S.lock && !!pass && !!(await keyFor(pass, S.lock)); }`, with the comment "The passphrase is checked as the unlock checks it (ui/lock.js keyFor): as typed, and else without the spaces at its ends, as an earlier version kept it. What unlocks Sleutel also exports."
   - test/ui/vault-move.test.js, lines 352-355:
     - the comment becomes "The passphrase: none and a wrong one are each refused. It is checked as the unlock checks it (ui/lock.js keyFor).";
     - the loop becomes `for (const wrong of ['wrong horse'])`.
   - test/ui/security.test.js: remove the NO_EXPORT comment and const (lines 26-27) and `{ todo: NO_EXPORT }, ` (line 216).
   - Tested in `fix/merged-move`: vault-move, security and vault gave 37 tests, 36 pass, 0 fail, 1 todo (the picture). Lint 0 errors, arch 10 of 10.
3. **features/visuals.js** (tools-prompts, 5220241), in `makeImage`:
   - after `if (imgBusy.has(key)) return; imgBusy.add(key);` add `app.asking++;` with the comment "Lock when idle (ui/lock.js) waits for the picture: a lock would drop a picture that is paid for";
   - in `finally`, `imgBusy.delete(key); app.asking--; saveChats();`.
   - visuals.js already imports `app`.
   - In security.test.js, remove the NO_PICTURE comment and const (lines 28-29) and `{ todo: NO_PICTURE }, ` (line 509).
   - Tested in `fix/merged-tools`: security and tools-page gave 40 tests, 39 pass, 0 fail, 1 todo (Export first).
4. **web/app/ui/install.js** (app-pages, db5dc40), `openWhenThere`, as in `fix/install-merge-line.diff`:
   - `const was = {…}` becomes `const now = () => ({ chat: app.currentId, text: box ? box.value : '', files: (app.pendingFiles || []).length }); let was = now();`;
   - `unlocked` becomes `const unlocked = () => { if (!over && go()) { stop(); return; } was = now(); if (!over) count(); };`, with a two-line comment: at the unlock the named chat opens in place of the one the unlock brings back, and otherwise it opens when it comes.
   - In security.test.js, remove the NO_NOTICE comment and const (lines 30-32) and `, { todo: NO_NOTICE }` (line 577).
   - Tested in `fix/merged-pages`: security and notify gave 28 tests, 26 pass, 0 fail, 2 todo (Export first, the picture).
5. **kb-lock**: use kb-lock round 2's lines (`kb-lock-runs/r2/merge-lines.code.patch`, `scripts/lines.js`) instead of the round-1 mapping the builder gave.
   - Every replacement of `lines.js` matches exactly once on 6419781's lock.js (checked on the final file).
   - Places on 6419781:
     - storage import, line 4;
     - `const synced`, line 29;
     - enableLock lines 99, 107 and 131;
     - turnLockOff lines 148 and 153;
     - #ulWipe, line 255;
     - `SYNC.resume()` stays the last call of a successful unlock, line 233.
   - kb-lock's main.js lines and `untodo.js` apply as they are.
   - Tested in `fix/merged-kb` (my branch, `git diff base-3 fix-2b-kb-lock`, `lines.js` and `untodo.js`): lock-keeps, lock-relock, security and vault-safety gave 65 tests, 63 pass, 0 fail, 2 todo (Export first, the picture). Lint 0 errors, arch 10 of 10.
6. **main.js** needs nothing from vault-lock.

The scratch copies were made before two cosmetic edits (a wrapped line, a comment) and before the NO_NOTICE test was added. Neither change touches the lines above.
