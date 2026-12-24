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
// page of Release 1 is written here as the requests it sends (p1() below); its rules come with step 2.
//
// How the file is laid out:
//   1. Today's answers. They pass today. Step 1 of the specification changes each of them on purpose; the test
//      right after each one, marked todo, says to what. Step 1 removes the first and switches on the second, so the
//      diff of this file shows every answer that changes.
//   2. Release 1, marked todo: what step 1 builds. Each test switches on by itself: take out its { todo } and run
//      node --test --test-name-pattern '<a word of its name>' api/test/sync-v1.test.js
//   3. Rollback: the API of the version before on a Release 1 data folder (test/helpers/old-server.js).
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
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const { pathToFileURL } = require('url');
const { startApi, call, makeClock, peakDuring, canMeasure, EMAIL, BLANK } = require('../../test/helpers/api-proc');
const { OLD, available, startOld } = require('../../test/helpers/old-server');
const folder = require('../../test/helpers/data-folder');
const mock = require('../../test/mock/server');

const MB = 1024 * 1024;
const STEP1 = 'step 1 of the specification';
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
/* 1. Today's answers, and what step 1 makes of each                                                        */
/* ======================================================================================================== */

pages('today: an unlabelled pull gets every chat, tombstone, setting and project that changed after since', async (t, M) => {
  const api = await apiFor(t), A = device(M, api), B = device(M, api);
  await A.init();
  A.addChat(chat('chat-keep')); A.addChat(chat('chat-gone')); A.changeSettings(S => { S.theme = 'light'; }); A.changeProjects(p => p.push({ id: 'proj-1', name: 'Garden' }));
  await A.flush(); A.remove('chat-gone'); await A.flush();
  const s = await ok(p0(api).pull(0));
  assert.deepEqual(Object.keys(s).sort(), ['chats', 'deleted', 'now', 'projects', 'settings']);
  assert.deepEqual(s.chats.map(c => c.data.id), ['chat-keep']); assert.deepEqual(s.deleted, ['chat-gone']);
  await B.init();      // a second browser of the same person takes all of it
  assert.deepEqual(B.chats.map(c => c.id), ['chat-keep']); assert.equal(B.S.theme, 'light'); assert.deepEqual(B.projects, [{ id: 'proj-1', name: 'Garden' }]);
});

pages('Release 1: an unlabelled pull gets "nothing new": no record, no tombstone, no settings and no projects (3.5)', { todo: STEP1 + ': today it gets every record' }, async (t, M) => {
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

test('today: an unlabelled upload is written into the record at once', async t => {
  const api = await apiFor(t), c = chat('chat-1');
  const r = await ok(p0(api).batch({ put: [c] }));
  assert.deepEqual(Object.keys(r), ['revs', 'now']); assert.equal(r.now, r.revs['chat-1']);
  const h = disk(api).chats['chat-1']; assert.equal(h.rev, r.revs['chat-1']); assert.deepEqual(h.data, c);      // a head since step 1 (3.1): rev, data and more
  const { rev, ...index } = disk(api).index; assert.deepEqual(index, { chats: { 'chat-1': r.revs['chat-1'] }, deleted: {} }); assert.equal(rev, r.revs['chat-1']);      // rev: the counter of the account, at its last change (3.2 nextRev)
  assert.deepEqual(disk(api).legacy, []);
});

test('Release 1: an unlabelled upload becomes a proposal answered as done, and the record does not change (3.5)', { todo: STEP1 + ': today it is written into the record' }, async t => {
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

test('today: an unlabelled delete removes the file of the chat and leaves a tombstone', async t => {
  const api = await apiFor(t);
  const put = await ok(p0(api).batch({ put: [chat('chat-1'), chat('chat-2')] })), del = await ok(p0(api).batch({ del: ['chat-1'] }));
  assert.ok(del.revs['chat-1'] > put.revs['chat-1']);
  assert.deepEqual(Object.keys(disk(api).chats), ['chat-2']);
  assert.deepEqual(disk(api).index.deleted, { 'chat-1': del.revs['chat-1'] });
});

test('Release 1: an unlabelled delete is not carried out; it becomes a proposal and the chat stays (3.5, H1)', { todo: STEP1 + ': today the chat is deleted' }, async t => {
  const api = await apiFor(t), tab = p1(api);
  await p1put(tab, chat('chat-1')); await p1put(tab, chat('chat-2'));
  const before = records(api);
  for (let i = 0; i < 2; i++) assert.deepEqual((await ok(p0(api).batch({ del: ['chat-1'] }))).revs, {});      // sent twice, as a page that heard "done" never does, but kept once
  assert.deepEqual(records(api), before);
  assert.deepEqual(disk(api).legacy.map(p => [p.kind, p.id, p.sha]), [['del', 'chat-1', 'chat-1']]);
  assert.deepEqual((await ok(tab.pull(0))).deleted, []);
});

test('today: unlabelled settings and projects replace the stored ones', async t => {
  const api = await apiFor(t);
  const a = await ok(p0(api).settings({ theme: 'light' })), b = await ok(p0(api).projects([{ id: 'proj-1', name: 'Garden' }]));
  assert.ok(a.rev && b.rev > a.rev);
  const c = await ok(p0(api).settings({ theme: 'dark' }));
  assert.deepEqual([disk(api).settings.rev, disk(api).settings.data], [c.rev, { theme: 'dark' }]); assert.deepEqual([disk(api).projects.rev, disk(api).projects.data], [b.rev, [{ id: 'proj-1', name: 'Garden' }]]);      // heads since step 1 (3.1)
});

test('Release 1: unlabelled settings and projects become proposals, answered with the revision the server holds (3.5)', { todo: STEP1 + ': today they replace the stored ones' }, async t => {
  const api = await apiFor(t), tab = p1(api);
  const rs = (await ok(tab.settings({ base: 0, data: { theme: 'light', system: 'Be brief.' } }))).rev, rp = (await ok(tab.projects({ base: 0, data: [{ id: 'proj-1', name: 'Garden' }] }))).rev;
  const before = records(api);
  assert.deepEqual(await ok(p0(api).settings({ theme: 'dark', system: 'Be brief.', skills: [{ id: 'sk-1', name: 'Mine' }] })), { rev: rs });
  assert.deepEqual(await ok(p0(api).projects([{ id: 'proj-2', name: 'Kitchen' }])), { rev: rp });
  assert.deepEqual(records(api), before);
  assert.deepEqual(disk(api).legacy.map(p => p.kind).sort(), ['projects', 'settings']);
  assert.deepEqual(disk(api).legacy.find(p => p.kind === 'projects').data, [{ id: 'proj-2', name: 'Kitchen' }]);
});

pages('today: of two pages that change the same chat, the one that uploads last replaces the other', async (t, M) => {
  const api = await apiFor(t), A = device(M, api), B = device(M, api);
  await A.init(); A.addChat(chat('chat-1', ['q', 'a'])); await A.flush(); await B.init(); await B.flush();
  A.say('chat-1', 'written on the laptop'); await A.flush();
  B.say('chat-1', 'written on the phone'); await B.flush();      // the phone pushes before it pulls: it sends its own copy
  const s = await ok(p0(api).pull(0));
  assert.equal(texts(s.chats[0].data), 'q / a / written on the phone');
});

pages('Release 1: two old pages that change the same chat both become proposals; the record keeps what it had (chat-overwrite-two-devices)', { todo: STEP1 + ': today the last upload replaces the other' }, async (t, M) => {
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

test('today: an upload of a chat that the record already holds is written again, under a new revision', async t => {
  const api = await apiFor(t), c = chat('chat-1');
  const a = await ok(p0(api).batch({ put: [c] })), b = await ok(p0(api).batch({ put: [c] }));
  assert.ok(b.revs['chat-1'] > a.revs['chat-1']);
});

test('Release 1: an unlabelled upload that brings nothing new is dropped: a version the record had, or the same proposal again (3.5)', { todo: STEP1 + ': today every upload is written' }, async t => {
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

test('today: GET /api/me names the address', async t => {
  const api = await apiFor(t);
  assert.deepEqual(await ok(call(api, 'GET', '/api/me')), { email: EMAIL });
});

test('Release 1: GET /api/me also says which sync, the limits, the lock and the plain trash (3.3)', { todo: STEP1 + ': today it names the address only' }, async t => {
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
pages('today: a page that turns encryption on sets the account\'s lock, and a page without it drops its copy and asks for the passphrase', async (t, M) => {
  const api = await apiFor(t), A = device(M, api), B = device(M, api);
  await A.init(); A.addChat(chat('chat-1')); await A.flush(); await B.init(); await B.flush();
  await A.lockOn(PASS); await A.flush();
  assert.equal(disk(api).settings.data.lock.salt, A.S.lock.salt);
  assert.ok(disk(api).chats['chat-1'].data.enc, 'the chat is stored sealed');
  await B.round();
  assert.deepEqual(B.chats, []); assert.equal(B.state, 'locked'); assert.ok(B.events.includes('passphrase-needed'));
});

pages(m => m.page === 'ed2a796'
  ? 'today: a page that did not see the lock uploads its changed settings and its chats readable, and the account\'s lock is gone (lock-dropped-by-stale-device)'
  : 'today: a page that did not see the lock takes it before it sends its changed settings, asks for the passphrase, and what it changed offline is gone (lock-dropped-by-stale-device)', async (t, M, m) => {
  const api = await apiFor(t), A = device(M, api), B = device(M, api);
  await A.init(); A.addChat(chat('chat-1')); await A.flush(); await B.init(); await B.flush();
  B.changeSettings(S => { S.theme = 'light'; }); B.say('chat-1', 'written offline');      // B is offline: its push waits
  await A.lockOn(PASS); await A.flush();
  const sent = B.log.length;
  await B.flush();                                                                           // B is back and pushes first
  if (m.page === 'ed2a796') {
    assert.equal(disk(api).settings.data.lock, undefined, 'the lock is gone from the account');
    assert.equal(texts(disk(api).chats['chat-1'].data), 'Hello / Hi there / written offline', 'and the chat is readable on the server');
    return;
  }
  // bae6b0b: a push of changed settings takes the news first (core/sync.js push); the lock moved, so the page relocks.
  assert.deepEqual(B.log.slice(sent).map(l => l.method + ' ' + l.path.split('?')[0]), ['GET /sync'], 'B sent nothing');
  assert.equal(disk(api).settings.data.lock.salt, A.S.lock.salt, 'the lock stays on the account');
  assert.ok(disk(api).chats['chat-1'].data.enc, 'and the chat stays sealed');
  assert.equal(B.state, 'locked'); assert.deepEqual(B.chats, []); assert.ok(B.events.includes('passphrase-needed'));
  await B.unlock(PASS); await B.flush();
  assert.equal(B.state, 'ok');
  assert.equal(texts(B.chat('chat-1')), 'Hello / Hi there', 'the line written offline is gone');
  assert.equal(B.S.theme, 'dark', 'and so is the theme chosen offline');
});

pages('today: a page that did not see the lock and changed only a chat uploads that chat readable under the lock; a page with the lock seals it again when it pulls it (lock-dropped-by-stale-device)', async (t, M) => {
  const api = await apiFor(t), A = device(M, api), B = device(M, api);
  await A.init(); A.addChat(chat('chat-1')); await A.flush(); await B.init(); await B.flush();
  B.say('chat-1', 'written offline');                                                        // B is offline: its push waits
  await A.lockOn(PASS); await A.flush();
  await B.flush();                                                                           // its settings did not change: no news first
  assert.equal(disk(api).settings.data.lock.salt, A.S.lock.salt, 'the lock stays on the account');
  assert.equal(texts(disk(api).chats['chat-1'].data), 'Hello / Hi there / written offline', 'but the chat is readable on the server');
  await B.round();
  assert.equal(B.state, 'locked'); assert.deepEqual(B.chats, []);
  await A.round();                                                                           // a readable chat under the lock is not counted as sent
  assert.equal(texts(await M.unseal(disk(api).chats['chat-1'].data.enc, A.vaultKey)), 'Hello / Hi there / written offline');
});

pages('today: under a lock, the page uploads each chat as { id, updatedAt, enc }, its projects as { enc }, and its settings with the lock, the vault and no secret readable', async (t, M, m) => {
  const api = await apiFor(t), A = device(M, api);
  await A.init(); A.addChat(chat('chat-1')); await A.flush();
  await A.lockOn(PASS); await A.flush();
  A.changeSettings(S => { S.keys = { openai: 'sk-pretend-for-tests' }; S.localKey = 'pretend-local-key'; });
  A.say('chat-1', 'written under the lock'); A.addChat(chat('chat-2')); await A.flush();
  assert.equal(A.state, 'ok');
  const d = disk(api), s = d.settings.data;
  for (const id of ['chat-1', 'chat-2']) assert.deepEqual(Object.keys(d.chats[id].data), ['id', 'updatedAt', 'enc'], id + ': no k, the page of today sends none');
  assert.equal(texts(await M.unseal(d.chats['chat-1'].data.enc, A.vaultKey)), 'Hello / Hi there / written under the lock');
  assert.deepEqual(Object.keys(d.projects.data), ['enc']);
  assert.equal(s.lock.salt, A.S.lock.salt); assert.deepEqual(s.keys, {}); assert.equal(s.localKey, '');
  assert.ok(!JSON.stringify(d).includes('sk-pretend-for-tests') && !JSON.stringify(d).includes('pretend-local-key'), 'no secret readable on the server');
  const vault = await M.unseal(s.vault, A.vaultKey);
  assert.deepEqual(vault.keys, { openai: 'sk-pretend-for-tests' }); assert.equal(vault.localKey, 'pretend-local-key');
  // bae6b0b also seals the address of the local model, and the names of the mask, the saved passwords and the added
  // AIs when the settings have them (core/secrets.js secretsIn); a new browser's settings have none of those three.
  assert.deepEqual(Object.keys(vault).sort(), { ed2a796: ['connectors', 'keys', 'localKey', 'memory'],
    bae6b0b: ['connectors', 'keys', 'localKey', 'localUrl', 'memory'] }[m.page], 'what the vault of the settings holds');
});

pages(m => m.page === 'ed2a796'
  ? 'today: under a lock, a chat of 300 KB cannot be sealed: the page says Offline, tries again every 20 seconds, and the chat never goes up'
  : 'today: under a lock, a chat of 300 KB goes up sealed', async (t, M, m) => {
  const api = await apiFor(t), A = device(M, api), big = chat('chat-big', ['x'.repeat(300 * 1024)]);
  await A.init(); await A.lockOn(PASS); await A.flush();
  // The page of ed2a796 turns bytes into base64 with String.fromCharCode(...bytes), which throws for more than about
  // 125 KB. Its saveVault catches that and says storage is full (core/vault.js); its model does not catch it, so the
  // chat goes into the list here as it stands after that notice, and the push is asked for.
  if (m.page === 'ed2a796') { A.chats.unshift(big); A.schedule(); } else A.addChat(big);
  await A.flush();
  if (m.page === 'ed2a796') {
    for (let i = 0; i < 2; i++) {
      assert.equal(A.state, 'offline'); assert.equal(A.due.ms, 20000); assert.match(String(A.error), /RangeError/);
      await A.flush();
    }
    assert.equal(disk(api).chats['chat-big'], undefined);
    return;
  }
  assert.equal(A.state, 'ok');
  assert.deepEqual(await M.unseal(disk(api).chats['chat-big'].data.enc, A.vaultKey), big);
});

pages(m => `today: told that encryption went off elsewhere, a page with the lock follows; one whose settings changed meanwhile ${m.page === 'ed2a796'
  ? 'keeps them and puts its lock back on the account, and the pages that followed drop their copy and ask for the passphrase'
  : 'follows too, and what it changed is lost'}`, async (t, M, m) => {
  const api = await apiFor(t), A = device(M, api), B = device(M, api), C = device(M, api);
  await A.init(); A.addChat(chat('chat-1')); await A.flush();
  await A.lockOn(PASS); await A.flush();
  const salt = A.S.lock.salt;
  for (const d of [B, C]) {
    await d.init(); assert.equal(d.state, 'locked');
    await d.unlock(PASS); await d.flush();
    assert.deepEqual(d.chats.map(c => c.id), ['chat-1']); assert.equal(d.state, 'ok');
  }
  C.changeSettings(S => { S.theme = 'light'; });                                             // C is offline: its push waits
  A.lockOff(); await A.flush();
  assert.equal(disk(api).settings.data.lock, undefined, 'encryption is off');
  await B.round();                                                                           // B changed nothing: it follows
  assert.equal(B.S.lock, undefined); assert.equal(B.vaultKey, null); assert.deepEqual(B.chats.map(c => c.id), ['chat-1']);
  assert.deepEqual(JSON.parse(B.store.getItem(`sleutel.u.${EMAIL}.chats.v1`)).map(c => c.id), ['chat-1'], 'its chats are kept readable');
  await C.flush();                                                                           // C is back and pushes
  if (m.page === 'ed2a796') {
    assert.equal(disk(api).settings.data.lock.salt, salt, 'the lock is back on the account');
    assert.equal(disk(api).settings.data.theme, 'light');
    for (const d of [A, B]) { await d.round(); assert.equal(d.state, 'locked'); assert.deepEqual(d.chats, []); }
    return;
  }
  // bae6b0b: a push of changed settings takes the news first; the lock moved, so the verdict is mix, not keep.
  assert.equal(disk(api).settings.data.lock, undefined, 'the account stays without a lock');
  assert.equal(C.S.lock, undefined); assert.ok(C.events.includes('encryption-off-elsewhere'));
  assert.equal(C.S.theme, 'dark', 'the theme changed here is lost'); assert.equal(disk(api).settings.data.theme, 'dark');
  assert.equal(texts(disk(api).chats['chat-1'].data), 'Hello / Hi there', 'the chat is readable on the server');
});

test('Release 1: under a lock, an unlabelled lock change, plain settings or a plain chat get 401 and change nothing (3.3 lockGuardP0, envelopeOk)', { todo: STEP1 + ': today all of it is stored' }, async t => {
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

pages('Release 1: under a lock, the sealed chats a page of today sends as { id, updatedAt, enc } pass envelopeOk and become proposals with k, the lock they were sealed under; the record does not change (3.3, 3.5)', { todo: STEP1 + ': today the sealed chat is written into the record' }, async (t, M) => {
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

pages('Release 1: a page of today that turns encryption on gets 401: it says the session ended, tries nothing again, and keeps every chat in its vault, also after a reload (3.3 lockGuardP0)', { todo: STEP1 + ': today the lock is taken' }, async (t, M, m) => {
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

pages('Release 1: a page of today that did not see the lock gets 401 for its readable chat and for its settings, says the session ended, and keeps its work (3.3 lockGuardP0, envelopeOk; lock-dropped-by-stale-device)', { todo: STEP1 + ': today its readable upload is stored under the lock' }, async (t, M) => {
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
pages('today: a page whose store lost chats deletes them on the server and puts its older copy over the newer one', async (t, M) => {
  const api = await apiFor(t), { again } = await staleStorePage(M, api);
  assert.deepEqual(again.chats.map(c => c.id), ['chat-old'], 'after the reload the store had only the old list');
  const s = await ok(p0(api).pull(0));
  assert.deepEqual(s.chats.map(c => c.data.id), ['chat-old']); assert.deepEqual(s.deleted.sort(), ['chat-new-1', 'chat-new-2', 'chat-new-3']);
  assert.equal(texts(s.chats[0].data), 'q / a', 'the continued chat was put back');
});

pages('Release 1: a page of today whose store lost chats deletes nothing on the server and puts no old copy over a newer one (3.5, H1)', { todo: STEP1 + ': today three chats are deleted and one is put back' }, async (t, M) => {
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

test('Release 1: a labelled put or delete on an old base gets a conflict and changes nothing (3.3 applyPut, applyDelete)', { todo: STEP1 + ': today there is no base' }, async t => {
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

test('Release 1: data equal to the stored data writes nothing and keeps its revision (3.2 applyPut)', { todo: STEP1 }, async t => {
  const api = await apiFor(t), tab = p1(api), c = chat('chat-1');
  const r = await p1put(tab, c), file = path.join(api.user, 'chats', 'chat-1.json'), mtime = fs.statSync(file).mtimeMs;
  assert.deepEqual((await ok(tab.batch({ put: [c], base: { 'chat-1': r } }))).revs, { 'chat-1': r });
  assert.equal(fs.statSync(file).mtimeMs, mtime);
});

test('Release 1: settings and projects take a base too; an old one gets 409 conflict with the revision (3.3)', { todo: STEP1 }, async t => {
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

test('Release 1: a labelled pull sends a tab its own writes as "same", without the data (3.3, own-push-echo)', { todo: STEP1 }, async t => {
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

test('Release 1: ids= brings those records whatever since is, always with data, settings and projects by name; list=1 lists every id (3.3)', { todo: STEP1 }, async t => {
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

test('Release 1: a labelled pull comes in pages of 16 MB, in rising revisions, with at least one record a page (3.3 pageOf)', { todo: STEP1 + ': today one answer holds everything' }, async t => {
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

test('Release 1: boot is the start of the API process; it changes with a restart (3.3)', { todo: STEP1 }, async t => {
  const api = await apiFor(t), tab = p1(api);
  const a = (await ok(tab.pull(0))).boot, b = (await ok(tab.pull(0))).boot;
  assert.equal(a, b); assert.ok(a > 0);
  await api.restart();
  assert.notEqual((await ok(tab.pull(0))).boot, a);
});

/* ---- the lock, with the page of Release 1 ---- */
test('Release 1: a labelled lock change needs its word; with an old page about it needs force; then old pages get 401 everywhere (3.3 lockGuardP1)', { todo: STEP1 + ': today any settings upload changes the lock' }, async t => {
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

test('Release 1: a lock change waits while proposals with content wait; the page merges them first (3.3)', { todo: STEP1 }, async t => {
  const api = await apiFor(t, { env: {} }), tab = p1(api), { lock, key } = await lockFor('correct horse battery');
  await ok(p0(api).batch({ put: [chat('chat-old-page')] }));
  const r = await tab.settings({ base: 0, data: { theme: 'dark', lock, vault: await P0.seal({ keys: {} }, key), keys: {} }, lock: 'on', force: true });
  assert.equal(r.status, 409); assert.deepEqual(r.json, { error: 'proposals', n: 1 });
});

test('Release 1: proposals are merged by the page and removed only when a later batch names them done (3.5, 5.12)', { todo: STEP1 }, async t => {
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

test('Release 1: with SYNC_OLD=closed every unlabelled request gets 401 (3.7)', { todo: STEP1 }, async t => {
  const api = await apiFor(t, { env: { SYNC_OLD: 'closed' } });
  assert.deepEqual((await Promise.all([p0(api).pull(0), p0(api).batch({ put: [chat('chat-1')] }), p0(api).settings({ theme: 'light' }), p0(api).projects([])])).map(r => r.status), [401, 401, 401, 401], 'the pull, the batch, the settings and the projects (all four awaited, so none ends after the test)');
  assert.equal((await p1(api).pull(0)).status, 409, 'and a labelled one hears that the account moved on (sync2)');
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

test('Release 1: two labelled batches that overlap, one with a slow body, both arrive, and the delete of the other stays (index-race)', { todo: STEP1 + ': today there is no labelled pull (both uploads arrive: today\'s /batch reads the index once its body is in)' }, async t => {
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

test('Release 1: two unlabelled batches that overlap both become proposals, and neither is lost (index-race)', { todo: STEP1 + ': today both are written into the records, as no upload becomes a proposal (neither is lost)' }, async t => {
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

test('Release 1: a change in the same millisecond as a labelled sync is in the next sync (index-race)', { todo: STEP1 + ': the change comes in the next sync (today\'s routes do so since the revisions are the account\'s: the test on today\'s routes in section 3.1, 3.2 below), the labelled pull is not there' }, async t => {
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

pages('today: an upload that a task\'s run overtook puts the chat back without the task\'s answer (stale-upload-overwrites)', async (t, M) => {
  const { api, run } = await withTask(t), A = device(M, api);
  await A.init(); A.addChat(chat('chat-task', ['q', 'a'])); await A.flush();
  await run();
  A.say('chat-task', 'a follow-up from the phone'); await A.flush();      // the phone sends its older copy
  const c = (await ok(p0(api).pull(0))).chats.find(x => x.data.id === 'chat-task').data;
  assert.ok(!JSON.stringify(c).includes('the answer of the task'), 'the task\'s answer is gone');
});

test('Release 1: a task that writes while a labelled upload of its chat is on its way: the upload gets a conflict (stale-upload-overwrites, task-result-lost-while-chat-answers)', { todo: STEP1 + ': today the upload writes over the task\'s answer' }, async t => {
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

test('Release 1: an old page\'s upload after a task\'s run is a proposal; the record keeps the task\'s answer (3.6)', { todo: STEP1 + ': today the old page writes over the answer' }, async t => {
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
// 240 MB and came as one answer.
const BOUND_REFUSED = 96 * MB, BOUND_FIRST_SYNC = 128 * MB;
const MEASURE = process.platform === 'linux' ? false : 'the memory of a process is read from /proc';

test('Release 1: a body over 40 MB gets 413, and the API holds no more of it than the limit while it comes in (big-chat-upload-oom)', { skip: MEASURE, todo: STEP1 + ': today the limit is 100 MB and the whole body is parsed' }, async t => {
  const api = await apiFor(t);
  assert.ok(canMeasure(api.pid));
  const body = JSON.stringify({ pv: 1, tab: 'tab-1', put: [chat('chat-big', ['x'.repeat(41 * MB)])], base: {} });
  const m = await peakDuring(api, () => call(api, 'POST', '/api/batch', body));
  assert.equal(m.result.status, 413, m.result.text);
  assert.ok(m.grew < BOUND_REFUSED, `the API grew by ${Math.round(m.grew / MB)} MB`);
  assert.deepEqual(disk(api).chats, {});
  assert.equal((await call(api, 'GET', '/api/me')).status, 200, 'and it is still there');
});

test('Release 1: a chat over 32 MB is refused: a labelled batch says too-big and takes the rest; an unlabelled one skips it and logs it', { todo: STEP1 + ': today any chat under 100 MB is stored' }, async t => {
  const api = await apiFor(t), big = chat('chat-big', ['x'.repeat(33 * MB)]);
  const r = await ok(p1(api).batch({ put: [big, chat('chat-small')], base: {} }));
  assert.deepEqual(r.refused, [{ id: 'chat-big', why: 'too-big' }]); assert.deepEqual(Object.keys(r.revs), ['chat-small']);
  await ok(p0(api).batch({ put: [big] }));
  assert.deepEqual(disk(api).legacy, []);
  assert.match(api.log.join(''), /chat-big/);
});

test('Release 1: the first labelled sync of an 80 MB account comes in pages, and the API holds no more than a few pages at a time (first-sync-oom)', { skip: MEASURE, todo: STEP1 + ': today one answer holds all 80 MB' }, async t => {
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

test('Release 1: a delete moves the record to the trash, and the tombstone is kept for good (3.1)', { todo: STEP1 + ': the trash and the tombstone are there (the test of today\'s routes below), the labelled pull with deleted as [id, rev] is not' }, async t => {
  const api = await apiFor(t), tab = p1(api);
  const r = await p1put(tab, chat('chat-1'));
  const d = (await ok(tab.batch({ del: ['chat-1'], base: { 'chat-1': r } }))).revs['chat-1'];
  const t1 = JSON.parse(fs.readFileSync(path.join(api.user, 'trash', `chat-1@${r}.json`), 'utf8'));
  assert.deepEqual(Object.keys(t1), ['at', 'by', 'rec']); assert.equal(t1.by, 'p1:tab-1'); assert.equal(t1.rec.rev, r); assert.deepEqual(t1.rec.data, chat('chat-1'));
  for (let i = 0; i < 3; i++) await p1put(tab, chat('chat-x' + i));
  await api.restart();
  assert.deepEqual((await ok(tab.pull(0))).deleted, [['chat-1', d]]);
});

test('a chat file the index lacked (POST /batch\'s race) is listed at the first request after a start above every cursor today\'s pages hold: a device that synced before gets it, and the next start lists nothing again (relist)', async t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  folder.today(dir, { chats: [{ rev: 1764000000100, data: chat('chat-listed') }], files: { 'chats/chat-unlisted.json': JSON.stringify({ rev: 1764000000120, data: chat('chat-unlisted') }) } });
  const cursor = 1764000000200;      // a device synced after both files were written: its cursor is the clock then
  const clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-'))), start = clock.set('2030-01-01T00:00:00Z');
  const api = await apiFor(t, { dir, clock });
  assert.deepEqual((await ok(p0(api).pull(cursor))).chats.map(c => c.data.id), ['chat-unlisted'], 'the device that synced before gets it');
  assert.deepEqual((await ok(p0(api).pull(0))).chats.map(c => c.data.id).sort(), ['chat-listed', 'chat-unlisted'], 'a new device gets both');
  const d = disk(api), rev = d.index.chats['chat-unlisted'];
  assert.ok(rev > start, 'above the floor: ' + rev);
  assert.equal(d.chats['chat-unlisted'].rev, rev, 'the record has the revision the index lists'); assert.deepEqual(d.chats['chat-unlisted'].data, chat('chat-unlisted'));
  assert.equal(d.index.chats['chat-listed'], 1764000000100);
  assert.match(api.log.join(''), new RegExp(`listed chat-unlisted at ${rev}, its file at 1764000000120`));
  clock.set(start + 60000);
  const later = await ok(p0(api).pull(0));
  await api.restart();
  assert.deepEqual((await ok(p0(api).pull(later.now))).chats, [], 'nothing is listed again after the next start');
  assert.deepEqual(disk(api).index.chats, d.index.chats);
  assert.equal(api.log.join('').match(/listed chat-unlisted/g).length, 1);
});

test('on today\'s routes a delete moves the record whole to trash/<id>@<rev>.json as { at, by, rec }, and its tombstone is still in the pull after three more writes and a restart (3.1)', async t => {
  const api = await apiFor(t), c = chat('chat-1', ['q', 'a']);
  const r = (await ok(p0(api).batch({ put: [c] }))).revs['chat-1'], file = path.join(api.user, 'chats', 'chat-1.json'), kept = fs.readFileSync(file, 'utf8');
  const d = (await ok(p0(api).batch({ del: ['chat-1'] }))).revs['chat-1'];
  assert.ok(d > r); assert.equal(fs.existsSync(file), false, 'the file of the chat left chats/');
  const text = fs.readFileSync(path.join(api.user, 'trash', `chat-1@${r}.json`), 'utf8'), entry = JSON.parse(text);
  assert.deepEqual(Object.keys(entry), ['at', 'by', 'rec']); assert.match(entry.by, /^p0:[0-9a-f]{12}$/); assert.ok(entry.at > 0);
  assert.equal(text, `{"at":${entry.at},"by":${JSON.stringify(entry.by)},"rec":${kept}}`, 'the record whole, byte for byte');
  for (let i = 0; i < 3; i++) await ok(p0(api).batch({ put: [chat('chat-x' + i)] }));
  await api.restart();
  assert.deepEqual((await ok(p0(api).pull(0))).deleted, ['chat-1']); assert.deepEqual(disk(api).index.deleted, { 'chat-1': d });
  assert.deepEqual(disk(api).trash, [`chat-1@${r}.json`]);
});

test('on today\'s routes the first request after a start, a pull, repairs what a crash left: never a tombstone for a missing file; its now is the revision of the account, so a write in the same millisecond comes in the next pull (3.2, index-race)', async t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  const user = folder.today(dir, { chats: [{ rev: 100, data: chat('chat-ok') }, { rev: 150, data: chat('chat-moved') }],
    files: { 'chats/chat-unlisted.json': JSON.stringify({ rev: 120, data: chat('chat-unlisted') }), 'trash/chat-trashed@170.json': JSON.stringify({ at: 1, by: 'p0:0123456789ab', rec: { rev: 170, data: chat('chat-trashed') } }) } });
  const idx = JSON.parse(fs.readFileSync(path.join(user, 'index.json'), 'utf8'));
  Object.assign(idx.chats, { 'chat-moved': 130, 'chat-lost': 160, 'chat-trashed': 170 });      // an index write that did not happen, a file that is gone, a delete cut short
  fs.writeFileSync(path.join(user, 'index.json'), JSON.stringify(idx));
  const clock = makeClock(fs.mkdtempSync(path.join(tmp, 'clock-'))), at = clock.set('2030-01-01T00:00:00Z');      // the clock stands still from here
  const api = await apiFor(t, { dir, clock });
  const s = await ok(p0(api).pull(0)), d = disk(api);
  assert.deepEqual(s.chats.map(c => c.data.id).sort(), ['chat-moved', 'chat-ok', 'chat-unlisted']); assert.deepEqual(s.deleted, ['chat-trashed']);
  assert.ok(d.index.rev >= at, 'the revision floor: at least the clock of the first request');
  assert.equal(d.index.chats['chat-ok'], 100);
  for (const id of ['chat-moved', 'chat-unlisted']) { assert.ok(d.index.chats[id] > at, id); assert.equal(d.chats[id].rev, d.index.chats[id], id); }
  assert.ok(d.index.deleted['chat-trashed'] > at); assert.equal(d.index.chats['chat-lost'], undefined); assert.equal(d.index.deleted['chat-lost'], undefined, 'a missing file is no delete');
  assert.match(api.log.join(''), /lost chat-lost/);
  assert.equal(s.now, d.index.rev, 'the cursor is the revision of the account, not the clock');
  const w = (await ok(p0(api).batch({ put: [chat('chat-same-ms')] }))).revs['chat-same-ms'];
  assert.ok(w > s.now, `${w} > ${s.now}`);
  assert.deepEqual((await ok(p0(api).pull(s.now))).chats.map(c => c.data.id), ['chat-same-ms']);
});

test('Release 1: the first request of an account after a start repairs what a crash left, and never writes a tombstone for a missing file (3.2 repairPlan)', { todo: STEP1 + ': the repair is there (the test of today\'s routes above), the labelled pull with list=1 is not' }, async t => {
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
// Each version comes with its page: main and the base of the sync package with the page of ed2a796, solid with bae6b0b's.
const pageOf = page => MODELS.find(m => m.page === page).M;
for (const [name, ref, page] of [['main as it runs today', OLD.main, 'ed2a796'], ['the base of the sync package', OLD.base, 'ed2a796'], ['solid, the base of the server part', OLD.solid, 'bae6b0b']]) {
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

for (const [name, ref, page] of [['main', OLD.main, 'ed2a796'], ['solid', OLD.solid, 'bae6b0b']]) test(`rollback: a folder that Release 1 wrote is served by the version before (${name}, ${ref}), and Release 1 takes it back with what the old API wrote (7.7) [page ${page}]`, { skip: available(ref) || false, todo: STEP1 + ': today the folder is in the layout of the version before' }, async t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  let api = await apiFor(t, { dir }); const tab = p1(api);
  const r = await p1put(tab, chat('chat-live', ['q', 'a']));
  await p1put(tab, chat('chat-live', ['q', 'a', 'more']), r);
  const g = await p1put(tab, chat('chat-gone'));
  await ok(tab.batch({ del: ['chat-gone'], base: { 'chat-gone': g } }));
  await ok(p0(api).batch({ put: [chat('chat-live', ['q', 'a', 'from an old page'])] }));
  const cursor = (await ok(tab.pull(0))).now;
  await api.stop();
  assert.ok(fs.existsSync(path.join(api.user, 'trash')) && fs.existsSync(path.join(api.user, 'legacy')), 'the folder is in the layout of Release 1');
  const old = await startOld({ ref, dir }); t.after(() => old.stop());
  const dev = new (pageOf(page).P0Device)({ url: old.url, account: EMAIL });
  await dev.init();
  assert.deepEqual(dev.chats.map(c => texts(c)), ['q / a / more']);
  dev.addChat(chat('chat-during-rollback')); await dev.flush();
  await old.stop();
  api = await apiFor(t, { dir });
  const back = await ok(p1(api, 'tab-2').pull(cursor));
  assert.deepEqual(back.chats.map(c => c.id), ['chat-during-rollback'], 'what the old API wrote comes after the cursor');
  assert.equal((await ok(p1(api, 'tab-2').pull(0))).legacy, 1, 'the proposal waits for the next merge');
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
