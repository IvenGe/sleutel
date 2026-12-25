'use strict';
// Sync on today's routes (GET /api/sync, POST /api/batch, PUT /api/settings, PUT /api/projects, GET /api/me), seen
// from outside: what the API answers the page of today (P0, unlabelled) and the page of Release 1 (P1, labelled
// with pv: 1 and its tab), and what it keeps on disk. The specification is SYNC-DESIGN.md, sections 3.1 to 3.7, and
// this file is its list 9.3.
//   node --test api/test/sync-v1.test.js
//
// Every test starts an API of its own on a data folder of its own (test/helpers/api-proc.js), signed in as one
// person. Today's page comes as two models, each the decisions of web/app/core/sync.js copied, so the API is driven
// the way the browsers out there drive it: test/helpers/p0-model.mjs, the page of ed2a796 (it stands for tabs left
// open since then, and for main's page, which decides the same but counts a readable chat pulled under a lock as
// sent), and test/helpers/p0-today.mjs, the page of bae6b0b (solid: what a browser loads today; its unit test,
// test/unit/p0-today.test.js, holds it to that page). Each test of today's page runs once with each model, the page
// in its name ([page ed2a796], [page bae6b0b]); where the two decide differently, the test says what each does. The
// page of Release 1 comes twice: as the requests it sends (p1() below), for the tests of each route, and as a model,
// test/helpers/p1-model.mjs (5.12 and 6.6, with stand-in merges until the page part hands in its own rules), for the
// tests that run it next to today's page.
//
// How the file is laid out:
//   1. Today's answers. They passed before step 1. Step 1 of the specification changes each of them on purpose; the
//      test right after each one, marked todo, says to what. Step 1 removes the first and switches on the second, so
//      the diff of this file shows every answer that changes. Since its part for old pages, what is left here is
//      Release 1's answers to today's page (P0) and the twins that read a labelled pull, todo until it comes.
//   2. Release 1, marked todo: what step 1 builds. Each test switches on by itself: take out its { todo } and run
//      node --test --test-name-pattern '<a word of its name>' api/test/sync-v1.test.js
//   Then the crash states (every row of repairPlan's table in a folder written by hand, each followed by a restart,
//      and the API killed again and again in a stream of labelled requests), and Release 1 and today's pages together:
//      the model of the page of Release 1 and today's page (each model), a scheduled task, a restart, two tabs.
//   3. Rollback: the API of the version before on a Release 1 data folder (test/helpers/old-server.js), and the update
//      itself: a folder the API of solid wrote while its page drove it, opened by Release 1.
//   4. The helpers: what this file counts on in test/helpers/.
//
// Run on ed2a796 (the base of the sync package, before step 1), 4 December 2026: 46 tests, 14 pass (today's answers,
// the rising revisions and the rollback onto a hand-made Release 1 folder), 32 todo, and every todo fails for the
// reason its mark names (today's answer comes instead of Release 1's).
// Run on bae6b0b (solid, the base of the server part of Release 1, before step 1), 10 December 2026, in a git worktree:
// 49 tests, 16 pass (the 14 above, the rollback of solid, the helpers' blank settings), 33 todo (the rollback todo
// runs for main and for solid), 0 skipped, 0 fail, and node exits 0; no today test needed a change. Before, the
// SYNC_OLD=closed todo left three requests running past its end, and node exited 1 with 0 fail. Without git, or
// without the commits of old-server.js, the rollback tests are skipped.
// Run on bae6b0b with both models of today's page, 10 December 2026: 72 tests, 30 pass, 42 todo, 0 skipped, 0 fail,
// and node exits 0. Every todo fails for the reason its mark names. Without test/helpers/p0-today.mjs the 30 fail.
// Run on pkg-sync-server with the deploy-safety cures of part A, 10 December 2026: 74 tests (the repair's relist and
// the README's one API process per data folder added), 32 pass, 42 todo, 0 fail. The two index-race todos of two uploads now fail on what step 1 adds, not on
// the race: today's /batch reads the index once its body is in.
// Step 1, the part for old pages (P0 proposals and guards), 24 December 2026: the 'today' tests of what changes for
// today's page are removed (its uploads, deletes, settings and projects, its pull, the lock with it, a store that lost
// chats, an upload after a task), and their Release 1 twins that read only the disk and P0 answers switch on. A
// labelled request keeps today's answers for now (the stand-in that the rules of 3.3 replace), so the twins that end
// by reading a labelled pull (oldSeen, legacy, legacy=1) stay todo; their halves for today's page are new tests here,
// as are the limits of old pages (PROPOSALS_MAX_MB, MAX_CHAT_MB), oldSeen in the index and an account closed to them.
// The tests of today's routes (the relist, the trash, the repair at a pull) send labelled requests (stand()). The
// SYNC_OLD=closed test ends with a labelled request that is served, not 409 sync2 (the main session's decision 1).
// 66 tests, 40 pass, 26 todo, 0 fail, and node exits 0; on the code before this part, 29 of the 40 fail.
// Step 1, the part for the chats of the page of Release 1 (the rules of 3.3 for GET /api/sync and POST /api/batch), 24
// December 2026: the labelled routes take a base, give conflicts, refusals, same, ids=, list=1, legacy=1, done, boot
// and oldSeen, so the twins that read a labelled pull and the labelled tests of 3.3 for chats switch on (17 tests with
// both pages); the tests of what is on disk (the relist, the trash, the repair at a pull) send their bases and read
// the tombstones as [id, rev]. 66 tests, 57 pass, 9 todo, 0 fail, and node exits 0; on the code before this part, the
// 17 fail. Still todo: /api/me, settings and projects with a base and the lock word (the next part), the pages of 16 MB
// and the memory of a first sync (the part after), the 413 at 40 MB, and the rollback of a Release 1 folder.
// Step 1, the part for the pull in pages (PAGE_MB, built from the files' text), 24 December 2026: the pages of 16 MB
// and the memory of a first sync switch on, and ids= and legacy=1 in pages under PAGE_MB=1 are a new test. 67 tests,
// 60 pass, 7 todo, 0 fail, and node exits 0; on the code before this part, the 3 fail.
// Step 1, the last part (the settings and projects of the page of Release 1 on their base, the lock word, GET /api/me,
// MAX_BODY_MB 40), 24 December 2026: /api/me, the base of settings and projects, the lock word with old pages and
// force, the lock waiting for proposals and the 413 at 40 MB switch on, 'today: GET /api/me names the address' is
// removed, and three tests are new (turning the lock on removes the plain trash entries, a lock set with a secret
// readable gets 409 lock, projects under a lock come sealed under it). 69 tests, 67 pass, 2 todo (the rollback of a
// Release 1 folder, the next part's), 0 fail, and node exits 0; on the code before this part, the 8 fail.
// Step 1, its gate (the model of the page of Release 1, test/helpers/p1-model.mjs), 24 December 2026: the part
// 'Release 1 and today's pages together' is new (9 tests with both pages), and so is a test of the model's merges;
// the rollback of a folder that Release 1 wrote switches on (main and solid), written through the model and an old
// page, back to the version before, which writes and deletes in it, and forward again through the repair. 79 tests,
// 79 pass, 0 todo, 0 fail, and node exits 0. Without p1-model.mjs the 12 new or switched-on tests fail; on the code
// of 1961376 (before step 1) the two rollback tests fail (the folder is not in the layout of Release 1).
// Step 1's last gate (crash states and the update, 24 December 2026): twelve crash tests (eleven rows of repairPlan,
// each with a restart after it, and the API killed with SIGKILL fifteen times in a stream of labelled batches, deletes
// and pulls) and the update from solid (its API and its page: chats, a task's answer, deletes, a lock) are new. 92
// tests, 92 pass, 0 todo, 0 fail, and node exits 0. On the code of 1961376 the 13 fail (no labelled pull, no bases);
// each passes on this code, and fails when a rule it covers is broken in a copy (the probes of the step).
// The round of the four lenses (data-loss, today's page, limits and memory, upgrade and rollback), 24 December 2026:
// an index or a record the disk refuses for one moment, a damaged index, chats named __proto__, an old page's delete
// of a shared chat, the note of an old page across a stop, an account shut to old pages, the way back with the clock
// behind and a tab left open on the version before, and the memory of a chat near MAX_CHAT_MB, two bodies near
// MAX_BODY_MB at once and 128 MB of proposals are new tests (16 with both refs of the way back), and the rollback and
// upgrade tests run against 1961376 too. 108 tests, 108 pass, 0 todo, 0 fail, and node exits 0; on the code before
// the round each new test fails (the way back's on the model before it).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const { pathToFileURL } = require('url');
const { startApi, call, makeClock, peakDuring, canMeasure, EMAIL, BLANK } = require('../../test/helpers/api-proc');
const { OLD, available, startOld } = require('../../test/helpers/old-server');
const folder = require('../../test/helpers/data-folder');
const mock = require('../../test/mock/server');

const MB = 1024 * 1024;
// The pages of today that the API of Release 1 must serve, each as a model of its core/sync.js (ES modules, loaded
// before the tests): the page of ed2a796 (the base of the sync package; it stands for main's page and for tabs left
// open since then), and the page of bae6b0b (solid, the page a browser loads today). Every test of today's page and
// every Release 1 test of what it sends runs once with each: pages() below.
const MODELS = [
  { page: 'ed2a796', file: 'p0-model.mjs' },
  { page: 'bae6b0b', file: 'p0-today.mjs' },
];
const PASS = 'correct horse battery';
let P0, tmp;      // P0: the model of ed2a796, for the chats and seals of the tests that send their requests by hand

before(async () => {
  for (const m of MODELS) m.M = await import(pathToFileURL(path.join(__dirname, '..', '..', 'test', 'helpers', m.file)).href);
  P0 = MODELS[0].M;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-sync-v1-'));
});
// One test for each model of today's page, its page in the name. name: a text, or a function of the model when the
// pages differ. fn(t, M, m): M is the model's module, m.page the commit of its page.
function pages(name, opts, fn) {
  if (typeof opts === 'function') [opts, fn] = [{}, opts];
  for (const m of MODELS) test(`${typeof name === 'function' ? name(m) : name} [page ${m.page}]`, opts, t => fn(t, m.M, m));
}
after(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });
// The page of Release 1 as a model (test/helpers/p1-model.mjs: 5.12 and 6.6, with stand-in merges until the page part
// hands in its own), loaded by each test that drives it, so that only those fail without it.
let P1M;
const p1Model = async () => P1M || (P1M = await import(pathToFileURL(path.join(__dirname, '..', '..', 'test', 'helpers', 'p1-model.mjs')).href));
// The page of Release 1 (model P) in a browser that holds the data of this account, on this API. at: the API, or anything
// with its url (an API that restarts gets another port, and the page asks for the address each time).
const newer = (P, at, more = {}) => new P.P1Device({ url: () => at.url, account: EMAIL, ...more });

/* ---------------- an API, and the two pages that talk to it ---------------- */
// An API of its own for one test, on a new data folder unless dir is given; stopped when the test ends.
async function apiFor(t, { env = {}, dir, clock } = {}) {
  const api = await startApi({ dir: dir || fs.mkdtempSync(path.join(tmp, 'data-')), env, clock });
  t.after(() => api.stop());
  return api;
}
const ok = async answer => { const r = await answer; assert.equal(r.status, 200, r.text); return r.json; };
const chat = (...a) => P0.chatOf(...a);
const sha = data => crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16);
// The requests of today's page: no label.
const p0 = api => ({
  pull: (since = 0) => call(api, 'GET', '/api/sync?since=' + since),
  batch: body => call(api, 'POST', '/api/batch', body),
  settings: data => call(api, 'PUT', '/api/settings', { data }),
  projects: data => call(api, 'PUT', '/api/projects', { data }),
});
// The requests of the page of Release 1: every one labelled with pv: 1 and the id of its tab.
const p1 = (api, tab = 'tab-1') => ({ tab,
  pull: (since = 0, more = '') => call(api, 'GET', `/api/sync?since=${since}&pv=1&tab=${tab}${more}`),
  batch: body => call(api, 'POST', '/api/batch', { pv: 1, tab, ...body }),
  settings: body => call(api, 'PUT', '/api/settings', { pv: 1, tab, ...body }),
  projects: body => call(api, 'PUT', '/api/projects', { pv: 1, tab, ...body }),
});
// The tab of the page of Release 1 in the tests of what is on disk below (the relist, the trash and the repair).
const stand = api => p1(api, 'tab-today');
// One chat put by a P1 tab on the base it gives (0: new). Gives its revision.
const p1put = async (tab, c, base = 0) => { const r = await ok(tab.batch({ put: [c], base: { [c.id]: base } })); assert.ok(r.revs[c.id], 'stored: ' + JSON.stringify(r)); return r.revs[c.id]; };
// Today's page (model M) on this API, in a browser that holds the data of this account already.
const device = (M, api, more = {}) => new M.P0Device({ url: api.url, account: EMAIL, ...more });
const disk = api => folder.read(api.user);
// The records of an account: what no proposal and no old page may change.
const records = api => { const d = disk(api); return { chats: d.chats, live: d.index && d.index.chats, deleted: d.index && d.index.deleted, settings: d.settings, projects: d.projects }; };
const texts = c => c.messages.map(m => m.content.map(b => b.text || '').join('')).join(' / ');
// The localStorage of today's page (model M) that synced these chats (and its settings and projects as a new browser
// has them) at cursor since; held: the chats its store still holds (default: the same).
const storeOf = (M, synced, since, held = synced) => new M.Store({ 'sleutel.account': EMAIL, [`sleutel.u.${EMAIL}.chats.v1`]: JSON.stringify(held),
  [`sleutel.u.${EMAIL}.sync.v1`]: JSON.stringify({ since, sig: Object.fromEntries(synced.map(c => [c.id, M.signature('', c)])), set: M.signature('', M.syncedSettings(M.DEFAULT_SETTINGS())), proj: M.signature('', []) }) });
// Today's page (model M) that synced these chats at cursor since under the lock of key, unlocked with PASS: its
// settings with the lock, its vault with the chats, and notes that know each chat and the settings as sent.
async function lockedPage(M, api, { key, lock }, synced, since) {
  const vault = JSON.stringify(await M.seal({ chats: synced, projects: [], keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] } }, key));
  const store = new M.Store({ 'sleutel.account': EMAIL, [`sleutel.u.${EMAIL}.settings.v1`]: JSON.stringify({ ...M.DEFAULT_SETTINGS(), lock }), [`sleutel.u.${EMAIL}.vault.v1`]: vault });
  const dev = device(M, api, { store });
  await dev.unlock(PASS);
  Object.assign(dev.meta, { since, sig: Object.fromEntries(synced.map(c => [c.id, dev.sigOf(c)])), set: dev.setSig(), proj: dev.projSig(), lockSeen: lock.salt });
  dev.saveMeta();
  return dev;
}
// A data folder of the version before whose account is locked (it was locked before the update): settings with the
// lock and the vault, and these chats sealed. Gives the folder and the revision of its newest record.
async function lockedFolder({ key, lock }, chats) {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-')), rev = 1764000000000 + chats.length + 1;
  folder.today(dir, { chats: await Promise.all(chats.map(async (c, i) => ({ rev: 1764000000001 + i, data: { id: c.id, updatedAt: c.updatedAt, enc: await P0.seal(c, key) } }))),
    settings: { rev, data: { theme: 'dark', lock, vault: await P0.seal({ keys: {} }, key), keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] } } } });
  return { dir, rev };
}
const vaultOf = async (dev, M) => M.unseal(JSON.parse(dev.store.getItem(`sleutel.u.${EMAIL}.vault.v1`)), dev.vaultKey);

// An upload whose body is held back: the API has the request line and the headers and waits for the body until
// release() is called. continued: the API asked for the body (it read the headers and opened the account).
function slowUpload(api, route, body) {
  const text = JSON.stringify(body);
  const req = http.request(api.url + route, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sleutel': '1', 'content-length': Buffer.byteLength(text), expect: '100-continue' } });
  const answer = new Promise((resolve, reject) => {
    req.on('response', r => { const parts = []; r.on('data', c => parts.push(c)); r.on('end', () => { const t = Buffer.concat(parts).toString(); let json; try { json = JSON.parse(t); } catch {} resolve({ status: r.statusCode, text: t, json }); }); });
    req.on('error', reject);
  });
  answer.catch(() => {});
  const continued = new Promise(done => req.on('continue', done));
  req.flushHeaders();
  return { continued, answer, release: () => { req.end(text); return answer; }, abort: () => req.destroy() };
}
const within = (promise, what, ms = 10000) => { let timer; return Promise.race([promise, new Promise((_, fail) => { timer = setTimeout(() => fail(new Error('waited in vain for ' + what)), ms); })]).finally(() => clearTimeout(timer)); };
async function until(fn, what, ms = 15000) { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await new Promise(r => setTimeout(r, 20)); } }

// A lock as the page of today makes it (ui/lock.js): a salt, and { ok: true } sealed with the key of the passphrase.
async function lockFor(pass, salt = P0.b64(crypto.getRandomValues(new Uint8Array(16)))) {
  const key = await P0.deriveKey(pass, salt);
  return { key, lock: { salt, check: await P0.seal({ ok: true }, key) }, fp: salt };
}

/* ======================================================================================================== */
/* 1. Today's answers, and what step 1 makes of each: today's page (unlabelled) since step 1                */
/* ======================================================================================================== */

pages('Release 1: an unlabelled pull gets "nothing new": no record, no tombstone, no settings and no projects (3.5)', async (t, M) => {
  const api = await apiFor(t), tab = p1(api);
  const r = await p1put(tab, chat('chat-p1-gone'));
  await ok(tab.batch({ del: ['chat-p1-gone'], base: { 'chat-p1-gone': r } }));
  await p1put(tab, chat('chat-p1-keep'));
  await ok(tab.settings({ base: 0, data: { theme: 'light' } })); await ok(tab.projects({ base: 0, data: [{ id: 'proj-1', name: 'Garden' }] }));
  for (const since of [0, 12345]) assert.deepEqual(await ok(p0(api).pull(since)), { now: since, chats: [], deleted: [] });
  const B = device(M, api); await B.init();      // so today's page never takes a copy over its own work, and never sees a lock change
  assert.deepEqual(B.chats, []); assert.equal(B.S.theme, 'dark'); assert.equal(B.state, 'ok');
  assert.ok((await ok(tab.pull(0))).oldSeen > 0, 'the newer page hears that an old page was here');
});

pages('Release 1: today\'s page: an unlabelled pull gets "nothing new" whatever since is, without settings or projects, so the page keeps its own copies, deletes nothing and sees no lock change (3.5; the labelled half, oldSeen, is the test above)', async (t, M) => {
  const api = await apiFor(t), tab = p1(api), gone = chat('chat-p1-gone'), kept = chat('chat-p1-keep');
  const r = await p1put(tab, gone), k = await p1put(tab, kept);
  await ok(tab.batch({ del: ['chat-p1-gone'], base: { 'chat-p1-gone': r } }));
  await p1put(tab, chat('chat-p1-keep', ['q', 'a', 'written on another device']), k);
  await ok(tab.settings({ base: 0, data: { theme: 'light' } })); await ok(tab.projects({ base: 0, data: [{ id: 'proj-1', name: 'Garden' }] }));
  const now = (await ok(tab.pull(0))).now;
  for (const since of [0, 12345, now, now + 1000]) assert.deepEqual(await ok(p0(api).pull(since)), { now: since, chats: [], deleted: [] }, 'since ' + since);
  const B = device(M, api, { store: storeOf(M, [gone, kept], k) });      // a page of today that synced both chats before
  await B.init(); await B.round();
  assert.equal(B.state, 'ok'); assert.equal(B.S.theme, 'dark'); assert.deepEqual(B.projects, []);
  assert.deepEqual(B.chats.map(c => [c.id, texts(c)]).sort(), [['chat-p1-gone', 'Hello / Hi there'], ['chat-p1-keep', 'Hello / Hi there']], 'it keeps what it has, and takes no copy over it');
  assert.deepEqual(disk(api).legacy, [], 'a pull keeps nothing');
});

test('Release 1: an unlabelled upload becomes a proposal answered as done, and the record does not change (3.5)', async t => {
  const api = await apiFor(t), tab = p1(api);
  const r1 = await p1put(tab, chat('chat-1', ['q', 'a']));
  const before = records(api), sent = chat('chat-1', ['q', 'a', 'from an old page']), fresh = chat('chat-new');
  const r = await ok(p0(api).batch({ put: [sent, fresh] }));
  assert.deepEqual(r.revs, {}); assert.ok(r.now >= r1, 'now is the revision of the account');
  assert.deepEqual(records(api), before, 'nothing in the records of the account changed');
  const props = disk(api).legacy.sort((a, b) => a.id < b.id ? -1 : 1);
  assert.deepEqual(props.map(p => [p.kind, p.id]), [['chat', 'chat-1'], ['chat', 'chat-new']]);
  assert.deepEqual(props.map(p => p.data), [sent, fresh]);
  for (const p of props) {
    assert.match(p.pid, /^[A-Za-z0-9_-]{4,64}$/); assert.match(p.by, /^p0:[0-9a-f]{12}$/); assert.equal(p.sha, sha(p.data)); assert.equal(p.k, '');
    assert.ok(p.at > 0 && p.size > 0);
  }
  const pull = await ok(tab.pull(0));
  assert.equal(pull.legacy, 2); assert.ok(pull.oldSeen > 0);
  const listed = await ok(tab.pull(0, '&legacy=1'));
  assert.deepEqual(listed.legacy.items.map(p => [p.kind, p.id, p.data]).sort(), [['chat', 'chat-1', sent], ['chat', 'chat-new', fresh]], 'with their content');
  assert.equal(listed.legacy.left, 0);
});

test('Release 1: today\'s page: an unlabelled upload becomes a proposal on disk, answered as done, and the record does not change (3.5; the labelled reading of it is the test above)', async t => {
  const api = await apiFor(t), tab = p1(api);
  const r1 = await p1put(tab, chat('chat-1', ['q', 'a']));
  const before = records(api), sent = chat('chat-1', ['q', 'a', 'from an old page ✓']), fresh = chat('chat-new');
  assert.deepEqual(await ok(p0(api).batch({ put: [sent, fresh] })), { revs: {}, now: r1 }, 'done; now is the revision of the account');
  assert.deepEqual(records(api), before, 'nothing in the records of the account changed');
  const props = disk(api).legacy;      // in the order of their names: oldest first
  assert.deepEqual(props.map(p => [p.kind, p.id, p.data]), [['chat', 'chat-1', sent], ['chat', 'chat-new', fresh]]);
  for (const p of props) {
    assert.deepEqual(Object.keys(p), ['pid', 'kind', 'id', 'by', 'at', 'k', 'sha', 'size', 'data'], 'data the last key');
    assert.match(p.pid, /^[A-Za-z0-9_-]{4,64}$/); assert.match(p.by, /^p0:[0-9a-f]{12}$/); assert.equal(p.sha, sha(p.data)); assert.equal(p.k, '');
    assert.ok(p.at > 0); assert.equal(p.size, Buffer.byteLength(JSON.stringify(p.data)));
  }
  assert.deepEqual(fs.readdirSync(path.join(api.user, 'legacy')).sort(), props.map(p => p.pid + '.json'), 'each is legacy/<pid>.json');
});

test('Release 1: an unlabelled delete is not carried out; it becomes a proposal and the chat stays (3.5, H1)', async t => {
  const api = await apiFor(t), tab = p1(api);
  await p1put(tab, chat('chat-1')); await p1put(tab, chat('chat-2'));
  const before = records(api);
  for (let i = 0; i < 2; i++) assert.deepEqual((await ok(p0(api).batch({ del: ['chat-1'] }))).revs, {});      // sent twice, as a page that heard "done" never does, but kept once
  assert.deepEqual(records(api), before);
  assert.deepEqual(disk(api).legacy.map(p => [p.kind, p.id, p.sha]), [['del', 'chat-1', 'chat-1']]);
  assert.deepEqual((await ok(tab.pull(0))).deleted, []);
});

test('Release 1: unlabelled settings and projects become proposals, answered with the revision the server holds (3.5)', async t => {
  const api = await apiFor(t), tab = p1(api);
  const rs = (await ok(tab.settings({ base: 0, data: { theme: 'light', system: 'Be brief.' } }))).rev, rp = (await ok(tab.projects({ base: 0, data: [{ id: 'proj-1', name: 'Garden' }] }))).rev;
  const before = records(api);
  assert.deepEqual(await ok(p0(api).settings({ theme: 'dark', system: 'Be brief.', skills: [{ id: 'sk-1', name: 'Mine' }] })), { rev: rs });
  assert.deepEqual(await ok(p0(api).projects([{ id: 'proj-2', name: 'Kitchen' }])), { rev: rp });
  assert.deepEqual(records(api), before);
  assert.deepEqual(disk(api).legacy.map(p => p.kind).sort(), ['projects', 'settings']);
  assert.deepEqual(disk(api).legacy.find(p => p.kind === 'projects').data, [{ id: 'proj-2', name: 'Kitchen' }]);
});

pages('Release 1: two old pages that change the same chat both become proposals; the record keeps what it had (chat-overwrite-two-devices)', async (t, M) => {
  const api = await apiFor(t), tab = p1(api), base = chat('chat-1', ['q', 'a']);
  const r = await p1put(tab, base);
  const A = device(M, api, { store: storeOf(M, [base], r) }), B = device(M, api, { store: storeOf(M, [base], r) });      // both had chat-1 as the server has it
  await A.init(); await B.init();
  A.say('chat-1', 'written on the laptop'); await A.flush();
  B.say('chat-1', 'written on the phone'); await B.flush();
  assert.equal(texts(disk(api).chats['chat-1'].data), 'q / a');
  const listed = await ok(tab.pull(0, '&legacy=1'));
  // Both, the oldest first: the page merges the proposals of one record in the order they came (3.5).
  assert.deepEqual(listed.legacy.items.map(p => texts(p.data)), ['q / a / written on the laptop', 'q / a / written on the phone']);
});

pages('Release 1: today\'s page: of two old pages that change the same chat, both uploads become proposals, the oldest first by name, and the record keeps what it had (chat-overwrite-two-devices; the labelled listing is the test above)', async (t, M) => {
  const api = await apiFor(t), tab = p1(api), base = chat('chat-1', ['q', 'a']);
  const r = await p1put(tab, base);
  const A = device(M, api, { store: storeOf(M, [base], r) }), B = device(M, api, { store: storeOf(M, [base], r) });
  await A.init(); await B.init();
  A.say('chat-1', 'written on the laptop'); await A.flush();
  B.say('chat-1', 'written on the phone'); await B.flush();
  assert.equal(A.state, 'ok'); assert.equal(B.state, 'ok');
  assert.equal(texts(disk(api).chats['chat-1'].data), 'q / a');
  assert.deepEqual(disk(api).legacy.map(p => [p.kind, texts(p.data)]), [['chat', 'q / a / written on the laptop'], ['chat', 'q / a / written on the phone']]);
});

test('Release 1: an unlabelled upload that brings nothing new is dropped: a version the record had, or the same proposal again (3.5)', async t => {
  const api = await apiFor(t), tab = p1(api), v1 = chat('chat-1', ['q']), v2 = chat('chat-1', ['q', 'a']), v3 = chat('chat-1', ['q', 'a', 'more']);
  await p1put(tab, v3, await p1put(tab, v2, await p1put(tab, v1)));
  for (const old of [v1, v2, v3]) await ok(p0(api).batch({ put: [old] }));      // a store that lost its newest copy sends an older one
  assert.deepEqual(disk(api).legacy, [], 'versions the record had bring nothing new');
  const v4 = chat('chat-1', ['q', 'a', 'more', 'new']);
  await ok(p0(api).batch({ put: [v4] })); await ok(p0(api).batch({ put: [v4] }));
  assert.equal(disk(api).legacy.length, 1, 'the same proposal is kept once');
  await ok(p0(api).batch({ put: [v2] }));
  assert.equal(disk(api).legacy.length, 1, 'and an older copy sent after it does not replace it');
  assert.deepEqual(disk(api).legacy[0].data, v4);
});

test('Release 1: GET /api/me also says which sync, the limits, the lock and the plain trash (3.3)', async t => {
  const api = await apiFor(t);
  assert.deepEqual(await ok(call(api, 'GET', '/api/me')), { email: EMAIL, sync: 1, maxChat: 32 * MB, maxBody: 40 * MB, lock: '', trash: { plain: 0 } });
  const tab = p1(api), r = await p1put(tab, chat('chat-1'));
  await ok(tab.batch({ del: ['chat-1'], base: { 'chat-1': r } }));
  assert.deepEqual((await ok(call(api, 'GET', '/api/me'))).trash, { plain: 1 }, 'a readable chat in the trash');
  const env = await apiFor(t, { env: { MAX_BODY_MB: '20', MAX_CHAT_MB: '10' } });
  const me = await ok(call(env, 'GET', '/api/me'));
  assert.equal(me.maxBody, 20 * MB); assert.equal(me.maxChat, 10 * MB);
});

/* ---- the lock, with today's page ---- */
test('Release 1: under a lock, an unlabelled lock change, plain settings or a plain chat get 401 and change nothing (3.3 lockGuardP0, envelopeOk)', async t => {
  const { key, lock, fp } = await lockFor('correct horse battery');
  const sealed = await P0.seal(chat('chat-1'), key), vault = await P0.seal({ keys: { openai: 'sk-pretend' } }, key);
  const dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  folder.today(dir, { chats: [{ rev: 1764000000001, data: { id: 'chat-1', updatedAt: 1, enc: sealed } }], settings: { rev: 1764000000002, data: { theme: 'dark', lock, vault, keys: {}, connectors: [], memory: { on: true, items: [] } } } });
  const api = await apiFor(t, { dir }), before = records(api), other = await lockFor('another passphrase');
  const refused = async (what, r) => { assert.equal((await r).status, 401, what); };
  await refused('another lock', p0(api).settings({ theme: 'dark', lock: other.lock }));
  await refused('no lock', p0(api).settings({ theme: 'dark', keys: {} }));
  await refused('the lock, with a key readable', p0(api).settings({ theme: 'dark', lock, vault, keys: { openai: 'sk-pretend' } }));
  await refused('a plain chat', p0(api).batch({ put: [{ id: 'chat-2', updatedAt: 2, enc: sealed }, chat('chat-3')] }));
  await refused('a chat sealed under another lock', p0(api).batch({ put: [{ id: 'chat-2', updatedAt: 2, enc: sealed, k: other.fp }] }));
  await refused('plain projects', p0(api).projects([{ id: 'proj-1', name: 'Garden' }]));
  assert.deepEqual(records(api), before); assert.deepEqual(disk(api).legacy, []);
  // What fits the lock is taken, as a proposal: a sealed chat, sealed projects, the settings with the same lock.
  await ok(p0(api).batch({ put: [{ id: 'chat-2', updatedAt: 2, enc: sealed }] }));
  await ok(p0(api).projects({ enc: await P0.seal([], key) }));
  await ok(p0(api).settings({ theme: 'light', lock, vault, keys: {}, connectors: [], memory: { on: true, items: [] } }));
  assert.deepEqual(records(api), before);
  const props = disk(api).legacy;
  assert.deepEqual(props.map(p => p.kind).sort(), ['chat', 'projects', 'settings']);
  assert.equal(props.find(p => p.kind === 'chat').k, fp, 'a sealed upload of an old page carries the lock it was sealed under');
});

pages('Release 1: under a lock, the sealed chats a page of today sends as { id, updatedAt, enc } pass envelopeOk and become proposals with k, the lock they were sealed under; the record does not change (3.3, 3.5)', async (t, M) => {
  const sealedUnder = await lockFor(PASS), c = chat('chat-1'), { dir, rev } = await lockedFolder(sealedUnder, [c]);
  const api = await apiFor(t, { dir }), before = records(api);
  const dev = await lockedPage(M, api, sealedUnder, [c], rev);
  await dev.init();
  dev.say('chat-1', 'written under the lock'); dev.addChat(chat('chat-2')); await dev.flush();
  assert.equal(dev.state, 'ok');
  assert.deepEqual(records(api), before, 'the record does not change');
  const props = disk(api).legacy.sort((a, b) => a.id < b.id ? -1 : 1);
  assert.deepEqual(props.map(p => [p.kind, p.id, p.k]), [['chat', 'chat-1', sealedUnder.fp], ['chat', 'chat-2', sealedUnder.fp]]);
  assert.deepEqual(props.map(p => Object.keys(p.data)), [['id', 'updatedAt', 'enc'], ['id', 'updatedAt', 'enc']]);
  assert.equal(texts(await M.unseal(props[0].data.enc, sealedUnder.key)), 'Hello / Hi there / written under the lock');
});

pages(m => `Release 1: under a lock, what a page of today sends sealed (its chats as { id, updatedAt, enc }${m.page === 'bae6b0b' ? ', one of 300 KB among them' : ''}, its projects as { enc }, its settings with the lock, the vault and no secret readable) passes the guards and becomes proposals; the records do not change (3.3, 3.5)`, async (t, M, m) => {
  const sealedUnder = await lockFor(PASS), c = chat('chat-1'), { dir, rev } = await lockedFolder(sealedUnder, [c]);
  const api = await apiFor(t, { dir }), before = records(api);
  const dev = await lockedPage(M, api, sealedUnder, [c], rev);
  await dev.init();
  dev.changeSettings(S => { S.theme = 'light'; S.keys = { openai: 'sk-pretend-for-tests' }; S.localKey = 'pretend-local-key'; });
  dev.changeProjects(p => p.push({ id: 'proj-1', name: 'Garden' }));
  dev.say('chat-1', 'written under the lock');
  if (m.page === 'bae6b0b') dev.addChat(chat('chat-big', ['x'.repeat(300 * 1024)]));      // the page of ed2a796 cannot seal it: its b64 throws above about 125 KB
  await dev.flush();
  assert.equal(dev.state, 'ok');
  assert.deepEqual(records(api), before, 'the records do not change');
  const props = disk(api).legacy, text = JSON.stringify(props);
  assert.deepEqual(props.map(p => p.kind).sort(), m.page === 'bae6b0b' ? ['chat', 'chat', 'projects', 'settings'] : ['chat', 'projects', 'settings']);
  for (const p of props.filter(x => x.kind === 'chat')) { assert.deepEqual(Object.keys(p.data), ['id', 'updatedAt', 'enc'], p.id); assert.equal(p.k, sealedUnder.fp, p.id); }
  assert.deepEqual(Object.keys(props.find(p => p.kind === 'projects').data), ['enc']); assert.equal(props.find(p => p.kind === 'projects').k, sealedUnder.fp);
  const s = props.find(p => p.kind === 'settings');
  assert.equal(s.k, sealedUnder.fp); assert.equal(s.data.lock.salt, sealedUnder.fp); assert.equal(s.data.theme, 'light');
  assert.ok(!text.includes('sk-pretend-for-tests') && !text.includes('pretend-local-key'), 'no secret readable on the server');
  const vault = await M.unseal(s.data.vault, sealedUnder.key);
  assert.deepEqual(vault.keys, { openai: 'sk-pretend-for-tests' }); assert.equal(vault.localKey, 'pretend-local-key');
  if (m.page === 'bae6b0b') assert.deepEqual(await M.unseal(props.find(p => p.id === 'chat-big').data.enc, sealedUnder.key), chat('chat-big', ['x'.repeat(300 * 1024)]));
});

pages('Release 1: a page of today that turns encryption on gets 401: it says the session ended, tries nothing again, and keeps every chat in its vault, also after a reload (3.3 lockGuardP0)', async (t, M, m) => {
  const api = await apiFor(t), tab = p1(api), c = chat('chat-1'), r = await p1put(tab, c);
  const B = device(M, api, { store: storeOf(M, [c], r) });
  await B.init(); B.addChat(chat('chat-2'));                                                 // written here, not sent yet
  const before = records(api);
  await B.lockOn(PASS); await B.flush();
  assert.equal(B.state, 'expired'); assert.equal(B.due, null);
  if (m.page === 'bae6b0b') assert.equal(B.shown(), 'Your session ended. Reload the page to sign in again.');
  assert.deepEqual(records(api), before, 'nothing on the server changed'); assert.deepEqual(disk(api).legacy, [], 'and no proposal');
  assert.ok(B.vaultKey, 'the page stays unlocked');
  assert.deepEqual(B.chats.map(c => c.id).sort(), ['chat-1', 'chat-2']);
  assert.deepEqual((await vaultOf(B, M)).chats.map(c => c.id).sort(), ['chat-1', 'chat-2']);
  const again = B.reload();                                                                  // the person reloads, as the page asks
  await again.init(); assert.equal(again.state, 'locked');
  await again.unlock(PASS); await again.flush();
  assert.deepEqual(again.chats.map(c => c.id).sort(), ['chat-1', 'chat-2']);
  assert.equal(again.state, 'expired');
});

pages('Release 1: a page of today that did not see the lock gets 401 for its readable chat and for its settings, says the session ended, and keeps its work (3.3 lockGuardP0, envelopeOk; lock-dropped-by-stale-device)', async (t, M) => {
  const c = chat('chat-1'), { dir, rev } = await lockedFolder(await lockFor(PASS), [c]);      // the account was locked before the update
  const api = await apiFor(t, { dir }), before = records(api);
  const B = device(M, api, { store: storeOf(M, [c], rev) });                                 // B synced chat-1 before the lock, and never saw it
  await B.init();
  assert.equal(B.state, 'ok');
  B.say('chat-1', 'written offline'); await B.flush();
  assert.equal(B.state, 'expired'); assert.equal(B.due, null);
  B.changeSettings(S => { S.theme = 'light'; }); await B.flush();
  assert.equal(B.state, 'expired'); assert.equal(B.due, null);
  assert.deepEqual(records(api), before, 'nothing on the server changed'); assert.deepEqual(disk(api).legacy, [], 'and no proposal');
  assert.equal(texts(B.chat('chat-1')), 'Hello / Hi there / written offline'); assert.equal(B.S.theme, 'light');
  assert.equal(texts(JSON.parse(B.store.getItem(`sleutel.u.${EMAIL}.chats.v1`))[0]), 'Hello / Hi there / written offline', 'and its store keeps it');
});

/* ---- a store that failed (stale-cache-deletes and its relatives) ---- */
// Today's page after its storage was full: the store kept an older list of chats while the notes of sync went on.
// After a reload it infers deletes from the notes and sends its older copy (fix/SYNC.md stale-cache-deletes).
async function staleStorePage(M, api) {
  const dev = device(M, api, { store: new M.Store({ 'sleutel.account': EMAIL }) });
  await dev.init(); dev.addChat(chat('chat-old', ['q', 'a'])); await dev.flush();
  dev.store.quota = dev.store.used() + 200;      // other sites and pictures took the rest; a few notes still fit
  for (const id of ['chat-new-1', 'chat-new-2', 'chat-new-3']) dev.addChat(chat(id, ['a new chat ' + 'x'.repeat(400)]));
  await dev.flush();
  dev.say('chat-old', 'continued'); await dev.flush();
  await dev.round();                              // the half-minute pull: its cursor passes its own uploads
  const again = dev.reload(); await again.init(); await again.flush();
  return { dev, again };
}
pages('Release 1: a page of today whose store lost chats deletes nothing on the server and puts no old copy over a newer one (3.5, H1)', async (t, M) => {
  const api = await apiFor(t), tab = p1(api), old = chat('chat-old', ['q', 'a']), newer = chat('chat-old', ['q', 'a', 'continued']);
  const news = ['chat-new-1', 'chat-new-2', 'chat-new-3'].map(id => chat(id, ['a new chat']));
  const r = await p1put(tab, newer, await p1put(tab, old));
  for (const c of news) await p1put(tab, c);
  const before = records(api);
  // What the reload of that page finds: the old list of chats, and notes that know all four as synced.
  const dev = device(M, api, { store: storeOf(M, [newer, ...news], r + 10, [old]) });
  await dev.init(); await dev.flush();
  assert.deepEqual(dev.log.filter(l => l.path === '/batch').map(l => l.status), [200], 'it sent its old copy and three deletes, and heard "done"');
  assert.deepEqual(records(api), before, 'nothing deleted, nothing put back');
  assert.deepEqual(disk(api).legacy.map(p => [p.kind, p.id]).sort(), news.map(c => ['del', c.id]), 'the deletes wait for a person; the old copy was a version the record had');
});

/* ======================================================================================================== */
/* 2. Release 1: the labelled routes (3.3)                                                                  */
/* ======================================================================================================== */

test('Release 1: a labelled put or delete on an old base gets a conflict and changes nothing (3.3 applyPut, applyDelete)', async t => {
  const api = await apiFor(t), laptop = p1(api, 'tab-laptop'), phone = p1(api, 'tab-phone');
  const r1 = await p1put(laptop, chat('chat-1', ['q']));
  const r2 = await p1put(phone, chat('chat-1', ['q', 'phone']), r1);
  let a = await ok(laptop.batch({ put: [chat('chat-1', ['q', 'laptop'])], base: { 'chat-1': r1 } }));
  assert.deepEqual(a.revs, {}); assert.deepEqual(a.conflicts, [{ id: 'chat-1', rev: r2, gone: false }]); assert.deepEqual(a.refused, []);
  a = await ok(laptop.batch({ del: ['chat-1'], base: { 'chat-1': r1 } }));
  assert.deepEqual(a.conflicts, [{ id: 'chat-1', rev: r2, gone: false }]);
  assert.equal(texts(disk(api).chats['chat-1'].data), 'q / phone');
  const n = await ok(laptop.batch({ put: [chat('chat-2')], base: {} }));      // a base that is not given counts as 0: a new chat
  assert.ok(n.revs['chat-2'] > r2);
  // a delete on the right base: the chat goes to the trash, the tombstone stays for good
  const d = await ok(phone.batch({ del: ['chat-1'], base: { 'chat-1': r2 } }));
  const tomb = d.revs['chat-1']; assert.ok(tomb > r2);
  assert.deepEqual(disk(api).trash, [`chat-1@${r2}.json`]);
  a = await ok(laptop.batch({ put: [chat('chat-1', ['q', 'laptop'])], base: { 'chat-1': r1 } }));
  assert.deepEqual(a.conflicts, [{ id: 'chat-1', rev: tomb, gone: true }]);
  assert.deepEqual((await ok(laptop.batch({ del: ['chat-1'], base: { 'chat-1': r2 } }))).revs, { 'chat-1': tomb }, 'deleting what is gone is done');
  // back on the tombstone's revision: the person kept it on purpose
  const back = await ok(laptop.batch({ put: [chat('chat-1', ['q', 'laptop'])], base: { 'chat-1': tomb } }));
  assert.ok(back.revs['chat-1'] > tomb);
  assert.equal(disk(api).index.deleted['chat-1'], undefined);
});

test('Release 1: data equal to the stored data writes nothing and keeps its revision (3.2 applyPut)', async t => {
  const api = await apiFor(t), tab = p1(api), c = chat('chat-1');
  const r = await p1put(tab, c), file = path.join(api.user, 'chats', 'chat-1.json'), mtime = fs.statSync(file).mtimeMs;
  assert.deepEqual((await ok(tab.batch({ put: [c], base: { 'chat-1': r } }))).revs, { 'chat-1': r });
  assert.equal(fs.statSync(file).mtimeMs, mtime);
});

test('Release 1: settings and projects take a base too; an old one gets 409 conflict with the revision (3.3)', async t => {
  const api = await apiFor(t), laptop = p1(api, 'tab-laptop'), phone = p1(api, 'tab-phone');
  const a = await ok(laptop.settings({ base: 0, data: { theme: 'light' } }));
  const b = await ok(phone.settings({ base: a.rev, data: { theme: 'dark' } }));
  const c = await laptop.settings({ base: a.rev, data: { theme: 'light', system: 'Be brief.' } });
  assert.equal(c.status, 409); assert.deepEqual(c.json, { error: 'conflict', rev: b.rev });
  const p = await ok(laptop.projects({ base: 0, data: [] }));
  const q = await laptop.projects({ base: 0, data: [{ id: 'proj-1', name: 'Garden' }] });
  assert.equal(q.status, 409); assert.deepEqual(q.json, { error: 'conflict', rev: p.rev });
  assert.deepEqual(disk(api).settings.data, { theme: 'dark' });
});

test('Release 1: a labelled pull sends a tab its own writes as "same", without the data (3.3, own-push-echo)', async t => {
  const api = await apiFor(t), mine = p1(api, 'tab-mine'), other = p1(api, 'tab-other');
  const r = await p1put(mine, chat('chat-1')), s = (await ok(mine.settings({ base: 0, data: { theme: 'light' } }))).rev, p = (await ok(mine.projects({ base: 0, data: [] }))).rev;
  const own = await ok(mine.pull(0));
  assert.deepEqual(own.chats, [{ id: 'chat-1', rev: r, same: 1 }]); assert.deepEqual(own.settings, { rev: s, same: 1 }); assert.deepEqual(own.projects, { rev: p, same: 1 });
  const theirs = await ok(other.pull(0));
  assert.deepEqual(theirs.chats, [{ id: 'chat-1', rev: r, k: '', hist: [], data: chat('chat-1') }]);
  assert.deepEqual(theirs.settings, { rev: s, k: '', hist: [], data: { theme: 'light' } });
  for (const field of ['now', 'more', 'boot', 'legacy', 'oldSeen', 'lock', 'maxChat']) assert.ok(field in theirs, field);
  assert.equal(theirs.more, false); assert.equal(theirs.now, Math.max(r, s, p)); assert.equal(theirs.lock, ''); assert.equal(theirs.legacy, 0); assert.equal(theirs.maxChat, 32 * MB);
});

test('Release 1: ids= brings those records whatever since is, always with data, settings and projects by name; list=1 lists every id (3.3)', async t => {
  const api = await apiFor(t), tab = p1(api);
  const r1 = await p1put(tab, chat('chat-1')), r2 = await p1put(tab, chat('chat-2'));
  await ok(tab.batch({ del: ['chat-2'], base: { 'chat-2': r2 } }));
  const s = (await ok(tab.settings({ base: 0, data: { theme: 'light' } }))).rev, p = (await ok(tab.projects({ base: 0, data: [] }))).rev;
  const late = (await ok(tab.pull(0))).now;
  const got = await ok(tab.pull(late, '&ids=chat-1,settings,projects,chat-none'));
  assert.deepEqual(got.chats.map(c => [c.id, c.rev, !!c.data]), [['chat-1', r1, true]]);
  assert.equal(got.settings.rev, s); assert.deepEqual(got.settings.data, { theme: 'light' }); assert.equal(got.projects.rev, p);
  const list = (await ok(tab.pull(late, '&list=1'))).list;
  assert.deepEqual(list.chats, [['chat-1', r1]]); assert.equal(list.deleted.length, 1); assert.equal(list.deleted[0][0], 'chat-2'); assert.equal(list.settings, s); assert.equal(list.projects, p);
  assert.ok(!JSON.stringify(list).includes('Hello'), 'the list has no content');
});

test('Release 1: a labelled pull comes in pages of 16 MB, in rising revisions, with at least one record a page (3.3 pageOf)', async t => {
  const api = await apiFor(t), tab = p1(api, 'tab-up'), other = p1(api, 'tab-down');
  const big = (id, mb) => chat(id, ['x'.repeat(mb * MB)]);
  for (const id of ['chat-a', 'chat-b', 'chat-c', 'chat-d']) await p1put(tab, big(id, 6));
  await p1put(tab, big('chat-e', 20));      // bigger than a page: it comes alone
  const pages = []; let since = 0;
  for (let i = 0; i < 10; i++) { const r = await ok(other.pull(since)); pages.push(r); since = r.now; if (!r.more) break; }
  assert.deepEqual(pages.map(p => p.chats.map(c => c.id)), [['chat-a', 'chat-b'], ['chat-c', 'chat-d'], ['chat-e']]);
  assert.deepEqual(pages.map(p => p.more), [true, true, false]);
  const revs = pages.flatMap(p => p.chats.map(c => c.rev));
  assert.deepEqual(revs, [...revs].sort((a, b) => a - b));
  assert.equal(pages[0].now, pages[0].chats[1].rev, 'the cursor of a page is the revision of its last record');
});

test('Release 1: with PAGE_MB=1, ids= and legacy=1 come in pages as well: the ids that did not fit are in left, and the proposals after a page are counted in left and come with legacyAfter (3.3)', async t => {
  const api = await apiFor(t, { env: { PAGE_MB: '1' } }), tab = p1(api), big = id => chat(id, ['x'.repeat(700 * 1024)]);
  await p1put(tab, big('chat-1')); const r2 = await p1put(tab, big('chat-2'));      // two of 700 KB: one a page
  const got = await ok(tab.pull(0, '&ids=chat-2,chat-1'));
  assert.deepEqual([got.chats.map(c => c.id), got.left, got.more, got.now], [['chat-1'], ['chat-2'], true, 0]);
  const rest = await ok(tab.pull(0, '&ids=' + got.left.join(',')));
  assert.deepEqual([rest.chats.map(c => [c.id, c.rev, !!c.data]), rest.left, rest.more], [[['chat-2', r2, true]], [], false]);
  await ok(p0(api).batch({ put: [big('chat-3'), big('chat-4')] }));      // an old page's: two proposals
  let since = 0;
  for (let i = 0; i < 5; i++) { const r = await ok(tab.pull(since)); since = r.now; if (!r.more) break; }
  const first = await ok(tab.pull(since, '&legacy=1'));
  assert.deepEqual([first.chats, first.legacy.items.map(p => p.id), first.legacy.left], [[], ['chat-3'], 1]);
  const next = await ok(tab.pull(since, '&legacy=1&legacyAfter=' + first.legacy.items[0].pid));
  assert.deepEqual([next.legacy.items.map(p => [p.id, p.data.messages.length]), next.legacy.left], [[['chat-4', 1]], 0]);
});

test('Release 1: boot is the start of the API process; it changes with a restart (3.3)', async t => {
  const api = await apiFor(t), tab = p1(api);
  const a = (await ok(tab.pull(0))).boot, b = (await ok(tab.pull(0))).boot;
  assert.equal(a, b); assert.ok(a > 0);
  await api.restart();
  assert.notEqual((await ok(tab.pull(0))).boot, a);
});

test('Release 1: a chat today\'s page deletes is kept aside as a proposal, but its shared link stops working at once, as the page told the person, also after a restart (privacy)', async t => {
  const api = await apiFor(t), c = chat('chat-s', ['secret question', 'secret answer']);
  await p1put(p1(api), c);
  const sh = await ok(call(api, 'POST', '/api/share', { chat: { id: 'chat-s', title: 'S', messages: [{ role: 'user', text: 'secret question' }] } }));
  const pub = async () => (await fetch(api.url + sh.url)).status;
  assert.equal(await pub(), 200);
  const before = records(api);
  await ok(p0(api).batch({ del: ['chat-s'] }));      // today's page: Delete chat ("Its shared link stops working too.")
  assert.equal(await pub(), 404, 'the link is taken back');
  assert.deepEqual((await ok(call(api, 'GET', '/api/shares'))).shares, [], 'and gone from the list of links');
  assert.deepEqual(records(api), before, 'the record and the index stay');
  assert.deepEqual(disk(api).legacy.map(p => [p.kind, p.id]), [['del', 'chat-s']], 'the delete waits as a proposal');
  await api.restart();
  assert.equal(await pub(), 404, 'also after a restart');
});

/* ---- the lock, with the page of Release 1 ---- */
test('Release 1: a labelled lock change needs its word; with an old page about it needs force; then old pages get 401 everywhere (3.3 lockGuardP1)', async t => {
  const api = await apiFor(t), tab = p1(api), { lock, key, fp } = await lockFor('correct horse battery');
  const s0 = (await ok(tab.settings({ base: 0, data: { theme: 'dark' } }))).rev;
  const vault = await P0.seal({ keys: {} }, key), locked = { theme: 'dark', lock, vault, keys: {} };
  let r = await tab.settings({ base: s0, data: locked });
  assert.equal(r.status, 409); assert.deepEqual(r.json, { error: 'lock', lock: '' });
  r = await tab.settings({ base: s0, data: { theme: 'light' }, lock: 'off' });
  assert.equal(r.status, 409); assert.deepEqual(r.json, { error: 'lock', lock: '' }, 'a word that does not match the change');
  await ok(p0(api).pull(0));                                                           // a tab of today's page is about
  r = await tab.settings({ base: s0, data: locked, lock: 'on' });
  assert.equal(r.status, 409); assert.equal(r.json.error, 'old-pages'); assert.ok(r.json.oldSeen > 0);
  const on = await ok(tab.settings({ base: s0, data: locked, lock: 'on', force: true }));
  assert.ok(on.rev > s0);
  assert.equal((await ok(call(api, 'GET', '/api/me'))).lock, fp);
  for (const [what, req] of [['pull', p0(api).pull(0)], ['batch', p0(api).batch({ put: [] })], ['settings', p0(api).settings(locked)], ['projects', p0(api).projects({ enc: await P0.seal([], key) })]])
    assert.equal((await req).status, 401, what + ' of an old page after the lock changed');
  // under the lock, what is plain is refused
  r = await tab.settings({ base: on.rev, data: { ...locked, keys: { openai: 'sk-pretend' } } });
  assert.equal(r.status, 409); assert.deepEqual(r.json, { error: 'lock', lock: fp });
  const b = await ok(tab.batch({ put: [chat('chat-plain')], base: {} }));
  assert.deepEqual(b.refused, [{ id: 'chat-plain', why: 'lock' }]); assert.deepEqual(b.revs, {});
  const sealed = await ok(tab.batch({ put: [{ id: 'chat-sealed', updatedAt: 1, enc: await P0.seal(chat('chat-sealed'), key), k: fp }], base: {} }));
  assert.ok(sealed.revs['chat-sealed']);
  assert.equal(disk(api).chats['chat-sealed'].k, fp);
});

test('Release 1: a lock change waits while proposals with content wait; the page merges them first (3.3)', async t => {
  const api = await apiFor(t, { env: {} }), tab = p1(api), { lock, key } = await lockFor('correct horse battery');
  await ok(p0(api).batch({ put: [chat('chat-old-page')] }));
  const r = await tab.settings({ base: 0, data: { theme: 'dark', lock, vault: await P0.seal({ keys: {} }, key), keys: {} }, lock: 'on', force: true });
  assert.equal(r.status, 409); assert.deepEqual(r.json, { error: 'proposals', n: 1 });
});

test('Release 1: turning the lock on removes the plain trash entries, which GET /api/me counts first; an entry sealed under a lock stays, and so do the tombstones (3.3, 6.4, S-B7)', async t => {
  const before = await lockFor('a passphrase from before'), dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  folder.release1(dir, { deleted: { 'chat-plain': 1764000000200, 'chat-sealed': 1764000000210 }, trash: [
    { id: 'chat-plain', rev: 1764000000100, data: chat('chat-plain') },
    { id: 'chat-sealed', rev: 1764000000110, rec: { rev: 1764000000110, k: before.fp, data: { id: 'chat-sealed', updatedAt: 1, enc: await P0.seal(chat('chat-sealed'), before.key) } } }] });
  const api = await apiFor(t, { dir }), tab = p1(api), { lock, key, fp } = await lockFor(PASS);
  const r = await p1put(tab, chat('chat-1'));
  await ok(tab.batch({ del: ['chat-1'], base: { 'chat-1': r } }));      // one more, deleted readable on this server
  assert.deepEqual((await ok(call(api, 'GET', '/api/me'))).trash, { plain: 2 }, 'what the page warns about before it turns the lock on');
  const on = await ok(tab.settings({ base: 0, data: { theme: 'dark', lock, vault: await P0.seal({ keys: {} }, key), keys: {} }, lock: 'on' }));
  assert.ok(on.rev > r);
  assert.deepEqual(disk(api).trash, ['chat-sealed@1764000000110.json'], 'the readable ones are gone, the sealed one stays');
  assert.deepEqual(await ok(call(api, 'GET', '/api/me')), { email: EMAIL, sync: 1, maxChat: 32 * MB, maxBody: 40 * MB, lock: fp, trash: { plain: 0 } });
  assert.deepEqual(Object.keys(disk(api).index.deleted).sort(), ['chat-1', 'chat-plain', 'chat-sealed'], 'a deleted chat stays deleted');
  assert.equal(disk(api).index.p0, 'closed');
});

test('Release 1: a lock set with a secret readable in the settings gets 409 lock and changes nothing: no lock, the plain trash stays, old pages are still served (3.3)', async t => {
  const api = await apiFor(t), tab = p1(api), { lock, key } = await lockFor(PASS);
  const r = await p1put(tab, chat('chat-1'));
  await ok(tab.batch({ del: ['chat-1'], base: { 'chat-1': r } }));
  const s0 = (await ok(tab.settings({ base: 0, data: { theme: 'dark', keys: { openai: 'sk-pretend' } } }))).rev, before = records(api);
  const vault = await P0.seal({ keys: {} }, key);
  for (const secret of [{ keys: { openai: 'sk-pretend' } }, { localKey: 'sk-local' }, { connectors: [{ url: 'https://mcp.example' }] }, { memory: { on: true, items: [{ text: 'Lives in Ghent' }] } }]) {
    const x = await tab.settings({ base: s0, data: { theme: 'dark', lock, vault, ...secret }, lock: 'on' });
    assert.equal(x.status, 409, JSON.stringify(secret)); assert.deepEqual(x.json, { error: 'lock', lock: '' });
  }
  assert.deepEqual(records(api), before); assert.equal(disk(api).trash.length, 1); assert.notEqual(disk(api).index.p0, 'closed');
  assert.equal((await ok(call(api, 'GET', '/api/me'))).lock, '');
  assert.equal((await p0(api).pull(0)).status, 200, 'an old page is still served');
});

test('Release 1: under a lock the projects of the page of Release 1 come sealed under it: plain, sealed under another lock or showing more get 409 lock; sealed under it they are kept with its k (3.2 applyDoc)', async t => {
  const locked = await lockFor(PASS), { dir } = await lockedFolder(locked, []), api = await apiFor(t, { dir }), tab = p1(api), other = await lockFor('another passphrase');
  const enc = await P0.seal([{ id: 'proj-1', name: 'Garden' }], locked.key);
  for (const [what, data] of [['plain', [{ id: 'proj-1', name: 'Garden' }]], ['another lock', { enc: await P0.seal([], other.key), k: other.fp }], ['more than enc and k', { enc, k: locked.fp, name: 'Garden' }]]) {
    const r = await tab.projects({ base: 0, data });
    assert.equal(r.status, 409, what); assert.deepEqual(r.json, { error: 'lock', lock: locked.fp }, what);
  }
  assert.equal(disk(api).projects, null);
  const p = await ok(tab.projects({ base: 0, data: { enc, k: locked.fp } }));
  assert.equal(disk(api).projects.k, locked.fp);
  await ok(tab.projects({ base: p.rev, data: { enc: await P0.seal([], locked.key) } }));      // sealed by a page that names no k: under the account's lock
  assert.equal(disk(api).projects.k, locked.fp);
});

test('Release 1: proposals are merged by the page and removed only when a later batch names them done (3.5, 5.12)', async t => {
  const api = await apiFor(t), tab = p1(api), base = chat('chat-1', ['q', 'a']);
  const r = await p1put(tab, base);
  await p1put(tab, chat('chat-2'));
  await ok(p0(api).batch({ put: [chat('chat-1', ['q', 'a', 'from an old page'])], del: ['chat-2'] }));
  const { items } = (await ok(tab.pull(0, '&legacy=1'))).legacy;
  assert.equal(items.length, 2);
  const merged = chat('chat-1', ['q', 'a', 'from an old page']), pid = items.find(p => p.kind === 'chat').pid;
  const m = await ok(tab.batch({ put: [merged], base: { 'chat-1': r } }));
  assert.ok(m.revs['chat-1']);
  assert.equal(disk(api).legacy.length, 2, 'the batch that carries the merge removes nothing');
  await ok(tab.batch({ done: [pid] }));
  assert.deepEqual(disk(api).legacy.map(p => p.kind), ['del'], 'only the proposal named done is gone');
  assert.equal((await ok(tab.pull(0))).legacy, 1);
});

test('Release 1: with SYNC_OLD=closed every unlabelled request gets 401 (3.7)', async t => {
  const api = await apiFor(t, { env: { SYNC_OLD: 'closed' } });
  assert.deepEqual((await Promise.all([p0(api).pull(0), p0(api).batch({ put: [chat('chat-1')] }), p0(api).settings({ theme: 'light' }), p0(api).projects([])])).map(r => r.status), [401, 401, 401, 401], 'the pull, the batch, the settings and the projects (all four awaited, so none ends after the test)');
  assert.equal((await p1(api).pull(0)).status, 200, 'a labelled request is still served: Release 1 has no version 2 page to reload into (the main session\'s decision 1; 3.7 says 409 sync2)');
});

pages('Release 1: an account whose index closed its old pages (p0: closed) answers every unlabelled request 401: today\'s page says the session ended and keeps its work, and nothing of it is kept; a labelled request is served (3.5, 7.3)', async (t, M) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-')), c = chat('chat-1');
  folder.release1(dir, { chats: [{ rev: 1764000000100, data: c }], index: { p0: 'closed' } });
  const api = await apiFor(t, { dir }), before = records(api);
  const answers = await Promise.all([p0(api).pull(0), p0(api).batch({ put: [chat('chat-2')], del: ['chat-1'] }), p0(api).settings({ theme: 'light' }), p0(api).projects([])]);
  assert.deepEqual(answers.map(r => [r.status, r.json]), Array(4).fill([401, { error: 'old-page' }]));
  const B = device(M, api, { store: storeOf(M, [c], 1764000000100) });
  await B.init();
  assert.equal(B.state, 'expired');
  B.say('chat-1', 'written in an old tab'); await B.flush();
  assert.equal(B.state, 'expired'); assert.equal(B.due, null);
  assert.equal(texts(B.chat('chat-1')), 'Hello / Hi there / written in an old tab', 'its work stays in the page');
  assert.deepEqual(records(api), before); assert.deepEqual(disk(api).legacy, []);
  assert.deepEqual((await ok(p1(api).pull(0))).chats.map(x => x.data.id), ['chat-1'], 'a labelled request is served');
});

test('Release 1: with SYNC_OLD=closed the account\'s next change closes its old pages for good: after a restart with SYNC_OLD=auto they still get 401 (3.5 idx.p0, 3.7)', async t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  let api = await apiFor(t, { dir, env: { SYNC_OLD: 'closed' } });
  assert.equal((await p0(api).pull(0)).status, 401);
  assert.equal(disk(api).index.p0, undefined, 'a refused request writes nothing');
  await p1put(p1(api), chat('chat-1'));
  assert.equal(disk(api).index.p0, 'closed');
  await api.stop();
  api = await apiFor(t, { dir });
  assert.equal((await p0(api).pull(0)).status, 401);
  assert.equal((await p1(api).pull(0)).status, 200);
});

test('Release 1: every unlabelled request is noted (oldSeen), in memory: the note reaches index.json with the next index write, and no unlabelled request writes the index itself (3.5)', async t => {
  const clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-'))), at = clock.set('2030-01-01T00:00:00Z');
  const dir = fs.mkdtempSync(path.join(tmp, 'data-')), api = await apiFor(t, { dir, clock }), tab = p1(api);
  await p1put(tab, chat('chat-1'));
  const index = disk(api).index;
  assert.equal(index.oldSeen, undefined);
  clock.set(at + 60000); await ok(p0(api).pull(0));
  clock.set(at + 120000); await ok(p0(api).batch({ put: [chat('chat-2')] })); await ok(p0(api).settings({ theme: 'light' }));
  assert.deepEqual(disk(api).index, index, 'the index is not written for an old page');
  clock.set(at + 180000); await p1put(tab, chat('chat-3'));
  assert.equal(disk(api).index.oldSeen, at + 120000, 'the last unlabelled request');
  await api.restart();
  clock.set(at + 240000); await p1put(tab, chat('chat-4'));
  assert.equal(disk(api).index.oldSeen, at + 120000, 'kept over a restart');
});

/* ======================================================================================================== */
/* Release 1: two uploads at once, and the same millisecond (index-race, server-index-lost-update)          */
/* ======================================================================================================== */

test('the README says to run one API process per data folder, where the API and its local run are described: a change (and the /batch of today) counts on no other process writing the folder between its read and its write (3.1, 11.2)', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', '..', 'README.md'), 'utf8');
  const section = title => { const at = readme.indexOf('\n## ' + title); assert.ok(at >= 0, 'a section ' + title); const end = readme.indexOf('\n## ', at + 4); return readme.slice(at, end < 0 ? undefined : end); };
  for (const title of ['API (`api/server.js`)', 'Local testing']) {
    const text = section(title).replace(/\s+/g, ' ');
    assert.match(text, /one API process per data folder/i, title);
    assert.match(text, /never start a second `?node api\/server\.js`? or container on the same `?DATA_DIR`?/i, title);
  }
});

test('Release 1: two labelled batches that overlap, one with a slow body, both arrive, and the delete of the other stays (index-race)', async t => {
  const api = await apiFor(t), laptop = p1(api, 'tab-laptop'), phone = p1(api, 'tab-phone');
  const r = await p1put(phone, chat('chat-old'));
  const slow = slowUpload(api, '/api/batch', { pv: 1, tab: 'tab-laptop', put: [chat('chat-of-the-laptop')], base: { 'chat-of-the-laptop': 0 } });
  try {
    await within(slow.continued, 'the API to ask for the body');
    await ok(phone.batch({ put: [chat('chat-of-the-phone')], del: ['chat-old'], base: { 'chat-of-the-phone': 0, 'chat-old': r } }));
    assert.equal((await within(slow.release(), 'the answer to the slow upload')).status, 200);
  } finally { slow.abort(); }
  const s = await ok(p1(api, 'tab-third').pull(0));
  assert.deepEqual(s.chats.map(c => c.id).sort(), ['chat-of-the-laptop', 'chat-of-the-phone']);
  assert.deepEqual(s.deleted.map(d => d[0]), ['chat-old']);
});

test('Release 1: two unlabelled batches that overlap both become proposals, and neither is lost (index-race)', async t => {
  const api = await apiFor(t);
  await p1put(p1(api), chat('chat-old'));
  const slow = slowUpload(api, '/api/batch', { put: [chat('chat-of-the-laptop')] });
  try {
    await within(slow.continued, 'the API to ask for the body');
    await ok(p0(api).batch({ put: [chat('chat-of-the-phone')], del: ['chat-old'] }));
    assert.equal((await within(slow.release(), 'the answer to the slow upload')).status, 200);
  } finally { slow.abort(); }
  assert.deepEqual(disk(api).legacy.map(p => [p.kind, p.id]).sort(), [['chat', 'chat-of-the-laptop'], ['chat', 'chat-of-the-phone'], ['del', 'chat-old']]);
  assert.deepEqual(Object.keys(disk(api).index.chats), ['chat-old']);
});

test('Release 1: a change in the same millisecond as a labelled sync is in the next sync (index-race)', async t => {
  const clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-'))); clock.set('2030-01-01T00:00:00Z');      // the clock stands still
  const api = await apiFor(t, { clock }), reader = p1(api, 'tab-reader'), writer = p1(api, 'tab-writer');
  const first = await ok(reader.pull(0));
  await p1put(writer, chat('chat-same-ms'));                                         // another device writes before the clock ticks
  const second = await ok(reader.pull(first.now));
  assert.deepEqual(second.chats.map(c => c.id), ['chat-same-ms']);
  await p1put(writer, chat('chat-same-ms-2'));
  assert.deepEqual((await ok(reader.pull(second.now))).chats.map(c => c.id), ['chat-same-ms-2']);
});

test('revisions rise, also when the clock goes back, and never fall below a cursor today\'s pages hold (today, and per account in Release 1: 3.2 nextRev)', async t => {
  const clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-'))); clock.set('2030-01-01T00:00:00Z');
  const api = await apiFor(t, { clock }), tab = p1(api);
  const a = await p1put(tab, chat('chat-1'));
  assert.ok(a >= Date.parse('2030-01-01T00:00:00Z'), 'at least the clock: a cursor of today\'s page is a clock reading');
  clock.set('2029-12-31T00:00:00Z');                                                    // the clock of the server went back a day
  const b = await p1put(tab, chat('chat-2')), c = await p1put(tab, chat('chat-1', ['changed']), a);
  assert.ok(a < b && b < c);
});

/* ======================================================================================================== */
/* Release 1: scheduled tasks through change (3.6)                                                         */
/* ======================================================================================================== */

// An API with pretend models and a task whose chat is chat-task. Gives the api and run(): Run now, waiting until the
// answer is in the chat's file.
async function withTask(t) {
  const model = await mock.start(); t.after(() => model.close());
  const api = await apiFor(t, { env: { BASE_ANTHROPIC: model.url + 'anthropic/v1', SITE_ANTHROPIC_KEY: 'pretend-site-key-for-tests' } });
  const task = { id: 'task-0001', title: 'Morning news', prompt: 'say: the answer of the task', time: '07:30', repeat: 'daily', days: [], tz: 'UTC', provider: 'anthropic', model: 'claude-sonnet-5', web: false, enabled: true, chatId: 'chat-task' };
  await ok(call(api, 'PUT', '/api/tasks', { tasks: [task] }));
  const answered = () => { const f = disk(api).chats['chat-task']; return f && JSON.stringify(f.data).includes('the answer of the task') && f; };
  const run = async () => { await ok(call(api, 'POST', '/api/tasks/task-0001/run', {})); return until(() => { const f = answered(); return f && !/running/.test(JSON.stringify(f)) && f; }, 'the task to write its answer'); };
  return { api, model, run, answered };
}

test('Release 1: a task that writes while a labelled upload of its chat is on its way: the upload gets a conflict (stale-upload-overwrites, task-result-lost-while-chat-answers)', async t => {
  const { api, run } = await withTask(t), tab = p1(api);
  const r = await p1put(tab, chat('chat-task', ['q', 'a']));
  const slow = slowUpload(api, '/api/batch', { pv: 1, tab: 'tab-1', put: [chat('chat-task', ['q', 'a', 'a follow-up from the phone'])], base: { 'chat-task': r } });
  let answer;
  try {
    await within(slow.continued, 'the API to ask for the body');
    await run();
    answer = await within(slow.release(), 'the answer to the upload');
  } finally { slow.abort(); }
  assert.equal(answer.status, 200);
  const head = disk(api).chats['chat-task'];
  assert.deepEqual(answer.json.conflicts, [{ id: 'chat-task', rev: head.rev, gone: false }]);
  assert.ok(JSON.stringify(head.data).includes('the answer of the task'));
  assert.equal(head.by, 'task:task-0001'); assert.deepEqual(head.hist[0], [r, '']);
});

test('Release 1: an old page\'s upload after a task\'s run is a proposal; the record keeps the task\'s answer (3.6)', async t => {
  const { api, run } = await withTask(t), tab = p1(api);
  await p1put(tab, chat('chat-task', ['q', 'a']));
  await run();
  await ok(p0(api).batch({ put: [chat('chat-task', ['q', 'a', 'a follow-up from the phone'])] }));
  assert.ok(JSON.stringify(disk(api).chats['chat-task'].data).includes('the answer of the task'));
  assert.deepEqual(disk(api).legacy.map(p => p.id), ['chat-task']);
});

/* ======================================================================================================== */
/* Release 1: limits (big-chat-upload-oom, first-sync-oom)                                                  */
/* ======================================================================================================== */
// The bounds below are the most the API may grow while it handles the request. Measured on this machine before
// step 1 (Linux, Node 22): a 60 MB upload grew the API by 361 MB and was taken in; a first sync of 60 MB grew it by
// 240 MB and came as one answer. With the pull in pages (24 December 2026, Node 22.23): the first sync of the 80 MB
// account below grows the API by 49 MB in 10 pages (one chat of 8 MB a page), 80 MB in 400 chats of 200 KB by 72 MB
// in 5 pages of 16 MB; the code before grew by 346 MB for the 80 MB below. With MAX_BODY_MB 40 (24 December 2026): a
// body of 41 MB is refused with 413 and grows the API by 43 MB, one of 60 MB by 62 MB, of 100 or 200 MB by 67 MB (the
// body is read to its end and not kept); under the limit of before (100 MB) the 41 MB one was taken in and grew it by
// 248 MB.
const BOUND_REFUSED = 96 * MB, BOUND_FIRST_SYNC = 128 * MB;
const MEASURE = process.platform === 'linux' ? false : 'the memory of a process is read from /proc';

test('Release 1: a body over 40 MB gets 413, and the API holds no more of it than the limit while it comes in (big-chat-upload-oom)', { skip: MEASURE }, async t => {
  const api = await apiFor(t);
  assert.ok(canMeasure(api.pid));
  const body = JSON.stringify({ pv: 1, tab: 'tab-1', put: [chat('chat-big', ['x'.repeat(41 * MB)])], base: {} });
  const m = await peakDuring(api, () => call(api, 'POST', '/api/batch', body));
  assert.equal(m.result.status, 413, m.result.text);
  assert.ok(m.grew < BOUND_REFUSED, `the API grew by ${Math.round(m.grew / MB)} MB`);
  assert.deepEqual(disk(api).chats, {});
  assert.equal((await call(api, 'GET', '/api/me')).status, 200, 'and it is still there');
});

// A chat near MAX_CHAT_MB saved from the page of Release 1, changed, saved equal, deleted and restored. The API never
// gives memory back to the system, so what counts in a container is the most it held over the whole of it: that stays
// under BOUND_BIG_CHAT above what it held before. Before (24 December 2026, Node 22.23), the put path read the stored
// record whole, made the data's text twice and the record's text and bytes again, and a restore parsed its whole
// trash entry: the most it held over these five requests grew by 330 to 390 MB (the API died in a 384 MB container in
// 5 of 6 runs of three puts); now the stored head is read from the first 64 KB of its file, the data is turned into
// text once and written in parts as it is, a body of known length is gathered in one buffer, and a restore reads the
// head of its trash entry only: 230 to 280 MB (in a 384 MB container at most 320 MB, every run). That still left to the
// collector of garbage when what one step left went, and under the load of the whole api run it went over the bound
// once in four runs (274 to 306 MB three runs at a time); now what each step's body left is collected as soon as it
// was handled (http.js createBodyReader: collect): 233 to 244 MB in twelve runs, three at a time.
const BOUND_BIG_CHAT = 300 * MB;
test('Release 1: a chat of 31.9 MB put new, changed, put equal, deleted and restored: the most the API holds over all of it grows by less than 300 MB (limits)', { skip: MEASURE }, async t => {
  const api = await apiFor(t), tab = p1(api), steps = [];
  assert.ok(canMeasure(api.pid));
  const big = (text, n) => chat('chat-big', [text + 'x'.repeat(31.9 * MB - 300 - n)]);
  const step = async (what, body) => { const r = await call(api, 'POST', '/api/batch', { pv: 1, tab: tab.tab, ...body }); assert.equal(r.status, 200, r.text); steps.push(what); return r.json; };
  const m = await peakDuring(api, async () => {
    const r1 = (await step('new', { put: [big('one', 0)], base: {} })).revs['chat-big'];
    const r2 = (await step('changed', { put: [big('two', 1)], base: { 'chat-big': r1 } })).revs['chat-big'];
    assert.equal((await step('equal', { put: [big('two', 1)], base: { 'chat-big': r2 } })).revs['chat-big'], r2, 'nothing new: nothing written');
    const d = (await step('deleted', { del: ['chat-big'], base: { 'chat-big': r2 } })).revs['chat-big'];
    const r3 = (await step('restored', { put: [big('two', 1)], base: { 'chat-big': d } })).revs['chat-big'];
    assert.ok(r3 > d); assert.deepEqual(disk(api).chats['chat-big'].hist[0], [d, '']);
  });
  t.diagnostic(`the most the API held grew by ${Math.round(m.grew / MB)} MB over ${steps.join(', ')}`);
  assert.ok(m.grew < BOUND_BIG_CHAT, `the API grew by ${Math.round(m.grew / MB)} MB`);
});

// Bodies near MAX_BODY_MB at once: the bodies of all requests share one budget (http.js createBodyReader, MAX_BODY_MB),
// so a second one waits while the first is read and handled, and the API holds what one of them takes, not two. Measured
// 24 December 2026 (Node 22.23), batches of 39.9 MB (two chats of 19.9 MB each), on a fresh API: one alone grows it by
// 190 to 225 MB (290 before the cuts of the put path); two at once grew it by 380 to 415 MB before (the API died in a
// 384 MB container in 2 of 12 runs, three at once in every run), then by 295 to 310 MB: one at a time, and what the
// first left for the collector of garbage; now that is collected before the second is read: 255 to 270 MB.
const BOUND_TWO_BODIES = 345 * MB;
test('Release 1: two labelled batches of 39.9 MB at once: the second waits while the first is read and handled, so the API grows by less than 345 MB; both are taken (limits)', { skip: MEASURE }, async t => {
  const api = await apiFor(t);
  assert.ok(canMeasure(api.pid));
  const batch = tab => JSON.stringify({ pv: 1, tab, put: [0, 1].map(i => chat(`chat-${tab}-${i}`, ['x'.repeat(19.9 * MB)])), base: {} });
  const two = await peakDuring(api, () => Promise.all([call(api, 'POST', '/api/batch', batch('tab-b')), call(api, 'POST', '/api/batch', batch('tab-c'))]));
  for (const r of two.result) assert.equal(r.status, 200, r.text);
  t.diagnostic(`two at once grew the API by ${Math.round(two.grew / MB)} MB`);
  assert.deepEqual(Object.keys(disk(api).index.chats).sort(), ['chat-tab-b-0', 'chat-tab-b-1', 'chat-tab-c-0', 'chat-tab-c-1']);
  assert.ok(two.grew < BOUND_TWO_BODIES, `two at once grew the API by ${Math.round(two.grew / MB)} MB`);
});

// Three bodies near MAX_BODY_MB at once: one at a time (the budget above), and what each left is collected as soon as it
// was handled (createBodyReader's collect, which server.js gives it), so the API holds about what one of them takes.
// V8 sizes its heap by the memory of the machine, not by what a container allows (Node 22.23 in a 384 MB container: a
// heap of 8 GB), so without that it still held the garbage of the first two when the third came. Measured 24 December
// 2026 (Node 22.23), on a fresh API: before, three at once grew it by 465 to 479 MB (the API died in a 384 MB container
// in every run); now by 264 to 293 MB in twelve runs, three at a time (in a 384 MB container 3 and 6 at once are taken).
const BOUND_THREE_BODIES = 345 * MB;
test('Release 1: three labelled batches of 39.9 MB at once: one at a time, and what each left is collected before the next is read, so the API grows by less than 345 MB, as two did before; all are taken (limits)', { skip: MEASURE }, async t => {
  const api = await apiFor(t);
  assert.ok(canMeasure(api.pid));
  const batch = tab => JSON.stringify({ pv: 1, tab, put: [0, 1].map(i => chat(`chat-${tab}-${i}`, ['x'.repeat(19.9 * MB)])), base: {} });
  const three = await peakDuring(api, () => Promise.all(['tab-b', 'tab-c', 'tab-d'].map(tab => call(api, 'POST', '/api/batch', batch(tab)))));
  for (const r of three.result) assert.equal(r.status, 200, r.text);
  t.diagnostic(`three at once grew the API by ${Math.round(three.grew / MB)} MB`);
  assert.equal(Object.keys(disk(api).index.chats).length, 6);
  assert.ok(three.grew < BOUND_THREE_BODIES, `three at once grew the API by ${Math.round(three.grew / MB)} MB`);
});

// The proposals that wait, as the first labelled pull of an account after a start reads them: each from its first
// 16 KB (files.readProposalHead), never whole. Measured 24 December 2026 (Node 22.23), 8 proposals of 16 MB: before,
// that pull read every one whole and grew the API by 130 MB (eight times a page); now by less than 1 MB.
const BOUND_PROPOSALS = 64 * MB;
test('Release 1: the first labelled pull after a start, with 128 MB of proposals of an old page waiting, weighs them from their first bytes: the API grows by less than 64 MB (limits)', { skip: MEASURE }, async t => {
  const api = await apiFor(t);
  for (let i = 0; i < 8; i++) await ok(p0(api).batch({ put: [chat('chat-old-' + i, ['x'.repeat(16 * MB)])] }));
  assert.equal(disk(api).legacy.length, 8);
  await api.restart();
  assert.ok(canMeasure(api.pid));
  const m = await peakDuring(api, () => p1(api).pull(0));
  assert.equal(m.result.status, 200); assert.equal(m.result.json.legacy, 8, 'every proposal is counted');
  t.diagnostic(`the first pull grew the API by ${Math.round(m.grew / MB)} MB`);
  assert.ok(m.grew < BOUND_PROPOSALS, `the API grew by ${Math.round(m.grew / MB)} MB`);
});

test('Release 1: a chat over 32 MB is refused: a labelled batch says too-big and takes the rest; an unlabelled one skips it and logs it', async t => {
  const api = await apiFor(t), big = chat('chat-big', ['x'.repeat(33 * MB)]);
  const r = await ok(p1(api).batch({ put: [big, chat('chat-small')], base: {} }));
  assert.deepEqual(r.refused, [{ id: 'chat-big', why: 'too-big' }]); assert.deepEqual(Object.keys(r.revs), ['chat-small']);
  await ok(p0(api).batch({ put: [big] }));
  assert.deepEqual(disk(api).legacy, []);
  assert.match(api.log.join(''), /chat-big/);
});

pages('Release 1: the proposals of old pages stop at PROPOSALS_MAX_MB: an upload that would pass it gets 507, and today\'s page says Offline, tries again in 20 seconds and keeps its work; what fits is kept, and what waits already is done (3.5)', async (t, M) => {
  const api = await apiFor(t, { env: { PROPOSALS_MAX_MB: '1' } }), big = id => chat(id, ['x'.repeat(600 * 1024)]);
  const A = device(M, api);
  await A.init(); A.addChat(big('chat-1')); await A.flush();
  assert.equal(A.state, 'ok');
  A.addChat(big('chat-2')); await A.flush();
  assert.equal(A.state, 'offline'); assert.equal(A.due.ms, 20000);
  assert.deepEqual(A.chats.map(c => c.id).sort(), ['chat-1', 'chat-2'], 'it keeps its work');
  assert.deepEqual(disk(api).legacy.filter(p => p.kind === 'chat').map(p => p.id), ['chat-1']);
  assert.deepEqual(disk(api).chats, {}, 'no record');
  const again = await p0(api).batch({ put: [big('chat-2')] });
  assert.equal(again.status, 507); assert.deepEqual(again.json, { error: 'full' });
  assert.equal((await p0(api).batch({ put: [big('chat-1')] })).status, 200, 'a proposal that waits is done');
});

test('Release 1: an old page\'s chat over MAX_CHAT_MB is skipped and logged, and the rest of its batch becomes proposals answered as done (3.3)', async t => {
  const api = await apiFor(t, { env: { MAX_CHAT_MB: '1' } }), big = chat('chat-big', ['x'.repeat(1100 * 1024)]);
  assert.deepEqual(await ok(p0(api).batch({ put: [big, chat('chat-small')], del: ['chat-gone'] })), { revs: {}, now: disk(api).index.rev });
  assert.deepEqual(disk(api).legacy.map(p => [p.kind, p.id]), [['chat', 'chat-small'], ['del', 'chat-gone']]);
  assert.match(api.log.join(''), /: chat chat-big of an old page skipped: 1\.1 MB, over the largest a chat may be \(1\.0 MB\)/);
  assert.deepEqual(disk(api).chats, {});
});

test('Release 1: the first labelled sync of an 80 MB account comes in pages, and the API holds no more than a few pages at a time (first-sync-oom)', { skip: MEASURE }, async t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-')), ids = [];
  const chats = Array.from({ length: 10 }, (_, i) => { const id = 'chat-big-' + i; ids.push(id); return { rev: 1764000000000 + i, data: chat(id, ['x'.repeat(8 * MB)]) }; });
  folder.today(dir, { chats });                      // written by the version before: the API has never held it
  const api = await apiFor(t, { dir }), tab = p1(api);
  assert.ok(canMeasure(api.pid));
  const got = [], m = await peakDuring(api, async () => {
    let since = 0;
    for (let i = 0; i < 20; i++) { const r = await ok(tab.pull(since)); got.push(...r.chats.map(c => c.id)); since = r.now; if (!r.more) break; }
  });
  assert.deepEqual(got.sort(), ids.sort());
  assert.ok(m.grew < BOUND_FIRST_SYNC, `the API grew by ${Math.round(m.grew / MB)} MB`);
});

/* ======================================================================================================== */
/* Release 1: what is on disk (3.1, 3.2)                                                                    */
/* ======================================================================================================== */

test('Release 1: a record is a head with data last: rev, by, wid, k, hist, shas, at, data (3.1 headOf)', async t => {
  const api = await apiFor(t), tab = p1(api);
  const r1 = await p1put(tab, chat('chat-1', ['one'])), r2 = await p1put(tab, chat('chat-1', ['two']), r1), r3 = await p1put(tab, chat('chat-1', ['three']), r2);
  const text = fs.readFileSync(path.join(api.user, 'chats', 'chat-1.json'), 'utf8'), h = JSON.parse(text);
  assert.deepEqual(Object.keys(h), ['rev', 'by', 'wid', 'k', 'hist', 'shas', 'at', 'data']);
  assert.ok(text.endsWith(JSON.stringify(chat('chat-1', ['three'])) + '}'), 'data is the last key, so it can be copied out of the text');
  assert.equal(h.rev, r3); assert.equal(h.by, 'p1:tab-1'); assert.equal(h.wid, ''); assert.equal(h.k, '');
  assert.deepEqual(h.hist, [[r2, ''], [r1, '']]);
  assert.deepEqual(h.shas, [sha(chat('chat-1', ['three'])), sha(chat('chat-1', ['two'])), sha(chat('chat-1', ['one']))]);
  for (const d of [api.user, path.join(api.user, 'chats')]) assert.deepEqual(fs.readdirSync(d).filter(f => /\.tmp$|\.new$/.test(f)), [], 'no half-written file is left in ' + d);
});

test('Release 1: a delete moves the record to the trash, and the tombstone is kept for good (3.1)', async t => {
  const api = await apiFor(t), tab = p1(api);
  const r = await p1put(tab, chat('chat-1'));
  const d = (await ok(tab.batch({ del: ['chat-1'], base: { 'chat-1': r } }))).revs['chat-1'];
  const t1 = JSON.parse(fs.readFileSync(path.join(api.user, 'trash', `chat-1@${r}.json`), 'utf8'));
  assert.deepEqual(Object.keys(t1), ['at', 'by', 'k', 'rec']); assert.equal(t1.k, ''); assert.equal(t1.by, 'p1:tab-1'); assert.equal(t1.rec.rev, r); assert.deepEqual(t1.rec.data, chat('chat-1'));
  for (let i = 0; i < 3; i++) await p1put(tab, chat('chat-x' + i));
  await api.restart();
  assert.deepEqual((await ok(tab.pull(0))).deleted, [['chat-1', d]]);
});

test('Release 1: an index the disk cannot read for one moment fails the request (500) and changes nothing; once it reads again the upload is taken, every tombstone is still there, and a pull from the cursor before brings it (data-loss)', async t => {
  const api = await apiFor(t), tab = p1(api), idxFile = path.join(api.user, 'index.json');
  await p1put(tab, chat('chat-one')); await p1put(tab, chat('chat-two'));
  const three = await p1put(tab, chat('chat-three'));
  const d = (await ok(tab.batch({ del: ['chat-three'], base: { 'chat-three': three } }))).revs['chat-three'];
  const cursor = (await ok(p1(api, 'tab-2').pull(0))).now, before = fs.readFileSync(idxFile, 'utf8');
  fs.renameSync(idxFile, idxFile + '.keep'); fs.mkdirSync(idxFile);      // the disk refuses the read (EISDIR stands in for EMFILE or EIO)
  const refused = await tab.batch({ put: [chat('chat-four')], base: {} });
  assert.equal(refused.status, 500, refused.text);
  assert.equal((await p1(api, 'tab-2').pull(cursor)).status, 500, 'a pull is no empty account either');
  fs.rmdirSync(idxFile); fs.renameSync(idxFile + '.keep', idxFile);
  assert.equal(fs.readFileSync(idxFile, 'utf8'), before, 'nothing was written');
  assert.equal(fs.existsSync(path.join(api.user, 'chats', 'chat-four.json')), false);
  const four = await p1put(tab, chat('chat-four'));
  assert.ok(four > cursor, 'above every cursor handed out');
  const later = await ok(p1(api, 'tab-2').pull(cursor));
  assert.deepEqual(later.chats.map(c => c.id), ['chat-four']);
  assert.deepEqual((await ok(p1(api, 'tab-3').pull(0, '&list=1'))).list.deleted, [['chat-three', d]], 'the tombstone stays');
});

test('Release 1: a damaged index.json is put aside at the first request after a start, and the index is built again: the chats from their files, the deletes from the trash (a device that holds a deleted chat gets a conflict on its tombstone)', async t => {
  const api = await apiFor(t), tab = p1(api), idxFile = path.join(api.user, 'index.json');
  const one = await p1put(tab, chat('chat-one'));
  const gone = await p1put(tab, chat('chat-gone'));
  await ok(tab.batch({ del: ['chat-gone'], base: { 'chat-gone': gone } }));
  await api.stop();
  fs.writeFileSync(idxFile, fs.readFileSync(idxFile, 'utf8').slice(0, 20));      // cut off: a disk that broke it
  await api.start();
  const list = (await ok(p1(api, 'tab-2').pull(0, '&list=1'))).list;
  assert.deepEqual(list.chats.map(([id]) => id), ['chat-one']);
  assert.deepEqual(list.deleted.map(([id]) => id), ['chat-gone']);
  assert.equal(fs.readdirSync(api.user).filter(n => n.startsWith('index.json.broken-')).length, 1, 'the damaged index is kept aside');
  assert.match(api.log.join(''), /its index could not be read/);
  const back = await ok(tab.batch({ put: [chat('chat-gone', ['from a device that never heard of the delete'])], base: { 'chat-gone': gone } }));
  assert.deepEqual(back.conflicts.map(c => [c.id, c.gone]), [['chat-gone', true]], 'not brought back');
  assert.ok(list.chats[0][1] > one, 'listed again above every cursor');
});

test('Release 1: chats named __proto__, constructor or toString stay listed through every restart: the repair at the first request keeps them, and a pull brings them (data-loss)', async t => {
  const api = await apiFor(t), tab = p1(api), ids = ['__proto__', 'constructor', 'toString', 'chat-plain'];
  for (const id of ids) await p1put(tab, chat(id));
  for (let i = 0; i < 2; i++) {
    await api.restart();
    const list = (await ok(p1(api, 'tab-2').pull(0, '&list=1'))).list;
    assert.deepEqual(list.chats.map(([id]) => id).sort(), [...ids].sort(), 'after restart ' + (i + 1));
    assert.deepEqual((await ok(p1(api, 'tab-3').pull(0))).chats.map(c => c.id).sort(), [...ids].sort());
  }
  assert.doesNotMatch(api.log.join(''), /lost __proto__/);
});

test('a chat file the index lacked (POST /batch\'s race) is listed at the first request after a start above every cursor today\'s pages hold: a device that synced before gets it, and the next start lists nothing again (relist)', async t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  folder.today(dir, { chats: [{ rev: 1764000000100, data: chat('chat-listed') }], files: { 'chats/chat-unlisted.json': JSON.stringify({ rev: 1764000000120, data: chat('chat-unlisted') }) } });
  const cursor = 1764000000200;      // a device synced after both files were written: its cursor is the clock then
  const clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-'))), start = clock.set('2030-01-01T00:00:00Z');
  const api = await apiFor(t, { dir, clock });
  assert.deepEqual((await ok(stand(api).pull(cursor))).chats.map(c => c.data.id), ['chat-unlisted'], 'the device that synced before gets it');
  assert.deepEqual((await ok(stand(api).pull(0))).chats.map(c => c.data.id).sort(), ['chat-listed', 'chat-unlisted'], 'a new device gets both');
  const d = disk(api), rev = d.index.chats['chat-unlisted'];
  assert.ok(rev > start, 'above the floor: ' + rev);
  assert.equal(d.chats['chat-unlisted'].rev, rev, 'the record has the revision the index lists'); assert.deepEqual(d.chats['chat-unlisted'].data, chat('chat-unlisted'));
  assert.equal(d.index.chats['chat-listed'], 1764000000100);
  assert.match(api.log.join(''), new RegExp(`listed chat-unlisted at ${rev}, its file at 1764000000120`));
  clock.set(start + 60000);
  const later = await ok(stand(api).pull(0));
  await api.restart();
  assert.deepEqual((await ok(stand(api).pull(later.now))).chats, [], 'nothing is listed again after the next start');
  assert.deepEqual(disk(api).index.chats, d.index.chats);
  assert.equal(api.log.join('').match(/listed chat-unlisted/g).length, 1);
});

test('a labelled delete moves the record whole to trash/<id>@<rev>.json as { at, by, k, rec }, byte for byte, and its tombstone is still in the pull after three more writes and a restart (3.1)', async t => {
  const api = await apiFor(t), c = chat('chat-1', ['q', 'a']);
  const r = (await ok(stand(api).batch({ put: [c] }))).revs['chat-1'], file = path.join(api.user, 'chats', 'chat-1.json'), kept = fs.readFileSync(file, 'utf8');
  const d = (await ok(stand(api).batch({ del: ['chat-1'], base: { 'chat-1': r } }))).revs['chat-1'];
  assert.ok(d > r); assert.equal(fs.existsSync(file), false, 'the file of the chat left chats/');
  const text = fs.readFileSync(path.join(api.user, 'trash', `chat-1@${r}.json`), 'utf8'), entry = JSON.parse(text);
  assert.deepEqual(Object.keys(entry), ['at', 'by', 'k', 'rec']); assert.equal(entry.by, 'p1:tab-today'); assert.ok(entry.at > 0);
  assert.equal(text, `{"at":${entry.at},"by":${JSON.stringify(entry.by)},"k":"","rec":${kept}}`, 'the record whole, byte for byte, its lock beside it (read from the first 16 KB)');
  for (let i = 0; i < 3; i++) await ok(stand(api).batch({ put: [chat('chat-x' + i)] }));
  await api.restart();
  assert.deepEqual((await ok(stand(api).pull(0))).deleted, [['chat-1', d]]); assert.deepEqual(disk(api).index.deleted, { 'chat-1': d });
  assert.deepEqual(disk(api).trash, [`chat-1@${r}.json`]);
});

test('the first request after a start, a labelled pull, repairs what a crash left: never a tombstone for a missing file; its now is the revision of the account, so a write in the same millisecond comes in the next pull (3.2, index-race)', async t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  const user = folder.today(dir, { chats: [{ rev: 100, data: chat('chat-ok') }, { rev: 150, data: chat('chat-moved') }],
    files: { 'chats/chat-unlisted.json': JSON.stringify({ rev: 120, data: chat('chat-unlisted') }), 'trash/chat-trashed@170.json': JSON.stringify({ at: 1, by: 'p0:0123456789ab', rec: { rev: 170, data: chat('chat-trashed') } }) } });
  const idx = JSON.parse(fs.readFileSync(path.join(user, 'index.json'), 'utf8'));
  Object.assign(idx.chats, { 'chat-moved': 130, 'chat-lost': 160, 'chat-trashed': 170 });      // an index write that did not happen, a file that is gone, a delete cut short
  fs.writeFileSync(path.join(user, 'index.json'), JSON.stringify(idx));
  const clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-'))), at = clock.set('2030-01-01T00:00:00Z');      // the clock stands still from here
  const api = await apiFor(t, { dir, clock });
  const s = await ok(stand(api).pull(0)), d = disk(api);
  assert.deepEqual(s.chats.map(c => c.data.id).sort(), ['chat-moved', 'chat-ok', 'chat-unlisted']); assert.deepEqual(s.deleted.map(([id]) => id), ['chat-trashed']);
  assert.ok(d.index.rev >= at, 'the revision floor: at least the clock of the first request');
  assert.equal(d.index.chats['chat-ok'], 100);
  for (const id of ['chat-moved', 'chat-unlisted']) { assert.ok(d.index.chats[id] > at, id); assert.equal(d.chats[id].rev, d.index.chats[id], id); }
  assert.ok(d.index.deleted['chat-trashed'] > at); assert.equal(d.index.chats['chat-lost'], undefined); assert.equal(d.index.deleted['chat-lost'], undefined, 'a missing file is no delete');
  assert.match(api.log.join(''), /lost chat-lost/);
  assert.equal(s.now, d.index.rev, 'the cursor is the revision of the account, not the clock');
  const w = (await ok(stand(api).batch({ put: [chat('chat-same-ms')] }))).revs['chat-same-ms'];
  assert.ok(w > s.now, `${w} > ${s.now}`);
  assert.deepEqual((await ok(p1(api, 'tab-other').pull(s.now))).chats.map(c => c.data.id), ['chat-same-ms'], 'another tab gets it');
  assert.deepEqual((await ok(stand(api).pull(s.now))).chats, [{ id: 'chat-same-ms', rev: w, same: 1 }], 'the tab that wrote it hears it as its own');
});

test('Release 1: the first request of an account after a start repairs what a crash left, and never writes a tombstone for a missing file (3.2 repairPlan)', async t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  const user = folder.today(dir, {
    chats: [{ rev: 100, data: chat('chat-ok') }, { rev: 300, data: chat('chat-after-delete') }, { rev: 150, data: chat('chat-deleted-late') }],
    deleted: { 'chat-after-delete': 200, 'chat-deleted-late': 250 },
    files: { 'chats/chat-unlisted.json': JSON.stringify({ rev: 120, data: chat('chat-unlisted') }), 'chats/chat-moved.json': JSON.stringify({ rev: 140, data: chat('chat-moved') }) },
  });
  const idx = JSON.parse(fs.readFileSync(path.join(user, 'index.json'), 'utf8'));
  Object.assign(idx.chats, { 'chat-moved': 130, 'chat-lost': 160, 'chat-trashed': 170 });      // index writes that did not happen, and a file that is gone
  fs.mkdirSync(path.join(user, 'trash')); fs.writeFileSync(path.join(user, 'trash', 'chat-trashed@170.json'), JSON.stringify({ at: 1, by: 'p1:tab-0', rec: { rev: 170, data: chat('chat-trashed') } }));
  fs.writeFileSync(path.join(user, 'index.json'), JSON.stringify(idx));
  const t0 = Date.now(), api = await apiFor(t, { dir });
  const list = (await ok(p1(api).pull(0, '&list=1'))).list, live = Object.fromEntries(list.chats), gone = Object.fromEntries(list.deleted);
  // a chat the repair lists again takes a revision above the floor, and its record takes it too (relist)
  assert.deepEqual(Object.keys(live).sort(), ['chat-after-delete', 'chat-moved', 'chat-ok', 'chat-unlisted']); assert.equal(live['chat-ok'], 100);
  for (const id of ['chat-after-delete', 'chat-unlisted', 'chat-moved']) { assert.ok(live[id] >= t0, id + ' ' + live[id]); assert.equal(disk(api).chats[id].rev, live[id], id); }
  assert.ok(gone['chat-deleted-late'] === 250 && gone['chat-trashed'] > 170, JSON.stringify(gone));
  assert.equal(gone['chat-lost'], undefined, 'a missing file is no delete'); assert.equal(live['chat-lost'], undefined);
  assert.ok(disk(api).trash.some(f => f.startsWith('chat-deleted-late@')), 'a file older than its tombstone goes to the trash');
  assert.match(api.log.join(''), /lost chat-lost/);
  assert.ok(disk(api).index.rev >= t0, 'the revision floor: at least the clock at the first request');
});

/* ======================================================================================================== */
/* Crash states (3.1, 3.2 repairPlan, 7.6): folders written by hand, and the API killed in a stream         */
/* ======================================================================================================== */
// Each row of repairPlan's table, as a crash leaves it in a folder of Release 1 (test/helpers/data-folder.js): the
// first request after the start repairs it, as the row says, and a restart after that finds nothing to do. Throughout,
// no chat that has a readable file is lost (it is listed, or its file is in the trash), and the only tombstones are
// those the folder had and the delete the row finishes.
const NOW = Date.parse('2030-01-01T00:00:00Z');
const listOf = async api => { const l = (await ok(p1(api, 'tab-check').pull(0, '&list=1'))).list; return { live: Object.fromEntries(l.chats), dead: Object.fromEntries(l.deleted), settings: l.settings, projects: l.projects }; };
// What a restart may not change: the index, every file of chats/ and trash/ by its text, and what the list says.
function snapshot(user) {
  const texts = sub => { const d = path.join(user, sub); return Object.fromEntries(namesIn(d).sort().map(f => [f, fs.readFileSync(path.join(d, f), 'utf8')])); };
  return { index: fs.readFileSync(path.join(user, 'index.json'), 'utf8'), chats: texts('chats'), trash: texts('trash'), top: fs.readdirSync(user).sort() };
}
const repairLines = log => log.join('').split('\n').filter(l => /repair of /.test(l));
const namesIn = d => { try { return fs.readdirSync(d); } catch { return []; } };
const r1chat = (id, rev, more = {}) => ({ rev, data: chat(id), ...more });
const CRASH_ROWS = [
  ['a chat file whose id the index does not list is listed, above the floor, and its record takes that revision', {
    build: dir => folder.release1(dir, { chats: [r1chat('chat-ok', 100)], files: { 'chats/chat-new.json': JSON.stringify(folder.head({ rev: 120, data: chat('chat-new') })) } }),
    check: ({ list, d, log }) => {
      assert.ok(list.live['chat-new'] > NOW, 'above the floor: ' + list.live['chat-new']); assert.equal(d.chats['chat-new'].rev, list.live['chat-new']);
      assert.deepEqual(d.chats['chat-new'].hist[0], [120, ''], 'its history says the revision it had'); assert.deepEqual(d.chats['chat-new'].data, chat('chat-new'));
      assert.equal(list.live['chat-ok'], 100); assert.match(log, /listed chat-new at \d+, its file at 120/);
    }, tombs: [] }],
  ['a file newer than its tombstone (a put after a delete whose index write did not happen) is listed again, and the tombstone goes', {
    build: dir => folder.release1(dir, { deleted: { 'chat-back': 200 }, files: { 'chats/chat-back.json': JSON.stringify(folder.head({ rev: 300, data: chat('chat-back', ['q', 'put back']) })) } }),
    check: ({ list, d, log }) => {
      assert.ok(list.live['chat-back'] > NOW); assert.equal(list.dead['chat-back'], undefined);
      assert.equal(texts(d.chats['chat-back'].data), 'q / put back'); assert.match(log, /restored chat-back at \d+, its file at 300, after its delete at 200/);
    }, tombs: [] }],
  ['a file not newer than its tombstone (a delete whose move to the trash did not happen) goes to the trash, and the tombstone stays', {
    build: dir => folder.release1(dir, { deleted: { 'chat-x': 250 }, files: { 'chats/chat-x.json': JSON.stringify(folder.head({ rev: 150, data: chat('chat-x') })) } }),
    before: user => ({ text: fs.readFileSync(path.join(user, 'chats', 'chat-x.json'), 'utf8') }),
    check: ({ list, d, user, was }) => {
      assert.equal(list.live['chat-x'], undefined); assert.equal(list.dead['chat-x'], 250); assert.equal(d.chats['chat-x'], undefined);
      const entry = fs.readFileSync(path.join(user, 'trash', 'chat-x@150.json'), 'utf8');
      assert.match(entry, /^\{"at":\d+,"by":"repair","k":"","rec":/); assert.ok(entry.endsWith(',"rec":' + was.text + '}'), 'the record whole, byte for byte');
    }, tombs: ['chat-x'] }],
  ['a file not newer than its tombstone whose trash entry is there already: the file goes, and the entry (who deleted it, when) stays as it was', {
    build: dir => folder.release1(dir, { deleted: { 'chat-x': 250 }, trash: [{ id: 'chat-x', rev: 150, at: NOW - 3600e3, by: 'p1:tab-phone', data: chat('chat-x') }], files: { 'chats/chat-x.json': JSON.stringify(folder.head({ rev: 150, data: chat('chat-x') })) } }),
    before: user => ({ entry: fs.readFileSync(path.join(user, 'trash', 'chat-x@150.json'), 'utf8') }),
    check: ({ list, d, user, was }) => {
      assert.equal(list.live['chat-x'], undefined); assert.equal(list.dead['chat-x'], 250); assert.equal(d.chats['chat-x'], undefined);
      assert.equal(fs.readFileSync(path.join(user, 'trash', 'chat-x@150.json'), 'utf8'), was.entry);
    }, tombs: ['chat-x'] }],
  ['a file whose revision is not the one the index lists (an index write that did not happen) is listed again, above the floor', {
    build: dir => { const user = folder.release1(dir, { chats: [r1chat('chat-m', 140)] }), f = path.join(user, 'index.json'), idx = JSON.parse(fs.readFileSync(f, 'utf8')); idx.chats['chat-m'] = 130; fs.writeFileSync(f, JSON.stringify(idx)); return user; },
    check: ({ list, d, log }) => { assert.ok(list.live['chat-m'] > NOW); assert.equal(d.chats['chat-m'].rev, list.live['chat-m']); assert.match(log, /moved chat-m from 130 to \d+, its file at 140/); },
    tombs: [] }],
  ['a file that cannot be read is left alone: neither listed again, moved nor dropped from the list', {
    build: dir => folder.release1(dir, { chats: [r1chat('chat-ok', 100), r1chat('chat-bad', 110)], files: { 'chats/chat-bad.json': '{"rev":110,"by":"p1:tab-0","wid":"","k":"","hist":[],"shas":[],"at":1,"data":{"id":"chat-bad","messages":[' } }),
    before: user => ({ text: fs.readFileSync(path.join(user, 'chats', 'chat-bad.json'), 'utf8') }),
    check: ({ list, user, log, was }) => {
      assert.equal(list.live['chat-bad'], 110); assert.equal(fs.readFileSync(path.join(user, 'chats', 'chat-bad.json'), 'utf8'), was.text); assert.match(log, /unreadable chat-bad/);
    }, tombs: [], again: /unreadable chat-bad/ }],
  ['a chat the index lists whose file is in the trash under that revision (a delete whose index write did not happen) is deleted, at the next revision', {
    build: dir => { const user = folder.release1(dir, { trash: [{ id: 'chat-t', rev: 170, data: chat('chat-t') }] }), f = path.join(user, 'index.json'), idx = JSON.parse(fs.readFileSync(f, 'utf8')); idx.chats['chat-t'] = 170; fs.writeFileSync(f, JSON.stringify(idx)); return user; },
    check: ({ list, log }) => { assert.equal(list.live['chat-t'], undefined); assert.ok(list.dead['chat-t'] > NOW); assert.match(log, /deleted chat-t at \d+, its file is in the trash as chat-t@170/); },
    tombs: ['chat-t'] }],
  ['a chat the index lists without a file, and with a tombstone at least as new, is taken off the list; the tombstone stays', {
    build: dir => { const user = folder.release1(dir, { deleted: { 'chat-u': 180 } }), f = path.join(user, 'index.json'), idx = JSON.parse(fs.readFileSync(f, 'utf8')); idx.chats['chat-u'] = 160; fs.writeFileSync(f, JSON.stringify(idx)); return user; },
    check: ({ list, log }) => { assert.equal(list.live['chat-u'], undefined); assert.equal(list.dead['chat-u'], 180); assert.match(log, /unlisted chat-u, deleted at 180/); },
    tombs: ['chat-u'] }],
  ['a chat the index lists without a file and without a trash entry is lost: taken off the list and logged, never given a tombstone (devices that hold it put it back)', {
    build: dir => { const user = folder.release1(dir, { chats: [r1chat('chat-ok', 100)] }), f = path.join(user, 'index.json'), idx = JSON.parse(fs.readFileSync(f, 'utf8')); idx.chats['chat-lost'] = 160; fs.writeFileSync(f, JSON.stringify(idx)); return user; },
    check: ({ list, log }) => { assert.equal(list.live['chat-lost'], undefined); assert.equal(list.dead['chat-lost'], undefined, 'a missing file is no delete'); assert.match(log, /lost chat-lost/); },
    tombs: [] }],
  ['the floor: the account\'s revision is lifted above every revision on disk, the settings and projects too, also with the clock of the server behind them', {
    clock: Date.parse('2001-01-01T00:00:00Z'),
    build: dir => folder.today(dir, { chats: [{ rev: 1764000000100, data: chat('chat-ok') }], settings: { rev: 1764000000500, data: { theme: 'dark' } }, projects: { rev: 1764000000600, data: [] } }),
    check: async ({ api, d }) => {
      assert.ok(d.index.rev >= 1764000000600, 'the projects\' revision counts: ' + d.index.rev);
      assert.ok((await p1put(p1(api, 'tab-after'), chat('chat-after'))) > 1764000000600, 'and a write after it comes above it');
    }, tombs: [], writes: true }],
  ['the temporary files of writes a killed process left behind are removed; the records beside them stay', {
    build: dir => folder.release1(dir, { chats: [r1chat('chat-ok', 100)], files: { 'chats/chat-ok.json.4242.1700000000000.tmp': '{"rev":101', 'index.json.4242.1700000000001.tmp': '{"rev":', 'trash/chat-y@5.json.4242.1700000000002.tmp': '{' } }),
    check: ({ list, user, log }) => {
      assert.equal(list.live['chat-ok'], 100);
      for (const sub of ['', 'chats', 'trash']) assert.deepEqual(namesIn(path.join(user, sub)).filter(f => f.endsWith('.tmp')), [], sub || 'the folder');
      assert.equal((log.match(/removed a leftover/g) || []).length, 3);
    }, tombs: [] }],
];
for (const [name, row] of CRASH_ROWS) {
  test(`crash: ${name}; a restart then finds nothing to do (3.2 repairPlan)`, async t => {
    const dir = fs.mkdtempSync(path.join(tmp, 'data-')), user = row.build(dir);
    const deadBefore = Object.keys(JSON.parse(fs.readFileSync(path.join(user, 'index.json'), 'utf8')).deleted || {});
    const readable = namesIn(path.join(user, 'chats')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(id => { try { JSON.parse(fs.readFileSync(path.join(user, 'chats', id + '.json'), 'utf8')); return true; } catch { return false; } });
    const was = row.before ? row.before(user) : {};
    const clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-'))); clock.set(row.clock || NOW);
    const api = await apiFor(t, { dir, clock });
    const list = await listOf(api), d = disk(api), log = repairLines(api.log).join('\n');
    await row.check({ api, list, d, user, log, was });
    for (const id of readable) assert.ok(list.live[id] !== undefined || namesIn(path.join(user, 'trash')).some(f => f.startsWith(id + '@')), `no chat is lost: ${id}`);
    assert.deepEqual(Object.keys(list.dead).filter(id => !deadBefore.includes(id)).sort(), row.tombs.filter(id => !deadBefore.includes(id)), 'no tombstone made up');
    assert.ok(d.index.rev >= Math.max(...Object.values(list.live), ...Object.values(list.dead), list.settings, list.projects), 'the floor');
    if (row.writes) return;      // the row wrote after its repair: the restart is that of the other rows
    const keep = snapshot(user), lines = repairLines(api.log).length;
    await api.restart();
    assert.deepEqual(await listOf(api), list, 'the same list after a restart');
    assert.deepEqual(snapshot(user), keep, 'the next start changes nothing on disk');
    const more = repairLines(api.log).slice(lines);
    assert.deepEqual(more.filter(l => !(row.again && row.again.test(l))), [], 'and repairs nothing');
  });
}

test('crash: the API killed (SIGKILL) again and again during a stream of labelled batches, deletes and pulls: after each restart every revision an answer acknowledged is on disk as it was answered, no chat is lost or deleted that nobody deleted, and the account\'s revision is never below a cursor handed out (3.1, 3.2, 7.6)', async t => {
  const api = await apiFor(t), ROUNDS = 15, TABS = ['tab-a', 'tab-b', 'tab-c'];
  const state = new Map();      // id → what its tab knows: {rev, text} or {gone: rev}; pending: the request on its way
  const pending = new Map(), everDeleted = new Set(), lines = [];
  let cursor = 0, n = 0;
  const body = text => chat('x', ['q', text, 'x'.repeat(3000)]).messages;
  // One tab: batches of new chats, changes and deletes of its own chats, each on the base its answer gave, one after the other.
  async function tab(name, stop) {
    while (!stop.done) {
      const mine = [...state].filter(([id, s]) => id.startsWith(name) && !s.gone);
      const put = [], del = [], base = {}, plan = new Map();
      for (let i = 0; i < 3; i++) { const id = `${name}-${++n}`, text = 'made ' + n; put.push({ ...chat(id), messages: body(text) }); plan.set(id, { text }); }
      for (const [id, s] of mine.slice(0, 2)) { const text = 'changed ' + (++n); put.push({ ...chat(id), messages: body(text) }); base[id] = s.rev; plan.set(id, { text }); }
      for (const [id, s] of mine.slice(2, 3)) { del.push(id); base[id] = s.rev; plan.set(id, { del: true }); everDeleted.add(id); }
      for (const id of plan.keys()) pending.set(id, plan.get(id));
      let r;
      try { r = await call(api, 'POST', '/api/batch', { pv: 1, tab: name, put, base, del }, { wait: 5000 }); } catch { return; }      // killed: its fate is not known
      if (r.status !== 200) throw new Error('the batch got ' + r.status + ' ' + r.text);
      assert.deepEqual([r.json.conflicts, r.json.refused], [[], []], 'each on its base');
      for (const [id, p] of plan) { state.set(id, p.del ? { gone: r.json.revs[id] } : { rev: r.json.revs[id], text: p.text }); pending.delete(id); }
      if (r.json.now > cursor) cursor = r.json.now;
    }
  }
  async function puller(stop) {
    while (!stop.done) {
      let r;
      try { r = await call(api, 'GET', `/api/sync?pv=1&tab=tab-pull&since=${cursor}`, undefined, { wait: 5000 }); } catch { return; }
      if (r.status === 200 && r.json.now > cursor) cursor = r.json.now;
    }
  }
  for (let round = 1; round <= ROUNDS; round++) {
    const stop = { done: false }, runs = [...TABS.map(name => tab(name, stop)), puller(stop)];
    await new Promise(done => setTimeout(done, 20 + Math.floor(Math.random() * 120)));
    api.child.kill('SIGKILL'); stop.done = true;
    await Promise.allSettled(runs); await api.gone;
    await api.start();
    const list = await listOf(api), d = disk(api);
    for (const [id, s] of state) {
      const p = pending.get(id), inFlight = p !== undefined;
      if (s.gone !== undefined) { assert.equal(list.dead[id], s.gone, `round ${round}: ${id} stays deleted at the revision its answer gave`); assert.equal(list.live[id], undefined); continue; }
      const text = d.chats[id] && texts(d.chats[id].data).split(' / ')[1];
      if (list.live[id] === s.rev) { assert.equal(d.chats[id].rev, s.rev, `round ${round}: ${id}`); assert.equal(text, s.text, `round ${round}: ${id} holds what was answered`); continue; }
      assert.ok(inFlight, `round ${round}: ${id} is at ${list.live[id] ?? list.dead[id]}, not at ${s.rev} that its answer gave, and nothing else was sent for it`);
      if (p.del) assert.ok(list.dead[id] > s.rev || list.live[id] === s.rev, `round ${round}: ${id}: deleted, or as it was`);
      else assert.ok(list.live[id] > s.rev && text === p.text, `round ${round}: ${id}: what was on its way, or as it was`);
    }
    for (const [id, p] of pending) if (!state.has(id)) assert.ok(list.live[id] === undefined || texts(d.chats[id].data).split(' / ')[1] === p.text, `round ${round}: ${id}, made on the way, is there whole or not at all`);
    assert.deepEqual(Object.keys(list.dead).filter(id => !everDeleted.has(id)), [], `round ${round}: no tombstone that no delete asked for`);
    assert.ok(d.index.rev >= cursor, `round ${round}: the account's revision ${d.index.rev} is not below the cursor ${cursor} that was handed out`);
    for (const sub of ['', 'chats', 'trash']) assert.deepEqual(namesIn(path.join(api.user, sub)).filter(f => f.endsWith('.tmp')), [], `round ${round}: no temporary file left in ${sub || 'the folder'}`);
    // what was on its way is known again from the list, as a page's start check knows it (5.12 p1Start)
    for (const id of pending.keys()) {
      if (list.live[id] !== undefined) state.set(id, { rev: list.live[id], text: texts(d.chats[id].data).split(' / ')[1] });
      else if (list.dead[id] !== undefined) state.set(id, { gone: list.dead[id] });
      else { state.delete(id); everDeleted.delete(id); }
    }
    pending.clear();
    lines.push(...repairLines(api.log));
  }
  assert.ok(state.size > 20, 'the stream wrote: ' + state.size);
  const w = await p1put(p1(api, 'tab-after'), chat('chat-after'));
  assert.ok(w > cursor, 'a write after the last start comes after every cursor handed out');
  t.diagnostic(`${state.size} chats; repairs: ${lines.filter(l => /listed|moved|restored|trashed|deleted|unlisted|lost/.test(l)).length} (${lines.filter(l => /lost/.test(l)).length} lost)`);
  assert.deepEqual(lines.filter(l => /lost /.test(l)), [], 'a kill never loses a file the index lists');
});

/* ======================================================================================================== */
/* Release 1 and today's pages together: the page of Release 1 as a model (test/helpers/p1-model.mjs)       */
/* ======================================================================================================== */
// The page of Release 1 is driven as a client of 5.12 and 6.6 (its rounds, its start check, its proposals, its lock),
// with the stand-in merges of p1-model.mjs, next to today's page (each model) or a scheduled task, on one account.
const batchesOf = dev => dev.log.filter(l => l.path === '/batch');

pages('Release 1 and today\'s pages together: an old page and the page of Release 1 change one account: after a round of the newer page the record holds both, and the proposals are named done in the batch after the one that carried their merge (3.5, 5.12 p1Legacy)', async (t, M) => {
  const P = await p1Model(), api = await apiFor(t), A = newer(P, api);
  await A.init();
  A.addChat(chat('chat-1', ['q', 'a'])); await A.flush();
  const r = disk(api).index.chats['chat-1'];
  const B = device(M, api, { store: storeOf(M, [chat('chat-1', ['q', 'a'])], r) });      // today's page, which synced chat-1 as the server has it
  await B.init();
  B.say('chat-1', 'from the old page'); B.addChat(chat('chat-of-the-old-page', ['made on the old page'])); await B.flush();
  assert.equal(B.state, 'ok');
  const pids = disk(api).legacy.map(p => p.pid);
  assert.deepEqual(disk(api).legacy.map(p => [p.kind, p.id]).sort(), [['chat', 'chat-1'], ['chat', 'chat-of-the-old-page']]);
  A.say('chat-1', 'from the new page'); await A.flush();                                  // one round: the pull, the proposals, the push
  const both = c => texts(c).startsWith('q / a / from the new page') && JSON.stringify(c.messages).includes('from the old page');      // the page's merges keep the old page's tail as a version
  assert.ok(both(disk(api).chats['chat-1'].data), 'the record holds both, the newer page\'s shown');
  assert.equal(texts(disk(api).chats['chat-of-the-old-page'].data), 'made on the old page');
  assert.deepEqual(batchesOf(A).at(-1).put.sort(), ['chat-1', 'chat-of-the-old-page']);
  assert.deepEqual(batchesOf(A).at(-1).done, [], 'the batch that carries the merge names no proposal done');
  assert.deepEqual(disk(api).legacy.map(p => p.pid), pids, 'so both still wait');
  await A.round();
  assert.deepEqual([...batchesOf(A).at(-1).done].sort(), [...pids].sort(), 'the next batch names them done');
  assert.deepEqual(batchesOf(A).at(-1).put, []);
  assert.deepEqual(disk(api).legacy, []);
  assert.deepEqual(A.chats.map(c => c.id).sort(), ['chat-1', 'chat-of-the-old-page']); assert.ok(both(A.chat('chat-1'))); assert.equal(texts(A.chat('chat-of-the-old-page')), 'made on the old page');
  await B.round();
  assert.equal(B.state, 'ok'); assert.equal(texts(B.chat('chat-1')), 'q / a / from the old page', 'the old page hears "nothing new" and keeps its copy');
});

pages('Release 1 and today\'s pages together: a page of today whose store lost chats deletes them and sends an old copy: nothing is deleted, and its deletes reach the page of Release 1 as one question, never as a delete; only Delete them here too deletes them, on their bases (3.5, 5.4 planLegacy, H1)', async (t, M) => {
  const P = await p1Model(), api = await apiFor(t), A = newer(P, api), ids = ['chat-new-1', 'chat-new-2', 'chat-new-3'];
  await A.init();
  A.addChat(chat('chat-old', ['q', 'a'])); await A.flush();
  A.say('chat-old', 'continued'); for (const id of ids) A.addChat(chat(id, ['a new chat'])); await A.flush();
  const synced = ['chat-old', ...ids].map(id => JSON.parse(JSON.stringify(A.chat(id)))), before = records(api), cursor = disk(api).index.rev;
  // today's page whose store kept only the old copy of chat-old, while its notes know all four as synced
  const frozen = () => device(M, api, { store: storeOf(M, synced, cursor, [chat('chat-old', ['q', 'a'])]) });
  const B = frozen(); await B.init(); await B.flush();
  assert.deepEqual(disk(api).legacy.map(p => [p.kind, p.id]).sort(), ids.map(id => ['del', id]), 'its old copy was a version the record had');
  await A.round(); await A.round();
  assert.deepEqual(records(api), before, 'nothing is deleted');
  assert.ok(batchesOf(A).every(l => l.del.length === 0), 'and the page of Release 1 sent no delete');
  const asked = A.questions.filter(q => q.kind === 'deletes');
  assert.equal(asked.length, 1, 'one question for that old page, asked once');
  assert.deepEqual([...asked[0].ids].sort(), ids); assert.deepEqual([...asked[0].titles].sort(), ids.map(id => 'Chat ' + id));
  assert.deepEqual(A.chats.map(c => c.id).sort(), [...ids, 'chat-old']);
  A.answer(asked[0], 'keep'); await A.flush();
  assert.deepEqual(disk(api).legacy, [], 'Keep them: the proposals are done'); assert.deepEqual(records(api), before);
  const C = frozen(); await C.init(); await C.flush();                                    // another such page: asked again
  await A.round();
  const again = A.questions.find(q => q.kind === 'deletes');
  assert.deepEqual([...again.ids].sort(), ids);
  const revs = Object.fromEntries(ids.map(id => [id, disk(api).index.chats[id]]));
  A.answer(again, 'delete'); await A.flush();
  assert.deepEqual(Object.keys(disk(api).index.deleted).sort(), ids, 'Delete them here too: deleted, on their bases');
  assert.deepEqual(disk(api).trash, ids.map(id => `${id}@${revs[id]}.json`).sort());
  assert.deepEqual(disk(api).legacy, []);
  assert.deepEqual(A.chats.map(c => c.id), ['chat-old']); assert.equal(texts(disk(api).chats['chat-old'].data), 'q / a / continued');
});

test('Release 1 and today\'s page together: a tab of today\'s page pulled just before the API was stopped (the updater, docker stop): the note reaches the index, and a lock change right after the start still asks first (3.5, lockGuardP1)', async t => {
  const P = await p1Model(), api = await apiFor(t), asked = [];
  const A = newer(P, api, { ask: async kind => { asked.push(kind); return false; } });
  await A.init(); A.addChat(chat('chat-1')); await A.flush();
  await ok(p0(api).pull(0));                                                            // the old tab is about
  assert.equal(disk(api).index.oldSeen, undefined, 'only in memory');
  await api.restart();                                                                  // SIGTERM, as docker stop sends it
  assert.ok(disk(api).index.oldSeen > 0, 'kept at the stop');
  assert.equal(await A.lockOn(PASS), false);
  assert.deepEqual(asked, ['old-pages'], 'the person is asked about the old tab that was about seconds ago');
  assert.notEqual(disk(api).index.p0, 'closed');
  assert.equal((await p0(api).pull(0)).status, 200, 'and that tab is served still');
});

test('Release 1 with SYNC_OLD=closed: an old tab that asks gets 401 and can change nothing, so turning the lock on does not wait for it (3.5, 3.7)', async t => {
  const P = await p1Model(), api = await apiFor(t, { env: { SYNC_OLD: 'closed' } }), asked = [];
  const A = newer(P, api, { ask: async kind => { asked.push(kind); return false; } });
  await A.init(); A.addChat(chat('chat-1')); await A.flush();
  assert.equal((await p0(api).pull(0)).status, 401);
  assert.equal(await A.lockOn(PASS), true);
  assert.deepEqual(asked, [], 'nobody is asked about a tab that is shut out');
});

pages('Release 1 and today\'s pages together: the page of Release 1 turns encryption on while an old page is about: 409 old-pages, and only after Continue anyway it goes again with force, merges what the old page sent first, and is taken; another tab of Release 1 then asks for the passphrase before it sends anything, and the old page gets 401 everywhere, says the session ended and keeps every chat (3.3 lockGuardP1, 6.6 p1Lock, 7.3; lock-dropped-by-stale-device)', async (t, M, m) => {
  const P = await p1Model(), api = await apiFor(t), questions = [];
  const A = newer(P, api, { ask: async (kind, answer) => { questions.push([kind, answer.error]); return kind === 'old-pages'; } });
  await A.init();
  A.addChat(chat('chat-1')); A.addChat(chat('chat-2')); await A.flush();
  const A2 = newer(P, api); await A2.init();                                              // another tab of Release 1, before the lock
  const B = device(M, api, { store: storeOf(M, [chat('chat-1'), chat('chat-2')], disk(api).index.rev) });
  await B.init();
  B.say('chat-1', 'from the old page'); await B.flush();                                  // a proposal with content
  assert.equal(B.state, 'ok');
  assert.equal(await A.lockOn(PASS), true);
  assert.deepEqual(questions, [['old-pages', 'old-pages']], 'the person was asked first');
  const tries = A.log.filter(l => l.path === '/settings' && l.lock === 'on').map(l => [l.status, l.force, l.answer && l.answer.error]);
  assert.deepEqual(tries, [[409, false, 'old-pages'], [409, true, 'proposals'], [200, true, undefined]]);
  const fp = A.S.lock.salt;
  assert.equal((await ok(call(api, 'GET', '/api/me'))).lock, fp); assert.equal(disk(api).index.p0, 'closed');
  await A.flush();                                                                         // every chat goes up again sealed, on its base
  assert.deepEqual(disk(api).legacy, [], 'the proposal was merged before the lock went on');
  for (const id of ['chat-1', 'chat-2']) { const h = disk(api).chats[id]; assert.equal(h.k, fp, id); assert.deepEqual(Object.keys(h.data), ['id', 'updatedAt', 'enc', 'k'], id); }
  assert.equal(texts(await P.unseal(disk(api).chats['chat-1'].data.enc, A.vaultKey)), 'Hello / Hi there / from the old page');
  assert.equal(disk(api).projects.k, fp, 'the projects go up sealed too');
  assert.ok(!JSON.stringify(disk(api).chats).includes('Hi there'), 'no chat is readable on the server');
  // the other tab of Release 1, changed after the lock went on elsewhere: p1Lock before anything (ASK-ON)
  A2.say('chat-2', 'written in the other tab'); const sent = batchesOf(A2).length; await A2.flush();
  assert.equal(A2.state, 'ask'); assert.deepEqual(A2.questions, [{ kind: 'ask-on', fp }]);
  assert.equal(batchesOf(A2).length, sent, 'it sends nothing while it asks'); assert.equal(A2.lockState(), 'off');
  assert.equal(texts(A2.chat('chat-2')), 'Hello / Hi there / written in the other tab', 'and keeps its change');
  await A2.unlockAs(PASS);
  assert.equal(A2.lockState(), 'on'); assert.equal(A2.store.getItem(`sleutel.u.${EMAIL}.chats.v1`), null, 'no readable copy stays in its store');
  const two = disk(api).chats['chat-2'];
  assert.equal(two.k, fp); assert.equal(texts(await P.unseal(two.data.enc, A.vaultKey)), 'Hello / Hi there / written in the other tab', 'its change went up sealed');
  assert.equal(texts(A2.chat('chat-1')), 'Hello / Hi there / from the old page');
  // the old page
  B.say('chat-2', 'still writing in the old tab'); await B.flush();
  assert.equal(B.state, 'expired'); assert.equal(B.due, null);
  await B.round(); assert.equal(B.state, 'expired');
  if (m.page === 'bae6b0b') assert.equal(B.shown(), 'Your session ended. Reload the page to sign in again.');
  assert.deepEqual(B.chats.map(c => [c.id, texts(c)]).sort(), [['chat-1', 'Hello / Hi there / from the old page'], ['chat-2', 'Hello / Hi there / still writing in the old tab']], 'it keeps every chat');
  assert.equal(texts(await P.unseal(disk(api).chats['chat-2'].data.enc, A.vaultKey)), 'Hello / Hi there / written in the other tab', 'and changes nothing on the server');
  assert.deepEqual(JSON.parse(B.store.getItem(`sleutel.u.${EMAIL}.chats.v1`)).map(c => c.id).sort(), ['chat-1', 'chat-2'], 'in its store as well');
  for (const [what, req] of [['pull', p0(api).pull(0)], ['batch', p0(api).batch({ put: [chat('chat-3')] })], ['settings', p0(api).settings({ theme: 'light' })], ['projects', p0(api).projects([])]])
    assert.equal((await req).status, 401, what);
  assert.deepEqual(disk(api).legacy, [], 'nothing of it is kept');
});

test('Release 1 and today\'s pages together: a scheduled task writes while a round of the page of Release 1 uploads the same chat: the upload gets a conflict, the page merges, and the record keeps the task\'s answer and the page\'s message (3.6, 5.12 p1AfterPush; task-result-lost-while-chat-answers)', async t => {
  const P = await p1Model(), { api, run } = await withTask(t);
  let hold = null;      // run before the next upload goes: the task writes after the round's pull and before its push
  const A = newer(P, api, { fetch: async (url, o) => { if (hold && o.method === 'POST' && url.endsWith('/api/batch')) { const h = hold; hold = null; await h(); } return fetch(url, o); } });
  await A.init();
  A.addChat(chat('chat-task', ['q', 'a'])); await A.flush();
  hold = run;
  A.say('chat-task', 'a follow-up from the phone'); await A.flush();
  const first = batchesOf(A).at(-1);
  assert.deepEqual(first.put, ['chat-task']); assert.equal(first.answer.conflicts.length, 1);
  const taskRev = first.answer.conflicts[0].rev;
  assert.equal(disk(api).chats['chat-task'].by, 'task:task-0001', 'the task\'s answer stands');
  assert.ok(texts(A.chat('chat-task')).includes('the answer of the task') && texts(A.chat('chat-task')).includes('a follow-up from the phone'), 'merged here');
  await A.flush();                                                                         // the next round sends the merge on the task's revision
  const head = disk(api).chats['chat-task'], text = texts(head.data);
  assert.ok(text.includes('the answer of the task'), text); assert.ok(text.includes('a follow-up from the phone'), text);      // the page's merges add the task's results after this device's messages (5.2)
  assert.equal(head.by, 'p1:' + A.tab); assert.deepEqual(head.hist[0], [taskRev, '']);
  assert.equal(batchesOf(A).at(-1).answer.conflicts.length, 0);
});

test('Release 1 and today\'s pages together: when the API starts again its boot changes and the page of Release 1 runs its start check; after a backup was put back, what the server lost goes up again from the page, on the revisions the server has (5.12 p1Start, README)', async t => {
  const P = await p1Model(), dir = fs.mkdtempSync(path.join(tmp, 'data-')), api = await apiFor(t, { dir }), A = newer(P, api);
  await A.init();
  A.addChat(chat('chat-1', ['q'])); await A.flush();
  const boot = A.meta.boot, checks = () => A.log.filter(l => l.path === '/sync' && /(^|&)list=1/.test(l.query)).length, n = checks();
  assert.ok(boot > 0); assert.equal(n, 1, 'the first round ran the start check');
  await api.restart();
  const sent = batchesOf(A).length;
  await A.round();
  assert.notEqual(A.meta.boot, boot); assert.equal(checks(), n + 1, 'a start check after the restart');
  assert.equal(batchesOf(A).length, sent, 'and nothing to send: the server has what this page has');
  // a backup taken with the API stopped, more written, and the backup put back with the API stopped (README)
  const backup = fs.mkdtempSync(path.join(tmp, 'backup-'));
  await api.stop(); fs.cpSync(dir, backup, { recursive: true }); await api.start();
  A.say('chat-1', 'after the backup'); A.addChat(chat('chat-2')); await A.flush();
  await api.stop(); fs.rmSync(dir, { recursive: true, force: true }); fs.cpSync(backup, dir, { recursive: true }); await api.start();
  assert.deepEqual(Object.keys(disk(api).chats), ['chat-1']); assert.equal(texts(disk(api).chats['chat-1'].data), 'q');
  const c = checks();
  await A.round();
  assert.equal(checks(), c + 1, 'the start check of the new boot');
  assert.deepEqual(A.notices.filter(x => x.code === 'restored-to-server').map(x => x.ids.sort()), [['chat-1', 'chat-2']]);
  assert.equal(texts(disk(api).chats['chat-1'].data), 'q / after the backup'); assert.equal(texts(disk(api).chats['chat-2'].data), 'Hello / Hi there');
  assert.deepEqual(batchesOf(A).at(-1).answer.conflicts, []);
  await A.round();
  assert.deepEqual(A.chats.map(c => [c.id, texts(c)]).sort(), [['chat-1', 'q / after the backup'], ['chat-2', 'Hello / Hi there']]);
});

test('Release 1 and today\'s pages together: two tabs of the page of Release 1: a pull sends each tab its own writes as same, which it takes without drawing anything again, and the other tab gets the data (3.3, 5.12 p1Incoming; own-push-echo, sync-echo-redraw)', async t => {
  const P = await p1Model(), api = await apiFor(t), A = newer(P, api), B = newer(P, api);
  assert.notEqual(A.tab, B.tab);
  await A.init(); await B.init();
  A.addChat(chat('chat-1')); await A.flush();
  const rev = disk(api).index.chats['chat-1'], mine = A.chat('chat-1'), drawn = A.renders;
  await A.round();
  assert.deepEqual(A.lastPull.chats, [{ id: 'chat-1', rev, same: 1 }], 'its own write, without the data');
  assert.equal(A.chat('chat-1'), mine, 'its copy stays the object it is'); assert.equal(A.renders, drawn, 'and nothing is drawn again');
  const seen = B.renders;
  await B.round();
  assert.deepEqual(B.lastPull.chats.map(c => [c.id, c.rev, !!c.data, c.same]), [['chat-1', rev, true, undefined]], 'the other tab gets the data');
  assert.equal(B.renders, seen + 1); assert.deepEqual(B.chats.map(texts), ['Hello / Hi there']);
  B.say('chat-1', 'from the other tab'); await B.flush();
  const later = disk(api).index.chats['chat-1'];
  await B.round(); assert.deepEqual(B.lastPull.chats, [{ id: 'chat-1', rev: later, same: 1 }]);
  await A.round();
  assert.equal(texts(A.chat('chat-1')), 'Hello / Hi there / from the other tab');
  assert.deepEqual(A.lastPull.chats.map(c => [c.id, c.rev, !!c.data]), [['chat-1', later, true]]);
});

/* ======================================================================================================== */
/* 3. Rollback: the version before on a Release 1 data folder (7.7)                                        */
/* ======================================================================================================== */

// A Release 1 folder as spec 3.1 describes it, with a little of everything: a live chat with a history, a deleted
// one in the trash, a proposal of an old page, settings and projects.
function release1Folder() {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-r1-'));
  const user = folder.release1(dir, {
    chats: [{ rev: 1764000000300, by: 'p1:tab-a', hist: [[1764000000100, '']], shas: ['0123456789abcdef', 'fedcba9876543210'], data: chat('chat-live', ['q', 'a', 'more']) }],
    deleted: { 'chat-gone': 1764000000400 },
    settings: { rev: 1764000000200, data: { theme: 'light', system: 'Be brief.' } },
    projects: { rev: 1764000000250, data: [{ id: 'proj-1', name: 'Garden' }] },
    trash: [{ id: 'chat-gone', rev: 1764000000150, data: chat('chat-gone') }],
    legacy: [{ pid: 'pid-0001', kind: 'chat', id: 'chat-live', data: chat('chat-live', ['q', 'a', 'from an old page']) }],
    index: { oldSeen: 1764000000350 },
  });
  return { dir, user };
}
// Each version comes with its page: main when the sync package began and the base of the sync package with the page of
// ed2a796, solid and main as installations run it now (1961376: core/sync.js and sync-merge.js as in bae6b0b) with bae6b0b's.
const pageOf = page => MODELS.find(m => m.page === page).M;
for (const [name, ref, page] of [['main when the sync package began', OLD.main, 'ed2a796'], ['the base of the sync package', OLD.base, 'ed2a796'], ['solid, the base of the server part', OLD.solid, 'bae6b0b'], ['main as installations run it now', OLD.today, 'bae6b0b']]) {
  test(`rollback: the API of ${name} (${ref}) serves a Release 1 data folder, and leaves trash/ and legacy/ alone [page ${page}]`, { skip: available(ref) || false }, async t => {
    const { dir, user } = release1Folder(), keep = folder.read(user);
    const old = await startOld({ ref, dir }); t.after(() => old.stop());
    const dev = new (pageOf(page).P0Device)({ url: old.url, account: EMAIL });
    await dev.init();
    assert.deepEqual(dev.chats.map(c => [c.id, texts(c)]), [['chat-live', 'q / a / more']]);
    assert.equal(dev.S.theme, 'light'); assert.deepEqual(dev.projects, [{ id: 'proj-1', name: 'Garden' }]);
    const s = await ok(call(old, 'GET', '/api/sync?since=0'));
    assert.deepEqual(s.deleted, ['chat-gone']); assert.equal(s.chats[0].rev, 1764000000300);
    dev.addChat(chat('chat-written-after-rollback')); dev.say('chat-live', 'after the rollback'); await dev.flush();
    assert.equal(dev.state, 'ok');
    const after = folder.read(user);
    assert.deepEqual(after.trash, keep.trash); assert.deepEqual(after.legacy, keep.legacy);
    assert.ok(after.index.chats['chat-written-after-rollback'] > 1764000000400, 'a later write gets a later revision');
    assert.equal(texts(after.chats['chat-live'].data), 'q / a / more / after the rollback');
  });
}

// A folder that Release 1 wrote, through the page of Release 1 (model P1) and an old page: heads with their history,
// trash/, legacy/, the account's counter, p0 closed (SYNC_OLD=closed, then a change), oldSeen. It goes back to the
// version before, which serves it and writes and deletes in it with today's page, and then forward to Release 1 again,
// whose first request repairs it (the counter above everything the old API wrote, with the clock of the server behind).
for (const [name, ref, page] of [['main when the sync package began', OLD.main, 'ed2a796'], ['solid', OLD.solid, 'bae6b0b'], ['main as installations run it now, the updater\'s way back', OLD.today, 'bae6b0b']]) test(`rollback: a folder that Release 1 wrote (heads, trash/, legacy/, idx.rev, p0, oldSeen) is served by the version before (${name}, ${ref}) with every chat's rev and data; after the old API wrote and deleted in it, Release 1 takes it back through its repair, and loses no chat and no proposal (7.7) [page ${page}]`, { skip: available(ref) || false }, async t => {
  const P = await p1Model(), dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  let api = await apiFor(t, { dir });
  const at = { get url() { return api.url; } }, A = newer(P, at);
  await A.init();
  A.addChat(chat('chat-live', ['q', 'a'])); A.addChat(chat('chat-gone')); A.addChat(chat('chat-kept'));
  A.changeSettings(S => { S.theme = 'light'; }); A.changeProjects(p => p.push({ id: 'proj-1', name: 'Garden' }));
  await A.flush();
  A.say('chat-live', 'more'); A.remove('chat-gone'); await A.flush();
  await ok(p0(api).batch({ put: [chat('chat-kept', ['Hello', 'Hi there', 'from an old page'])] }));      // a proposal of an old page, and oldSeen
  const other = await p1put(p1(api, 'tab-other'), chat('chat-other'));                 // another tab: the index write that carries oldSeen
  await api.stop();
  api = await apiFor(t, { dir, env: { SYNC_OLD: 'closed' } });
  await p1put(p1(api, 'tab-other'), chat('chat-other', ['Hello', 'Hi there', 'changed in the other tab']), other);      // a change with SYNC_OLD=closed closes the old pages for good
  await api.stop();
  const R1 = folder.read(api.user);
  assert.ok(R1.index.rev > 0); assert.equal(R1.index.p0, 'closed'); assert.ok(R1.index.oldSeen > 0, 'oldSeen');
  assert.equal(R1.trash.length, 1); assert.match(R1.trash[0], /^chat-gone@\d+\.json$/);
  assert.equal(R1.legacy.length, 1);
  for (const h of [...Object.values(R1.chats), R1.settings, R1.projects]) assert.deepEqual(Object.keys(h), ['rev', 'by', 'wid', 'k', 'hist', 'shas', 'at', 'data']);
  assert.deepEqual(R1.chats['chat-live'].hist.length, 1, 'a head with its history');
  // the version before serves it: every chat with its rev and data, the tombstone, the settings and the projects
  const old = await startOld({ ref, dir }); t.after(() => old.stop());
  const s = await ok(call(old, 'GET', '/api/sync?since=0'));
  assert.deepEqual(s.chats.map(c => [c.data.id, c.rev, c.data]).sort(), Object.entries(R1.chats).map(([id, h]) => [id, h.rev, h.data]).sort());
  for (const [id, rev] of Object.entries(R1.index.chats)) assert.equal(R1.chats[id].rev, rev, id);
  assert.deepEqual(s.deleted, ['chat-gone']);
  assert.deepEqual([s.settings.rev, s.settings.data, s.projects.rev, s.projects.data], [R1.settings.rev, R1.settings.data, R1.projects.rev, R1.projects.data]);
  // today's page on it: it reads every chat, writes one, changes one and deletes one
  const dev = new (pageOf(page).P0Device)({ url: old.url, account: EMAIL });
  await dev.init();
  assert.deepEqual(dev.chats.map(c => [c.id, texts(c)]).sort(), [['chat-kept', 'Hello / Hi there'], ['chat-live', 'q / a / more'], ['chat-other', 'Hello / Hi there / changed in the other tab']]);
  assert.equal(dev.S.theme, 'light'); assert.deepEqual(dev.projects, [{ id: 'proj-1', name: 'Garden' }]);
  dev.addChat(chat('chat-during-rollback')); dev.say('chat-live', 'during the rollback'); dev.remove('chat-other'); await dev.flush();
  assert.equal(dev.state, 'ok');
  await old.stop();
  const O = folder.read(api.user), wrote = Math.max(...Object.values(O.index.chats), ...Object.values(O.index.deleted));
  assert.deepEqual([O.trash, O.legacy, O.index.p0, O.index.oldSeen], [R1.trash, R1.legacy, 'closed', R1.index.oldSeen], 'the old API left trash/, legacy/ and the fields of Release 1 alone');
  assert.ok(O.index.rev >= R1.index.rev, `and the counter (${O.index.rev}) where Release 1 left it, or lifted by the repair of a version that has one (1961376)`);
  assert.ok(wrote > R1.index.rev, 'and wrote above the counter of Release 1');
  // Release 1 again, with the clock of the server a day behind: only the repair can put the counter above what the old API wrote
  const clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-'))); clock.set(Date.now() - 86400000);
  api = await apiFor(t, { dir, clock });
  await A.round();                                                                         // its start check (another boot), the pull, the proposal merged
  const d = disk(api);
  assert.ok(d.index.rev >= wrote, `the repair lifted the counter (${d.index.rev}) to what the old API wrote (${wrote})`);
  assert.doesNotMatch(api.log.join(''), /lost /);
  assert.deepEqual(A.chats.map(c => [c.id, texts(c)]).sort(), [['chat-during-rollback', 'Hello / Hi there'], ['chat-kept', 'Hello / Hi there / from an old page'], ['chat-live', 'q / a / more / during the rollback']]);
  await A.round();                                                                         // the batch after names the proposal done
  const e = disk(api);
  assert.deepEqual(e.legacy, [], 'the proposal reached the record before it went');
  assert.deepEqual(Object.keys(e.chats).sort(), ['chat-during-rollback', 'chat-kept', 'chat-live'], 'no chat is lost');
  assert.equal(texts(e.chats['chat-kept'].data), 'Hello / Hi there / from an old page'); assert.equal(texts(e.chats['chat-live'].data), 'q / a / more / during the rollback');
  assert.deepEqual(Object.keys(e.index.deleted).sort(), ['chat-gone', 'chat-other']); assert.deepEqual(e.trash, R1.trash);
  assert.ok(e.index.chats['chat-kept'] > wrote, 'a write after the return comes after what the old API wrote');
  // the old pages it served are closed again: today's page says the session ended and keeps its work
  const back = dev.reload(); back.url = api.url; await back.init();
  assert.equal(back.state, 'expired'); assert.deepEqual(back.chats.map(c => c.id).sort(), ['chat-during-rollback', 'chat-kept', 'chat-live']);
});

// The way back with the clock of the server behind the counter of Release 1 (the rollback test above leaves the counter a
// day ahead of the clock): the old API writes a chat below the revision the page of Release 1 holds. Back on Release 1,
// the start check sees the server's revision below its own; it fetches the server's copy and merges it before anything
// goes up, so the write made during the way back stays (7.7).
for (const ref of [OLD.solid, OLD.today]) test(`rollback and return: a chat the version before (${ref}, its clock behind the counter of Release 1) changed during the way back keeps that change when Release 1 is back: the page of Release 1 fetches the server's copy at its start check and merges it, and sends nothing over it (7.7, 5.12 p1Start) [page bae6b0b]`, { skip: available(ref) || false }, async t => {
  const P = await p1Model(), M = pageOf('bae6b0b'), dir = fs.mkdtempSync(path.join(tmp, 'data-')), clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-')));
  clock.set(Date.now() + 86400000);                                                     // Release 1 ran with the clock a day ahead
  let api = await apiFor(t, { dir, clock });
  const A = newer(P, { get url() { return api.url; } });
  await A.init(); A.addChat(chat('chat-live', ['q', 'a'])); await A.flush();
  const r1 = disk(api).index.chats['chat-live'];
  await api.stop();
  const old = await startOld({ ref, dir }); t.after(() => old.stop());                  // the version before, its clock right
  const dev = new M.P0Device({ url: old.url, account: EMAIL });
  await dev.init(); dev.say('chat-live', 'written during the rollback'); await dev.flush();
  assert.equal(dev.state, 'ok');
  assert.ok(folder.read(old.user).index.chats['chat-live'] < r1, 'the old API wrote below what the page of Release 1 holds');
  await old.stop();
  clock.set(Date.now() + 86400000 + 60000);                                             // Release 1 again, a minute later on its clock
  api = await apiFor(t, { dir, clock });
  await A.round(); await A.flush();
  assert.equal(texts(disk(api).chats['chat-live'].data), 'q / a / written during the rollback', 'the record keeps the write of the way back');
  assert.equal(texts(A.chat('chat-live')), 'q / a / written during the rollback', 'and the page has it');
  A.say('chat-live', 'after the return'); await A.flush();
  assert.equal(texts(disk(api).chats['chat-live'].data), 'q / a / written during the rollback / after the return');
});

// A tab of the page of Release 1 left open while the updater goes back to the version before: that server's /api/me says
// no sync and its pulls carry no boot. The tab sends nothing to it (a labelled batch would be written without a look at
// any base) and says an older server runs, to be reloaded (7.7).
for (const ref of [OLD.today, OLD.solid]) test(`rollback: a tab of the page of Release 1 left open after the way back to the version before (${ref}) sends nothing to it, takes nothing of it, and asks to be reloaded; opened there it does the same (7.7)`, { skip: available(ref) || false }, async t => {
  const P = await p1Model(), dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  const api = await apiFor(t, { dir }), at = { url: api.url }, A = newer(P, at);
  await A.init(); A.addChat(chat('chat-1')); A.addChat(chat('chat-2')); await A.flush();
  await api.stop();
  const old = await startOld({ ref, dir }); t.after(() => old.stop()); at.url = old.url;
  const kept = () => { const d = folder.read(old.user); return JSON.stringify({ ...d, index: { chats: d.index.chats, deleted: d.index.deleted } }); };      // idx.rev: the floor of 1961376's own repair
  const before = kept(), sent = A.log.length;
  A.say('chat-1', 'said in the tab during the way back'); A.remove('chat-2'); A.changeSettings(S => { S.theme = 'light'; });
  await A.flush(); await A.flush();
  assert.equal(A.state, 'older');
  const writes = A.log.slice(sent).filter(l => l.method !== 'GET');
  assert.deepEqual(writes, [], 'no write reached the older server');
  assert.equal(kept(), before, 'no record on its disk changed');
  assert.equal(texts(A.chat('chat-1')), 'Hello / Hi there / said in the tab during the way back', 'the tab keeps its work');
  const B = newer(P, { url: old.url });
  await B.init();
  assert.equal(B.state, 'older'); assert.deepEqual(B.log.map(l => [l.method, l.path]), [['GET', '/me']], 'it asks who is signed in, and nothing more');
});

// The update itself (7.1): a folder that the API of solid wrote, driven by the page of solid (test/helpers/p0-today.mjs)
// as a browser drives it today: chats, an answer of a scheduled task, a delete and a changed chat, and then encryption
// turned on. Release 1 opens it.
for (const [name, ref] of [['solid', OLD.solid], ['main as installations run it now', OLD.today]]) test(`upgrade: a folder that the API of ${name} (${ref}) wrote while its page drove it (chats, a scheduled task's answer, deletes, then a lock) is opened by Release 1: its first request repairs it (the floor, nothing lost); that page goes on, hearing "nothing new", and its upload becomes a proposal; the page of Release 1 gets every record from 0; and loaded on that page's store, whose cursor is a clock reading above every revision of the old server, it misses nothing written after the update (7.1) [page bae6b0b]`, { skip: available(ref) || false }, async t => {
  const M = pageOf('bae6b0b'), P = await p1Model(), dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  const clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-')));
  let at = clock.set('2030-03-01T08:00:00Z');
  const tick = ms => (at = clock.set(at + ms));
  const model = await mock.start(); t.after(() => model.close());
  const env = { BASE_ANTHROPIC: model.url + 'anthropic/v1', SITE_ANTHROPIC_KEY: 'pretend-site-key-for-tests' };
  const old = await startOld({ ref, dir, env, clock }); t.after(() => old.stop());
  // the page of solid writes, a task answers, the page deletes and changes, and turns encryption on
  const dev = new M.P0Device({ url: old.url, account: EMAIL });
  await dev.init();
  for (const c of [chat('chat-a', ['q', 'a']), chat('chat-b'), chat('chat-gone'), chat('chat-task', ['q', 'a'])]) dev.addChat(c);
  await dev.flush();
  tick(1000);
  const task = { id: 'task-0001', title: 'Morning news', prompt: 'say: the answer of the task', time: '07:30', repeat: 'daily', days: [], tz: 'UTC', provider: 'anthropic', model: 'claude-sonnet-5', web: false, enabled: true, chatId: 'chat-task' };
  await ok(call(old, 'PUT', '/api/tasks', { tasks: [task] }));
  await ok(call(old, 'POST', '/api/tasks/task-0001/run', {}));
  await until(() => { const f = folder.read(old.user).chats['chat-task']; return f && JSON.stringify(f.data).includes('the answer of the task') && !/running/.test(JSON.stringify(f)); }, 'the task to write its answer');
  tick(1000); await dev.round();
  assert.match(JSON.stringify(dev.chat('chat-task')), /the answer of the task/, 'the page of solid took the task\'s answer');
  dev.remove('chat-gone'); dev.say('chat-a', 'more'); await dev.flush();
  tick(1000);
  assert.equal(await dev.lockOn(PASS), true); await dev.flush();
  assert.equal(dev.state, 'ok');
  const fp = dev.S.lock.salt;
  tick(1000); await dev.round();
  const cursor = dev.meta.since;      // the page of solid's cursor: a reading of the clock of its last pull
  await old.stop();
  const was = folder.read(old.user), oldRevs = [...Object.values(was.index.chats), ...Object.values(was.index.deleted), was.settings.rev, ...(was.projects ? [was.projects.rev] : [])];
  assert.ok(was.index.rev === undefined || was.index.rev < cursor, `the layout of the version before: no counter, or the floor of its repair (1961376) below the page's cursor: ${was.index.rev}`);
  assert.equal(was.settings.data.lock.salt, fp);
  for (const id of ['chat-a', 'chat-b', 'chat-task']) assert.deepEqual(Object.keys(was.chats[id].data).sort(), ['enc', 'id', 'updatedAt'], id + ' is sealed');
  assert.ok(cursor > Math.max(...oldRevs), `the page's cursor (${cursor}) is above every revision the old server wrote: only the floor keeps the revisions of Release 1 above it`);
  // Release 1, a minute later: the first request repairs: the floor, and nothing else to do
  tick(60000);
  const api = await apiFor(t, { dir, clock, env }), first = at;
  const list = await listOf(api), d = disk(api);
  assert.ok(d.index.rev >= first && d.index.rev > cursor, `the floor: the account's revision ${d.index.rev} is at least the clock of the first request`);
  assert.deepEqual(Object.keys(list.live).sort(), ['chat-a', 'chat-b', 'chat-task']); assert.deepEqual(Object.keys(list.dead), ['chat-gone']);
  for (const id of Object.keys(list.live)) { assert.equal(list.live[id], was.index.chats[id], id + ' keeps its revision'); assert.deepEqual(d.chats[id], was.chats[id], id + ': today\'s file stays as it is'); }
  assert.deepEqual(repairLines(api.log).filter(l => !/removed a leftover/.test(l)), [], 'nothing to repair but the floor');
  // the page of solid goes on: its pull brings nothing new, its upload (sealed, as under a lock) becomes a proposal
  dev.url = api.url;
  await dev.round();
  assert.equal(dev.state, 'ok'); assert.equal(dev.meta.since, cursor, 'nothing new: its cursor stays');
  dev.say('chat-b', 'written in the old tab after the update'); await dev.flush();
  assert.equal(dev.state, 'ok', 'answered as done');
  assert.deepEqual(disk(api).legacy.map(p => [p.kind, p.id, p.k]), [['chat', 'chat-b', fp]]);
  assert.deepEqual(disk(api).chats, d.chats, 'and no record changed');
  // the page of Release 1 in a new browser: after the passphrase (it asks: the account has a lock), every record from 0
  const B = newer(P, api);
  await B.init();
  assert.equal(B.state, 'ask'); assert.deepEqual(B.questions, [{ kind: 'ask-on', fp }]);
  await B.unlockAs(PASS); await B.flush();
  assert.equal(B.state, 'ok');
  assert.deepEqual(B.chats.map(c => [c.id, texts(c)]).sort(), [['chat-a', 'q / a / more'], ['chat-b', 'Hello / Hi there / written in the old tab after the update'], ['chat-task', 'q / a / say: the answer of the task / the answer of the task']]);
  assert.match(texts(B.chat('chat-task')), /the answer of the task/);
  assert.equal(B.S.lock.salt, fp);
  assert.equal(disk(api).legacy.length, 1, 'the proposal is named done in the batch after the one that carried its merge (5.12)');
  // writes after the update, and the page of Release 1 loaded on the store of the page of solid (its notes: the cursor)
  B.addChat(chat('chat-new', ['written after the update'])); B.say('chat-a', 'after the update'); await B.flush();
  const after = disk(api);
  assert.deepEqual(after.legacy, [], 'the proposal was merged into the record, and named done');
  for (const id of ['chat-new', 'chat-a', 'chat-b']) assert.ok(after.index.chats[id] > cursor, `${id} at ${after.index.chats[id]}, above the cursor ${cursor}`);
  const C = newer(P, api, { store: dev.store });
  await C.init();
  assert.equal(C.state, 'locked');
  await C.unlock(PASS); await C.flush();
  assert.equal(C.state, 'ok');
  assert.deepEqual(C.chats.map(c => [c.id, texts(c)]).sort(), B.chats.map(c => [c.id, texts(c)]).sort(), 'it has every chat as the server has it');
  assert.equal(texts(C.chat('chat-new')), 'written after the update'); assert.match(texts(C.chat('chat-a')), /after the update$/);
  assert.equal(C.chat('chat-gone'), undefined);
  assert.doesNotMatch(api.log.join(''), /lost /);
});

/* ======================================================================================================== */
/* 4. The helpers this file stands on                                                                       */
/* ======================================================================================================== */

test('an API of these tests reads no setting from the shell that runs them: every variable of config.js is blank or set by startApi', () => {
  const seen = new Set(), readConfig = require('../lib/config');
  readConfig(new Proxy({ DEV_EMAIL: EMAIL }, { get(env, name) { seen.add(name); return env[name]; } }));
  assert.ok(seen.size > 10, 'config.js was read');
  assert.deepEqual([...seen].filter(name => !(name in BLANK) && !['PORT', 'DATA_DIR'].includes(name)), [], 'not blanked in test/helpers/api-proc.js');
});

test('the model of the page of Release 1 (test/helpers/p1-model.mjs) merges with what it is handed: its stand-ins by default, the rules of the page part when given (5.2, 5.3, 5.12)', async () => {
  const P = await p1Model(), calls = [];
  const dev = new P.P1Device({ url: 'http://127.0.0.1:9', account: EMAIL }), other = new P.P1Device({ url: 'http://127.0.0.1:9', account: EMAIL });
  if (process.env.SYNC_P1_MERGES !== 'page') { assert.equal(dev.mergeChat, P.standInMergeChat); assert.equal(dev.merge3, P.standInMerge3); }      // SYNC_P1_MERGES=page: the page's
  assert.match(dev.tab, /^[A-Za-z0-9_-]{1,64}$/); assert.notEqual(dev.tab, other.tab, 'one tab id per page load');
  const mergeChat = (...a) => { calls.push(a); return { kind: 'merged', chat: { ...a[2], title: 'merged by the page part' }, asides: [], notes: [] }; };
  const handed = new P.P1Device({ url: 'http://127.0.0.1:9', account: EMAIL, mergeChat });
  assert.equal(handed.mergeChat, mergeChat); assert.equal(handed.reload().mergeChat, mergeChat, 'and the next page load keeps it');
  const mine = chat('chat-1', ['q', 'mine']), theirs = chat('chat-1', ['q', 'theirs']), sigOf = c => P.legacyHash(JSON.stringify(c));
  const got = P.p1Incoming(mine, { id: 'chat-1', rev: 5, hist: [], data: theirs }, { busy: false, forced: false, sig: 'changed here', rev: 3, sigOf, mergeChat });
  assert.equal(got.action, 'merge'); assert.equal(got.chat.title, 'merged by the page part'); assert.deepEqual(calls, [[P.UNKNOWN, mine, theirs]]);
  // the stand-ins: the messages of both sides; the server's values, and a value only this side has
  assert.deepEqual(P.standInMergeChat(P.UNKNOWN, mine, theirs).chat.messages.map(m => m.content[0].text), ['q', 'theirs', 'mine']);
  assert.deepEqual(P.standInMerge3(P.UNKNOWN, { theme: 'light', name: 'Ann' }, { theme: 'dark' }), { value: { theme: 'dark', name: 'Ann' }, asides: [{ path: 'theme', value: 'light' }] });
});
