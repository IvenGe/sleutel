# sync-server

## Build step s0a-tests-onto-solid

Commits: 84e2ee4 Sync tests on solid before any change: nothing changes yet for a person using Sleutel

### Done

- (1) The five files of b29e834 on the branch (git show b29e834:<path> > <path>): api/test/sync-v1.test.js, test/helpers/api-proc.js, test/helpers/data-folder.js, test/helpers/old-server.js, test/helpers/p0-model.mjs. No code of fix-sync1 taken. data-folder.js and p0-model.mjs are unchanged. (tests: sync-v1 as copied, on bae6b0b in the worktree: 46 tests, 14 pass, 32 todo, 0 skipped, 0 fail, but exit 1. The only cause was test 481 (unhandledRejection 'fetch failed' after the test ended). Every todo fails on today's answer (for example 200 !== 401, 200 !== 409, 'the folder is in the layout of Release 1', ENOENT for trash/). No 'today' test needed a fix for bae6b0b.; failed before: false): These are new tests. The today tests pin today's answers, so they pass at once. The todo tests fail for the reason each mark gives. Log: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s0a-tests-onto-solid/sync-v1-as-copied.log
- (2) test/helpers/api-proc.js: BLANK now also blanks SITE_ANTHROPIC_PER_MINUTE, and BLANK is exported (tests: New test in sync-v1 section 4 (line 752): 'an API of these tests reads no setting from the shell that runs them: every variable of config.js is blank or set by startApi'. It runs readConfig behind a Proxy and requires every name it reads to be in BLANK or to be PORT or DATA_DIR.; failed before: true): With BLANK exported but not yet changed, the test failed with actual ['SITE_ANTHROPIC_PER_MINUTE'], expected []. One entry added to BLANK, and it passes. If a later step adds a config variable without blanking it, this test fails.
- (3) Rollback helper: OLD.solid = 'bae6b0b' in test/helpers/old-server.js (header comment updated). In sync-v1, the rollback loop runs for main (4993912), base (ed2a796) and solid (bae6b0b). The rollback todo is now one for-loop line (line 725) that makes two tests, for main and for solid, each skipped only when available(ref) says its commit is missing. Both stay todo. (tests: rollback: the API of <name> serves a Release 1 data folder, and leaves trash/ and legacy/ alone (main, base, solid): 3 pass. rollback: a folder that Release 1 wrote is served by the version before (main, 4993912 / solid, bae6b0b): 2 todo, both failing on 'the folder is in the layout of Release 1'.; failed before: false): Before OLD.solid existed, the solid entries were skipped ('the code of undefined is not in this checkout'). After the helper change they run: the loop test passes and the todo fails for its stated reason.
- (4) The four untracked files of fx-SYNC1, copied unchanged after checking (cmp identical; fx-SYNC1 not touched): api/test/unit/sync-rules.test.js, test/unit/digest.test.js, test/unit/legacy-hash.test.js, test/fixtures/digest.json (tests: legacy-hash: the 5 pins against web/app/core/sync-merge.js hash (line 12) and against p0-model's hash and signature: 2 pass. digest: the fixture check passes. The page's digestOf test is todo (ERR_MODULE_NOT_FOUND for web/app/core/sync-rules.js). sync-rules.test.js: the digestOf test is todo (Cannot find module ../../lib/sync-rules). All three files run and exit 0 while neither sync-rules.js exists, because both modules are loaded lazily inside the todo tests.; failed before: false): Checked independently. A separate Python FNV-1a over UTF-16 code units gives all 5 pins ('' -> ztntfp.0, 'a' -> 1r9wi7g.1, and so on). A separate Python cyrb53 with a UTF-16 sort gives all 8 fixture digests. The fixture has 8 cases, including an empty list (case 0) and ids out of order (cases 2, 5 and 7); its 'about' matches 3.2's digestOf. In a temp folder, a changed fixture digest made the fixture test fail, and a sync-merge hash without the length suffix made the pin test fail. Nothing needed fixing.
- (5) New test/unit/sw-network-first.test.js: runs web/sw.js in a vm with a fake self, fetch, caches and setTimeout, like sw-click.test.js does, and pins serverFirst for page loads (tests: 6 tests, all passing. (1) The network is asked in the same turn as the page load, even with a kept copy, and its answer is shown when it comes in time. (2) The kept copy answers when the network fails. (3) The kept copy answers on 500, 502, 503 and 504; 401, 403 and 404 are passed on. (4) The kept copy answers at exactly PATIENCE (4000 ms) and not 1 ms before, both when the network says nothing and when the body is only half there; a page that is whole before PATIENCE is shown. (5) With no kept copy, the network's answer is used however late it comes and whatever its status; on a network failure the worker shows its own 'No connection' page. (6) Requests to /api/, /share/ and /cdn-cgi/, as navigations or not, get no respondWith, no fetch and no caches.open.; failed before: false): It pins today's behaviour, so it passes at once. Shown able to fail with copies of sw.js in a temp folder outside the checkout: cache-first serverFirst (5 of 6 fail), PATIENCE 8000, kept copy on 4xx, /api/ going through the worker, headers taken as the whole answer, and giving up without a kept copy. Each mutant fails at least one test. Script and log: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s0a-tests-onto-solid/sw-mutants.js and sw-mutants.log
- (6) sync-v1 test 481 (now line 487, 'Release 1: with SYNC_OLD=closed every unlabelled request gets 401 (3.7)') now waits for all four requests with Promise.all and asserts their statuses as [401, 401, 401, 401]. The line count is unchanged. The run is noted at the top of the file under the ed2a796 note. (tests: node --test api/test/sync-v1.test.js: 49 tests, 16 pass, 33 todo, 0 skipped, 0 fail, exit 0 (was exit 1). The todo still fails on today's answer: [200, 200, 200, 200] against [401, 401, 401, 401].; failed before: true): Before: exit code 1 with 0 fail, and two 'generated asynchronous activity after the test ended ... fetch failed' errors. After: exit 0, no asynchronous-activity errors. Log: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s0a-tests-onto-solid/sync-v1-after.log

### Not done

- The last line of test 481 (now 487) still expects 409 sync2 for a labelled request: My step was only to await the four requests. Main-session decision 1 (a labelled request is still served) is for S1e to apply when it switches the test on, as the plan's step list says ('481 as decided'). The line is never reached today.

### Lines for the merge

None. Every change is in files the package owns: api/test/, test/helpers/, test/unit/ (the new digest, legacy-hash and sw-network-first tests) and test/fixtures/.

### Checks

```

BASELINE of the package (S0a, before any change, NO_INSTALL=1 bash check-all.sh on pkg/sync-server at bae6b0b): lint: 4 problems (0 errors, 4 warnings); arch: pass 10 fail 0 skipped 0 todo 0; unit: pass 267 fail 0 skipped 0 todo 0; api: pass 477 fail 0 skipped 3 todo 2; runner: pass 433 fail 0 skipped 0 todo 0. This matches check-logs/base-bae6b0b.txt; install is left out by NO_INSTALL. Summary and logs: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s0a-tests-onto-solid/baseline.txt and baseline-logs/.
AFTER (commit 84e2ee4): lint: 4 problems (0 errors, 4 warnings); arch: pass 10 fail 0; unit: pass 276 fail 0 skipped 0 todo 1 (+3 digest and legacy-hash, +6 sw-network-first, 1 todo digestOf); api: pass 493 fail 0 skipped 3 todo 36 (+16 sync-v1 pass, +33 sync-v1 todo, +1 sync-rules todo); runner: pass 433 fail 0. A name-by-name diff of the passing tests shows nothing that passed in the baseline failing or missing (unit, api, runner, arch: 0). Logs in after.txt and after-logs/ in the same folder.
node --test api/test/sync-v1.test.js: 49 tests, 16 pass, 33 todo, 0 skipped, 0 fail, exit 0. node --test test/unit/digest.test.js test/unit/legacy-hash.test.js api/test/unit/sync-rules.test.js: 3 pass, 2 todo, exit 0. node --test test/unit/sw-network-first.test.js: 6 pass, exit 0. No browser tests were run (not a gate of this step). No runner, Docker or install.sh was used.

```

### Report

S0a is done in one commit, 84e2ee4 on pkg-sync-server (worktree /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg/sync-server). Nothing changes yet for a person using Sleutel.

What changed:
- **fix-sync1's five test files** from b29e834 are on the branch. Only three lines differ from b29e834:
  - BLANK also blanks SITE_ANTHROPIC_PER_MINUTE, and is now exported.
  - OLD.solid = 'bae6b0b' in the rollback helper.
  - In sync-v1:
    - the run note at the top;
    - a fourth layout line;
    - test 481 waits for its four requests;
    - the rollback loop and the rollback todo also run for solid;
    - one new helper test.
- **The four untracked files of fx-SYNC1** are copied unchanged. A Python FNV-1a and a Python cyrb53, written separately, give every pin and every digest.
- **New test/unit/sw-network-first.test.js** pins serverFirst for page loads. It is shown to fail against six mutated copies of sw.js (cache-first among them) in a temp folder.

**Line numbers in sync-v1: b29e834 line + 6, for every test.** Six header lines were added and nothing else changed line counts. Each todo test by its line now (b29e834 line in brackets) and the step that switches it on:
- **S1d:** 643 (637) 'a record is a head with data last: rev, by, wid, k, hist, shas, at, data (3.1 headOf)' only. It also writes its own trash and repair tests on today's routes. 535 (529) 'revisions rise …' passes throughout.
- **S1e:** switches on the P0 tests that read nothing of a labelled pull:
  - 175 (169) unlabelled delete becomes a proposal;
  - 193 (187) unlabelled settings and projects become proposals;
  - 232 (226) an upload that brings nothing new is dropped;
  - 282 (282, 276 in b29e834) under a lock, 401 for an unlabelled lock change, plain settings or a plain chat (lockGuardP0, envelopeOk);
  - 328 (322) a page whose store lost chats deletes nothing;
  - 511 (505) two unlabelled batches that overlap both become proposals;
  - 587 (581) an old page's upload after a task is a proposal;
  - S0b's twins;
  - 487 (481) SYNC_OLD=closed. Its last line still expects 409 sync2; S1e changes it to 'a labelled request is still served' (main-session decision 1).
  - S1e also removes these 'today' tests: 113 (107), 137 (131), 167 (161), 185 (179), 204 (198), 226 (220), 262 (256), 272 (266), 320 (314), 561 (555).
- **S1f:**
  - 125 (119), 146 (140) and 213 (207): their last lines read oldSeen or legacy from a labelled pull;
  - 346 (340) a labelled put or delete on an old base gets a conflict;
  - 370 (364) equal data writes nothing;
  - 389 (383) 'same';
  - 401 (395) ids= and list=1;
  - 429 (423) boot;
  - 471 (465) proposals removed by done;
  - 497 (491) two labelled batches that overlap;
  - 524 (518) the same millisecond;
  - 570 (564) a task while a labelled upload is under way gets a conflict;
  - 616 (610) a chat over 32 MB is refused;
  - 655 (649) a delete moves to the trash;
  - 666 (660) repairPlan at the first request.
  - 655 and 666 read the P1 pull: deleted as [id, rev], list=1.
- **S1f2:** 415 (409) pages of 16 MB; 625 (619) the first sync of 80 MB.
- **S1g:** 250 (244) /api/me (and remove the today test 245 (239)); 377 (371) base on settings and projects; the rest of 401 (395); 438 (432) the lock word; 464 (458) the lock waits for proposals; 605 (599) 413 over 40 MB.
- **S1h:** line 725 (719). It is now one for-loop line that makes two todo tests, 'rollback: a folder that Release 1 wrote is served by the version before (main, 4993912)' and '(solid, bae6b0b)'. Switch both on.
- api/test/api.test.js todos 703 and 710 are unchanged; S1d switches them on.

**Interface of the helpers:**
- test/helpers/api-proc.js exports:
  - ROOT, SERVER, EMAIL, and BLANK (newly exported);
  - ownerOf(email);
  - makeClock(dir), which returns {file, script, set(when)};
  - startApi({server, dir, env, clock, cwd}), which returns an app with {dir, user, url, port, pid, child, log, boots, email, start(), stop(), restart()};
  - call(app, method, route, body, {headers, plain, wait}), which returns {status, headers, text, json};
  - memoryOf(pid), which returns {rss, hwm};
  - canMeasure(pid);
  - peakDuring(app, fn), which returns {result, before, peak, grew};
  - sleep.
- test/helpers/old-server.js exports:
  - OLD = {main: '4993912', base: 'ed2a796', solid: 'bae6b0b'};
  - available(ref), which returns '' or the reason to skip;
  - codeOf(ref);
  - startOld({ref, dir, env, clock}).
- test/helpers/data-folder.js exports:
  - today(dir, {email, chats, deleted, settings, projects, files}), which returns the user folder;
  - release1(dir, {email, chats, deleted, settings, projects, index, trash, legacy, files}), which returns the user folder;
  - read(user), which returns {index, chats, settings, projects, trash, legacy, all};
  - head({rev, by, wid, k, hist, shas, at, data});
  - sha(data).
- test/helpers/p0-model.mjs is unchanged from b29e834: P0Device, Store, chatOf, signature, hash, seal, deriveKey and the rest.

**For later steps:**
- The new helper test (sync-v1 line 752) fails as soon as config.js reads a variable that BLANK does not blank. The 3.7 variables are already in BLANK; MAX_BODY_MB is too.
- The api/test/unit/config.test.js list of variables still has to grow in each step that adds one.
- check-all's api line now includes sync-v1 (about 8 to 13 s, many API processes) and sync-rules.test.js.
- The new comparison point for this package is: unit 276 pass 1 todo; api 493 pass 3 skipped 36 todo.
- Each later step must keep `node --test api/test/sync-v1.test.js` at exit 0. A todo test that leaves requests running past its end makes node exit 1 while check-all still shows 0 fail.

Notes, logs and the sw mutant script are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s0a-tests-onto-solid/. Nothing was pushed or merged. No other worktree was touched; fx-SYNC1 still shows its four untracked files.

## Build step s0b-today-model

Commits: 7216dee Test the sync server against today's page as well as the older one

### Done

- test/helpers/p0-today.mjs: model of today's page (bae6b0b). It has the interface of p0-model.mjs: P0Device, Store with quota, chatOf, hash/signature, seal/unseal/deriveKey/b64, lockOn/lockOff/lockNow/unlock/lockState, plus shown(). Each copied block names its bae6b0b file and lines. It seals through Node's webcrypto. Push order is settings, then projects, then chats, and a 401 on settings stops the chats. Retries: init retries after 20 s except on a 401; a failed pull sets 'expired' (401) or 'offline' and is not retried; a failed push sets 'expired' (401) or 'offline' with a 20 s retry. (tests: test/unit/p0-today.test.js (16 tests), test/unit/legacy-hash.test.js (its sign test now runs for p0-model.mjs and p0-today.mjs), api/test/sync-v1.test.js (every [page bae6b0b] test); failed before: true): With p0-today.mjs missing: the unit run gave 17 fail and 2 pass, all with ERR_MODULE_NOT_FOUND (ux/build/sync-server/s0b-today-model/unit-before-model.log). sync-v1 with the file moved aside gave 30 fail and 42 todo, because the before hook cannot import it; the 11 [page bae6b0b] 'today' tests are among the failures (sync-v1-without-model.log). The store, quota and chatOf are imported from p0-model.mjs, which is left unchanged.
- test/unit/p0-today.test.js holds the model to the page on fixed inputs. (1) Rules: every function export of core/sync-merge.js exists in the model and gives equal answers on 139 cases, plus uploadBatches with faked sizes. (2) b64 and seal on 3 MB plus 7 bytes are equal to seal.js; p0-model's seal of 400 KB throws RangeError. (3) The wire shapes of core/wire.js, plain and sealed: chat keys id/updatedAt/enc, projects {enc}, readable settings, vault contents, the vault blob reused. (4) ui/syncstate.js words. (5) 12 scenarios that run the real core/sync.js in a child Node process and the model against the same pretend server of today. Compared: every request, the states, events, waiting timers, stored notes, chats, theme, lock, keys, stored keys and the words shown. (tests: node --test test/unit/p0-today.test.js test/unit/legacy-hash.test.js: 19 pass, 0 fail (unit-4.log); failed before: true): Failed while the model was missing (ERR_MODULE_NOT_FOUND). Later failures were fixed in the test harness, never by bending the model: the threshold, skills: [] in the fixture, painting the sync state, reading the model's stored meta, and a JSON round trip of the model's result (the page's result already comes through JSON).
- api/test/sync-v1.test.js: every 'today' test that drives a page, and every P0 Release 1 test that drives a page, runs once per model through pages(name, opts, fn). The name ends in [page ed2a796] or [page bae6b0b]. device, storeOf and staleStorePage take the model. Rollback: main and base run with the ed2a796 model, solid with the bae6b0b model, and the page is in the test name. (tests: node --test api/test/sync-v1.test.js: 72 tests, 30 pass, 42 todo, 0 skipped, 0 fail, exit 0 (sync-v1-2.log). S0a had 49 tests: 16 pass, 33 todo.; failed before: true): The bae6b0b copies failed while p0-today.mjs was missing (above). The test at line 314 (lock-dropped-by-stale-device) now has per-page expectations. ed2a796 drops the account's lock. bae6b0b takes the news first, relocks, sends nothing, and loses the line and theme written offline; the lock stays.
- New 'today' tests, both models: line 339, a page that did not see the lock and changed only a chat uploads it readable under the lock, and a page with the lock seals it again when it pulls it; line 353, under a lock chats go up as {id, updatedAt, enc} without k, projects as {enc}, settings with the lock and vault and no secret readable (the vault's keys differ per page); line 374, a 300 KB chat under a lock: ed2a796 cannot seal it and stays Offline with a 20 s retry and the chat never goes up, while bae6b0b seals and uploads it; line 396, encryption turned off elsewhere: a clean page follows on both; a page whose settings changed meanwhile keeps them and puts the lock back on ed2a796 (the others then relock), but follows off and loses its change on bae6b0b. (tests: api/test/sync-v1.test.js lines 339, 353, 374, 396 (8 tests, all pass); failed before: false): They describe today's behaviour, so they pass on today's server. The bae6b0b copies failed without the model. One expectation of mine was wrong (the vault's key list) and was corrected after reading core/secrets.js secretsIn.
- Release 1 twins, todo, both models: line 452, under a lock a P0 sealed chat {id, updatedAt, enc} passes envelopeOk and becomes a proposal with k = fp, and the record does not change; line 466, a P0 lock change gets 401: the page shows 'expired' (bae6b0b's words: 'Your session ended. Reload the page to sign in again.'), retries nothing, stays unlocked, and keeps every chat in memory and in the vault, also after a reload and unlock; line 485, a page that did not see the lock gets 401 for a readable chat and for its settings, shows 'expired' and keeps its work in memory and in its store. (tests: api/test/sync-v1.test.js lines 452, 466, 485 (6 todo); failed before: true): Each fails today for the reason its mark names: 452 because 'the record does not change' fails (today's server writes the sealed chat into the record); 466 and 485 with 'ok' !== 'expired' (today's server takes the lock change or the readable upload).
- Looked at main's page (git show 4993912:index.html, its sync at lines 900 to 1085) against ed2a796 (tests: none (reading); failed before: false): ed2a796's model stands for main's sync decisions. They share the settings verdict (inline in main, equivalent), the upload rules (8e6/95e6 batches, deletes in the last batch, private and _slim chats left out), the spread b64 that cannot seal more than about 125 KB, and wireChat/wireSettings with a vault of keys, localKey, connectors and memory. There are two differences. Main's takeChat always counts a pulled chat as sent, so a readable chat that arrives under a lock stays readable on the server. Main has no one-time sealedTasks resend of task chats. Neither matters under Release 1, because a P0 pull gets no records.

### Not done

- Running the sync-v1 'today' and Release 1 tests that send their requests by hand (p0(api) calls such as unlabelled upload, delete, settings, GET /me, an upload sent again, overlapping batches, a task's run, the 401 lock rules) once per model: They use no model of the page, so a second run with the other model would repeat the same requests word for word. Only tests that drive a P0Device are doubled.
- Pointing test/unit/p0-today.test.js at a pinned copy of bae6b0b's page: While the page part of SYNC has not landed, this checkout's web/app is bae6b0b's page, so the test reads it in place. Its header says to point PAGE at bae6b0b's web/app (git show into a folder) when the page part lands.

### Lines for the merge

none: nothing in web/, test/ui/, test/mock/, runner/ or install.sh needed a change.

### Checks

```

NO_INSTALL=1 bash /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/check-all.sh /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg/sync-server: exit 0. Lint: 0 errors, 4 warnings (as at S0a). Arch: 10 pass. Unit: 293 pass, 1 todo, 0 fail (S0a: 276; +17 from p0-today.test.js and the doubled legacy-hash test). Api: 507 pass, 3 skipped, 45 todo, 0 fail (S0a: 493 pass, 36 todo; +14 pass and +9 todo, all in sync-v1). Runner: 433 pass. Nothing that passed at S0a fails. `node --test api/test/sync-v1.test.js` alone: 72 tests, 30 pass, 42 todo, 0 fail, exit 0. `node --test test/unit/p0-today.test.js test/unit/legacy-hash.test.js`: 19 pass. No browser tests were needed or run. Logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s0b-today-model/: check-all.log, sync-v1-2.log, sync-v1-without-model.log, unit-before-model.log, unit-4.log.

```

### Report

Step s0b-today-model is committed as 7216dee on pkg-sync-server. Nothing changes for a person using Sleutel. This closes test:p0-model-predates-sealed-sync: the 'today' tests now run against the page a browser loads today (bae6b0b), and ed2a796's model stays as the model of old open tabs and of main's page.

New files: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg/sync-server/test/helpers/p0-today.mjs and /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg/sync-server/test/unit/p0-today.test.js. Changed: api/test/sync-v1.test.js and test/unit/legacy-hash.test.js. p0-model.mjs is unchanged.

WHERE THE PAGES DIFFER (for S1e: the P0 answers each page version must survive)
1. Settings changed here. ed2a796 and main PUT /settings at once. bae6b0b first does GET /sync (takeNews), then the PUT, and returns without sending if the pull relocks it. Under Release 1 the P0 pull answers {now: since, chats: [], deleted: []}, so bae6b0b goes on and sends. Each settings push of bae6b0b is one extra GET. Both pages accept `now === since`.
2. Settings verdict. ed2a796 and main say 'keep' whenever settings changed here and it is not the first sync. bae6b0b says 'keep' only when the lock did not move (meta.lockSeen). Under Release 1 neither page ever sees a lock change, because P0 pulls carry no settings.
3. A page that did not see the lock, with changed settings. Today ed2a796 and main upload them readable and the account's lock is gone. bae6b0b relocks: it sends nothing, the lock stays, and what it changed offline (theme, a chat line) is lost in that browser. Under Release 1 both send readable settings and get 401 from lockGuardP0. The page shows 'expired', retries nothing and keeps everything (twins at lines 466 and 485).
4. The same page with only a chat changed. Both pages upload the chat readable under the lock today. Under Release 1 envelopeOk gives 401 for the whole batch, the page shows 'expired' and keeps the chat (line 485). A readable chat pulled under a lock is resealed at the next push by ed2a796 and bae6b0b, but main counts it as sent, so it stays readable. This does not matter for P0 under Release 1.
5. Big chats under a lock. ed2a796 and main cannot seal more than about 125 KB: the spread b64 throws RangeError, the vault write ends in a 'storage full' notice, and the push says Offline and retries every 20 s forever. Nothing reaches the server. bae6b0b seals any size and uploads it. Under Release 1 a sealed bae6b0b chat of up to 32 MB becomes a proposal. A larger one is skipped, logged and answered as done (the existing test at line 810), so that chat stays only in the browser while the page believes it synced.
6. What the sealed settings hold. ed2a796 and main seal keys, localKey, connectors and memory. bae6b0b also seals localUrl, plus maskSeen, passwords and services when the settings have them. Its readable settings keep localUrl and services readable, and carry maskSeen {} and passwords {items: [], gone: []}. secretsPlain (SYNC-DESIGN line 172) counts keys, localKey, connectors, memory.items and asides, so both pages' sealed settings pass. Note for S1e: secretsPlain does not look at passwords.items or maskSeen. Neither page sends them filled under a lock today.
7. Chats under a lock go up as {id, updatedAt, enc} without k on both pages, and projects as {enc} without k. envelopeOk must accept a missing k, as the design says. The P0 proposal records k = fp (twin at line 452).
8. Encryption turned off elsewhere while settings changed here. ed2a796 and main keep their settings and put the lock back on the account, and the pages that had followed then relock. bae6b0b follows off (its verdict is 'mix') and loses its own change. Under Release 1 a P0 lock change gets 401, and once a P1 page turns the lock off, every P0 request gets 401 (idx.p0 is 'closed').
9. The same on both pages, and checked: init retries after 20 s except on a 401; a failed pull is 'offline' or 'expired' and is not retried; a failed push is 'offline' with a 20 s retry, or 'expired' with no retry on a 401; a 401 on settings stops the chats. So a Release 1 401 means 'expired', with no loop and no data loss. A Release 1 507 ('full') means Offline with a retry every 20 s.
10. Smaller differences. Events: ed2a796 emits 'chats-changed'; bae6b0b emits 'data-changed', 'chats-deleted', 'encryption-off-elsewhere', 'relocked' and 'unlocked'. bae6b0b's relock keeps the secrets aside and restores them at unlock. Its lockNow keeps S.models. Its push after a pull that just took the news skips another pull.

MAIN'S PAGE (4993912): ed2a796's model stands for its sync decisions, with the two exceptions in the done list: no resealing of a readable chat pulled under a lock, and no sealedTasks resend. Neither matters for P0 under Release 1.

SYNC-V1 LINE NUMBERS NOW (api/test/sync-v1.test.js), with the step that switches each Release 1 twin on
- The pages() helper is at line 61. lockedPage, lockedFolder and vaultOf are right after storeOf, at about lines 100 to 125.
- 155: today, an unlabelled pull gets every record (both pages). Its twin at 167, 'unlabelled pull gets nothing new', is S1f: it reads tab.pull oldSeen.
- 246: today, two pages and the last upload wins. Its twin at 255, 'two old pages both become proposals', is S1f: it reads the labelled legacy=1 listing.
- 304: today, encryption on, and a page without the lock drops its copy.
- 314: today, lock-dropped-by-stale-device, split by page.
- 339 (new): today, a page that did not see the lock uploads only a chat, readable.
- 353 (new): today, the sealed shapes and the vault.
- 374 (new): today, a 300 KB chat under a lock.
- 396 (new): today, encryption turned off elsewhere.
- 428: the Release 1 lock rules with raw P0 requests (no model, unchanged).
- 452 (new twin): a P0 sealed chat becomes a proposal with k. S1e.
- 466 (new twin): a P0 lock change gets 401, the page shows expired and keeps every chat. S1e. Its setup uses a labelled put (p1put), which today's server also takes.
- 485 (new twin): a stale page gets 401 for a readable chat and for its settings, and keeps its work. S1e.
- 514: today, a store that lost chats. Its twin at 522 is S1e.
- 755: today, an upload that a task's run overtook.
- 902/903: rollback, with the page of each version in the name.
- 921: the rollback todo, with the page in the name.
Raw-request tests and labelled-only tests keep their names and order.

NOTES
- The model was kept faithful wherever page and model disagreed. Every fix went into the test harness, never into the model. The scenario harness and pretend server are in p0-today.test.js.
- p0-today.test.js reads this checkout's web/app. When the page part lands, point PAGE at a copy of bae6b0b's web/app (its header says how), so the model keeps standing for the bae6b0b page that old tabs will run.
- Probes and logs are under /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s0b-today-model/.

## Build step s0c-sim-probes

Commits: 4599b0b Try the sync designs' prototypes and the judges' probes as tests: nothing changes yet for a person using Sleutel

### Done

- (1) Copy the prototypes of designs A and C into test/unit/sync-sim/a/ and c/, each with a header comment (tests: test/unit/sync-sim/a/scenarios.test.mjs and test/unit/sync-sim/c/rules.test.mjs both pass inside node --test "test/unit/sync-sim/**/*.test.mjs"; failed before: false): From work-A/proto: rules.mjs, model.mjs, scenarios.test.mjs, sim.mjs and mutants.sh. From work-C/proto: rules.mjs, device.mjs, server.mjs, store.mjs and rules.test.mjs (idb-check.cjs left out). Each file starts with a 4-line header. It says the file is a prototype of design A or C, not the product's rules; it names the sync-design/work-A|C/proto/<name> it came from; and it says SYNC-DESIGN 9.5 brings it in line in later steps. A diff of `tail -n +5` against each source shows the files are otherwise identical, except for sim.mjs (item 2). The imports are all same-folder, so none needed fixing.
- (2) a/sim.test.mjs runs sim.mjs's histories on fixed seeds and fails on any broken invariant (tests: test/unit/sync-sim/a/sim.test.mjs: 300 seeds pass in a few seconds. SIM_SEEDS=1000 passes in 5.8 s. On a mutant copy (a changed chat replaced by the server's copy) it fails with 256 of 300 histories broken, the first being 'seed 1: lost: <1.4>'.; failed before: true): The first run failed because sim.mjs did not export 'history'. sim.mjs now exports history(seed), which calls run(seed), and its command-line loop sits behind a main guard (import.meta.url === pathToFileURL(argv[1])). `node sim.mjs 300 1` still prints the same statistics as the original. The test runs seeds 1 to N, where N = SIM_SEEDS or 300, and collects the broken promises. It asserts that the list is empty and shows the first 20 if it is not.
- (3) test/unit/sync-sim/mutants.sh: breaks copies one rule at a time, in a temporary folder (tests: bash test/unit/sync-sim/mutants.sh exits 0 in 58 s. The unbroken copy has 0 failing histories and 0 failing scenarios. Of 24 mutants, 21 are caught and the 3 known survivors are named; no other mutant survives. The counts match work-A/proto/mutants.log exactly. The script exits 1 when the known list is emptied, and also when a mutant's pattern no longer matches.; failed before: false): A POSIX sh script. It copies a/ into mktemp -d, with an EXIT trap that removes the folder, so it never edits the checkout. It first runs a control on the unbroken copy and exits 2 if that copy fails. Then it applies A's 24 mutations one at a time and prints, for each, 'N of 400 histories fail; M scenarios fail: caught | survives (known: page rules) | SURVIVES'. MUTANT_HISTORIES defaults to 400, because at 40 the 'equal numbers' counter mutant slips through. The KNOWN survivors are: 'an upload is repeated before the earlier one is settled', 'a refused upload still counts as sent', and 'two tabs: a changed chat of another tab does not cancel a delete'. The script exits non-zero only on another survivor or on a pattern that does not apply.
- (4) Probes: a hole test against the prototype plus a todo safe twin through probes/subject.mjs (tests: probes/probe-A.test.mjs, probe-C.test.mjs, probe-C2.test.mjs, a-stale-retry.test.mjs and stale-variants.test.mjs. The sync-sim glob gives 94 tests: 81 pass, 13 todo, 0 fail. Each todo twin now fails with ERR_MODULE_NOT_FOUND for web/app/core/sync-rules.js or web/app/core/store.js. I wrote safe stand-ins for those two modules from the design, in scratch only. All 13 twins pass against them. 11 broken stand-ins were each caught by at least 2 twins. Closing a hole in a copy of a prototype made its hole tests fail: A's legacyBase off fails 5 A hole tests, and C's store without stubs fails C a, C2 1 and C2 2.; failed before: true): Each hole test imports ../a or ../c and asserts the exact outcome the original probe printed, so it passes now and fails once the hole closes. Each twin is a node:test todo test that loads the page's rules through subject.mjs (P1_RULES / V2_STORE) and asserts H1 or H4: nothing written is dropped and nothing is deleted by guesswork. The shared helpers in probes/twins.mjs (startOnFrozen, startAfterRestore, holds, sigOf) build today's meta and run p1Start, then p1Incoming, then p1Push the way the page will.
- README.md: how to run the sync simulations and mutants (tests: Documentation only; no test.; failed before: false): Added a paragraph under '## Tests' with node --test "test/unit/sync-sim/**/*.test.mjs", SIM_SEEDS=60000 for a long run, and bash test/unit/sync-sim/mutants.sh, which is run by hand. It explains that hole tests pass while a hole exists, and that the safe twins are todo until the page's rules exist.

### Not done

- Safe twins for probe-C case a, probe-C d and f, and probe-C2 3 and 4: 9.4 names no twin for them. C a is the same storage-stub hole as probe-C2 1 and 2, whose twins cover it. C d and C2 3 are already safe on C and are kept as 'safe on C' tests. C f and C2 4 are information only, recorded with t.diagnostic. probe-A test 4 is information only and has no twin either, as the task says.
- check-all.sh's unit suite does not include test/unit/sync-sim: check-all's unit glob does not reach the subfolder, and changing check-all.sh is outside this package. The gate runs the sync-sim glob separately, and the README gives the command.

### Lines for the merge

None

### Checks

```

NO_INSTALL=1 bash $S/check-all.sh $S/pkg/sync-server:
- lint: 4 problems (0 errors, 4 warnings)
- arch: 10 pass
- unit: 293 pass, 1 todo
- api: 507 pass, 3 skipped, 45 todo, 0 fail
- runner: 433 pass, identical to S0b
A name-by-name diff against S0a's baseline found no baseline pass missing in arch, unit, api or runner; the missing-*.txt files are empty.

node --test api/test/sync-v1.test.js: 72 tests, 30 pass, 42 todo, 0 fail, exit 0.

node --test "test/unit/sync-sim/**/*.test.mjs": 94 tests, 81 pass, 13 todo, 0 fail, exit 0, about 7 s. SIM_SEEDS=1000 passes in 5.8 s.

bash test/unit/sync-sim/mutants.sh: exit 0 in 58 s. The unbroken copy has 0 failing histories and 0 failing scenarios; 24 mutants: 21 caught, 3 known survivors, 0 others.

No browser tests, runner, Docker or install were used. $S/wt has no changes. $S/fx-SYNC1 holds 4 untracked files dated 2026-12-04, before this step, which this step did not touch.

```

### Report

## Step s0c-sim-probes: done, commit 4599b0b on pkg-sync-server (worktree $S/pkg/sync-server)

The commit adds 18 files under test/unit/sync-sim and a README paragraph. Nothing changes for a person using Sleutel. Everything is test code, and the safe twins stay todo until the page's rules exist.

**Gate:**
- check-all.sh: 0 fail and nothing lost against S0a's baseline.
- sync-v1.test.js: 0 fail, exit 0.
- sync-sim glob: 0 fail (81 pass, 13 todo).
- mutants.sh: exit 0.

### mutants.sh output (histories failing of 400; scenarios failing)

| Mutant | Histories | Scenarios | Result |
|---|---|---|---|
| Unbroken copy (control) | 0 | 0 | |
| a changed chat is replaced by the server's copy | 337 | 8 | caught |
| two different conversations: the server's wins, no copy | 286 | 7 | caught |
| the server writes a chat without looking at the base | 73 | 2 | caught |
| the server deletes without looking at the base | 18 | 1 | caught |
| the server writes settings without looking at the base | 175 | 0 | caught |
| settings: the server's copy replaces this device's | 392 | 6 | caught |
| a record that waits for a busy chat is forgotten | 4 | 2 | caught |
| a waiting delete forgets what the person deleted | 0 | 1 | caught |
| counters: equal numbers count as nothing to add | 15 | 0 | caught |
| a key that is only on this device is dropped | 0 | 1 | caught |
| an upload is repeated before the earlier one is settled | 0 | 0 | known survivor |
| a refused upload still counts as sent | 0 | 0 | known survivor |
| a task result is not joined | 170 | 2 | caught |
| counters: a counter that is not there keeps the other side's whole number | 0 | 2 | caught |
| a slim copy counts as changed | 0 | 1 | caught |
| storage: an unsent chat may be stored without its attachments | 0 | 2 | caught |
| two tabs: a record of another tab is not folded in | 0 | 10 | caught |
| two tabs: the writer's record not first | 0 | 3 | caught |
| two tabs: a changed chat of another tab does not cancel a delete | 0 | 0 | known survivor |
| two tabs: the copy here always stays | 0 | 1 | caught |
| two tabs: folded while a reply is written | 0 | 1 | caught |
| storage full: same tab's record merged like another's | 0 | 2 | caught |
| a chat that only waits to be sent again in the current form counts as unsent work | 0 | 1 | caught |
| storage full: a delete in the same tab's record weighed like another's | 0 | 1 | caught |

Summary: 21 caught, 3 known survivors (page rules), 0 other survivors. The full log is in $S/ux/build/sync-server/s0c-sim-probes/mutants.log.

### Hole tests and their todo twins, by name

**probe-A.test.mjs** (against ../a):
- **Case 1.** Hole on A: an old copy's answer replaces the rewrite everywhere ('a b old answer' ×3, legacyBase 'server'). Twin 1: p1Start fetches old1; p1Incoming gives 'merge' and keeps 'b REWRITTEN', 'new answer' and 'old answer'.
- **Case 2.** Hole on A: the server's title 'Trip' wins. Twin 2: the title is 'Rome in May' and 'Trip' is in chat.asides.
- **Case 3.** Hole on A: after a restore, 'q a' ×3 and the later line is lost. Twin 3: startAfterRestore with the list rev 1001 below mine 1002 drops sig and sets rev 1001. p1Push then puts 'written after the backup' with base 1001.
- **Case 4.** Information only (t.diagnostic), no twin.
- **Case 5.** Safe on A (counter 3). Twin 5: merge3(UNKNOWN, …) gives 3, not 6.
- Gate: 9.4's "probe-A tests 1 to 4" are this file's tests 1, 2, 3 and 5.

**probe-C.test.mjs** (against ../c):
- **Case a.** Shown on C: the filler chat c2, stored as a stub, is lost on reload, with notice lost-in-reload n:1. No twin; the C2 twins cover it.
- **Case b.** Hole: all three copies end as 'q a written by B after the restore', and A's notices are []. Twin b: list c1 at 101010 with history [[1001,'w0'],[101010,'wB']]; p1Incoming gives 'merge' and keeps both lines.
- **Case b2.** Hole: ['q a written by A after the backup','q a','q a'], with the status 'Everything is on the server.'. Twin b2: the list has c1 at 1001 and c9 at 101010. p1Push puts c1 with base 1001 and del [].
- **Case c.** Hole: [5,5,5]. Twin c: merge3 UNKNOWN gives 3.
- **Case d.** Safe on C, no twin.
- **Case e.** Hole: versions are kept, but the title is 'Trip' and 'Rome in May' appears only in a notice. Twin e: the title is 'Rome in May', 'Trip' is an aside, and all four texts are in the messages.
- **Case f.** Information only, no twin.

**probe-C2.test.mjs**:
- **Cases 1 and 2.** Hole on C: a stub replaces the content and the work is lost. Twins 1 and 2 use version 2's store (todo.v2): an edit, then quota = bytes()+5, then an apply fails with 'quota'. A fresh openStore on the same backend must still hold the content in get(id).box.
- **Case 3.** Safe on C (it pins C's exact store state).
- **Case 4.** Information only.

**a-stale-retry.test.mjs**:
- Two hole-on-A tests: legacyBase 'server', and the Retry answer gone.
- One twin via startOnFrozen that keeps both answers.

**stale-variants.test.mjs**:
- Hole on A: 'prefix continued'.
- Safe on C: planImport 'check' plus mergeChat.
- Twins: 'prefix continued', and 'Retry' via mergeChat(UNKNOWN, unslim(frozen, synced), synced).

**When the todos come off:**
- **10.1 step 2.** The gate is probe-A 1 to 4 (tests 1, 2, 3, 5), probe-C b, b2, c and e, a-stale-retry and stale-variants. Their twins all use todo.p1.
- **10.1 step 4.** probe-C2 twins 1 and 2 use todo.v2 and stay todo past the page part.

### subject.mjs contract (test/unit/sync-sim/probes/subject.mjs), for the page part

- **Modules.** P1_RULES = web/app/core/sync-rules.js and V2_STORE = web/app/core/store.js, both relative to the repository root.
- **p1() exports.** `await subject.p1()` returns UNKNOWN, legacyHash, mergeChat, unslim, merge3, SETTINGS_SCHEMA, descends, p1Start, p1Incoming and p1Push. A missing export throws "has no export X: map it in …subject.mjs". If the page uses other names, map them there instead of changing the twins.
- **v2() exports.** `await subject.v2()` returns memBackend and openStore.
- **Shapes the twins use:**
  - p1Start(meta, local, list) → {meta, fetchIds}. The list is {chats:[[id,rev]], deleted, settings, projects, boot}.
  - p1Incoming(local, rec, ctx) → {action, chat}. ctx is {busy, forced, lockTag, sig: meta.sig[id], rev: meta.rev[id]}.
  - p1Push(chats, meta, {maxChat}, busy) → {put, base, del, held, needIds}, where busy is a function.
  - mergeChat(base, mine, theirs) → {kind, chat}. Text and choice fields take theirs and keep mine in chat.asides.
  - merge3(UNKNOWN, m, t): a counter without a base is max(m, t).
  - descends(r, inc).
  - legacyHash: FNV-1a plus the length.
  - memBackend({quota}): the twins later set backend.quota and read backend.bytes().
  - openStore({acct, backend}) gives load, get and apply, any of which may return a promise. A box without a lock is {chat, base}.
- **Turning the twins on.** Set todo.p1 to false in subject.mjs when the page rules land; that is the 10.1 step 2 gate. Set todo.v2 to false at 10.1 step 4.

### Prototype Server interfaces (for S3, which points at api/lib/sync-rules.js)

**A: test/unit/sync-sim/a/model.mjs**
- `sync({since, dev, ids, index})`:
  - with `index`: returns {chats, deleted};
  - with `ids`: returns {chats, deleted:[{id,rev}], missing};
  - otherwise returns:
    - now;
    - chats: full records, or {id, rev, same:true} for the device's own;
    - deleted:[{id,rev}];
    - settings and projects as {rev, by, data};
    - count and digest.
- `batch({put:[{id, base, data}], del:[{id, base}], dev})` → {now, done:{id:rev}, conflicts}.
- `task(id, texts, at)`.
- `putBlob(name, {base, data, dev})` → {status:200, rev} or {status:409, rev, by, data}.
- Device has round, only, reload and importLegacy. Tab and Disk model two tabs.

**C: test/unit/sync-sim/c/server.mjs**
- `pull(since)` → {v:2, cursor, changes:[[id, rev, deleted]], reset, lock, legacy, the settings rev, the projects rev}.
- `fetch({ids, settings, projects})` → {chats, gone}.
- `push({lock, chats:[{id, base, data}], del:[{id, base}], settings, projects})` → {status, revs, conflicts, refused}, or 409 for the lock.
- `setLock(base, lock)`, `legacyList()` and `legacyDone()`, `restore(key)`.
- Old routes: oldSync (401), oldPut, oldBatch (proposals), and task(id, text).
- c/device.mjs has save, remove, setDoc, cycle, status and importLegacy. c/store.mjs MemStore has apply, quota and bytes.

### Notes

- **Gate wiring.** check-all.sh's unit glob does not reach test/unit/sync-sim, so the gate runs `node --test "test/unit/sync-sim/**/*.test.mjs"` on its own.
- **What changed in the copies.** Only sim.mjs differs from its source, by the history export and the main guard; every other copy is unchanged apart from its header.
- **Scratch evidence** (not committed), in $S/ux/build/sync-server/s0c-sim-probes/:
  - mutants.log;
  - probe-C-on-C.log and probe-C2-on-C.log;
  - holes/holes.log, from closing holes in a copy;
  - sim-mutant/;
  - standin/ (sync-rules.safe.js, store.safe.js, check.mjs and check.log: 13 of 13 twins pass on the safe stand-in, and 11 broken variants are each caught);
  - check-all.log, sync-v1.log and sync-sim.log;
  - missing-{arch,unit,api,runner}.txt, all empty.
- **Untouched.** No other worktree was touched. Nothing was pushed or merged. No Docker, runner or install was used, and no real API key or Anthropic call is involved.

## Build step s1a-record-rules

Commits: 74e845f Write down the server's rules for synced records: nothing changes yet for a person using Sleutel

### Done

- api/lib/sync-rules.js (new, pure): nextRev, labelOf, writerTag, kOf, sha, headOf, lockOf, envelopeOk, secretsPlain, applyPut, applyDelete, applyDoc, digestOf, pageOf, plus the constants HIST (32) and SHAS (33). It has no fs, no clock, no process.env and no network module; it only requires crypto. Times, sizes and the lock come in as arguments. parts.test.js passes with the module in lib/. (tests: api/test/unit/sync-rules.test.js: 32 tests covering every 9.2 row for these functions. They include nextRev (rises, a clock that went back, the floor); labelOf, writerTag, kOf and lockOf in every input shape; envelopeOk and secretsPlain (plain without a lock, sealed under the lock, a wrong k, extra keys, each secret field); sha; and headOf (a first version, hist growing by [prev.rev, prev.wid], the stops at 32 hist entries and 33 shas, a head of today's {rev, size, data} format).; failed before: true): Before the module existed, the file failed as one test with MODULE_NOT_FOUND (log: before-missing.log). Against a stub that exports every name but throws, all 32 tests failed (before-stub.log). With the real module all 32 pass (after.log). I also wrote 65 mutants, each breaking one rule in a temporary copy (mutants.js). All 65 are caught (mutants.log). One mutant, a task losing to the label in writerTag, survived at first; I added two assertions and it is now caught.
- applyPut, applyDelete, applyDoc: every outcome, the trash name <id>@<base>, the hist pair, equal data writing nothing, a tombstone as cur giving gone, and the S-B7 refusal (tests: Tests for applyPut: a new chat; the next version and its hist pair; two puts in one millisecond; a conflict on an old base, base 0 and a base for an unknown id; a tombstone giving gone: true; a restore on the tombstone's revision; byte-equal data, given as parsed data and as readHead text; other key order counting as a write; refused 'lock' checked before the base; refused 'too-big' counted in bytes, with maxChat itself accepted. Tests for applyDelete: the trash move and tombstone; a conflict; already gone, with the tombstone's rev or 0; seven S-B7 lock cases. Tests for applyDoc: the first save, then the next; a conflict; equal data; settings secrets under the lock after the write, with conflict checked first; six projects-under-lock cases; an unknown kind throws.; failed before: true): These are in the same file and failed the same way (missing module, then the stub). The mutants for these functions were all caught: no lock check, no base check, gone never set, conflict checked before the refusals, equal data written, equal data on a tombstone counted as done, tombstone kept, trash named by the new rev, a delete under a lock allowed, the settings lock taken from the account, projects with any k, and others.
- digestOf on test/fixtures/digest.json: S0a's todo test is switched on (tests: 'digestOf gives the digests of the fixture the page is pinned to' (it was todo) now passes. It also checks that the input pairs keep their order.; failed before: true): The todo failed on 'Cannot find module ../../lib/sync-rules'. The module uses cyrb53 with seed 0 over id:rev lines sorted with < and joined with \n, in base 36. All 8 fixture digests match; S0a checked them independently in Python. Mutants that leave the pairs unsorted, sort with localeCompare, or sort the input in place are caught.
- pageOf: the limit, at least one entry, the cursor (tests: Two tests. Cases: an empty list; everything fits (cursor null); the limit; a total exactly at max is taken; at least one entry however big; entries in any input order come out by rising rev; an entry without a size counts nothing. Paging from each cursor over 30 entries brings every entry exactly once over several pages, and one revision is never split across two pages.; failed before: true): Same file, so it failed before as above. Mutants caught: >= instead of >, taking nothing when the first entry is too big, the cursor taken from the first entry, a split revision, no sort, a NaN size, and a cursor returned when nothing more comes.

### Not done

- repairPlan, lockGuardP0, lockGuardP1, oldRoute, addProposal and their 9.2 tests: They belong to S1b, the second half of 10.3 part 1. This step's list was the record rules only.
- Testing kOf for settings, which comes to '' even under a lock: This is a gap in the design: the sealed part of the settings is `vault`, not `enc`, so kOf of the settings is ''. No test pins it, so a later step can change kOf (for example, to treat `vault` like `enc`) without breaking a test. It matters only if step 3 (v2 pull settings {rev, k, wid}) needs the settings' k.

### Lines for the merge

None. The step changed only api/lib/sync-rules.js (new) and api/test/unit/sync-rules.test.js.

### Checks

```

NO_INSTALL=1 bash $S/check-all.sh $S/pkg/sync-server, on the committed content (exit 0, 1m13s):
- lint: 4 problems (0 errors, 4 warnings)
- arch: pass 10, fail 0
- unit: pass 293, fail 0, todo 1
- api: pass 539, fail 0, skipped 3, todo 44. At S0b/S0c it was 507 pass, 45 todo: +31 new tests, and the digestOf todo switched on.
- runner: pass 433, fail 0

Every 'not ok' in the api log is a TODO.

Name-by-name against S0a's baseline logs, no test that passed is missing in any suite. arch: 10 then 10; unit: 267 then 293; api: 479 then 541; runner: 433 then 433. The missing-*.txt files are empty.

Other runs, all exit 0:
- `node --test api/test/sync-v1.test.js`: 72 tests, 30 pass, 42 todo, 0 fail. Unchanged from S0b/S0c.
- `node --test "test/unit/sync-sim/**/*.test.mjs"`: 94 tests, 81 pass, 13 todo, 0 fail. Unchanged.
- digest, legacy-hash, sync-rules and parts unit tests together: 39 tests, 38 pass, 1 todo (the page's digestOf, which the page part switches on).
- Mutants of sync-rules.js (node mutants.js <worktree>): 65 of 65 caught; the unbroken copy has 0 failures.

No browser tests, runner, Docker or install.sh were used. $S/wt is clean. $S/fx-SYNC1 still shows its four untracked entries, untouched.

Logs and the mutant script are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s1a-record-rules/: before-missing.log, before-stub.log, after.log, mutants.js, mutants.log, check-all.log, after-logs/, sync-v1.log, sync-sim.log, units.log, and the base-/now-/missing-*.txt files.

```

### Report

## Step s1a-record-rules: done, commit 74e845f on pkg-sync-server

Nothing changes yet for a person using Sleutel: no route uses the rules.

The new file is /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg/sync-server/api/lib/sync-rules.js. Its 9.2 tests are in api/test/unit/sync-rules.test.js: 32 tests, and S0a's digestOf todo is switched on.

**Gate:**
- check-all: 0 fail, and every test that passed at S0a still passes.
- sync-v1: unchanged, 0 fail, exit 0.
- sync-sim: unchanged.
- Mutants: 65 of 65 caught.

### What each function takes and returns (for S1b to S1g)

Exports: HIST = 32, SHAS = 33, and the functions below.

- **`nextRev(idx, now)`**
  - Sets `idx.rev = max(idx.rev + 1, now)` and returns it.
  - An `idx.rev` that is not a number counts as 0, so an index of today's format works.
  - A `now` that is not finite counts as 0, so revisions still rise.
- **`labelOf(path, query, body)`** returns 'v2', 'p1' or 'p0'.
  - 'v2' is chosen by the path. Both `/api/v2/...` and `/v2/...` count, because app.js hands paths on without /api.
  - 'p1' needs `pv` exactly '1' in the query (URLSearchParams or a plain object), or `pv` exactly the number 1 in the body.
- **`writerTag({label, tab, dev, ua, addr, task})`**
  - A task wins over any label: 'task:<task>'.
  - Otherwise 'p1:<tab>', 'd:<dev>', or 'p0:' plus the first 12 hex digits of sha256(`${ua||''} ${addr||''}`).
  - It does not check ids. The routes must check the tab against /^[A-Za-z0-9_-]{1,64}$/ (decision c) and the device id before they call it.
- **`kOf(data, fp = '')`**
  - '' when `data.enc` is not set.
  - Otherwise `data.k` when it is a string, else `fp`.
- **`sha(data)`**: the first 16 hex digits of sha256(JSON.stringify(data)).
- **`headOf(prev, data, ctx)`**, with ctx `{rev, by, wid, now, fp}`:
  - Returns `{rev, by, wid: wid||'', k: kOf(data, fp), hist, shas, at: now, data}`, with data as the last key.
  - prev may be a head of today's format: a missing wid counts as '', missing hist and shas as [].
- **`lockOf(settingsData)`** → `{fp: lock.salt or '', lock or null}`. It accepts null or undefined settings.
- **`envelopeOk(data, fp)`** and **`secretsPlain(d)`**: as 3.2 says, except for item 1 under Decisions below.
- **`digestOf(pairs)`** does not change the order of the pairs it is given.
- **`pageOf(entries, max)`** → `{take, more, cursor}`.
  - It sorts by rev and always takes at least one entry.
  - It never splits one revision across two pages: equal revisions come together, past max if need be.
  - An entry without a numeric size counts 0 bytes.

**How the apply functions work.** They write nothing to disk. On their write outcome only, they change the index they are handed, in memory: `idx.rev`, `idx.chats[id]` and `idx.deleted[id]`. change() must therefore throw away an index whose fn threw (S1c). They return what is to be written.

**`applyPut(idx, id, base, data, ctx)`**
- ctx is `{now, by, wid, fp, maxChat, prev}`.
  - `prev` is the head stored now: the live one, or the trashed rec for a restore.
  - It may carry the stored data as `text` (the JSON text readHead slices out) or as `data`. **S1c's readHead should hand the data text back as `text`.**
  - A missing maxChat means no limit.
- Checks, in this order:
  1. `{refused: 'lock'}` when the data does not pass envelopeOk.
  2. `{refused: 'too-big'}` when the JSON text is over maxChat, counted in UTF-8 bytes.
  3. `{conflict: {id, rev: cur, gone}}` when base is not cur. `gone` is true only when cur is a tombstone.
  4. `{rev: cur}` when the record is live and the data is byte-equal to the stored data: nothing changes.
  5. Otherwise `{rev, head}`: write `head` as the chat file. idx now has `chats[id] = rev`, no tombstone for id, and `idx.rev = rev`.
- The hist pair is `[cur, prev.wid || '']`, followed by prev's hist; shas continue from prev's.
- A restore works by putting on the tombstone's rev with the trashed rec as prev. That gives the pair [tombstone rev, trashed wid]. Data equal to the trashed data is still written.

**`applyDelete(idx, id, base, ctx)`**
- ctx is `{now, by, fp, prev}`.
- Checks, in this order:
  1. Not live: `{rev: deleted[id] ?? 0}`, and nothing changes.
  2. Live on another revision: `{conflict: {id, rev, gone: false}}`.
  3. The record's k is not fp: `{refused: 'lock'}` (S-B7). The record's k is `prev.k`, or `kOf(prev.data, '')` for a file of today's format.
  4. Otherwise `{rev, trash: {name: '<id>@<base>', id, rev: base, at: now, by}}`.
     - Move the file to `trash/<name>.json` as `{at, by, rec}`.
     - idx now has `deleted[id] = rev` (a new revision) and no `chats[id]`.
     - chatDeleted fires only on this outcome.

**`applyDoc(cur, base, data, ctx)`**, for the settings and the projects
- ctx is `{kind: 'settings'|'projects', idx, now, by, wid, fp}`. Any other kind throws a TypeError. `ctx.idx` is the account's index, used for nextRev.
- Checks, in the order of 3.3:
  1. `{conflict: {rev: cur?.rev ?? 0}}` when base is not cur's revision.
  2. `{refused: 'lock'}`:
     - for settings, when their own lock after the write (`lockOf(data).fp`) is set and the data passes secretsPlain;
     - for projects, when there is a lock (ctx.fp) and the data is not `{enc, k}` with enc set, no other key, and k absent or equal to fp.
  3. `{rev: cur.rev}` for byte-equal data.
  4. Otherwise `{rev, head}`, with `ctx.idx.rev = rev`.

### Decisions to check (they go beyond or read the design's words)

1. **secretsPlain counts two more secrets.** It also counts a filled `passwords.items` and a non-empty `maskSeen`. The page added both after the design (S0b flagged them). Today's page sends both empty under a lock, so no P0 or P1 answer changes. They have their own test cases and mutant. If the main session wants the design's exact list, drop the last two terms of secretsPlain and those two cases.
2. **Projects under a lock accept a missing k.** This matches envelopeOk and today's page, which seals projects as {enc}. The design's '{enc, k}' would refuse every projects save from a P1 page built on today's engine, unless that page adds k. A wrong k, a missing enc and extra keys are still refused. S1g can make k required by removing `data.k === undefined ||` in applyDoc.
3. **The two kinds of record check in a different order.** applyPut refuses before it checks the base (3.2's order). applyDoc checks the base first (3.3's order for settings). applyDelete checks gone, then base, then lock: a stale delete gets a conflict, because the newer version may already be sealed.
4. **The S-B7 rule is applied literally.** Whenever k is not fp, the delete is refused 'lock'. That includes a record sealed under a lock that went away, when there is no lock now. A record of today's format sealed by P0, without k, counts as k '' (3.1). So under a lock, a P1 delete of a chat that today's page sealed gets refused 'lock'. **The page part must handle that in p1Delete: re-upload the chat with k (wireChat adds k: salt), then delete.** This is page work, noted for 10.3 part 5.
5. **maxChat is counted in bytes.** The page should measure the wire size in UTF-8 bytes too, or a chat of many multi-byte characters passes the page's check and is refused by the server.

### Where the prototypes disagree (the design was followed)

Prototype A's server differs from the design in these ways:
- Its conflicts carry the whole record.
- Its counter is ++rev, with no clock floor.
- Its digest is a sum, not cyrb53.
- It never skips equal data and has no lock or size refusals.
- Its putBlob conflict carries the data.

### Notes for later steps

- **S1b** adds repairPlan, the lock guards, oldRoute and addProposal to the same files. The test file has a section header per function.
- **S1c** should know:
  - repairPlan writes heads with by 'repair', through headOf.
  - The trash entry `{at, by, rec}` is built by io.moveToTrash from the `trash` that applyDelete returns.
- **S1d** builds the P0 writer tag as `writerTag({label: 'p0', ua, addr})`.
- **S1f** should know:
  - applyPut needs `ctx.prev` from readHead for the equal-data rule and for the hist pair's wid. Without it, every put writes, and the pair is `[cur, '']`.
  - The batch base is `base[id] ?? 0`, as 3.3 says. applyDelete with a missing base gets a conflict.

## Build step s1b-repair-oldpage-rules

Commits: c532831 Write down the server's rules for old pages, the lock and repairs after a crash: nothing changes yet for a person using Sleutel

### Done

- lockGuardP0(curFp, nextFp, plain) in api/lib/sync-rules.js returns {ok: true} or {status: 401, body: {error: 'lock' | 'plain'}}. 'lock' means the settings would change the account's lock. 'plain' means a lock is set and secretsPlain is true. A missing fingerprint counts as ''. (tests: api/test/unit/sync-rules.test.js 'lockGuardP0: …': 10 rows covering every pair of no lock, F and G, with and without plain, plus two cases with a missing fingerprint.; failed before: true): It failed with 'R.lockGuardP0 is not a function' (log before-missing.log). It passes once the function exists. Mutants caught: a lock change let through, plain let through under a lock, plain refused without a lock, a missing fingerprint not normalised.
- lockGuardP1(curFp, nextFp, {word, force, oldSeen, now, proposals}) returns {ok: true, change: false}, {ok: true, change: true}, or {status: 409, body} where body is {error: 'lock', lock: curFp}, {error: 'old-pages', oldSeen} or {error: 'proposals', n}. The checks run in this order. (1) The same lock with no word is ok. Any other pair, or a word that does not name the change, is 409 lock. undefined, null and '' count as no word. (2) old-pages: oldSeen > 0, now - oldSeen < 10 minutes, and force is not exactly true. A missing now counts the old page as about. (3) proposals > 0 gives 409 proposals, with force or without. OLD_PAGES_MS is exported. (tests: Three tests. (1) Every row of the 3.3 table: 22 rows, including words that do not match the change, words with no change, 'ON', 'yes' and a non-string word. (2) old-pages for each of on, off and change: just within 10 minutes, exactly 10 minutes, never seen, an oldSeen later than now, force true, force 'yes', a missing now, and no lock change. (3) proposals: force does not pass them, old-pages is answered first, none waiting, and none without a lock change.; failed before: true): It failed with 'R.lockGuardP1 is not a function'. 26 mutants were caught: the word table loosened, the boundaries moved, the order swapped, force loosened, and the 409 body naming the next fingerprint. One mutant is equivalent and left out of the run: 'a word with no change counts as none' can never be reached, because the 409 lock check before it already answers.
- oldRoute(idx, label, syncOld = 'auto'). For p0: {serve: 'old', seen: true} when the account is open, or {status: 401, body: {error: 'old-page'}, seen: true} when idx.p0 is 'closed' or syncOld is 'closed'. For p1: {serve: 'p1'}, or {status: 409, body: {error: 'sync2'}} only when idx.v2 === true. For v2: {serve: 'v2'}. Any other label throws a TypeError. The index is only read. An index without p0 is open, one without v2 is not on version 2, and a null index is open. (tests: Two tests. (1) Every cell of the 3.5 table, both columns, with v2 true, false, missing and the string 'true', the index of today's format, a null index and the label v2. (2) SYNC_OLD=closed: an unlabelled request gets 401 in any account, a labelled one is still served (decision 1), and v2 is unaffected.; failed before: true): It failed with 'R.oldRoute is not a function'. 11 mutants were caught. The first mutant run showed that 'v2 any truthy' survived, so I added the v2: 'true' cell to the test, and the mutant is now caught.
- proposal({pid, kind, id, by, at, fp, data}) builds the file of a proposal: {pid, kind, id, by, at, k, sha, size, data}, with data the last key. sha and size are of the data's JSON text, the size in bytes. k is kOf(data, fp) for a chat or the projects, and lockOf(data).fp for the settings. A del has sha = id, size 0, k '' and no data. The settings and the projects take their kind as their id. addProposal(idx, heads, list, item, maxBytes) gives 'known' / 'full' / 'added' by the 3.5 table, in the table's order: (1) the same kind, id and sha as a waiting proposal; (2) a chat, settings or projects whose sha is in the record's shas, where a chat's shas count only while idx lists it as live; (3) the total of the list plus the item over maxBytes is 'full'; (4) otherwise 'added', and the item is pushed onto list. A del never consults heads. An item that does not come from proposal() throws a TypeError. contentProposals(list) counts the proposals that are not del. (tests: Ten tests. proposal: the shape, the key order, bytes rather than characters, k in each case, the del. addProposal: one each for added (pushed to the list, so a chat sent twice in one batch is kept once; no limit; no heads), the same proposal is known whoever sent it, shas known (chat v1 to v3, settings, projects, the shas of one kind not used for another), only a live chat's shas (deleted, unlisted, today's format), full (one byte over, exactly at the limit, known before full, a del at and past the limit), a later upload never replaces an earlier one, a del keyed by its id, and the programming error. Then contentProposals.; failed before: true): They failed with 'R.proposal is not a function' and similar. The programming-error tests at first passed while the function was missing, because calling a missing function also throws a TypeError. I changed them to match the error message, and they then failed for the right reason. 24 mutants were caught. 'a del meets the shas' survived the first run, so the del test's heads now answers for any kind, and that mutant is caught.
- repairPlan(idx, files, trash, now) returns {idx, moves, log}. files is {chats: {id: rev, or null when the file cannot be read}, settings: rev, projects: rev}. trash is the names in trash/, with or without '.json'. It goes through each id in id order, by every row of the 3.2 table. A file newer than its tombstone is restored. A file not newer than its tombstone is moved to the trash, with drop: true when the trash already holds <id>@<rev>. A file the index does not list is listed. A file whose rev differs from the listing is listed at the file's rev. A listing without a file whose trash entry <id>@<listed rev> exists gets a tombstone from nextRev. A listing without a file and without a trash entry is removed with no tombstone and logged 'lost <id>'. Two extra cases: a listing without a file whose own tombstone is at least as new is just removed (the delete stands), and an unreadable file is left alone ('unreadable <id>'). The floor is computed first, as the maximum of idx.rev, every rev the index or the files name (lost listings included), settings, projects and now, so any tombstone it writes comes after it. It returns a new index and leaves the one it is given unchanged. moves take the shape of applyDelete's trash: {name, id, rev, at: now, by: 'repair', drop?}. (tests: Eleven tests: one per row 1 to 6, each with its variants (equal revisions, listed as well as deleted, a trash name with .json, another version in the trash, an older or a newer tombstone with a missing file); nothing to repair; the floor (9 sources, tombstones above the floor, two tombstones in a row); the whole folder of sync-v1's repair test (line 860) with its exact index, moves and log, and the input left untouched; an unreadable file; an index of today's format or none, with the other fields kept.; failed before: true): They failed with 'R.repairPlan is not a function'. 25 mutants were caught, one per row rule, per floor source, for ids not sorted, and for the input changed. 'the index handed in changed' survived the first run, so the combined test now compares the input before and after. Run on the folder of sync-v1's route test, the plan gives exactly what that todo test asserts at line 860.
- Mutation run over the whole of sync-rules.js: S1a's 65 mutants and 85 new ones (tests: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s1b-repair-oldpage-rules/mutants.js, run as node mutants.js <worktree>; failed before: false): 150 of 150 mutants are caught, and the unbroken copy has 0 failures (mutants.log). One of S1a's patterns ('Buffer.byteLength(text)') was no longer unique because proposal() uses it too; it was narrowed to applyPut's line. The first run had four survivors: one equivalent (left out, and noted in the script), and three test gaps, which are closed as described above.

### Not done

- trashDue and its 9.2 tests: The plan puts it in S2, with the trash routes.
- pid generation (names that sort oldest first): This is S1e's work. proposal() takes the pid it is given. Suggested form: a fixed-width time, then a counter that is unique within the account's list, so that sorting the names gives the oldest first.
- A helper for the P0 projects check under a lock ({enc} with k absent or the lock's): The step did not list it. The same rule is inline in applyDoc's projects branch, and S1e can lift it out into a helper.
- Own-property lookups in S1a's applyPut and applyDelete: Outside this step's list, so I noted it rather than changed it (see the report). The new functions already use own-property reads.

### Lines for the merge

None. The step changed only api/lib/sync-rules.js and api/test/unit/sync-rules.test.js.

### Checks

```

NO_INSTALL=1 bash $S/check-all.sh $S/pkg/sync-server on the committed content (exit 0, 1m06s):
- lint: 4 problems (0 errors, 4 warnings)
- arch: pass 10, fail 0
- unit: pass 293, fail 0, todo 1
- api: pass 567, fail 0, skipped 3, todo 44 (S1a had 539 pass, 44 todo; +28 new tests)
- runner: pass 433, fail 0

Name by name against S0a's own baseline logs (s0a-tests-onto-solid/baseline-logs), nothing that passed is missing: arch 10 then 10, unit 267 then 293, api 480 then 570 (pass plus skipped), runner 433 then 433. The missing-*.txt files are empty.

Other runs:
- node --test api/test/sync-v1.test.js: 72 tests, 30 pass, 42 todo, 0 fail, exit 0. Unchanged from S0b to S1a.
- node --test "test/unit/sync-sim/**/*.test.mjs": 94 tests, 81 pass, 13 todo, 0 fail, exit 0. Unchanged.
- sync-rules, digest, legacy-hash and parts unit tests together: 67 tests, 66 pass, 1 todo (the page's digestOf), exit 0. parts.test.js passes with the grown module.
- The mutant run catches 150 of 150.
- eslint with a small CommonJS config on api/lib/sync-rules.js: clean. (It flags three lines in S1a's existing tests: URLSearchParams, a Node global, and two unused '_'. They were left as they are.)

No browser tests, runner, Docker or install.sh were used. $S/wt has no changes. $S/fx-SYNC1 still shows its four untracked entries, untouched.

Logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s1b-repair-oldpage-rules/: before-missing.log (28 fail before the code), check-all.log, sync-v1.log, sync-sim.log, units.log, mutants.js, mutants.log, and base-/now-/missing-*.txt.

```

### Report

## Step s1b-repair-oldpage-rules: done, commit c532831 on pkg-sync-server

Nothing changes yet for a person using Sleutel: no route uses these rules yet. This completes 9.2's rule list except trashDue, which comes in S2.

- **Code:** api/lib/sync-rules.js. It has no disk, clock or environment access and no network module; only crypto, as before.
- **Tests:** api/test/unit/sync-rules.test.js, 28 new tests. All of them failed while the functions were missing.

**Gate:**
- check-all: 0 fail, and every test that passed at S0a still passes.
- sync-v1: 0 fail, exit 0, and its counts did not change.
- sync-sim: unchanged.
- Mutants: 150 of 150 caught.

### Signatures (for S1c to S1g)

**Answer shapes.** Every guard and route answer has one of two shapes, so a route can write `if (r.status) return reply(r.status, r.body)`:
- `{status, body}`: send it as it is;
- otherwise (`{ok…}` or `{serve…}`): go on.

**`lockGuardP0(curFp, nextFp, plain)`** returns one of:
- `{ok: true}`;
- `{status: 401, body: {error: 'lock'}}`;
- `{status: 401, body: {error: 'plain'}}`.

S1e calls it on an unlabelled PUT /settings as `lockGuardP0(fp, lockOf(data).fp, secretsPlain(data))`.

**`lockGuardP1(curFp, nextFp, {word, force, oldSeen, now, proposals})`** returns `{ok: true, change: false|true}` or one of these:
- `{status: 409, body: {error: 'lock', lock: curFp}}`;
- `{status: 409, body: {error: 'old-pages', oldSeen}}`;
- `{status: 409, body: {error: 'proposals', n}}`.

How S1g uses it:
- `word` is the request's `lock` field.
- `proposals` is `contentProposals(the account's legacy list)`, which counts every kind except del: a del holds nothing plain or sealed.
- After `change: true`, in the same change: set `idx.p0 = 'closed'`, and on 'on' remove the plain trash entries.
- `OLD_PAGES_MS` (10 minutes) is exported.

**`oldRoute(idx, label, syncOld = 'auto')`.** How the routes in S1e use it:
- Call it with `labelOf(...)` and `config.syncOld`. The function is pure and only reads `idx`.
- `seen: true` tells the route to set `oldSeen = now`. That holds also when the answer is 401, because 3.5 says every unlabelled request sets it.
- `{serve: 'old'}`:
  - Run lockGuardP0 on a settings save, or envelopeOk on every put of a batch (401 for the whole request). For projects, under a lock: `{enc}` with k absent or the lock's, else 401.
  - GET /sync answers `{now: since, chats: [], deleted: []}`.
  - Each put and delete goes through `proposal()` and then `addProposal()` inside change. Any 'full' answers 507. Otherwise answer `{revs: {}, now: idx.rev}`, or `{rev: cur.rev}` for settings and projects.
- `{status: 401, …}`: reply with it. This is p0 'closed' or SYNC_OLD=closed. **SYNC_OLD=closed also closes `idx.p0` at the account's next change:** that is the route's job.
- `{serve: 'p1'}`: 3.3. S1e still uses the stand-in for it.
- `{status: 409, body: {error: 'sync2'}}`: only when `idx.v2 === true`, which nothing in this package sets. Under main-session decision 1, a labelled request under SYNC_OLD=closed is served. **sync-v1's test 487 (b29e834 481) still ends with 'expects 409': S1e changes that line.**
- `{serve: 'v2'}`: for the trash routes in S2. They are exempt from 3.4's 404 and never set idx.v2.

**`proposal({pid, kind, id, by, at, fp, data})`** returns the file of a proposal, `{pid, kind, id, by, at, k, sha, size, data}`, with data last, so S1f can slice out the data text for legacy=1.
- A del gives `{…, k: '', sha: id, size: 0}` with no data.
- For settings and projects, the id defaults to the kind.
- An unknown kind throws a TypeError.

**`addProposal(idx, heads, list, item, maxBytes)`** returns 'added', 'known' or 'full'.
- `heads(kind, id)` returns a head or null. A route can write it as `(k, id) => k === 'chat' ? io.readHead(chatFile(id)) : io.readHead(blob(k))`.
- A chat's shas count only while `idx.chats` lists the chat, so a deleted chat's copy is kept as a proposal.
- `list` holds the waiting proposals (`{kind, id, sha, size}`, oldest first). An added item is pushed onto it. **S1e must write every added item as legacy/<pid>.json.**
- `maxBytes` is `PROPOSALS_MAX_MB × 1 MiB`; leave it out for no limit.
- 'known' is decided before 'full', so a copy the server already had is answered as done even when the store is full.

**`repairPlan(idx, files, trash, now)`** returns `{idx: a new object, moves, log}`. It is for S1c.
- `files` is `{chats: {id: rev}, settings: rev, projects: rev}`. **The repair reads only revs; S1c builds `files` with readHead.** Give null for a file whose head cannot be read: it is left alone and logged 'unreadable <id>'.
- `trash` is the list of names in trash/.
- Each entry of `moves` is `{name, id, rev, at: now, by: 'repair'}`, the same shape as applyDelete's trash, so `io.moveToTrash` can serve both. Write trash/<name>.json as `{at, by, rec}` with rec read from chats/<id>.json, then remove the chat file.
- **When a move says `drop: true`, the trash already holds that version: remove the chat file only, and keep the entry, with who deleted it.**
- `log` lines: 'listed', 'restored', 'trashed', 'moved', 'deleted', 'unlisted', 'lost <id>' and 'unreadable'.
- The floor runs first, and tombstones are given out above it.

### Decisions beyond the design's words

1. **A listing with no file, plus a tombstone at least as new: the delete stands.** The listing is removed with no new tombstone and no 'lost'. The table assumes no tombstone in this case. Only indexes written by hand can have both.
2. **The trash already holds the version:** the move says drop, so a repair never replaces a trash entry.
3. **The floor also counts the revisions of listings that the repair drops (lost chats).** Pages may hold those revisions as cursors.
4. **An unreadable chat file is left alone,** with no listing, move or drop.
5. **lockGuardP1 with no usable `now`, or an `oldSeen` later than `now`, counts the old page as about.** It asks rather than lets the change through.
6. **The proposals' k:**
   - settings use lockOf(data).fp, the lock their vault is sealed under;
   - chats and projects use kOf(data, fp), so a P0 seal without k records fp. This is what sync-v1 line 449 asks for.
7. **A today's-format head has no shas (3.1).** So an old page's upload of a chat that only today's format holds becomes a proposal, not 'known'. That is harmless: it merges to the same chat.

### For later steps

- **Own-property lookups in S1a's apply functions (for S1d and S1f).** `isId` accepts '__proto__' and 'constructor'. S1a's applyPut and applyDelete read `chats[id] !== undefined`, so a chat with id 'constructor' looks live through Object.prototype. The new functions read own properties only. Use own-property lookups in the routes, or harden applyPut and applyDelete in the step that puts the routes on them.
- **probe-C2's twins stay todo, as decided.**
- **Mutation test for later steps of sync-rules.js:** `node /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s1b-repair-oldpage-rules/mutants.js <worktree>` runs all 150 mutants (about 60 s). A step that changes a pinned pattern must update the pattern.

## Build step s1c-change-durable

Commits: ac35f5b After the server stopped halfway (a crash or a power cut), the first visit of each person puts their folder right

### Done

- (1) api/lib/files.js: durable writes. writeJsonDurable(f, v) and writeTextDurable(f, text) write a temporary file, fsync it, rename it into place, then fsync the folder. Every folder made on the way is put on disk in its parent, with mode 0700, and the file gets mode 0600. A failure leaves the old file and no temporary file. A folder whose fsync the file system does not offer (EINVAL, ENOTSUP, EISDIR, EPERM, EBADF) still takes the write; any other fsync failure fails it. Also new: readText, removeDurable (unlink, then fsync of the folder), rename(from, to) (into a folder that may not exist yet, with both folders fsynced) and size(f). writeJson and the other old functions are unchanged. (tests: api/test/unit/files.test.js, 7 new tests: the order of the calls through a recording fs (tmp write, fsync of tmp, rename, fsync of the folder; every descriptor closed); new folders are fsynced in their parent before the record goes in; a failure at write, fsync or rename leaves the record and no tmp; EINVAL versus EIO on the folder fsync; writeTextDurable and readText; removeDurable; rename and size.; failed before: true): I re-ran the new tests in a scratch copy of HEAD c532831, which has the old lib and the new tests and fakes. Each failed with 'files.writeJsonDurable is not a function' and similar errors (log: s1c-change-durable/before-rerun.log; 34 of 53 failed). Mutants of files.js are all caught: no fsync of tmp, no folder fsync, tmp left behind, every fsync failure fatal or none fatal, new folders not synced, remove not synced, rename without fsync of the old folder.
- (1b) readHead(f) in files.js, also exported as headOfText(text) for the fakes. It reads a record's head without parsing its data. The text is scanned for where each top-level value begins and ends, the small values are parsed, and data comes back as `text`, the slice of the file text. Inside the data only quotes and brackets are scanned. A record of today's format ({rev, data} or {rev, size, data}) reads as 3.1 says: by 'p0:', wid '', hist [], shas [], and k = kOf(data, ''), computed from the data's own enc and k keys without parsing the data. It also reads data that is not the last key, pretty-printed files, and any kind of data value. It gives null for a missing file, a folder, a file with no data key, trailing text, or a truncated or malformed head. (tests: files.test.js, 4 tests. (a) The head of a Release 1 record, with data full of quotes, braces, '"data":', escapes and emoji: text === JSON.stringify(data), and JSON.parse never sees the data. (b) Today's format: plain, with size, sealed without k (k ''), sealed with k, k without enc, a non-string k, non-object data. (c) Data that is no object, data that is not the last key, white space. (d) Eleven kinds of non-record give null.; failed before: true): In the scratch copy it failed with 'files.readHead is not a function'. Mutants caught: backslashes ignored, brackets inside strings counted, a by default of 'p0', an empty enc counting as sealed, k taken without looking at enc, trailing text accepted, no data still a record, data parsed, a folder making readHead throw. On a 29.5 MB chat, readHead takes 85 ms against 78 to 107 ms for JSON.parse, and holds the file's text once (bench/head-bench.log).
- (2) api/lib/accounts.js: change(dir, fn) → answer. It is exported as createChange({files, failed}) and offered as accounts.change(dir, fn) and as at(dir).change(fn). It reads index.json; a missing or broken index counts as {chats: {}, deleted: {}}. It calls fn(idx, io) synchronously, then writes durably, in this order: the record files, the trash moves, the proposals written, the proposals removed, and last the index, only when fn changed it. An async fn is refused before it is called. A fn that gives a promise or thenable is refused, and nothing is written. When fn throws, nothing is written. After fn ends, io refuses every write. A change of an account inside a change of the same account is refused (new, see the report). A write that fails halfway marks the account for another repair at its next request. (tests: api/test/unit/accounts.test.js, new tests: the order records, trash, proposals, index (asked for in another order); nothing asked writes nothing, only the index writes only the index, and an unchanged index is not written; a throw writes nothing and io closes; async refused uncalled, promise, rejection and thenable refused; the io paths, and refusals outside the account, of index.json, and of names that leave their folder; trash {at, by, rec}, drop, and a missing file; the same on a real disk, where the trash entry holds the record file text for text; a nested change refused (also through at().change, fakeChange and two fake accounts), while another account may be changed inside, and the account is free again after a throw; a data folder given as a relative path.; failed before: true): In the scratch copy these failed with 'accounts.change is not a function' and similar errors. My nested-change test failed on the draft with 'Missing expected exception', and its fake half with 'Missing expected exception: fakeChange refuses it as well'. Both pass after the cure. Mutation run: 44 of 44 caught, among them records after the trash, index before the proposals, index always written, promise taken, async called, io left open, throw swallowed, a failed write leaving the account met, removals before writes, any pid, io.write anywhere, and the three nested-guard mutants.
- (2b) The repair and the floor at the FIRST REQUEST of each account in each process, reads included. open(email), which every signed-in route passes through (app.js:27), runs one change in which repairPlan(idx, disk, trash names, now()) is applied. disk holds the revs from readHead of chats/<id>.json for every name that is an id, with null for an unreadable file, plus settings.json and projects.json. Its moves go to the trash, the index is written with rev lifted by the floor (above every rev on disk, at least the clock of the request), and each log line is logged as 'repair of <folder>: <line>'. A repair the disk refuses is logged, and the request goes on with the folder as it is; it is tried again at the next request. change(dir, fn) also repairs first when the account was not met, which is the way in for scheduled tasks (at() then change); if that repair fails, the change throws and fn does not run. at() alone does not repair: it is used by the scheduler's reads and by dropDeleted at start, and its test 'at() gives the account in a folder without making anything' stands. A new accounts instance repairs again. (tests: accounts.test.js: once per account and process, read or write, again in a new instance; the floor (a new account gets {rev: clock, chats: {}, deleted: {}}, the highest rev on disk wins over the clock, an index ahead keeps its rev and its other fields and is not rewritten); a crash between the record write and the index write is repaired by the next process to the record's rev; a crash between the trash move and the index write: the next process finishes the delete with a tombstone after the floor; a failed write makes the same process repair again; every repairPlan row through the files, with the log; a disk that refuses the repair, or a repair that fails while reading, keeps the person in and is tried again. Six existing tests were changed because the first open now writes index.json with rev: 'the first time someone is seen…', 'a visit whose day the disk refuses…', 'a first visit is let in as well when the disk refuses…' (2 log lines now), 'a folder from before the day was kept…', 'an account knows where its records are', 'the index of chats is read…'.; failed before: true): In the scratch copy every repair test failed, and the six changed tests failed on their index expectations. An end-to-end probe ran a real API process on the folder of sync-v1's repair todo, with GET /api/sync?since=0 unlabelled as the first request. The index came out as {chats: ok 100, after-delete 300, moved 140, unlisted 120; deleted: deleted-late 250, trashed at the floor}. rev was at least the clock. chat-deleted-late@150 was in trash/. The log had 'lost chat-lost' and five other lines. A second request did not rewrite the index. After a restart, the first GET /api/me lifted rev to its clock (probe/first-request.js and .log).
- (3) api/test/unit/fakes.js. fakeFiles gains log (['write', f] / ['remove', f] / ['rename', from, to]), writeJsonDurable, writeTextDurable, readText, readHead (through lib/files.js headOfText on the stored JSON text), removeDurable, rename and size. fakeChange(files) is lib/accounts.js createChange on those files without the repair at a first request, one change per fake files. fakeAccount(files, dir).change(fn) uses it. (tests: accounts.test.js 'fakeChange (fakes.js) makes the same steps as change, without the repair…': the same log and the same files as the real change, a listed chat without a file stays listed, async refused. The nested-change test covers fakeChange and two fake accounts. All other unit tests that use fakeFiles and fakeAccount pass unchanged (api suite 596 pass).; failed before: true): In the scratch copy it failed with 'real.accounts.change is not a function'. The nested part failed before fakeChange shared one change per files object.
- Tests that pinned index.json exactly, converted on purpose (line counts unchanged, so the line numbers handed on by S0a and S0b stay valid) (tests: api/test/api.test.js 'everything of a person is kept in a folder of their own, in files that only the server can read' (line 1868): index.json is now {rev, chats, deleted}, where rev is an integer at most the put's revision. api/test/sync-v1.test.js 'today: an unlabelled upload is written into the record at once' (line 184; b29e834 179): the same.; failed before: true): On the old code both converted tests fail (api.test.js 'not ok 134', sync-v1 'not ok 5'), because the old server writes no rev. The plan check expected sync-v1 179 to break in S1d; it breaks here instead, because the first request writes the floor.

### Not done

- README line 'one API process per data folder' (3.1, 11.2): README.md is in S1g's step list, not this step's files. The rule is written in the header of accounts.js's change. S1g should add it to the README, together with MAX_BODY_MB.
- Switching on sync-v1's todo 'the first request of an account after a start repairs what a crash left' (line 861, b29e834 660): It reads the P1 pull (list=1), which arrives in S1f. It now fails only on "Cannot read properties of undefined (reading 'chats')". Everything it asserts about the disk and the log has been checked end to end through a real API process (probe/first-request.log).
- Routes on change: As the step says, nothing routes through change yet. S1d puts storage and tasks on it.

### Lines for the merge

None. Only files the package owns changed: api/lib/accounts.js, api/lib/files.js, api/test/unit/{files,accounts}.test.js, api/test/unit/fakes.js, and one line each in api/test/api.test.js and api/test/sync-v1.test.js.

### Checks

```

On the committed content ac35f5b, NO_INSTALL=1 bash $S/check-all.sh $S/pkg/sync-server:
- lint: 4 problems (0 errors, 4 warnings)
- arch: pass 10, fail 0
- unit: pass 293, fail 0, todo 1
- api: pass 596, fail 0, skipped 3, todo 44 (S1b: 567 pass; +29: 11 files, 17 accounts, 1 nested)
- runner: pass 433, fail 0

Name by name against S0a's baseline logs, nothing that passed is missing: arch 10 → 10, unit 267 → 293, api 480 → 599 (pass plus skip), runner 433 → 433. The missing-*.txt files are empty.

Other runs:
- node --test api/test/sync-v1.test.js: 72 tests, 30 pass, 42 todo, 0 fail, exit 0. The counts are unchanged from S0b to S1b.
- node --test "test/unit/sync-sim/**/*.test.mjs": 94 tests, 81 pass, 13 todo, 0 fail, exit 0. Unchanged.
- digest, legacy-hash, sync-rules, parts, files and accounts tests together: 121 tests, 120 pass, 1 todo (the page's digestOf).
- Mutation run (s1c-change-durable/mutants.js): 44 of 44 caught; the unbroken copy passes.
- eslint with S1b's CommonJS config on the five changed files: clean apart from two Node globals the small config does not know (setImmediate in the test, and URLSearchParams, which was already in fakes.js).

No browser tests, runner, Docker or install.sh were used. $S/wt and $S/fx-SYNC1 were not touched. Logs are in /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s1c-change-durable/: check-all.log, after-logs/, before-rerun.log, sync-v1.log, sync-sim.log, mutants.js, mutants.log, probe/first-request.js and .log, bench/head-bench.log, and base-/now-/missing-*.txt.

```

### Report

## Step s1c-change-durable: done, commit ac35f5b on pkg-sync-server

**What a person notices.** After the server stopped halfway (a crash or a power cut), the first request of each account puts its folder right:
- a chat that was saved but not yet listed shows up again;
- a delete that was cut short is finished, and the chat goes to trash/;
- a chat whose file is missing is logged 'lost', never given a tombstone;
- the account's counter is lifted above everything on disk.

Otherwise nothing changes yet: the routes still write as before.

**How this run went.** An earlier run of this step had left a full uncommitted draft in the worktree and stopped before committing. I reviewed the draft against 3.1, 3.2, 7.6 and 11.2. I re-ran its tests against the old lib in a scratch copy, where 34 of 53 fail for the right reasons. I made three changes:
- **Nested change refused.** A change of an account inside a change of the same account is now refused. Before, the outer change silently wrote back an index it had read before the inner one wrote. This applies in accounts and in the fakes.
- **One fake change per fake files.** fakeChange now keeps one change per fake files, so the fakes refuse a nested change too.
- **Line numbers kept.** The two converted test lines in api.test.js and sync-v1 are one line each again, so the line numbers handed on by S0a and S0b still hold.

All gates are green and nothing passed at S0a is lost.

### Handed on

**files.js**
- **New functions:** `writeJsonDurable(f, v)`, `writeTextDurable(f, text)`, `readText(f)`, `removeDurable(f)`, `rename(from, to)` and `size(f)`. `rename` and `size` are there for S2's trash listing and dropping.
- **`readHead(f)`** returns the head fields `{rev, by, wid, k, hist, shas, at, …}` with by, wid, k, hist and shas filled in as 3.1 says for today's files. `text` is the data's JSON text, sliced and never parsed: pass it to applyPut as `ctx.prev`, which S1a reads as `prev.text`, and S1f copies it into answers. It returns null for a missing file or one that is not a record.
- **headOfText(text)** is exported for the fakes.
- **Not validated:** the inside of the data. A file edited by hand with invalid JSON inside data would be copied out as is.

**The io interface** (usable only while fn runs):
- `dir`, `chatFile(id)`, `blob(name)`.
- `readFile(file, d)`, `readHead(file)`, and `names(sub)` (the names in a subfolder of the account).
- `write(file, record)`: any file of the account except index.json. That includes tasks.json for S1d. It does not keep writes out of trash/ or legacy/, so routes must use the two calls below for those.
- `moveToTrash({name, id, at, by, drop})`:
  - The shape matches applyDelete's `trash` and repairPlan's moves.
  - It writes `trash/<name>.json` as `{"at":…,"by":…,"rec":<the record file text>}`, then removes chats/<id>.json.
  - With `drop`, it only removes the record file.
  - If the file is missing, nothing happens.
- `writeProposal(item)`: writes `legacy/<item.pid>.json`. The pid must be a safe name: no slash, no leading dot, no '..'.
- `removeProposal(pid)`.

**change(dir, fn)**
- **Returns** what fn returned.
- **Order:** records, trash moves, proposals written, proposals removed, then the index, written only if fn changed it (compared as JSON).
- **Refused, with a TypeError and nothing written:** fn throws (fn's own error passes through); an async fn (never called); a promise or thenable; a nested change of the same account.
- **A write that fails** takes the account out of the met set, so its next request repairs again.
- **Offered as** `accounts.change(dir, fn)` and `accounts.at(dir).change(fn)`.

**Where the first-request repair hooks in**
- `open(email)` calls `meet(dir)` after the visit note. Every signed-in route goes through it (app.js:27).
- `change()` repairs first when the account was not met. Tasks come in through `at(dir).change(fn)`.
- `at()` alone does not repair: the scheduler and `shares.dropDeleted` at start only read.
- **Met set:** the repair runs once per account per accounts instance, keyed by the dir string.
- **Failure:**
  - In `open`, a failed repair is logged and the request goes on; the next request tries again.
  - In `change`, it throws and fn does not run.
- **Log lines** look like `repair of <folder>: lost chat-x`.

**The fakes (fakes.js)**
- **`fakeFiles()`** gains `log` (`['write', f]`, `['remove', f]`, `['rename', from, to]`) and the durable functions.
- **`fakeChange(files)`** is the real createChange without the repair, one per fake files.
- **`fakeAccount(files, dir).change(fn)`** uses it. S1d's storage and tasks unit tests can check `files.log` for order.

### For later steps

- **S1d:**
  - Put the routes on `a.change(fn)`, with fn synchronous: read the body first, then change.
  - Get `prev` from `io.readHead`.
  - Tasks use `accountAt(dir).change`.
  - api.test.js's todos 703 and 710 have not moved.
  - The folder-walk test (api.test.js line 1868) now expects index.json to carry rev; idx.rev rises with every write from S1d on.
- **S1d and S1f, own-property lookups.** S1b's warning still holds: index lookups must be own-property only.
- **S1f:** the repair todo (sync-v1 line 861) should pass as soon as the P1 pull with list=1 exists. Its disk and log half already works through a real process.
- **S1g:** add 'one API process per data folder' to the README.
- **S2:**
  - The trash entry is written, then the chat file is removed. A crash between the two leaves a trash entry for a chat that is still live, and repairPlan rightly leaves it alone. The trash listing should tolerate this.
  - An unreadable chat file is moved byte for byte, so `rec` can be non-JSON. The listing should skip such entries rather than fail.
- **Cost of the repair:** it reads every chat file fully once per account per process, about 85 ms per 30 MB. If S1f2's memory bound needs it, a prefix-only rev reader would do, because rev comes first in both formats.
- **Mutation script** for later edits of these two files: `node /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/sync-server/s1c-change-durable/mutants.js <worktree>` (44 mutants, about 40 s). S1b's sync-rules mutants are unaffected.
