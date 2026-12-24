'use strict';
// The routes of version 2 of sync, seen from outside (SYNC-DESIGN 3.4, and its list 9.3 for sync-v2.test.js). Of
// step 3 only the trash is built in Release 1, for the page of Release 1 (backlog feature:SYNC:trash.trash-routes):
//   GET /api/v2/trash                    → {items: [{tid, id, rev, by, at, size, k}]}, newest first
//   POST /api/v2/trash/fetch {tids, max} → {items: [{tid, id, rev, k, data}], left}: up to max bytes, at least one
//   POST /api/v2/trash/drop {tids}       → {ok: true}: those entries go for good
// and the clean-up: what was deleted TRASH_DAYS ago (60) goes, and past TRASH_MAX_MB (1024) the oldest go first
// (sync-rules trashDue), at the start and at most once an hour from the API's 30-second interval, also with
// NO_SCHEDULER set. A tid is <id>@<rev>, the name of the entry in trash/ (3.1): the chat's id and the revision of the
// version that was deleted. A restore needs no route of its own: the page fetches the entry and puts it back with a
// labelled batch on the chat's tombstone (base: the revision of its delete), or as a new chat.
// By the plan's decision (design gap a) these routes are served to every signed-in account, outside SYNC_V2 too, and
// never set idx.v2: /api/me still says sync: 1, and every other path of version 2 is 404. The rest of this list (pull,
// fetch, push, the lock route, list, the proposal routes, accounts on version 2) comes with step 3.
//   node --test api/test/sync-v2.test.js
// Every test starts an API of its own on a data folder of its own (test/helpers/api-proc.js), signed in as one person.
// First run, 24 December 2026 (step S2 of the sync server part): every test failed on the code before it (404 for
// every route of the trash, and no clean-up).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { pathToFileURL } = require('url');
const { startApi, call, makeClock, ownerOf, peakDuring, canMeasure, EMAIL } = require('../../test/helpers/api-proc');
const folder = require('../../test/helpers/data-folder');

const MB = 1024 * 1024, DAY = 86400e3, T = Date.parse('2030-01-01T00:00:00Z');
const PASS = 'correct horse battery';
let P0, tmp;      // P0: the model of today's page, for its seal

/* ---------------- helpers ---------------- */
async function apiFor(t, { env = {}, dir, clock } = {}) {
  const api = await startApi({ dir: dir || fs.mkdtempSync(path.join(tmp, 'data-')), env, clock });
  t.after(() => api.stop());
  return api;
}
const clockFor = () => makeClock(fs.mkdtempSync(path.join(tmp, 'clock-')));
const ok = async answer => { const r = await answer; assert.equal(r.status, 200, r.text); return r.json; };
const chat = (id, text = 'Hello ' + id) => ({ id, title: 'Chat ' + id, createdAt: 1764000000000, updatedAt: 1764000000000, messages: [{ role: 'user', content: [{ type: 'text', text }] }] });
const sha = data => crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16);
// The page of Release 1: every request labelled with pv: 1 and the id of its tab.
const p1 = (api, tab = 'tab-1') => ({
  pull: (since = 0, more = '') => call(api, 'GET', `/api/sync?since=${since}&pv=1&tab=${tab}${more}`),
  batch: body => call(api, 'POST', '/api/batch', { pv: 1, tab, ...body }),
  settings: body => call(api, 'PUT', '/api/settings', { pv: 1, tab, ...body }),
});
// A chat put by tab on base (0: new), then deleted on the revision it got: gives both revisions.
async function putThenDelete(tab, c, base = 0) {
  const rev = (await ok(tab.batch({ put: [c], base: { [c.id]: base } }))).revs[c.id];
  assert.ok(rev, 'stored');
  const tomb = (await ok(tab.batch({ del: [c.id], base: { [c.id]: rev } }))).revs[c.id];
  assert.ok(tomb > rev, 'deleted');
  return { rev, tomb };
}
// The routes of the trash.
const trash = api => ({
  list: () => call(api, 'GET', '/api/v2/trash'),
  fetch: body => call(api, 'POST', '/api/v2/trash/fetch', body),
  drop: body => call(api, 'POST', '/api/v2/trash/drop', body),
});
const tids = async api => (await ok(trash(api).list())).items.map(i => i.tid);
const disk = api => folder.read(api.user);
const entryFile = (api, tid) => path.join(api.user, 'trash', tid + '.json');
async function lockFor(pass, salt = P0.b64(crypto.getRandomValues(new Uint8Array(16)))) {
  const key = await P0.deriveKey(pass, salt);
  return { key, lock: { salt, check: await P0.seal({ ok: true }, key) }, fp: salt };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 10000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(50); }
}

// The clean-up from the 30-second interval (not only at a start) takes half a minute to show: its API is started before
// the other tests, and the last test looks at what it did meanwhile.
let interval = null;
async function intervalCase() {
  const clock = clockFor(), at = clock.set(T);
  const api = await startApi({ dir: fs.mkdtempSync(path.join(tmp, 'data-')), clock, env: { NO_SCHEDULER: '1' } });
  try {
    const tab = p1(api), { rev } = await putThenDelete(tab, chat('chat-interval'));
    const before = await tids(api);
    clock.set(at + 61 * DAY);      // the entry falls due while the API runs
    const started = Date.now();
    await until(async () => !(await tids(api)).length, 'the clean-up of the interval', 45000);
    return { before, rev, waited: Date.now() - started, log: api.log.join(''), left: fs.readdirSync(path.join(api.user, 'trash')) };
  } finally { await api.stop(); }
}

before(async () => {
  P0 = await import(pathToFileURL(path.join(__dirname, '..', '..', 'test', 'helpers', 'p0-model.mjs')).href);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-sync-v2-'));
  interval = intervalCase().then(v => ({ v }), e => ({ e }));
});
after(async () => { if (interval) await interval; if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

/* ---------------- the trash routes ---------------- */

test('GET /api/v2/trash lists a chat a labelled batch deleted: tid <id>@<rev>, id, rev, by (the tab that deleted it), at (when), size (the bytes of its entry), k; newest first', async t => {
  const clock = clockFor(), api = await apiFor(t, { clock }), tab = p1(api), other = p1(api, 'tab-2');
  clock.set(T);
  assert.deepEqual(await ok(trash(api).list()), { items: [] }, 'nothing deleted yet');
  const one = await ok(tab.batch({ put: [chat('chat-1'), chat('chat-2')] }));
  const r1 = one.revs['chat-1'], r2 = one.revs['chat-2'];
  clock.set(T + 60e3); await ok(tab.batch({ del: ['chat-1'], base: { 'chat-1': r1 } }));
  clock.set(T + 120e3); await ok(other.batch({ del: ['chat-2'], base: { 'chat-2': r2 } }));
  const size = tid => fs.statSync(entryFile(api, tid)).size;
  assert.deepEqual(await ok(trash(api).list()), { items: [
    { tid: `chat-2@${r2}`, id: 'chat-2', rev: r2, by: 'p1:tab-2', at: T + 120e3, size: size(`chat-2@${r2}`), k: '' },
    { tid: `chat-1@${r1}`, id: 'chat-1', rev: r1, by: 'p1:tab-1', at: T + 60e3, size: size(`chat-1@${r1}`), k: '' },
  ] });
  assert.deepEqual(disk(api).trash, [`chat-1@${r1}.json`, `chat-2@${r2}.json`], 'a tid is the name of its entry');
});

test('POST /api/v2/trash/fetch gives each entry as the chat was when it was deleted, in the order asked, up to max bytes and always one; left names the rest; max is at most PAGE_MB', async t => {
  const api = await apiFor(t, { env: { PAGE_MB: '1' } }), tab = p1(api), big = id => chat(id, id + ' ' + 'x'.repeat(400 * 1024));
  const names = [];
  for (const id of ['chat-a', 'chat-b', 'chat-c']) { const { rev } = await putThenDelete(tab, big(id)); names.push(`${id}@${rev}`); }
  const [a, b, c] = names, f = trash(api);
  assert.deepEqual(await ok(f.fetch({ tids: [b], max: 1 })), { items: [{ tid: b, id: 'chat-b', rev: Number(b.split('@')[1]), k: '', data: big('chat-b') }], left: [] }, 'one over max still comes');
  const first = await ok(f.fetch({ tids: [c, a, b], max: 1 }));
  assert.deepEqual([first.items.map(i => i.tid), first.left], [[c], [a, b]], 'in the order asked; the rest is left');
  const rest = await ok(f.fetch({ tids: first.left }));
  assert.deepEqual([rest.items.map(i => i.tid), rest.left], [[a, b], []], 'no max: PAGE_MB (1 MB here), two of 400 KB');
  assert.deepEqual(rest.items.map(i => i.data), [big('chat-a'), big('chat-b')]);
  const capped = await ok(f.fetch({ tids: names, max: 100 * MB }));
  assert.deepEqual([capped.items.length, capped.left], [2, [c]], 'a larger max is PAGE_MB: the API holds about a page at a time');
  assert.deepEqual(await ok(f.fetch({ tids: ['chat-gone@123', a], max: 1 })), { items: [{ tid: a, id: 'chat-a', rev: Number(a.split('@')[1]), k: '', data: big('chat-a') }], left: [] }, 'an entry not in the trash is in neither list');
});

test('a restore: the page fetches the entry and puts it back on the chat\'s tombstone; the chat is back on its id with its history (hist and shas go on from the version in the trash), and the entry stays until it is deleted for good', async t => {
  const api = await apiFor(t), tab = p1(api), other = p1(api, 'tab-2');
  const v1 = chat('chat-r', 'first'), v2 = chat('chat-r', 'second');
  const r1 = (await ok(tab.batch({ put: [v1] }))).revs['chat-r'];
  const r2 = (await ok(tab.batch({ put: [v2], base: { 'chat-r': r1 } }))).revs['chat-r'];
  const d = (await ok(tab.batch({ del: ['chat-r'], base: { 'chat-r': r2 } }))).revs['chat-r'];
  const tid = `chat-r@${r2}`;
  assert.deepEqual(await tids(api), [tid]);
  const { items } = await ok(trash(api).fetch({ tids: [tid] }));
  assert.deepEqual(items, [{ tid, id: 'chat-r', rev: r2, k: '', data: v2 }]);
  // a put on a base that is not the tombstone's is a conflict that names it (gone): the page takes that base
  assert.deepEqual(await ok(tab.batch({ put: [items[0].data], base: { 'chat-r': 0 } })), { revs: {}, conflicts: [{ id: 'chat-r', rev: d, gone: true }], refused: [], now: d });
  const back = await ok(tab.batch({ put: [items[0].data], base: { 'chat-r': d } }));
  const r3 = back.revs['chat-r'];
  assert.ok(r3 > d);
  const pulled = await ok(other.pull(0));
  assert.deepEqual(pulled.chats, [{ id: 'chat-r', rev: r3, k: '', hist: [[d, ''], [r1, '']], data: v2 }], 'live again, its hist going on');
  assert.deepEqual(pulled.deleted, [], 'the tombstone is gone');
  assert.deepEqual(disk(api).chats['chat-r'].shas, [sha(v2), sha(v2), sha(v1)]);
  assert.deepEqual(await tids(api), [tid], 'the entry stays: the person deletes it for good, or the clean-up does');
  // as a new chat: another id, base 0
  const copy = { ...items[0].data, id: 'chat-r-copy' };
  assert.ok((await ok(tab.batch({ put: [copy], base: { 'chat-r-copy': 0 } }))).revs['chat-r-copy'] > r3);
});

test('POST /api/v2/trash/drop deletes entries for good: gone from the list and the disk, also after a restart; the tombstone stays; the files the server kept for the chat go as after its delete', async t => {
  const api = await apiFor(t, { env: { FILES_GRACE_DAYS: '0', FILES_MIN_FREE_MB: '0' } }), tab = p1(api), FID = 'Fid0000000000000000001';
  const rev = (await ok(tab.batch({ put: [chat('chat-f')] }))).revs['chat-f'];
  const bytes = Buffer.alloc(1000, 7), h = crypto.createHash('sha256').update(bytes).digest('hex');
  assert.equal((await call(api, 'PUT', `/api/files/chat-f/${FID}`, { size: bytes.length, part: 65536 })).status, 201);
  const part = await fetch(`${api.url}/api/files/chat-f/${FID}/0`, { method: 'PUT', body: bytes, headers: { 'content-type': 'application/octet-stream', 'x-sleutel': '1', 'x-sha256': h } });
  assert.equal(part.status, 200, await part.text());
  await ok(call(api, 'POST', `/api/files/chat-f/${FID}/done`, {}));
  const d = (await ok(tab.batch({ del: ['chat-f'], base: { 'chat-f': rev } }))).revs['chat-f'];
  const state = async () => ((await ok(call(api, 'GET', '/api/files?chat=chat-f'))).files.find(f => f.fid === FID) || { state: 'gone' }).state;
  await until(async () => (await state()) === 'trash', 'the file to be kept with its chat in the trash');
  const { rev: r2 } = await putThenDelete(tab, chat('chat-g'));
  assert.deepEqual((await ok(call(api, 'GET', '/api/me'))).trash, { plain: 2 });
  assert.deepEqual(await ok(trash(api).drop({ tids: [`chat-f@${rev}`, `chat-never@${rev}`] })), { ok: true }, 'a tid not in the trash is done all the same');
  assert.deepEqual(await tids(api), [`chat-g@${r2}`]);
  assert.equal(fs.existsSync(entryFile(api, `chat-f@${rev}`)), false);
  assert.deepEqual((await ok(call(api, 'GET', '/api/me'))).trash, { plain: 1 });
  await until(async () => (await state()) === 'gone', 'the file of the chat to go (FILES_GRACE_DAYS=0)');
  assert.equal(fs.existsSync(path.join(api.user, 'files', 'chat-f')), false);
  assert.equal(disk(api).index.deleted['chat-f'], d, 'deleted stays deleted');
  await api.restart();
  assert.deepEqual(await tids(api), [`chat-g@${r2}`]);
  assert.deepEqual(await ok(trash(api).drop({ tids: [`chat-g@${r2}`] })), { ok: true });
  assert.deepEqual(await tids(api), []); assert.deepEqual(disk(api).trash, []);
});

test('a tid is <id>@<rev> and nothing else: one with ../, a path, or no revision gets 400 and reads nothing; one that names an entry of another account finds nothing, and that entry stays', async t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-')), OTHER = 'other@example.com';
  folder.release1(dir, { email: OTHER, deleted: { 'chat-x': 6 }, trash: [{ id: 'chat-x', rev: 5, at: Date.now() - DAY, data: chat('chat-x', 'a secret of another person') }] });
  const api = await apiFor(t, { dir }), theirs = path.join(dir, 'users', ownerOf(OTHER), 'trash', 'chat-x@5.json'), was = fs.readFileSync(theirs, 'utf8');
  const { rev } = await putThenDelete(p1(api), chat('chat-mine'));
  const mine = `chat-mine@${rev}`;
  for (const bad of [`../${ownerOf(OTHER)}/trash/chat-x@5`, `../../users/${ownerOf(OTHER)}/trash/chat-x@5`, theirs.replace(/\.json$/, ''), 'chat-x@5.json', 'chat-x', 'chat-x@', 'chat-x@5.5', '..@5', 'chat-x@5/../x', 7]) {
    for (const route of ['fetch', 'drop']) {
      const r = await trash(api)[route]({ tids: [mine, bad] });
      assert.deepEqual([r.status, r.json], [400, { error: 'tid' }], `${route} ${bad}`);
      assert.ok(!r.text.includes('secret'), 'nothing of the other account');
    }
  }
  assert.equal((await trash(api).fetch({ tids: 'chat-x@5' })).status, 400, 'tids is a list');
  assert.deepEqual(await tids(api), [mine], 'nothing of mine went either');
  assert.deepEqual(await ok(trash(api).fetch({ tids: ['chat-x@5'] })), { items: [], left: [] }, 'a tid is looked for in this account\'s trash only');
  assert.deepEqual(await ok(trash(api).drop({ tids: ['chat-x@5'] })), { ok: true });
  assert.equal(fs.readFileSync(theirs, 'utf8'), was, 'the entry of the other account is as it was');
});

/* ---------------- the clean-up ---------------- */

test('an entry deleted TRASH_DAYS ago is gone after a restart with the clock moved on, with and without NO_SCHEDULER; a younger one stays, and so do the tombstones; the log names the folder, not the address', async t => {
  for (const env of [{ NO_SCHEDULER: '1' }, { NO_SCHEDULER: '' }, { NO_SCHEDULER: '1', TRASH_DAYS: '7' }]) {
    const clock = clockFor(), api = await apiFor(t, { clock, env }), tab = p1(api), days = env.TRASH_DAYS ? 7 : 60;
    clock.set(T);
    const old = await putThenDelete(tab, chat('chat-old'));
    clock.set(T + (days - 1) * DAY);
    const young = await putThenDelete(tab, chat('chat-young'));
    clock.set(T + days * DAY - 60e3); await api.restart();
    assert.deepEqual(await tids(api), [`chat-young@${young.rev}`, `chat-old@${old.rev}`], `${JSON.stringify(env)}: a minute before its day`);
    clock.set(T + days * DAY + 60e3); await api.restart();
    assert.deepEqual(await tids(api), [`chat-young@${young.rev}`], JSON.stringify(env));
    assert.deepEqual(disk(api).trash, [`chat-young@${young.rev}.json`]);
    assert.deepEqual(disk(api).index.deleted, { 'chat-old': old.tomb, 'chat-young': young.tomb });
    const log = api.log.join('');
    assert.ok(log.includes(`trash of ${ownerOf(EMAIL)}: removed for good 1 deleted chat (1 kept ${days} days): chat-old@${old.rev}`), log);
    assert.equal(log.split(EMAIL).length, log.split('DEV MODE').length, 'the address only in the DEV MODE line of each start');
  }
});

test('past TRASH_MAX_MB the oldest entries go first, at the next start, until the trash holds no more than that', async t => {
  const clock = clockFor(), api = await apiFor(t, { clock, env: { TRASH_MAX_MB: '1' } }), tab = p1(api), names = [];
  for (const [i, id] of ['chat-1', 'chat-2', 'chat-3', 'chat-4'].entries()) {
    clock.set(T + i * 60e3);
    const { rev } = await putThenDelete(tab, chat(id, id + ' ' + 'y'.repeat(400 * 1024)));
    names.push(`${id}@${rev}`);
  }
  assert.equal((await tids(api)).length, 4, 'between two clean-ups the trash may pass its limit');
  clock.set(T + 10 * 60e3); await api.restart();
  assert.deepEqual(await tids(api), [names[3], names[2]], 'about 1.6 MB: the two oldest went, 800 KB stay');
  const sizes = disk(api).trash.map(n => fs.statSync(path.join(api.user, 'trash', n)).size);
  assert.ok(sizes.reduce((a, b) => a + b, 0) <= MB);
});

/* ---------------- version 2 stays off ---------------- */

test('the routes of the trash never set idx.v2 and note no old page; /api/me still says sync: 1, the page of Release 1 is still served, and every other path of version 2 is 404', async t => {
  const api = await apiFor(t), tab = p1(api), { rev } = await putThenDelete(tab, chat('chat-1')), tid = `chat-1@${rev}`;
  await ok(trash(api).list()); await ok(trash(api).fetch({ tids: [tid] })); await ok(trash(api).drop({ tids: [tid] }));
  const idx = disk(api).index;
  assert.equal(idx.v2, undefined); assert.notEqual(idx.p0, 'closed'); assert.equal(idx.oldSeen, undefined);
  assert.equal((await ok(call(api, 'GET', '/api/me'))).sync, 1);
  assert.equal((await tab.pull(0)).status, 200, 'no 409 sync2');
  for (const [method, route] of [['GET', '/api/v2/pull?since=0'], ['POST', '/api/v2/fetch'], ['POST', '/api/v2/push'], ['PUT', '/api/v2/lock'], ['GET', '/api/v2/list'], ['GET', '/api/v2/legacy'],
    ['POST', '/api/v2/legacy/done'], ['GET', '/api/v2/trash/x'], ['DELETE', '/api/v2/trash'], ['POST', '/api/v2/trash']]) {
    const r = await call(api, method, route, method === 'GET' ? undefined : {});
    assert.deepEqual([r.status, r.json], [404, { error: 'Not found' }], `${method} ${route}`);
  }
  assert.equal(disk(api).index.v2, undefined);
});

test('under a lock the list gives each entry\'s k: turning the lock on left no plain entry, a chat sealed under it and deleted is listed with its fp, and one sealed under a passphrase from before with that one', async t => {
  const before = await lockFor('a passphrase from before'), dir = fs.mkdtempSync(path.join(tmp, 'data-'));
  folder.release1(dir, { deleted: { 'chat-before': 1764000000210 }, trash: [{ id: 'chat-before', rev: 1764000000110, at: Date.now() - DAY,      // deleted yesterday: kept
    rec: { rev: 1764000000110, k: before.fp, data: { id: 'chat-before', updatedAt: 1, enc: await P0.seal(chat('chat-before'), before.key) } } }] });
  const api = await apiFor(t, { dir }), tab = p1(api), { lock, key, fp } = await lockFor(PASS);
  const plain = await putThenDelete(tab, chat('chat-plain'));
  assert.deepEqual((await ok(trash(api).list())).items.map(i => [i.tid, i.k]), [[`chat-plain@${plain.rev}`, ''], ['chat-before@1764000000110', before.fp]]);
  await ok(tab.settings({ base: 0, data: { theme: 'dark', lock, vault: await P0.seal({ keys: {} }, key), keys: {} }, lock: 'on' }));
  assert.deepEqual((await ok(trash(api).list())).items.map(i => [i.tid, i.k]), [['chat-before@1764000000110', before.fp]], 'turning the lock on removed the plain one');
  const sealed = { id: 'chat-sealed', updatedAt: 2, enc: await P0.seal(chat('chat-sealed'), key), k: fp };
  const { rev } = await putThenDelete(tab, sealed);
  const list = (await ok(trash(api).list())).items;
  assert.deepEqual(list.map(i => [i.tid, i.k, i.by]), [[`chat-sealed@${rev}`, fp, 'p1:tab-1'], ['chat-before@1764000000110', before.fp, 'p1:tab-0']]);
  assert.deepEqual((await ok(trash(api).fetch({ tids: [`chat-sealed@${rev}`] }))).items, [{ tid: `chat-sealed@${rev}`, id: 'chat-sealed', rev, k: fp, data: sealed }]);
  assert.deepEqual((await ok(call(api, 'GET', '/api/me'))).trash, { plain: 0 });
});

// A trash of 400 MB whose records are of the version before (chats not written again since the update, then deleted):
// their heads hold no k, so the k of each entry was read from its whole record. Since accounts.js writes the k of the
// record into the entry beside who and when, the list, /api/me and turning the lock on read each entry's first 16 KB.
// Measured 24 December 2026 (Node 22.23), 20 entries of 20 MB, each on an API just started: before, the first list
// grew the API by 269 MB, /api/me by 68 and turning the lock on by 349 (with 1 GB of trash the lock change died in a
// 512 MB container, and every try again did too); now each grows it by 1 MB.
const BOUND_TRASH = 64 * MB;
test('a trash of 400 MB of records of the version before: the first list, the first /api/me and turning the lock on each grow the API by less than 64 MB, and read no entry whole (limits)', { skip: process.platform === 'linux' ? false : 'the memory of a process is read from /proc' }, async t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'data-')), n = 20, ids = Array.from({ length: n }, (_, i) => `chat-old-${i}`);
  folder.today(dir, { chats: ids.map((id, i) => ({ rev: 1764000000001 + i, data: chat(id, 'x'.repeat(20 * MB)) })) });
  let api = await apiFor(t, { dir });
  const tab = p1(api);
  for (let i = 0; i < n; i += 5) await ok(tab.batch({ del: ids.slice(i, i + 5), base: Object.fromEntries(ids.slice(i, i + 5).map((id, j) => [id, 1764000000001 + i + j])) }));
  assert.equal(fs.readdirSync(path.join(api.user, 'trash')).length, n);
  const grew = {};
  const fresh = async () => { await api.restart(); assert.ok(canMeasure(api.pid)); };
  await fresh();
  grew.list = (await peakDuring(api, async () => assert.equal((await ok(trash(api).list())).items.length, n))).grew;
  await fresh();
  grew.me = (await peakDuring(api, async () => assert.deepEqual((await ok(call(api, 'GET', '/api/me'))).trash, { plain: n }))).grew;
  await fresh();
  const { lock, key } = await lockFor(PASS), vault = await P0.seal({ keys: {} }, key);
  grew.lockOn = (await peakDuring(api, () => ok(p1(api).settings({ base: 0, data: { theme: 'dark', lock, vault, keys: {} }, lock: 'on' })))).grew;
  assert.deepEqual(fs.readdirSync(path.join(api.user, 'trash')), [], 'turning the lock on removed the plain entries');
  t.diagnostic('MB grown: ' + JSON.stringify(Object.fromEntries(Object.entries(grew).map(([k, v]) => [k, Math.round(v / MB)]))));
  for (const [what, v] of Object.entries(grew)) assert.ok(v < BOUND_TRASH, `${what}: the API grew by ${Math.round(v / MB)} MB`);
});

test('from the 30-second interval, not only at a start: an entry that falls due while the API runs goes, also with NO_SCHEDULER=1 (the clock here moved on 61 days)', async () => {
  const { v, e } = await interval;
  if (e) throw e;
  assert.deepEqual([v.before, v.left], [[`chat-interval@${v.rev}`], []]);
  assert.ok(v.waited < 45000, `gone after ${v.waited} ms`);
  assert.ok(v.log.includes(': removed for good 1 deleted chat (1 kept 60 days): chat-interval@'), v.log);
});
