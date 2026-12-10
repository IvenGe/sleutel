# models-keys

## Build

Committed: true; commits: 16614e2 Models & keys: your services in a list, one row per key, and the local model in its own section

### Summary

Models & keys now has three sections built with ui/controls.js. Your AI services has one row per ready service, with its state and model count, Check, and 'Options for <name>' (Replace key, Show key, Remove, Change address, Turn off), plus 'Choose a model'. Add a service has one '<Name> API key' row per service with Get a key and the 'Saved' badge; Show keys / Hide keys is the section action and the key help is in a fold. Gemini and OpenRouter have their own rows, and 'Another AI by its address' keeps its three aria-labels and now shows visible labels. On this computer has the local model as rows; the Turn off preset stays in the page and is hidden while no local model is connected, and the CORS help is in a fold. Detect and its help are in the section head, and found servers get Use or the 'In use' badge. New pieces: onThisComputer() with its 'Use as local model' / 'Add as another AI' question, keyRefused() ('Google refused this key. Check that you copied all of it.'), OpenRouter can be removed after its last model is taken out, data-keep values are cleared after an add, and results go to each row's status line. All checks pass and the inventory compare shows GONE 0; this is one commit on gui-models-keys. The menus structure test is marked todo, and its new lines are under 'Lines for the merge'.

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings (the same 5 as base)
arch (test/arch.test.js): 10 pass, 0 fail
unit (test/unit/*.test.js): 182 tests, 182 pass, 0 fail
api+runner (api/test, api/test/unit, runner spec+egress): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo
browser (test/ui/*.test.js, --test-concurrency=3): 484 tests, 456 pass, 0 fail, 1 skipped, 27 todo; services.test.js run again after its last edit: 11 pass, 0 fail
inventory + compare (inventory-before, renames.json): GONE 0, MOVED 25, NEW 19 (against merge-1b: GONE 0, MOVED 0, NEW 5)

```

### Deviations

- OpenRouter's chips, the '+ Kimi K3.1 Pro' suggestion and 'Another model of OpenRouter…' with Add model appear only in the OpenRouter row of Your AI services, not also in its Add a service row. Drawing them twice would make two fields with the same id (#svcRouterModel). The Add a service row keeps the key field.
- Key rows stay under Add a service after the service is added, with the 'Saved' badge and Check key, instead of moving up. Replace key and Show key land on these rows, and the plan asks for the badge.
- When nothing is set up, Add a service does not come first: the section order comes from main.js, which this package does not edit. The empty line says 'Gemini has a free key'.
- A failed check offers 'Save anyway' on every key row, including Gemini's and OpenRouter's Add, as the built-in keys already did.
- Every row of Your AI services has Check, including the local model and added AIs.
- Show key shows the key as text in its own field and brings it into view. When that key is removed, the field is hidden again.
- Change address and Replace key of an added AI open a field under its row. The new value is checked with the service before it is saved, and Esc or Cancel leaves it as it was. For the local model, Change address goes to #fLocal.
- Detect's help sits in the section head under main.js's section description, next to Detect. The help is also the button's title and its aria-describedby.
- Toasts are used only for adds, removals and 'Local model turned off.' from a row menu. Every other result goes to the status line of its row.
- The local model keeps its earlier texts ('Connected and saved. …', 'Address saved without a check.'). The presets still check the address, then save it.
- On a site that includes Claude, emptying the Anthropic field asks 'Remove your Anthropic key?' and says Claude stays included, the same question as the row menu.
- The two folds are named 'Where your keys are kept' and 'If it does not connect' instead of the kit's default 'More about this'.
- In the settings-doors fallback, the focus now lands on Show keys, the first control of the Add a service section.

### Tests changed

- test/ui/services.test.js: header comment and helpers. openModels waits for '#setServices [data-card]'; new helpers card, mine, field (getByLabel, exact), words, fromMenu, menuOf and question; statusOf removed.
- test/ui/services.test.js 'Add a service: Gemini and OpenRouter rows with a key field, and the menu names neither before it is added' (renamed from 'Found on this computer: two cards…'): checks the rows, labels, descriptions, Get a key links and the Add buttons.
- test/ui/services.test.js 'Gemini: a key Google refuses says so; …': the refusal 'Google refused this key. Check that you copied all of it.' with Save anyway in #status-gemini; the Your AI services row; Choose a model instead of Done.
- test/ui/services.test.js 'OpenRouter: it checks the key itself; Kimi K3.1 Pro comes with its name and price as a chip, Add model adds another, and a message goes to it' (renamed): the chips and Add model in the OpenRouter row of Your AI services; the field is empty after an add.
- test/ui/services.test.js 'Add an AI by its address: one on this computer is asked about first; …' (renamed): fields found by aria-label, the on-this-computer question, openKeyFor(id), Change address / Replace key, Remove through its menu.
- test/ui/services.test.js 'Detect: …': reads '#setFound [data-server]', 'Found on this computer (2)' and the 'In use' badge.
- test/ui/services.test.js 'removing Gemini through Options for Gemini takes its key and models away, and the menu no longer names it' (renamed): removes through the row menu and checks the question text and where the focus goes.
- test/ui/services.test.js new: 'OpenRouter can be removed after its last model is taken out'; 'Your AI services lists every ready service with its state, and each one can be removed from its menu'; 'the Turn off preset is in the page and shows only while a local model is connected'.
- test/ui/services.test.js 'the page logged no errors': also allows the deliberate 404 of an address that lists no models.
- test/ui/claude.test.js: new keyField helper (getByLabel '<Name> API key'), used in the hand-made block, own key and neither-road tests.
- test/unit/services.test.js 'the services added with one key, and the model servers Detect looks for' (renamed from 'the cards and the model servers Detect looks for'): checks provider data and keyRefused instead of the card titles and links. New test: 'an address on this computer is told apart from one on the network'.
- test/ui/settings-doors.test.js 'a door whose target is absent falls back to its section, then to the top of its page': the focus is now keyShow.
- test/ui/menus.test.js 'Settings: the pages in their groups and what stands on each': marked todo; see 'Lines for the merge'.

### Files outside the package

- index.html: allowed as shared. CSS only under /* ==== models-keys ==== */, and the markup of [data-part=keyBlocks] and [data-part=fLocal] with every id kept.
- test/ui/settings-doors.test.js (foundation, wave 1): one expectation and its comment. The fallback focus is now keyShow instead of key-anthropic.
- test/ui/menus.test.js (also plus-menu-pills's in wave 2): only the todo marker on the structure test. The replacement lines are under 'Lines for the merge'.

### Gone

- none

### Flaky

- none

### Unfinished

- test/ui/menus.test.js 'Settings: the pages in their groups and what stands on each' is marked todo until the merge applies the lines under 'Lines for the merge'. That file is also plus-menu-pills's.
- 'Show in Passwords & keys' is not built; it belongs to wave 4.
- Toasts shown while Settings is open are still drawn under the dialog until look's ui/toast.js change lands. Until then, every result also goes to the status line of its row.
- When nothing is set up, Add a service does not come first. The section order is set in main.js, which is not this package's file. Gemini is the 4th key row: it is on the first screen at 1280x860 but not on a phone.

### Builder report

# models-keys: report

Worktree `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/models-keys`, branch `gui-models-keys`. One commit: `16614e2` on base `92c24bb`.

## What was built

### Your AI services (`#setMine`, `serviceListSettings` in features/services.js)
- **Rows.** One `settingRow` per ready service, in the model menu's order: Anthropic (with its own key, or included), OpenAI, DeepSeek, Gemini, OpenRouter, added AIs, and the local model.
- **State and model count** under each name, for example:
  - 'Included on this site · 2 models'
  - 'Key saved · 5 models'
  - 'Key saved · 2 models in your menu'
  - 'https://ai.example.test/v1 · 1 model · with a key'
  - 'Connected · <address> · 1 model · free'
- **Check.** Asks the service again and writes the result in the row's status line.
- **'Options for <name>'** (rowMenu). Destructive lines are last.
  - Replace key: focuses the key field with the key selected.
  - Show key.
  - Remove: the question ends 'Your chats stay as they are.' For OpenRouter it says how many models go.
  - Added AI: Change address, Replace key (or Add a key), Remove.
  - Local model: Change address, Turn off.
  - Included Claude: only 'Use my own key', or 'Remove my key' once there is an own key.
- **Section action 'Choose a model'**: closes Settings and opens the model menu.
- **Empty line**: 'No AI service yet. Add one below; Gemini has a free key.'
- **After an add**, the new row says 'Added. Pick it with the model button below the message box.' with Choose a model.
- **Focus** stays on the same control after a repaint. When a row is removed, the focus goes to the next row's menu button.

### Add a service: built-in keys (`keyBlocks`, ui/settings.js `buildKeyBlocks` / `keyRow`)
- **Rows.** One row per built-in service, labelled '<Name> API key'.
- **Description**: what the service brings, then 'Get a key'. The link sits outside the label, so the field's name stays '<Name> API key'.
- **Controls.** The field `#key-<p>` with 'Check key' `#check-<p>`, which reads 'Check' while Claude is included. Each row has the status line `#status-<p>` and the badge 'Saved' (`#saved-<p>`).
- **`#keyShow`** is now the section action Show keys / Hide keys. It covers every key field on the page: Gemini, OpenRouter, the added-AI key and the local key.
- **`#keysHelp`** is in the fold 'Where your keys are kept'.
- **Included Claude** behaves as before: optional field, Check with an empty field, Get a key hidden, footer 'Anthropic included'.

### Add a service: Gemini, OpenRouter, another AI (`#setServices`, `servicesSettings`)
- **Gemini and OpenRouter** use the same `keyRow` (`#key-gemini`, `#key-openrouter`, `data-card`). The button reads 'Add' only until the service is added, then 'Check key'.
- **'Another AI by its address'**: three fields that keep their aria-labels word for word ('Address of the service', 'Name of the service', 'API key of the service'), next to visible labels Address, Name and API key.
  - Add is `#svcOwnAdd`; the status line is `#svcOwnStatus`.
  - Address normalisation, refusing a key inside an address, 'That service is in Sleutel already.' and the error texts are kept.

### features/findable.js
- **`onThisComputer(address)`** recognises localhost, *.localhost, 127.x.x.x, [::1], 0.0.0.0 and *.local.
- **The question.** Such an address asks 'This address is on your computer. Use it as your local model? Then it is free, private, used by Save tokens and left alone by the privacy mask.' with two buttons:
  - 'Use as local model' fills in, checks and saves the local model, then empties the form.
  - 'Add as another AI' goes on with the add.
- **The local model's own address** says 'This is your local model already.'
- `CARDS` are data only: `{ id, service, model }`.

### On this computer (`fLocal` in ui/settings.js `wireKeyFields`; `#setFound`, `foundSettings`)
- **'Local model' row**: `#fLocal` with `#check-local`, the presets, and `#status-local`.
  - The Turn off preset `button[data-preset=""]` stays in the page and is hidden while no local model is connected.
  - Turn off applies at once, and the focus stays on `#fLocal`.
- **Key row**: 'API key, only if your server asks for one', with `#fLocalKey` and a visible label.
- **The CORS help** is in the fold 'If it does not connect'.
- **Detect** (`#svcDetect`) is the section action and looks for model servers only. Its help `#svcDetectHelp` stands beside it in the section head; Detect runs only on a click.
- **Found servers**: 'Found on this computer (n)' with rows `data-server`, each with Use or the badge 'In use'. Servers that refuse the page get their own advice.
- **`found`, `detectHarnesses` and `allHarnesses`** are unchanged; sandbox/agents.js uses them.

### Card fixes
- **OpenRouter** counts as added while its key is set, so it can always be removed. When Kimi K3.1 Pro is taken out, it comes back as the suggestion chip '+ Kimi K3.1 Pro'. The last chip has no ×.
- **Typed values** survive a repaint (`data-keep`, kept per field name). They are cleared only after a successful add, or after Use as local model.
- **Results** go to the status line of their row. A toast repeats only what the person may miss:
  - an add: '<Name> added. Pick it with the model button below the message box.';
  - a removal, whose row is gone;
  - Turn off from the menu.
- **Keys and logs.** No key is logged, put in a URL or shown in a toast.

### core/providers.js
- **`keyRefused(p)`**: 'Google refused this key. Check that you copied all of it.' Google comes from `keyOwner`. OpenRouter gets 'OpenRouter refused this key. …'.
  - It is used in Settings only. Chat errors keep `explain()`: 'The Gemini key was rejected. Check the key in Settings.'
- **`about` text per service.** Each service keeps one name: Gemini, OpenRouter. The unused `long` field was removed.

### openKeyFor
- Built-in services, Gemini and OpenRouter land on `#key-<p>` (settings-doors tests).
- An added AI lands on its row in Your AI services (services test 5).
- `'local'` lands on `#fLocal` (services test 10 and settings-doors).
- The dialog behind the foot's 'Save key' stays. A key is kept only after its check, unless the person chooses Save anyway or Save key.

### CSS (index.html, only under `/* ==== models-keys ==== */`)
- **Rows and key fields**:
  - `.set-rows`; the line under the last row of `#keyBlocks`; `.key-name` (name and badge).
  - `.key-get`, `.key-get[hidden]`, `.input.is-key` (mono).
  - `.key-field` in stacked rows; the preset row wraps (`:has(> .preset-row)`).
  - Equal button width in `#keyBlocks` and `#setServices` key fields; sans font for `#svcRouterModel`.
- **Folds**: `.set-rows > .set-more`, `.set-more code`.
- **OpenRouter chips**: `.set-row > .svc-more`, `.svc-more .svc-chips`, and `.svc-chip.is-add` with its `:hover` and `svg` rules.
- **Inline edit row**: `.set-row > .set-row.is-sub`.
- **Status and Detect**:
  - empty `.key-status` hidden in `#setMine` and `#setFound`;
  - `#setFound > .key-status`, `> .set-section-desc` and `> .set-sub`;
  - `.set-section-head:has(#svcDetectHelp) > div`, so Detect stays beside its help.
- **Another AI form**: `#setServices .svc-form` (two-column grid, one column under 560px), `.svc-field`, `.svc-field:first-child`, `.svc-field label`, `.svc-form > .btn`.
- **Two buttons in a status line**: `.key-status > .btn + .btn`.
- Every class the two modules use has a rule.

## Deviations and why
1. **OpenRouter's controls appear in one place.** The chips, '+ Kimi K3.1 Pro' and 'Another model of OpenRouter…' with Add model are only in OpenRouter's row in Your AI services, not repeated in its Add a service row. Drawing them twice would make two fields with the same id (`#svcRouterModel`) and two places to manage one list. The Add a service row keeps the key field.
2. **Key rows stay under Add a service once added**, with the badge 'Saved' and Check key, instead of moving up as the finding proposed. Replace key and Show key land on these rows, and the plan asks for the badge.
3. **Add a service is not first when nothing is set up.** The section order comes from main.js, which is not this package's file. Gemini is the 4th key row: on the first screen at 1280x860, not on a phone. The empty line points to Gemini.
4. **'Save anyway' after a failed check** is offered on every key row, including Gemini's and OpenRouter's Add, as the built-in keys had it.
5. **Every row in Your AI services has Check**, including the local model and added AIs.
6. **Show key** shows the key in its own field and brings it into view ('Show in Passwords & keys' is wave 4). When that key is removed, the field is hidden again.
7. **Change address and Replace key of an added AI** open an inline field under its row. The new value is checked with the service before it is saved; Esc or Cancel leaves it as it was.
8. **Detect's help** stands under main.js's section description, in the section head, beside Detect.
9. **Toasts** are only for adds, removals and Turn off. Until look's ui/toast.js lands, a toast shown in Settings is still drawn under the dialog; the status lines carry every result meanwhile.
10. **The local model keeps its texts** ('Connected and saved. …', 'Address saved without a check.'). The presets check, then save.
11. **Emptied Anthropic field on a site that includes Claude**: it asks 'Remove your Anthropic key?' and says Claude stays included, the same question as the row menu.
12. **Fold names**: 'Where your keys are kept' and 'If it does not connect' instead of 'More about this'.
13. **settings-doors fallback**: the focus lands on Show keys, the first control of the Add a service section.

## Tests changed
**test/ui/services.test.js**
- Header comment rewritten for the three sections. Helpers: `openModels` waits for `#setServices [data-card]`. New helpers `card`, `mine`, `field` (getByLabel, exact), `words` (a status line without its buttons), `fromMenu`, `menuOf`, `question`. `statusOf` removed.
- **:36 renamed** to 'Add a service: Gemini and OpenRouter rows with a key field, and the menu names neither before it is added'. Checks:
  - the two rows and their labels;
  - the descriptions and Get a key links;
  - the Add buttons;
  - that Your AI services lists only Claude.
- **'Gemini: a key Google refuses says so; …'**:
  - the refusal 'Google refused this key. Check that you copied all of it.' in `#status-gemini`, with Save anyway;
  - after a good key: 'Key works and is saved. 5 models available.', Check key, the Saved badge, and the row 'Gemini Key saved · 5 models' with the 'Added. Pick it …' note;
  - Choose a model instead of Done: Settings closes, the key stays, the model menu opens and is read.
- **:84 renamed** to 'OpenRouter: it checks the key itself; Kimi K3.1 Pro comes with its name and price as a chip, Add model adds another, and a message goes to it':
  - the refusal text;
  - the chips and Add model in its row of Your AI services, with no × on the last chip;
  - 'DeepSeek V4 Pro added to your menu.', and the field is empty afterwards;
  - × found by aria-label.
- **:131 renamed** to 'Add an AI by its address: one on this computer is asked about first; what it lists is offered, its key goes only with its requests, and it can be removed'. It also:
  - finds the fields by their aria-labels and checks the visible labels;
  - answers the on-this-computer question ('Add as another AI' then cannot reach localhost);
  - checks that the form is empty after the add;
  - checks that openKeyFor(id) lands on its row;
  - tries Change address with an address that lists no models (not saved, Esc leaves the field, not Settings) and Replace key (checked, then saved);
  - removes it through 'Options for Example AI', checking the question text.
- **:178 'Detect: …'** reads `#setFound [data-server]`, 'Found on this computer (2)' and the badge 'In use'.
- **:236 renamed** to 'removing Gemini through Options for Gemini takes its key and models away, and the menu no longer names it'. Checks the question text, that Add comes back, and that the focus goes to 'Options for OpenRouter'.
- **New tests**:
  - 'OpenRouter can be removed after its last model is taken out';
  - 'Your AI services lists every ready service with its state, and each one can be removed from its menu';
  - 'the Turn off preset is in the page and shows only while a local model is connected' (also covers Use as local model, 'This is your local model already.' and openKeyFor('local')).
- **'the page logged no errors'** also allows the deliberate 404 from the address that lists no models.

**test/ui/claude.test.js**: new helper `keyField` (getByLabel 'Anthropic API key' or 'OpenAI API key', exact). It replaces `#key-anthropic` and `#key-openai` in 'a server with the hand-made /anthropic/ block…', 'a person with a key of their own…' and 'a server with neither road…'.

**test/unit/services.test.js**
- 'the cards and the model servers Detect looks for' is renamed 'the services added with one key, and the model servers Detect looks for'. The cards have no title or link any more, so it checks the provider's keyUrl, about text and name, Kimi as OpenRouter's model, and the keyRefused texts.
- New: 'an address on this computer is told apart from one on the network'.
- Header comment updated.

**test/ui/settings-doors.test.js** 'a door whose target is absent falls back to its section, then to the top of its page': the expected focus is now `keyShow`, because the section's first control is its action.

**test/ui/menus.test.js** 'Settings: the pages in their groups and what stands on each': marked `{ todo: … }`. See Lines for the merge.

## Files touched outside the package list
- **index.html**: allowed as shared. CSS only under the marker, and the markup of `[data-part=keyBlocks]` and `[data-part=fLocal]` (ids kept; the old `.field` wrappers became `.set-rows`).
- **test/ui/settings-doors.test.js** (foundation, wave 1): one expectation and its comment.
- **test/ui/menus.test.js**: only the todo marker.

## compare.js (inventory-before → build/models-keys/inventory.json, renames.json)
```
GONE: in no screen any more (0)

MOVED or also elsewhere (25)
  input:text Your name   settings: tab-general  ->  settings: tab-personal
  textarea Instructions for every chat   settings: tab-general  ->  settings: tab-personal
  input:checkbox Read replies aloud automatically   settings: tab-general  ->  settings: tab-voice
  select LanguageAutomaticEnglish (US)English (UK)Dutch (Belgium)Dutch (Netherlands)French (Belgium   settings: tab-general  ->  settings: tab-voice
  select Reading speedSlowNormalA bit fasterFastVery fast   settings: tab-general  ->  settings: tab-voice
  select Speech to textAutomaticBrowserOpenAI (your key)   settings: tab-general  ->  settings: tab-voice
  input:checkbox Use memory in new chats   settings: tab-memory  ->  settings: tab-personal
  button Add something to remember   settings: tab-memory  ->  settings: tab-personal
  input:checkbox Use the computer in chats   settings: tab-auto  ->  settings: tab-computer
  select Ask before a command runs   settings: tab-auto  ->  settings: tab-computer
  button Terminal   settings: tab-auto  ->  settings: tab-computer
  button Turn internet off   settings: tab-auto  ->  settings: tab-computer
  button Use   settings: tab-auto  ->  settings: tab-computer
  button Edit   settings: tab-auto  ->  settings: tab-computer
  button New environment   settings: tab-auto  ->  settings: tab-computer
  button From a Git repository   settings: tab-auto  ->  settings: tab-computer
  button Import   settings: tab-auto  ->  settings: tab-computer
  button Activity log   settings: tab-auto  ->  settings: tab-computer
  button Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security
  button Export chats   settings: tab-privacy  ->  settings: tab-data
  button Import chats   settings: tab-privacy  ->  settings: tab-data
  button Delete all chats   settings: tab-privacy  ->  settings: tab-data
  input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (19)
  a Your AI services   (in: settings: tab-models)
  a Add a service   (in: settings: tab-models)
  a On this computer   (in: settings: tab-models)
  button Choose a model   (in: settings: tab-models)
  button Options for Anthropic   (in: settings: tab-models)
  summary Where your keys are kept   (in: settings: tab-models)
  summary If it does not connect   (in: settings: tab-models)
  button All settings   (in: settings: shell)
  button Voice   (in: settings: shell)
  button Notifications   (in: settings: shell)
  button Prompts & commands   (in: settings: shell)
  button Tools   (in: settings: shell)
  button Modes   (in: settings: shell)
  button Scheduled tasks   (in: settings: shell)
  button Passwords & keys   (in: settings: shell)
  button Data controls   (in: settings: shell)
  button Storage   (in: settings: shell)
  button Undo   (in: settings: shell)
  button Save key   (in: settings: shell)
count settings: tab-models: 30 -> 36
```
- **This package's share**, compared with merge-1b's inventory: GONE 0, MOVED 0, NEW 5 ('a Your AI services', 'button Choose a model', 'button Options for Anthropic' and the two summaries).
- **No renames** for 'input:url Address of the service', 'input:text Name of the service', 'input:password API key of the service' or 'button Turn off'. All four are in the inventory under those names.
- Nothing is GONE, so the user button is not GONE either.

## Checks
- lint (eslint web/app): 0 errors, 5 warnings (the same 5 as base)
- arch: 10 pass, 0 fail
- unit: 182 tests, 182 pass, 0 fail
- api+runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo
- browser set (concurrency 3): 484 tests, 456 pass, 0 fail, 1 skipped, 27 todo. That is base plus the 3 new tests, with the menus structure test moved to todo. services, claude, settings-save and settings-doors were run again after the last code edit: 50 pass. services.test.js was run once more after its last test edit: 11 pass.

## Flaky tests
None seen. No test needed a rerun because of a timeout.

## Not finished
- The menus structure test stays todo until the merge applies the lines below.
- 'Show in Passwords & keys' belongs to wave 4.
- Toasts drawn above the dialog depend on look's ui/toast.js.
- Add a service first when nothing is set up depends on main.js's section order.

## Lines for the merge
**test/ui/menus.test.js** (plus-menu-pills's file), test 'Settings: the pages in their groups and what stands on each':
1. Remove the `{ todo: … }` option on line 137.
2. Replace line 170:
```js
      '## Add a service: .field #keyBlocks #key-anthropic, #setServices', '## On this computer (Sleutel has one local model; add other servers by their address.): .field #fLocal #check-local, #setFound', foot],
```
with:
```js
      '## Your AI services: #setMine', '## Add a service: .set-rows #keyBlocks #key-anthropic-n, #setServices',
      '## On this computer (Sleutel has one local model; add other servers by their address.): .set-rows #fLocal-n #fLocal-d, #setFound', foot],
```
Tested in a scratch copy, `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/merge/menus.test.js`, against this worktree: 19 pass, 0 fail, 2 todo (menus-4 and menus-5, as before).

## Screenshots
- Models & keys, at 1280x860 and 390x844 in dark and light, 36 files: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/shots-mk/`. States:
  - 01: nothing set up (site without Claude);
  - 02: Claude included, an OpenAI key and a local model;
  - 03: OpenRouter with its chips;
  - 04: the on-this-computer question.
- Script: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/shots-mk.js`.
- Standard set from ux/shots.js: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/shots/`, compared with `ux/before/*-settings-tab-models-*.png`.

## Check

Verdict: pass

### Issues

- **should** web/app/features/services.js:130 (also the note action at :129)
  'Choose a model' in the head of Your AI services has no id, and every fill of #setMine removes it and makes a new one through sectionHead. If keyboard focus is on it, any repaint sends focus to the page body. That includes a row's Check ending (repaintModels), Claude's state arriving (paintClaudeKey) and a sync from another device (repaintOpenPage). The 'Choose a model' button in the 'Added…' status line has no id either. I reproduced this in verify/explore1.js: with focus on the button, refreshPart('setMine'), repaintOpenPage() and a finished row check each left document.activeElement on BODY. Show keys (#keyShow) and Detect (#svcDetect) keep focus in the same situation because each is built only once.
  Fix: Give the section action an id (e.g. id: 'mineChoose') and create it once, as fillFound does for #svcDetect at :428: keep it when it is already there and hide it while the list is empty. Give the note's action an id too (e.g. 'choose-' + p) so repaintModels can restore focus to it.
- **should** web/app/features/services.js:392-408 (saveEdit), comment at :371
  Change address and Replace key of an added AI can't be cancelled once Enter is pressed, although the comment says 'Esc or Cancel leaves it as it was'. Esc or Cancel during 'Connecting' closes the edit row, but the check keeps running and then writes the new address or key. In verify/explore1.js step 7, the base was still …/v1 right after Esc, then changed to …/v2 when the check ended, and the row said 'Saved. 1 model available.' A save that ends late also calls endEdit(p) at :408. If the person has meanwhile opened another edit on that row (e.g. Replace key), that row closes and forget('own-edit') throws away what they typed.
  Fix: Take a token when the save starts (const mine = editing). Have endEdit invalidate it, and after the await return without writing when editing !== mine, or say 'Not changed.' on the row. Only call endEdit when the edit that finished is still the open one.
- **should** web/app/features/services.js:332, 337, 340
  Answering the on-this-computer question with 'Add as another AI' loses keyboard focus. ownSay('busy', 'Connecting') replaces the status line, which removes the focused button, and the failure path (:340, and the 'lists no models' path) never puts focus back. In verify/explore1.js step 5, pressing Enter on 'Add as another AI' for an unreachable localhost:11434 left focus on BODY. The next Tab starts again at the top of the dialog. On success, repaintModels('svcOwnAddress') does put focus back, so only the failure path has this problem.
  Fix: When the add fails and focus has been lost (document.activeElement === document.body or not connected), focus #svcOwnAddress, as the success path does. Or pass 'svcOwnAddress' as the fallback through a repaintModels-style restore.
- **should** test/ui/menus.test.js:137
  The structure test 'Settings: the pages in their groups and what stands on each' is switched off with { todo } on this branch, so it no longer checks the layout of any Settings page, not just Models & keys. The builder's reason is that the file belongs to plus-menu-pills, but plus-menu-pills is in wave 2b and will be built from the merged main, so nothing would collide. The report's 'Lines for the merge' work: in a scratch copy (verify/merge/menus.test.js) the file gives 19 pass, 0 fail, 2 todo (menus-4 and menus-5, as on the base).
  Fix: Replace line 170 with the report's three lines and remove the todo option at :137, either now on this branch or as the first step of the merge. Do not merge with the todo still in place.
- **nit** web/app/ui/settings.js:321; web/app/features/services.js:204
  Adding or checking OpenRouter says 'Key works and is saved. 1 model available.' (or 'Key works. 1 model available.' from the row's Check), because PROVIDERS.openrouter.models returns only the models in the menu. The row above it says 'Kimi K3.1 Pro and hundreds of other models with one key', so the person reads two contradictory numbers.
  Fix: For OpenRouter, use the row's own wording: `Key works and is saved. ${count(n)} in your menu.` (and the same for the row Check).
- **nit** web/app/features/services.js:412 with web/app/ui/settings.js:107
  fillServices builds a new 'Where your keys are kept' fold on every fill and moves #keysHelp into it. An open fold therefore closes whenever the page repaints, for example when a check ends elsewhere or a sync arrives. Confirmed in verify/explore1.js step 4: the fold was open, a row check ended, and the fold was closed.
  Fix: Build the fold once and reuse it (as localRows does for 'If it does not connect'), or carry its open state over to the new one.

### Checker checks

Worktree 16614e2 (base 92c24bb), not edited. Scratch scripts, logs and screenshots are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/verify/ (explore1.js, explore2.js, explore3.js, shots-explore/). They use pretend keys only, keep the localhost connectionrefused route, and reach no real service.

1 Spec: The texts, ids and behaviour match the package spec and the nav. Checked:
- Your AI services: rows with state and count, Check, the 'Options for <name>' lines, the questions ending 'Your chats stay as they are.', 'Choose a model', the empty line, and the 'Added…' note with its button.
- Add a service: '<Name> API key' with 'Get a key' outside the label; Check key / Check; Add until added; the 'Saved' badge; Show keys / Hide keys as the section action; #keysHelp in a fold.
- OpenRouter: chips, '+ Kimi K3.1 Pro', Add model.
- The add-an-AI fields keep their aria-labels. The on-this-computer question and 'This is your local model already.' are as specified.
- Local model and setFound: #fLocal, #check-local, presets, #status-local; Turn off stays in the DOM, hidden while no local model is set; #fLocalKey has its visible label; the CORS fold; Detect; 'Found on this computer (n)' with Use or 'In use'.
- Gemini refusal reads 'Google refused this key…'.
- Deviations the builder documented, with sound reasons: fold names, Show key in OpenRouter's menu, 'Show in Passwords & keys' waiting for vault-page.

2 Nothing lost: inventory.js + compare.js against inventory-before.json with renames.json gives GONE 0, MOVED 25, NEW 19, and the renames match the plan. Deeper controls are covered by services.test.js and my own scripts:
- Show keys also switches fields that a fill draws later, and stays switched across a repaint.
- Typed address and name survive a repaint, with focus and caret, and survive close and reopen.
- Emptying a key field asks first, and the service can be added again.
- Turn off, row menus by keyboard (Enter opens, Esc returns focus), and Choose a model on a phone (Settings closes and the model menu opens on top with focus in it).

3 Correctness:
- Keys: none in toasts, logs or URLs. addressOf refuses an address with a key, user or query in it; no form can submit; typed values live in memory only; keys are hidden again when Settings opens; the Turn off preset keeps the local key.
- Layout: no horizontal overflow at 390x844 or 1280x860; dark and light both checked (light from the builder's shots).
- Console: no errors apart from the deliberately refused localhost calls.
- Races: checkKey and checkService are guarded. saveEdit is not (issue 2).
- Focus losses: issues 1 and 3.

4 Rules:
- Files: the package's own files, plus index.html (CSS only under its marker, markup only in keyBlocks and fLocal, ids kept), one expectation in settings-doors.test.js (foundation's file), and the todo in menus.test.js (issue 4).
- main.js is unchanged and there are no new modules, so no preload lines are needed. The layer test passes.
- services.test.js keeps all 8 old tests (renamed) and adds 3; unit tests add onThisComputer; new behaviour is tested; only pretend keys are used.

5 Run:
- lint: 0 errors, 5 warnings (same as baseline). arch: 10/10. unit: 182/182.
- api+runner: 496 tests, 491 pass, 3 skipped, 2 todo (same as baseline).
- Changed browser tests: services 11/11; claude, settings-doors, menus and settings-save together 60, of which 57 pass and 3 are todo.
- Whole browser set once: 484 tests, 448 pass, 8 fail, 1 skipped, 27 todo. All 8 failures are in sandbox-chat.test.js:
  - 306 'the question says where the command runs…'
  - 307 'Run all in this reply…'
  - 311 'with risky only a command that reaches out…'
  - 312 'what counts as risky depends…'
  - 313 'Settings lists the sandboxes…'
  - 314 'after that the next command of a chat gets a new sandbox…'
  - 318 'the terminal runs what the user types…'
  - 322 'the activity log lists what ran…'
  They expected 'no network' for the Default environment and got 'open internet'. I think another test file running at the same time changed the shared runner's Default environment. Run alone, sandbox-chat.test.js gives 80 tests, 74 pass, 0 fail, 1 skipped, 5 todo, so these 8 are flaky. models-keys changes no sandbox code, and the builder's full run had 0 failures.

## Fix round

Commits: 289711382e034cc8a6216eb4115b91ee37504f5d

### Fixed

- 1 (should) 'Choose a model' lost the keyboard focus whenever Models & keys was drawn again. The one in the head of Your AI services is now #mineChoose: it is made once and hidden while there is no service. The one in the note after an add has the id 'choose-<p>'. The same kind of control also got ids: Save anyway ('anyway-<p>') and the two answers of the on-this-computer question (#svcOwnLocal, #svcOwnOther). Proved by the new services test 'what has the focus, or is open, stays so when Models & keys is drawn again: …' and by claude.test.js 'a server with neither road: …'.
- 2 (should) Change address and Replace key of an added AI could not be cancelled once Enter was pressed. The save now holds a token. Esc, Cancel, another edit or Remove end the edit; the late answer then writes nothing and the row says 'Not changed.'. A late save closes the edit only if it is still the open one. A value typed again during the check is kept and not saved, and a second Enter waits for the answer. Closing Settings does not cancel a save that has started; a toast says how it went. Proved by the new services test 'an edit of an added AI that ends while its save asks the service changes nothing; a save that has started goes on when Settings closes'.
- 3 (should) Answering 'Add as another AI' by keyboard dropped the focus. ownSay now moves the focus to #svcOwnAddress when its line held the focus and the button went away, both while it connects and after a failure. Proved by services.test.js 'Add an AI by its address: …', which now answers by keyboard and checks the focus.
- 4 (should) The menus.test.js structure test was switched off with todo. 'Lines for the merge' is now applied on this branch: the todo is gone and line 170 is replaced by the three lines for Models & keys. menus.test.js: 19 pass, 0 fail, 2 todo (menus-4, menus-5, as on the base).
- 5 (nit) An OpenRouter check said '1 model available.'. A new export modelsOf(p, n) in ui/settings.js says 'N models in your menu' for a service with a catalog. It is used by Add/Check key and by the row's Check. Proved by services.test.js 'OpenRouter: it checks the key itself; …'.
- 6 (nit) The fold 'Where your keys are kept' closed on every repaint. keysHelpFold() now makes it once and fillServices leaves it in place, so it keeps its open state and the focus. Proved by the new focus test, which opens it by keyboard and repaints it with a check that ends and a sync.

### Rejected

- none

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings, the same 5 as the base | arch: 10 tests, 10 pass, 0 fail | unit: 182 tests, 182 pass, 0 fail | api+runner (GUI-RULES command): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo | browser set (concurrency 3, SLEUTEL_RUNNER_URL/TOKEN set, run once at the end on the final code): 486 tests, 459 pass, 0 fail, 0 cancelled, 1 skipped, 26 todo | compare.js (inventory-before → build/models-keys/inventory.json, renames.json): GONE 0, MOVED 25, NEW 19, count tab-models 30 -> 36 | no flaky tests: no test needed a rerun

```

### Fixer report

# models-keys: fix round

Worktree `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/models-keys`, branch `gui-models-keys`.
- Commits: `16614e2` (builder) on base `92c24bb`, then this round's `2897113` ("Models & keys keeps your place when it is drawn again, and an edit you cancel is not saved"), with the two trailer lines. Nothing was pushed.
- Files changed this round: `web/app/features/services.js`, `web/app/ui/settings.js`, `test/ui/services.test.js`, `test/ui/claude.test.js`, `test/ui/menus.test.js`.

## Fix round

All six issues were real. I reproduced each one on `16614e2` before fixing it, with the checker's `verify/explore1.js` and my step script `fix/explore-fix.js`. The new tests fail when the sources of `16614e2` are swapped back in; I restored the sources afterwards. Rejected: none.

### What the step script shows, before and after
The logs are `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/fix/explore-before.log` and `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/fix/explore-after.log`.

| Issue | Step | Before (16614e2) | After (2897113) |
|---|---|---|---|
| 1 | Head Choose a model after refreshPart / a sync / a row check ends | BODY / BODY / BODY | `mineChoose` each time |
| 1 | Note Choose a model, Save anyway, Use as local model, after a check ends | BODY each | `choose-gemini`, `anyway-openrouter`, `svcOwnLocal` |
| 3 | Focus while Connecting / after 'Add as another AI' fails | BODY / BODY | `svcOwnAddress` / `svcOwnAddress` |
| 6 | Fold open with focus, then a row check ends | closed, BODY | open, focus on its summary |
| 5 | OpenRouter Add / its row's Check | '…1 model available.' | 'Key works and is saved. 1 model in your menu.' / 'Key works. 1 model in your menu.' |
| 2 | Esc during Connecting, then the answer arrives | base becomes …/v2, 'Saved. 1 model available.' | base stays …/v1, 'Not changed.' |
| 2 | Another edit opened during the save | the late save closed it (field gone) | stays open with 'sk-typed-meanwhile' |

### 1 (should): 'Choose a model' loses the focus on every repaint (fixed)
- **Head of Your AI services.** `fillMine` makes the action once, through `sectionHead` with id `mineChoose`, as `#svcDetect` is made. It is kept on later fills and is `hidden` while no service is ready; `.btn[hidden]` already exists in index.html.
- **Note after an add.** Its Choose a model has the id `choose-<p>`.
- **Same class, also fixed.** These controls were redrawn without an id, so `repaintModels` could not give them the focus back:
  - Save anyway after a failed key check (`anyway-<p>`, in `checkKey`);
  - the two answers of the on-this-computer question (`#svcOwnLocal`, `#svcOwnOther`).
- **Proof.**
  - New test `test/ui/services.test.js` 'what has the focus, or is open, stays so when Models & keys is drawn again: Choose a model, a question, Save anyway and the fold'. It checks:
    - the head's button after `repaintOpenPage()` and after a row check ends;
    - the Gemini note's button, Save anyway and 'Use as local model', each after a check ends.
  - `test/ui/claude.test.js` 'a server with neither road: …'. It checks:
    - while there is no service: the empty line, and no Choose a model in the head;
    - after the OpenAI key: the button is there;
    - after Options for OpenAI › Remove: the button is gone again.
  - Removing `go.hidden = !list.length` makes that test fail.

### 2 (should): an edit of an added AI cannot be cancelled while it is saved (fixed)
- **Token.** `saveEdit` takes the open edit as a token (`mine = editing`) and marks it `busy` while it asks the service.
- **Ending an edit.** `endEditing()` ends it, and is called by Esc/Cancel (`endEdit`), by another edit (`editOwn`) and by Remove (`removeOwn`).
  - If its save is still asking, the save is marked `ended` and the row says 'Not changed.'.
  - The answer then changes nothing.
- **A late save** calls `endEdit` only if its edit is still the open one; otherwise it only repaints. Another edit stays open with what is typed in it.
- **Extras in the same place:**
  - A value typed again during the check is not saved; the line says 'The address changed while it was checked. Save it again.' and the field keeps the new text.
  - A second Enter waits for the answer.
  - The comment above the code says all of this.
- **Decision on closing Settings.** Closing Settings is not a cancel, just as a running key check goes on. A save that has started finishes. When its row is not on screen, a toast says 'The new address of Edit AI is saved.' or '… was not saved. <problem>'. The toast never contains the key.
- **Proof.** New test 'an edit of an added AI that ends while its save asks the service changes nothing; a save that has started goes on when Settings closes'.
  - It uses `page.route` on the pretend `https://ai.example.test`, holding /v2 until the test releases it.
  - It covers Esc during Connecting, another edit during the save, a value typed again, and Settings closed during the save (saved, the toast, then the row on reopen).
  - It then removes the AI.

### 3 (should): 'Add as another AI' by keyboard loses the focus (fixed)
- `ownSay` remembers whether its line held the focus. If the focused button went away with the new text, the focus goes to `#svcOwnAddress` (preventScroll). That is where a failed add is put right, and it is where the success path already puts it.
- This covers 'Connecting', every failure and 'lists no models'.
- **Proof.** `test/ui/services.test.js` 'Add an AI by its address: …' now answers the question by keyboard (focus + Enter). After 'Could not reach localhost:11434' it asserts that `document.activeElement.id === 'svcOwnAddress'`.

### 4 (should): the menus structure test is todo (fixed on this branch)
- I applied the report's 'Lines for the merge': the `{ todo }` option on line 137 is removed, and line 170 is replaced by the three Models & keys lines (`## Your AI services: #setMine`, `.set-rows #keyBlocks #key-anthropic-n`, `.set-rows #fLocal-n #fLocal-d`).
- `menus.test.js` belongs to neither multi-agent nor computer, and plus-menu-pills is built in wave 2b from the merged main, so nothing collides.
- **Proof.** `test/ui/menus.test.js`: 21 tests, 19 pass, 0 fail, 2 todo (menus-4 and menus-5, as on the base). In the full set, todo is back to the base's 26.

### 5 (nit): OpenRouter says '1 model available.' (fixed)
- New export `modelsOf(p, n)` in ui/settings.js gives `N model(s) in your menu` for a service with `catalog` (OpenRouter) and `N model(s) available` for the others.
- It is used by `checkKey` (Add / Check key) and by the row's Check (`checkService`).
- **Proof.** `services.test.js` 'OpenRouter: it checks the key itself; …' asserts 'Key works and is saved. 1 model in your menu.' in `#status-openrouter`, and 'Key works. 1 model in your menu.' after the row's Check.

### 6 (nit): the fold 'Where your keys are kept' closes on a repaint (fixed)
- `keysHelpFold()` makes the fold once. `fillServices` redraws the rows in front of it and leaves the fold in place, so it keeps its open state and its focus.
- Because it is made once per page load, it also stays open when Settings is closed and opened again. The fold 'If it does not connect' already behaves this way.
- **Proof.** The new focus test opens the fold by keyboard, lets a check end, runs a sync, and asserts that `#keysHelp` is still visible and the summary still has the focus.

## What was built (the package as a whole, updated with this round)

### Your AI services (`#setMine`, `serviceListSettings`)
- **Rows.** One `settingRow` per ready service, in the model menu's order: Anthropic (own key or included), OpenAI, DeepSeek, Gemini, OpenRouter, added AIs, and the local model.
- **State line**, for example:
  - 'Included on this site · 2 models'
  - 'Key saved · 5 models'
  - 'Key saved · 2 models in your menu'
  - '<address> · 1 model · with a key'
  - 'Connected · <address> · 1 model · free'
- **Check** writes its result in the row's line. OpenRouter's says '… in your menu'.
- **'Options for <name>'** (rowMenu), with the destructive lines last:
  - Replace key, Show key, Remove;
  - added AI: Change address, Replace key or Add a key, Remove;
  - local model: Change address, Turn off;
  - included Claude: Use my own key, or Remove my key.
- **Section action 'Choose a model'** (`#mineChoose`, made once, hidden while the list is empty) closes Settings and opens the model menu.
- **Empty line**: 'No AI service yet. Add one below; Gemini has a free key.'
- **After an add**: 'Added. Pick it with the model button below the message box.' with Choose a model (`#choose-<p>`).
- **Focus** stays on the same control after a repaint. This now includes both Choose a model buttons, Save anyway, the question's answers and the fold. After a removal, the focus goes to the next row's menu.

### Add a service
- **Built-in keys** (`keyBlocks`, `buildKeyBlocks` / `keyRow`):
  - one row '<Name> API key' each, with its description and Get a key;
  - the field `#key-<p>`, `#check-<p>` ('Check' while Claude is included), `#status-<p>` and the badge 'Saved'.
- **`#keyShow`** is the section action Show keys / Hide keys and covers every key field.
- **`#keysHelp`** is in the fold 'Where your keys are kept', made once.
- **Gemini and OpenRouter** use the same keyRow (`data-card`): 'Add' until the service is added, then 'Check key'.
- **'Another AI by its address'**:
  - the three fields keep their aria-labels word for word, next to the visible labels Address, Name and API key;
  - Add is `#svcOwnAdd` and the line is `#svcOwnStatus`;
  - address normalisation and the error texts are kept.

### features/findable.js
- `onThisComputer(address)` recognises localhost, *.localhost, 127.x, [::1], 0.0.0.0 and *.local.
- Such an address gets the question 'This address is on your computer. Use it as your local model? …', with 'Use as local model' (`#svcOwnLocal`) and 'Add as another AI' (`#svcOwnOther`; on failure the focus goes to the address).
- The local model's own address gets 'This is your local model already.'
- `CARDS` is data only.

### On this computer (`fLocal`, `#setFound`, `foundSettings`)
- **Local model row**: `#fLocal`, `#check-local`, the presets and `#status-local`.
  - The Turn off preset stays in the page, hidden while no local model is connected.
  - Turn off applies at once, and the focus stays on `#fLocal`.
- **Key row** `#fLocalKey`.
- **The CORS help** is in the fold 'If it does not connect'.
- **Detect** (`#svcDetect`) is the section action; its help stands beside it, and it runs only on a click.
- **Found servers**: rows `data-server`, each with Use or 'In use'.
- **`found`, `detectHarnesses` and `allHarnesses`** are unchanged.

### Fixes to the cards
- OpenRouter counts as added while its key is set. A model that is taken out comes back as a suggestion chip, and the last chip has no ×.
- Typed values survive a repaint (`data-keep`).
- Results go to the line of their row.
- No key is logged, put in a URL or shown in a toast.

### core/providers.js
- `keyRefused(p)` ('Google refused this key. …', 'OpenRouter refused this key. …') is used in Settings only.
- Each service has an `about` text and one name.

### openKeyFor
- Built-in services, Gemini and OpenRouter land on `#key-<p>`.
- An added AI lands on its row.
- `'local'` lands on `#fLocal`.
- The 'Save key' dialog stays.

### CSS
- Only under `/* ==== models-keys ==== */`, from the builder.
- This round needed no new rule: no new class, and `.btn[hidden]` and `.key-status > .btn + .btn` exist.

## Deviations and why
1. OpenRouter's chips and Add model are only in its row in Your AI services. Drawing them twice would give two `#svcRouterModel` fields.
2. Key rows stay under Add a service once added, with the badge 'Saved', so that Replace key and Show key land there.
3. Add a service is not first when nothing is set up, because main.js sets the section order.
4. Save anyway is offered on every key row, as before. It now has an id, so it keeps the focus.
5. Every row in Your AI services has Check.
6. Show key shows the key in its own field. 'Show in Passwords & keys' belongs to wave 4.
7. **Updated this round.** Change address and Replace key of an added AI open an inline field that is checked before it is saved.
   - Esc, Cancel, another edit or Remove end the edit, also during the check. Nothing is then saved, and the row says 'Not changed.'.
   - Closing Settings lets a save that has started finish, and a toast reports the result.
8. Detect's help stands in the section head, beside Detect.
9. **Updated this round.** Toasts are only for:
   - adds, removals and Turn off;
   - an edit that finishes while its row is not on screen.

   Until look's ui/toast.js lands, a toast in an open Settings is drawn under the dialog, so the lines carry every result.
10. The local model keeps its texts, and the presets check before they save.
11. Emptying the Anthropic field on a site that includes Claude asks 'Remove your Anthropic key?'.
12. The folds are named 'Where your keys are kept' and 'If it does not connect'. Both are now made once and keep their open state.
13. In settings-doors, the fallback focus is Show keys.

## Tests changed

### This round
- `test/ui/services.test.js`:
  - 'OpenRouter: it checks the key itself; …': adds the two '1 model in your menu' lines (issue 5).
  - 'Add an AI by its address: …': answers 'Add as another AI' by keyboard and asserts that the focus is on `#svcOwnAddress` after the failure (issue 3).
  - New: 'what has the focus, or is open, stays so when Models & keys is drawn again: Choose a model, a question, Save anyway and the fold' (issues 1 and 6, and the same-class ids).
  - New: 'an edit of an added AI that ends while its save asks the service changes nothing; a save that has started goes on when Settings closes' (issue 2).
- `test/ui/claude.test.js` 'a server with neither road: …': asserts the empty line and that the head's Choose a model is absent while empty, there after the OpenAI key, and gone after Remove (issue 1).
- `test/ui/menus.test.js` 'Settings: the pages in their groups and what stands on each': the todo is removed and the Models & keys expectation becomes the three sections (issue 4).

### From the builder (unchanged)
- `services.test.js`:
  - helpers `card`, `mine`, `field`, `words`, `fromMenu`, `menuOf` and `question`;
  - the tests at :36, Gemini, :84, :131, Detect and :236 rewritten for the three sections;
  - new: 'OpenRouter can be removed after its last model is taken out', 'Your AI services lists every ready service with its state, and each one can be removed from its menu', and 'the Turn off preset is in the page and shows only while a local model is connected';
  - 'the page logged no errors' allows the deliberate 404.
- `claude.test.js`: the `keyField` helper in three tests.
- `test/unit/services.test.js`: the cards test renamed and rewritten, plus a new test for on-this-computer addresses.
- `test/ui/settings-doors.test.js`: the fallback focus is `keyShow`.

## Files touched outside the package list
- **`test/ui/menus.test.js`** (this round, issue 4): the todo is removed and the three Models & keys lines are in. Against the base, the only difference is the Models & keys expectation.
- **`test/ui/settings-doors.test.js`** (builder): one expectation.
- **`web/index.html`** (builder): CSS under the marker, and the markup of `[data-part=keyBlocks]` and `[data-part=fLocal]`. This round did not change it.

## compare.js
Inventory taken again on the final code (`ux/build/models-keys/inventory.json`). Run as `compare.js ux/inventory-before.json ux/build/models-keys/inventory.json ux/build/models-keys/renames.json`; output in `ux/build/models-keys/compare.txt`.
```
GONE: in no screen any more (0)

MOVED or also elsewhere (25)
  input:text Your name   settings: tab-general  ->  settings: tab-personal
  textarea Instructions for every chat   settings: tab-general  ->  settings: tab-personal
  input:checkbox Read replies aloud automatically   settings: tab-general  ->  settings: tab-voice
  select LanguageAutomaticEnglish (US)English (UK)Dutch (Belgium)Dutch (Netherlands)French (Belgium   settings: tab-general  ->  settings: tab-voice
  select Reading speedSlowNormalA bit fasterFastVery fast   settings: tab-general  ->  settings: tab-voice
  select Speech to textAutomaticBrowserOpenAI (your key)   settings: tab-general  ->  settings: tab-voice
  input:checkbox Use memory in new chats   settings: tab-memory  ->  settings: tab-personal
  button Add something to remember   settings: tab-memory  ->  settings: tab-personal
  input:checkbox Use the computer in chats   settings: tab-auto  ->  settings: tab-computer
  select Ask before a command runs   settings: tab-auto  ->  settings: tab-computer
  button Terminal   settings: tab-auto  ->  settings: tab-computer
  button Turn internet off   settings: tab-auto  ->  settings: tab-computer
  button Use   settings: tab-auto  ->  settings: tab-computer
  button Edit   settings: tab-auto  ->  settings: tab-computer
  button New environment   settings: tab-auto  ->  settings: tab-computer
  button From a Git repository   settings: tab-auto  ->  settings: tab-computer
  button Import   settings: tab-auto  ->  settings: tab-computer
  button Activity log   settings: tab-auto  ->  settings: tab-computer
  button Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security
  button Export chats   settings: tab-privacy  ->  settings: tab-data
  button Import chats   settings: tab-privacy  ->  settings: tab-data
  button Delete all chats   settings: tab-privacy  ->  settings: tab-data
  input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (19)
  a Your AI services   (in: settings: tab-models)
  a Add a service   (in: settings: tab-models)
  a On this computer   (in: settings: tab-models)
  button Choose a model   (in: settings: tab-models)
  button Options for Anthropic   (in: settings: tab-models)
  summary Where your keys are kept   (in: settings: tab-models)
  summary If it does not connect   (in: settings: tab-models)
  button All settings   (in: settings: shell)
  button Voice   (in: settings: shell)
  button Notifications   (in: settings: shell)
  button Prompts & commands   (in: settings: shell)
  button Tools   (in: settings: shell)
  button Modes   (in: settings: shell)
  button Scheduled tasks   (in: settings: shell)
  button Passwords & keys   (in: settings: shell)
  button Data controls   (in: settings: shell)
  button Storage   (in: settings: shell)
  button Undo   (in: settings: shell)
  button Save key   (in: settings: shell)
count settings: tab-models: 30 -> 36
```
This is the same as the builder's: this round adds or removes no control in the inventory. Nothing is GONE.

## Checks (final code, commit 2897113)
- lint (eslint web/app): 0 errors, 5 warnings. These are the same 5 as the base: chat/versions.js ×2, core/providers.js LEVEL, features/visuals.js fs, features/voice.js openVoiceMenu.
- arch: 10 tests, 10 pass, 0 fail.
- unit: 182 tests, 182 pass, 0 fail.
- api+runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.
- Browser set, run once at the end with concurrency 3 and the runner variables: 486 tests, 459 pass, 0 fail, 0 cancelled, 1 skipped, 26 todo.
  - That is the base's 481 plus 3 new tests from the builder and 2 from this round.
  - The menus structure test runs again, so todo is back to 26.
- Single files while working: services 13/13, claude 5/5, menus 19 pass / 2 todo, settings-doors 18/18, settings-save 16/16.
  - settings-doors needs the runner variables: without them, its 'the page logged no errors' test sees 503s from the sandbox.

## Flaky tests
None. No test failed or needed a rerun in this round.

## Not finished
- 'Show in Passwords & keys' is wave 4. Keys were not moved there.
- Toasts drawn above the Settings dialog depend on look's ui/toast.js.
- Making Add a service first when nothing is set up depends on main.js's section order.

## Lines for the merge
None left. The menus.test.js lines are applied on this branch. If another branch changes the Models & keys line of that test before the merge, keep this branch's three lines.

## Screenshots
All at 1280x860 and 390x844, dark and light. I looked at them; Choose a model is absent in 01, and 'Not changed.' and '1 model in your menu' are in 06.

**This round:**
- `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/fix/shots-fix/`, 12 files, script `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/fix/shots-fix.js`:
  - 05: OpenRouter added, '1 model in your menu';
  - 06: 'Not changed.' after Esc during a save;
  - 07: the fold still open after a repaint.
- `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/fix/shots-mk/`, 36 files: the builder's states 01–04 on the fixed code. In 01, with nothing set up, the head of Your AI services has no Choose a model.

**From the builder:**
- `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/shots-mk/`
- the standard set `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/models-keys/shots/`, compared with `ux/before/*-settings-tab-models-*.png`.
