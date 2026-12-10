# modes

## Build

Committed: true; commits: 63a8a66 Modes: a part in Settings for each mode, Compare under the reply, the work plan on a phone

### Summary

Package modes is built and committed on gui-modes as 63a8a66, on top of base-3 6a2a965. Settings › Modes now has a part for Work plan, Compare models, Save tokens and Privacy mask. Each uses ui/controls.js, saves through saveSetting with Undo, and is the same setting as its line in the + menu. In the + menu the switch lines use on:, the local model list is a pick-one list, and the router models line opens its own menu. Compare now sits after the reply's row of buttons through setReplyAfter, with its own Copy, under the heading 'Same question, other model(s)'. The plan button reads 'Work plan d/n' and is named 'Show the work plan'; the panel is titled 'Work plan'. On a phone the plan is a fold that pushes the chat down instead of covering it. The plan, compare and mask fixes from the earlier todo tests are cured. All four of the package's suites pass, and replies.test.js passes unchanged. Nothing is GONE in the inventory, and 'button Show the work plan' is still listed. All 34 screenshots are taken. In the whole browser set, 4 tests in menus.test.js fail on the branch until its Lines for the merge are applied; with them they pass in a scratch copy. A fifth menus test failed once and passes alone, so it is flaky.

### Checks

```

eslint web/app (split config): 0 errors, 5 warnings (the same 5 as base-3)
test/arch.test.js: 10 pass, 0 fail
test/unit/*.test.js: 236 pass, 0 fail (233 + 3 new in mask-phone.test.js)
api + runner (api/test/*.test.js, api/test/unit/*.test.js, runner/test/spec.test.js, runner/test/egress.test.js): 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo (same as base-3)
test/ui/mask-plan-agents.test.js alone: 145 tests, 143 pass, 0 fail, 2 todo
test/ui/modes-page.test.js alone: 9 tests, 8 pass, 0 fail, 1 todo
test/ui/thread.test.js alone: 6 pass, 0 fail
test/ui/replies.test.js alone (unchanged): 23 pass, 0 fail
test/ui/menus.test.js alone: 30 tests, 26 pass, 4 fail (tests 6, 15, 16 and 21 need the menus.test.js Lines for the merge)
whole browser set (test/ui/*.test.js, --test-concurrency=2): 741 tests, 719 pass, 5 fail, 1 skipped, 16 todo (the same 4 menus tests, plus the flaky 'opening another chat paints the list…', which passes alone)
scratch copy with the Lines for the merge: menus.test.js 30/30 pass; the two send.js mask tests 2/2 pass
inventory + compare: GONE 0, MOVED 54, NEW 67; 'button Show the work plan' listed

```

### Deviations

- The phone fold line also ends with the state, like the panel's line (' · not started', ' · paused'), so a folded paused plan says it is paused.
- A paused plan says why under its line (.plan-why, e.g. 'Step 2 failed. Continue asks for it again.'), because the Continue and Retry cures need it.
- main.js has one line beyond the spec: on('reply-done', settleStep), so Retry under a step settles it.
- Without a local model, 'Let your local model spot names' is a Connect button (menu and Settings) instead of a switch that does nothing.
- 'Compare with' is two selects with a reason line #cmpIdle. A chosen model that cannot be used now is shown as '… · not available now'.
- The 'Extreme saving' and 'Search the web when needed' rows have descriptions, taken from their menu subs.
- Compare cards carry ids: an answer lands in the chat copy current when it comes, and a card still being written when the page is left says 'Stopped.' (leaving flag).
- After 'Use this answer', a former reply that had failed, was stopped or came back empty is shown as an error card and not offered.
- The phone pattern needs a start of +, 0 or (0, or the US 3-3-4 form, and skips a date whole, so amounts, times and dates are not masked.

### Tests changed

- test/ui/mask-plan-agents.test.js 'the privacy mask is switched on in the + menu and off again with its pill': reads aria-checked instead of a .check mark (the line is a switch now)
- test/ui/mask-plan-agents.test.js 'the step about the mask speaks of PDFs only when there is one': todo reason points to the chat/send.js Line for the merge (the cure is in send.js)
- test/ui/mask-plan-agents.test.js 'the notes of the environment of the Computer are masked like everything else': todo reason points to the chat/send.js Line for the merge
- test/ui/mask-plan-agents.test.js 'a phone number written with a slash or after "tel:" is masked too': todo removed (cured in mask.js)
- test/ui/mask-plan-agents.test.js 'the progress can be put away, brought back, and removed when the plan is done': expects 'Work plan 3/3' and aria-label 'Show the work plan'
- test/ui/mask-plan-agents.test.js 'a failed step that works on Retry counts as done': todo removed (cured by settleStep)
- test/ui/mask-plan-agents.test.js 'a finished step stays finished when the page is loaded again during the next one': todo removed (cured)
- test/ui/mask-plan-agents.test.js 'the answer of a model that failed is not offered as a choice': todo removed (cured), plus an assertion that the error is still shown
- test/ui/mask-plan-agents.test.js 'Compare models gives the same question to a second model and shows its answer next to the first': aria-checked, heading 'Same question, other model', buttons Use this answer + Copy
- test/ui/mask-plan-agents.test.js 'the second answer shows "Writing…" until it is there': buttons Use this answer + Copy
- test/ui/mask-plan-agents.test.js 'choosing the other answer swaps the two, and the conversation goes on with it': the new heading
- test/ui/mask-plan-agents.test.js 'a compared model that fails says what went wrong and cannot be chosen': heading 'Same question, other models' and the card's buttons
- test/ui/mask-plan-agents.test.js 'at most two models are compared: a third takes the place of the first': aria-checked; the reason is read from .menu-intro instead of a toast
- test/ui/mask-plan-agents.test.js 'the router only chooses between the models you allow': reads aria-checked
- test/ui/mask-plan-agents.test.js new tests: 'Continue after a failed step leaves one Step 2 of 3 question, and no request holds two user turns in a row'; 'a step cut off at the length limit pauses the plan, and Continue asks for that step again'; 'steps changed in the editor are kept when a new copy of the chat came from the server meanwhile'; 'a second answer that comes after a new copy of the chat came from the server lands in the chat'; 'a second answer that was on its way when the page was loaded again says it stopped'
- test/ui/thread.test.js 'what stands under a reply, top to bottom, and the switch between versions': the order ends 'div.msg-actions', 'div.cmp'
- test/ui/modes-page.test.js (new, 9 tests, 1 todo)
- test/unit/mask-phone.test.js (new, 3 tests)

### Files outside the package

- none

### Gone

- none

### Flaky

- test/ui/menus.test.js 'opening another chat paints the list, the conversation, the pills and the canvas again': failed once in the whole set because the model's chat name came after the test named the chat by hand (the known todo bug 'a name given by hand while the model was still thinking of one is kept'); passed twice when menus.test.js ran alone

### Unfinished

- The greyed Compare pill's menu says why twice, and still says it after a model is picked. This needs the access group's change to ui/plusmenu.js and ui/modes.js (2b review composer-menus 4). The test 'the menu of the greyed Compare pill says why once, and no longer once a model is picked' in test/ui/modes-page.test.js is todo for it.
- 'the step about the mask speaks of PDFs only when there is one' and 'the notes of the environment of the Computer are masked like everything else' (test/ui/mask-plan-agents.test.js) stay todo until the two chat/send.js Lines for the merge are applied.
- test/ui/menus.test.js: 4 tests fail on the branch until its 3 Lines for the merge are applied. With them it passes 30/30 in the scratch copy.
- The plan panel's markup (aside aria-label 'Work plan progress') is unchanged, because index.html markup is outside this package (CSS only).

### Builder report

## What I built, per part of the spec

**Settings › Modes** (ui/controls.js rows; every change goes through saveSetting, so the foot says 'Saved: …' and offers Undo; a row that depends on a switch is greyed while that switch is off):
- **Work plan** (`planSettings`, box #setPlan, holds planOn/planReview): the switch 'Work plan' (#planOn) with the cost note 'About 11 requests for 10 steps', and under it 'Let me check the plan first' (#planReview).
- **Compare models** (`compareSettings`, #setCompare, holds /^cmp/): the switch (#cmpOn), then 'Compare with — Up to 2 models.' as two selects (#cmpWith1/#cmpWith2: 'None' and every model of a ready service except the chat model). A status line #cmpIdle says why no model is asked.
- **Save tokens** (`saveTokensSettings`, #setSaveTokens, holds /^save/): without a local model, 'Needs a local model' with Connect (#saveConnect). With one: the switch (#saveOn), 'Extreme saving' (#saveExtreme, under it), 'Local model that reads each question first' as a select (#saveRouter), 'Models the router may choose from' with the model names and Choose (#saveAllowed, aria-haspopup=menu: a menu of switches at the button), and 'Search the web when needed' (#saveWeb, under it). Last comes the count line #saveCount, e.g. 'So far 41 of 60 questions stayed on your computer.'
- **Privacy mask** (`maskSettings`, #setMask, holds /^mask/): the switch (#maskOn), 'Let your local model spot names' (#maskDetect, or Connect #maskConnect without a local model), and 'Words to always hide' with its count ('4 words' / 'None yet') and Edit (#maskWords: the same editor, saved with Undo).

**+ menu submenus**: switch lines use `on:` in Work plan (both lines), Compare (the switch and each model), Save tokens (Save tokens, Extreme saving, Search the web, and each router model) and Privacy mask. Save tokens' local model list is `checked` with `{ pick: true, focus: 'first' }` (menuitemradio). 'Models the router may choose from' has `menu: true`. 'Connect a local model first', 'Words to always hide' and spot-names-without-a-local-model have `dialog: true`. Compare without a usable model says why at the top of its menu (intro) instead of in a toast.

**features/plan.js**:
- #planBtn reads 'Work plan d/n' and gets aria-label 'Show the work plan', set from JS in wirePlanButton. The panel title is 'Work plan'.
- On a phone (≤820px, CSS under the modes marker) the panel is a row under the top bar. `button.plan-fold` has aria-expanded and aria-controls=planBody, and reads 'Work plan · 0 of 5 done · not started' or, while running, 'Work plan · step 2 of 5: Write chapter two'. A tap unfolds `#planBody` (at most 45vh), which pushes the chat down instead of covering it. The focus stays on the fold when the panel is redrawn.
- The pill is greyed in a private chat.
- Backlog cures (the todo tests of this package):
  - `settleStep` runs on every 'reply-done' (one line in main.js), so Retry under a step settles it, and a finished step is saved at once.
  - A failed, cut-off, declined or empty step pauses the plan, and the panel says why ('Step 2 failed. Continue asks for it again.').
  - Continue asks the same step question again instead of adding a second user turn. A cut-off reply is kept as an earlier version, as Retry keeps it.
  - The plan is looked up by chat id in runPlan, editPlan and the panel buttons, so a new copy of the chat from a sync does not lose edits.

**ui/message.js**: `setReplyAfter(list)` draws its parts after the reply's row of buttons. main.js: `setReplyParts([sourcesPart, errorNote, stoppedNote, cutOffNote, sandboxFilesPart, refusalNote])`, then `setReplyAfter([comparePart])`, plus `on('reply-done', settleStep)`.

**features/compare.js**:
- The part is a group headed 'Same question, other model' or '…other models'. Each model's card (also a group) has 'Use this answer' and its own Copy (copyText).
- One `usable()` list decides the send, the pill and the menu. The pill is greyed with the reason ('Pick one or two models to compare with' / 'Paused while Privacy mask is on: …').
- Each card has an id, so an answer lands in the copy of the chat that is current when it comes.
- A card still being written when the page is left or reloaded says 'Stopped.' (a `leaving` flag on beforeunload/pagehide). A failed answer, and the former reply once another answer is chosen if it had failed, is shown as an error and not offered.

**features/mask.js**: the phone-number pattern now finds slashes and 'tel:'. It needs 8+ digits and a start of +, 0 or (0, or the US form, and skips a date whole. This block runs on its own in test/unit/mask-phone.test.js.

**Screenshots** (34, no page errors), in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/modes/shots/. They cover desk 1280x860 and phone 390x844, light and dark: 01-modes-top, 02-modes-compare-save-tokens, 03-modes-save-tokens-mask, 04-reply-with-compare, 05-plan-not-started, 06-plan-unfolded (phone only), 07-plan-running, 08-plan-paused, 09-plan-button. The script is /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/modes/shots-modes.js.

## Deviations and why
- The phone fold line also ends with the state, like the panel's line (' · not started', ' · paused', ' · pausing after this step'). Otherwise a folded paused plan would not say that it is paused.
- A paused plan says why under its line (.plan-why). The Continue and Retry cures need the person to know what Continue will do.
- 'Let your local model spot names' without a local model is a Connect button (menu and Settings) instead of a switch that does nothing.
- 'Compare with' is two selects with a reason line (#cmpIdle). A chosen model that cannot be used now is shown as '… · not available now'.
- 'Extreme saving' and 'Search the web when needed' rows have descriptions, taken from their menu subs.
- Compare answers that arrive after a sync, or after a reload, are handled (card ids, leaving flag). Without this the backlog tests failed: the answer was lost, or it wrongly said 'Could not reach this site…'.
- Phone pattern: only numbers that start with +, 0 or (0, or have the US 3-3-4 form, so amounts, times and dates are not masked as phone numbers (the backlog cure).
- main.js has one line beyond the spec: `on('reply-done', settleStep)`.

## Tests changed
test/ui/mask-plan-agents.test.js:
- 'the privacy mask is switched on in the + menu and off again with its pill': reads aria-checked="true" instead of a `.check` mark, because the line is a switch.
- 'the step about the mask speaks of PDFs only when there is one': todo reason now 'needs the line for chat/send.js under Lines for the merge of package modes'. The cure is in send.js, which is not my file.
- 'the notes of the environment of the Computer are masked like everything else': todo reason changed the same way.
- 'a phone number written with a slash or after "tel:" is masked too': todo removed (cured in mask.js).
- 'the progress can be put away, brought back, and removed when the plan is done': expects 'Work plan 3/3' (was 'Progress 3/3') and aria-label 'Show the work plan'.
- 'a failed step that works on Retry counts as done': todo removed (cured).
- 'a finished step stays finished when the page is loaded again during the next one': todo removed (cured).
- 'the answer of a model that failed is not offered as a choice': todo removed (cured), plus an assertion that the error is still shown.
- 'Compare models gives the same question to a second model and shows its answer next to the first': reads aria-checked; heading 'Same question, other model'; buttons ['Use this answer','Copy'].
- 'the second answer shows "Writing…" until it is there': buttons ['Use this answer','Copy'].
- 'choosing the other answer swaps the two, and the conversation goes on with it': the new heading.
- 'a compared model that fails says what went wrong and cannot be chosen': heading 'Same question, other models'; the card's buttons.
- 'at most two models are compared: a third takes the place of the first': chosen() reads aria-checked; the reason is read from .menu-intro instead of a toast.
- 'the router only chooses between the models you allow': allowed() reads aria-checked.
- New tests:
  - 'Continue after a failed step leaves one Step 2 of 3 question, and no request holds two user turns in a row'
  - 'a step cut off at the length limit pauses the plan, and Continue asks for that step again'
  - 'steps changed in the editor are kept when a new copy of the chat came from the server meanwhile'
  - 'a second answer that comes after a new copy of the chat came from the server lands in the chat'
  - 'a second answer that was on its way when the page was loaded again says it stopped'
- A comment now says "Work plan" instead of "Progress".

test/ui/thread.test.js:
- 'what stands under a reply, top to bottom, and the switch between versions': the order ends 'div.msg-actions', 'div.cmp', because Compare now comes after the buttons.

New test/ui/modes-page.test.js:
- 'Settings › Modes: a section for each mode, with the switches and choices of its menu'
- 'a switch on Modes and the + menu line are the same setting'
- 'the pills of Compare and Work plan are greyed out, and say why, while they do nothing for the next message'
- 'Compare models without a model says what to do at the top of its menu'
- todo: 'the menu of the greyed Compare pill says why once, and no longer once a model is picked'
- "Compare shows under the reply's buttons with its own Copy"
- 'the work plan button reads Work plan 3/5 and is named Show the work plan'
- 'on a phone the work plan is a fold that does not cover the chat'
- 'the pages logged no errors'

New test/unit/mask-phone.test.js (3 tests):
- 'a phone number is found however its groups are split, also right after a sign'
- 'dates, amounts, times and short numbers are not phone numbers'
- 'an account, VAT, company number or address of a server is not taken for a phone number'

## Files touched outside my package
None. In index.html only CSS under `/* ==== modes ==== */` changed.

## compare.js output
- GONE: in no screen any more (0)
- MOVED or also elsewhere (54): the same 54 as base-3 (the / list commands, and Settings rows moved by earlier waves).
- NEW (67): base-3's 57, plus 10 from the Modes page: a Work plan, a Compare models, a Save tokens, a Privacy mask, input:checkbox Work plan, input:checkbox Let me check the plan first, input:checkbox Compare models, select Compare with, first model, select Compare with, second model, input:checkbox Privacy mask.
- count settings: tab-modes 0 -> 34. 'button Show the work plan' is still listed in inventory.json.

## Checks
- eslint web/app: 0 errors, 5 warnings (the same 5 as base-3)
- arch: 10 pass, 0 fail
- unit: 236 pass, 0 fail
- api + runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo
- mask-plan-agents alone: 145 tests, 143 pass, 0 fail, 2 todo
- modes-page alone: 9 tests, 8 pass, 0 fail, 1 todo
- thread alone: 6/6 pass
- replies alone (unchanged): 23/23 pass
- menus alone: 30 tests, 26 pass, 4 fail (6, 15, 16, 21: need the Lines for the merge)
- whole browser set (--test-concurrency=2): 741 tests, 719 pass, 5 fail, 1 skipped, 16 todo. The failures are the 4 menus tests and the flaky one below.
- scratch copy with the Lines for the merge: menus 30/30 pass; the two send.js mask tests 2/2 pass

## Flaky
- test/ui/menus.test.js 'opening another chat paints the list, the conversation, the pills and the canvas again' failed in the whole set. The active chat read 'Test chat' instead of 'Tulips', because the model's name for the chat came after the test named it by hand. This is the known todo bug 'a name given by hand while the model was still thinking of one is kept'. The test passed when menus.test.js ran alone, before and after.

## Not finished
- The greyed Compare pill's menu says why twice, and still says it after a model is picked. This needs the access group's change to ui/plusmenu.js and ui/modes.js (2b review composer-menus 4); the todo test is in modes-page.test.js.
- The two send.js mask tests and the 4 menus tests wait for the Lines for the merge below.
- The plan panel's aria-label 'Work plan progress' is markup, which is outside this package, so it is unchanged.

## Lines for the merge
1. web/app/chat/send.js:146. Then drop the todo of 'the step about the mask speaks of PDFs only when there is one' in test/ui/mask-plan-agents.test.js.
   - old: `const hadFiles = sendChat.messages.some(m => (m.content || []).some(b => b.type === 'document' || b.type === 'image'));`
   - new: `const hadFiles = sendChat.messages.some(m => (m.content || []).some(b => b.type === 'document'));`
2. web/app/chat/send.js:185. Then drop the todo of 'the notes of the environment of the Computer are masked like everything else'.
   - old: `sys = [sys, sandboxHint(chat)].filter(Boolean).join('\n\n');`
   - new: `sys = [sys, maskOn(chat, prov) ? maskText(chat, sandboxHint(chat)) : sandboxHint(chat)].filter(Boolean).join('\n\n');`
3. test/ui/menus.test.js:187, for 'Settings: the pages in their groups and what stands on each'. The Modes entry becomes:
   `['AI › {agents} Modes', 'Modes: Ways of answering. These are the same switches as in the + menu. What you turn on stays on for every chat.', '## Work plan: #setPlan', '## Multi-agent: #setCouncil', '## Compare models: #setCompare', '## Save tokens: #setSaveTokens', '## Privacy mask: #setMask', foot],`
4. test/ui/menus.test.js:404, in PILLS_ALL_ON, for 'a chat in a project with everything switched on: the + menu and the pills' and 'with a model that cannot use tools, the + menu has a note and three pills are greyed out'.
   - old: `'Compare — Other models answer too, side by side',`
   - new: `'(off) Compare — Pick one or two models to compare with',`
5. test/ui/menus.test.js:509, for 'a pill opens the menu of its + menu line, and its cross turns it off'.
   - old: `/✓$/`
   - new: `/\(on\)$/`
6. test/ui/modes-page.test.js: drop the todo of 'the menu of the greyed Compare pill says why once, and no longer once a model is picked' once the access group's ui/plusmenu.js and ui/modes.js change is merged.

## Check

Verdict: fix

### Issues

- **must** web/app/features/mask.js:25 (isPhone) and :35-36 (the PHONE rule and its keep)
  The new rule keeps a number only when it starts with +, 0 or (0, or has the US 3-3-4 shape. base-3 masked every grouped number of 8 or more digits, so numbers the mask used to hide now reach cloud models as typed while Privacy mask is on. I compared base-3's MASK_RE with the branch's valuesIn value by value in Node (verify/probes/phone-compare.js). base-3 turned all of these into ⟦PHONE-n⟧ and the branch leaves them in clear: card numbers '4111 1111 1111 1111', '4111-1111-1111-1111', '4111111111111111' and Amex '3782 822463 10005'; US SSN '123-45-6789'; Belgian national register number '85.07.30-033.28' and '85073003328'; old Belgian account number '123-4567890-12'; Dutch BSN '123456782'; and phone numbers with a country code but no + ('32 475 12 34 56', '1-800-555-1234') or without the leading 0 ('475 12 34 56'). What the person sees: Settings and the + menu promise that cloud models get placeholders instead of 'phone and account numbers', yet a pasted card, national or account number goes to the service unmasked. The builder followed the cure in ux/backlog/PLAN.md:53 exactly. That cure was meant to stop masking dates, amounts and timestamps, not these numbers. The intended gains do hold: 2026-12-03, 03.12.2026, 12.500.000, 1733241600 and 3.14159265 now stay as they are, and 0475/12.34.56, tel:0475123456 and 089/12345678 are now masked.
  Fix: Keep the exclusions for dates, thousands groups and timestamps, and keep the +/0/3-3-4 test for PHONE. Before it, add a second rule with its own kind (for example NUMBER) for other long numbers: 9 or more digits, in one run or in separated groups. That covers card numbers of 13 to 19 digits, 3-2-4 SSNs, dd.dd.dd-ddd.dd national numbers and 3-7-2 account numbers. Leave a number alone when it is a date shape, a thousands group \d{1,3}([.,]\d{3})+, a decimal, or a bare 10-digit timestamp. Add the values above to test/unit/mask-phone.test.js as masked, next to the existing values that must stay as they are. While in this rule: '00 32 475 12 34 56' still leaves the final '56' outside the placeholder, as in base-3, because the rule takes at most three more groups.
- **should** web/app/features/plan.js:117 (gone, in askStep)
  A step reply that was stopped, or that failed, after some text had come is treated as having come to nothing. On Continue, askStep pops it and asks the step again, so the text is lost and no earlier version is kept. base-3 left that reply in the chat. The comment above askStep even says a reply 'with text of its own … stays as an earlier version, as Retry keeps it'. Probe (verify/probes/probe-stop.js): a plan of two steps, step 1 streams slowly, Stop after about ten words. The chat holds the stopped reply (stopped: true, 'Alpha beta gamma delta…') and the panel says 'Step 1 was stopped. Continue asks for it again.' After Continue, step 1's reply is 'Result of step 1.' with 0 versions, and the stopped text is nowhere in the chat. What the person sees: a long step, such as a chapter stopped at 80%, is thrown away and written again, with no version switch to get it back.
  Fix: Decide 'gone' by text alone: gone = open && (!r || (!r.versions && !answerOf(r).trim())). A stopped or failed reply that has text then goes through retry(c) and stays as an earlier version, the same way a cut-off reply does. Add a test next to 'stopping the reply of a step pauses the plan…' that stops after some text has come, presses Continue, and checks that the text is kept as a version.
- **should** index.html:1039 (.cmp-actions .btn{height:30px;…}, under the modes marker)
  The fixed 30px height overrides the app's touch sizes: on a touch screen, index.html:48 sets --h-s to 40px and --h-m to 44px. I measured on a phone (390x844, isMobile, hasTouch, light and dark): 'Use this answer' and 'Copy' on a compare card are 30px tall, while a .btn on the same page is 44px and a .btn-small is 40px. In base-3, 'Use this answer' was a plain .btn and 44px tall on touch. What the person sees: on a phone the two buttons under a compared answer are small targets, easy to miss or to press the wrong one.
  Fix: Use height:var(--h-s), which gives 30px with a mouse and 40px on touch. Or give both buttons the btn-small class and drop the height from this rule.
- **nit** web/app/features/compare.js:30-32 (idleWhy)
  When a model is picked but cannot answer (its service has no key or is locked, or it cannot read a picture or file in the chat), the reason shown is 'Pick one or two models to compare with', although a model is picked. Probe (verify/probes/probe-idle.js): Compare on, gpt-6-sol picked, no OpenAI key. The pill is greyed with that title. Settings › Modes shows the same line under 'Compare with', while its select reads 'gpt-6-sol · not available now'. The + menu intro says the same.
  Fix: Add a third reason for when models are picked but none can be used, for example 'The models you picked cannot answer now', saying why: no key, or they cannot read what is attached. Keep 'Pick one or two models…' for when nothing is picked.
- **nit** web/app/features/plan.js:236 (wirePlanButton)
  The aria-label 'Show the work plan' replaces the visible 'Work plan 3/5' text, so a screen reader never hears the progress that sighted people see on the button. The accessible name also does not contain the visible label (WCAG 2.5.3). The name itself is what the spec asks for and what the inventory lists.
  Fix: Keep the name, and in paintPlan give the count span an id and point aria-describedby at it, so the progress is read as the button's description.
- **nit** test/ui/modes-page.test.js:89-117
  The controls that exist only in Settings › Modes are read as rows but never used by any test: Choose (#saveAllowed) and its menu, the reading-model select (#saveRouter), Edit (#maskWords) and the Connect buttons (#saveConnect, #maskConnect). My probes found Choose working (including after the sync echo, with the keyboard, and Esc back to the button), plus Undo of the Save tokens switches and Edit and Undo of the words. No test keeps them working.
  Fix: Add one test that: switches a model in Choose (the menu stays open in the dialog and the foot says 'Saved: Models the router may choose from'); changes #saveRouter; saves words with Edit and checks the word count in the row's description; and opens Connect.

### Checker checks

Worktree gui-modes at 63a8a66, on top of base-3 6a2a965; all diffs were against base-3. Nothing was edited in the worktree, and git status was empty after every run. Probes, outputs and screenshots are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/modes/verify/.

1 Spec. Checked texts, ids and behaviour against ux/build/modes/plan-modes.txt and the saveRule in ux/plan.json:
- Settings › Modes parts setPlan, setCompare, setSaveTokens and setMask.
- + menu switch lines use on:.
- Compare sits after the reply's buttons with its own Copy, under 'Same question, other model(s)'.
- #planBtn reads 'Work plan d/n' and is named 'Show the work plan'; the panel is titled 'Work plan'; on a phone it is a fold.
All match. The phone rule follows ux/backlog/PLAN.md:53 to the letter, and the must comes from that cure.

2 Nothing lost. inventory.js and compare.js against ux/inventory-before.json with ux/build/modes/renames.json: GONE 0, MOVED 54, NEW 67 (tab-modes 0 to 34). 'button Show the work plan' is still listed; no errors. Controls the inventory cannot see were tried with Playwright probes in verify/probes, all with no console errors:
- the Save tokens Choose menu in Settings: stays in the dialog through the sync echo, works with Enter and the arrow keys, Esc returns to #saveAllowed;
- Undo of Save tokens and Extreme saving;
- Edit and Undo of Words to always hide;
- the phone fold by touch and keyboard (focus stays on it), Hide and Show of the plan;
- the compare card buttons, Stop then Continue on a plan step, and the Compare idle reason.

3 Correctness.
- Phone 390x844 with touch, light and dark: a long title stays on the first row with an ellipsis; the fold is a 40px row under it; unfolded it pushes the chat down (topbar 323px, chat starts at 323) instead of covering it; the plan button fits.
- Desktop 1280x860 light and dark: Settings in my probe, plus the builder's screenshots of compare and the paused plan; they look fine.
- Old data reads fine: compare cards without an id, and saved 'running' steps.
- No logging was added; innerHTML is used only with fixed markup and numbers; only pretend keys appear (sk-test-openai, sk-plan-agents).

4 Rules.
- The changed files are the package's own (main.js, plan.js, compare.js, save-tokens.js, mask.js, ui/message.js, mask-plan-agents/thread/modes-page tests), plus test/unit/mask-phone.test.js, which the backlog cure names.
- index.html changes only under the modes marker.
- No new modules, so no preload lines are needed. arch is green, so KNOWN_UPWARD did not grow.
- No test was deleted: comparing test names between base-3 and the branch shows only additions, and todos became tests.

5 Runs (from the worktree).
- eslint: 0 errors, 5 warnings, the same 5 as base.
- arch: 10/10. unit: 236/236.
- api + runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo.
- modes-page + thread: 15 tests, 14 pass, 1 todo.
- mask-plan-agents + replies: 168 tests, 166 pass, 2 todo (the send.js Lines for the merge).

Whole browser set, once, with --test-concurrency=2: 741 tests, 719 pass, 5 fail, 1 skipped, 16 todo (429 s).
- Four fails are in menus.test.js: :149, :408 and :418 (both through the shared list at :404), and :492. Their diffs are exactly the builder's Lines for the merge: the Modes entries, '(off) Compare — Pick one or two models to compare with', and '(on)' instead of ✓.
- The fifth is flaky: vault-safety.test.js:475 'Lock now while a pull opens the vault of settings another device changed loses no key…' failed its hint check, then passed when the file ran alone (19/19). It is not in this package's code.
- The builder's flaky test 'opening another chat paints the list…' passed this time.

## Fix round

Commits: 6d3c23c85b3824523788dabdf26baf0178add2b6

### Fixed

- must, web/app/features/mask.js (the phone rule): numbers that base-3 masked are masked again. The PHONE rule is now one LONG pattern, and numberKind() decides what each match is. A number of 8 or more digits that starts with +, 0 or (0, or has the US shape (now also with a leading 1: 1-800-555-1234), is ⟦PHONE-n⟧. Any other number of 9 or more digits is the new kind ⟦NUMBER-n⟧: cards, SSN, Belgian national and old account numbers, BSN, and phone numbers written without + or 0. Dates, thousands groups, decimals and 10- or 13-digit timestamps stay readable. The pattern now takes up to five more groups, so '00 32 475 12 34 56' is hidden whole. Proving tests in test/unit/mask-phone.test.js: the new 'a card, account or national number, or a phone number without + or 0, is hidden too' covers every value the checker listed; 'a phone number is found however its groups are split…' gained 1-800-555-1234, +1 (800) 555-1234 and the whole 00 32 number; the renamed 'dates, amounts, decimals, times, lists and short numbers are not phone numbers' holds what must stay. With HEAD's mask.js, 4 of the 5 tests fail; with the fix, 5 of 5 pass.
- extra, same file: the EMAIL rule was quadratic on a long token. This was already so in base-3: a 40k-character token took about 1 s and a 200k one about 27 s, and every message runs through these rules while the mask is on. The rule now starts only at the start of a word, (?<![\w.+-]), and its matches are unchanged. Proving test: 'a long token or a long row of numbers is read in a moment'. It took 27119 ms on the old code and about 70 ms for all five inputs now.
- should, web/app/features/plan.js:117 (askStep): gone = open && (!r || (!r.versions && !answerOf(r).trim())). A step reply that was stopped or failed after some text came now goes through retry() and stays as the earlier version. Proving test in test/ui/mask-plan-agents.test.js: the new 'a step stopped after some of its text came keeps that text as an earlier version when Continue asks for it again'. It stops step 2 halfway, presses Continue, and checks that reply.versions holds the stopped text (stopped: true) and then 'Result of step 2.', and that no request holds two questions in a row. It fails with the old line and passes with the fix.
- should, index.html (modes marker): .cmp-actions .btn uses height:var(--h-s). That is 30px with a mouse and 40px on touch. Proving tests in test/ui/modes-page.test.js: the new 'on a phone the buttons under the answer of another model are as tall as a finger needs' expects [40, 40], and the old CSS gives [30, 30]. "Compare shows under the reply's buttons with its own Copy" now checks [30, 30] with a mouse.
- nit, web/app/features/compare.js (idleWhy): a third reason. When a model is picked but none can answer, the text is 'The model(s) you picked cannot answer now:', followed by why: '<service> is/are not set up in Settings', 'an AI service was removed from Settings', or '<service> cannot read the pictures or PDFs in this chat'. 'Pick one or two models to compare with' stays for when nothing is picked, or only the chat model itself. The pill title, the menu intro and #cmpIdle in Settings all show this text. Proving tests in modes-page.test.js: the extended 'the pills of Compare and Work plan are greyed out, and say why…' checks the pill, Settings, the menu and the two-service sentence. The new 'the Compare pill says so when the model picked cannot read the picture in the chat' uses DeepSeek with a PNG. Both fail on the old code.
- nit, web/app/features/plan.js (paintPlan, wirePlanButton): the count span is <span id="planBtnCount">, and #planBtn keeps aria-label 'Show the work plan' and gets aria-describedby="planBtnCount". Proving test: 'the work plan button reads Work plan 3/5 and is named Show the work plan' now also checks that the description reads 'Work plan 3/5'. On the old code it reads ''.
- nit, test/ui/modes-page.test.js: the new test 'the controls that are only in Settings: Choose, the local model that reads first, Edit and Connect'. Choose: a model is switched off, the foot says 'Saved: Models the router may choose from', the menu stays open in #settings with the focus on that line, the row and S.allowed follow, Esc goes back to #saveAllowed, and Undo puts it back. #saveRouter: a second local model is served through page.route, the select is changed, the foot says so, and the + menu › Save tokens shows the new pick. Edit (#maskWords): the words are saved, the foot says so, the row reads '3 words', and the + menu line lists them. Connect: #saveConnect, and #maskConnect (disabled until the mask is on), both lead to #fLocal. No code needed changing for this test; it passes on the old code as well.

### Rejected

- none

### Checks

```

eslint web/app: 0 errors, 5 warnings (the same 5 as base). arch: 10/10 pass. unit: 238/238 pass (236 plus 2 new). api + runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo. Whole browser set, run once with --test-concurrency=2: 745 tests, 724 pass, 4 fail, 1 skipped, 16 todo (452 s). The 4 fails are menus.test.js:149, :408, :418 and :492; their diffs are exactly the build's Lines for the merge 3, 4 and 5. After that run I only wrapped long lines (the phone regex is split into NUM and LONG; the pattern is the same). I then re-ran lint, arch and unit (all green as above) and the browser files that use the changed code: modes-page, mask-plan-agents, mask-leaks, requests and thread: 239 tests, 236 pass, 0 fail, 3 todo. inventory.js plus compare.js with renames.json: GONE 0, MOVED 54, NEW 67, the same lists as the build; inventory errors []. Flaky: none in this run.

```

### Fixer report

## Fix round

All six issues are fixed and nothing was rejected. The fixes are one new commit on `gui-modes`: `6d3c23c` ("Modes fix round: long numbers stay hidden, a stopped step keeps its text, Compare buttons fit a finger"), on top of `63a8a66`. All diffs are against base-3 (`6a2a965`).

### Fixed, issue by issue

1. **must: the mask lets long numbers through** (`web/app/features/mask.js`)
   - **Confirmed** by reading the rule and by the checker's `verify/probes/phone-compare.js`.
   - **What changed:**
     - The PHONE line is now one pattern, `LONG` (built from `NUM`), and `numberKind()` decides what each match is.
     - A match is ⟦PHONE-n⟧ when it has 8 or more digits and starts with +, 0 or (0, or has the US shape. The US shape now also allows a leading 1, so 1-800-555-1234 is a phone number.
     - Any other match of 9 or more digits is the new kind ⟦NUMBER-n⟧: cards, SSN, Belgian national numbers, old account numbers, BSN, and phone numbers without + or 0.
     - These stay as they are: dates (passed over whole), thousands groups `^\d{1,3}(\.\d{3})+$`, decimals, and timestamps of 10 or 13 digits.
     - The pattern takes up to five more groups, so `00 32 475 12 34 56` is hidden whole.
   - **Proving tests** in `test/unit/mask-phone.test.js`:
     - new: 'a card, account or national number, or a phone number without + or 0, is hidden too' covers every value the checker listed;
     - extended: 'a phone number is found however its groups are split, also right after a sign';
     - renamed: 'dates, amounts, decimals, times, lists and short numbers are not phone numbers'.
   - With HEAD's `mask.js`, 4 of the 5 tests fail; with the fix, 5 of 5 pass. The checker's probe now shows every value that base-3 masked as masked.
   - **Extra fix in the same file (a slowness that was already in base-3):** the EMAIL rule was quadratic on long tokens. A 40k-character token took about 1 s, a 200k one about 27 s. It now starts only at the start of a word, `(?<![\w.+-])`, and finds the same addresses. The new test 'a long token or a long row of numbers is read in a moment' took 27119 ms on the old code and about 70 ms in total now.

2. **should: a stopped step loses its text** (`web/app/features/plan.js:117`)
   - **Confirmed** with the checker's `probe-stop.js`.
   - **Fix:** `gone = open && (!r || (!r.versions && !answerOf(r).trim()))`. The comment above `askStep` says the same.
   - **Proving test:** the new 'a step stopped after some of its text came keeps that text as an earlier version when Continue asks for it again', in `test/ui/mask-plan-agents.test.js`. It fails with the old line and passes with the fix.

3. **should: compare buttons too small on touch** (`index.html`, modes marker)
   - **Fix:** `.cmp-actions .btn{height:var(--h-s);…}`, which is 30px with a mouse and 40px on touch.
   - **Proving tests:**
     - new: 'on a phone the buttons under the answer of another model are as tall as a finger needs' expects `[40, 40]`; the old CSS gives `[30, 30]`;
     - extended: "Compare shows under the reply's buttons with its own Copy" checks `[30, 30]` with a mouse.

4. **nit: the wrong reason when a picked model cannot answer** (`web/app/features/compare.js`, `idleWhy`)
   - **Fix:** a third reason, 'The model(s) you picked cannot answer now: …'. It names why:
     - the service is not set up in Settings (the local model is called 'your local model');
     - an AI service was removed;
     - the model cannot read the pictures or PDFs in the chat.
   - 'Pick one or two models to compare with' stays for when nothing is picked. The pill, the menu intro and `#cmpIdle` in Settings all show the same text.
   - **Proving tests:** the extended 'the pills of Compare and Work plan are greyed out, and say why…' and the new 'the Compare pill says so when the model picked cannot read the picture in the chat'. Both fail on the old code.

5. **nit: the plan button hides its count from a screen reader** (`web/app/features/plan.js`)
   - **Fix:** the count is `<span id="planBtnCount">`, and `#planBtn` keeps its name 'Show the work plan' and gets `aria-describedby="planBtnCount"`.
   - **Proving test:** 'the work plan button reads Work plan 3/5 and is named Show the work plan' now checks that the description is 'Work plan 3/5'. On the old code it is empty.

6. **nit: the Settings-only controls had no test** (`test/ui/modes-page.test.js`)
   - **New test:** 'the controls that are only in Settings: Choose, the local model that reads first, Edit and Connect'.
     - Choose: the menu stays open in `#settings`, the focus stays on the line, the foot says 'Saved: Models the router may choose from', Esc goes back to `#saveAllowed`, and Undo works.
     - `#saveRouter`: changed, and the + menu shows the new pick.
     - Edit words: the row reads '3 words' and the + menu line lists them.
     - Connect: `#saveConnect`, and `#maskConnect` once the mask is on, lead to `#fLocal`.
   - No code had to change for this one; the test passes on the old code too.

### Rejected

None.

### Deviations

- **NUMBER is not a separate line before PHONE.** It comes from the same `LONG` match through `numberKind()`. That way a number is found once, and a date is passed over whole in the same way for both kinds.
- **Two guards were added to the pattern:**
  - a number per line is a list, so the gaps between groups do not include a line break;
  - a match cannot start inside another number, such as an ISBN part or the digits after `0,`.
- **Timestamps:** 13-digit millisecond times are left alone, like the 10-digit ones.
- **Amounts:** comma thousands such as `12,500,000` stay, because a comma is not a group separator. An amount written with spaces that has 9 or more digits (`125 000 000`) is hidden as NUMBER, as base-3 hid it as PHONE.
- **Second local model:** the Settings-only test serves a list of two local models through `page.route`, because the pretend local server lists only one. Without that, `#saveRouter` cannot be changed.

### Tests changed

`test/unit/mask-phone.test.js`:
- header comment updated;
- 'a phone number is found however its groups are split, also right after a sign': 2 checks added (issue 1);
- 'a card, account or national number, or a phone number without + or 0, is hidden too': new (issue 1);
- 'dates, amounts, times and short numbers are not phone numbers' is renamed 'dates, amounts, decimals, times, lists and short numbers are not phone numbers' and has more values that must stay, so that NUMBER does not take them;
- 'an account, VAT, company number or address of a server is not taken for a phone number': 1 check added for the e-mail start guard;
- 'a long token or a long row of numbers is read in a moment': new (the EMAIL slowness).

`test/ui/mask-plan-agents.test.js`:
- 'a step stopped after some of its text came keeps that text as an earlier version when Continue asks for it again': new (issue 2).

`test/ui/modes-page.test.js`:
- 'the controls that are only in Settings: Choose, the local model that reads first, Edit and Connect': new (issue 6);
- 'the pills of Compare and Work plan are greyed out, and say why, while they do nothing for the next message': checks added (issue 4);
- 'the Compare pill says so when the model picked cannot read the picture in the chat': new (issue 4);
- "Compare shows under the reply's buttons with its own Copy": 1 check added for the 30px height (issue 3);
- 'the work plan button reads Work plan 3/5 and is named Show the work plan': 1 check added for the description (issue 5);
- 'on a phone the work plan is a fold that does not cover the chat': opening the phone page moved into a helper, `onPhone()`, with the same steps, so the next test can share the page;
- 'on a phone the buttons under the answer of another model are as tall as a finger needs': new (issue 3);
- helpers `heights()` and `description()` added.

### Files touched outside the package

None. `index.html` changed only under `/* ==== modes ==== */`, and `test/unit/mask-phone.test.js` was created by this package in the build.

### compare.js output

GONE 0, MOVED 54, NEW 67. Both lists are the same as in the build. 'button Show the work plan' is still listed, and the inventory has no errors.

### Checks

- eslint web/app: 0 errors, 5 warnings (the same 5 as base).
- arch: 10/10 pass.
- unit: 238/238 pass (236 before, plus 2 new).
- api + runner: 504 tests, 499 pass, 0 fail, 3 skipped, 2 todo.
- Whole browser set, once, with `--test-concurrency=2`: 745 tests, 724 pass, 4 fail, 1 skipped, 16 todo (452 s).
  - The 4 failures are `menus.test.js:149`, `:408`, `:418` and `:492`.
  - Their diffs are exactly the build's Lines for the merge 3, 4 and 5: the Modes entries, '(off) Compare — Pick one or two models to compare with', and '(on)' instead of ✓.
- After that run I only wrapped long lines; no behaviour changed. I then re-ran lint, arch, unit and the browser files that use the changed code (modes-page, mask-plan-agents, mask-leaks, requests, thread): 239 tests, 236 pass, 0 fail, 3 todo (the known todos).
- Proof that the new tests catch the old bugs: with HEAD's `index.html`, `plan.js` and `compare.js` put back, 4 modes-page tests failed. These were the pills test, the picture test, the plan button test and the phone button test. The fixes were put back afterwards.

### Flaky

None in this run. Two tests that were flaky before both passed: `vault-safety.test.js:475` and the menus test 'opening another chat paints the list…'.

### Not finished

- The build's Lines for the merge 1 to 6 still stand unchanged. Line 4 is still right, because 'Pick one or two models to compare with' is still the text when nothing is picked.
- **Seen, not fixed** (already so in base-3, and outside the six issues):
  - The ORG rule of `mask.js` is quadratic on a long run of capitals joined by dashes with no spaces: 'A-' repeated 20000 times takes 0.8 s, and it grows with the square. The obvious cure, starting a name only at the start of a word, would stop finding company names inside quotes or after a dash. That needs its own decision.
  - The IP rule takes `1.250.000.000` for an address. The amount is masked either way.

Scratch outputs are in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/modes/`: `fixround-browser.tap`, `fixround-rerun.tap`, `fixround-compare.txt`, `fixround-inventory-run.txt`, `inventory.json`, and `scratch/`.
