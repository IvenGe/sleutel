# parts: adversarial check — verdict pass

- **should** web/app/ui/controls.js:254 (listRow): An action that moves into the row's ⋯ menu (the third and later action of a row) keeps only its label and its red colour. disabled is dropped, so an action the page greyed out can still be picked: in my probe a disabled 'Delete' given as the third action ran from ⋯. Its run is also called without the button, although the file says 'run gets the button' (actionBtn, line 31). An action written as run: b => { b.textContent = 'Running…' } works as a visible button but throws 'Cannot set properties of undefined (setting textContent)' when picked from ⋯ (a page error in my probe). ariaLabel and title are dropped too. What the person would see from wave 2 on: a Delete or Run now that is greyed out for a reason can still be chosen from ⋯, and an action that reports on its button does nothing and logs an error.
  - fix: Leave disabled actions out of the menu (menu.js cannot draw a disabled line), or keep them as visible buttons. Give run the ⋯ button (a.run(m)), or change the comment and make sure no action needs its button when it is in the menu. Add a test with four actions: one disabled, and one that uses its button.
- **should** web/app/ui/controls.js:283 (find) and test/ui/controls.test.js:256-275: The search hides rows with the hidden attribute. Any CSS rule that sets display beats that attribute. Today's index.html:184 '.pn-row{display:flex}' does, and so would the plan's kit rule '.set-list .pn-row{display:grid}'. So in this tree the search hides nothing. Typing 'art' over 8 environments inside the real Settings dialog, or 'report' over 8 tasks, leaves all 8 rows on screen (checked with checkVisibility; screenshot ux/build/parts/verify/shots/desk-settings-search.png). Only the no-match case works, because .set-list has no display rule here. It will work after the merge only because the foundation's uncommitted kit block adds '.set-list .pn-row[hidden]', '.set-list[hidden]' and '.set-list-wrap[hidden]' rules. The plan's kit CSS does not list those rules, and the report does not ask for them. The test reads the hidden property, not what is on screen, so it passes either way and cannot catch this.
  - fix: Make the test check what is seen: isVisible or checkVisibility on the rows and on the table for a partial match and for no match. Then either hide rows in a way the kit cannot override (style.display = 'none' on the filtered rows and on the list), or name the three [hidden] rules in the report as something the foundation must keep.
- **should** web/app/ui/controls.js:96 (selectEl): When the stored value is not among the options, selectEl leaves the first option selected. This happens when a model, voice or image model is no longer offered. Settings then shows that first option as the current setting while the old value stays stored and in use. Picking the shown option from the list fires no change event, so the person cannot save it directly. Probe: for value 'old-model' the part shows 'Model A' (index 0); picking 'Model A' in the open list told onChange nothing. Today's selects (features/voice.js:80, sandbox/settings.js:27) set select.value, which shows no choice (index -1), and picking 'Model A' saves it.
  - fix: Set sel.selectedIndex = at also when at is -1, so no choice shows, as today. Or add the stored value as an extra selected option labelled with that value. Add a test for a stored value that is not offered, picking the first option through the open list.
- **nit** web/app/ui/controls.js:43 (intoDialog): Inside a dialog the menu always opens with the focus on its first line. Outside a dialog, openMenu puts the focus on the line marked checked (menu.js:37), and the plan wants pick-one lists to open on the current choice. Probe: the same rowMenu with 'Medium' checked opens on 'Medium' in the page and on 'Small' in a dialog. Each opening also adds a 'close' listener to the dialog that holds on to the old menu until the dialog closes (20 openings, 20 listeners).
  - fix: Focus the same line openMenu chose: the enabled button that holds a .check, else the first enabled button. Remove the close listener when the menu closes (through onClose), or add one listener per dialog.
- **nit** web/app/ui/controls.js:55 (menuButton, onClose): When a line of a parts menu is picked, the line is removed while it has the focus, so the focus falls to the page body. Inside Settings the next Tab then starts again at the top of the dialog. A question that the line opens (Delete asks first) also gets the body as the place to give the focus back to. Probe in the real Settings dialog, at both sizes: after Enter on a line, or a click on one, document.activeElement is the body. menu.js does the same in the page today, but every row menu and section action of the new Settings goes through menuButton.
  - fix: In onClose, if document.activeElement is the body and the button is still in the page, focus the button. onClose runs before the line's run, so a question opened by the line then returns the focus to the ⋯.

## Checks (checker)

Ran in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/parts (commit 016ce7a on top of solid 17a4393; only index.html, test/ui/controls.test.js and web/app/ui/controls.js change):

1. Spec. All twelve exports are built with the planned markup, classes, roles and texts: 'Options for <name>' with aria-haspopup, aria-expanded and title; menus open on click, Enter, Space, Shift+F10 and the Menu key, with red lines last; segEl is a radiogroup with a roving tabindex, and the arrows move and choose at once; the search shows from 8 rows and says 'No match for “x”'; the empty line; at most two visible actions per row; '+ New ▾' has aria-haspopup and aria-expanded; switch, select, meter, badge, status line and fold match the plan. The seven planned test names are used word for word, plus one extra test. The report explains its deviations soundly: settingList returns a wrapper, intoDialog, the status marks, I.chev, and the extra 'text' of meterEl. Nothing writes S or saves. Nothing imports ui/controls.js. Its imports are core/icons.js, core/dom.js and ui/menu.js (openMenu, closeMenu, menuEl).

2. Nothing lost. My own run of inventory.js and compare.js against inventory-before.json: 0 GONE, 0 MOVED, 0 NEW, the same 16 screens with the same control counts, no errors. The report's one GONE line (the user button with its random address) did not even show up in my run.

3. Correctness. intoDialog tried in the real #settings dialog at 1280x860 and 390x844 (probe-settings.js). Row menus, Shift+F10 from a row button and the '+ New ▾' menu all open inside the dialog, on top, focused, in view, 6px under the button. Esc closes only the menu and gives the focus back. A second ⋯ closes the first (aria-expanded false). Lines work by keys and by mouse. Esc in a search with text empties it and keeps Settings open. Closing Settings with a menu open, by Esc twice, by X or from code, leaves no .menu and resets aria-expanded. The + menu opens in the page normally afterwards. No page or console errors. The foundation's Esc handler (its ui/events.js:39, which skips default-prevented keys and waits while a .menu exists) fits the menu's and the search's Esc. With the foundation's current kit CSS injected, the search and the hidden wrapper behave as planned, and the foundation's holdsSomething counts a hidden wrapper as empty. Issues found: the five above. Not issues: sectionHead works with the foundation's plain-text headings. A sub row follows its parent only on change events, but the foundation refills boxes on repaint, so this is fine. One coupling to watch: intoDialog relies on menu.js's private m._anchor, which menu-open rewrites in this wave; the parts' dialog test will catch a break after that merge.

4. Rules. No CSS added. The preload line sits right after the ui/menu.js preload (index.html:776). The arch test is green, KNOWN_UPWARD is unchanged, and no export matches the part pattern. No test was changed or deleted. Only fake data: example.com links, no keys. Texts are plain, comments are sentences, and line lengths are like the rest of the code. The commit message ends with the two required lines.

5. Run. eslint: 0 errors (5 warnings, all in files this package does not touch). arch: 10/10. unit: 151/151. api + runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo. test/ui/controls.test.js: 8/8 in four runs. Whole browser set with concurrency 3: 399 tests, 371 pass, 0 fail, 1 skipped, 27 todo (the known TODO tests), 144 s, no timeouts, no flaky tests seen.

Scratch files are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/parts/verify/: inventory.json, compare.txt, ui-full.log, kit-foundation.css (copied from the foundation worktree), probe-settings.js, probe-edges.js, probe-select.js, and shots/ (desk-settings-search.png, desk/phone-settings-rowmenu.png, edges-*.png).

# parts: fixes

# parts: report (written from the builder's structured result)

## Summary
The "parts" package is built and committed as 016ce7a on gui-parts, in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/parts. All five checks pass.

REPORT.md is missing: the harness refused to let this subagent write a report file. Everything it would have said is here and in the other fields.

What was built:
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/parts/web/app/ui/controls.js (new, ui layer 2). It imports only core/icons.js, core/dom.js and ui/menu.js and writes no setting; every control reports through onChange(value). It exports the twelve parts the spec names:
  - switchEl: a native checkbox with role=switch.
  - selectEl: span.select-wrap > select. onChange gets the value as given, so a number stays a number.
  - segEl: a radiogroup with a roving tabindex. The arrows move and choose at once and wrap round; Home and End work; icon-only buttons are named by their label.
  - settingRow: returns {row, status}. The row's name labels the control (label for, or aria-labelledby for a select or radiogroup) and the line describes it (aria-describedby). A button is described by both. It handles sub rows that follow the parent's switch, stacked rows, status lines and danger rows.
  - settingSection, and sectionHead to set or take away a section's count and action. A menu action reads '+ New ▾' and has aria-haspopup and aria-expanded.
  - settingList: a role=table list with a header row, a search from 8 rows on ('No match for "x"'), the empty line, and at most two visible actions per row (the rest go into the row's ⋯ menu). Shift+F10 anywhere in a row opens that menu.
  - rowMenu: 'Options for <name>', aria-haspopup=menu and aria-expanded. It opens on click, Enter, Space, Shift+F10 or the Menu key, with destructive lines last and red.
  - meterEl, badge, setStatus (ok, warn, bad, busy, an optional action button; the line's own classes are kept) and moreFold (closed).
- index.html: the one planned line, <link rel="modulepreload" href="/app/ui/controls.js">, right after the ui/menu.js preload (line 776). No CSS was added.
- /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/parts/test/ui/controls.test.js: the seven planned tests, names word for word, plus one test for the dialog case.

compare.js against inventory-before.json lists only the user button as gone (details in "gone"). A first inventory run also lost 'Activity log' and 'Refresh' on the Automation tab. That was timing: the sandbox panel fills only after a server call, and inventory.js reads each tab after 300 ms. An inventory of the untouched base in the same environment has both buttons, and a second run of the branch has both. Nothing listens on 127.0.0.1:18790 here.

Screenshots: I drew a settings page made only of the parts, at 1280x860 and 390x844, dark and light, with a row menu open and a search with no match. The "bare" shots show the parts unstyled, as this worktree draws them. The "kit" shots add kit-standin.css, a scratch copy of the kit CSS rules pulled from the plan's specs. I looked at all of them. They show four gaps in the planned kit CSS (foundation's), not in the markup, which follows the plan:
1. An icon inside a .btn ('+ New task', '+ New ▾') sits above the words, because today's svg{display:block} meets an inline-block .btn. Suggested: .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px}.
2. The list header does not line up with its column: the head and each row are separate grids with an 'auto' last track. Suggested: subgrid, or a fixed actions track.
3. A meter as the control of a stacked row is only as wide as its text. Suggested: .set-row.is-stacked .set-row-ctl > .meter-row{flex:1 1 100%}.
4. On a phone, a long status line leaves its mark alone on the first line. Suggested: .key-status{display:block} with an inline svg.

For menu-open: moving a menu into the open dialog (see deviations) would help every menu in Settings if openMenu did it itself.

Everything else is in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/parts/:
- shots/ (20 PNG) and shots-parts.js
- standin.js and kit-standin.css
- inventory.json and compare.txt (the official run)
- inventory-run1.json and compare-run1.txt (the first run)
- inventory-base.json, compare-base.txt and compare-base-parts.txt
- probe.js and probe-dialog.js
- ui-check.log, api-check.log, commit-msg.txt and components.txt

## Deviations
- settingList returns div.set-list-wrap (search, table, empty line side by side), not div.set-list[role=table] itself. A table may hold only rows, and the plan's own markup has the search and the empty line beside the table. All kit selectors still match. With no rows and no empty line the wrapper is hidden and empty, so the box reads as empty.
- A menu opened from a part inside an open modal dialog is moved into that dialog (intoDialog). openMenu appends to body, which is inert under a modal dialog: probe-dialog.js showed such a menu drawn under the dialog, getting no focus, and a click on its line timing out. In the dialog, Esc closes only the menu, and a menu left open goes with its dialog.
- setStatus marks: ok draws I.check, bad draws I.x (14px), warn has no mark, busy adds '…' when missing. The spec only shows the check of ok.
- The '+ New ▾' menu action draws I.chev (exists today) in addition to the icons the spec names (plus, search, more, x, check).
- meterEl takes an extra 'text' (the line above the bar) next to 'label' (the bar's name). warnAt is in the unit of value, and aria-valuenow is kept between 0 and max.
- Additions that change nothing the spec names: action objects for row controls and list actions ('+ ' draws the plus icon); menu items as a function; data-* on list rows; data-value on seg buttons; Home/End in segEl; options as plain values; onChange keeps the value's type; sub given as the parent's switch makes the row follow it; status as true or an id; Shift+F10 from anywhere in a list row; Esc empties the search first; a right click also opens a menu button; an optional summary for moreFold.
- One test more than planned: the dialog case.
- The plan's acceptance says no screenshots in wave 1; I made a parts sheet anyway (bare and with the stand-in kit CSS).

## Tests changed
- No existing test changed.
- test/ui/controls.test.js (new) 'switchEl, selectEl and segEl: roles, labels, keyboard, and one onChange per change': switch role, Space and click, a disabled switch stays as it is; the select keeps number values; the radiogroup has one Tab stop, the arrows move, choose and wrap, Home/End work; swatches are named by their label; the exact list of onChange calls.
- test/ui/controls.test.js (new) 'settingRow ties its name and description to its control': label for, aria-labelledby, aria-describedby (with a link in it), a button described by the row's name and line, a sub row following its switch, status lines, a red row, a stacked key field.
- test/ui/controls.test.js (new) 'settingSection and sectionHead: the count and the action of a section': region and heading 'Tasks (2)', count changed and removed, '+ New ▾' menu with aria-haspopup and aria-expanded, action removed, null for a section without a head.
- test/ui/controls.test.js (new) 'settingList: header row, search from 8 rows with No match for “x”, the empty line, and a row menu named Options for <name>': column headers, no search at 7 rows and a search at 8, 'No match for “zz”', search in name, detail and column, Esc, the empty line, the hidden empty wrapper, Delete last and red, two visible actions with the third in ⋯, a one-column list, Shift+F10 from a row button.
- test/ui/controls.test.js (new) 'rowMenu: opened with Enter, Space or Shift+F10, destructive lines last and red, aria-expanded while open': Enter, Space, Shift+F10 and the Menu key each open the menu on its first line; Esc closes it and gives the focus back; danger lines use the page's danger colour; a click toggles; arrows and Enter pick a line.
- test/ui/controls.test.js (new, extra) 'a menu of the parts in an open dialog, as in Settings, opens inside the dialog, and Esc closes only the menu': the menu is on top, focused and 6px under its button; Esc keeps the dialog open; its lines can be clicked; it goes with the dialog.
- test/ui/controls.test.js (new) 'meterEl and badge: values and kinds'.
- test/ui/controls.test.js (new) 'setStatus and moreFold: the kinds of a status line and a closed fold'.

## Files outside the package
- none

## GONE in compare.js
- button T test-ruybbt@example.comAnthropic included (was in: main screen, a chat: the main screen): the user button with its random address, the only GONE line; NEW is the same button as test-trtrh7@example.com; MOVED (0)

## Checks
eslint web/app: 0 errors, 5 warnings (no-unused-vars in chat/versions.js x2, core/providers.js, features/visuals.js and features/voice.js; none in ui/controls.js)
node --test test/arch.test.js: 10 pass, 0 fail
node --test test/unit/*.test.js: 151 pass, 0 fail
api + runner (api/test, api/test/unit, runner spec + egress): 496 tests, 491 pass, 0 fail, 3 skipped (need SLEUTEL_SLOW=1), 2 todo
browser set test/ui/*.test.js (--test-concurrency=3, one run, 145 s): 399 tests, 371 pass, 0 fail, 1 skipped (needs SLEUTEL_SLOW=1), 27 todo; test/ui/controls.test.js alone: 8 pass, 0 fail

## Flaky
none

## Unfinished
- REPORT.md was not written to scratchpad/ux/build/parts/: the harness refused to let this subagent write a report file. Its full content is in this structured result.
- I did not take the standard ux/shots.js set, because no page changes in wave 1 and the plan's acceptance says so. I made the parts sheet screenshots instead.
- Not this package's work: four gaps in the planned kit CSS go to foundation (icon in .btn, list header alignment, meter in a stacked row, a long status line on a phone; see summary). Moving menus into an open dialog belongs in ui/menu.js (menu-open).

## Fix round

New commit efc80ec on gui-parts, after 016ce7a, in the same worktree. It changes only the two files of the package
that the issues are about: web/app/ui/controls.js and test/ui/controls.test.js. I confirmed every issue before I
fixed it: with the checker's probes (verify/probe-select.js, verify/probe-edges.js, verify/probe-settings.js) on
016ce7a, then again on the fix, plus a probe of my own (fix/probe-fix.js) for the steps that the checker's probe no
longer reaches. None of the issues was wrong; all five are fixed.

The files of this round are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/parts/fix/
(probe-fix.js, shots-fix.js, shots/, settings/, before/, after/, api-check.log, ui-check.log, commit-msg.txt, and
REPORT-build.md, a copy of the report as the builder left it). inventory.json and compare.txt one folder up are this
round's run.

### The issues
1. **should, listRow (controls.js:254): an action moved into ⋯ lost disabled, its button, ariaLabel and title.**
   Confirmed: a disabled 'Delete' given as the third action ran from ⋯, and `run: b => { b.textContent = … }` threw
   'Cannot set properties of undefined (setting textContent)'. Fixed:
   - A disabled action that does not fit is left out of ⋯, because menu.js cannot draw a greyed line. The same holds
     for a disabled line in any menu of the parts: a row's `menu` and a section action's menu. A menu with no line
     left does not open. A row whose extra actions and menu lines are all disabled gets no ⋯, so there is no button
     that opens nothing.
   - The action's run gets the ⋯ button (`a.run(m)`), the button it was picked from. actionBtn's comment now says so.
     It also says why a run that can end up in ⋯ should mark itself busy by disabling its button, and say 'Running…'
     in a status line or a toast: a new text written on the ⋯ takes the place of its icon.
   - The menu line keeps the action's title (its tooltip) and ariaLabel (its name). nameLines sets both on the line
     after openMenu has drawn it. The line also stays red.
   - The menu keys (Shift+F10, the Menu key, a right click) do not open the menu of a ⋯ that a run keeps disabled.
     Before this fix, Shift+F10 from another button of the row still reached it.
   Probe after the fix: the ⋯ lists only 'Copy', which keeps its title and name; its run reported 'on Options for
   Backup'; no page error.
2. **should, find (controls.js:283) and its test: the search hid rows only with the hidden attribute.** Confirmed: in
   this tree, searching for 'report' left all 8 rows on screen (checkVisibility), and so did 'art' in the real
   Settings dialog. The test read `hidden`, not what is on screen. Fixed in the code: `show(node, on)` sets the
   hidden attribute (the foundation's settings-pages.js reads it in holdsSomething) and also `style.display =
   'none'`, which wins over any rule of the page that sets display. It is used for the rows, the table, the no-match
   line and the empty wrapper. The parts therefore no longer need the foundation's three rules '.set-list-wrap[hidden]',
   '.set-list[hidden]' and '.set-list .pn-row[hidden]'; keeping them does no harm. Probe after the fix: 'report'
   shows 1 row in this tree, with the foundation's kit CSS, and at phone width. 'art' in the real Settings dialog
   shows only ARTEX at both sizes (fix/settings/desk-settings-search.png, phone-settings-search.png).
3. **should, selectEl (controls.js:96): a stored value that is not offered showed the first option.** Confirmed: for
   'old-model' the part showed 'Model A' (index 0), and picking 'Model A' in the open list told onChange nothing.
   Fixed: `sel.selectedIndex = at` also when at is -1, so no choice shows, as with today's selects
   (features/voice.js:80, sandbox/settings.js:27). I did not add the stored value as an extra option. That would
   present a value that is no longer offered as a valid choice, and today's lists show no choice either. Probe after
   the fix: index -1 and value '' at the start; picking 'Model A' in the open list calls onChange('model-a'), as
   today's select does.
4. **nit, intoDialog (controls.js:43): the first line instead of the checked one, and one close listener per
   opening.** Confirmed: with 'Medium' checked, the menu opened on 'Small' in a dialog and on 'Medium' in the page;
   20 openings added 20 close listeners. Fixed: the focus goes to the line openMenu chose (the enabled line with a
   .check, else the first). Each dialog gets only one close listener (tracked in a WeakSet). It closes whatever menu
   is in that dialog and does not keep a reference to any menu. Probe after the fix: 'Medium' in the dialog and in
   the page; 20 more openings add no listener; a menu left open still closes with its dialog.
5. **nit, menuButton onClose (controls.js:55): the focus fell to the body after a pick.** Confirmed in the real
   Settings dialog at both sizes: after Enter on a line or a click on one, document.activeElement was the body.
   Fixed: when the menu closes and the focus fell to the body, onClose puts the focus on the menu's button if that
   button is still in the page. It uses preventScroll, so a click outside the menu never scrolls the page under the
   pointer. onClose runs before the line's run, so a question the line opens gives the focus back to the ⋯. Probe
   after the fix: after a pick the focus is on 'Options for ARTEX' (desk and phone), and on 'New environment' after
   a line of the section action's menu. The test shows that the page's confirm question gives the focus back to the
   ⋯.

### Deviations in the fix round
- Disabled actions and lines are left out of ⋯ rather than drawn greyed. menu.js (menu-open's file) has no greyed
  line, and a disabled button among its lines would also stop its arrow keys: they move by focusing the next button,
  and a disabled one refuses the focus.
- A select whose value is not among its options shows no choice (as today); it gets no extra option.
- The run of an action picked from ⋯ gets the ⋯ button. A run that writes a text on its button would replace the ⋯
  icon until the list is drawn again; actionBtn's comment tells page authors to disable the button instead.

### Tests changed (all in test/ui/controls.test.js)
- 'settingList: header row, search from 8 rows with No match for “x”, the empty line, and a row menu named Options
  for <name>' (changed). It now checks what is on screen: checkVisibility on the rows and isVisible on the table for
  no match ('zz'), for partial matches ('report', 'TOMORROW', 'digest') and after Esc, and on the empty line and the
  empty wrapper. It still checks the hidden attribute, because the foundation reads it. A style in the test box gives
  the list, its rows, the empty line and the wrapper their own display value, as the kit does, so the test fails if
  anything is hidden by the attribute alone. Why: issue 2; the old test passed while the rows stayed on screen.
- 'rowMenu: opened with Enter, Space or Shift+F10, destructive lines last and red, aria-expanded while open'
  (changed). After a line is picked with Enter or with a click, the focus is on the ⋯. A line that asks first (the
  page's confirmDialog) gives the focus back to the ⋯ when the question closes. Why: issue 5.
- 'a menu of the parts in an open dialog, as in Settings, opens inside the dialog, and Esc closes only the menu'
  (changed). After a picked line, the focus is on the ⋯ or on the section's action. A pick-one menu with 'Medium'
  checked opens on 'Medium' in the dialog. The dialog gets one close listener, however often a menu opens in it.
  Why: issues 4 and 5.
- 'selectEl: a stored value that is not offered shows no choice, and picking the first option in the open list
  saves it' (new): issue 3, through the open list (Alt+ArrowDown, Home, Enter).
- 'settingList: an action that goes into ⋯ keeps its name, tooltip and red there, a greyed one stays out, and its run
  gets the ⋯' (new): issue 1. It uses four actions, one of them disabled and one that disables its button. It also
  checks a row whose only extra action is disabled, a row whose menu lines are all disabled, Shift+F10 on a disabled
  ⋯, and that no page error occurs.
- The before hook also imports confirmDialog from ui/toast.js, for the rowMenu test.
Each of these five tests fails on 016ce7a's controls.js and passes on the fix. The dialog test was also run with only
intoDialog's old focus rule put back, and with only its old listener put back; it fails in both cases.

### Files outside the package
- none

### compare.js (inventory.json and compare.txt are this round's run)
- GONE: in no screen any more (0)
- MOVED or also elsewhere (0)
- NEW (0)

The builder's run listed the user button as GONE and NEW because of its random test address; compare.js now leaves
that out. The builder's files are kept as inventory-build.json and compare-build.txt.

### Checks
- eslint web/app: ✖ 5 problems (0 errors, 5 warnings). These are the same five no-unused-vars warnings in other files;
  none is in ui/controls.js.
- node --test test/arch.test.js: tests 10, pass 10, fail 0
- node --test test/unit/*.test.js: tests 151, pass 151, fail 0
- api + runner (api/test, api/test/unit, runner spec + egress): tests 496, pass 491, fail 0, skipped 3, todo 2
  (fix/api-check.log)
- browser set test/ui/*.test.js (--test-concurrency=3, one run, 164 s): tests 401, pass 373, fail 0, skipped 1, todo
  27 (fix/ui-check.log). That is two tests more than the build: the two new ones. test/ui/controls.test.js on its
  own: 10 pass, 0 fail, in each of six runs.

### Flaky
- none seen

### Screenshots (looked at)
- fix/shots/: desk and phone, dark and light, with the foundation's kit CSS. Each shows a list searched for 'report'
  and the ⋯ of a row with four actions, where the greyed Delete is left out.
- fix/settings/: the checker's probe-settings.js on the fix; in the real Settings dialog the search shows only
  ARTEX.
- fix/before/ and fix/after/: probe-edges.js on 016ce7a and on the fix.

### Not finished, or for others
- Kit CSS (foundation): while a search filters the list, `.set-list .pn-row:last-child{border-bottom:0}` still
  applies to the last row, which is hidden. The last row on screen therefore keeps its bottom line just above the
  list's border, a 1px double edge (fix/shots). A rule that does not rely on the last child would avoid it, for
  example a top border on `.set-list .pn-row:not([hidden]) ~ .pn-row:not([hidden])` instead of the bottom border.
- A sub row follows its parent switch through the parent's change event (the checker's probe, step 7). Code that sets
  the parent's checked without that event leaves the sub row as it was until the page is drawn again. An example is
  bindField's show in the foundation's ui/settings-save.js:57. A wave-2 page that binds a parts switch that way
  should dispatch change, or draw the page again.
- An action in ⋯ whose run writes a text on its button replaces the ⋯ icon until the list is drawn again. This is
  written down in actionBtn's comment.


## Checks (fixer)

eslint web/app: ✖ 5 problems (0 errors, 5 warnings), none in ui/controls.js | node --test test/arch.test.js: tests 10, pass 10, fail 0 | node --test test/unit/*.test.js: tests 151, pass 151, fail 0 | api + runner: tests 496, pass 491, fail 0, skipped 3, todo 2 | browser set test/ui/*.test.js (--test-concurrency=3, one run, 164 s): tests 401, pass 373, fail 0, skipped 1, todo 27 | test/ui/controls.test.js alone: 10 pass, 0 fail in six runs | compare.js: GONE 0, MOVED 0, NEW 0 | flaky: none seen

Rejected: []
