# vault-use

## Build

Commits: 79209f1 Sandbox secrets, and a question before a saved password is sent (branch gui-vault-use, on base-4 bae6b0b)

## vault-use: Sandbox secrets and the send guard

Commit **79209f1** on `gui-vault-use`, on base-4 (bae6b0b). 16 files changed, 927 lines added and 68 removed.

### What was built, by part of the spec

**Sandbox secrets section** (`web/app/sandbox/secrets.js`, which fills `#setSecrets` in Settings › Passwords & keys)
- **States:**
  - Without the server it says "Sandbox secrets need the Sleutel server."
  - Without encryption it says "Sandbox secrets need encryption" and shows an **Encrypt with a passphrase** button (`#secretEncrypt`), which uses the encryption row in Security.
  - While locked it says "Locked" and asks to unlock.
  - Otherwise it shows the list.
- **List:**
  - The head shows the count and a `+ New secret` button (`#secretNew`).
  - Each row has id `secret-<id>` and a ⋯ button with id `secret-<id>-more`.
  - The line under a name says where the secret goes: All environments, Only “Default”, Only “<env>”, or an environment that no longer exists.
  - A secret that reaches an environment with the open internet shows an **Open internet** warning badge.
  - The page search finds rows by name and by where they go.
- **Editor:**
  - **Name** follows the rule for variables: `/^[A-Za-z_][A-Za-z0-9_]{0,63}$/`.
  - **Value** is hidden and holds at most 8000 characters. Edit never shows it; left empty, the old value stays.
  - **Give it to** offers All environments, Default, or one environment.
  - The note says the value is hidden as `[secret NAME]` and that the limit is 50 variables.
  - A duplicate name for an environment that a secret of that name already reaches is refused.
- **Messages and focus:** Add, save and delete each show a message. Delete asks first, with a red button. Every action works on the secret's id at the moment it is pressed. Focus comes back after the page is drawn again.

**The command's environment** (`web/app/sandbox/envs.js`)
- `runEnv(e, knows)` returns the variables plus the secrets of that environment, looked up by the environment of each command, never through envOfChat.
- It refuses more than 50 variables or more than 64 KB, with the count and what the user can do.
- Also: `secretNames`, `allSecrets`, `hideSecrets`. An imported environment's approval setting is kept only when it is stricter than the setting for all environments.
- `tool.js` and `terminal.js` both use this one helper.

**Hiding secrets** (`web/app/sandbox/tool.js` and `terminal.js`)
- Before the model or the screen sees stdout, stderr or the log, every secret, also in base64, is replaced by `[secret NAME]`.
- The sandbox hint tells the model the names of its environment's secrets.
- There is no new envOfChat use in `tool.js`.

**Files** (`tool.js`)
- Attached files go in batches of at most 30 files and 20 MB per request.
- A file over 20 MB is not sent: the model gets a note and the step shows a line. The files after it still go.
- Files already sent are known by a signature of their content, so the next command sends none of them again.

**Terminal**
- Enter while a command runs no longer stops it.
- A refused environment says "the command was not run".

**Wording**
- Agent programs say to add the key as a sandbox secret, with a **Sandbox secrets** button.
- The Variables help points to sandbox secrets.
- An imported environment's note says when it asks before a command, also when the file asked for less than the setting for all environments.

**Send guard** (`web/app/chat/send.js`)
- A message that holds a saved password or a key Sleutel uses asks first: "Send a saved password?" or "Send a key?". Cancel keeps the text and focus; **Send anyway** sends it.
- It is skipped when `S.vaultOpts.warnSend === false`.
- `mayGoOut(text)` is exported and also guards an edited question (`ui/versions.js`).

**Privacy mask**
- An interrupted masked reply is kept with the real values: a `toJSON` on the message is set while it streams and removed after.
- The name and notes of the environment told to the model are scanned for names.

**Approval on import**
- `importEnv` keeps the file's approval only when it is stricter than the setting for all environments, and the import note says which applies.

**CSS:** none needed. The `vault-use` marker block in `index.html` is empty.

**main.js:** no lines needed. `secretsSettings` is already registered.

### Deviations and why
- **Masking:** every saved secret is hidden in all output, not only the environment's own, because a shared workspace or file can hold another environment's secret. Variables still come per command environment.
- **64 KB limit:** a refusal for 64 KB of variables was added next to the 50-variable one, because the runner refuses that size anyway.
- **Wording:** "Send a key?" for keys. For a model on the user's own machine the question names "the model server you set up".
- **Edited questions:** the guard also runs on an edited question (`ui/versions.js`); otherwise editing bypassed it.
- **Editor:** Edit never shows a stored value, and a duplicate name for an overlapping environment is refused.
- **Display:** the "Open internet" badge, and the row wording when the server is missing.
- **Safety switch:** the `warnSend` switch is left to "Lines for the merge" (`features/vault.js` is not in the package).
- **Not covered:** the guard does not check scheduled task prompts, or Retry of text that was already sent.
- **Search:** I checked whether drawing the secrets again drops the page search. It does not: `refreshPart` draws the whole page and Saved passwords, drawn after this section, applies the search again. I added only a test check, no code.

### Tests changed
- `test/ui/vault-use.test.js` (new, package), 15 tests:
  - attached-file signature
  - mask reads the environment's notes and name
  - interrupted masked reply kept with real values
  - import approval rule
  - needs encryption and the server; list, editor, delete, search
  - send guard, including the edit box
  - Safety switch (todo)
  - a secret reaches the run's variables but never Copy as JSON
  - the model sees `[secret NAME]`
  - too many variables
  - terminal Enter
  - import note when the file asked for less
  - 35 files in batches
  - a file over 20 MB
  - no page errors
- `test/ui/computer-page.test.js` 'Agent programs: what an environment brings and what Look for agent programs finds': new note text and button.
- `test/ui/env-editor.test.js`:
  - 'Import of Copy as JSON round-trips': the note now says "It asks you before every command."
  - 'More: limits, start script and variables is folded away…': the help text points to sandbox secrets.
- `test/ui/menus.test.js` 'Settings: the pages in their groups and what stands on each': adds `## Sandbox secrets: #setSecrets`.
- `test/ui/settings-doors.test.js` 'a door whose target is absent falls back to its section, then to the top of its page': `secret-*` is drawn now, so it uses `idleLock` (Security page).
- `test/ui/vault.test.js`:
  - 'without encryption the page asks for it and keeps no password': the index has "Sandbox secrets".
  - 'search finds keys and passwords': the empty line of the secrets list stays while searching.
- `test/ui/vault-move.test.js` 'import asks for encryption first, previews, and imports the checked items': the index has "Sandbox secrets". This was the real failure in the full run; the 8 vault-move failures after it only followed from it.

### Files touched outside the package
- `web/app/features/python.js`: `fileSig` and lazy file bytes (backlog item: attachments decoded on every command). `tool.js` needs the signature to send each file once.
- `web/app/ui/versions.js`: an edited question goes through `mayGoOut`.
- The six test files above, whose expectations follow the new section and wording.

### compare.js (vs base-4)
```
GONE: in no screen any more (0)
MOVED or also elsewhere (54)      (identical to base-4)
NEW (130)                         (base-4: 129; extra: "a Sandbox secrets   (in: settings: tab-vault)")
count settings: tab-vault: 0 -> 13
```

### Checks
- lint: 0 errors, 4 warnings (the same as base-4)
- arch: 10 pass
- unit: 267 pass
- api + runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo
- browser whole set, concurrency 2: 938 tests, 923 pass, 12 fail, 1 skipped, 2 todo
  - vault-move.test.js: 9 failures; after its test fix, 10/10 alone
  - topbar.test.js: 1 failure, flaky; 7/7 alone
  - vault.test.js: 2 failures, flaky; 10/10 alone
- vault-use.test.js final: 15 tests, 14 pass, 0 fail, 1 todo
- merge check (scratch copy with the lines below applied and the todo removed; vault-use + vault): 25 pass, 0 fail
- screenshots: 28, in `scratchpad/ux/build/vault-use/shots/` (desktop and phone, dark and light: secrets-off, secrets-list, secrets-new, secrets-row-menu, secrets-delete, send-question, agents-note); no page errors

### Flaky tests
- topbar.test.js 'on a phone, Rename from the title opens the list over the chat and closes it after the new name'
- vault.test.js 'a password added on one device shows on the other after a pull'
- vault.test.js 'turning encryption off with saved passwords says how many go, and deletes them here and on the other device' (fails only after the one above)

The security.test.js test that is known to be flaky on base passed this time.

### Not finished
- The Safety switch, until the lines below are merged.
- Scheduled task prompts and Retry of already-sent text are not checked by the guard.
- **For SYNC (not mine):** `core/local.js` `withoutFiles` copies each message with `{...m}`, which skips its `toJSON`. Fix: `m.toJSON ? m.toJSON() : m` before spreading (`patches/f3-fix-local-on-bae6b0b.diff`).

### Lines for the merge
`web/app/features/vault.js` (file: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-use/merge-vault.diff`):
```diff
-// warnSend has no switch on the page yet: the warning before a password is sent in a message comes later, with
-// chat/send.js, and until a message is checked no switch may say that it is (see safetySection).
+// warnSend: chat/send.js asks before a message that holds a saved password or a key goes out (core/passwords.js secretIn).
 const DEFAULTS = { askPassphrase: false, clearClipboard: false, warnSend: true };
@@
-// The switch of the warning before a password is sent (warnSend) joins these once a message is checked for one.
 function safetySection() {
@@
     switchRow('clearClipboard', navigator.clipboard ? 'After 30 seconds.' : `After 30 seconds, on an https address. ${NO_CLEAR}`),
+    switchRow('warnSend', 'Sleutel asks before a message that holds one of your saved passwords or keys goes to an AI service.'),
@@
-  holds: [/^vault-item-/, 'vaultAdd', 'vaultEncrypt', 'vaultAskPass', 'vaultClearClip', 'vaultWhere', 'ss-vaultItems', 'ss-vaultSafety'] };
+  holds: [/^vault-item-/, 'vaultAdd', 'vaultEncrypt', 'vaultAskPass', 'vaultClearClip', 'vaultWarnSend', 'vaultWhere', 'ss-vaultItems', 'ss-vaultSafety'] };
```
`test/ui/vault.test.js` at about line 102 (file: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-use/merge-vault-test.diff`):
```diff
-  // Safety: the passphrase switch waits for encryption. No switch promises a warning before a password is sent while no
-  // message is checked for one.
-  assert.deepEqual(await switches(), [['vaultAskPass', false, true], ['vaultClearClip', false, false]]);
-  assert.ok(!(await page.evaluate(() => document.getElementById('setPasswords').innerText)).includes('Warn before sending'));
+  // Safety: the passphrase switch waits for encryption; the warning before a password is sent in a message is on.
+  assert.deepEqual(await switches(), [['vaultAskPass', false, true], ['vaultClearClip', false, false], ['vaultWarnSend', true, false]]);
```
`test/ui/vault-use.test.js`: remove `, { todo: 'needs the Lines for the merge in features/vault.js, where the switch is drawn' }` from 'the switch in Safety turns the question before sending off and on'.

`main.js`: nothing.

The script that checks these lines: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/vault-use/merge-check.sh` (25/25 pass).

## Check

Verdict: "fix"

- **must** web/app/sandbox/tool.js:239-274 (blocked 239-240, 251-252, 264, 271; files 272, 274); web/app/sandbox/terminal.js:84
  Only stdout, stderr and log are masked (line 196, r = hide(...)). The refused-hosts list (r.blocked) and the /workspace/out file paths (r.files) are not masked. My probe (verify/probe-leaks.test.js, pretend key LOW_KEY='zqlowersecretvalue0001') confirmed two leaks. (1) `echo hi > "/workspace/out/$LOW_KEY.txt"`: the tool result sent to the AI service contains 'zqlowersecretvalue0001.txt (3 bytes)', and the value also shows on the files button and is stored in the chat (msg.sandboxFiles). (2) In a limited-network environment, `curl https://$LOW_KEY.example.com`: the model gets 'Note: the network list of this environment refused: zqlowersecretvalue0001.example.com', and the step note on screen shows it too. The setup-failure path (252) and its st.note (251) have the same hole. The terminal's files list (terminal.js:84) shows the raw path. For the person: a saved sandbox secret is sent to the AI service and stored in plain text in the chat, which the package exists to prevent.
  
  Fix: In sandboxTool, right after the run, pass every blocked host and every file path through hideSecrets(…, secrets). Do this before blockedNote, notes, st.note, msg.sandboxFiles and the tool-result text are built. Simplest is to also run the final string given to masked() through hideSecrets. For downloads, keep the real path out of the stored message: store the masked path, and let sandboxFilesEl show a masked entry as not downloadable, or download it by index. In terminal.js:84, mask the path label too. Add two cases to test/ui/vault-use.test.js: a file named after the secret, and a refused host holding the secret. Each should assert the value is not in the tool result, on screen, or in the stored chat.
- **should** web/app/ui/versions.js:44-45
  The 'Send a saved password?' question (mayGoOut) comes before the app.streaming check. If a person edits a question while a reply is streaming, they answer 'Send anyway' and are then told 'Wait until the reply is finished', and the edit is not sent. They are asked again on the next try.
  
  Fix: Move `if (app.streaming) { toast(...); return; }` above the mayGoOut call, as submit in chat/send.js does (guard after the ready/model checks).
- **nit** web/app/chat/send.js:61
  For a local model the question reads 'It would go to Local model, the model server you set up.' (confirmed in verify/probe-ui.txt). That is a capital L in mid-sentence and repeats itself.
  
  Fix: Use `your local model (${p.name})` or simply 'your local model server' when p.onDevice.
- **nit** web/app/sandbox/secrets.js:23-27, 58
  A secret with no env (for example an import without sleutel:env) is listed as 'Only an environment that no longer exists' (confirmed in the probe). The editor's select offers 'An environment that no longer exists' for it. That is untrue, and the person cannot tell why commands do not get the secret.
  
  Fix: In givenText, when !x.env, return 'No environment yet: choose one'. In openEditor, preselect DEFAULT_ENV or a blank choice instead of a gone-environment option.
- **nit** web/app/sandbox/secrets.js:100-101, 111
  deleteRow/deleteSecret build the question 'Delete NAME?' from the object captured when the row was drawn, not from kept(x). If the secret was renamed on another device and synced, the question names the old name.
  
  Fix: Use the name of the secret that kept(x) returns in the confirmDialog text.
- **nit** web/app/sandbox/secrets.js:120
  The 'Open internet' badge explains the risk only in a title tooltip. Keyboard, touch and screen-reader users never get 'A command there can send what it reads anywhere on the internet.'
  
  Fix: Put the sentence in the row's detail text or an aria-describedby note, and keep the title as extra.
- **nit** web/app/sandbox/secrets.js:130
  encrypt() presses #lockRow[data-lock=off] button.btn-primary and has no fallback. If that row or button is not drawn (another settings page is open, or the markup changed), the 'Turn on encryption' button does nothing. vault.js falls back to openSettingsAt('lockRow').
  
  Fix: If the button is not found, call openSettingsAt('lockRow') as vault.js does.

### Checks

Worktree gui/vault-use @79209f1, diffed against base-4 (bae6b0b). I changed nothing in the worktree. Scratch files are in ux/build/vault-use/verify/.
1 Spec: built as written. These deviations are accepted as sound: masking every saved secret rather than only the command environment's; a separate 64 KB message; the 'Send a key?' wording; the guard also on edited questions; the warnSend switch left to the Lines for the merge (merge-vault.diff / merge-vault-test.diff / merge-check.sh looked at and they look sound; one vault-use test is todo until then).
2 Nothing lost: inventory.js + compare.js against ux/inventory-before.json with ux/build/vault-use/renames.json: GONE 0, MOVED 54 (same as base-4), NEW 130 (base 129 + 'Sandbox secrets' in tab-vault), tab-vault count 11 to 13 (verify/compare.txt).
3 Correctness: the leak probe confirmed the must (verify/probe-leaks.txt). The UI probe (verify/probe-ui.txt) passed: rows sorted; the Shift+F10 menu gives Edit/Delete; Delete from the editor asks 'Delete BBB_KEY? | Commands no longer get it.' and the focus goes to the next row's ⋯; a row whose secret was deleted elsewhere gives the toast 'This secret was deleted meanwhile.' with the focus on New secret; no page errors. The probe also confirmed the no-env wording and the local-model wording nits. The builder's screenshots (desk dark list, phone light list, phone dark new, desk light send question, phone dark agents note) look fine at 390x844 and 1280x860 in both themes.
4 Rules: own files only; CSS only under its marker; layers pass arch; tests were changed (computer-page, env-editor, menus, settings-doors, vault-move, vault), none deleted; new behaviour is tested in test/ui/vault-use.test.js (15 tests) and in a unit sig test; pretend keys only.
5 Runs: lint 0 errors, 4 warnings (same as base); arch 10 pass; unit 267 pass; api + runner spec/egress 504 tests: 499 pass, 0 fail, 3 skipped, 2 todo; vault-use.test.js alone with the runner: 14 pass, 0 fail, 1 todo. The whole browser set (concurrency 2, load average around 16) was still running when I had to report: 531 ok and 0 'not ok' so far of about 938 tests (verify/full.txt), so no flaky test is named yet. Not this package's, noted for the merge: lock.js:154-156 turnLockOff counts sandbox secrets as 'saved passwords'; sandbox/settings.js:283 shows the Running now setup log unmasked; sweep's thread.js expects versions.js to set box.question, and vault-use also edits versions.js editMessage, so the merge must combine the two.

## Fix round

Commits: 07ca259e27de68a7f84f005023504add363b0854

Rejected: []

# vault-use: Sandbox secrets and the send guard (with the fix round)

Branch `gui-vault-use`, on base-4 (bae6b0b):
- Builder's commit: **79209f1**.
- Fix-round commit: **07ca259**.

Together they change 16 files: 1083 lines added and 69 removed.

## What was built, by part of the spec

**Sandbox secrets section** (`web/app/sandbox/secrets.js`, which fills `#setSecrets` in Settings › Passwords & keys)
- **States:**
  - Without the server: "Sandbox secrets need the Sleutel server."
  - Without encryption: "Sandbox secrets need encryption" and **Encrypt with a passphrase** (`#secretEncrypt`). This presses Security's Encryption row. *Fix round:* when that row cannot be pressed, it opens Security at `lockRow`.
  - Locked: "Locked".
  - Otherwise: the list.
- **List:**
  - The head shows the count and `+ New secret` (`#secretNew`).
  - Each row has id `secret-<id>` and a ⋯ button with id `secret-<id>-more`.
  - The line under a name says where the secret goes: All environments, Only “Default”, Only “<env>”, an environment that no longer exists, or (*fix round*) "No environment yet".
  - The **Open internet** badge marks a secret that reaches an open environment. *Fix round:* its meaning also stands in a note under the list.
  - The page search finds rows by name and by where they go.
- **Editor:**
  - Name follows `/^[A-Za-z_][A-Za-z0-9_]{0,63}$/`.
  - Value is hidden, at most 8000 characters, and never shown. Left empty, it keeps the old value.
  - **Give it to** offers All environments, Default, or one environment. *Fix round:* a secret with no environment yet keeps "No environment yet" until another choice is made.
  - A duplicate name for an overlapping environment is refused.
- **Messages and focus:** add, save and delete each show a message. Delete asks first, with a red button. Every action works on the secret's id. *Fix round:* Delete names the secret as it is called now. Focus comes back after a redraw.

**The command's environment** (`web/app/sandbox/envs.js`)
- `runEnv(e, knows)` gives the variables plus the secrets of the environment of each command, never through envOfChat.
- It refuses more than 50 variables or more than 64 KB.
- It also exports `secretNames`, `allSecrets` and `hideSecrets`. *Fix round:* `allSecrets` also lists each value in lowercase.
- `tool.js` and `terminal.js` share this one helper.

**Hiding secrets** (`tool.js`, `terminal.js`)
- Every secret, also in base64, shows as `[secret NAME]` before the model or the screen gets it.
- *Fix round:* this now covers everything a command can return, through the new `hideRun(r, list)`: stdout, stderr, log, the server's notes, refused hosts and file names.
- The sandbox hint tells the model the secret names.

**Files**
- At most 30 files and 20 MB per request.
- A file over 20 MB is not sent, and the model and the step are told.
- Files are known by a content signature and sent once.

**Terminal**
- Enter no longer stops a running command.
- A refused environment says "the command was not run".

**Wording**
- Agent programs point to sandbox secrets, with a button.
- The Variables help points to sandbox secrets.
- The import note says when the environment asks before a command.

**Send guard** (`chat/send.js`)
- "Send a saved password?" / "Send a key?" with **Send anyway**. Cancel keeps the text.
- It is skipped when `warnSend === false`.
- `mayGoOut` also guards an edited question. *Fix round:* the edit first says to wait while a reply streams. For a model on the user's own server the question now says "your local model, the model server you set up".

**Privacy mask**
- An interrupted masked reply keeps the real values, through a non-enumerable `toJSON` while it streams.
- The environment's name and notes are read for names.

**Approval on import:** the file's setting is kept only when it is stricter.

**CSS and main.js:** none. The note under the list uses the existing `pn-note` class.

## Deviations and why
All of these are the builder's, unchanged:
- Every saved secret is masked in all output, because a shared workspace or a file can hold another environment's secret.
- A 64 KB limit was added, because the runner refuses that size anyway.
- The guard also runs on edited questions.
- The Safety switch is left to the Lines for the merge.

Fix round:
- A file whose name holds a secret is stored only under its masked name. Its real path lives in a page-memory WeakMap, so it downloads while the page is open. After a reload or a sync the page says "The name of this file holds a sandbox secret, which Sleutel does not keep. Ask Sleutel to give the file another name, then download it."
- I chose this over storing the real path, because the chat is stored and synced.

## Tests changed
- `test/ui/vault-use.test.js` (package):
  - The builder added 15 tests: signature; mask reads the environment's notes and name; interrupted masked reply; import approval; encryption/server/list/editor/delete/search; send guard; Safety switch (todo); a run's variables but never Copy as JSON; model sees `[secret NAME]`; too many variables; terminal Enter; import note; 35 files in batches; a file over 20 MB; no page errors.
  - **Fix round, 'a sandbox secret needs encryption and the server' gains:**
    - the encrypt fallback to Security;
    - the Open-internet note under the list;
    - a secret with no environment (row text, editor choice, Save keeps it);
    - Delete after a rename on another device names RENAMED_KEY.
  - **Fix round, 'a saved password typed into a message asks before sending…' gains:** the wording for a local model.
  - **Fix round, new test:** 'an edited question sent while a reply is written says to wait first, without asking about the saved password in it'.
  - **Fix round, new runner test:** 'a secret in the name of a file a command left, or in a host the network list refused, is hidden too'. It covers:
    - the file result and its button;
    - the download under the shown name;
    - a JSON copy of the chat, which gives the toast;
    - the refused-host note to the model and in the step;
    - the terminal, for both a refused host and a file;
    - a setup script that fails on a refused host.

    In each case the value (also in lowercase) is absent from model requests, the page HTML and `__sl.chats`.
- Changed by the builder, not touched in the fix round:
  - `computer-page.test.js` 'Agent programs: …' (note and button).
  - `env-editor.test.js`:
    - 'Import of Copy as JSON round-trips' (note);
    - 'More: limits, start script and variables is folded away…' (help text).
  - `menus.test.js` 'Settings: the pages in their groups…' (`## Sandbox secrets: #setSecrets`).
  - `settings-doors.test.js` 'a door whose target is absent falls back…' (uses `idleLock`).
  - `vault.test.js`:
    - 'without encryption the page asks for it…' (index);
    - 'search finds keys and passwords' (empty line stays).
  - `vault-move.test.js` 'import asks for encryption first…' (index).

## Files touched outside the package
- `web/app/features/python.js` (builder): `fileSig` and lazy file bytes.
- `web/app/ui/versions.js`:
  - builder: an edited question goes through `mayGoOut`;
  - fix round: the streaming check now comes before it.
- The six test files above (builder).

## compare.js (vs inventory-before, with renames.json)
```
GONE: in no screen any more (0)
MOVED or also elsewhere (54)
NEW (130)          (includes "a Sandbox secrets   (in: settings: tab-vault)")
count settings: tab-vault: 0 -> 13
```
This is identical to the builder's run.

## Checks (fix round, final code)
- lint: 0 errors, 4 warnings (same as base-4)
- arch: 10 pass
- unit: 267 pass
- api + runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo
- browser whole set, concurrency 2: 940 tests, 935 pass, 2 fail, 1 skipped, 2 todo. Both failures were timeouts and both files pass alone:
  - env-editor.test.js 16/16;
  - security.test.js 18/18.
- vault-use.test.js: 17 tests, 16 pass, 1 todo
- merge check (`ux/build/vault-use/merge-check.sh`: Lines for the merge applied, todo removed):
  - vault-use 17/17, including the Safety switch test;
  - vault.test.js 2 known flaky failures under concurrency, and 10/10 alone.
- Screenshots: `scratchpad/ux/build/vault-use/shots/fix-{desk,phone}-{dark,light}-{secrets-list,secrets-edit-loose,reply-files,reply-files-toast}.png`, with no page errors.

## Flaky tests
- env-editor.test.js 'after the settings came back from the server, Save, Copy as JSON and Delete reach the environment': timed out in the full run, passes alone.
- security.test.js 'a chat that a notification names while Sleutel is locked opens once it is unlocked, in place of the one that was open': known to be flaky, passes alone.
- vault.test.js:
  - 'a password added on one device shows on the other after a pull';
  - 'turning encryption off with saved passwords…', which fails only after the one above.

  Both fail only under concurrency, in the merge check. The builder saw them too.
- topbar.test.js 'on a phone, Rename from the title…' (builder's run). It passed this time.

## Not finished
- The Safety switch waits for the Lines for the merge.
- The guard does not check scheduled task prompts, or Retry of text that was already sent.
- A file whose name holds a secret cannot be downloaded after a reload. This is by design, and the page says so.
- **For SYNC (not mine):** `core/local.js` `withoutFiles` spreads each message, which skips its `toJSON`. Use `m.toJSON ? m.toJSON() : m` first (`patches/f3-fix-local-on-bae6b0b.diff`).

## Lines for the merge (unchanged from the builder)
- `web/app/features/vault.js`: `ux/build/vault-use/merge-vault.diff`. It adds `switchRow('warnSend', 'Sleutel asks before a message that holds one of your saved passwords or keys goes to an AI service.')` in safetySection, adds `'vaultWarnSend'` to holds, and updates the comments.
- `test/ui/vault.test.js` at about line 102: `ux/build/vault-use/merge-vault-test.diff`. The switches now expect `['vaultWarnSend', true, false]`.
- `test/ui/vault-use.test.js`: remove the `{ todo: … }` from 'the switch in Safety turns the question before sending off and on'.
- `main.js`: nothing.

## Fix round
I confirmed all seven issues, either by a failing test or by the checker's probes, and fixed each one. None was rejected.

1. **must, secrets in refused hosts and file names.**
   - **Fix:** `hideRun` in `sandbox/tool.js` masks stdout, stderr, log, notes, blocked and file paths on every runner answer, through the `hide` used for every `sbxCall`. So blockedNote, the notes, `st.note`, `msg.sandboxFiles` and the tool text are built from masked data, on the setup-failure path too.
   - `allSecrets()` adds lowercase forms, because egress.js lowercases hosts.
   - The real path of a masked file stays in a WeakMap. `sandboxDownload` uses it and saves under the shown name; without it, it shows a toast.
   - `terminal.js` uses `hideRun`, so its refused line and files list are masked.
   - **Proof:** 'a secret in the name of a file a command left, or in a host the network list refused, is hidden too'. Before the fix it failed with `ZqHostMadeUp0007.txt (3 bytes)`. The checker's probe-leaks probes now pass.
2. **should, `versions.js` order.**
   - **Fix:** the streaming toast now comes before `mayGoOut`.
   - **Proof:** 'an edited question sent while a reply is written says to wait first…'. Before the fix it timed out on the question.
3. **nit, local model wording.**
   - **Fix:** "your local model, the model server you set up".
   - **Proof:** the local-model step in 'a saved password typed into a message asks before sending…'.
4. **nit, secret with no environment.**
   - **Fix:** "No environment yet" in the row and as the first choice in the editor, and Save keeps it.
   - **Proof:** the LOOSE_KEY part of 'a sandbox secret needs encryption and the server'.
5. **nit, Delete names the old name.**
   - **Fix:** the question and the toast use the current name, read by id.
   - **Proof:** the RENAMED_KEY part of the same test.
6. **nit, Open internet only in a tooltip.**
   - **Fix:** a `pn-note` under the list.
   - **Proof:** the pn-note assertion in the same test.
7. **nit, encrypt() without a fallback.**
   - **Fix:** `openSettingsAt('lockRow')`.
   - **Proof:** the fallback part of the same test, which failed before the fix.

**Checks:** as listed above.

### Checks

Results for the final code, except the full browser run (see the last line):
- lint: 0 errors, 4 warnings (same as base-4).
- arch: 10 pass.
- unit: 267 pass.
- api + runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo.
- browser whole set (--test-concurrency=2): 940 tests, 935 pass, 2 fail, 1 skipped, 2 todo.
  - The 2 failures were timeouts in files this round did not touch, and both files pass alone:
    - env-editor.test.js 'after the settings came back from the server, Save, Copy as JSON and Delete reach the environment': 16/16 alone.
    - security.test.js 'a chat that a notification names while Sleutel is locked opens once it is unlocked…' (known to be flaky): 18/18 alone.
- vault-use.test.js: 17 tests, 16 pass, 1 todo.
- merge check (Lines for the merge applied, todo removed):
  - vault-use 17/17;
  - vault.test.js had its 2 known flaky failures under concurrency, and 10/10 alone.
- compare.js: GONE 0, MOVED 54, NEW 130 (identical to the builder's).
- The full browser run started before one last change. That change moved the hideRun block above fileNotes' comment, with no change in behaviour. Lint and arch were run again after it. The vault-use tests in that run started after the move, so they ran against the final code.
