'use strict';
// The model of today's page (test/helpers/p0-today.mjs) against the page itself (web/app of this checkout), so that
// the model cannot drift from the page unseen. The API tests (api/test/sync-v1.test.js) drive the server with the
// model; whatever the model gets wrong there, they would get wrong too.
//   node --test test/unit/p0-today.test.js
//
// Three layers, each on fixed inputs:
//   1. the rules (core/sync-merge.js): every function the page exports there gives the model's answer;
//   2. what goes over the line (core/wire.js) and what the screen says of sync (ui/syncstate.js), run in a Node process
//      of its own with the page's modules;
//   3. the decisions of core/sync.js: the page's own sync and the model run the same steps against the same pretend
//      server of today (every request, the states, the events, the timers that wait, the notes and the chats).
// The page is bae6b0b's page, the page this server ships with, and no longer the page of this checkout: the page part of
// SYNC (P1) changes the rules and the engine there, and the model stands for an old page now, as p0-model.mjs does for
// ed2a796. bae6b0b's web/app is copied once out of git into a folder of its own (before), so this file keeps guarding
// the copy; without git or that commit in the history (a shallow clone) its tests skip and say why.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..'), TODAY = 'bae6b0b';
const MODEL = path.join(ROOT, 'test', 'helpers', 'p0-today.mjs'), OLD_MODEL = path.join(ROOT, 'test', 'helpers', 'p0-model.mjs');
const load = f => import(pathToFileURL(f).href);
const SKIP = (() => {
  try { execFileSync('git', ['-C', ROOT, 'cat-file', '-e', TODAY + '^{commit}'], { stdio: 'ignore' }); return false; }
  catch { return `needs git and commit ${TODAY} (the page this model stands for) in the history of this checkout`; }
})();
const LIMIT = { timeout: 120000, skip: SKIP };
// PAGE: the folder of bae6b0b's web/app, made before the first test and removed after the last.
let COPY = null, PAGE = null;
test.before(() => {
  if (SKIP) return;
  COPY = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-p0-page-'));
  const tar = execFileSync('git', ['-C', ROOT, 'archive', TODAY, 'web/app'], { maxBuffer: 1 << 30 });
  execFileSync('tar', ['-x', '-C', COPY], { input: tar });
  PAGE = path.join(COPY, 'web', 'app');
});
test.after(() => { if (COPY) fs.rmSync(COPY, { recursive: true, force: true }); });

// Runs script in a Node process of its own with the page's modules loaded, and gives back what it put in `out`.
// preload: the browser storage when the page loads. The start gives: store (the storage), the page's modules, timers
// that only run when the script says so (settle(), tick()), the pretend server (server, made by SERVER below from plan).
function page(script, { preload = {}, plan = {} } = {}) {
  const url = f => JSON.stringify(pathToFileURL(path.join(PAGE, f)).href);
  const start = `
    const store = new Map(Object.entries(${JSON.stringify(preload)}));
    globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); }, key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
    globalThis.location = { protocol: 'https:', href: '', reload() {} };
    const syncState = { textContent: '', className: '' };
    globalThis.document = { visibilityState: 'visible', addEventListener() {}, getElementById: id => id === 'syncState' ? syncState : null };
    globalThis.window = { addEventListener() {} };
    // The timers of the page wait until the script runs them: settle() runs what is due at once (0 ms) and the write of
    // the vault (150 ms); tick() runs the one that waits longest to be next (a push after a change, a retry).
    // Real time passes between the turns, so that what the page did not wait for (sealing the vault) gets done.
    const timers = new Map(), realTimeout = setTimeout; let tid = 0;
    globalThis.setTimeout = (fn, ms = 0) => { timers.set(++tid, { fn, ms }); return tid; };
    globalThis.clearTimeout = id => { timers.delete(id); };
    globalThis.setInterval = () => 0;
    const pause = ms => new Promise(r => realTimeout(r, ms));
    async function settle() {
      for (let i = 0; i < 200; i++) {
        await pause(15);
        let now = [...timers].find(([, t]) => t.ms <= 150);
        if (!now) { await pause(40); now = [...timers].find(([, t]) => t.ms <= 150); }
        if (!now) return;
        timers.delete(now[0]); await now[1].fn();
      }
    }
    async function tick() { await settle(); const next = [...timers].sort((a, b) => a[1].ms - b[1].ms)[0]; if (next) { timers.delete(next[0]); await next[1].fn(); } await settle(); }
    const waiting = () => [...timers.values()].map(t => t.ms).sort((a, b) => a - b);
    const server = (${SERVER})(${JSON.stringify(plan)});
    globalThis.fetch = server.fetch;
    const { S } = await import(${url('core/settings.js')});
    const { app } = await import(${url('core/app.js')});
    const { on } = await import(${url('core/events.js')});
    await import(${url('core/chats.js')});
    const { saveSettings, saveChats, saveProjects } = await import(${url('core/save.js')});
    const { SYNC } = await import(${url('core/sync.js')});
    const seal = await import(${url('core/seal.js')});
    const vault = await import(${url('core/vault.js')});
    const wire = await import(${url('core/wire.js')});
    const { paintSyncState } = await import(${url('ui/syncstate.js')});
    const { LS_CHATS, LS_PROJ } = await import(${url('core/storage.js')});
    const { secretsIn } = await import(${url('core/secrets.js')});
    const out = {};
  `;
  const end = `\nprocess.stdout.write(JSON.stringify(out) + '\\n', () => process.exit(0));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', start + script + end], { encoding: 'utf8', timeout: 100000 }));
}

// A pretend Sleutel server as today's API (bae6b0b, api/lib/storage.js) answers the page: one counter for every
// revision, every upload written at once, a delete leaves a tombstone. plan: what it holds at the start ({settings,
// projects, chats, deleted: {id: rev}, rev}) and the requests that fail ({'PUT /settings': [200, 401]}: the first such
// request is answered as usual, the second gets 401, the ones after as usual). It is source text, so that the page's
// process and this one make the same server from it.
const SERVER = `plan => {
  const s = { rev: plan.rev || 0, settings: plan.settings || null, projects: plan.projects || null, chats: { ...(plan.chats || {}) }, deleted: { ...(plan.deleted || {}) } };
  const seen = {}, log = [];
  const reply = (status, x) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
  const summary = body => {
    if (!body) return null;
    const b = JSON.parse(body);
    if (b.put || b.del) return { put: (b.put || []).map(c => c.enc ? [c.id, Object.keys(c).join(',')] : [c.id, (c.messages || []).length]), del: b.del || [] };
    const d = b.data;
    if (Array.isArray(d)) return { projects: d.map(p => p.id) };
    if (d && d.enc && !('theme' in d)) return { projects: Object.keys(d).join(',') };
    return { keys: Object.keys(d).sort().join(','), theme: d.theme, lock: !!d.lock, vault: !!d.vault, plainKeys: Object.keys(d.keys || {}).length };
  };
  const set = (plan.set || []);
  const fetch = async (to, o = {}) => {
    const m = /^\\/api(\\/[^?]*)(?:\\?(.*))?$/.exec(String(to)), method = o.method || 'GET';
    if (!m) return new Response('not here', { status: 404 });
    const [, where, query] = m, name = method + ' ' + where, n = seen[name] = (seen[name] || 0) + 1;
    const fail = plan.fail && plan.fail[name] && plan.fail[name][n - 1];
    log.push([name + (query ? '?' + query : ''), summary(o.body), fail && fail !== 200 ? fail : 200]);
    if (fail && fail !== 200) return reply(fail, { error: 'pretend' });
    if (where === '/me') return reply(200, { email: 'me@example.com' });
    if (where === '/sync') {
      const since = Number(new URLSearchParams(query).get('since')) || 0, r = { now: s.rev, chats: [], deleted: [] };
      for (const [id, c] of Object.entries(s.chats)) if (c.rev > since) r.chats.push(c);
      for (const [id, rev] of Object.entries(s.deleted)) if (rev > since) r.deleted.push(id);
      for (const k of ['settings', 'projects']) if (s[k] && s[k].rev > since) r[k] = s[k];
      return reply(200, r);
    }
    const body = o.body ? JSON.parse(o.body) : {};
    if (method === 'PUT' && (where === '/settings' || where === '/projects')) { s[where.slice(1)] = { rev: ++s.rev, data: body.data }; return reply(200, { rev: s.rev }); }
    if (method === 'POST' && where === '/batch') {
      const revs = {};
      for (const c of body.put || []) { s.chats[c.id] = { rev: ++s.rev, data: c }; delete s.deleted[c.id]; revs[c.id] = s.rev; }
      for (const id of body.del || []) { delete s.chats[id]; s.deleted[id] = ++s.rev; revs[id] = s.rev; }
      return reply(200, { revs, now: s.rev });
    }
    return reply(404, { error: 'not here' });
  };
  // What another device does meanwhile: its settings, a chat or a delete.
  const other = what => {
    if (what.settings) s.settings = { rev: ++s.rev, data: what.settings };
    if (what.chat) s.chats[what.chat.id] = { rev: ++s.rev, data: what.chat };
    if (what.del) { delete s.chats[what.del]; s.deleted[what.del] = ++s.rev; }
  };
  return { fetch, log, other, state: s };
}`;

/* ======================================================================================================== */
/* 1. The rules: core/sync-merge.js                                                                         */
/* ======================================================================================================== */

const LOCK_A = { salt: 'c2FsdC1h', check: { iv: 'aXYtYQ==', data: 'ZGF0YS1h' } }, LOCK_B = { salt: 'c2FsdC1i', check: { iv: 'aXYtYg==', data: 'ZGF0YS1i' } };
const chatAt = (id, updatedAt, texts = ['q', 'a'], more = {}) => ({ id, title: 'Chat ' + id, updatedAt, messages: texts.map((text, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text }] })), ...more });
const settingsWith = more => ({ keys: { openai: 'sk-pretend-1' }, localUrl: 'http://127.0.0.1:11434', localKey: 'lk', theme: 'dark', connectors: [{ id: 'c1', token: 't' }],
  memory: { on: true, items: [{ text: 'likes tea' }] }, sideClosed: true, ...more });
const PW = (items, gone = []) => ({ items, gone });
const item = (id, updatedAt, more = {}) => ({ id, updatedAt, kind: 'login', name: 'n-' + id, ...more });

// Every input a rule is given, frozen: a rule that changes what it is given throws.
const frozen = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(frozen); } return v; };
const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));

// The cases per rule: [name, list of argument lists]. A function given as an argument (sigOf, tooBig) is made on both sides.
const sigOf = h => c => h('t' + JSON.stringify(c));
const CASES = {
  hash: [[''], ['a'], ['Résumé ✓ 😀'], ['x'.repeat(5000)]],
  lockTag: [[{}], [{ lock: LOCK_A }], [{ lock: null }]],
  signature: [['', { a: 1 }], [LOCK_A.salt, chatAt('c', 5)], ['', []]],
  syncedSettings: [[settingsWith({})], [settingsWith({ passwords: PW([item('p', 1)]) })], [settingsWith({ lock: LOCK_A, passwords: PW([item('p', 1)]) })]],
  settingsVerdict: (() => { const all = []; for (const s of [undefined, LOCK_A, LOCK_B]) for (const l of [undefined, LOCK_A]) for (const dirty of [false, true]) for (const first of [false, true]) for (const moved of [false, true, undefined]) all.push([s, l, dirty, first, moved]); return all; })(),
  settingsToTake: [[settingsWith({}), { theme: 'light', vault: { iv: 'x', data: 'y' }, lock: LOCK_A, passwords: PW([]) }], [settingsWith({}), { theme: 'light' }], [settingsWith({}), { theme: 'light', memory: null }],
    [{ sideClosed: false }, { theme: 'light', memory: { on: false } }]],
  secretsOf: [[settingsWith({})], [settingsWith({ maskSeen: { a: 1 }, passwords: PW([item('p', 1)]), services: [{ id: 's', url: 'http://x' }] })]],
  secretsToUse: [[null, { keys: { a: 'k' }, localKey: '' }], [{ keys: { b: 'k' }, connectors: 'no', memory: { on: true, items: [] } }, { keys: { a: 'k' }, localUrl: 'http://mine' }],
    [{ keys: {}, localUrl: 'http://vault', services: [] }, { keys: { a: 'k' }, localUrl: 'http://mine', services: [{ id: 'x' }] }]],
  keysOfBoth: [[{ a: '1', b: '2' }, { b: '3', c: '4' }]],
  hasPasswords: [[null], [{}], [{ passwords: undefined }], ['text']],
  mergesOnKeep: [[LOCK_A, LOCK_A], [LOCK_A, undefined], [undefined, undefined], [LOCK_A, LOCK_B], [undefined, LOCK_A]],
  mergePasswords: [[PW([item('a', 5), item('b', 5)], [{ id: 'c', at: 9 }]), PW([item('a', 7), item('c', 8), item('d', 1)], [{ id: 'b', at: 6 }]), 10],
    [undefined, PW([item('a', 1)]), 10], [PW([item('a', 1)], [{ id: 'z', at: 1 }]), PW([], [{ id: 'z', at: 1 }]), 1 + 91 * 864e5], [{ items: 'no' }, null, 5],
    [PW([item('a', 3, { pass: 'mine' })]), PW([item('a', 3, { pass: 'theirs' })]), 4]],
  projectsAfterPull: [[[{ id: 'p1' }], [{ id: 'p2' }, { id: 'p1', name: 'x' }], true], [[{ id: 'p1' }], [{ id: 'p2' }], false]],
  isChat: [[null], [{ id: 'a' }], [{ id: 'a', messages: [] }], [{ messages: [] }]],
  syncable: [[{ id: 'a' }], [{ id: 'a', private: true }], [{ id: 'a', _slim: true }]],
  localChatWins: (() => { const all = [], h = s => String(s.length); for (const local of [undefined, chatAt('c', 5), chatAt('c', 5, ['q'], { _slim: true }), chatAt('c', 3)]) for (const synced of [undefined, 'x', sigOf(h)(chatAt('c', 5))]) all.push([local, chatAt('c', 4, ['q', 'a', 'b']), synced, 'SIG']); return all; })(),
  deleteApplies: [[chatAt('c', 5), undefined, 'SIG'], [chatAt('c', 5), 'other', 'SIG'], [chatAt('c', 5), 'SAME', 'SIG']],
  deletedHere: [[{ a: 'x', b: 'y', c: 'z' }, [{ id: 'b' }]], [{}, [{ id: 'a' }]]],
  carriedBack: [[[{ id: 'a' }], [{ id: 'a', t: 1 }, { id: 'b' }, { id: 'b', t: 2 }, { id: 'c' }]]],
  wireSize: [[{ id: 'a', t: 'é' }]],
};

test('every rule of core/sync-merge.js gives the model\'s answer on fixed inputs', { skip: SKIP }, async () => {
  const page = await load(path.join(PAGE, 'core', 'sync-merge.js')), model = await load(MODEL);
  const missing = Object.keys(page).filter(k => typeof page[k] === 'function' && typeof model[k] !== 'function');
  assert.deepEqual(missing, [], 'the model has every rule the page has, by the same name');
  let n = 0;
  for (const [name, cases] of Object.entries(CASES)) {
    if (!page[name]) { assert.equal(cases.length, 0, name + ' is not a rule of the page'); continue; }
    for (const args of cases) {
      const on = side => args.map(a => a === 'SIG' ? sigOf(side.hash) : a === 'SAME' ? sigOf(side.hash)(args[0]) : frozen(copy(a)));
      assert.deepEqual(copy(model[name](...on(model))), copy(page[name](...on(page))), `${name}(${JSON.stringify(args).slice(0, 120)})`);
      n++;
    }
  }
  // unknownTo gives a test: its answers on a list.
  for (const [mine, theirs] of [[[{ id: 'a' }], [{ id: 'a' }, { id: 'b' }]]]) assert.deepEqual(theirs.filter(model.unknownTo(mine)), theirs.filter(page.unknownTo(mine)));
  // uploadBatches: what goes in which request, and when tooBig is called (sizes faked, as the page lets it be).
  const sizes = { a: 3e6, b: 4e6, c: 2e6, huge: 96e6, d: 7e6, e: 9e6 }, put = Object.keys(sizes).map(id => ({ id }));
  for (const del of [[], ['x', 'y']]) {
    const run = side => { const told = [], steps = []; for (const s of side.uploadBatches(put, del, { tooBig: c => told.push([c.id, steps.length]), sizeOf: c => sizes[c.id] })) steps.push({ put: s.put.map(c => c.id), del: s.del }); return { steps, told }; };
    assert.deepEqual(run(model), run(page));
    n++;
  }
  assert.ok(n > 100, `${n} cases`);
});

test('the model signs and seals as the page does: hash and b64 in pieces, and a seal of 3 MB opens again; the model of ed2a796 cannot seal it', LIMIT, async () => {
  const model = await load(MODEL), sealJs = await load(path.join(PAGE, 'core', 'seal.js')), old = await load(OLD_MODEL);
  const bytes = new Uint8Array(3 * 1024 * 1024 + 7).map((_, i) => (i * 7919) % 256);
  assert.equal(model.b64(bytes), sealJs.b64(bytes), 'the same text for the same bytes');
  assert.deepEqual([...model.unb64(model.b64(bytes))].slice(-20), [...bytes].slice(-20));
  const key = await model.deriveKey('a made-up passphrase', 'c2FsdHNhbHRzYWx0c2FsdA==');
  const big = { id: 'chat-big', text: 'x'.repeat(3 * 1024 * 1024) };
  assert.deepEqual(await model.unseal(await model.seal(big, key), key), big);
  // The page of ed2a796 handed every byte to one call: above about 125,000 it overflows the stack, in Node as in browsers.
  await assert.rejects(old.seal({ text: 'x'.repeat(400 * 1024) }, key), RangeError);
});

/* ======================================================================================================== */
/* 2. What goes over the line, and the words of the state                                                   */
/* ======================================================================================================== */

const SALT = 'c2FsdHNhbHRzYWx0c2FsdA==', PASS = 'a made-up passphrase';
const SETTINGS = { skills: [], keys: { openai: 'sk-pretend-1' }, localUrl: 'http://127.0.0.1:11434', localKey: 'lk-pretend', effort: 'medium', theme: 'light', sideClosed: true,
  connectors: [{ id: 'c1', token: 'pretend' }], memory: { on: true, items: [{ text: 'likes tea' }] }, maskSeen: { m1: ['Anna'] }, services: [{ id: 's1', url: 'http://127.0.0.1:8080' }],
  passwords: { items: [{ id: 'p1', kind: 'login', name: 'n', pass: 'pretend', updatedAt: 3 }], gone: [] } };
const CHATS = [chatAt('chat-1', 11), chatAt('chat-2', 12, ['q', 'a', 'more'])], PROJECTS = [{ id: 'proj-1', name: 'Garden' }];

test('what goes over the line is what core/wire.js sends: chats {id, updatedAt, enc}, settings with the vault and no secret readable, projects {enc}', LIMIT, async () => {
  const got = page(`
    const key = await seal.deriveKey(${JSON.stringify(PASS)}, ${JSON.stringify(SALT)});
    Object.assign(S, ${JSON.stringify(SETTINGS)}); app.chats = ${JSON.stringify(CHATS)}; app.projects = ${JSON.stringify(PROJECTS)};
    out.plain = { chat: await wire.wireChat(app.chats[0]), settings: await wire.wireSettings(), projects: await wire.wireProjects() };
    S.lock = { salt: ${JSON.stringify(SALT)}, check: await seal.seal({ ok: true }, key) }; app.vaultKey = key;
    out.sealed = { chat: await wire.wireChat(app.chats[1]), settings: await wire.wireSettings(), projects: await wire.wireProjects() };
    out.again = await wire.wireSettings();
  `);
  const M = await load(MODEL), key = await M.deriveKey(PASS, SALT);
  const dev = new M.P0Device({ url: '', account: 'me@example.com' });
  Object.assign(dev.S, copy(SETTINGS)); dev.chats = copy(CHATS); dev.projects = copy(PROJECTS);
  assert.deepEqual({ chat: await dev.wireChat(dev.chats[0]), settings: await dev.wireSettings(), projects: await dev.wireProjects() }, got.plain, 'without a lock: as they are');
  dev.S.lock = got.sealed.settings.lock; dev.vaultKey = key;
  const mine = { chat: await dev.wireChat(dev.chats[1]), settings: await dev.wireSettings(), projects: await dev.wireProjects() };
  // Sealed, each with an iv of its own: the shapes and what opens are compared.
  assert.deepEqual(Object.keys(mine.chat), Object.keys(got.sealed.chat)); assert.deepEqual(Object.keys(got.sealed.chat), ['id', 'updatedAt', 'enc'], 'no k');
  assert.deepEqual(await M.unseal(mine.chat.enc, key), await M.unseal(got.sealed.chat.enc, key));
  const { vault: v1, ...readable1 } = mine.settings, { vault: v2, ...readable2 } = got.sealed.settings;
  assert.deepEqual(readable1, readable2, 'the readable settings');
  assert.deepEqual(readable2.keys, {}); assert.equal(readable2.localKey, ''); assert.deepEqual(readable2.passwords, { items: [], gone: [] }); assert.equal(readable2.localUrl, SETTINGS.localUrl, 'the addresses stay readable');
  assert.ok(!('sideClosed' in readable2));
  assert.deepEqual(await M.unseal(v1, key), await M.unseal(v2, key), 'the vault: keys, local key, connectors, memory, mask names, passwords and addresses');
  assert.deepEqual(Object.keys(await M.unseal(v2, key)), ['keys', 'localKey', 'connectors', 'memory', 'maskSeen', 'passwords', 'localUrl', 'services']);
  assert.deepEqual(Object.keys(mine.projects), ['enc']); assert.deepEqual(await M.unseal(mine.projects.enc, key), await M.unseal(got.sealed.projects.enc, key));
  // The vault is sealed once for the same secrets: a second push sends the same blob.
  assert.deepEqual(got.again.vault, got.sealed.settings.vault);
  assert.deepEqual((await dev.wireSettings()).vault, mine.settings.vault);
});

test('the words of each state are those of ui/syncstate.js', LIMIT, async () => {
  const at = Date.UTC(2026, 11, 10, 9, 41), states = ['ok', 'syncing', 'starting', 'locked', 'offline', 'expired', 'local', 'other'];
  const got = page(`
    out.words = [];
    for (const lock of [false, true]) for (const lastOk of [0, ${at}]) for (const s of ${JSON.stringify(states)}) {
      if (lock) S.lock = { salt: 'x' }; else delete S.lock;
      paintSyncState(s, lastOk); out.words.push([s, lastOk, lock, syncState.textContent]);
    }
  `);
  const M = await load(MODEL);
  for (const [s, lastOk, lock, words] of got.words) assert.equal(M.syncWords(s, lastOk, lock), words, `${s} ${lastOk} ${lock}`);
  assert.equal(M.syncWords('expired', 0, false), 'Your session ended. Reload the page to sign in again.');
});

/* ======================================================================================================== */
/* 3. The decisions of core/sync.js                                                                         */
/* ======================================================================================================== */

// A scenario: plan (the pretend server's start), preload (the storage of the page) and steps, run by the page and by
// the model. A step is one of:
//   init      the page loads (SYNC.init)                    pull     the half-minute pull
//   settle    what is due at once runs                      tick     the timer that is next runs (a push, a retry)
//   {theme}   a change of the settings in Settings          {add}    a new chat; {say: [id, text, at]} a message
//   {other}   another device changes the server meanwhile  lockOn   encryption on here (as ui/lock.js turns it on)
// What is compared afterwards: every request with what it carried, the states one after the other, the events, the
// timers that wait, the notes of sync, the chats, the theme and the lock, and what the storage of the page holds.
const EVENTS = ['data-changed', 'settings-replaced', 'passphrase-needed', 'relocked', 'encryption-off-elsewhere', 'chats-deleted', 'notice', 'unlocked'];
const ACCOUNT = { 'sleutel.account': 'me@example.com' };
const STORE_SETTINGS = { keys: {}, localUrl: '', localKey: '', effort: 'medium', effortOk: {}, provider: 'anthropic', name: '', theme: 'dark', system: '', maxTokens: 8192, autoTitle: true, fileHint: true, model: '', models: {}, sideClosed: false,
  skills: [], connectors: [], saved: { local: 0, frontier: 0 }, saveWeb: true, tierModels: {}, memory: { on: true, items: [] }, compare: { on: false, models: [] }, readLinks: true };
const K = n => `sleutel.u.me@example.com.${n}`;
const fresh = (chats = []) => ({ ...ACCOUNT, [K('settings.v1')]: JSON.stringify(STORE_SETTINGS), [K('chats.v1')]: JSON.stringify(chats) });

function runPage({ plan, preload, steps }) {
  return page(`
    const events = [], states = [];
    on('sync-state-changed', paintSyncState);            // as main.js listens
    on('sync-state-changed', s => { if (states[states.length - 1] !== s) states.push(s); });
    for (const n of ${JSON.stringify(EVENTS)}) on(n, () => events.push(n));
    for (const step of ${JSON.stringify(steps)}) {
      if (step === 'init') await SYNC.init();
      else if (step === 'pull') await SYNC.pull();
      else if (step === 'settle') await settle();
      else if (step === 'tick') await tick();
      else if (step === 'lockOn') {
        // ui/lock.js enableLock (lines 122 to 144) without the dialog and the project files: key, lock and vault first,
        // the vault written, then the key and the lock taken, the settings saved and the readable copies removed.
        const salt = ${JSON.stringify(SALT)}, key = await seal.deriveKey(${JSON.stringify(PASS)}, salt), lock = { salt, check: await seal.seal({ ok: true }, key) };
        const v = JSON.stringify(await seal.seal({ chats: app.chats.filter(c => !c.private), projects: app.projects, ...secretsIn(S) }, key));
        localStorage.setItem(vault.LS_VAULT, v);
        vault.forgetKey(); app.vaultKey = key; S.lock = lock; saveSettings(); vault.vaultOpened(v);
        localStorage.removeItem(LS_CHATS); localStorage.removeItem(LS_PROJ);
      }
      else if (step.theme) { S.theme = step.theme; saveSettings(); }
      else if (step.add) { app.chats.unshift(step.add); saveChats(); }
      else if (step.say) { const [id, text, at] = step.say, c = app.chats.find(x => x.id === id); c.messages.push({ role: 'user', content: [{ type: 'text', text }] }); c.updatedAt = at; saveChats(); }
      else if (step.other) server.other(step.other);
    }
    await settle();
    const meta = JSON.parse(localStorage.getItem(${JSON.stringify(K('sync.v1'))}) || '{}');
    Object.assign(out, { requests: server.log, states, events, waiting: waiting(),
      meta: { since: meta.since, sig: Object.keys(meta.sig || {}).sort(), set: !!meta.set, proj: !!meta.proj, lockSeen: meta.lockSeen || '' },
      chats: app.chats.map(c => [c.id, c.messages.length]), theme: S.theme, lock: !!S.lock, unlocked: !!app.vaultKey, keys: Object.keys(S.keys).sort(),
      stored: [...store.keys()].sort(), words: syncState.textContent.replace(/ at [^,]+/, ' at HH:MM') });
  `, { preload, plan });
}

async function runModel({ plan, preload, steps }) {
  const M = await load(MODEL), server = new Function('return ' + SERVER)()(copy(plan));
  const dev = new M.P0Device({ url: '', store: new M.Store(preload), fetch: server.fetch });
  const states = [], seen = dev.setState.bind(dev);
  dev.setState = s => { if (states[states.length - 1] !== s) states.push(s); seen(s); };
  const settle = async () => { await dev.idle(); while (dev.due && dev.due.ms === 0) await dev.flush(); await dev.idle(); };
  for (const step of steps) {
    if (step === 'init') await dev.init();
    else if (step === 'pull') await dev.pull();
    else if (step === 'settle') await settle();
    else if (step === 'tick') { await settle(); await dev.flush(); await settle(); }
    else if (step === 'lockOn') await dev.lockOn(PASS, SALT);
    else if (step.theme) dev.changeSettings(S => { S.theme = step.theme; });
    else if (step.add) dev.addChat(copy(step.add));
    else if (step.say) { const [id, text, at] = step.say; dev.edit(id, c => { c.messages.push({ role: 'user', content: [{ type: 'text', text }] }); }, at); }
    else if (step.other) server.other(step.other);
  }
  await settle();
  const meta = JSON.parse(dev.store.getItem(K('sync.v1')) || '{}');
  // The page's answer comes through JSON from its child process; the model's goes the same way.
  return copy({ requests: server.log, states, events: dev.events.filter(e => EVENTS.includes(e)), waiting: dev.due ? [dev.due.ms] : [],
    meta: { since: meta.since, sig: Object.keys(meta.sig || {}).sort(), set: !!meta.set, proj: !!meta.proj, lockSeen: meta.lockSeen || '' },
    chats: dev.chats.map(c => [c.id, c.messages.length]), theme: dev.S.theme, lock: !!dev.S.lock, unlocked: !!dev.vaultKey, keys: Object.keys(dev.S.keys).sort(),
    stored: Object.keys(dev.store.items).sort(), words: dev.shown().replace(/ at [^,]+/, ' at HH:MM') });
}

const SERVER_LOCK = async () => {
  const M = await load(MODEL), key = await M.deriveKey('another passphrase', 'b3RoZXJzYWx0b3RoZXJzYQ==');
  return { lock: { salt: 'b3RoZXJzYWx0b3RoZXJzYQ==', check: await M.seal({ ok: true }, key) }, vault: await M.seal({ keys: { openai: 'sk-pretend-theirs' } }, key) };
};
const ON_SERVER = { rev: 7, settings: { rev: 5, data: { ...STORE_SETTINGS, sideClosed: undefined, theme: 'light' } }, projects: { rev: 6, data: [{ id: 'proj-1', name: 'Garden' }] },
  chats: { 'chat-s': { rev: 7, data: chatAt('chat-s', 7) } }, deleted: { 'chat-d': 4 } };

const SCENARIOS = {
  'the first sync of a browser takes what the server has, and sends its own chats and the mix of the settings': () => ({
    plan: ON_SERVER, preload: fresh([chatAt('chat-here', 3)]), steps: ['init', 'settle'] }),
  'settings changed here: the push takes the news first, then sends the settings, the projects and the chats': () => ({
    plan: ON_SERVER, preload: fresh(), steps: ['init', 'settle', { other: { chat: chatAt('chat-other', 9) } }, { theme: 'blue' }, { add: chatAt('chat-new', 20) }, 'tick'] }),
  'only a chat changed here: the push sends it without a pull first': () => ({
    plan: ON_SERVER, preload: fresh(), steps: ['init', 'settle', { other: { chat: chatAt('chat-other', 9) } }, { say: ['chat-s', 'more', 30] }, 'tick'] }),
  'a 401 on the settings stops the push before the chats, says the session ended, and nothing is tried again': () => ({
    plan: { ...ON_SERVER, fail: { 'PUT /settings': [200, 401] } }, preload: fresh(), steps: ['init', 'settle', { add: chatAt('chat-new', 20) }, { theme: 'blue' }, 'tick'] }),
  'another failure of the push is Offline, and the push is tried again after 20 seconds': () => ({
    plan: { ...ON_SERVER, fail: { 'POST /batch': [200, 500] } }, preload: fresh(), steps: ['init', 'settle', { add: chatAt('chat-new', 20) }, 'tick', 'tick'] }),
  'GET /api/me that fails is Offline and asked again after 20 seconds; a 401 there says the session ended and asks nothing again': () => ({
    plan: { ...ON_SERVER, fail: { 'GET /me': [500, 401] } }, preload: fresh(), steps: ['init', 'tick', 'tick'] }),
  'a pull that fails is Offline and is not tried again: the push that follows says Synced when it has nothing to send': () => ({
    plan: { ...ON_SERVER, fail: { 'GET /sync': [200, 500] } }, preload: fresh(), steps: ['init', 'settle', 'pull', 'settle'] }),
  'a chat another device deleted goes here, unless it changed here': () => ({
    plan: ON_SERVER, preload: fresh(), steps: ['init', 'settle', { add: chatAt('chat-mine', 20) }, 'tick', { say: ['chat-mine', 'changed here', 40] }, { other: { del: 'chat-mine' } }, { other: { del: 'chat-s' } }, 'pull', 'settle'] }),
  'encryption turned on elsewhere: this page takes the lock, drops its copy and asks for the passphrase (relock)': async () => ({
    plan: ON_SERVER, preload: fresh([chatAt('chat-here', 3)]), steps: ['init', 'settle', { other: { settings: { ...STORE_SETTINGS, sideClosed: undefined, ...(await SERVER_LOCK()) } } }, 'pull', 'settle'] }),
  'encryption turned on elsewhere while the settings changed here: the push takes the lock instead of sending them': async () => ({
    plan: ON_SERVER, preload: fresh(), steps: ['init', 'settle', { other: { settings: { ...STORE_SETTINGS, sideClosed: undefined, ...(await SERVER_LOCK()) } } }, { theme: 'blue' }, { say: ['chat-s', 'offline', 30] }, 'tick'] }),
  'encryption on here: settings, projects and every chat go up sealed': () => ({
    plan: ON_SERVER, preload: fresh([chatAt('chat-here', 3)]), steps: ['init', 'settle', 'lockOn', 'tick'] }),
  'encryption turned off elsewhere while the settings changed here: the page follows, and sends everything readable': () => ({
    plan: ON_SERVER, preload: fresh([chatAt('chat-here', 3)]), steps: ['init', 'settle', 'lockOn', 'tick', { other: { settings: { ...STORE_SETTINGS, sideClosed: undefined, theme: 'green' } } }, { theme: 'blue' }, 'tick'] }),
};

for (const [name, make] of Object.entries(SCENARIOS)) {
  test('the model decides as core/sync.js: ' + name, LIMIT, async () => {
    const scenario = await make(), want = runPage(scenario), got = await runModel(scenario);
    assert.deepEqual(got, want);
  });
}
