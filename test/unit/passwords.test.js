'use strict';
// Saved passwords, notes and sandbox secrets (web/app/core/passwords.js), checked without a browser.
//   node --test test/unit/passwords.test.js
// core/passwords.js is the one way the rest of the app reads and changes the saved passwords: they exist only while
// encryption is on, and are only ever kept sealed. Each test is a page load of its own: the app's own modules run in a
// Node process with a browser storage that is pretend and counts what is written. Every value here is made up.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url'), { execFileSync } = require('child_process');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const LIMIT = { timeout: 60000 };

// Runs script after the start below, in a Node process of its own, and gives back what it put in `out`.
// The start: a pretend browser storage (writes: the keys written, in order), the modules, saves() (how often the
// settings were written), stored() (the settings as written), lockOn() (encryption on as ui/lock.js turns it on, with a
// key made from a made-up passphrase; the app stays unlocked) and vault() (what the vault of this browser holds, once
// its write, which waits a moment, is done).
function page(script) {
  const url = f => JSON.stringify(pathToFileURL(path.join(APP, f)).href);
  const start = `
    const store = new Map(), writes = [];
    globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => { writes.push(k); store.set(k, String(v)); },
      removeItem: k => { store.delete(k); }, key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
    const { S } = await import(${url('core/settings.js')});
    const { app } = await import(${url('core/app.js')});
    const { LS_SET } = await import(${url('core/storage.js')});
    const { LS_VAULT } = await import(${url('core/vault.js')});
    const { emptySecrets } = await import(${url('core/secrets.js')});
    const seal = await import(${url('core/seal.js')});
    const P = await import(${url('core/passwords.js')});
    const out = {};
    app.chats = []; app.projects = [];                  // as the app has them once it started (core/chats.js)
    const saves = () => writes.filter(k => k === LS_SET).length, stored = () => store.get(LS_SET) || '';
    async function lockOn() {
      const salt = seal.b64(crypto.getRandomValues(new Uint8Array(16)));
      app.vaultKey = await seal.deriveKey('a made-up passphrase', salt);
      S.lock = { salt, check: await seal.seal({ ok: true }, app.vaultKey) };
    }
    async function vault() {
      await new Promise(done => setTimeout(done, 300));
      const v = store.get(LS_VAULT);
      return v ? seal.unseal(JSON.parse(v), app.vaultKey) : null;
    }
  `;
  const end = `\nprocess.stdout.write(JSON.stringify(out) + '\\n', () => process.exit(0));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', start + script + end], { encoding: 'utf8', timeout: 50000 }));
}
const LOGIN = { kind: 'login', name: 'Example', url: 'https://example.com', user: 'me@example.com', pass: 'made-up-pass-1' };

test('without encryption nothing is kept', LIMIT, () => {
  const out = page(`
    const item = ${JSON.stringify(LOGIN)}, tried = () => ({ canKeep: P.canKeep(), put: P.putItem(item), puts: P.putItems([item, item]), drop: P.dropItem('item-1'),
      list: P.listItems(), count: P.itemCount(), logins: P.itemCount('login'), secrets: P.secretsFor('*'), found: P.secretIn('made-up-pass-1') });
    out.off = tried(); out.offHas = 'passwords' in S; out.offSaves = saves();
    // Encryption on, but locked: an item put now would be lost when the vault is opened, so nothing is kept either.
    await lockOn();
    const key = app.vaultKey; app.vaultKey = null;
    out.locked = tried(); out.lockedHas = 'passwords' in S; out.lockedSaves = saves();
    app.vaultKey = key; out.unlocked = P.canKeep();
    delete S.lock; out.lockOff = P.canKeep();
    out.dropAll = P.dropAllPasswords();
    out.anywhere = [...store.values()].some(v => v.includes('made-up'));
  `);
  const nothing = { canKeep: false, put: false, puts: false, drop: false, list: [], count: 0, logins: 0, secrets: [], found: null };
  assert.deepEqual(out.off, nothing);
  assert.deepEqual([out.offHas, out.offSaves], [false, 0], 'no saved passwords made, nothing written');
  assert.deepEqual(out.locked, nothing);
  assert.deepEqual([out.lockedHas, out.lockedSaves], [false, 0]);
  assert.deepEqual([out.unlocked, out.lockOff, out.dropAll], [true, false, 0], 'unlocked they can be kept; without a lock again not');
  assert.equal(out.anywhere, false, 'no made-up value anywhere in the storage');
});

test('what memory still holds without a lock or while locked is never served, and dropAllPasswords counts it all the same', LIMIT, () => {
  const out = page(`
    await lockOn();
    P.putItems([{ kind: 'login', name: 'Example', pass: 'made-up-pass-1' }, { kind: 'secret', name: 'TOKEN', pass: 'made-up-secret-2', env: '*' }]);
    const served = () => ({ list: P.listItems().length, count: P.itemCount(), secrets: P.secretsFor('*').length, found: P.secretIn('made-up-pass-1'),
      put: P.putItem({ kind: 'note', name: 'Note', note: 'made-up note' }), drop: P.dropItem(P.listItems()[0] ? P.listItems()[0].id : 'none') });
    // As a sync that ended just as the app was locked or encryption was turned off could leave it: S still holds them.
    const key = app.vaultKey; app.vaultKey = null;
    out.locked = served();
    app.vaultKey = key;
    out.unlocked = { list: P.listItems().length, count: P.itemCount(), secrets: P.secretsFor('*').length, found: P.secretIn('made-up-pass-1') };
    delete S.lock;
    out.noLock = served();
    out.held = S.passwords.items.length;
    out.dropAll = P.dropAllPasswords(); out.after = 'passwords' in S;
  `);
  const nothing = { list: 0, count: 0, secrets: 0, found: null, put: false, drop: false };
  assert.deepEqual(out.locked, nothing, 'locked: none served, none put or deleted');
  assert.deepEqual(out.unlocked, { list: 2, count: 2, secrets: 1, found: 'password' }, 'unlocked again: all of them');
  assert.deepEqual(out.noLock, nothing, 'without a lock: none served, none put or deleted');
  assert.deepEqual([out.held, out.dropAll, out.after], [2, 2, false], 'dropAllPasswords counts what memory held, without a lock too, and drops it');
});

test('putItem, putItems and dropItem: ids, updatedAt and tombstones, one save each', LIMIT, () => {
  const T = 1800000000000;
  const out = page(`
    await lockOn();
    let clock = ${T}; Date.now = () => clock;
    // A new item: an id of its own (not the one it came with) and the time it is now, the fields that have a value.
    out.a = P.putItem({ ...${JSON.stringify(LOGIN)}, id: 'given-id', updatedAt: 5, note: '', later: 'not kept' });
    out.afterA = saves();
    // A list in one save: what is no item is left out; a kind this version does not know is a login; a number is text.
    clock += 1000;
    out.list = P.putItems([{ kind: 'note', name: 'Note', note: 'made-up note' }, null, 'x', 7, { kind: 'secret', name: 'TOKEN', pass: 'made-up-token', env: '*' },
      { kind: 'card', name: 'Odd', user: 42, pass: '' }]);
    out.afterList = saves();
    out.none = P.putItems([null]); out.afterNone = saves();
    // An edit: the id of an item that is kept. This device's clock is behind the one that made the version it edits.
    clock -= 5000;
    out.edited = P.putItem({ ...out.a, pass: 'made-up-pass-2' });
    out.afterEdit = saves();
    out.order = P.listItems().map(x => x.id);
    out.copies = (() => { const x = P.listItems()[0]; x.pass = 'changed outside'; return P.listItems()[0].pass; })();
    out.counts = [P.itemCount(), P.itemCount('login'), P.itemCount('note'), P.itemCount('secret'), P.listItems('secret').map(x => x.name)];
    // Deleting: the item goes, a note of the deletion stays, one save; what is not here is not deleted, and not saved.
    clock += 10000;
    out.drop = P.dropItem(out.a.id); out.afterDrop = saves();
    out.dropAgain = P.dropItem(out.a.id); out.dropUnknown = P.dropItem('unknown'); out.afterNoDrop = saves();
    out.gone = S.passwords.gone; out.left = P.listItems().map(x => x.id);
    // An item given with the id of one that was deleted is a new one: the deletion stays.
    out.back = P.putItem(out.edited); out.goneAfterBack = S.passwords.gone.map(g => g.id);
    // The note of a deletion is never older than the version it deletes, also when this device's clock is behind.
    const late = P.putItem({ name: 'Late', pass: 'made-up-late' }); clock -= 60000;
    P.dropItem(late.id); out.lateNote = S.passwords.gone.find(g => g.id === late.id).at - late.updatedAt;
    // The settings this browser stores readable hold none of it; its sealed vault holds all of it.
    out.readable = /made-up|example\\.com/.test(stored());
    out.storedPasswords = JSON.parse(stored()).passwords;
    const v = await vault();
    out.inVault = [v.passwords.items.map(x => x.id), v.passwords.gone.map(g => g.id)];
    out.here = [S.passwords.items.map(x => x.id), S.passwords.gone.map(g => g.id)];
    // Turning encryption off (only that): every item goes, without notes and without a save; the caller saves.
    const before = saves();
    out.dropAll = P.dropAllPasswords(); out.dropAllSaves = saves() - before; out.hasAfter = 'passwords' in S; out.countAfter = P.itemCount();
  `);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(out.a.id, uuid);
  assert.deepEqual(out.a, { id: out.a.id, kind: 'login', name: 'Example', url: 'https://example.com', user: 'me@example.com', pass: 'made-up-pass-1', updatedAt: T });
  assert.equal(out.afterA, 1, 'one save');
  assert.equal(out.list.length, 3);
  assert.deepEqual(out.list.map(({ id, ...x }) => x), [{ kind: 'note', name: 'Note', note: 'made-up note', updatedAt: T + 1000 },
    { kind: 'secret', name: 'TOKEN', pass: 'made-up-token', env: '*', updatedAt: T + 1000 }, { kind: 'login', name: 'Odd', user: '42', updatedAt: T + 1000 }]);
  assert.equal(new Set([out.a.id, ...out.list.map(x => x.id)]).size, 4, 'every new item an id of its own');
  assert.equal(out.afterList, 2, 'the whole list in one save');
  assert.deepEqual([out.none, out.afterNone], [[], 2], 'nothing to keep, nothing saved');
  assert.equal(out.edited.id, out.a.id, 'an edit keeps the id');
  assert.equal(out.edited.pass, 'made-up-pass-2');
  assert.equal(out.edited.updatedAt, T + 1, 'just after the version it edits, though the clock here is behind');
  assert.equal(out.afterEdit, 3);
  assert.deepEqual(out.order, [out.a.id, ...out.list.map(x => x.id)], 'the edited item keeps its place');
  assert.equal(out.copies, 'made-up-pass-2', 'listItems gives copies');
  assert.deepEqual(out.counts, [4, 2, 1, 1, ['TOKEN']]);
  assert.deepEqual([out.drop, out.afterDrop], [true, 4]);
  assert.deepEqual([out.dropAgain, out.dropUnknown, out.afterNoDrop], [false, false, 4]);
  assert.deepEqual(out.gone, [{ id: out.a.id, at: T - 4000 + 10000 }]);
  assert.deepEqual(out.left, out.list.map(x => x.id));
  assert.notEqual(out.back.id, out.a.id, 'a deleted item does not come back by its id');
  assert.deepEqual(out.goneAfterBack, [out.a.id]);
  assert.equal(out.lateNote, 0, 'the note has the time of the version it deletes');
  assert.equal(out.readable, false, 'nothing made up in the settings stored readable');
  assert.deepEqual(out.storedPasswords, { items: [], gone: [] });
  assert.deepEqual(out.inVault, out.here, 'the sealed vault of this browser holds them, as they are');
  assert.equal(out.inVault[0].length, 4);
  assert.deepEqual([out.dropAll, out.dropAllSaves, out.hasAfter, out.countAfter], [4, 0, false, 0]);
});

test('secretsFor gives an environment its own secrets and those for all', LIMIT, () => {
  const out = page(`
    await lockOn();
    P.putItems([
      { kind: 'secret', name: 'FOR_A', pass: 'made-up-a', env: 'env-a' },
      { kind: 'secret', name: 'FOR_ALL', pass: 'made-up-all', env: P.ALL_ENVS },
      { kind: 'secret', name: 'FOR_B', pass: 'made-up-b', env: 'env-b' },
      { kind: 'secret', name: 'FOR_NONE', pass: 'made-up-none' },
      { kind: 'secret', name: 'NO_VALUE', env: '*' },
      { kind: 'secret', pass: 'made-up-nameless', env: '*' },
      { kind: 'login', name: 'LOGIN', pass: 'made-up-login', env: 'env-a' },
      { kind: 'note', name: 'NOTE', note: 'made-up note', env: '*' },
    ]);
    out.all = P.ALL_ENVS;
    out.a = P.secretsFor('env-a'); out.b = P.secretsFor('env-b'); out.c = P.secretsFor('env-c');
    out.noEnv = [P.secretsFor(''), P.secretsFor(), P.secretsFor(null)];
    // Locked (ui/lock.js lockNow empties the secrets in memory): none.
    app.vaultKey = null; Object.assign(S, emptySecrets(S));
    out.locked = P.secretsFor('env-a');
  `);
  const ALL = [{ name: 'FOR_ALL', value: 'made-up-all' }, { name: 'NO_VALUE', value: '' }];
  assert.equal(out.all, '*');
  assert.deepEqual(out.a, [{ name: 'FOR_A', value: 'made-up-a' }, ...ALL], 'its own and those for all, in their order; never a login or a note');
  assert.deepEqual(out.b, [ALL[0], { name: 'FOR_B', value: 'made-up-b' }, ALL[1]]);
  assert.deepEqual(out.c, ALL, 'an environment without secrets of its own gets those for all');
  assert.deepEqual(out.noEnv, [ALL, ALL, ALL]);
  assert.deepEqual(out.locked, []);
});

test('secretIn finds a saved password or a key without returning it', LIMIT, () => {
  const out = page(`
    await lockOn();
    S.keys = { openai: 'sk-made-up-openai-key', gemini: 'AIza-test-key', empty: '' }; S.localKey = 'made-up-local-key';
    S.connectors = [{ id: 'c1', url: 'https://mcp.example.com', token: 'made-up-connector-token' }, null, { id: 'c2' }];
    P.putItems([{ kind: 'login', name: 'Example', pass: 'made-up-pass-1' }, { kind: 'login', name: 'Short', pass: 'abc12' },
      { kind: 'secret', name: 'TOKEN', pass: 'made-up-secret-2', env: '*' }, { kind: 'note', name: 'Note', note: 'made-up note text' }]);
    const ask = t => P.secretIn(t);
    const asked = () => ({
      password: ask('my password is made-up-pass-1, is it safe?'), secret: ask('export TOKEN=made-up-secret-2'),
      key: ask('use sk-made-up-openai-key please'), gemini: ask('AIza-test-key'), local: ask('the local key: made-up-local-key'),
      connector: ask('Authorization: Bearer made-up-connector-token'), both: ask('sk-made-up-openai-key and made-up-pass-1'),
      none: ask('nothing secret here'), short: ask('abc12 is too short to count'), note: ask('made-up note text'),
      empty: ask(''), notText: [ask(42), ask(null), ask(undefined), ask({ toString: () => 'made-up-pass-1' })] });
    out.open = asked();
    app.vaultKey = null; Object.assign(S, emptySecrets(S));
    out.locked = asked();
  `);
  assert.deepEqual(out.open, { password: 'password', secret: 'password', key: 'key', gemini: 'key', local: 'key', connector: 'key', both: 'password',
    none: null, short: null, note: null, empty: null, notText: [null, null, null, null] });
  assert.deepEqual(Object.values(out.locked).flat().filter(x => x !== null), [], 'locked there is nothing to find');
});

test('maskSecrets hides a value and its base64 form', LIMIT, () => {
  const b64 = t => Buffer.from(t, 'utf8').toString('base64');
  const token = 'made-up-token-123', list = [{ name: 'TOKEN', value: token }, { name: 'LONGER', value: token + '-longer' },
    { name: 'RE', value: 'a.b*c(d)[e]$f^g|h\\i' }, { name: 'EMPTY', value: '' }, null, { name: 'NUM', value: 5 }, { name: 'U', value: 'pässwörd-made-up' }];
  const texts = {
    plain: 'token: ' + token + '.', twice: token + ' and ' + token, longer: 'x ' + token + '-longer y', pattern: 'x a.b*c(d)[e]$f^g|h\\i y',
    base64: 'encoded ' + b64(token), unpadded: b64(token).replace(/=+$/, '') + '!', echo: 'echo | base64 gave ' + b64(token + '\n'),
    unicode: b64('pässwörd-made-up'), none: 'nothing to hide', near: 'made-up-token-12',
  };
  const out = page(`
    const list = ${JSON.stringify(list)}, texts = ${JSON.stringify(texts)};
    for (const [k, t] of Object.entries(texts)) out[k] = P.maskSecrets(t, list);
    out.noList = P.maskSecrets(texts.plain, []); out.badList = P.maskSecrets(texts.plain, null);
    out.notText = [P.maskSecrets(null, list), P.maskSecrets(7, list)];
    out.name = P.maskSecrets(texts.plain, [{ name: '$&', value: ${JSON.stringify(token)} }]);
  `);
  assert.ok(b64(token).endsWith('='), 'the value is one whose base64 form ends in =');
  assert.deepEqual(out, {
    plain: 'token: [secret TOKEN].', twice: '[secret TOKEN] and [secret TOKEN]', longer: 'x [secret LONGER] y', pattern: 'x [secret RE] y',
    base64: 'encoded [secret TOKEN]', unpadded: '[secret TOKEN]!', echo: 'echo | base64 gave [secret TOKEN]', unicode: '[secret U]',
    none: 'nothing to hide', near: 'made-up-token-12',
    noList: texts.plain, badList: texts.plain, notText: [null, 7], name: 'token: [secret $&].',
  });
});
