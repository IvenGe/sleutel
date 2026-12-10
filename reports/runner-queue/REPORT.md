# runner-queue

(Assembled by the main session from the workflow results of wf_ce4612d2-d95: the builder, the checker and the repair. The agents could not write this file themselves.)

## Build

# runner-queue: report

The Write tool refused to create /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/runner-queue/REPORT.md ('Subagents should return findings as text'), so the report is here instead.

Branch `pkg-runner-queue` (worktree /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg-runner-queue), from solid 963d60b. Not pushed, not merged.

Commits:
- b58ec4163e0e1026e71d95f81df1c368beca5dbc Extra software installs two at a time, in a fair line that says where each environment is
- aa3c355a8dd70682efdd70fcc71678302c47dbca A chat hears why its sandbox was replaced, and which of its jobs stopped

Nothing under web/ changed. api/lib/sandbox.js was not edited: it already passes the new fields and the new 429 answers on unchanged, and a new API test shows that.

## Checks
- **Runner** (`node --test runner/test/spec.test.js runner/test/egress.test.js runner/test/unit/*.test.js`): 415 tests, 415 pass, 0 fail. Base was 387 pass. All base tests still pass except two rewritten on purpose (see 'Tests changed').
- **API** (`node --test api/test/*.test.js api/test/unit/*.test.js`): 479 tests, 474 pass, 0 fail, 3 skipped, 2 todo. Base was 473 pass, 3 skipped, 2 todo.
- **Each commit alone**, run on a copy of its staged tree:
  - first commit: runner 392 pass, 0 fail; API 474 pass, 3 skipped, 2 todo
  - second commit: runner 415 pass, 0 fail
- **Lint**: not run, because no web/app file changed.
- **Browser set**: not run, as instructed.

## 1. fair-queue (runner/lib/software.js, run.js)
The one-at-a-time buildChain is replaced by a small line inside software.js.

- **Two at a time.** At most 2 installations run at once (RUNNING_MAX 2). The others wait in arrival order. When one ends, whether it worked or failed, the next one starts.
- **Two per user.** An owner may have at most 2 lists waiting or running. A third gets HTTP 429: 'The server is already installing extra packages for 2 of your environments. Try again when one of them is done.' A failed list stops counting.
- **Ten waiting.** With both places taken and 10 lists waiting, a new list gets HTTP 429: 'The server is busy installing; try again in a few minutes.' The per-owner check comes first.
- **The same list is one installation.** A list already waiting or running is answered with that same installation, whoever asks. It counts only for the first owner, and polling never adds to the line.
- **The waiting answer.** It carries place (1 = next). The log reads 'Waiting until the software of other environments is installed. This one is next in line.' or '... This one is number N in line.' When the list starts, place is removed and the log becomes the installation's own log.
- **Failed lists.** A failed list gets the same failed answer for an hour (more than 3 600 000 ms after it failed), then it is installed again on the next request. Exception: a list refused only for lack of room (507 before anything was installed: disk nearly full, or the most images it may keep are in use) is still retried after two minutes, as before.
- run.js calls builtReady(spec, b.owner) and puts place in the step-'image' answer.

runner/lib/queue.js was read and not used. It is the per-sandbox line for commands, which every /run goes through. Installations need a line across all sandboxes, with 2 places, a per-owner cap, a cap on length and a place number for each list. That is about 20 lines in software.js and changes nothing else.

## 2. why-replaced (notes.js, boxes.js, cleanup.js, run.js, runner.js)

**Where the note is kept.** notes.replaced is a Map from sandbox name to { reason, jobs, at, idleMin }. The sandbox name is the hash of owner, environment and session, so the note is per owner and chat. For a shared environment it is per owner and environment.

**When boxes.js writes a note:**
- 'room': makeRoom removed the sandbox, to keep the user within MAX_PER_USER or the server within its memory. jobs are listed if it was running.
- 'settings': the spec hash changed and bringUp made the sandbox again. jobs are listed if it was running.
- 'disk': the sandbox was found stopped, and the disk watch had stopped it (disks.get(name).killed).
- 'gone': the sandbox was found stopped for any other reason, for example after Docker or the server was restarted.

removeBox(name, { why, jobs }) writes the note before the box is forgotten. The user's own stop writes no note, and neither does a sandbox that could not be made or prepared: that same answer says what went wrong.

**How jobs are found.** One sh -c in the sandbox (5 s, output limit 4096) lists the job-helper jobs whose /tmp/.jobs/NAME.pid process is alive and that have no .exit. Only names matching the helper's pattern ^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$ are kept, at most 8. A sandbox that does not answer gives [].

**The clean-up (cleanup.js).**
- It removes idle sandboxes with why 'idle'.
- A new last step, oldNotes, drops a note once more time has passed since it was written than the sandbox's idle time (idleMin, or IDLE_MIN when unknown).
- If Docker cannot list the sandboxes, the pass stops before that step and the notes stay.

**Delivery (run.js).** The first answer that comes from the sandbox gets replaced: { reason, jobs }, once, and the note is deleted. These answers leave the note for later:
- step 'image' and step 'queue' answers
- errors
- answers to a caller who already left (ctl.gone)

A restart of the runner alone replaces nothing and says nothing. runner.js hands replaced to boxes, run and cleanup.

## For SANDBOX-AFTER (the page package): the exact fields
All of these pass through the API byte for byte.

**Waiting answer** (POST /sandbox/run, HTTP 200):
`{ "env": "tools", "step": "image", "setup": "running", "place": 3, "log": "Waiting until the software of other environments is installed. This one is number 3 in line." }`

- place is a whole number, 1 = next. It is present only while the list waits; with place 1 the log says 'This one is next in line.'
- While the list installs: the same answer without place, and log is the end of the install log (it can be '' at first).
- When it failed: { env, step: 'image', setup: 'failed', code, log }, the same as before.
- tool.js already polls this every 2.5 s and terminal.js already shows r.log, so the place text shows up today.

**Refusals** (HTTP 429, body { "error": text }): the two texts above. sbxCall throws Error(j.error), so the model sees 'The sandbox could not run it: <text>'.

**Page text that is now wrong.** tool.js tells the model after a failed install: 'The server tries again by itself after a few minutes.' It is now an hour. Only a list refused for lack of room is retried after two minutes; its log line starts '== The server keeps at most ...' or '== The disk of the server is nearly full ...'.

**replaced** (on one /sandbox/run answer): `"replaced": { "reason": "room" | "settings" | "idle" | "disk" | "gone", "jobs": ["web", "build"] }`

| reason | meaning | jobs |
|---|---|---|
| room | removed to make room for another sandbox of the user, or in server memory | job-helper jobs still running (can be []) |
| settings | made again because the environment's settings changed | as for room |
| idle | removed after being unused longer than the environment allows | always [] (the clean-up waits until no job can still run) |
| disk | the disk watch had stopped it; it was started again | always [] (jobs died with it; /tmp is a RAM disk) |
| gone | found stopped (Docker or server restarted, or stopped otherwise) and started again | always [] |

- jobs are job names (at most 8) chosen by the sandbox user: escape them when you show them.
- replaced comes once, on the first /sandbox/run answer that has box. That can be the command's answer, a resend: true answer, or a setup 'running' / 'ready' / 'failed' answer.
- Today's tool.js loop continues on resend and on setup running/ready, so the page must keep r.replaced across its loop, for example `if (r.replaced) replaced = r.replaced;` before the continue or poll. Otherwise it is lost: it is not sent again.
- It never comes on step 'image' or 'queue' answers, or on errors.
- It sits next to the page's own gen/up notes ('this is a fresh sandbox ...', 'the sandbox was restarted ...'). It adds why, and which jobs stopped.
- A note waits for its chat at most the sandbox's idle time (default 60 minutes). It is lost when the runner restarts.

## Tests
New runner tests. Each failed before the cure unless marked otherwise.

**software.test.js**
- two installations at a time ... each answer says its place
- a user has at most two ... a third list is refused, one of the two again is not
- with ten installations waiting the server takes no new list: it is busy
- ... the same list is tried again only after an hour
- a list the server had no room for is tried again after two minutes (did not fail before: it guards the old retry kept for this case)

**run.test.js**
- the image is asked for on behalf of the user who sent the command
- software that waits for its turn: the answer says its place in the line
- the first answer after the sandbox of a chat was removed or made again says why, once
- every reason is told as it was noted
- a sandbox made again for this very command says so in the answer to it
- whatever the first answer from the sandbox says, it carries the note ...
- an answer that does not come from the sandbox leaves the note for the next one ...
- an answer the caller left before it came tells nobody: the note waits for the next one (this one also failed on the first version of the cure, which it then changed)
- a note about one sandbox never goes with the answer of another

**boxes.test.js** (6 tests)
- room
- server memory
- settings with jobs, and a stopped box with none
- found stopped: 'disk' or 'gone'
- the clean-up's reason, and no note for the user's stop or a prepare failure
- job names filtered, at most 8, and [] on error

**cleanup.test.js** (4 tests)
- idle removal is told why 'idle'
- a note expires after its sandbox's idle time
- 100 notes are gone after a day
- notes stay when Docker cannot list the sandboxes

**replaced.test.js** (new file: the real boxes, cleanup, run, disk, storage, nets, container and inventory, on the fakes). Each test checks the next answer carries replaced once and the answer after it does not:
- made room
- settings changed
- idle
- disk
- gone (also: a restart of the runner alone replaces nothing)
- the notes do not grow without bound (20 chats with MAX_PER_USER 1 leave 19 notes; two clean-up passes later every note and every other note map is empty)

**API test** (api/test/unit/sandbox.test.js): place, both 429 texts, and replaced on a command answer and on a resend answer all pass through byte for byte with their status. It did not fail before: it confirms that no edit was needed.

## Tests changed
- software.test.js: 'one installation at a time: the next one waits and says so' was replaced by the two-at-a-time test, and '... tried again after two minutes' by the one-hour test. In both, the task changes the behaviour the old test pinned. The setup gained server.go() and the helpers made, finish and refused.
- run.test.js and cleanup.test.js: the setups only gained replaced or recording; no existing assertion changed.
- sandbox.test.js, the notes test: the list of notes now includes replaced (a Map).

## Deviations and why
1. A third list per owner gets 429, as the task says. SPEC.md said 'fifth request'; the task text is newer and explicit.
2. A list refused only for lack of room is still retried after two minutes. Nothing was installed, and the answer tells the user to make room; an hour's wait would make that advice useless. An install stopped part way (too slow, or it filled the disk) counts as failed: one hour.
3. queue.js was not extended (see section 1).
4. jobs are listed only for room and settings. For idle, the clean-up already waits until no job can run. For disk and gone, the processes and /tmp/.jobs (a RAM disk) are gone before the runner sees the box. Asking for jobs adds at most 5 s inside the line where sandboxes are made.
5. 'gone' means found stopped. A container that vanished completely leaves no trace the runner could use, so there is no note; the page's own gen note still says it is a fresh sandbox.
6. The note goes on the first answer that comes from the sandbox, not on an image or queue answer, an error, or an answer to a caller who left.
7. A note is not dropped by forget(): that happens on the very removal that writes it, so it would never reach the chat. It goes when it is delivered, or after the sandbox's idle time.

## Notes for later
- Two installs at once can mean two installing containers, each with at most min(memory per sandbox, 2 GB) and MAX_CPUS. Like the single one before, they are not counted in the sandboxes' memory total.
- If the user removes a sandbox while a note for it still waits (only possible after the answer that should have carried it failed), the note still comes with the next answer.

## Files
- **Changed:** runner/lib/software.js, run.js, boxes.js, cleanup.js, notes.js; runner/runner.js.
- **Tests:** runner/test/unit/software, run, boxes, cleanup and sandbox .test.js; new runner/test/unit/replaced.test.js; api/test/unit/sandbox.test.js.
- **Not changed:** api/lib/sandbox.js and everything under web/.
- **Work files** (base test names, before-cure results, suite outputs): /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/runner-queue/work/

### Not done by the builder

[
 {
  "item": "Write the report to /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/runner-queue/REPORT.md",
  "why": "The Write tool refused it ('Subagents should return findings as text, not write report files'). I did not work around that refusal. The full report, including the exact fields for the page package, is in the report field of this output and can be saved to that path by the orchestrator."
 }
]

## Check

Commits b58ec41 and aa3c355 on pkg-runner-queue (963d60b..aa3c355). I worked in my own detached worktree, which is now removed. Neither worktree was edited, and the builder's branch is still at aa3c355. The builder's REPORT.md did not exist at /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/runner-queue/REPORT.md; I used the commit messages in work/msg1.txt and msg2.txt, the diff, and probes.

Suites on the branch: runner 415/415 pass (387 at base plus 28 new). API: 474 pass, 3 skipped, 2 todo (473 at base plus 1 new). Output is in check/branch-runner.txt and check/branch-api.txt. No web/ file changed, so no lint was needed.

api/lib/sandbox.js is not edited and passes the runner's bytes through unchanged (res.end(buf) at lines 61-63). So `place`, `replaced` and the 429 bodies reach the page; the builder's new API test covers this.

Fair queue, probes in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/runner-queue/check/queue.test.js. These found no problem: builds ending in another order, one of them failing (Q1, Q7); builds that throw in cleanBuilt or in create (Q2); hung builds (Q3: one holds one place and the other keeps working, better than the base chain; with two hung the line is bounded and the 11th waiting request gets 429); the same owner from three sessions through the real run.js (Q4); an owner whose earlier build fails while she waits (Q5); 25 owners at once with concurrent image checks (Q6: at most 2 each, 2 running, places 1..10, nothing built twice); a 429 leaving no stale entry (Q8); a spec asked again by its owner and others (Q9); clock jumps back and forward (Q10). These found problems: Q11 (MAX_BUILT overshoot, new on the branch) and Q12 (failed answers held for the life of the runner, also at base).

Why-replaced, probes in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/runner-queue/check/replaced.test.js. They use the real boxes, cleanup, run, storage, disk, nets and queue modules, with a copy of the page loop from tool.js. Problems found: P1 and P2 (note lost on dropped intermediate answers), R1 (new race, kills a busy sandbox), R2 (double removal overwrites the note), R3 (server-wide wait), R4 (pre-existing idle race), O6 (stale note after the user's own removal). Correct behavior confirmed: exactly once under concurrency (O1), never to another owner (O2), the shared-scope behavior (O3), expiry after the environment's idle time and no notes left behind by 300 chats (O4, O5). The builder's own tests already cover each removal reason (room, settings, idle, disk, gone) and a runner restart.

Base vs branch: run with LIB=check/base/runner/lib. Base passes Q11, R1 and R3, so those three are new on the branch. Base fails R4 and Q12, so those predate it.

All proposed fixes together are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/runner-queue/check/fixes.diff (apply with patch -p1 from a repo root). They are validated in check/fixed: all probes pass except R3, which a fix can only bound. The full runner suite against the fixed copy is 414/415; the one failure is the builder's run.test.js test that pins the P1 behavior and has to be rewritten.

To rerun: in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/runner-queue/check run `node --expose-gc --test queue.test.js replaced.test.js`. The code under test defaults to the branch copy in check/branch; set LIB=<check>/base/runner/lib or LIB=<check>/fixed/runner/lib to switch.

### Findings

- **should** runner/lib/run.js:35-39 (told), together with web/app/sandbox/tool.js:162-172 and web/app/sandbox/terminal.js:59-63: The note is attached to the first answer that comes from the sandbox, even when that answer does not end the request: `resend: true`, `setup: 'running'` and `setup: 'ready'`. Both page loops ask again at once after those answers and keep only the last one, so the note is lost in the common cases where it matters most. Case 1: a chat that had sent files before (its gen changes, so the first answer is a resend). Case 2: an environment whose setup script runs longer than the 20 s wait (a re-made sandbox runs its setup again). The SANDBOX-AFTER plan reads `r.replaced` only on the final answer, so it would never show these. The builder's run.test.js test 'whatever the first answer from the sandbox says, it carries the note: also one that asks for files again or waits for the scripts' locks this behavior in. A further consumer: web/app/features/services.js:63 runs a hidden harness probe in session 'terminal', and its answer would also take that sandbox's note.
  - Evidence: check/replaced.test.js P1: room removal in a chat that had sent data.csv. The page-loop simulation (copied from tool.js:155-173) gets answers [["resend","replaced"],[]], so the answer the page keeps has no `replaced`. P2: settings change with setup 'running' twice gives [["running",true],["ran",false]]. Both fail on the branch and pass with the fix (LIB=check/fixed/runner/lib).
  - Fix: In run.js change told to: `if (n && !(ctl && ctl.gone) && !a.resend && a.setup !== 'running' && a.setup !== 'ready') { replaced.delete(name); a.replaced = { reason: n.reason, jobs: n.jobs }; }`. Add the comment: resend and setup running or ready do not end the request; the page asks again and keeps only the last answer. Rewrite the run.test.js test above to assert that those answers carry no note and the next answer does. In the full runner suite with this fix, that test is the only one that fails (414/415). Hand-off to SANDBOX-AFTER: also show r.replaced in the setup-failed branch (tool.js:189-191) and in terminal.js.
- **should** runner/lib/boxes.js:52-55 (makeRoom drop), used by the loops at 56-66: Regression. `drop` now awaits jobsIn, an exec in the sandbox with up to a 5 s timeout, between the `!busy.has()` choice and the DELETE. A command can arrive for that sandbox during this await: queued() marks it busy at once, and its ensure does not wait in the line because the sandbox is running. That command starts inside the sandbox, and the removal then kills it; its chat afterwards also hears 'room'. At base, removeBox sent the DELETE in the same synchronous run as the busy check, so there was no window. MAX_PER_USER is 3 by default, so makeRoom runs in ordinary use from a user's fourth chat on.
  - Evidence: check/replaced.test.js R1, with the real queue.js for busy. The DELETE event for chat-1's sandbox is recorded as {busy: true, running: true}: its command was executing when the container was removed. R1 passes on base (LIB=check/base/runner/lib) and with the fix.
  - Fix: `const drop = async c => { const n = nameOf(c), jobs = c.State === 'running' ? await jobsIn(n) : []; if (busy.has(n)) return; /* a command came for it while its jobs were listed: it stays, the loop picks again */ await removeBox(n, { scope: c.Labels['sleutel.scope'], why: 'room', jobs }); mine.splice(mine.indexOf(c), 1); all.splice(all.indexOf(c), 1); };` Both while loops already re-run their find, which skips busy sandboxes. So they either take another one or end in the 429/503 they give today.
- **should** runner/lib/cleanup.js:31-34 (idleSandboxes), the line this branch changed: Pre-existing (the probe fails on base too), and slightly worse on the branch. `free` is computed before `await active(n)`, an exec of up to 20 s, and the sandbox is removed without checking again. If a chat comes back during that exec, its running command is killed. On the branch, that chat now also gets a wrong 'replaced: idle' on its next answer, although it was active. This is the same check-then-await shape as the makeRoom finding above.
  - Evidence: check/replaced.test.js R4. The DELETE is recorded as {busy: true, running: true} on both the branch and base. R4 passes with the fix.
  - Fix: Re-check after the await by appending to the condition: `... && await active(n)) && !busy.has(n) && !making.has(n)) { await removeBox(n, { scope: L['sleutel.scope'], why: 'idle' }); ... }`
- **nit** runner/lib/boxes.js:37-41 (removeBox: noteWhy before the DELETE): The note is written before the DELETE, whether or not anything was removed. So a second removal of a sandbox that is already gone overwrites the first note. Example: a clean-up pass works from the list it took at its start. makeRoom has just removed a shared sandbox for room, with jobs ['web']. For a shared sandbox lastUse is kept, so the clean-up still sees it as idle, removes it again, and the note becomes 'idle' with []. In the reverse order, makeRoom working from an older list after the clean-up turns 'idle' into 'room' [].
  - Evidence: check/replaced.test.js R2. The chat hears {reason:'idle', jobs:[]} instead of {reason:'room', jobs:['web']}. R2 passes with the fix.
  - Fix: `let took = false; try { await docker('DELETE', `/containers/${name}?force=1&v=1`); took = true; } catch {} if (why && took) noteWhy(name, why, jobs);` Keep it before forget(), because noteWhy reads idleMin.
- **nit** runner/lib/software.js:53 (build: room check): Two builds at once both run cleanBuilt(1) against the same image count, and both pass the `>= MAX_BUILT` check, so the server keeps more images than MAX_BUILT. The next tidy only trims images that are not in use; images in use stay over the limit. With one build at a time (base), the second build deleted the unused image first.
  - Evidence: check/queue.test.js Q11 (MAX_BUILT 2, one image in use, two new lists). Branch: 'keeps 3 images (50,01,02)'. Base and the fixed copy: 2.
  - Fix: Add a counter `let coming = 0` for builds past their room check. Change the check to `if (await cleanBuilt(1 + coming) + coming >= MAX_BUILT) throw fail(507, ...)`. Put `coming++; counted = true;` right after the disk check, with no await in between. Put `coming--; counted = false;` right after the commit, and `if (counted) coming--` in finally. See check/fixes.diff.
- **nit** runner/lib/software.js:108 and tidy at 118-128: The spec says 'a failed build is forgotten after an hour'. The code only ignores a failed answer after the hour. A failed answer that nobody asks for again, with up to about 3 KB of log, stays in `builds` for the life of the runner. Base did the same.
  - Evidence: check/queue.test.js Q12 (node --expose-gc): a WeakRef to the failed answer is still alive two hours later and after a tidy. The Q12b control shows it is released once the list is asked for again, so the map is what holds it.
  - Fix: Add `const stale = (st, now) => st.state === 'failed' && now - st.at > (noRoom.has(st) ? 120000 : 3600000);` and use `if (st && !stale(st, clock())) return st;` in builtReady. In tidy(now) add `for (const [h, st] of builds) if (stale(st, now)) builds.delete(h);`.
- **nit** runner/lib/boxes.js:31-32 (jobsIn), called inside bringUp at 53 and 111, which runs in the server-wide oneAtATime line: Listing the jobs is an exec in one user's sandbox, done inside the line that makes and starts every sandbox on the server. Every other user's sandbox creation or restart waits for it: up to 5 s per removed sandbox, normally about 0.1 s. Base had no exec in that line. This affects people who never hit any limit.
  - Evidence: check/replaced.test.js R3: while Ann's jobs listing is held, Bob's first command does not finish. R3 passes on base. It still fails with the other fixes, because it can only be bounded, not removed.
  - Fix: Cap the listing at about 1.5 s: `{ limit: 4096, timeoutMs: 1500 }` in jobsIn. A sandbox that does not answer in time already counts as having no jobs.
- **nit** runner/lib/boxes.js:147-155 (stop): A note left before the user removes the sandbox or wipes the environment herself survives that removal. Example: a shared sandbox went for room, then the user wiped that environment. The next answer still says replaced: room, although she lost the files through her own wipe.
  - Evidence: check/replaced.test.js O6: the answer carries {"reason":"room","jobs":[]}. O6 passes with the fix.
  - Fix: At the end of stop(), add `for (const n of done) replaced.delete(n);`. This covers the sandboxes and workspaces it removed. A chat-scope note whose sandbox and volumes were already gone simply expires.
- **nit** runner/lib/run.js:31-39 (note keyed by sandbox name): For a shared-scope environment, all chats of the owner share the sandbox. So the note goes to whichever chat of that owner asks first, carrying jobs another chat started, and the chat that started them hears nothing. This is the same owner, so nothing leaks. But 'per owner and session' holds only for chat-scope sandboxes.
  - Evidence: check/replaced.test.js O3 shows this behavior: chat-b gets {reason:'room', jobs:['chat-a-server']} and chat-a gets nothing. O2 confirms another owner never gets the note, even with the same session id and environment. O1 confirms exactly one of two concurrent commands gets it.
  - Fix: Say so in the run.js comment above told: 'For a shared environment the note goes to the first chat of that user that runs a command there.' Alternatively, keep a small bounded set of sessions per shared sandbox and note each one. That is only worth it if the page needs it.
- **nit** web/app/sandbox/tool.js:186 (later package SANDBOX-AFTER; not to be edited here): Hand-off. The page tells the model 'The server tries again by itself after a few minutes.' The runner now retries a failed list after one hour, and after two minutes only when it had no room (software.js:108). Also, 'gone' means 'found stopped' (boxes.js:116). That includes a container whose main process a user command stopped, not only a server or Docker restart, so the page words should say that.
  - Evidence: The text is at tool.js:186. The one-hour retry is shown by the builder's software test 4 and by my probes Q2, Q5 and Q10.
  - Fix: In SANDBOX-AFTER: change the sentence to 'The server tries again by itself after an hour (after two minutes when it only had no room)', and word reason 'gone' as 'it was found stopped'.

## Repair

Commit 7d82bf3 "The note about a replaced sandbox reaches the answer the page keeps, and room is counted once" is on top of aa3c355, the builder's commit, which follows b58ec41 and 963d60b. It is on branch pkg-runner-queue in the worktree /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg-runner-queue. It is not pushed or merged, and the worktree is clean.

"Fails on aa3c355" means the new test failed when run against the library of aa3c355. All 17 such failures are in repair/before-cure-runner.txt: 433 tests, 416 pass, 17 fail, which are exactly the new and changed tests below.

### Fixed, finding by finding

**1 (should). The note rode on answers the page throws away.** After resend, and after setup 'running' or 'ready', the page asks again at once and keeps only the last answer (tool.js, terminal.js). A chat that had sent files, or whose environment has setup scripts, therefore never heard why its sandbox went.
- Cure: told() in run.js gives the note only to an answer that ends the request. Other answers leave it for the next one, as ctl.gone already did.
- Fail on aa3c355: replaced.test.js 'a chat that had sent files: its sandbox went for room, the server asks for the files again, and the answer of the command says why' and 'the settings changed and the scripts of the new sandbox take a while: the answer of the command says why'; run.test.js 'answers that do not end the request leave the note for the one that does: files asked for again, scripts still running or just ready' (replaces the old first-answer test).
- Guard that passes before and after: run.test.js 'scripts that failed end the request: that answer carries the note'.
- api/test/unit/sandbox.test.js: its example was a resend answer with replaced, which can no longer happen. It is now a setup-failed answer with replaced. api/lib/sandbox.js is not edited, because it passes the bytes through.
- Probes P1 and P2 pass.

**2 (should). Making room removed a sandbox that had just got a command.**
- Cure: drop checks busy again after the jobs are listed. A busy sandbox stays, and the loop picks another one or gives the existing 429/503.
- Fail on aa3c355: boxes.test.js 'a sandbox that gets a command while its jobs are being listed does not make room: another one does, or the user waits'; replaced.test.js 'a command that comes for the sandbox that is to make room, while its jobs are being listed, keeps it: another one goes'.
- Probe R1 passes.

**3 (should, older than the branch). The clean-up removed a sandbox whose chat came back during active(), which can take 20 s.**
- Cure: free is checked again after the answer, and lastUse must be unchanged. The checker's smaller cure (busy and making only) misses a command that came and went within those 20 s.
- Fail on aa3c355: cleanup.test.js 'a sandbox whose chat comes back while it is asked whether something still works in it stays'; replaced.test.js 'the clean-up leaves a sandbox whose chat came back while it was asked whether something still works in it' and 'the clean-up leaves a sandbox that ran a command while it was asked whether something still works in it'.
- Probe R4 passes.

**4 (nit). A second removal overwrote the note of the first.**
- Cure: only the removal whose DELETE took the sandbox writes the note. It still comes before forget, which drops idleMin.
- Fail on aa3c355: boxes.test.js 'a sandbox that is gone already when it is removed keeps the note of the removal that took it; one Docker would not remove has none'; replaced.test.js 'a sandbox removed a second time by a clean-up that began before the first removal keeps the reason it went for, and its jobs'.
- Probe R2 passes.

**5 (nit). Two installations at once could keep more images than MAX_BUILT.**
- Cure: the room is counted and taken in a promise line (forRoom). A coming counter, which changes only in that line, counts the installations that took room and whose image is not there yet.
- The checker's counter alone fails the second test below: when both checks run at once and both remove images nobody uses, one installation gets a false 507.
- Fail on aa3c355: software.test.js 'two installations at once count each other: the server never keeps more images than it may' and 'two installations at once that both need room make it together: the images nobody uses go, and both are installed'.
- The 507 now says 'in use by sandboxes or being installed' when another installation holds room.
- Probe Q11 passes.

**6 (nit). A failed list nobody asks for again stayed in memory for good.**
- Cure: tidy() forgets failed lists once they would be tried again (after an hour, or two minutes when there was only no room). builtReady uses the same stale() rule.
- Fails on aa3c355: software.test.js 'a failed list that nobody asks for again is forgotten by the clean-up once it would be tried again' (checks with WeakRef and gc that the answer is let go).
- Probe Q12 passes.

**7 (nit). Jobs were listed inside the line that makes every sandbox, for up to 5 s.**
- Cure: the timeout is now 1.5 s, as the checker proposed. A late answer counts as no jobs, because it may end in the middle of a name.
- Fail on aa3c355: boxes.test.js 'the jobs are asked for for a second and a half at most; an answer that came too late counts as none', and the changed 'a sandbox removed to make room leaves a note for its chat: why, and which of its jobs were still running'.
- Probe R3 still fails; see Not done.

**8 (nit). A note survived when the user removed the sandbox herself.**
- Cure: stop() drops the notes of everything it removed.
- Fail on aa3c355: boxes.test.js 'what the user removes herself has nothing to tell: a note about it goes with it'; replaced.test.js 'a note is not told after the user removed that sandbox, or wiped its environment, herself'.
- Probe O6 passes.

**9 (nit). In a shared environment the note goes to the first chat that runs a command there.** This is kept: the chats share one sandbox, and the runner cannot tell which chat started which job. A comment in run.js says so. Two tests describe it and pass before and after: run.test.js 'a shared environment: the note goes to the first chat of its user that runs a command there, once'; replaced.test.js 'a shared environment: the note goes to the first chat of that user that runs a command there, with the jobs of the others'.

**10 (nit). Words on the page.** This is handed off to SANDBOX-AFTER (items 3 and 4 below). Nothing in web/ is changed.

### Not done
- R3 is bounded, not removed. The room is counted from Docker's list and the removal has to happen in the same line, so the listing stays inside it. Taking it out would mean leaving the line and counting again, a bigger change to a line every sandbox depends on. Another user's first command now waits 1.5 s at most instead of 5 s.

### Left on purpose
- tidy's cleanBuilt() runs outside the room line. If it overlaps a room check, that check can only count too many images: at worst a 507 that is tried again after two minutes. It never goes over the cap.
- An image committed while another installation counts is counted twice for a moment. That count may remove one image nobody uses a little early, but it never goes over the cap.

### Hand-offs to SANDBOX-AFTER (web/ only)
1. Show r.replaced on the answer that ends the request: also in the setup-failed branch (tool.js:189-191), and in terminal.js.
2. services.js:63 runs the harness probe with session 'terminal', the same session as the terminal without a chat (terminal.js:30). So the probe takes a note meant for that terminal's sandbox, and the runner cannot tell the two apart. Either show the note there too, or let the probe send a flag that api/lib/sandbox.js forwards and run.js honours. Both are outside this package.
3. tool.js:186 says the server tries again 'after a few minutes'. It is now after an hour, or after two minutes when the server only had no room.
4. Word reason 'gone' as 'it was found stopped'. It also covers a container whose main process a command of the user stopped.
5. The install log can now end with '... in use by sandboxes or being installed.'

### Checks
- Runner suite: 433 tests, 433 pass. That is 415 on aa3c355 and 387 at 963d60b. It passed 5 runs in a row, and once more on the committed state.
- API suite: 479 tests, 474 pass, 3 skipped, 2 todo, 0 fail.
- Before the cures: 433 tests, 416 pass, 17 fail.
- Checker probes (LIB set to the worktree's runner/lib, --expose-gc): 24 of 25 pass, only R3 fails. On aa3c355, 16 of 25 passed.
- eslint was not run (no web/app file changed), and the browser set was not run, as asked. I started no runner, did not touch Docker, and did not run install.sh or test/install.

### Files
- runner/lib/run.js (1, 9), boxes.js (2, 4, 7, 8), cleanup.js (3), software.js (5, 6), notes.js (comment only).
- Tests: replaced.test.js (+8), boxes.test.js (+4, 1 changed), cleanup.test.js (+1), run.test.js (1 replaced, +2), software.test.js (+3), api/test/unit/sandbox.test.js (example changed).
- Outputs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/runner-queue/repair/.
