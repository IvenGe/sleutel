# replies

## Build

Committed: true; commits: e15c6fc802342529b79459e599a28c78255f30a8 Model menu, error buttons and costs per service; replies are no longer lost

### Summary

The replies package is built and committed on gui-replies (e15c6fc). All checks pass.

What changed for the user:
- **Model menu:** Effort comes first, and its submenu starts with Back. Each ready service has a heading with its models by name and a check on the current one. One line shows the older models, and an "Add a service" group comes last.
- **Model button:** a screen reader hears the model, its service and the effort.
- **Errors:** each error note has a button: Check the key, Choose a model or Check the local model.
- **Usage line:** says "via OpenRouter" where that applies.
- **Usage & costs:** names the service and the price under each model.
- **Toasts:** the no-model toast names Settings › Models & keys. The web search and connectors toast now says "Anthropic and OpenAI".

All known bugs and backlog items in the brief are cured:
- the tokens of every round of tools are counted
- the chat-naming code (nameChat): four fixes, and its request is counted in the costs
- the send button works again after its chat was deleted or left
- a step row opened during streaming stays open
- the question and the partial reply survive a reload
- Retry keeps the earlier answers as versions
- a model that cannot be reached says so in about 2 s

Each has a test. The six cured tests in the data package's sidebar.test.js stay todo on this branch. Their changed lines are under Lines for the merge, and a scratch copy with them passes.

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings (same as base-3)
arch (test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (test/unit/*.test.js): 235 tests, 235 pass, 0 fail (base-3 had 233; 2 tests are new)
api+runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo (same as base-3)
browser, whole set run once with --test-concurrency=2: 739 tests, 720 pass, 0 fail, 0 cancelled, 1 skipped, 18 todo (base-3: 727 tests, 707 pass, 0 fail, 1 skipped, 19 todo)
compare.js against inventory-before.json with renames.json: GONE 0, MOVED 54, NEW 58 (the base-3 baseline was 0 / 54 / 57)
compare.js against ux/build/base-3/inventory.json: GONE 0, MOVED 0, NEW 1
scratch copy of sidebar.test.js with the Lines for the merge: 82 tests, 80 pass, 0 fail, 2 todo (both belong to other packages)

```

### Deviations

- A ready service with no models keeps the line 'No models found. Check the connection' under its own heading, so a service whose model list failed still appears. The line opens that service's key field.
- 'More AI services…' opens Models & keys at Add a service, as the spec says, and puts the focus on the first item not added yet: the Gemini key, then the OpenRouter key, then the form for an AI by its address. This lands the person on a field they can type in.
- Every price line in Usage & costs ends with 'per million', so each line can be read on its own.
- services.test.js sends the Kimi message with automatic chat names off, and turns them back on after. The request that names a chat is now counted in the costs; with names on it goes to Kimi too, and the spec'd OpenRouter row would read '2' and '1,000,010'.
- The tab title of a private chat is kept in nameChat (chat/send.js): it saves document.title before calling paintTop and puts it back after. paintTop sets the tab title, and its file (ui/thread.js) belongs to topbar-canvas.
- The model menu and the usage line read PROVIDERS[p].catalog, which only OpenRouter has, instead of comparing the service with 'openrouter'. test/unit/thread-rules.test.js does not allow ui/message-parts.js to compare a service with a name.
- Not in the spec: two CSS fixes to the costs table, under the replies marker. On a phone, each row puts the model and its service line across the full width with the four counts under it, because the new second line left the first column one word wide. The first column also uses normal-width figures, because with even-width figures 'Gemini 3.8 Flash' read as '3 . 8'. The table keeps its five cells per row and its five headings.
- The task said test/unit/formats.test.js:362 would need a change; it did not. The first round of that scene reports no tokens, so the sum is still { in: 40, out: 2 }.

### Tests changed

- test/ui/model-menu.test.js (new, 7 tests): 'the model menu lists each ready service with its models by name, and the add lines in one group at the end'; 'More AI services… opens Models & keys at Add a service'; 'Effort starts with Back and opens on the current level'; 'the model button says the model, its service and the effort'; 'an error note's button opens the field it names'; 'Usage & costs names the service and the price it used for each model'; 'the page logged no errors'.
- test/ui/services.test.js, helpers: new readyPart() and ADD_GROUP. 'More AI services…' now names Gemini and OpenRouter in its second line, so 'the menu does not name X' is checked only on the part before 'Add a service'.
- test/ui/services.test.js 'Add a service: Gemini and OpenRouter rows with a key field, and the menu names neither before it is added': checks the ready part and the whole Add a service group, and that model ids are not lines of the menu.
- test/ui/services.test.js 'Gemini: a key Google refuses says so; a good key adds its chat models, newest first, and a message goes to Gemini': also checks that model ids are not lines of the menu.
- test/ui/services.test.js 'OpenRouter: it checks the key itself; Kimi K3.1 Pro comes with its name and price as a chip, Add model adds another, and a message goes to it': sends the Kimi message with automatic names off and turns them back on after, because the name request is now counted in the costs.
- test/ui/services.test.js 'what a reply of OpenRouter costs is counted with the price its list gives: 0.253 + 8.8 dollars for a million tokens each way': finds the row by .cost-model 'Kimi K3.1 Pro' and checks .cost-via "OpenRouter · $0.25 / $8.80 per million, OpenRouter's price". The other cells stay '1', '1,000,000', '1,000,000', '$9.05'.
- test/ui/services.test.js 'removing Gemini through Options for Gemini takes its key and models away, and the menu no longer names it' and 'OpenRouter can be removed after its last model is taken out': both check only readyPart of the menu, because the More AI services line names both services.
- test/ui/claude.test.js 'a server with neither road: Claude needs a key like every other service, …': the menu reads the OpenAI heading with gpt-6-sol and gpt-6-luna, then Add a service, Add an Anthropic key, Add a DeepSeek key and More AI services…, with no Anthropic heading.
- test/ui/chat.test.js 'an error from the service is shown in plain words': also sends 'fail: 401 invalid x-api-key' and checks the text 'The Anthropic key was rejected. Check the key in Settings.' and the single button 'Check the key'.
- test/ui/chat.test.js 'the conversation is still there after the page is loaded again': the count of user messages goes from 4 to 5, because the test before it now sends one more message.
- test/ui/chat.test.js before(): adds the localhost abort route. 'the page logged no errors' also ignores ERR_CONNECTION_REFUSED, which the local-model test causes on purpose.
- test/ui/chat.test.js, 5 new tests (written before the fixes, and seen failing on the old code): 'a page loaded again while a reply was being written keeps the question with its file, and the reply says it was interrupted'; 'a reply that is tried again keeps the answer before it as a version, also when the page is loaded again halfway'; 'a step opened while the reply is still being written stays open'; 'the request for the name of a new chat is counted in the costs'; 'a local model that cannot be reached says so within about two seconds'.
- test/ui/menu-open.test.js:201 'the model menu and Effort open on the current choice': picks the first level that is neither the current one nor 'Back', because the Effort submenu now starts with Back.
- test/ui/sandbox-chat.test.js:363 'the line under a reply of OpenAI, DeepSeek or a local model counts both rounds as well': the todo is removed and { skip } is kept. It passes.
- test/ui/replies.pinned.json, the one allowed pinned change: the usage of 'deepseek: commands: a call in pieces…' goes from {in:40,out:2} to {in:60,out:8}, and of 'openai responses: commands, with text before them…' from {in:25,out:2} to {in:40,out:7}. All rounds are now counted. replies.test.js itself is unchanged.
- test/unit/formats.test.js, 2 new tests: 'chat completions: the tokens of every round of tools add up, those of a round that broke off do not' (for deepseek, local and openai) and 'responses: the tokens of every round of tools add up, those of a round that broke off do not'.

### Files outside the package

- web/app/ui/menu.js: a menu line takes its tooltip from it.title, so the model menu can show the model id there (2 lines).
- web/app/ui/steps.js: new export updateSteps() and helper sameLine(). While a reply streams, chat/send.js now replaces only the step rows that changed, so a click on a row is not lost.
- web/app/chat/formats/completions.js and web/app/chat/formats/responses.js: the tokens of the rounds of tools add up, and a round that broke off is dropped on rewind. The backlog named these two files, which no package owns.
- test/unit/formats.test.js: the two unit tests for the summed rounds.
- test/ui/sandbox-chat.test.js: removed the todo of the now-cured rounds test.
- test/ui/menu-open.test.js: the test skips 'Back', the new first line of the Effort submenu.
- test/ui/replies.pinned.json: the two pinned scenes that counted only the last round.

### Gone

- none

### Flaky

- none

### Unfinished

- The six cured tests in test/ui/sidebar.test.js (the data package's file) stay todo on this branch. Their exact lines are under Lines for the merge, and a scratch copy with them gives 80 pass, 0 fail.
- web/app/features/connectors.js:36 (tools-prompts' file) still says 'They work with Claude and OpenAI models.' A replacement line is suggested under Lines for the merge; I did not change or test it.

### Builder report

# Package "replies": report

The package is committed on branch `gui-replies` as e15c6fc802342529b79459e599a28c78255f30a8, made from base-3 (6a2a965). All checks pass, and nothing is GONE from the inventory.

## What was built, per part of the spec

**ui/modelmenu.js: the model menu**
- **Effort** is the first line and shows the current level at its right. Its submenu starts with **Back**, which returns to the model menu with the focus on Effort. Then come Low, Medium (with the Default badge), High, Extra and Max (with "Uses the most tokens"), as a pick-one list with ✓ that opens on the current level. The intro and the note are kept. The intro text stands above Back; it is text, not a line of the menu.
- **Each ready service** gets a heading with its models listed by name. Ready services are those with a key, Claude included, an AI added by its address, or a local model.
  - The model id is in the line's title (its tooltip).
  - A second line appears only in two cases: the maker prefix of an OpenRouter model (shown as the full id, e.g. `moonshotai/kimi-k3.1-pro`), or two models with the same name.
  - The current model has a ✓, and the menu opens on it.
- **One switch, "Show N older and dated models"**, follows the models and covers all services. The focus stays on it when it is switched.
- **The "Add a service" group** comes last. Each line opens its field through openKeyFor:
  - Add an Anthropic key (only when Claude is not included), Add an OpenAI key and Add a DeepSeek key, each only while that service is not ready.
  - **More AI services…**, with the second line "Gemini (free key), OpenRouter, or any AI by its address". It opens Models & keys at Add a service.
  - Connect a local model.
- The note under the menu is kept.

**ui/modelname.js:** `#modelBtn` has the aria-label `Model: <model> (<service>), effort <effort>. Change model`.

**chat/api.js:** `errorKindOf(text)` returns `'key'`, `'model'`, `'local'` or `''`. It reads the stored error text when the note is drawn; `explain()` and stored messages are unchanged.

**ui/message-parts.js**
- `errorNote` draws `.msg-error-box`: the text plus one button.
  - **Check the key** opens openKeyFor for the reply's service.
  - **Choose a model** opens the model menu.
  - **Check the local model** opens openKeyFor('local').
- `usageNote` adds " via OpenRouter" for a model of a catalog service.
- `cutOffNote` also says "This reply was interrupted before it ended. Choose Retry." when `m.unfinished && !m.pending` (backlog item 1).

**features/costs.js**
- Each model cell has a first line, `.cost-model` (the model name), and a second line, `.cost-via`: the service and the price used. Examples:
  - `DeepSeek · $2.00 / $10.00 per million, a guess (add a line under Prices)`
  - `OpenRouter · $0.25 / $8.80 per million, OpenRouter's price`
  - `Gemini · … default price`
  - `Example AI · no price set, add a line under Prices`
  - `On your computer · free`
- The table keeps its five columns.
- The estimate note now reads "…with the prices shown per model (change them under Prices)…". The scheduled-tasks sentence, the budget line, `.pn-note` and `.pn-foot` are unchanged, and server-work.test.js passes unchanged.
- The Prices help adds "Your lines win over the price a service lists (OpenRouter)."

**chat/send.js**
- The no-model toast names Settings › Models & keys:
  - "No model found for <service>. Check its connection in Settings › Models & keys."
  - For a local server: "No model found on your local server. Load one there, then check the connection in Settings › Models & keys."
- Wave-2b note: the web search and connectors toast now says "…work with Anthropic and OpenAI models…".

**index.html:** CSS only, under `/* ==== replies ==== */`:
- the error box
- `.cost-via`
- normal-width figures in the first column of the costs table
- the phone layout of that table (at most 560 px wide)

**main.js:** no change is needed.

## Known bugs and backlog, cured (each test was written first and seen failing)
- **Tool rounds counted.** completions.js and responses.js add up the tokens of each round of tools; `rewind()` drops a round that broke off. The `nameChat` request's usage now goes into the costs with `addSpend`.
- **nameChat (four fixes, the six sidebar tests).**
  - Only the first line of the answer is used, then its quotes and full stop are taken off.
  - A name typed by hand meanwhile is kept (`chat.title === was`).
  - A branch keeps its name (`branchOf`).
  - A private chat keeps its tab title.
- **Send button after a deleted or left chat.** The `finally` of runAssistant calls `syncSend()` when the chat is gone, so the button sends again.
- **Steps redrawn on every word.** `paint` uses `updateSteps(old, fresh)`, which replaces only the rows that changed. The box stays open or closed as the person left it, and the one Stop button of the reply moves back to its row.
- **Lost on reload.**
  - `saveChats()` runs right after the question is pushed.
  - The reply is marked `unfinished`.
  - `writeChatsLocal()` runs after the push, every 10 s and after each tool round.
  - In `finally`, `unfinished` is deleted.
  - Under the privacy mask, only the question is kept.
- **Retry versions.** The new reply is a version from the start. `nm.versions` is set before the first await and refreshed in place at the end.
- **Never reached.** A request that never started is tried once more with the usual step. Then the error is raised without `e.dropped`, so the note says "Could not connect to your local model at …" with the button Check the local model. In the test this takes about 1.7 s. The pinned scene "a request that never arrives, then the reply" is unchanged and passes.

## Deviations, and why
1. A ready service with no models keeps "No models found. Check the connection" under its own heading, so it does not vanish.
2. More AI services… lands at Add a service, with the focus on the first item not added yet: the Gemini key, then the OpenRouter key, then the address form.
3. Every price line ends with "per million", so each line reads on its own.
4. services.test.js sends the Kimi message with automatic names off. Otherwise the now-counted name request makes the spec'd row read '2' and '1,000,010'.
5. The private tab title is kept in nameChat by putting `document.title` back after `paintTop`. `paintTop` is in ui/thread.js, which belongs to topbar-canvas.
6. The menu and the usage line read `PROVIDERS[p].catalog` instead of comparing with 'openrouter'. test/unit/thread-rules.test.js forbids that comparison in message-parts.js.
7. Two costs-table CSS fixes the spec did not ask for, both found in the screenshots. On a phone, each row puts the name and its service line across the width with the counts under it. The first column uses normal-width figures, because "Gemini 3.8 Flash" read as "3 . 8".
8. formats.test.js:362 needed no change: its first round reports no tokens, so the sum is still 40/2.

## Tests changed
| File | Test | What changed, and why |
|---|---|---|
| test/ui/model-menu.test.js (new) | its 7 tests (names in testsChanged) | Covers the menu lines, More AI services…, Effort and Back, the button label, the error buttons, the costs lines and no page errors. |
| test/ui/services.test.js | helpers `readyPart` and `ADD_GROUP` | More AI services… names Gemini and OpenRouter, so "not named" is checked before the Add a service group. |
| test/ui/services.test.js | 'Add a service: Gemini and OpenRouter rows…' | Checks the ready part and the whole group, and that ids are not lines. |
| test/ui/services.test.js | 'Gemini: a key Google refuses…' | Checks that ids are not lines. |
| test/ui/services.test.js | 'OpenRouter: it checks the key itself…' | Automatic names off around the Kimi message (deviation 4). |
| test/ui/services.test.js | 'what a reply of OpenRouter costs is counted…' | Finds the row by `.cost-model` and checks the `.cost-via` text; the other cells are unchanged. |
| test/ui/services.test.js | 'removing Gemini…' and 'OpenRouter can be removed…' | Check only `readyPart`. |
| test/ui/claude.test.js | 'a server with neither road…' | The menu reads the OpenAI heading and models, then the Add a service group; there is no Anthropic heading. |
| test/ui/chat.test.js | 'an error from the service is shown in plain words' | Adds the 401 case and its single button 'Check the key'. |
| test/ui/chat.test.js | 'the conversation is still there after the page is loaded again' | User-message count 4 → 5, because the test before it sends one more message. |
| test/ui/chat.test.js | before() and 'the page logged no errors' | Adds the localhost abort route and ignores ERR_CONNECTION_REFUSED. |
| test/ui/chat.test.js | 5 new tests | Interrupted reply kept on reload, retry versions, a step stays open, the name request counted, local model not reachable. |
| test/ui/menu-open.test.js:201 | 'the model menu and Effort open on the current choice' | Skips 'Back' when picking another level. |
| test/ui/sandbox-chat.test.js:363 | 'the line under a reply of OpenAI, DeepSeek or a local model counts both rounds as well' | Todo removed; it passes. |
| test/ui/replies.pinned.json | 'deepseek: commands: a call in pieces…' and 'openai responses: commands, with text before them…' | Usage 40/2 → 60/8 and 25/2 → 40/7. This is the one allowed pinned change; replies.test.js is unchanged. |
| test/unit/formats.test.js | two new tests | Tokens of tool rounds add up, for chat completions and for responses. |

## Files touched outside the package
These are earlier-wave files that no wave-3 package owns:
- **ui/menu.js:** the tooltip comes from `it.title` (2 lines).
- **ui/steps.js:** `updateSteps` and `sameLine` added.
- **chat/formats/completions.js and chat/formats/responses.js:** named in the backlog.
- **test/unit/formats.test.js, test/ui/sandbox-chat.test.js, test/ui/menu-open.test.js, test/ui/replies.pinned.json:** as in the table above.

No file of another package was edited.

## compare.js output
Against `ux/inventory-before.json` with `ux/build/replies/renames.json`. That file holds the merged renames plus this package's three: 'button Claude Haiku 5.5Medium' → 'button Model: Claude Haiku 5.5 (Anthropic), effort Medium. Change model'; 'button Claude Haiku 5.5claude-haiku-5-5' → 'button Claude Haiku 5.5'; 'button Claude Sonnet 5claude-sonnet-5' → 'button Claude Sonnet 5'.
```
GONE: in no screen any more (0)

MOVED or also elsewhere (54)
  button /summarize … /terminal: the 27 commands   / list, a chat: the main screen  ->  / list
  input:text Your name   settings: tab-general  ->  settings: tab-personal
  textarea Instructions for every chat   settings: tab-general  ->  settings: tab-personal
  input:checkbox Read replies aloud automatically   settings: tab-general  ->  settings: tab-voice
  select Language…   settings: tab-general  ->  settings: tab-voice
  select Reading speed…   settings: tab-general  ->  settings: tab-voice
  select Speech to text…   settings: tab-general  ->  settings: tab-voice
  button Harnesses (0) -> button Look for agent programs   settings: tab-models  ->  settings: tab-computer
  button Install Sleutel -> button Install   settings: tab-look  ->  settings: tab-general
  input:checkbox Use memory in new chats   settings: tab-memory  ->  settings: tab-personal
  button Add something to remember   settings: tab-memory  ->  settings: tab-personal
  input:checkbox Use the computer in chats   settings: tab-auto  ->  settings: tab-tools, settings: tab-computer
  select Ask before a command runs   settings: tab-auto  ->  settings: tab-computer
  button Terminal -> button Options for Default   settings: tab-auto  ->  settings: tab-computer
  button Turn internet off -> button Options for Default   settings: tab-auto  ->  settings: tab-computer
  button Use -> button Use for new chats   settings: tab-auto  ->  settings: tab-computer
  button Edit -> button Options for ARTEX   settings: tab-auto  ->  settings: tab-computer
  button New environment / From a Git repository / Import -> New environment / Activity log / Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security, settings: tab-vault
  button Export chats / Import chats / Delete all chats, input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (58)
  button More AI services…Gemini (free key), OpenRouter, or any AI by its address   (in: model menu)   <- the only new line from this package
  … the other 57 are the same as the base-3 baseline (Settings pages of earlier waves) …
count model menu: 6 -> 7
```
- The MOVED list is the same 54 lines as the base-3 baseline. The NEW list is the baseline's 57 plus the line above.
- Against ux/build/base-3/inventory.json: GONE 0, MOVED 0, NEW 1 (the More AI services… line); count model menu: 6 -> 7.
- The inventory run logged `errors []`.
- Full output: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/compare.txt and …/compare-vs-base3.txt.

## Checks
| Suite | Result |
|---|---|
| lint | 0 errors, 5 warnings (same as base-3) |
| arch | 10 tests, 10 pass, 0 fail |
| unit | 235 tests, 235 pass, 0 fail |
| api+runner | 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo |
| browser, whole set once, `--test-concurrency=2` | 739 tests, 720 pass, 0 fail, 0 cancelled, 1 skipped, 18 todo, in 436 s |

The browser numbers match the baseline plus 7 model-menu tests and 5 chat tests, with one todo fewer (sandbox-chat).

## Flaky tests
None. No test timed out or failed in the full run. The agents-live test that once failed under load on base-3 passed ('agents of one round show as answering at the same time…').

## Screenshots
- Saved in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/shots/: desk and phone (1280x860 and 390x844), light and dark, deviceScaleFactor 1.
- Six screens each: `03-model-menu`, `03b-model-menu-services`, `03c-effort-menu`, `40-error-note`, `15-usage-top`, `15-usage-table`.
- Script: …/ux/build/replies/shots-replies.js. It works like ux/shots.js, keeps the localhost abort route, and uses pretend services only.

I looked at each and compared them with ux/before/:
- **Model menu.** The before shot had three groups with add lines and an id under every model. The new menu has names only and one Add a service group, so it is shorter and fits under the model button on a desktop. On a phone it uses the room under the button and scrolls; that placement is menu.js behaviour from wave 2.
- **Error note.** Red box with "Check the key" at its right on a desktop and under the text on a phone. Readable in both themes.
- **Usage & costs.** The before table was empty. Each model now has its service and price line. The phone and number-spacing problems came out of these shots and are fixed (deviation 7).

## Not finished
- The six sidebar.test.js todos stay todo here, because the file belongs to data. See Lines for the merge.
- features/connectors.js:36 (tools-prompts) still says "They work with Claude and OpenAI models."

## Lines for the merge
1. **test/ui/sidebar.test.js (data):** remove the `{ todo: … }` from six tests. Old and new lines are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/sidebar.merge.diff. The checked scratch copy is …/ux/build/replies/sidebar.merge.test.js: 82 tests, 80 pass, 0 fail; the 2 todos left, at :198 and :1185, belong to other packages.
   - :342 `test('a name given by hand while the model was still thinking of one is kept', { todo: 'the name from the model comes later and takes its place' }, async () => {` → `test('a name given by hand while the model was still thinking of one is kept', async () => {`
   - :352 `test('a name that comes with a second line loses its quotes and its full stop as well', { todo: 'they are taken off the end of the whole answer, not off its first line' }, async () => {` → `test('a name that comes with a second line loses its quotes and its full stop as well', async () => {`
   - :438 `test('after a chat was deleted while its reply was being written, the send button sends again', { todo: 'the button stays a stop button that does nothing, until something is typed' }, async () => {` → `test('after a chat was deleted while its reply was being written, the send button sends again', async () => {`
   - :861 `test('the tab of the browser does not show the name of a private chat', { todo: 'the name the model gives ends up in the title of the tab' }, async () => {` → `test('the tab of the browser does not show the name of a private chat', async () => {`
   - :866 `test('after a private chat was left while its reply was being written, the send button sends again', { todo: 'the button stays a stop button that does nothing, until something is typed' }, async () => {` → `test('after a private chat was left while its reply was being written, the send button sends again', async () => {`
   - :1177 `test('a branch is still called a branch after the conversation went on in it', { todo: 'the model names it after its first reply, and it ends up with the name of the chat it came from' }, async () => {` → `test('a branch is still called a branch after the conversation went on in it', async () => {`
2. **web/app/main.js:** none.
3. **features/connectors.js:36 (tools-prompts), suggested:** 'They work with Claude and OpenAI models.' → 'They work with Anthropic and OpenAI models.' This matches the send.js toast; I have not tested it.
4. **Possible merge overlaps in files no package owns:** ui/menu.js (2 lines in `lineOf`), ui/steps.js (functions added at the end), chat/formats/completions.js and responses.js.

## Check

Verdict: pass

### Issues

- **should** web/app/chat/send.js:315 (nameChat). The same leak also runs through web/app/ui/thread.js:13 (paintTop), which is outside the package and was already there
  The browser tab can still show the words of a private chat. nameChat restores the tab only when the chat it just named is private (`if (chat.private) document.title = tab`). Suppose the name of an ordinary chat arrives while a private chat is open: the person sends in a chat, then starts a private chat and sends before the small model has answered (with a slow or local model that window is seconds). paintTop() then writes the private chat's title into the tab. Probe /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/verify/probe-private-title.js shows the tab change from 'Private chat – Sleutel' to 'say: My secret plan for Tuesday – Sleutel'. On base-3 this path leaked the same way, so the package fixed only half of it. The same leak was already there on every renderThread() outside renderAll while a private chat is open: Esc or Cancel in a question's edit box (probe /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/verify/probe-private-edit.js shows the tab become 'Test chat – Sleutel'), read aloud, Compare, pictures and plan. For the person, what they typed in a chat marked 'Private, not saved' ends up in the tab title, the browser history and the window list. The commit message says 'The tab of a private chat does not show its name', but the re-enabled sidebar test (:861) tries only the case where the private chat names itself.
  Fix: Best: let paintTop decide, so that every path is covered. In ui/thread.js:13 set `document.title = !c ? 'Sleutel' : c.private ? 'Private chat – Sleutel' : `${c.title} – Sleutel``, and send.js:315 becomes a plain paintTop(). This is one line outside the package, and topbar-canvas also edits paintTop in wave 3, so name it for the merge. If thread.js has to stay untouched here, send.js should at least repaint only the chat on screen: `if (app.currentId === chat.id) { const tab = document.title; paintTop(); if (chat.private) document.title = tab; }`. Add a test next to sidebar.test.js:861: hold the naming request of an ordinary chat (route the non-stream request), start a private chat and send, then release. The tab must stay 'Private chat – Sleutel'. If paintTop is changed, also test that Esc in the edit box of a private chat's question keeps the tab.
- **nit** web/app/ui/message-parts.js:85 (ERROR_STEPS.model) and web/app/ui/modelmenu.js:74
  'Choose a model' in an error note opens the model menu anchored on #modelBtn and passes no returnTo. After Esc, focus lands on the model button below the message box, not on the button the person pressed in the reply. Probe /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/verify/probe-error-focus.js: Enter on the button, then Esc, leaves focus on #modelBtn. The button also has no aria-haspopup, so a screen reader does not announce that it opens a menu.
  Fix: Pass the button along: in errorNote call step.run(m, b), make ERROR_STEPS.model.run = (m, b) => openModelMenu({ returnTo: b }), and have openModelMenu hand opts.returnTo to openMenu, which already supports it. Give that button aria-haspopup='menu'. Add an Esc check after model-menu.test.js:217.
- **nit** /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/sidebar.merge.diff
  The merge lines for sidebar.test.js run new to old: the '<' side has the todo removed and the '>' side still has it. Applied as a patch, this file would put the six todos back. sidebar-merge.py in the same folder has the right direction. Its result passes: run together with sandbox-chat, 166 tests, 0 fail, and the six former todos pass.
  Fix: Regenerate the file as a diff from base to merged copy (old to new), or tell the merger to use sidebar-merge.py.

### Checker checks

Worktree gui/replies, commit e15c6fc on base-3 6a2a965 (one commit, clean tree). Nothing was edited in the worktree. All my output is under /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/verify/.

SPEC: built as written.
- Model menu: Effort comes first and its submenu starts with Back. Each ready service has a heading and its models by name. The id is in the title, with a second line only for an OpenRouter maker prefix or two models of the same name. The current model has a check mark and the menu opens on it.
- One 'Show N older and dated models' switch, which keeps focus when toggled.
- An 'Add a service' group at the end: Anthropic only when Claude is not included (ready() uses claudeRoad), OpenAI, DeepSeek, 'More AI services…' with its sub-line (opens Gemini or OpenRouter, else svcOwnAddress), and Connect a local model. The menu note is kept.
- #modelBtn has the aria-label from the spec.
- errorKindOf reads the stored text, and explain() is unchanged. The three error buttons land on fields that exist, including the add form for a service that is gone.
- ' via OpenRouter' is shown for catalog models.
- Costs: .cost-model and .cost-via, five columns, notes word for word, server-work texts intact. The no-model toast names Settings › Models & keys.
- Backlog items are all present: rounds summed in completions/responses; nameChat usage, name given by hand kept, first line, branch, private tab (partly, see the issue); keep-so-far plus msg.unfinished; retry versions; steps redraw and Stop; send button after delete or leave; never-reached.
- Files outside the plan are small and tied to those items: ui/menu.js (+2, title), ui/steps.js (+24), formats/completions.js and formats/responses.js (named by the backlog plan).
- CSS is only under the replies marker, and .pn-table is used only by costs. No new module, so no new preload line. Tests were changed, not deleted. The two pinned usages changed as the backlog allowed.

NOTHING LOST:
- renames.json = the merged renames plus exactly the three acceptance renames.
- inventory errors [].
- compare against inventory-before: GONE 0, MOVED 54 (same as base-3), NEW 58 (base-3's 57 plus the 'More AI services…' line; the model menu goes from 6 to 7 lines).
- compare against base-3's inventory: GONE 0, MOVED 0, NEW 1.

SUITES:
- lint: 0 errors, 5 warnings (= base-3).
- arch: 10/10 (KNOWN_UPWARD not grown).
- unit: 235/235 (base-3's 233 plus 2 new formats tests).
- api+runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo (= base-3).
- Browser, changed files (model-menu, chat, services, claude, menu-open): 51/51.
- Sidebar merge copy plus sandbox-chat: 166 tests, 159 pass, 0 fail, 1 skipped, 6 todo (the todos belong to other packages). The six former todos pass.

WHOLE BROWSER SET, once, --test-concurrency=2: 739 tests, 718 pass, 2 fail, 1 skipped, 18 todo. The builder had 739/720/0/1/18.
- vault.test.js:484 'a password added on one device shows on the other after a pull': rows read [] right after until() had seen 1 row. Device B's page was redrawn between the two reads.
- vault.test.js:509 failed as a consequence (1/1 instead of 2/2).
- vault.test.js run again on its own: 10/10 pass. It is flaky under load, the test file is not one the package touched, the code it exercises is not the package's, and base-3's run and the builder's run both passed it. Named flaky: vault.test.js:484 (and :509 after it).
- requests.test.js, replies.test.js and server-work.test.js pass unchanged.

PROBES:
- Private tab, two probes: confirmed (the should issue).
- Error-note focus: confirmed (nit).

CHECKED AND FOUND OK:
- runAssistant adds the reply synchronously, so retry's nm always exists.
- A version snapshot that still says pending is overwritten by stepVersion before it is ever shown, also after sync.
- keepSoFar skips private, masked and deleted chats. saveVault is debounced.
- An empty interrupted reply is dropped by messagesOf, and the server does not read reply fields.
- A push skips the chat being answered, and takeChat strips pending.
- updateSteps keeps open/closed through keepOpen's click record and moves the single Stop button back.
- priceOf order is unchanged from base-3.
- The never-reached path gives 'Could not connect to your local model' and 'Check the local model' in under 3 s.
- Builder screenshots (model menu, Effort, usage table, error note; 390x844 and 1280x860, light and dark): nothing overlaps or is cut off.
- Console: only the expected 404 or connection-refused resource lines.

## Fix round

Commits: 02608cf85a8ba1664c5364dc3df6057d385f1387 A private chat keeps its tab, and Choose a model gives the focus back

### Fixed

- should: a private chat's tab could show its words. In chat/send.js:316, nameChat now repaints the bar only when the named chat is the one on screen, and still restores the tab of a private chat. Proved by the new test chat.test.js:185, which failed first ('Secret plans – Sleutel'), and by verify/probe-private-title.js, which now gives 'Private chat – Sleutel'. The cure for every other redraw goes in paintTop (topbar-canvas's ui/thread.js), so it is Lines for the merge 2. Its test, chat.test.js:216, is todo here and passes in both scratch copies.
- nit: Choose a model under an error. The button is passed to its step (step.run(m, b)), and openModelMenu({ returnTo: b }) hands returnTo to openMenu. The button has aria-haspopup='menu' and an aria-expanded that is kept up to date. Esc returns the focus to the button, also after Effort and after Effort then Back. data-home='modelBtn' makes #modelBtn the stand-in when a dialog opened from the menu closes after the conversation was redrawn. Proved by model-menu.test.js:192 (:211-248), which failed first twice: [null, null] instead of ['menu', 'false'], then a timeout at :248 with the focus on #input. It now passes 7 of 7.
- nit: ux/build/replies/sidebar.merge.diff is regenerated from old to new (5 hunks, 6 lines, no todo on the new side). git apply --check passes on the branch's file, -R fails, and the result equals sidebar.merge.test.js.

### Rejected

- none

### Checks

```

lint: 0 errors, 5 warnings (same as base-3)
arch: 10 tests, 10 pass, 0 fail
unit: 235 tests, 235 pass, 0 fail
api+runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo
browser, whole set, --test-concurrency=2, final run on the committed code: 741 tests, 721 pass, 0 fail, 0 cancelled, 1 skipped, 19 todo, 447 s. An earlier full run, made before the last one-line change, gave the same numbers.
inventory: errors []
compare.js against inventory-before.json with renames.json: GONE 0, MOVED 54, NEW 58 (same as the builder)
compare.js against base-3's inventory: GONE 0, MOVED 0, NEW 1
scratch copy with the merge lines (chat + sidebar): 96 tests, 94 pass, 0 fail, 2 todo
copy merged with gui-topbar-canvas e989196 plus the merge lines (chat + sidebar + topbar): 103 tests, 101 pass, 0 fail, 2 todo; model-menu 7/7
flaky: none

```

### Fixer report

# Fix round

I fixed all three issues and rejected none, and every check passes. The new commit on `gui-replies`, made after e15c6fc (base-3 = 6a2a965), is 02608cf85a8ba1664c5364dc3df6057d385f1387, "A private chat keeps its tab, and Choose a model gives the focus back". The tree is clean.

The commit changes five files, with 123 lines added and 20 removed:
- web/app/chat/send.js
- web/app/ui/message-parts.js
- web/app/ui/modelmenu.js
- test/ui/chat.test.js
- test/ui/model-menu.test.js

Scratch work is in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/fix/.

## Issues, one by one

### 1. should: a private chat's tab could show its words (fixed here; the full cure is a merge line)

**Confirmed** with the checker's probes on e15c6fc:
- verify/probe-private-title.js gave 'say: My secret plan for Tuesday – Sleutel'.
- verify/probe-private-edit.js gave 'Test chat – Sleutel'.

**Cure** in web/app/chat/send.js:316 (nameChat). The bar above the conversation is now repainted only when the named chat is the one on screen:
```js
if (app.currentId === chat.id) { const tab = document.title; paintTop(); if (chat.private) document.title = tab; }
```
When an ordinary chat's name comes in while a private chat is open, paintTop is no longer called, so it cannot write the private chat's title into the tab. This is the fallback the checker named. The better cure lets paintTop decide, but paintTop is in ui/thread.js, which belongs to topbar-canvas, so it is Lines for the merge 2.

**Proof:**
- **New test, test/ui/chat.test.js:185**, 'the tab of a private chat stays private when the name of another chat comes in meanwhile'.
  - It holds the naming request of an ordinary chat (page.route on the non-stream request), then starts a private chat and sends.
  - Once the private chat has its name, it releases the held request.
  - Before the cure it failed: actual 'Secret plans – Sleutel', expected 'Private chat – Sleutel' (ux/build/replies/fix-chat-before.txt). It passes now.
- **New test, test/ui/chat.test.js:216**, 'the tab of a private chat stays private when its conversation or the list is drawn again'.
  - It presses Esc in the edit box of a private chat's question, and renames another chat in the list.
  - It is marked todo with the reason: "paintTop of ui/thread.js (topbar-canvas) writes the name of the open chat into the tab, also of a private chat: see Lines for the merge".
  - On the branch it fails: 'Whispers – Sleutel' after Esc. In both scratch copies with the merge lines it passes.
- **The checker's probes on 02608cf:**
  - probe-private-title now gives 'Private chat – Sleutel'.
  - probe-private-edit still gives 'Test chat – Sleutel'. That leak predates this package, and Line 2 cures it.
  - On the copy merged with topbar-canvas plus the merge lines, both probes give 'Private chat – Sleutel'.

### 2. nit: Choose a model gave the focus to the wrong place and did not say it opens a menu (fixed)

**Confirmed** with verify/probe-error-focus.js on e15c6fc: the button had no aria-haspopup, and after Enter then Esc the focus was on #modelBtn.

**Cure:**
- **web/app/ui/message-parts.js**
  - :94: the click calls `step.run(m, b)`.
  - :86: `ERROR_STEPS.model = { label: 'Choose a model', menu: true, run: (m, b) => openModelMenu({ returnTo: b }) }`.
  - :98: the button gets `aria-haspopup="menu"`, `aria-expanded="false"` and `data-home="modelBtn"`.
- **web/app/ui/modelmenu.js**
  - A new helper, `openedFrom(to)` (:18), hands returnTo to openMenu. It also sets aria-expanded on that button when the menu opens and closes.
  - returnTo is carried through Effort (`openEffortMenu(to)`), Back, and the older-models switch (`switchOlder(to)`), so Esc after any of them also lands on the button.
  - If the conversation was redrawn while the menu was open, the button is gone and menu.js would leave the focus on the page body. In that case onClose gives the focus to #modelBtn.
- data-home goes beyond the checker's fix (Deviation 1).

**Proof: test/ui/model-menu.test.js:192**, 'an error note's button opens the field it names'. Its Choose a model part (:211-248) checks, in order:
1. The button says ['menu', 'false'] before the menu opens.
2. Enter opens the menu on the current model, and both #modelBtn and the button say aria-expanded 'true'.
3. Esc closes it: the focus is on the button, which now says 'false'.
4. Effort, then Esc: the focus is on the button.
5. Effort, Back, then Esc: the focus is on the button.
6. 'Add an OpenAI key' opens Settings at #key-openai. The conversation is redrawn while Settings is open, and when Settings closes the focus is on #modelBtn.

The test failed first, twice:
- Before the cure: [null, null] instead of ['menu', 'false'] (fix-mm-before.txt).
- Before the data-home line: a timeout at :248, with the focus on #input (fix/mm-dialog-before.txt).

It now passes 7 of 7, both on the branch and in the copy merged with topbar-canvas. probe-error-focus on 02608cf gives haspopup 'menu', expanded 'false', and the focus after Esc on the BUTTON 'Choose a model'.

### 3. nit: sidebar.merge.diff ran new to old (fixed)

/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/sidebar.merge.diff is now a unified diff from old to new: `--- a/test/ui/sidebar.test.js`, `+++ b/test/ui/sidebar.test.js`, 5 hunks, 6 changed lines, and no todo on the new side.
- `git apply --check` passes on the branch's file, and `git apply --check -R` fails, which confirms the direction.
- The result equals the checked copy, ux/build/replies/sidebar.merge.test.js. It still has 2 todos, at :198 and :1185, and both belong to other packages.
- sidebar-merge.py still gives the same result.

## Rejected

None. All three issues were real.

## What was built this round
- **chat/send.js, nameChat:** repaints the bar only for the chat on screen, and keeps a private chat's tab.
- **ui/message-parts.js, errorNote:** passes the button to its step. A button that opens a menu says so (aria-haspopup, aria-expanded) and names #modelBtn as its stand-in (data-home).
- **ui/modelmenu.js:** `openedFrom(to)`, and returnTo carried through the model menu, Effort, Back and the older-models switch.
- **ux/build/replies/sidebar.merge.diff:** regenerated.

There is no CSS, index.html, main.js or new module in this round. Nothing changes visually, so there are no new screenshots.

## Deviations
1. **data-home="modelBtn" on Choose a model.** The checker did not ask for this; a probe found the need.
   - **Why:** with returnTo, a dialog opened from a line of this menu (Add an … key, More AI services…, Connect a local model, No models found…) takes the reply's button as its opener (ui/dialog.js: openerNow, then lastAnchor). Settings pulls when it opens, and the pull redraws the conversation; probe fix/probe-error-redraw.js shows the chain renderThread ← renderAll ← emit ← takeNews ← pull.
   - **The problem:** when Settings closes, the button is gone. Without data-home the focus fell to the message box; on e15c6fc it went to #modelBtn.
   - **With data-home:** #modelBtn is the stand-in again. probe-error-dialog.js gives #modelBtn with and without a forced redraw. When nothing is redrawn, the focus returns to the same Choose a model button (probe-error-dialog3.js, with the pull blocked).
2. **The #modelBtn fallback in onClose,** for a menu whose button was redrawn while the menu was open (probe-error-detached.js).
3. **The tab cure on this branch is the send.js fallback,** not the paintTop line, because ui/thread.js belongs to topbar-canvas.

## Tests changed
- test/ui/chat.test.js:185, new: 'the tab of a private chat stays private when the name of another chat comes in meanwhile'.
- test/ui/chat.test.js:216, new and todo (reason above): 'the tab of a private chat stays private when its conversation or the list is drawn again'.
- test/ui/model-menu.test.js:192, 'an error note's button opens the field it names': the Choose a model part is extended (:211-248).

No test was removed and no pinned output changed.

## Files touched outside the package

None this round. The builder's changes to ui/menu.js, ui/steps.js, chat/formats/completions.js and chat/formats/responses.js are untouched.

## compare.js output

inventory.js logged `errors []`. Against ux/inventory-before.json with ux/build/replies/renames.json:
```
GONE: in no screen any more (0)
MOVED or also elsewhere (54)
NEW (58)
count model menu: 6 -> 7
```
These are the builder's numbers: base-3's 54 MOVED, and base-3's 57 NEW plus 'button More AI services…Gemini (free key), OpenRouter, or any AI by its address' in the model menu.

Against ux/build/base-3/inventory.json: GONE 0, MOVED 0, NEW 1 (the same line), and the model menu goes from 6 to 7.

The output is in ux/build/replies/: inventory.json, compare.txt, compare-vs-base3.txt and run-inventory.txt.

## Checks
| Suite | Result |
|---|---|
| lint | 0 errors, 5 warnings (same as base-3) |
| arch | 10 tests, 10 pass, 0 fail |
| unit | 235 tests, 235 pass, 0 fail |
| api+runner | 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo |
| browser, whole set, `--test-concurrency=2`, on the committed code | 741 tests, 721 pass, 0 fail, 0 cancelled, 1 skipped, 19 todo, 447 s |

- **Why the whole set ran twice:** the first run came before the last change (the data-home line and its test lines). It gave the same numbers, in 397 s.
- **Against the builder's run** (739 tests, 720 pass, 0 fail, 1 skipped, 18 todo): two new tests in chat.test.js, which add one pass and one todo.

Scratch copies, in ux/build/replies/fix/:
- **merge-copy** (this worktree plus the merge lines), chat and sidebar files: 96 tests, 94 pass, 0 fail, 2 todo. The 2 todos are sidebar :198 and :1185, both other packages'.
- **merged-topbar** (this worktree plus gui-topbar-canvas's files at e989196 with index.html merged 3-way without conflicts, plus the merge lines):
  - chat, sidebar and topbar files: 103 tests, 101 pass, 0 fail, 2 todo
  - model-menu: 7/7

In both copies the six former sidebar todos and chat.test.js:216 pass.

## Flaky tests

None. Neither full run had a timeout or a failure. vault.test.js:484 and :509, which failed under load in the checker's run, passed in both of mine.

## Not finished
- **Until Line 2 is merged,** these still put a private chat's name in the tab on this branch when they redraw while it is open:
  - Esc or Cancel in a question's edit box
  - a rename in the list
  - read aloud
  - Compare
  - pictures
  - plan

  This leak was already on base-3, and chat.test.js:216 stays todo for it.
- **Check the key and Check the local model** open Settings directly. When Settings redraws the conversation, the focus goes to the message box when it closes, as on base-3. This is outside the issues and unchanged.
- **features/connectors.js:36** still says 'Claude and OpenAI'. It belongs to tools-prompts (Line 4).

## Lines for the merge
1. **test/ui/sidebar.test.js (data):** remove the six todos. From the repo root, run `git apply /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/sidebar.merge.diff`. Or change the file in place with `python3 /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/sidebar-merge.py test/ui/sidebar.test.js test/ui/sidebar.test.js ./lib`.
2. **web/app/ui/thread.js (topbar-canvas), paintTop:** line 27 at e989196, line 13 on base-3.
   - Change `` document.title = c ? `${c.title} – Sleutel` : 'Sleutel'; ``
   - to `` document.title = !c ? 'Sleutel' : c.private ? 'Private chat – Sleutel' : `${c.title} – Sleutel`; ``
   - Suggested comment sentence: "The tab of a private chat says just that, never what was said in it."
   - Then remove the todo of test/ui/chat.test.js:216.
   - features/private.js:24 then repeats what paintTop does; it can stay.
3. **Optional, after 2: web/app/chat/send.js:316 (this package).**
   - Change `if (app.currentId === chat.id) { const tab = document.title; paintTop(); if (chat.private) document.title = tab; }`
   - to `if (app.currentId === chat.id) paintTop();`
   - Drop the last sentence of the comment above it.
   - This is tested in both copies.

   One script applies lines 1–3 and the chat.test.js todo removal to a copy: `python3 /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/replies/fix/apply-merge-lines.py <copy>`.
4. **features/connectors.js:36 (tools-prompts),** suggested and not tested: 'They work with Claude and OpenAI models.' becomes 'They work with Anthropic and OpenAI models.'
5. **web/app/main.js:** none.
6. **Possible overlaps in files no package owns,** from the builder's round:
   - ui/menu.js: 2 lines in lineOf
   - ui/steps.js: functions added at the end
   - chat/formats/completions.js and chat/formats/responses.js
7. **A todo that now passes: test/ui/mask-plan-agents.test.js:959,** 'a finished step stays finished when the page is loaded again during the next one'.
   - On this branch it passes, both in the full set and run alone.
   - On base-3 (run alone) it fails: step 2 reads 'running' instead of 'done'.
   - The likely cause is the builder's lost-on-reload cure, which saves the chat right after the question.
   - Its todo can come off at the merge, unless the package that owns that file already removed it. I did not change it.
