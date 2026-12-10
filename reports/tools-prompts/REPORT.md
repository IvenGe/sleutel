# tools-prompts

## Build

Committed: true; commits: 2ea1265 Settings › Tools and Prompts & commands show what they hold; pictures stop growing

### Summary

Built the tools-prompts package on branch gui-tools-prompts as one commit, 2ea1265, on base-3. Settings › Tools now shows Web, Skills, Connectors and Pictures. Settings › Prompts & commands now shows your prompts, the commands and the keyboard shortcuts. The switches in both pages are the same settings as the lines in the + menu. Delete and Remove ask first. Ctrl+, opens Settings and is in the shortcut list. Preview frames no longer grow taller, their security policy comes first in every page, and a picture is requested only once. All the 2b review findings and backlog items for my files are done, each with a test. The new test/ui/tools-page.test.js has 20 tests and all pass. Lint, arch, unit and api+runner match the baseline. In the full browser set, 724 of 747 tests pass and 3 fail: two need the Lines for the merge in menus.test.js (they pass 30/30 in a scratch copy with those lines), and one settings-save test is flaky (it passed 3 of 3 runs alone). compare.js gives GONE 0, MOVED 54, NEW 107.

### Checks

```

lint: 0 errors, 5 warnings (the same five as the baseline: chat/versions.js:5 twice, core/providers.js:124, features/visuals.js:116 (was :106), features/voice.js:80)
arch: 10 tests, 10 pass, 0 fail
unit: 233 tests, 233 pass, 0 fail
api+runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo
browser set (whole set once, --test-concurrency=2): 747 tests, 724 pass, 3 fail, 1 skipped, 19 todo. The 3 failures: menus.test.js:149 and :614 (they need the Lines for the merge) and settings-save.test.js:642 (flaky)
test/ui/tools-page.test.js (in that run): 20 tests, 20 pass, 0 fail
test/ui/menus.test.js in a scratch copy of 2ea1265 with the Lines for the merge: 30 tests, 30 pass, 0 fail
test/ui/settings-save.test.js run alone 3 times after the set: 25 tests, 25 pass, 0 fail each time

```

### Deviations

- Connectors use Remove, not the red 'Delete connector' that review finding f6 proposed. The spec and the text rules use Remove for connected things. So the editor button says Remove, the question is 'Remove connector “name”?', the action is 'Remove connector', the toast is 'Connector removed' and the gone text is 'This connector was removed meanwhile.'
- picture-twice: messages have no time of their own. So a block starts by itself only when it is in the last message of the chat and the chat was updated in the last 15 minutes. Older blocks wait for a click.
- preview-creeps-taller: the frame script measures the root box and the bottoms of the body's children, not body.offsetTop + offsetHeight + bottom margin. In Chrome body.offsetTop is 0, so that formula misses the body's top margin and collapsed child margins. It also does not send a height again when it only followed the frame (a page of 100vh) or did not change.
- The helper that keeps the focus and the search text when a list is drawn anew is a small copy in each of skills.js, connectors.js and prompts.js. I did not put a shared one in ui/controls.js, because that would change every list there. Each '+ New…' or '+ Add…' head button is made once per fill, because sectionHead replaces its button on every call.
- Three / list inventory lines (/improve, /review, /minutes) are renamed, because their notes are now cut with '…'. I added them to renames.json.
- Ctrl+, does nothing while a dialog is open, the same as Ctrl+Shift+O now and the other keys.

### Tests changed

- test/ui/tools-page.test.js (new, 20 tests): the six tests named in the spec, 13 tests for the backlog and the 2b review findings, and 'the page logged no errors'
- No existing test file was changed. The changes test/ui/menus.test.js:149/:182/:186 and :614 need are given under Lines for the merge.

### Files outside the package

- web/app/ui/editor.js: openEditor takes a deleteLabel option (default 'Delete') for the text of the red #edDelete button, so the connector editor can say Remove (3 lines). No wave-3 package owns this file.
- index.html: CSS only, under /* ==== tools-prompts ==== */, as the plan allows

### Gone

- none

### Flaky

- test/ui/settings-save.test.js:642 'news from another device leaves the focus on the control that has it, also one drawn without an id of its own, and its part follows once the focus moves on'. It failed once in the full set: at its Usage & costs step the focus was on the body instead of 'Prices'. It passed 3 of 3 runs of its file alone (25/25). This package does not touch that file or that part.

### Unfinished

- test/ui/menus.test.js:149 'Settings: the pages in their groups and what stands on each' and :614 'the message box is a combobox while the / list is open' fail on this branch until the Lines for the merge are applied. That file belongs to topbar-canvas, so I could not change it or mark the tests todo here. With the lines, menus.test.js passes 30/30 in a scratch copy of 2ea1265.

### Builder report

# tools-prompts: report

Branch `gui-tools-prompts` has one commit on base-3 (6a2a965): **2ea1265**, "Settings › Tools and Prompts & commands show what they hold; pictures stop growing". It changes 9 files (+1401 / −93). main.js needed no line.

## What was built

### Settings › Tools
- **Web** (`webToolsSettings`, features/web.js, box `#setWeb`, holds `toolWeb`/`toolResearch`/`toolLinks`). Three switch rows, saved through `saveSetting`:
  - **Web search**: "Sleutel searches the web when a question needs it. Works with Anthropic and OpenAI models."
  - **Research**: "Many searches, then a report with sources. Turns Web search on too."
  - **Read links**: "Pages you paste a link to are read for the model."
  
  These are the same settings as the + menu lines (`S.webSearch`, `S.research`, `S.readLinks`) and follow the same rules:
  - Research shows Web search as on.
  - Switching Web search off stops Research.
  - The pair is saved together, so Undo puts both back.
- **Skills** (`skillsSettings`, features/skills.js, `#setSkills`).
  - The head reads "Skills (n)" with **+ New skill** (`#skillNew`).
  - The list gets a search from 8 rows on.
  - Each row has the skill's name, the first line of its instructions (cut at 90 with …), a switch (`#skillOn-<id>`, saveSetting) and a ⋯ (`#skillMenu-<id>`) with **Edit** and **Delete**.
  - Delete, from the row or from the editor, asks "Delete this skill?" / "“Name” and its instructions are deleted, on all your devices." / red "Delete skill". No keeps the skill and leaves the editor open with what was typed.
- **Connectors** (`connectorsSettings`, features/connectors.js, `#setConnectors`).
  - The head reads "Connectors (n)", with the description "Work with Anthropic and OpenAI models." and **+ Add connector** (`#connNew`).
  - Each row has the address, a switch (`#connOn-<id>`) and a ⋯ (`#connMenu-<id>`) with **Edit** and **Remove**.
  - Remove, from the row or from the editor's red button (now labelled Remove), asks "Remove connector “tickets”?" / "It is removed with its access token, on all your devices. Chats can no longer use its tools." / "Remove connector".
  - The empty line is kept: "No connectors yet. Add a remote MCP server by its https address."
  - The + › Connectors note now says "…They work with Anthropic and OpenAI models." (connectors.js:35 says the same).
  - `editConnector` stays exported. Passwords & keys › Replace opens it, and its Remove asks too.
- **Pictures** (`picturesSettings`, features/visuals.js, `#setPictures`).
  - Without an OpenAI key: the row "Image model" with the door **Add OpenAI key** (`#picKey` → openKeyFor('openai')).
  - With a key: a select (`#picModel`) of the account's image models, listed once per key and saved through saveSetting into `S.imageModel`. This is the same setting as + › Create › Image model. A failure to list them shows under the select (`#picStatus`).
- **+ › Skills and + › Connectors**:
  - The skill and connector lines are switch lines (`on: true|false`, menuitemcheckbox).
  - New skill and Add a connector are `dialog: true`.
  - Edit a skill and Edit a connector are `menu: true` submenus. Their Back goes to Skills or Connectors, and their lines are `dialog: true`.
- **How changes are saved**:
  - A change in these lists is saved as made, without Undo; any earlier Undo offer is dropped.
  - The list is drawn again through refreshPart.
  - The focus stays on the same control. After a Delete or Remove it goes to the ⋯ of the row taking its place (data-home for ui/dialog.js, and a keepFocus of 3 s), or else to + New…/+ Add….
  - What was typed in the search stays.

### Settings › Prompts & commands
- **Your prompts** (`promptsSettings`, features/prompts.js, `#setPrompts`).
  - The head reads "Your prompts (n)" with **+ New prompt** (`#promptNew`). The list gets a search from 8 rows on ("Search prompts").
  - Each row shows "/name", an excerpt, **Use** (`#promptUse-<id>`, "Use /name") and a ⋯ (`#promptMenu-<id>`) with Edit and Delete.
  - Delete asks "Delete this prompt?" / "“/name” is deleted, on all your devices." / "Delete prompt", also from the editor.
  - Use closes Settings, waits until Settings has given the focus back, then puts the prompt in the message box ({{words}} are asked for first).
- **Commands** (`commandsSettings`, `#setCommands`). There is a row per command of the / list, in its order. Each has **Run** (`#cmdRun-<name>`, "Run /name"), which closes Settings and runs the command on the open chat.
- **Keyboard shortcuts** (`shortcutsSettings`, ui/shortcuts.js, `#setKeys`). There is a row per shortcut with its keys as `kbd`: the same list and note as the panel.

### Keys and the shortcuts panel (ui/shortcuts.js)
- **Ctrl+,** (⌘, on a Mac) opens Settings: General on a computer, the list of pages on a phone. It does nothing behind an open dialog. It is listed as "Open Settings".
- The list also names "Open the menu of a chat or project: Shift+F10 or the Menu key" (a key from wave 2b).
- The panel (`#panel`, Ctrl+/ or ?, `#pnClose` unchanged) shows the keys as `kbd` with the words around them.
- `kb()` writes Mac keys in Mac order, ⌥⇧⌘ (Ctrl+Shift+O → ⇧⌘O). `kb` stays exported.
- The note says "The buttons under a message copy, edit, branch into a new chat, save as a / prompt, read aloud and download." It adds "Point at a message to see them." only when the pointer can hover (`(hover:hover)`).
- **Ctrl+Shift+O** no longer starts a new chat behind an open dialog (backlog: the rest of esc-in-slash-list-stops-reply).

### Pictures and previews (features/visuals.js)
- **Frame heights**:
  - The page ignores a height change of 2 px or less.
  - The script in the frame measures what the page draws (the root box and the bottoms of the body's children) instead of scrollHeight. scrollHeight is never less than the frame, which is why frames grew on every report.
  - It does not send a height again when it only followed the frame (a page of 100vh) or did not change.
  - A 240 px card now ends at 258 px (240 + the body's 16 px margins + 2). Before, it sat in a 420 px frame that kept growing (backlog preview-creeps-taller).
- **preview-escape** (the visDoc part): an html block is now `'<!doctype html>' + policy meta + the page`. The policy is the first thing in the head whatever the page starts with, including a body that starts with `<header>`, and the page is in standards mode.
- **picture-twice**:
  - makeImage writes the result into the chat and message as they are kept now. It finds them again by the chat's id and the message's place, or else by the message that holds the block.
  - start() puts a fresh `images` object on that message (no TypeError when it is missing; a branch's shared object is not changed).
  - Only a block in the last message starts by itself. Older ones show "Create this picture".
- **Texts**: "Creating pictures needs an OpenAI key. Add one in Settings › Models & keys."

### Wave-2b review findings in my files
- **composer-menus 0 / TF1**: + › Skills and + › Connectors lines look their item up by id when they run. A line whose item is gone switches nothing, and the menu is drawn again without it. Pills do the same.
- **composer-menus 1 / TF2**: the skill, prompt and connector editors save and delete the item as the settings hold it then. One deleted meanwhile says "This skill was deleted meanwhile." (and the same for prompt and connector) and is not brought back.
- **composer-menus 2 / TF3**: the / list opens below the box (`.slash.is-below`) when there is less than 200 px above and more below, with max-height set to the room it has.
- **composer-menus 3 / TF4**: the list keeps its scroll through a rebuild and scrolls only as far as the chosen line needs. A new word chooses its first line.
- **composer-menus 6 / TF7**: the menu kinds and Back, as described under Settings › Tools.
- **composer-menus 9 / TF10**: Shift+Enter, Shift+Tab and the Enter that ends an input-method composition do not pick a line.
- **access-look 8 / f9**: the "nothing found" note is option `#slash-none` with aria-disabled true, and the box's aria-activedescendant names it.
- **2b screenshots nit**: a prompt's note in the / list is cut at 80 with "…".
- **secrets-data 5 / f6**: the connector editor's red button asks first; Cancel keeps the connector and its token.
- **Wave-3 instructions**:
  - The tick lines are now `on:` lines; Edit a skill and Edit a connector are `menu: true`.
  - "Claude and OpenAI" in connectors.js is fixed.
  - The two Deletes that did not ask (skills.js, connectors.js) now ask.
  - `kb` and `editConnector` stay exported.
  - `#ed-token`: base-3's ui/editor.js already empties password fields when the editor closes. The Connectors test asserts it is empty after closing.

### CSS (index.html, under `/* ==== tools-prompts ==== */` only)
- `.slash.is-below`: new, for TF3.
- `.kbd-list` columns `fit-content(50%) 1fr`.
- `.kbd-keys` and `.kbd-keys kbd`: new, for keys with words between them.
- `#setKeys .set-row` / `.set-row-text` / `.set-row-ctl` / `.kbd-note`.

All other classes the pages use come from ui/controls.js, and their rules were there.

### Tests first
I copied base-3 with the new test file into `…/ux/build/tools-prompts/base-copy`. There the backlog tests failed as the backlog describes:
- **Ctrl+Shift+O**: the chat became null and the chips were empty.
- **Frame heights**: frames grew, for example 451→484 px.
- **Preview policy**: the head was empty; the policy was in the body.
- **Picture made once**: "Create this picture" never showed, because the old block started by itself.

## Deviations
1. **Connectors say Remove**, not the red "Delete connector" that f6 proposed. The spec and the text rules use Remove for connected things. So:
   - the editor button says Remove (this needs `deleteLabel` in ui/editor.js);
   - the question is the same as from the row;
   - the toast is "Connector removed";
   - the gone text is "This connector was removed meanwhile.".
2. **picture-twice, "judged by that message's time"**: messages have no time of their own. So a block starts by itself only when it is in the last message and the chat was updated in the last 15 minutes.
3. **preview-creeps-taller measure**: I measure the root box plus the bottoms of the body's children instead of `b.offsetTop + b.offsetHeight + margin`. In Chrome `body.offsetTop` is 0, so that formula misses the top margin and collapsed child margins. Heights that only follow the frame are not sent again. Without this, a 100vh page crept from 770 to 1090 px, because the frame's height transition gives fractional steps.
4. **The redraw helper is copied, not shared.** The helper that keeps the focus and the search is about 12 lines, copied into skills.js, connectors.js and prompts.js. A shared one in ui/controls.js would touch every list there. The head button is made once per fill, because sectionHead replaces it on every call.
5. **Three inventory renames.** Three / list prompt notes now end in "…", so /improve, /review and /minutes are renamed in renames.json.
6. **Ctrl+,** does nothing behind an open dialog, like the other keys.

## Tests changed
- **New: test/ui/tools-page.test.js, 20 tests.**
  - The six from the spec:
    - 'Tools: a switch here and the line in the + menu are the same setting'
    - 'Skills: add, switch, edit and delete (it asks)'
    - 'Connectors: add, edit and remove (it asks); the note names Anthropic and OpenAI'
    - 'Prompts & commands: a prompt is used, a command runs, a prompt is deleted after a question'
    - 'Keyboard shortcuts lists Ctrl+, and Ctrl+, opens Settings'
    - 'a picture keeps its height once drawn' (this one also checks that a 240 px card ends near 240 px)
  - Plus:
    - 'Tools › Pictures: the image model, or the way to the OpenAI key'
    - 'Passwords & keys › Replace of a connector token: Remove in its editor asks first' (f6)
    - 'on a touch screen the note under the shortcuts does not say to point at a message'
    - '+ › Skills and + › Connectors: what each line opens, and Back from Edit a skill or Edit a connector' (TF7)
    - 'a line of + › Skills or + › Connectors acts on the settings as they are after a sync pull' (TF1)
    - 'the editors of a skill, a prompt and a connector save and delete it as the settings hold it after a sync pull' (TF2)
    - 'on the start screen the / list stays inside the window, also a low one and a phone' (TF3: 1280x860, 1366x650, 1280x600, 390x844, 390x500)
    - 'the / list keeps the chosen line in sight, and a new word chooses its first line' (TF4)
    - 'Shift+Enter, Shift+Tab and the Enter of an input method do not run the chosen line of the / list' (TF10)
    - 'the / list: the note that nothing was found is named by the box, and a long prompt is cut short' (f9, the 80-character cut)
    - 'Ctrl+Shift+O with a dialog open keeps the chat and the file attached to it'
    - 'a preview loads nothing from elsewhere, also a page whose body starts with a header'
    - 'a picture is made once: an older one on a click, the last one by itself, and a pull meanwhile keeps it'
    - 'the page logged no errors'
  - The tests use only the test stack's pretend services: a pretend image route and the key `sk-test-openai`.
- **No existing test file was changed.** menus.test.js changes are under Lines for the merge.

## Files outside the package
- **web/app/ui/editor.js**: `openEditor({ deleteLabel = 'Delete' })` sets the text of `#edDelete`, so the connector editor can say Remove (3 lines, plus a comment).
- **index.html**: CSS only, under the marker.

## compare.js (renames: …/ux/build/tools-prompts/renames.json, against ux/inventory-before.json)
The base had GONE 0, MOVED 54, NEW 57. The 50 extra NEW lines are the controls of the Tools and Prompts & commands pages.
```
GONE: in no screen any more (0)

MOVED or also elsewhere (54)
  button /summarizeSummarize the following text in at most 5 clear points: {{text}}   / list, a chat: the main screen  ->  / list
  button /translateTranslate into {{language}}. Keep the tone and the formatting: {{text}}   / list, a chat: the main screen  ->  / list
  button /emailWrite an e-mail to {{to}} about {{subject}}. Tone: {{tone}}. Short and clear.   / list, a chat: the main screen  ->  / list
  button /improveFix the spelling, grammar and style of this text. First give the improved text, -> button /improveFix the spelling, grammar and style of this text. First give the improved text,…   / list, a chat: the main screen  ->  / list
  button /explainExplain simply, with an example: {{topic}}   / list, a chat: the main screen  ->  / list
  button /reviewReview this code. First bugs and security problems, then improvements, with the -> button /reviewReview this code. First bugs and security problems, then improvements, with the…   / list, a chat: the main screen  ->  / list
  button /minutesWrite short minutes of this meeting: decisions, action items with owner and dead -> button /minutesWrite short minutes of this meeting: decisions, action items with owner and dea…   / list, a chat: the main screen  ->  / list
  button /newstart a new chat   / list, a chat: the main screen  ->  / list
  button /promptsmanage your saved prompts   / list, a chat: the main screen  ->  / list
  button /branchcopy this chat into a new one and continue there   / list, a chat: the main screen  ->  / list
  button /shortcutsshow keyboard shortcuts   / list, a chat: the main screen  ->  / list
  button /privatestart a private chat   / list, a chat: the main screen  ->  / list
  button /planturn Work plan on or off   / list, a chat: the main screen  ->  / list
  button /agentsturn Multi-agent on or off   / list, a chat: the main screen  ->  / list
  button /canvasopen the canvas   / list, a chat: the main screen  ->  / list
  button /diagrammake a diagram   / list, a chat: the main screen  ->  / list
  button /imagemake an image   / list, a chat: the main screen  ->  / list
  button /slidesmake a presentation   / list, a chat: the main screen  ->  / list
  button /costsshow what you spent   / list, a chat: the main screen  ->  / list
  button /memorywhat Sleutel remembers about you   / list, a chat: the main screen  ->  / list
  button /compareturn Compare models on or off   / list, a chat: the main screen  ->  / list
  button /filesfiles of this project   / list, a chat: the main screen  ->  / list
  button /tasksscheduled tasks   / list, a chat: the main screen  ->  / list
  button /shareshare this chat with a link   / list, a chat: the main screen  ->  / list
  button /computerturn the sandbox computer on or off   / list, a chat: the main screen  ->  / list
  button /environmentssandbox environments and what runs on the server   / list, a chat: the main screen  ->  / list
  button /terminalrun commands yourself in the sandbox of this chat   / list, a chat: the main screen  ->  / list
  input:text Your name   settings: tab-general  ->  settings: tab-personal
  textarea Instructions for every chat   settings: tab-general  ->  settings: tab-personal
  input:checkbox Read replies aloud automatically   settings: tab-general  ->  settings: tab-voice
  select LanguageAutomaticEnglish (US)English (UK)Dutch (Belgium)Dutch (Netherlands)French (Belgium   settings: tab-general  ->  settings: tab-voice
  select Reading speedSlowNormalA bit fasterFastVery fast   settings: tab-general  ->  settings: tab-voice
  select Speech to textAutomaticBrowserOpenAI (your key)   settings: tab-general  ->  settings: tab-voice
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
  button New environment   settings: tab-auto  ->  settings: tab-computer
  button From a Git repository -> button New environment   settings: tab-auto  ->  settings: tab-computer
  button Import -> button New environment   settings: tab-auto  ->  settings: tab-computer
  button Activity log   settings: tab-auto  ->  settings: tab-computer
  button Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security, settings: tab-vault
  button Export chats   settings: tab-privacy  ->  settings: tab-data
  button Import chats   settings: tab-privacy  ->  settings: tab-data
  button Delete all chats   settings: tab-privacy  ->  settings: tab-data
  input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (107)
  button Tools   (in: settings: tab-general, settings: shell)
  button Modes   (in: settings: tab-general, settings: shell)
  button Storage   (in: settings: tab-general, settings: shell)
  button Reduce   (in: settings: tab-look)
  button More   (in: settings: tab-look)
  select Popups   (in: settings: tab-look)
  input:checkbox Scroll to the bottom on send   (in: settings: tab-look)
  a Your prompts   (in: settings: tab-prompts)
  a Commands   (in: settings: tab-prompts)
  a Keyboard shortcuts   (in: settings: tab-prompts)
  button New prompt   (in: settings: tab-prompts)
  button Use /summarize   (in: settings: tab-prompts)
  button Options for /summarize   (in: settings: tab-prompts)
  button Use /translate   (in: settings: tab-prompts)
  button Options for /translate   (in: settings: tab-prompts)
  button Use /email   (in: settings: tab-prompts)
  button Options for /email   (in: settings: tab-prompts)
  button Use /improve   (in: settings: tab-prompts)
  button Options for /improve   (in: settings: tab-prompts)
  button Use /explain   (in: settings: tab-prompts)
  button Options for /explain   (in: settings: tab-prompts)
  button Use /review   (in: settings: tab-prompts)
  button Options for /review   (in: settings: tab-prompts)
  button Use /minutes   (in: settings: tab-prompts)
  button Options for /minutes   (in: settings: tab-prompts)
  button Run /new   (in: settings: tab-prompts)
  button Run /prompts   (in: settings: tab-prompts)
  button Run /branch   (in: settings: tab-prompts)
  button Run /shortcuts   (in: settings: tab-prompts)
  button Run /private   (in: settings: tab-prompts)
  button Run /plan   (in: settings: tab-prompts)
  button Run /agents   (in: settings: tab-prompts)
  button Run /canvas   (in: settings: tab-prompts)
  button Run /diagram   (in: settings: tab-prompts)
  button Run /image   (in: settings: tab-prompts)
  button Run /slides   (in: settings: tab-prompts)
  button Run /costs   (in: settings: tab-prompts)
  button Run /memory   (in: settings: tab-prompts)
  button Run /compare   (in: settings: tab-prompts)
  button Run /files   (in: settings: tab-prompts)
  button Run /tasks   (in: settings: tab-prompts)
  button Run /share   (in: settings: tab-prompts)
  button Run /computer   (in: settings: tab-prompts)
  button Run /environments   (in: settings: tab-prompts)
  button Run /terminal   (in: settings: tab-prompts)
  a Your AI services   (in: settings: tab-models)
  a Add a service   (in: settings: tab-models)
  a On this computer   (in: settings: tab-models)
  button Choose a model   (in: settings: tab-models)
  button Options for Anthropic   (in: settings: tab-models)
  summary Where your keys are kept   (in: settings: tab-models)
  summary If it does not connect   (in: settings: tab-models)
  input:checkbox Web search   (in: settings: tab-tools)
  input:checkbox Research   (in: settings: tab-tools)
  input:checkbox Read links   (in: settings: tab-tools)
  button New skill   (in: settings: tab-tools)
  input:checkbox Plain language   (in: settings: tab-tools)
  button Options for Plain language   (in: settings: tab-tools)
  input:checkbox Code reviewer   (in: settings: tab-tools)
  button Options for Code reviewer   (in: settings: tab-tools)
  input:checkbox Study coach   (in: settings: tab-tools)
  button Options for Study coach   (in: settings: tab-tools)
  button Add connector   (in: settings: tab-tools)
  button Add OpenAI key   (in: settings: tab-tools)
  button Manage   (in: settings: tab-tools)
  a Multi-agent   (in: settings: tab-modes)
  a Agents   (in: settings: tab-modes)
  a AI services   (in: settings: tab-modes)
  input:checkbox Multi-agent discussion   (in: settings: tab-modes)
  button 1   (in: settings: tab-modes)
  button 2   (in: settings: tab-modes)
  button 3   (in: settings: tab-modes)
  button Add agent   (in: settings: tab-modes)
  select Model for Analyst   (in: settings: tab-modes)
  button Options for Analyst   (in: settings: tab-modes)
  select Model for Critic   (in: settings: tab-modes)
  button Options for Critic   (in: settings: tab-modes)
  select Model for Pragmatist   (in: settings: tab-modes)
  button Options for Pragmatist   (in: settings: tab-modes)
  button Connect   (in: settings: tab-modes)
  input:checkbox Mix AI services   (in: settings: tab-modes)
  button Add a key to use it   (in: settings: tab-modes)
  input:checkbox Use Anthropic in the discussion   (in: settings: tab-modes)
  select Model for Anthropic   (in: settings: tab-modes)
  a Computer   (in: settings: tab-computer)
  a Environments   (in: settings: tab-computer)
  a Running now   (in: settings: tab-computer)
  a Agent programs   (in: settings: tab-computer)
  summary More about this   (in: settings: tab-computer, settings: tab-data, settings: tab-account)
  summary About this server   (in: settings: tab-computer)
  a Keys Sleutel uses   (in: settings: tab-vault)
  a Saved passwords   (in: settings: tab-vault)
  a Safety   (in: settings: tab-vault)
  input:search Search keys and passwords   (in: settings: tab-vault)
  input:checkbox Ask for my passphrase before showing or copying a password   (in: settings: tab-vault)
  input:checkbox Clear the clipboard after copying   (in: settings: tab-vault)
  button Archive all chats   (in: settings: tab-data)
  button Ask the browser   (in: settings: tab-storage)
  button All settings   (in: settings: shell)
  button Voice   (in: settings: shell)
  button Notifications   (in: settings: shell)
  button Prompts & commands   (in: settings: shell)
  button Scheduled tasks   (in: settings: shell)
  button Passwords & keys   (in: settings: shell)
  button Data controls   (in: settings: shell)
  button Undo   (in: settings: shell)
  button Save key   (in: settings: shell)
count settings: tab-general: 9 -> 10
count settings: tab-models: 30 -> 36
count settings: tab-look: 22 -> 26
count settings: tab-memory: 2 -> 0
count settings: tab-auto: 13 -> 0
count settings: tab-privacy: 5 -> 0
count settings: tab-account: 2 -> 3
count settings: shell: 11 -> 24
count a chat: the main screen: 54 -> 27
count settings: tab-personal: 0 -> 4
count settings: tab-voice: 0 -> 4
count settings: tab-prompts: 0 -> 38
count settings: tab-tools: 0 -> 14
count settings: tab-modes: 0 -> 21
count settings: tab-computer: 0 -> 15
count settings: tab-tasks: 0 -> 1
count settings: tab-security: 0 -> 1
count settings: tab-vault: 0 -> 8
count settings: tab-data: 0 -> 6
count settings: tab-storage: 0 -> 1
```

## Checks (result lines, on 2ea1265)
- **lint:** `✖ 5 problems (0 errors, 5 warnings)`. These are the baseline's five; visuals.js 'fs' moved from :106 to :116.
- **arch:** `# tests 10 # pass 10 # fail 0`
- **unit:** `# tests 233 # pass 233 # fail 0`
- **api+runner:** `# tests 504 # pass 499 # fail 0 # cancelled 0 # skipped 3 # todo 2`
- **Browser set** (once, `--test-concurrency=2`): `# tests 747 # pass 724 # fail 3 # cancelled 0 # skipped 1 # todo 19`. The 3 failures:
  - menus.test.js:149 and :614: these need the Lines for the merge.
  - settings-save.test.js:642: flaky, see below.
  - tools-page.test.js passed 20/20 in that run.
- **menus.test.js in a scratch copy** (`git archive 2ea1265` + the Lines for the merge): `# tests 30 # pass 30 # fail 0`
- **settings-save.test.js alone, 3 times:** `# tests 25 # pass 25 # fail 0` each time.

## Flaky
- **test/ui/settings-save.test.js:642** 'news from another device leaves the focus on the control that has it, also one drawn without an id of its own, and its part follows once the focus moves on'.
  - It failed once in the full set: at its last step (Usage & costs) the focus was on the body instead of 'Prices'.
  - It passed in 3 of 3 runs of its file alone.
  - This package does not touch that file or that part.
- The agents-live test known as flaky passed this time.

## Not finished
- menus.test.js:149 and :614 fail on this branch until the Lines for the merge below are applied. That file is topbar-canvas's, so I could neither change it nor mark the tests todo here.
- Nothing else in the spec, the backlog items or the review findings is left open.

## Lines for the merge
**test/ui/menus.test.js** (topbar-canvas). Verified in a scratch copy of 2ea1265: 30/30 pass.
- :182/:186 are the pages this package fills (test :149).
- :614 is review finding f9. The patch's `heard(...)` line is not in base-3's menus.test.js; add it only if the access round's `heard` helper is there.

The diff is also saved at `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tools-prompts/menus-merge-lines.diff`. The script that applies it is `…/merge-lines.py`.
```diff
@@ -179,11 +179,13 @@
-    ['App › {slashIco} Prompts & commands', 'Prompts & commands: Your own / prompts, the built-in commands, and the keyboard shortcuts.', foot],
+    ['App › {slashIco} Prompts & commands', 'Prompts & commands: Your own / prompts, the built-in commands, and the keyboard shortcuts.', '## Your prompts (7): #setPrompts',
+      '## Commands: #setCommands', '## Keyboard shortcuts: #setKeys', foot],
@@
-    ['AI › {plug} Tools', 'Tools: What Sleutel can use in a chat. These are the same switches as in the + menu. What you turn on stays on for every chat.', '## Computer: #setComputerTool', foot],
+    ['AI › {plug} Tools', 'Tools: What Sleutel can use in a chat. These are the same switches as in the + menu. What you turn on stays on for every chat.', '## Web: #setWeb',
+      '## Skills (3): #setSkills', '## Connectors (0) (Work with Anthropic and OpenAI models.): #setConnectors', '## Pictures: #setPictures', '## Computer: #setComputerTool', foot],
@@ -610,13 +612,15 @@
-// closes, the box is a plain text box again. A list that opens anew starts on its first line.
+// closes, the box is a plain text box again. A list that opens anew starts on its first line. A list that finds nothing
+// has the note that says so as its one line, which cannot be chosen: the box names it, so a screen reader reads it out.
 test('the message box is a combobox while the / list is open', async () => {
@@
-    return { ...a, chosen: d ? `${d.getAttribute('role')} ${d.getAttribute('aria-selected')} ${d.querySelector('b').textContent}` : null, selected: document.querySelectorAll('#slash [aria-selected="true"]').length };
+    const state = d && (d.getAttribute('aria-disabled') === 'true' ? 'disabled' : d.getAttribute('aria-selected'));
+    return { ...a, chosen: d ? `${d.getAttribute('role')} ${state} ${(d.querySelector('b') || d).textContent}` : null, selected: document.querySelectorAll('#slash [aria-selected="true"]').length };
@@ -629,9 +633,10 @@
+    const none = 'No prompt or command with that name. Add your own under + › Prompts and commands.';
     await page.fill('#input', '/zzz'); await page.waitForSelector('#slash .slash-note');
-    assert.equal(await page.textContent('#slash .slash-note'), 'No prompt or command with that name. Add your own under + › Prompts and commands.');
-    assert.deepEqual(await aria(), { ...combo, chosen: null, selected: 0 });
+    assert.equal(await page.textContent('#slash .slash-note'), none);
+    assert.deepEqual(await aria(), { ...combo, 'aria-activedescendant': 'slash-none', chosen: 'option disabled ' + none, selected: 0 });
```

## Defects seen in earlier waves, not fixed
1. **`#replyNews` makes the whole page scrollable by 16 px.** `#replyNews` (index.html:1249) is `class="sr"`. `.sr` (index.html:59) is `position:absolute` without top or left, so the element sits below the window: its bottom is at 876 px at 1280x860.
   - The document itself can therefore scroll 16 px (`documentElement.scrollHeight − clientHeight = 16`, the same on base-3).
   - A `scrollIntoView` inside Settings scrolls the page and moves the Settings dialog up, cutting off its title. I saw this in my first connector screenshot; my script now scrolls only `#setBody`.
   - Pressing Tab through the Tools page did not move it.
   - The element came in with 7bce90a. Probes: `…/tools-prompts/probe/root-room.js` and `dialog-scroll.js`.
2. **Lists can lose the focus when an editor closes.** ui/settings-pages.js:78 redraws every part of the page when an editor that was open over Settings closes. ui/controls.js `sectionHead` replaces the section's head button on every call.
   - So a part that does not keep its own focus loses it to the body when its editor closes. My parts did this before I added their redraw helper: after Remove in a connector's editor, the focus went to the body.
   - My parts keep the focus now. I did not check other packages' parts.

## Screenshots
`/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tools-prompts/shots/` holds 36 PNGs: `{desk,phone}-{light,dark}-` followed by one of:
- `01-tools-top`
- `02-tools-connectors-pictures`
- `03-tools-a-connector`
- `04-prompts-top`
- `05-prompts-commands`
- `06-prompts-shortcuts`
- `07-plus-skills` (+ › Skills with switch lines)
- `08-shortcuts-panel`
- `09-previews` (a 240 px card and an svg at their own height)

They are 1280x860 and 390x844, light and dark, made by `…/tools-prompts/shots-tools.js`. No console errors appeared at either size. I looked through them and they look right.

## Check

Verdict: pass

### Issues

- **should** web/app/features/prompts.js:219 (fromSettings)
  After Use or Run, the focus can end up on the + button instead of the message box. This happens when Settings first asks 'Discard the … key you typed?' and the person answers Discard. The 300 ms fallback of `closed` starts before closeSettingsDialog() runs. A person always takes longer than 300 ms to answer, so `closed` has already resolved when they click. run() then goes before Settings' close event, and ui/dialog.js giveFocusBack afterwards moves the focus to the opener of Settings. Probe verify/probe-b.js: Settings opened through + › Settings, a key typed in Models & keys and not saved, then Use /plainprobe and Discard after 800 ms. Result: the text is in the message box but the focus is on #attach. Without the question, the focus is on #input. Run /new behaves the same way. For the person: the prompt is there, but typing goes nowhere and Enter opens the + menu.
  Fix: Start the wait after the close, not before it: `const d = $('settings'); await closeSettingsDialog(); if (d.open) return; await new Promise(ok => { d.addEventListener('close', ok, { once: true }); setTimeout(ok, 300); }); run();`. The close event is queued as a task, so a listener added after the await still receives it. Add a test to tools-page.test.js: an unsaved key, then Use, then Discard after about 0.5 s, and the focus is on #input.
- **should** web/app/ui/shortcuts.js:69 (Ctrl+,), together with ui/events.js:40
  Ctrl+, opens Settings over a menu that is already open (the + menu, the model menu, a chat's ⋯ menu), and that menu stays open behind the dialog. Settings' Esc handler (events.js:40) keeps Settings open while any .menu exists. So the first Esc only closes the hidden menu, nothing visible changes, and a second Esc is needed. Confirmed by verify/probe-a.js, probe-b.js (screenshots b-plus-then-ctrl-comma.png and b-after-one-esc.png) and probe-c.js (a chat's menu). Ctrl+/ over the same menu closes with one Esc, so the problem belongs to the new shortcut.
  Fix: Close the open menu before Settings opens: import closeMenu from './menu.js' and use `if (!dlg) { if (menuEl) closeMenu(); openSettings(); }`, or ignore Ctrl+, while menuEl is set. Add a test: with the + menu open, Ctrl+, then one Esc closes Settings.
- **nit** web/app/features/skills.js:105-106, web/app/features/connectors.js:112-113, web/app/features/prompts.js:229-230
  The Edit, Delete and Remove lines of the rows' 'Options for …' menus each open a dialog (the editor or the question), but they are not marked dialog: true. So they lack aria-haspopup="dialog". This package's own + menu lines (New skill, the Edit a … lists) are marked, as are the row menus in tasks.js:188-189 and sandbox/settings.js:112.
  Fix: Add `dialog: true` to those six lines, and have the optionsOf helper in tools-page.test.js check aria-haspopup.
- **nit** ux/build/tools-prompts/renames.json (caused by web/app/features/prompts.js:72)
  compare shows GONE 0, but 3 renames go beyond the foundation's list, and the acceptance ('nothing GONE except the user button') does not name them. The / list lines /improve, /review and /minutes now end in '…' (excerpt(p.text, 80), from review finding (8)). They are the same controls, with the cut now marked.
  Fix: Carry these 3 entries into the merge's renames.json, and record that review finding (8) is what allows them.
- **nit** web/app/ui/shortcuts.js:20 (kb)
  kb() now writes Mac keys in Mac order (Ctrl+Shift+O becomes ⇧⌘O, as the spec asks), and Settings lists ⌘, on a Mac. No test runs with a Mac platform, so this new behaviour is untested.
  Fix: Add a short browser test in a context whose init script makes navigator.platform return 'MacIntel' (Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' })). Check that the panel and the Settings rows show ⇧⌘O, ⌘, and ⇧⌘;.

### Checker checks

All checks ran on gui-tools-prompts at 2ea1265 (on base-3 6a2a965). `git diff base-3...HEAD` gives 9 files, +1401/−93. The worktree was left untouched (git status clean). Outputs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tools-prompts/verify/.

1. Spec. Every part is built as written, with the texts and ids from the spec:
- webToolsSettings: #toolWeb, #toolResearch, #toolLinks, with the exact texts. Web search and Research are saved as a pair, so Undo puts both back, as the + menu does.
- skillsSettings: #skillNew, #skillOn-/#skillMenu-<id>. Delete asks 'Delete this skill?'.
- connectorsSettings: #connNew. Remove asks 'Remove connector “name”?' and the editor button says Remove. The empty line and the description 'Work with Anthropic and OpenAI models.' are there, and the + menu note says the same.
- picturesSettings: the #picModel select, or the #picKey door 'Add OpenAI key'.
- + › Skills and + › Connectors lines are menuitemcheckbox. Manage lines and editors are kept.
- promptsSettings: search from 8, #promptNew, Use, Options with Edit and Delete asking 'Delete this prompt?'.
- commandsSettings: Run on each row, in / list order.
- shortcutsSettings: the 14 nav rows and the note. The note leaves out the hover words on touch.
- Ctrl+, opens General on a computer and the list on a phone; it does nothing behind a dialog.
- Picture frames ignore height changes of 2 px or less.
- One difference: prompt rows show an excerpt of the whole text rather than its 'first line'. It matches the / list, so I accept it.

2. Nothing lost. inventory.js and compare.js against ux/inventory-before.json with ux/build/tools-prompts/renames.json: GONE 0, MOVED 54, NEW 107, inventory errors []. renames.json is merge-2b's list plus 3 (see the nit). Controls the inventory cannot see are covered by tools-page.test.js (20 tests, including the six named ones) and by my probes probe-a.js, probe-b.js and probe-c.js. The probes covered:
- Ctrl+, over menus and over the / list.
- Use and Run focus on a phone.
- Ctrl+, from the search field.
- Overflow of the Tools and Prompts pages at 1280x860 and 390x844 in light and dark: none (document scroll 0, nothing past the viewport). I also looked at the builder's 36 screenshots.

3. Correctness.
- No data loss found. Items are found again by id after a sync pull, splice works in place, and GONE messages show when an item was deleted meanwhile. The image is written into the message as it is kept now.
- Texts are set with textContent, so no injection.
- The preview's CSP meta now comes first, which closes the <header> escape.
- No console errors in the probes or in tools-page.test.js.
- Found two focus/keyboard defects (the shoulds).

4. Rules.
- Only the package's own files changed, plus ui/editor.js: deleteLabel, 2 lines, named in the report, no wave-3 owner.
- index.html changes only CSS under the tools-prompts marker.
- No new modules, so no preload lines are needed.
- Tests added, none deleted.
- Pretend keys and pretend services only.
- menus.test.js:149 and :614 fail on the branch until the builder's Lines for the merge (menus-merge-lines.diff) are applied. That file belongs to topbar-canvas. With the diff applied in a scratch copy (since removed), menus.test.js passes 30/30 (menus-merged.txt).

5. Suites.
- lint: 0 errors, 5 warnings (same as baseline).
- arch: 10/10, KNOWN_UPWARD unchanged.
- unit: 233/233.
- api+runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo (same as baseline).
- tools-page.test.js alone: 20/20 in 29 s.
- Whole browser set, run once at --test-concurrency=2 (browser-all.txt): 747 tests, 725 pass, 2 fail, 1 skipped, 19 todo. The 2 failures are exactly menus.test.js:149 and :614 (the Lines for the merge). The totals equal the baseline's 727 plus the 20 new tests.
- No timeouts, and no flaky test this run: the agents-live test and settings-save:642 passed.

## Fix round

Commits: 5220241 Use and Run in Settings leave the focus in the message box; Ctrl+, closes an open menu

### Fixed

- 1 (should) prompts.js fromSettings: when Settings asked about a typed key and Discard came after more than 300 ms, Use and Run left the focus on the + button. Now the wait for the close event, with its 300 ms fallback, starts only after closeSettingsDialog() has closed Settings (the checker's code). Proof: the new test 'Use and Run after Settings asked about a key typed and not saved: the focus is in the message box' (tools-page.test.js:459) failed on 2ea1265 with focus 'attach' and passes now. Probe B, re-run on the fix: focus 'input' after Discard at 800 ms, for Use and for Run /new.
- 2 (should) shortcuts.js Ctrl+,: an open menu now closes before Settings opens: if (!dlg) { if (menuEl) closeMenu(); openSettings(); }. Proof: the new test 'Ctrl+, over an open menu closes that menu, and one Esc closes Settings' (:553) runs for the + menu and the model menu. It checks that the menu is gone and aria-expanded is 'false' after Ctrl+, and that one Esc closes Settings with the focus back on the menu's button. It failed on 2ea1265 and passes now. Probe C: a chat's menu closes on Ctrl+, and one Esc gives the focus to 'Options for Test chat'.
- 3 (nit) dialog: true (aria-haspopup='dialog') on six menu lines: Edit and Delete in skills.js, Edit and Remove in connectors.js, Edit and Delete in prompts.js. Proof: optionsOf in tools-page.test.js now reports aria-haspopup. The Skills, Connectors and Prompts & commands tests expect 'Edit dialog' and '!Delete dialog' or '!Remove dialog'. They failed on 2ea1265 and pass now.
- 4 (nit) The 3 renames go beyond the foundation's list: the / list lines /improve, /review and /minutes now end in '…'. No code change. The 3 entries stay in ux/build/tools-prompts/renames.json. They are listed under Lines for the merge for the merge's renames.json, and the report records that review finding (8) of wave 2b allows them. That finding is excerpt(p.text, 80), which marks the cut with '…'.
- 5 (nit) Mac key order: new test 'on a Mac the shortcuts are written with ⇧ and ⌘, as ⇧⌘O and ⌘,' (:571), in a context where navigator.platform is 'MacIntel'. It checks the panel keys, the Settings › Keyboard shortcuts rows ('New chat: ⇧⌘O', 'Copy the last reply: ⇧⌘;', 'Open Settings: ⌘,') and the start hint, and that ⌘, opens Settings. The behaviour was already right, so this test also passed before the cures.

### Rejected

- none

### Checks

```

lint: ✖ 5 problems (0 errors, 5 warnings). These are the same 5 warnings as on 2ea1265 and base-3.
arch: # tests 10 # pass 10 # fail 0
unit: # tests 233 # pass 233 # fail 0
api+runner: # tests 504 # pass 499 # fail 0 # cancelled 0 # skipped 3 # todo 2
tools-page.test.js before the cures: # tests 23 # pass 18 # fail 5. These are the 5 failures the issues predict.
tools-page.test.js after the cures: # tests 23 # pass 23 # fail 0
Whole browser set, run once with --test-concurrency=2: # tests 750 # pass 728 # fail 2 # cancelled 0 # skipped 1 # todo 19 (358 s). There were no timeouts. The 2 failures are menus.test.js:149 and :614, which need the Lines for the merge, as on 2ea1265.
menus.test.js in a scratch copy of 5220241 with the Lines for the merge applied: # tests 30 # pass 30 # fail 0
inventory.js: errors []
compare.js (with renames.json): GONE 0, MOVED 54, NEW 107. This is identical to the checker's output for 2ea1265.
Flaky: none.

```

### Fixer report

# tools-prompts: Fix round

All five issues are confirmed and dealt with, in one new commit on the builder's 2ea1265; none is rejected. Use and Run now leave the focus in the message box even after a slow Discard, and Ctrl+, closes an open menu before Settings opens. All checks match the baseline. The whole browser set has 2 failures: the two menus.test.js tests that need the Lines for the merge, as on 2ea1265.

- **Commit:** **5220241** "Use and Run in Settings leave the focus in the message box; Ctrl+, closes an open menu". It is on branch `gui-tools-prompts`, after 2ea1265. The message ends with the usual trailer.
- **Worktree:** `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/tools-prompts`
- **Changes:** 5 files, all of them this package's (+114 −16):
  - `web/app/features/prompts.js`
  - `web/app/ui/shortcuts.js`
  - `web/app/features/skills.js`
  - `web/app/features/connectors.js`
  - `test/ui/tools-page.test.js`
- **Order of work:**
  1. I wrote the tests the checker asked for and ran them on the unfixed code. tools-page.test.js then had 23 tests: 18 passed and 5 failed, which are the 5 failures the issues predict (`fix-run-before.txt`).
  2. After the cures it passes 23/23 (`fix-run-after.txt`).
  3. I re-ran the checker's probes B and C on the fix. Copies, output and screenshots are in `fix-probes/`.

## Fixed, issue by issue

### 1 (should) After a slow Discard, Use and Run left the focus on + (fixed)
- **Confirmed.** In `fromSettings` (prompts.js), the 300 ms fallback started before `await closeSettingsDialog()`.
  - Settings first asks "Discard the … key you typed?". When the answer takes longer than 300 ms, the timer has already ended the wait.
  - So Use or Run ran right after Settings closed, before the dialog's `close` event.
  - In that event, ui/dialog.js gives the focus back to the button that opened Settings, the + (`#attach`). That took the focus away from the message box.
  - The checker's probe B on 2ea1265 showed `focus: "attach"` for Use and for Run /new, with Discard after 800 ms.
- **Cure.** This is the checker's code.
  - The wait for `close`, with its 300 ms fallback, now starts after `closeSettingsDialog()` has closed Settings.
  - `if (d.open) return;` stays, for when the answer is Keep editing.
  - The new listener is added in the microtask after `close()`, which comes before the task that sends the event. ui/dialog.js added its listener at the first open, so it still hears the event first: it gives the focus back first, then Use or Run puts the focus in the message box. The comment in the code explains this.
- **Proof.** New test 'Use and Run after Settings asked about a key typed and not saved: the focus is in the message box' (tools-page.test.js:459).
  - It opens Settings from + › Settings and types a pretend key, `sk-test-typed-not-saved`, which is never saved.
  - It clicks Use /plainone, and later Run /new. Each time it checks the question, waits 700 ms and clicks Discard.
  - It expects Settings closed, the focus on `#input`, the prompt text in the box, and `unsavedIds()` to be `[]`.
  - On 2ea1265 it failed with `focus: 'attach'`. Now it passes.
  - Probe B on the fix gives `focus: "input"` for Use and for Run /new, with and without the question.

### 2 (should) Ctrl+, over an open menu (fixed)
- **Confirmed.** Ctrl+, opened Settings while the + menu, the model menu or a chat's ⋯ menu stayed open behind it, with its aria-expanded still "true".
  - ui/events.js:40 ignores Esc in Settings while a `.menu` exists, so the first Esc only closed the hidden menu.
  - The checker's probes on 2ea1265 showed Settings still open after one Esc: probe B with the + menu, probe C with a chat's menu.
- **Cure.** This is the checker's line, in ui/shortcuts.js: `if (!dlg) { if (menuEl) closeMenu(); openSettings(); }`.
  - `closeMenu()` gives the focus back to the menu's button. Settings then opens with that button as its opener, and gives the focus back to it when it closes.
  - Only one menu is open at a time, because `openMenu` closes the one before it. So a submenu such as + › Prompts and commands closes the same way. I read this in the code; no test covers the submenu case on its own.
- **Proof.** New test 'Ctrl+, over an open menu closes that menu, and one Esc closes Settings' (:553). It runs for `#attach` and for `#modelBtn`.
  - After Ctrl+, Settings is open, there is no `.menu`, and aria-expanded is "false".
  - After one Esc, Settings is closed and the focus is on the menu's button.
  - On 2ea1265 it failed: the menu was still open and aria-expanded was "true". Now it passes.
  - Probe C on the fix: a chat's ⋯ menu closes on Ctrl+, and one Esc puts the focus on "Options for Test chat".
  - Screenshots `fix-probes/b-plus-then-ctrl-comma.png` and `fix-probes/b-after-one-esc.png` show no menu behind Settings, and the focus ring on + after one Esc.

### 3 (nit) Edit, Delete and Remove lacked aria-haspopup="dialog" (fixed)
- **Confirmed** in `lineOf` of ui/menu.js: aria-haspopup="dialog" is set only on lines with `dialog: true`. Edit opens an editor, and Delete or Remove opens a question, so these lines should say that they open a dialog.
- **Cure.** `dialog: true` on six lines:
  - Edit and Delete in skills.js (skillRow);
  - Edit and Remove in connectors.js (connectorRow);
  - Edit and Delete in prompts.js (promptRow).
- **Proof.** `optionsOf` in tools-page.test.js now also returns what each line opens, for example '!Delete dialog'. The 3 tests that use it expect these values (see Tests changed). They failed on 2ea1265 and pass now.

### 4 (nit) Three renames go beyond the foundation's list (recorded; no code change)
- **Confirmed.** compare.js gives GONE 0 only because `ux/build/tools-prompts/renames.json` has 3 entries more than merge-2b's list. They are the / list lines /improve, /review and /minutes, which now end in '…'.
- **Cause.** Review finding (8) of wave 2b: the / list now cuts a long prompt with `excerpt(p.text, 80)`, and that marks the cut with '…'. They are the same three controls; only the cut is now marked. **Review finding (8) is what allows these 3 renames.**
- **For the merge:** carry the 3 entries into the merge's renames.json (see Lines for the merge).

### 5 (nit) The Mac key order had no test (test added)
- **Confirmed.** No test ran with a Mac platform, so the ⌥⇧⌘ order that `kb()` writes was not pinned.
- **New test** 'on a Mac the shortcuts are written with ⇧ and ⌘, as ⇧⌘O and ⌘,' (:571):
  - It runs in a new browser context where `navigator.platform` returns 'MacIntel', and `/api/` and localhost are refused.
  - The panel must show exactly ⇧⌘O ⌘K ⌘B ⌘U ⇧⌘; ⇧⌘E ⌘End Esc Enter ⇧Enter / ⌘/ ? ⌘, ⇧F10 Menu.
  - The start hint must read "Type / for your prompts and commands. Press ⌘/ for shortcuts."
  - ⌘, must open Settings.
  - Settings › Keyboard shortcuts must show the same keys, with the rows "New chat: ⇧⌘O", "Copy the last reply: ⇧⌘;" and "Open Settings: ⌘,".
- It pins behaviour that was already right, so it passed before the cures too.

## Rejected
None.

## Noted, not changed
- Ctrl+/ and ? still open the shortcut panel over an open menu. One Esc closes both, and the focus goes to the message box (probe C, the same as on 2ea1265). The checker found this fine.

## Deviations
- The cures of issues 1 and 2 are the checker's proposed code; only the comments are longer.
- The test for issue 1 waits 700 ms before Discard instead of "about 0.5 s". This keeps it well above the 300 ms fallback.

## Tests changed
All changes are in `test/ui/tools-page.test.js`, which is this package's file. No other test file changed. The file now has 23 tests.

**Helper `optionsOf`.** It now returns each line of a ⋯ menu together with its aria-haspopup, for example 'Edit dialog' or '!Delete dialog'. This lets the tests check issue 3.

**Three tests have new expectations**, because of issue 3:

| Test | Now expects |
|---|---|
| 'Skills: add, switch, edit and delete (it asks)' | `['Edit dialog', '!Delete dialog']` |
| 'Connectors: add, edit and remove (it asks); the note names Anthropic and OpenAI' | `['Edit dialog', '!Remove dialog']` |
| 'Prompts & commands: a prompt is used, a command runs, a prompt is deleted after a question' | `['Edit dialog', '!Delete dialog']` |

**New tests:**
- 'Use and Run after Settings asked about a key typed and not saved: the focus is in the message box' (issue 1)
- 'Ctrl+, over an open menu closes that menu, and one Esc closes Settings' (issue 2)
- 'on a Mac the shortcuts are written with ⇧ and ⌘, as ⇧⌘O and ⌘,' (issue 5)

## Files touched outside the package
None in this round. The builder's earlier changes outside the package are unchanged: web/app/ui/editor.js deleteLabel, and the CSS under the package's marker in index.html.

## Checks (result lines)
| Check | Result line | Compared with |
|---|---|---|
| lint | `✖ 5 problems (0 errors, 5 warnings)` | the same 5 warnings as on 2ea1265 and base-3: chat/versions.js:5 (two), core/providers.js:124, features/visuals.js:116, features/voice.js:80 |
| arch | `# tests 10 # pass 10 # fail 0` | the same as the baseline; KNOWN_UPWARD did not grow |
| unit | `# tests 233 # pass 233 # fail 0` | the same as the baseline |
| api + runner | `# tests 504 # pass 499 # fail 0 # cancelled 0 # skipped 3 # todo 2` | the same as the baseline |
| tools-page.test.js, before the cures | `# tests 23 # pass 18 # fail 5` | the 5 failures the issues predict |
| tools-page.test.js, after the cures | `# tests 23 # pass 23 # fail 0` | |
| Whole browser set, once, `--test-concurrency=2` | `# tests 750 # pass 728 # fail 2 # cancelled 0 # skipped 1 # todo 19` (358 s) | 2ea1265's 747 tests plus the 3 new ones |
| menus.test.js in a scratch copy of 5220241, with the Lines for the merge applied by `merge-lines.py` | `# tests 30 # pass 30 # fail 0` | the scratch copy was removed afterwards; the output is in `run-menus-scratch-fix.txt` |
| inventory.js | `errors []` | |
| compare.js | GONE 0, MOVED 54, NEW 107 | identical to the checker's output for 2ea1265, apart from that file's trailing "exit 0" line |

The 2 browser failures are both in menus.test.js:
- :149 'Settings: the pages in their groups and what stands on each';
- :614 'the message box is a combobox while the / list is open'.

These are exactly the two that need the Lines for the merge, as on 2ea1265. No test timed out.

## Flaky tests
None in this run. The builder once saw settings-save.test.js:642 fail in the whole set; alone it passed 3 of 3, and it passed in this run.

## compare.js output
These ran from the scratchpad folder:

```
node ux/inventory.js gui/tools-prompts ux/build/tools-prompts/inventory.json
node ux/compare.js ux/inventory-before.json ux/build/tools-prompts/inventory.json ux/build/tools-prompts/renames.json
```

```
GONE: in no screen any more (0)

MOVED or also elsewhere (54)
  button /summarizeSummarize the following text in at most 5 clear points: {{text}}   / list, a chat: the main screen  ->  / list
  button /translateTranslate into {{language}}. Keep the tone and the formatting: {{text}}   / list, a chat: the main screen  ->  / list
  button /emailWrite an e-mail to {{to}} about {{subject}}. Tone: {{tone}}. Short and clear.   / list, a chat: the main screen  ->  / list
  button /improveFix the spelling, grammar and style of this text. First give the improved text, -> button /improveFix the spelling, grammar and style of this text. First give the improved text,…   / list, a chat: the main screen  ->  / list
  button /explainExplain simply, with an example: {{topic}}   / list, a chat: the main screen  ->  / list
  button /reviewReview this code. First bugs and security problems, then improvements, with the -> button /reviewReview this code. First bugs and security problems, then improvements, with the…   / list, a chat: the main screen  ->  / list
  button /minutesWrite short minutes of this meeting: decisions, action items with owner and dead -> button /minutesWrite short minutes of this meeting: decisions, action items with owner and dea…   / list, a chat: the main screen  ->  / list
  button /newstart a new chat   / list, a chat: the main screen  ->  / list
  button /promptsmanage your saved prompts   / list, a chat: the main screen  ->  / list
  button /branchcopy this chat into a new one and continue there   / list, a chat: the main screen  ->  / list
  button /shortcutsshow keyboard shortcuts   / list, a chat: the main screen  ->  / list
  button /privatestart a private chat   / list, a chat: the main screen  ->  / list
  button /planturn Work plan on or off   / list, a chat: the main screen  ->  / list
  button /agentsturn Multi-agent on or off   / list, a chat: the main screen  ->  / list
  button /canvasopen the canvas   / list, a chat: the main screen  ->  / list
  button /diagrammake a diagram   / list, a chat: the main screen  ->  / list
  button /imagemake an image   / list, a chat: the main screen  ->  / list
  button /slidesmake a presentation   / list, a chat: the main screen  ->  / list
  button /costsshow what you spent   / list, a chat: the main screen  ->  / list
  button /memorywhat Sleutel remembers about you   / list, a chat: the main screen  ->  / list
  button /compareturn Compare models on or off   / list, a chat: the main screen  ->  / list
  button /filesfiles of this project   / list, a chat: the main screen  ->  / list
  button /tasksscheduled tasks   / list, a chat: the main screen  ->  / list
  button /shareshare this chat with a link   / list, a chat: the main screen  ->  / list
  button /computerturn the sandbox computer on or off   / list, a chat: the main screen  ->  / list
  button /environmentssandbox environments and what runs on the server   / list, a chat: the main screen  ->  / list
  button /terminalrun commands yourself in the sandbox of this chat   / list, a chat: the main screen  ->  / list
  input:text Your name   settings: tab-general  ->  settings: tab-personal
  textarea Instructions for every chat   settings: tab-general  ->  settings: tab-personal
  input:checkbox Read replies aloud automatically   settings: tab-general  ->  settings: tab-voice
  select LanguageAutomaticEnglish (US)English (UK)Dutch (Belgium)Dutch (Netherlands)French (Belgium   settings: tab-general  ->  settings: tab-voice
  select Reading speedSlowNormalA bit fasterFastVery fast   settings: tab-general  ->  settings: tab-voice
  select Speech to textAutomaticBrowserOpenAI (your key)   settings: tab-general  ->  settings: tab-voice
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
  button New environment   settings: tab-auto  ->  settings: tab-computer
  button From a Git repository -> button New environment   settings: tab-auto  ->  settings: tab-computer
  button Import -> button New environment   settings: tab-auto  ->  settings: tab-computer
  button Activity log   settings: tab-auto  ->  settings: tab-computer
  button Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security, settings: tab-vault
  button Export chats   settings: tab-privacy  ->  settings: tab-data
  button Import chats   settings: tab-privacy  ->  settings: tab-data
  button Delete all chats   settings: tab-privacy  ->  settings: tab-data
  input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (107)
  button Tools   (in: settings: tab-general, settings: shell)
  button Modes   (in: settings: tab-general, settings: shell)
  button Storage   (in: settings: tab-general, settings: shell)
  button Reduce   (in: settings: tab-look)
  button More   (in: settings: tab-look)
  select Popups   (in: settings: tab-look)
  input:checkbox Scroll to the bottom on send   (in: settings: tab-look)
  a Your prompts   (in: settings: tab-prompts)
  a Commands   (in: settings: tab-prompts)
  a Keyboard shortcuts   (in: settings: tab-prompts)
  button New prompt   (in: settings: tab-prompts)
  button Use /summarize   (in: settings: tab-prompts)
  button Options for /summarize   (in: settings: tab-prompts)
  button Use /translate   (in: settings: tab-prompts)
  button Options for /translate   (in: settings: tab-prompts)
  button Use /email   (in: settings: tab-prompts)
  button Options for /email   (in: settings: tab-prompts)
  button Use /improve   (in: settings: tab-prompts)
  button Options for /improve   (in: settings: tab-prompts)
  button Use /explain   (in: settings: tab-prompts)
  button Options for /explain   (in: settings: tab-prompts)
  button Use /review   (in: settings: tab-prompts)
  button Options for /review   (in: settings: tab-prompts)
  button Use /minutes   (in: settings: tab-prompts)
  button Options for /minutes   (in: settings: tab-prompts)
  button Run /new   (in: settings: tab-prompts)
  button Run /prompts   (in: settings: tab-prompts)
  button Run /branch   (in: settings: tab-prompts)
  button Run /shortcuts   (in: settings: tab-prompts)
  button Run /private   (in: settings: tab-prompts)
  button Run /plan   (in: settings: tab-prompts)
  button Run /agents   (in: settings: tab-prompts)
  button Run /canvas   (in: settings: tab-prompts)
  button Run /diagram   (in: settings: tab-prompts)
  button Run /image   (in: settings: tab-prompts)
  button Run /slides   (in: settings: tab-prompts)
  button Run /costs   (in: settings: tab-prompts)
  button Run /memory   (in: settings: tab-prompts)
  button Run /compare   (in: settings: tab-prompts)
  button Run /files   (in: settings: tab-prompts)
  button Run /tasks   (in: settings: tab-prompts)
  button Run /share   (in: settings: tab-prompts)
  button Run /computer   (in: settings: tab-prompts)
  button Run /environments   (in: settings: tab-prompts)
  button Run /terminal   (in: settings: tab-prompts)
  a Your AI services   (in: settings: tab-models)
  a Add a service   (in: settings: tab-models)
  a On this computer   (in: settings: tab-models)
  button Choose a model   (in: settings: tab-models)
  button Options for Anthropic   (in: settings: tab-models)
  summary Where your keys are kept   (in: settings: tab-models)
  summary If it does not connect   (in: settings: tab-models)
  input:checkbox Web search   (in: settings: tab-tools)
  input:checkbox Research   (in: settings: tab-tools)
  input:checkbox Read links   (in: settings: tab-tools)
  button New skill   (in: settings: tab-tools)
  input:checkbox Plain language   (in: settings: tab-tools)
  button Options for Plain language   (in: settings: tab-tools)
  input:checkbox Code reviewer   (in: settings: tab-tools)
  button Options for Code reviewer   (in: settings: tab-tools)
  input:checkbox Study coach   (in: settings: tab-tools)
  button Options for Study coach   (in: settings: tab-tools)
  button Add connector   (in: settings: tab-tools)
  button Add OpenAI key   (in: settings: tab-tools)
  button Manage   (in: settings: tab-tools)
  a Multi-agent   (in: settings: tab-modes)
  a Agents   (in: settings: tab-modes)
  a AI services   (in: settings: tab-modes)
  input:checkbox Multi-agent discussion   (in: settings: tab-modes)
  button 1   (in: settings: tab-modes)
  button 2   (in: settings: tab-modes)
  button 3   (in: settings: tab-modes)
  button Add agent   (in: settings: tab-modes)
  select Model for Analyst   (in: settings: tab-modes)
  button Options for Analyst   (in: settings: tab-modes)
  select Model for Critic   (in: settings: tab-modes)
  button Options for Critic   (in: settings: tab-modes)
  select Model for Pragmatist   (in: settings: tab-modes)
  button Options for Pragmatist   (in: settings: tab-modes)
  button Connect   (in: settings: tab-modes)
  input:checkbox Mix AI services   (in: settings: tab-modes)
  button Add a key to use it   (in: settings: tab-modes)
  input:checkbox Use Anthropic in the discussion   (in: settings: tab-modes)
  select Model for Anthropic   (in: settings: tab-modes)
  a Computer   (in: settings: tab-computer)
  a Environments   (in: settings: tab-computer)
  a Running now   (in: settings: tab-computer)
  a Agent programs   (in: settings: tab-computer)
  summary More about this   (in: settings: tab-computer, settings: tab-data, settings: tab-account)
  summary About this server   (in: settings: tab-computer)
  a Keys Sleutel uses   (in: settings: tab-vault)
  a Saved passwords   (in: settings: tab-vault)
  a Safety   (in: settings: tab-vault)
  input:search Search keys and passwords   (in: settings: tab-vault)
  input:checkbox Ask for my passphrase before showing or copying a password   (in: settings: tab-vault)
  input:checkbox Clear the clipboard after copying   (in: settings: tab-vault)
  button Archive all chats   (in: settings: tab-data)
  button Ask the browser   (in: settings: tab-storage)
  button All settings   (in: settings: shell)
  button Voice   (in: settings: shell)
  button Notifications   (in: settings: shell)
  button Prompts & commands   (in: settings: shell)
  button Scheduled tasks   (in: settings: shell)
  button Passwords & keys   (in: settings: shell)
  button Data controls   (in: settings: shell)
  button Undo   (in: settings: shell)
  button Save key   (in: settings: shell)
count settings: tab-general: 9 -> 10
count settings: tab-models: 30 -> 36
count settings: tab-look: 22 -> 26
count settings: tab-memory: 2 -> 0
count settings: tab-auto: 13 -> 0
count settings: tab-privacy: 5 -> 0
count settings: tab-account: 2 -> 3
count settings: shell: 11 -> 24
count a chat: the main screen: 54 -> 27
count settings: tab-personal: 0 -> 4
count settings: tab-voice: 0 -> 4
count settings: tab-prompts: 0 -> 38
count settings: tab-tools: 0 -> 14
count settings: tab-modes: 0 -> 21
count settings: tab-computer: 0 -> 15
count settings: tab-tasks: 0 -> 1
count settings: tab-security: 0 -> 1
count settings: tab-vault: 0 -> 8
count settings: tab-data: 0 -> 6
count settings: tab-storage: 0 -> 1
```

## Lines for the merge
1. **test/ui/menus.test.js** (topbar-canvas's file). The builder's lines are unchanged: `menus-merge-lines.diff`, which `merge-lines.py` applies. I checked them again on 5220241, and menus.test.js passes 30/30.
2. **The merge's renames.json** gets these 3 entries. Review finding (8) of wave 2b allows them: `excerpt(p.text, 80)` marks the cut with '…'.

```
"button /improveFix the spelling, grammar and style of this text. First give the improved text,": "button /improveFix the spelling, grammar and style of this text. First give the improved text,…",
"button /reviewReview this code. First bugs and security problems, then improvements, with the": "button /reviewReview this code. First bugs and security problems, then improvements, with the…",
"button /minutesWrite short minutes of this meeting: decisions, action items with owner and dead": "button /minutesWrite short minutes of this meeting: decisions, action items with owner and dea…"
```

## Not finished
- menus.test.js:149 and :614 fail on this branch until the Lines for the merge are applied. That file is topbar-canvas's, so I could not change it here.
- Still open from the builder's report, outside this package and outside this round:
  - `#replyNews` makes the page scroll by 16 px;
  - lists of other packages can lose the focus when an editor closes.

## Files
Everything is in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/tools-prompts/`:

- **Test runs:** `fix-run-before.txt`, `fix-run-after.txt`, `fix-browser-all.txt`, `run-menus-scratch-fix.txt`
- **Checks:** `fix-lint.txt`, `fix-arch.txt`, `fix-unit.txt`, `fix-api.txt`
- **Inventory and compare:** `inventory.json`, `inventory-run.txt`, `compare.txt`, `renames.json`
- **Lines for the merge:** `menus-merge-lines.diff`, `merge-lines.py`
- **Commit message:** `commit-msg-fix.txt`
- **Probes:** `fix-probes/` holds probe-b.js and probe-c.js with their output, and the two screenshots.
