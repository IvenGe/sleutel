'use strict';
// The rules of sync (web/app/core/sync-merge.js), checked without a browser.
//   node --test test/unit/sync-merge.test.js
// Sync is the part of the app that can lose data, so every rule is checked twice. Once with the cases a person
// would name: newer wins, deleted on the other device, edited on both, never synced. And once against OLD below:
// the code as it stood inside core/sync.js before the rules got a module of their own, copied word for word and
// run over every combination of what can differ. A rule that decides differently from the old code fails here.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), { pathToFileURL } = require('url');

const CORE = path.join(__dirname, '..', '..', 'web', 'app', 'core'), FILE = path.join(CORE, 'sync-merge.js');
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
  // pull(): the chats the server sent, as they are after "await open(rec.data)".
  chats(S, app, meta, list) {
    let changed = false;
    for (const sc of list) {
      if (!sc || !sc.id || !Array.isArray(sc.messages)) continue;
      if (app.streaming && app.streaming.chatId === sc.id) continue;
      const i = app.chats.findIndex(c => c.id === sc.id), lc = app.chats[i];
      if (lc && !lc._slim && meta.sig[sc.id] !== OLD.sigOf(S, lc) && (lc.updatedAt || 0) >= (sc.updatedAt || 0)) continue;   // newer edits here win
      sc.messages.forEach(m => { delete m.pending; });
      if (lc) app.chats[i] = sc; else app.chats.push(sc);
      meta.sig[sc.id] = OLD.sigOf(S, sc); changed = true;
    }
    return changed;
  },
  // pull(): the ids the server says were deleted.
  deleted(S, app, meta, ids) {
    let changed = false;
    for (const id of ids) {
      const i = app.chats.findIndex(c => c.id === id);
      if (i >= 0) {
        const lc = app.chats[i];
        if (!meta.sig[id] || meta.sig[id] === OLD.sigOf(S, lc)) {
          if (app.streaming && app.streaming.chatId === id) app.streaming.controller.abort();
          app.chats.splice(i, 1); if (app.currentId === id) app.currentId = null; changed = true;
        }
      }
      delete meta.sig[id];
    }
    return changed;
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
  // push(): the requests. sizeOf(c) was "JSON.stringify(c).length", send was the request to /api/batch, and
  // tell was the notice that one chat is too big.
  batches(put, del, sizeOf, send, tell) {
    let batch = [], size = 0;
    for (const c of put) {
      const n = sizeOf(c);
      if (n > 95e6) { tell(c); continue; }   // Cloudflare limit: 100 MB per request
      if (batch.length && size + n > 8e6) { send(batch, []); batch = []; size = 0; }
      batch.push(c); size += n;
    }
    if (batch.length || del.length) send(batch, del);
  },
};

const LOCK_A = { salt: 'c2FsdEE=', check: { iv: 'aXY=', data: 'ZGF0YQ==' } }, LOCK_B = { salt: 'c2FsdEI=', check: { iv: 'aXYy', data: 'ZGF0YTI=' } };
const chat = (id, updatedAt, extra = {}) => ({ id, title: 'Chat ' + id, ...(updatedAt === undefined ? {} : { updatedAt }),
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hello ' + id }] }], ...extra });

/* ================= the module itself ================= */

// The rules lean on secrets.js alone (which settings are secrets), and that module leans on nothing.
const PLAIN = { 'sync-merge.js': ['./secrets.js'], 'secrets.js': [] };

test('the rules import only secrets.js, and neither module names the page, the storage, the network or the clock', () => {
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

/* ================= has it changed since the last sync? ================= */

test('the signature of a text is the one sync has always used, so the signatures kept in the browser stay valid', async () => {
  const r = await rules();
  // FNV-1a over the UTF-16 units of the text, in base 36, then a dot and the length. Made with the old code.
  const known = { '': 'ztntfp.0', a: '1r9wi7g.1', foobar: '1h5yxyg.6', 'héllo': '1v48t3z.5', '😀': '1kdnhdk.2',
    '{"id":"aaaa1"}': 'a0n00h.14', 'c2FsdA=={"id":"aaaa1"}': '2e4fhq.22' };
  for (const [text, sig] of Object.entries(known)) is(r.hash(text), sig, JSON.stringify(text));
  const next = dice();
  for (let i = 0; i < 300; i++) {
    const text = Array.from({ length: pick(next, 200) }, () => String.fromCharCode(pick(next, 0x10000))).join('');
    is(r.hash(text), OLD.hash(text));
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
  is(r.settingsVerdict(LOCK_B, LOCK_A, true, false), 'keep', 'even when another device set a new passphrase meanwhile');
  is(r.settingsVerdict(LOCK_A, undefined, true, false), 'keep', 'even when another device turned encryption on meanwhile');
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

test('taking the settings: all of the server\'s, but the sidebar stays as it is on this device', async () => {
  const r = await rules();
  const here = frozen({ theme: 'dark', name: 'Me', sideClosed: true, onlyHere: 1, memory: { on: true, items: [] } });
  const there = frozen({ theme: 'light', name: 'Them', sideClosed: false, onlyThere: 2, vault: { iv: 'x', data: 'y' } });
  const { values, vault, lockOff } = r.settingsToTake(here, there);
  same(values, { theme: 'light', name: 'Them', sideClosed: true, onlyThere: 2 });
  is(vault, there.vault, 'the sealed secrets are handed over apart, they are no setting');
  is(lockOff, true, 'the server\'s settings have no lock: encryption is off');
  is(r.settingsToTake(here, frozen({ lock: LOCK_A })).lockOff, false);
  is(r.settingsToTake(here, frozen({ lock: null })).lockOff, false, 'a lock that is there but empty is not "turned off", as before');
});

test('taking the settings: a memory that cannot be used does not replace the one of this device', async () => {
  const r = await rules(), mine = { on: true, items: [{ text: 'here' }] }, here = frozen({ sideClosed: false, memory: mine });
  const taken = server => r.settingsToTake(here, frozen(server)).values;
  assert.ok(!('memory' in taken({ theme: 'x' })), 'the server sent none: nothing to change');
  for (const bad of [null, 0, 'x', {}, { on: true }, { on: true, items: 'x' }]) is(taken({ memory: bad }).memory, mine, JSON.stringify(bad));
  const theirs = { on: false, items: [] };
  is(taken({ memory: theirs }).memory, theirs);
  const neither = r.settingsToTake(frozen({ sideClosed: false, memory: null }), frozen({ memory: null })).values;
  same(neither.memory, { on: true, items: [] }, 'neither has one: an empty memory that is on');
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
  // As when a secret is added: only secrets.js names it. sync-merge.js is loaded here next to a secrets.js that has one
  // secret more than the real one, and takes the server's settings as core/sync.js does. Had the rules named the
  // secrets themselves, the new one would be taken as the empty value the readable settings carry, and lost.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-secrets-'));
  try {
    const real = pathToFileURL(path.join(CORE, 'secrets.js')).href;
    fs.writeFileSync(path.join(dir, 'secrets.js'), [
      `import * as real from '${real}';`,
      'export const secretsIn = s => ({ ...real.secretsIn(s), token: s.token });',
      "export const emptySecrets = s => ({ ...real.emptySecrets(s), token: '' });",
      "export const secretsFrom = vault => ({ ...real.secretsFrom(vault), token: vault.token || '' });",
      'export const withoutSecrets = s => ({ ...s, ...emptySecrets(s) });', ''].join('\n'));
    fs.copyFileSync(FILE, path.join(dir, 'sync-merge.js'));
    const r = await import(pathToFileURL(path.join(dir, 'sync-merge.js')).href);
    const sealed = { keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] }, token: '' };   // what the server can read
    const take = (opened, mix) => {
      const S = { ...copy(sealed), token: 'token-here', keys: { openai: 'sk-here' }, lock: copy(LOCK_A), sideClosed: false };
      const mine = r.secretsOf(S), { values, vault } = r.settingsToTake(S, frozen({ ...sealed, lock: LOCK_A, vault: { iv: 'v', data: 'w' } }));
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

test('taking the settings: used as core/sync.js uses them, the rules leave the settings exactly as the old code did', async () => {
  const r = await rules();
  const memory = text => ({ on: true, items: [{ text }] });
  const locals = [
    () => ({ keys: { openai: 'sk-here', mistral: 'm-here' }, localKey: 'lk-here', theme: 'dark', name: 'Me', sideClosed: true, connectors: [{ id: 'c-here' }],
      memory: memory('here'), onlyHere: 1 }),
    () => ({ keys: {}, localKey: '', theme: 'light', sideClosed: false, connectors: [], memory: { on: false, items: [] }, lock: copy(LOCK_A) }),
    () => ({ keys: { openai: 'sk-here' }, lock: copy(LOCK_B), localKey: '', sideClosed: false, connectors: [{ id: 'c-here' }], memory: { on: true } }),
    () => ({ keys: { openai: 'sk-here' }, localKey: '', sideClosed: false, connectors: [], memory: null }),
    () => ({ keys: { openai: 'sk-here' } }),
  ];
  const sealed = { keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] } };   // what a device with encryption on leaves readable
  const servers = [
    { keys: { openai: 'sk-there', groq: 'g-there' }, localKey: 'lk-there', theme: 'light', name: 'Them', sideClosed: false, connectors: [{ id: 'c-there' }],
      memory: memory('there'), onlyThere: 2 },
    { theme: 'light' },
    { ...sealed, theme: 'light', lock: LOCK_A, vault: { iv: 'v', data: 'w' } },
    { sideClosed: true, vault: { iv: 'v', data: 'w' }, lock: LOCK_B, ...sealed },
    { keys: {}, lock: LOCK_A },
    { keys: { groq: 'g-there' }, memory: null },
    { keys: { groq: 'g-there' }, memory: { on: true } },
    { keys: { groq: 'g-there' }, memory: 'x', lock: null },
    { vault: { iv: 'v', data: 'w' } },
    {},
  ];
  const vaults = [null, { keys: { openai: 'sk-vault' }, localKey: 'lk-vault', connectors: [{ id: 'c-vault' }], memory: memory('vault') }, {},
    { keys: null, localKey: 0, connectors: 'x', memory: null }, { connectors: [] }];
  // Whose object a secret is afterwards: the app keeps working on these very objects.
  const whose = (S, before, server, opened) => ['keys', 'connectors', 'memory', 'lock'].map(k =>
    S[k] === undefined ? 'none' : S[k] === before[k] ? 'here' : S[k] === server[k] ? 'server' : opened && S[k] === opened[k] ? 'vault' : 'new');
  let n = 0;
  for (const [local, server, opened, vaultKey, mix] of combos(locals, servers.map(frozen), vaults.map(frozen), [null, {}], [false, true])) {
    const app = { vaultKey }, what = JSON.stringify({ local: local(), server, opened, key: !!vaultKey, mix });
    const was = local(), wasBefore = { ...was };
    OLD.applySettings(was, app, { ...server }, mix, opened);
    // The lines of takeSettings in core/sync.js, without the writes to storage.
    const now = local(), nowBefore = { ...now };
    const mine = r.secretsOf(now), { values, vault, lockOff } = r.settingsToTake(now, server);
    if (lockOff) delete now.lock;
    Object.assign(now, values);
    if (now.lock) Object.assign(now, r.secretsToUse(vault && app.vaultKey ? opened : null, mine));
    if (mix) now.keys = r.keysOfBoth(mine.keys, now.keys);
    is(JSON.stringify(now), JSON.stringify(was), what);                       // the same settings, in the same order
    same(Object.keys(now), Object.keys(was), what);
    same(whose(now, nowBefore, server, opened), whose(was, wasBefore, server, opened), what);
    n++;
  }
  is(n, 1000);
});

/* ================= the projects ================= */

test('projects changed here: the list only gains the projects of the server it does not know', async () => {
  const r = await rules(), here = frozen([{ id: 'pppp1', name: 'Mine' }, { id: 'pppp2', name: 'Also mine' }]);
  const there = frozen([{ id: 'pppp3', name: 'New there' }, { id: 'pppp1', name: 'Renamed there' }, { id: 'pppp4', name: 'Newer there' }]);
  const after = r.projectsAfterPull(here, there, true);
  same(after, [...here, there[0], there[2]], 'in the order of the server, after those here; the one that is here too keeps the name it has here');
  is(after[0], here[0]); is(after[2], there[0], 'the very projects: the app goes on working on them');
  same(there.filter(r.unknownTo(here)), [there[0], there[2]]);
  same(r.projectsAfterPull(frozen([]), there, true), [...there]);
  same(r.projectsAfterPull(here, frozen([]), true), [...here], 'the server has none: the list here stays');
  same(here.filter(r.unknownTo(here)), []);
  const twice = frozen([{ id: 'pppp9' }, { id: 'pppp9' }]);
  is(r.projectsAfterPull(here, twice, true).length, 4, 'the ids are those of the list when asked: a project the server lists twice is gained twice, as before');
});

test('projects not changed here: the server\'s list replaces the one here, whatever it holds', async () => {
  const r = await rules(), here = frozen([{ id: 'pppp1', name: 'Mine' }]), there = frozen([{ id: 'pppp1', name: 'Renamed there' }]);
  is(r.projectsAfterPull(here, there, false), there, 'the very list of the server');
  const none = frozen([]);
  is(r.projectsAfterPull(here, none, false), none, 'also when it is empty: the projects deleted elsewhere go here too');
});

test('projects: the same list as with the old code, for every pair of lists, changed here or not', async () => {
  const r = await rules(), next = dice(11), S = { keys: {} };
  const list = () => Array.from({ length: pick(next, 6) }, () => ({ id: next() < 0.15 ? undefined : 'pppp' + pick(next, 6), name: 'P' + pick(next, 100) }));
  for (let i = 0; i < 500; i++) {
    const here = list(), there = frozen(list());
    // Changed here: the old code pushed the projects it did not know into the list here.
    const app = { projects: copy(here) }, meta = { proj: 'changed here, so another signature' };
    OLD.projects(S, app, meta, there);
    const after = r.projectsAfterPull(frozen(copy(here)), there, true);
    same(after, app.projects);
    after.slice(here.length).forEach((p, k) => is(p, app.projects[here.length + k], 'the gained ones are the server\'s very projects'));
    is(meta.proj, 'changed here, so another signature', 'and the signature of the last sync stays: the list goes up with the next push');
    // Not changed here: the old code took the server's list as it is.
    const clean = { projects: copy(here) }, cleanMeta = { proj: OLD.projSig(S, { projects: here }) };
    OLD.projects(S, clean, cleanMeta, there);
    is(r.projectsAfterPull(frozen(copy(here)), there, false), clean.projects);
  }
});

/* ================= the chats ================= */

test('what the server sent is a chat only with an id and a list of messages', async () => {
  const r = await rules();
  is(r.isChat(frozen(chat('aaaa1', 1))), true);
  const others = [null, undefined, 0, '', 'chat', {}, { id: 'aaaa1' }, { id: 'aaaa1', messages: 'x' }, { id: 'aaaa1', messages: {} }, { messages: [] },
    { id: '', messages: [] }, { id: 0, messages: [] }, { enc: { iv: 'a', data: 'b' } }];
  for (const x of others) is(r.isChat(frozen(x)), false, JSON.stringify(x));
});

// The signature sync kept of a chat at the last sync says what happened to it here since: the same as it has now
// (untouched), another one (edited), or none (it never went up or came down).
const sigOf = c => OLD.sigOf({}, c);
const untouched = c => sigOf(c), edited = () => 'the signature of an earlier version', never = () => undefined;
// The same for the checks against the old code, where the lock is part of the signature and the chat may not be here.
const KEPT = { never, untouched: (mine, sig) => mine ? sig(mine) : 'the signature it had when it was here', edited, empty: () => '' };

test('a chat from the server: it is new here, so it is taken', async () => {
  const r = await rules();
  is(r.localChatWins(undefined, frozen(chat('aaaa1', 5000)), undefined, sigOf), false);
  is(r.localChatWins(undefined, frozen(chat('aaaa1', 5000)), 'it was here once and was deleted here', sigOf), false);
});

test('a chat from the server: untouched here since the last sync, the server\'s replaces it, whatever the times say', async () => {
  const r = await rules(), here = frozen(chat('aaaa1', 9000));
  for (const at of [1000, 9000, 9999, undefined]) is(r.localChatWins(here, frozen(chat('aaaa1', at)), untouched(here), sigOf), false, String(at));
});

test('a chat from the server: edited on both devices, the newer one wins, and the one here on a tie', async () => {
  const r = await rules(), here = frozen(chat('aaaa1', 5000));
  is(r.localChatWins(here, frozen(chat('aaaa1', 4999)), edited(), sigOf), true, 'newer here: it stays, and goes up with the next push');
  is(r.localChatWins(here, frozen(chat('aaaa1', 5000)), edited(), sigOf), true, 'the same moment: the one here stays');
  is(r.localChatWins(here, frozen(chat('aaaa1', 5001)), edited(), sigOf), false, 'newer there: the edit made here is replaced');
});

test('a chat from the server: never synced from here, it is treated as edited here', async () => {
  const r = await rules(), here = frozen(chat('aaaa1', 5000));
  is(r.localChatWins(here, frozen(chat('aaaa1', 4000)), never(), sigOf), true);
  is(r.localChatWins(here, frozen(chat('aaaa1', 6000)), never(), sigOf), false);
});

test('a chat from the server: a chat without a time counts as the oldest there can be', async () => {
  const r = await rules(), dated = frozen(chat('aaaa1', 5000)), undated = frozen(chat('aaaa1'));
  is(r.localChatWins(undated, dated, edited(), sigOf), false);
  is(r.localChatWins(dated, undated, edited(), sigOf), true);
  is(r.localChatWins(undated, frozen(chat('aaaa1')), edited(), sigOf), true, 'neither has a time: a tie, the one here stays');
});

test('a chat from the server: a copy that was shortened here always gives way to the full one', async () => {
  const r = await rules(), slim = frozen(chat('aaaa1', 9000, { _slim: true }));
  for (const synced of [untouched(slim), edited(), never()]) is(r.localChatWins(slim, frozen(chat('aaaa1', 1000)), synced, sigOf), false);
});

test('a chat from the server: the signature of the chat here is only made when the answer depends on it', async () => {
  const r = await rules();
  let asked = 0; const counting = c => { asked++; return sigOf(c); };
  r.localChatWins(undefined, frozen(chat('aaaa1', 1)), undefined, counting);
  r.localChatWins(frozen(chat('aaaa1', 1, { _slim: true })), frozen(chat('aaaa1', 1)), 'x', counting);
  is(asked, 0);
  r.localChatWins(frozen(chat('aaaa1', 1)), frozen(chat('aaaa1', 1)), 'x', counting);
  is(asked, 1);
});

test('chats from the server: taken or not exactly as with the old code, for every combination', async () => {
  const r = await rules(), pending = role => ({ messages: [{ role, pending: true, content: [] }] });
  const mines = [undefined, chat('aaaa1', 5000), chat('aaaa1'), chat('aaaa1', 0), chat('aaaa1', 5000, { _slim: true }), chat('aaaa1', 5000, { private: true }),
    chat('aaaa1', 5000, pending('user'))];
  const theirs = [chat('aaaa1', 4999), chat('aaaa1', 5000), chat('aaaa1', 5001), chat('aaaa1'), chat('aaaa1', 0), chat('aaaa1', 9000, pending('assistant')),
    null, {}, { id: 'aaaa1' }, { id: 'aaaa1', messages: 'x' }, { messages: [] }, { id: '', messages: [] }];
  let n = 0;
  for (const [mine, server, how, lock] of combos(mines, theirs, Object.keys(KEPT), [undefined, LOCK_A])) {
    const S = lock ? { lock } : {}, sig = c => OLD.sigOf(S, c), synced = KEPT[how](mine, sig);
    const others = [chat('bbbb2', 1), ...(mine ? [copy(mine)] : []), chat('cccc3', 1)];
    const meta = { sig: { bbbb2: 'b' } }; if (synced !== undefined) meta.sig.aaaa1 = synced;
    const sc = copy(server), app = { chats: copy(others), streaming: null };
    OLD.chats(S, app, meta, [sc]);
    const wasTaken = app.chats.includes(sc);
    // As core/sync.js asks: is it a chat, and does the one here win?
    const here = frozen(copy(others)), given = frozen(copy(server));
    const nowTaken = r.isChat(given) && !r.localChatWins(here.find(c => c.id === 'aaaa1'), given, synced, sig);
    is(nowTaken, wasTaken, JSON.stringify({ mine, server, how, lock: !!lock }));
    n++;
  }
  is(n, 672);
});

test('deleted on another device: an untouched chat goes here too, a chat edited here since stays', async () => {
  const r = await rules(), here = frozen(chat('aaaa1', 5000));
  is(r.deleteApplies(here, untouched(here), sigOf), true);
  is(r.deleteApplies(here, edited(), sigOf), false, 'it stays, and goes up again with the next push');
});

test('deleted on another device: a chat here that never went up or came down goes as well', async () => {
  const r = await rules(), here = frozen(chat('aaaa1', 5000));
  let asked = 0;
  is(r.deleteApplies(here, undefined, c => { asked++; return sigOf(c); }), true);
  is(r.deleteApplies(here, '', sigOf), true);
  is(asked, 0, 'without a signature of a last sync there is nothing to compare');
});

test('deleted on another device: removed or kept exactly as with the old code, for every combination', async () => {
  const r = await rules();
  const mines = [chat('aaaa1', 5000), chat('aaaa1'), chat('aaaa1', 5000, { _slim: true }), chat('aaaa1', 5000, { private: true })];
  let n = 0;
  for (const [mine, how, lock, current] of combos(mines, Object.keys(KEPT), [undefined, LOCK_B], ['aaaa1', 'bbbb2'])) {
    const S = lock ? { lock } : {}, sig = c => OLD.sigOf(S, c), synced = KEPT[how](mine, sig);
    const meta = { sig: {} }; if (synced !== undefined) meta.sig.aaaa1 = synced;
    const app = { chats: [chat('bbbb2', 1), copy(mine)], streaming: null, currentId: current };
    OLD.deleted(S, app, meta, ['aaaa1', 'zzzz9']);
    is(r.deleteApplies(frozen(copy(mine)), synced, sig), app.chats.length === 1, JSON.stringify({ mine, how, lock: !!lock }));
    n++;
  }
  is(n, 64);
});

test('deleted here: the chats that were synced once and are gone are deleted on the server', async () => {
  const r = await rules(), sigs = frozen({ aaaa1: 'x', bbbb2: 'y', cccc3: 'z' });
  same(r.deletedHere(sigs, frozen([chat('bbbb2', 1)])), ['aaaa1', 'cccc3']);
  same(r.deletedHere(sigs, frozen([])), ['aaaa1', 'bbbb2', 'cccc3'], 'no chats here at all: every chat that was synced is deleted on the server');
  same(r.deletedHere(frozen({}), frozen([chat('aaaa1', 1)])), [], 'a chat that never went up is not deleted anywhere');
  const stillHere = frozen([chat('aaaa1', 1, { private: true }), chat('bbbb2', 1, { _slim: true }), chat('cccc3', 1)]);
  same(r.deletedHere(sigs, stillHere), [], 'a chat that is still here is not deleted, also when it does not go up now');
  // Kept as it was: the ids of the signatures are texts, so a chat whose id is a number is never found here.
  same(r.deletedHere(frozen({ 12345: 'x' }), frozen([chat(12345, 1)])), ['12345']);
});

test('going up: a private chat and a shortened copy stay here', async () => {
  const r = await rules();
  is(r.syncable(frozen(chat('aaaa1', 1))), true);
  is(r.syncable(frozen(chat('aaaa1', 1, { private: true }))), false);
  is(r.syncable(frozen(chat('aaaa1', 1, { _slim: true }))), false);
  is(r.syncable(frozen(chat('aaaa1', 1, { private: false, _slim: false }))), true);
});

test('going up: the same chats and the same deletes as with the old code, for every list of chats', async () => {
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
    same(r.deletedHere(meta.sig, chats), was.del);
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

/* ================= what goes up ================= */

const MB = 1e6, sized = (id, n) => ({ id, n }), bySize = c => c.n, ids = l => l.map(c => c.id);
// The requests and the "too big" calls as they happen, in one list: ['send', the ids of the chats, the deletes] or
// ['too big', the id].
const plan = (r, put, del) => {
  const log = [];
  for (const b of r.uploadBatches(frozen(put), frozen(del), { sizeOf: bySize, tooBig: c => log.push(['too big', c.id]) })) log.push(['send', ids(b.put), b.del]);
  return log;
};

test('going up: chats travel together until a request would pass 8 MB, and the deletes go with the last request', async () => {
  const r = await rules(), three = [sized('a', 3 * MB), sized('b', 3 * MB), sized('c', 3 * MB)];
  same(plan(r, three, ['gone1']), [['send', ['a', 'b'], []], ['send', ['c'], ['gone1']]]);
  same(plan(r, [sized('a', 4 * MB), sized('b', 4 * MB)], []), [['send', ['a', 'b'], []]], 'exactly 8 MB still fits');
  same(plan(r, [sized('a', 4 * MB), sized('b', 4 * MB + 1)], []), [['send', ['a'], []], ['send', ['b'], []]], 'one more does not');
  const withBig = [sized('a', 1), sized('b', 20 * MB), sized('c', 1)];
  same(plan(r, withBig, ['gone1']), [['send', ['a'], []], ['send', ['b'], []], ['send', ['c'], ['gone1']]], 'a chat over 8 MB goes alone');
  same(plan(r, [sized('a', 20 * MB)], []), [['send', ['a'], []]]);
});

test('going up: nothing changed, nothing is sent; only deletes are sent in a request of their own', async () => {
  const r = await rules();
  same(plan(r, [], []), []);
  same(plan(r, [], ['gone1', 'gone2']), [['send', [], ['gone1', 'gone2']]]);
});

test('going up: a chat over 95 MB is not sent, and the rest goes on as if it were not there', async () => {
  const r = await rules();
  same(plan(r, [sized('a', 95 * MB)], []), [['send', ['a'], []]], 'exactly 95 MB is sent');
  same(plan(r, [sized('a', 95 * MB + 1)], []), [['too big', 'a']], 'one more is not, and without anything else there is no request');
  const withHuge = [sized('a', 1), sized('huge', 200 * MB), sized('b', 1)];
  same(plan(r, withHuge, ['gone1']), [['too big', 'huge'], ['send', ['a', 'b'], ['gone1']]], 'it is told when its turn comes; the others still travel together');
  same(plan(r, [sized('huge', 200 * MB)], ['gone1']), [['too big', 'huge'], ['send', [], ['gone1']]], 'the deletes still go');
  const between = [sized('a', 5 * MB), sized('b', 5 * MB), sized('huge', 200 * MB), sized('c', 1)];
  same(plan(r, between, []), [['send', ['a'], []], ['too big', 'huge'], ['send', ['b', 'c'], []]], 'told after the request before it has gone, before the next');
});

test('going up: every request has the same shape, whatever the chats are', async () => {
  const r = await rules(), put = frozen([sized('a', 1), sized('huge', 200 * MB), sized('b', 9 * MB), sized('c', 1)]);
  const batches = [...r.uploadBatches(put, frozen(['gone1']), { sizeOf: bySize, tooBig: () => {} })];
  same(batches.map(b => ids(b.put)), [['a'], ['b'], ['c']]);
  for (const b of batches) { same(Object.keys(b), ['put', 'del']); assert.ok(Array.isArray(b.put) && Array.isArray(b.del)); }
});

test('going up: a chat is measured when its turn comes, not before', async () => {
  const r = await rules(), log = [], measure = c => { log.push('measure ' + c.id); return c.n; };
  const batches = r.uploadBatches(frozen([sized('a', 5 * MB), sized('b', 5 * MB), sized('huge', 200 * MB), sized('c', 5 * MB)]), frozen([]),
    { sizeOf: measure, tooBig: c => log.push('too big ' + c.id) });
  same(log, [], 'nothing is measured before the first request is asked for');
  for (const b of batches) log.push('send ' + ids(b.put).join('+'));
  same(log, ['measure a', 'measure b', 'send a', 'measure huge', 'too big huge', 'measure c', 'send b', 'send c']);
});

test('going up: the size of a chat is the length of what is sent', async () => {
  const r = await rules(), c = frozen(chat('aaaa1', 1000, { title: 'héllo 😀' })), quiet = { tooBig: () => {} };
  is(r.wireSize(c), JSON.stringify(c).length);
  // With the real measure: two chats of exactly 4 MB travel together, one character more and they do not.
  const big = (id, n) => { const c = { id, t: '' }; c.t = 'x'.repeat(n - JSON.stringify(c).length); return c; };
  is(r.wireSize(big('a', 4 * MB)), 4 * MB);
  is([...r.uploadBatches(frozen([big('a', 4 * MB), big('b', 4 * MB)]), frozen([]), quiet)].length, 1);
  is([...r.uploadBatches(frozen([big('a', 4 * MB), big('b', 4 * MB + 1)]), frozen([]), quiet)].length, 2);
});

test('going up: the same requests and the same "too big" calls in the same order as with the old code, for every list of sizes', async () => {
  const r = await rules(), next = dice(41);
  const sizes = [1, 1000, 1 * MB, 3 * MB, 4 * MB, 4 * MB + 1, 7.99 * MB, 8 * MB, 8 * MB + 1, 20 * MB, 95 * MB, 95 * MB + 1, 300 * MB];
  for (let i = 0; i < 2000; i++) {
    const put = Array.from({ length: pick(next, 9) }, (_, k) => sized('chat' + k, sizes[pick(next, sizes.length)]));
    const del = Array.from({ length: pick(next, 3) }, (_, k) => 'gone' + k);
    const was = [];
    OLD.batches(put, del, bySize, (p, d) => was.push(['send', ids(p), d]), c => was.push(['too big', c.id]));
    same(plan(r, put, del), was);
  }
});
