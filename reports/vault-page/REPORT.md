# vault-page

## Build

Committed: true; commits: f05a7e0 Settings › Passwords & keys: every key and password Sleutel keeps, in one place

### Summary

I built Settings › Passwords & keys on branch gui-vault-page and committed it as f05a7e0, on top of base-2b (8883fd3). features/vault.js now fills both boxes of the page. setVault holds a search over the whole page and "Keys Sleutel uses (n)": the keys in S.keys, the local model key and connector tokens, shown masked with what uses each, with Copy, Show for 20 s, Replace and Remove; Replace and Remove call the same functions as Models & keys. setPasswords holds "Saved passwords (n)": with encryption off it asks for encryption ("Encrypt with a passphrase"); with it on, there is "+ Add ▾" and login and note rows with Copy, Copy username, Show password for 20 s, Edit, Open website and Delete, which asks first. Below that is Safety: three switches stored lazily in S.vaultOpts and saved through saveSetting, plus "Where they are kept" with a Security button. When switched on, the passphrase is checked before a password is shown, copied or edited, using the same check as ui/lock.js, and not asked again for 5 minutes. The clipboard is cleared 30 s after a copy when that is on. Every read and change of saved passwords goes through core/passwords.js. services.js adds "Show in Passwords & keys" to the menu of each service whose key Sleutel keeps, and exports replaceKey and removeService. test/ui/vault.test.js has the 7 tests the plan names plus a check that the pages logged no errors; all 8 pass. Every suite passes: browser set 535 tests, 509 pass, 0 fail, 25 todo (one more todo than on base: a menus.test.js test whose fix goes in at the merge). compare.js shows nothing GONE. 40 screenshots are in ux/build/vault-page/.

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings (the same 5 as on base, none in changed files)
arch (test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (test/unit/*.test.js): 185 tests, 185 pass, 0 fail (vault-safety 12/12 included)
api+runner (api/test, api/test/unit, runner spec+egress): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo
browser (test/ui/*.test.js, --test-concurrency=2): 535 tests, 509 pass, 0 fail, 0 cancelled, 1 skipped, 25 todo
merge lines for menus.test.js, run in a scratch copy: 1 test, 1 pass, 0 fail
compare.js vs ux/inventory-before.json with ux/build/vault-page/renames.json: GONE 0, MOVED 26, NEW 52

```

### Deviations

- 'Show in Passwords & keys' appears only in the menu of a service whose key Sleutel keeps; the spec says every row. A service without its own key (Claude included through the site, or a local model without a key) has no row on Passwords & keys, so the line would lead nowhere.
- The local model's key and connector tokens have Show and Replace but no Remove. Models & keys has no 'remove key' for them, and the page must not do anything about a key in a second way. Replace opens where they are edited: #fLocalKey (not openKeyFor('local'), which opens the address field #fLocal), or the connector's own editor with #ed-token selected.
- The passphrase check is the same check ui/lock.js makes (unseal S.lock.check with deriveKey(pass, S.lock.salt)), written in vault.js inside a small dialog of its own (#vaultCheck), because lock.js exports no check. Its showUnlock reloads the vault and cannot be cancelled. lock.js is unchanged. The #vaultCheck dialog is built in JS because the plan allows only CSS in index.html.
- The passphrase is also asked before Edit (the editor shows the password) and before a note is copied, not only before Show and Copy password.
- + Add ▾ has 'Add a password' and 'Add a note' only. 'Import from a password manager…' belongs to vault-move; a comment marks where it goes. The empty line keeps the spec's words.
- Without encryption, the passphrase switch is disabled and its line starts 'Once encryption is on.', and 'Where they are kept' says 'Nowhere yet: once encryption is on, …'. Without sync it says 'In this browser, …'. With encryption on but Sleutel locked, a 'Locked' row replaces the list.
- A login without a username shows 'No username' as its second line.
- 'Encrypt with a passphrase' presses the Encryption row's own button, so the setup is exactly the one on Security (setPassphrase is not exported). The page redraws when #lockRow's data-lock changes, and the focus goes to + Add.
- 'Warn before sending a password in a message' only stores S.vaultOpts.warnSend. The guard in chat/send.js is vault-use's.

### Tests changed

- test/ui/services.test.js, test 'Add an AI by its address: one on this computer is asked about first; what it lists is offered, its key goes only with its requests, and it can be removed' (line 227): the expected menu of Example AI gets 'Show in Passwords & keys' before 'Remove', because of the new menu line.
- test/ui/services.test.js, test 'OpenRouter can be removed after its last model is taken out' (line 316): the expected menu of OpenRouter gets 'Show in Passwords & keys' after 'Show key', for the same reason.
- test/ui/menus.test.js, test 'Settings: the pages in their groups and what stands on each' (line 137): marked todo, with the reason 'Passwords & keys now shows its two boxes, #setVault and #setPasswords (vault-page): its line is changed at the merge'. It is plus-menu-pills' file, so the real change is under Lines for the merge.
- test/ui/vault.test.js (new): the 7 tests the plan names plus 'the pages logged no errors'.

### Files outside the package

- web/app/features/connectors.js: `function editConnector(c)` became `export function editConnector(c)`, plus one comment line. Replace of a connector token opens the connector's own editor. No package in this wave owns this file.
- test/ui/services.test.js: two expected menus (see testsChanged). No wave package owns this file.
- test/ui/menus.test.js (plus-menu-pills): only the todo marker on one test.

### Gone

- none

### Flaky

- none

### Unfinished

- Nothing in the vault-page spec is left undone.
- One test waits for the merge: test/ui/menus.test.js 'Settings: the pages in their groups and what stands on each' is marked todo (it is plus-menu-pills' file). Its two-line change is under 'Lines for the merge'.
- Left for later packages, as the plan says: the warning before a password is sent (chat/send.js, vault-use; this package only stores the switch), 'Import from a password manager…' in + Add ▾ (vault-move), and the sandbox secrets section (vault-use; items of kind 'secret' are left out of Saved passwords).

### Builder report

# vault-page: Settings › Passwords & keys

Branch `gui-vault-page` (worktree `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/vault-page`). One commit on base-2b (8883fd3): **f05a7e0** "Settings › Passwords & keys: every key and password Sleutel keeps, in one place". Against base-2b: 7 files, +913 −21.

Scratch files and evidence are in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-page/`:
- check outputs: `check-lint.txt`, `check-arch.txt`, `check-unit.txt`, `check-api.txt`, `check-browser.txt`, `check-merge-lines.txt`
- inventory and compare: `inventory.json`, `inventory-out.txt`, `compare-out.txt`
- `commit-msg.txt`
- screenshots: 40 PNGs, made by `shots-vault.js`, which logs to `shots-out.txt`

## What was built, by part of the spec

### features/vault.js: vaultSettings (box `setVault`)
- **Search**: `label.list-search.vault-search` holding `input#vaultSearch` (type search). The placeholder and screen-reader label are 'Search keys and passwords'.
  - One search covers every list on the page. A row matches on its name and the line under it (stored in `data-words`), never on a key or password value.
  - A list with no match says 'No match for “…”'.
  - Esc with text in the box empties it and leaves Settings open.
  - The search survives a redraw: the element is kept, with the focus and the text. Closing Settings forgets it.
- **Keys Sleutel uses (n)**: section `vaultKeys` (heading `ss-vaultKeys`) with a `settingList` (column 'Key').
  - Rows: one per key in `S.keys` (in PIDS order), one for `S.localKey`, and one per connector with a token.
  - Ids: `vault-key-<p>` (`openai`, `deepseek`, …, `local`, `connector-<id>`); each ⋯ is `<row id>-more`.
  - Second line: the masked key (the provider's hint start, then '…' and the last 4 characters for keys of 16 or more), then '·', then what uses it:
    - OpenAI: 'Used by: chats with OpenAI models, pictures, speech to text'
    - Anthropic: 'Used by: chats with Claude models'
    - other services: 'Used by: chats with <Name> models'
    - added AIs: '… the models of <Name>'
    - local model: 'Used by: chats with your local model', or 'Not in use: the local model is off'
    - connectors: 'Used by: chats, while the connector is on', or 'Not in use: the connector is off'
  - **Copy**: aria-label 'Copy the OpenAI key' or 'Copy the token of the <name> connector'; toast 'Key copied' or 'Token copied'.
  - **Options for <name>**:
    - **Show / Hide**: the whole key in its row for 20 s, as `code.vault-shown` with role status. It stays shown through redraws until its time is up, and goes when Settings closes.
    - **Replace**:
      - a service: `replaceKey(p)` of services.js, which calls **openKeyFor(p)** (Models & keys at the key field, key selected; an added AI gets its key field under its row)
      - the local model: `#fLocalKey`, key selected
      - a connector: its own editor with `#ed-token` selected; Cancel gives the focus back to the row's ⋯
    - **Remove** (services only): `removeService(p)` of services.js, the same function and the same question as Models & keys ('Remove DeepSeek?' / 'Its key is removed from Sleutel. Your chats stay as they are.'). The page then redraws with the focus on the ⋯ of the row that took its place.
  - Empty line: 'No keys yet. The keys of your AI services are added in Models & keys.'

### features/vault.js: passwordsSettings (box `setPasswords`)
- **Encryption off**: section 'Saved passwords' holds the row 'Passwords need encryption' ('Saved passwords are only kept encrypted with your passphrase.') with `button#vaultEncrypt` 'Encrypt with a passphrase'.
  - The button presses the Encryption row's own button, so the same 'Choose a passphrase' editor opens. Cancel goes back to the button.
  - Once encryption is on (seen through `#lockRow[data-lock]`), the page redraws with the list and the focus on + Add.
  - There is no + Add, and `putItem` keeps nothing.
- **Encryption on but locked**: a row 'Locked', 'Unlock Sleutel with your passphrase to see your saved passwords.'
- **Encryption on**: 'Saved passwords (n)' with the action **'+ Add ▾'** (`#vaultAdd`; menu 'Add a password', 'Add a note'). Below it, a `settingList` (column 'Name') of logins and notes sorted by name; items of kind 'secret' are left for vault-use. Ids `vault-item-<id>`, each ⋯ `vault-item-<id>-more`.
  - **Login row**: the name (or the site's host), then the username or 'No username'.
    - **Copy password**: aria-label 'Copy password of <name>'; toast **'Password copied'**.
    - **Options for <name>**:
      - Copy username ('Username copied')
      - Show password / Hide password (20 s)
      - Edit
      - Open website: only for http/https addresses without credentials in them. It opens a new tab through a detached `a[target=_blank][rel="noopener noreferrer"]`; the test checks that `window.opener` is null.
      - Delete: asks 'Delete the password of <name>?' with 'It is deleted on all your devices.' when synced, else 'This cannot be undone.'; toast 'Password deleted'.
  - **Note row**: the title, then 'Note'.
    - Copy copies the text ('Note copied').
    - Options: Edit, and Delete, which asks 'Delete the note “<title>”?'.
  - **Add and Edit** use `ui/editor.js`:
    - login fields: Name, Website (url), Username, Password (type password, autocomplete new-password), Note (textarea); note fields: Title, Note.
    - checks: 'Give it a name, or the address of its website.', 'Fill in the password.', 'Write the note, or give it a title.'
    - Edit keeps what the editor does not show (totp, env).
    - toasts: 'Password saved', 'Note saved'.
    - Delete in the editor asks the same question. The focus then goes to the next row's ⋯, or to + Add.
  - Empty line: 'No saved passwords. Add one, or import them from another password manager.'
  - A row whose item was deleted meanwhile on another device says 'It is no longer saved.' and the page redraws.
- **Safety** (section `vaultSafety`): three switches, each saved through **saveSetting**, so the foot shows 'Saved: …' with Undo.
  - `#vaultAskPass` 'Ask for my passphrase before showing or copying a password', with 'Once typed, it is not asked again for 5 minutes.'
  - `#vaultClearClip` 'Clear the clipboard after copying', with 'After 30 seconds.'
  - `#vaultWarnSend` 'Warn before sending a password in a message', on.
  - **S.vaultOpts is lazy**: it is created the first time a switch is used and holds only what was switched; the defaults live in vault.js. It syncs like the other settings.
  - Row 'Where they are kept': 'In this browser and on your Sleutel server, encrypted with your passphrase. Never sent to an AI service.', with `#vaultWhere` **Security**, which runs `openSettingsAt('lockRow')`.
- `holds` lists the ids each box draws, so `openSettingsAt('vault-key-openai')` and similar find the page before it is filled.

### Passphrase check and clipboard
- When the switch is on and encryption is on, the passphrase is asked before Show, Copy and Edit. The check is the one ui/lock.js makes (`unseal(S.lock.check, await deriveKey(pass, S.lock.salt))`), and lock.js is not changed.
- The question is a small modal: `dialog#vaultCheck`, title 'Type your passphrase', a passphrase field, the help line, Cancel, and a button named after the action (Show, Copy or Edit).
  - A wrong passphrase gives 'That passphrase does not unlock the vault.'
  - Cancel and Esc copy nothing and leave Settings open.
- Once the passphrase is typed, it is not asked again for 5 minutes. The grace is tied to the current vault key, so Lock now ends it.
- **Clipboard**: with the switch on, the clipboard is emptied 30 s after a copy, unless something newer was copied. If the browser refuses because the page is in the background, it is emptied on the next window focus.
- Where `navigator.clipboard` is missing, copying falls back to execCommand. If that fails, the toast says 'Could not copy: the browser did not allow it.'

### Saved passwords only through core/passwords.js
- vault.js uses only `canKeep`, `listItems`, `putItem` and `dropItem`, and never names `S.passwords`.
- `test/unit/vault-safety.test.js` passes unchanged (12/12) and `test/ui/vault-safety.test.js` passes unchanged; the allow-list is untouched.

### features/services.js
- Each Your AI services row menu gets 'Show in Passwords & keys', which runs `openSettingsAt('vault-key-<p>')`. It sits after Show key (after Replace key for an added AI, after Change address for the local model), and only for a service whose key is kept.
- `replaceKey(p)` and `removeService(p)` are exported.
  - replaceKey now goes through openKeyFor; for an added AI it opens the key field under its row.
  - removeService also handles an added AI, through removeOwn.
- The exports `found`, `detectHarnesses` and `allHarnesses` are kept, as are the other exports.

### CSS (index.html, only under `/* ==== vault-page ==== */`)
`#setVault > .vault-search{margin:0 0 24px}` and `.vault-shown{display:block;margin-top:2px;user-select:all}`. I checked that every class vault.js uses has a rule: list-search, vault-search, sr, vault-shown, btn, btn-small, btn-primary, dlg, dlg-head, dlg-body, field, input, key-status, bad, help, dlg-foot.

### Tests (test/ui/vault.test.js, new)
The 7 tests the plan names, plus 'the pages logged no errors'.
- Device A's page clock is in the test's hand (Playwright `clock.install`), so 20 s, 30 s and 5 minutes pass at once. The clipboard is stubbed, and example.com is answered locally.
- Device B stays in the background until the sync test.
- All data is made up: example.com, `zq-made-up-*` passwords, `sk-test-*-made-up` keys.
- All 8 pass, in the full set and alone.

### Screenshots
40 PNGs in `ux/build/vault-page/`, at deviceScaleFactor 1: `{desk 1280x860, phone 390x844} × {dark, light}`, each with 10 shots:
- `-vault-off-top|passwords|bottom`: without encryption, with made-up keys
- `-vault-items-top|passwords|row-menu|shown|add-menu|bottom|check`: with encryption on, 4 made-up example.com logins and a note, the row menu, a shown password, the + Add menu, and the passphrase question

The script keeps `page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'))` and logged no page errors.

## Deviations, and why
1. **'Show in Passwords & keys' only where a key is kept.** The spec says every row. A service without its own key (Claude included through the site, or a local model without a key) has no row on Passwords & keys, so the line would lead nowhere.
2. **No Remove for the local model's key or connector tokens.** Models & keys has no 'remove key' for them, and nothing about a key may be done in two ways. Replace leads to where they are edited: `#fLocalKey` (openKeyFor('local') would open the address `#fLocal`), or the connector's editor.
3. **The passphrase check is written in vault.js.** It is the same check lock.js makes, because lock.js exports none and its `showUnlock` reloads the vault and cannot be cancelled. The `#vaultCheck` dialog is built in JS because index.html may only get CSS. See the suggestion for vault-lock below.
4. **The passphrase is also asked before Edit and before copying a note**, since both reveal the secret.
5. **'Import from a password manager…' is not in + Add ▾**; vault-move adds it (a comment marks the spot).
6. **Extra states:**
   - Without encryption, the passphrase switch is disabled ('Once encryption is on. …') and 'Where they are kept' starts 'Nowhere yet: …'.
   - Without sync it says 'In this browser, …'.
   - With encryption on but Sleutel locked, a 'Locked' row replaces the list.
   - A login without a username shows 'No username'.
7. **The Encrypt button presses the Encryption row's button**, so encryption starts exactly as on Security (lock.js exports no setPassphrase).
8. **The warn-before-send switch only stores the setting.** The send guard is vault-use's.

## Changed tests
- `test/ui/services.test.js`, 'Add an AI by its address: one on this computer is asked about first; what it lists is offered, its key goes only with its requests, and it can be removed' (line 227): the menu of Example AI expects `['Change address', 'Replace key', 'Show in Passwords & keys', 'Remove']`, because of the new menu line.
- `test/ui/services.test.js`, 'OpenRouter can be removed after its last model is taken out' (line 316): expects `['Replace key', 'Show key', 'Show in Passwords & keys', 'Remove']`, for the same reason.
- `test/ui/menus.test.js` (plus-menu-pills' file), 'Settings: the pages in their groups and what stands on each' (line 137): marked todo with the reason 'Passwords & keys now shows its two boxes, #setVault and #setPasswords (vault-page): its line is changed at the merge'. The real change is under Lines for the merge.
- New `test/ui/vault.test.js`: 8 tests.

## Files touched outside the package
- `web/app/features/connectors.js`: `function editConnector(c)` became `export function editConnector(c)`, plus one comment line, so Replace of a connector token opens the connector's own editor. No package in this wave owns this file. A later rewrite of connectors.js should keep the export.
- `test/ui/services.test.js`: the two expected menus above.
- `test/ui/menus.test.js`: the todo marker only.
- `index.html`: CSS under this package's marker, as the plan allows.

## compare.js
`node ux/compare.js ux/inventory-before.json ux/build/vault-page/inventory.json ux/build/vault-page/renames.json`. The renames file is unchanged; I added no renames. **Nothing is GONE**, so there is no user-button exception to make.
- **GONE (0).**
- **MOVED (26)**: the same 26 as on base. The only difference: `button Encrypt with a passphrase   settings: tab-privacy -> settings: tab-security, settings: tab-vault` (it is now on Passwords & keys as well).
- **NEW (52)**: the 45 of base, plus 7 on Passwords & keys:
  - `a Keys Sleutel uses`, `a Saved passwords` and `a Safety` (the page index)
  - `input:search Search keys and passwords`
  - `input:checkbox Ask for my passphrase before showing or copying a password`
  - `input:checkbox Clear the clipboard after copying`
  - `input:checkbox Warn before sending a password in a message`
- Counts: `settings: tab-vault: 0 -> 9`. The other counts are as on base. The inventory stack has no keys, so no key rows are counted.

## Checks (result lines)
- lint (`eslint -c split/eslint.config.js web/app`): `✖ 5 problems (0 errors, 5 warnings)`, the same 5 as on base (versions.js, providers.js, visuals.js, voice.js).
- arch: `# tests 10 # pass 10 # fail 0`.
- unit: `# tests 185 # pass 185 # fail 0`.
- api+runner: `# tests 496 # pass 491 # fail 0 # skipped 3 # todo 2`, the same as base.
- browser (`SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=2 test/ui/*.test.js`): `# tests 535 # pass 509 # fail 0 # cancelled 0 # skipped 1 # todo 25`.
  - Against base (527 / 502 / 1 / 24): +8 vault tests, and the menus test moved from pass to todo.
  - vault-safety and vault tests: all ok.

## Flaky tests
None. The whole browser set ran once with no failure and no timeout, so no test needed a second run.

## Unfinished
Nothing in the vault-page spec is left undone. The menus.test.js test waits for its line at the merge (below). Left for later packages, as planned: the send guard (vault-use), the import line (vault-move) and the sandbox secrets section (vault-use).

## 2a defects seen (not fixed, not needed by this package)
- `ui/settings-pages.js`: the door's flash selector (`closest('.set-row, .key-block, .svc-card, .svc-own-row, .svc-form, [data-part], .set-section')`) has no `.pn-row`, so a way in to a list row (such as `vault-key-openai`) flashes the whole section. `.set-list{overflow:hidden}` would also clip an outline on a row. The focus does land on the right row.
- `features/connectors.js`: the connector editor's Delete deletes without asking first.
- `ui/lock.js`: no exported passphrase check (only `showUnlock`, which reloads the vault and cannot be cancelled).

## Lines for the merge
1. **test/ui/menus.test.js** (plus-menu-pills), test 'Settings: the pages in their groups and what stands on each':
   - Drop the todo option, so the line reads again: `test('Settings: the pages in their groups and what stands on each', async () => {`
   - In its expected list, the Passwords & keys line becomes:
     `    ['Data & privacy › {lock} Passwords & keys', 'Passwords & keys: Every key and password Sleutel keeps, in one place. Never sent to an AI service.', '#setVault', '#setPasswords', foot],`
   - Tested in a scratch copy on this branch (`test/ui/zz-menus-merge.test.js`, removed afterwards, run with `--test-name-pattern`): 1 test, 1 pass.
   - If plus-menu-pills changed this test too, make the same two edits in its version.
2. No other package's file needs a change for this package. look's planned `confirmDialog(title, text, action, {danger, alt, cancel})` matches vault.js's `confirmDialog(title, text, 'Delete', { danger: true })`.
3. For later packages (not needed now):
   - **vault-use**: read the switch as `!(S.vaultOpts && S.vaultOpts.warnSend === false)`. S.vaultOpts only exists once a switch was used, so `S.vaultOpts.warnSend !== false`, as the plan writes it, would throw before that.
   - **vault-move**: append its 'Import from a password manager…' line to the `add` array in `itemsSection()` of features/vault.js.
   - **vault-lock**: if ui/lock.js gets an exported check, `opens()` in vault.js can call it instead of its own two lines. For example:
     `export async function passphraseOpens(pass) { try { await unseal(S.lock.check, await deriveKey(pass, S.lock.salt)); return true; } catch { return false; } }`


## Check

Verdict: fix

### Issues

- **must** web/app/ui/lock.js:53-58 (turnLockOff), now reachable because web/app/features/vault.js:340-356 lets the user add passwords
  If passwords are saved, Turn encryption off only says 'Your chats and keys will be stored readable again on this device.' It then deletes every saved password on every device. This device's storage keeps none. After its pull, the other device has the lock off and no items (probe v3: B items [], S.passwords null). This tab still holds them in memory: S.passwords keeps both, which breaks the package's keep 'no password exists while encryption is off'. They come back if encryption is turned on again before a reload; after a reload they are gone for good. Nothing tells the user. The vault-lock package adds the count, the red button and dropAllPasswords(), but it is not in this wave, and the builder named no merge lines for it.
  Fix: Before vault-page merges, add the vault-lock lines to turnLockOff as Lines for the merge (lock.js is not this package's file). Get const n = itemCount(). When n > 0, ask 'Your n saved passwords are deleted on all your devices…' with the red button 'Delete passwords and turn off' (Export first can wait for vault-move). On yes, call dropAllPasswords() before delete S.lock and saveSettings(). The other way is to merge vault-page together with vault-lock. Test: with two fake passwords, the question names them, and after yes they are not in memory, not in localStorage, and not on device B after its pull.
- **must** web/app/features/vault.js:346-351 (editItem onSave), with web/app/ui/editor.js:224 (valueOf trims every field)
  The password is trimmed before it is saved. A typed '  zq-made-up spaced  ' was saved as 'zq-made-up spaced'. A stored password with a space at either end lost the space when only the username was edited. The user sees 'Password saved', but Copy password later gives a different password, the site refuses it, and the original is gone.
  Fix: In onSave, read the field as typed, e.g. const pass = $('ed-pass').value. Use !pass.trim() for the 'Fill in the password.' check and save { ...(was || {}), ...v, pass, kind, name }. Another way is a trim: false option per field, added to ui/editor.js through Lines for the merge. Add a test to vault.test.js: a password with spaces at both ends copies back unchanged after Add, and after an Edit of only the username.
- **must** web/app/ui/settings.js:159 (emptyKeyFields empties only '#settings input.is-key, #settings input[type=password]'), with web/app/features/vault.js:340-356; #editor (index.html:1056) is outside #settings
  After a password is added, edited, or opened in Edit and then cancelled, the closed editor still holds it in #ed-pass. Lock now does not empty that field. With Sleutel locked, document.getElementById('ed-pass').value still returns the last password to anyone at the tab with the developer tools (probe: after Lock now, ed-pass is the only input holding a secret). This fails the task's check 'no password in the page after Lock now'. A connector token in #ed-token has the same gap, and it can now also be reached from the vault's Replace.
  Fix: Through Lines for the merge in ui/settings.js:159, also empty '#editor input[type=password], #editor input.is-key'. Or let vault.js empty ed-pass when its editor closes, after putItem and on cancel. Add a test to vault.test.js: after Add and Lock now, no input on the page holds the fake password.
- **should** web/app/features/vault.js:38, 44, 451 (DEFAULTS warnSend: true; switchRow('warnSend', ''))
  'Warn before sending a password in a message' is on by default, but nothing reads it until vault-use merges. No code outside vault.js reads S.vaultOpts. A user who pastes a saved password into a chat with a cloud service gets no warning, although the switch says one will come.
  Fix: Until vault-use merges, either leave the row out or show it disabled with a help line such as 'Comes with a later update'. The other way is to merge vault-page together with vault-use.
- **nit** web/app/features/vault.js:107-118 (copy)
  On an address without https there is no navigator.clipboard. Copy still works the old way, but 'Clear the clipboard after copying' clears nothing and says nothing, although its help says 'After 30 seconds.' Also, a copy made with the switch off does not bump copies. The timer of an earlier copy made with the switch on then wipes it.
  Fix: Move const n = ++copies above the opt('clearClipboard') check. Where navigator.clipboard is missing, say in the toast or in the switch's help that the clipboard cannot be cleared on this address.
- **nit** web/app/features/vault.js:288
  For the Anthropic key, the vault's menu says 'Remove', while Models & keys says 'Remove my key' when Claude is included (features/services.js:166,174). The same action has two names, and 'Remove' reads as if Claude itself goes away.
  Fix: Use the same label as menuOf: 'Remove my key' when p is 'anthropic' and claude.state === 'found'.
- **nit** web/app/features/vault.js:137
  A shown key or password goes into a code element with role=status, so a screen reader speaks the secret aloud. Each redraw within the 20 s (a save, a pull, a search) makes the live region again, and it can be spoken again.
  Fix: Drop the live role on the value and announce 'Shown for 20 seconds' once instead. The value stays readable in the row.

### Checker checks

I read GUI-RULES.md, the vault-page package in ux/plan.json and git diff base-2b...HEAD at f05a7e0. The diff touches 7 files: features/vault.js (rewritten), services.js, connectors.js (one export), index.html (CSS only under /* ==== vault-page ==== */), test/ui/vault.test.js (new), services.test.js (two expected menus) and menus.test.js (one test marked todo). I changed nothing in the worktree; git status is clean.

1 Spec: built as written. Deviations, each with a sound reason:
- 'Show in Passwords & keys' appears only on rows whose key is kept, because the others have no vault row.
- There is no Remove for the local key or connector tokens; they are removed where they are set.
- The passphrase check repeats the unlock check inside vault.js, because lock.js exports none.
- There is no Import line; that belongs to vault-move.
All seven named tests exist, plus a test that the pages logged no errors.

2 Nothing lost: inventory.js and compare.js against ux/inventory-before.json with build/vault-page/renames.json give GONE 0, MOVED 26 (same as base), NEW 52 (base 45 plus 7 on the vault page).

3 Correctness. My own probes are in ux/build/vault-page/verify (v1-secrets.js, v2-doors.js, v3-lock-off.js, v4-switches.js). They keep the localhost route abort and use only fake keys, example.com and made-up passwords. Results:
- No key or password appears in a URL, a toast, the console or a request to another service. No page errors.
- Hide removes the shown value.
- A locked Sleutel shows no key rows on this page, only the 'Locked' row.
- One store: a key replaced in Models & keys shows and copies on the vault page, and Remove here clears it in Models & keys.
- The doors from Models & keys land on the right row for Anthropic, own services and the local key.
- Replace and Remove of an own service from the vault work.
- The three switches save at once with the foot's note and Undo, are kept in this browser, survive a reload and reach the other device after a pull.
- Keyboard only works: + Add ▾, the row ⋯ and Shift+F10, Esc and Enter in the passphrase dialog, and focus returns after a delete.
- At 390x844 and 1280x860, in dark and light, a long shown key wraps with no sideways scroll (out/v1-*.png).
Three things failed: turning encryption off deletes passwords everywhere without warning (issue 1), passwords are trimmed (issue 2), and #ed-pass still holds a password after Lock now (issue 3).

4 Rules:
- The layers hold (arch 10/10).
- vault.js never names S.passwords; the vault-safety unit and UI tests pass with the allow-list unchanged.
- CSS is only under the package's marker.
- No new module, so no new preload line is needed.
- Tests were changed, not deleted.
- I checked the merge line for the menus.test.js todo (add '#setVault', '#setPasswords' to the Passwords & keys line) on a scratch copy: with it applied and the todo removed, the test passes.
- connectors.js gets one 'export' outside the package; the builder named it.

5 Runs:
- Lint: 0 errors, 5 warnings (same as base).
- Arch: 10/10. Unit: 185/185.
- API and runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo (same as base).
- vault.test.js: 8/8.
- vault-safety, services and menus together: 42 tests, 39 pass, 3 todo, 0 fail.
- The whole browser set, once, with --test-concurrency=2: 535 tests, 509 pass, 0 fail, 0 cancelled, 1 skipped, 25 todo. Base was 527 tests, 502 pass, 1 skipped, 24 todo; the difference is the 8 vault tests and 1 todo for the merge line. No timeouts and no flaky tests.

Two defects from wave 2a, which the builder already reported, also show in this package's flows; they are not counted above:
- The door's flash (ui/settings-pages.js:311) has no .pn-row in its selector, so the whole section flashes instead of the row.
- The connector editor's Delete (features/connectors.js:19) deletes without asking, and it can now also be reached from the vault's Replace of a token.

## Fix round

Commits: e5dfca2fec58143cbaede7eef464827b281100ad

### Fixed

- must 1 (turning encryption off left S.passwords in memory and the question named nothing): ui/lock.js is not this package's file, so the fix is a set of lines for turnLockOff under 'Lines for the merge'. The question gives the itemCount() and the button reads 'Delete passwords and turn off'; dropAllPasswords() runs before delete S.lock. The proof is the todo test 'turning encryption off with saved passwords says how many go, and deletes them here and on the other device', which passes 10/10 in a scratch copy that has the lines
- must 2 (the password was trimmed before save): vault.js editItem now reads $('ed-pass').value as typed, checks !pass.trim() and saves {...was, ...v, pass, kind, name}. Proof: test 'a password is kept as it was typed, and no field holds it once its editor closed or Sleutel is locked'
- must 3 (#ed-pass and #ed-token kept the secret after the editor closed, and Lock now did not empty them): vault.js forgetOnClose() empties the editor's fields when it closes, for the password and note editor and for the connector editor that Replace opens. Rows and their closures hold no key or password. Proof: the same test, plus a new token check in 'the keys Sleutel uses are listed with where they are used, and Replace opens Models & keys at the field'
- should 4 (the 'Warn before sending a password in a message' switch was read by nothing): the row is left out of Safety and 'vaultWarnSend' is gone from holds. DEFAULTS.warnSend and its SETTING entry stay for vault-use. Proof: test 'without encryption the page asks for it and keeps no password'
- nit 5 (copy and clearing the clipboard): ++copies now comes before the switch check, so an earlier timer never wipes a later copy. Without navigator.clipboard the switch's line and the toast say the clipboard cannot be cleared. Proof: test 'the passphrase is asked before showing when that is on'
- nit 6 ('Remove' against 'Remove my key'): services.js exports removeLabel(p), and both its own menuOf and vault.js keyRow use it. Proof: test 'the keys Sleutel uses are listed with where they are used, and Replace opens Models & keys at the field'
- nit 7 (the shown secret was a role=status live region): the role is gone, and a toast says 'Password/Key/Token shown for 20 seconds' once. Proof: tests 'with encryption on: add a password, copy it (toast), show it for 20 s, edit, delete after a question' and 'the keys Sleutel uses are listed with where they are used, and Replace opens Models & keys at the field'

### Rejected

- none

### Checks

```

lint (eslint web/app): ✖ 5 problems (0 errors, 5 warnings), the same as on base | arch: # tests 10 # pass 10 # fail 0 | unit: # tests 185 # pass 185 # fail 0 | api+runner: # tests 496 # pass 491 # fail 0 # skipped 3 # todo 2 | browser, whole set once at --test-concurrency=2: # tests 537 # pass 510 # fail 0 # cancelled 0 # skipped 1 # todo 26, exit 0, no timeouts | after that run, one assertion was added to vault.test.js and that file ran alone: # tests 10 # pass 9 # fail 0 # todo 1 | the scratch copy with the lock.js lines: vault.test.js 10/10 | compare.js: GONE 0, MOVED 26, NEW 51

```

### Fixer report

# vault-page: fix round

All 7 issues are fixed and none was rejected. One fix (must 1) is in a file this package doesn't own, so it waits for the merge (see **Lines for the merge**). Every check passes, nothing is GONE, and no test was flaky.

The work is one new commit, **e5dfca2**, on `gui-vault-page`, on top of the builder's f05a7e0 (base 8883fd3). It uses the given author and the two trailer lines. It changes three files: `web/app/features/vault.js`, `web/app/features/services.js` and `test/ui/vault.test.js`.

I confirmed each issue in the code or by running it. To show each new test fails without its fix, I ran it against the old code and against copies of the new `vault.js` with one fix taken out:
- **Old code:** tests 1, 2, 4 and 6 fail at the assertions of issues 4, 7, 7 and 5. Test 3 fails too, but only because test 2 left data behind.
- **One fix taken out (runs m1 to m4):** each fails at its own assertion.

The logs are in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-page/old-code-check/` (`vault-old.txt`, `m1.txt` to `m4.txt`).

## Fixed, issue by issue

**1. must: turning encryption off left the passwords in memory, and the question named nothing.**
- **Confirmed:** `turnLockOff` deletes `S.lock` but leaves `S.passwords`. Turning encryption on again before a reload brings them back.
- **Fix:** `ui/lock.js` is not this package's file, and the task says not to change it, so the fix is a set of lines under **Lines for the merge**:
  - The question says how many passwords go: "Your 2 saved passwords are deleted on all your devices, because they are only kept encrypted. …"
  - The button reads "Delete passwords and turn off".
  - On yes, `dropAllPasswords()` runs before `delete S.lock` and `saveSettings()`.
  - "Export first" can come with vault-move.
- **Test:** the new todo test "turning encryption off with saved passwords says how many go, and deletes them here and on the other device". With two fake passwords it checks:
  - the question and the button name;
  - the passwords are gone from memory (`'passwords' in S` is false) and from this browser's localStorage;
  - device B, after its pull, has encryption off, no items, no `passwords` key and nothing in localStorage;
  - turning encryption on again brings none back: "Saved passwords (0)".
- **With the fix applied:** in a scratch copy with the lines, the test file passes 10/10. The vault-safety unit test and the arch tests pass 22/22. `test/ui/core-events.test.js`, `test/ui/settings-save.test.js` and `test/ui/vault-safety.test.js` pass 39/39.
  - Files: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-page/merge-check/` (`vault.txt`, `unit-arch.txt`, `lock-users.txt`, `lock.diff`).

**2. must: the password was trimmed before it was saved.**
- **Fix:** `editItem` reads `$('ed-pass').value` as typed, checks `!pass.trim()` ("Fill in the password."), and saves `{ ...(was || {}), ...v, pass, kind, name }`. A note is unchanged.
- **Test:** the new test "a password is kept as it was typed, and no field holds it once its editor closed or Sleutel is locked".
  - A password with spaces at both ends survives Add, and Copy password gives it back exactly.
  - A password of only spaces is refused.
  - Cancel asks "Discard your changes?" and saves nothing.
  - An Edit of only the username keeps the password, spaces and all.
- **Run m1 (trimming put back):** fails with `+ 'zq-made-up spaced pass'` against `- '  zq-made-up spaced pass  '`.

**3. must: the closed editor kept the password in `#ed-pass` (and the token in `#ed-token`), and Lock now did not empty them.**
- **Fix:** I took the vault.js route. A new `forgetOnClose()` empties every field of the editor when it closes, whether saved, cancelled, deleted or closed with Esc.
  - It runs after `editItem` opens its editor, and after Replace of a connector token opens `editConnector`.
  - It ignores the late `close` event of an earlier editor while the new one's fields are still on screen.
- **Also:** rows and their closures no longer hold a key or password. Copy, Show and Edit read the value as it is kept when clicked (`keyOf`/`copyKey`, `now(x)`). A key that went meanwhile gives "It is no longer saved."
- **Tests:**
  - The same new test checks that no field holds the password after Save, after Cancel/Discard and after a plain open and close. Then Lock now: no field and no markup holds it, it isn't readable in localStorage, and after unlocking the item is back as it was.
  - In "the keys Sleutel uses…", after Replace of the github connector's token and Cancel, no field holds the token.
- **Runs:** m2 (`forgetOnClose` a no-op) times out at the first field check. m4 (`forgetOnClose()` taken out of Replace) times out at the token check, line 342.

**4. should: "Warn before sending a password in a message" was a switch that nothing read.**
- **Fix:** the row is left out of Safety, and `'vaultWarnSend'` is out of `holds`.
- `DEFAULTS.warnSend` (true) and its `SETTING` entry stay, so vault-use adds back one line (see **For later packages**).
- **Test:** "without encryption the page asks for it and keeps no password" now expects only `vaultAskPass` and `vaultClearClip`, and no "Warn before sending" text. The old code fails it.

**5. nit: clipboard clearing.**
- **Fix:** `++copies` now comes before the switch check, so a copy made with the switch off is never wiped by an earlier copy's timer.
- Without `navigator.clipboard`, the switch's line reads "After 30 seconds, on an https address. On this address the clipboard cannot be cleared." The toast reads "Password copied. On this address the clipboard cannot be cleared."
- **Test:** "the passphrase is asked before showing when that is on" gains three parts:
  - the later copy stays after 31 s (the old code ends with `''`);
  - the line and the toast without a clipboard;
  - the line comes back to "After 30 seconds." when the clipboard is back.

**6. nit: "Remove" here against "Remove my key" on Models & keys.**
- **Fix:** `services.js` exports `removeLabel(p)`: "Remove my key" for the Anthropic key when Claude is included, otherwise "Remove". Its own `menuOf` and vault.js `keyRow` both use it.
- **Test:** "the keys Sleutel uses…" checks that with Claude included the Anthropic row's menu is `['Show', 'Replace', 'Remove my key']`, then checks the question, the toast and the count.
- **Run m3 ("Remove" put back):** `+ 'Remove'` against `- 'Remove my key'`.

**7. nit: the shown value was a live region, so a screen reader read the secret out on every redraw.**
- **Fix:** the shown value is now a plain `code` element. A toast says once "Password shown for 20 seconds" (or "Key", or "Token").
- **Tests:** "with encryption on: …" waits for that toast and checks there is no `role`, no `aria-live` and no live parent. "the keys Sleutel uses…" waits for "Key shown for 20 seconds". The old code times out at both toasts (lines 166 and 317).

## Rejected
None.

## Changed tests
All are in `test/ui/vault.test.js`. Round 1's lines in `menus.test.js` and `services.test.js` are unchanged.

| Test | What changed | Why |
|---|---|---|
| without encryption the page asks for it and keeps no password | The warnSend switch is gone from the expected list; asserts no "Warn before sending" text | Issue 4 |
| with encryption on: add a password, copy it (toast), show it for 20 s, edit, delete after a question | Show password waits for its toast; asserts no live role | Issue 7 |
| a password is kept as it was typed, and no field holds it once its editor closed or Sleutel is locked | New test | Issues 2 and 3 |
| the keys Sleutel uses are listed with where they are used, and Replace opens Models & keys at the field | Show waits for its toast; token-field check after Replace and Cancel; "Remove my key" part | Issues 7, 3, 6 |
| the passphrase is asked before showing when that is on | Later copy kept; the no-clipboard line and toast | Issue 5 |
| turning encryption off with saved passwords says how many go, and deletes them here and on the other device | New test, **todo** until the lock.js lines are in | Issue 1 |

New helpers: `descOf`, `holding` and `kept`; `whereKept` now uses `descOf`. The header comment is extended.

## Files touched outside the package
None in this round. The builder's commit had touched `index.html`, `web/app/features/connectors.js`, `test/ui/menus.test.js` and `test/ui/services.test.js`; they are unchanged.

## Checks
| Check | Result |
|---|---|
| lint (`eslint web/app`) | ✖ 5 problems (0 errors, 5 warnings), as on base |
| arch | # tests 10, # pass 10, # fail 0 |
| unit | # tests 185, # pass 185, # fail 0 |
| api + runner | # tests 496, # pass 491, # fail 0, # skipped 3, # todo 2 |
| browser, whole set once, `--test-concurrency=2` | # tests 537, # pass 510, # fail 0, # cancelled 0, # skipped 1, # todo 26 |

- **Browser counts against base (527 / 502 / 24 todo):** there are 10 vault tests; the menus test is todo since round 1; the vault todo is new.
- **After the whole set**, I added the token-field assertion to "the keys Sleutel uses…". `vault.test.js` alone then gave: # tests 10, # pass 9, # fail 0, # todo 1. The scratch copy with the lock.js lines gave 10/10 with the same file.

## compare.js
Inventory and compare were run again into `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-page/`, with `renames.json` as the third argument.
- **GONE:** 0.
- **MOVED:** 26, the same as base. Among them, "button Encrypt with a passphrase" moves from `tab-privacy` to `tab-security` and `tab-vault`.
- **NEW:** 51, which is base's 45 plus six in `tab-vault`:
  - a Keys Sleutel uses
  - a Saved passwords
  - a Safety
  - input:search Search keys and passwords
  - input:checkbox Ask for my passphrase before showing or copying a password
  - input:checkbox Clear the clipboard after copying
- "Warn before sending…" is no longer among NEW. `count settings: tab-vault: 0 -> 8`.
- The 40 screenshots in the same folder were taken again (`shots-out.txt`).

## Flaky tests
None. Nothing failed, was cancelled or timed out in the whole set, so no second run was needed.

## Unfinished
- **Must 1** is complete only once the lock.js lines below are merged; until then its test stays todo.
- **"Export first"** in that question waits for vault-move.
- **The warnSend switch** waits for vault-use.
- **The menus.test.js line from round 1** is still todo until the merge.
- **The "shown for 20 seconds" toast:** like every toast raised from Settings on this base, it sits under the modal Settings, so it is neither seen nor read out. Look's toast-in-the-top-dialog change, in this wave, fixes that; nothing is needed here.

## Seen, not fixed
- **`features/connectors.js`:** the connector editor opened from + › Connectors keeps the token in `#ed-token` after it closes, and Lock now doesn't empty it. This was already so on base. Replace in Passwords & keys now empties it. A one-place fix for its owner would be to add `#editor input[type=password]` to the selector in `emptyKeyFields` (`ui/settings.js`).
- **Still open from round 1:**
  - the flash selector for links into a page lacks `.pn-row` and `.set-list{overflow:hidden}`;
  - the connector editor's Delete doesn't ask;
  - `lock.js` exports no passphrase check.

## Lines for the merge
1. **`web/app/ui/lock.js`:** add the import after the `core/secrets.js` import, and replace the first line of `turnLockOff`:
```js
import { dropAllPasswords, itemCount } from '../core/passwords.js';
```
```js
// Saved passwords are only kept encrypted (core/passwords.js): turning encryption off deletes them, here at once and, through
// the settings without a lock, on the other devices. The question says how many go; none is ever written readable.
async function turnLockOff() {
  const n = itemCount(), all = SYNC.on() || ACCT ? ' on all your devices' : '';
  const gone = !n ? '' : n === 1 ? `Your saved password is deleted${all}, because it is only kept encrypted. `
    : `Your ${n} saved passwords are deleted${all}, because they are only kept encrypted. `;
  const text = gone + 'Your chats and keys will be stored readable again on this device.';
  if (!(await confirmDialog('Turn encryption off?', text, n ? 'Delete passwords and turn off' : 'Turn off', { danger: true }))) return;
  dropAllPasswords();
  delete S.lock; app.vaultKey = null; localStorage.removeItem(LS_VAULT);
  // … the rest unchanged
```
   - `{ danger: true }` is the option of look's `confirmDialog` from this wave. On base it is ignored.
2. **`test/ui/vault.test.js`:** once line 1 is in, drop the `todo:` option of "turning encryption off with saved passwords says how many go, and deletes them here and on the other device".
3. **`test/ui/menus.test.js`** (from round 1, unchanged): in "Settings: the pages in their groups and what stands on each", drop the `todo` and make the Passwords & keys line:
   `['Data & privacy › {lock} Passwords & keys', 'Passwords & keys: Every key and password Sleutel keeps, in one place. Never sent to an AI service.', '#setVault', '#setPasswords', foot],`

## For later packages
- **vault-use:** once `chat/send.js` warns, add back `switchRow('warnSend', '')` after `clearClipboard` in `safetySection`, and `'vaultWarnSend'` to `passwordsSettings.holds`. The default is on: `opt('warnSend')`.
- **vault-move:** add "Export first" (look's `alt`) to the encryption-off question, opening `openSettingsAt('vaultExport')`, and add Import to the `add` of `itemsSection`.
- **vault-lock:** an idle lock while an editor is open would keep what was typed. Lock should close or empty `#editor` as well.

