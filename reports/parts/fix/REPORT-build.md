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
