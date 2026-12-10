# mc-now

## Build step mc-runner

Commits: d947fdb Stopping the sandboxes of one chat no longer stops every sandbox you have, bb938df A stop for one chat reaches the sandbox server as a stop for that chat

### Done

- Runner boxes.stop by chat, in every environment (design 4.2) (tests: runner/test/unit/boxes.test.js 'stop can be asked for the sandboxes of one chat, in every environment' (chat-1 in alpha+beta, chat-2 in alpha+gamma, Bob's chat-1 in alpha; also checks that chat-1's replaced notes go and chat-2's stay); failed before: true): On bae6b0b {session:'chat-1'} matched everything: removed 4 instead of 2 (chat-2's sandboxes and gamma's workspace went too). Cure: stop() takes session; a container/volume is the chat's when its scope label is not 'shared' and its name equals boxName(owner, {id: labels['sleutel.env'] || 'default', scope:'chat'}, session). No new label.
- Runner stop for one chat and one environment (tests: boxes.test.js 'stop for one chat and one environment removes that one sandbox'; failed before: true): Before: {session:'chat-1', env:'alpha'} removed both chats' alpha sandboxes (removed 2, expected 1). Cure: with env as well, only that environment's (id === env).
- Runner stop by chat never touches a shared workspace, also with wipe (tests: boxes.test.js 'stop for a chat never touches a shared workspace, also with wipe' (running shared sandbox, env named, and stored-only shared workspace); failed before: true): Before: {session:'chat-1', wipe:true} wiped the shared 'proj' sandbox and workspace too (removed 2, expected 1). Cure: ofChat requires scope label !== 'shared'; the hashed name also never matches a shared box.
- Runner stop by chat removes its workspace on disk as stop by box does (tests: boxes.test.js 'stop for a chat removes its workspace on disk as stop by box does' (twin servers: by chat vs box by box; same DELETE calls in the same order, same egress removals, same notes remembered after); failed before: true): Before: removed 3 instead of 2 (chat-2's gamma sandbox and workspace went too). Cure: same matcher used for the container loop and the volume loop, which keep their existing removeBox/making/usage/replaced handling.
- Runner stop by chat finds sandboxes made before this change (tests: boxes.test.js 'stop for a chat finds sandboxes made before this change' (containers with today's labels only, a stored workspace with disk.js labels, and a default-environment container with no sleutel.env/scope labels at all); failed before: true): Before: removed 6 instead of 3 (chat-2's went too). Cure: the match is by recomputed name, with a missing sleutel.env read as 'default' (as status.js does).
- Runner stop by chat leaves a chat whose name only starts the same alone (tests: boxes.test.js 'stop for a chat leaves a chat whose name only starts the same alone' (chat-10, chat-1_alpha-2, chat-1x); failed before: true): Before: removed 4 instead of 1. Cure: exact name equality on the hash, no prefix logic.
- Guards for unchanged stop behaviour (extra, beyond the design list) (tests: boxes.test.js 'stop for a chat leaves a workspace alone that is being made' and 'stop by box still wins over a chat, and naming nothing still means everything'; failed before: false): Guard tests, passed first on bae6b0b as they pin what must not change: making.has(n) still protects a workspace being made; box wins over session; {} still means everything. The existing stop tests (household) all still pass.
- Runner /stop refuses a session that is not one (tests: runner/test/unit/routes.test.js 'a stop with a session that is not one is refused and removes nothing' ('x', '../etc', 5, '', 12345, ['chat-1'], {id:'chat-1'}, 'chat 1', 'chat-1:alpha', 65 x's; alone, with env+wipe, and next to a valid box; an invalid box is still refused first with error 'box'); failed before: true): Before: answered ['json', 200, {from:'stop'}] instead of 400 {error:'session'}. Cure in routes.js: after the box and env checks, b.session != null that is not a string or does not match SESSION gives 400 {error:'session'}. Requiring a string matters: 12345 and ['chat-1'] would otherwise pass the regex. Header comment names the new form.
- Runner /stop hands a stop for a chat to boxes (tests: routes.test.js 'a stop for a chat goes to the part that removes sandboxes with the chat'; failed before: false): Passed first on bae6b0b: the route already handed the body on unchanged; it is kept as the design's hand-over guard ({session}, {session, env, wipe}, {session:null, box}).
- Status offers stop by chat (tests: runner/test/unit/status.test.js 'the status offers stop by chat' (MAX_BUILT 0 and 12; right after 'stop'); failed before: true): Before: features were workdir,usage,stop. Cure: status.js features ['workdir', 'usage', 'stop', 'stop-chat', ...packages].
- Changed tests: pinned feature lists gain 'stop-chat' (tests: runner/test/unit/status.test.js:34 'what a server offers, its limits and its defaults'; status.test.js:55 and :56 'extra packages are only a feature when the server keeps images for them'; runner/test/unit/start.test.js:106 'with a Docker that answers, the whole runner reports what the server offers, from its settings and from what Docker says'; failed before: true): These failed after the status.js cure (as expected) and were changed only by inserting 'stop-chat' after 'stop'.
- API refuses a stop whose session is not a chat id (tests: api/test/unit/sandbox.test.js 'a stop with a session that is not a chat id is refused and reaches no runner' ('x', '../a', 5, '', {}, 12345, ['chat-1'], {id:'chat-1'}, true, 'chat 1', 65 x's; alone, with box, with env+wipe: 400, nothing sent, nothing logged, limit not asked); failed before: true): Before: the session was dropped and the stop went to the runner (r.status undefined, i.e. passed through, instead of 400). Cure in api/lib/sandbox.js: stop.refuse gives [400, 'This is not the id of a chat.'] when b.session != null and who.session (isId) is empty.
- API passes a stop for a chat on (tests: api/test/unit/sandbox.test.js 'a stop for a chat passes the chat on' (also: the log gets what the runner got; a stop without a chat has no session key at all); failed before: true): Before: the forwarded body had no session. Cure: forward {owner, box, env, ...(session ? {session} : {}), wipe}, so bodies without a chat are unchanged (sandbox.test.js pinned bodies and api.test.js:1669-1670 stay green).
- Changed test: 'file, log, stop and status: what each passes on' gets one more stop with a session (tests: api/test/unit/sandbox.test.js 'file, log, stop and status: what each passes on' (added post('stop', {session:'chat-1', env:'alpha', wipe:true, box:7}) expecting {owner, env:'alpha', session:'chat-1', wipe:true}); failed before: true): Failed before on the missing session: 'chat-1'; passes after the forward cure. The two existing pinned stop bodies there are unchanged.

### Not done

- Activity-log stop line with the chat (api/lib/audit.js): SYNC's server part owns api/lib/audit.js and its tests now; per design 4.2/6.4(g) it goes to SANDBOX-AFTER. The exact line is in linesForMerge. Until then a stop by chat is logged as a bare stop, and nothing sends one yet.
- Any page change (sending a stop by chat, the sbxHas comment in web/app/sandbox/api.js): Outside this step's files; the page part (SANDBOX-AFTER (b), MULTI-COMPUTER) sends {session: chat.id, wipe: true} only when sbxHas('stop-chat').
- Step B0 (MC-RULES: web/app/core/computers.js): That is step 2 of this package, not this step.

### Lines for the merge

1) For SANDBOX-AFTER (design 6.4 (g)), api/lib/audit.js line 13, replace
  stop: fwd => ({ box: fwd.box, env: fwd.env, wipe: fwd.wipe || undefined }),
with
  stop: fwd => ({ box: fwd.box, env: fwd.env, chat: fwd.session, wipe: fwd.wipe || undefined }),
(leaving the chat out for private chats is SANDBOX-AFTER's own decision; fwd.session is present only on a stop for a chat, so every other stop line stays byte for byte the same). Its test in api/test/unit/audit.test.js, in 'stopping a sandbox is written down too' (line 70-74), add
  audit.record(dir, 'stop', { owner: 'o', box: undefined, env: 'alpha', session: 'chat-1', wipe: true }, 200, answer({ ok: true }));
and extend the expected lines with
  { t: 1700000000000, what: 'stop', env: 'alpha', chat: 'chat-1', wipe: true }
api/test/api.test.js (SYNC's) needs nothing: its stops carry no session, so 1669-1670 and 1711-1717 stay green (checked: api suite 479 pass).

2) README.md: no line describes the body of /stop today (only the route table row at line 119), so nothing is required. Optional, if SYNC's server part wants it, line 119 could read:
| `POST /api/sandbox/{run,file,log,stop,status}` | Proxy to the sandbox runner (120 commands a minute per user). A stop names one sandbox (`box`), the sandboxes of one environment (`env`), of one chat (`session`, optionally with `env`; refused with 400 when it is not a chat id), or nothing for all of them. |

3) Not a merge line but for the page package: web/app/sandbox/api.js:24's comment `// packages, workdir, usage, stop` may add `stop-chat`.

### Checks

```

NO_INSTALL=1 bash check-all.sh /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg/mc-now (after both commits): lint 4 problems (0 errors, 4 warnings), same as base; arch pass 10 fail 0; unit pass 267 fail 0; api pass 479 fail 0 skipped 3 todo 2 (484 tests; base 482 = 477 + 3 + 2, plus the 2 new); runner pass 444 fail 0 (base 433, plus 11 new: 8 boxes, 2 routes, 1 status). The step's own command (node --test runner/test/unit/*.test.js runner/test/spec.test.js runner/test/egress.test.js api/test/*.test.js api/test/unit/*.test.js): 928 tests, 923 pass, 0 fail, 3 skipped, 2 todo (the two todo are api.test.js sync tests, as on base). No runner was started, no Docker or e2e test, no install, no browser set.

```

### Report

I built MC-RUNNER, stop by chat (design 4.2 and 6.1), on pkg-mc-now as two commits: d947fdb for the runner and bb938df for the API. Every check matches the base or adds to it, and nothing that passed on bae6b0b fails now.

What changed:
- runner/lib/routes.js: /stop refuses a `session` that is given but is not a string matching SESSION, with 400 {error:'session'}. The box and env checks still come first, and the header comment names the new form.
- runner/lib/boxes.js: stop takes `{ owner, box, env, session, wipe }`.
  - `box` still wins, and naming nothing still means everything.
  - With `session`, a container or volume belongs to the chat when its sleutel.scope label is not 'shared' and its name equals boxName(owner, {id: label sleutel.env, or 'default' when missing, scope:'chat'}, session). With `env` as well, only that environment's.
  - No new label is added, so sandboxes and stored workspaces made before this change are found too.
  - A shared workspace is never matched by a chat, with or without wipe.
  - The existing parts stay as they were: workspace removal, the making guard, usage and the replaced notes.
- runner/lib/status.js: features is now ['workdir','usage','stop','stop-chat',(packages)].
- api/lib/sandbox.js: the stop kind has `refuse`. A `b.session` that is given but is not a chat id (isId) gets 400 {error:'This is not the id of a chat.'}; nothing is sent, logged or counted. The forward adds `session` only when there is one, so every stop body sent today, all of which name no chat, reaches the runner unchanged. The pinned bodies at sandbox.test.js and api.test.js:1669-1670 stay green.

Tests (the logs of the failing runs on the old code are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/mc-runner/runner-before.log and api-before.log):
- **Failed first, then passed:**
  - all 6 boxes tests the design lists (each removed too much: 4/2/2/3/6/4 removed instead of 2/1/1/2/3/1);
  - routes 'a stop with a session that is not one is refused and removes nothing' (got 200, not 400);
  - status 'the status offers stop by chat';
  - api 'a stop with a session that is not a chat id is refused and reaches no runner';
  - api 'a stop for a chat passes the chat on'.
- **Passed first (guards):**
  - routes 'a stop for a chat goes to the part that removes sandboxes with the chat': the route already handed the body on, and the design lists it anyway;
  - two extra boxes guards I added, 'stop for a chat leaves a workspace alone that is being made' and 'stop by box still wins over a chat, and naming nothing still means everything'.
- **Changed tests:**
  - status.test.js:34 'what a server offers, its limits and its defaults';
  - status.test.js:55 and :56 'extra packages are only a feature when the server keeps images for them';
  - start.test.js:106 'with a Docker that answers, the whole runner reports what the server offers…'. These four only gain 'stop-chat'.
  - api/test/unit/sandbox.test.js 'file, log, stop and status: what each passes on' gets one more stop, with session, env, wipe and a non-string box.

Checks (NO_INSTALL=1 check-all on the worktree):
- lint: 0 errors, 4 warnings (as base)
- arch: 10
- unit: 267
- api: 479 pass, 3 skipped, 2 todo (base 477, plus 2 new)
- runner: 444 (base 433, plus 11 new)

For later steps and packages:
- Nothing in web/ sends a stop by chat yet. SANDBOX-AFTER should send {session: chat.id, wipe: true} only when sbxHas('stop-chat').
- The audit.js stop line with `chat: fwd.session`, and its test, are in linesForMerge for SANDBOX-AFTER.
- README describes no /stop body, so no README line is needed; an optional one is in linesForMerge.
- Versions out of step: an older API still drops the session, so the new runner stops everything, which is today's behaviour. An older runner ignores the session, but its /status lacks 'stop-chat', so the page will not send one.
- Notes for step 2 (MC-RULES) are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/mc-runner/NOTES.md.

## Build step mc-rules

Commits: e4c78e2 The rules for giving a chat several computers are ready for the page

### Done

- Module shape: web/app/core/computers.js has no imports and no side effects, and exports exactly the names of design 2.2 (tests: test/unit/computers.test.js 'the module needs no page: it imports nothing and gives exactly the rules of the design'; failed before: true): Failed with ERR_MODULE_NOT_FOUND. Cure: a new plain ES module exporting MAX_COMPUTERS (12), envKey, computersOf, mainOf, switched, offerOf, pinOf, usedIn and reachesMore. It has only consts and functions, and its private clean() is not exported. The test reads the source (no import, no import(), no document/window/storage/fetch/setTimeout) and compares Object.keys of the module.
- computersOf / mainOf: a chat of an older page (tests: 'a chat of an older page has the one computer of its envId'; failed before: true): ERR_MODULE_NOT_FOUND first; it also fails against a do-nothing stub. Cure: no computers array and a string envId gives [envId], with '' (Default pinned by an older page) counting too. A computers value that is not an array is ignored, and reading changes nothing in the chat.
- computersOf: a chat that follows the environment for new chats (tests: 'a chat that never ran a command follows the environment for new chats'; failed before: true): Cure: with no list and no string envId the result is [forNew], and a forNew that is not a string means ''. A null chat (the new-chat screen) works. mainOf follows the default of now.
- computersOf: an envId outside the list becomes the main computer (tests: 'an envId outside the list is added as the main computer'; failed before: true): Cure: a non-empty list plus an envId outside it gives clean([...list, envId]). Against the design sketch this test fails on the full-list case: the sketch gave 13 computers, and 2.1 says at most 12, so the oldest one goes. An envId already in the list leaves the list unchanged.
- computersOf: an empty list means no computer (tests: 'an empty list is no computer, whatever envId says'; failed before: true): Cure: computers [] gives [] and mainOf gives null, whatever envId or forNew say. A contrast case was added so that a stub cannot pass the test.
- switched: switching on (tests: 'switching one on puts it last and envId follows'; failed before: true): Cure: rest = computersOf(chat, forNew) without the key, then the key is put last and envId set to the last one. It works for a chat on a list, a chat that follows the default, an older page's chat and the no-chat draft. Nothing is written by switched itself, and what is written reads back the same. Against the sketch this test failed on the 13th computer, which now pushes the oldest out.
- switched: switching the last one off (tests: 'switching the last one off leaves envId as it was'; failed before: true): Cure: when no computer is left the result is {computers: []} with no envId key, so an older page goes on running the chat where it ran. computersOf of the result is [] and mainOf is null.
- Junk is dropped (tests: 'junk is dropped: other types, doubles, more than 12'; failed before: true): Cure: clean() keeps only strings of at most 64 characters, each in its last place, and the last 12 of them counted after doubles are removed. A list holding only junk counts as empty. switched and pinOf never write a key that is not one. Against the sketch (a Set, which keeps a double in its first place) this failed: a double in its first place could stop the main computer being last.
- offerOf: the last available ones up to the limit (tests: 'the offer keeps the last available ones up to the limit, the main one last'; failed before: true): Cure: list.filter(k => k === '' || available(k)).slice(-n), with n = max(1, floor(limit)) when limit is a finite number, otherwise 3. A main computer that is gone no longer hides the others, Default can always run, and the order and the list are kept. Against the sketch this failed: a limit of NaN offered every computer.
- offerOf: none available, or an empty list (tests: 'with none available the offer is the main one alone, and an empty list offers nothing'; failed before: true): Cure: with nothing available the offer is list.slice(-1) (today's refusal texts); [] gives [] and a non-array gives []. Against the sketch this failed with a TypeError for a list that is not an array.
- pinOf: the pin (tests: 'the pin writes what was offered and never touches a chat that has a list'; failed before: true): Cure: null for no chat, for a chat that has an array (an empty one too) or for keys that are not an array. Otherwise {computers: clean(keys), envId: last}, as a copy. It takes no forNew, so a default that changes during the reply cannot get in. An older page's chat (envId only) is pinned to its offer. Against the sketch this failed with a TypeError on undefined keys.
- usedIn (tests: 'usedIn lists the computers of the steps in the order of first use'; failed before: true): Cure: walks chat.messages[].steps[] in order and collects each step with t 'cmd' and a string computer, without doubles. It skips steps of an older page (no computer), other step kinds, null messages and steps, and steps that are not an array. Only the messages shown are read, not hidden versions. Against the sketch's usedIn (filled in from its comment) this failed with a TypeError on a null chat.
- envKey (tests: 'envKey takes the slot off'; failed before: true): ERR_MODULE_NOT_FOUND first; it also fails against an identity stub. Cure: String(key).split('#')[0], exactly as the design gives it.
- reachesMore (tests: 'reachesMore: none, limited and open, and two limited ones by their hosts and registries'; failed before: true): Cure: networks rank none < limited < open, and a missing or unknown net counts as none, as envSpec, importEnv and the runner read it. Between two limited ones, b reaches more when b.registries is on and a.registries is off, or when b has a host rule that none of a's rules lets through on one of its ports. Host rules are read as runner/lib/hosts.js reads them: case, scheme, path and trailing dot are ignored; '*.x' means the names under x but not x itself; no port means 443 and 80. Against a sketch that compares host text exactly this failed on case and form.
- Preload line (tests: test/arch.test.js 'the page preloads every module, and nothing that is not there'; failed before: true): With the module in place and no line, it failed with 'core/computers.js' missing from the preload list. Cure: one <link rel="modulepreload" href="/app/core/computers.js"> after core/sync-merge.js in index.html.

### Not done

- Any page use of the rules (sandbox/envs.js wrappers forNew/chatComputers/envOfChat/envGone, the offer, the pin, the pills): That is MULTI-COMPUTER (B1-B3, phase 3). Per design 6.2, nothing imports core/computers.js yet.
- SYNC's derived-envId rule (design 2.5): It belongs to SYNC's page part. A note on how to call mainOf is in the report and in NOTES.md.

### Lines for the merge

None from this step (MC-RULES). Its three files (web/app/core/computers.js, test/unit/computers.test.js, and the one preload line in index.html after core/sync-merge.js) belong to the package. The index.html change is a single added line, so a merge with other packages' preload lines only needs both kept.

The lines from step 1 (mc-runner) still stand unchanged, repeated here so they are not lost:
1) For SANDBOX-AFTER (design 6.4 (g)), in api/lib/audit.js line 13, replace
  stop: fwd => ({ box: fwd.box, env: fwd.env, wipe: fwd.wipe || undefined }),
with
  stop: fwd => ({ box: fwd.box, env: fwd.env, chat: fwd.session, wipe: fwd.wipe || undefined }),
In api/test/unit/audit.test.js 'stopping a sandbox is written down too' (lines 70-74), add
  audit.record(dir, 'stop', { owner: 'o', box: undefined, env: 'alpha', session: 'chat-1', wipe: true }, 200, answer({ ok: true }));
and extend the expected lines with
  { t: 1700000000000, what: 'stop', env: 'alpha', chat: 'chat-1', wipe: true }
2) README.md (optional): line 119 may read
| `POST /api/sandbox/{run,file,log,stop,status}` | Proxy to the sandbox runner (120 commands a minute per user). A stop names one sandbox (`box`), the sandboxes of one environment (`env`), of one chat (`session`, optionally with `env`; refused with 400 when it is not a chat id), or nothing for all of them. |
3) For the page package: the comment `// packages, workdir, usage, stop` at web/app/sandbox/api.js:24 may add `stop-chat`.

### Checks

```

NO_INSTALL=1 bash check-all.sh on /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg/mc-now (the tree as committed in e4c78e2; the working tree was clean after the commit):
- lint: 4 problems (0 errors, 4 warnings), the same as the base: versions.js x2, providers.js, visuals.js; none in computers.js
- arch: pass 10, fail 0
- unit: pass 281, fail 0 (base 267, plus 14 new)
- api: pass 479, fail 0, skipped 3, todo 2 (as after step 1)
- runner: pass 444, fail 0 (as after step 1)
The step's own checks: eslint on web/app/core/computers.js is clean; `node --test test/arch.test.js test/unit/*.test.js` gives 291 tests, 291 pass, 0 fail.
No runner was started. There was no Docker, no e2e, no install and no browser set.

```

### Report

I built MC-RULES (design 2.1, 2.2, 2.3, 6.2 and Step B0) on pkg-mc-now as commit e4c78e2, on top of step 1's d947fdb and bb938df. Every check matches the base or adds to it.

**What I built**
- `web/app/core/computers.js` (new, 96 lines): a plain ES module with no imports, nothing on screen and nothing saved. It exports exactly the names of 2.2: `MAX_COMPUTERS` (12), `envKey`, `computersOf`, `mainOf`, `switched`, `offerOf`, `pinOf`, `usedIn` and `reachesMore`. `clean()` stays private.
- `test/unit/computers.test.js` (new): the 13 tests that B0 names, word for word, plus one shape guard (no imports, exactly these exports). It imports the module the way `versions.test.js` does.
- One preload line, `<link rel="modulepreload" href="/app/core/computers.js">`, in `index.html` after `core/sync-merge.js`.
- Nothing imports the module yet.

**Tests failed first**
- With no module, all 14 failed with ERR_MODULE_NOT_FOUND.
- To show each test checks behaviour and not only the import, I ran them against a module with every name that does nothing: 13 of 14 failed on their assertions, and only the shape guard passed.
- I also ran them against the 2.2 sketch, with `usedIn` and `reachesMore` filled in from their comments: 8 of 14 failed. Those failures are exactly the edges listed below.
- The arch preload test failed once the module existed and the line did not ('core/computers.js' missing), and passed after the line was added.
- Logs and probe modules are in `/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/mc-rules/`.

**2.2 against 7 B0:** they do not disagree. Every B0 test name matches 2.2. The one conflict is inside section 2: the 2.2 sketch can produce 13 computers (it adds an envId outside a full list, and `switched` can turn on a 13th), while 2.1 says "At most 12". I kept the limit of 12, so the oldest one goes.

**Where the module goes past the sketch.** Valid input behaves exactly as the sketch; these are the edges:
- A double keeps its last place, so the main computer stays last.
- `switched` and `pinOf` write only keys (strings of at most 64 characters).
- `offerOf`:
  - Default ('') can always run, as the 2.2 comment says.
  - A limit that is not a finite number means 3. The sketch's `Math.max(1, NaN)` offered everything.
  - A list that is not an array offers nothing.
- `pinOf(null, …)`, `pinOf(chat, undefined)` and `usedIn(null)` return null or [] instead of throwing.
- `usedIn` reads only the messages shown, not hidden versions.
- `reachesMore`:
  - A missing or unknown net counts as none, as envSpec, importEnv and the runner read it.
  - Hosts of two limited environments are compared the way `runner/lib/hosts.js` matches them: case, scheme, path and trailing dot are ignored; `*.x` means the names under x but not x itself; no port means 443 and 80.
  - The REGISTRIES list is not copied into the page. A registry host listed by name on one side and through `registries` on the other therefore counts as reaching more, so the question is asked once too often, never once too few.

**Checks** (NO_INSTALL=1 check-all on the worktree)
| Suite | Result |
|---|---|
| lint | 0 errors, 4 warnings (as base) |
| arch | 10 pass |
| unit | 281 pass (base 267, plus 14 new) |
| api | 479 pass, 3 skipped, 2 todo |
| runner | 444 pass |

`node --test test/arch.test.js test/unit/*.test.js`: 291 tests, all pass.

**For later steps and packages** (also in NOTES.md in that folder)
- MULTI-COMPUTER:
  - Pass `available` as `k => !!envById(envKey(k))`; `offerOf` already treats Default as available.
  - Pass the server's sandbox limit as `limit` when /status gives one, and leave it out otherwise (3).
  - For Default, give `reachesMore` `{ net: envNet(null) }`.
- SYNC's page part:
  - Derive envId with `mainOf({ computers: merged })`. Passing a chat that still carries an old envId outside the merged list would make that envId the main one.
  - To keep an older page's move (2.4), read each side through `computersOf` before merging the sets, so an envId outside its list is already in the list. Otherwise the derived envId overwrites the move.
- Step 1's lines for the merge still stand; they are repeated in linesForMerge.

## Check: stop-by-chat

- **nit** (confirmed) runner/lib/status.js:40 (features), together with api/lib/sandbox.js:43 (status forward); design 4.2 'Versions out of step'
  The page check sbxHas('stop-chat') covers only one of the two version mixes. The runner's /status answer reaches the page through the API byte for byte, so with an older API and the new runner the page is told 'stop-chat'. The old API then drops `session` from a stop by chat. The new runner reads what is left, {owner, wipe:true}, as stop everything with wipe, so every sandbox of the person goes, shared workspaces included. Design 4.2 calls this mix 'today's behaviour'. That holds only while nothing sends a stop by chat; once SANDBOX-AFTER sends {session, wipe:true} whenever sbxHas('stop-chat') is true, it wipes everything. install.sh cannot produce this mix: it sets aside, starts and puts back all three containers together, and recover() works all-or-nothing. So the mix needs containers run by hand, which keeps this a nit. A related page-side point: after an install that is rolled back, sbxHas still reads the cached sbxInfo, which can still list 'stop-chat'.
  Evidence: Probe /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/check-stop-by-chat/stop-by-chat.probe.test.js. P10 uses the real status.js of each version: old API + new runner gives features 'workdir,usage,stop,stop-chat,packages'; new API + old runner gives no 'stop-chat'. P8: the old API sends {owner, wipe:true} for {session:'chat-1', wipe:true}, and the new runner then removes every sandbox and workspace of Ann, the shared 'proj' workspace too. P7: the new API with the old runner also stops everything, but the page is not offered 'stop-chat' there. All 10 probes pass, which confirms this behaviour.
  Fix: Have the runner advertise 'stop-chat' only to an API that forwards the session. In runner/lib/status.js, use `return async function status({ owner, detail, chats })` and `features: ['workdir', 'usage', 'stop', ...(chats === true ? ['stop-chat'] : []), ...(MAX_BUILT > 0 ? ['packages'] : [])]`. In api/lib/sandbox.js, use `status: { forward: (b, { owner }) => ({ owner, detail: !!b.detail, chats: true }) }`. The diff is in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/check-stop-by-chat/flag-fix.diff; with it applied, P10 shows the old API no longer gets 'stop-chat'. Tests that change: status.test.js:34, :55-56 and 'the status offers stop by chat' (call status({ owner: ANN, chats: true })); start.test.js:102-106 (ask /status with chats:true); api/test/unit/sandbox.test.js 'file, log, stop and status' (status bodies gain chats:true). api/test/api.test.js:1671-1672 is SYNC's file and needs a merge line adding `chats: true` to both pinned status bodies. Whether or not this is done, design 4.2 should be corrected to say that an old API with a new runner turns a stop by chat into a wipe of everything. SANDBOX-AFTER should also load the status fresh (sbxLoad(true)) before it sends a stop by chat.

### Checked

Stop by chat (MC-RUNNER, design 4.2 and 6.1) on pkg-mc-now (d947fdb, bb938df; e4c78e2 on top). I checked it in a detached worktree, which is now removed with `worktree remove --force`. Nothing in pkg/mc-now was edited. No runner, Docker, e2e, install or browser set was run.

Suites: NO_INSTALL=1 check-all on the worktree gave lint 0 errors / 4 warnings (as base), arch 10, unit 281, api 479 pass / 3 skipped / 2 todo, runner 444. These are the builders' numbers; the output is in check-stop-by-chat/check-all.txt.

Tests failed first: I ran the package's new and changed tests (boxes, routes, status, start, api sandbox) against bae6b0b's code. Exactly the 14 that the report names fail there: 6 boxes, 1 routes, 3 status, 1 start, 3 api. The two boxes guards and the routes hand-over test pass on the base, as claimed.

Probes (all paths below are under /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/check-stop-by-chat/; run with `node --test stop-by-chat.probe.test.js` there): each probe sends a page request through the real API (old = bae6b0b, new = e4c78e2) to the real runner routes and boxes.js on the fake Docker. The copies of both versions are in old/ and new/. All 10 probes pass.
- P1: the same 20 bodies go through old→old and new→new. They cover today's page bodies ({}, {box}, {box, wipe}, {env, wipe} from settings.js:201/223/229/234/248 and editor.js:98) plus junk without a chat (box:7, 'nonsense', env {} / long / with a space, wipe:'yes', session:null with and without box, owner:BOB). For every body, the bytes sent to the runner, the answer, the Docker DELETE calls, the egress removals, the notes and the log record are identical.
- P2: a stop for chat-1, with and without wipe, removes exactly chat-1's alpha and beta sandboxes and its stored-only delta workspace. Kept: chat-10, chat-2, Ann's shared proj workspace, and Bob's chat-1 and shared proj.
- P3: with env, only that environment is touched: proj (shared) → 0, gamma → 0, delta → 1 (stored only), alpha → 1.
- P4: these sessions are refused for {session}, {session, env, wipe} and {session, box}: '', 'x', 'abc', '../etc', '../a', 5, 0, false, true, {}, [], ['chat-1'], {id}, 'chat 1', 'chat-1:alpha', '@shared', 65 x's, 'chat-1\n', 12345. The API gives 400 'This is not the id of a chat.', with nothing sent, logged or removed. The runner route alone gives 400 'session' for the same values.
- P5: with both box and session, box wins and the forwarded body carries both.
- P6: Bob's chat-1 is never touched.
- P9: odd labels. A shared container and volume without a scope label are never matched. A container with no labels at all in the default environment is found, also with env 'default'. A chat workspace that has only its -ws volume is removed.
- P7, P8, P10: the version mixes (see the finding).

Other checks:
- Volumes and containers have carried sleutel.env and sleutel.scope since ca4e7b2 (disk.js:44, container.js:15). spec.id is never empty and never contains ':'. So the recomputed name finds everything made since environments existed and cannot collide across owners or chats.
- The /var/tmp volume is anonymous.
- install.sh's own check sends {wipe:true} alone (install.sh:174), so the runner must keep accepting a stop that names nothing. The fix I propose therefore does not refuse it.
- The audit line for the merge is right. I applied it with its test in my worktree: audit, sandbox and api.test.js give 168 pass, 0 fail, 3 skipped, 2 todo. Then I reverted it.
- The README claim is right: line 119 is the only /stop line.
- Nothing in web/ sends a session on /stop today, so the new refusals change no answer the page gets.

Note for SANDBOX-AFTER, which follows the design and is not a defect here: {session:null} and a missing session both still mean everything, as on bae6b0b. A page that builds {session: chat && chat.id} with no chat would stop and wipe everything, so the stop body should be built only when chat.id is a string.

## Check: rules

- **should** (confirmed) web/app/core/computers.js:51-56 (pinOf) and test/unit/computers.test.js:202-203
  pinOf also pins a chat from an older page, one that has an envId and no list, although design 1.6 and the 2.2 comment say the pin is only for "a chat that follows the default". A chat with a string envId follows no default: computersOf already reads it as [envId], and today's tool.js:124 pins only when envId is not a string. The extra pin turns the chat into a list chat. After that, when an older page moves it (menu.js:26 pickEnv writes envId only), the move adds a computer instead of moving the chat. The computer the person moved away from stays switched on and is offered to the next reply.
  Evidence: Probe P15 in check-rules/probes.test.js, on branch code e4c78e2. Chat {envId:'eopen'}; pinOf(chat, offerOf(computersOf(chat,''), ()=>true)) writes {computers:['eopen'], envId:'eopen'}. The older page then sets envId='equiet'. computersOf now gives ["eopen","equiet"], where without the pin it gives ['equiet']. So the open-internet computer stays on next to Quiet room. P3 and P8 fail for the same reason. With the fix, P3, P8 and P15 pass, and arch + unit pass 291/291.
  Fix: In pinOf: `const computers = !chat || Array.isArray(chat.computers) || typeof chat.envId === 'string' || !Array.isArray(keys) ? [] : clean(keys);`. Extend the comment: a chat with an envId (an older page pinned or moved it) follows no default and is not pinned. In test/unit/computers.test.js replace lines 202-203 with `assert.strictEqual(pinOf(copy(OLD), ['equiet']), null);` and `assert.strictEqual(pinOf({ id: 'k3', envId: '' }, ['']), null);`. The exact diff is in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/check-rules/fixes.diff.
- **nit** (confirmed) web/app/core/computers.js:47 (offerOf)
  offerOf treats only the literal key '' as Default. Design 2.1 and 4.3 say a later second computer of an environment uses the key 'id#2' "without changing anything here". The builder's NOTES.md:27 tells the page to pass available = k => !!envById(envKey(k)). envById('') is null, so with that available a second Default ('#2', whose envKey is '') is never offered, and the claim fails for Default.
  Evidence: Probe P7: offerOf(['', '#2'], k => !!envs[envKey(k)]) gives [''] where ['', '#2'] is expected. It passes once the fix is applied.
  Fix: `const ok = list.filter(k => envKey(k) === '' || available(k)).slice(-n);`. Add `assert.deepStrictEqual(offerOf(['', '#2', 'equiet'], k => k === 'equiet'), ['', '#2', 'equiet'], 'a second Default too');` after test/unit/computers.test.js:176.
- **nit** (confirmed) web/app/core/computers.js:76-78 (ruleOf)
  ruleOf drops a host entry that is not a string, but the runner reads every entry as String(raw) (runner/lib/hosts.js:20), and envSpec (envs.js:37) sends e.hosts unchanged. For b, the computer that would run the command, that is the unsafe direction: the runner lets b reach the host, yet reachesMore says b does not reach more. Only hand-made settings can hold such an entry: the editor and importEnv (envs.js:86) keep strings only.
  Evidence: Probe P13: b={net:'limited', hosts:[['evil.example.net']]}, a={net:'limited', hosts:['api.example.com']}. The runner's matcher lets b reach evil.example.net:443 (truth true), but reachesMore(b,a) gives false. P12 (20000 random limited pairs of string hosts, checked against the runner's matcher) found 0 unsafe answers, so only non-string entries hit this.
  Fix: Replace the first two lines of ruleOf with `let s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''), port = 0;`. Add `assert.strictEqual(reachesMore(lim([['evil.example.net']]), lim(['api.example.com'])), true);` after test/unit/computers.test.js:286. The existing line 286 still passes.

### Checked

Lens: MC-RULES (web/app/core/computers.js, test/unit/computers.test.js, the index.html preload line) on pkg-mc-now e4c78e2. I worked in my own detached worktree, check-mc-now-rules, which is now removed. Nothing in pkg/mc-now was edited.

Read: design sections 0, 1.4, 1.5, 1.6, 1.10.1, 2.1-2.6, 3.1, 4.3, 4.4, 6.2, B0, B1 (the pin test) and 'Changes after the attack'. Also runner/lib/hosts.js, nets.js and spec.js (net none/limited/open, registries, hosts, legacy internet), and web/app/sandbox/envs.js (envNet, envSpec, importEnv, useForNewChats), editor.js (fields net/registries/hosts), menu.js pickEnv and tool.js:118-130 (today's pin).

Checks: NO_INSTALL=1 check-all on the branch as committed gives lint 0 errors 4 warnings (the base's 4: versions.js x2, providers.js, visuals.js), arch 10, unit 281, api 479 pass 3 skipped 2 todo, runner 444. These match the builder's report and the base plus the new tests. eslint on computers.js is clean. arch plus computers.test.js pass 24/24. Nothing that passed on bae6b0b fails: the commit adds only two new files and one preload line, and arch's preload test passes.

Probes (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/check-rules/probes.test.js, 15 node tests):
- P1: the module loads alone from an empty folder, so it imports nothing.
- P2: deep-frozen chats, lists, keys and envs go through every function. Nothing is mutated, nothing throws, and returned arrays are fresh, so a caller that mutates a result leaves the chat untouched.
- P3: older chats with envId only, envId '', no envId, or a deleted envId. The deleted one is offered alone (today's refusal). A gone main computer no longer hides the others.
- P4: junk ids are handled: '__proto__', 'constructor', '#', 'id#2', emoji, NUL, 64/65 characters, sparse arrays, array-likes. Lists of 1e6 items (half junk, all the same, or all junk) finish in under 1 s.
- P5: 300 random walks of 60 steps each mix switches on and off, older-page moves of envId, changes of the default and offer+pin. The invariants hold: at most 12, no doubles, strings only, a key switched on is the main one, a key switched off is gone, the rest keeps its order, envId equals the main one, and what is written reads back the same.
- P6: offerOf limit edges (2.9, NaN, null, Infinity, 0, -1, string) behave as follows: the oldest are left out, a gone main lets the last available one become the offer's main, and Default always runs.
- P9: usedIn skips hidden versions, older steps with no computer, other step kinds and junk.
- P10: envKey.
- P11 and P12, reachesMore against the runner's own matcher (hosts.js parseRule/matcher with REGISTRIES):
  - every pair of the kinds (missing, none, limited, limited+registries, limited+hosts, open, none-with-hosts) gives no unsafe answer;
  - 20000 random limited pairs with case, scheme, path, trailing dot, wildcard and port variants give 0 unsafe answers.
  - All 469 over-asking answers were a registry host named on one side and reached through registries on the other. This is the builder's deliberate choice, and correct: a page copy of REGISTRIES could be longer than an older runner's list, which would turn an over-ask into an under-ask. It is kept as todo probe P14 and not reported.

On the branch, P3, P7, P8, P13 and P15 fail; they are the three findings. With fixes.diff applied, arch + unit pass 291/291, the probes give 14 pass and 1 todo, and eslint is clean.

Also checked, no finding:
- reachesMore's lax ruleOf accepts junk (port 0, IP addresses, '@'). Any environment holding such entries is refused whole by the runner (spec.js:38-40, hosts.js:23,27), so this can only cause over-asking.
- The builder's note that an unknown net is read as none 'as the runner reads it' is imprecise: the runner refuses an unknown net (400) and envSpec passes it through. It is harmless, because such an environment can run nothing.
- Default must be passed to reachesMore as {net: envNet(null)}; this is the page's job and is noted in the builder's NOTES.md.
- The junk-only list counts as [], the 64-character key limit, the doubles kept in their last place and MAX_COMPUTERS 12 all match 2.1 and 2.2.

Notes, check-all.txt, fixes.diff and NOTES.txt are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/check-rules/. No runner, Docker, install or browser set was used.

## Repair round 1

Commits: f46eb57 Stopping one chat's sandboxes is offered only where it cannot stop them all, eb3b60d A chat an older page moved to another computer keeps moving, not adding, a605d21 A second Default computer is offered, and odd host entries count as reach

### Done

- stop-by-chat (nit): the runner offered 'stop-chat' through an older API, which drops the session, so a stop by chat would wipe every sandbox and workspace, shared ones too (tests: runner/test/unit/status.test.js: new test 'an older API, which drops the chat of a stop, is not told about stop by chat' (chats undefined/false/'yes'/1/{} gives no 'stop-chat', with MAX_BUILT 0 and 12). The test once named 'the status offers stop by chat' is now '...to an API that passes the chat of a stop on'. The pinned lists at :30, :55 and :56 call status({ owner, chats: true }). runner/test/unit/start.test.js: the whole runner is asked /status with chats:true (full pinned answer), and a second /status without chats must give ['workdir','usage','stop','packages']. api/test/unit/sandbox.test.js 'file, log, stop and status: what each passes on': both status bodies gain chats:true, and a browser-sent chats:false is overridden.; failed before: true): runner/lib/status.js: status({ owner, detail, chats }) lists 'stop-chat' only when chats === true. api/lib/sandbox.js: status.forward sends { owner, detail, chats: true }. This is the checker's flag-fix.diff, with comments added. The checker's probe, run against the fixed code with P10's expectation for old API + new runner flipped to false, gives 10/10. Its copy is scratchpad/ux/build/mc-now/fix-round/stop-by-chat.after.probe.test.js, run against scratchpad/ux/build/mc-now/fix-round/mine.
- rules (should): pinOf pinned a chat from an older page (it has an envId and no list), so a later move by an older page added a computer instead of moving the chat (tests: test/unit/computers.test.js 'the pin writes what was offered and never touches a chat that has a list': pinOf(OLD) and pinOf({envId:''}) are null. New scenario: a chat {envId:'eopen'} is pinned through offerOf(computersOf(...)) and then an older page sets envId 'equiet'; computersOf must give ['equiet'].; failed before: true): pinOf also returns null when typeof chat.envId === 'string'. The comment says why. Checker probes P3, P8 and P15 now pass.
- rules (nit): offerOf treated only the literal '' as Default, so a later second Default ('#2') was never offered when available is k => !!envById(envKey(k)) (tests: test/unit/computers.test.js: offerOf(['', '#2', 'equiet'], k => k === 'equiet') must give ['', '#2', 'equiet'].; failed before: true): The filter uses envKey(k) === '' || available(k). Checker probe P7 passes.
- rules (nit): ruleOf dropped a host entry that is not a string, while the runner reads String(raw). So reachesMore said b does not reach more when b can reach such a host (the unsafe direction). (tests: test/unit/computers.test.js reachesMore test: reachesMore(lim([['evil.example.net']]), lim(['api.example.com'])) must be true. A guard, [['api.example.com']] against ['api.example.com'], must be false.; failed before: true): ruleOf starts with String(raw == null ? '' : raw), as in runner/lib/hosts.js parseRule. The existing line with [5, null, '', '*.'] still passes. Checker P12 (20000 random pairs) finds 0 unsafe and P13 passes. I also tried mirroring parseRule's port-range and name checks, then took that back: the runner refuses a whole environment with any such entry (nets.js:47), so those cases never run. The comment now says so instead.

### Not done

- Correct design 4.2 'Versions out of step' (an older API with the new runner turned a stop by chat into a wipe of everything): The design file is the main session's scratchpad document, not a file of this package. The text to use is under linesForMerge.
- Page side: load the status fresh (sbxLoad(true)) before sending a stop by chat. After an install that is rolled back, the cached sbxInfo can still list 'stop-chat'.: This is in web/app/sandbox/, which belongs to SANDBOX-AFTER, and nothing sends a stop by chat yet. The note is under linesForMerge.

### Lines for the merge

1. api/test/api.test.js (SYNC's file). In the test 'log, stop and status go to the runner under the owner the server knows, not one the caller names', the two pinned /status bodies (at bae6b0b they are lines 1671-1672) each gain chats: true. Write them as:
  await ok(sandbox(p, 'status', { detail: 1, owner: 'someone-else' })); assert.deepEqual(last(p), ['/status', { owner: p.owner, detail: true, chats: true }]);
  await ok(sandbox(p, 'status')); assert.deepEqual(last(p), ['/status', { owner: p.owner, detail: false, chats: true }]);
Without this line that single test fails on pkg-mc-now. With it, a plain copy of the branch gives api 479 pass, 0 fail, 3 skipped, 2 todo.
2. Design 4.2 'Versions out of step', for the main session's DESIGN.md. Replace the first bullet with: "An older API with the new runner: the older API sends /status as { owner, detail } without chats: true, so the runner does not list 'stop-chat' and the page sends no stop by chat. Without that flag, the older API would drop the session and the runner would read { owner, wipe: true } as a stop of everything, shared workspaces included." Also in 4.2 and 6.1: the runner lists 'stop-chat' only when /status carries chats: true, which api/lib/sandbox.js always sends.
3. SANDBOX-AFTER: before sending { session: chat.id, wipe: true }, load the status fresh (sbxLoad(true)) and only then check sbxHas('stop-chat'). The page itself sends nothing new to /status: the API adds chats: true. When api/lib/audit.js gets `chat: fwd.session` in the stop line, that is unchanged from before.

### Checks

```

NO_INSTALL=1 bash check-all.sh on the worktree at a605d21: lint 4 problems (0 errors, 4 warnings), exit 0. arch: 10 pass, 0 fail. unit: 281 pass, 0 fail. api: 478 pass, 1 fail, 3 skipped, 2 todo. runner: 445 pass, 0 fail.

The one api fail is api/test/api.test.js 'log, stop and status go to the runner under the owner the server knows, not one the caller names'. It pins the /status body without chats:true, and merge line 1 fixes it. On a plain copy of HEAD (git archive) with that line applied, the api suite gives 479 pass, 0 fail, 3 skipped, 2 todo. That copy has since been removed and its log is scratchpad/ux/build/mc-now/fix-round/api-merged.log.

Before the cures, the new and changed tests failed. runner status.test.js: 1 fail. start.test.js: 1 fail ('an older API is not told about stop by chat'). api sandbox.test.js: 1 fail. test/unit/computers.test.js on the old module: tests 9, 11 and 14 fail.

Checker probes after the cures: check-rules/probes.test.js with TREE=the worktree gives 14 pass, 0 fail, 1 todo (P14 is deliberate over-asking). The stop-by-chat probe on the fixed code gives 10/10 with P10's expectation for old API + new runner set to false.

Base (bae6b0b) for comparison: lint 0 errors 4 warnings, arch 10, unit 267, api 477 pass/3 skipped/2 todo, runner 433. The browser set and test/install were not run, as the package says.

```

### Report

I fixed all four confirmed findings on pkg-mc-now in three commits on top of e4c78e2, each with a test that failed first. One api test fails on the branch until merge line 1 is applied.

**1. Stop by chat through an older API (nit), commit f46eb57.**
- The runner now lists 'stop-chat' in /status only when the request carries chats: true.
- The new API always sends that flag. An older API does not, so through it the page is never told 'stop-chat' and never sends a stop that the old API would turn into a wipe of everything.
- This is the checker's flag-fix.diff.
- It changes the /status body the runner gets, which api/test/api.test.js pins at 1671-1672. That file belongs to SYNC, so the change is merge line 1, and that one test fails on the branch until it is applied. On a plain copy with the line applied, the api suite is fully green: 479 pass, 3 skipped, 2 todo.
- I considered having the page ask for the flag instead, which would keep api.test.js green. I chose the checker's version because the API states its own ability and the page needs no change.

**2. pinOf (should), commit eb3b60d.**
- A chat that already has an envId is no longer pinned. A later move by an older page now moves the chat instead of adding a computer.

**3. offerOf (nit), commit a605d21.**
- Any computer of Default, including a later '#2', is always offered (envKey(k) === '').

**4. ruleOf (nit), commit a605d21.**
- A host entry is read as String(raw), as the runner reads it.
- I briefly added the runner's port-range and name checks to ruleOf too. I removed them: the runner refuses the whole environment when it has such an entry (runner/lib/nets.js:47), so those cases never run. The comment now says that instead.

**Checks:**
- Branch: lint 0 errors / 4 warnings; arch 10; unit 281; api 478 pass + 1 fail (the pinned test above); runner 445.
- The checker's rules probes: 14 pass, 1 deliberate todo.
- The stop-by-chat probe: 10/10, with P10 now expecting no 'stop-chat' for an old API with the new runner.

**Files changed** (all on the package's list): runner/lib/status.js, api/lib/sandbox.js, runner/test/unit/status.test.js, runner/test/unit/start.test.js, api/test/unit/sandbox.test.js, web/app/core/computers.js, test/unit/computers.test.js.

**Left for others** (texts in linesForMerge):
- Correct design 4.2.
- SANDBOX-AFTER: call sbxLoad(true) before a stop by chat.

**Scratch files**, under /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/fix-round/:
- stop-by-chat.after.probe.test.js and mine/ (the probe against the fixed code)
- api-merged.log (the api run with the merge line)
- computers.after.js, computers.final.js, computers.test.final.js, rules.diff, pin.diff (used to split the commits)

## Recheck 1

- closed: stop-by-chat (nit): with an older API and the new runner the page was told 'stop-chat', and the older API turned a stop by chat into a wipe of every sandbox and workspace: runner/lib/status.js now lists 'stop-chat' only when chats === true, and api/lib/sandbox.js status.forward always sends { owner, detail, chats: true }. I ran the checker's original probe (check-stop-by-chat/stop-by-chat.probe.test.js) against the committed worktree, not the builder's copy, with NEW = the worktree. Only P10 fails, with 'old API + new runner: workdir,usage,stop,packages', which means the old API no longer gets 'stop-chat'. With P10 expecting false for that mix (recheck-1/stop-by-chat.recheck.probe.test.js) the probe gives 10/10. New API + old runner still gives no 'stop-chat' (P7). Strict === true: the new status test checks undefined, false, 'yes', 1 and {}, and the API overrides a browser-sent chats:false. Nothing else asks the runner for /status in a way that needs the feature: the only API path is sandbox.js, install.sh:164 asks /status {} for images only, the e2e test checks only 'packages'/'workdir', and the browser tests route /api/sandbox/status themselves. HEAD's tests run on e4c78e2's code fail: sandbox.test 'file, log, stop and status', the start.test whole-runner test, and the status.test older-API test. The one api fail on the branch is api.test.js:1666 (pinned bodies at 1671-1672). On a git-archive copy with merge line 1 applied, the api suite gives 479 pass, 0 fail, 3 skipped, 2 todo (recheck-1/api-merged.log).
- closed: rules (should): pinOf pinned a chat of an older page (envId, no list), so a later move by an older page added a computer instead of moving the chat: pinOf returns null when typeof chat.envId === 'string'. The checker's probes P3, P8 and P15 pass on the worktree and fail on e4c78e2. My variants (recheck-1/rules-variants.probe.test.js) also pass. V1: for envId undefined, null, 5, {}, false, '', 'eopen' and 64 x's, pinOf pins exactly when computersOf says the chat follows the default. V2: chats that start at '', 'eopen' or 'artex' get a new-page first command, then an older page moves them to 'equiet', '' and 'eopen'. Each move gives [to] and never adds. V3: a chat that follows the default is still pinned to the offer, not to the later default. V1 and V2 fail on e4c78e2.
- closed: rules (nit): offerOf treated only the literal '' as Default, so a later second Default ('#2') was never offered with available = k => !!envById(envKey(k)): The filter is now envKey(k) === '' || available(k). Checker P7 passes, and it fails on e4c78e2. Variant V5, offerOf(['', '#2', 'equiet#2', 'gone', 'gone#2', 'equiet'], k => !!envs[envKey(k)], 9), gives ['', '#2', 'equiet#2', 'equiet']. available is asked only about the non-Default keys. The limit, the main-alone fallback and non-string keys behave as before.
- closed: rules (nit): ruleOf dropped host entries that are not strings, while the runner reads String(raw), so reachesMore said b reaches no more when b could reach such a host: ruleOf starts with String(raw == null ? '' : raw), as runner/lib/hosts.js parseRule does. Checker P12 (20000 string pairs) finds 0 unsafe and P13 passes. Variant V6 uses 20000 random limited pairs whose entries are strings, [host], [[host]], toString objects, two-host arrays, null, 5, true, {} and undefined. Of the 10998 pairs the runner accepts, 0 are unsafe; e4c78e2 gives 1542 unsafe. The new comment is right: nets.js:47 limited.hosts refuses the whole environment on any entry parseRule rejects, so the missing port and name checks only make reachesMore ask more often, never less. The new throw on an Object.create(null) entry (V7) matches the runner and cannot come from JSON settings.

### New problems

- **nit** linesForMerge (none given) for DESIGN.md §2.2 pinOf and Step B1; web/app/core/computers.js:51-57 vs web/app/sandbox/tool.js:124: pinOf now never pins a chat whose envId is a string. Today tool.js:124 writes chat.envId at the first command. If B1 keeps that line and calls pinOf(chat, offer.keys) after it, pinOf returns null for every chat. The pin is then whatever line 124 wrote, envOfChat at run time, which is the race that 'Changes after the attack' item 5 set out to close. Design §2.2 still shows the old pinOf, which pins a chat with an envId. The repair's merge lines say nothing about this new contract. (fix: Add a merge line for the main session's DESIGN.md §2.2 and Step B1: 'pinOf never pins a chat with a string envId (a chat an older page pinned or moved). B1 calls pinOf(chat, offer.keys) in place of tool.js:123-124, before anything writes envId, and removes that line.' B1's pin test (the default changes during the reply) will then catch a wrong order.)
- **nit** linesForMerge 3 (SANDBOX-AFTER), against web/app/sandbox/api.js:16-21: The advice 'load the status fresh (sbxLoad(true)) and only then check sbxHas('stop-chat')' does not protect the case it is meant for. When the fresh /status call fails, sbxLoad resolves null and keeps the old sbxInfo, so sbxHas still reads a cached list that can name 'stop-chat'. (fix: Word merge line 3 as: `const st = await sbxLoad(true); if (st && Array.isArray(st.features) && st.features.includes('stop-chat')) send { session: chat.id, wipe: true }`. Decide on the value sbxLoad(true) returns, not on sbxHas.)

### Checks

All four findings are closed, and the repair breaks nothing I could find. My two new problems are both nits in the hand-over notes, not in the branch's code.

I worked on my own detached worktree of pkg-mc-now at a605d21; it is removed, and scratchpad/pkg/mc-now is untouched at a605d21.

**Package checks** (NO_INSTALL=1 check-all.sh on the worktree), the same numbers the repair reported:
- lint: 0 errors and 4 warnings, all in versions.js, providers.js and visuals.js (none in computers.js).
- arch: 10 pass.
- unit: 281 pass (base 267).
- api: 478 pass, 1 fail, 3 skipped, 2 todo. The fail is api.test.js:1666, whose pinned /status bodies are at 1671-1672 and need merge line 1. On a git-archive copy with merge line 1 applied, api gives 479 pass, 0 fail, 3 skipped, 2 todo; the base had 477 pass.
- runner: 445 pass (base 433).

**Probes:**
- The checker's rules probes, run on the worktree: 14 pass and 1 todo (P14, deliberate). On e4c78e2, P3, P7, P8, P13 and P15 fail.
- The checker's stop-by-chat probe, pointed at the committed worktree: 10/10 with P10 expecting no 'stop-chat' for the old API with the new runner. With the original expectation only P10 fails, because that mix now gets 'workdir,usage,stop,packages'.
- My rules variants V1-V7: 7/7 pass on the worktree. On e4c78e2, V1, V2, V4, V5 and V6 fail; V6 found 1542 unsafe pairs before the repair and 0 after.

**The repair's tests and commits:**
- HEAD's new and changed tests, run on e4c78e2's code: 6 fail, so each one failed before the cure.
- Each of f46eb57, eb3b60d and a605d21 alone passes the touched unit files (54/54).
- Every file the package changed (12 since bae6b0b) is on its list; index.html gains only the one modulepreload line.
- All three commits carry the attribution lines.

**What else I checked for breakage:**
- The only path from the API to the runner's /status is api/lib/sandbox.js.
- install.sh:164 asks /status {} for the images only.
- runner/test/e2e.test.js checks only 'packages' and 'workdir'; I read it and did not run it.
- The browser tests and test/install fake /status without checking the body the runner gets.
- No page code reads 'stop-chat' yet.

**Not run, as the package says:** the browser set, test/install and the runner e2e test.

Notes are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/mc-now/recheck-1/NOTES.txt. The probes are rules-variants.probe.test.js, stop-by-chat.recheck.probe.test.js and stop-by-chat.original-expect.probe.test.js; the outputs are check-all.txt, api-merged.log and logs/, and before/ holds e4c78e2's computers.js and hosts.js, all in that folder.
