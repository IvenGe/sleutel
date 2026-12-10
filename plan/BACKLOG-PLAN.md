# Old backlog: where each open item goes

Plan of 2026-12-09 for the open part of the old Sleutel backlog, triaged and verified in this folder: 171 items in four groups (send-plan-composer 36, render-canvas-perf 38, sandbox-ux-mask 51, sync-vault-owner 46). 162 were open or partly done; 9 were already fixed at the triage.

| Where | Packages | Backlog ids |
|---|---|---|
| Wave 3, folded into packages | modes, app-pages, tools-prompts, vault-lock, replies, topbar-canvas (vault-move gets nothing) | 53 |
| Wave 4, folded into packages | vault-use, sweep | 11 |
| Fix packages after the GUI work | 15 packages in 4 phases | 98 |
| Dropped (fixed, with evidence) | | 14 |

Ids split over two packages (each text names its part) are counted once per row, so the rows add up to more than 162. Every open or partly item is placed (checked by script against the triage data).

## How to read this

- **Lines** are those of solid **963d60b**, where wave 2b is merged (cf43be5 + menu and pills, 6780edb look, d050b19 data, 1c7061f vault page, 963d60b tasks), unless a text says otherwise.
- **fix-mask** (9d9723b) is not merged yet; it goes in before wave 3. It moves lines in chat/send.js, chat/system.js, features/plan.js, canvas.js, visuals.js, voice.js, mask.js, council.js, kb.js, main.js, sandbox/tool.js and test/ui/mask-plan-agents.test.js (whose todos then sit at :236, :376, :386, :853, :957 and :1108). Builders find code by function name and tests by title.
- **The 2a fix groups**: fix-2a-computer is merged (694b276). fix-2a-agents-services (a344213, 3928891: features/council.js, chat/api.js, ui/message-parts.js, features/services.js, ui/settings.js, ui/settings-pages.js) is committed but not merged. fix-2a-lock-secrets exists at 963d60b without commits yet. fix-2a-tasks-port has three commits, not merged and possibly more to come: 39d5199 (api/lib/schedule.js sameSchedule and api/lib/tasks.js: an unknown repeat is kept, a due run is not skipped), 93b8062 (features/tasks.js: every change loads the list as the server has it and changes only that task) and 3b5c8d4 (sandbox/settings.js and ui/dialog.js: the focus comes back to the button that opened the terminal or a log).
- **One mechanism** is behind about a third of the findings: after a sync pull (takeChat, core/sync.js:115-125, replaces chat objects, even for this device's own echo at :120; takeSettings runs Object.assign(S, values) at :84), or after any other await, code keeps writing into an object it captured before. Wave 3 fixes the cases inside its own files by looking the chat up by id after each await; SYNC removes the cause (no replacement on an echo, busy(id), SYNC-DESIGN 5.7).
- **Shared files**: index.html keeps the GUI rule (CSS only under the package's own marker; markup only at elements the package names; SECURITY-RENDER adds the policy meta and the integrity attributes). main.js is modes' file in wave 3 and SEND's after it.
- **items** of a package lists every backlog id it closes: the additions, the ids the wave 3 args already ask for, and the ids its plan.json spec already covers. Two ids occur twice in the input and carry a suffix here: editor-edits-lost-after-sync@PLAN / @SYNC and storage-full-deletes-chats@COMPOSER / @SYNC.

## Wave 3: additions to the packages

Only where the package owns the files anyway (ux/plan.json) and the item is S or M; at most four additions per package; nothing that args-3.draft.json or args-3.more.json already asks. Each text gives the item, the current file:line, the cure and the test that must fail first; it is meant to be appended to the package's extra as it stands.

### modes (batch 3a)

- `plan-step-fail`: After a failed work-plan step, Continue sends the step a second time and Retry leaves it marked failed
- `plan-step-state`: Plan steps are repeated after a reload or a Retry, and a cut-off step counts as done
- `editor-edits-lost-after-sync@PLAN`: Plan editor and agent editor silently lose the edit when the background sync runs while the dialog is open
- `late-results-written-to-replaced-chat`: A compare answer that arrives after the next sync poll is lost; its card says "Writing…" for good
- `own-sync-echo-replaces-chat`: The page's own sync echo replaces the open chat within 30 s: the edit box closes, late answers are lost
- `phone-pattern`: The phone pattern masks dates, amounts and years, and misses common phone notations
- `test:phone-formats` *(already asked)*: Privacy mask misses common ways of writing a phone number, and a few other values
- `test:env-notes-unmasked` *(already asked)*: Privacy mask: the notes of a Computer environment leave unmasked
- `sandbox-hint-unmasked` *(already asked)*: Sandbox environment name, allowed hosts and notes go to the provider unmasked
- `test:pdf-step-for-picture` *(already asked)*: The mask step says 'PDFs read on your device' when only a picture was attached
- `test:plan-retry-failed-step` *(already asked)*: Work plan: Retry of a failed step writes the reply but leaves the step failed
- `test:plan-reload-forgets-done` *(already asked)*: Work plan: loading the page again during a step forgets that the step before it was finished
- `test:compare-failed-choice` *(already asked)*: Compare: after the first model failed, its empty answer is offered as a choice

Text to add:

> Backlog additions (ux/backlog/PLAN.md). Lines are those of solid 963d60b; fix-mask, merged before this wave, moves lines in plan.js, mask.js, main.js and mask-plan-agents.test.js, so find code by function name and tests by title.
>
> (1) plan-step-fail + plan-step-state. runPlan (features/plan.js:49-67) pushes a new 'Step i of n' question every time (:58), so Continue after a failed step leaves two user turns in a row in the request (the failed reply has no text and is left out). The check at :61 counts a reply cut off at the length limit (stopReason max_tokens), a refusal or pause_turn as done. :62 marks a step done without saving, so a reload during the next step forgets it. paintPlan (:90) pauses a plan found running after a reload but leaves its step 'running'. :56 tests app.chats.includes(chat) on an object a pull may have replaced. Cure: one helper in plan.js, settleStep(chatId): find the chat by id, judge its last reply (text, no error, not stopped, stopReason not max_tokens, refusal or pause_turn), then either mark the step done and call saveChats() at once, or put it back to todo, pause the plan and say why in the panel. runPlan uses it; main.js adds on('reply-done', settleStep) next to :105, so a Retry of a step (send.js retry already passes planNote, :58 and :65) settles it without plan code in send.js. Before the push at :58: when the chat already ends with this step's question (planStep === i + 1), optionally followed by a failed, stopped or empty reply, drop that reply and reuse the question. paintPlan sets a step left 'running' back to 'todo'. Look the chat up by id instead of includes(chat). Tests that fail first, in mask-plan-agents.test.js: 'Continue after a failed step leaves one Step 2 of 3 question, and no request holds two user turns in a row'; 'a step cut off at the length limit pauses the plan' (the pretend model stops at max_tokens). This also takes off your asked todos 'a failed step that works on Retry counts as done' and 'a finished step stays finished when the page is loaded again during the next one'; 'a step that fails pauses the plan, and Continue takes it up again at that step' keeps its asked() pin ['plan', 'step 1', 'step 2', 'step 2', 'step 3'].
>
> (2) editor-edits-lost-after-sync, the plan part. editPlan (plan.js:73-87) edits p = chat.plan, captured at :74. After a pull replaced the chat (core/sync.js:115-125; also for this device's own echo, :120) the save lands on a detached object and the edit is lost. Cure in onSave: const c = app.chats.find(x => x.id === chat.id), p = c && c.plan; if (!p) return 'This plan is gone.'; then edit, save and draw that one. Test first: open Edit steps; while it is open, push and call window.__sl.sync.pull(); Save with a fourth step: the chat keeps 4 steps. (The agent model menu, council.js:283-284, goes to SYNC.)
>
> (3) late-results-written-to-replaced-chat, with the compare part of own-sync-echo-replaces-chat. startCompare (features/compare.js:21-31) writes each answer into the chat and message objects it was given and saves only if app.chats.includes(chat) (:29), so an answer that arrives after a pull is lost; a reload during a compare leaves a card that says 'Writing…' for ever (:38). Cure: keep the chat id and the message's place, and look both up again when an answer arrives and in pickCompare (:49); a busy card without a live request draws 'Stopped.'. Tests first: a compare answer held past a pull lands in the chat; a reload during a compare shows 'Stopped.' on the card.
>
> (4) phone-pattern, next to your asked todo 'a phone number written with a slash or after tel: is masked too'. PHONE (features/mask.js:19) with the 8-digit rule (:104) also masks dates, amounts and timestamps: 2026-12-03, 12.500.000 and 1733241600 become PHONE placeholders. Cure: allow / between groups and any non-letter, non-digit before the number ((?<![\p{L}\p{N}]) with flag u, which also finds tel:0475123456); keep a match only when it starts with +, 00 or 0 (or has the 3-3-4 form); skip date shapes (yyyy-mm-dd, dd.mm.yyyy, dd/mm/yyyy) and thousands groups (\d{1,3}(\.\d{3})+). Test first: a Node test (new test/unit/mask-phone.test.js) that 2026-12-03, 03.12.2026, 12.500.000 and 1733241600 stay as they are while 0475/12.34.56, +32 475 12 34 56 and tel:0475123456 are masked.

### app-pages (batch 3a)

- `memory-planted`: Any reply text with a ```memory block is stored without asking and becomes system text of every later chat and scheduled task
- `memory-forget-substring`: A ```forget block deletes by substring: 'age' removes 'manager', 'languages' and 'messages'; a line of punctuation removes every memory
- `dictation-after-send`: Dictation goes on after the message is sent and puts the sent words back in the box
- `mask-files-reach-sandbox`: With Privacy mask on, files the mask held back still go to the sandbox, where the model can read them
- `stopped-command-shown-as-ran` *(already asked)*: A command that was stopped before approval is shown as "Ran a command · exit code undefined"
- `test:stopped-shown-as-ran` *(already asked)*: A command that was stopped, or never started because the reply was stopped at the question, is shown as a command that ran
- `test:past-limit-shown-as-run` *(already asked)*: Commands past the limit of thirty rounds are shown as run, and the reply ends without a word about the limit
- `binary-attachment-fake-file` *(already asked)*: A binary attachment arrives in the sandbox as a fake file with a notice inside
- `test:binary-as-text` *(already asked)*: A binary attachment arrives in the sandbox as a line of text, not as the file
- `feature:SANDBOX:conveniences/waiting` *(in its spec)*: A reply that waits for an approval signals it like a finished reply

Text to add:

> Backlog additions (ux/backlog/PLAN.md). Lines of solid 963d60b; fix-mask, merged before this wave, also edits voice.js and sandbox/tool.js, so find code by name.
>
> (1) memory-planted, the page part. MEM_BLOCK (features/memory.js:20) takes a ```memory block from anywhere in a reply, and memoryAfter (:22-39) stores it with only a toast: a web page, a read link or a file the model quoted can plant lasting 'facts', and memoryFacts (:15-18) puts them into the system text of every later chat. Cure: accept a block only at the very end of a reply and at most about 5 lines; when the turn used outside content (search, tool or command steps, read links, attached or project files), store nothing and show the lines with a 'Remember' button; memoryFacts presents memory as notes about the person, not as instructions. (The same text in scheduled tasks, api/lib/tasks.js:43-46, goes to SMALL-SERVER.) Tests first in personal.test.js: a reply after a read link that ends in a ```memory block stores nothing until Remember is clicked; a block in the middle of a reply is ignored; plus a unit test of the block parser.
>
> (2) memory-forget-substring. A ```forget line removes every item that contains it or that it contains (memory.js:30, includes both ways), and any line longer than 2 characters counts (:26): forgetting 'age' removes 'manager', 'languages' and 'messages'. Cure: skip a line whose normalised text is empty; match whole words only ((' ' + m + ' ').includes(' ' + n + ' ') and the reverse); name what was forgotten in the step under the reply, with Undo. Tests first: forget 'age' keeps manager, languages and messages; forget '...' keeps everything; forget 'The user lives in Antwerp' removes that one; Undo puts it back.
>
> (3) dictation-after-send. Dictation keeps writing into the box after the message was sent: toggleDictation (features/voice.js:36) writes inp.value = start + done + live on every result (:44), and submit (chat/send.js, replies' file) clears the box without stopping it, so late words fill the emptied box and go out with the next message. Cure in voice.js alone: remember what dictation last wrote; when a result comes and inp.value is no longer that text (sent, cleared or edited), stop with r.onresult = null; r.stop() and write nothing. Keep fix-mask's inp.dataset.dictated and your spec's aria-pressed on #mic. Test first with a fake SpeechRecognition (page.addInitScript): dictate, send, deliver a late result: the box stays empty and #mic has aria-pressed='false'.
>
> (4) mask-files-reach-sandbox. Under the privacy mask the chat's files still reach the sandbox as they are: sandbox/tool.js:150 sends runFiles(chat) (features/python.js), pictures and PDFs that maskFiles held back from the service included, and a command can then print them back (fix-mask reads that output for names, but a picture or a scan cannot be masked). Cure: when maskOn(chat, prov), leave out the blocks maskFiles holds back (images, documents without localText); send a document with localText as name + '.txt' holding maskText(chat, localText); name the left-out files in the tool result ('not in the sandbox because of the privacy mask'). Test first (needs the runner) in a new test/ui/sandbox-mask.test.js: mask on, attach a PNG, run 'ls /workspace/data': the PNG is not there and the result says why.

### tools-prompts (batch 3a)

- `preview-escape`: A preview can send chat data out and show a foreign page: navigation is not blocked, and the policy can be switched off
- `picture-twice`: Pictures are made (and paid) twice after Retry or when a sync pull lands meanwhile; 'Create this picture' throws; old blocks are made without a click
- `preview-creeps-taller`: A preview lower than it is wide creeps taller for about 20 seconds until it is square, pushing the chat down
- `esc-in-slash-list-stops-reply`: Esc in the slash-command list also stops the running reply; Ctrl+Shift+O acts behind an open dialog

Text to add:

> Backlog additions (ux/backlog/PLAN.md). Lines of solid 963d60b; fix-mask, merged before this wave, also edits visuals.js makeImage, so find code by name.
>
> (1) preview-escape, the visDoc part. visDoc (features/visuals.js:57-67) puts the policy meta after the first /<head[^>]*>/i match (:64), which also matches <header>: a page block with <html> and no <head> whose body starts with <header> gets its policy inside the body, where it does not count, and can load from outside. Cure: for an html block return '<!doctype html>' + meta + raw (the policy comes first and the frame is in standards mode) instead of searching for <head. Test first (tools-page.test.js or a new file): such a header page that loads a picture from another host makes no request outside (count it with page.route); an svg, a mermaid and a control block still draw. (Navigation out of a preview and frame-src in the page's policy go to SECURITY-RENDER.)
>
> (2) picture-twice. makeImage (visuals.js:150-169) writes the picture into the message object it was given (:163-164); after a pull replaced the chat the picture is lost, and the block, still 'fresh' because freshness is judged by chat.updatedAt (:191), starts a second paid request. start() (:179) runs delete ctx.m.images[key] when m.images may not exist yet (a TypeError). Cure: when the picture arrives, find the chat by id and the message again (by its time) and write there; start() creates m.images when missing; start on its own only for a block in the last message, judged by that message's time. Tests first with the pretend image service: 'Create this picture' makes one request; a pull during the request keeps the picture and starts no second one; an old block in an earlier message waits for a click.
>
> (3) preview-creeps-taller, beyond your spec's 2 px rule. H() (:39) reports the larger scrollHeight of html and body, which is never less than the frame's own height (:84 starts it at 420 or 260 px), so a frame never shrinks to its content and grows 2 px each round (:90). The 2 px rule stops the growth but leaves a 240 px card in a 420 px frame. Cure: measure the content, the body box (b.offsetTop + b.offsetHeight + its bottom margin; standards mode from (1)), and apply only changes over 2 px. Test first: your planned 'a picture keeps its height once drawn' also checks that a 240 px card ends near 240 px.
>
> (4) esc-in-slash-list-stops-reply, the part left after 2b (Esc on the / list was fixed by plus-menu-pills; menus.test.js has no todo now). shortcuts.js:47 runs Ctrl+Shift+O (new chat) also while a dialog is open, unlike the line under it (:49 has !dlg), so an open editor loses its chat and the attached file. Cure: && !dlg at :47. Test first: with an editor dialog open, Ctrl+Shift+O keeps the chat and its attached file.

### vault-lock (batch 3a)

- `unlock-dialog-escapable`: Esc pressed twice closes the unlock dialog; Settings can then delete every chat without the passphrase
- `enable-lock-half-on`: A failed 'Encrypt with a passphrase' leaves encryption half on; the next unlock wipes chats and keys, also on the server
- `seal-b64-limit`: Encryption breaks above about 125 KB: turning it on ends with every chat deleted on the server
- `passphrase-trimmed-on-set`: A passphrase that starts or ends with a space can never unlock the vault
- `lock-resets-model`: With encryption on, the chosen service and model fall back to Claude Haiku at every start

Text to add:

> Backlog additions (ux/backlog/PLAN.md). Lines of solid 963d60b. Your check 'the unlock dialog cannot be dismissed' is false today; (1) is the cure.
>
> (1) unlock-dialog-escapable. showUnlock (ui/lock.js:78-96) only cancels the Esc event (d.oncancel, :93); a second Esc, or a close() from elsewhere, closes #unlock (index.html:1217) and leaves the page locked but usable, where Settings can turn encryption off or set a new passphrase while no key is loaded. Cure: d.onclose = () => { if (S.lock && !app.vaultKey) d.showModal(); }; set closedby='none' from JS (no index.html edit); turnLockOff (:56), setPassphrase (:39) and enableLock (:44) return at once while S.lock && !app.vaultKey; paintLock (:22) offers only unlocking in that state. Tests first in security.test.js: Esc twice keeps the dialog open; the Turn off action while locked changes nothing.
>
> (2) enable-lock-half-on, with what 6ab4ed2 left of seal-b64-limit. enableLock sets app.vaultKey (:47) and S.lock (:48) before the vault is written (:49); when that write fails (storage full) the catch (:52) only toasts: encryption is half on, the next settings save stores the lock, and the next unlock finds no vault and starts from an empty list (:84, v ? unseal : {}) that SYNC.resume() (:88) then sends to the server as deletes. Cure: derive and seal into locals, write the vault and read it back, and only then assign app.vaultKey and S.lock, save the settings and remove the readable copies; on failure change nothing (remove a half-written vault) and say why. At unlock, when LS_VAULT is missing while sync is on, do not resume sync with an empty list: keep the dialog with 'This device has no encrypted copy. Use Forget this device, then sign in and unlock to get your chats back.' (the existing #ulWipe action; no sync.js change: SYNC later replaces this with forgetSynced()). Tests first in vault-safety.test.js: make the vault write fail (quota), reload: no lock, chats and keys intact; remove the vault and unlock with sync on: nothing is deleted on the pretend server.
>
> (3) passphrase-trimmed-on-set. The editor trims every value (ui/editor.js valueOf :260-264, n.value.trim()), so 'correct horse battery ' is sealed as 'correct horse battery' and the 8-character check counts the trimmed text. Cure: an editor field may say raw: true, and then valueOf returns n.value as typed (a one-line touch of editor.js, named in your report); setPassphrase's two fields set raw; the unlock (:83) tries the passphrase as typed and then trimmed, because every vault so far was sealed trimmed. Test first: set 'correct horse battery ', reload, unlock with the same string: unlocked; a vault sealed with the trimmed value still opens.
>
> (4) lock-resets-model. While locked, ensureModel (chat/models.js:27-37) finds no key and moves service and model elsewhere, lockNow empties S.models (:75), and the unlock calls ensureModel before refreshModels (:88): after lock and unlock the chosen model is gone, here and through the settings sync on the other devices. If the fix-2a-lock-secrets group lands ensureModel doing nothing while locked and lockNow keeping S.models, add only the test; otherwise make that change (models.js is a named touch), and at :88 call ensureModel after refreshModels resolves. Test first (ux/backlog/sync-vault-owner/probe-lock.js has the steps): pick an OpenAI model, lock, reload, unlock: service and model are unchanged here and on the pretend server.

### replies (batch 3b)

- `lost-on-reload`: A sent message is saved only when the reply ends: a reload or tab close mid-reply loses it
- `nothing-saved-until-reply-ends`: A question and its reply are saved only when the reply ends
- `retry-loses-versions`: Retry holds the old answer only in a local variable: a save plus a page close mid-retry deletes it on every device
- `retry-versions-in-closure`: During Retry the earlier answers exist only in a local variable; a save plus a reload in that time loses them
- `tool-round-usage`: Tokens and cost of command rounds are under-counted for OpenAI and DeepSeek replies
- `cost-undercount-rounds-and-tasks`: Costs are under-counted: only the last tool round on OpenAI, DeepSeek and local models, and nothing for scheduled tasks
- `never-reached-error`: When the model cannot be reached at all, the user waits through two silent retries and then reads that the connection dropped 'while the reply was being written'
- `test:usage-last-round` *(already asked)*: Tokens and costs of a reply that ran commands count only its last request for OpenAI (both APIs), DeepSeek and local models
- `test:private-tab-title` *(already asked)*: The name of a private chat ends up in the title of the browser tab
- `test:send-button-stuck` *(already asked)*: The send button stays a stop button that does nothing after the chat being answered is deleted, or a private chat is left during its reply
- `test:branch-name` *(already asked)*: A branch loses its name 'Branch of X' after its first own reply and gets the name of the chat it came from
- `test:hand-name-overwritten` *(already asked)*: A name given by hand is overwritten when the name from the model arrives after it
- `test:name-second-line` *(already asked)*: A name from the model that comes with a second line keeps its closing quote and full stop

Text to add:

> Backlog additions (ux/backlog/PLAN.md). Lines of solid 963d60b; fix-mask (merged before this wave) and fix-2a-agents-services (the ready check in chat/api.js, the usage line in ui/message-parts.js) move some, so find code by name.
>
> (1) lost-on-reload + nothing-saved-until-reply-ends. submit (chat/send.js:37-50) pushes the question at :47, and nothing is stored until runAssistant's finally (saveChats, :243): a reload or a closed tab during a reply loses the question, its files and the reply. Cure: saveChats() right after the push at :47 (the push already skips the chat that streams). In runAssistant mark the new reply unfinished: true where it is pushed (:71-72) and call writeChatsLocal() (core/local.js) after that push, every ~10 s while streaming (the interval cleared in finally) and after each tool round (after wire.answer, :222); delete unfinished in the finally before saveChats. cutOffNote (ui/message-parts.js:71) also answers for m.unfinished && !m.pending: 'This reply was interrupted before it ended. Choose Retry.' (core/chats.js:12 already drops pending at load; no change there.) Under the privacy mask the streamed text holds placeholders until the finally unmasks it (:237): for such a chat store only the question. Test first in chat.test.js, next to 'the conversation is still there after the page is loaded again': hold the reply (a page.route hold, as mask-plan-agents does) and reload mid-stream: the question with its file and the interrupted note are there.
>
> (2) retry-loses-versions + retry-versions-in-closure. retry (send.js:51-66) pops the answer and keeps its versions only in a local array (:55) until the new reply ends (:61): any save meanwhile (a pull's local write, a compare or link result) stores the chat without them. Cure: runAssistant pushes its message before its first await, so: const run = runAssistant(chat, opts); const nm = chat.messages[at]; nm.versions = [...keep, [stripV(nm)]]; nm.vi = keep.length; await run; then at :61 refresh that same object (nm.versions[nm.vi] = [stripV(nm)]) instead of replacing it. Test first in chat.test.js: hold the retried reply, save, reload: the first answer is still a version.
>
> (3) tool-round-usage + cost-undercount-rounds-and-tasks: your asked todo 'the line under a reply of OpenAI, DeepSeek or a local model counts both rounds as well' is not cured in costs.js or api.js but in the format adapters: chat/formats/responses.js:50 and completions.js:36 report the figures of the current request only, while anthropic.js keeps outDone and adds the input over rounds (:35, :38, :45, :74). Keep inDone/outDone there the same way (answer() adds the round's figures, rewind() drops them): a named touch of two files no package owns. It changes test/unit/formats.test.js:362 ({ in: 40, out: 2 }) and the two scenes of test/ui/replies.pinned.json that pin the last round only ('deepseek: commands: a call in pieces' at :448, 'openai responses: commands, with text before them' at :597): the one pinned change allowed, named in your report; replies.test.js itself stays as it is. Also nameChat (send.js:262) throws the title request's usage away: const { text, usage } = await ask(...); if (usage) addSpend(p, small, usage). Tests first: a unit test per adapter that feeds two rounds and expects the sum; after the first reply of a new chat the day's spend holds the title request (S.spend.days[today]['<provider>::<small model>'].n === 1).
>
> (4) never-reached-error. A request that never gets an answer (a closed port, a CORS refusal, offline) is treated as a dropped stream (send.js:205-214): waits of 1.5 s and 3 s, then 'dropped while the reply was being written (after 0 s)'. Cure: per attempt let started = false, set after await open() returns (:198); in the catch, when !started, retry once with today's step and wait, then throw without e.dropped, so explain() (chat/api.js:38-39) says 'Could not connect to your local model', which your errorKindOf 'local' turns into 'Check the local model'. The pinned scene 'anthropic: a request that never arrives, then the reply' (replies.test.js:80) succeeds on its second attempt and stays as it is. Test first: a local model at a closed port shows 'Could not connect to your local model' within about 2 s.

### topbar-canvas (batch 3b)

- `canvas-typing-lost`: Canvas: what you type disappears whenever the page re-renders (end of a reply, sync pull); Copy and Download give older text
- `canvas-wrong-chat`: Canvas saves go to whichever chat is open at that moment; a cut-off rewrite replaces the whole document
- `sync-echo-redraw`: Each sync pull that returns this device's own save redraws the thread: an open edit box with typed text and the text selection are lost
- `feature:UX:palette/sidebar-keys`: Sidebar rows: arrows, Enter, F2, Delete, context-menu key and right click
- `canvas-replaced` *(in its spec)*: Opening anything in the canvas throws away the canvas that was there, with all its versions, without asking
- `phone-code-buttons-wrap` *(in its spec)*: On a phone the buttons above a code block break in the middle of a word
- `test:no-chats-text` *(already asked)*: A new, signed-in account is told its chats are kept 'here, in this browser'
- `empty-list-says-this-browser` *(already asked)*: A new signed-in account is told its chats are kept 'here, in this browser'

Text to add:

> Backlog additions (ux/backlog/PLAN.md). Lines of solid 963d60b; fix-mask, merged before this wave, also edits canvas.js (canvasAsk), so find code by name.
>
> (1) canvas-typing-lost. paintCanvas (features/canvas.js:52-91) makes a new #cvText from the saved text on every paint (:79), while the 0.7 s save timer (:80) closes over the old box and saves into current(): any renderAll in between (a reply ending in another chat, a pull) throws away what was typed, and Copy and Download (:66-74) use the text of the last paint. Cure: canvasFlush(): cancel the timer and save the box's text into the canvas of the chat noted on the box (its chat id, looked up by id); call it first in paintCanvas, canvasAsk, Copy, Download and the version buttons (which then read cv.versions[cv.vi] when clicked); keep focus, caret and scroll when a focused box is replaced (or reuse it while the version is unchanged). Test first in canvas.test.js: type, call window.__sl.renderAll() at once: the box keeps the text, the focus and the caret; Copy right after typing copies the typed text.
>
> (2) canvas-wrong-chat, the part in your files. canvasSave(text, note) (:45-50) and the typing timer (:80) write into current(), and one global canvasBusy (:17) covers every chat, so an answer of canvasAsk (:92-108) that arrives after the person opened another chat lands in that chat. Cure: canvasSave(chat, text, note) with canvasAsk's own chat looked up again by id after the await, the chat id of the box for typing, and busy per chat id. Tests first: type in chat A and open chat B within 0.7 s: A has the text and B is unchanged; an answer held until B is open lands in A. (Keeping a rewrite cut off at the length limit out of the canvas needs the stop reason from chat/api.js: CANVAS-VOICE does it after SEND.)
>
> (3) sync-echo-redraw, the thread part. renderThread (ui/thread.js:14-20) empties #thread and rebuilds every message on every renderAll, so a pull (an own echo replaces the chat, core/sync.js:120, and data-changed redraws, main.js:103) closes the edit box of a question and loses what was typed in it. Cure: renderThread keeps an open .edit-box: skip the rebuild when the open chat's signature (ids, texts, versions, pending) did not change, or rebuild around the box. Test first in a new test/ui/thread-redraw.test.js (thread.test.js is modes'): open Edit on a question, type, call window.__sl.sync.pull(): the box and its text are still there.
>
> (4) feature:UX:palette/sidebar-keys. menuOnRow (ui/sidebar.js:146-163) opens a row's menu with the menu key and Shift+F10 only (isMenuKey). Add in the row's keydown: ArrowDown and ArrowUp to the next or previous .chat-link, F2 to rename (renameChat), Delete to the menu's Delete (which asks); and a right click (contextmenu) opens the row menu (openRowMenu). Test first in menus.test.js: ArrowDown moves between chats, F2 opens the rename box, Delete asks 'Delete this chat?', a right click opens the menu.

### vault-move (batch 3b)

Nothing from the backlog: vault-move owns only new import and export files, and no open item is about them.

## Wave 4: additions

### vault-use

- `import-turns-asking-off`: An imported environment can switch "Ask before a command runs" off for itself
- `terminal-enter-stops`: Terminal: Enter while a command runs stops that command
- `attachments-never-arrive`: Attachments past the 30th, or after one file over 20 MB, never reach the sandbox and nobody is told
- `attachments-decoded-every-command`: Every command decodes all attachments of the chat again, to compare only name and size

Text to add:

> Backlog additions (ux/backlog/PLAN.md). Lines of solid 963d60b; app-pages (wave 3) edits sandbox/tool.js first, so find code by name.
>
> (1) import-turns-asking-off. importEnv (sandbox/envs.js:83-91) keeps the approve value of the imported file (:90; ENV_KEYS has it, :80), so an environment file from someone else can switch off the question before every command. Cure: keep approve only when it is stricter than the general setting: const rank = { never: 0, risky: 1, always: 2 }; approve: rank[j.approve] > rank[S.sandbox.approve || 'never'] ? j.approve : '' (export and Duplicate may keep it); the import says what the environment will ask. Test first: with S.sandbox.approve 'always', importEnv('{"name":"x","approve":"never"}').approve is ''; 'always' under 'risky' is kept.
>
> (2) terminal-enter-stops. The terminal's Run button is a submit button (sandbox/terminal.js:86) whose click aborts a running command (:33), so Enter in the input while a command runs stops it. Cure: go.type = 'button' while a command runs and 'submit' again when it ends; the submit handler (:87) then says 'Wait for the command to end, or press Stop'. Test first in vault-use.test.js (runner): run 'echo first; sleep 5; echo done', type 'echo second' and Enter: 'done' still prints.
>
> (3) attachments-never-arrive. tool.js:159 picks the files to send with one running 20 MB total over all files, and :166 marks every picked file as sent: past the cap of 30 files per request (api/lib/sandbox.js, runner/lib/files.js) the rest never arrive, and one file over 20 MB keeps all later ones out. Cure: send batches of at most 30 files and 20 MB before the command until all are there; mark only the batch, and only when r.filesIn !== false; name files over 20 MB in the tool result. Tests first: 35 small files: 'ls /workspace/data | wc -l' says 35; a.txt, a 21 MB file and c.txt: c.txt is there and the result names the big file.
>
> (4) attachments-decoded-every-command. tool.js:150 decodes every attachment (runFiles with b64ToBytes, features/python.js) for each command only to compare name:length signatures. Cure: a WeakMap from block to { name, sig } with sig = name + length + a cheap hash of the base64 or text, made once without decoding; decode only the batch that is sent. Tests first: a Node test that the same name and length with other content gives another sig; a second command sends no files.

### sweep

- `test:labels-dialog-stale` *(already asked)*: After the page fetches news from the server, an open menu or dialog writes to a chat object that is no longer in use
- `fence-lang-crash`: A code block labelled `constructor` or `__proto__` makes the whole chat impossible to draw
- `window-drop-blocks-text`: The drop handler of the window blocks dragging text into the message box
- `keyboard-and-screen-reader-reach`: Tab walks through the hidden sidebar, a chat's options cannot be reached by keyboard, and the thread live region re-announces while streaming
- `toast-hidden-and-360px-breaks`: Toasts are hidden behind open dialogs; code-block buttons and long names break at 360 px
- `test:needs-harness`: Harness needs of the sandbox-chat tests (lib.js ended/locale/exports/no-CDN, a mock answer rule)
- `test:testhook-chats-snapshot`: window.__sl.chats and __sl.shares are snapshots, not live getters

Text to add:

> Backlog additions (ux/backlog/PLAN.md). Lines of solid 963d60b.
>
> (1) fence-lang-crash. A code fence named after a property of Object (```constructor, ```__proto__, ```toString) stops the whole thread from drawing: EXT[lang] (ui/block-names.js:4, :23) and docKinds[...] (:24) return Object's own members, and KINDS[kind].label (ui/markdown.js:59; files/save.js:17 KINDS, :21 KIND_OF) then throws inside renderThread. Cure: look these tables up as own properties (Object.hasOwn, or build them with Object.create(null)); in renderThread (ui/thread.js:14-20) catch per message, log it and show the raw text. Tests first: a chat with those three fences draws every message and its title; a unit test of fileOf for those names.
>
> (2) window-drop-blocks-text. The window's dragover and drop listeners (ui/events.js:125-126) prevent the default of every drag, so text dragged into the message box or any field is refused. Cure: preventDefault only when e.dataTransfer?.types?.includes('Files'). Test first: a drop of a text/plain DataTransfer on #input is not defaultPrevented.
>
> (3) keyboard-and-screen-reader-reach + toast-hidden-and-360px-breaks, what is left after look (2b: toasts show inside the top-most open dialog, #thread has aria-busy while a reply is written) and topbar-canvas (the code headers). setSide (ui/theme.js:59-61) only toggles a class, so a closed sidebar stays reachable by Tab: set $('side').inert = closed (leave the phone backdrop case as it is). #openSettings (index.html:1088) is named only by the user's name (paintUser, theme.js:40): give it aria-label 'Settings, <name>'. The user's name never shortens: .user-name (index.html:104) is an inline span followed by <br> (:1090), where overflow and text-overflow do not apply: make .user-name and .user-state display:block with the ellipsis rules and drop the <br>. Tests first (keyboard.test.js, look.test.js): with the sidebar closed, Tab never lands inside .side; the accessible name of #openSettings contains Settings; at 360 px a 44-character name ends inside the sidebar.
>
> (4) test:needs-harness + test:testhook-chats-snapshot. test/ui/lib.js: open() with locale 'en-US' by default, export post and freePort, SLEUTEL_NO_CDN=1 aborts cdnjs and jsdelivr; test/mock/server.js: a rule 'answer: <json>' that returns that answer. web/app/testhook.js:30-31 puts get chats() and get shares() inside Object.assign, which copies their values once, so after an unlock __sl.chats is still the empty list: use Object.defineProperties(window.__sl, { chats: { get: () => app.chats }, shares: { get: () => shares } }). Test first: read __sl.chats after an unlock and find the chats.

## Fix packages after the GUI work

Each package owns its files: two packages that may run at the same time never share a file (checked by script), except index.html under the marker rule. The phases follow dependsOn:

- **Phase 1**: RUNNER-QUEUE, SYNC, SECURITY-RENDER, MASK-AFTER
- **Phase 2**: MATH-TABLES, SANDBOX-AFTER, SEND, SMALL-SERVER, UX-FEATURES, COMPOSER, BACKUP
- **Phase 3**: MULTI-COMPUTER (first; PLAN-AGENTS after it, they share chat/send.js), PERF-FIND, PLAN-AGENTS, CANVAS-VOICE
- **Phase 4**: OWNER

RUNNER-QUEUE can start at once; the other phase 1 packages wait for waves 3 and 4 (SYNC also for fix-mask and the 2a fix groups, MASK-AFTER only for fix-mask and modes).

| Package | Size | Depends on | Backlog ids |
|---|---|---|---|
| RUNNER-QUEUE | M | nothing | 2 |
| SYNC | L | modes, app-pages, tools-prompts, vault-lock, replies, topbar-canvas, vault-move, vault-use, sweep, fix-mask, fix-2a-agents-services, fix-2a-lock-secrets, fix-2a-tasks-port | 28 |
| SECURITY-RENDER | L | tools-prompts, vault-lock, sweep | 10 |
| MASK-AFTER | L | fix-mask, modes, app-pages, vault-use | 5 |
| MATH-TABLES | L | SECURITY-RENDER | 1 |
| SANDBOX-AFTER | L | vault-use, app-pages, RUNNER-QUEUE, SECURITY-RENDER, fix-2a-tasks-port | 12 |
| SEND | L | SYNC, replies | 11 |
| SMALL-SERVER | L | SYNC, fix-2a-tasks-port | 7 |
| UX-FEATURES | L | SYNC | 3 |
| COMPOSER | L | SYNC, app-pages, sweep | 5 |
| BACKUP | L | SECURITY-RENDER, SYNC | 1 |
| MULTI-COMPUTER | L | vault-use, sweep, MASK-AFTER, SYNC, SANDBOX-AFTER, SEND, mc-now (MC-RUNNER + MC-RULES) | owner's request |
| PERF-FIND | L | SYNC, COMPOSER, UX-FEATURES, topbar-canvas | 5 |
| PLAN-AGENTS | M | SEND, SYNC, modes, fix-2a-agents-services, MULTI-COMPUTER | 2 |
| CANVAS-VOICE | L | SEND, SECURITY-RENDER, topbar-canvas, app-pages | 3 |
| OWNER | L | SYNC, SMALL-SERVER, SEND, PERF-FIND | 6 |

### RUNNER-QUEUE: Runner: a fair install queue, and the reason a sandbox was replaced

Size M. Depends on: nothing (can start now).

Files: runner/lib/software.js; runner/lib/boxes.js; runner/lib/cleanup.js; runner/lib/run.js; runner/test/unit/ (new and changed tests).

- `feature:RUNNER:queue-and-why/fair-queue`: Installs of extra packages wait in a fair line
- `feature:RUNNER:queue-and-why/why-replaced`: The first answer after a chat sandbox was removed or re-made carries replaced: { reason, jobs }

Can start at once: no GUI wave touches runner/. merge-old (28c3e77, in solid) made the image builds one chain (runner/lib/software.js buildChain and builtReady).

(1) fair-queue: replace the chain with a small queue: at most 2 builds running, one owner at most 2 waiting or running (else 429), more than about 10 waiting gives 429 'The server is busy installing; try again in a few minutes'; a waiting answer carries its place in the queue.

(2) why-replaced: runner/lib/boxes.js, cleanup.js and run.js keep, per owner and session, a small note { reason, jobs } when a box is removed for room, settings, idle time or disk, or is found gone after a restart; the next run answer carries it once (a field 'replaced'), then it is forgotten with the box notes. api/lib/sandbox.js passes runner answers on as they are (check it, do not edit it).

The words on the page (tool.js st.wait, terminal.js, the 'Note:' line) are SANDBOX-AFTER's. Tests in runner/test/unit with the fake docker the existing tests use: a third build waits with its place; an owner's fifth request gets 429; the next run answer after a removal carries 'replaced' once.

### SYNC: Sync Release 1 (SYNC-DESIGN steps 0-2), then the server trash and its page

Size L. Depends on: modes, app-pages, tools-prompts, vault-lock, replies, topbar-canvas, vault-move, vault-use, sweep, fix-mask, fix-2a-agents-services, fix-2a-lock-secrets, fix-2a-tasks-port.

Files: web/app/core/sync.js; web/app/core/sync-merge.js (becomes core/sync-rules.js); web/app/core/local.js; web/app/core/save.js; web/app/core/account.js; web/app/core/vault.js; web/app/core/seal.js; web/app/core/settings.js; web/app/chat/models.js; web/app/ui/lock.js; web/app/ui/settings.js; web/app/ui/syncstate.js; web/app/ui/chat-menu.js; web/app/ui/events.js (Sign out only); web/app/features/storage-page.js; web/app/features/kb.js; web/app/features/trash.js (new); the by-id lines in web/app/chat/send.js (nameChat), web/app/features/compare.js, web/app/features/plan.js and web/app/features/council.js (agent menu); api/lib/sync-rules.js (new); api/lib/accounts.js; api/lib/storage.js; api/lib/revisions.js; api/lib/http.js; api/lib/config.js; api/lib/tasks.js; api/lib/app.js; api/lib/trash.js (new); api/server.js; README.md; api/test/; test/unit/ (sync-sim, sync-rules); test/helpers/p0-model.mjs; test/ui/sync-*.test.js (new).

- `stale-cache-deletes`: When the browser's storage is full, the next start deletes the newest chats on the server and puts old versions over newer ones
- `settings-last-writer-wins`: Settings and projects are one blob each: an unsynced change on one device wipes what another device added
- `chat-overwrite-two-devices`: Continuing a chat on a second device before it has pulled throws away the first device's last messages
- `slim-copy-overwrites-edits`: After a few photos every start downloads the whole account again, and what you write before that finishes is lost
- `local-copy-dropped-unsynced`: Sign out, and a lock change from another device, delete chats that never reached the server
- `server-index-lost-update`: Two uploads at the same time: the server's chat index loses one device's chats
- `own-push-echo`: Every change is downloaded again and the whole view rebuilt; a half-written message edit is thrown away
- `first-signin-reload-loop`: First sign-in of a browser that already holds more than 2.6 MB of chats: the page reloads without end
- `lock-dropped-by-stale-device`: A device that has not seen the lock yet switches encryption off for the whole account, without asking
- `sync-echo-redraw`: Each sync pull that returns this device's own save redraws the thread: an open edit box with typed text and the text selection are lost
- `pictures-fill-storage`: Two generated pictures fill the browser's storage; the next reload uploads an old copy of all chats over the server's
- `chat-store-overflow-deletes-on-server`: When the chats no longer fit in localStorage, saving stops silently and the next page load deletes newer chats on the server
- `task-result-lost-while-chat-answers`: A scheduled result that lands while its chat is answering is overwritten and lost
- `index-race`: A saved chat can drop out of sync: the index is read before the upload has arrived
- `stale-upload-overwrites`: An upload made from an older copy silently replaces newer work on the server
- `first-sync-oom`: A first sync builds all chats in memory at once: about 80 MB of chats kills the API
- `big-chat-upload-oom`: A chat of about 55 MB kills the API, and the page uploads it again every 20 seconds
- `storage-full-deletes-chats@SYNC`: A large text attachment stops local saving; the next page load deletes newer chats on the server
- `editor-edits-lost-after-sync@SYNC`: Plan editor and agent editor silently lose the edit when the background sync runs while the dialog is open
- `sync-deletes-when-store-full`: When the browser store is full, the next start deletes chats on the server
- `own-sync-echo-replaces-chat`: The page's own sync echo replaces the open chat within 30 s: the edit box closes, late answers are lost
- `full-download-every-start`: After one attachment too many, every start downloads the whole account again
- `vault-seal-size-limit`: With encryption on, nothing is saved or synced once the history passes about 125 kB
- `seal-fails-above-125kb`: With encryption on, nothing larger than about 125 KB can be sealed: project files never reach the server, chats stop being saved and synced
- `import-accepts-any-messages`: Importing a chat file with unexpected message shapes breaks search, the chat, or every later page load
- `feature:SYNC:trash.trash-routes`: The three trash routes (GET /api/v2/trash, POST /api/v2/trash/fetch, POST /api/v2/trash/drop) and the clean-up by trashDue (TRASH_DAYS, TRASH_MAX_MB)
- `feature:SYNC:trash.restore`: Settings › Privacy and data: 'Deleted chats' lists the trash, newest first, with Restore and Delete for good
- `test:p0-model-predates-sealed-sync`: The P0 page model of fix-sync1 copies the page of ed2a796, from before sealed-sync

One package, in the order of SYNC-DESIGN 10.3: (1) api/lib/sync-rules.js; (2) accounts.change, durable writes, repairPlan; (3) the routes, P0 proposals first, then P1; (4) web/app/core/sync-rules.js out of sync-merge.js; (5) the P1 engine, the lock in P1, sign-out and first sign-in; (6) the asides and the status line; (7) the browser tests of 9.6; then step 3's v2 trash routes and step 6's trash page (Part B). Start from the tests on fix-sync1 (b29e834: test/helpers/p0-model.mjs, api/test/sync-v1.test.js); do not merge its code, which predates everything below.

What it closes, with today's places (solid 963d60b). Deletes from a stale or partial local copy: stale-cache-deletes, sync-deletes-when-store-full, chat-store-overflow-deletes-on-server, pictures-fill-storage, storage-full-deletes-chats (deletedHere at core/sync.js:240; withoutFiles and writeChatsLocal returning 'nothing' at core/local.js:20-30; core/save.js:12-13): an explicit delete list, and a slim copy that also cuts long text blocks, web-page text, run output and picture data (the composer's 1 MB cap is COMPOSER's). Last writer wins: settings-last-writer-wins (sync-merge.js:33-37), chat-overwrite-two-devices (takeChat sync.js:115-125, sendChats :235-241), stale-upload-overwrites, server-index-lost-update and index-race (api/lib/storage.js:35-51, app.js:27, revisions.js:9): base revisions, conflicts, the index read after the body, /sync answering lastRev().

Echoes: own-push-echo (sync.js:120, :178-183), own-sync-echo-replaces-chat, sync-echo-redraw: skip a record whose rev this device wrote and send no data-changed for it; nameChat looks the chat up by id after its await (send.js:262-264). Slim copies: slim-copy-overwrites-edits and full-download-every-start (local.js:20-21, sync.js:53): _slim only on chats that lost a block, fetch only those ids, a signature cache. Sign-out and first sign-in: local-copy-dropped-unsynced (signOut sync.js:277-280, the Sign out row ui/events.js:93-106), first-signin-reload-loop (account.js:12-27). The lock: lock-dropped-by-stale-device (PUT /settings keeps the stored lock unless the request changes it; lockGuardP0/P1). Memory: first-sync-oom (storage.js:15-25, /sync in pages), big-chat-upload-oom (http.js:14-28, MAX_BODY_MB 40 in config.js:15, the page's 32e6 limit at sync-merge.js:161). task-result-lost-while-chat-answers (sync.js:116, :197; api/lib/tasks.js:53-54).

Words and small parts: vault-seal-size-limit (core/vault.js:22 and lockNow's catch in ui/lock.js:73-74 say 'storage is full' only for QuotaExceededError); seal-fails-above-125kb (kbUpload, features/kb.js:32-35, returns its error; adding says the file is on this device only, and the project's file list marks files not yet uploaded, :38, :61); editor-edits-lost-after-sync (the agent menu council.js:283-284 writes a.model on the captured agent: use setAgents(S.council.agents.map(x => sameAgent(a)(x) ? { ...x, model: key } : x)); every stored agent gets an id when the settings load, core/settings.js:32); import-accepts-any-messages (isChat checks that each message is an object with an array content; the delete-pending loops at sync.js:119 and lock.js:87 skip non-objects); test:p0-model-predates-sealed-sync (a model of today's page next to ed2a796's, and the 'today' tests run against both). Trash: feature:SYNC:trash.trash-routes (api/lib/trash.js, the 30 s tick at api/server.js:74) and trash.restore (features/trash.js, a Trash row on the Data controls page of features/storage-page.js).

What the GUI waves changed that you must know. 1a sealed-sync: seal.js b64 in 32 KB pieces (6ab4ed2), mergePasswords, news taken before a push of changed settings, lockSeen and the relock path (sync.js:141-150, 1cb7f37). 1a foundation: the settings save rule (c845875, 3b32621: a field saves only what was typed), the settings-replaced flag for an echo (f1d43ae; main.js:101), takeNews stops while locked (f381885). 2a: environments are looked up by id (envById, envNow at sandbox/tool.js:56; fix-2a-computer); agents are saved by id through setAgents (a29fc50, council.js:183-202); fix-2a-agents-services lets an agent whose model is gone answer on the chat model. 2b data: features/storage-page.js (Storage and Data controls as rows), ui/syncstate.js (the e-mail with the state of sync and Sync now), the Sign out row and its confirm (ui/events.js:93-106): put Trash and the sync asides there. 2b look: confirmDialog has danger, alt and cancel (ui/toast.js), toasts show inside the top-most open dialog, #thread has aria-busy during a reply. 2b vault page: Settings › Passwords & keys (features/vault.js) on core/passwords.js; passwords are only kept encrypted, and turning encryption off deletes them on all devices (ui/lock.js:56-68): the settings merge must carry that delete. 2b tasks: features/tasks.js; fix-2a-tasks-port (not merged yet) makes every task change load the list as the server has it and change only that task by id (93b8062), and edits api/lib/tasks.js for sameSchedule (39d5199): the merge of task results into a busy chat builds on that.

Wave 3 and 4 fixes to keep, not redo: modes (settleStep and editPlan by id in plan.js, compare answers by id), topbar-canvas (canvasSave by chat id, renderThread keeps an open edit box), tools-prompts (makeImage writes by id), replies (saves during a reply, writeChatsLocal mid-stream, retry versions on the pending message, msg.unfinished), vault-lock (an unlock dialog that cannot be dismissed, enableLock writes before it assigns, a missing vault keeps sync paused and points to Forget this device: replace that with forgetSynced(), meta since 0, sig {}, set '', proj '' before SYNC.resume(), so the chats come back from the server), sweep (labels saved by id in ui/search.js, __sl.chats a live getter). Tests: api/test, test/unit (simulators and mutants), the 9.6 browser tests as new test/ui/sync-*.test.js (sync-echo, sync-lock, sync-storage with a 6 MB text attachment, sync-trash), the 9.7 upgrade tests. Leave test/ui/lib.js alone (the sweep and SECURITY-RENDER change it).


Hand-offs from fix-2a-lock-secrets (merged before wave 3; notes in ux/build/merge-2a/fix/lock-secrets/): (a) the lock can still be dropped through the readable settings: whoever can write them without the passphrase (the server, or a stale device) removes 'lock', and takeSettings then calls lockOff and leaveVault, so every device keeps and sends its data unsealed from then on. Together with lock-dropped-by-stale-device: a device accepts 'encryption turned off' only with a proof sealed under the vault key (written by turnLockOff with the old key), and otherwise keeps the lock and asks; PUT /settings keeps the stored lock unless the request proves the change. (b) A device that never synced can join an account whose server vault was replaced by one an older version sealed, without addresses, next to changed readable addresses: it takes those addresses, as it has no other source; bind the readable addresses to the passphrase (the same proof). (c) The secrets set aside at a relock live only in memory, so a reload before unlocking loses keys that existed only on this device: keep them sealed under the old key until the unlock. Tests first in test/unit/sync-merge.test.js and test/ui/vault-safety.test.js.
### SECURITY-RENDER: What a reply or a preview may load and reach: sanitizer, page policy, library hashes, Python in its own origin

Size L. Depends on: tools-prompts, vault-lock, sweep.

Files: web/app/ui/markdown.js; index.html (the policy meta at the top of the head; integrity on the four library tags at :1241-1244); web/app/files/libs.js; web/app/chat/system.js (LIBS); web/app/features/visuals.js; web/app/features/python.js; web/app/ui/backup.js; web/app/core/message.js; web/app/ui/editor.js (field lookups); test/ui/lib.js (cdn()); new test files.

- `md-id-clobbering`: Reply HTML keeps id, style, class and form controls: it can rewrite settings on Save, block the composer and cover the app
- `remote-pictures-leak`: Pictures and CSS URLs in a reply are fetched at once: chat data can leave without a click
- `preview-reaches-outside`: The live preview of model HTML starts by itself and can send data out by navigating its frame or through WebRTC
- `preview-escape`: A preview can send chat data out and show a foreign page: navigation is not blocked, and the policy can be switched off
- `old-sanitizer-no-sri`: The sanitizer is an old release with published bypasses, and no CDN script has an integrity hash
- `dompurify-outdated-no-sri`: Model output is sanitized by DOMPurify 3.0.6, which has published bypasses; the CDN scripts have no integrity check
- `import-accepts-any-messages`: Importing a chat file with unexpected message shapes breaks search, the chat, or every later page load
- `python-worker-has-page-origin`: "Run" executes model-written Python with the user's whole Sleutel session, and with internet
- `python-runs-mixed-and-vanish`: Python output lands under the wrong block when two run at once, and saved results disappear when the thread is redrawn
- `rerender-cost`: Every redraw parses, sanitizes and highlights the whole chat again; streaming re-renders the whole reply each frame

Makes what the model writes safe to draw. Lines of solid 963d60b; tools-prompts already put the preview policy first in visDoc.

(1) md-id-clobbering + remote-pictures-leak: mdToHtml (ui/markdown.js:28-31) runs DOMPurify with its default config, so ids, names, forms, style and remote pictures survive: an id can shadow a document-wide lookup ($('ed-' + id) in ui/editor.js valueOf, $('input')), and a picture from any host tells it who reads the chat. Give DOMPurify a config (USE_PROFILES html; FORBID_TAGS style, form, input, button, textarea, select, option, label, dialog, video, audio; FORBID_ATTR style, id, name, for; class only as language-* on code; task checkboxes as text); turn an img whose src is not data: or blob: into a 'Load picture from <host>' button; look the editor's fields up inside its dialog.

(2) A Content-Security-Policy meta first in the head of index.html: img-src 'self' data: blob:; media-src 'self' data: blob:; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'. Walk every page of the app under it on the test stack (the app's own pictures are data: or blob:).

(3) preview-reaches-outside + the navigation half of preview-escape: previews start without a click (features/visuals.js:126) with sandbox='allow-scripts' (:83), and VIS_CSP (:26) cannot stop navigation or WebRTC. Start html and svg previews with sandbox='allow-same-origin' only and switch to 'allow-scripts' alone on a 'Run scripts' click, never both; frame-src 'none' refuses navigation; correct the note at :224 ('cannot reach the internet or your data').

(4) old-sanitizer-no-sri + dompurify-outdated-no-sri: the four library tags (index.html:1241-1244: marked 4.3.0, DOMPurify 3.0.6, highlight.js 11.9.0, jszip 3.10.1) and LIBS in chat/system.js (pdfmake, pptxgenjs) load without integrity. Take the current DOMPurify 3.x from cdnjs, add integrity and crossorigin='anonymous', and keep the hashes next to the URLs so files/libs.js loadScript sets them; test/ui/lib.js cdn() must then answer with access-control-allow-origin.

(5) python-worker-has-page-origin + python-runs-mixed-and-vanish: features/python.js:105 starts a blob worker with the page's origin (it can read storage and call the API with the person's cookie). Run it inside an iframe sandbox='allow-scripts' made with srcdoc, with a policy that allows only cdn.jsdelivr.net (Pyodide), blob: and 'wasm-unsafe-eval', relayed by postMessage; one run at a time with handlers bound per run (one shared worker at :40, onmessage replaced by each run at :111); look the chat and message up by id when a result arrives (:121).

(6) import-accepts-any-messages, the import part: importChats (ui/backup.js:14-23) keeps any chat with an id and an array of messages: keep only object messages with role user or assistant, turn string content into a text block, drop chats left empty and say what was skipped; core/message.js rawText and plainText skip what is not a block. (The isChat check and the loops in sync.js and lock.js are SYNC's; core/chats.js:12 is SEND's.) (7) rerender-cost: bounded caches in markdown.js (text to sanitized HTML, language and code to highlighted HTML) and no hljs.highlightAuto (:78).

Tests first: a reply with a remote picture, a form and id='input' draws with no request outside and no element with that id; a preview cannot navigate the page or open a frame; Python cannot read localStorage; an import with a string message and a null message keeps the rest and names what it skipped; redrawing a 200-message chat calls no highlightAuto.

### MASK-AFTER: Privacy mask: linear masking, names checked to the end, a panel of what is hidden

Size L (with the round-4 hand-offs). Depends on: fix-mask, modes, app-pages and vault-use (both change sandbox/tool.js first).

Files: web/app/features/mask.js; new test/unit/mask-*.test.js; new test/ui/mask-panel.test.js.

- `mask-quadratic`: The mask freezes the page for seconds on every send once a chat holds a few thousand private values
- `mask-name-check-fails-open`: When the local name check fails or is cut short, real names are sent and the step says 'Nothing private found to mask'
- `test:step-texts-three`: Step texts that say the wrong thing in three cases (wording, not pinned by a test)
- `feature:MASK:mask-panel/panel`: Per chat a panel of placeholders and real values, with "Do not hide this" and "Also hide..."
- `feature:MASK:mask-panel/as-sent`: "What the model received": the last request of the chat as the cloud model got it

After fix-mask and modes (mask.js is modes' in wave 3; a later mask fix round, if any, goes first too). Lines are those of fix-mask 9d9723b.

(1) mask-quadratic: maskText (:186-197) rebuilds the reverse map, counts placeholders per kind over all keys and splits the text once per known value on every call, and maskMessages (:200) calls it for every string of a request. Keep per chat, next to chat.maskMap, the reverse index, a counter per kind and one alternation RegExp of the known values (escaped, longest first), rebuilt only when the map grows, and replace the known values in one pass.

(2) mask-name-check-fails-open, what fix-mask left: namesFrom (:209-219) asks for at most 400 tokens and listIn (:220-226) needs a closing ']', so a long list that is cut off counts as useless and the text stays unread for good. Keep the complete strings of a cut-off list as names found, and leave the text unread for the rest; the step says 'Names not checked' instead of 'Nothing private found to mask' when nothing could be read.

(3) test:step-texts-three, part 1: maskFiles (:53-75) says 'probably a scan' also when the PDF reader could not load (the catch around pdfText leaves the text empty): say 'the PDF reader could not be loaded' then. (Parts 2 and 3 are in chat/send.js: SEND.)

(4) feature:MASK:mask-panel: openMaskPanel(chat), opened from the mask pill's menu (openMaskMenu, :227; an entry in the chat menu goes under Lines for the merge), lists chat.maskMap with 'Do not hide this' (a chat.maskKeep list that maskText skips) and 'Also hide…' (adds to chat.maskWords), from the next message on; real values only on this device. as-sent: keep the last masked texts of each request in memory (a WeakMap per chat, filled in maskMessages and maskText, never synced) and show them in the panel.

Tests first: masking a 200-message request with 300 known values takes time linear in its length (a unit test with a generous bound); a cut-off answer that lists two names and part of a third keeps the two; a blocked PDF reader gives its own step text; the panel lists, keeps and adds values.

Hand-offs from the privacy-mask round 4 (a read-only check of solid f5f1db0, after the four mask rounds were merged; the findings in full, with evidence, are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/mask-findings-4.json; probes, logs and the diffs the checkers tried are in ux/build/fix-mask/check4-leaks/ (fix-tried.diff, zz-check4-leaks.test.js) and check4-regressions/ (try-fix-giveup.diff, try-fix-instructions.diff, check4-regressions-new.test.js)). They come first in this package, before (1)-(4), and widen its files: web/app/sandbox/tool.js and web/app/features/python.js (leaks4-1), web/app/features/projects.js and web/app/ui/settings.js (regressions4-2, -3), web/app/ui/backup.js (regressions4-4), and the tests named there. leaks4-0, regressions4-0 and regressions4-1 are one cause, brought in by round 3 (d056129): a text the local model twice gave no usable list for counts as read, so its names go out unmasked from then on while the step says "Nothing private found to mask"; they replace the "what fix-mask left" part of (2). leaks4-1 changes a tested design (sandbox-chat.test.js expects the real value in the sandbox, mask-leaks.test.js a held-back picture there): under the mask the sandbox works on the placeholders and on the masked files, and the step says so; the person turns the mask off for a command that needs the real values.

- `regressions4-0` (must) web/app/features/mask.js: readForNames (the done() callbacks of message / ownThings / otherThings, and tries / tried / givenUp) and readFiles (second useless answer -> namesUpTo, then namesRead = true). Came in with d056: A text that the local model twice answers in words instead of with a list is now marked like a text that was read: m.namesRead = mark, S.maskSeen[mark] = [], the mark in chat.namesSeen, and namesRead = true on a file block. The mark does not record which local model gave up. When the person loads a better local model (the fix the warning points to), that text is never read again. That holds in the session, after a reload, and for your own texts also on other devices, because S.maskSeen syncs (this last part is read from the code, not probed). The step then says only 'Nothing private found to mask' and the reply is saved masked:true, so the leak gives no sign. For a remembered fact or a file this is a pure regression: both probes pass at a79c63b and fail at f5f1db0. For a message, a79c63b also let it out in that session, but it warned on every turn and kept nothing. Smallest cure the checker tried: In web/app/features/mask.js, tie a give-up to the local model. Change tried to `(chat, text) => chat.id + ' ' + routerModel() + ' ' + textMark(text)`. In readForNames add `const model = routerModel(), upMark = mark => textMark(model + ' ' + mark);` and change each done to done(up), which stores upMark(mark) for a text it gave up on: message `m.namesRead = up ? upMark(mark) : mark`; own text `if (up) th.mark = upMark(th.mark)` before ownRead.push(th); other texts `fresh.push(up ? upMark(mark) : mark)`. unread also drops `m.namesRead === upMark(textMark(namesText(m)))`, ownThings and otherThings skip either mark, and ownNow and now hold both marks. In readFiles, add `model = routerModel()`, skip `b.namesRead === true || b.namesRead === model`, set `b.namesGaveUp = true` on the second useless answer, and finish with `b.namesRead = b.namesGaveUp ? model : true` and delete b.namesGaveUp. Trie
- `regressions4-1` (must) web/app/features/mask.js: readForNames, failure branch `things.forEach(th => { if (givenUp(th)) th.done(); })`. tries counts per text (tried = chat.id + ' ' + th.mark), not per piece, and partsOf has no idea of a piece t: A message longer than one piece (PART 6000) is taken as read as a whole once the text has two useless answers. Those answers may both be for one piece while another piece was never answered: it failed with a server error, or, by code, timed out ('slow' breaks the loop after the first piece has already marked the message; not probed). The unread piece then goes out unmasked on every later turn, also once the local server works again. The step says 'Nothing private found to mask', the replies are saved masked:true, and namesRead survives reloads. At a79c63b the same text went out, but every step warned and nothing was kept. Smallest cure the checker tried: In web/app/features/mask.js, count tries per piece and finish a text only when every piece is read or given up. Use `givenUp = text => (tries.get(tried(chat, text)) || 0) >= TRIES` with tried keyed on the piece, and `parts = groups.flatMap(g => partsOf(g, givenUp))`. partsOf(things, skip) drops given-up pieces, sets `th.left = ps.length; th.up = ps.length < all.length`, and calls th.done(true) when no piece is left. A useless answer increments the count per b.text. Replace the failure-branch forEach with `part.bits.forEach(b => { if (givenUp(b.text)) { b.th.up = true; if (--b.th.left === 0) b.th.done(true); } })`, and on success use `if (--b.th.left === 0) b.th.done(b.th.up)`. This is in the same trial diff and was verified the same way. P3 passes: on turn 3 the step is 'Masked 1 private value | 1 new', maskWords is ['Sofie Janssens'], and the last request has no 'Sofie Janssens'.
- `regressions4-2` (should) web/app/features/projects.js: deleteProject, and editProject onSave. Only features/memory.js calls forgetSeen.: Deleting a project, or changing its name or instructions, keeps the names the local model found in its text in S.maskSeen. These are synced settings: on every device, and readable on the server while encryption is off (sealed while it is on). They stay until 1000 other texts push them out. Task (b) asks that deleting a project forget what was found in it. Smallest cure the checker tried: In web/app/features/projects.js, import forgetSeen from './mask.js' and saveSettings from '../core/save.js'. Add `const projectText = pr => [pr.name, pr.instructions].filter(Boolean).join('\n')`, built the way chat/system.js ownTexts builds it. In deleteProject call `forgetSeen([projectText(pr)]); saveSettings();` before saveProjects(). In editProject onSave use `if (pr) { const was = projectText(pr); Object.assign(pr, v); if (projectText(pr) !== was) { forgetSeen([was]); saveSettings(); } }`. Tried: P1 passes ("maskSeen":{} here, and the server settings no longer hold the name), and the arch test accepts the import.
- `regressions4-3` (should) web/app/ui/settings.js: bindStaticFields, the fSystem set ('Instructions for every chat'). By code, without a probe, the same gap is in features/skills.js (onSave, onDelete) and features/council.js (S.council.agents = li: Changing your own instructions keeps the names the local model found in the old text in S.maskSeen: synced settings, readable on the server while encryption is off. Skills and agent roles are also your own texts, read the same way, and nothing forgets them either. Smallest cure the checker tried: ui may not import features, so go through core/events.js. In web/app/ui/settings.js use `set: v => { if (v !== S.system) emit('own-text-gone', S.system); S.system = v; }`. In web/app/main.js import forgetSeen from './features/mask.js' and add `on('own-text-gone', t => forgetSeen([t]));`. The bindField commit saves the settings. Tried: P1b passes through the UI with this change and fails without it (try-fix-instructions.diff). Add the same one-line forgetSeen call in skills.js for `${k.name}\n${k.instructions}` on delete or change, and in council.js for `${a.name}\n${a.role}` of agents that are removed or changed (not tried).
- `regressions4-4` (nit) web/app/ui/backup.js: exportChats. The cause is features/mask.js readForNames, whose `own.forEach(p => keepNames(chat, had[textMark(p)] || []))` copies names from your own texts into every chat's maskWords, and from ther: With encryption on, the chats export, a plain JSON file, carries in each chat's maskWords and maskMap the names the local model found in sealed own texts (remembered facts), also in chats where the name is never written. The fact itself is not in the export. The same chat fields keep the names after the fact is forgotten or the project deleted, so with encryption off they stay readable on the server in each chat. Smallest cure the checker tried: In exportChats, keep per chat only the maskWords and maskMap entries that occur in that chat's messages. For example: `const t = JSON.stringify(c.messages).toLowerCase();`, then `maskWords: (c.maskWords || []).filter(w => t.includes(w.toLowerCase()))` and `maskMap: Object.fromEntries(Object.entries(c.maskMap || {}).filter(([, v]) => t.includes(String(v).toLowerCase())))`. The importing device reads its own texts itself. Do not drop the fields entirely: replies saved with names put back and masked:true are not read again after an import. Not tried.
- `leaks4-0` (must) web/app/features/mask.js: readForNames (the `typeof got === 'string'` branch, `things.forEach(th => { if (givenUp(th)) th.done(); })`), readFiles (`b.namesUpTo = i + 1; continue;` after b.namesTried), listIn (accepts onl: Round 3 (R2, R3 and R5, commit d056129) changed what happens when the local model twice gives no usable list for a text. The text now counts as read with no names. It keeps a read mark (message namesRead, S.maskSeen[mark] = [], chat.namesSeen, file namesRead = true), and the note 'gave no usable answer' was removed. listIn accepts only a JSON array of strings. These answers therefore all count as 'no usable answer': names in single quotes (['Sofie Janssens']), a Markdown or numbered list, a JSON array of objects, a list cut off at the answer limit, and a refusal. After two such turns the text is marked as read. From then on it goes out as written with no note: in every later turn, to every other service, and in every new chat on every device. The last part applies to your own texts (instructions, memory, project, skills, agents), because S.maskSeen is synced. The step then says only 'Not Smallest cure the checker tried: Tried, in mask.js only (check4-leaks/fix-tried.diff). Two changes. (a) listIn also reads these shapes: arrays in single quotes; arrays of objects (their name, value, text or entity field); the complete items of an array cut off at the end; and, when there is no [...], Markdown or numbered list lines, leaving out 'none' and similar. namesFrom still keeps only what stands in the text. A loose list of which nothing stands in the text gives 'useless'. A cut-off list returns its names with cut: true. readForNames and readFiles then call keepNames(chat, got) and treat the answer as 'useless', so the text stays unread. (b) A text given up after TRIES gets a given-up mark instead of a read mark: namesRead = '~'+mark, S.maskSeen[mark] = null, '~'+mark in chat.namesSeen, or b.namesGaveUp on a file. In readForNames: th.gaveUp() replaces th.done(); ownThings filters on `!(mark in had)`; otherThings 
- `leaks4-1` (should) web/app/sandbox/tool.js sandboxTool (`const command = unmaskText(chat, String(c.input.command || ''))` at ~120; `all = runFiles(chat)` at ~150; masked() at ~184) and web/app/features/python.js runFiles: Under the mask, the sandbox computer puts the real values back into the service's command before it runs. It also runs on the user's real files, including pictures and PDFs that the mask holds back from the service (the step says '1 file not sent'). Before the output goes back to the service, the local model reads it and maskText masks it, but that only catches values written out as text. A command that prints a value in another form (base64, rev, od, xxd, a hash) hands the private value to the service, and a held-back picture comes back whole. This breaks the menu's promise that images are not sent while the mask is on. With internet on, which is the default, a command can also send the real files to any host. Smallest cure the checker tried: Tried (fix-tried.diff). Under maskOn, sandboxTool runs the command as the service wrote it, with its placeholders; the step still shows unmaskText of the command and of its output. Files go up as runFiles(chat, t => maskText(chat, t)). New optional `hide` argument to runFiles: text files and file names are masked, no picture or PDF bytes are sent, and a PDF read on the device goes as its masked text, name.txt. sandboxDownload puts the real values back into a text file that holds placeholders. Result: L3 got "4p+mTkFNRS0x4p+n", the base64 of ⟦NAME-1⟧. L4 got the base64 of 'Call ⟦NAME-1⟧ at home about the lease.\n' and 'No such file' for photo.png (run3-after-sandbox-fix.txt). This reverses two tested designs: sandbox-chat.test.js:417 expects the sandbox to get 'echo to anna@example.com' (now 'echo to ⟦EMAIL-1⟧'), and mask-leaks.test.js:322 expects the held-back picture to be in the sandbo
- `leaks4-2` (should) web/app/features/mask.js writtenAs / namesAs (called from namesFrom): namesFrom keeps a name the local model lists only where its letters stand in the text in the same order. writtenAs ignores case but not the marks on letters. When the local model writes a name without those marks, as many do, the name is dropped. The reading still counts as complete: the message is marked read and the reply masked: true. The names are therefore never looked for again, and the step says 'Nothing private found to mask'. Smallest cure the checker tried: Tried. writtenAs folds both the name and the text: NFD with combining marks removed, plus a FOLD table (ß→ss, ł→l, ø→o, đ→d, æ→ae, œ→oe, ı→i). It keeps a map from each folded character back to its place in the text, and returns each match as the text writes it. Result: 'say: Write to ⟦NAME-3⟧, ⟦NAME-2⟧, ⟦NAME-4⟧ and ⟦NAME-1⟧ about the lease.', with the step 'Masked 4 private values | 4 new'. The round-3 writtenAs tests (underscores, curly apostrophe, soft hyphen, line-end hyphen) still pass.
- `leaks4-3` (nit) web/app/features/mask.js namesFrom / NAMES_PROMPT (leaks3-6): leaks3-6 is closed only by the prompt. If the local model lists the full name but not the surname on its own, every 'Janssens' that stands alone still goes out next to the masked full name. Smallest cure the checker tried: Not tried. In namesFrom, after `found`: for each found name of two or more words, also keep its last word when that word is capitalised, has at least three letters (/^\p{Lu}\p{Ll}{2,}$/u) and stands as a whole word somewhere else in the text (src with the full name taken out). The test leaves out suffixes such as 'NV' or 'BV'.
- `leaks4-4` (nit) web/app/features/mask.js readForNames (`if (!S.mask.detect || !ready('local')) { if (signal) missed.add(signal); return ''; }`) and the mask step in web/app/chat/send.js: With the mask on but no local model set up, or with 'Let your local model spot names' off, only the patterns and your own words are used. Yet the step under a message that holds an obvious name says only 'Nothing private found to mask'. It does not say that nothing looked for names. Smallest cure the checker tried: Not tried. Return a note there instead of '', for example a WHY key 'off' through noteOf: 'no local model looks for names, so only the built-in patterns and your own words were used'. The reply is already marked unread through missed. The steps in tests that run the mask without a local model would gain this reason.

### MATH-TABLES: Formulas and tables in replies

Size L. Depends on: SECURITY-RENDER.

Files: web/app/ui/markdown.js; web/app/files/libs.js; web/app/files/xlsx.js; new test files.

- `feature:SECURITY:math-tables`: Formulas shown as math (KaTeX), and tables you can take along (Copy as tab-separated, Download as Excel)

Build feature:SECURITY:math-tables as specified, on SECURITY-RENDER's sanitizer config and page policy: formula placeholders outside code before marked, KaTeX after the sanitizer, loaded from cdnjs on first use with integrity through files/libs.js; the source in a code span when KaTeX cannot load; '$5 and $10' stays text; a table bar from wrapTables (ui/markdown.js:38) that copies and downloads the table through files/xlsx.js.

Tests: unit tests of the placeholder pass (money, code spans, escaped dollars); a browser test of one formula and one table with the CDN blocked and allowed.

### SANDBOX-AFTER: The Computer after the GUI work: approval, private chats, risk patterns, step texts and conveniences

Size L. Depends on: vault-use, app-pages, RUNNER-QUEUE, SECURITY-RENDER, fix-2a-tasks-port.

Files: web/app/sandbox/tool.js; web/app/sandbox/risk.js; web/app/sandbox/settings.js; web/app/sandbox/api.js; web/app/sandbox/menu.js; web/app/sandbox/envs.js; web/app/sandbox/editor.js; web/app/sandbox/terminal.js; web/app/ui/steps.js; web/app/ui/step-lines.js; web/app/ui/modes.js; web/app/features/private.js; web/app/features/python.js (runFiles names); api/lib/sandbox.js; api/lib/audit.js; index.html (CSS under its own marker); test/ui/sandbox-chat.test.js; test/ui/computer-page.test.js; test/ui/sandbox.test.js; test/unit/risk.test.js; test/unit/step-lines.test.js; test/unit/allow-prefix.test.js (new).

- `approval-prompt-hides-start`: The approval prompt hides the start of a long command and is not announced
- `private-chat-traces-on-server`: A private chat with the Computer on leaves its commands and its sandbox on the server
- `risk-patterns-miss-common-forms`: "Risky" does not see everyday forms of the commands it names
- `test:head-counts-not-run`: The line above the steps counts commands that did not run as run
- `test:name-differs-in-sandbox`: An attached file has another name in the sandbox than the model is told
- `test:cutoff-not-in-step`: When the server cut the output of a command off, the step in the reply does not say so
- `test:internet-toggle-drops-files`: Turning the internet off or on in Settings throws the files of the chat's sandbox away without telling the user
- `test:no-sandbox-but-offered`: On a server without a sandbox Sleutel offers the computer as if it works
- `feature:SANDBOX:conveniences/allow-host`: "Allow <host>" on a step whose hosts the network list refused
- `feature:SANDBOX:conveniences/lasting-approval`: "Always allow commands that start with <prefix> in <environment>"
- `feature:SANDBOX:conveniences/why-replaced`: The step and the tool result say why the sandbox was replaced (replaced: { reason, jobs })
- `feature:SANDBOX:conveniences/activity`: Activity log: the whole command on a click, filters by environment and chat, a link to the chat

Lines of solid 963d60b; app-pages (wave 3) and vault-use (wave 4) edit sandbox/tool.js, envs.js, editor.js and terminal.js first, and fix-2a-tasks-port (3b5c8d4) edits sandbox/settings.js and computer-page.test.js (the focus return after a redraw), so find code by name.

(1) approval-prompt-hides-start: the question before a command sits in a step body capped at 280 px and scrolled to its end (ui/steps.js keepScroll), so a long command hides its start. A step that asks opens at the top without the cap (.step-body.is-asking, its pre at most 50vh), .cmd-ask gets role='alert', and the focus goes to Run when nothing else had it.

(2) private-chat-traces-on-server: dropPrivate (features/private.js:10-15) leaves the chat's sandbox, and the audit log keeps its commands (api/lib/audit.js). Stop and wipe the sandboxes of a private chat that goes (sbxCall('stop', { box, wipe: true })), send private: true with its runs (tool.js), and have api/lib/sandbox.js pass it on and audit.js leave out cmd and chat for it.

(3) risk-patterns-miss-common-forms: RISKS (sandbox/risk.js:7-13) miss git -C <dir> push, curl --json, -d, -F and -T, and rsync or scp to a host, and they flag 'http' followed by '.'. Take the brief's patterns; riskOf also flags rm -r of the environment's workdir.

(4) step texts: test:head-counts-not-run (ui/step-lines.js commands() counts as ran only steps with an exit code; 'failed to start' and 'stopped' apart), test:cutoff-not-in-step (tool.js keeps cut: !!r.cut and drawCommand says 'The server kept only the first part of the output'), test:name-differs-in-sandbox (runFiles in python.js keeps letters and digits of every script, and the first result that sends a renamed file says so), test:internet-toggle-drops-files (toggleInternet, sandbox/settings.js:84, asks first while sandboxes of the default environment run), test:no-sandbox-but-offered (sandboxReady in sandbox/api.js also needs a good status from sbxLoad(); the Computer menu and the pill in ui/modes.js say why it is off).

(5) conveniences: allow-host ('Allow <host>' under a blocked command, saved to the environment by id), lasting-approval (prefixes in e.allow, checked with a matcher next to risk.js before asking, listed and removed in sandbox/editor.js), why-replaced (RUNNER-QUEUE's 'replaced' field as a 'Note:' line and in the step), activity (openSandboxLog, sandbox/settings.js:274: the whole command on click, filters by environment and chat, 'Open chat'); and RUNNER-QUEUE's place in the queue in the step and the terminal.

Make the matching todos of sandbox-chat.test.js real (runner tests); unit tests for risk patterns, the allow matcher and step-lines.


Hand-offs from RUNNER-QUEUE (merged into solid as 63a6685; ux/build/runner-queue/REPORT.md, "Hand-offs to SANDBOX-AFTER"; app-pages already corrects the two wordings in tool.js in wave 3): (a) show r.replaced { reason: room|settings|idle|disk|gone, jobs } on the answer that ends a command, also in the setup-failed branch of sandbox/tool.js, and keep it across the loop on resend and setup running/ready (`if (r.replaced) replaced = r.replaced;`); the jobs are names the sandbox user chose: escape them; (b) show it in sandbox/terminal.js too; (c) features/services.js runs the harness probe with session 'terminal', the session of the terminal without a chat, so the probe takes a note meant for that terminal: show it there too, or let the probe send a flag that api/lib/sandbox.js forwards and runner/lib/run.js honours; (d) the install log can now end with '... in use by sandboxes or being installed.' and a waiting answer carries place (1 = next) with the log 'Waiting until the software of other environments is installed. This one is number N in line.': show the place in the terminal and the step. Tests first in sandbox-chat.test.js and the runner unit tests.
### SEND: Replies that survive busy services, pauses and cut-offs: retries, rounds, Continue and costs

Size L. Depends on: SYNC, replies.

Files: web/app/chat/send.js; web/app/chat/api.js; web/app/chat/stream.js; web/app/chat/router.js; web/app/chat/versions.js; web/app/chat/formats/anthropic.js; web/app/chat/formats/responses.js; web/app/chat/formats/completions.js; web/app/core/chats.js; web/app/ui/message-parts.js; web/app/features/costs.js; web/app/features/notify.js; web/app/features/council.js (askOnce only); web/app/main.js; test/unit/formats.test.js; test/ui/replies.pinned.json (named scenes only); test/ui/send-rounds.test.js (new).

- `busy-mid-tools`: A 429 or 529 (or a third connection drop) during a command session ends the reply; Retry runs every command again
- `responses-truncated`: An OpenAI Responses stream that is cut off is saved as a finished reply
- `think-steps-merged`: On chat-completions services, thinking from separate command rounds is glued into one step
- `pause-after-tools`: A paused search turn is not continued once the reply has used six command rounds; the reply just stops
- `stale-brief`: Extreme saving keeps and sends notes about messages that were edited away or belong to another version
- `test:two-user-turns-after-stop`: After a reply that was stopped before it had any text, the next request has two user turns in a row
- `stream-repaint`: While a reply streams, the whole text is parsed again and the DOM rebuilt on every frame; long replies stutter
- `test:step-texts-three`: Step texts that say the wrong thing in three cases (wording, not pinned by a test)
- `feature:SEND:continue`: An interrupted reply is kept and can be continued, a silent stream is noticed, and a hidden tab says when a reply is done
- `feature:SEND:costs`: What a reply costs, a budget that is a cap, and prompt caching for Claude
- `import-accepts-any-messages`: Importing a chat file with unexpected message shapes breaks search, the chat, or every later page load

After SYNC, which edits nameChat in send.js. Lines of solid 963d60b; replies (wave 3) changes send.js first (saves during a reply, retry versions, the started flag, usage summed in the adapters), so find code by name.

(1) busy-mid-tools: an error with a status is never retried (send.js:205-207) and the drop count serves the whole reply (:194, :209). For 429, 503 and 529 wait retry-after (kept by apiError in chat/api.js) or 2, 6 and 15 s, show 'The service is busy, trying again', rewind and repeat only that round. (2) responses-truncated: formats/responses.js says complete() is always true, so a Responses stream that just stops counts as a whole reply: set ended only on response.completed or response.incomplete, reset it in answer() and rewind(); the drop path of send.js then applies (formats.test.js :75 and :438 and the pinned scene change: name them). (3) think-steps-merged: completions.js answer() does not close the thinking step, so the thoughts of two rounds merge (formats.test.js:369 and its pinned scene change).

(4) pause-after-tools: wire.paused() && round < 6 (:229) also counts command rounds: count pauses on their own and at the limit keep stopReason 'pause_turn' with a note next to cutOffNote that offers Retry and Continue. (5) stale-brief: chat.brief (router.js:60-69) is reused after an edit or a version switch (versions.js:7 setTail): store a fingerprint of the summarised lines and rebuild when it differs (or delete chat.brief in setTail). (6) test:two-user-turns-after-stop: messagesOf (formats/anthropic.js:6, completions.js:6, the same in responses.js) drops an empty stopped reply, so the next request holds two user turns in a row: keep an assistant turn such as '(stopped before an answer)' or join the two user turns.

(7) stream-repaint: paint (send.js:81-94) rebuilds the steps box and renders the whole answer on every frame: time the last paint and wait three to four times that (at least one frame), and rebuild steps only when one changed (replies already redraws only the changed step row). (8) test:step-texts-three, parts 2 and 3: shortenHistory returns null both for 'too short' and for 'no saving' (router.js:59, :70) and send.js:133 says 'too short to shorten' for both; the mask count (:148-150) is taken before the system text is masked (:163).

(9) feature:SEND:continue (on replies' unfinished mark: why a reply stopped as msg.cutOff, a reply part with Continue and Retry, a watchdog in chat/stream.js readEvents) and feature:SEND:costs (prices by version, then family, with a cached price; three kinds of usage from every adapter; totals per reply and per chat; fix-2a-agents-services already counts the agents' requests under a reply). Also: ask and askOnce (chat/api.js, council.js:77) return the stop reason and can stream text to a callback, for CANVAS-VOICE; core/chats.js:12 skips messages that are not objects (import-accepts-any-messages).

Tests in a new test/ui/send-rounds.test.js on the pretend models (429 then an answer, a stream cut before response.completed, two thinking rounds, seven pauses, a stop during the first command and then a new message) and unit tests in formats.test.js.

### SMALL-SERVER: Scheduled tasks and shared links on the server: history, retry, model, expiry, refresh

Size L. Depends on: SYNC, fix-2a-tasks-port.

Files: api/lib/tasks.js; api/lib/schedule.js; api/lib/shares.js; api/lib/sharepage.js; api/lib/spend.js; api/lib/models.js; api/server.js; web/app/features/tasks.js; web/app/features/shares.js; web/app/ui/settings-pages.js; api/test/; test/ui/tasks.test.js; test/ui/shares.test.js (new).

- `feature:SMALL:tasks.editor`: Task editor: a model picker, day checkboxes and a time, a web search checkbox; free-text schedules shown converted or as they are with a warning
- `feature:SMALL:tasks.history`: The API keeps the last ten runs of each task; the row shows them; a failed last run marks the Automation tab
- `feature:SMALL:tasks.retry`: A run that fails on 429, 5xx or a time-out is tried once more a few minutes later; a run cut off by a restart runs again once
- `feature:SMALL:shares.expiry`: Shared links live a day, a week, a month or until stopped; an ended link answers 410 and the sweep removes it
- `feature:SMALL:shares.refresh`: 'Update link' puts a new copy of the chat under the same address; the link keeps its end date
- `feature:SMALL:shares.list`: The list of shared links shows when each ends and when it was last opened (counted without storing who)
- `memory-planted`: Any reply text with a ```memory block is stored without asking and becomes system text of every later chat and scheduled task

After SYNC (api/lib/tasks.js, api/server.js) and fix-2a-tasks-port, which has ported 63d7b56 (93b8062: every change loads the server's list and changes only that task) and the server part of 4d3f991 (39d5199: schedule.js sameSchedule, an unknown repeat is kept) and is not merged yet: build on what it lands and port only what it left. Commit the fx-SMALL history work first if it is still loose.

Tasks: tasks.editor (what is left of 4d3f991 is the model picker: a field with a chat's services and models in editTask, features/tasks.js, instead of the fixed model at :241 and :266 of solid, :258 and :292 on fix-2a-tasks-port), tasks.history (note() adds { at, took, tokens, error } to t.runs and keeps ten; GET /tasks answers them; the row lists them; settings-pages marks Automation when a task's last run failed), tasks.retry (on 429, 5xx or a time-out one retry about five minutes later; a task left 'running' without a live run runs once more at start; the retry replaces the failed entry and spend counts one run).

Shares: shares.expiry (POST /share takes a lifetime, a week for a new link; servePublic answers 410 with a short 'This link has ended' page; the 30 s tick, api/server.js:74, sweeps ended links), shares.refresh (PUT /share/:id by its owner keeps id and end; 'Update link' in the row), shares.list (lastOpened, written at most once a minute; the row says when it ends and when it was last opened).

memory-planted, the server part: the scheduled task's system text (api/lib/tasks.js:43-46) presents memory as notes about the person, as app-pages did on the page, and a task answer stores no memory block. Tests: api unit tests for each route and the retry timing (a fake clock), browser tests for the rows.

### UX-FEATURES: Command palette, a welcome on the empty start, and Undo for deletes

Size L. Depends on: SYNC.

Files: web/app/ui/palette.js (new); web/app/ui/shortcuts.js; web/app/ui/toast.js; web/app/ui/theme.js; web/app/ui/chat-menu.js; web/app/features/skills.js; web/app/features/prompts.js; web/app/features/connectors.js; web/app/features/memory.js; web/app/features/projects.js; index.html (#home at :1106, CSS under its own marker); new test files.

- `feature:UX:palette/palette`: Ctrl+K palette for chats, + menu actions, slash commands, Settings pages and the chat menu
- `feature:UX:palette/welcome`: A welcome for an account without chats
- `feature:UX:palette/undo`: "Deleted. Undo" for skills, prompts, connectors, memory items, projects and chats

After SYNC (chat-menu.js; a chat delete builds on SYNC's explicit delete list).

palette: a new ui/palette.js on the lists the app already keeps (setPlusMenu, setSlashCommands, setSettingsPages and the chat menu): a combobox with a listbox, arrows, Enter, and Esc that gives the focus back; opened from shortcuts.js, saying where the old Ctrl+K (search, shortcuts.js:49) went.

welcome: with no saved chat and the welcome not hidden, #home says where the data lives ('on this Sleutel server, signed in as <e-mail>' or 'in this browser') and offers starters (a file; the Computer only when the sandbox is installed; a project; Install when offered), with a way to hide it.

undo: one helper in ui/toast.js, undoable(label, remove, restore): remove at once, 'Deleted. Undo' for about 8 s, Undo puts the item back at its place; used for skills, prompts, connectors, memory items, projects and chats (chat-menu.js); a chat delete is made when the time is over or at pagehide. Tests: the palette by keyboard alone; the welcome at first start and gone after a chat; Undo for each kind.

### COMPOSER: The message box: drafts per chat, drop anywhere, files read right and checked

Size L. Depends on: SYNC, app-pages, sweep.

Files: web/app/ui/attachments.js; web/app/ui/composer.js; web/app/ui/events.js; web/app/ui/navigation.js; web/app/ui/install.js; web/app/ui/drafts.js (new); web/app/files/office-read.js (new); web/manifest.webmanifest; new test files.

- `xlsx-openpyxl-empty`: Excel files written by openpyxl or pandas are attached as empty sheets; dates arrive as serial numbers
- `composer-loses-input`: Enter while files are still being read sends the message without them; a paste from a spreadsheet drops the text
- `image-dimensions-unchecked`: Images that are small in bytes but very long on one side are sent unscaled; a provider that refuses them blocks the whole chat
- `storage-full-deletes-chats@COMPOSER`: A large text attachment stops local saving; the next page load deletes newer chats on the server
- `feature:COMPOSER:drafts-drop`: Nothing typed is lost, files can be dropped anywhere, Office files read better, and the phone can share into the app

After SYNC (events.js, local storage rules), app-pages (install.js) and the sweep (the window drop listeners, events.js:125-126). Lines of solid 963d60b.

xlsx-openpyxl-empty: the xlsx reader in ui/attachments.js needs Id before Target in a Relationship (:31) and name before r:id in a sheet (:32), so files written by openpyxl read as empty, and dates show as serial numbers. Move the office readers into a pure files/office-read.js (XML strings in, text out) that reads attributes in any order and turns date cells (cellXfs and numFmts of xl/styles.xml; 1900 or 1904 system) into ISO dates, with Node unit tests.

composer-loses-input: addFiles (attachments.js:78) paints the chips only when every file is read, and Enter sends meanwhile, so files and text go apart; a paste that holds a file drops the pasted text (events.js:114). Count the files being read (app.reading), show a chip per file at once, and keep Send and Enter waiting while app.reading > 0 (events.js and composer.js; send.js stays as it is); attach pasted files only when the clipboard has no text.

image-dimensions-unchecked: fitImage (attachments.js:61) keeps the original when type and bytes are fine, before decoding: decode first and keep it only when the longest side is at most 8000 px, else scale it down. storage-full-deletes-chats, the composer part: text put into a message is capped at about 1 MB (attachments.js:101-107, officeText too), with a note in the block and a toast.

feature:COMPOSER:drafts-drop: drafts per chat (text and files, kept on chat switch, new chat and reload through the core/local.js helpers, sealed or memory-only under the lock, dropped when sent or when the chat is deleted; navigation.js:13-14), drop anywhere with an overlay for files only, the office details (slides in order with notes, tracked changes marked), and a share_target in web/manifest.webmanifest read next to ?new in ui/install.js. Tests: unit tests of office-read; browser tests of drafts, drops, a 6 MB CSV and a 9000 px picture.

### BACKUP: A full backup and restore for the person

Size L. Depends on: SECURITY-RENDER, SYNC.

Files: web/app/ui/backup.js; web/app/features/storage-page.js; new test files.

- `feature:SECURITY:backup`: One backup of everything ('Download everything' zip) and 'Restore from backup' with a summary and a merge by id

Build feature:SECURITY:backup as specified, on SECURITY-RENDER's import checks (ui/backup.js importChats) and SYNC's Data controls page (features/storage-page.js): one zip with chats.json, Markdown per chat, attachments, projects with their files, settings (memory, prompts, skills, agents, connectors, environments, labels, appearance, prices) and the scheduled tasks from the API; keys and passwords only when ticked; restore shows what it will add or replace and changes nothing before it is confirmed. JSZip is already loaded by the page.

Tests: a backup read back by the restore gives the same data; a backup without keys holds none; a damaged zip changes nothing and says why.

### MULTI-COMPUTER: Several computers per chat, switched on per message (the owner's request)

The owner asked (10 Dec): "add so you can run prompts in different docker containers, it's not fixed to 1". The design,
read and attacked, is ux/build/multi-computer/DESIGN.md (1306 lines; sections 0-7, changes after the attack, open
questions with the defaults chosen). Its runner/API part (stop by chat, design 4.2) and its pure rules
(web/app/core/computers.js, design 2.2) are built now as the package mc-now (branch pkg-mc-now) and merged into solid
before phase 2. The page part is this package: design 6.3 (files) and 7 steps B1-B4 with its check lenses. Every
package between now and then reads design 6.4, which names the lines each of them must keep:
- SYNC (page part): take design 2.5's rule into the fieldKind table and its classification test; `computers` is not
  bumped into updatedAt. The server part needs nothing.
- MASK-AFTER: leaks4-1 applies to every computer the same way; keep the unmask (or not) of the command in one place in
  sandboxTool; add no other masking of the sandbox text in send.js (MULTI-COMPUTER moves it into tool.js); keep
  readForNames safe to call one after another for one chat.
- SANDBOX-AFTER: (a) allow-host saves to envKey(st.computer) when the step has it; (b) the private-chat cure stops with
  { session: chat.id, wipe: true } only when a fresh status names it: `const st = await sbxLoad(true); if (st &&
  Array.isArray(st.features) && st.features.includes('stop-chat'))` (decide on what sbxLoad(true) returns, not on
  sbxHas, which keeps the old list when the fresh /status fails); else every box the chat's replies kept (sandboxBox and
  computerOut); (c) commands() in step-lines.js stays a pure function of the steps; (d) a question's focus and
  role="alert" work with two questions at once; (e) openTerminal(e, chat) and sandboxTool(chat, prov, c, signal, queue,
  msg) stay callable as today; (f) owners() reads computerOut boxes too; (g) the stop line of api/lib/audit.js gets
  chat: fwd.session, left out for private chats; (h) lasting approvals must not skip design 1.10.1's question.
- SEND: one call site where a round's tool calls run (today send.js:255); the formats keep setting only st.command;
  prompt caching covers the whole system text, sandbox text included.
- MULTI-COMPUTER itself (from the mc-now recheck): pinOf as merged never pins a chat with a string envId, so B1 calls
  pinOf(chat, offer.keys) in place of tool.js's first-command `chat.envId` write, before anything writes envId, and
  removes that write.
- vault-use (wave 4, told already): secrets looked up by the environment of each command; MULTI-COMPUTER masks each
  output with every saved secret if vault-use did not.

### PERF-FIND: Search and redraws that scale: an index, keyed messages, and Find in a chat

Size L. Depends on: SYNC, COMPOSER, UX-FEATURES, topbar-canvas.

Files: web/app/ui/find.js; web/app/ui/search.js; web/app/ui/sidebar.js; web/app/ui/thread.js; web/app/ui/navigation.js; web/app/ui/events.js (the search input, :30); web/app/features/kb.js; new test files.

- `search-scans-everything-per-key`: Every keystroke in 'Search chats' rescans all messages of all chats
- `search-runs-on-every-key`: Search re-reads every message of every chat on each keystroke
- `full-scans-on-main-thread`: Search and project-file retrieval rescan all text on the main thread
- `rerender-everything`: Every re-render rebuilds the whole thread and reloads every preview; sync causes one within 30 s of each change
- `feature:PERF:find`: Find things back: a result opens at the matching message with marks, filters under the search box, and search in project files and memory

After COMPOSER (events.js, navigation.js) and UX-FEATURES (which decides what Ctrl+K opens). Lines of solid 963d60b.

search-scans-everything-per-key + search-runs-on-every-key: every key in the search box (ui/events.js:30) redraws the list, and findChats (ui/find.js:64) folds every message of every chat again: debounce by about 150 ms and cache the folded text per chat keyed by id and updatedAt. full-scans-on-main-thread: kbIndexed and kbSearch (features/kb.js:99, :104) score every passage for every word: build word-to-passages once per file, score only passages holding a query word, cap the query at the ~60 rarest words, and move it to a worker if it still blocks.

rerender-everything: renderThread (ui/thread.js:14-20) rebuilds every message on each redraw: keep the element of a message whose signature (text, steps, version, pending, speaking, images, runs, compare, error, usage, isLast) did not change; topbar-canvas already keeps an open edit box. feature:PERF:find: Find in a chat on top of that index: open at the hit with marks that survive a redraw, Enter for the next, Esc to close; a filter row (project, label, files, archived, dates) with a count.

Tests: a 500-chat list answers a typed word without folding unchanged chats again (a counter on __sl); redrawing without a change keeps the same message nodes and preview frames; Find goes from hit to hit and keeps its marks through a redraw.

### PLAN-AGENTS: Agents follow the route and the plan, and the plan says what it will cost

Size M. Depends on: SEND, SYNC, modes, fix-2a-agents-services.

Files: web/app/features/plan.js; web/app/features/council.js; web/app/features/costs.js (export a price helper); web/app/chat/send.js (the runCouncil line only); test/ui/mask-plan-agents.test.js; test/ui/agents-live.test.js.

- `agents-ignore-router-and-plan`: The agent panel runs at full price for trivial messages and again for every plan step
- `feature:PLAN:plan-cost`: Plans and agents say what they will cost and stop at a limit

After SEND (send.js, costs.js, askOnce) and fix-2a-agents-services (council.js). The part of agents-ignore-router-and-plan about a local route is fixed (a29fc50). Find code by name: council.js moves with fix-mask and fix-2a-agents-services.

Left: a cloud route to a cheaper model is ignored by agents without a model of their own (agentModel and seatsOf in council.js); agents get the whole system text with file, picture and code hints (runCouncil: systemText(chat, false, '')); every plan step runs the whole panel (send.js:155 runs runCouncil without a planNote check) and no menu gives the real count (plan.js:135-136 notes, 'Start' and 'Continue' at :118). Cure: with reply.routed 'cloud' an agent without its own model uses reply.provider and reply.model; a short agent system text; either skip the panel on plan steps or keep it and show the count (feature:PLAN:plan-cost: steps x (agents x rounds + 1), plus the plan request, on Start, Continue and the menu notes, with a price where it is known; new agents default to the service's small model; runPlan pauses at a request limit, default 40, or when the month passes the budget cap).

Tests: with routing to a cheaper cloud model the agents' requests use it; an agent's system text has no file or code hints; 3 steps with 3 agents x 2 rounds show and make 21 requests (22 with the plan request); a plan pauses at the limit and Continue goes on.

### CANVAS-VOICE: A canvas that streams, and hands-free voice

Size L. Depends on: SEND, SECURITY-RENDER, topbar-canvas, app-pages.

Files: web/app/features/canvas.js; web/app/features/voice.js; test/ui/canvas.test.js; new test files.

- `feature:CANVAS:canvas-live`: The canvas rewrites in view (streamed, with Stop), marks what changed (Keep/Undo), and previews HTML, SVG or Mermaid as you type
- `feature:CANVAS:voice`: Hands-free conversation (dictate, send after a pause, read aloud, listen again) and reading that stops on a chat change or Stop
- `canvas-wrong-chat`: Canvas saves go to whichever chat is open at that moment; a cut-off rewrite replaces the whole document

After SEND (ask and askOnce give the stop reason and stream to a callback), SECURITY-RENDER (the preview rules) and the wave 3 fixes in canvas.js and voice.js.

canvas-wrong-chat, the part left: a rewrite cut off at the length limit (stop_reason max_tokens, finish_reason length, Responses incomplete) replaces the canvas today; keep it out, or add it as a marked version, and say it was cut off.

feature:CANVAS:canvas-live: stream into the canvas with Stop and 'Keep what came'; line marks with Keep and Undo; a preview pane that uses visualCard (read it, do not change visuals.js); late results find their chat by id. feature:CANVAS:voice: a hands-free button next to the mic where both speech APIs exist; send after a pause, read the reply (listen to 'reply-done' from voice.js itself), open the mic again, end after about a minute of silence; a Stop that is visible from anywhere; stop reading when the open chat changes, from voice.js (navigation.js belongs to COMPOSER and PERF-FIND).

Tests: a pretend model that stops at the limit leaves the canvas text and says so; a streamed rewrite can be stopped and kept; a fake recognizer and speech synthesis run one hands-free round.

### OWNER: The site owner's ledger, limits, people, health and nightly backup

Size L. Depends on: SYNC, SMALL-SERVER, SEND, PERF-FIND.

Files: api/lib/claude-route.js; api/lib/spend.js; api/lib/config.js; api/lib/accounts.js; api/lib/app.js; api/lib/prices.js (new); api/lib/owner.js (new); api/lib/backup.js (new); api/server.js; install.sh; README.md; web/app/chat/api.js (the limit message); web/app/features/owner.js (new); web/app/ui/events.js (the owner rows of Account); api/test/; new test files.

- `feature:OWNER:ledger.count`: What each person spends on the site's Claude key: the usage of every answer added to their ledger
- `feature:OWNER:ledger.limit`: A monthly limit per person on the site's key (SITE_ANTHROPIC_LIMIT, a file of limits per e-mail, a price table); over it 429 'monthly limit reached'
- `feature:OWNER:owner-page.owner`: OWNER_EMAIL in /etc/sleutel/api.env names the owner; without it there is no owner
- `feature:OWNER:owner-page.people`: For the owner, Settings › Account lists the people: e-mail, site spend this month and limit, storage used, last use, sandboxes running; 403 for everyone else
- `feature:OWNER:owner-page.health`: The owner's server check (road to Claude, runner, free disk, data size, last backup, versions) and 'A new version is available: reload'
- `feature:OWNER:backup`: A nightly copy of the data folder into a folder next to it: 14 kept, written under a temporary name, the last good copy in the server check

Last, after SMALL-SERVER (spend.js, api/server.js), SEND (chat/api.js) and PERF-FIND (ui/events.js). install.sh is changed and read, never run by the builder; the orchestrator's install rehearsal checks it.

ledger.count: claude-route.js pass() (:36-88) reads the usage of each answer from the stream without holding it back and adds it to the spend ledger per account. ledger.limit: SITE_ANTHROPIC_LIMIT and a limits file per e-mail (in config.js and the README), prices in a new api/lib/prices.js; at or over the month's limit the route answers 429 'monthly limit', which chat/api.js says in plain words.

owner-page: config.ownerEmail (OWNER_EMAIL) and isOwner; /api/me says owner: true for the owner only; GET /api/owner/people (per account: e-mail, last seen, this month's spend and limit, the bytes of its folder, its sandboxes) and GET /api/owner/health (site key and the route's last error, runner and images, free disk, data size, the last backup, versions), shown as Account rows for the owner only (features/owner.js). backup: install.sh adds a second volume mounted at /backups and BACKUP_DIR in api.env; api/lib/backup.js copies /data once a night into <date>.part and renames it when complete, keeping a few.

Tests: api unit tests with a fake upstream (usage counted, the limit answered), the owner routes refusing others, a backup run on a temporary folder.

## Dropped

All dropped items are fixed; none was dropped as not worth doing. The last two are fixed on fix-mask, which is merged before wave 3: check them at that merge, and if either is not, it goes to MASK-AFTER.

| Id | Evidence |
|---|---|
| `test:agents-name-leak-router-local` | Fixed in solid by a29fc50 (2a agents): with a local route every agent sits on the local model, and names are looked for before an agent on a service hears the question. The former todo (mask-plan-agents.test.js:1415 at 8883fd3) passes. |
| `test:agents-cloud-when-router-local` | Fixed in solid by a29fc50: when reply.routed is 'local', seatsOf puts each agent on reply.provider and reply.model. Its test (mask-plan-agents.test.js:1390 at 8883fd3) passes. |
| `test:agents-pill-count` | Fixed in solid by a29fc50: removing an agent goes through setAgents, which redraws the pills. Its test (:612 at 8883fd3) passes. |
| `stop-all-removes-chat-sandboxes` | Fixed by the computer package (27bb722, in solid): Stop all asks first and says a chat's sandbox goes with its files. computer-page.test.js:239. |
| `plus-menu-opens-scrolled` | Fixed by menu-open 067b50f (focus: 'first'; a toggled switch keeps the focus, menu-open.test.js:150-153) and foundation 82b026e ('Add an OpenAI key' opens the page that holds the field). |
| `plus-menu-opens-scrolled-down` | Fixed by menu-open 067b50f: the first line gets the focus with preventScroll and scrollTop stays 0; menu-open.test.js:88 checks it at 1280x860 and 390x844. |
| `chat-menu-keyboard` | Fixed by foundation bc57456 (the row's menu button shows on focus-within) and approval-sidebar 2407c77 (Shift+F10 and the menu key open the row menu); keyboard.test.js:61 and :100. |
| `rename-lost-on-redraw` | Fixed by approval-sidebar 2407c77: renderList keeps what was typed and the rename box ignores the blur of a redraw; keyboard.test.js:103-111. |
| `settings-form-overwrites-synced` | Fixed by foundation c845875 and 3b32621: a field saves only what was typed and differs, and the focused field is not repainted; settings-save.test.js:432 passes. |
| `env-stale-after-sync` | Fixed in solid since the triage: fix-2a-computer (b47544d, f0a76b1, e6a469a..681b7c5, merged at 694b276) looks environments up by id (envById; envNow at sandbox/tool.js:56) and the terminal follows edits; env-editor.test.js:343, :371 and :403 pass in check-all. |
| `test:search-marks-korean` | Fixed in solid by gui-data e9fed67 (merged in d050b19): find.js maps folded positions back (foldPlaces, placeOf), and sidebar.test.js no longer has that todo (its todos are now :198, :342, :352, :438, :861, :866, :1177 and :1185, all placed above). |
| `appearance-keyboard-focus-lost` | Fixed in solid by gui-look 9d4b43c (merged in 6780edb): appearance.js:54 uses segEl, a radiogroup with aria-checked that repaints in place, and saveSetting without refreshTab, so the focus stays. |
| `test:plan-names-leak` | Fixed on fix-mask 4bd0afe, which is merged before wave 3: plan.js reads the conversation for names before the plan request, and the todo became a passing test there. Confirm at that merge. |
| `mask-name-check-skipped` | Fixed on fix-mask (4bd0afe for the work plan; 4e96246 for canvasAsk at canvas.js:104 and the canvas text of every send at send.js:150-151) and in solid by a29fc50 for agents. Confirm at the fix-mask merge. |

## Items in two packages

Split on purpose; each text says which part it takes.

- own-sync-echo-replaces-chat: w3:modes, after:SYNC
- memory-planted: w3:app-pages, after:SMALL-SERVER
- preview-escape: w3:tools-prompts, after:SECURITY-RENDER
- canvas-wrong-chat: w3:topbar-canvas, after:CANVAS-VOICE
- sync-echo-redraw: w3:topbar-canvas, after:SYNC
- import-accepts-any-messages: after:SYNC, after:SECURITY-RENDER, after:SEND
- test:step-texts-three: after:MASK-AFTER, after:SEND
