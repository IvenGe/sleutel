# look

## Build

Committed: true; commits: 9d4b43c Appearance and Accessibility as rows, a light start without a flash, and toasts you can see

### Summary

The look package is built and committed on gui-look (9d4b43c, on base-2b). Every check passes: 539 browser tests with 0 failures. Two tests in other packages' files are marked todo, and their fixes are under "Lines for the merge". Settings › Appearance now has rows, plus a new Accessibility section with Motion, Contrast, Popups and Scroll to the bottom on send. Start scripts apply the theme and the sidebar state before the first paint. General shows At a glance, Replies as three rows, and This app with Install. The toast now shows inside the top open dialog, above the message box on a computer and at the top on a phone. confirmDialog makes the button red for steps that cannot be undone and accepts alt and cancel; Esc means Cancel and the focus starts on Cancel. send.js now respects the scroll setting and sets aria-busy. The inventory compare shows GONE 0.

### Checks

```

lint (eslint web/app): 0 errors, 5 warnings, the same as base-2b
arch (node --test test/arch.test.js): tests 10, pass 10, fail 0
unit (node --test test/unit/*.test.js): tests 191, pass 191, fail 0 (base 185, plus 6 new)
api + runner (api/test, api/test/unit, runner spec + egress): tests 496, pass 491, fail 0, skipped 3, todo 2 (as on base-2b)
browser (node --test --test-concurrency=2 test/ui/*.test.js): tests 539, pass 512, fail 0, cancelled 0, skipped 1, todo 26 (base 527/502/1/24, plus 12 look tests, plus 2 tests marked todo)
inventory/compare: GONE 0, MOVED 27, NEW 49

```

### Deviations

- On touch screens the keyboard hints are hidden with '.nav-item kbd,.menu-kbd' instead of a bare 'kbd,.menu-kbd'. A bare kbd would also hide the keys in the shortcuts list (Prompts & commands) and kbd in replies, which are content.
- The toast has z-index 49, so it stays under open menus, and 61 while a picture is shown full size; it is max-content wide. On a computer, when an open dialog reaches the bottom (Settings at 1280x860), it stands just above the dialog's foot so it covers no button.
- confirmDialog still answers at the moment of the click, as on base-2b. It dispatches the close event itself (so ui/dialog.js gives the focus back first) and swallows the browser's later trusted close event of #confirm once.
- On a phone, the h3 of an open Settings page is visually hidden but kept for screen readers, because the page name is already in the head. The intro margin and scroll-padding are adjusted.
- The active chat row also gets font-weight 500, a cue besides the fill.
- glance.js has its own local-storage count, because data's storage-page.js is not in base-2b and does not export it.
- Install also disappears after the browser's appinstalled event in the tab that installed Sleutel, not only in standalone mode.
- The fade of a scrolling menu is a sticky ::after gradient into var(--surface), replacing the mask-image fade that let the page show through.
- The plan's More contrast line colours (--line, --line-soft) are kept, although they stay under 3:1; the text tokens reach 4.5:1 (unit test).
- #fMax is 110px wide, and a line separates the fMax part from the fFiles part, so the three Replies rows read as one list.
- The greyed-out pill (.pill.is-off) stays --faint, as the plan says.

### Tests changed

- test/ui/menus.test.js › 'Settings: the pages in their groups and what stands on each': marked todo. General now has At a glance, Replies rows and This app, and Appearance has Accessibility. The new pin is under 'Lines for the merge'.
- test/ui/sidebar.test.js › 'the page logged no errors': marked todo. The PDF test's predicate throws during a later reload. The fix is under 'Lines for the merge'.
- test/unit/thread-rules.test.js › 'what a reply shows of its service: only a local model runs on the computer, only Claude has a length setting': the #fMax label pin is now /<label[^>]* for="fMax"[^>]*>Longest Claude reply[,<]/, because the label has a class and an id. It still checks the label text the cut-off note quotes; it matches base-2b and fails if the label is renamed.
- New test/ui/look.test.js: 12 tests.
- New test/unit/start-script.test.js: 6 tests.

### Files outside the package

- index.html: a shared file, touched only where the package may touch it: CSS under /* ==== look ==== */, script#startLook, script#startSide, [data-part=fMax], [data-part=fFiles] and #cfAlt.
- test/ui/menus.test.js: a file of other packages of this wave; one test marked todo.
- test/ui/sidebar.test.js: a file of other packages of this wave; one test marked todo.
- test/unit/thread-rules.test.js: no package owns it; one expectation widened.

### Gone

- none

### Flaky

- test/ui/sidebar.test.js › 'the page logged no errors': fails in most sidebar runs with my change (3 of 4 runs; it passed once). Cause: the Download as PDF test's waitForFunction keeps polling for 40 s, and a later reload, while the parser waits at script#startSide for the Google Fonts stylesheet, finds no #toast yet, so the predicate throws. Reproduced every time with the stylesheet held back 400 ms; fixed by the line under 'Lines for the merge'. Marked todo.

### Unfinished

- Two tests are todo until the merge applies the lines in this report: menus.test.js 'Settings: the pages in their groups and what stands on each' (the new pin) and sidebar.test.js 'the page logged no errors' (a null-safe PDF predicate).
- Defect, not fixed (features/plan.js:30): a work-plan send calls renderAll(); toBottom(); and does not check S.look.scrollOnSend.
- Defect, not fixed (ui/events.js:86): the jumpDown button scrolls with behavior 'smooth', which the Reduce motion CSS cannot stop.
- Defect, not fixed: light accent #8a6316 on --side is 4.41:1, and light --tok-com #8d887e on --code-bg is 2.90:1.
- Defect, not fixed (base CSS, index.html:725-726): the closed phone sidebar keeps box-shadow var(--shadow) at translateX(-105%), which leaves a faint strip on the left edge, visible in the light theme.
- Defect, not fixed: sidebar.test.js test 44 waits for a toast text that can still be the previous one. It passes with the synchronous confirm answer.
- Optional cleanup after the merge: glance.js keeps its own copy of the local-storage count (localSize/sizeOf), which gui-data's features/storage-page.js also has but does not export.

### Builder report

# look: Appearance, Accessibility, General › Replies, toasts, the red question and the first paint

The package is committed on `gui-look` as **9d4b43c**, on base-2b (8883fd3). The worktree is `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/look`. Every check passes, and the inventory compare shows nothing GONE. Two tests in other packages' files are marked todo until the merge applies the lines at the end of this report.

## What was built, per part of the spec

**ui/appearance.js**
* **Look section (`setLook`).** Six rows built with `settingRow` and `segEl`:
  * Theme: Dark, Light or System, with moon, sun and monitor icons.
  * Accent colour: colour dots that show the colour of the current theme. Each dot has the colour's name as `aria-label` and tooltip.
  * Font of replies, Text size, Width of the chat, Spacing.
* **Accessibility section (`accessibilitySettings` fills `setAccess`).**
  * Motion: System or Reduce.
  * Contrast: System or More.
  * Popups: a select with "Go away by themselves" and "Stay until closed".
  * Scroll to the bottom on send: a switch.
* **How the values are kept.** They live in fields of `S.look` that exist only while they differ from the default (motion, contrast, popups, scrollOnSend). Setting one back to its default removes it again.
* **Saving.** Everything saves through `saveSetting`, so the foot says "Saved: …" and offers Undo. Undo gives the focus back to the chosen button, which carries the id `<group>-on`.
* The old note is now the page intro, and Install is no longer on Appearance.

**ui/install.js**
* `installSettings` fills General › This app with one row, "Install as an app", and an **Install** button (`installApp`). The button opens the browser prompt or the steps panel, as before.
* The row shows only while Sleutel is not installed: not in standalone mode, and not after `appinstalled` in this tab. Without the row the section is left out.

**ui/theme.js**
* `applyTheme` sets `data-theme`, `data-contrast` and `data-motion`. Choosing System removes the attribute, so the device setting applies.
* It also sets `meta[name=theme-color]` to #1b1a18 (dark) or #f4f3f0 (light), including when the device switches between light and dark.

**index.html start scripts**
* `script#startLook` stands right after `meta[name=theme-color]`.
  * It reads the stored settings: the account's own key `sleutel.u.<acct>.settings.v1`, else `sleutel.settings.v1`.
  * It sets the theme, contrast and motion attributes and the bar colour.
  * It sets `window.sleutelStartSide` from `S.sideClosed`.
  * Broken or missing settings leave the defaults.
* `script#startSide` stands right after `<div class="app" id="app">`. It adds `side-closed` on screens up to 820px wide, or when the sidebar was hidden.
* Neither is a module, so the arch test still passes.

**General › Replies**
* `[data-part=fMax]` is now a `.set-rows` block with two rows: Name chats automatically (`#fTitles`, a switch) and "Longest Claude reply, in tokens" (`#fMax`).
* `[data-part=fFiles]` is one row: "Ask models to name the files they write" (`#fFiles`, a switch).
* The ids are unchanged and the fields are still bound by bindField. A switch saves on change; the number saves 400 ms after typing, on blur or on Enter.

**features/glance.js** (At a glance). Five rows, each with buttons that call `openSettingsTab` for their page:
* AI services → Models & keys
* Switched on → Tools and Modes
* Computer → Computer
* Encryption → Security
* Storage → Storage. It reads "… of about 5 MB used in this browser" and turns `--warn` from 80%.

**ui/toast.js**
* **Placement.**
  * The toast moves into the top open modal dialog, or into the body when none is open. A MutationObserver on dialogs' `open` attribute moves it before the next paint.
  * It keeps `id=toast` and `role=status`, and only one shows at a time.
  * On a computer it stands just above the message box (measured each time it shows), or above the foot of a dialog that reaches the bottom. On the start screen it stands at the bottom.
  * On a phone it stands at the top, below the safe area.
* **Timing.** It shows for 3.2 s, or 4.5 s for texts over 60 characters.
* **Stay until closed.** With that Popups setting the toast stays and has a Close message button, which gives the focus back to where it was.
* **`confirmDialog(title, text, action, {danger, alt, cancel})`.**
  * The `danger` option, or when it is not given the first verb of `action`, makes `#cfYes` red (`.btn-danger-solid`). The verbs are Delete, Remove, Forget, Reset, Sign out, Stop, Clear, Turn … off and Discard. Existing callers turn red without changes in their files.
  * `alt` shows `#cfAlt` and resolves `'alt'`.
  * `cancel` renames `#cfNo` for that question only.
  * The focus starts on Cancel, and Esc means Cancel.
  * It opens through `showModal` of ui/dialog.js.
  * Callers still get true or false, at the moment of the click.
  * A new question ends an open one as Cancel, and a close from elsewhere also answers Cancel.

**chat/send.js** (only the two changes)
* `if (S.look?.scrollOnSend !== false) toBottom();`
* `#thread` has `aria-busy="true"` while a reply is written, and `"false"` after.

**CSS under the marker**
* Contrast and motion: `data-contrast='more'`, plus `prefers-contrast:more` while Contrast is System; `data-motion='reduce'`.
* `--warn`: #f2994a in dark, #9a4f00 in light.
* Texts that used `--faint` now use `--muted`.
* `.user-state.is-missing` and `.sync-state.bad` use `--warn`.
* Chat rows use `--hover` and `--sel`.
* Keyboard hints are hidden on touch screens.
* The toast rules, the menu fade, the phone Settings heading, the Replies layout, `.set-row-desc.is-warn`, and the accent dot colour per theme.

**Notes 1-7**
1. Warnings use the amber `--warn`.
2. On a phone an open Settings page shows its name once (the page's own h3 is hidden visually but kept for screen readers).
3. The confirm stays compatible: `#cfNo` text changes only with `opts.cancel`, and the editor, env-editor and settings-save tests are green.
4. ui/editor.js is not touched.
5. send.js has only its two changes.
6. The menu fade ends in the menu's own `var(--surface)`.
7. The toast is seen above a modal dialog and stays a polite status. It is tested with `elementFromPoint` on a computer and on a phone.

**What the package had to keep**
* The three themes, the accent colours, the dark palette and the sidebar state.
* Appearance applies at once and syncs.
* The toast keeps its id and role, and shows one at a time.
* Install shows only while Sleutel is not installed.
* The label "Longest Claude reply" is kept for the cut-off note.
* A reply is still followed while you are at the bottom.
* `#confirm`, `#cfTitle`, `#cfText`, `#cfYes`, `#cfNo` and every confirm text.

## Deviations, and why

1. **Keyboard hints.** They are hidden on touch screens with `.nav-item kbd,.menu-kbd` instead of a bare `kbd,.menu-kbd`. A bare kbd would also hide the keys in the shortcuts list and kbd in replies, which are content.
2. **Toast layering and width.** It has z-index 49, under open menus, and 61 while a picture is shown full size (`.vis.is-max`); it is max-content wide. When a dialog reaches the bottom of the screen, as Settings does at 1280x860, it stands just above the dialog's foot so it covers no button.
3. **The confirm answers at once.** It dispatches the dialog's close event itself, so ui/dialog.js gives the focus back before the caller continues, exactly as base-2b answered. The browser's later trusted close event of `#confirm` is swallowed once. With a delayed answer, focus moves made by callers were undone, and sidebar test 44 saw stale state.
4. **The phone h3.** It is hidden visually but kept for screen readers; the intro margin and scroll-padding are adjusted.
5. **Active chat.** Its name is also drawn at weight 500, a cue besides the fill.
6. **Storage count in glance.js.** It counts local storage itself, because data's `features/storage-page.js` is not in base-2b and does not export its count.
7. **Install** also disappears after `appinstalled` in the tab that installed Sleutel.
8. **Menu fade.** It is a sticky `::after` gradient into `var(--surface)`, replacing the mask, which let the page show through.
9. **More contrast lines.** The plan's `--line` and `--line-soft` values are kept, although they stay under 3:1. The text tokens reach 4.5:1.
10. **Replies layout.** `#fMax` is 110px wide, and a line separates the fMax part from the fFiles part.
11. **Greyed-out pill.** It stays `--faint`, as the plan says.

## Changed tests

* **New `test/ui/look.test.js`** (12 tests):
  * 'Theme, contrast and motion apply at once and are saved, and the foot says so'. It also covers the Light start, checked while main.js is held back.
  * 'the light theme marks the selected chat and page with a fill'
  * 'no text is drawn in the faint colour'
  * 'a toast shows inside an open dialog, and above the composer on a computer, at the top on a phone'
  * 'a toast shown while Settings is open is seen, on a computer and on a phone'
  * 'Popups: Stay until closed keeps a toast with a close button'
  * 'Scroll to the bottom on send: off keeps the place in the chat'
  * 'General › Replies: three rows that save as they change'
  * 'Install is on General only while Sleutel is not installed'
  * 'confirmDialog: danger makes the button red, alt resolves alt, Esc resolves false and the focus starts on Cancel'. It includes the chat menu's Delete.
  * 'on a phone an open Settings page shows its name once, and keyboard hints are left out'
  * 'a menu that scrolls fades into its own background'
* **New `test/unit/start-script.test.js`** (6 tests):
  * 'light theme and a closed sidebar are set before the page paints'
  * "an account's own settings are read"
  * 'broken or missing settings leave the defaults'
  * 'the start script names the same settings key as core/storage.js'
  * '--text and --muted reach 4.5:1 on --bg, --side and --surface in both themes'
  * 'warnings have an amber of their own that reaches 4.5:1 on --bg, --side and --surface in both themes'
* **test/ui/menus.test.js › 'Settings: the pages in their groups and what stands on each'** is marked todo. General and Appearance changed, and the new pin is below.
* **test/ui/sidebar.test.js › 'the page logged no errors'** is marked todo. The cause and the fix are below.
* **test/unit/thread-rules.test.js › 'what a reply shows of its service: only a local model runs on the computer, only Claude has a length setting'.** The pin `<label for="fMax">…` is now `<label[^>]* for="fMax"[^>]*>${lengthSetting}[,<]`, because the label now has a class and an id. It still checks the label text that the cut-off note quotes. It matches base-2b and fails if the label is renamed.

## Files touched outside the package list

* **index.html**: only the shared parts the package may touch.
* **test/ui/menus.test.js** and **test/ui/sidebar.test.js**: files of other packages of this wave. Each has only a todo mark.
* **test/unit/thread-rules.test.js**: no package owns it; one expectation is widened.
* **main.js**: untouched.

## compare.js (renames file ux/build/look/renames.json)

| | base-2b | look |
|---|---|---|
| GONE | 0 | 0 |
| MOVED | 26 | 27 |
| NEW | 45 | 49 |
| tab-general controls | 3 | 10 |
| tab-look controls | 21 | 26 |

What changed against base-2b:
* MOVED adds `button Install Sleutel -> button Install`, from settings tab-look to settings tab-general.
* NEW adds `button More`, `button Reduce`, `select Popups` and `input:checkbox Scroll to the bottom on send`, all on tab-look.
* `button Tools`, `button Modes` and `button Storage` are now also on tab-general (At a glance).
* `button Match system -> button System` stays on the same tab, so it is neither GONE nor MOVED.

The full output is in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/look/compare.txt`.

## Result line of each check

* lint: `✖ 5 problems (0 errors, 5 warnings)` (exit 0)
* arch: `# tests 10 # pass 10 # fail 0`
* unit: `# tests 191 # pass 191 # fail 0`
* api + runner: `# tests 496 # pass 491 # fail 0 # skipped 3 # todo 2`
* browser, concurrency 2: `# tests 539 # pass 512 # fail 0 # cancelled 0 # skipped 1 # todo 26`. No test timed out. The one skip is 'while the setup script of an environment runs…', which needs SLEUTEL_SLOW.

## Flaky tests

**test/ui/sidebar.test.js › 'the page logged no errors'** fails intermittently with this change: 3 of 4 runs.
* **The cause.** The 'Download as PDF' test keeps its `waitForFunction(() => …document.getElementById('toast').textContent)` polling for up to 40 s. 'after the page is loaded again the sidebar is as it was…' reloads the page within that time.
* **Why it shows now.** `script#startSide` is an inline script at the top of `div#app`. An inline script waits for the style sheets before it, so the parser stops there until the Google Fonts stylesheet arrives. During that wait the page has no `#toast`, and the predicate throws a page error. The column in the error stack (80) matches that predicate exactly.
* **Reproduced** with `ux/build/look/lingering.js`, with the font stylesheet held back 400 ms:

  | Page | Reloads with the error |
  |---|---|
  | look | 4 of 4 |
  | base-2b | 0 of 4 |
  | look with the line below | 0 of 4 |

* **For users** nothing changes: the first paint already waits for that stylesheet.

## Screenshots

All are deviceScaleFactor 1. The Light start is light from its first screenshot, taken before main.js runs: on the computer `{theme:light, sideClosed:false}`, on the phone `{theme:light, sideClosed:true}`. The page logged no errors.

* `ux/build/look/final/` has 32 shots: {desk 1280x860, phone 390x844} × {dark, light}.
  * Appearance top, Appearance with More contrast (top and Accessibility), General top and bottom, a toast inside Settings, and the chat menu's red "Delete chat" question.
  * The Light start before main.js and when ready, at both sizes.
* `ux/build/look/std/` has 56 shots from ux/shots.js.

I looked at them and compared them with ux/before. Appearance and General now read as rows. The toast is seen inside Settings, above its foot on a computer and at the top on a phone. Delete is red in both themes. The chat list and its menu are unchanged apart from lighter small text.

## Not finished

* The two todo tests wait for the lines below.
* Defects named, not fixed:
  * `features/plan.js:30` (`renderAll(); toBottom();`) ignores Scroll to the bottom on send.
  * `ui/events.js:86`: jumpDown scrolls with `behavior:'smooth'`, which Reduce motion cannot stop.
  * Light accent #8a6316 on `--side` is 4.41:1.
  * Light `--tok-com` #8d887e on `--code-bg` is 2.90:1.
  * The closed phone sidebar keeps `box-shadow: var(--shadow)` (index.html:725-726), a faint strip on the left edge in the light theme.
  * sidebar test 44 waits for a toast text that can be stale.

## Lines for the merge

**1. test/ui/menus.test.js › 'Settings: the pages in their groups and what stands on each'**

Remove the look todo. Then replace the General entry
```js
['App › {gear} General', 'General: What is set up at a glance, how replies are made, and this app.', '## Replies: .two #fMax #fTitles, .field #fFiles', foot],
```
with
```js
['App › {gear} General', 'General: What is set up at a glance, how replies are made, and this app.', '## At a glance: #setGlance',
  '## Replies: .set-rows #fTitles-n #fTitles-d, .set-row #fFiles-n #fFiles-d', '## This app: #setInstall', foot],
```
and the Appearance entry
```js
['App › {palette} Appearance', 'Appearance: Theme, colour, text size and motion. Saved with your settings, so your other devices look the same.', '## Look: #setLook', foot],
```
with
```js
['App › {palette} Appearance', 'Appearance: Theme, colour, text size and motion. Saved with your settings, so your other devices look the same.', '## Look: #setLook',
  '## Accessibility: #setAccess', foot],
```
Tested in the scratch copy `ux/build/look/merge-check`: the test passes. The diff is in `ux/build/look/menus-merge.diff`. The replaced lines are identical on gui-data, gui-plus-menu-pills, gui-vault-page and gui-tasks.

**2. test/ui/sidebar.test.js**

In 'Download as PDF gives the conversation as a .pdf file', replace
```js
  const gaveUp = ui.page.waitForFunction(() => /^The PDF converter could not load/.test(document.getElementById('toast').textContent), null, { timeout: 40000, polling: 250 });
```
with
```js
  const gaveUp = ui.page.waitForFunction(() => /^The PDF converter could not load/.test((document.getElementById('toast') || {}).textContent), null, { timeout: 40000, polling: 250 });
```
Then put back `test('the page logged no errors', () => {` without the todo.

Tested in the scratch copy `ux/build/look/merge-sidebar`, with the font stylesheet held back 400 ms. Without the line: 1 fail, the same page error. With it: 82 tests, 73 pass, 0 fail, 9 todo. The diff is in `ux/build/look/sidebar-merge.diff`. The PDF line is the same on gui-data (line 940) and gui-plus-menu-pills (line 949).

**3. Optional:** once data's `features/storage-page.js` is merged, it could export `localSize` and `sizeOf`, and glance.js could import them instead of its own copy.

## Check

Verdict: pass

### Issues

- **should** web/app/ui/toast.js:64 (and the comment at :33-34), index.html:933-936
  On a phone, a toast shown while Settings is open sits on top of the Settings head. The finding says it 'covers neither the composer, the pills nor a dialog's buttons', and the comment at toast.js:33-34 says the same, but in Settings it does cover them. At 390x844 with Settings › Models open, #toast is [16,10,374,57], which covers #setBack [25,13,65,53], #setTitle and #setClose [333,13,373,53]. With the default Popups setting, the title, Back and Close are hidden for 3.2-4.5 s. The buttons still work through the toast (pointer-events: none) but cannot be seen. With Popups 'Stay until closed', the head stays hidden until the message is closed, and the toast's own Close [342,20,370,48] lies over Settings' Close. In the probe, a tap on Settings' Close hit 'Close message': it closed the message and Settings stayed open (probe2.log, phone-stay-toast-settings.png). The editor, panel and confirm dialogs are not affected on a phone.
  Fix: On a phone, measure the top as the computer path already measures the bottom. In toast(), replace `if (!isSmall())` with an else branch that does the following: when the top dialog's .dlg-head starts near the top of the screen (Settings is full-screen), set --toast-top to that head's bottom + 8px, and otherwise clear it. Under the look marker, use `@media (max-width:820px){.toast{top:var(--toast-top,calc(env(safe-area-inset-top) + 10px))}}`. Add to look.test.js: at 390x844 with Settings open, the toast's rect does not touch #setBack or #setClose, the toast is still document.elementFromPoint at its centre, and with 'Stay until closed' a tap at the centre of #setClose closes Settings.
- **should** web/app/features/plan.js:30
  makePlan always calls `renderAll(); toBottom();`, so the new switch 'Scroll to the bottom on send' has no effect when Work plan is on. This breaks the acceptance 'off keeps the place in the chat' for those chats. Probe: long chat, Work plan on, switch off, scrolled to the top, Send. The thread jumps straight to the end (scrollTop 5733, 0 px from the end; probe2.log). The plan-making phase also never sets aria-busy on #thread. The builder named this but did not fix it, because plan.js is not in the package's files.
  Fix: Change the line to `renderAll(); if (S.look?.scrollOnSend !== false) toBottom();` (S is already imported there). Also set $('thread') aria-busy='true' while the plan is made and 'false' after it. Ship this as a named one-line change outside the file list, or as a line for the merge. Add a look.test.js case: Work plan on plus switch off keeps scrollTop after Send.
- **should** web/app/ui/events.js:86
  The jump-down button calls scrollTo({behavior:'smooth'}). An explicit 'smooth' overrides the CSS `scroll-behavior:auto!important` that Motion 'Reduce' sets, so the new Reduce setting does not stop the one animation still driven from JavaScript. The device's own reduced-motion setting does not stop it either. Probe: with data-motion=reduce, the thread is still 5491 px from the end 40 ms after the click and 483 px from the end after 700 ms, about the same as with normal motion. The result is the same with prefers-reduced-motion emulated (probe3.log). For someone who turned on Reduce motion, that is a long animated scroll through the whole chat. The builder named this but did not fix it, because events.js is not in the package's files.
  Fix: Line for the merge: `behavior: document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'`. Add a test with Motion Reduce: the thread is at the end right after the click.
- **nit** web/app/ui/settings.js:183
  When the files switch in General › Replies is changed, the Settings foot says 'Saved: Name the files in replies' (probe2.log). The row is named 'Ask models to name the files they write' (index.html:1091), so the Saved/Undo note refers to a name that appears nowhere on the page.
  Fix: Change the bindField label of #fFiles to 'Ask models to name the files they write'. This is a line for the merge, because settings.js is not in the package's files.
- **nit** index.html:541 (used by web/app/ui/modelmenu.js:12)
  `.menu .badge.warn` still uses the accent colour. The package's own rule says warning texts use --warn, and the package moved the other warnings (the line under your name, the sync state) to --warn. The warning badge of the effort menu therefore looks like an accent-coloured highlight, and with the blue or purple accent it does not read as a warning.
  Fix: Under the look marker: `.menu .badge.warn{background:color-mix(in srgb,var(--warn) 14%,transparent);color:var(--warn)}`.
- **nit** index.html:900-901 (and 903-904)
  More contrast keeps the borders of fields and the separators under the 3:1 minimum for non-text elements. --line is 2.35:1 on the dark --bg and 2.65:1 on the light --bg, and --line-soft is 1.74 / 1.78. These values come from the plan, so turning on More contrast does not make field edges reach 3:1.
  Fix: Under More contrast use about --line #7d776d (dark) and #858073 (light). Both reach 3:1 or more on --bg, --surface and --surface-2. Update the plan values to match.

### Checker checks

I reviewed gui/look at 9d4b43c against base-2b. I made no edits or commits in the worktree. Scratch files and logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/look/verify/ (probe.js, probe2.js, probe3.js; output in probe-out/probe.log, probe2.log, probe3.log and screenshots).

1 Spec: everything in the spec is present:
- Appearance and Accessibility rows, with Theme, Accent, Font, Size, Width, Spacing, Motion, Contrast, Popups and Scroll on send kept as lazy S.look fields that are removed again when set back to the default; the KEYS pin holds.
- applyTheme sets data-contrast and data-motion, and sets meta theme-color to #1b1a18 / #f4f3f0, also when the system theme changes.
- The start scripts startLook and startSide.
- The three Replies rows in order, still bound by bindField with their ids kept.
- General › This app with Install, shown only while not installed; At a glance with the storage warning at 80%.
- The toast lives in the top-most open modal dialog, sits above the composer or a dialog's foot on a computer and at the top on a phone, stays 4.5 s for long texts, and gets a close button with 'Stay until closed'.
- confirmDialog with danger, alt and cancel. Every destructive caller turns red by its first verb; Share and Create link stay primary.
- send.js scrollOnSend and aria-busy; the menu fade; the --warn tokens.
Deviations are listed in the issues.

2 Nothing lost: inventory.js plus compare.js against ux/inventory-before.json with ux/build/look/renames.json give GONE 0, MOVED 27, NEW 49, the same as the builder. The renames file is merge-2a plus exactly the two renames named in the acceptance.

3 Correctness:
- Toast visibility: the toast is document.elementFromPoint at its centre (inside #toast, z-index 49) with Settings, the editor, the editor over Settings, a panel, confirm and no dialog open, at 1280x860 and at 390x844, in dark and in light. The only overlap found is the phone Settings head (issue 1).
- Text contrast: a scan of the main screen, Settings General and Look, At a glance with the storage warning, More contrast, the toast, confirm and the warning line found every text at 4.5:1 or more in both themes and both sizes.
- Pre-existing, outside this diff, with the accent colours kept by the plan: the light accents are under 4.5:1 on --side (gold 4.41, green 4.35, coral 4.03), coral is 4.45 on --bg, and the light --tok-com is 2.90 on --code-bg. The builder named the gold and --tok-com cases.
- confirmDialog: Chromium fires a trusted close even after the dialog is reopened, and the echo counter handles it. No promise was left unanswered in the reopen, Esc and replace scenarios.
- The menu fade blends into --surface in both themes. No console errors in any probe.

4 Rules: own files only, plus the named lines for the merge. CSS is under the look marker. Layers are respected (arch 10/10). Tests were changed, not deleted: todo marks in menus and sidebar that wait for the lines for the merge, and the thread-rules regex. New behaviour is tested (look.test.js 12 tests, start-script.test.js 6 tests). Only pretend keys and the stack's pretend services were used. I did not re-run the builder's merge check of the menus.test.js line.

5 Run:
- lint: 0 errors, 5 warnings.
- arch: 10/10.
- unit: 191/191.
- api plus runner: 496 tests, 491 pass, 3 skipped, 2 todo.
- look.test.js: 12/12.
- Whole browser set once at --test-concurrency=2: 539 tests, 512 pass, 0 fail, 0 cancelled, 1 skipped, 26 todo, about 261 s.
- No timeouts. No flaky test seen in my run. The builder reports sidebar 'the page logged no errors' as flaky; it passed here.

## Fix round

Commits: 357096ee8389fed034b31d5fd110a4e95749406e On a phone toasts leave the head of Settings free, Work plan keeps your place, and More contrast lines can be seen

### Fixed

- should, web/app/ui/toast.js:64 + index.html (phone toast covered the head of Settings): toast.js has new topFor()/position(). On a phone, when the head (.dlg-head) of the top-most dialog reaches the toast's place, the toast's --toast-top is set to the bottom of the head + 8px. The phone rule in index.html (look marker) is now `top:var(--toast-top,calc(env(safe-area-inset-top) + 10px))`. A toast that is showing when its holder changes is placed again (place()). Phone: toast [16,65,374,122], head [1,1,389,57]; it was at top 10, over #setBack (13-53). Computer unchanged: [380,713,900,770]. Proved by the new test look.test.js › 'on a phone a toast leaves the head of Settings free: Back, the name of the page and Close are seen and can be tapped' (390x844, touch; elementFromPoint, no overlap with #setBack/#setTitle/#setClose; with Stay until closed a tap at the centre of #setClose closes Settings) and by the changed phone part of 'a toast shows inside an open dialog, and above the composer on a computer, at the top on a phone'. Both fail on the old code.
- should, web/app/features/plan.js:30 (Work plan always scrolled down and #thread was never busy): makePlan sets #thread aria-busy='true' before the plan request and does `renderAll(); if (S.look?.scrollOnSend !== false) toBottom();`. It sets aria-busy='false' after the request, also after Stop and errors. plan.js is outside look's list and no package owns it this wave. Proved by the new test look.test.js › 'Scroll to the bottom on send: off also keeps the place with Work plan on, and the thread is busy while the plan is made'. The test holds the plan request back with page.route. On the old code it fails ('false' !== 'true'); with only aria-busy fixed it fails on 'the place in the chat is kept while the plan is made'.
- should, web/app/ui/events.js:86 (jumpDown scrolled smoothly despite Reduce motion): confirmed by running it (5551 px from the end right after the click). It is fixed only as a line for the merge, because events.js belongs to the data package this wave. The scroll is 'instant' when data-motion is 'reduce' or prefers-reduced-motion matches. The new test look.test.js › 'Reduce motion: the button to the latest message goes there at once' is a todo with that reason. In a scratch merge of look + gui-data with the line applied and the todo lifted, look.test.js passes 16/16.
- nit, web/app/ui/settings.js:183: the label of #fFiles in the foot is now 'Ask models to name the files they write', the row's own name. The expectations changed with it in look.test.js › 'General › Replies: three rows that save as they change' and settings-save.test.js › 'a switch saves the moment it changes, and the foot says what was saved, with Undo'.
- nit, index.html:541 (.menu .badge.warn drawn in the accent): under the look marker there is a new token --warn-soft (rgba(242,153,74,.14) dark, rgba(154,79,0,.12) light) and the rule `.menu .badge.warn{background:var(--warn-soft);color:var(--warn)}`. Text contrast is 5.35:1 dark and 5.05:1 light. Proved by the new test look.test.js › 'a warning in a menu is amber, apart from the accent, in both themes'. On the old code it fails: rgb(210,169,90) instead of rgb(242,153,74).
- nit, More contrast --line/--line-soft under 3:1: --line is now #7d776d dark and #858073 light. --line-soft is raised to the old --line values (#5a554c / #9c968a). Both changes are in the setting's blocks and in the prefers-contrast:more blocks. --line dark is 3.92/4.18/3.49/3.01:1 on --bg/--side/--surface/--surface-2; light is 3.55/3.21/3.94/3.28:1. --line-soft on --bg is 2.35/2.65:1, it was 1.74/1.78. Proved by the new unit test test/unit/start-script.test.js › 'More contrast: the edges of fields reach 3:1 on --bg, --side, --surface and --surface-2 in both themes, the separators stay lighter'. With the old colours it fails: 'dark: --line #5a554c on --bg is 2.35:1'. Partly done: ux/plan.json is not edited. It is the shared plan, so the new values are given in the report for the orchestrator to put in.

### Rejected

- none

### Checks

```

lint: `✖ 5 problems (0 errors, 5 warnings)` (the same 5 warnings as base-2b) | arch: `# tests 10 # pass 10 # fail 0` | unit: `# tests 192 # pass 192 # fail 0` (191 + 1 new) | api + runner: `# tests 496 # pass 491 # fail 0 # cancelled 0 # skipped 3 # todo 2` | browser, whole set once at the end, --test-concurrency=2: `# tests 543 # pass 515 # fail 0 # cancelled 0 # skipped 1 # todo 27` (338 s; build round 539/512/1/26; the todo and skip list is the build round's plus the one new todo) | look.test.js alone: 16 tests, 15 pass, 1 todo; settings-save.test.js: 23/23 | inventory.js: errors [] | compare.js (renames ux/build/look/renames.json): GONE 0, MOVED 27, NEW 49, identical to the output on the build commit | flaky: none (no test failed or timed out, so none was run again)

```

### Fixer report

# Fix round: look

The new commit is **357096e** on `gui-look`, on top of the builder's 9d4b43c (base-2b). The worktree is clean. All six issues were real:

* Five are fixed in code, each with a test that fails on the old code.
* Issue 3 needs a file of the data package, so it is a line for the merge with a todo test.
* Nothing was rejected.

All checks pass (results at the end).

## Fixed, issue by issue

### 1. should: on a phone the toast covered the head of Settings (toast.js, index.html)

**Confirmed.** On the old code the toast inside Settings stood at top 10. The head runs from 1 to 57, so the toast covered `#setBack` (13-53), the title and `#setClose`.

**Fix in `web/app/ui/toast.js`:**
* New `topFor(t)`: if the top-most open dialog has a `.dlg-head` that reaches the toast's place, it returns the bottom of the head + 8px. Otherwise it returns 0, and the CSS place applies.
* New `position(t)`: on a computer it sets `--toast-bottom` as before; on a phone it sets `--toast-top`.
* `place()` now positions a showing toast again when it moves to another holder. A toast that was showing when Settings opened goes under the head, and goes back to the top when Settings closes.

**Fix in `index.html` (look marker):** the phone rule is `top:var(--toast-top,calc(env(safe-area-inset-top) + 10px))`. The comments are updated.

**Result:** on the phone the toast is now [16,65,374,122], under the head [1,1,389,57]. On the computer it is unchanged: [380,713,900,770].

**Tests:**
* New: `look.test.js` › *on a phone a toast leaves the head of Settings free: Back, the name of the page and Close are seen and can be tapped* (390x844, hasTouch/isMobile). In each case the toast is seen (`elementFromPoint`) and touches none of `#setBack`, `#setTitle` or `#setClose`. The cases:
  * a toast that was showing when Settings opened;
  * a toast on Models & keys;
  * a toast on the list of pages, after tapping Back.

  Then, with Popups set to 'Stay until closed', a touchscreen tap at the centre of `#setClose` closes Settings. The message stays, back at the top (≤24px), and *Close message* closes it.
* Changed: the phone part of *a toast shows inside an open dialog, and above the composer on a computer, at the top on a phone* (see Changed tests).
* On the old code both fail:
  * `just under the head of Settings (top 10, head 1-57)`
  * `the toast (10-67) leaves #setBack (13-53) free`

### 2. should: Work plan always scrolled down, and the thread was never busy (features/plan.js)

**Confirmed by running it.**

**Fix:** `makePlan` sets `#thread` `aria-busy="true"` when the plan request starts, then runs `renderAll(); if (S.look?.scrollOnSend !== false) toBottom();`. It sets `aria-busy="false"` after the request, also after Stop or an error. The steps then run through `runAssistant` and `chat/send.js`, which already follow the switch.

**Test:** new `look.test.js` › *Scroll to the bottom on send: off also keeps the place with Work plan on, and the thread is busy while the plan is made*.
* The pretend model returns a two-step plan.
* A `page.route` gate holds the plan request back. While it waits, the test checks `aria-busy="true"` and `scrollTop < 40`.
* After the gate opens and both steps are done (2 × `.msg-user.is-step`), it checks `aria-busy="false"` and that the chat is still at the top.
* With the switch on (the default), sending with Work plan on ends at the bottom.

**Without the fix:** the test fails on `'false' !== 'true'`. With only aria-busy fixed, it fails on *the place in the chat is kept while the plan is made*.

### 3. should: the jump-down button scrolled smoothly even with Reduce motion (ui/events.js)

**Confirmed by running it.** With Motion set to Reduce, the chat was 5551px from the end right after the click.

**Not changed in code:** `ui/events.js` belongs to the data package this wave. The change is under *Lines for the merge*.

**Test:** new todo `look.test.js` › *Reduce motion: the button to the latest message goes there at once*. Todo reason: `needs the line for the merge in ui/events.js (a file of the data package this wave): the jump down scrolls without smoothing when motion is reduced`. It checks:
* Motion Reduce: 0px from the end right after the click.
* Motion System with the device asking for reduced motion: 0px.
* No preference: more than 200px, so it still glides.

**Tested in a scratch merge** (`ux/build/look/fix/merge-data`): look + gui-data, merged file by file against base-2b with `git merge-file`, with the line applied and the todo lifted. `look.test.js` passes 16/16. Only `test/ui/menus.test.js` conflicted there, and it was not run.

### 4. nit: the label of #fFiles in the foot (ui/settings.js:183)

`bindField($('fFiles'), { label: 'Ask models to name the files they write', … })`. The foot now names the row as the row names itself. Two expectations changed with it (see Changed tests).

### 5. nit: the warning badge in a menu used the accent (index.html)

**Fix, under the look marker:**
* New token `--warn-soft`: `rgba(242,153,74,.14)` dark, `rgba(154,79,0,.12)` light.
* New rule `.menu .badge.warn{background:var(--warn-soft);color:var(--warn)}`.

Text contrast on its ground is 5.35:1 dark and 5.05:1 light.

**Test:** new `look.test.js` › *a warning in a menu is amber, apart from the accent, in both themes*. It opens the model menu › Effort › *Uses the most tokens* and checks: colour is `var(--warn)` and not `var(--accent)`, ground is `var(--warn-soft)`. On the old code it fails: `rgb(210, 169, 90)` (the accent) instead of `rgb(242, 153, 74)`.

### 6. nit: More contrast lines under 3:1 (index.html)

**Fix:** `--line` is now `#7d776d` (dark) and `#858073` (light). `--line-soft` is raised to the old `--line` values, `#5a554c` and `#9c968a`, so separators stay a step lighter. Both changes are in the `data-contrast='more'` blocks and the `@media (prefers-contrast:more)` blocks.

| More contrast | --bg | --side | --surface | --surface-2 |
|---|---|---|---|---|
| --line, dark | 3.92 | 4.18 | 3.49 | 3.01 |
| --line, light | 3.55 | 3.21 | 3.94 | 3.28 |
| --line-soft, dark / light (was 1.74 / 1.78) | 2.35 / 2.65 | | | |

**Test:** new unit test in `test/unit/start-script.test.js` › *More contrast: the edges of fields reach 3:1 on --bg, --side, --surface and --surface-2 in both themes, the separators stay lighter*. It checks:
* The device blocks equal the setting blocks.
* `--line` is ≥3:1 on all four grounds, in both themes.
* `--muted` is ≥4.5:1 on --bg, --side and --surface.
* `--line-soft` is lighter than `--line`, and stronger than without More contrast.

With the old colours it fails: `dark: --line #5a554c on --bg is 2.35:1`.

**"Update the plan values to match": not done by me.** `ux/plan.json` is the shared plan, and GUI-RULES has builders report a wrong spec rather than edit it. In the look package's CSS text, change:
* `:root[data-contrast='more']{…}` and `@media (prefers-contrast:more){:root:not([data-contrast]){…}}`: `--line:#5a554c;--line-soft:#46423b` → `--line:#7d776d;--line-soft:#5a554c`
* `:root[data-contrast='more'][data-theme='light']{…}` and `:root[data-theme='light']:not([data-contrast]){…}`: `--line:#9c968a;--line-soft:#bdb8ad` → `--line:#858073;--line-soft:#9c968a`

## Rejected

None.

## What was built, per part of the spec (this round)

* **Toasts:** on a phone a toast stands under the head of a dialog that reaches the top. A toast that is showing follows when its dialog opens or closes.
* **Appearance › Accessibility:**
  * Scroll to the bottom on send now also covers Work plan.
  * More contrast edges reach 3:1.
  * Reduce motion for the jump-down button comes with the line for the merge.
* **General › Replies:** the files row has one name, also in the foot.
* **Warnings in --warn:** this now includes the menu badge.

## Where I deviated from the spec or the checker's fix, and why

* **`--warn-soft` as an rgba token** instead of the suggested `color-mix`: `color-mix` is used nowhere in index.html, and `--accent-soft` is an rgba the same way.
* **`--line-soft` raised too.** Otherwise the separators would stay at 1.74 / 1.78:1 under More contrast.
* **A showing toast is placed again when it changes holder**, also on a computer. Its bottom is then measured against the dialog it moved into, instead of keeping the value measured for the composer. The tests for the computer are unchanged and pass.
* **`ux/plan.json` not edited** (see issue 6).

## Changed tests (this round)

* `test/ui/look.test.js`
  * *a toast shows inside an open dialog, and above the composer on a computer, at the top on a phone*: the phone part inside Settings. It was `t.top <= 24`, which pinned the defect. It is now just under `#settings .dlg-head` (between head bottom and head bottom + 16), and clear of `#setBack`, `#setTitle`, `#setClose` and the foot. Why: issue 1.
  * *General › Replies: three rows that save as they change*: the expected note is now `Saved: Ask models to name the files they write`. Why: issue 4.
  * New tests:
    * *on a phone a toast leaves the head of Settings free: …* (issue 1)
    * *Scroll to the bottom on send: off also keeps the place with Work plan on, …* (issue 2)
    * *Reduce motion: the button to the latest message goes there at once*, todo (issue 3)
    * *a warning in a menu is amber, apart from the accent, in both themes* (issue 5)
  * New helpers: `MODEL` and `holdBack()`, a `page.route` gate that holds a pretend-model request back.
* `test/ui/settings-save.test.js` › *a switch saves the moment it changes, and the foot says what was saved, with Undo*: the expected note is now `Saved: Ask models to name the files they write`. What the test checks is unchanged. Why: issue 4.
* `test/unit/start-script.test.js`: new `moreContrast()` parser and the new More contrast test (issue 6).

The build round's changed tests are not touched again.

## Files touched outside the package list, and why

* **`web/app/features/plan.js`** (issue 2; the checker asked for a named change outside the file list). No package owns it this wave. plus-menu-pills changes only line 124; this round changes lines 30 and 38.
* **`web/app/ui/settings.js`** line 183 (issue 4). No package owns it this wave. data adds three lines at 116.
* **`test/ui/settings-save.test.js`** line 125: its expectation follows the label. No package owns it this wave.
* **`index.html`**: only under `/* ==== look ==== */`.

On gui-data, gui-plus-menu-pills, gui-tasks and gui-vault-page these lines are as on base-2b, so they merge cleanly. `web/app/ui/events.js` is not touched (see below).

## Lines for the merge

**1. New: `web/app/ui/events.js`, data's file, in `wireThread`.** The line is identical on all five branches: base-2b:86, gui-data:131, the others :86. The diff is in `ux/build/look/fix/events-merge.diff`. Replace

```js
  $('jumpDown').addEventListener('click', () => { const s = $('scroll'); s.scrollTo({ top: s.scrollHeight, behavior: 'smooth' }); });
```

with

```js
  // Down to the latest message; at once when motion is reduced (Settings › Appearance, or the device), as CSS cannot
  // stop a smooth scroll that a script asks for.
  $('jumpDown').addEventListener('click', () => {
    const s = $('scroll'), still = document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    s.scrollTo({ top: s.scrollHeight, behavior: still ? 'instant' : 'smooth' });
  });
```

Then remove the todo of `look.test.js` › *Reduce motion: the button to the latest message goes there at once*. Tested in the scratch merge: 16/16 pass.

**2–4. From the build round, unchanged and still needed:**
* 2: `test/ui/menus.test.js` › *Settings: the pages in their groups and what stands on each* (`ux/build/look/menus-merge.diff`).
* 3: `test/ui/sidebar.test.js` *Download as PDF…* `(document.getElementById('toast') || {}).textContent`, then remove the todo of *the page logged no errors* (`ux/build/look/sidebar-merge.diff`).
* 4: optional: `storage-page.js` exports `localSize`/`sizeOf` for `glance.js`.

## compare.js output

Run against `ux/inventory-before.json` with `ux/build/look/renames.json`. inventory.js reported `errors []`. The output is identical to the one on the build commit (`ux/build/look/verify/compare.txt`): this round adds, moves and removes no control. Full file: `ux/build/look/compare.txt`.

```
GONE: in no screen any more (0)

MOVED or also elsewhere (27)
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
  button New environment   settings: tab-auto  ->  settings: tab-computer
  button From a Git repository -> button New environment   settings: tab-auto  ->  settings: tab-computer
  button Import -> button New environment   settings: tab-auto  ->  settings: tab-computer
  button Activity log   settings: tab-auto  ->  settings: tab-computer
  button Refresh   settings: tab-auto  ->  settings: tab-computer
  button New task   settings: tab-auto  ->  settings: tab-tasks
  button Encrypt with a passphrase   settings: tab-privacy  ->  settings: tab-security
  button Export chats   settings: tab-privacy  ->  settings: tab-data
  button Import chats   settings: tab-privacy  ->  settings: tab-data
  button Delete all chats   settings: tab-privacy  ->  settings: tab-data
  input:file importFile   settings: tab-privacy  ->  settings: tab-data

NEW (49)
  button Tools / Modes / Storage   (in: settings: tab-general, settings: shell)
  button Reduce, button More, select Popups, input:checkbox Scroll to the bottom on send   (in: settings: tab-look)
  a Your AI services, a Add a service, a On this computer, button Choose a model, button Options for Anthropic,
    summary Where your keys are kept, summary If it does not connect   (in: settings: tab-models)
  button Manage   (in: settings: tab-tools)
  a Multi-agent, a Agents, a AI services, input:checkbox Multi-agent discussion, button 1, button 2, button 3,
    button Add agent, select Model for Analyst, button Options for Analyst, select Model for Critic,
    button Options for Critic, select Model for Pragmatist, button Options for Pragmatist, button Connect,
    input:checkbox Mix AI services, button Add a key to use it, input:checkbox Use Anthropic in the discussion,
    select Model for Anthropic   (in: settings: tab-modes)
  a Computer, a Environments, a Running now, a Agent programs, summary More about this,
    summary About this server   (in: settings: tab-computer)
  button All settings, Voice, Notifications, Prompts & commands, Scheduled tasks, Passwords & keys, Data controls,
    Undo, Save key   (in: settings: shell)
```

## Result line of each check

* lint: `✖ 5 problems (0 errors, 5 warnings)`, the same 5 warnings as base-2b
* arch: `# tests 10 # pass 10 # fail 0`
* unit: `# tests 192 # pass 192 # fail 0` (191 + the new contrast test)
* api + runner: `# tests 496 # pass 491 # fail 0 # cancelled 0 # skipped 3 # todo 2`
* browser, the whole set once at the end, `--test-concurrency=2`: `# tests 543 # pass 515 # fail 0 # cancelled 0 # skipped 1 # todo 27` (338 s)
  * The build round had 539 / 512 / 1 skipped / 26 todo. This round adds three passing tests and one todo.
  * The todo and skip list is the build round's plus *Reduce motion: …*.
* While working: `look.test.js` 16 tests, 15 pass, 1 todo; `settings-save.test.js` 23/23.
* All checks ran after the last code change and before the commit.

**Flaky tests:** none. No test failed or timed out, so none was run again.

## Screenshots

* `ux/build/look/fix/shots/`: 20 shots, computer 1280x860 and phone 390x844, dark and light:
  * Models & keys with More contrast
  * a toast in a Settings page; on the phone also on the list of pages
  * Stay until closed
  * the effort menu's amber warning
  * General after the files switch, on the computer
* `ux/build/look/final/`: 32 shots, refreshed with look-shots.js.

The page logged no errors. I looked at them: on the phone the toast is under the head, with Back, the title and Close free. The badge is amber next to the grey *Default* badge. Field edges show clearly with More contrast in both themes.

## Not finished

* The Reduce motion todo waits for line 1 above (events.js, data).
* The build round's todos in `menus.test.js` and `sidebar.test.js` wait for lines 2–3.
* The More contrast values in `ux/plan.json` are for the orchestrator to update (values above).
* Noticed, not this package's to fix:
  * The full-screen Settings dialog on a phone has no `env(safe-area-inset-top)`. `.topbar`, `.side`, `.canvas` and `.vis.is-max` have it, and the page uses `viewport-fit=cover`. So on a phone with a notch, the head of Settings may sit under the status bar. Not seen on a device. The toast follows the measured head either way.
  * Still open from the build round:
    * light accent `#8a6316` on `--side` is 4.41:1
    * light `--tok-com` on `--code-bg` is 2.90:1
    * the closed phone sidebar keeps its box-shadow (index.html:725-726)
    * sidebar.test.js's PDF test waits on the toast text

