# vault-move

## Build

Committed: true; commits: f15abaf Passwords & keys: import from and export to other password managers

### Summary

vault-move is built and committed on gui-vault-move (f15abaf, from base-3). The vault page has a new section, 'Move to and from other password managers', with Import… (#vaultImport) and Export… (#vaultExport). They are drawn by vaultMoveSettings into setVaultMove. features/vault-formats.js is pure and holds: a parser for every format of the vault design, the two refusals (and more), recognition of AI keys by pattern and host, and exporters for Bitwarden .json/.csv and browser .csv. features/vault-import.js holds the import dialog (encryption first, preview, 'Already here'/'Changed' badges, 'Use as <service> key' through Models & keys, one putItems save, two toasts) and the export dialog (passphrase, red confirm, Blob download). The fixtures are 21 made-up files, with 14 unit tests and 5 browser tests. All checks pass: lint 0 errors, arch 10/10, unit 247/247, api+runner 499 pass and 0 fail, browser set 732 tests with 711 pass and 0 fail. compare.js shows GONE 0. One test, menus.test.js (topbar-canvas's file), is marked todo, with its merge lines tested in a scratch copy.

### Checks

```

lint: 0 errors, 5 warnings. All 5 are outside the package (chat/versions.js x2, core/providers.js, features/visuals.js, features/voice.js), the same as on base-3.
arch: 10 tests, 10 pass, 0 fail.
unit: 247 tests, 247 pass, 0 fail. That is base-3's 233 plus the 14 new tests in vault-formats.test.js. test/unit/vault-safety.test.js passes 15/15, and it is unchanged against base-3, allow-list included.
api + runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo (same as base-3).
browser set (whole, --test-concurrency=2): 732 tests, 711 pass, 0 fail, 1 skipped, 20 todo. base-3 had 727 / 707 / 0 / 1 / 19. The difference is the 5 new vault-move tests and 1 new todo (menus 'Settings: the pages in their groups and what stands on each').
After the last two edits (the door check and a wait in vault-move.test.js; a CSS line):
- vault-move.test.js + vault.test.js: 15/15 pass.
- vault-move.test.js alone: 5/5 pass, twice.
Merge lines for menus.test.js, in the scratch copy test/ui/zz-menus-merge.test.js (removed afterwards): 1 test, 1 pass.
inventory/compare (with merge-2b renames): GONE 0, MOVED 54, NEW 60. base-3 had GONE 0, MOVED 54, NEW 57.

```

### Deviations

- More refusals than the two in the spec. The picker accepts .kdb, .pgp, .dash, .1pif, .html, .txt and .db besides .csv/.json/.zip/.1pux/.xml/.kdbx, so that a file picked by mistake reaches its message instead of being greyed out. Refused with what to do instead, taken from ux/vault-formats-reference.md: KeePass 1 .kdb, a SQLite database, Proton's PGP export, Dashlane .dash, 1Password vault files, LastPass's encrypted and form-fill exports, KeePassXC's HTML page, damaged or unknown files, and files over 20 MB. Opening any encrypted file stays out of scope.
- Formats beyond the named ones are read too: 1Password 7 CSV and .1pif, Chrome's older CSV header, and a LastPass export saved as a web page. A file that is not UTF-8 is read as Windows text and a remark says so.
- Several files can be chosen at once (Dashlane's phone apps give several CSV files); their readings are joined.
- Another CSV shows a select per field Sleutel keeps (Name, Website, Username, Password, Note, One-time code), guessed from the header; the other columns go into the note.
- 'Already here' and 'Changed' rows start unchecked. A checked one replaces the saved item in place: same id, and only the values that differ (password, one-time code, note; for a secret its value and note), with the name kept. So nothing is doubled, and a browser file without one-time codes does not clear a saved code. A 'Changed' row says what differs ('other password and note'), and a remark says to check those rows to replace the saved ones. The spec named only the badges.
- 'Use as <service> key' is offered only for Sleutel's built-in services (Anthropic, OpenAI, DeepSeek, Gemini, OpenRouter). It starts unchecked, except for a key that Sleutel's own export marked when that service has no key yet. Only one key per service can be checked. A key Sleutel already uses shows a line instead of a checkbox. A different key asks 'Replace the <Name> key?' first. An admin key is shown as not usable for chatting. Keys of other services are recognised in vault-formats.js but are not offered. An import of only keys is allowed (the button then says 'Import').
- Toast timing: the reminder 'Delete the export file now: it is not encrypted.' comes 3.4 s after 'Imported …', because a toast replaces the one before it. When keys are used it comes 4.6 s after their checks end (capped at 15 s), so the service's own 'added' toast is not hidden. With only one kind imported the first toast says 'Imported n passwords.' or 'Imported n notes.'.
- The export dialog is size m; the spec gave a size only for the import. Without encryption both Import and Export first show a size-l step whose button opens the Encryption row's passphrase form. After that, Import goes on to its dialog; Export does not, because there is nothing to export yet.
- 'Include the keys Sleutel uses' exports the keys of the AI services in Settings. Each becomes a login named '<Service> API key' with a 'sleutel:key' field. The local model's key and connector tokens are left out. Sandbox secrets become logins with 'sleutel:kind'/'sleutel:env' fields, and Sleutel's own import makes both back into keys and secrets.
- The browser .csv uses Apple's header (Title,URL,Username,Password,Notes,OTPAuth) and holds only logins with a password and a web address. It keeps within Chrome's limits:
- a row over 1000 bytes is left out;
- notes are cut to 1000 bytes;
- more than 3000 rows or 1,024,000 bytes go into more files, named -1, -2.
The file name has no '-browser'. The two checkboxes are hidden for this format, and the dialog's note says what is left out.
- Export says 'There is nothing to export.' before asking for the passphrase. The passphrase is read as typed (not trimmed). After the red confirm, the items are read again, and nothing is written if Sleutel was locked meanwhile.

### Tests changed

- test/ui/vault.test.js 'without encryption the page asks for it and keeps no password': the expected 'On this page' list now ends with 'Move to and from other password managers', because the new section is drawn. It still checks the same list.
- test/ui/vault.test.js 'with encryption on: add a password, copy it (toast), show it for 20 s, edit, delete after a question': the + Add menu now expects a third line, 'Import from a password manager…' (plan: the add list of itemsSection()).
- test/ui/settings-doors.test.js 'a door whose target is absent falls back to its section, then to the top of its page': the absent target is now openSettingsAt('secret-EXAMPLE_TOKEN') instead of openSettingsAt('vaultImport'), because #vaultImport is now drawn. The sandbox secrets section is still undrawn, so the fallback to the top of the page is checked the same way. Comment updated.
- test/ui/menus.test.js 'Settings: the pages in their groups and what stands on each' (topbar-canvas's file): marked { todo: ... } on this branch, because the Passwords & keys page now shows '## Move to and from other password managers: #setVaultMove'. Only the declaration changed; the new expected line is under Lines for the merge and was tested in a scratch copy (1 pass).
- New: test/unit/vault-formats.test.js (the 14 named tests) and test/ui/vault-move.test.js (the 3 named tests, plus 'a key of an AI service in the file is used only when checked, after the check a typed key gets' and 'the page logged no errors').

### Files outside the package

- web/app/features/vault.js (vault-page, wave 2b; no wave-3 owner): imports openImport and appends 'Import from a password manager…' to the add list of itemsSection(), as the task asks. The header comment changed with it.
- test/ui/vault.test.js (wave 2b; no wave-3 owner): two expectations (see changed tests).
- test/ui/settings-doors.test.js (no wave-3 owner): one door target (see changed tests).
- test/ui/menus.test.js (topbar-canvas, wave 3): only the todo option on one test; the change itself is under Lines for the merge.

### Gone

- none

### Flaky

- test/ui/vault-move.test.js 'items already here are marked and not doubled' (my new test) failed once when run alone after the full set. Its last check read the closed import dialog before the browser's close event had emptied it; the editor itself notes that this event comes a moment after the dialog closes. Fixed: the test now waits for the file field and the preview to be empty (5 s at most). The failure had not come back in 13 earlier passing runs (5 of the first two tests, 8 of the whole file, load up to 15); after the fix the file passed 2/2 alone and 15/15 together with vault.test.js. It also passed in the full set.
- The full browser set had no failures. agents-live 'agents of one round show as answering at the same time, then answered, under a round heading', named in the baselines, passed this time.

### Unfinished

- test/ui/menus.test.js 'Settings: the pages in their groups and what stands on each' stays todo on this branch. menus.test.js is topbar-canvas's file, so the change goes in at the merge (see Lines for the merge in the report).
- 1Password .1pux 'API Credential' items (category 112) are skipped like the other kinds Sleutel does not keep, and their fields are not scanned for an AI key. The vault reference suggests this scan but marks the field ids as not verified.

### Builder report

# vault-move: report

Branch `gui-vault-move`, from `base-3` (6a2a965). One commit: **f15abaf** "Passwords & keys: import from and export to other password managers". 30 files changed against base-3, 2395 lines added and 21 removed. Diffs were made against base-3 only.

## What I built, part by part

### features/vault-formats.js
Pure: it has no page access, and JSZip and DOMParser are handed in. Its 1–3 line comment and its modulepreload line in index.html are both there.

- **The reader.** `readExport(bytes, { JSZip, DOMParser, as, mapping })` gives `{ source, format, items, skipped, said }` or `{ refused }`.
  - `items` are logins, notes and sandbox secrets: `{ kind, name, url, user, pass, note, totp, env }`.
  - `skipped` is a list of `[{ name, reason }]`.
  - `said` holds remarks: passkeys, attachments, values left encrypted, the Windows encoding, and "deleted items unknown".
  - `together()` joins several files.
- **One reader per format of the vault design:**
  - Bitwarden .json and .csv;
  - 1Password .1pux (through JSZip) and CSV;
  - KeePassXC CSV;
  - KeePass 2 CSV and XML (through DOMParser);
  - Chrome/Edge CSV;
  - Firefox CSV;
  - Safari/Apple Passwords CSV and .zip;
  - LastPass CSV;
  - Proton Pass CSV and .zip;
  - Dashlane CSV and .zip;
  - another CSV with a column mapping (`guessMapping`, `MAPPED`).
  - Recycle Bin and trash entries count as deleted. Custom fields go into the note, and one-time codes are kept.
- **Refusals,** word for word:
  - an encrypted Bitwarden export: 'This is an encrypted export. Export again as unencrypted .json or .csv, then delete that file after importing.'
  - a .kdbx file: 'This is a KeePass database file. In KeePass or KeePassXC, export it as CSV or XML first.'
  - There are more refusals; see the deviations.
- **AI keys** (`keyIn`, `keysIn`):
  - recognised by their shape (sk-ant-api03 / admin, sk-proj- / svcacct / admin, sk-or-v1, AIza, gsk_, xai-, hf_, pplx-, fw_, …);
  - and by the host of the item's website or a variable name in its note (OPENAI_API_KEY= …);
  - admin keys are marked, and "maybe" is used where only the shape points to a service.
- **Exporters:** `toBitwardenJson`, `toBitwardenCsv`, `toBrowserCsv` (gives `{ files, left, cut }`), and `exportName` (sleutel-passwords-YYYY-MM-DD.json/.csv).

### features/vault-import.js
- **The section.** `vaultMoveSettings = { box: 'setVaultMove', holds: ['vaultImport', 'vaultExport'], fill }` fills two rows:
  - 'Import' | 'From Bitwarden, 1Password, KeePass or KeePassXC, your browser, LastPass, Proton Pass, Dashlane or Apple Passwords.' | 'Import…' #vaultImport
  - 'Export' | 'A file other password managers can import.' | 'Export…' #vaultExport
- **openImport()** opens 'Import passwords' in the editor, size 'l'.
  - **Encryption first** when it is off. The dialog's button presses the Encryption row's own `#lockRow[data-lock="off"] button.btn-primary` (vault-lock keeps both). Once data-lock turns 'on', the import goes on.
  - **The file field:** up to 20 MB, read with FileReader, several files allowed. Then 'From', then the fold 'How to export from …', which follows 'From'.
  - **The preview:**
    - the summary, e.g. '6 logins and 2 notes. Skipped 1 card and 1 identity: Sleutel keeps logins, notes and keys.';
    - the remarks;
    - an 'All items' checkbox, which can show a mixed state;
    - a list with a checkbox per item and the badges 'Already here' and 'Changed', compared with `listItems()`;
    - 'Use as <service> key' for recognised keys.
  - **The save:** 'Import n items' saves through `putItems` of core/passwords.js, in one save. Then the toasts 'Imported n passwords and notes.' and 'Delete the export file now: it is not encrypted.'
  - **Keys** are written into their field in Models & keys and checked with `checkKey` (ui/settings.js). That is the same path and the same checks as a typed key: kept when it works, otherwise 'Save anyway'.
  - **Closed,** the dialog keeps nothing of the file.
- **openExport()** opens 'Export passwords', reading the items through `listItems()`.
  - The format choices: Bitwarden (.json), Bitwarden (.csv), Browser (.csv).
  - 'Include the keys Sleutel uses' and 'Include sandbox secrets', both off, with a live line 'It holds …'.
  - The passphrase, read as typed, with the help line 'Type your passphrase to export.'; a wrong one is refused under the field.
  - The red confirm 'Save an unencrypted file?' with 'Save file', through look's `confirmDialog(…, { danger: true })`.
  - A Blob and download link (files/save.js `saveFile`), and the toast 'Passwords exported. Delete the file after importing it.'
- **Rules kept:**
  - Neither module names S.passwords.
  - Nothing leaves the browser: test 1 checks that no request carries any of the file's contents.
  - JSZip comes with index.html at startup. When `window.JSZip` is missing as a zip is opened, it is loaded through files/libs.js `loadScript` from the pinned `https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js`.
- **'Export first' door:** `openSettingsAt('vaultExport')` opens Passwords & keys with the focus on Export…, which vault-lock's 'Export first' needs. The export test now checks this.

### Shared files
- **index.html:** CSS only, under `/* ==== vault-move ==== */`: `#vmPreview`, `.vm-*` and `#ed-file`. After looking at the phone screenshots, the line under an item wraps instead of being cut, so 'other password' stays visible on a phone. The modulepreload lines were already there.
- **main.js:** not touched.

### Fixtures and tests
- **test/unit/fixtures/vault/:** 21 small made-up files I wrote myself, generated by scratch ux/build/vault-move/make-fixtures.py.
  - Contents: example.com/org/net, alice and bob, 'fake-…' passwords, and the public test TOTP secret.
  - No file from ux/vault-research was copied, and no key-shaped value is in any file: keys are built in test code.
- **test/unit/vault-formats.test.js:** the 14 named tests. Node gets small JSZip and DOMParser stand-ins.
- **test/ui/vault-move.test.js:** the 3 named tests, plus 'a key of an AI service in the file is used only when checked, after the check a typed key gets' and 'the page logged no errors'. Only pretend keys and the stack's pretend services are used.

## Deviations
The full list is in the `deviations` field. In short:
- more refusals and file types than the two named;
- extra readers and a Windows-1252 fallback;
- several files at once;
- the column-mapping selects for another CSV;
- 'Already here' and 'Changed' start unchecked and, when checked, replace the saved item in place with only the differing values;
- 'Use as' only for the five built-in services, with a replace question;
- the timing of the reminder toast;
- an export dialog of size m;
- the keys exported are those of the AI services only;
- the browser CSV follows Chrome's limits and its name has no '-browser';
- 'nothing to export' comes before the passphrase, and the items are read again after the confirm.

## Changed tests
| File | Test | Change and why |
|---|---|---|
| test/ui/vault.test.js | 'without encryption the page asks for it and keeps no password' | The 'On this page' list ends with 'Move to and from other password managers', because the new section is drawn. |
| test/ui/vault.test.js | 'with encryption on: add a password, copy it (toast), show it for 20 s, edit, delete after a question' | The + Add menu has a third line, 'Import from a password manager…'. |
| test/ui/settings-doors.test.js | 'a door whose target is absent falls back to its section, then to the top of its page' | The absent target is now `secret-EXAMPLE_TOKEN` instead of `vaultImport`, which is now drawn. If a later package draws the sandbox secrets, this test needs another target that is not drawn. |
| test/ui/menus.test.js | 'Settings: the pages in their groups and what stands on each' | Marked todo with its reason (topbar-canvas's file). See Lines for the merge. |

## Files outside my package
- **web/app/features/vault.js** (wave 2b, no wave-3 owner): import of `openImport`, the add-list line, and the header comment.
- **test/ui/vault.test.js** and **test/ui/settings-doors.test.js** (no wave-3 owner): the expectations listed above.
- **test/ui/menus.test.js** (topbar-canvas): the todo option only.

## Lines for the merge
1. **test/ui/menus.test.js** (topbar-canvas), test 'Settings: the pages in their groups and what stands on each':
   - Drop the todo option. The two declaration lines on this branch
     ```
     test('Settings: the pages in their groups and what stands on each',
       { todo: 'vault-move: Passwords & keys has the section Move to and from other password managers (#setVaultMove); see Lines for the merge' }, async () => {
     ```
     become again
     ```
     test('Settings: the pages in their groups and what stands on each', async () => {
     ```
   - In its expected list, the Passwords & keys line becomes:
     ```
         ['Data & privacy › {lock} Passwords & keys', 'Passwords & keys: Every key and password Sleutel keeps, in one place. Never sent to an AI service.', '#setVault', '#setPasswords',
           '## Move to and from other password managers: #setVaultMove', foot],
     ```
   - Tested in a scratch copy on this branch (`test/ui/zz-menus-merge.test.js`, removed afterwards, run with `--test-name-pattern`): 1 test, 1 pass.
   - Other wave-3 packages mark or change other lines of this same test (app-pages has a todo on it). Make this edit in the merged version next to theirs, and drop every todo once all their lines are in.
2. No other package's file needs a change for vault-move. vault-lock's 'Export first' can call `openSettingsAt('vaultExport')`; vault-move.test.js checks that this opens the page with the focus on Export….
3. A suggestion, not needed for the merge: vault.js (`opens`) and vault-import.js (`opens`) each check the passphrase against `S.lock.check`. If vault-lock exports a passphrase check from ui/lock.js, both can use it.

## compare.js
Run with ux/inventory-before.json, ux/build/vault-move/inventory.json and ux/build/vault-move/renames.json (a copy of merge-2b/renames.json, nothing added):
```
GONE: in no screen any more (0)
MOVED or also elsewhere (54)
NEW (60)
```
The 3 NEW lines more than base-3 (57):
- `a Move to and from other password managers (in: settings: tab-vault)`
- `button Import… (in: settings: tab-vault)`
- `button Export… (in: settings: tab-vault)`

## Checks
- **lint:** 0 errors, 5 warnings, all outside the package, as on base-3.
- **arch:** 10/10 pass.
- **unit:** 247 tests, 247 pass, 0 fail. vault-safety passes 15/15, and the file and its allow-list are unchanged against base-3.
- **api + runner:** 504 tests: 499 pass, 0 fail, 3 skipped, 2 todo.
- **browser set** (--test-concurrency=2): 732 tests: 711 pass, 0 fail, 1 skipped, 20 todo. That is base-3 plus the 5 new tests and the 1 new todo.
- **after the last edits:**
  - vault-move.test.js + vault.test.js: 15/15.
  - vault-move.test.js alone: 5/5, twice.
- **menus merge lines in the scratch copy:** 1/1.

## Flaky
- **'items already here are marked and not doubled'** (vault-move.test.js, my test) failed once when run alone.
  - Cause: its last check read the closed dialog before the browser's close event had emptied it.
  - Fix: it now waits for the emptying.
  - Since the fix: 2/2 alone, 15/15 with vault.test.js, and it passed in the full set.
- **Full set:** no failures. The agents-live test named in the baselines passed this time.

## Screenshots
36 shots, made with scratch ux/build/vault-move/shots-vault-move.js (the ux/shots.js pattern, localhost route aborted, deviceScaleFactor 1). They are at 1280x860 and 390x844, in dark and light, and I looked at each one.
- Folder: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-move/shots/`
- Shots, per size and theme:
  - the section without and with encryption (`*-move-section-off`, `*-move-section`);
  - Import's encryption step (`*-import-encrypt-first`);
  - the empty import dialog (`*-import-empty`);
  - the preview of a made-up Bitwarden export with 'Already here', 'Changed' and a 'Use as OpenAI key' offer (`*-import-preview`, `*-import-preview-bottom`);
  - the + Add menu (`*-add-menu`);
  - the export dialog (`*-export`) and its red question (`*-export-confirm`).
- Contact sheets are in the same folder's parent (`sheet-*.png`).
- There is no ux/before counterpart for this page: the vault page came in wave 2b.

## Wave-2b defects seen
None that this package needed fixed.

## Unfinished
- The menus.test.js todo waits for the merge lines above.
- 1Password .1pux 'API Credential' items are skipped, and their fields are not scanned for AI keys. The reference marks those field ids as not verified.

## Files
- Worktree: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/vault-move
- Scratch: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-move/
  - browser-all.txt
  - inventory.json
  - compare-out.txt
  - renames.json
  - shots/
  - commit-msg.txt


## Check

Verdict: fix

### Issues

- **must** web/app/features/vault-import.js:244-255 (rowsOf), :242 (keep), :358 and :367-371 (importItems)
  When two rows of the file match the same saved item, both rows get that item as `was`, and keep() gives both rows its id. putItems then replaces that one item once per row, and the last row in the file wins. A row marked 'Already here' does not protect the saved item, and the toast counts every row as imported. So a Changed duplicate quietly replaces the current password, and the second entry of the other password manager is never added. How it shows: Sleutel keeps example.com / alice with 'fake-current'. The file holds 'Example' example.com, alice, 'fake-current' (Already here) and 'Example admin' https://example.com/admin, alice, 'fake-admin-pass' (Changed). The person checks All items, the button says 'Import 2 items' and the toast says 'Imported 2 passwords.'. Saved passwords then holds one login 'Example' with 'fake-admin-pass': the current password is gone and no second item was added. Seen in verify/probe-confirm.js step 2 with a Chrome CSV, and in verify/probe-browser.js step E with a Bitwarden JSON, where an older duplicate put back 'fake-OLD-pass'.
  Fix: Let each saved item be the match of at most one row: an equal row first, otherwise the first Changed row. Keep a set of the saved ids already taken while building the rows. A later row that matches a taken item becomes a new row, or is marked e.g. 'Twice in the file', left unchecked and skipped by All items, so a duplicate never overwrites what another row matched. Count the toast from what putItems added or changed, not from the checked rows. Add a UI test with two rows of one file that match one saved login.
- **should** web/app/features/vault-import.js:242 (keep) and :358
  keep() spreads r.was, the copy of the saved item taken when the file was read. If the item changes while the preview is open (for example a sync from another device), the import writes its old values back and changes only the fields the file differs in. The import's newer updatedAt then makes those old values win on every device. How it shows: saved login 'Stale' has note 'old note' and a one-time code. A Chrome CSV has another password for it, so the row is Changed. While the preview is open, the item's note and code change to 'NEWER note' and 'NEWERTOTPSECRET', and putItem confirms the change. After Import the login has the file's password, but its note is 'old note' again and its one-time code is the old one (verify/probe-confirm.js step 1).
  Fix: At Import, look up each matched item again by its id in listItems() and apply only the differing fields of the file to that fresh copy. Treat a row whose item was deleted meanwhile as new. Add a test that changes the item between the preview and Import.
- **should** web/app/features/vault-formats.js:666-679 (otherCsv); web/app/features/vault-import.js:254 and :264-271 (paint)
  A CSV that is not a password export, where no column is a name, website, username or password, is read as 'another CSV' with every column set to None. Each row becomes a nameless note and is checked, and nothing says the file is not a password export. This happens even when From says Bitwarden. How it shows: a bank statement 'date,amount,description' with 2 rows gives '2 notes.', six column selects on None, two checked 'Untitled note' rows and the button 'Import 2 items'. Import adds two notes holding the bank rows ('Imported 2 notes.', then 'Delete the export file now: it is not encrypted.') (verify/probe-confirm.js step 3). The task's check expects such a file to say what to do and change nothing.
  Fix: When no column maps to name, website, username or password, say so above the column selects, e.g. 'No column of this file is a password, a username or a website. Pick the columns, or choose the export file of your password manager.' Leave its rows unchecked until such a column is picked, so Import says 'Check the items to import.'. Add a unit test and a UI test with such a CSV.
- **should** web/app/features/vault-formats.js:791 (cutTo) and :804; web/app/features/vault-import.js:407 (whatGoes), :447, :451, :455
  cutTo removes one character at a time and encodes the whole note again on each step, so its cost grows with the square of the note's length. The live line of Export calls toBrowserCsv over all logins on every input event, because the editor recomputes live lines on each keystroke. exportFile then builds the files three more times. How it shows: with one login holding a 60 kB note and Format 'Browser (.csv)', typing 5 letters of the passphrase took 12.2 s, so the page freezes about 2.4 s per key (verify/probe-browser.js step I). Export freezes it again for each build. In Node, one cut of a 100,000-character note takes 1.4 s.
  Fix: Cut once by bytes: encode, step back to the start of a UTF-8 character, decode. Let whatGoes count the logins that qualify (login, password, http(s) website, sizes) without building the CSV. Build the files once in exportFile and reuse them after the confirm, checking only canKeep() again.
- **should** web/app/features/vault-import.js:100-106 (needEncryption)
  The first step clicks the Encryption row's button from inside its own onSave, while its editor is still open. lock.js's 'Choose a passphrase' form therefore opens while the focus is inside #editor, and the editor records no place to return the focus to. When that form is cancelled, Settings redraws the page and the new Import… or Export… button never gets the focus. How it shows: encryption is off. The person presses Import… (or Export…), then 'Encrypt with a passphrase', then Cancel or Esc. The focus sits on #vaultImport for a moment and then falls to the page body (verify/probe-browser2.js A and verify/probe-focus.js: the opener node was replaced, and the editor's follow-up never ran; the same after Esc and from Export…). A keyboard or screen-reader user loses their place. Cancel on the first step itself does put the focus back on Import….
  Fix: Let the first step close first. Then click the row's button after it (afterPaint), once the focus is back on Import… or Export…, and attach whenEncrypted at that moment. lock.js's form then takes the page's button as its opener and follow-up. Add a test of Cancel and Esc on that form from both buttons.
- **should** web/app/features/vault-formats.js:758 (nameFor), with web/app/features/vault-import.js:224 (identity)
  Sleutel's export names a note without a title 'Untitled note', and a login without a name or website 'Untitled'. The import matches notes by their name and such logins by 'name:' plus the user. Read back, the export no longer matches the item it came from. How it shows: with two nameless notes kept, an Export as Bitwarden (.json) or (.csv) read back by Import lists two new, checked 'Untitled note' rows next to the items marked Already here, and Import adds them a second time (verify/probe-browser.js step G). The task's check 'an export read back by the import gives the same items' fails for these items.
  Fix: On import, treat the stand-in name as no name: a note named 'Untitled note' matches a nameless note with the same text, and an 'Untitled' login matches by user and password. Add a nameless note to the unit test 'an export read back gives the same items' and to the UI round trip.
- **nit** web/app/features/vault-import.js:400-401 (keysToExport) and :432
  'Include the keys Sleutel uses' exports only the keys of the AI services. The local model's key and the connector tokens, which the same page lists under 'Keys Sleutel uses' (vault.js:266-283), are left out without a word, and the live line counts only the AI keys. How it shows: someone who exports in order to move away, and keeps a local model key and a connector token, finds neither in the file.
  Fix: Export those keys too, one login each, named as the page names them. Or say in the live line which keys go, e.g. 'the keys of the AI services'.
- **nit** web/app/features/vault-formats.js:812 (cut, never used) and web/app/features/vault-import.js:404-409 and :457-462
  toBrowserCsv counts the notes it cut to 1000 bytes, and writes several files above 3000 rows or 1,024,000 bytes. Neither the dialog nor the toast mentions either. vault-formats-reference 12.x says 'Cut longer notes and say so' and that several files should come with the reason. How it shows: a login with a long note reaches Chrome with part of its note, and a large vault downloads as …-1.csv and …-2.csv with no reason given.
  Fix: Say it in the live line or the toast, e.g. '2 notes were cut to 1000 bytes, the most a browser keeps.' and 'Saved as 2 files: a browser takes at most 3000 passwords per file.'
- **nit** web/app/features/vault-formats.js:57-63 (decode) and web/app/features/vault-import.js:74
  Any file that is not UTF-8 is read as Windows text, including the known formats; the reference (0.3) keeps this fallback for 'another CSV' only. The remark then asks the person to check only the names. How it shows: a Bitwarden or KeePassXC CSV re-saved by a spreadsheet in another code page is imported with é, ß or € in passwords possibly changed, and the person is told to check only the names.
  Fix: Say 'Check the names and passwords for odd characters.'. Or keep the fallback for another CSV only, as the reference says, and refuse other files that are not UTF-8, saying what to do.
- **nit** web/app/features/vault-formats.js:147 (add)
  An item with the mark sleutel:kind=secret becomes a sandbox secret whatever its name and length. The Sandbox secrets section allows only 'Letters, digits and _, not starting with a digit' and 'at most 8000 characters', and the runner refuses any other name ('"…" is not a valid name for a variable.', runner/lib/spec.js:52). How it shows: a Bitwarden JSON with a marked item named 'my token=1 2' and a 9000-character value is offered and imported as a sandbox secret (Node probe of readExport, verify/formats-probe.mjs). Once secrets are given to sandboxes, such a secret makes the start fail.
  Fix: Apply the section's checks when reading: such an item stays a login, with a remark, instead of becoming a secret.

### Checker checks

Worktree gui-vault-move at f15abaf: unchanged and clean, compared with base-3 only. My scripts and outputs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-move/verify/.

Suites:
- lint: 0 errors, 5 warnings. Same as base-3.
- arch: 10/10 pass. test/arch.test.js and vault-safety.test.js are unchanged against base-3, so KNOWN_UPWARD and the allow-list did not grow.
- unit: 247/247 pass (233 + the 14 named tests).
- api + runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo. Same as base-3.

Inventory: I ran inventory.js and compare.js against ux/inventory-before.json with ux/build/vault-move/renames.json, which is byte-identical to merge-2b/renames.json.
- Result: GONE 0, MOVED 54, NEW 60.
- The 3 lines new against base-3: 'a Move to and from other password managers', 'button Import…' and 'button Export…'.
- Controls the inventory cannot see (the dialogs, the column selects, the key offers, the + Add menu line) are covered by vault-move.test.js and by my probes.

Browser tests:
- The package's files (vault-move, vault, settings-doors, menus) at concurrency 2: 68 tests, 66 pass, 1 todo, 1 fail.
  - The todo is menus 'Settings: the pages in their groups and what stands on each'. It is documented under Lines for the merge.
  - The fail is menus.test.js 'opening another chat paints the list, the conversation, the pills and the canvas again'. The active chat read 'Test chat' instead of 'Tulips' because the automatic title arrived late.
  - That test passed when menus.test.js ran alone (29 pass, 1 todo) and in the full set. It is flaky and not caused by this package.
- Whole set once at concurrency 2: 732 tests, 711 pass, 0 fail, 1 skipped, 20 todo, 392 s. This matches the builder's claim, and the 5 vault-move tests pass. No test timed out.

My Playwright probes on the test stack (probe-browser.js, probe-browser2.js, probe-focus.js, probe-phone.js, probe-confirm.js) found:
- No leaks. No password, key, note or passphrase from an imported file showed up in any request (URL, body or auth header), the console, a toast, the address bar, or localStorage/sessionStorage. There were no console errors.
- Nothing is written early. No item is written and no request is sent while the preview is open, after a quiet start.
- Refusals work. An encrypted Bitwarden export, a .kdbx and a 21 MB file each show what to do and keep the message under the file field on Import. The dialog stays open and nothing changes.
- A CSV that is no password export is not refused (issue above).
- Round trip works for named items. Exports as Bitwarden .json and .csv (with keys and secrets) and as browser .csv read back as 'Already here', and the key shows as 'Sleutel uses this OpenAI key already'.
- Keyboard alone works.
  - Import opens on the file field and Space opens the file chooser. The Tab order is file, From, How to export, All items, items, Cancel, Import.
  - Export's Tab order is Format, keys, secrets, passphrase, Show, Cancel, Export.
  - In the red question the focus starts on Cancel. Esc gives 'The file was not saved.' with the focus back on the passphrase. Tab then Enter saves sleutel-passwords-2026-12-10.json, and the focus returns to Export….
  - The one focus problem is the passphrase step (issue above).
- Layout is fine at 390x844 and 1280x860 in light and dark. There is no sideways scroll of the page, the editor or the question, and inputs are 16px on the phone. Screenshots are in verify/phone/. I also checked the builder's contact sheets.

Spec, rules and process:
- The texts, ids and behaviour match plan.json: the rows and descriptions, #vaultImport and #vaultExport, size 'l', 'Import n items', both toasts, the two export checkboxes off, 'Type your passphrase to export.', the red 'Save an unencrypted file?' with 'Save file', the file name and the export toast.
- Neither module names S.passwords. The file is read with FileReader, and the download URL is revoked after 4 s.
- CSS is only under the vault-move marker, and the preload lines are present.
- Changes outside the package are documented: the vault.js menu line, plus expectation updates in vault, settings-doors and menus tests (none deleted).
- Fixtures use only example.com and fake values. Tests use pretend keys and services.

Builder's flaky test 'items already here are marked and not doubled' passed in every run I did.

## Fix round

Commits: 74d97bafcaf631ab07b237bae7ab29c224f8674b

### Fixed

- must 1, two rows of a file for one saved item: matching moved to matchItems in vault-formats.js. Each saved item is matched by one entry only (an equal one first, else the first Changed one). Another entry for the same item is 'Twice in the file': unchecked, and added as an item of its own when checked, never replacing another. 'Already here' boxes are disabled. The toast counts what putItems kept. Proven by unit 'the items of a file are matched with the kept ones, each kept one once' and browser 'two entries of a file for one saved login: one is matched with it, the other is an item of its own'.
- should 2, keep() spread a stale r.was: writesOf looks each matched item up again in listItems() at Import and writes only the file values that still differ. A deleted item is added as the file has it; one with nothing left to write is not written ('Nothing changed: the checked items are here already.'). Proven by browser 'a saved item changed after the file was read keeps that change, and one deleted meanwhile comes back as the file has it'.
- should 3, a CSV without name, website, user or password columns: otherCsv sets mapped. The preview says 'No column of this file is a password, a username or a website. Pick the columns, or choose the export file of your password manager.' and leaves the rows unchecked until such a column is picked. Proven by unit 'another CSV with a column mapping' and browser 'a CSV that is no export of passwords is not checked until a column is picked'.
- should 4, cutTo quadratic and the browser file built again and again: cutTo now cuts bytes once at a character boundary (1458 ms down to 2 ms or less). The Format line counts through browserCounts, memoized on the items' ids and change times. exportFile counts without writing and writes the files once. The checker's probe I went from 12,214 ms to 10 ms. Proven by unit 'an export read back gives the same items' (200,000-character cut in under 1 s, the euro sign never split).
- should 5, focus fell to body after Cancel or Esc on 'Choose a passphrase': the first form now closes before the Encryption row's button is pressed (afterPaint, encrypt(home, then)). lock.js's form so opens from Import… or Export…, and the focus returns there, also after the redraw. Proven by browser 'import asks for encryption first, previews, and imports the checked items' (both buttons, Cancel and Esc), which failed on the old code.
- should 6, 'Untitled note' and 'Untitled' did not match on re-import: the stand-in names count as no name for their kind. A nameless item matches a kept one only when it holds the same, and is never Changed or Twice. Proven by unit 'an export read back gives the same items' and browser 'an export read back is here already, also items without a name, and the browser line says what is cut and split'.
- nit 7, only the AI keys were exported: the export now also holds the local model key ('Local model key') and each connector token ('<name> connector token'), with their addresses, and the line counts them. Proven by browser 'export asks for the passphrase and a red confirm, and leaves keys and secrets out unless checked'.
- nit 8, cut notes and several files were never mentioned: the browser line now says how many notes are cut to 1000 bytes and into how many files the export is split. The toast says 'Passwords exported as N files. Delete them after importing them.'. Proven by browser test 9 (two downloads, each at most 1,024,000 bytes, with every row).
- nit 9, the windows-1252 remark: it now says 'Check the names and passwords for odd characters.'. Proven by browser 'what a file cannot give as it is, is said: Windows text, and a sandbox secret that a sandbox cannot take'.
- nit 10, sleutel:kind=secret was taken whatever its name or length: a marked item is a secret only with a runner-valid name (the regex of runner/lib/spec.js) and a value of at most 8000 characters with no NUL. Otherwise it stays a login, with the remark '1 sandbox secret has a name or a value that a sandbox cannot take: it is read as a login.'. Proven by the unit round trip (notSecret 3) and browser test 8.

### Rejected

- none

### Checks

```

lint: 0 errors, 5 warnings ("✖ 5 problems (0 errors, 5 warnings)"); all are outside the package, as on base-3.
arch: # tests 10, # pass 10, # fail 0.
unit: # tests 248, # pass 248, # fail 0.
api + runner: # tests 504, # pass 499, # fail 0, # skipped 3, # todo 2.
Whole browser set (--test-concurrency=2): # tests 737, # pass 716, # fail 0, # cancelled 0, # skipped 1, # todo 20, exit 0, 500 s. No test timed out, so nothing was run again.
After the full run: one test-only case was added ('Nothing changed' message). vault-move.test.js alone: 10/10, run twice.
inventory/compare: GONE 0, MOVED 54, NEW 60.

```

### Fixer report

## Fix round

All ten issues are fixed and none was rejected. Every check passes, including the whole browser set.

The fix is one new commit, **74d97ba**, on branch gui-vault-move, on top of the builder's f15abaf. It is diffed against base-3 only. It changes only package files:
- web/app/features/vault-formats.js
- web/app/features/vault-import.js
- test/unit/vault-formats.test.js
- test/ui/vault-move.test.js
- two CSS lines under `/* ==== vault-move ==== */` in index.html, for boxes that cannot be checked

Each issue was confirmed before its fix:
- with the checker's probes on f15abaf: verify/probe-confirm.js, probe-browser.js, probe-focus.js and formats-probe.mjs;
- for issue 5, also by the new browser test, which failed on the old code.

Scratch files are in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-move/fix/`.

### Fixed, issue by issue

**1. must: two rows of one file for one saved item**
- **Confirmed:** probe-confirm step 2 on f15abaf. All items gave 'Import 2 items' and 'Imported 2 passwords.', and left one login 'Example' holding 'fake-admin-pass'.
- **Fix:**
  - The matching moved to vault-formats.js, as `matchItems(items, kept)` and `changesOf(item, kept)`.
  - Each saved item is the match of one entry only: first an entry that holds the same (Already here), else the first other entry for that item (Changed).
  - Another entry for an item that is already matched, or a second entry for a new item, is marked **Twice in the file** and is not checked. A remark says: 'Items marked Twice in the file have another entry in it for the same item: check them to keep them as items of their own.'
  - When checked, a Twice row is added as an item of its own and never replaces another.
  - Already here boxes are disabled. All items leaves them out, and Import says 'Every item in this file is here already.' when nothing else is left.
  - The toast counts what `putItems` kept. When nothing was written, it says 'Nothing changed: the checked items are here already.'
- **After:** probe-confirm step 2 shows Already here and Twice in the file, 'Import 1 item', and 'Imported 1 password.'. Example keeps fake-current, and 'Example admin' is added. In probe-browser E the logins went from ['fake-OLD-pass'] to ['fake-Passw0rd-1', 'fake-OLD-pass'].
- **Tests:**
  - unit 'the items of a file are matched with the kept ones, each kept one once' (new)
  - browser 'two entries of a file for one saved login: one is matched with it, the other is an item of its own' (new)
  - browser 'items already here are marked and not doubled' (changed)

**2. should: keep() spread a stale r.was**
- **Confirmed:** probe-confirm step 1 wrote 'old note' and the old one-time code back.
- **Fix:** `writesOf` looks up each matched item again in `listItems()` when Import is pressed.
  - It writes only the file values that still differ onto that fresh copy.
  - If no value differs any more, nothing is written.
  - If the item was deleted meanwhile, it is added as the file has it.
- **After:** probe-confirm step 1 keeps 'NEWER note' and NEWERTOTPSECRET, with the file's password.
- **Test:** browser 'a saved item changed after the file was read keeps that change, and one deleted meanwhile comes back as the file has it' (new). It covers three cases:
  - the item changed meanwhile;
  - the file's password was already saved: nothing is written, not even a time of change, and the toast says 'Nothing changed: …';
  - the item was deleted meanwhile.

**3. should: a CSV with no name, website, username or password column**
- **Confirmed:** probe-confirm step 3 imported two notes that held the bank rows.
- **Fix:**
  - `otherCsv` sets `mapped`.
  - Above the column selects, the preview says 'No column of this file is a password, a username or a website. Pick the columns, or choose the export file of your password manager.'
  - The rows stay unchecked, so Import says 'Check the items to import.'.
  - Once such a column is picked, the rows are checked and the remark goes.
- **After:** probe-confirm step 3 and probe-browser 'C bank csv' show the remark and unchecked rows. The dialog stays open and 0 items are added.
- **Tests:**
  - unit 'another CSV with a column mapping' (changed)
  - browser 'a CSV that is no export of passwords is not checked until a column is picked' (new)

**4. should: cutTo was quadratic, and the browser file was built again and again**
- **Confirmed:** cutTo took 18, 123, 425 and 1458 ms (formats-probe). Typing 5 letters took 12,214 ms (probe-browser step I).
- **Fix:**
  - cutTo encodes once, steps back to the start of a UTF-8 character, and decodes. The same cuts now take 0 to 2 ms.
  - The line under Format counts through `browserCounts`. It builds the browser's file only when the items change (their ids and times of change), and keeps only the counts.
  - `exportFile` checks the count without building the file, and builds the files once.
  - `forBrowser` decides which logins go into a browser's file.
- **After:** probe-browser step I takes 10 ms for the same 5 letters.
- **Tests:**
  - unit 'an export read back gives the same items': a 200,000-character note is cut in under 1000 ms, and a '€' is never cut in two.
  - browser test 9: a large export.

**5. should: the focus after Cancel or Esc on 'Choose a passphrase'**
- **Confirmed:** the focus ended on BODY (probe-focus and probe-browser A). The new browser loop failed on the old code with a waitForFunction timeout.
- **Fix:**
  - 'Encrypt with a passphrase' now closes the first form.
  - After the next paint, `encrypt(home, then)` presses the Encryption row's button. By then the focus is back on Import… or Export…, or on the button Settings drew in its place. `home` takes the focus only if it was lost.
  - `whenEncrypted` is attached at that moment.
  - So lock.js's form opens from the page's button, and that button gets the focus back after Cancel and Esc, also after the page is drawn again.
- **After:** probe-browser A gives 'vaultImport'.
- **Test:** browser 'import asks for encryption first, previews, and imports the checked items' (changed). It loops over both buttons, with Cancel and with Esc.

**6. should: 'Untitled note' and 'Untitled' did not match on re-import**
- **Confirmed:** probe-browser G showed two new, checked 'Untitled note' rows.
- **Fix:**
  - The stand-in name counts as no name for its own kind.
  - A nameless note, or a login without a website or a name, matches a kept item only when it holds the same.
  - Such an item is never Changed or Twice, so it never replaces the text of another nameless item.
- **After:** in probe-browser G every row is Already here, and the Import button shows no count.
- **Tests:**
  - unit 'an export read back gives the same items': a nameless note and a nameless login; every item read back from the JSON and the CSV is 'here'.
  - browser 'an export read back is here already, also items without a name, and the browser line says what is cut and split' (new).

**7. nit: the export held only the AI keys**
- **Fix:** `keysToExport` adds the local model's key ('Local model key') and each connector token ('<name> connector token'), each with its address, named as Passwords & keys names them. The line under Format counts them.
- **Tests:**
  - browser 'export asks for the passphrase and a red confirm, and leaves keys and secrets out unless checked' (changed)
  - the unit round trip

**8. nit: cut notes and several files were never mentioned**
- **Fix:**
  - The browser line adds 'The note of 1 password is cut' or 'The notes of N passwords are cut', ending ' to 1000 bytes, the most a browser takes.'.
  - It adds 'It is saved as N files: a browser takes at most 3000 passwords, or about 1 MB, per file.'.
  - The toast says 'Passwords exported as N files. Delete them after importing them.'.
- **Test:** browser test 9 checks the line, two downloads (-1.csv and -2.csv, each at most 1,024,000 bytes, with every row), and the toast.

**9. nit: the windows-1252 remark**
- **Fix:** the remark now says 'Check the names and passwords for odd characters.' (the checker's first option).
- **Test:** browser 'what a file cannot give as it is, is said: Windows text, and a sandbox secret that a sandbox cannot take' (new).

**10. nit: sleutel:kind=secret made a secret whatever its name or length**
- **Fix:**
  - A marked item becomes a secret only when its name matches `/^[A-Za-z_][A-Za-z0-9_]{0,63}$/` (the VAR rule of runner/lib/spec.js) and its value is at most 8000 characters with no zero byte.
  - Otherwise it stays a login, and the preview says '1 sandbox secret has a name or a value that a sandbox cannot take: it is read as a login.' (or the plural).
- **After:** formats-probe reads 'my token=1 2' with its 9000-character value as a login.
- **Tests:**
  - the unit round trip: 3 odd secrets become logins, and `said` is `{ notSecret: 3 }`
  - browser test 8

### Rejected
None.

### Where the fix differs from the checker's suggestion
1. **Issue 1: All items also checks Twice rows.**
   - The checker gave two options: the later row 'becomes a new row', or it is 'skipped by All items'.
   - A checked Twice row is always added as an item of its own, so All items can never make it overwrite another.
   - It starts unchecked, so it is more careful than 'becomes a new row'.
   - Already here rows cannot be checked at all.
2. **Issue 4: the export file is built after the red question, not before it.**
   - The checker suggested building once before the question and reusing it.
   - Building after the question means no unencrypted file sits in memory while the question waits, and the file holds what Sleutel keeps when it is saved.
   - The line under Format still builds the browser file to count, because the cut notes and the number of files need each row's size. It does so once per change of the items, never per key.
3. **Issue 9: the Windows-text fallback stays for every CSV.**
   - Refusing a Bitwarden or KeePassXC CSV that a spreadsheet saved again would leave no way to import it.
   - Only the remark changed.

### Changed tests
| File | Test | What changed and why |
|---|---|---|
| test/ui/vault-move.test.js | helper `preview()` | A box that cannot be checked reads '-' (issue 1). |
| test/ui/vault-move.test.js | helper `chromeCsv()` | New helper: a browser CSV of the given rows. |
| test/ui/vault-move.test.js | 'import asks for encryption first, previews, and imports the checked items' | Adds Cancel and Esc on 'Choose a passphrase', opened from Export… and from Import…. The focus must return to that button, also after the redraw (issue 5). |
| test/ui/vault-move.test.js | 'items already here are marked and not doubled' | Already here rows read '-'. In the Proton step, All items checks only the Changed row. The expected texts are now 'Import 1 item' and 'Imported 1 password.' instead of 'Import 2 items' and 'Imported 2 passwords and notes.' (issue 1). |
| test/ui/vault-move.test.js | 'export asks for the passphrase and a red confirm, and leaves keys and secrets out unless checked' | Sets a made-up local model key and connector token, and puts S back afterwards. The line says '… and 3 keys.'. The CSV names end with 'Local model key' and 'Example connector token', and their values and marks are checked (issue 7). |
| test/ui/vault-move.test.js | 'two entries of a file for one saved login: one is matched with it, the other is an item of its own' | New (issue 1). |
| test/ui/vault-move.test.js | 'a saved item changed after the file was read keeps that change, and one deleted meanwhile comes back as the file has it' | New (issue 2, and the 'Nothing changed' message). |
| test/ui/vault-move.test.js | 'a CSV that is no export of passwords is not checked until a column is picked' | New (issue 3). |
| test/ui/vault-move.test.js | 'what a file cannot give as it is, is said: Windows text, and a sandbox secret that a sandbox cannot take' | New (issues 9 and 10). |
| test/ui/vault-move.test.js | 'an export read back is here already, also items without a name, and the browser line says what is cut and split' | New (issues 6, 8 and 4). |
| test/unit/vault-formats.test.js | 'another CSV with a column mapping' | Checks `mapped`: true for a password CSV, false for a bank statement or a mapping with only a note, true once a password column is picked (issue 3). |
| test/unit/vault-formats.test.js | 'an export read back gives the same items' | Adds a nameless note, a nameless login, and the local model and connector keys. `matchItems` gives 'here' for everything read back. Three odd secrets become logins. The browser counts are [1, 6, 0] instead of [1, 4, 0], because the nameless items do not go to a browser. Adds the '€' cut, the 200,000-character cut in under 1 s, and `forBrowser` (issues 4, 6, 7 and 10). |
| test/unit/vault-formats.test.js | 'the items of a file are matched with the kept ones, each kept one once' | New (issues 1 and 6). |

### Files outside the package
None in this round. The builder's changes outside the package stay as they are:
- web/app/features/vault.js
- test/ui/vault.test.js
- test/ui/settings-doors.test.js
- the todo option in test/ui/menus.test.js

### Lines for the merge
These are the builder's, unchanged. In test/ui/menus.test.js (topbar-canvas), test 'Settings: the pages in their groups and what stands on each':
- Drop the todo option.
- Change the Passwords & keys line to:
```
['Data & privacy › {lock} Passwords & keys', 'Passwords & keys: Every key and password Sleutel keeps, in one place. Never sent to an AI service.', '#setVault', '#setPasswords',
  '## Move to and from other password managers: #setVaultMove', foot],
```

### compare.js
Run with ux/inventory-before.json, ux/build/vault-move/inventory.json (made again) and ux/build/vault-move/renames.json:
```
GONE: in no screen any more (0)
MOVED or also elsewhere (54)
NEW (60)
```
- This is the same as the build.
- tab-vault's NEW lines still include 'a Move to and from other password managers', 'button Import…' and 'button Export…'.
- Full output: ux/build/vault-move/compare-out.txt.

### Checks
- **lint:** `✖ 5 problems (0 errors, 5 warnings)`. All are outside the package, as on base-3.
- **arch:** tests 10, pass 10, fail 0.
- **unit:** tests 248, pass 248, fail 0. That is 247 plus the new matching test.
- **api + runner:** tests 504, pass 499, fail 0, skipped 3, todo 2.
- **Whole browser set** (`--test-concurrency=2`): tests 737, pass 716, fail 0, cancelled 0, skipped 1, todo 20, in 500 s.
  - That is the build's 732 plus the 5 new tests.
  - No test timed out, so nothing was run again.
- **After the full run:** I added one case to test 6, the 'Nothing changed' message. It is a test-only change. vault-move.test.js alone then gave 10/10, twice.

### The checker's probes after the fixes
probe-browser.js, results in fix/probe-browser-after/:

| Step | Before | After |
|---|---|---|
| A, focus after Cancel | BODY | vaultImport |
| C, bank CSV | the step failed | remark shown, 0 items added |
| E, duplicates | current password lost | current password kept |
| G, round trip | two new 'Untitled note' rows | every row Already here |
| I, typing 5 letters | 12,214 ms | 10 ms |

Step B ('file content in markup after close') once found 'Two-line note' and 'alice'.
- This is a race in the probe: it reads the page as soon as `open` is false, before the browser's close event empties the dialog.
- fix/probe-close.js checked it in 5 runs. Once, the content was there right at the close; 300 ms later it was gone every time.
- Emptying on the close event is the build's design and is not changed here.

### Flaky tests
None. The full set had no failure and no timeout. The builder's earlier flaky test, 'items already here are marked and not doubled', passed in every run.

### Screenshots
There are 12 shots in ux/build/vault-move/fix/shots/:
- desk and phone, each in dark and light;
- each of import-here-changed-twice, import-no-password-columns and export-browser-cut-split.

I looked at every one, and the page logged no errors.

### Unfinished
- The menus.test.js todo waits for the Lines for the merge above.
- 1Password .1pux 'API Credential' items are still skipped (from the build).
- Two edge cases the checker did not raise:
  - When one file holds the same new entry twice, the second is marked Twice. If the person checks All items, both become items.
  - Two nameless notes with the same text in one file are both new.
