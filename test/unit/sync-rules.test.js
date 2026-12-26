'use strict';
// The rules of sync (web/app/core/sync-rules.js), checked without a browser.
//   node --test test/unit/sync-rules.test.js
// Sync is the part of the app that can lose data, so every rule is checked twice. Once with the cases a person
// would name: newer wins, deleted on the other device, edited on both, never synced. And once against OLD below:
// the code as it stood inside core/sync.js before the rules got a module of their own, copied word for word and
// run over every combination of what can differ. A rule that decides differently from the old code fails here.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), { pathToFileURL } = require('url');

const CORE = path.join(__dirname, '..', '..', 'web', 'app', 'core'), FILE = path.join(CORE, 'sync-rules.js');
const rules = () => import(pathToFileURL(FILE).href);          // Node loads the modules of the app as ES modules
const is = assert.strictEqual, same = assert.deepStrictEqual;

// Everything a rule is given here is frozen, all the way down: a rule that changes what it is given throws.
const frozen = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(frozen); } return v; };
const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
// Every combination of one value out of each list.
const combos = (...lists) => lists.reduce((all, list) => all.flatMap(a => list.map(x => [...a, x])), [[]]);
// The same "random" numbers in every run.
const dice = (seed = 7) => () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
const pick = (next, n) => Math.floor(next() * n);

/* ---- OLD: core/sync.js at commit 3ddeb7a. S, app and meta were variables of that module; here they are handed in. ---- */
const OLD = {
  hash: s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length; },
  lockTag: S => S.lock ? S.lock.salt : '',                     // a new passphrase or lock state re-sends everything
  plainSet: S => { const { sideClosed, ...rest } = S; return rest; },   // the sidebar state stays per device
  sigOf: (S, c) => OLD.hash(OLD.lockTag(S) + JSON.stringify(c)),
  setSig: S => OLD.hash(OLD.lockTag(S) + JSON.stringify(OLD.plainSet(S))),
  projSig: (S, app) => OLD.hash(OLD.lockTag(S) + JSON.stringify(app.projects)),

  // pull(): the branch taken for the settings the server sent (sv).
  settingsBranch(sv, S, dirty, first) {
    const lockMoved = JSON.stringify(sv.lock || null) !== JSON.stringify(S.lock || null);
    // applySettings(sv, false), then everything here is dropped and the passphrase is asked for
    if (sv.lock && lockMoved && (!dirty || first)) return 'relock';
    // applySettings(sv, first && dirty); if (!(first && dirty)) meta.set = setSig();
    if (!dirty || first) return first && dirty ? 'mix' : 'take';
    return 'keep';
  },
  // applySettings(sv, mergeKeys). opened stands for "await open({ enc: vault })"; the writes to storage are left out.
  applySettings(S, app, sv, mergeKeys, opened) {
    const side = S.sideClosed, mine = { keys: { ...S.keys }, localKey: S.localKey, connectors: S.connectors, memory: S.memory };
    const vault = sv.vault; delete sv.vault;
    if (!('lock' in sv)) delete S.lock;                                // encryption turned off elsewhere
    Object.assign(S, sv); S.sideClosed = side; if (!S.memory || !Array.isArray(S.memory.items)) S.memory = mine.memory || { on: true, items: [] };
    if (S.lock) {
      const v = vault && app.vaultKey ? opened : null;
      if (v) { S.keys = v.keys || {}; S.localKey = v.localKey || ''; S.connectors = Array.isArray(v.connectors) ? v.connectors : []; if (v.memory) S.memory = v.memory; }
      else Object.assign(S, mine);
    }
    if (mergeKeys) S.keys = { ...mine.keys, ...S.keys };                // keep keys only this device had
  },
  // pull(): the projects the server sent (pd), when that is a list.
  projects(S, app, meta, pd) {
    if (OLD.projSig(S, app) !== meta.proj) { const ids = new Set(app.projects.map(p => p.id)); pd.forEach(p => { if (!ids.has(p.id)) app.projects.push(p); }); }
    else { app.projects = pd; meta.proj = OLD.projSig(S, app); }
  },
  // pull(): the chats this device had before it joined an encrypted account, and how they come back.
  carried: app => app.chats.filter(c => !c.private && !c._slim),
  carryBack(app, carry) { carry.forEach(c => { if (!app.chats.some(x => x.id === c.id)) app.chats.push(c); }); },
  // push(): the chats that go up and the ids that are deleted on the server. "put.push(c)" was "put.push(await wireChat(c))".
  toSend(S, app, meta) {
    const sigs = {}, put = [];
    for (const c of app.chats) {
      if (c.private || c._slim || (app.streaming && app.streaming.chatId === c.id)) continue;
      const s = OLD.sigOf(S, c); if (meta.sig[c.id] !== s) { put.push(c); sigs[c.id] = s; }
    }
    const live = new Set(app.chats.map(c => c.id)), del = Object.keys(meta.sig).filter(id => !live.has(id));
    return { put, del };
  },
};

const LOCK_A = { salt: 'c2FsdEE=', check: { iv: 'aXY=', data: 'ZGF0YQ==' } }, LOCK_B = { salt: 'c2FsdEI=', check: { iv: 'aXYy', data: 'ZGF0YTI=' } };
const chat = (id, updatedAt, extra = {}) => ({ id, title: 'Chat ' + id, ...(updatedAt === undefined ? {} : { updatedAt }),
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hello ' + id }] }], ...extra });

/* ================= the module itself ================= */

// The rules lean on secrets.js (which settings are secrets) and computers.js (the main computer of a chat, mainOf), and
// those two lean on nothing.
const PLAIN = { 'sync-rules.js': ['./secrets.js', './computers.js'], 'secrets.js': [], 'computers.js': [] };

test('the rules import only secrets.js and computers.js, and none of the three names the page, the storage, the network or the clock', () => {
  for (const [file, allowed] of Object.entries(PLAIN)) {
    let code = fs.readFileSync(path.join(CORE, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    const imports = [...code.matchAll(/^import\s[^'"]*['"]([^'"]+)['"];?$/gm)].map(m => m[1]);
    same(imports, allowed, `what ${file} imports`);
    code = code.replace(/^import\s[^'"]*['"]([^'"]+)['"];?$/gm, '');
    assert.doesNotMatch(code, /\bimport\b|\brequire\b|\sfrom\s*['"]/, `${file} loads something in another way`);
    const names = ['document', 'window', 'globalThis', 'localStorage', 'sessionStorage', 'indexedDB', 'fetch', 'XMLHttpRequest', 'location', 'navigator',
      'crypto', 'Date', 'setTimeout', 'setInterval', 'Math.random'];
    for (const name of names) assert.ok(!new RegExp('\\b' + name.replace('.', '\\.') + '\\b').test(code), `${file} names ${name}`);
  }
});

// Release 1 deletes only what the person deleted (meta.del, H1), sends by p1Push and signs with legacyHash. The rules of
// the page before that worked deletes out (a chat gone from here was deleted on the server, a chat deleted elsewhere went
// here unless changed), let the newer time win, cut the batches and made "since = 0" the start for a shortened chat are
// gone with their tests, and so is the second name of legacyHash. core/sync.js names none of them.
const GONE = ['localChatWins', 'deleteApplies', 'deletedHere', 'uploadBatches', 'wireSize', 'hash', 'settingsToTake', 'projectsAfterPull', 'unknownTo'];
test('the rules that worked deletes out, cut today\'s batches, named legacyHash hash, took the settings whole and only added projects are gone, and core/sync.js asks none of them', async () => {
  const r = await rules();
  for (const name of GONE) is(r[name], undefined, `sync-rules.js still exports ${name}`);
  const code = fs.readFileSync(path.join(CORE, 'sync.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  for (const name of [...GONE, 'changedChats']) assert.ok(!new RegExp('\\b' + name + '\\b').test(code), `core/sync.js names ${name}`);
  // The start rule of the page before: "if any chat is shortened, since = 0" (full-download-every-start).
  assert.doesNotMatch(code, /_slim[^\n;]*since\s*=\s*0|since\s*=\s*0[^\n;]*_slim/, 'core/sync.js starts from 0 when a chat is shortened');
});

/* ================= has it changed since the last sync? ================= */

test('the signature of a text is the one sync has always used, so the signatures kept in the browser stay valid', async () => {
  const r = await rules();
  // FNV-1a over the UTF-16 units of the text, in base 36, then a dot and the length. Made with the old code.
  const known = { '': 'ztntfp.0', a: '1r9wi7g.1', foobar: '1h5yxyg.6', 'héllo': '1v48t3z.5', '😀': '1kdnhdk.2',
    '{"id":"aaaa1"}': 'a0n00h.14', 'c2FsdA=={"id":"aaaa1"}': '2e4fhq.22' };
  for (const [text, sig] of Object.entries(known)) is(r.legacyHash(text), sig, JSON.stringify(text));
  const next = dice();
  for (let i = 0; i < 300; i++) {
    const text = Array.from({ length: pick(next, 200) }, () => String.fromCharCode(pick(next, 0x10000))).join('');
    is(r.legacyHash(text), OLD.hash(text));
  }
});

test('the signatures of a chat, of the projects and of the settings are made as before, with and without a lock', async () => {
  const r = await rules(), projects = frozen([{ id: 'pppp1', name: 'One' }, { id: 'pppp2', name: 'Two' }]), c = frozen(chat('aaaa1', 1000));
  for (const lock of [undefined, null, LOCK_A, LOCK_B]) {
    const S = frozen({ keys: { openai: 'sk' }, theme: 'dark', sideClosed: true, memory: { on: true, items: [] }, ...(lock === undefined ? {} : { lock }) });
    is(r.lockTag(S), OLD.lockTag(S));
    is(r.signature(r.lockTag(S), c), OLD.sigOf(S, c));
    is(r.signature(r.lockTag(S), r.syncedSettings(S)), OLD.setSig(S));
    is(r.signature(r.lockTag(S), projects), OLD.projSig(S, { projects }));
    is(JSON.stringify(r.syncedSettings(S)), JSON.stringify(OLD.plainSet(S)));
  }
});

test('opening or closing the sidebar is no change of the settings; anything else is', async () => {
  const r = await rules(), S = { keys: { openai: 'sk' }, theme: 'dark', sideClosed: false, lock: LOCK_A };
  const sig = s => r.signature(r.lockTag(s), r.syncedSettings(frozen(copy(s))));
  is(sig({ ...S, sideClosed: true }), sig(S));
  assert.notStrictEqual(sig({ ...S, theme: 'light' }), sig(S));
  assert.ok(!('sideClosed' in r.syncedSettings(frozen(copy(S)))));
  same(Object.keys(r.syncedSettings(frozen(copy(S)))), ['keys', 'theme', 'lock'], 'the other settings keep their order');
});

test('a new passphrase, or turning encryption on or off, changes every signature: everything is sent again', async () => {
  const r = await rules(), c = frozen(chat('aaaa1', 1000));
  const tags = [r.lockTag({}), r.lockTag({ lock: LOCK_A }), r.lockTag({ lock: LOCK_B })];
  same(tags, ['', LOCK_A.salt, LOCK_B.salt]);
  is(new Set(tags.map(t => r.signature(t, c))).size, 3);
});

/* ================= the settings ================= */

// What each device keeps for itself (SETTINGS_SCHEMA's device paths, R3): changing it is no change of the settings.
const DEVICE_PATHS = { sideClosed: true, imageModels: ['gpt-image-2'], effortOk: { 'anthropic::claude-opus-6': 'high' },
  _auto: { provider: 'deepseek', model: 'deepseek-flash', stored: { provider: 'deepseek', model: 'deepseek-v4-pro' } } };
const MODEL_LISTS = { anthropic: [{ id: 'claude-haiku-5-5' }], openai: [{ id: 'gpt-6-luna' }], local: [{ id: 'llama3.3' }], 'own-abc1': [{ id: 'm1' }] };
test('the settings signature ignores every device key: the sidebar, the lists of models fetched, the image models, the efforts and the fallback', async () => {
  const r = await rules();
  for (const lock of [undefined, LOCK_A]) {
    const S = { theme: 'dark', keys: { openai: 'sk' }, provider: 'anthropic', model: 'claude-haiku-5-5', models: { openrouter: [{ id: 'moonshotai/kimi-k3.1-pro' }] },
      memory: { on: true, items: [] }, ...(lock ? { lock } : {}) };
    const sig = s => r.signature(r.lockTag(s), r.syncedSettings(frozen(copy(s))));
    for (const [k, v] of Object.entries(DEVICE_PATHS)) is(sig({ ...S, [k]: v }), sig(S), `${k} changed (lock ${!!lock})`);
    for (const [p, list] of Object.entries(MODEL_LISTS)) {
      is(sig({ ...S, models: { ...S.models, [p]: list } }), sig(S), `the models of ${p} fetched anew (lock ${!!lock})`);
      assert.ok(!(p in (r.syncedSettings(frozen({ ...copy(S), models: { [p]: list } })).models || {})), `the models of ${p} do not go up`);
    }
    // What a person chose does count: the theme, and the models taken from OpenRouter's catalog.
    assert.notStrictEqual(sig({ ...S, theme: 'light' }), sig(S));
    assert.notStrictEqual(sig({ ...S, models: { openrouter: [{ id: 'deepseek/deepseek-v4-pro' }] } }), sig(S));
    same(r.syncedSettings(frozen(copy(S))).models, S.models, 'the catalog picks go up');
    for (const k of Object.keys(DEVICE_PATHS)) assert.ok(!(k in r.syncedSettings(frozen({ ...copy(S), ...copy(DEVICE_PATHS) }))), k + ' does not go up');
    assert.ok(!('models' in r.syncedSettings(frozen({ ...copy(S), models: copy(MODEL_LISTS) }))), 'only fetched lists: no models go up at all');
  }
  // Every device kind of the schema is left out: a key the schema calls device and the test above does not name fails.
  const named = new Set([...Object.keys(DEVICE_PATHS), 'models']);
  for (const k of ['sideClosed', 'models', 'imageModels', 'effortOk', '_auto', 'theme', 'keys']) if (r.SETTINGS_SCHEMA(k) === 'device') assert.ok(named.has(k), k);
});

test('a model this device uses for now in place of the stored choice (S._auto) is not sent: the stored choice is', async () => {
  const r = await rules();
  const S = { theme: 'dark', provider: 'anthropic', model: 'claude-haiku-5-5',
    _auto: { provider: 'anthropic', model: 'claude-haiku-5-5', stored: { provider: 'openai', model: 'gpt-6-luna' } } };
  const d = r.syncedSettings(frozen(copy(S)));
  same([d.provider, d.model, '_auto' in d], ['openai', 'gpt-6-luna', false], 'the stored choice goes up while the fallback is in place');
  same(Object.keys(d), ['theme', 'provider', 'model'], 'in the order of the settings');
  // The fallback is no longer in place (the person picked, or the settings of another device came): what S holds goes.
  const picked = r.syncedSettings(frozen({ ...copy(S), provider: 'deepseek', model: 'deepseek-flash' }));
  same([picked.provider, picked.model], ['deepseek', 'deepseek-flash']);
  const half = r.syncedSettings(frozen({ ...copy(S), model: 'claude-opus-6' }));
  same([half.provider, half.model], ['anthropic', 'claude-opus-6']);
  // A broken mark is no mark.
  for (const bad of [null, 'x', { provider: 'anthropic', model: 'claude-haiku-5-5' }]) same(r.syncedSettings(frozen({ ...copy(S), _auto: bad })).model, 'claude-haiku-5-5', JSON.stringify(bad));
  // Its signature is the one of the stored choice.
  is(r.signature('', d), r.signature('', r.syncedSettings(frozen({ theme: 'dark', provider: 'openai', model: 'gpt-6-luna' }))));
});

test('with a lock the asides stay out of what goes up: they belong to the sealed part, which the server would refuse readable', async () => {
  const r = await rules(), asides = [{ id: 'a1', at: 1, dev: 'd', path: 'name', value: 'Bea', why: 'no-base' }];
  same(r.syncedSettings(frozen({ theme: 'dark', asides: copy(asides) })).asides, asides, 'without a lock they sync');
  assert.ok(!('asides' in r.syncedSettings(frozen({ theme: 'dark', asides: copy(asides), lock: LOCK_A }))), 'with a lock they do not go up readable');
});

test('settings from the server: not changed here, they are taken', async () => {
  const r = await rules();
  is(r.settingsVerdict(undefined, undefined, false, false), 'take');
  is(r.settingsVerdict(undefined, undefined, false, true), 'take');
  is(r.settingsVerdict(LOCK_A, copy(LOCK_A), false, false), 'take', 'the same lock on both sides is no reason to lock again');
  is(r.settingsVerdict(undefined, LOCK_A, false, false), 'take', 'encryption was turned off elsewhere: the lock goes with the rest');
});

test('settings from the server: changed here since the last sync, they stay and go up', async () => {
  const r = await rules();
  is(r.settingsVerdict(undefined, undefined, true, false), 'keep');
  // The server's lock is the one this device last saw there (moved is false): the lock was changed here, not elsewhere.
  is(r.settingsVerdict(LOCK_B, LOCK_A, true, false), 'keep', 'a passphrase changed here, which has not gone up yet');
  is(r.settingsVerdict(LOCK_A, undefined, true, false), 'keep', 'encryption turned off here, which has not gone up yet');
  is(r.settingsVerdict(undefined, LOCK_A, true, false, false), 'keep', 'encryption turned on here, which has not gone up yet');
});

test('settings from the server: a lock that moved since this device last saw it wins over what was changed here', async () => {
  const r = await rules();
  is(r.settingsVerdict(LOCK_A, undefined, true, false, true), 'relock', 'encryption was turned on elsewhere: it is not undone');
  is(r.settingsVerdict(LOCK_B, LOCK_A, true, false, true), 'relock', 'the passphrase was changed elsewhere: the old one does not come back');
  is(r.settingsVerdict(undefined, LOCK_A, true, false, true), 'mix', 'encryption was turned off elsewhere: it stays off, the keys only here are kept');
  is(r.settingsVerdict(LOCK_A, copy(LOCK_A), true, false, true), 'mix', 'the lock came back to the one here: as on a first sync');
  is(r.settingsVerdict(LOCK_A, copy(LOCK_A), false, false, true), 'take', 'not changed here: taken, as always');
  // With the lock moved, the verdict is the one of a first sync, for every combination.
  const locks = [undefined, null, '', LOCK_A, copy(LOCK_A), LOCK_B, { salt: LOCK_A.salt }];
  for (const [serverLock, localLock, dirty, first] of combos(locks, locks, [false, true], [false, true])) {
    is(r.settingsVerdict(frozen(serverLock), frozen(localLock), dirty, first, true), r.settingsVerdict(serverLock, localLock, dirty, true),
      JSON.stringify({ serverLock, localLock, dirty, first }));
  }
});

test('settings from the server: changed here before the first sync, the server\'s are taken and the keys of this device are kept', async () => {
  const r = await rules();
  is(r.settingsVerdict(undefined, undefined, true, true), 'mix');
  is(r.settingsVerdict(LOCK_A, copy(LOCK_A), true, true), 'mix');
});

test('settings from the server: a lock this device does not have means it must be unlocked again', async () => {
  const r = await rules();
  is(r.settingsVerdict(LOCK_A, undefined, false, false), 'relock', 'encryption was turned on elsewhere');
  is(r.settingsVerdict(LOCK_B, LOCK_A, false, false), 'relock', 'the passphrase was changed elsewhere');
  is(r.settingsVerdict(LOCK_A, undefined, true, true), 'relock', 'on the first sync also when the settings were changed here');
  is(r.settingsVerdict({ ...LOCK_A, check: LOCK_B.check }, LOCK_A, false, false), 'relock', 'the same salt with another check is another lock');
});

test('settings from the server: the verdict is the branch the old code took, for every combination', async () => {
  const r = await rules();
  const locks = [undefined, null, 0, '', {}, LOCK_A, copy(LOCK_A), LOCK_B, { salt: LOCK_A.salt }, { check: LOCK_A.check, salt: LOCK_A.salt }];
  let n = 0;
  for (const [serverLock, localLock, dirty, first] of combos(locks, locks, [false, true], [false, true])) {
    const was = OLD.settingsBranch({ lock: serverLock }, { lock: localLock }, dirty, first);
    is(r.settingsVerdict(frozen(serverLock), frozen(localLock), dirty, first), was, JSON.stringify({ serverLock, localLock, dirty, first }));
    n++;
  }
  is(n, 400);
});

test('taking the settings with encryption on: the secrets come from the vault, or stay as they were here', async () => {
  const r = await rules();
  const mine = frozen({ keys: { openai: 'sk-here' }, localKey: 'lk-here', connectors: [{ id: 'c-here' }], memory: { on: true, items: [{ text: 'here' }] } });
  const opened = frozen({ keys: { openai: 'sk-vault' }, localKey: 'lk-vault', connectors: [{ id: 'c-vault' }], memory: { on: false, items: [] } });
  same(r.secretsToUse(opened, mine), opened);
  is(r.secretsToUse(null, mine), mine, 'the vault could not be opened here (locked, or another passphrase)');
  is(r.secretsToUse(undefined, mine), mine);
  const empty = { keys: {}, localKey: '', connectors: [] };
  same(r.secretsToUse(frozen({}), mine), empty, 'an empty vault empties the keys; the memory is only taken when the vault has one');
  same(r.secretsToUse(frozen({ keys: null, localKey: 0, connectors: 'x', memory: null }), mine), empty);
});

test('taking the settings: what a device has of the secrets, and the keys of both on the first sync', async () => {
  const r = await rules();
  const S = frozen({ keys: { openai: 'sk-here', mistral: 'm-here' }, localKey: 'lk', connectors: [{ id: 'c' }], memory: { on: true, items: [] }, theme: 'dark' });
  const mine = r.secretsOf(S);
  same(mine, { keys: S.keys, localKey: 'lk', connectors: S.connectors, memory: S.memory });
  assert.notStrictEqual(mine.keys, S.keys, 'a copy: the keys of the settings are replaced before these are used');
  is(mine.connectors, S.connectors); is(mine.memory, S.memory);
  const both = r.keysOfBoth(mine.keys, frozen({ groq: 'g-there', openai: 'sk-there' }));
  same(both, { openai: 'sk-there', mistral: 'm-here', groq: 'g-there' }, 'for the same provider the key that was taken wins');
  same(Object.keys(both), ['openai', 'mistral', 'groq'], 'the keys of this device come first, as before');
});

test('taking the settings: a secret that secrets.js names is taken from the vault, or kept, like the others', async () => {
  // As when a secret is added: only secrets.js names it. sync-rules.js is loaded here next to a secrets.js that has one
  // secret more than the real one, and takes the server's settings as core/sync.js does. Had the rules named the
  // secrets themselves, the new one would be taken as the empty value the readable settings carry, and lost.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-secrets-'));
  try {
    const real = pathToFileURL(path.join(CORE, 'secrets.js')).href;
    fs.writeFileSync(path.join(dir, 'secrets.js'), [
      `import * as real from '${real}';`,
      `export * from '${real}';`,
      'export const secretsIn = s => ({ ...real.secretsIn(s), token: s.token });',
      "export const emptySecrets = s => ({ ...real.emptySecrets(s), token: '' });",
      "export const secretsFrom = vault => ({ ...real.secretsFrom(vault), token: vault.token || '' });",
      'export const withoutSecrets = s => ({ ...s, ...emptySecrets(s) });', ''].join('\n'));
    fs.copyFileSync(FILE, path.join(dir, 'sync-rules.js'));
    fs.copyFileSync(path.join(CORE, 'computers.js'), path.join(dir, 'computers.js'));
    const r = await import(pathToFileURL(path.join(dir, 'sync-rules.js')).href);
    const sealed = { keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] }, token: '' };   // what the server can read
    const take = (opened, mix) => {
      const S = { ...copy(sealed), token: 'token-here', keys: { openai: 'sk-here' }, lock: copy(LOCK_A), sideClosed: false };
      const { vault, passwords, ...values } = frozen({ ...sealed, lock: LOCK_A, vault: { iv: 'v', data: 'w' } }), mine = r.secretsOf(S);   // as core/sync.js reads them
      Object.assign(S, values);
      if (S.lock) Object.assign(S, r.secretsToUse(vault ? opened : null, mine));
      if (mix) S.keys = r.keysOfBoth(mine.keys, S.keys);
      return S;
    };
    is(take(frozen({ token: 'token-vault', keys: { openai: 'sk-vault' } })).token, 'token-vault', 'the vault was opened here: its token is used');
    is(take(frozen({ keys: { openai: 'sk-vault' } })).token, '', 'a vault without one empties it, as it empties the keys');
    is(take(null).token, 'token-here', 'the vault could not be opened: the token of this device stays');
    is(take(null, true).token, 'token-here');
    same(r.secretsOf(frozen({ keys: {}, localKey: '', connectors: [], memory: null, token: 't' })).token, 't', 'what a device has of its secrets');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('taking the settings with encryption on: the addresses the keys go to come from the vault, not from what the server can read', async () => {
  // Someone who can write the readable settings on the server, but has no passphrase, changed the address of the local
  // model and of an added AI. Taken as core/sync.js takes them, a device that opens the vault keeps those it holds.
  const r = await rules();
  const here = { localUrl: 'http://127.0.0.1:11434/v1', services: [{ id: 'own-a1', name: 'Example AI', base: 'https://ai.example.test/v1' }] };
  const changed = { localUrl: 'https://elsewhere.example.test/v1', services: [{ id: 'own-a1', name: 'Example AI', base: 'https://elsewhere.example.test/v1' }] };
  const sealed = { keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] } };   // what the server can read
  const take = (opened, mix = false) => {
    const S = { ...copy(sealed), keys: { 'own-a1': 'sk-own' }, localKey: 'lk', ...copy(here), lock: copy(LOCK_A), sideClosed: false };
    const { vault, passwords, ...values } = frozen({ ...sealed, ...changed, lock: LOCK_A, vault: { iv: 'v', data: 'w' } }), mine = r.secretsOf(S);   // as core/sync.js reads them
    Object.assign(S, values);
    if (S.lock) Object.assign(S, r.secretsToUse(vault ? opened : null, mine));
    if (mix) S.keys = r.keysOfBoth(mine.keys, S.keys);
    return { localUrl: S.localUrl, services: S.services };
  };
  const vault = frozen({ keys: { 'own-a1': 'sk-own' }, localKey: 'lk', ...copy(here) });
  same(take(vault), here, 'the vault was opened here: its addresses');
  same(take(vault, true), here);
  same(take(null), here, 'the vault could not be opened here: the addresses of this device stay');
  same(take(frozen({ keys: { 'own-a1': 'sk-own' }, localKey: 'lk' })), here, 'a vault sealed by an older version has none: those of this device stay');
  same(take(frozen({ keys: { 'own-a1': 'sk-own' }, localKey: 'lk' }), true), here);
});

/* ================= the saved passwords ================= */

// Saved passwords (core/passwords.js) are merged item by item, not taken whole like the other secrets. The rules are
// handed the time it is (NOW here) and never read the clock. Every value below is made up.
const DAY = 24 * 60 * 60 * 1000, NOW = Date.UTC(2026, 11, 8, 12), FORGET = 90 * DAY;
const item = (id, updatedAt, extra = {}) => ({ id, kind: 'login', name: 'Site ' + id, url: `https://${id}.example.com`, user: 'me@example.com',
  pass: `made-up-${id}-${updatedAt}`, ...(updatedAt === undefined ? {} : { updatedAt }), ...extra });
const deleted = (id, at) => ({ id, ...(at === undefined ? {} : { at }) });
const store = (items = [], gone = []) => ({ items, gone });
// What a copy holds, in short: id@time of each item and of each note of a deletion, in their order.
const held = p => ({ items: p.items.map(x => `${x.id}@${x.updatedAt}`), gone: p.gone.map(g => `${g.id}@${g.at}`) });
// The merge on frozen copies: a rule that changes what it is given throws.
const merged = (r, mine, theirs, now = NOW) => r.mergePasswords(frozen(copy(mine)), frozen(copy(theirs)), now);

test('passwords from two devices: union by id, the newer change wins, a tie keeps mine', async () => {
  const r = await rules(), t = NOW - 10 * DAY;
  // Each side has items the other lacks: all of them, those of this device first, each side in its own order.
  const here = store([item('b', t + 2), item('a', t + 1)]), there = store([item('d', t + 4), item('c', t + 3)]);
  same(held(merged(r, here, there).passwords), { items: [`b@${t + 2}`, `a@${t + 1}`, `d@${t + 4}`, `c@${t + 3}`], gone: [] });
  same(held(merged(r, there, here).passwords).items, [`d@${t + 4}`, `c@${t + 3}`, `b@${t + 2}`, `a@${t + 1}`], 'on the other device its own come first');
  // Both have an item: the newer version wins, whole, on whichever side it is, and the item keeps its place here.
  const mine = store([item('a', t), item('b', t + 5, { note: 'changed here' }), item('c', t + 1)]);
  const theirs = store([item('c', t + 6, { user: 'other@example.com', totp: 'made-up-totp' }), item('e', t + 2), item('b', t + 4, { note: 'older there' })]);
  const { passwords } = merged(r, mine, theirs);
  same(passwords.items.map(x => x.id), ['a', 'b', 'c', 'e']);
  same(passwords.items[1], mine.items[1], 'b: the version here is newer');
  same(passwords.items[2], theirs.items[0], 'c: the version there is newer, with every field of it');
  same([passwords.items[0], passwords.items[3]], [mine.items[0], theirs.items[1]]);
  same(passwords.gone, []);
  // The same time on both sides: each device keeps its own version.
  const one = store([item('a', t, { pass: 'made-up-mine' })]), other = store([item('a', t, { pass: 'made-up-theirs' })]);
  is(merged(r, one, other).passwords.items[0].pass, 'made-up-mine');
  is(merged(r, other, one).passwords.items[0].pass, 'made-up-theirs', 'on the other device its own');
  // A version without a time, or with one that is no number, counts as the oldest there can be.
  for (const odd of [undefined, null, 'yesterday', String(t + 9)]) {
    const old = { ...item('a'), ...(odd === undefined ? {} : { updatedAt: odd }) }, what = 'updatedAt ' + JSON.stringify(odd);
    same(merged(r, store([old]), store([item('a', 1)])).passwords.items, [item('a', 1)], what + ' here: the version there is newer');
    same(merged(r, store([item('a', 1)]), store([old])).passwords.items, [item('a', 1)], what + ' there: the version here is newer');
    same(merged(r, store([old]), store([{ ...old, pass: 'made-up-there' }])).passwords.items, [old], what + ' on both: a tie, mine stays');
  }
  // The same id twice in one copy (a copy that was broken somewhere): once, in the newer version.
  same(held(merged(r, store([item('a', t), item('a', t + 1)]), store()).passwords).items, [`a@${t + 1}`]);
  same(held(merged(r, store([item('a', t + 1)]), store([item('a', t), item('a', t + 2)])).passwords).items, [`a@${t + 2}`]);
  // One side has none (the server's vault is from an older version, or the first one): those of the other side.
  same(merged(r, mine, undefined).passwords, mine);
  same(merged(r, undefined, theirs).passwords, theirs);
  same(merged(r, undefined, undefined).passwords, store());
});

test('a deletion wins over an older change, a later change wins over a deletion, and deletions are forgotten after 90 days', async () => {
  const r = await rules(), t = NOW - 10 * DAY;
  // Deleted there after the version here was made: it goes here too, and the note of the deletion stays, for the
  // devices that still have the item.
  same(held(merged(r, store([item('a', t), item('b', t)]), store([item('b', t)], [deleted('a', t + 1)])).passwords), { items: [`b@${t}`], gone: [`a@${t + 1}`] });
  same(held(merged(r, store([item('b', t)], [deleted('a', t + 1)]), store([item('a', t), item('b', t)])).passwords), { items: [`b@${t}`], gone: [`a@${t + 1}`] },
    'deleted here, still there');
  // Deleted at the very time of the version: deleted (a device deletes the version it shows, never a later one).
  same(held(merged(r, store([item('a', t)]), store([], [deleted('a', t)])).passwords), { items: [], gone: [`a@${t}`] });
  same(held(merged(r, store([], [deleted('a', t)]), store([item('a', t)])).passwords), { items: [], gone: [`a@${t}`] });
  // Changed after the deletion, on a device that did not know of it yet: the change wins, and the note goes.
  same(held(merged(r, store([item('a', t + 1)]), store([], [deleted('a', t)])).passwords), { items: [`a@${t + 1}`], gone: [] });
  same(held(merged(r, store([], [deleted('a', t)]), store([item('a', t + 1)])).passwords), { items: [`a@${t + 1}`], gone: [] }, 'deleted here, changed there later');
  // Three devices: one deletes, one changes it later, the server has the old version. In whatever order they pull, the
  // later change is what is left everywhere.
  const deleter = store([], [deleted('a', t + 1)]), changer = store([item('a', t + 2)]);
  for (const order of [[deleter, changer, deleter], [changer, deleter, changer]]) {
    let server = store([item('a', t)]);
    for (const device of order) { const m = merged(r, device, server); if (m.sendBack) server = m.passwords; }
    same(held(server), { items: [`a@${t + 2}`], gone: [] });
  }
  // Two notes of the same deletion: the later one, once.
  same(held(merged(r, store([], [deleted('a', t)]), store([], [deleted('a', t + 3)])).passwords).gone, [`a@${t + 3}`]);
  same(held(merged(r, store([], [deleted('a', t + 3), deleted('a', t)]), store()).passwords).gone, [`a@${t + 3}`]);
  // The deletion of an item that neither side has: the note is kept, for a device that may still have it.
  same(held(merged(r, store([], [deleted('a', t)]), store()).passwords).gone, [`a@${t}`]);
  // 90 days: a note of exactly 90 days is kept; a moment older, it is forgotten, on either side.
  const sides = n => [[store([], [n]), store()], [store(), store([], [n])], [store([], [n]), store([], [n])]];
  for (const [mine, theirs] of sides(deleted('a', NOW - FORGET))) same(held(merged(r, mine, theirs).passwords).gone, [`a@${NOW - FORGET}`]);
  for (const [mine, theirs] of sides(deleted('a', NOW - FORGET - 1))) same(merged(r, mine, theirs).passwords, store());
  same(merged(r, store([], [deleted('a')]), store()).passwords, store(), 'a note without a time counts as the oldest there can be');
  // A note is forgotten only after it did its work: an old deletion still deletes a version that is not newer than
  // it, and a version made after it wins as always.
  const old = NOW - FORGET - DAY;
  same(merged(r, store([item('a', old - 5)]), store([], [deleted('a', old)])).passwords, store(), 'deleted, then forgotten');
  same(merged(r, store([], [deleted('a', old)]), store([item('a', old)])).passwords, store());
  same(held(merged(r, store([item('a', old + 1)]), store([], [deleted('a', old)])).passwords), { items: [`a@${old + 1}`], gone: [] });
  // The limit of the rule: a device that kept an item for more than 90 days after it was deleted elsewhere brings it
  // back, as no device remembers the deletion any more.
  same(held(merged(r, store([item('a', old - 5)]), store()).passwords).items, [`a@${old - 5}`]);
});

test('the merge says when the server\'s copy must be sent again and when this device gained something', async () => {
  const r = await rules(), t = NOW - DAY, old = NOW - FORGET - DAY;
  const a = item('a', t), b = item('b', t), a2 = item('a', t + 1);
  const cases = [
    // what, mine, theirs, sendBack, gained
    ['the same on both sides', store([a, b]), store([a, b]), false, false],
    ['the same in another order', store([a, b]), store([b, a]), false, false],
    ['the same notes in another order', store([], [deleted('a', t), deleted('b', t)]), store([], [deleted('b', t), deleted('a', t)]), false, false],
    ['an item only here', store([a, b]), store([a]), true, false],
    ['an item only there', store([a]), store([a, b]), false, true],
    ['a newer version here', store([a2]), store([a]), true, false],
    ['a newer version there', store([a]), store([a2]), false, true],
    ['deleted here, still there', store([], [deleted('a', t + 1)]), store([a]), true, false],
    ['deleted there, still here', store([a]), store([], [deleted('a', t + 1)]), false, true],
    ['the note of a deletion only here', store([], [deleted('c', t)]), store(), true, false],
    ['the note of a deletion only there', store(), store([], [deleted('c', t)]), false, true],
    ['a later note of the same deletion here', store([], [deleted('c', t + 1)]), store([], [deleted('c', t)]), true, false],
    ['a later note of the same deletion there', store([], [deleted('c', t)]), store([], [deleted('c', t + 1)]), false, true],
    ['changed here after it was deleted there', store([a2]), store([], [deleted('a', t)]), true, false],
    ['changed there after it was deleted here', store([], [deleted('a', t)]), store([a2]), false, true],
    ['each has something the other lacks', store([a]), store([b]), true, true],
    ['the same time with another content: a tie', store([a]), store([{ ...a, pass: 'made-up-other' }]), false, false],
    ['a note forgotten for its age, here', store([b], [deleted('c', old)]), store([b]), false, false],
    ['a note forgotten for its age, there', store([b]), store([b], [deleted('c', old)]), false, false],
    ['a note forgotten for its age on both sides, at other times', store([], [deleted('c', old)]), store([], [deleted('c', old - DAY)]), false, false],
    ['an old note that still deletes the item here', store([item('c', old - 1)]), store([], [deleted('c', old)]), false, true],
    // The limit of the 90 days: the server's copy loses the item and no note is kept, so a device that still has the
    // item sends it up again (marked LIMIT below).
    ['an old note that still deletes the item there', store([], [deleted('c', old)]), store([item('c', old - 1)]), true, false, 'LIMIT'],
    ['neither has any', undefined, undefined, false, false],
    ['the server\'s vault has none yet', store([a]), undefined, true, false],
    ['the server\'s vault has none, and this device has empty lists', store(), undefined, false, false],
    ['this device has none yet', undefined, store([a]), false, true],
    ['a broken copy there: the same id twice', store([a]), store([a, a]), true, false],
  ];
  for (const [what, mine, theirs, sendBack, gained, limit] of cases) {
    const m = merged(r, mine, theirs);
    same([m.sendBack, m.gained], [sendBack, gained], what);
    // The result is the end of it: merged again with itself, nothing more is sent or gained.
    const again = merged(r, m.passwords, m.passwords);
    same([again.sendBack, again.gained, held(again.passwords)], [false, false, held(m.passwords)], what + ', merged again');
    // The server took the result (or had it): the other device then gains exactly when its copy lacked something.
    const server = sendBack ? m.passwords : theirs, after = merged(r, theirs, server);
    same([after.sendBack, after.gained], limit ? [true, false] : [false, sendBack], what + ', on the other device');
  }
  same(Object.keys(merged(r, store([a]), store([b]))), ['passwords', 'sendBack', 'gained']);
});

test('settings without a lock never carry passwords', async () => {
  const r = await rules(), P = store([item('a', NOW)], [deleted('b', NOW)]);
  // Going up: without a lock the saved passwords stay out, whatever the settings hold, and the settings given keep them.
  for (const lock of [undefined, null, false, 0, '']) {
    const plain = { theme: 'dark', sideClosed: true, memory: { on: true, items: [] }, ...(lock === undefined ? {} : { lock }) };
    const S = frozen({ ...copy(plain), passwords: copy(P) }), d = r.syncedSettings(S), what = 'lock ' + JSON.stringify(lock);
    assert.ok(!('passwords' in d), what);
    assert.doesNotMatch(JSON.stringify(d), /made-up/, what);
    same(S.passwords, P, what);
    is(r.signature(r.lockTag(S), d), r.signature(r.lockTag(S), r.syncedSettings(frozen(plain))), what + ': nothing goes up because of them');
  }
  // With a lock they are among the settings that sync: core/wire.js seals them in the vault and sends the readable
  // part with them empty (secrets.test.js), and the settings keep their order.
  const L = frozen({ theme: 'dark', sideClosed: true, passwords: copy(P), memory: { on: true, items: [] }, lock: LOCK_A });
  same(r.syncedSettings(L).passwords, P);
  same(Object.keys(r.syncedSettings(L)), ['theme', 'passwords', 'memory', 'lock']);
  // What a device has of its secrets: its saved passwords when it has any, and nothing more when it has none.
  same(Object.keys(r.secretsOf(frozen({ keys: {}, localKey: '', connectors: [], memory: null }))), ['keys', 'localKey', 'connectors', 'memory']);
  const withThem = frozen({ keys: {}, localKey: '', connectors: [], memory: null, passwords: copy(P) });
  is(r.secretsOf(withThem).passwords, withThem.passwords);
});

test('saved passwords: merged only where either side has some, and on \'keep\' only with the same lock on both sides', async () => {
  const r = await rules();
  for (const x of [undefined, null, 0, 'passwords', {}, { keys: {} }, []]) is(r.hasPasswords(x), false, JSON.stringify(x));
  for (const x of [{ passwords: store() }, { passwords: undefined }, { keys: {}, passwords: null }]) is(r.hasPasswords(x), true, JSON.stringify(x));
  // 'keep' sends the settings here over the server's. Their saved passwords first take in those of the server's vault,
  // which this device can only open with the same lock.
  is(r.mergesOnKeep(LOCK_A, copy(LOCK_A)), true);
  is(r.mergesOnKeep(LOCK_B, LOCK_A), false, 'another passphrase there: the vault cannot be opened here');
  is(r.mergesOnKeep({ ...LOCK_A, check: LOCK_B.check }, LOCK_A), false, 'the same salt with another check is another lock');
  is(r.mergesOnKeep(undefined, LOCK_A), false, 'encryption is off on the server: there is no vault');
  is(r.mergesOnKeep(LOCK_A, undefined), false, 'encryption is off here: nothing is kept here');
  is(r.mergesOnKeep(undefined, undefined), false);
  is(r.mergesOnKeep(null, null), false);
});

test('saved passwords: the merge changes nothing it is given, and leaves out what cannot be used', async () => {
  const r = await rules(), t = NOW - DAY;
  const odd = [null, 0, 'x', [], {}, { items: 'x', gone: {} }, { items: null }, { gone: [deleted('a', t)] }, { gone: [null, 'a', { id: '' }] },
    { items: [null, 7, 'x', [], {}, { id: '' }, { id: 5 }, item('a', t)] }];
  for (const p of odd) for (const [mine, theirs] of [[p, store([item('b', t)])], [store([item('b', t)]), p]]) {
    const m = r.mergePasswords(frozen(copy(mine)), frozen(copy(theirs)), NOW), what = JSON.stringify([mine, theirs]);
    same(Object.keys(m.passwords), ['items', 'gone'], what);
    assert.ok([...m.passwords.items, ...m.passwords.gone].every(x => typeof x.id === 'string' && x.id !== ''), what);
    assert.ok(m.passwords.items.some(x => x.id === 'b'), what);
  }
  same(held(r.mergePasswords(frozen({ items: [null, { id: '' }, item('a', t)] }), undefined, NOW).passwords), { items: [`a@${t}`], gone: [] });
  // The lists of the result are new: changing them later changes neither side.
  const mine = store([item('a', t)], [deleted('c', t)]), theirs = store([item('b', t)], [deleted('d', t)]), m = r.mergePasswords(mine, theirs, NOW);
  for (const list of [mine.items, mine.gone, theirs.items, theirs.gone]) { assert.notStrictEqual(m.passwords.items, list); assert.notStrictEqual(m.passwords.gone, list); }
  // Every field of an item comes along, also one this version does not know.
  same(r.mergePasswords(store([{ ...item('a', t), later: { x: 1 } }]), undefined, NOW).passwords.items[0].later, { x: 1 });
});

test('saved passwords: devices that add, change and delete at once, with stale pushes in between, end alike and lose nothing', async () => {
  const r = await rules();
  for (let run = 0; run < 400; run++) {
    const next = dice(100 + run), devices = Array.from({ length: 2 + pick(next, 2) }, () => ({ p: store(), skew: (pick(next, 3) - 1) * 1000 }));
    // By id: the newest version made anywhere, and the newest deletion.
    const newest = new Map(), note = (id, k, time) => { const n = newest.get(id) || { made: -Infinity, deleted: -Infinity }; n[k] = Math.max(n[k], time); newest.set(id, n); };
    let server, clock = NOW, ids = 0;
    for (let step = 0; step < 30; step++) {
      clock += 1 + pick(next, 400);
      const dev = devices[pick(next, devices.length)], now = clock + dev.skew, { items, gone } = dev.p, x = items[pick(next, items.length)];
      const pull = () => { const m = r.mergePasswords(frozen(copy(dev.p)), frozen(copy(server)), now); dev.p = m.passwords; return m; };
      switch (pick(next, 6)) {
        case 0: { const id = 'id' + ids++; dev.p = store([...items, item(id, now)], gone); note(id, 'made', now); break; }
        // A change, as putItems makes it: never older than the version it changes.
        case 1: if (x) { const time = Math.max(now, x.updatedAt + 1); dev.p = store(items.map(y => y === x ? { ...x, note: 'step ' + step, updatedAt: time } : y), gone); note(x.id, 'made', time); } break;
        // A deletion, as dropItem makes it: never older than the version it deletes.
        case 2: if (x) { const at = Math.max(now, x.updatedAt); dev.p = store(items.filter(y => y !== x), [...gone.filter(g => g.id !== x.id), deleted(x.id, at)]); note(x.id, 'deleted', at); } break;
        // The settings go up without a pull first (a reply changed what it cost): the server gets this device's copy.
        case 3: server = copy(dev.p); break;
        // A pull with the verdict 'keep': merged, then up.
        case 4: pull(); server = copy(dev.p); break;
        // A pull with the verdict 'take' or 'mix': merged, and up again when the server lacks something.
        default: if (pull().sendBack) server = copy(dev.p);
      }
    }
    // Then every device pulls in turn, sending up what the server lacks, until nothing goes up any more (or five rounds).
    let rounds = 0;
    for (let sent = true; sent && rounds < 5; rounds++) {
      sent = false;
      for (const dev of devices) { const m = r.mergePasswords(dev.p, server, clock + dev.skew); dev.p = m.passwords; if (m.sendBack) { server = copy(m.passwords); sent = true; } }
    }
    assert.ok(rounds <= 2, 'run ' + run + ': nothing goes to and fro');
    // Every copy holds each item whose newest version is newer than its newest deletion, in that version, and nothing else.
    const want = [...newest].filter(([, n]) => n.made > n.deleted).map(([id, n]) => `${id}@${n.made}`).sort();
    for (const p of [server || store(), ...devices.map(d => d.p)]) same(held(p).items.sort(), want, 'run ' + run);
  }
});

test('saved passwords: a deletion that one device has forgotten and another not yet does not go to and fro', async () => {
  const r = await rules(), at = NOW - FORGET + DAY / 2;          // over 90 days old by the clock of A, a day ahead; not by that of B
  const ahead = NOW + DAY, behind = NOW;
  let server = store([item('b', NOW - DAY)], [deleted('a', at)]), A = copy(server), B = copy(server), sends = 0;
  const pull = (p, now) => { const m = r.mergePasswords(p, server, now); if (m.sendBack) { server = copy(m.passwords); sends++; } return m.passwords; };
  for (let round = 0; round < 5; round++) { A = pull(A, ahead); B = pull(B, behind); }
  is(sends, 0, 'pulling alone sends nothing');
  same([held(A).gone, held(B).gone], [[], [`a@${at}`]]);
  // A sends its settings for another reason: B sends the note up once more, and that is all.
  server = copy(A);
  for (let round = 0; round < 5; round++) { A = pull(A, ahead); B = pull(B, behind); }
  is(sends, 1);
  // Once the clock of B is past the 90 days too, B forgets it as well.
  same(held(pull(B, ahead)).gone, []);
});

/* ================= the lists of the settings and the projects ================= */

test('listIds: the ids of every list the schema names, by the path merge3 gives it, the lists inside items too', async () => {
  const r = await rules();
  const S = frozen({ theme: 'dark', skills: [{ id: 'plain', name: 'P' }, { id: 'mine', name: 'M' }], memory: { on: true, items: [{ id: 'm1', text: 'x' }] },
    connectors: [], council: { agents: [{ id: 'ag1', name: 'Critic' }] }, compare: { models: ['openai::gpt-6-luna'] },
    models: { openrouter: [{ id: 'moonshotai/kimi-k3.1-pro' }], openai: [{ id: 'gpt-6-luna' }] }, prompts: [{ text: 'no id' }], asides: [{ id: 'aside1' }] });
  same(r.listIds(S, r.SETTINGS_SCHEMA), { skills: ['plain', 'mine'], 'memory.items': ['m1'], 'council.agents': ['ag1'] },
    'an empty list, a set, a list without ids, the models and the asides are no lists of items');
  same(r.listIds(S, 'settings'), r.listIds(S, r.SETTINGS_SCHEMA));
  const projects = frozen({ projects: [{ id: 'p1', name: 'A', kb: [{ id: 'f1', name: 'a.txt' }, { id: 'f2', name: 'b.txt' }] }, { id: 'p2', name: 'B' }] });
  same(r.listIds(projects, r.PROJECTS_SCHEMA), { projects: ['p1', 'p2'], 'projects#p1.kb': ['f1', 'f2'] });
  same(r.listIds(projects, 'projects'), r.listIds(projects, r.PROJECTS_SCHEMA));
  same(r.listIds(frozen({ projects: [] }), r.PROJECTS_SCHEMA), {});
});

test('removedIds: what went from each list since, here or on the server, and nothing for an item that is new', async () => {
  const r = await rules(), before = frozen({ skills: ['plain', 'mine'] }), had = frozen({ projects: ['p1', 'p2'], 'projects#p1.kb': ['f1', 'f2'] });
  same(r.removedIds(before, frozen({ skills: [{ id: 'plain' }, { id: 'new' }] }), r.SETTINGS_SCHEMA), { skills: ['mine'] });
  same(r.removedIds(before, frozen({ skills: [] }), r.SETTINGS_SCHEMA), { skills: ['plain', 'mine'] }, 'every skill removed');
  same(r.removedIds(before, frozen({ skills: [{ id: 'mine' }, { id: 'plain' }] }), r.SETTINGS_SCHEMA), {}, 'another order is no removal');
  same(r.removedIds(had, frozen({ projects: [{ id: 'p1', kb: [{ id: 'f2' }] }, { id: 'p3' }] }), r.PROJECTS_SCHEMA), { projects: ['p2'], 'projects#p1.kb': ['f1'] });
  same(r.removedIds(had, frozen({ projects: [{ id: 'p2' }] }), r.PROJECTS_SCHEMA), { projects: ['p1'], 'projects#p1.kb': ['f1', 'f2'] }, 'the files go with their project');
  for (const none of [undefined, null, {}, 'x']) same(r.removedIds(none, frozen({ skills: [] }), r.SETTINGS_SCHEMA), {}, 'nothing known before: nothing removed');
  // With them as _gone, merge3 without a base keeps a removed item out (5.3 rule 9), and what was added stays.
  const mine = { skills: [{ id: 'plain', name: 'P' }, { id: 'mine', name: 'M' }, { id: 'added', name: 'A' }] }, theirs = { skills: [{ id: 'plain', name: 'P' }] };
  const out = r.merge3(r.UNKNOWN, { ...mine, _gone: r.removedIds(before, mine, r.SETTINGS_SCHEMA) }, { ...theirs, _gone: r.removedIds(before, theirs, r.SETTINGS_SCHEMA) }, r.SETTINGS_SCHEMA);
  same(out.value.skills.map(x => x.id), ['plain', 'added'], 'the skill removed elsewhere does not come back; the one added here stays');
});

/* ================= the chats ================= */

test('what the server sent is a chat only with an id and a list of messages', async () => {
  const r = await rules();
  is(r.isChat(frozen(chat('aaaa1', 1))), true);
  const others = [null, undefined, 0, '', 'chat', {}, { id: 'aaaa1' }, { id: 'aaaa1', messages: 'x' }, { id: 'aaaa1', messages: {} }, { messages: [] },
    { id: '', messages: [] }, { id: 0, messages: [] }, { enc: { iv: 'a', data: 'b' } }];
  for (const x of others) is(r.isChat(frozen(x)), false, JSON.stringify(x));
});

// import-accepts-any-messages, sync's part (step U2b): a chat whose messages are not all objects with a list of content
// is no chat, so a pull does not take it (p1Incoming says unreadable) and an old page's proposal of it waits (p1Legacy):
// today's page took one in and its search, the chat and every later start of the page broke on it.
test('a chat whose messages are not all objects with a content list is no chat', async () => {
  const r = await rules();
  const text = t => ({ role: 'user', content: [{ type: 'text', text: t }] });
  for (const messages of [[], [text('a')], [text('a'), { role: 'assistant', content: [] }], [{ ...text('a'), pending: true }]]) is(r.isChat(frozen({ id: 'aaaa1', messages })), true, JSON.stringify(messages));
  const bad = [[null], [undefined], ['a line'], [3], [[]], [true], [text('a'), null], [{ role: 'user' }], [{ role: 'user', content: 'a line' }],
    [{ role: 'user', content: { type: 'text', text: 'a' } }], [{ role: 'user', content: null }], [text('a'), { role: 'assistant', content: 'b' }]];
  for (const messages of bad) is(r.isChat(frozen({ id: 'aaaa1', messages })), false, JSON.stringify(messages));
  // Through the pull's rows: such a record is not taken, also over a copy here, which stays as it is.
  const here = chat('aaaa1', 1);
  for (const messages of [[null], [{ role: 'user', content: 'a line' }]]) {
    const rec = frozen({ id: 'aaaa1', rev: 5, k: '', hist: [], data: { id: 'aaaa1', title: 'Broken', messages } });
    is(r.p1Incoming(undefined, rec, { busy: false, forced: false, lockTag: '', rev: 0 }).action, 'unreadable', 'nothing here');
    is(r.p1Incoming(frozen(copy(here)), rec, { busy: false, forced: false, lockTag: '', rev: 4 }).action, 'unreadable', 'a copy here');
  }
});

test('going up: a private chat and a shortened copy stay here', async () => {
  const r = await rules();
  is(r.syncable(frozen(chat('aaaa1', 1))), true);
  is(r.syncable(frozen(chat('aaaa1', 1, { private: true }))), false);
  is(r.syncable(frozen(chat('aaaa1', 1, { _slim: true }))), false);
  is(r.syncable(frozen(chat('aaaa1', 1, { private: false, _slim: false }))), true);
});

test('a private chat and a shortened copy are left out as with the old code, for every list of chats', async () => {
  const r = await rules(), next = dice(23), S = { lock: LOCK_A }, sig = c => OLD.sigOf(S, c);
  const flags = () => ({ ...(next() < 0.25 ? { private: next() < 0.8 } : {}), ...(next() < 0.25 ? { _slim: next() < 0.8 } : {}) });
  for (let i = 0; i < 500; i++) {
    const chats = Array.from({ length: pick(next, 7) }, (_, k) => chat('chat' + k, pick(next, 5), flags()));
    const meta = { sig: {} };
    for (const c of chats) { const p = next(); if (p < 0.4) meta.sig[c.id] = sig(c); else if (p < 0.7) meta.sig[c.id] = 'an earlier version'; }
    for (let k = 0; k < 3; k++) if (next() < 0.5) meta.sig['gone' + k] = 'x';
    const was = OLD.toSend(S, { chats, streaming: null }, meta);
    frozen(chats); frozen(meta);
    same(chats.filter(c => r.syncable(c) && meta.sig[c.id] !== sig(c)), was.put);
    same(chats.filter(r.syncable), OLD.carried({ chats }), 'and the same chats are carried along when a device joins an encrypted account');
  }
});

test('joining an encrypted account: the chats this device had come back, but the server\'s version of a chat stays', async () => {
  const r = await rules();
  const fromServer = frozen([chat('aaaa1', 9000), chat('bbbb2', 9000)]), carried = frozen([chat('bbbb2', 1000), chat('cccc3', 1000), chat('dddd4', 1000)]);
  same(r.carriedBack(fromServer, carried), [carried[1], carried[2]]);
  same(r.carriedBack(frozen([]), carried), [...carried]);
  same(r.carriedBack(fromServer, frozen([])), []);
  const twice = frozen([chat('cccc3', 1), chat('cccc3', 2)]);
  same(r.carriedBack(fromServer, twice), [twice[0]], 'the same id twice comes back once');
});

test('joining an encrypted account: the same chats come back as with the old code, for every pair of lists', async () => {
  const r = await rules(), next = dice(31);
  const list = () => Array.from({ length: pick(next, 6) }, () => chat('chat' + pick(next, 7), pick(next, 9)));
  for (let i = 0; i < 500; i++) {
    const chats = frozen(list()), carried = frozen(list()), app = { chats: [...chats] };
    OLD.carryBack(app, carried);
    const back = r.carriedBack(chats, carried), was = app.chats.slice(chats.length);
    is(back.length, was.length);
    back.forEach((c, k) => is(c, was[k]));
  }
});

/* ================= Release 1: signatures, the base of a chat and its fields (SYNC-DESIGN 5.1) ================= */

// cyrb53 (seed 0), written out here once more as SYNC-DESIGN 5.1 and 3.2 define it, so that the signatures are checked
// against the definition and not only against themselves.
const cyrb53 = (str, seed = 0) => {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
};

test('canon: key order does not matter', async () => {
  const r = await rules();
  is(r.canon(frozen({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: 'é' } })), '{"a":{"c":"é","d":[2,{"x":2,"y":1}]},"b":1}');
  is(r.canon(frozen({ a: { c: 'é', d: [2, { x: 2, y: 1 }] }, b: 1 })), r.canon(frozen({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: 'é' } })));
  assert.notStrictEqual(r.canon([1, 2]), r.canon([2, 1]), 'the order of a list is part of its value');
  is(r.canon(frozen({ 10: 'a', 9: 'b', B: 'c', a: 'd' })), '{"10":"a","9":"b","B":"c","a":"d"}', 'keys sorted as texts, digits included');
  for (const v of [null, true, 0, -1.5, '', 'x"y', [], {}, [null]]) is(r.canon(v), JSON.stringify(v), JSON.stringify(v));
});

test('canon: undefined is left out', async () => {
  const r = await rules();
  is(r.canon(frozen({ a: 1, b: undefined, c: { d: undefined } })), '{"a":1,"c":{}}');
  is(r.canon(frozen({ a: 1, b: undefined })), r.canon(frozen({ a: 1 })));
  is(r.canon(frozen([1, undefined])), '[1,null]', 'in a list it is null, as JSON writes it');
  is(r.canon(undefined), undefined, 'undefined itself has no text');
});

test('sigOf: different values differ', async () => {
  const r = await rules();
  const values = [null, true, false, 0, 1, '1', '', 'a', [], {}, [1, 2], [2, 1], { a: 1 }, { a: 2 }, { a: '1' }, { b: 1 }, [{}], [[]], chat('aaaa1', 1), chat('aaaa1', 2)];
  const sigs = values.map(v => r.sigOf(frozen(copy(v))));
  is(new Set(sigs).size, values.length, 'every value its own signature');
  for (const [i, v] of values.entries()) is(sigs[i], cyrb53(r.canon(v)).toString(36), 'cyrb53 over canon, in base 36: ' + JSON.stringify(v));
  for (const sig of sigs) assert.match(sig, /^[0-9a-z]+$/);
  is(r.sigOf(frozen({ b: 1, a: 2 })), r.sigOf(frozen({ a: 2, b: 1 })), 'the same value in another key order is the same value');
  is(r.sigOf(undefined), undefined, 'no value, no signature');
});

test('legacyHash equals today\'s hash on five fixed strings', async () => {
  const r = await rules();
  // Made with today's hash (core/sync-merge.js at 9eab3ab, unchanged since ed2a796) before it became legacyHash.
  const pinned = [
    ['', 'ztntfp.0'],
    ['sleutel', 'wsbzzh.7'],
    ['Résumé ✓ 😀', '1885f60.11'],
    ['c2FsdEE=' + JSON.stringify(chat('aaaa1', 1000)), 'n1vcxb.138'],
    ['\u0000\uffff'.repeat(5000), 'kzkw6d.10000'],
  ];
  for (const [s, out] of pinned) is(r.legacyHash(s), out, JSON.stringify(s.slice(0, 30)));
});

test('wire drops keys that start with _ and pending on messages', async () => {
  const r = await rules();
  const c = frozen({ id: 'aaaa1', title: 'T', _slim: true, _seen: 3, updatedAt: 5, labels: ['x'],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }, { role: 'assistant', content: [{ type: 'text', text: 'a' }], pending: true, _local: 1 }] });
  const w = r.wire(c);
  same(w, { id: 'aaaa1', title: 'T', updatedAt: 5, labels: ['x'],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }, { role: 'assistant', content: [{ type: 'text', text: 'a' }], _local: 1 }] },
  'only the top-level keys with _ go, and pending of a message; what a message keeps is the message\'s');
  is(c._slim, true, 'what it is given stays as it is'); is(c.messages[1].pending, true);
  same(r.wire(frozen({ id: 'b', _slim: true })), { id: 'b' }, 'a chat without a list of messages');
  same(r.wire(frozen(chat('aaaa2', 1))), chat('aaaa2', 1), 'a chat without local marks travels as it is');
});

// Every key the app writes into a chat, gathered from the code with
//   git grep -n -E '\b(c|chat|ch|x|to|cur)\.[A-Za-z_]+ *= ' -- web/app
// (and delete of the same, Object.assign and the new chats: chat/send.js, chat/versions.js branchOf, core/chat-file.js),
// the server's (api/lib/tasks.js: a scheduled task's chat), MULTI-COMPUTER's (core/computers.js switched and pinOf
// write computers and envId; its 2.5) and the design's own (asides, 5.2). Where it is written, for the reader.
const CHAT_KEYS = {
  id: 'chat/send.js (a new chat), chat/versions.js (a branch), api/lib/tasks.js',
  messages: 'chat/send.js, chat/versions.js, core/stored.js',
  title: 'chat/send.js (and nameChat), ui/sidebar.js (rename)',
  brief: 'chat/router.js (what earlier messages said, in short)',
  pinned: 'chat/send.js, ui/chat-menu.js, features/archived.js',
  archived: 'ui/chat-menu.js, features/archived.js',
  archivedAt: 'ui/chat-menu.js, features/archived.js',
  projectId: 'chat/send.js, features/projects.js',
  envId: 'sandbox/menu.js, sandbox/envs.js, sandbox/tool.js, core/computers.js',
  computers: 'core/computers.js (switched, pinOf)',
  computersAt: 'core/computers.js (switched: when each computer was switched, for merges without a base)',
  taskId: 'api/lib/tasks.js (the chat of a scheduled task)',
  branchOf: 'chat/versions.js',
  labels: 'ui/search.js, core/chat-file.js',
  maskWords: 'features/mask.js, core/chat-file.js',
  maskMap: 'features/mask.js, core/chat-file.js',
  namesSeen: 'features/mask.js',
  updatedAt: 'chat/send.js, ui/versions.js, features/canvas.js, features/compare.js, features/memory.js, features/plan.js, api/lib/tasks.js',
  createdAt: 'chat/send.js, chat/versions.js, api/lib/tasks.js',
  unread: 'api/lib/tasks.js (set), ui/navigation.js (taken away)',
  titled: 'chat/send.js, ui/sidebar.js',
  asides: 'the design (SYNC-DESIGN 5.2)',
  canvas: 'features/canvas.js',
  plan: 'features/plan.js',
  private: 'chat/send.js',
  cut: 'core/cut.js (a message deleted: ui/message-delete.js)',
  _slim: 'core/local.js (a copy shortened here)',
};
const KINDS = ['id', 'messages', 'text', 'choice', 'derived', 'set', 'map', 'max', 'min', 'or', 'asides', 'local'];

test('fieldKind: every key the app writes into a chat has a kind', async () => {
  const r = await rules();
  for (const key of Object.keys(CHAT_KEYS)) assert.ok(KINDS.includes(r.fieldKind(key)), `${key} (${CHAT_KEYS[key]}) has no kind: it is ${r.fieldKind(key)}`);
  // As 5.1's table and MULTI-COMPUTER 2.5 say.
  const want = { id: 'id', messages: 'messages', title: 'text', brief: 'text', pinned: 'choice', archived: 'choice', projectId: 'choice', taskId: 'choice',
    branchOf: 'choice', envId: 'derived', computers: 'set', computersAt: 'derived', labels: 'set', maskWords: 'set', maskMap: 'map', updatedAt: 'max', createdAt: 'min', unread: 'or',
    titled: 'or', asides: 'asides', cut: 'set', _slim: 'local' };
  for (const [key, kind] of Object.entries(want)) is(r.fieldKind(key), kind, key);
  is(r.fieldKind('_anything'), 'local', 'every key that starts with _');
  // A key not in the table is unknown, so the first assertion above fails for it until it gets a kind.
  for (const key of ['somethingNew', 'constructor', 'toString', 'hasOwnProperty', '']) is(r.fieldKind(key), 'unknown', JSON.stringify(key));
});

test('fieldKind: every key the code writes as chat.<key> is one of those keys', () => {
  // So that a new field gets a decision when it is written (MULTI-COMPUTER, or any package after it): the page's
  // modules and the server's scheduled tasks, every "chat.<key> =" and "delete chat.<key>". A key found here that is
  // not in CHAT_KEYS needs a kind in core/sync-rules.js fieldKind and a line in CHAT_KEYS.
  const files = [], walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith('.js')) files.push(f); } };
  walk(path.join(CORE, '..')); files.push(path.join(CORE, '..', '..', '..', 'api', 'lib', 'tasks.js'));
  const found = new Map();
  for (const f of files) {
    const code = fs.readFileSync(f, 'utf8');
    for (const m of code.matchAll(/\bchat\.([A-Za-z_$][\w$]*)\s*=(?!=)|\bdelete\s+chat\.([A-Za-z_$][\w$]*)/g)) {
      const key = m[1] || m[2];
      if (!found.has(key)) found.set(key, path.relative(path.join(CORE, '..', '..', '..'), f));
    }
  }
  assert.ok(found.size >= 10, `the search found ${found.size} keys: it searched`);
  const missing = [...found].filter(([key]) => !Object.hasOwn(CHAT_KEYS, key)).map(([key, f]) => `${key} (${f})`);
  same(missing, [], 'keys written into a chat that fieldKind has no decision for');
});

test('baseOf keeps set and map values, signs the other fields and messages as one', async () => {
  const r = await rules();
  const c = frozen({ ...chat('aaaa1', 1000), pinned: true, labels: ['b', 'a'], maskWords: ['Els'], computers: ['', 'q'], namesSeen: ['m1'],
    maskMap: { '[PERSON_1]': 'Els' }, envId: 'q', unread: undefined, _slim: true });
  const b = r.baseOf(c);
  is(b.sig, r.sigOf(r.wire(c)), 'the signature of the chat as it travels');
  same(Object.keys(b.f).sort(), ['computers', 'envId', 'id', 'labels', 'maskMap', 'maskWords', 'messages', 'namesSeen', 'pinned', 'title', 'updatedAt']);
  for (const k of ['labels', 'maskWords', 'computers', 'namesSeen', 'maskMap']) {
    same(b.f[k], c[k], k + ' is kept as its value');
    assert.notStrictEqual(b.f[k], c[k], k + ' is a copy: a change made in place later (the mask adds to maskMap where it is) does not move the base');
  }
  for (const k of ['id', 'title', 'pinned', 'updatedAt', 'envId']) is(b.f[k], r.sigOf(c[k]), k + ' as its signature');
  is(b.f.messages, r.sigOf(c.messages), 'the messages as one signature');
  assert.ok(!('_slim' in b.f) && !('unread' in b.f), 'no local marks and no key without a value');
  same(r.baseOf(frozen({ ...c, title: 'Other' })).f.labels, ['b', 'a']);
  assert.notStrictEqual(r.baseOf(frozen({ ...c, title: 'Other' })).f.title, b.f.title);
});

test('mergeSet: theirs\' order, then mine\'s additions', async () => {
  const r = await rules();
  same(r.mergeSet(frozen(['a']), frozen(['a', 'd', 'c']), frozen(['e', 'a', 'f'])), ['e', 'a', 'f', 'd', 'c']);
  // MULTI-COMPUTER 2.5: Default switched off on theirs, Quiet on here; and no base.
  same(r.mergeSet(frozen(['']), frozen(['', 'q']), frozen([])), ['q']);
  same(r.mergeSet(undefined, frozen(['q']), frozen([''])), ['', 'q']);
  same(r.mergeSet(frozen(['a']), frozen(['a', 'a', 'b']), frozen(['a', 'b', 'a'])), ['a', 'b'], 'an item once');
  same(r.mergeSet(frozen([{ k: 1, j: 2 }]), frozen([{ j: 2, k: 1 }, { k: 3 }]), frozen([{ k: 1, j: 2 }])), [{ k: 1, j: 2 }, { k: 3 }], 'items compared by value');
});

test('mergeSet: what one side removed from the base goes', async () => {
  const r = await rules();
  same(r.mergeSet(frozen(['a', 'b', 'c']), frozen(['a', 'c']), frozen(['a', 'b', 'c', 'd'])), ['a', 'c', 'd'], 'removed here');
  same(r.mergeSet(frozen(['a', 'b', 'c']), frozen(['a', 'b', 'c', 'd']), frozen(['c', 'a'])), ['c', 'a', 'd'], 'removed there');
  same(r.mergeSet(frozen(['a', 'b']), frozen(['b']), frozen(['a'])), [], 'each removed one');
});

test('mergeSet: without a base, the union', async () => {
  const r = await rules();
  same(r.mergeSet(undefined, frozen(['a', 'c']), frozen(['b', 'a'])), ['b', 'a', 'c']);
  same(r.mergeSet(null, frozen(['a']), frozen([])), ['a'], 'nothing is removed without a base');
  same(r.mergeSet(Symbol('unknown'), frozen(['a']), frozen(['b'])), ['b', 'a'], 'a base that is no list is no base');
});

test('mergeSet: [] is a value, a missing key is not', async () => {
  const r = await rules();
  same(r.mergeSet(frozen(['a']), frozen([]), frozen(['a', 'b'])), ['b'], 'an empty list removed what it no longer has');
  same(r.mergeSet(frozen(['']), undefined, frozen(['', 'q'])), ['', 'q'], 'a side without the key (an older page) removes nothing');
  same(r.mergeSet(frozen(['']), frozen(['', 'q']), undefined), ['', 'q']);
  is(r.mergeSet(frozen(['a']), undefined, undefined), undefined, 'neither side has it: it stays missing');
  const t = frozen(['x']), out = r.mergeSet(undefined, undefined, t);
  same(out, ['x']); assert.notStrictEqual(out, t, 'a list of its own, not the one it was given');
});

test('derivedEnvId: the main one of the merged computers, else nothing (envId is then a choice)', async () => {
  const r = await rules();
  is(r.derivedEnvId(frozen(['q'])), 'q');
  is(r.derivedEnvId(frozen(['', 'q'])), 'q', 'the last one is the main one');
  is(r.derivedEnvId(frozen(['q', 'q#2'])), 'q#2');
  is(r.derivedEnvId(frozen([])), undefined, 'none switched on');
  is(r.derivedEnvId(undefined), undefined, 'no list');
  is(r.derivedEnvId(frozen([5, null])), undefined, 'nothing that is a computer');
});

const HIST32 = Array.from({ length: 32 }, (_, i) => [100 - i, 'w' + (100 - i)]);   // revs 100 down to 69
test('descends: zero', async () => {
  const r = await rules();
  is(r.descends(0, frozen({ rev: 9, hist: [[5, 'w5']] })), true, 'a copy this device never had from the server');
  is(r.descends(0, undefined), true);
});
test('descends: equal', async () => {
  const r = await rules();
  is(r.descends(9, frozen({ rev: 9, hist: [] })), true);
  is(r.descends(9, frozen({ rev: 9 })), true, 'without hist');
});
test('descends: in hist', async () => {
  const r = await rules();
  is(r.descends(5, frozen({ rev: 9, hist: [[7, 'w7'], [5, 'w5'], [2, 'w2']] })), true);
  is(r.descends(80, frozen({ rev: 101, hist: HIST32 })), true);
});
test('descends: hist full and older', async () => {
  const r = await rules();
  is(r.descends(12, frozen({ rev: 101, hist: HIST32 })), true, 'older than the 32 the server remembers: taken as grown from it');
  is(r.descends(12, frozen({ rev: 101, hist: HIST32.slice(0, 31) })), false, 'with 31 the server remembers all of them: it is not there');
});
test('descends: not found is false, a boolean and nothing else', async () => {
  const r = await rules();
  for (const [rev, rec] of [[6, { rev: 9, hist: [[7, 'w7'], [5, 'w5']] }], [12, { rev: 9, hist: [] }], [12, { rev: 9 }], [70.5, { rev: 101, hist: HIST32 }], [5, null], [undefined, { rev: undefined }], ['9', { rev: 9 }]])
    is(r.descends(rev, frozen(copy(rec) || rec)), false, JSON.stringify([rev, rec]));
  is(r.descends(102, frozen({ rev: 101, hist: HIST32 })), false, 'newer than the server\'s copy: the server lost this device\'s version');
});

const DIGESTS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'digest.json'), 'utf8'));
test('digestOf: empty', async () => {
  const r = await rules();
  is(r.digestOf(frozen([])), DIGESTS.cases.find(c => !c.pairs.length).digest);
  is(r.digestOf(frozen([])), cyrb53('').toString(36));
});
test('digestOf: the order of the pairs does not matter', async () => {
  const r = await rules(), pairs = [['c', 3], ['a', 1], ['b', 2]];
  is(r.digestOf(frozen(copy(pairs))), r.digestOf(frozen([['a', 1], ['b', 2], ['c', 3]])));
  is(r.digestOf(frozen(copy(pairs))), r.digestOf(frozen([['b', 2], ['c', 3], ['a', 1]])));
  assert.notStrictEqual(r.digestOf(frozen([['a', 1], ['b', 2], ['c', 4]])), r.digestOf(frozen(copy(pairs))));
});
test('digestOf: equal to the server\'s, on the shared fixture and on any pairs', async () => {
  const r = await rules(), server = require(path.join(__dirname, '..', '..', 'api', 'lib', 'sync-rules.js'));
  for (const c of DIGESTS.cases) is(r.digestOf(frozen(copy(c.pairs))), c.digest, c.what);
  const next = dice(5);
  for (let i = 0; i < 200; i++) {
    const pairs = Array.from({ length: pick(next, 12) }, () => [Array.from({ length: 1 + pick(next, 8) }, () => 'aZ09-_é'[pick(next, 7)]).join(''), pick(next, 3) ? pick(next, 1e6) : 1764000000000 + pick(next, 1e9)]);
    is(r.digestOf(frozen(copy(pairs))), server.digestOf(pairs));
  }
});

test('changedChats: an in-place edit is found', async () => {
  const r = await rules(), chats = [chat('aaaa1', 1), chat('aaaa2', 2)];
  const sigs = Object.fromEntries(chats.map(c => [c.id, r.sigOf(r.wire(c))]));
  chats[1].messages[0].content[0].text = 'changed where it is';
  const changed = r.changedChats(chats, frozen(sigs));
  same(changed.map(x => x.chat.id), ['aaaa2']);
  is(changed[0].chat, chats[1], 'the chat itself');
  is(changed[0].sig, r.sigOf(r.wire(chats[1])), 'with the signature it has now');
  same(r.changedChats(chats, new Map(Object.entries(sigs))).map(x => x.chat.id), ['aaaa2'], 'the signatures may be a Map');
  chats[0]._slim = true; chats[0].messages[0].pending = true;
  same(r.changedChats(chats, frozen(sigs)).map(x => x.chat.id), ['aaaa2'], 'local marks are no change');
});
test('changedChats: unchanged chats are not returned', async () => {
  const r = await rules(), chats = frozen([chat('aaaa1', 1), chat('aaaa2', 2), chat('aaaa3', 3)]);
  const sigs = Object.fromEntries(chats.map(c => [c.id, r.sigOf(r.wire(c))]));
  same(r.changedChats(chats, frozen(sigs)), []);
  same(r.changedChats(chats, frozen({ aaaa1: sigs.aaaa1, aaaa3: 'other' })).map(x => x.chat.id), ['aaaa2', 'aaaa3'], 'a chat without a signature, or with another, is changed');
  same(r.changedChats(frozen([{ ...chat('constructor', 1) }]), frozen({})).map(x => x.chat.id), ['constructor'], 'an id is only an id');
});
test('changedChats: with ids only those chats are hashed', async () => {
  const r = await rules(), read = [];
  const watched = id => { const c = chat(id, 1); return Object.defineProperty({ id }, 'messages', { enumerable: true, get() { read.push(id); return c.messages; } }); };
  const chats = [watched('aaaa1'), watched('aaaa2'), watched('aaaa3')];
  same(r.changedChats(chats, {}, ['aaaa2']).map(x => x.chat.id), ['aaaa2']);
  same([...new Set(read)], ['aaaa2'], 'the other chats were not read');
  read.length = 0;
  same(r.changedChats(chats, {}, 'aaaa3').map(x => x.chat.id), ['aaaa3'], 'one id alone');
  same([...new Set(read)], ['aaaa3']);
  read.length = 0;
  same(r.changedChats(chats, {}, new Set()).map(x => x.chat.id), [], 'no ids: nothing to look at');
  same(read, []);
});

/* ================= Release 1: an older page is about (SYNC-DESIGN 7.3, step U2b) ================= */

// An answer of a pull says when the server last saw an older page (oldSeen: an unlabelled request). The person is told
// once: the same older page that goes on asking (less than 10 minutes apart, as the server counts one about) is told of
// no more; one seen again after a longer gap is. Nothing older than 24 hours is told. At the first start after the
// update (notes of the page before), what was seen before this page was loaded may be this browser's own page before the
// reload: it is not told of, and what the server sees after it is.
test('oldPageSeen: told once per older page that is about, within 24 hours, and not this browser\'s own page before the update', async () => {
  const r = await rules(), H = 3600e3, MIN = 60e3, NOW = 1_800_000_000_000;
  const seen = (t, notes = {}, ctx = {}) => r.oldPageSeen(t, frozen(notes), { now: NOW, ...ctx });
  same(seen(NOW - 5 * MIN), { tell: true, oldHeard: NOW - 5 * MIN }, 'the first one seen: told, and noted');
  same(seen(NOW - 5 * MIN, { oldHeard: NOW - 5 * MIN }), { tell: false }, 'the same one again (a reload): nothing');
  same(seen(NOW - 6 * MIN, { oldHeard: NOW - 5 * MIN }), { tell: false }, 'an older one: nothing');
  same(seen(NOW, { oldHeard: NOW - 30e3 }), { tell: false, oldHeard: NOW }, 'the same page still about: noted, not told again');
  same(seen(NOW, { oldHeard: NOW - 11 * MIN }), { tell: true, oldHeard: NOW }, 'seen again after a longer gap: told');
  same(seen(NOW - 25 * H), { tell: false, oldHeard: NOW - 25 * H }, 'older than 24 hours: noted, not told');
  same(seen(NOW - 23 * H), { tell: true, oldHeard: NOW - 23 * H }, 'within 24 hours: told');
  for (const t of [undefined, null, 0, -1, NaN, '5', Infinity]) same(seen(t), { tell: false }, 'no time: nothing');
  // The first start after the update: this browser's own page before the reload is not told of, and stays so after a
  // reload; another older page seen after this page was loaded is, also right after it.
  const loadedAt = NOW - 2 * MIN, before = { fromBefore: true, loadedAt };
  same(seen(loadedAt - 5e3, {}, before), { tell: false, oldHeard: loadedAt - 5e3, oldOwn: loadedAt - 5e3 }, 'perhaps this browser\'s own: noted as such');
  const own = { oldHeard: loadedAt - 5e3, oldOwn: loadedAt - 5e3 };
  same(seen(loadedAt - 5e3, own), { tell: false }, 'after a reload, the same one: nothing');
  same(seen(loadedAt + 20e3, own, before), { tell: true, oldHeard: loadedAt + 20e3 }, 'another older page, after this one was loaded: told');
  same(seen(loadedAt + 20e3, own), { tell: true, oldHeard: loadedAt + 20e3 }, 'and so after a reload');
  same(seen(loadedAt - 5e3, {}, { loadedAt }), { tell: true, oldHeard: loadedAt - 5e3 }, 'notes of this page (no page before here): told');
});
