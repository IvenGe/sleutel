'use strict';
// test/ui/sync-probe.js, through which the browser tests read and write the server as a device of Release 1 does,
// tried here against the API itself (test/helpers/api-proc.js), against today's API (the API of the commit before
// the sync server part, copied out of git) and against a stand-in that answers as today's server does.
//   node --test test/unit/sync-probe.test.js
// First run, 24 December 2026 (step T0a of the sync page part): every test failed with "Cannot find module
// '../ui/sync-probe'" (MODULE_NOT_FOUND), as the helper was not written yet.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { execFileSync } = require('child_process');
const { startApi, call } = require('../helpers/api-proc');
const probe = require('../ui/sync-probe');

const ROOT = path.join(__dirname, '..', '..');
// Today's server: main without the sync server part and without the page part (the package's OLD).
const OLD = 'ddbf28d';
const SKIP_OLD = (() => {
  try { execFileSync('git', ['-C', ROOT, 'cat-file', '-e', OLD + '^{commit}'], { stdio: 'ignore' }); return false; }
  catch { return `needs git and commit ${OLD} (today's server) in the history of this checkout`; }
})();
const LIMIT = { timeout: 120000 };

let tmp, oldServer = null;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-probe-'));
  if (SKIP_OLD) return;
  const copy = path.join(tmp, 'old');
  fs.mkdirSync(copy);
  execFileSync('tar', ['-x', '-C', copy], { input: execFileSync('git', ['-C', ROOT, 'archive', OLD, 'api'], { maxBuffer: 1 << 28 }) });
  oldServer = path.join(copy, 'api', 'server.js');
});
after(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

async function apiFor(t, { env = {}, server } = {}) {
  const api = await startApi({ dir: fs.mkdtempSync(path.join(tmp, 'data-')), env, server });
  t.after(() => api.stop());
  return api;
}
const chat = (id, text = 'Hello ' + id) => ({ id, title: 'Chat ' + id, createdAt: 1764000000000, updatedAt: 1764000000000, messages: [{ role: 'user', content: [{ type: 'text', text }] }] });
const KEYS = ['boot', 'chats', 'deleted', 'legacy', 'lock', 'maxChat', 'now', 'oldSeen', 'pages', 'projects', 'settings'];
// A page as Playwright hands one to a test: evaluate(fn, arg) runs fn from its source alone, so a function that leans on
// something outside itself fails here as it would in the browser. Its fetch is the page's: addresses of its own site.
const pageAt = base => ({
  async evaluate(fn, arg) {
    const own = (url, opts) => fetch(new URL(url, base), opts);
    const f = new Function('fetch', 'return (' + fn.toString() + ')')(own);
    return JSON.parse(JSON.stringify(await f(arg)));
  },
});

test('a labelled write of another device comes back in serverCopy, chatOnServer and settingsOnServer, each on the base it read', LIMIT, async t => {
  const api = await apiFor(t), dev = probe.asDevice(api, 'phone');
  const c = chat('c-one');
  const first = await dev.put(c);
  assert.ok(first.rev > 0, 'a revision for the chat');
  let copy = await probe.serverCopy(api);
  assert.deepEqual(Object.keys(copy).sort(), KEYS);
  assert.deepEqual(copy.chats.map(r => [r.id, r.rev, r.k]), [['c-one', first.rev, '']]);
  assert.deepEqual(copy.chats[0].data, c);
  assert.ok(Array.isArray(copy.chats[0].hist), 'the revisions before it');
  assert.equal(copy.legacy, 0, 'a record of its own, not a proposal of an old page');
  assert.equal(copy.pages, 1);
  assert.deepEqual(await probe.chatOnServer(api, 'c-one'), c);
  assert.equal(await probe.chatOnServer(api, 'c-none'), null);

  const second = await dev.put({ ...c, title: 'Renamed' });      // on the revision it read: no conflict
  assert.ok(second.rev > first.rev);
  assert.equal((await probe.chatOnServer(api, 'c-one')).title, 'Renamed');

  assert.equal(await probe.settingsOnServer(api), null, 'no settings yet');
  await dev.settings({ theme: 'light', model: 'claude-sonnet-5' });
  await dev.settings({ theme: 'dark', model: 'claude-sonnet-5' });
  assert.deepEqual(await probe.settingsOnServer(api), { theme: 'dark', model: 'claude-sonnet-5' });
  const projects = [{ id: 'p-1', name: 'Work' }];
  await dev.projects(projects);
  await dev.projects([...projects, { id: 'p-2', name: 'Home' }]);

  const gone = await dev.del('c-one');
  assert.ok(gone.rev > second.rev);
  copy = await probe.serverCopy(api);
  assert.deepEqual(copy.chats, []);
  assert.deepEqual(copy.deleted, [['c-one', gone.rev]]);
  assert.equal(await probe.chatOnServer(api, 'c-one'), null, 'a deleted chat is not on the server');
  assert.deepEqual(copy.settings.data, { theme: 'dark', model: 'claude-sonnet-5' });
  assert.deepEqual(copy.projects.data.map(p => p.id), ['p-1', 'p-2']);
  assert.equal(copy.lock, '');
  assert.equal(typeof copy.now, 'number');
  assert.ok(copy.now >= gone.rev, 'the cursor is the account\'s revision');
  assert.equal(typeof copy.boot, 'number');

  // the lock: the word that names the change goes with it, and a plain chat under it is refused
  await dev.settings({ theme: 'dark', lock: { salt: 'salt-one' } });
  assert.equal((await probe.serverCopy(api)).lock, 'salt-one');
  await assert.rejects(dev.put(chat('c-plain')), e => e.why === 'lock' && /refused/.test(e.message));
  await dev.settings({ theme: 'dark' });
  assert.equal((await probe.serverCopy(api)).lock, '', 'the lock is off again');
});

test('a pull in small pages gives every record once, and the copy holds each with its data', LIMIT, async t => {
  const api = await apiFor(t, { env: { PAGE_MB: '1' } }), dev = probe.asDevice(api, 'laptop');
  const big = n => chat('chat-' + n, n + ' ' + 'x'.repeat(300 * 1024));
  const revs = {};
  for (let n = 0; n < 7; n++) revs['chat-' + n] = (await dev.put(big(n))).rev;
  revs['chat-3'] = (await dev.del('chat-3')).rev;
  await dev.settings({ theme: 'light' });
  const pages = [];
  const copy = await probe.serverCopy(api, { onPage: answer => pages.push(answer) });
  assert.ok(pages.length >= 2, `more than one page: ${pages.length}`);
  assert.equal(copy.pages, pages.length);
  assert.ok(pages.slice(0, -1).every(a => a.more === true) && pages.at(-1).more === false);
  const seen = pages.flatMap(a => [...a.chats.map(r => r.id), ...a.deleted.map(([id]) => id)]);
  assert.equal(new Set(seen).size, seen.length, 'no record twice: ' + seen.join(' '));
  assert.deepEqual([...seen].sort(), Object.keys(revs).sort());
  assert.equal(pages.filter(a => a.settings).length, 1, 'the settings once');
  assert.deepEqual(copy.chats.map(r => r.id).sort(), ['chat-0', 'chat-1', 'chat-2', 'chat-4', 'chat-5', 'chat-6']);
  for (const r of copy.chats) { assert.equal(r.rev, revs[r.id]); assert.deepEqual(r.data, big(+r.id.slice(5))); }
  assert.deepEqual(copy.deleted, [['chat-3', revs['chat-3']]]);
  assert.deepEqual(copy.settings.data, { theme: 'light' });

  // the same read made through a page, with the page's own fetch
  const through = await probe.pageCopy(pageAt(api.url));
  assert.deepEqual({ ...through, boot: 0 }, { ...copy, boot: 0 });
  // from a cursor on: only what came after it
  const later = await probe.serverCopy(api, { since: revs['chat-5'] });
  assert.deepEqual(later.chats.map(r => r.id), ['chat-6']);
});

test('what asDevice writes is not "same" for serverCopy, though it is for the tab that wrote it', LIMIT, async t => {
  const api = await apiFor(t), dev = probe.asDevice(api, 'tablet');
  const c = chat('c-mine');
  const { rev } = await dev.put(c);
  await dev.settings({ theme: 'light' });
  const own = await call(api, 'GET', `/api/sync?pv=1&tab=${dev.tab}&since=0`);
  assert.equal(own.status, 200, own.text);
  assert.deepEqual(own.json.chats, [{ id: 'c-mine', rev, same: 1 }], 'the server sends a tab its own writes as same');
  assert.equal(own.json.settings.same, 1);
  const copy = await probe.serverCopy(api);
  assert.deepEqual(copy.chats[0].data, c);
  assert.deepEqual(copy.settings.data, { theme: 'light' });
  assert.deepEqual(await probe.chatOnServer(api, 'c-mine'), c);
  // a device is its name: the same name writes with the same tab, another name with another
  assert.equal(probe.asDevice(api, 'tablet').tab, dev.tab);
  assert.notEqual(probe.asDevice(api, 'phone').tab, dev.tab);
  assert.match(probe.asDevice(api, 'a phone, with spaces & more').tab, /^[A-Za-z0-9_-]{1,64}$/);
});

test('a write of asDevice on a base that another device moved meanwhile goes on that base', LIMIT, async t => {
  const api = await apiFor(t), a = probe.asDevice(api, 'one'), b = probe.asDevice(api, 'two');
  await a.put(chat('chat-x', 'from one'));
  // two writes at once: each reads its base first, one of them meets a conflict and goes again on the new base
  const [ra, rb] = await Promise.all([a.put(chat('chat-x', 'one again')), b.put(chat('chat-x', 'from two'))]);
  assert.notEqual(ra.rev, rb.rev);
  const text = (await probe.chatOnServer(api, 'chat-x')).messages[0].content[0].text;
  assert.equal(text, ra.rev > rb.rev ? 'one again' : 'from two', 'the later write is the one kept');
});

// Another device that changes what the server keeps, as a person does on it: it reads the record, changes it and sends
// it on the revision it read. Met by a conflict (a write in between), it reads again and makes its change on that.
test('editSettings and editChat change what the server keeps, on the revision they read, and read again after a conflict', LIMIT, async t => {
  const api = await apiFor(t), dev = probe.asDevice(api, 'phone'), other = probe.asDevice(api, 'laptop');
  assert.equal(await other.editSettings(d => { d.theme = 'light'; }), null, 'no settings on the server: nothing to change');
  assert.equal(await other.editChat('c-none', c => { c.title = 'x'; }), null, 'no such chat: nothing to change');
  const skills = [{ id: 'alpha', name: 'Alpha', on: false }, { id: 'beta', name: 'Beta', on: true }];
  const first = await dev.settings({ theme: 'dark', skills });
  const edited = await other.editSettings(d => { d.skills[0].mark = 'laptop 1'; });
  assert.ok(edited.rev > first.rev);
  assert.deepEqual(await probe.settingsOnServer(api), { theme: 'dark', skills: [{ ...skills[0], mark: 'laptop 1' }, skills[1]] });
  assert.equal(await other.editSettings(() => false), null, 'a change that gives false sends nothing');
  assert.equal((await probe.serverCopy(api)).settings.rev, edited.rev);
  // a write of another device between the read and the write: the change is made again on what that one wrote
  let tries = 0;
  await other.editSettings(async d => {
    if (++tries === 1) await dev.settings({ theme: 'light', skills });
    d.skills[1].mark = 'laptop ' + tries;
  });
  assert.equal(tries, 2, 'read again once');
  assert.deepEqual(await probe.settingsOnServer(api), { theme: 'light', skills: [skills[0], { ...skills[1], mark: 'laptop 2' }] });
  // under a lock: the lock stays as it is, so no word of a lock change goes with it
  await dev.settings({ theme: 'light', lock: { salt: 'salt-edit' }, skills });
  await other.editSettings(d => { d.theme = 'dark'; });
  assert.deepEqual(await probe.settingsOnServer(api), { theme: 'dark', lock: { salt: 'salt-edit' }, skills });
  await dev.settings({ theme: 'dark' });

  const c = chat('c-edit'), put = await dev.put(c);
  const renamed = await other.editChat('c-edit', x => { x.title = 'Renamed on the laptop'; });
  assert.ok(renamed.rev > put.rev);
  assert.deepEqual(await probe.chatOnServer(api, 'c-edit'), { ...c, title: 'Renamed on the laptop' });
  let n = 0;
  await other.editChat('c-edit', async x => { if (++n === 1) await dev.put({ ...c, title: 'From the phone', updatedAt: c.updatedAt + 5 }); x.pinned = true; });
  assert.equal(n, 2, 'read again once');
  assert.deepEqual(await probe.chatOnServer(api, 'c-edit'), { ...c, title: 'From the phone', updatedAt: c.updatedAt + 5, pinned: true });
  await dev.del('c-edit');
  assert.equal(await other.editChat('c-edit', x => { x.title = 'back'; }), null, 'a deleted chat is not brought back');
  assert.equal(await probe.chatOnServer(api, 'c-edit'), null);
});

test('cursorOf is the cursor a pull from 0 ends at, now', LIMIT, async t => {
  const api = await apiFor(t), dev = probe.asDevice(api, 'phone');
  const empty = await probe.cursorOf(api);
  assert.equal(typeof empty, 'number');
  const { rev } = await dev.put(chat('c-cursor'));
  const at = await probe.cursorOf(api);
  assert.ok(at >= rev && at > empty, `${at} after the write at ${rev}`);
  assert.equal(at, (await probe.serverCopy(api)).now);
  await dev.settings({ theme: 'light' });
  assert.ok(await probe.cursorOf(api) > at, 'a write moves it on');
});

// A page as the tests of the browser drive one (open() of test/ui/lib.js): sl(fn, arg) runs fn from its source alone,
// with the page's window. This one is a stand-in that pushes its settings and chats as a device and pulls in one of two
// ways: as today's page against today's server, which puts the server's copy in the place of its own (new objects,
// also for what this page sent itself), or as P1, which brings nothing of what this page sent itself (here: nothing).
function standInPage(api, { takes, inPlace }) {
  const self = probe.asDevice(api, 'this-page');
  const win = { __sl: {
    S: { theme: 'dark', skills: [{ id: 'alpha', name: 'Alpha', on: false }, { id: 'beta', name: 'Beta', on: false }], sandbox: { envs: [{ id: 'env-a', name: 'A' }, { id: 'env-b', name: 'B' }] } },
    app: { chats: [chat('c-held')] },
    sync: {
      pushes: 0, pulls: 0,
      async push() { this.pushes++; await self.settings(win.__sl.S); for (const c of win.__sl.app.chats) await self.put(c); },
      async pull() {
        this.pulls++;
        if (!takes) return;
        // P1 since E2: the settings are applied path by path, so an item stays the object it was, changed in place
        if (inPlace) { const there = await probe.settingsOnServer(api); for (const s of win.__sl.S.skills) Object.assign(s, there.skills.find(x => x.id === s.id)); return; }
        win.__sl.S = await probe.settingsOnServer(api);
        win.__sl.app.chats = await Promise.all(win.__sl.app.chats.map(async c => (await probe.chatOnServer(api, c.id)) || c));
      },
    },
  } };
  return { win, sl: async (fn, arg) => {
    const was = globalThis.window; globalThis.window = win;
    try { return JSON.parse(JSON.stringify(await new Function('return (' + fn.toString() + ')')()(arg)) ?? null); } finally { globalThis.window = was; }
  } };
}

test('anew: another device changes an item that the page holds, and the page pulls; it says whether the page holds a new object or the change then', LIMIT, async t => {
  const api = await apiFor(t);
  const today = standInPage(api, { takes: true });
  assert.equal(await probe.anew(api, today, { list: 'skills' }), true, 'the first skill');
  assert.equal((await probe.settingsOnServer(api)).skills[0].mark.startsWith('phone '), true, 'the mark of the other device');
  assert.deepEqual((await probe.settingsOnServer(api)).skills[1], { id: 'beta', name: 'Beta', on: false }, 'and nothing else changed');
  assert.ok(today.win.__sl.sync.pushes >= 1, 'the page sent what it has first');
  assert.equal(await probe.anew(api, today, { list: 'sandbox.envs', id: 'env-b' }, { device: 'tablet' }), true, 'an environment, by its id');
  assert.match((await probe.settingsOnServer(api)).sandbox.envs[1].mark, /^tablet /);
  assert.equal((await probe.settingsOnServer(api)).sandbox.envs[0].mark, undefined);
  assert.equal(await probe.anew(api, today, { chat: 'c-held', title: 'Renamed on the phone' }), true, 'a chat');
  assert.equal((await probe.chatOnServer(api, 'c-held')).title, 'Renamed on the phone');
  await assert.rejects(probe.anew(api, today, { list: 'skills', id: 'gamma' }), /holds no item gamma of skills/);
  await assert.rejects(probe.anew(api, today, { chat: 'c-other' }), /holds no chat c-other/);

  // P1 since E2: the item stays the object it was, and the other device's change is in it: that counts as come too.
  const inPlace = standInPage(api, { takes: true, inPlace: true }), held = inPlace.win.__sl.S.skills[0];
  assert.equal(await probe.anew(api, inPlace, { list: 'skills' }), true, 'the change came into the same object');
  assert.equal(inPlace.win.__sl.S.skills[0], held, 'the same object');
  assert.match(held.mark, /^phone /);

  // P1: nothing of what this page sent comes back, and here nothing else either: asked again until the time is up
  const p1 = standInPage(api, { takes: false });
  const t0 = Date.now();
  assert.equal(await probe.anew(api, p1, { list: 'skills' }, { ms: 1200 }), false);
  assert.ok(Date.now() - t0 >= 1200, 'it waited the time it was given');
  assert.ok(p1.win.__sl.sync.pulls >= 2, 'and asked more than once');
});

test('today\'s server (the API before the sync server part) gives the same shape: its deletes with revision 0, in one page', { ...LIMIT, skip: SKIP_OLD }, async t => {
  const now = await apiFor(t), today = await apiFor(t, { server: oldServer });
  const me = await call(today, 'GET', '/api/me');
  assert.equal(me.json.sync, undefined, 'today\'s server does not say which sync it speaks');
  const c1 = chat('chat-1'), c2 = chat('chat-2'), s = { theme: 'light', lock: { salt: 'salt-old' } }, projects = [{ id: 'p-1', name: 'Work' }];
  for (const api of [now, today]) {
    const dev = probe.asDevice(api, 'phone');
    await dev.put(c1); await dev.put(c2); await dev.del('chat-2');
    await dev.settings(s);      // the chats went up before the lock: under it, this server takes only sealed ones
    await dev.projects(api === now ? { enc: 'sealed projects' } : projects);
  }
  const pages = [];
  const copy = await probe.serverCopy(today, { onPage: a => pages.push(a) }), labelled = await probe.serverCopy(now);
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(labelled).sort());
  assert.equal(pages.length, 1, 'today\'s server answers in one go');
  assert.equal(copy.pages, 1);
  assert.equal(copy.chats.length, 1);
  assert.deepEqual(Object.keys(copy.chats[0]).sort(), Object.keys(labelled.chats[0]).sort());
  assert.equal(copy.chats[0].id, 'chat-1'); assert.ok(copy.chats[0].rev > 0, 'the revision of its record');
  assert.equal(copy.chats[0].k, ''); assert.deepEqual(copy.chats[0].hist, []);
  assert.deepEqual(copy.chats[0].data, c1);
  assert.deepEqual(copy.deleted, [['chat-2', 0]], 'today\'s server lists a delete without its revision');
  assert.deepEqual(labelled.deleted.map(([id]) => id), ['chat-2']);
  assert.deepEqual(copy.settings.data, s);
  assert.deepEqual(Object.keys(copy.settings).sort(), Object.keys(labelled.settings).sort());
  assert.deepEqual(copy.projects.data, projects);
  assert.equal(copy.lock, 'salt-old'); assert.equal(labelled.lock, 'salt-old');
  assert.equal(copy.oldSeen, null); assert.equal(copy.legacy, 0); assert.equal(copy.boot, null); assert.equal(copy.maxChat, null);
  assert.equal(typeof copy.now, 'number');
  assert.deepEqual(await probe.chatOnServer(today, 'chat-1'), c1);
  assert.equal(await probe.chatOnServer(today, 'chat-2'), null);
  assert.deepEqual(await probe.settingsOnServer(today), s);
  // today's server keeps the writes of asDevice as records: they were today's requests, without a label
  const raw = await call(today, 'GET', '/api/sync?since=0');
  assert.deepEqual(raw.json.chats.map(r => r.data.id), ['chat-1']);
  assert.deepEqual(raw.json.deleted, ['chat-2']);
  // and the read made through a page gives the same (today's now is a reading of the clock)
  assert.deepEqual({ ...await probe.pageCopy(pageAt(today.url)), now: 0 }, { ...copy, now: 0 });
});

test('today\'s server: editSettings, editChat and cursorOf make today\'s requests', { ...LIMIT, skip: SKIP_OLD }, async t => {
  const today = await apiFor(t, { server: oldServer }), dev = probe.asDevice(today, 'phone'), laptop = probe.asDevice(today, 'laptop');
  assert.equal(await laptop.editSettings(d => { d.theme = 'light'; }), null, 'no settings yet');
  await dev.put(chat('chat-1')); await dev.put(chat('chat-2')); await dev.del('chat-2');
  await dev.settings({ theme: 'dark', skills: [{ id: 'alpha', name: 'Alpha' }] });
  await laptop.editSettings(d => { d.skills[0].mark = 'laptop'; });
  assert.deepEqual(await probe.settingsOnServer(today), { theme: 'dark', skills: [{ id: 'alpha', name: 'Alpha', mark: 'laptop' }] });
  await laptop.editChat('chat-1', c => { c.title = 'Renamed on the laptop'; });
  assert.equal((await probe.chatOnServer(today, 'chat-1')).title, 'Renamed on the laptop');
  assert.equal(await laptop.editChat('chat-2', c => { c.title = 'back'; }), null, 'a deleted chat is not brought back');
  const at = await probe.cursorOf(today);
  assert.ok(typeof at === 'number' && at >= Date.now() - 60000, 'today\'s cursor is a reading of the clock: ' + at);
});

test('a stand-in that answers as today\'s server does is read the same way, also through a page', LIMIT, async t => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.method + ' ' + req.url);
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/me') return json(200, { email: 'me@example.com' });
    if (u.pathname === '/api/sync') return json(200, { now: 1764000000123, chats: [{ rev: 7, data: chat('a') }, { rev: 9, data: { id: 'b', updatedAt: 1, enc: 'sealed' } }], deleted: ['gone-1', 'gone-2'],
      settings: { rev: 3, data: { theme: 'dark', lock: { salt: 'salt-x' } } } });
    return json(404, { error: 'no' });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => server.close(r)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const copy = await probe.serverCopy(url);
  assert.deepEqual(copy, {
    chats: [{ id: 'a', rev: 7, k: '', hist: [], data: chat('a') }, { id: 'b', rev: 9, k: '', hist: [], data: { id: 'b', updatedAt: 1, enc: 'sealed' } }],
    deleted: [['gone-1', 0], ['gone-2', 0]],
    settings: { rev: 3, k: '', hist: [], data: { theme: 'dark', lock: { salt: 'salt-x' } } }, projects: null,
    lock: 'salt-x', oldSeen: null, legacy: 0, boot: null, maxChat: null, now: 1764000000123, pages: 1,
  });
  assert.ok(seen.includes('GET /api/sync?since=0'), 'today\'s request, without a label: ' + seen.join(', '));
  assert.deepEqual(await probe.pageCopy(pageAt(url)), copy);
  assert.deepEqual(await probe.chatOnServer(url, 'a'), chat('a'));
  assert.deepEqual(await probe.settingsOnServer(url), { theme: 'dark', lock: { salt: 'salt-x' } });
});

test('repoUnderTest is SYNC_REPO when it is set, else this checkout', () => {
  const was = process.env.SYNC_REPO;
  try {
    delete process.env.SYNC_REPO;
    assert.equal(probe.repoUnderTest(), ROOT);
    process.env.SYNC_REPO = path.join(tmp, 'elsewhere', '..', 'old');
    assert.equal(probe.repoUnderTest(), path.join(tmp, 'old'));
  } finally { if (was === undefined) delete process.env.SYNC_REPO; else process.env.SYNC_REPO = was; }
});
