# multi-agent

## Build

Committed: true; commits: a29fc50f8646775d883c0e729df03fda9058a667 Multi-agent shows who is answering, on which model and where, and agents can use the local model

### Summary

Package multi-agent is built and committed on gui-multi-agent as a29fc50, on top of 92c24bb. Every check passes. The whole browser set ran twice, the second time after the last change: 488 tests, 464 pass, 0 fail, 1 skipped, 23 todo. replies.test.js (23) and requests.test.js (54) pass and were not changed. The compare finds nothing GONE (MOVED 25, NEW 33). There are 48 package screenshots plus the standard set. No lines are needed in the files of models-keys or computer. One known-flaky test, '/ list' in menus.test.js, also fails on the base; it passed in both full runs here.

### Checks

```

eslint web/app: 0 errors, 5 warnings (all in files outside this package: chat/versions.js, core/providers.js, features/visuals.js, features/voice.js)
arch.test.js: 10 pass, 0 fail
unit (test/unit/*.test.js): 183 tests, 183 pass, 0 fail
api + runner (api/test, api/test/unit, runner spec + egress): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo
browser (test/ui/*.test.js, whole set, 2nd run after the last change): 488 tests, 464 pass, 0 fail, 1 skipped, 23 todo (base 92c24bb: 481 tests, 454 pass, 1 skipped, 26 todo)
test/ui/agents-live.test.js (new): 6 pass, 0 fail
test/ui/mask-plan-agents.test.js: 75 pass, 0 fail, 7 todo (todos unrelated: mask/plan/compare)
test/ui/replies.test.js (unchanged): 23 pass, 0 fail
test/ui/requests.test.js (unchanged): 54 pass, 0 fail
test/unit/step-lines.test.js: all pass (part of the 183 unit tests)
inventory.js + compare.js (with the renames already in the base, ux/build/foundation/renames.json): GONE 0, MOVED 25, NEW 33

```

### Deviations

- The Mix line and the service lines keep the base texts that the plan's tests pin: 'Agents take turns on Anthropic, OpenAI, DeepSeek' and 'Takes part, with gpt-6-luna'. The finding instead proposed 'Each agent on the next service: …', a per-service 'Analyst, with …' and 'Chosen; add an agent to use it'. With fewer agents than services, the Mix line still names every chosen service.
- Services are named from core/providers.js (Anthropic, OpenAI, …), as the plan's spec says, also in Compare. The finding's examples used Claude and ChatGPT.
- Summaries say '1 agent' (singular). The unit tests expected '1 agents'.
- council.js passes confirmDialog(…, { danger: true }) for 'Remove agent'. The button turns red only once confirmDialog supports that 4th argument (automation-destructive-actions, another package); until then the argument is ignored.
- Service lines in + › Multi-agent show only while Mix is on, as in the base. Without a local model, 'Connect a local model' shows always.
- Choosing a number of rounds in the pick-one list goes back to the Multi-agent menu.
- When the chat model runs locally under the mask and an agent is on a service, an extra 'Masking private values · your local model looks for names' step shows.
- When two services are ready but only one is switched on, the Mix sub says 'Needs two services: switch on another one below'.
- The 'Final answer' row comes from an 'agent-final' step that council.js writes, not from chat/send.js, because send.js is not in the package. When finished, the row shows no state words.
- In the agent menu, the sub of 'Same as the chat model' names the model and place the agent really gets. With Mix on and a turn on another service it reads 'With Mix AI services on: <model> · <place>'.
- The agent colour dot in menus is an svg, like other menu icons, because menu code and tests treat a line's first span as its label.
- The line above the steps of a discussion wraps on narrow screens instead of being cut off. On a phone, the model line of the 'Final answer' row also goes under its name.
- The live clock in the line above the steps now has its own span. Only its figures stay fixed-width, so the commas in 'Analyst, Critic and Pragmatist' are no longer wide. This applies to every live head, but only the look changes; the clock test passes.
- CSS for the columns and selects of Settings › Modes › Multi-agent is scoped to #setCouncil.

### Tests changed

- test/ui/mask-plan-agents.test.js: 'in a discussion every agent answers in every round, and the final answer is written with all of it at hand' (rows 'Name | model · place', states, round headings, dots, final row)
- test/ui/mask-plan-agents.test.js: 'while the agents discuss the screen shows who is at work, and stopping ends the discussion without a final answer' (new head text, 3 live rows, stopped head and states)
- test/ui/mask-plan-agents.test.js: 'an agent that fails is passed over' (row, 'Could not answer', reason in the opened row, head)
- test/ui/mask-plan-agents.test.js: 'when no agent answers, the reply is written without a discussion' (head 'The agents could not answer', states)
- test/ui/mask-plan-agents.test.js: 'the number of rounds is set in the menu' (pick-one list instead of cycling)
- test/ui/mask-plan-agents.test.js: 'an agent of your own is added, gets its own model, and takes part in the discussion' (subs 'model · Anthropic')
- test/ui/mask-plan-agents.test.js: 'an agent is removed in the menu' (answers 'Remove Critic?')
- test/ui/mask-plan-agents.test.js: 'the pill counts the agents that are left as soon as one is removed' (was todo, now passes)
- test/ui/mask-plan-agents.test.js: 'Mix AI services spreads the agents over the services you have a key for' (service names, switch line, final row)
- test/ui/mask-plan-agents.test.js: 'a service can be left out of the mix, or take part with a model you choose' (OpenAI instead of ChatGPT)
- test/ui/mask-plan-agents.test.js: 'a compared model that fails says what went wrong and cannot be chosen' ('gpt-6-sol · OpenAI')
- test/ui/mask-plan-agents.test.js: 'a question the router keeps on your computer is not sent to the cloud by the agents' (was todo, now passes; extended with Retry and an agent on its own model)
- test/ui/mask-plan-agents.test.js: 'under the mask a name that the local model would hide is not sent to the cloud by the agents' (was todo, now passes)
- test/ui/mask-plan-agents.test.js: NEW 'under the mask, with the chat model on your computer, an agent on a service gets the names the local model finds hidden'
- test/unit/step-lines.test.js: 'summary: agents are counted by who spoke, and the rounds are named from the second on' ('1 agent')
- test/unit/step-lines.test.js: 'summary: the model the router chose is named once it is chosen, and not when agents discussed' ('1 agent')
- test/unit/step-lines.test.js: NEW 'summary: a failed agent and a stop are counted'
- test/unit/step-lines.test.js: NEW 'liveLabel: the agents answering in a round are named, then the final answer'
- test/ui/agents-live.test.js: NEW file, 6 tests (see report)
- test/ui/menus.test.js: 'Settings: the pages in their groups and what stands on each' (outside file, one line)
- test/ui/settings-doors.test.js: 'the doors of Multi-agent, Save tokens, Canvas and the image card open their key or local-model field' (outside file, one line)

### Files outside the package

- test/ui/settings-doors.test.js (foundation's): in 'the doors of Multi-agent, Save tokens, Canvas and the image card open their key or local-model field', item('ChatGPT') became item('OpenAI'), because Mix service lines now use the names from core/providers.js
- test/ui/menus.test.js (plus-menu-pills'): in 'Settings: the pages in their groups and what stands on each', the Modes line now includes the new part '## Multi-agent: #setCouncil'

### Gone

- none

### Flaky

- test/ui/menus.test.js: 'the / list: the saved prompts first, then the commands in their order'. Fails on the base 92c24bb too (2 of 5 runs). Passed in both full runs of this branch.

### Unfinished

- none

### Builder report

# Package multi-agent: report

Branch `gui-multi-agent`, worktree `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/multi-agent`. One commit on top of `92c24bb`: **a29fc50** "Multi-agent shows who is answering, on which model and where, and agents can use the local model".

## What was built

**Live view of a discussion** (`ui/steps.js` draws it, `ui/step-lines.js` holds every word)
- Each agent step now records: `who`, `idx` (1–5, its colour), `round`, `rounds`, `model`, `place`, plus `failed` or a stop. Old fields (`label`, `reason`, `text`) are still written, so older app versions still draw the rows.
- Every unfinished agent of a round shows as live at the same time (the `parallel` kind flag).
- When there are 2 or more rounds, each round gets a heading, for example "Round 1 · 2 of 3 answered".
- Each agent row has a colour dot (tokens `--agent-1..5`, light and dark), its name, and "model · place". The place is a service, or "on your computer".
- The state stands at the right of each row:
  - live dot + "Answering…"
  - "Answered" (opens to what it said)
  - "Could not answer", in red; opened, it says "Anthropic's API had a problem. The other agents went on without it."
  - "Stopped"
- A last row "Final answer · model · place" shows "Writing…" while live. It comes from a new `agent-final` step.
- The line above the steps, while live:
  - "Round 1 of 2 · Analyst, Critic and Pragmatist are answering… 0:03"
  - "Round 1 of 2 · Critic is still answering…"
  - "5 agents are answering…"
  - "Writing the final answer with Claude Sonnet 5…"
  - A **Stop** link at the right (title "Stop this reply (Esc)") clicks `#send`. It does not fold the box, and it keeps the focus when the box is redrawn.
- When finished: "3 agents discussed in 2 rounds", or "…, 1 could not answer", or "Stopped in round 2: 0 of 3 agents answered", or "The agents could not answer".
- Old chats with agent steps of the old shape draw as before.

**+ › Multi-agent** (`features/council.js`)
- Lines, top to bottom:
  - "Multi-agent discussion" switch.
  - "Rounds of discussion", with the number at the right. It opens a pick-one list: 1 round / 2 rounds / 3 rounds, each with a sub.
  - Heading "Agents": each agent with its dot and a sub such as "Chat model: Claude Sonnet 5 · Anthropic", "Mixed: gpt-6-sol · OpenAI" or "local-test-model · on your computer, free". Then "Add an agent".
  - Heading "AI services": "Mix AI services" switch. While it is on, one line per service with its own menu, and a "Local model" line that takes part only after it is switched on. Without a local model: "Connect a local model", which opens its key field.
  - "Settings", which opens Modes › Multi-agent.
- The agent menu:
  - "Edit name and role".
  - "Same as the chat model", whose sub names the seat the agent really gets.
  - Models grouped per service, with the local model under "On your computer".
  - "Remove this agent", which asks first ("Remove Critic?" … "Remove agent") and repaints the pill.

**Settings › Modes › Multi-agent** (new part `#setCouncil`, built with `ui/controls.js`, saved through `saveSetting` with Undo)
- The same switches as the menu, with rounds as 1/2/3.
- The agents, each with a "Model for <agent>" select and an "Options for <agent>" menu; "Add agent".
- Mix AI services, with a switch and a model per service, and Connect / Add a key where needed.

**Privacy rules**
- When the router keeps a question on this computer (Save tokens), no agent sends it to a service. Agents with their own cloud model answer with the local model too, and their rows say "on your computer". Retry asks the router again.
- Under the mask, when the chat model runs locally and an agent is on a service: the local model first looks for names in the latest message (a "Masking private values" step). Those names are then hidden from that service as well.

## Acceptance
- **Suites:** all four pass (see checks). `replies.test.js` (23) and `requests.test.js` (54) pass and were not changed.
- **Inventory and compare:** GONE 0, MOVED 25, NEW 33, of which 19 are new controls on Settings › Modes.
  - The compare was run with `ux/build/multi-agent/renames.json`, an exact copy of `ux/build/foundation/renames.json`. Those renames are already in the base. Without that file, the same 8 renames show as GONE for the base merge-1b inventory too.
  - The user button compares as the same control (compare.js normalises the random address).
- **Screenshots:** done. Each one was looked at; paths are below.

## How the keeps are kept
- **Agents of a round answer at the same time, and rounds come in order.** `Promise.all` is unchanged. agents-live test 1 checks that round 2 does not leave before all of round 1 has answered.
- **The final-answer instruction** is unchanged and is asserted in mask-plan-agents.
- **Choosing a model per agent** works for the local model and added AIs, in the agent menu and in Settings.
- **Mix is paused while the mask is on.** `mixOn()` is unchanged, and the existing test passes.
- **The cost note** is unchanged.
- **Stop, Esc, "You stopped this reply." and Retry** are unchanged. The head's Stop does the same as the send button.
- **Every existing menu line** stays. The compare finds nothing GONE, and the menu tests pass.

## Tests
- **New `test/ui/agents-live.test.js`** (pretend services only), 6 tests:
  - agents of one round show as answering at the same time, then answered, under a round heading
  - a failed agent says why and the others go on
  - Stop in the head stops the discussion and marks the unfinished agents
  - a local model can be chosen for an agent, and with Mix it joins only when switched on
  - an old chat with agent steps of the old shape still shows them
  - Settings › Modes › Multi-agent: the same switches, the agents with their models, and the services of the mix
- **`mask-plan-agents.test.js`:** 13 tests changed and 1 is new. Three former todos now pass:
  - the pill count after removing an agent
  - the router keeping a question local
  - names the local model would hide under the mask

  The full list with reasons is in `testsChanged`.
- **`step-lines.test.js`:** "1 agent" is now singular, and there are 2 new tests.
- **Outside files, one line each:**
  - `test/ui/settings-doors.test.js`: the service line is now called "OpenAI", not "ChatGPT".
  - `test/ui/menus.test.js`: the Modes page now lists `## Multi-agent: #setCouncil`.
- **`index.html`:** CSS only, lines 787–817, under `/* ==== multi-agent ==== */`.
- **Unchanged:** `main.js`, `chat/send.js` and stored messages.

## Lines for the merge
None needed. Nothing in this package requires a change in a file of models-keys or computer. Points to watch at the merge:
- **Service names:** council.js reads them from `core/providers.js`. If models-keys renames a service there, the pinned texts "Anthropic"/"OpenAI" in `mask-plan-agents.test.js`, `agents-live.test.js` and `settings-doors.test.js` must follow.
- **Local model field:** agents-live test 4 relies on `openKeyFor('local')` focusing `#fLocal`. If models-keys moves that field, the selector follows.
- **Modes page:** the Modes line in `menus.test.js` ("Settings: the pages in their groups…") must list the parts of every package that adds one to Modes.

## Observations
- **Red confirm button:** "Remove agent" passes `{ danger: true }` to `confirmDialog`. The button is red only once that argument is supported (automation-destructive-actions).
- **Older app versions:** an older version (for example a device still on a cached app) would draw the new `agent-final` step as a tool step, "Used undefined". This is display only; the data is fine.
- **Phone menus:** the composer's pill row and footer line draw over the bottom of tall menus on a phone. The same happens in menu-open's own screenshots.
- **Flaky test:** see `flaky`.

## Files
- **Package screenshots** (48 PNG): `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/shots-agents/`
  - Names: `{desk,phone}-{dark,light}-NN-*.png` at 1280x860 and 390x844.
  - 01 live round 1 (with a failed agent), 02 live round 2, 03 writing the final answer, 04 finished, 05 finished and opened, 06 live with Stop, 07 stopped, 08 + › Multi-agent, 09 agent menu, 10 + › Multi-agent without Mix, 11 Settings › Modes, 12 Settings with the services of the mix.
  - The script that makes them: `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/work/agents-shots.js`. Its console shows HTTP 500 errors; those come from the pretend agent made to fail on purpose.
- **Standard set:** `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/shots/`, with the base set in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/shots-base/`. They differ only on Settings › Modes, apart from the random address and anti-aliasing.
- **Compare and inventory:**
  - `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/compare.txt`
  - `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/inventory.json`
- **Browser run logs:**
  - `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/browser-all.log`
  - `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/browser-all-2.log`

## Check

Verdict: fix

### Issues

- **must** web/app/ui/steps.js:91 and :97-103 (headEl/stopEl), with web/app/chat/send.js:78-92 (paint replaces node._steps on every queue/requestAnimationFrame)
  The new Stop link in the line above a discussion is a new button every time the steps box is repainted. The box is repainted on every streamed token of the final answer, and the agent-final step keeps the Stop link on screen for the whole final answer. When a person clicks, mousedown lands on one button and mouseup on its replacement, so no click event fires. Space fails the same way because keyup goes to the new button. How it shows: while the final answer is being written, the user clicks Stop (or presses Space on it) and nothing happens. The reply keeps streaming. My probe /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/verify/probe-stop.test.js (with probe-stop-hold.test.js) got zero click events in 5 of 5 runs, with 80, 130 and 200 ms between press and release, and with Space held for 200 ms. The mock streams one word every 120 ms, and a real service repaints far more often. Clicking #send slowly, Enter on the link, and Esc still stop the reply. The package's test (agents-live.test.js) misses this because Playwright's click has 0 ms between mousedown and mouseup. The Stop link is new in this package (it is not in 92c24bb), so the change adds the bug.
  Fix: Do not let a repaint swap the control out from under the pointer. Either (a) keep one Stop node per reply in uiOf(msg)/ui.stop and move that same node into each new head instead of making a new one in stopEl, and act on pointerdown (primary button) plus keydown Enter/Space so that a lost active state cannot drop the press; or (b) leave the steps box alone in paint while msg.steps has not changed (for example with a version counter), so that streamed tokens repaint only the answer text. Add a browser test that runs during a slow stream: page.mouse.down() on .step-stop, wait about 150 ms, page.mouse.up(). Then assert that the reply stopped. Add the same test with Space held for about 150 ms.
- **should** web/app/features/council.js:99-101 (hideNames scans only `chat.messages.filter(m => m.role === 'user').pop()`)
  Setup: the privacy mask is on, the chat model runs on this computer, and an agent runs on a cloud service. hideNames sends only the latest user message to detectNames. But askOnce sends the whole history of sendChat to the cloud agent, masked only with the words found so far. A name typed in an earlier turn of the same chat reaches the cloud service unmasked if that turn ran locally, because nothing was scanned while nothing left the computer. How it shows: the user asks the local model about a named person, then turns on Multi-agent and asks a follow-up. The cloud Critic's request contains the name verbatim, while the steps say 'Masked N private values'. My probe P3 in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/verify/probe-privacy.test.js reproduced this. The spec names only the latest message, and send.js has the same gap when a chat switches from a local to a cloud model, so I rate this should, not must.
  Fix: Before the first cloud request of a discussion, scan every user message of sendChat that has not been scanned yet: run detectNames on each and mark it as scanned (for example m.maskScanned = true), or scan their joined plain text within the same 45 s limit. Then run maskText over them. Add a browser test with a name in an earlier turn and a cloud agent in the next turn, and assert that the name is absent from every agent request.
- **should** web/app/ui/steps.js:99 (Stop click handler)
  After Stop is chosen with the keyboard (Tab to the link, Enter), the reply stops. The steps box is then redrawn without a Stop link, and focus falls to <body>. The refocus at :100-101 only covers repaints while the reply is still live. How it shows: a keyboard user loses their place, and the next Tab starts from the top of the page instead of near the reply or the message box (probe K1 in probe-keys.test.js).
  Fix: After send.click() in the handler, put focus somewhere sensible once the repaint is done, for example `requestAnimationFrame(() => { if (document.activeElement === document.body) $('input').focus(); })`. Alternatively, focus the reply's Retry/Continue button. Assert document.activeElement in agents-live.test.js.
- **should** web/app/features/council.js:161 (AGENTS.set → refreshPart) with :179-183 (removeAgent in Settings)
  In Settings › Modes › Multi-agent, removing an agent with the keyboard (row menu, Remove agent, confirm) refills #setCouncil through refreshPart. The focused element is thrown away and focus falls to <body>. Adding an agent and Undo go through the same refill. How it shows: after Remove the keyboard user is at the top of the page and has to Tab back through the whole dialog (probe K3 in probe-keys.test.js).
  Fix: After the refill, focus the row menu button of the next agent (or the previous one), or '+ Add agent' when no agents are left. Keep the target before calling refreshPart and look it up again afterwards by its id. Add an assertion on document.activeElement to the Settings test.
- **nit** web/app/features/council.js:160-166 (AGENTS as one saveSetting with Undo)
  Adding, editing and removing an agent in Settings now offers Undo for 10 s, and consecutive changes merge into one Undo. The plan's save rule says 'there is no Undo for keys, lists, adds or deletes'. The build report does not name this as a deviation. Removal also asks for confirmation first, so it gets both a confirm and an Undo. How it shows: this Settings list behaves differently from the other lists in Settings.
  Fix: Either save list changes directly, with a toast that has no Undo, as the rule says, or name the deviation in the build report so the plan owner can accept it.
- **nit** web/app/features/council.js:151 (step({ t: 'agent-final', model, place }))
  The new agent-final step has no label or reason, unlike the agent steps, which keep label/reason for older versions of the app. A chat saved with this version and opened in an older one draws that row as 'Used undefined'. The builder noted this themselves.
  Fix: Give the step label: 'Final answer' and reason: `${model} · ${place}`, as the agent steps do. The new row drawing can ignore them.
- **nit** web/app/features/council.js:220-221 (openRoundsMenu pick → openCouncilMenu())
  After a number of rounds is picked in + › Multi-agent › Rounds of discussion, the Multi-agent menu reopens with focus on Back instead of on 'Rounds of discussion'. The model picker (openAgentMenu) keeps focus on the line that was used. How it shows: a keyboard user has to arrow back down after each change (probe K4).
  Fix: Reopen the menu with focus on the Rounds line, for example openCouncilMenu({ focus: 'Rounds of discussion' }) or with the menu's existing picking/focus option.

### Checker checks

Worktree /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/gui/multi-agent is clean. It has one commit, a29fc50, on 92c24bb, and changes 9 files: council.js, steps.js, step-lines.js, index.html, test/ui/agents-live.test.js (new), mask-plan-agents, menus, settings-doors and step-lines tests. I edited nothing there. My probes and logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/verify/.

1 SPEC: the live view says who is answering, on which model and where. Examples: the head reads 'Round 1 of 2 · Critic is still answering… 0:00'; rows read 'Critic | local-test-model · on your computer' with states Answering…/Answered/failed/stopped; round headings read 'Round 1 · 2 of 3 answered'; the final row is 'Final answer · Claude Sonnet 5 · Anthropic'; there is a Stop link; once finished the head reads '3 agents discussed in 2 rounds'. Agents can use the local model. When the router keeps a question local, every agent is moved to it. The deviations are sound: the strings 'Agents take turns on…' and 'Takes part, with…' are kept because the plan's tests pin them, provider names come from core/providers.js, and '1 agent' is singular.

2 NOTHING LOST: inventory.js plus compare.js against ux/inventory-before.json with ux/build/multi-agent/renames.json give GONE 0, MOVED 25, NEW 33 (19 of them new controls in Settings › Modes › Multi-agent). renames.json is identical to the foundation's.

3 CORRECTNESS, privacy checked in person (probe-privacy.test.js):
- Router keeps the question local, Mix is on over two cloud services, and one agent has its own cloud model: zero requests to any provider other than local, and every row says 'on your computer'. PASS.
- Mask on, chat model local, Critic on a cloud model, 2 rounds: the found name and e-mail are absent from every cloud request and shown unmasked in the live view. PASS.
- A plan step with the router local: the agents stay local. PASS.
- A name from an earlier turn leaks to a cloud agent. Reported as should.
Layout (probe-layout.test.js, screenshots in verify/shots): at 390x844 and 1280x860, in dark and in light, I checked the live view, the final answer, the done state, the opened box, Settings › Modes › Multi-agent and the + menu. Nothing is wider than the page, nothing sticks out of its box, and no step text is cut. The Settings model select is cut short on purpose (per the CSS comment). Console and page errors: none.
Keyboard and focus: probes K1-K4 found the three focus issues reported above. Stop with a real mouse or Space: the must above.
Older formats: older agent steps are drawn (tested). The agent-final step in older versions is a nit.

4 RULES: only package files and its tests are touched. CSS is only under /* ==== multi-agent ==== */ (index.html 785-818), with tokens for dark and light. Layers and arch pass, and KNOWN_UPWARD did not grow. No preload changes. Tests were changed, not deleted: in mask-plan-agents 13 were changed, 1 is new and 2 todos are now real; ChatGPT became OpenAI in settings-doors; menus changed one line; step-lines gained 2 tests. New behaviour is tested (agents-live 6 tests). Only pretend keys (sk-test-*) and the stack's pretend services are used. The texts are in house style.

5 RUNS:
- eslint: 0 errors, 5 warnings, all in base files.
- arch: 10/10 pass.
- unit: 183/183 pass.
- api + runner (SLEUTEL_RUNNER_URL=http://127.0.0.1:18790, SLEUTEL_RUNNER_TOKEN=test): 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo.
- Package browser tests: agents-live 6/6 pass; mask-plan-agents 82 tests, 75 pass, 7 todo (unrelated), 0 fail; menus, settings-doors, replies and requests 116 tests, 114 pass, 2 todo, 0 fail.
- Whole browser set, run once: 488 tests, 464 pass, 0 fail, 0 cancelled, 1 skipped, 23 todo, 153 s. That matches the builder's numbers (base 481: 454 pass, 1 skipped, 26 todo). There were no timeouts, so nothing was rerun, and no test was flaky in this run.

Verdict fix, because of the must: the Stop link in the discussion head does nothing for a real click or Space while the final answer streams.

## Fix round

Commits: 113f978cf471a64e3e013c8a5ae2ec536166495b

### Fixed

- 1 (must) steps.js Stop in the head: each reply now keeps one Stop button, held in uiOf(msg).stop and moved into each newly drawn line. That is why it keeps its focus. It acts when pressed: a primary mouse button going down, or Enter or Space on keydown (repeats ignored, default action prevented). Click still works for taps and screen readers. Proved by test/ui/agents-live.test.js 'Stop in the head works when it is held down a moment, with the mouse or with Space, while the final answer is written', which fails on the old code. The checker's probe-stop S1-S5 all pass.
- 2 (should) council.js hideNames now reads every user message it has not read in this session (tracked in a WeakSet called looked), before the first agent request. It reads in parts of at most 6000 characters, under one 45 s limit. Built-in patterns are applied over all user messages. Proved by test/ui/mask-plan-agents.test.js 'under the mask, a name from an earlier message that stayed on your computer is hidden from an agent on a service too', which fails on the old code. The checker's probe-privacy P1-P4 pass with no leaks.
- 3 (should) When Stop had the focus, after reply-done plus one frame the focus goes to #input if it fell to the page. After a key this happens at any width; after a click or tap only on wide screens, so a phone keyboard stays down. Proved by agents-live 'Stop in the head stops the discussion and marks the unfinished agents' (Enter) and the 'held down' test (Space with the box left empty, and Enter in a 600 px window). Both fail on the old code.
- 4 (should) Each agent's options button (the three-dot row menu) now has an id, councilMenu-<id>. After a removal, focus goes to the options button of the agent that took its place, or of the one before it. After an edit, the editor's follow-up finds that agent's options button by its id. After an add, focus goes back to Add agent. Proved by agents-live 'Settings › Modes › Multi-agent: the same switches, ...' (add, edit and remove with the keyboard, asserting activeElement). The checker's probe-keys K1-K5 pass.
- 5 (nit) The AGENTS saveSetting/Undo path is removed. Agent changes in Settings are saved at once with no Undo (dropUndo, plus noteKept for a refused write). A toast says 'Agent saved' or 'Agent removed', as other Settings lists do. Proved by the same Settings test: #setUndo hidden, foot 'Changes are saved as you make them.', toasts checked.
- 6 (nit) The agent-final step now carries name '<model> (<place>) for the final answer'. Older versions draw an unknown step kind as 'Used ${server}: ${name}' and read name, not label or reason. Proved by agents-live 'agents of one round show as answering at the same time, then answered, under a round heading', which asserts the stored name.
- 7 (nit) openCouncilMenu(at) and focusLine put the focus on a labelled line and scroll it into sight. After a rounds pick the menu opens on 'Rounds of discussion'. Same kind, also done: after No to Remove in the + menu, the focus is on 'Remove this agent'; after Remove agent, on the agent that took its place. Proved by mask-plan-agents 'the number of rounds is set in the menu' and 'an agent is removed in the menu', both failing on the old code.

### Rejected

- none

### Checks

```

eslint web/app: 0 errors, 5 warnings (same as base) | arch: 10 tests, 10 pass | unit: 183 tests, 183 pass, 0 fail | api+runner: 496 tests, 491 pass, 0 fail, 3 skipped, 2 todo (same as base) | browser, whole set once (--test-concurrency=3): 491 tests, 466 pass, 0 fail, 0 cancelled, 1 skipped, 24 todo, 153 s, exit 0 (builder: 488/464/1/23; +2 new passing tests, +1 new todo; no timeouts, no flaky tests) | after that run, two long lines were split, same logic; the two package files were run again on the final code: 91 tests, 83 pass, 0 fail, 8 todo; lint 0 errors | inventory: errors [] ; compare: GONE 0, MOVED 25, NEW 33, identical to the build round's compare.txt

```

### Fixer report

# Fix round: multi-agent

All 7 issues were real and all 7 are fixed: none rejected. Every check passes. The work is committed as **113f978** on `gui-multi-agent`, on top of a29fc50.

## What was fixed, issue by issue

Each fix has a test that proves it. Every test below was checked to fail on the old code; I ran them with the old app code stashed.

1. **must: Stop in the head did nothing on a slow click or a held Space** (`web/app/ui/steps.js`)
   - **Confirmed:** I ran the checker's probe-stop on the old code. With the mouse held (S2) or Space held (S3), the reply kept streaming.
   - **Cause:** the head is drawn anew for every word, so a new Stop button replaced the pressed one, and the browser drops the click.
   - **Fix:**
     - Each reply now keeps one Stop button (`uiOf(msg).stop`). It is moved into each new head and gets its focus back.
     - It acts on the press: `pointerdown` for the primary mouse button, and `keydown` for Enter or Space. Key repeats are ignored, and the default action is prevented so no second click follows.
     - `click` stays for taps and screen readers. A tap is checked where the finger lifts, and the probe `dom-probe3.js` shows it reaches the same button there.
   - **Test:** `agents-live.test.js` › 'Stop in the head works when it is held down a moment, with the mouse or with Space, while the final answer is written'. It holds the mouse button and then Space for 150 ms each, during a slow 200-word final answer.
   - The checker's probe-stop S1–S5 all pass now.

2. **should: names from earlier turns that stayed local reached agents on a service** (`web/app/features/council.js`)
   - **Confirmed:** with the old code, "Sofie Janssens is my neighbour." was sent to Anthropic.
   - **Fix:** `hideNames` now reads every user message it has not read in this session before the first agent request. It keeps track of read messages in a WeakSet.
     - It reads in parts of up to 6000 characters, because that is what the local model reads at once (short messages together, a long one in pieces).
     - All parts share one 45-second limit.
     - The built-in patterns run over every user message.
     - The step line says when the local model was too slow.
   - **Test:** `mask-plan-agents.test.js` › 'under the mask, a name from an earlier message that stayed on your computer is hidden from an agent on a service too'. It also checks that the next discussion reads only the new message.
   - The checker's probe-privacy P1–P4 pass, with no leaks.

3. **should: after stopping with a key, the focus fell to the top of the page**
   - **Fix:** if Stop had the focus, the focus goes to the message box (`#input`) once the reply has ended and the focus fell to the page.
     - After a key this happens at any window width.
     - After a click or tap it happens only on wide screens (over 820 px), so a phone's keyboard does not pop up.
   - **Tests:**
     - 'Stop in the head stops the discussion and marks the unfinished agents': Enter on Stop, then the focus is in the message box.
     - The 'held down' test: Space held, then the focus is in the message box and the box is empty; and Enter in a 600 px window, then the focus is in the message box.

4. **should: in Settings, removing, adding or editing an agent lost the focus**
   - **Fix:**
     - Each agent's options button (the ⋯ row menu) gets an id, `councilMenu-<agent id>`.
     - After a removal, once the part is drawn anew, the focus goes to the options button of the agent that took its place, or of the one before it.
     - After an edit, the editor puts the focus back on that agent's options button, found by its id.
     - After an add, the focus goes back to Add agent.
   - **Test:** 'Settings › Modes › Multi-agent: the same switches, the agents with their models, and the services of the mix'. It adds, edits and removes agents with the keyboard (including the last one in the list) and checks where the focus lands each time.
   - The checker's probe-keys K1–K5 pass.

5. **nit: agents were saved with Undo, against the save rule**
   - **Fix:** agent changes in Settings are now saved at once, without Undo, using `dropUndo` and `noteKept` (which reports a write the browser refused). A toast says "Agent saved" or "Agent removed", as other Settings lists do (skills, prompts, connectors).
   - **Test:** the same Settings test checks that Undo is not shown, the foot reads "Changes are saved as you make them." and the toasts appear.

6. **nit: older app versions draw the final-answer step as "Used undefined"**
   - **Fixed differently from the suggestion:** older versions (main and solid) draw a step kind they don't know as `Used ${server}: ${name}`. They read `name`, not `label` or `reason`, so a label and reason would still show "Used undefined".
   - The step now carries `name: 'Claude Sonnet 5 (Anthropic) for the final answer'`.
   - **Test:** 'agents of one round show as answering at the same time, then answered, under a round heading' checks the stored name.

7. **nit: after picking the number of rounds, the menu came back with the focus on Back**
   - **Fix:** `openCouncilMenu(at)` puts the focus on the line with that label and scrolls it into view. After a rounds pick that line is "Rounds of discussion".
   - **Also done, same kind of problem:** in the + menu, after No to removing an agent, the focus is on "Remove this agent". After "Remove agent", the focus is on the agent that took its place.
   - **Tests:** 'the number of rounds is set in the menu' and 'an agent is removed in the menu'.

## Where I deviated
- **Issue 6:** fixed with `name` instead of the suggested label and reason, for the reason above.
- **Issue 3:** after a tap or click on a small screen, the focus is not moved, so a phone's keyboard stays down. It falls to the page there.
- **Issue 1:** acting on the press means a press can no longer be undone by sliding off the button before letting go. This comes with the fix the checker asked for.
- **Issue 5:** the toast is hidden behind the Settings dialog while it is open (see the open points below). The changed list and the moved focus show the change.

## Tests changed
- **`test/ui/agents-live.test.js`**
  - Added a small `toast` helper.
  - 'agents of one round show as answering…': added a check of the stored name of the final-answer step (issue 6).
  - 'Stop in the head stops the discussion and marks the unfinished agents': added a round that presses Retry, then Enter on Stop, and checks the focus lands in the message box (issues 1 and 3).
  - **New:** 'Stop in the head works when it is held down a moment, with the mouse or with Space, while the final answer is written' (issues 1 and 3). It changes the window size for one round and restores it to 1280x900 with the side panel open.
  - 'Settings › Modes › Multi-agent: …': replaced "removing one asks, and Undo brings it back", which checked "Saved: Agents" and that Undo restored the Critic. The new steps add, edit and remove agents with the keyboard, checking the focus, the toasts, the foot, that Undo is gone, the pill, and the stored names. Reason: lists have no Undo under the save rule (issue 5), and the focus fix (issue 4).
- **`test/ui/mask-plan-agents.test.js`**
  - 'the number of rounds is set in the menu': checks the focus after picking 3 rounds. The pick of 1 round now uses the keyboard (Enter, ArrowUp, ArrowUp, Enter) instead of two clicks (issue 7).
  - 'an agent is removed in the menu': checks the focus after No and after "Remove agent". The second Remove now uses Enter instead of a click.
  - **New:** 'under the mask, a name from an earlier message that stayed on your computer is hidden from an agent on a service too' (issue 2).
  - **New, marked todo:** 'under the mask, a name from an earlier message that stayed on your computer is hidden when the chat moves to a service'. It fails on the leak itself, as expected, and records a problem in `chat/send.js` (open point 1 below).
- No unit test changed.

## Files touched outside the package list
None. No CSS changed. Scratch scripts are only in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/fix/`: `fix-shots.js`, `dom-probe3.js` and `dom-probe4.js`.

## Screenshots
They are in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/multi-agent/shots-fix/`: desktop and phone, dark and light, four scenes each. I looked at them all:
1. Stop has a focus ring while the words come in.
2. After stopping, the focus ring is on the message box.
3. "Rounds of discussion" is highlighted after a pick.
4. In Settings, the Pragmatist's options button has the focus after the Critic is removed, and the foot shows no Undo.

## Checks
| Check | Result |
|---|---|
| eslint | 0 errors, 5 warnings (same as base) |
| arch | 10 tests, 10 pass |
| unit | 183 tests, 183 pass |
| api + runner | 496 tests: 491 pass, 0 fail, 3 skipped, 2 todo (same as base) |
| browser, whole set once (concurrency 3) | 491 tests: 466 pass, 0 fail, 1 skipped, 24 todo; 153 s, exit 0 |

- The builder's browser run was 488 tests: 464 pass, 1 skipped, 23 todo. The difference is my 2 new passing tests and 1 new todo test.
- The todo list is the builder's plus the new one, and no todo test passed unexpectedly.
- After the full run I split two long lines (in `focusLine` and `afterStop`) without changing the logic. Lint gives 0 errors, and both package test files were run again on the final code: 91 tests, 83 pass, 0 fail, 8 todo.
- No flaky tests and no timeouts this run.

## compare.js
GONE 0, MOVED 25, NEW 33, byte-for-byte the same as the build round's `compare.txt`. The inventory reported no errors.

## Not finished, and lines for the merge
1. **`chat/send.js` (look package in this wave):** under the privacy mask it only looks for names in the latest message.
   - Problem: when a chat moves from the local model to a service, names typed in turns that stayed on this computer are sent as they are. This also reaches the agents when the reply model is on a service, because `hideNames` leaves that case to `send.js`. The new todo test records it.
   - Suggested fix:
     - Move `looked` and `namesParts` from `council.js` into one helper in `features/mask.js`.
     - In the `maskOn` block of `runAssistant`, call it instead of reading only `lastText`.
     - Keep `hideNames` only for the case where the reply model is local.
2. **`features/mask.js` › `scanAttachments`:** it checks only the files of the latest user message.
   - Problem: a file attached in an earlier turn that stayed on this computer is never checked for names. The built-in patterns still apply to it.
   - Suggested fix: loop over every user message. The existing `b.scanned` flag already keeps each file to one check.
3. **Not from this package:** `send.js` redraws the whole steps box for every word, so a click that opens or closes a row while the final answer streams can still be lost. Stop is safe now.
4. **App-wide:** `#toast` sits behind a modal dialog (`ui/toast.js`, `index.html`). So "Agent saved" and "Agent removed", like "Skill deleted" and "Prompt saved", are not seen while Settings is open.
