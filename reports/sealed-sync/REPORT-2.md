# sealed-sync: build report (resumed run)

# sealed-sync: sealed store, sync merge and the one accessor for saved passwords

Worktree `scratchpad/gui/sealed-sync`, branch `gui-sealed-sync` (from `solid`), commit `6ab4ed2`.

There is no UI: no screen changes and no screenshots.

`REPORT.md` was not saved: the harness refuses report files written by a subagent. This text is the report.

## What was built, per part of the spec

1. **core/secrets.js.** `passwords` is added to `secretsIn`, `emptySecrets`, `secretsFrom` and `withoutSecrets`.
   - In each it comes last, and only when the settings or the vault already have it (`...('passwords' in s ? … : {})`).
   - `emptySecrets` gives `{ items: [], gone: [] }`.
   - `secretsFrom` tidies `vault.passwords` with the new `tidyPasswords`: `items` and `gone` become arrays of objects that each have a non-empty string `id`.
   - Settings without passwords come out exactly as before. The old tests :47, :56, :62, :77 and :91, and their copies of the old code, are not edited and pass.

2. **core/settings.js.** `S.passwords` is lazy: it is not in the defaults. The lock line of `bringUpToDate`:
   - empties it when there is a lock;
   - deletes it when there is none.

3. **core/sync-merge.js.**
   - `syncedSettings` leaves `passwords` out when the settings have no lock. It works on its own copy, so its input is not changed.
   - `settingsToTake` never takes `passwords` from the readable settings.
   - New: `mergePasswords(mine, theirs, now)`. It is pure and still imports only `./secrets.js`.
     - Items: union by id. The newer `updatedAt` wins; a tie keeps mine.
     - A tombstone wins over a change made at or before its time. A later change wins, and the tombstone goes.
     - Tombstones older than 90 days are forgotten; one exactly 90 days old is kept.
     - This device's items come first.
     - It returns `{ passwords, sendBack, gained }`.
   - New helpers: `hasPasswords` and `mergesOnKeep`.

4. **core/sync.js.** The merge runs on every verdict except `relock`.
   - `takeSettings` (take and mix): when the server's vault opened, `S.passwords` becomes the merge of what this device holds and the vault (`Date.now()`), and it returns `sendBack`.
   - When the taken settings have no lock, `takeSettings` deletes `S.passwords` before `writeSettingsLocal`.
   - `pull` does not mark the settings as synced when there is `sendBack`, so the push that ends the pull sends the merge back.
   - On `keep`, `keepSettings` opens the server's vault when both sides have the same lock, and merges it before the push. When this device gained something, it calls `writeSettingsLocal()` and emits `'settings-replaced'`.

5. **core/wire.js.**
   - The sealed blob of `secretsIn(S)` is cached by a signature of its JSON, and sealed again only when that changes.
   - Above 2,000 items it emits one `'notice'`: 'You keep over 2,000 passwords. Syncing them takes longer; consider deleting old ones.'
   - Every emit is inside a function.

6. **core/passwords.js** (new, layer core). Its preload line is in `index.html`, right after `secrets.js`. It provides:
   - `canKeep`, `listItems`, `itemCount`.
   - `putItem` and `putItems`: a new id and `updatedAt`, one save, and copies back; `false` without encryption.
   - `dropItem`: removes the item, keeps a tombstone, saves.
   - `dropAllPasswords`: no tombstones, no save.
   - `secretsFor`.
   - `secretIn`: gives `'password'`, `'key'` or `null`, never a value.
   - `maskSecrets`: the value and its base64 forms become `[secret NAME]`.
   - `ALL_ENVS = '*'`.
   - Nothing calls it in wave 1.

### Review of the earlier agent's uncommitted work

**Kept after review:**
- `secrets.js`, `settings.js`, `sync-merge.js` and `passwords.js`.
- The `index.html` line.
- The new tests in `secrets.test.js` and `sync-merge.test.js`, and `test/unit/passwords.test.js`.
- The `seal.js` change.

**Corrected:**
- `sync.js` `takeSettings` merged a copy of this device's saved passwords taken before the server's vault was opened (`await`). It then put the secrets back whole, so an item put or deleted during that wait was undone. Now:
  - `mergeSaved` reads `S.passwords` at the moment of merging;
  - the other secrets are applied without `passwords` (`allButPasswords`).
- The merge on `keep` was missing. I added `keepSettings`.
- The `wire.js` cache had two problems:
  - it sealed the live secrets object after awaiting the digest, so a sealed copy could differ from its signature, and a later push could send an older vault;
  - it kept the CryptoKey in module state after locking.

  Now it seals the very text it signed, and keeps the cache in a `WeakMap` keyed by the key.
- I wrote both safety test files; they had not been started.

## Deviations and why

1. **`meta.set = ''` on `sendBack`, instead of leaving `meta.set` alone.**
   - The spec's form, `if (verdict !== 'mix' && !sendBack) meta.set = setSig()`, keeps the old signature.
   - When the merge equals what this device sent last, that old signature marks it as already sent. This is what happens when another device pushed the older vault it still had.
   - Then nothing goes up, and the stale vault stays on the server.
   - Mutation runs confirm that the unit sync test and browser tests 1 and 2 fail with the spec's form.
2. **`canKeep()` also needs the app to be unlocked.** `core/passwords.js` therefore also imports `core/app.js`. An item put while the app is locked would be lost on unlocking:
   - `lockNow` empties the secrets in memory;
   - no vault is written without a key.
3. **Times that resist clock skew.**
   - An edit gets `max(now, previous updatedAt + 1)`.
   - A deletion gets `max(now, the item's updatedAt)`.

   This way a device whose clock is behind does not lose its own edit or delete.
4. **`sendBack` and `gained` compare contents.** They compare the id and time of each item and each deletion, and ignore:
   - order;
   - ties;
   - deletions forgotten for their age.

   Comparing whole JSON would make two devices send their own version back and forth forever on a tie, or when their clocks forget a deletion at different moments. The test 'a deletion that one device has forgotten and another not yet does not go to and fro' covers this.
5. **`tidyPasswords` drops entries without a usable string id.** A vault from another device or an older version may hold anything.
6. **The `wire.js` cache:**
   - signs with SHA-256 rather than FNV, because a 32-bit collision would let a stale vault go up;
   - is kept per key in a `WeakMap`;
   - tells the 2,000-items notice once per page load.
7. **More tests than the spec lists.** They are named below.

## Every test changed

No existing test was changed or deleted: git shows 0 deleted lines in `secrets.test.js` and `sync-merge.test.js`. New tests:

- **test/unit/secrets.test.js**
  - 'saved passwords are a secret only where they are: the four functions add them last when the settings or the vault has them'
  - 'saved passwords are sealed: withoutSecrets and emptySecrets empty them'
- **test/unit/sync-merge.test.js** — from the spec:
  - 'passwords from two devices: union by id, the newer change wins, a tie keeps mine'
  - 'a deletion wins over an older change, a later change wins over a deletion, and deletions are forgotten after 90 days'
  - 'the merge says when the server's copy must be sent again and when this device gained something'
  - 'settings without a lock never carry passwords'

  Extra:
  - 'saved passwords: merged only where either side has some, and on 'keep' only with the same lock on both sides'
  - 'saved passwords: the merge changes nothing it is given, and leaves out what cannot be used'
  - 'saved passwords: devices that add, change and delete at once, with stale pushes in between, end alike and lose nothing' (400 random runs)
  - 'saved passwords: a deletion that one device has forgotten and another not yet does not go to and fro'
- **test/unit/passwords.test.js** (new file)
  - 'without encryption nothing is kept'
  - 'putItem, putItems and dropItem: ids, updatedAt and tombstones, one save each'
  - 'secretsFor gives an environment its own secrets and those for all'
  - 'secretIn finds a saved password or a key without returning it'
  - 'maskSecrets hides a value and its base64 form'
- **test/unit/vault-safety.test.js** (new file) — from the spec:
  - 'only core/secrets.js, core/settings.js, core/local.js, core/sync.js, core/sync-merge.js, core/wire.js and core/passwords.js name the property passwords'
    - A small lexer drops comments and blanks strings, templates and regular expressions.
    - It finds `.passwords`, `?.passwords`, `['passwords']`, `'passwords' in`, a `passwords:` key, and `{ passwords }` or destructuring.
    - A module it cannot read, or whose brackets do not pair, fails the test.
  - 'chat/* and sandbox/* never import features/vault*.js' — static, dynamic and re-exported imports.
  - 'fake passwords never reach withoutSecrets(S) or a readable push' — checks `withoutSecrets(S)`, the readable part of `wireSettings()`, the whole push, all of browser storage, and the case without a lock.

  Extra:
  - 'the search for the property passwords finds every form of it, and not the word in texts, comments or other names'
  - 'settings read from this browser never bring saved passwords in readable: without a lock they go, with one they are emptied'
  - 'the sealed secrets are sealed again only when they change, and a notice tells once of over 2,000 saved passwords' — counts seals, seals more than 300 KB (which also guards the `seal.js` fix), and checks the per-key cache.
  - 'sync with a pretend server: saved passwords are merged on mix, take and keep, sent back when the server lacks some, left alone on relock, and dropped when encryption goes off'
    - It runs `core/sync.js` in Node against a fake API.
    - Steps: mix; take, with an addition, a deletion and a 91-day-old tombstone; take after a stale push; keep with gain; keep without gain; relock, then unlock; encryption off.
    - Every request body is checked for the made-up values.
- **test/ui/vault-safety.test.js** (new file)
  - Setup: two background tabs on the pretend server. Encryption goes on through the `lockOn` steps of `server-work.test.js` on A, and B is unlocked. Items are added through `import('/app/core/passwords.js')`.
  - Tests from the spec:
    - 'an item added on B survives when A pushes an older vault: it stays on B and on the server, and reaches A'. A calls `addSpend` and pushes before it pulls. The test opens the server's vault in Node to prove the stale push really dropped the item, and that it came back.
    - 'an item deleted on B stays deleted when A pushes an older vault'
    - 'settings taken from a device that turned encryption off leave no password readable'. Lock-less settings are written through the API. On B and A it checks storage and memory. It also checks every request body B sent, and the API's data folder.
  - Extra: 'the pages logged no errors'.

**Mutation checks.** These used throwaway scripts in `ux/build/sealed-sync/mut/`. Each restored the files, and the tree was clean afterwards.
- The unit suites caught all 12 mutations tried:
  - the spec's `meta.set` rule;
  - no merge on keep;
  - passwords kept on lock-off;
  - take replacing instead of merging;
  - `secretsToUse` setting passwords;
  - `syncedSettings` keeping them;
  - `settingsToTake` taking readable ones;
  - no cache;
  - a notice every time;
  - the old `b64`;
  - load keeping them without a lock;
  - `emptySecrets` not emptying.
- The browser test caught all 3 sync mutations tried on it.

## Files outside the package list

- **web/app/core/seal.js** — `b64` now converts in pieces of 32,768 bytes.
  - Before, `String.fromCharCode(...bytes)` threw a RangeError above 124,472 bytes. This was measured in Chromium with `ux/build/sealed-sync/spread-limit.js`; Node behaves the same.
  - As a result, a vault of about 500–650 saved passwords, or a large chat under encryption, could never be pushed.
  - The change is 4 lines; `unb64` is unchanged, just on its own line.
  - Guarded by the 2,000-passwords unit test, which fails with the old code.
- `core/local.js` and `core/save.js` were not touched.

## compare.js output

```
GONE: in no screen any more (0)

MOVED or also elsewhere (0)

NEW (0)
```

## Checks

| Suite | Result |
|---|---|
| eslint | `✖ 5 problems (0 errors, 5 warnings)` — the same warnings as before |
| arch | `# tests 10 # pass 10 # fail 0` |
| unit | `# tests 173 # pass 173 # fail 0 # cancelled 0 # skipped 0 # todo 0` |
| api+runner | `# tests 496 # pass 491 # fail 0 # cancelled 0 # skipped 3 # todo 2` |
| ui, whole set, `--test-concurrency=3` | `# tests 395 # pass 367 # fail 0 # cancelled 0 # skipped 1 # todo 27`, exit 0 |
| check-all.sh: install | 70 pass, 0 fail |
| check-all.sh: runner including `runner/test/unit` | 332 pass, 0 fail |

In the browser set, `core-events.test.js` 'encryption turned on on another device…' and all four `server-work.test.js` tests (including the two that use `lockOn`) pass unchanged.

## Flaky tests

None. Nothing timed out.

## Not finished, and known limits

- **Turning encryption off on the same device.** `ui/lock.js` `turnLockOff` (vault-lock's file, wave 4) does not call `dropAllPasswords()` yet. The last guard in `core/local.js` `writeSettingsLocal` is foundation's. On this branch alone, turning encryption off on the same device would write saved passwords readable to browser storage, but not to the server, because `syncedSettings` strips them. Nothing creates saved passwords in wave 1, so the wave-1 merge should include foundation's guard.
- **A push is whole and does not pull first.** A device that pushes an older vault drops items from the server until a device that holds them pulls and sends them back. Older-version devices do the same with every push.
- **`relock` merges nothing until this device is unlocked.** If the page reloads before that, items added here since the last push are lost, as chats are today.
- **`keep` with a different lock on the server** replaces the server's lock and vault with this device's. That is how the verdicts already worked.
- **The property-name search** misses a destructuring default `{ passwords = x }`.

## Checks (builder)

eslint web/app: 0 errors, 5 warnings (the same 5 as before this package)
arch (test/arch.test.js): 10 tests, pass 10, fail 0
unit (test/unit/*.test.js): 173 tests, pass 173, fail 0
api+runner (api/test/*.test.js api/test/unit/*.test.js runner/test/spec.test.js runner/test/egress.test.js): 496 tests, pass 491, fail 0, skipped 3, todo 2
ui (test/ui/*.test.js, --test-concurrency=3, runner env set): 395 tests, pass 367, fail 0, cancelled 0, skipped 1, todo 27
extra from check-all.sh: install 70 pass / 0 fail; runner including runner/test/unit 332 pass / 0 fail
inventory/compare: GONE 0, MOVED 0, NEW 0

## Unfinished

- REPORT.md was not saved under scratchpad/ux/build/sealed-sync/: the harness refuses report files from subagents. The full report is in the 'report' field.
- ui/lock.js turnLockOff (vault-lock's file, wave 4) does not call dropAllPasswords() yet, and the last guard in core/local.js writeSettingsLocal is foundation's. In this branch on its own, turning encryption off on the same device would write saved passwords readable to browser storage (not to the server: syncedSettings strips them). Nothing creates saved passwords in wave 1, so the wave-1 merge should include foundation's guard.
- Design limit: a push sends the whole settings without pulling first. A device that pushes an older vault drops items and deletions from the server until a device that holds them pulls and sends them back. A device on a version from before this package does the same with every push. Test: 'an item added on B survives when A pushes an older vault' (test/ui/vault-safety.test.js).
- relock (passphrase changed on another device) merges nothing until this device is unlocked. If the page reloads before that, items added here since the last push are lost, as chats are today.
- keep with a different lock on the server replaces the server's lock and vault with this device's. That is how the verdicts already worked; no change made.

# sealed-sync: adversarial check — verdict fix

- **must** web/app/core/sync.js:191-194 (sendSettings) and :225-239 (push); test/ui/vault-safety.test.js:104-105 and :126-127: A push that does not follow a pull still sends this device's whole vault, even when that vault is out of date. The 'keep' merge (sync.js:96-100, 162-163) only runs when a pull happens while settings are waiting to go up. In the normal flow, a reply's saveSettings() calls SYNC.schedule() (sync.js:246), which pushes 1.5 s later with no pull at all. So a password that another device or tab saved since this device's last pull is dropped from the server, and a password deleted there is brought back. The design only repairs this when the device or tab that holds the change pulls again. When it does not (a background tab that is closed, a phone that is put away), the password is gone for good. plan.vault says 'a stale push neither loses an added item nor brings back a deleted one'. The package's own browser tests 1 and 2 instead wait for 'the older vault of A on the server' and rely on B to repair it.

Probe verify/probe/natural-push.test.js: B saves 'Added on B' and pushes. On A, only the cost of a reply is recorded (addSpend), with no explicit push. 3 s later the server's vault holds [] and A holds [].

Probe verify/probe/two-tabs.test.js: one browser, two tabs, encryption on. Tab 1 saves a password, and it reaches the server. A reply then ends in tab 2: the server holds [], and tab 2's vault write has also replaced the browser's sealed copy. Tab 1 is closed. After a reload and unlock, the password is in neither the browser nor the server.

For the person, from wave 4 on: a password they saved on another device or in another tab silently disappears. No later package touches core/sync.js, so nobody else will fix this.
  - fix: Before sendSettings PUTs settings that hold saved passwords (S.lock && hasPasswords(S) && setSig() !== meta.set), merge the server's current vault in first. Two ways:
- GET /sync?since=meta.since without moving meta.since. When the reply carries settings, run the same merge as keepSettings on them (write the local copy and emit 'settings-replaced' when this device gained something), then seal and PUT.
- Or let push() hand over to pull() in that case. Pull merges on 'keep' and ends with schedule(0); a flag set by pull lets that push through.

Then change tests 1 and 2 of test/ui/vault-safety.test.js: use A's scheduled push (no explicit push), and assert that the server never loses the item and never shows the deleted note again. Also add the two-tab case.
- **should** web/app/core/sync.js:80 and :88 (takeSettings drops S.passwords on lock-less settings), together with sync.js:191-194 and sync-merge.js:31 (a device without the lock pushes, or keeps, over the server's lock): A device that synced before encryption was turned on elsewhere pushes its lock-less settings over the server's lock as soon as it saves any setting before its next pull. A reply's cost counts as a setting. This is the known finding lock-dropped-by-stale-device. Until now it only turned encryption off. With this package, every device then reads the lock-less settings as 'encryption turned off on another device' and deletes all its saved passwords, and the server's vault is replaced too.

Probe verify/probe/stale-lockless.test.js: A turns encryption on and saves two passwords. B, in sync from before, changes its theme. The server loses both lock and vault. After A's next pull, A has no lock, 'passwords' is no longer in S, and listItems() returns []. B never asks for the passphrase.

This cannot happen in wave 1, because nothing saves passwords yet. From wave 4 on, one stale tab or laptop deletes every saved password on every device, silently and for good.
  - fix: Fix lock-dropped-by-stale-device (Sync correctness) before vault-page ships. Either:
- the API refuses a settings PUT that drops or changes the lock without saying so, or
- a device without a lock reads the server's lock before it PUTs, and relocks instead of pushing; and settingsVerdict does not return 'keep' while the server holds a different lock.

Track this as a blocker for wave 4.
- **nit** web/app/core/sync.js:96-100 (keepSettings); web/app/core/passwords.js:17 (stored): keepSettings does not check the lock again after `await open(...)`. If encryption is turned off (vault-lock's turnLockOff, after dropAllPasswords) or the app is locked while the server's vault is being opened, mergeSaved puts the server's saved passwords back into S, without a lock or while locked. takeSettings guards this case at sync.js:88; keepSettings does not. Foundation's guard and syncedSettings keep them out of storage and pushes. But listItems, secretsFor and secretIn still serve them from memory until a reload, because stored() never checks the lock.
  - fix: After the await, add `if (!S.lock || !app.vaultKey || !mergesOnKeep(theirs.lock, S.lock)) return false;`. Also make stored() return the empty store when !S.lock.
- **nit** test/unit/vault-safety.test.js:86-88 (codeOf): A '/' after a postfix ++ or -- is read as the start of a regular expression. Valid code such as `const half = done++ / total;` in a later module makes the test fail with 'a regular expression is not closed' (tried). The test fails closed, but it would block a later package (vault-formats.js, for example) over valid code.
  - fix: Treat `++` and `--` as ending a value for the division check (set last = 'value' after them), and add that sample to the test 'the search for the property passwords finds every form of it…'.

## Checks (checker)

I worked in the worktree gui/sealed-sync at 6ab4ed2 on gui-sealed-sync, from solid, without editing it. Scratch files are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sealed-sync/verify/. The probe scripts and their logs are in its probe/ folder: natural-push, two-tabs and stale-lockless, each as .test.js and .log.

Spec:
- All six parts are built.
- The notice text matches exactly.
- Settings without saved passwords stay byte for byte as before.
- The deviations have sound reasons: meta.set = '' on sendBack; canKeep also needs app.vaultKey, so passwords.js imports app.js; edit and delete times guard against clock skew; sendBack and gained compare contents; tidyPasswords; a SHA-256 cache in a WeakMap; the merge reads S.passwords after the await; putItem with an existing id is an edit, which vault-page needs.
- The 4-line b64 change in core/seal.js (outside the list, named in the report) is correct and fixes a real RangeError above about 124 KB.
- Builder's 'design limits' that I accept as consistent with how chats work today: a push from a page of an older version drops the server's passwords until a newer device sends them back; a relock followed by a reload loses items not yet pushed.
- The design limit 'push without pull' is real and causes permanent loss: see the must.

Nothing lost:
- inventory.js and compare.js against inventory-before.json: GONE 0, MOVED 0, NEW 0, page errors [].
- No UI or screens change, so no screenshots are needed.

Correctness:
- No readable copy holds a password in LS_SET, a push, a request body or the API data folder; the tests check all four and the code review agrees.
- Nothing logs S or sends it to a model. The chat export and import do not include settings.
- Foundation's worktree does carry the writeSettingsLocal guard (!S.lock drops passwords) that the report relies on.

Rules:
- Only the package's own files plus seal.js, which is named in the report.
- One preload line in index.html (line 764), no CSS, main.js untouched.
- No old test edited or deleted (0 deleted lines).
- Trial merges with gui-foundation and gui-parts (read-only merge-tree): no conflicts.

Runs:
- eslint web/app: 0 errors, 5 warnings, all in files outside this package and present before it.
- arch: 10/10 pass; KNOWN_UPWARD unchanged; the preload test passes.
- unit: 173/173. The four package unit files were rerun twice: 70/70 each time.
- api+runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.
- test/ui/vault-safety.test.js: 4/4, run alone under CPU load from another agent.
- Full browser set (--test-concurrency=3): 395 tests, 367 pass, 0 fail, 0 cancelled, 1 skipped, 27 todo. No timeouts and no flaky tests seen.
- core-events 'encryption turned on on another device' and the server-work lockOn tests pass unchanged.

Process: ux/build/sealed-sync/REPORT.md does not exist; the builder says the harness refused it. I read the report text from the builder's result instead.

# sealed-sync: fixes

# sealed-sync: sealed store, sync merge and the one accessor for saved passwords

Worktree `scratchpad/gui/sealed-sync`, branch `gui-sealed-sync` (from `solid`), commit `6ab4ed2`.

There is no UI: no screen changes and no screenshots.

`REPORT.md` was not saved: the harness refuses report files written by a subagent. This text is the report.

## What was built, per part of the spec

1. **core/secrets.js.** `passwords` is added to `secretsIn`, `emptySecrets`, `secretsFrom` and `withoutSecrets`.
   - In each it comes last, and only when the settings or the vault already have it (`...('passwords' in s ? … : {})`).
   - `emptySecrets` gives `{ items: [], gone: [] }`.
   - `secretsFrom` tidies `vault.passwords` with the new `tidyPasswords`: `items` and `gone` become arrays of objects that each have a non-empty string `id`.
   - Settings without passwords come out exactly as before. The old tests :47, :56, :62, :77 and :91, and their copies of the old code, are not edited and pass.

2. **core/settings.js.** `S.passwords` is lazy: it is not in the defaults. The lock line of `bringUpToDate`:
   - empties it when there is a lock;
   - deletes it when there is none.

3. **core/sync-merge.js.**
   - `syncedSettings` leaves `passwords` out when the settings have no lock. It works on its own copy, so its input is not changed.
   - `settingsToTake` never takes `passwords` from the readable settings.
   - New: `mergePasswords(mine, theirs, now)`. It is pure and still imports only `./secrets.js`.
     - Items: union by id. The newer `updatedAt` wins; a tie keeps mine.
     - A tombstone wins over a change made at or before its time. A later change wins, and the tombstone goes.
     - Tombstones older than 90 days are forgotten; one exactly 90 days old is kept.
     - This device's items come first.
     - It returns `{ passwords, sendBack, gained }`.
   - New helpers: `hasPasswords` and `mergesOnKeep`.

4. **core/sync.js.** The merge runs on every verdict except `relock`.
   - `takeSettings` (take and mix): when the server's vault opened, `S.passwords` becomes the merge of what this device holds and the vault (`Date.now()`), and it returns `sendBack`.
   - When the taken settings have no lock, `takeSettings` deletes `S.passwords` before `writeSettingsLocal`.
   - `pull` does not mark the settings as synced when there is `sendBack`, so the push that ends the pull sends the merge back.
   - On `keep`, `keepSettings` opens the server's vault when both sides have the same lock, and merges it before the push. When this device gained something, it calls `writeSettingsLocal()` and emits `'settings-replaced'`.

5. **core/wire.js.**
   - The sealed blob of `secretsIn(S)` is cached by a signature of its JSON, and sealed again only when that changes.
   - Above 2,000 items it emits one `'notice'`: 'You keep over 2,000 passwords. Syncing them takes longer; consider deleting old ones.'
   - Every emit is inside a function.

6. **core/passwords.js** (new, layer core). Its preload line is in `index.html`, right after `secrets.js`. It provides:
   - `canKeep`, `listItems`, `itemCount`.
   - `putItem` and `putItems`: a new id and `updatedAt`, one save, and copies back; `false` without encryption.
   - `dropItem`: removes the item, keeps a tombstone, saves.
   - `dropAllPasswords`: no tombstones, no save.
   - `secretsFor`.
   - `secretIn`: gives `'password'`, `'key'` or `null`, never a value.
   - `maskSecrets`: the value and its base64 forms become `[secret NAME]`.
   - `ALL_ENVS = '*'`.
   - Nothing calls it in wave 1.

### Review of the earlier agent's uncommitted work

**Kept after review:**
- `secrets.js`, `settings.js`, `sync-merge.js` and `passwords.js`.
- The `index.html` line.
- The new tests in `secrets.test.js` and `sync-merge.test.js`, and `test/unit/passwords.test.js`.
- The `seal.js` change.

**Corrected:**
- `sync.js` `takeSettings` merged a copy of this device's saved passwords taken before the server's vault was opened (`await`). It then put the secrets back whole, so an item put or deleted during that wait was undone. Now:
  - `mergeSaved` reads `S.passwords` at the moment of merging;
  - the other secrets are applied without `passwords` (`allButPasswords`).
- The merge on `keep` was missing. I added `keepSettings`.
- The `wire.js` cache had two problems:
  - it sealed the live secrets object after awaiting the digest, so a sealed copy could differ from its signature, and a later push could send an older vault;
  - it kept the CryptoKey in module state after locking.

  Now it seals the very text it signed, and keeps the cache in a `WeakMap` keyed by the key.
- I wrote both safety test files; they had not been started.

## Deviations and why

1. **`meta.set = ''` on `sendBack`, instead of leaving `meta.set` alone.**
   - The spec's form, `if (verdict !== 'mix' && !sendBack) meta.set = setSig()`, keeps the old signature.
   - When the merge equals what this device sent last, that old signature marks it as already sent. This is what happens when another device pushed the older vault it still had.
   - Then nothing goes up, and the stale vault stays on the server.
   - Mutation runs confirm that the unit sync test and browser tests 1 and 2 fail with the spec's form.
2. **`canKeep()` also needs the app to be unlocked.** `core/passwords.js` therefore also imports `core/app.js`. An item put while the app is locked would be lost on unlocking:
   - `lockNow` empties the secrets in memory;
   - no vault is written without a key.
3. **Times that resist clock skew.**
   - An edit gets `max(now, previous updatedAt + 1)`.
   - A deletion gets `max(now, the item's updatedAt)`.

   This way a device whose clock is behind does not lose its own edit or delete.
4. **`sendBack` and `gained` compare contents.** They compare the id and time of each item and each deletion, and ignore:
   - order;
   - ties;
   - deletions forgotten for their age.

   Comparing whole JSON would make two devices send their own version back and forth forever on a tie, or when their clocks forget a deletion at different moments. The test 'a deletion that one device has forgotten and another not yet does not go to and fro' covers this.
5. **`tidyPasswords` drops entries without a usable string id.** A vault from another device or an older version may hold anything.
6. **The `wire.js` cache:**
   - signs with SHA-256 rather than FNV, because a 32-bit collision would let a stale vault go up;
   - is kept per key in a `WeakMap`;
   - tells the 2,000-items notice once per page load.
7. **More tests than the spec lists.** They are named below.

## Every test changed

No existing test was changed or deleted: git shows 0 deleted lines in `secrets.test.js` and `sync-merge.test.js`. New tests:

- **test/unit/secrets.test.js**
  - 'saved passwords are a secret only where they are: the four functions add them last when the settings or the vault has them'
  - 'saved passwords are sealed: withoutSecrets and emptySecrets empty them'
- **test/unit/sync-merge.test.js** — from the spec:
  - 'passwords from two devices: union by id, the newer change wins, a tie keeps mine'
  - 'a deletion wins over an older change, a later change wins over a deletion, and deletions are forgotten after 90 days'
  - 'the merge says when the server's copy must be sent again and when this device gained something'
  - 'settings without a lock never carry passwords'

  Extra:
  - 'saved passwords: merged only where either side has some, and on 'keep' only with the same lock on both sides'
  - 'saved passwords: the merge changes nothing it is given, and leaves out what cannot be used'
  - 'saved passwords: devices that add, change and delete at once, with stale pushes in between, end alike and lose nothing' (400 random runs)
  - 'saved passwords: a deletion that one device has forgotten and another not yet does not go to and fro'
- **test/unit/passwords.test.js** (new file)
  - 'without encryption nothing is kept'
  - 'putItem, putItems and dropItem: ids, updatedAt and tombstones, one save each'
  - 'secretsFor gives an environment its own secrets and those for all'
  - 'secretIn finds a saved password or a key without returning it'
  - 'maskSecrets hides a value and its base64 form'
- **test/unit/vault-safety.test.js** (new file) — from the spec:
  - 'only core/secrets.js, core/settings.js, core/local.js, core/sync.js, core/sync-merge.js, core/wire.js and core/passwords.js name the property passwords'
    - A small lexer drops comments and blanks strings, templates and regular expressions.
    - It finds `.passwords`, `?.passwords`, `['passwords']`, `'passwords' in`, a `passwords:` key, and `{ passwords }` or destructuring.
    - A module it cannot read, or whose brackets do not pair, fails the test.
  - 'chat/* and sandbox/* never import features/vault*.js' — static, dynamic and re-exported imports.
  - 'fake passwords never reach withoutSecrets(S) or a readable push' — checks `withoutSecrets(S)`, the readable part of `wireSettings()`, the whole push, all of browser storage, and the case without a lock.

  Extra:
  - 'the search for the property passwords finds every form of it, and not the word in texts, comments or other names'
  - 'settings read from this browser never bring saved passwords in readable: without a lock they go, with one they are emptied'
  - 'the sealed secrets are sealed again only when they change, and a notice tells once of over 2,000 saved passwords' — counts seals, seals more than 300 KB (which also guards the `seal.js` fix), and checks the per-key cache.
  - 'sync with a pretend server: saved passwords are merged on mix, take and keep, sent back when the server lacks some, left alone on relock, and dropped when encryption goes off'
    - It runs `core/sync.js` in Node against a fake API.
    - Steps: mix; take, with an addition, a deletion and a 91-day-old tombstone; take after a stale push; keep with gain; keep without gain; relock, then unlock; encryption off.
    - Every request body is checked for the made-up values.
- **test/ui/vault-safety.test.js** (new file)
  - Setup: two background tabs on the pretend server. Encryption goes on through the `lockOn` steps of `server-work.test.js` on A, and B is unlocked. Items are added through `import('/app/core/passwords.js')`.
  - Tests from the spec:
    - 'an item added on B survives when A pushes an older vault: it stays on B and on the server, and reaches A'. A calls `addSpend` and pushes before it pulls. The test opens the server's vault in Node to prove the stale push really dropped the item, and that it came back.
    - 'an item deleted on B stays deleted when A pushes an older vault'
    - 'settings taken from a device that turned encryption off leave no password readable'. Lock-less settings are written through the API. On B and A it checks storage and memory. It also checks every request body B sent, and the API's data folder.
  - Extra: 'the pages logged no errors'.

**Mutation checks.** These used throwaway scripts in `ux/build/sealed-sync/mut/`. Each restored the files, and the tree was clean afterwards.
- The unit suites caught all 12 mutations tried:
  - the spec's `meta.set` rule;
  - no merge on keep;
  - passwords kept on lock-off;
  - take replacing instead of merging;
  - `secretsToUse` setting passwords;
  - `syncedSettings` keeping them;
  - `settingsToTake` taking readable ones;
  - no cache;
  - a notice every time;
  - the old `b64`;
  - load keeping them without a lock;
  - `emptySecrets` not emptying.
- The browser test caught all 3 sync mutations tried on it.

## Files outside the package list

- **web/app/core/seal.js** — `b64` now converts in pieces of 32,768 bytes.
  - Before, `String.fromCharCode(...bytes)` threw a RangeError above 124,472 bytes. This was measured in Chromium with `ux/build/sealed-sync/spread-limit.js`; Node behaves the same.
  - As a result, a vault of about 500–650 saved passwords, or a large chat under encryption, could never be pushed.
  - The change is 4 lines; `unb64` is unchanged, just on its own line.
  - Guarded by the 2,000-passwords unit test, which fails with the old code.
- `core/local.js` and `core/save.js` were not touched.

## compare.js output

```
GONE: in no screen any more (0)

MOVED or also elsewhere (0)

NEW (0)
```

## Checks

| Suite | Result |
|---|---|
| eslint | `✖ 5 problems (0 errors, 5 warnings)` — the same warnings as before |
| arch | `# tests 10 # pass 10 # fail 0` |
| unit | `# tests 173 # pass 173 # fail 0 # cancelled 0 # skipped 0 # todo 0` |
| api+runner | `# tests 496 # pass 491 # fail 0 # cancelled 0 # skipped 3 # todo 2` |
| ui, whole set, `--test-concurrency=3` | `# tests 395 # pass 367 # fail 0 # cancelled 0 # skipped 1 # todo 27`, exit 0 |
| check-all.sh: install | 70 pass, 0 fail |
| check-all.sh: runner including `runner/test/unit` | 332 pass, 0 fail |

In the browser set, `core-events.test.js` 'encryption turned on on another device…' and all four `server-work.test.js` tests (including the two that use `lockOn`) pass unchanged.

## Flaky tests

None. Nothing timed out.

## Not finished, and known limits

- **Turning encryption off on the same device.** `ui/lock.js` `turnLockOff` (vault-lock's file, wave 4) does not call `dropAllPasswords()` yet. The last guard in `core/local.js` `writeSettingsLocal` is foundation's. On this branch alone, turning encryption off on the same device would write saved passwords readable to browser storage, but not to the server, because `syncedSettings` strips them. Nothing creates saved passwords in wave 1, so the wave-1 merge should include foundation's guard.
- **A push is whole and does not pull first.** A device that pushes an older vault drops items from the server until a device that holds them pulls and sends them back. Older-version devices do the same with every push.
- **`relock` merges nothing until this device is unlocked.** If the page reloads before that, items added here since the last push are lost, as chats are today.
- **`keep` with a different lock on the server** replaces the server's lock and vault with this device's. That is how the verdicts already worked.
- **The property-name search** misses a destructuring default `{ passwords = x }`.

## Fix round

The builder's report above is kept as it was. One line of it no longer holds: this `REPORT.md` is now saved.

The fix round is commit `1cb7f37` on branch `gui-sealed-sync`, on top of the builder's `6ab4ed2`. Its message: 'Saved passwords: a push takes in what changed elsewhere first, and the account's lock wins'.

The checker raised four issues. I confirmed each one before fixing it:

- Issues 1 and 2: the checker's three probes in `ux/build/sealed-sync/verify/probe/` reproduced them on the builder's commit.
  - `natural-push`: the server held `[]` after the reply on A.
  - `two-tabs`: the server held `[]` after the reply in the second tab, and still after the reload.
  - `stale-lockless`: the lock and the vault were dropped, A lost both items, and B was not asked for the passphrase.
- Issue 3: confirmed by reading the code.
- Issue 4: the lexer threw on `done++ / total` and on `i-- / 2`.

All four are fixed. None was rejected.

### 1 (must): a push that did not follow a pull sent an older vault. Fixed.

**The fix, in `core/sync.js`:**
- The work of a pull is now its own function, `takeNews()`.
- `push()` calls `takeNews()` first whenever the settings wait to go up. The settings go up whole, so before they do:
  - the server's vault is merged into them (`keep`);
  - or a lock that moved is taken instead (see issue 2).
- The push that ends a successful pull skips this, because that pull has just taken the news in.
  - `schedule(0, true)` gives `merged` to that one timer only.
  - A module-wide flag would have stayed set when `schedule` was refused while the app was locked. A later push would then have skipped the merge.
- A failed pull does not mark its push as merged.
- Projects and chats are sent as before. A push whose settings did not change makes no extra request.

**Why not a GET that leaves `since` alone:** `/sync` returns changed chats whole, so they would be downloaded twice.

**The checker's probes after the fix:**
- `natural-push`: the server keeps "Added on B" through A's reply, and A holds it.
- `two-tabs`: the item stays on the server through the reply in the other tab, the closing of the first tab, and the reload. The tab that was reloaded holds it.

### 2 (should): a device that missed encryption being turned on pushed over the account's lock. Fixed in the page.

**What sync now remembers:** the lock of the server's settings as this device last saw it (`meta.lockSeen`, its salt, or `''` for none). It is updated:
- by every pull that brings the settings;
- by every settings push;
- by a relock.

**How the verdict uses it:** a lock on the server that is not that one means another device turned encryption on or off, or changed the passphrase. `settingsVerdict(serverLock, localLock, dirty, first, moved)` then treats the change made here as on a first sync, never as `keep`:
- `relock` when the server has a lock: the passphrase is asked, and nothing is sent;
- `mix` when encryption was turned off elsewhere: it stays off, and the keys only this device has are kept.

**A lock changed on this device still goes up.** In that case the server's lock is the one this device last saw, so the verdict stays `keep`.

**With fix 1, a device that is behind takes the news in before it pushes.** So it relocks instead of sending its settings.

**A page from before this version kept no `lockSeen`.** The lock this device holds stands in for it:
- a device without a lock that missed encryption being turned on relocks;
- a device with the account's lock keeps its change, as before.

**Not done: the API refusing such a request.** The API is outside this package. Pages of older versions that are still open push over the lock until they are reloaded. This stays a blocker to clear before wave 4 (the vault pages), under task "Sync correctness" (front end and API).

**The probe after the fix:** the server keeps the lock and the vault, A keeps both items, and B asks for the passphrase.

### 3 (nit): the lock after `await open(...)`. Fixed.

- `keepSettings` checks the lock and the key again once the server's vault is open. It merges nothing when encryption was turned off, or the app locked, meanwhile.
- For the same reason, `takeSettings` merges only while the app is unlocked (`opened && app.vaultKey`). Its `if (!S.lock) delete S.passwords` already covered encryption being turned off.
- `core/passwords.js`: `stored()` serves nothing unless `canKeep()` holds, meaning there is a lock and the app is unlocked. Whatever `S` may still hold is then:
  - not listed or counted;
  - not given as a sandbox secret or found by `secretIn`;
  - not changed.
- `dropAllPasswords()` counts `S.passwords` itself. `turnLockOff` may call it after the lock is gone, and it should still say how many went.

### 4 (nit): `++` and `--` in the property search. Fixed.

- The lexer in `test/unit/vault-safety.test.js` treats `x++` and `x--` as the end of a value, so a `/` after them divides.
- The samples are in the existing test.

### Tests changed in this round

**test/unit/sync-merge.test.js**
- 'settings from the server: changed here since the last sync, they stay and go up'
  - The messages of two assertions changed. Their expectation (`'keep'`) did not.
    - 'even when another device set a new passphrase meanwhile' became 'a passphrase changed here, which has not gone up yet'.
    - 'even when another device turned encryption on meanwhile' became 'encryption turned off here, which has not gone up yet'.
  - One assertion was added: 'encryption turned on here, which has not gone up yet'.
  - Why: with `moved`, a lock that differs from this device's gives `keep` only when the change was made here. When another device made it, the result is the new test's.
- New: 'settings from the server: a lock that moved since this device last saw it wins over what was changed here'
  - It covers relock, mix and take.
  - With `moved`, every combination of locks, dirty and first gives the verdict of a first sync.

**test/unit/vault-safety.test.js**
- The lexer change from issue 4. Four samples are added to 'the search for the property passwords finds every form of it, and not the word in texts, comments or other names':
  - found: `done-- / total; S.passwords;` and `let n = ++i; const r = /x/.test(t) && S.passwords;`
  - not found: `done++ / total;` and `(k++) / 2 + 'S.passwords'.length;`
- The harness now also imports `emptySecrets`.
- New tests:
  - 'a push that does not follow a pull merges what the server has first: what another device added or deleted is never dropped or brought back'
    - A scheduled push after another device added B1 and deleted A2.
    - Exactly one push goes up, and it carries B1, the deletion and the spend.
    - The server, this device and this browser's vault end alike, and the page is told.
  - 'the server's vault being opened while encryption is turned off or the app locked here: no saved password comes back, whether the settings here changed (keep) or not (take)'
    - Four runs: keep or take, each with encryption turned off or the app locked meanwhile.
    - "Meanwhile" means the moment right after the vault is decrypted, set by a wrapper around `crypto.subtle.decrypt`.
  - 'the account's lock wins over settings changed here: a device that missed encryption being turned on, changed or off follows it, and a lock changed here still goes up'
    - Six steps: turned on elsewhere; unlocked; passphrase changed here; turned off elsewhere; turned on here; turned off here.
  - 'a page from before kept no note of the server's lock: the lock this device has stands in for it, so a stale change does not drop the account's lock'
    - Two runs, with the notes of the page before this version: one without a lock, one with the account's lock.

**test/unit/passwords.test.js**
- New: 'what memory still holds without a lock or while locked is never served, and dropAllPasswords counts it all the same'

**test/ui/vault-safety.test.js**
- Test 1 was 'an item added on B survives when A pushes an older vault: it stays on B and on the server, and reaches A'. It is now 'an item added on B survives when A sends its settings before it pulled: it stays on B and on the server, and reaches A'.
  - A no longer pushes by hand: the push that A's reply schedules goes by itself.
  - From the reply until A's settings are on the server (the reply count in `spend` tells), every look at the server's vault must still show the item.
  - Then A must hold it, and the spend must be on the server and on B.
- Test 2 was 'an item deleted on B stays deleted when A pushes an older vault'. It is now 'an item deleted on B stays deleted when A sends its settings before it pulled'.
  - The same way: every look must show no deleted note and one deletion, and A must hold the deletion.
- New: 'two tabs of one browser: an item saved in one survives a reply that ends in the other, the closing of the first and a reload'
  - It uses a second tab of B, which is unlocked.
  - Its requests are checked for made-up values like B's, and its errors are checked too.
- New: 'a device that missed encryption being turned on takes the lock instead of sending its settings over it, and asks for the passphrase'
  - Device C is opened and brought in step before encryption goes on. After that it changes its theme.
  - The server keeps the lock, the vault and the account's theme.
  - C asks for the passphrase, and once unlocked holds the saved passwords.
- 'the pages logged no errors' now also checks C and the second tab.
- The setup now opens C. The new helpers are `vaultIn`, `reply`, `replies`, `sentWith` and `unlock`.

### Mutation checks

Files were restored after each one; the copies are in `ux/build/sealed-sync/fix-mut/`.

**Mutations and the tests that caught them:**
- `keepSettings` without the second check: the new 'vault being opened' test fails (keep, turned off meanwhile: `has: true, items: 2`). Before that test was rewritten, the locked half also failed (`items: 1` against `0`).
- `takeSettings` merging while locked: it fails as well (take, locked meanwhile: `items: 2`).
- `stored()` without `canKeep()`: the new passwords test fails, because all of them are served while locked.
- `dropAllPasswords` counting through `stored()`: the new passwords test fails (`0` against `2`).

**The builder's `sync.js` and `sync-merge.js` with the new tests:**
- The three new sync unit tests fail.
- Browser tests 1 to 4 fail:
  - 'the server never lost the item';
  - 'the server never showed the deleted note again';
  - 'the first tab took it in before it sent its settings';
  - 'waited 30 s for the passphrase asked on C'.

### Files outside the package list

None in this round: every file touched is in the package's list. The builder's change to `web/app/core/seal.js` stays as reported above.

### compare.js output

```
GONE: in no screen any more (0)

MOVED or also elsewhere (0)

NEW (0)
```

### Checks (fix round)

| Suite | Result |
|---|---|
| eslint | `✖ 5 problems (0 errors, 5 warnings)`, the same warnings as before, none in a file of this package |
| arch | `# tests 10 # pass 10 # fail 0 # skipped 0 # todo 0` |
| unit | `# tests 179 # pass 179 # fail 0 # cancelled 0 # skipped 0 # todo 0` |
| api+runner | `# tests 496 # pass 491 # fail 0 # cancelled 0 # skipped 3 # todo 2` |
| ui, whole set, `--test-concurrency=3` | `# tests 397 # pass 369 # fail 0 # cancelled 0 # skipped 1 # todo 27`, exit 0 |

The whole browser set ran twice, with the same result both times (about 110 s each): once after the fixes, and once more at the end, after the last edits (line wraps in three test files). The builder's 395 browser tests are now 397: the two new ones are 394 and 395. The encryption tests of the other files pass unchanged in both runs, among them 'encryption turned on on another device: this one asks for the passphrase, and shows the chats again once unlocked', 'with encryption on, the tasks are still listed, to be paused or deleted, with a note that what they do is readable on the server' and 'a chat that an older server wrote readable while encryption was on is sent again sealed, also when this device took it in before'. eslint, arch, unit and api+runner were run again at the end too, with the same results. Logs: `ux/build/sealed-sync/fix-ui.log` and `ux/build/sealed-sync/fix-ui-final.log`.

### Flaky tests

None. Nothing timed out in either run of the whole browser set, and no test needed a second run.

### Not finished, and known limits

1. **Pages of an older version** still push without pulling first, and without `lockSeen`, until they are reloaded. They can still:
   - send an older vault (the next device that holds the items sends them back, as before);
   - drop the account's lock.

   A guard in the API would cover them: refuse a settings request based on an older revision, or one that drops or changes the lock. That is outside this package. It is a blocker for wave 4, under task "Sync correctness".
2. **Between a pull and the push that follows it**, another device can still send its settings. That window lasts milliseconds; only the API guard above closes it.
3. **A passphrase changed on this device** replaces the server's lock and vault. Items another device added since this device's last pull are not merged, because the old key is gone by then.

   vault-lock (wave 4) should take the news in, with `SYNC.pull()`, before it changes the passphrase or turns encryption on. A device that had changed the passphrase elsewhere still wins (relock).
4. **A device that missed a lock change elsewhere loses the setting it changed meanwhile.** The account's lock wins: its theme, or what it spent, gives way. The spend is also counted on the server (`/api/spend`).
5. **Two tabs share one browser storage.** For the 1.5 seconds between a change in one tab and its push, that tab's copy in this browser lacks an item saved in the other tab. The push merges it back, and the server has had it all along.
6. **Locked while a pull is opening the server's copies (existing before this package).** The pull counts the news as taken.
   - Saved passwords it could not merge are not fetched again after unlocking. With `keep`, the next push sends this device's vault without them, until the device that holds them syncs again.
   - Chats and projects it could not open are not fetched again either.
   - The window is the few milliseconds of one decryption.
   - A fix: `takeNews` does not move `since` when the app was locked during it.
7. **`takeSettings` puts the server's other secrets (the keys) back** when the app was locked while the vault was being opened. This was there before this package; saved passwords are guarded.
8. **The builder's list above:**
   - 'A push is whole and does not pull first' and '`keep` with a different lock on the server' are fixed by 1 and 2, except for pages of an older version (item 1).
   - Still open: `turnLockOff` does not yet call `dropAllPasswords()` (vault-lock, wave 4); `relock` merges nothing until the device is unlocked; the property search misses `{ passwords = x }`.


## Checks (fixer)

- eslint: ✖ 5 problems (0 errors, 5 warnings), the same warnings as before, none in a package file.
- arch: # tests 10 # pass 10 # fail 0.
- unit: # tests 179 # pass 179 # fail 0 # cancelled 0 # skipped 0 # todo 0.
- api+runner: # tests 496 # pass 491 # fail 0 # cancelled 0 # skipped 3 # todo 2.
- ui, whole set, --test-concurrency=3: # tests 397 # pass 369 # fail 0 # cancelled 0 # skipped 1 # todo 27, exit 0. It ran twice with the same result, the second time at the end after the last edits.
- compare.js: GONE 0, MOVED 0, NEW 0.
- Flaky tests: none. Nothing timed out.

Rejected: []
