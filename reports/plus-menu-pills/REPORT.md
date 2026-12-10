# plus-menu-pills

## Build

Committed: true; commits: aeb6742 + menu in groups, Prompts and commands, pills that open their menu

### Summary

I built and committed plus-menu-pills on gui-plus-menu-pills (aeb6742, from base-2b). The + menu now has the spec's groups. Web search, Research and Read links are switches. Lines that open a menu have a real arrow and lines that open a dialog have none. There is one Prompts and commands menu, the / list works as a combobox, and the start screen has its hint. Pills sit in their own row and open their + menu line's menu next to the pill, with the cross as a separate button. On a phone, a tall menu now covers the pills and the line under the message box. All checks passed except one browser test that failed once and passed when run alone. Nothing is GONE in the compare. #attach, #mic and #send measure 32, 32 and 34 px.

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings (same as base)
arch (test/arch.test.js): 10 tests, 10 pass, 0 fail
unit (test/unit/*.test.js): 185 tests, 185 pass, 0 fail
api+runner (api/test, api/test/unit, runner spec + egress): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo
browser set (test/ui/*.test.js, --test-concurrency=2, once at the end): 531 tests, 508 pass, 0 fail, 0 cancelled, 1 skipped, 22 todo
after the last one-line change: lint 0 errors 5 warnings; arch 10 pass; menus.test.js 25 tests, 24 pass, 1 fail (flaky), then run alone 25 pass, 0 fail
compare.js (my renames.json, runner variables set): GONE 0, MOVED 53, NEW 45

```

### Deviations

- When the message box already holds a draft, using a prompt keeps it: the draft fills the prompt's text, code or notes box, or goes after the prompt. Without this, picking a prompt from the menu would wipe what was typed. The / list behaves as before.
- A closed / list keeps no lines and starts on its first line when it opens again. Because of this, 27 / list buttons show as MOVED in the compare (MOVED 53 instead of 26), not GONE.
- A pill's menu opens at the pill only while the pill is there. If the pill disappears, or the menu comes back after an async step or a dialog, it opens at the + button. Back always leads to the + menu.
- The cross keeps the label 'Turn off <pill text>' (for example 'Turn off 3 agents'); only the project pill says 'Take out of <project>'.
- The 40px touch target of the cross reaches 6px above and below the 28px pill, into the gap between rows. It applies only with pointer:coarse.
- Stacking: the menu was already above the composer. What showed through was its see-through bottom edge. I replaced that with a solid fade in the menu's own colour, under my marker; this affects every scrolling menu.
- Prompt excerpts in the menus end with '…' at 60 characters; the / list keeps its plain cut at 80.
- Extra CSS beyond the spec's list, all under my marker: the composer row wraps, an empty #modes takes no room, pills get a border so the dashed edge shows, greyed pills lose their fill, and pill text underlines on hover.

### Tests changed

- test/ui/menus.test.js: helper menuLines, constant PLUS_TOP, the + menu: its lines, group by group, before anything is switched on
- test/ui/menus.test.js: a browser that cannot share its screen has no screenshot line in the + menu (through PLUS_TOP only)
- test/ui/menus.test.js: Esc on the / list while a reply is being written closes the list and leaves the reply alone (todo menus-4 removed)
- test/ui/menus.test.js: Esc on a / list that finds no prompt while a reply is being written leaves the reply alone
- test/ui/menus.test.js: a chat in a project with everything switched on: the + menu and the pills
- test/ui/menus.test.js: with a model that cannot use tools, the + menu has a note and three pills are greyed out
- test/ui/menus.test.js: the cross on a pill: the project one takes the chat out and paints everything, the others switch off and repaint the pills
- test/ui/menus.test.js: Back in a menu of the + menu leads to the + menu, and in a menu opened from that one to the menu it came from
- test/ui/menus.test.js: the note under + › Prompts names every command of the / list (todo menus-5 removed)
- test/ui/menus.test.js (new): a pill opens the menu of its + menu line, and its cross turns it off
- test/ui/menus.test.js (new): + › Prompts and commands: a prompt is used, a command runs
- test/ui/menus.test.js (new): the message box is a combobox while the / list is open
- test/ui/menus.test.js (new): the start screen says how to open the / list and the shortcuts
- test/ui/core-events.test.js: the pills follow the service that is chosen: a tool the service cannot use is greyed out
- test/ui/sidebar.test.js: labels are given from the menu, tidied, and shown with the chat and above the list
- test/ui/sidebar.test.js: a chat is put into a project from the + menu, and taken out again

### Files outside the package

- index.html: CSS only, under /* ==== plus-menu-pills ==== */ (allowed by the package)
- web/app/features/skills.js: one line, skillsEntry gets menu: true and loses its blank right text
- web/app/features/connectors.js: the same for connectorsEntry
- web/app/features/plan.js: the same for planEntry
- web/app/features/save-tokens.js: the same for saveTokensEntry
- web/app/features/mask.js: the same for maskEntry
- web/app/features/kb.js: the same for projectFilesEntry

### Gone

- none

### Flaky

- test/ui/menus.test.js 'opening another chat paints the list, the conversation, the pills and the canvas again': failed once (active chat 'Test chat' instead of 'Tulips'), passed in the full set and when run again alone. The automatic chat title from the pretend model arrives after the test has named the chat. The test is not changed.

### Unfinished

- Nothing in the spec is left undone.
- The whole browser set ran before my last change: one line in prompts.js that puts the / list's prompt notes back to their old plain cut. No test reads those notes. After it I ran lint, arch, menus.test.js, the inventory and the compare again.
- Left for their owners (named, not fixed): Computer and Multi-agent still pass a blank right text, and Computer has no menu: true; 'Claude and OpenAI' wording in connectors.js:35 and send.js:135; blank-text arrows in Edit a skill, Edit a connector and Models the router may choose from; tick lines instead of switches inside the Compare models, Work plan and Save tokens menus.

### Builder report

# plus-menu-pills

The package is built and committed: `aeb6742` on `gui-plus-menu-pills`, one commit on top of `base-2b`. All checks pass except one browser test that failed once and passed when run again alone. Nothing is GONE in the compare. `#attach`, `#mic` and `#send` measure 32, 32 and 34 px at 1280x860 and 390x844, dark and light, with and without pills.

## What was built

**+ menu (main.js, plusmenu.js)**
- `setPlusMenu` and `setPills` are now exactly as the spec writes them. They sit at main.js lines 113–122 in base-2b, not 104–111; nothing else in main.js changed.
- The groups are: the top lines (Add files, Take a screenshot, Create, Prompts and commands), then **Project**, **Web**, **Tools**, **Modes**, and finally Settings under a blank heading.
- Back from a pill's menu leads to the + menu at the + button.

**Line kinds**
- Web search, Research and Read links are switches (`on:`). Flipping one draws the + menu again with the focus on that line. The Read links toast is kept.
- `menu: true` (real arrow, `aria-haspopup="menu"`) is now on these lines:
  - Create
  - Add to project (opens with `subMenu(..., { pick: true })`)
  - Prompts and commands, and Edit a prompt
  - Image model (now a pick list through `subMenu`, Back leads to Create)
  - Compare models
  - The six entries of other packages listed under "Files outside the package list"
- `dialog: true` (no arrow) is on New project, New prompt, each line under Edit a prompt, Add an OpenAI key first, and Labels.
- Compare models has the sub "Other models answer the same question, under the reply".
- `toolsWhy` and `toolsNote` now say "Anthropic and OpenAI".

**Prompts and commands (prompts.js)**
- The + menu line reads "Prompts and commands" with the sub "Use one, or type / in the box".
- Its submenu has: Back; **Your prompts** (a click uses the prompt as the / list does); **Commands** (built from the same `setSlashCommands` list, a click runs the command); **Manage** with New prompt and Edit a prompt ›. The note reads "Type / at the start of the message box for this list."
- **/ list:**
  - An empty list says "No prompt or command with that name. Add your own under + › Prompts and commands."
  - Esc closes the list, also the empty one, and goes no further, so a reply that is being written goes on.
  - While the list is open, `#input` is a combobox: `role`, `aria-expanded`, `aria-controls="slash"`, `aria-autocomplete="list"` and `aria-activedescendant`. Each line is an option with an id and `aria-selected`.
- **Start hint:** `p#startHint` says "Type / for your prompts and commands.", plus " Press ? for shortcuts." where `(hover:hover) and (pointer:fine)` matches. It shows on the start screen only.

**Pills (modes.js, plusmenu.js)**
- Markup: `#modes` gets `role="group"` and `aria-label="Switched on"` from JS. Each pill is `span.pill` (its title is kept) holding a `button.pill-text` with `aria-haspopup="menu"`, the line's icon at 14 px and the text, then a `button.pill-x` with `I.x` at 12 px.
- A pill paired with `null` (Web search / Research) keeps a `span.pill-text`. Web search and Research get their own icons.
- A click on the pill text runs its + menu line's menu next to the pill. A greyed pill's reason is the first line of that menu, so it can be read on touch.
- The cross only turns the pill off. On the project pill its label is "Take out of <project>".
- When pills are drawn again, each pill keeps its element, so an open menu and the focus stay where they are.

**CSS under `/* ==== plus-menu-pills ==== */`**
None of the rules for the classes the spec names were in index.html yet; I added them all:
- `#modes{order:-1;flex-basis:100%;margin-left:8px}`, `#modes:empty{display:none}`, `.composer-row{flex-wrap:wrap;row-gap:8px}`
- `#attach,#mic,#modelBtn,#send{flex:none}`
- `.pill{border:1px solid transparent}`
- `.pill .pill-text{…}` and a hover underline on the pill text
- `.pill.is-off{border-style:dashed;border-color:var(--faint);background:none;color:var(--muted)}` and `.pill.is-off .pill-text{text-decoration:none}` (cancels the old line-through)
- `@media (pointer:coarse)`: the cross gets a 40 px target, the pill text a slightly larger one
- `.start-hint{…}` and `.main:not(.is-home) .start-hint{display:none}`
- The stacking fix below

**Stacking on a phone**
- The menu was already above the composer (fixed, z-index 50). What showed through was the see-through bottom edge (`mask-image`) of a menu that can scroll.
- `.menu.can-scroll` now has no mask. A sticky `::after` gradient in the menu's own colour (`--surface`) gives the same soft edge.
- Measured at 390x844: the element at three points on the lower edge of the + menu, of + › Multi-agent and of the 3 agents pill's menu is the menu itself, in both themes.

## Deviations
1. **Draft kept when using a prompt.** If the box holds a draft (not just the /word), it fills the prompt's text, code or notes box, or goes after the prompt. Otherwise picking a prompt from the menu would wipe what was typed. The / list behaves as before.
2. **A closed / list keeps no lines.** The list is emptied and the choice reset, so `aria-activedescendant` never points at a hidden line. This is why 27 / list buttons show as MOVED.
3. **Where a pill's menu opens.** It opens at the pill only while the pill exists. If the pill is gone (switched off in its own menu), or the menu returns after an async step or a dialog, it opens at the + button.
4. **Cross labels.** The cross keeps "Turn off <pill text>" (for example "Turn off 3 agents"); only the project pill says "Take out of <project>". The spec keeps what each cross does.
5. **Touch target height.** The 40 px target of the cross reaches 6 px above and below the 28 px pill, into the gap between rows; a 28 px pill cannot hold it. This applies to coarse pointers only.
6. **The stacking fix is global.** It changes every scrolling `.menu`, not only the + menu.
7. **Ellipsis.** Prompt excerpts in the menus end with "…" at 60 characters. The / list keeps its old plain cut at 80, so it stays as it was.

## Tests changed
**test/ui/menus.test.js**
- Helper `menuLines`: now reads "! …" for the text at the top of a menu, and ends a switch line with (on) or (off).
- Constant `PLUS_TOP`: Create and Prompts and commands with their arrows. This also changes the expectation of *a browser that cannot share its screen has no screenshot line in the + menu*.
- *the + menu: its lines, group by group, before anything is switched on*: the new groups, switches and arrows, plus a check of each line's role and `aria-haspopup`.
- *Esc on the / list while a reply is being written closes the list and leaves the reply alone*: the menus-4 todo is removed; the test passes.
- *Esc on a / list that finds no prompt while a reply is being written leaves the reply alone*: now also checks that the list is hidden.
- *a chat in a project with everything switched on: the + menu and the pills*: new order in `PLUS_ALL_ON` and `PILLS_ALL_ON`; the Web search pill index goes from 7 to 1.
- *with a model that cannot use tools, the + menu has a note and three pills are greyed out*: "Anthropic and OpenAI".
- *the cross on a pill: …*: clicks `.pill-x`.
- *Back in a menu of the + menu leads to the + menu, and in a menu opened from that one to the menu it came from*: now goes through Prompts and commands › Edit a prompt, as the spec says.
- *the note under + › Prompts names every command of the / list*: the menus-5 todo is removed; it checks that the Commands group equals the / list, and checks the note.
- New tests:
  - *a pill opens the menu of its + menu line, and its cross turns it off*
  - *+ › Prompts and commands: a prompt is used, a command runs*
  - *the message box is a combobox while the / list is open*
  - *the start screen says how to open the / list and the shortcuts*

**test/ui/core-events.test.js**
- *the pills follow the service that is chosen: …*: checks the new markup, `pill[ is-off] | span.pill-text | button.pill-x Turn off Web search`.

**test/ui/sidebar.test.js**
- *labels are given from the menu, tidied, and shown with the chat and above the list*: the labels are the second line of Labels, with `aria-haspopup="dialog"` and no right text; a chat without labels has no second line.
- *a chat is put into a project from the + menu, and taken out again*: checks the Project group, and clicks "Take out of Shed".
- The `pills()` helper is unchanged; it still works with the new markup.
- I changed only tests of this package in these shared files.

## Files outside the package list
- **index.html**: CSS only, under my marker (the package allows this).
- **One line each** in skills.js, connectors.js (tools-prompts, wave 3), plan.js, save-tokens.js, mask.js (modes, wave 3) and kb.js (no package). Each + menu entry gets `menu: true` and loses its blank right text `' '`, which faked the arrow. The task asks for `menu: true` on every line that opens a submenu, with no fake arrows left.
- None of these files belongs to another package of this wave, so there are no **Lines for the merge**.

## Defects seen, not fixed
- **Wave 2a:**
  - `sandbox/menu.js:30` `computerEntry` (computer): still fakes its arrow with `right: … : ' '` and has no `menu: true`. Fix: `: ''` and `menu: true`.
  - `features/council.js:302` `councilEntry` (multi-agent): `right: S.council.on ? 'On' : ' '` should end in `''`.
  - When these are fixed, *the + menu: its lines…* changes: Computer and Multi-agent go from `[ >]` to `[>]`, and Computer's kind becomes `menuitem menu`.
- **Older or later packages:**
  - "Claude and OpenAI" is still in `connectors.js:35` (the Connectors menu note) and `chat/send.js:135` (a toast).
  - Blank-text arrows remain on Edit a skill (`skills.js:27`), Edit a connector (`connectors.js:34`) and Models the router may choose from (`save-tokens.js:30`).
  - Switch-like lines inside the Compare models, Work plan and Save tokens menus still use a tick (✓) rather than `on`.

## compare.js
Command: `node ux/compare.js ux/inventory-before.json ux/build/plus-menu-pills/inventory.json ux/build/plus-menu-pills/renames.json`, with the runner variables set.
```
GONE: in no screen any more (0)
MOVED or also elsewhere (53)
NEW (45)
```
- 26 of the MOVED lines and all 45 NEW lines are line for line the same as in `ux/build/merge-2a/compare.txt`.
- The other 27 are the / list buttons, `/ list, a chat: the main screen -> / list`, with the count line `a chat: the main screen: 54 -> 27`. A closed / list no longer keeps hidden lines in the chat screen; every button is still in the / list.
- My renames.json adds two renames: Prompts to Prompts and commands, and the new Compare models sub.

## Checks
- lint: 0 errors, 5 warnings (same as base)
- arch: 10 tests, 10 pass
- unit: 185 tests, 185 pass
- api+runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo
- whole browser set, once at the end, `--test-concurrency=2`: 531 tests, 508 pass, 0 fail, 1 skipped, 22 todo
- After that run I put the / list notes back to the plain cut (one line in prompts.js; no test reads those notes). Then:
  - lint: 0 errors, 5 warnings; arch: 10 pass
  - menus.test.js: 24 pass and 1 fail (the flaky test below); run again alone, 25 pass
  - inventory and compare: as above

## Flaky
- `test/ui/menus.test.js` *opening another chat paints the list, the conversation, the pills and the canvas again*: failed once, showing "Test chat" as the active chat instead of "Tulips". It passed in the full set and again when run alone.
- Cause: `nameChat` (chat/send.js) asks the pretend model for a title after the reply, and that title arrives after the test has named the chat. `openRoses` has the same race.
- This is not a test of this package, so I did not change it.

## Screenshots
64 screenshots in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/plus-menu-pills/shots/`, at 1280x860 and 390x844, dark and light, with sizes measured in `shots-run.txt` and the script in `shots.js` in the folder above:
- 01 start screen, 02 + menu, 03 Prompts and commands, 04 Edit a prompt, 05 Create, 06 / list
- 07 pills with everything on, 08 + menu with everything on, 09 + › Multi-agent
- 10 the 3 agents pill's menu, 11 a greyed pill's menu, 12 the Garden pill's menu
- 13–15 with deepseek, 16 the chat menu
- The phone shots 08 and 09 in both themes show the stacking fix.

## Not finished
Nothing in the spec. The items under "Defects seen, not fixed" are left for their owners.

## Check

Verdict: fix

### Issues

- **must** index.html:906 (plus-menu-pills marker, @media (pointer:coarse) block: .pill .pill-x::after{inset:-9px})
  On a touch screen the cross's tap area covers the end of the pill's text. Its ::after reaches 9px left of the cross, over the last ~8px of the text. Because it comes later in the DOM, it wins over the text's own ::after (inset:-6px -2px). A tap on the last letter of '3 agents' turned Multi-agent off instead of opening its menu (probe2). probe4 found cross hits over the text of all 11 pills. On the project pill the same tap takes the chat out of its project. The spec keeps the cross's target inside the pill's padding.
  Fix: Keep the cross's target off the text. In the coarse block, use .pill .pill-x::after{inset:-9px -9px -9px 0}, or give .pill .pill-text z-index:1 so the text wins where the two overlap. Add a browser test with a touch context (hasTouch, coarse pointer): a tap on the right end of a pill's text opens its menu and the feature stays on, and a tap on the cross turns it off.
- **should** web/app/ui/modes.js:54 (renderModes removes a pill), reached from the cross at modes.js:25 and from 'Remove from project' in the project pill's menu (web/app/features/projects.js:66)
  When a pill that has the focus goes away, the focus falls to <body> (probe1). Two ways cause it: pressing Enter on a pill's cross with the keyboard, and picking Remove from project in the project pill's menu (the menu gives the focus back to the pill's text, which is then removed). A keyboard user starts again from the top of the page, and a screen reader announces nothing.
  Fix: In renderModes, before removing a pill element that contains document.activeElement, move the focus to the same part of the next pill, else the previous pill, else #input. This one place covers both cases. Add a test: Enter on 'Turn off Compare' leaves the focus on a pill or in the message box.
- **should** web/app/features/prompts.js:86 (paintStartHint)
  The start screen says 'Press ? for shortcuts.', but on that screen the focus is in the message box, and ? typed there only adds a '?' (ui/shortcuts.js opens the list for ? only outside a text box). Ctrl+/ does work from the box. So the hint is wrong exactly where it is shown, and menus.test.js:593 locks in that text.
  Fix: Name the key that works from the box ('Press Ctrl+/ for shortcuts.', ⌘/ on a Mac, as the shortcuts list itself shows), or make ? in an empty message box open the list. Test that the named key opens the shortcuts while the focus is in #input.
- **should** web/app/ui/plusmenu.js:37-46 (subMenu), together with the 'picking' rule in web/app/ui/menu.js
  Switching a feature off from its own pill's menu (the Work plan line in the Work plan pill, the switch in the '3 agents' pill) removes the pill. The menu is then drawn again at the + button with the focus on Back, not on the line just used, because menu.js keeps that line only for the same anchor. The menu jumps from the row of pills down to the + button (shots/desk-plan-off-from-pill.png). The package's own rule says a line that switches something keeps the focus on that line.
  Fix: When subMenu has to re-anchor because the pill is gone, focus the line whose label matches the one just picked (for example, pass that label through to openMenu, or let menu.js match the picked label whatever the anchor). Cover it in the pill test of menus.test.js.
- **should** test/ui/menus.test.js
  Two changes have no browser test. (a) The + menu's own switch lines that this package made into on: lines (Web search and Research in web.js, Read links in links.js). A click keeps the menu open with the focus on the line, flips aria-checked and adds or removes the pill, and Read links shows its toast. This works in probe5, but no test locks it in. (b) Manage › New prompt and Edit a prompt › /name open their editors. They moved into a submenu, which inventory.js cannot see. This works in probe1 and probe6; the existing tests only check the lines and Back.
  Fix: Add a test for each. Click Web search in the + menu: the menu stays open, the focus is on that line, aria-checked is true and a 'Web search' pill appears; click it again to turn it off. Click Read links and check the toast. New prompt opens #editor titled 'New prompt'. Edit a prompt › /summarize opens 'Edit prompt'.
- **nit** web/app/main.js:125 ([webPill, null])
  A greyed Web search or Research pill (model without tools) opens no menu, so its reason exists only in the title tooltip, which a touch screen never shows. Every other greyed pill shows its reason at the top of its menu. This matches the spec, but the reason cannot be read on a phone.
  Fix: Give this pill a way to show the reason on touch: pair it with the research or web line so it opens a menu that starts with the reason, or show the reason in a toast on tap. Note the gap for the spec.
- **nit** index.html:914 (.menu.can-scroll::after{…bottom:0…})
  The fade at the bottom of a scrolling menu stops 5px above the menu's edge (bottom:0 sits inside the menu's 5px padding). Below the fade, a strip of cut-off text shows without the fade; for example, the 'Modes' heading is half visible in shots/phone-touch-*-03-plus-bottom-zoom.png. The look package adds a second rule for the same fade with bottom:-5px.
  Fix: Use bottom:-5px here, or keep only the look package's rule when merging, so that one rule remains.
- **nit** index.html:900 (.pill button.pill-text:hover)
  On a touch screen, the hover underline stays on the pill's text after a tap.
  Fix: Wrap the rule in @media (hover:hover).
- **nit** index.html:999 (#modes after #attach and #mic in .composer-row), with #modes{order:-1} under the marker
  The pills are drawn on a row above the + and microphone buttons but come after them in the DOM. Tab therefore goes from + to the microphone, up to the pills, then down to the model button.
  Fix: Put #modes before #attach in the markup and drop order:-1, so the Tab order follows the screen.
- **nit** index.html:992 (#slash aria-label="Prompts")
  The / list is still labelled 'Prompts', but it now holds prompts and commands, matching the + menu line 'Prompts and commands'.
  Fix: Set aria-label="Prompts and commands".
- **nit** index.html:899 (.pill .pill-text{…border-radius:0…})
  The keyboard focus ring on a pill's text is a square box inside the round pill.
  Fix: Give .pill .pill-text a radius that follows the pill (for example border-radius:inherit on its left corners), or draw the ring on the pill with .pill:has(.pill-text:focus-visible).

### Checker checks

Worktree scratchpad/gui/plus-menu-pills, branch gui-plus-menu-pills at aeb6742, compared with base-2b only. Nothing in the worktree was edited. Scratch scripts, outputs and screenshots are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/plus-menu-pills/verify/ (probe1.js to probe7.js, *.txt, shots/).

1 Spec: as written, apart from the issues listed. Checked: texts, ids and groups of the + menu; line kinds (submenu = arrow with aria-haspopup=menu; switch = menuitemcheckbox; pick list = menuitemradio; dialog line = aria-haspopup=dialog); order of the pill pairs; 'Take out of <project>'; a greyed pill's reason at the top of its menu; the / list as a combobox (role, aria-expanded, aria-controls=slash, aria-autocomplete=list, aria-activedescendant); Esc closes the list without reaching the reply (menus-4); the start hint shows only on the start screen, and its second sentence only with a fine pointer; Labels line with its second line; Create › Image model (probe7, with three pretend image models served by page.route: radio lines, focus on the checked line, a pick moves both check and focus, Esc returns to +; without a key, 'Add an OpenAI key first' is a dialog line and Back leads to Create).

2 Nothing lost: inventory.js + compare.js with ux/build/plus-menu-pills/renames.json gives GONE 0, MOVED 53, NEW 45, the same as the builder's. renames.json = the merge-2a renames plus exactly the two acceptance renames. Submenus checked by hand: New prompt opens its editor and the saved /haiku appears under Your prompts (probe6); Edit a prompt lists the prompts; Back leads where it came from.

3 Correctness: probes 1 to 7 plus screenshots on desktop and on a phone with touch, dark and light. Menus open on top of everything on a phone. Sizes are 32/32/34 with a fine pointer (40/40/34 with a coarse one, from the foundation token). No console errors.

4 Rules: CSS only under the plus-menu-pills marker; main.js changes only the setPlusMenu and setPills calls; files outside the package change by one line each and are named in the report; no new modules; arch 10/10.

5 Run: lint 0 errors, 5 warnings; arch 10/10; unit 185/185; api+runner 496 (491 pass, 0 fail, 3 skipped, 2 todo). Changed browser files (menus, core-events, sidebar), one at a time: 115 (106 pass, 0 fail, 9 todo). Whole browser set once with --test-concurrency=2: 531 (508 pass, 0 fail, 0 cancelled, 1 skipped, 22 todo). No timeouts and no flaky failures in these runs. The builder named 'opening another chat paints the list, the conversation, the pills and the canvas again' as flaky; it passed here.

Wave 2a leftovers, not this package's, and named correctly by the builder: sandbox/menu.js:30 computerEntry has right ' ' and no menu:true; council.js:302 has right ' '; blank right ' ' on 'Edit a skill' (skills.js:27), 'Edit a connector' (connectors.js:34) and 'Models the router may choose from' (save-tokens.js:30); 'Claude and OpenAI' in connectors.js:35 and chat/send.js:135 against 'Anthropic and OpenAI' in web.js. Also not this package's: ui/menu.js handles only ArrowUp/ArrowDown (no Home/End).

## Fix round

Commits: 23073b4 Pills hand on the focus, the start screen names Ctrl+/, a greyed pill says why

### Fixed

- 1 (must) A tap at the end of a pill's text turned the feature off on touch screens. Confirmed: with the old `inset:-9px` the last 8 px of every pill's text belonged to the cross, and a tap at the end of 'Work plan' turned Work plan off (probe9: 72 wrong points before, 0 after). Fixed in index.html under my marker with `.pill .pill-x::after{inset:-9px -9px -9px 0}`. Test: menus.test.js 'on a touch screen a tap at the end of a pill’s text opens its menu, and a tap on its cross turns it off'.
- 2 (should) Focus fell to <body> when the focused pill went. Fixed in modes.js renderModes → handOn: the focus goes to the same part of the next pill, else the one before it. With no pill left it goes to #input after a key press, and is let go after a tap. Test: menus.test.js 'a pill that goes with the keyboard on it hands the focus to the pill next to it, or to the message box'. The test covers Enter on 'Turn off Compare', the last cross, Remove from project and the only pill. It fails with the builder's modes.js.
- 3 (should) The start hint said 'Press ? for shortcuts.', but ? types a question mark in #input. Fixed in prompts.js paintStartHint: it now says 'Press Ctrl+/ for shortcuts.', with ⌘/ on a Mac via kb() of shortcuts.js. Test: menus.test.js 'the start screen says how to open the / list and the shortcuts'. Control+/ pressed in #input opens Keyboard shortcuts and leaves the box empty.
- 4 (should) Switching a feature off in its pill's menu redrew the menu at + with the focus on Back. Fixed in plusmenu.js subMenu: the running line is known by its place and label, and gets the focus again. Test: menus.test.js 'a pill opens the menu of its + menu line, and its cross turns it off'. It checks Work plan off → menu at #attach with the focus on 'Work plan', and Enter → back on. It fails with the builder's plusmenu.js.
- 5 (should) Missing tests, now added. (a) menus.test.js 'the switches of the + menu: Web search, Research and Read links' checks that the menu stays open, the focus stays on the line, aria-checked, the pills, the Read links toasts and the saved settings. (b) menus.test.js '+ › Prompts and commands › Manage: New prompt and Edit a prompt open their editors' checks the title, the Save label, Delete, the fields, and that Cancel changes nothing.
- 6 (nit) A greyed Web search or Research pill (paired with null) gave its reason only in a tooltip. Fixed in modes.js textOf 'why': the pill's text is a button, and pressing it shows the reason in a toast. Test: core-events.test.js 'the pills follow the service that is chosen: a tool the service cannot use is shown as off'. The spec has a gap here, noted in the report.
- 7 (nit) The menu fade sat at `bottom:0`. Now `.menu.can-scroll` and `::after` are character for character the same as the look package's (`bottom:-5px`). Seen in fix/after/*-03-plus-bottom-zoom.png and fix/shots/*-06-plus-menu.png. Keep one pair at the merge.
- 8 (nit) The hover underline stayed after a tap. It now applies only under `@media (hover:hover)`. Probe8 forces :hover: a touch screen gets `none` (the old rule gave `underline`), and a mouse still gets `underline`.
- 9 (nit) Tab order: #modes now comes before #attach in the markup, and `order:-1` is gone. Test: menus.test.js 'Tab goes from the message box through the pills to the buttons under them, with the ring round the pill'.
- 10 (nit) The #slash aria-label is now 'Prompts and commands'. Test: menus.test.js 'the message box is a combobox while the / list is open', which checks the role and the label.
- 11 (nit) The square focus ring on the pill text is now a ring round the whole pill, via `.pill:has(> .pill-text:focus-visible)`; the cross keeps its own ring. Tested in the Tab test, which checks the computed outlines. Screenshots: fix/shots/*-02 and *-03.

### Rejected

- none

### Checks

```

Everything passes, and the counts match the base apart from the 5 new browser tests.
lint: ✖ 5 problems (0 errors, 5 warnings). Same 5 warnings as the base.
arch: # tests 10 # pass 10 # fail 0
unit: # tests 185 # pass 185 # fail 0
api+runner: # tests 496 # pass 491 # fail 0 # skipped 3 # todo 2
browser, whole set once at the end, --test-concurrency=2: # tests 536 # pass 513 # fail 0 # cancelled 0 # skipped 1 # todo 22. No timeouts. The builder had 531/508; the difference is the 5 new tests.
inventory.js + compare.js (with renames.json): GONE 0, MOVED 53, NEW 45. compare.txt is identical to the builder's.

```

### Fixer report

# Fix round: plus-menu-pills

All 11 issues are fixed and none were rejected. Every check passes, and the fixes are in a new commit, `23073b4`, on `gui-plus-menu-pills`, on top of the builder's `aeb6742`.

Each issue was confirmed before fixing, in the code or by running it:
- Two new tests fail with the builder's code (`fix/run-old-code.txt`: 2 fail). They are 'a pill opens the menu…' and 'a pill that goes with the keyboard…'.
- `fix/probe9.js` shows the touch problem with the old rule.
- `fix/probe8.js` shows the hover underline problem.

## Fixed, issue by issue
1. **must: on a touch screen a tap at the end of a pill's text hit the cross.**
   - **Confirmed:** with the old `inset:-9px`, the last 8 px of the text of Work plan, 3 agents and Compare belonged to the cross. A tap at the end of "Work plan" turned Work plan off (probe9: 72 wrong points).
   - **Fix:** in `index.html` under my marker, `.pill .pill-x::after{inset:-9px -9px -9px 0}`. The target reaches 9 px above, below and to the right (40 × 31 px) and nothing to its left. It stays inside the 6 px gaps, so it does not reach the next pill or the next row.
   - **After:** 0 wrong points, and the tap opens the menu.
   - **Test:** menus.test.js 'on a touch screen a tap at the end of a pill’s text opens its menu, and a tap on its cross turns it off'. It runs at 390×844 with touch. Every pixel column of each pill's text and cross must hit its own part, at the top, middle and bottom. A tap 2 px before the end of the text opens that pill's menu and leaves the feature on. A tap on the cross turns Multi-agent off and opens nothing.
2. **should: the focus fell to `<body>` when the pill that had it went away.**
   - **Fix:** in `ui/modes.js`, `renderModes` now calls `handOn` before it removes the pill.
     - The focus goes to the same part (text or cross) of the next pill that stays, or else of the pill before it.
     - A pill whose text is plain text gets the focus on its cross.
     - With no pill left, the focus goes to `#input` after a key press (`:focus-visible`). After a click or tap it is let go, so a phone does not open its keyboard.
   - **Test:** menus.test.js 'a pill that goes with the keyboard on it hands the focus to the pill next to it, or to the message box'.
     - Enter on 'Turn off Compare' moves the focus to 'Turn off Save tokens'.
     - Enter on the last cross moves it to the cross before it.
     - Garden › Remove from project, with the keyboard, moves it to the cross of Research.
     - Enter on 'Take out of Garden' as the only pill moves it to `#input`.
3. **should: the start hint said "Press ? for shortcuts.", but `?` types a question mark in `#input`.**
   - **Fix:** in `features/prompts.js`, the hint now says "Press Ctrl+/ for shortcuts." (⌘/ on a Mac), written with `kb()` from `ui/shortcuts.js`.
   - **Test:** menus.test.js 'the start screen says how to open the / list and the shortcuts' checks the new text. Pressing Control+/ in `#input` opens "Keyboard shortcuts" and leaves the box empty.
4. **should: switching a feature off in its pill's menu drew the menu again at + with the focus on Back.**
   - **Fix:** in `ui/plusmenu.js`, `subMenu` wraps each line so the line that runs is known by its place and label. That line gets the focus in the menu drawn again at +.
   - **Test:** menus.test.js 'a pill opens the menu of its + menu line, and its cross turns it off'. After Work plan › Work plan, the menu is at `#attach` with the focus on 'Work plan'. Enter turns it back on and the focus stays.
5. **should: missing tests, now added.**
   - (a) 'the switches of the + menu: Web search, Research and Read links'. It checks that a click or Enter keeps the menu open with the focus on the line, the aria-checked state of all three switches, and the pills (Web search, then Research, then none). It also checks the Read links toasts and that the settings are saved.
   - (b) '+ › Prompts and commands › Manage: New prompt and Edit a prompt open their editors'. It checks the title, the Save label, the Delete button and the fields, and that Cancel changes nothing.
6. **nit: a greyed Web search or Research pill gave its reason only in a tooltip, which a touch screen never shows.**
   - **Fix:** in `modes.js` (`textOf`, kind 'why'), the text of a greyed pill without a menu is a button that shows the reason in a toast. When the pill is not greyed, its text stays plain.
   - **Test:** core-events.test.js 'the pills follow the service that is chosen: a tool the service cannot use is shown as off'. A click shows "Not available for this model. Works with Anthropic and OpenAI models."
   - **Gap in the spec:** the spec calls this pill's text plain text. It should say that a greyed pill without a menu says why when it is pressed.
7. **nit: the menu fade used `bottom:0`.** My two rules are now character for character the same as the look package's (`bottom:-5px`). Seen in `fix/after/*-03-plus-bottom-zoom.png` and `fix/shots/*-06-plus-menu.png`.
8. **nit: the hover underline stayed after a tap.** The underline now applies only under `@media (hover:hover)`. probe8 forces `:hover`, as a phone keeps it after a tap. On a touch screen the text now has no underline; with the old rule it had one. With a mouse it is still underlined on hover.
9. **nit: Tab reached the pills only after + and the microphone.** `#modes` now comes before `#attach` in the markup, and `order:-1` is gone. Test: 'Tab goes from the message box through the pills to the buttons under them, with the ring round the pill'. From `#input`, Tab goes Garden, its cross, Work plan, its cross, `#attach`, `#mic`.
10. **nit: the `#slash` label said "Prompts".** It now says 'Prompts and commands'. Test: 'the message box is a combobox while the / list is open', which checks the role and the label.
11. **nit: the focus ring on a pill's text was square.**
    - **Fix:** the ring now goes round the whole pill, with its rounded corners (`.pill:has(> .pill-text:focus-visible)`); the cross keeps its own ring.
    - **Test:** the Tab test checks the computed outlines.
    - **Screenshots:** `fix/shots/*-02` and `*-03`.

## Rejected
None.

## Checks
- **lint:** ✖ 5 problems (0 errors, 5 warnings), the same 5 as the base.
- **arch:** 10 tests, 10 pass.
- **unit:** 185 tests, 185 pass.
- **api+runner:** 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.
- **browser, whole set once at the end (`--test-concurrency=2`):** 536 tests, 513 pass, 0 fail, 0 cancelled, 1 skipped, 22 todo. The builder had 531 tests and 508 passes; the difference is the 5 new tests.
- **While working:** menus.test.js 30/30, core-events.test.js 8/8, sidebar.test.js 73 pass, 0 fail, 9 todo.

## What this round built, per spec part
- **Pills (`ui/modes.js`):**
  - A pill hands the focus on when it goes.
  - A pill's text is a menu button, a "why" button or plain text, and is swapped in place; the wrapper and the cross are kept.
- **Submenus of the + menu (`ui/plusmenu.js`):** the focus stays on the line that was used when the menu is drawn again at +.
- **Start hint (`features/prompts.js`):** names Ctrl+/ (⌘/ on a Mac).
- **/ list:** labelled 'Prompts and commands'.
- **CSS under the marker:**
  - no `order:-1`;
  - the underline only with a mouse (`(hover:hover)`);
  - the ring round the pill;
  - the cross's touch target;
  - the menu fade, the same as look's.

Everything else in the builder's report stands.

## Deviations, and why
- **Start hint:** "Press Ctrl+/ for shortcuts." instead of the spec's "Press ? for shortcuts.". `?` works only outside text fields, and on the start screen the focus is in the message box.
- **Pill order:** `#modes` comes first in the markup instead of the spec's `#modes{order:-1}`. It looks the same, and Tab follows what is on screen.
- **Greyed Web search or Research pill:** its text is a button, not the plain text the spec asks for. Without it, a touch screen cannot show why the pill is greyed.
- **Markup:** two lines of `index.html` markup changed, though the plan says CSS only (see "Files touched outside the package list").
- **Unchanged from the builder (his deviation 3):** a menu whose line switches its own pill off is drawn again at +; it now keeps the focus on that line.

## Changed tests
**test/ui/menus.test.js**
- Changed:
  - 'a pill opens the menu of its + menu line, and its cross turns it off': switching off in the pill's menu and the focus at + (issue 4).
  - 'the message box is a combobox while the / list is open': `#slash` role and label (issue 10).
  - 'the start screen says how to open the / list and the shortcuts': Ctrl+/ in the text, and the key works from the box (issue 3).
- New, all placed before 'the page logged no errors':
  - 'a pill that goes with the keyboard on it hands the focus to the pill next to it, or to the message box' (issue 2)
  - 'Tab goes from the message box through the pills to the buttons under them, with the ring round the pill' (issues 9 and 11)
  - 'the switches of the + menu: Web search, Research and Read links' (issue 5a)
  - '+ › Prompts and commands › Manage: New prompt and Edit a prompt open their editors' (issue 5b)
  - 'on a touch screen a tap at the end of a pill’s text opens its menu, and a tap on its cross turns it off' (issue 1)

**test/ui/core-events.test.js**
- Changed: 'the pills follow the service that is chosen: a tool the service cannot use is shown as off'. The greyed text is a button and its click shows the reason (issue 6).

**test/ui/sidebar.test.js**
- Not changed; the Korean/accent test is untouched.

## Files touched outside the package list
- **`index.html` markup, 2 lines (issues 9 and 10):**
  - `<div class="modes" id="modes">` moved before `#attach`;
  - the `#slash` aria-label.

  No other wave-2b branch changes these lines (base-2b lines 964–977; the nearest hunk, data's, starts at line 992), so it merges cleanly. My CSS changes stay under the marker.
- **`web/app/ui/shortcuts.js`, 1 word:** `export` on `kb`, so the hint writes the key the way the shortcuts list does. No wave-2b package changes this file.

## compare.js
GONE 0, MOVED 53, NEW 45. `compare.txt` is identical to the builder's. The inventory differs only in the test account's random e-mail address.

Button sizes are unchanged: `#attach` 32, `#mic` 32 and `#send` 34 px at 1280×860. On a touch phone they are 40, 40 and 34 px, from the foundation's touch-screen size for icon buttons.

## Flaky tests
None in this round: 0 fail and no timeouts. The builder's flaky 'opening another chat paints the list, the conversation, the pills and the canvas again' passed.

## Not finished
These are problems the builder saw in other packages' files; they still stand:
- Arrows with empty right text (' ') on `computerEntry` and `councilEntry`.
- "Claude and OpenAI" in `connectors.js:35` and `chat/send.js:135`.
- Arrows with empty text in `skills.js:27`, `connectors.js:34` and `save-tokens.js:30`.
- ✓ lines where switches belong in the Compare, Work plan and Save tokens menus.

## Lines for the merge
- **`index.html`:** look and plus-menu-pills add the same two rules, character for character: `.menu.can-scroll{-webkit-mask-image:none;mask-image:none}` and `.menu.can-scroll::after{content:'';position:sticky;bottom:-5px;display:block;height:28px;margin:-28px -5px 0;background:linear-gradient(to bottom,transparent,var(--surface) 85%);pointer-events:none}`. Keep one pair (look's, since the menu fade is in its spec) and delete the other pair with its comment sentence.
- **Foundation phone rule:** `@media (max-width:820px){.modes{order:-1;…}}` now changes nothing, because `#modes` is first in the markup. It can stay.
- **`ui/shortcuts.js`:** the package that owns it next must keep `export` on `kb`, because `features/prompts.js` imports it.

## Files
Everything is in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/plus-menu-pills/:
- `fix/commit-msg.txt`
- `fix/shots/`: 32 screenshots, desk and phone, dark and light
- `fix/probe8.js` with its output in `fix/probe8.txt`, and `fix/probe9.js` with its output in `fix/probe9.txt`
- `fix/check-*.txt`: the logs of the checks
- `inventory.json`, `compare.txt`
- `fix/compare-builder.txt`: the builder's compare output, kept for comparison
