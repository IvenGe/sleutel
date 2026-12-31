'use strict';
// Keeping the devices of a user the same (lib/storage.js): /sync, /settings, /projects and /batch, on records kept in
// memory. Every change goes through the account's change (accounts.change, here fakeChange): the records are written
// as heads (SYNC-DESIGN 3.1) under the account's own revisions (sync-rules nextRev: one more than the last, never below
// the clock), a deleted chat goes to the trash, and the index is written last. The clock stands at 1000 unless a test
// moves it, so a first revision is 1000 and the next ones count up from there.
// Since Release 1, step 1, a request is served by its label. The tests of the records send labelled requests, as the
// page of Release 1 does (send: pv=1 and the tab tab-1 in the query; pull: another tab, tab-2, which is sent what
// tab-1 wrote): a batch names the base of each chat it puts or deletes, and a pull sends what changed with the heads'
// fields (3.3). The tests of today's page (unlabelled, call) are in the second half: its uploads become proposals (3.5).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const createStorage = require('../../lib/storage');
const R = require('../../lib/sync-rules');
const { fakeClock, fakeFiles, fakeAccount, fakeRes, call } = require('./fakes');
const { headOfText } = require('../../lib/files');

const ANN = '/users/ann', INDEX = ANN + '/index.json', chatAt = id => `${ANN}/chats/${id}.json`, trashAt = name => `${ANN}/trash/${name}.json`;
function setup(more = {}) {
  const clock = fakeClock(1000), files = fakeFiles();
  const storage = createStorage({ files, now: clock.now, ...more });
  return { clock, files, storage, account: () => fakeAccount(files) };
}
// A labelled request (the page of Release 1): pv=1 and its tab in the query, as call takes a query.
const LABEL = 'pv=1&tab=tab-1';
const send = (part, method, route, opts = {}) => call(part, method, route, { ...opts, query: opts.query ? opts.query + '&' + LABEL : LABEL });
// What a route answered: through reply, or, as a labelled pull answers (its text built from the files' text, not
// stringified again), written into the answer itself (res): its status, its headers and its JSON read back.
const answerOf = r => (r.status !== undefined ? { status: r.status, body: r.body } : { status: r.res.status, headers: r.res.headers, text: r.res.text, body: r.res.text === null ? undefined : JSON.parse(r.res.text) });
// A labelled pull of another tab (tab-2), which is sent what tab-1 wrote with its data; query: since, ids, list, legacy.
const pull = async (part, account, query = '', tab = 'tab-2') => answerOf(await call(part, 'GET', '/sync', { account, query: (query ? query + '&' : '') + 'pv=1&tab=' + tab })).body;
// What every labelled pull says besides the records, as a storage of setup() says it: one answer (more: false), boot 0
// (none given), no proposals, no old page seen, no lock, no limit on a chat (null: none given).
const BESIDES = { more: false, boot: 0, legacy: 0, oldSeen: 0, lock: '', maxChat: null };
// A batch's answer that took everything: the revisions, no conflict, nothing refused, and now.
const took = (revs, now) => ({ revs, conflicts: [], refused: [], now });
// Who an unlabelled request is: today's page, named by its browser and address (sync-rules writerTag).
const P0 = (ua = '', addr = '') => 'p0:' + crypto.createHash('sha256').update(`${ua} ${addr}`).digest('hex').slice(0, 12);
// The head of a version as 3.1 has it, data the last key; written by the tab of send unless said otherwise.
const head = (rev, data, { by = 'p1:tab-1', k = '', hist = [], shas = [R.sha(data)], at = 1000 } = {}) => ({ rev, by, wid: '', k, hist, shas, at, data });
// The proposals of old pages in the folder (legacy/<pid>.json), in the order of their names, and those names.
const legacyAt = pid => `${ANN}/legacy/${pid}.json`;
const pidsIn = files => [...files.disk.keys()].filter(f => f.startsWith(ANN + '/legacy/')).map(f => f.slice(ANN.length + 8, -5)).sort();
const proposals = files => pidsIn(files).map(pid => files.disk.get(legacyAt(pid)));
// What no request of today's page may change: the records, the index and the trash.
const records = files => JSON.stringify([...files.disk.entries()].filter(([f]) => !f.startsWith(ANN + '/legacy/')).sort());
const LOCK = { salt: 'F', check: 'v1:ok' };      // the lock of an account, as its settings hold it: its fingerprint is F

test('PUT /settings and /projects keep the record whole, as a head under the next revision of the account', async () => {
  const { files, storage, account } = setup();
  let r = await send(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { rev: 1000 });
  assert.deepEqual(files.disk.get(ANN + '/settings.json'), head(1000, { theme: 'dark' }));
  assert.deepEqual(Object.keys(files.disk.get(ANN + '/settings.json')), ['rev', 'by', 'wid', 'k', 'hist', 'shas', 'at', 'data']);
  r = await send(storage, 'PUT', '/projects', { account: account(), body: { data: [] } });
  assert.deepEqual(r.body, { rev: 1001 }); assert.deepEqual(files.disk.get(ANN + '/projects.json'), head(1001, []));
  r = await send(storage, 'PUT', '/settings', { account: account(), body: { base: 1000, data: null } });      // null is something, too; on the base it was made on
  assert.deepEqual(files.disk.get(ANN + '/settings.json'), head(1002, null, { hist: [[1000, '']], shas: [R.sha(null), R.sha({ theme: 'dark' })] }));
  assert.deepEqual(files.disk.get(INDEX), { chats: {}, deleted: {}, rev: 1002 }, 'the counter of the account is in its index');
});

test('PUT /settings tells of every save of the settings, once they are written; PUT /projects does not', async () => {
  const told = [], clock = fakeClock(1000), files = fakeFiles();
  const storage = createStorage({ files, now: clock.now, settingsSaved: (a, data) => told.push([a.dir, data, files.disk.get(ANN + '/settings.json').rev]) });
  await send(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { data: { lock: { salt: 'x' }, sealed: 'v1:rest' }, lock: 'on' } });
  await send(storage, 'PUT', '/projects', { account: fakeAccount(files), body: { data: { enc: 'v1:p' } } });      // sealed: under the lock
  await send(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { base: 1000, data: null, lock: 'off' } });
  await send(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { other: 1 } });      // refused: nothing was saved
  await send(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { base: 1000, data: {} } });      // refused: an old base
  assert.deepEqual(told, [[ANN, { lock: { salt: 'x' }, sealed: 'v1:rest' }, 1000], [ANN, null, 1002]]);
});

test('PUT without data is refused and changes nothing', async () => {
  const { files, storage, account } = setup();
  const r = await call(storage, 'PUT', '/settings', { account: account(), body: { other: 1 } });
  assert.equal(r.status, 400); assert.deepEqual(r.body, { error: 'data missing' }); assert.equal(files.disk.size, 0);
});

test('only settings and projects can be put this way', async () => {
  const { storage, account } = setup();
  for (const path of ['/index', '/meta', '/tasks', '/settings/', '/settingsx']) assert.equal((await call(storage, 'PUT', path, { account: account(), body: { data: 1 } })).found, false, path);
});

/* ---- labelled settings and projects (3.3): the base, the lock word, the lock guard (lockGuardP1, applyDoc) ---- */
// The settings of an account that turns the lock F on, as the page of Release 1 sends them: the lock and the vault,
// no secret readable. A labelled save names its base (the revision it last had, 0 for the first) and, for a change
// of the lock, its word.
const LOCKED = { lock: LOCK, vault: 'v1:keys' };
const save = (storage, account, name, body, query) => send(storage, 'PUT', '/' + name, { account, body, query });
// What a trash entry of the account holds: {at, by, rec}, rec a record head (3.1).
const trashOf = (rev, data, k = '') => ({ at: 1, by: 'p1:tab-0', rec: head(rev, data, { k, by: 'p1:tab-0' }) });

test('PUT /settings and /projects, labelled: a save names its base, the revision it last had (none or 0: the first); another base is 409 conflict with the revision, and nothing is written; data equal to what is stored writes nothing (3.3 applyDoc)', async () => {
  const { files, storage, account } = setup();
  for (const [name, at] of [['settings', 1000], ['projects', 1002]]) {
    const first = await save(storage, account(), name, { data: { n: 1 } });      // no base: the first save
    assert.deepEqual([first.status, first.body], [200, { rev: at }], name);
    files.log.length = 0;
    for (const base of [0, at - 1, at + 1, String(at), null]) {
      const r = await save(storage, account(), name, { base, data: { n: 2 } });
      assert.deepEqual([r.status, r.body], [409, { error: 'conflict', rev: at }], `${name} on ${JSON.stringify(base)}`);
    }
    assert.deepEqual((await save(storage, account(), name, { data: { n: 2 } })).body, { error: 'conflict', rev: at }, 'no base, with one stored: a conflict');
    assert.deepEqual(files.log, [], 'nothing written');
    const next = await save(storage, account(), name, { base: at, data: { n: 2 } });
    assert.deepEqual([next.status, next.body], [200, { rev: at + 1 }]);
    assert.deepEqual(files.disk.get(`${ANN}/${name}.json`), head(at + 1, { n: 2 }, { hist: [[at, '']], shas: [R.sha({ n: 2 }), R.sha({ n: 1 })] }));
    files.log.length = 0;
    assert.deepEqual((await save(storage, account(), name, { base: at + 1, data: { n: 2 } })).body, { rev: at + 1 }, 'the same data again');
    assert.deepEqual(files.log, [], 'writes nothing');
  }
  assert.equal(files.disk.get(INDEX).rev, 1003);
});

test('PUT /settings, labelled: the lock changes only with the word that names the change (on, off, change), else 409 lock with the account\'s lock; the stored lock stays; the guard comes before the base (3.3 lockGuardP1)', async () => {
  const { files, storage, account } = setup();
  const G = { lock: { salt: 'G', check: 'v1:ok' }, vault: 'v1:keys-under-g' };
  await save(storage, account(), 'settings', { data: { theme: 'dark' } });      // 1000
  for (const [data, word] of [[LOCKED, undefined], [LOCKED, ''], [LOCKED, 'off'], [LOCKED, 'change'], [LOCKED, 'ON'], [{ theme: 'dark' }, 'on']]) {
    const r = await save(storage, account(), 'settings', { base: 1000, data, lock: word });
    assert.deepEqual([r.status, r.body], [409, { error: 'lock', lock: '' }], JSON.stringify([data, word]));
  }
  assert.deepEqual((await save(storage, account(), 'settings', { base: 999, data: LOCKED })).body, { error: 'lock', lock: '' }, 'a lock change without its word, on an old base: the lock first');
  assert.deepEqual((await save(storage, account(), 'settings', { base: 999, data: LOCKED, lock: 'on' })).body, { error: 'conflict', rev: 1000 }, 'with its word, the base');
  assert.deepEqual((await save(storage, account(), 'settings', { base: 1000, data: LOCKED, lock: 'on' })).body, { rev: 1001 });
  assert.deepEqual(files.disk.get(ANN + '/settings.json').data, LOCKED);
  for (const [data, word] of [[{ theme: 'light' }, undefined], [{ theme: 'light' }, 'change'], [G, undefined], [G, 'on'], [G, 'off'], [LOCKED, 'change']]) {
    const r = await save(storage, account(), 'settings', { base: 1001, data, lock: word });
    assert.deepEqual([r.status, r.body], [409, { error: 'lock', lock: 'F' }], JSON.stringify([data, word]));
  }
  assert.deepEqual(files.disk.get(ANN + '/settings.json').data, LOCKED, 'the stored lock stays unless the request names its change');
  assert.deepEqual((await save(storage, account(), 'settings', { base: 1001, data: { ...LOCKED, theme: 'light' } })).body, { rev: 1002 }, 'the same lock needs no word');
  assert.deepEqual((await save(storage, account(), 'settings', { base: 1002, data: G, lock: 'change' })).body, { rev: 1003 });
  assert.deepEqual((await save(storage, account(), 'settings', { base: 1003, data: { theme: 'light', keys: { openai: 'sk-plain' } }, lock: 'off' })).body, { rev: 1004 }, 'turned off, the secrets go readable');
  assert.deepEqual(files.disk.get(ANN + '/settings.json').data, { theme: 'light', keys: { openai: 'sk-plain' } });
});

test('PUT /settings, labelled: a lock change waits while an old page was about in the last 10 minutes (409 old-pages, unless force: true), and while proposals with content wait (409 proposals, force or not); a delete proposal does not count (3.3 lockGuardP1)', async () => {
  const { files, storage, account, clock } = setup();
  await call(storage, 'GET', '/sync', { account: account() });      // today's page is about, at 1000
  clock.set(1000 + 600000 - 1);
  for (const force of [undefined, false, 'yes', 1]) {
    const r = await save(storage, account(), 'settings', { base: 0, data: LOCKED, lock: 'on', force });
    assert.deepEqual([r.status, r.body], [409, { error: 'old-pages', oldSeen: 1000 }], JSON.stringify(force));
  }
  assert.deepEqual((await save(storage, account(), 'settings', { base: 0, data: { theme: 'dark' } })).body, { rev: 600999 }, 'a save that changes no lock does not wait');
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }], del: ['chat-2'] } });      // an old page again, with a chat and a delete
  const [pid] = pidsIn(files);
  assert.deepEqual((await save(storage, account(), 'settings', { base: 600999, data: LOCKED, lock: 'on' })).body, { error: 'old-pages', oldSeen: 600999 });
  assert.deepEqual((await save(storage, account(), 'settings', { base: 600999, data: LOCKED, lock: 'on', force: true })).body, { error: 'proposals', n: 1 }, 'force does not pass the proposals: the delete is not counted');
  clock.set(600999 + 600000);
  assert.deepEqual((await save(storage, account(), 'settings', { base: 600999, data: LOCKED, lock: 'on' })).body, { error: 'proposals', n: 1 }, '10 minutes later the old page no longer counts as about');
  await send(storage, 'POST', '/batch', { account: account(), body: { done: [pid] } });      // the page merged it
  assert.deepEqual((await save(storage, account(), 'settings', { base: 600999, data: LOCKED, lock: 'on' })).body, { rev: 1200999 });
});

test('PUT /settings, labelled: a lock set after the write with a secret readable in the settings is 409 lock, also without a lock change; turned off, the secrets may be readable (3.3)', async () => {
  const { files, storage, account } = setup();
  for (const secret of [{ keys: { openai: 'sk-plain' } }, { localKey: 'k' }, { connectors: [{ url: 'u' }] }, { memory: { items: [{ text: 'Lives in Ghent' }] } }]) {
    const r = await save(storage, account(), 'settings', { base: 0, data: { ...LOCKED, ...secret }, lock: 'on' });
    assert.deepEqual([r.status, r.body], [409, { error: 'lock', lock: '' }], JSON.stringify(secret));
  }
  assert.equal(files.disk.size, 0, 'nothing written, no lock');
  await save(storage, account(), 'settings', { base: 0, data: LOCKED, lock: 'on' });      // 1000
  assert.deepEqual((await save(storage, account(), 'settings', { base: 1000, data: { ...LOCKED, keys: { openai: 'sk-plain' } } })).body, { error: 'lock', lock: 'F' });
  assert.deepEqual(files.disk.get(ANN + '/settings.json').data, LOCKED);
});

test('PUT /settings, labelled: an accepted lock change closes the old pages of the account for good, and turning it on removes the plain trash entries in the same change, before the settings are written; changing it or turning it off removes none (3.3, 6.4)', async () => {
  const told = [], gone = [], { files, storage, account } = setup({ settingsSaved: (a, data) => told.push(data), trashGone: (a, id) => gone.push([a.dir, id]) });
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'Readable' }] } });      // 1000
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-1'], base: { 'chat-1': 1000 } } });      // 1001: in the trash, plain
  files.disk.set(trashAt('chat-8@800'), { at: 1, by: 'p0:', rec: { rev: 800, data: { id: 'chat-8', title: 'Readable, of the version before' } } });
  files.disk.set(trashAt('chat-9@900'), trashOf(900, { id: 'chat-9', enc: 'v1:sealed' }, 'G'));      // sealed under a lock from before: not plain
  files.disk.set(trashAt('chat-7@700'), { note: 'no trash entry' });
  files.log.length = 0;
  assert.deepEqual((await save(storage, account(), 'settings', { base: 0, data: LOCKED, lock: 'on' })).body, { rev: 1002 });
  assert.deepEqual(files.log, [['remove', trashAt('chat-1@1000')], ['remove', trashAt('chat-8@800')], ['write', ANN + '/settings.json'], ['write', INDEX]], 'the plain entries first: a crash after them leaves no plain entry beside a lock');
  assert.deepEqual([...files.disk.keys()].filter(f => f.includes('/trash/')).sort(), [trashAt('chat-7@700'), trashAt('chat-9@900')]);
  assert.equal(files.disk.get(INDEX).p0, 'closed'); assert.deepEqual(files.disk.get(INDEX).deleted, { 'chat-1': 1001 }, 'the tombstone stays');
  assert.deepEqual(gone, [[ANN, 'chat-1'], [ANN, 'chat-8']], 'told once written, for the files of those chats');
  assert.deepEqual(told, [LOCKED]);
  assert.equal((await call(storage, 'GET', '/sync', { account: account() })).status, 401, 'an old page now gets 401');
  files.disk.set(trashAt('chat-6@600'), trashOf(600, { id: 'chat-6', title: 'Readable, left by hand' }));
  files.log.length = 0;
  // the 401 above was a request of an old page as well, a moment ago: these go on with force
  assert.deepEqual((await save(storage, account(), 'settings', { base: 1002, data: { lock: { salt: 'G', check: 'v1:ok' }, vault: 'v1:g' }, lock: 'change', force: true })).body, { rev: 1003 });
  assert.deepEqual((await save(storage, account(), 'settings', { base: 1003, data: { theme: 'light' }, lock: 'off', force: true })).body, { rev: 1004 });
  assert.deepEqual(files.log.filter(([what]) => what === 'remove'), [], 'changing the lock or turning it off removes no trash entry');
  assert.equal(gone.length, 2);
});

test('PUT /settings, labelled: a refused save tells nothing and closes nothing, nor does a lock change the disk refused (3.3)', async () => {
  const told = [], { files, storage, account } = setup({ settingsSaved: (a, data) => told.push(data) });
  await save(storage, account(), 'settings', { base: 0, data: { theme: 'dark' } });      // 1000
  await save(storage, account(), 'settings', { base: 0, data: { theme: 'light' } });     // conflict
  await save(storage, account(), 'settings', { base: 1000, data: LOCKED });              // no word
  assert.deepEqual(told, [{ theme: 'dark' }]); assert.equal(files.disk.get(INDEX).p0, undefined);
  const write = files.writeJsonDurable;
  files.writeJsonDurable = (f, v) => { if (f === INDEX) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return write(f, v); };
  await assert.rejects(save(storage, account(), 'settings', { base: 1000, data: LOCKED, lock: 'on' }), /ENOSPC/);
  assert.deepEqual(told, [{ theme: 'dark' }]);
});

test('PUT /projects, labelled: under a lock the projects come sealed under it ({enc}, with k absent or the lock\'s, nothing else), else 409 lock with the account\'s lock (3.2 applyDoc)', async () => {
  const { files, storage, account } = setup();
  await save(storage, account(), 'settings', { base: 0, data: LOCKED, lock: 'on' });      // 1000
  for (const data of [[], [{ id: 'proj-1' }], { enc: 'v1:p', k: 'G' }, { enc: 'v1:p', k: 'F', name: 'Garden' }, { enc: '' }, { k: 'F' }, null]) {
    const r = await save(storage, account(), 'projects', { base: 0, data });
    assert.deepEqual([r.status, r.body], [409, { error: 'lock', lock: 'F' }], JSON.stringify(data));
  }
  assert.equal(files.disk.has(ANN + '/projects.json'), false);
  assert.deepEqual((await save(storage, account(), 'projects', { base: 0, data: { enc: 'v1:p', k: 'F' } })).body, { rev: 1001 });
  assert.deepEqual((await save(storage, account(), 'projects', { base: 1001, data: { enc: 'v1:q' } })).body, { rev: 1002 });
  assert.equal(files.disk.get(ANN + '/projects.json').k, 'F');
});

test('GET /me says who the caller is, which sync the server speaks (1), its limits in bytes, the account\'s lock, and how many of the trash entries are plain; it reads no body and notes no old page (3.3)', async () => {
  const { files, storage, account } = setup({ sync: { maxChat: 100 }, maxBody: 200 });
  const me = async () => { const r = await call(storage, 'GET', '/me', { account: account(), email: 'ann@example.com' }); assert.equal(r.bodyReads, 0); return r.body; };
  assert.deepEqual(await me(), { email: 'ann@example.com', sync: 1, maxChat: 100, maxBody: 200, lock: '', trash: { plain: 0 } });
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });      // 1000, 1001
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-1'], base: { 'chat-1': 1000 } } });
  files.disk.set(trashAt('chat-9@900'), trashOf(900, { id: 'chat-9', enc: 'v1:sealed' }, 'G'));
  files.disk.set(trashAt('chat-8@800'), { at: 1, by: 'p0:', rec: { rev: 800, data: { id: 'chat-8' } } });      // a record of the version before: plain
  assert.deepEqual((await me()).trash, { plain: 2 });
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'], base: { 'chat-2': 1001 } } });
  assert.deepEqual((await me()).trash, { plain: 3 }, 'one more, counted as it comes');
  files.disk.delete(trashAt('chat-8@800'));
  assert.deepEqual((await me()).trash, { plain: 2 }, 'and one less once it is gone');
  await save(storage, account(), 'settings', { base: 0, data: LOCKED, lock: 'on' });
  assert.deepEqual(await me(), { email: 'ann@example.com', sync: 1, maxChat: 100, maxBody: 200, lock: 'F', trash: { plain: 0 } });
  assert.equal((await pull(storage, account())).oldSeen, 0, 'GET /me is no request of an old page');
  const other = setup();
  assert.deepEqual((await call(other.storage, 'GET', '/me', { account: other.account(), email: 'bob@example.com' })).body, { email: 'bob@example.com', sync: 1, maxChat: null, maxBody: null, lock: '', trash: { plain: 0 } }, 'no limits given: none');
});

// The files the storage read whole (readText, readJson, readHead) or by their first bytes while fn ran, by wrapping the fakes.
async function readsOf(files, fn) {
  const seen = [], kept = {};
  for (const m of ['readText', 'readJson', 'readHead', 'readTrashHead', 'readHeadStart', 'readProposalHead']) { kept[m] = files[m]; files[m] = (f, ...a) => { seen.push([m, f]); return kept[m](f, ...a); }; }
  try { await fn(); } finally { Object.assign(files, kept); }
  return { whole: seen.filter(([m]) => ['readText', 'readJson', 'readHead'].includes(m)).map(([, f]) => f), seen };
}

test('the trash is weighed from the first bytes of its entries: /me (trash.plain) and turning the lock on read no entry whole that holds its k, also for a record of the version before; a restore reads only the head of its entry (limits)', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'Readable' }] } });      // 1000
  files.disk.set(chatAt('chat-old'), { rev: 900, data: { id: 'chat-old', title: 'of the version before' } });
  files.disk.set(INDEX, { ...files.disk.get(INDEX), chats: { ...files.disk.get(INDEX).chats, 'chat-old': 900 } });
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-1', 'chat-old'], base: { 'chat-1': 1000, 'chat-old': 900 } } });
  assert.equal(files.disk.get(trashAt('chat-old@900')).k, '', 'the lock of a record of the version before, read once when it moved');
  const trashFiles = f => f.includes('/trash/');
  const me = await readsOf(files, async () => assert.deepEqual((await call(storage, 'GET', '/me', { account: account() })).body.trash, { plain: 2 }));
  assert.deepEqual(me.whole.filter(trashFiles), [], '/me reads no entry whole');
  const restore = await readsOf(files, async () => assert.deepEqual(Object.keys((await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'Back' }], base: { 'chat-1': 1001 } } })).body.revs), ['chat-1']));
  assert.deepEqual(restore.whole.filter(trashFiles), [], 'a restore reads the head of its entry only');
  assert.deepEqual(files.disk.get(chatAt('chat-1')).hist, [[1001, '']], 'and its history goes on from it');
  const on = await readsOf(files, async () => assert.equal((await save(storage, account(), 'settings', { base: 0, data: LOCKED, lock: 'on' })).status, 200));
  assert.deepEqual(on.whole.filter(trashFiles), [], 'turning the lock on reads no entry whole');
  assert.deepEqual([...files.disk.keys()].filter(trashFiles), [], 'and removes the plain ones');
});

test('POST /batch saves chats as heads under the revisions of the account, each on its base, and moves a chat deleted on its base to the trash, with a tombstone (3.3)', async () => {
  const { files, storage, account } = setup();
  let r = await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'One' }, { id: 'chat-2', title: 'Two' }] } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, took({ 'chat-1': 1000, 'chat-2': 1001 }, 1001), 'a base not given is 0: a new chat');
  const one = head(1000, { id: 'chat-1', title: 'One' });
  assert.deepEqual(files.disk.get(chatAt('chat-1')), one);
  assert.deepEqual(files.disk.get(INDEX), { rev: 1001, chats: { 'chat-1': 1000, 'chat-2': 1001 }, deleted: {} });
  r = await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-1', 'never-seen'], base: { 'chat-1': 1000 } } });
  assert.deepEqual(r.body, took({ 'chat-1': 1002, 'never-seen': 0 }, 1002), 'what the server never had is gone already: done, with no tombstone');
  assert.equal(files.disk.has(chatAt('chat-1')), false);
  assert.deepEqual(files.disk.get(trashAt('chat-1@1000')), { at: 1000, by: 'p1:tab-1', k: '', rec: one }, 'the record whole, named by the version that was deleted, with its lock');
  assert.deepEqual([...files.disk.keys()].filter(f => f.includes('/trash/')), [trashAt('chat-1@1000')]);
  assert.deepEqual(files.disk.get(INDEX), { rev: 1002, chats: { 'chat-2': 1001 }, deleted: { 'chat-1': 1002 } });
  r = await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'Back' }], base: { 'chat-1': 1002 } } });      // on the tombstone's revision: kept on purpose
  assert.deepEqual(r.body, took({ 'chat-1': 1003 }, 1003));
  assert.deepEqual(files.disk.get(INDEX), { rev: 1003, chats: { 'chat-2': 1001, 'chat-1': 1003 }, deleted: {} });
  assert.deepEqual(files.disk.get(chatAt('chat-1')), head(1003, { id: 'chat-1', title: 'Back' }, { hist: [[1002, '']], shas: [R.sha({ id: 'chat-1', title: 'Back' }), R.sha(one.data)] }), 'it goes on from the version in the trash');
  assert.ok(files.disk.has(trashAt('chat-1@1000')), 'and the trash keeps what was deleted');
});

test('POST /batch: a put or a delete on a base that is not the record\'s revision is a conflict, with the revision and whether it is a tombstone, and changes nothing (3.3 applyPut, applyDelete)', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', n: 1 }, { id: 'chat-2' }] } });      // 1000, 1001
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', n: 2 }], base: { 'chat-1': 1000 } } });      // 1002: another device
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'], base: { 'chat-2': 1001 } } });      // 1003
  const before = JSON.stringify([...files.disk.entries()]); files.log.length = 0;
  const r = await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', n: 3 }, { id: 'chat-2', n: 3 }], del: ['chat-1'], base: { 'chat-1': 1000, 'chat-2': 1001 } } });
  assert.deepEqual(r.body, { revs: {}, conflicts: [{ id: 'chat-1', rev: 1002, gone: false }, { id: 'chat-2', rev: 1003, gone: true }, { id: 'chat-1', rev: 1002, gone: false }], refused: [], now: 1003 });
  for (const base of [undefined, 0, '1002', null]) {      // no base, a new chat's, a revision as text: none is the record's revision
    const x = await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', n: 4 }], del: ['chat-1'], base: base === undefined ? {} : { 'chat-1': base } } });
    assert.deepEqual(x.body.conflicts.map(c => c.rev), [1002, 1002], String(base));
  }
  assert.deepEqual(files.log, [], 'nothing was written'); assert.equal(JSON.stringify([...files.disk.entries()]), before);
  assert.deepEqual((await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-x' }], base: { 'chat-x': 5 } } })).body.conflicts, [{ id: 'chat-x', rev: 0, gone: false }], 'a base for a chat the server never had');
});

test('POST /batch: a put on a stored chat of Release 1 reads only the head of its file (its first bytes), not the whole chat, and writes the new record from the one text of its data, data last (limits)', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'One' }] } });      // 1000
  const reads = await readsOf(files, async () => {
    assert.deepEqual((await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'One' }], base: { 'chat-1': 1000 } } })).body.revs, { 'chat-1': 1000 }, 'equal: nothing written');
    assert.deepEqual((await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'Two' }], base: { 'chat-1': 1000 } } })).body.revs, { 'chat-1': 1001 });
  });
  assert.deepEqual(reads.whole.filter(f => f === chatAt('chat-1')), [], 'never read whole');
  assert.ok(reads.seen.some(([m, f]) => m === 'readHeadStart' && f === chatAt('chat-1')));
  assert.deepEqual(files.disk.get(chatAt('chat-1')), head(1001, { id: 'chat-1', title: 'Two' }, { hist: [[1000, '']], shas: [R.sha({ id: 'chat-1', title: 'Two' }), R.sha({ id: 'chat-1', title: 'One' })] }));
  // a record of the version before has its k in its data and no shas: it is read whole, as before
  files.disk.set(chatAt('chat-old'), { rev: 900, data: { id: 'chat-old' } }); files.disk.set(INDEX, { ...files.disk.get(INDEX), chats: { ...files.disk.get(INDEX).chats, 'chat-old': 900 } });
  const old = await readsOf(files, async () => assert.deepEqual((await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-old' }], base: { 'chat-old': 900 } } })).body.revs, { 'chat-old': 900 }));
  assert.deepEqual(old.whole.filter(f => f === chatAt('chat-old')), [chatAt('chat-old')]);
});

test('POST /batch: data equal to the stored data writes nothing and keeps its revision (3.2 applyPut)', async () => {
  const { files, storage, account, clock } = setup();
  const c = { id: 'chat-1', title: 'Same ✓' };
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [c] } });
  files.log.length = 0; clock.set(5000);
  assert.deepEqual((await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ ...c }], base: { 'chat-1': 1000 } } })).body, took({ 'chat-1': 1000 }, 1000));
  assert.deepEqual(files.log, []);
  assert.deepEqual((await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ title: 'Same ✓', id: 'chat-1' }], base: { 'chat-1': 1000 } } })).body.revs, { 'chat-1': 5000 }, 'another order of the keys is other data');
});

test('POST /batch refuses a chat that does not fit the lock or is over the largest a chat may be, and takes the rest (3.3 applyPut)', async () => {
  const { files, storage, account } = setup({ sync: { maxChat: 100 } });
  const exact = { id: 'chat-exact', t: '' }; exact.t = 'é'.repeat((100 - JSON.stringify(exact).length) / 2);      // exactly the limit, in bytes: it fits
  let r = await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-big', t: 'é'.repeat(50) }, exact, { id: 'chat-sealed', enc: 'v1:a' }] } });
  assert.deepEqual(r.body, { revs: { 'chat-exact': 1000 }, conflicts: [], refused: [{ id: 'chat-big', why: 'too-big' }, { id: 'chat-sealed', why: 'lock' }], now: 1000 }, 'sealed without a lock: under a lock the account does not have');
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { lock: LOCK, vault: 'v1:keys' }, lock: 'on' } });      // 1001
  r = await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-plain', title: 'Readable' }, { id: 'chat-other', enc: 'v1:a', k: 'G' }, { id: 'chat-shows', enc: 'v1:a', title: 'Shown' }, { id: 'chat-1', updatedAt: 1, enc: 'v1:a' }, { id: 'chat-2', enc: 'v1:b', k: 'F' }] } });
  assert.deepEqual(r.body.refused, [{ id: 'chat-plain', why: 'lock' }, { id: 'chat-other', why: 'lock' }, { id: 'chat-shows', why: 'lock' }]);
  assert.deepEqual(r.body.revs, { 'chat-1': 1002, 'chat-2': 1003 });
  assert.deepEqual(['chat-1', 'chat-2'].map(id => files.disk.get(chatAt(id)).k), ['F', 'F'], 'sealed without k: under the lock it came under');
  assert.deepEqual(Object.keys(files.disk.get(INDEX).chats), ['chat-exact', 'chat-1', 'chat-2']);
});

test('POST /batch: under a lock a chat whose record is not sealed under it is not deleted: refused lock, and it stays (S-B7)', async () => {
  const told = [], { files, storage, account } = setup({ chatDeleted: (a, id) => told.push(id) });
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-plain', title: 'Readable' }] } });      // 1000, before the lock
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { lock: LOCK, vault: 'v1:keys' }, lock: 'on' } });      // 1001
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-sealed', enc: 'v1:a', k: 'F' }] } });      // 1002
  const r = await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-plain', 'chat-sealed'], base: { 'chat-plain': 1000, 'chat-sealed': 1002 } } });
  assert.deepEqual(r.body, { revs: { 'chat-sealed': 1003 }, conflicts: [], refused: [{ id: 'chat-plain', why: 'lock' }], now: 1003 });
  assert.ok(files.disk.has(chatAt('chat-plain'))); assert.deepEqual(files.disk.get(INDEX).chats, { 'chat-plain': 1000 });
  assert.deepEqual(told, ['chat-sealed']);
});

test('POST /batch writes in one change: the records first, then the moves to the trash, the index last, each durably', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-2' }] } });      // 1000
  files.log.length = 0;
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'], put: [{ id: 'chat-1' }], base: { 'chat-2': 1000 } } });
  assert.deepEqual(files.log, [['write', chatAt('chat-1')], ['write', trashAt('chat-2@1000')], ['remove', chatAt('chat-2')], ['write', INDEX]]);
});

test('POST /batch: a chat that comes twice in one request goes on from what the request wrote of it: the first of the two is its version before', async () => {
  const { files, storage, account } = setup();
  const a = { id: 'chat-1', title: 'a' }, b = { id: 'chat-1', title: 'b' };
  const r = await send(storage, 'POST', '/batch', { account: account(), body: { put: [a, b] } });
  assert.deepEqual(r.body, took({ 'chat-1': 1001 }, 1001));
  assert.deepEqual(files.disk.get(chatAt('chat-1')), head(1001, b, { hist: [[1000, '']], shas: [R.sha(b), R.sha(a)] }));
});

test('a record grows a history: the revisions before it, and the shas of its versions (3.1 headOf)', async () => {
  const { files, storage, account } = setup();
  const v = n => ({ id: 'chat-1', n });
  for (let n = 1; n <= 3; n++) await send(storage, 'POST', '/batch', { account: account(), body: { put: [v(n)], base: { 'chat-1': n === 1 ? 0 : 998 + n } } });
  assert.deepEqual(files.disk.get(chatAt('chat-1')), head(1002, v(3), { hist: [[1001, ''], [1000, '']], shas: [R.sha(v(3)), R.sha(v(2)), R.sha(v(1))] }));
  // a record of the version before Release 1 ({rev, data}) counts as a head without a history
  files.disk.set(chatAt('chat-old'), { rev: 900, data: v(0) }); files.disk.set(INDEX, { ...files.disk.get(INDEX), chats: { ...files.disk.get(INDEX).chats, 'chat-old': 900 } });
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-old', n: 1 }], base: { 'chat-old': 900 } } });
  assert.deepEqual(files.disk.get(chatAt('chat-old')), head(1003, { id: 'chat-old', n: 1 }, { hist: [[900, '']] }));
});

test('POST /batch tells of every chat whose delete it carried out once the change is written: not of one that was gone already, met a conflict, or that the disk refused', async () => {
  const told = [], clock = fakeClock(1000), files = fakeFiles();
  const storage = createStorage({ files, now: clock.now, chatDeleted: (a, id) => told.push([a.dir, id, files.disk.get(INDEX).deleted[id]]) });
  await send(storage, 'POST', '/batch', { account: fakeAccount(files), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }, { id: 'chat-3' }], del: ['chat-2'] } });
  assert.deepEqual(told, [[ANN, 'chat-2', 1003]]);                    // put and deleted in one request: what was put is deleted; told once its tombstone is written
  await send(storage, 'POST', '/batch', { account: fakeAccount(files), body: { del: ['chat-1', 'never-seen', 'chat-2', 'chat-3', null, 'a/b', 12345], base: { 'chat-1': 1000, 'chat-2': 1001, 'chat-3': 999 } } });
  assert.deepEqual(told, [[ANN, 'chat-2', 1003], [ANN, 'chat-1', 1004]], 'only a delete that was carried out');
  const write = files.writeJsonDurable;
  files.writeJsonDurable = (f, v) => { if (f === INDEX) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return write(f, v); };
  await assert.rejects(send(storage, 'POST', '/batch', { account: fakeAccount(files), body: { del: ['chat-3'], base: { 'chat-3': 1002 } } }), /ENOSPC/);
  assert.equal(told.length, 2, 'a delete the index does not hold is not told');
});

test('PUT /settings does not tell of a save the disk refused', async () => {
  const told = [], clock = fakeClock(1000), files = fakeFiles();
  const storage = createStorage({ files, now: clock.now, settingsSaved: (a, data) => told.push(data) });
  files.writeJsonDurable = () => { throw Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' }); };
  await assert.rejects(send(storage, 'PUT', '/settings', { account: fakeAccount(files), body: { data: { lock: { salt: 'x' } }, lock: 'on' } }), /EROFS/);
  assert.deepEqual(told, []);
});

test('who wrote a version: a labelled request is its tab, in the body or the query; an unlabelled one is today\'s page, named in its proposals by its browser and address (3.2 writerTag)', async () => {
  const { files, storage, account } = setup();
  await call(storage, 'POST', '/batch', { account: account(), ua: 'Firefox/140', addr: '203.0.113.5', body: { put: [{ id: 'chat-1' }], del: ['chat-2'] } });
  assert.deepEqual(proposals(files).map(p => [p.kind, p.by]), [['chat', P0('Firefox/140', '203.0.113.5')], ['del', P0('Firefox/140', '203.0.113.5')]]);
  assert.match(P0('Firefox/140', '203.0.113.5'), /^p0:[0-9a-f]{12}$/);
  await call(storage, 'POST', '/batch', { account: account(), body: { pv: 1, tab: 'tab-1', put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });
  assert.equal(files.disk.get(chatAt('chat-1')).by, 'p1:tab-1');
  await call(storage, 'POST', '/batch', { account: account(), query: 'pv=1&tab=tab-q', body: { del: ['chat-2'], base: { 'chat-2': 1001 } } });
  assert.equal(files.disk.get(trashAt('chat-2@1001')).by, 'p1:tab-q', 'a label and its tab may come in the query; the trash keeps who deleted it');
  await call(storage, 'PUT', '/settings', { account: account(), body: { pv: 1, tab: 'tab-2', data: {} } });
  await call(storage, 'PUT', '/projects', { account: account(), ua: 'Edge', body: { pv: '1', tab: 'tab-3', data: [] } });      // pv as text is no label
  assert.equal(files.disk.get(ANN + '/settings.json').by, 'p1:tab-2'); assert.equal(files.disk.has(ANN + '/projects.json'), false);
  assert.deepEqual(proposals(files).map(p => [p.kind, p.by]).slice(2), [['projects', P0('Edge', '')]]);
});

test('a labelled request needs the id of its tab: without one, or with one that is no id, it is refused and nothing is written (decision c)', async () => {
  const { files, storage, account } = setup();
  for (const tab of [undefined, '', 'a b', 'x'.repeat(65), 7, '../tab', 'tab.1']) {
    for (const [method, route, body] of [['POST', '/batch', { put: [{ id: 'chat-1' }], del: ['chat-2'] }], ['PUT', '/settings', { data: {} }], ['PUT', '/projects', { data: [] }]]) {
      const r = await call(storage, method, route, { account: account(), body: { pv: 1, tab, ...body } });
      assert.equal(r.status, 400, `${route} ${JSON.stringify(tab)}`); assert.deepEqual(r.body, { error: 'tab' });
    }
    if (typeof tab !== 'string') continue;
    const r = await call(storage, 'GET', '/sync', { account: account(), query: 'pv=1&tab=' + encodeURIComponent(tab) });      // a pull: its own writes come as same, so it names its tab too
    assert.equal(r.status, 400, `/sync ${JSON.stringify(tab)}`); assert.deepEqual(r.body, { error: 'tab' });
  }
  assert.equal((await call(storage, 'GET', '/sync', { account: account(), query: 'pv=1' })).status, 400, 'a pull without its tab');
  assert.equal(files.disk.size, 0);
  assert.equal((await call(storage, 'POST', '/batch', { account: account(), body: { pv: 1, tab: 'A-z_0'.repeat(12) + 'abcd', put: [{ id: 'chat-1' }] } })).status, 200, '64 characters is an id');
});

test('a sealed chat or projects without k are kept with the lock they came under (3.1 kOf)', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { lock: { salt: 'F', check: 'v1:ok' }, vault: 'v1:keys' }, lock: 'on' } });
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', updatedAt: 5, enc: 'v1:sealed' }, { id: 'chat-2', enc: 'v1:sealed', k: 'F' }] } });
  await send(storage, 'PUT', '/projects', { account: account(), body: { data: { enc: 'v1:sealed' } } });
  assert.deepEqual(['chat-1', 'chat-2'].map(id => files.disk.get(chatAt(id)).k), ['F', 'F']);
  assert.equal(files.disk.get(ANN + '/projects.json').k, 'F'); assert.equal(files.disk.get(ANN + '/settings.json').k, '');
});

test('POST /batch: put and del in one request, puts first: the delete deletes what was put', async () => {
  const { files, storage, account } = setup();
  const r = await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }], del: ['chat-1'] } });
  assert.deepEqual(r.body, took({ 'chat-1': 1001 }, 1001));
  assert.deepEqual(files.disk.get(INDEX), { rev: 1001, chats: {}, deleted: { 'chat-1': 1001 } });
  assert.deepEqual(files.disk.get(trashAt('chat-1@1000')).rec, head(1000, { id: 'chat-1' }), 'the trash has what was put');
});

test('POST /batch skips what has no usable id and still answers', async () => {
  const { files, storage, account } = setup();
  const r = await send(storage, 'POST', '/batch', { account: account(), body: { put: [null, {}, { id: 'abc' }, { id: '../../etc/passwd' }, { id: 'x'.repeat(65) }, { id: 'good-id' }], del: [null, '', 'a/b', '..'] } });
  assert.deepEqual(r.body, took({ 'good-id': 1000 }, 1000));
  assert.deepEqual([...files.disk.keys()].sort(), [chatAt('good-id'), INDEX]);
});

test('POST /batch: an id that is no text is no id, also when it would read as one', async () => {
  const { files, storage, account } = setup();
  const r = await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 12345 }, { id: ['abcd'] }, { id: { toString: 'x' } }, { id: true }, 'text', 7, { id: 'good-id' }], del: [12345, ['good-id'], {}, true] } });
  assert.deepEqual(r.body, took({ 'good-id': 1000 }, 1000));
  assert.deepEqual([...files.disk.keys()].sort(), [chatAt('good-id'), INDEX]);
  assert.deepEqual(files.disk.get(INDEX), { rev: 1000, chats: { 'good-id': 1000 }, deleted: {} });
});

test('POST /batch: a chat named like a property of every object (constructor, __proto__) is kept, listed, pulled and deleted on its base like any other', async () => {
  const { files, storage, account } = setup();
  const r = await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'constructor' }, { id: '__proto__' }, { id: 'toString' }] } });
  assert.deepEqual(JSON.parse(JSON.stringify(r.body)), took({ constructor: 1000, ['__proto__']: 1001, toString: 1002 }, 1002), 'no base: new chats, whatever every object has');
  assert.deepEqual(Object.keys(files.disk.get(INDEX).chats), ['constructor', '__proto__', 'toString']);
  assert.deepEqual((await pull(storage, account())).chats.map(c => c.data.id), ['constructor', '__proto__', 'toString']);
  const base = JSON.parse('{"__proto__": 1001, "hasOwnProperty": 5}');
  const d = await send(storage, 'POST', '/batch', { account: account(), body: { del: ['__proto__', 'hasOwnProperty', 'valueOf'], base } });
  assert.deepEqual(JSON.parse(JSON.stringify(d.body.revs)), { ['__proto__']: 1003, hasOwnProperty: 0, valueOf: 0 });
  assert.deepEqual(Object.keys(files.disk.get(INDEX).chats), ['constructor', 'toString']); assert.deepEqual(Object.keys(files.disk.get(INDEX).deleted), ['__proto__']);
  assert.ok(files.disk.has(trashAt('__proto__@1001')));
  assert.deepEqual((await pull(storage, account(), 'since=1002')).deleted, [['__proto__', 1003]]);
  assert.deepEqual((await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'constructor', n: 2 }], base: JSON.parse('{"constructor": 1000}') } })).body.revs, { constructor: 1004 });
});

test('POST /batch with nothing in it writes nothing, and says the revision of the account', async () => {
  const { files, storage, account } = setup();
  for (const body of [{}, { put: 'no list', del: { no: 'list' }, base: 'no map', done: 'no list' }]) {
    const r = await send(storage, 'POST', '/batch', { account: account(), body });
    assert.deepEqual(r.body, took({}, 0));
  }
  assert.equal(files.disk.size, 0);
  files.disk.set(INDEX, { rev: 4321, chats: {}, deleted: {} });
  assert.deepEqual((await send(storage, 'POST', '/batch', { account: account(), body: {} })).body, took({}, 4321));
});

test('POST /batch: done takes away the proposals a page merged, only those named and only once a later batch names them; the rest wait (3.3, 5.12)', async () => {
  const { files, storage, account } = setup();
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', n: 1 }, { id: 'chat-2' }], del: ['chat-3'] } });      // three proposals of an old page
  const [p1, p2, p3] = pidsIn(files);
  const merged = await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', n: 1 }] } });      // the merge goes up: it removes nothing
  assert.deepEqual(merged.body.revs, { 'chat-1': 1000 }); assert.deepEqual(pidsIn(files), [p1, p2, p3]);
  files.log.length = 0;
  const r = await send(storage, 'POST', '/batch', { account: account(), body: { done: [p1, p3, p3, 'not-a-pid', '../index', 7] } });
  assert.deepEqual(r.body, took({}, 1000));
  assert.deepEqual(pidsIn(files), [p2]); assert.deepEqual(files.log, [['remove', legacyAt(p1)], ['remove', legacyAt(p3)]], 'the proposals only: no record and no index');
  assert.equal((await pull(storage, account())).legacy, 1, 'what waits counts one less');
  assert.deepEqual((await send(storage, 'POST', '/batch', { account: account(), body: { done: [p1] } })).body, took({}, 1000), 'a proposal named again is done all the same');
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', n: 1 }, { id: 'chat-4' }] } });
  assert.deepEqual(proposals(files).map(p => p.id), ['chat-2', 'chat-4'], 'what was merged into the record is known now; what was taken away does not count as waiting');
});

test('GET /sync, labelled: everything after since, the records with their lock, history and data, the tombstones as [id, rev], and what the page needs to know besides (3.3)', async () => {
  const { storage, account, clock } = setup();
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });      // 1000
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });      // 1001, 1002
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'], base: { 'chat-2': 1002 } } });      // 1003
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', n: 2 }], base: { 'chat-1': 1001 } } });      // 1004
  clock.set(5000);
  const c = await call(storage, 'GET', '/sync', { account: account(), query: 'pv=1&tab=tab-2' }), r = answerOf(c);
  assert.equal(r.status, 200); assert.equal(c.bodyReads, 0);
  assert.deepEqual(r.body, { now: 1004, ...BESIDES, chats: [{ id: 'chat-1', rev: 1004, k: '', hist: [[1001, '']], data: { id: 'chat-1', n: 2 } }], deleted: [['chat-2', 1003]], settings: { rev: 1000, k: '', hist: [], data: { theme: 'dark' } } });
});

test('GET /sync, labelled: only what changed after since, in rising revisions', async () => {
  const { storage, account } = setup();
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: 1 } });      // 1000
  await send(storage, 'PUT', '/projects', { account: account(), body: { data: 2 } });      // 1001
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-2' }, { id: 'chat-1' }, { id: 'chat-0' }] } });      // 1002, 1003, 1004
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-2', n: 2 }], del: ['chat-0'], base: { 'chat-2': 1002, 'chat-0': 1004 } } });      // 1005, 1006
  const ids = s => [s.chats.map(c => [c.id, c.rev]), s.deleted, s.settings && s.settings.rev, s.projects && s.projects.rev];
  assert.deepEqual(ids(await pull(storage, account(), 'since=1000')), [[['chat-1', 1003], ['chat-2', 1005]], [['chat-0', 1006]], undefined, 1001]);
  assert.deepEqual(ids(await pull(storage, account(), 'since=1003')), [[['chat-2', 1005]], [['chat-0', 1006]], undefined, undefined]);
  assert.deepEqual(await pull(storage, account(), 'since=1006'), { now: 1006, ...BESIDES, chats: [], deleted: [] });
});

test('GET /sync, labelled: a tab is sent its own writes as same, without the data, and another tab all of it (3.3, own-push-echo)', async () => {
  const { storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-mine' }] } });      // 1000, by tab-1
  await call(storage, 'POST', '/batch', { account: account(), query: 'pv=1&tab=tab-2', body: { put: [{ id: 'chat-theirs' }] } });      // 1001, by tab-2
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });      // 1002
  await send(storage, 'PUT', '/projects', { account: account(), body: { data: [] } });      // 1003
  const mine = await pull(storage, account(), '', 'tab-1');
  assert.deepEqual([mine.chats, mine.settings, mine.projects], [[{ id: 'chat-mine', rev: 1000, same: 1 }, { id: 'chat-theirs', rev: 1001, k: '', hist: [], data: { id: 'chat-theirs' } }], { rev: 1002, same: 1 }, { rev: 1003, same: 1 }]);
  const theirs = await pull(storage, account(), '', 'tab-2');
  assert.deepEqual(theirs.chats, [{ id: 'chat-mine', rev: 1000, k: '', hist: [], data: { id: 'chat-mine' } }, { id: 'chat-theirs', rev: 1001, same: 1 }]);
  assert.deepEqual(theirs.settings, { rev: 1002, k: '', hist: [], data: { theme: 'dark' } });
  const ids = await pull(storage, account(), 'ids=chat-mine,settings', 'tab-1');
  assert.deepEqual([ids.chats, ids.settings], [[{ id: 'chat-mine', rev: 1000, k: '', hist: [], data: { id: 'chat-mine' } }], { rev: 1002, k: '', hist: [], data: { theme: 'dark' } }], 'what a tab asks for by name comes with its data, its own too');
});

test('GET /sync, labelled: ids= brings those records whatever since is, always with data, the tombstones of those deleted, settings and projects by name; its now stays at since, and left names those that did not fit (none here) (3.3)', async () => {
  const { storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }, { id: 'chat-3' }] } });      // 1000-1002
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'], base: { 'chat-2': 1001 } } });      // 1003
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });      // 1004
  await send(storage, 'PUT', '/projects', { account: account(), body: { data: [] } });      // 1005
  const got = await pull(storage, account(), 'since=1005&ids=chat-1,chat-2,settings,projects,chat-none,a/b,x');
  assert.deepEqual(got, { now: 1005, ...BESIDES, left: [], chats: [{ id: 'chat-1', rev: 1000, k: '', hist: [], data: { id: 'chat-1' } }], deleted: [['chat-2', 1003]],
    settings: { rev: 1004, k: '', hist: [], data: { theme: 'dark' } }, projects: { rev: 1005, k: '', hist: [], data: [] } });
  assert.deepEqual(await pull(storage, account(), 'since=0&ids=chat-3'), { now: 0, ...BESIDES, left: [], chats: [{ id: 'chat-3', rev: 1002, k: '', hist: [], data: { id: 'chat-3' } }], deleted: [] }, 'only those named: nothing else that changed');
  assert.deepEqual((await pull(storage, account(), 'ids=')).chats, []);
});

test('GET /sync, labelled: list=1 lists every live and deleted id with its revision, and the revisions of the settings and the projects: no content, and none of what changed after since (3.3, 5.12 p1Start)', async () => {
  const { storage, account } = setup();
  assert.deepEqual((await pull(storage, account(), 'list=1')).list, { chats: [], deleted: [], settings: 0, projects: 0 });
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-b', secret: 'Hello' }, { id: 'chat-a' }, { id: 'chat-c' }] } });      // 1000-1002
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-c'], base: { 'chat-c': 1002 } } });      // 1003
  await send(storage, 'PUT', '/projects', { account: account(), body: { data: [] } });      // 1004
  const s = await pull(storage, account(), 'since=0&list=1');
  assert.deepEqual(s, { now: 0, ...BESIDES, chats: [], deleted: [], list: { chats: [['chat-b', 1000], ['chat-a', 1001]], deleted: [['chat-c', 1003]], settings: 0, projects: 1004 } }, 'the content-free list a start check asks for: its now stays at since');
  assert.ok(!JSON.stringify(s).includes('Hello'));
  assert.deepEqual((await pull(storage, account(), 'since=0&list=1&ids=chat-b')).chats.map(c => c.data.secret), ['Hello'], 'with ids= the records named come as well');
  assert.equal((await pull(storage, account())).list, undefined, 'only when asked');
});

test('GET /sync, labelled: legacy counts the proposals that wait, legacy=1 sends them oldest first with their content (a delete has none), and oldSeen is the last unlabelled request (3.3, 3.5)', async () => {
  const { files, storage, account, clock } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });      // 1000
  clock.set(2000); await call(storage, 'POST', '/batch', { account: account(), ua: 'Firefox', body: { put: [{ id: 'chat-1', n: 2 }], del: ['chat-1'] } });
  clock.set(2500); await call(storage, 'PUT', '/projects', { account: account(), body: { data: [{ id: 'proj-1' }] } });
  clock.set(3000); await call(storage, 'GET', '/sync', { account: account() });
  const s = await pull(storage, account());
  assert.equal(s.legacy, 3); assert.equal(s.oldSeen, 3000);
  const pids = pidsIn(files), by = P0('Firefox', '');
  const l = await pull(storage, account(), 'legacy=1');
  assert.deepEqual(l.legacy, { items: [
    { pid: pids[0], kind: 'chat', id: 'chat-1', by, at: 2000, k: '', data: { id: 'chat-1', n: 2 } },
    { pid: pids[1], kind: 'del', id: 'chat-1', by, at: 2000, k: '' },
    { pid: pids[2], kind: 'projects', id: 'projects', by: P0(), at: 2500, k: '', data: [{ id: 'proj-1' }] },
  ], left: 0 });
  const again = createStorage({ files, now: clock.now });      // a restart: what waits is read from legacy/, oldSeen from the index
  files.disk.set(INDEX, { ...files.disk.get(INDEX), oldSeen: 2800 });
  assert.deepEqual([(await pull(again, account())).legacy, (await pull(again, account())).oldSeen], [3, 2800]);
  await call(again, 'GET', '/sync', { account: account() });      // 3000 again, in memory
  files.disk.set(INDEX, { ...files.disk.get(INDEX), oldSeen: 3500 });
  assert.equal((await pull(again, account())).oldSeen, 3500, 'the later of the index\'s and the one in memory');
});

test('GET /sync, labelled: boot is when the API process started, as server.js hands it in; the lock is the account\'s fingerprint; maxChat its limit in bytes (3.3)', async () => {
  const { files, storage, account } = setup({ boot: 1764000000123, sync: { maxChat: 32 * 1048576 } });
  const s = await pull(storage, account());
  assert.deepEqual([s.boot, s.lock, s.maxChat], [1764000000123, '', 32 * 1048576]);
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { lock: LOCK, vault: 'v1:keys' }, lock: 'on' } });
  assert.equal((await pull(storage, account())).lock, 'F');
  assert.equal((await pull(createStorage({ files, now: () => 2000, boot: 1764000009999 }), account())).boot, 1764000009999, 'another process, another boot');
});

/* ---- a labelled pull in pages (PAGE_MB, 3.3 pageOf), built from the files' text ---- */
// A page here is 2600 bytes: two records of about 1.1 KB fit it, with a tombstone besides, and three do not.
const PAD = 'x'.repeat(1000), PAGE = 2600;

test('GET /sync, labelled, in pages (3.3 pageOf): chats, tombstones, settings and projects together in rising revisions while they fit; now is the revision of the last entry of a page while more follow, the account\'s on the last page', async () => {
  const { files, storage, account } = setup({ sync: { page: PAGE } });
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { pad: PAD } } });      // 1000
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-a', pad: PAD }, { id: 'chat-b', pad: PAD }] } });      // 1001, 1002
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-b'], base: { 'chat-b': 1002 } } });      // 1003: a tombstone
  await send(storage, 'PUT', '/projects', { account: account(), body: { data: [PAD] } });      // 1004
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-c', pad: PAD }] } });      // 1005
  for (const f of [ANN + '/settings.json', chatAt('chat-a'), ANN + '/projects.json', chatAt('chat-c')]) assert.ok(files.size(f) > 1000 && files.size(f) < 1300, f);
  const chatOf = (id, rev) => ({ id, rev, k: '', hist: [], data: { id, pad: PAD } });
  assert.deepEqual(await pull(storage, account()), { ...BESIDES, now: 1003, more: true, chats: [chatOf('chat-a', 1001)], deleted: [['chat-b', 1003]], settings: { rev: 1000, k: '', hist: [], data: { pad: PAD } } });
  assert.deepEqual(await pull(storage, account(), 'since=1003'), { ...BESIDES, now: 1005, more: false, chats: [chatOf('chat-c', 1005)], deleted: [], projects: { rev: 1004, k: '', hist: [], data: [PAD] } });
  assert.deepEqual(await pull(storage, account(), 'since=1005'), { ...BESIDES, now: 1005, chats: [], deleted: [] });
  assert.deepEqual(await pull(storage, account(), 'since=1000'), { ...BESIDES, now: 1004, more: true, chats: [chatOf('chat-a', 1001)], deleted: [['chat-b', 1003]], projects: { rev: 1004, k: '', hist: [], data: [PAD] } }, 'a page ends on the projects as well');
  // a tab's own writes come as same; they take the room they take on the disk, so its pages end where another tab's do
  const mine = await pull(storage, account(), '', 'tab-1');
  assert.deepEqual([mine.now, mine.more, mine.chats, mine.deleted, mine.settings], [1003, true, [{ id: 'chat-a', rev: 1001, same: 1 }], [['chat-b', 1003]], { rev: 1000, same: 1 }]);
});

test('GET /sync, labelled, in pages: a record larger than a page comes alone on its page, every page holds at least one entry, and the entries of one revision are never split over two pages (3.3 pageOf)', async () => {
  const { storage, account } = setup({ sync: { page: PAGE } });
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', pad: PAD }, { id: 'chat-big', pad: 'x'.repeat(5000) }, { id: 'chat-2', pad: PAD }] } });      // 1000-1002
  const pages = [];
  for (let since = 0, i = 0; i < 5; i++) { const p = await pull(storage, account(), 'since=' + since); pages.push([p.chats.map(c => c.id), p.now, p.more]); since = p.now; if (!p.more) break; }
  assert.deepEqual(pages, [[['chat-1'], 1000, true], [['chat-big'], 1001, true], [['chat-2'], 1002, false]]);
  // a folder of the version before whose index holds two chats of one revision (a page must not end between them:
  // the next one, from that revision, would never send the other)
  const old = setup({ sync: { page: PAGE } });
  old.files.disk.set(INDEX, { chats: { 'chat-x': 900, 'chat-y': 900, 'chat-z': 901 }, deleted: {} });
  for (const [id, rev] of [['chat-x', 900], ['chat-y', 900], ['chat-z', 901]]) old.files.disk.set(chatAt(id), { rev, data: { id, pad: 'x'.repeat(2000) } });
  const one = await pull(old.storage, old.account());
  assert.deepEqual([one.chats.map(c => c.id).sort(), one.now, one.more], [['chat-x', 'chat-y'], 900, true]);
  const two = await pull(old.storage, old.account(), 'since=900');
  assert.deepEqual([two.chats.map(c => c.id), two.now, two.more], [['chat-z'], 901, false]);
});

test('GET /sync, labelled: ids= comes in pages too, in rising revisions; the ids that did not fit are in left, more says so, and its now stays at since (3.3)', async () => {
  const { storage, account } = setup({ sync: { page: PAGE } });
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { pad: PAD } } });      // 1000
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', pad: PAD }, { id: 'chat-2', pad: PAD }, { id: 'chat-3', pad: PAD }] } });      // 1001-1003
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'], base: { 'chat-2': 1002 } } });      // 1004
  const chatOf = (id, rev) => ({ id, rev, k: '', hist: [], data: { id, pad: PAD } });
  const got = await pull(storage, account(), 'since=1004&ids=chat-3,chat-2,chat-1,chat-none,settings');
  assert.deepEqual(got, { ...BESIDES, now: 1004, more: true, left: ['chat-3', 'chat-2'], chats: [chatOf('chat-1', 1001)], deleted: [], settings: { rev: 1000, k: '', hist: [], data: { pad: PAD } } });
  const rest = await pull(storage, account(), 'since=1004&ids=' + got.left.join(','));
  assert.deepEqual(rest, { ...BESIDES, now: 1004, left: [], chats: [chatOf('chat-3', 1003)], deleted: [['chat-2', 1004]] }, 'a tombstone named comes in rising revisions with the rest');
});

test('GET /sync, labelled: legacy=1 comes in pages too, oldest first, in the room the records of the answer left (at least one when it holds none); left counts the proposals after them, and legacyAfter=<pid> brings those (3.3, 5.12)', async () => {
  const LPAGE = 2 * 4096 + 100;      // a proposal weighs at least 4 KB (sync-rules proposalWeight), in a page as against the limit
  const { files, storage, account, clock } = setup({ sync: { page: LPAGE } });
  clock.set(2000); await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', pad: PAD }, { id: 'chat-2', pad: PAD }, { id: 'chat-3', pad: PAD }], del: ['chat-9'] } });
  const pids = pidsIn(files), by = P0(), item = (i, id) => ({ pid: pids[i], kind: 'chat', id, by, at: 2000, k: '', data: { id, pad: PAD } });
  assert.equal(pids.length, 4);
  const first = await pull(storage, account(), 'legacy=1');
  assert.deepEqual(first.legacy, { items: [item(0, 'chat-1'), item(1, 'chat-2')], left: 2 });
  assert.equal(first.more, false, 'more is of the records; left is of the proposals');
  const next = await pull(storage, account(), 'legacy=1&legacyAfter=' + pids[1]);
  assert.deepEqual(next.legacy, { items: [item(2, 'chat-3'), { pid: pids[3], kind: 'del', id: 'chat-9', by, at: 2000, k: '' }], left: 0 });
  assert.deepEqual((await pull(storage, account(), 'legacy=1&legacyAfter=' + pids[3])).legacy, { items: [], left: 0 });
  assert.equal((await pull(storage, account())).legacy, 4, 'without legacy=1 the count of all that wait');
  // a record of about 4.3 KB in the same answer leaves no room for one of them; an answer with no record holds one however big
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-r', pad: 'x'.repeat(4300) }] } });      // 2000
  const both = await pull(storage, account(), 'legacy=1');
  assert.deepEqual([both.chats.map(c => c.id), both.legacy], [['chat-r'], { items: [], left: 4 }]);
  const tiny = setup({ sync: { page: 100 } });
  await call(tiny.storage, 'POST', '/batch', { account: tiny.account(), body: { put: [{ id: 'chat-1', pad: PAD }, { id: 'chat-2' }] } });
  const alone = await pull(tiny.storage, tiny.account(), 'legacy=1');
  assert.deepEqual([alone.legacy.items.map(p => p.id), alone.legacy.left], [['chat-1'], 1]);
});

test('GET /sync, labelled: the answer is built from the files\' text: the data of a record is copied out as it is on the disk, never parsed and written again; it carries the headers of every JSON answer of the API (3.3)', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });      // 1000
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });      // 1001
  // as a file can hold them (written by hand, or by a version before): white space, a number as it was written, an
  // escape, and text of more bytes than characters
  const raw = new Map([[chatAt('chat-1'), '{"rev":1000,"by":"p1:tab-1","wid":"w","k":"","hist":[[999,"v"]],"shas":[],"at":1000,"data":{ "id" : "chat-1", "n": 1.50, "s": "\\u00e9", "t": "é中🎉" }}'],
    [ANN + '/settings.json', '{"rev":1001,"data":{ "theme" : "dark" }}']]);
  const readHead = files.readHead;
  files.readHead = f => (raw.has(f) ? headOfText(raw.get(f)) : readHead(f));
  const r = answerOf(await call(storage, 'GET', '/sync', { account: account(), query: 'pv=1&tab=tab-2' }));
  assert.equal(r.status, 200);
  assert.ok(r.text.includes('"data":{ "id" : "chat-1", "n": 1.50, "s": "\\u00e9", "t": "é中🎉" }'), r.text);
  assert.ok(r.text.includes('"data":{ "theme" : "dark" }'), r.text);
  assert.deepEqual(r.body, { now: 1001, ...BESIDES, chats: [{ id: 'chat-1', rev: 1000, k: '', hist: [[999, 'v']], data: { id: 'chat-1', n: 1.5, s: '\u00e9', t: 'é中🎉' } }], deleted: [], settings: { rev: 1001, k: '', hist: [], data: { theme: 'dark' } } });
  assert.deepEqual(r.headers, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
});

test('GET /sync: "now" is the revision of the account, never a reading of the clock, so a change in the same millisecond comes in the next sync (index-race)', async () => {
  const { storage, account, clock } = setup();
  const sync = since => pull(storage, account(), 'since=' + since);
  assert.equal((await sync(0)).now, 0, 'an account without revisions');
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });      // 1000: the clock stands still
  const first = await sync(0);
  assert.equal(first.now, 1000);
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-2' }] } });      // 1001, in the same millisecond
  assert.deepEqual((await sync(first.now)).chats.map(c => c.data.id), ['chat-2']);
  clock.set(50);                                                                                           // the clock went back
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: 1 } });                     // 1002
  assert.deepEqual(await sync(1001), { now: 1002, ...BESIDES, chats: [], deleted: [], settings: { rev: 1002, k: '', hist: [], data: 1 } });
});

test('GET /sync: an index without its counter (a folder the repair could not put right) answers the highest revision it holds', async () => {
  const { files, storage, account } = setup();
  files.disk.set(INDEX, { chats: { 'chat-1': 900 }, deleted: { 'chat-2': 950 } });
  files.disk.set(chatAt('chat-1'), { rev: 900, data: { id: 'chat-1' } }); files.disk.set(ANN + '/settings.json', { rev: 970, data: {} });
  const s = await pull(storage, account());
  assert.equal(s.now, 970);
  assert.deepEqual(s.chats, [{ id: 'chat-1', rev: 900, k: '', hist: [], data: { id: 'chat-1' } }], 'a record of the version before: a head without a history');
});

test('GET /sync: a "since" that is not a number counts as 0', async () => {
  const { storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });
  for (const since of ['abc', '-5', '', 'NaN']) assert.equal((await pull(storage, account(), 'since=' + since)).chats.length, 1, since);
});

test('GET /sync skips a chat that is in the index but whose record is gone, or whose data cannot be read', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }, { id: 'chat-3' }] } });
  files.disk.delete(chatAt('chat-1'));
  files.disk.set(chatAt('chat-3'), 'not a record');
  assert.deepEqual((await pull(storage, account())).chats, [{ id: 'chat-2', rev: 1001, k: '', hist: [], data: { id: 'chat-2' } }]);
});

test('GET /sync, labelled: a listed record the disk refuses to read for one moment (EIO, EMFILE) fails the pull, before anything is sent, instead of being left out under a cursor past it; the next pull from the same since brings it', async () => {
  const { files, storage, account, clock } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });      // 1000
  const since = (await pull(storage, account())).now;
  clock.set(2000);
  const rev = (await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1', title: 'edited' }], base: { 'chat-1': 1000 } } })).body.revs['chat-1'];
  const readHead = files.readHead;
  let once = true;
  files.readHead = f => { if (once && f === chatAt('chat-1')) { once = false; throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }); } return readHead(f); };
  const res = fakeRes();
  await assert.rejects(call(storage, 'GET', '/sync', { account: account(), res, query: `since=${since}&pv=1&tab=tab-2` }), /EIO/, 'the listener answers 500, and the page tries again from the same cursor');
  assert.equal(res.headersSent, false, 'nothing was sent');
  const again = await pull(storage, account(), `since=${since}`);
  assert.deepEqual(again.chats.map(c => [c.id, c.rev, c.data.title]), [['chat-1', rev, 'edited']]); assert.equal(again.now, rev);
});

test('GET /sync, labelled: legacy/ the disk refuses to list for one moment fails the pull, and the proposals that wait are read once it can be listed (no empty list is kept)', async () => {
  const { files, storage, account } = setup();
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-old', title: 'from today\'s page' }] } });
  const fresh = createStorage({ files, now: () => 2000 }), namesStrict = files.namesStrict;      // a restart: what waits is read from legacy/
  let once = true;
  files.namesStrict = dir => { if (once && dir === ANN + '/legacy') { once = false; throw Object.assign(new Error('EMFILE: too many open files, scandir'), { code: 'EMFILE' }); } return namesStrict(dir); };
  await assert.rejects(call(fresh, 'GET', '/sync', { account: account(), query: 'pv=1&tab=tab-2' }), /EMFILE/);
  assert.equal((await pull(fresh, account())).legacy, 1, 'the proposal that waits is counted');
});

test('a tombstone is kept for good: every pull after more writes still has it, and so has the index (3.1)', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });
  const d = (await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-1'], base: { 'chat-1': 1000 } } })).body.revs['chat-1'];
  for (let i = 0; i < 3; i++) await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-x' + i }] } });
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: {} } });
  assert.deepEqual((await pull(storage, account())).deleted, [['chat-1', d]]);
  assert.deepEqual(files.disk.get(INDEX).deleted, { 'chat-1': d });
});

test('POST /batch: two uploads that overlap both stay in the index, though each opened the account before the other\'s body came (index-race)', async () => {
  const { files, storage } = setup();
  await send(storage, 'POST', '/batch', { account: fakeAccount(files), body: { put: [{ id: 'chat-old' }] } });      // 1000
  const batch = storage.routes.find(([m, p]) => m === 'POST' && p === '/batch')[2], answers = [];
  const slowBody = () => { let send; const body = new Promise(r => (send = r)); return { body: () => body, send }; };
  const upload = (laptop) => batch({ account: fakeAccount(files), query: new URLSearchParams(LABEL), ua: '', addr: '', body: laptop.body, reply: (status, b) => answers.push([status, b]) });
  // as app.js does: the account is opened when the request comes in, and the route then waits for the body
  const laptop = slowBody(), phone = slowBody(), first = upload(laptop), second = upload(phone);
  phone.send({ put: [{ id: 'chat-of-the-phone' }], del: ['chat-old'], base: { 'chat-old': 1000 } }); await second;      // 1001, 1002
  laptop.send({ put: [{ id: 'chat-of-the-laptop' }] }); await first;      // 1003
  assert.deepEqual(answers.map(([s, b]) => [s, b.revs]), [[200, { 'chat-of-the-phone': 1001, 'chat-old': 1002 }], [200, { 'chat-of-the-laptop': 1003 }]]);
  assert.deepEqual(files.disk.get(INDEX), { rev: 1003, chats: { 'chat-of-the-phone': 1001, 'chat-of-the-laptop': 1003 }, deleted: { 'chat-old': 1002 } });
});

test('POST /batch: an upload on a base that another change of the account moved while its body came gets a conflict (stale-upload-overwrites)', async () => {
  const { files, storage } = setup();
  await send(storage, 'POST', '/batch', { account: fakeAccount(files), body: { put: [{ id: 'chat-1', n: 1 }] } });      // 1000
  const batch = storage.routes.find(([m, p]) => m === 'POST' && p === '/batch')[2], answers = [];
  let give; const body = new Promise(r => (give = r));
  const slow = batch({ account: fakeAccount(files), query: new URLSearchParams(LABEL), ua: '', addr: '', body: () => body, reply: (status, b) => answers.push([status, b]) });
  fakeAccount(files).change((idx, io) => { io.write(io.chatFile('chat-1'), head(1001, { id: 'chat-1', n: 'task' }, { by: 'task:task-1' })); idx.chats['chat-1'] = 1001; idx.rev = 1001; });      // a task writes meanwhile
  give({ put: [{ id: 'chat-1', n: 2 }], base: { 'chat-1': 1000 } }); await slow;
  assert.deepEqual(answers, [[200, { revs: {}, conflicts: [{ id: 'chat-1', rev: 1001, gone: false }], refused: [], now: 1001 }]]);
  assert.equal(files.disk.get(chatAt('chat-1')).data.n, 'task');
});

/* ---- today's page (unlabelled): it never changes a record, and is sent none (SYNC-DESIGN 3.3, 3.5) ---- */

test('an unlabelled pull gets "nothing new": its since as now, no record, no tombstone, no settings and no projects, and nothing is written (3.5)', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });
  await send(storage, 'PUT', '/projects', { account: account(), body: { data: [{ id: 'proj-1' }] } });
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'], base: { 'chat-2': 1003 } } });
  files.log.length = 0;
  for (const [query, since] of [['', 0], ['since=0', 0], ['since=999', 999], ['since=12345', 12345], ['since=abc', 0], ['since=-5', 0]]) {
    const r = await call(storage, 'GET', '/sync', { account: account(), query });
    assert.equal(r.status, 200); assert.deepEqual(r.body, { now: since, chats: [], deleted: [] }, query);
  }
  assert.deepEqual(files.log, [], 'a pull writes nothing');
  assert.deepEqual((await pull(storage, account())).chats.map(c => c.data.id), ['chat-1'], 'a labelled pull gets the records');
});

test('an unlabelled batch: every put and every delete becomes a proposal in legacy/, answered as done; no record, tombstone, trash, index or hook changes (3.5)', async () => {
  const told = [], { files, storage, account } = setup({ chatDeleted: (a, id) => told.push(id) });
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });      // 1000
  const before = records(files); files.log.length = 0;
  const one = { id: 'chat-1', title: 'From an old page ✓' }, fresh = { id: 'chat-new' };
  const r = await call(storage, 'POST', '/batch', { account: account(), ua: 'Firefox', addr: '192.0.2.1', body: { put: [one, null, { id: '../x' }, fresh], del: ['chat-1', 'never-seen', 'a/b'] } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { revs: {}, now: 1000 }, 'done; now is the revision of the account');
  const pids = pidsIn(files), by = P0('Firefox', '192.0.2.1');
  assert.deepEqual(pids, ['0000000001000-000000', '0000000001000-000001', '0000000001000-000002', '0000000001000-000003']);
  assert.deepEqual(files.log, pids.map(pid => ['write', legacyAt(pid)]), 'only the proposals are written: no record, no trash, no index');
  assert.equal(records(files), before);
  const size = d => Buffer.byteLength(JSON.stringify(d));
  assert.deepEqual(proposals(files), [
    { pid: pids[0], kind: 'chat', id: 'chat-1', by, at: 1000, k: '', sha: R.sha(one), size: size(one), data: one },
    { pid: pids[1], kind: 'chat', id: 'chat-new', by, at: 1000, k: '', sha: R.sha(fresh), size: size(fresh), data: fresh },
    { pid: pids[2], kind: 'del', id: 'chat-1', by, at: 1000, k: '', sha: 'chat-1', size: 0 },
    { pid: pids[3], kind: 'del', id: 'never-seen', by, at: 1000, k: '', sha: 'never-seen', size: 0 },
  ]);
  assert.ok(size(one) > JSON.stringify(one).length, 'the size is in bytes');
  assert.deepEqual(told, [], 'no chat was deleted');
  assert.deepEqual((await call(storage, 'POST', '/batch', { account: account(), body: {} })).body, { revs: {}, now: 1000 }, 'an empty one is done too');
  assert.equal(pidsIn(files).length, 4);
});

test('a chat named like a property of every object (constructor, __proto__) from an unlabelled page is a proposal like any other', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'constructor' }] } });
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'constructor', n: 2 }, { id: '__proto__' }, { id: 'toString' }], del: ['hasOwnProperty'] } });
  assert.deepEqual(proposals(files).map(p => [p.kind, p.id]), [['chat', 'constructor'], ['chat', '__proto__'], ['chat', 'toString'], ['del', 'hasOwnProperty']]);
  assert.deepEqual(files.disk.get(chatAt('constructor')).data, { id: 'constructor' });
});

test('proposals are named so that they sort oldest first: the moment, then a counter within it; never back when the clock goes back, also after a restart (3.5)', async () => {
  const { files, storage, account, clock } = setup();
  const up = (s, id) => call(s, 'POST', '/batch', { account: account(), body: { put: [{ id }] } });
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-a' }, { id: 'chat-b' }] } });
  clock.set(2000); await up(storage, 'chat-c');
  clock.set(1500); await up(storage, 'chat-d');                                                       // the clock went back
  const again = createStorage({ files, now: clock.now });                                             // a restart: it reads legacy/
  clock.set(1800); await up(again, 'chat-e');
  clock.set(3000); await up(again, 'chat-f');
  assert.deepEqual(pidsIn(files), ['0000000001000-000000', '0000000001000-000001', '0000000002000-000000', '0000000002000-000001', '0000000002000-000002', '0000000003000-000000']);
  assert.deepEqual(proposals(files).map(p => [p.id, p.at]), [['chat-a', 1000], ['chat-b', 1000], ['chat-c', 2000], ['chat-d', 1500], ['chat-e', 1800], ['chat-f', 3000]], 'at is the moment it came');
});

test('an unlabelled upload that brings nothing new is not kept: a version the record had, or a proposal that waits; one with other content is one more, never a replacement (3.5)', async () => {
  const { files, storage, account } = setup();
  const v = n => ({ id: 'chat-1', n }), old = body => call(storage, 'POST', '/batch', { account: account(), body });
  for (let n = 1; n <= 3; n++) await send(storage, 'POST', '/batch', { account: account(), body: { put: [v(n)], base: { 'chat-1': n === 1 ? 0 : 998 + n } } });      // 1000-1002
  for (let n = 1; n <= 3; n++) await old({ put: [v(n)] });                                            // a store that lost its newest copy sends an older one
  assert.deepEqual(proposals(files), [], 'versions the record had bring nothing new');
  await old({ put: [v(4), v(4)] }); await old({ put: [v(4)] }); await old({ put: [v(2)] });
  assert.deepEqual(proposals(files).map(p => p.data), [v(4)], 'the same proposal is kept once, and an older copy sent after it does not replace it');
  await old({ put: [v(5)] }); await old({ del: ['chat-1'] }); await old({ del: ['chat-1'] });
  assert.deepEqual(proposals(files).map(p => [p.kind, p.data && p.data.n]), [['chat', 4], ['chat', 5], ['del', undefined]]);
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });
  await call(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });
  assert.equal(proposals(files).length, 3, 'the settings the record holds bring nothing new');
  await send(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-1'], base: { 'chat-1': 1002 } } });
  await old({ put: [v(3)] });
  assert.deepEqual(proposals(files).slice(3).map(p => p.data), [v(3)], 'a deleted chat\'s versions do not count: an old page that still has it keeps it as a proposal');
});

test('under a lock, an unlabelled batch with a readable chat, or one sealed under another lock, gets 401 whole and keeps nothing; chats sealed without k become proposals with k the lock (3.3 envelopeOk)', async () => {
  const { files, storage, account } = setup();
  files.disk.set(ANN + '/settings.json', { rev: 900, data: { lock: LOCK, vault: 'v1:keys' } });      // locked before Release 1: its old pages are open
  const before = records(files), old = put => call(storage, 'POST', '/batch', { account: account(), body: { put, del: ['chat-x'] } });
  for (const [what, put, error] of [['a readable chat', [{ id: 'chat-1', updatedAt: 1, enc: 'v1:a' }, { id: 'chat-2', title: 'Readable' }], 'plain'],
    ['a chat sealed under another lock', [{ id: 'chat-1', enc: 'v1:a', k: 'G' }], 'lock'], ['a sealed chat that shows more', [{ id: 'chat-1', enc: 'v1:a', title: 'Shown' }], 'lock']]) {
    const r = await old(put);
    assert.equal(r.status, 401, what); assert.deepEqual(r.body, { error }, what);
  }
  assert.deepEqual(proposals(files), [], 'nothing of a refused batch is kept, its deletes neither'); assert.equal(records(files), before);
  assert.equal((await old([{ id: 'chat-1', updatedAt: 1, enc: 'v1:a' }, { id: 'chat-3', enc: 'v1:b', k: 'F' }])).status, 200);
  assert.deepEqual(proposals(files).map(p => [p.kind, p.id, p.k]), [['chat', 'chat-1', 'F'], ['chat', 'chat-3', 'F'], ['del', 'chat-x', '']]);
  const other = setup();      // an account without a lock takes no sealed chat: it was sealed under a lock the account does not have
  assert.deepEqual((await call(other.storage, 'POST', '/batch', { account: other.account(), body: { put: [{ id: 'chat-1', enc: 'v1:a' }] } })).body, { error: 'lock' });
});

test('unlabelled settings: 401 when they would turn the lock on, off or to another one, or carry a secret readable under it; else a proposal answered with the revision the server holds, and settingsSaved is not told (3.3 lockGuardP0)', async () => {
  const told = [], { files, storage, account } = setup({ settingsSaved: (a, data) => told.push(data) });
  const old = data => call(storage, 'PUT', '/settings', { account: account(), body: { data } });
  assert.deepEqual((await old({ theme: 'dark' })).body, { rev: 0 }, 'nothing is stored yet');
  let r = await old({ theme: 'dark', lock: LOCK });
  assert.equal(r.status, 401); assert.deepEqual(r.body, { error: 'lock' }, 'today\'s page that turns encryption on');
  const locked = { theme: 'dark', lock: LOCK, vault: 'v1:keys', keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] } };
  files.disk.set(ANN + '/settings.json', { rev: 900, data: locked });      // locked before Release 1 (a lock change of Release 1 closes the old pages: 401 to them all)
  const rev = 900;
  const before = records(files);
  for (const [what, data, error] of [['without the lock', { theme: 'light' }, 'lock'], ['under another lock', { ...locked, lock: { salt: 'G', check: 'v1:ok' } }, 'lock'],
    ['a key readable', { ...locked, keys: { openai: 'sk-pretend' } }, 'plain'], ['the local key readable', { ...locked, localKey: 'pretend' }, 'plain'], ['a memory readable', { ...locked, memory: { on: true, items: [{ text: 'Lives in Ghent' }] } }, 'plain']]) {
    r = await old(data);
    assert.equal(r.status, 401, what); assert.deepEqual(r.body, { error }, what);
  }
  assert.deepEqual((await old({ ...locked, theme: 'light' })).body, { rev });
  assert.equal(records(files), before);
  assert.deepEqual(proposals(files).map(p => [p.kind, p.id, p.k, p.data.theme]), [['settings', 'settings', '', 'dark'], ['settings', 'settings', 'F', 'light']]);
  assert.deepEqual(told, [], 'none of it was told');
});

test('unlabelled projects: without a lock any data becomes a proposal; under one only { enc } with k absent or the lock\'s, else 401; answered with the revision the server holds (3.3)', async () => {
  const { files, storage, account } = setup();
  const old = data => call(storage, 'PUT', '/projects', { account: account(), body: { data } });
  assert.deepEqual((await old([])).body, { rev: 0 });
  const rev = (await send(storage, 'PUT', '/projects', { account: account(), body: { data: [{ id: 'proj-1' }] } })).body.rev;
  assert.deepEqual((await old([{ id: 'proj-2' }])).body, { rev });
  files.disk.set(ANN + '/settings.json', { rev: 900, data: { lock: LOCK, vault: 'v1:keys' } });      // locked before Release 1: its old pages are open
  for (const data of [[{ id: 'proj-3' }], { enc: 'v1:p', k: 'G' }, { enc: 'v1:p', extra: 1 }, { enc: '' }, 'v1:p']) {
    const r = await old(data);
    assert.equal(r.status, 401, JSON.stringify(data)); assert.deepEqual(r.body, { error: 'plain' });
  }
  for (const data of [{ enc: 'v1:p' }, { enc: 'v1:q', k: 'F' }]) assert.deepEqual((await old(data)).body, { rev });
  assert.deepEqual(proposals(files).map(p => [p.kind, p.id, p.k]), [['projects', 'projects', ''], ['projects', 'projects', ''], ['projects', 'projects', 'F'], ['projects', 'projects', 'F']]);
  assert.deepEqual(files.disk.get(ANN + '/projects.json').data, [{ id: 'proj-1' }]);
});

test('an unlabelled chat over the largest a chat may be is skipped and logged; the other puts and the deletes still become proposals (3.3)', async () => {
  const lines = [], { files, storage, account } = setup({ log: (...a) => lines.push(a.join(' ')), sync: { maxChat: 100 } });
  const exact = { id: 'chat-exact', t: '' }; exact.t = 'y'.repeat(100 - JSON.stringify(exact).length);      // exactly the limit: it fits
  const r = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-big', t: 'x'.repeat(100) }, { id: 'chat-small' }, exact], del: ['chat-old'] } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { revs: {}, now: 0 });
  assert.deepEqual(proposals(files).map(p => [p.kind, p.id]), [['chat', 'chat-small'], ['chat', 'chat-exact'], ['del', 'chat-old']]);
  assert.equal(lines.length, 1); assert.match(lines[0], /^ann: chat chat-big of an old page skipped/);
  assert.ok(!lines[0].includes('ann@example.com'), 'the folder, not the address');
});

test('the proposals of an account stop at their limit: what would pass it gets 507 and is not kept, what fits is kept, and a proposal that waits already is done (3.5)', async () => {
  const LIMIT = 2 * 5022 + 4096 + 100;      // two chats of 5022 bytes and a delete (4096: the least a proposal weighs)
  const { files, storage, account } = setup({ sync: { maxProposals: LIMIT } });
  const c = n => ({ id: 'chat-' + n, t: 'x'.repeat(5000) }), old = body => call(storage, 'POST', '/batch', { account: account(), body });
  assert.equal(Buffer.byteLength(JSON.stringify(c(1))), 5022);
  assert.equal((await old({ put: [c(1)] })).status, 200); assert.equal((await old({ put: [c(2)] })).status, 200);
  let r = await old({ put: [c(3)] });
  assert.equal(r.status, 507); assert.deepEqual(r.body, { error: 'full' });
  assert.deepEqual(proposals(files).map(p => p.id), ['chat-1', 'chat-2']);
  assert.equal((await old({ put: [c(1)] })).status, 200, 'known goes before full: it is done');
  r = await old({ put: [c(3)], del: ['chat-2'] });
  assert.equal(r.status, 507); assert.deepEqual(proposals(files).map(p => [p.kind, p.id]), [['chat', 'chat-1'], ['chat', 'chat-2'], ['del', 'chat-2']], 'a delete weighs 4 KB: it fits');
  assert.equal((await call(storage, 'PUT', '/settings', { account: account(), body: { data: { t: 'x'.repeat(100) } } })).status, 507);
  const again = createStorage({ files, now: () => 1000, sync: { maxProposals: LIMIT } });      // a restart: what waits is read from legacy/
  assert.equal((await call(again, 'POST', '/batch', { account: account(), body: { put: [c(3)] } })).status, 507);
  assert.equal((await call(again, 'POST', '/batch', { account: account(), body: { put: [c(2)] } })).status, 200);
  assert.equal(pidsIn(files).length, 3);
});

test('a change the disk refuses halfway: the request fails, and what waits is read again from legacy/, so nothing is weighed against a proposal that was not written', async () => {
  const { files, storage, account } = setup();
  const write = files.writeJsonDurable, a = { id: 'chat-a' }, b = { id: 'chat-b' };
  files.writeJsonDurable = (f, v) => { if (f.includes('/legacy/') && v.id === 'chat-b') throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return write(f, v); };
  await assert.rejects(call(storage, 'POST', '/batch', { account: account(), body: { put: [a, b] } }), /ENOSPC/);
  files.writeJsonDurable = write;
  assert.deepEqual(proposals(files).map(p => p.id), ['chat-a']);
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-c' }] } });
  assert.deepEqual(proposals(files).map(p => p.id), ['chat-a', 'chat-c'], 'a new pid: the one written before the failure is not taken again');
  await call(storage, 'POST', '/batch', { account: account(), body: { put: [a, b] } });
  assert.deepEqual(proposals(files).map(p => p.id), ['chat-a', 'chat-c', 'chat-b'], 'a known, b kept now');
});

test('an account whose old pages are closed (idx.p0) answers every unlabelled request 401 and keeps nothing of it; a labelled one is served (3.5)', async () => {
  const { files, storage, account } = setup();
  files.disk.set(INDEX, { rev: 500, chats: {}, deleted: {}, p0: 'closed' });
  for (const [method, route, body] of [['GET', '/sync'], ['POST', '/batch', { put: [{ id: 'chat-1' }], del: ['chat-2'] }], ['PUT', '/settings', { data: {} }], ['PUT', '/projects', { data: [] }]]) {
    const r = await call(storage, method, route, { account: account(), body });
    assert.equal(r.status, 401, route); assert.deepEqual(r.body, { error: 'old-page' }, route);
  }
  assert.deepEqual(files.log, []); assert.deepEqual(proposals(files), []);
  assert.equal(answerOf(await send(storage, 'GET', '/sync', { account: account() })).status, 200);
  assert.equal((await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } })).status, 200);
  assert.deepEqual(files.disk.get(INDEX), { rev: 1000, chats: { 'chat-1': 1000 }, deleted: {}, p0: 'closed', oldSeen: 1000 }, 'the refused requests were seen');
});

test('with SYNC_OLD=closed every unlabelled request gets 401, in any account; a labelled one is served, and its change closes the account\'s old pages for good (3.5, 3.7; no 409 sync2 in Release 1)', async () => {
  const { files, storage, account } = setup({ sync: { old: 'closed' } });
  for (const [method, route, body] of [['GET', '/sync'], ['POST', '/batch', { put: [{ id: 'chat-1' }] }], ['PUT', '/settings', { data: {} }], ['PUT', '/projects', { data: [] }]]) {
    const r = await call(storage, method, route, { account: account(), body });
    assert.equal(r.status, 401, route); assert.deepEqual(r.body, { error: 'old-page' }, route);
  }
  assert.deepEqual(files.log, [], 'a refusal writes nothing');
  assert.equal(answerOf(await send(storage, 'GET', '/sync', { account: account() })).status, 200);
  assert.equal((await send(storage, 'PUT', '/settings', { account: account(), body: { data: {} } })).status, 200);
  assert.equal(files.disk.get(INDEX).p0, 'closed');
  const auto = createStorage({ files, now: () => 2000 });      // SYNC_OLD back to auto: the account stays closed
  assert.equal((await call(auto, 'GET', '/sync', { account: account() })).status, 401);
});

test('oldSeen: an unlabelled request is noted in memory, and the note reaches index.json with the next index write; an unlabelled request writes no index, and a note never goes back (3.5)', async () => {
  const { files, storage, account, clock } = setup();
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }] } });      // 1000
  assert.equal(files.disk.get(INDEX).oldSeen, undefined);
  clock.set(2000); await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-2' }] } });
  clock.set(2500); await call(storage, 'GET', '/sync', { account: account() });
  assert.deepEqual(files.disk.get(INDEX), { rev: 1000, chats: { 'chat-1': 1000 }, deleted: {} }, 'old pages write no index');
  clock.set(3000); await send(storage, 'POST', '/batch', { account: account(), body: {} });
  assert.equal(files.disk.get(INDEX).oldSeen, undefined, 'a change that writes nothing does not write it either');
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-3' }] } });
  assert.equal(files.disk.get(INDEX).oldSeen, 2500, 'the last unlabelled request');
  const again = createStorage({ files, now: clock.now });      // a restart: the note on disk stays
  clock.set(4000); await send(again, 'PUT', '/projects', { account: account(), body: { data: [] } });
  assert.equal(files.disk.get(INDEX).oldSeen, 2500);
  clock.set(4500); await call(again, 'POST', '/batch', { account: account(), body: { del: ['chat-1'] } });      // an upload is seen as well
  clock.set(4600); await send(again, 'PUT', '/projects', { account: account(), body: { base: 4000, data: [0] } });
  assert.equal(files.disk.get(INDEX).oldSeen, 4500);
  clock.set(4700); await call(again, 'PUT', '/settings', { account: account(), body: { data: { theme: 'light' } } });
  clock.set(4800); await send(again, 'PUT', '/projects', { account: account(), body: { base: 4600, data: [2] } });
  assert.equal(files.disk.get(INDEX).oldSeen, 4700);
  files.disk.set(INDEX, { ...files.disk.get(INDEX), oldSeen: 9000 });
  clock.set(5000); await call(again, 'GET', '/sync', { account: account() }); await send(again, 'PUT', '/projects', { account: account(), body: { base: 4800, data: [1] } });
  assert.equal(files.disk.get(INDEX).oldSeen, 9000, 'an older note does not replace a newer one');
});

test('an unlabelled batch tells oldDeleted of every delete it took, once its proposals are written: the record stays, only what the person was told goes with it (its public links); not on a 401, a 507 or a closed account', async () => {
  const told = [], { files, storage, account } = setup({ oldDeleted: (a, id) => told.push([a.dir, id]), sync: { maxProposals: 3 * 4096 } });
  await send(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-1' }, { id: 'chat-2' }] } });
  const before = records(files);
  assert.equal((await call(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-1', 'never-seen'] } })).status, 200);
  assert.deepEqual(told, [[ANN, 'chat-1'], [ANN, 'never-seen']]); assert.equal(records(files), before, 'no record, index or trash changes');
  assert.deepEqual(proposals(files).map(p => [p.kind, p.id]), [['del', 'chat-1'], ['del', 'never-seen']]);
  told.length = 0;
  const full = await call(storage, 'POST', '/batch', { account: account(), body: { put: [{ id: 'chat-2', title: 'x'.repeat(5000) }], del: ['chat-2'] } });
  assert.equal(full.status, 507); assert.deepEqual(told, [], 'a 507: the person hears nothing was taken');
  files.disk.set(INDEX, { ...files.disk.get(INDEX), p0: 'closed' });
  assert.equal((await call(storage, 'POST', '/batch', { account: account(), body: { del: ['chat-2'] } })).status, 401);
  assert.deepEqual(told, [], 'a closed account: nothing');
  const locked = setup({ oldDeleted: (a, id) => told.push(id) });
  await send(locked.storage, 'PUT', '/settings', { account: locked.account(), body: { data: LOCKED, lock: 'on' } });
  assert.equal((await call(locked.storage, 'POST', '/batch', { account: locked.account(), body: { put: [{ id: 'chat-3', title: 'readable' }], del: ['chat-4'] } })).status, 401);
  assert.deepEqual(told, [], 'a 401 of the lock: nothing');
});

test('flushSeen (the process is stopped) writes the last moment an old page was seen into the index of each account, a change of oldSeen alone that never goes back; a folder that refuses it is logged and the others are written', async () => {
  const lines = [], { files, storage, clock } = setup({ log: (...a) => lines.push(a.join(' ')) }), ann = fakeAccount(files), bob = fakeAccount(files, '/users/bob');
  await send(storage, 'POST', '/batch', { account: ann, body: { put: [{ id: 'chat-1' }] } });      // 1000
  clock.set(2000); await call(storage, 'GET', '/sync', { account: ann });
  clock.set(2500); await call(storage, 'GET', '/sync', { account: bob });
  files.disk.set('/users/bob/index.json', { chats: {}, deleted: {}, oldSeen: 9000 });
  assert.equal(files.disk.get(INDEX).oldSeen, undefined, 'only in memory until then');
  files.log.length = 0;
  assert.equal(storage.flushSeen(), 2);
  assert.deepEqual(files.disk.get(INDEX), { rev: 1000, chats: { 'chat-1': 1000 }, deleted: {}, oldSeen: 2000 }, 'only oldSeen changes');
  assert.equal(files.disk.get('/users/bob/index.json').oldSeen, 9000, 'a newer note on disk stays');
  assert.deepEqual(files.log, [['write', INDEX]], 'an index that needs nothing is not written');
  const again = createStorage({ files, now: clock.now }), fresh = await pull(again, fakeAccount(files));
  assert.equal(fresh.oldSeen, 2000, 'a restarted process knows it');
  const write = files.writeJsonDurable;
  files.writeJsonDurable = (f, v) => { if (f === INDEX) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return write(f, v); };
  clock.set(3000); await call(storage, 'GET', '/sync', { account: ann });
  files.disk.set('/users/bob/index.json', { chats: {}, deleted: {} });
  assert.equal(storage.flushSeen(), 1);
  assert.match(lines.join('\n'), /ann: when an old page was seen could not be kept: ENOSPC/);
  assert.equal(files.disk.get('/users/bob/index.json').oldSeen, 2500);
});

test('PUT /settings, labelled: once the account\'s old pages are shut out (idx.p0 or SYNC_OLD=closed), a lock change does not wait for an old tab that was about: its requests get 401 and can change nothing (3.3, 3.5)', async () => {
  const { files, storage, account } = setup();
  await send(storage, 'PUT', '/settings', { account: account(), body: { data: { theme: 'dark' } } });      // 1000
  files.disk.set(INDEX, { ...files.disk.get(INDEX), p0: 'closed' });
  assert.equal((await call(storage, 'GET', '/sync', { account: account() })).status, 401, 'an old tab asks, and is shut out');
  assert.deepEqual((await save(storage, account(), 'settings', { base: 1000, data: LOCKED, lock: 'on' })).body, { rev: 1001 }, 'no 409 old-pages');
  assert.ok((await pull(storage, account())).oldSeen > 0, 'its request is still noted, for the notice');
  const closed = setup({ sync: { old: 'closed' } });
  await send(closed.storage, 'PUT', '/settings', { account: closed.account(), body: { data: { theme: 'dark' } } });
  assert.equal((await call(closed.storage, 'GET', '/sync', { account: closed.account() })).status, 401);
  assert.equal((await save(closed.storage, closed.account(), 'settings', { base: 1000, data: LOCKED, lock: 'on' })).status, 200);
  const open = setup();
  await send(open.storage, 'PUT', '/settings', { account: open.account(), body: { data: { theme: 'dark' } } });
  await call(open.storage, 'GET', '/sync', { account: open.account() });
  assert.equal((await save(open.storage, open.account(), 'settings', { base: 1000, data: LOCKED, lock: 'on' })).body.error, 'old-pages', 'an account still open waits');
});

test('two unlabelled uploads that overlap both become proposals, though each opened the account before the other\'s body came (index-race)', async () => {
  const { files, storage } = setup();
  await send(storage, 'POST', '/batch', { account: fakeAccount(files), body: { put: [{ id: 'chat-old' }] } });      // 1000
  const batch = storage.routes.find(([m, p]) => m === 'POST' && p === '/batch')[2], answers = [];
  const slowBody = () => { let send; const body = new Promise(r => (send = r)); return { body: () => body, send }; };
  const upload = (laptop) => batch({ account: fakeAccount(files), query: new URLSearchParams(), ua: '', addr: '', body: laptop.body, reply: (status, b) => answers.push([status, b]) });
  const laptop = slowBody(), phone = slowBody(), first = upload(laptop), second = upload(phone);
  phone.send({ put: [{ id: 'chat-of-the-phone' }], del: ['chat-old'] }); await second;
  laptop.send({ put: [{ id: 'chat-of-the-laptop' }] }); await first;
  assert.deepEqual(answers, [[200, { revs: {}, now: 1000 }], [200, { revs: {}, now: 1000 }]]);
  assert.deepEqual(proposals(files).map(p => [p.kind, p.id]), [['chat', 'chat-of-the-phone'], ['del', 'chat-old'], ['chat', 'chat-of-the-laptop']]);
  assert.deepEqual(files.disk.get(INDEX), { rev: 1000, chats: { 'chat-old': 1000 }, deleted: {} });
});

// The owner of the site (OWNER_EMAIL, lib/owner.js) is told so by /me, and nobody else: every other answer stays exactly
// as it was, without an owner key. The check is the one server.js builds from the settings (config.js trims OWNER_EMAIL
// and puts it in lower case; the address of a sign-in comes in lower case and is never trimmed).
test('/me says owner only to the owner', async () => {
  const readConfig = require('../../lib/config'), { ownerCheck } = require('../../lib/owner');
  const checkOf = env => ownerCheck(readConfig({ DEV_EMAIL: 'dev@example.test', ...env }).ownerEmail);
  const me = async (isOwner, email) => { const { storage, account } = setup(isOwner ? { isOwner } : {}); return (await call(storage, 'GET', '/me', { account: account(), email })).body; };
  const plain = email => ({ email, sync: 1, maxChat: null, maxBody: null, lock: '', trash: { plain: 0 } });
  const set = checkOf({ OWNER_EMAIL: ' Owner@Example.Test ' });
  assert.deepEqual(await me(set, 'owner@example.test'), { ...plain('owner@example.test'), owner: true });
  assert.deepEqual(await me(set, 'bob@example.test'), plain('bob@example.test'), 'no owner key for anyone else');
  assert.deepEqual(await me(set, ' owner@example.test'), plain(' owner@example.test'), 'an address with a space around it is another account');
  for (const email of ['owner@example.test', 'bob@example.test']) {
    assert.deepEqual(await me(checkOf({}), email), plain(email), 'without OWNER_EMAIL nobody is the owner');
    assert.deepEqual(await me(null, email), plain(email), 'a storage given no check names nobody');
  }
  // Under DEV_EMAIL every request is the dev: the owner only when OWNER_EMAIL names that same address.
  assert.deepEqual(await me(checkOf({ OWNER_EMAIL: 'owner@example.test' }), 'dev@example.test'), plain('dev@example.test'));
  assert.deepEqual(await me(checkOf({ DEV_EMAIL: 'Owner@Example.Test', OWNER_EMAIL: 'owner@example.test' }), 'owner@example.test'), { ...plain('owner@example.test'), owner: true });
});

// The floor of sync (IMPROVE2): chats and settings keep working inside the room that server files and project files leave
// them (FILES_MIN_FREE_MB), but sync never writes the disk full: a batch, the settings and the projects are refused 507
// { error: 'disk' } when the disk would be left with less than its last 64 MB, or with less than FILES_MIN_FREE_MB if
// that is lower; nothing is written then. With FILES_MIN_FREE_MB 0, and for a part built without free, nothing is refused.
test('sync is refused when the disk is down to its last 64 MB, and nothing is written; with room, a minimum of 0, or no free, as before', async () => {
  const MB = 1024 * 1024, asked = [];
  const routes = [['POST', '/batch', { put: [{ id: 'chat-1', title: 'A chat' }] }], ['PUT', '/settings', { data: { theme: 'dark' } }], ['PUT', '/projects', { data: [] }]];
  const at = (free, minFree) => setup({ free: dir => { asked.push(dir); return free; }, minFree });
  for (const [method, route, body] of routes) {
    const low = at(10 * MB, 2048 * MB);
    const r = await send(low.storage, method, route, { account: low.account(), body });
    assert.deepEqual([r.status, r.body], [507, { error: 'disk' }], route);
    assert.equal(low.files.disk.size, 0, route + ': nothing written');
    const lower = at(50 * MB, 40 * MB);                                 // a minimum under 64 MB is the floor itself
    assert.equal((await send(lower.storage, method, route, { account: lower.account(), body })).status, 200, route + ' above a floor of 40 MB');
    const tight = at(39 * MB, 40 * MB);
    assert.equal((await send(tight.storage, method, route, { account: tight.account(), body })).status, 507, route + ' under a floor of 40 MB');
    for (const [free, minFree, why] of [[100 * MB, 2048 * MB, 'room enough'], [0, 0, 'FILES_MIN_FREE_MB 0']]) {
      const s = at(free, minFree);
      assert.equal((await send(s.storage, method, route, { account: s.account(), body })).status, 200, `${route}: ${why}`);
    }
    const none = setup();
    assert.equal((await send(none.storage, method, route, { account: none.account(), body })).status, 200, route + ' without free');
  }
  assert.ok(asked.every(d => d === ANN));
  // An old page's upload (a proposal) is refused the same way: it is written to the disk too.
  const old = at(10 * MB, 2048 * MB);
  assert.equal((await call(old.storage, 'POST', '/batch', { account: old.account(), body: { put: [{ id: 'chat-1' }] } })).status, 507);
  assert.equal(old.files.disk.size, 0);
});

test('the floor of sync counts the body it is sent: one that would take the disk under it is refused', async () => {
  const MB = 1024 * 1024, big = 'x'.repeat(3 * MB);
  const s = setup({ free: () => 66 * MB, minFree: 2048 * MB });
  assert.equal((await send(s.storage, 'PUT', '/settings', { account: s.account(), body: { data: { note: 'small' } } })).status, 200);
  const r = await send(s.storage, 'POST', '/batch', { account: s.account(), body: { put: [{ id: 'chat-2', text: big }] } });
  assert.deepEqual([r.status, r.body], [507, { error: 'disk' }]);
  const named = await send(s.storage, 'POST', '/batch', { account: s.account(), req: { headers: { 'content-length': String(3 * MB) } }, body: { put: [{ id: 'chat-3', text: 'short' }] } });
  assert.equal(named.status, 507, 'the length the request names counts');
});
