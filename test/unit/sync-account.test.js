'use strict';
// The first sign-in in a browser and another account in it (SYNC-DESIGN 5.9, 5.12 p1FirstSignIn; first-signin-reload-loop,
// local-copy-dropped-unsynced): core/account.js with a pretend browser storage.
//   node --test test/unit/sync-account.test.js
// Each test runs core/account.js in a Node process of its own, with a pretend localStorage that takes only so many
// characters (as a browser's does), a pretend sessionStorage, and the address this browser held the data of when the
// page loaded (sleutel.account).
//
// Seen failing on the branch before the cure (step A1, core/account.js of f7c3b4b): firstSignIn, reloadOnce,
// keptAccounts, keptCopy and forgetKept did not exist ('does not provide an export named ...'), and switchAccount
// dropped the previous account's keys whatever it still had to send.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url'), { execFileSync } = require('child_process');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const ME = 'me@example.com', OTHER = 'other@example.com';

// Runs script after the start below in a Node process of its own and gives what it put in `out`. preload: what the
// storage holds when the page loads; quota: how many characters it takes (keys and values); session: what the
// sessionStorage holds. In the script: account (core/account.js), store (a Map of the storage), refuse(key) (true for
// a key whose writes the storage refuses), reloads (how often the page reloaded itself).
function run(script, { preload = {}, quota = 1e7, session = {} } = {}) {
  const start = `
    const store = new Map(Object.entries(${JSON.stringify(preload)})), ss = new Map(Object.entries(${JSON.stringify(session)}));
    let quota = ${JSON.stringify(quota)}, refuse = () => false, reloads = 0;
    const used = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
    globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => { v = String(v); const old = store.has(k) ? k.length + store.get(k).length : 0;
        if (refuse(k) || used() - old + k.length + v.length > quota) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        store.set(k, v); },
      removeItem: k => { store.delete(k); }, key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
    globalThis.sessionStorage = { getItem: k => ss.has(k) ? ss.get(k) : null, setItem: (k, v) => { ss.set(k, String(v)); }, removeItem: k => { ss.delete(k); } };
    globalThis.location = { reload() { reloads++; }, href: '' };
    const account = await import(${JSON.stringify(pathToFileURL(path.join(APP, 'core', 'account.js')).href)});
    const out = {};
    const dump = () => Object.fromEntries([...store].filter(([k]) => k.startsWith('sleutel.')).sort());
  `;
  const text = execFileSync(process.execPath, ['--input-type=module', '-e', `${start}\n${script}\nprocess.stdout.write(JSON.stringify(out));`], { encoding: 'utf8' });
  return JSON.parse(text);
}
const chats = (n, size, pre = 'c') => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `${pre}${i}`, title: `Chat ${i}`, messages: [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(size) }] }] })));

test('firstSignIn moves each part: the copy here goes first, so that the chats fit where a copy beside them would not', () => {
  const big = chats(3, 1000), preload = { 'sleutel.settings.v1': '{"name":"Ann"}', 'sleutel.chats.v1': big, 'sleutel.projects.v1': '[]' };
  // Room for the chats once, not twice.
  const out = run(`out.r = account.firstSignIn(${JSON.stringify(ME)}); out.after = dump();`, { preload, quota: big.length + 500 });
  assert.deepEqual(out.r, { ok: true, moved: ['settings.v1', 'chats.v1', 'projects.v1'], held: [] });
  assert.deepEqual(out.after, { 'sleutel.account': ME, [`sleutel.u.${ME}.chats.v1`]: big, [`sleutel.u.${ME}.projects.v1`]: '[]', [`sleutel.u.${ME}.settings.v1`]: '{"name":"Ann"}' });
});

test('firstSignIn: a part the storage refuses goes back, and so do the parts moved before it; the account is not written', () => {
  const preload = { 'sleutel.settings.v1': '{"name":"Ann"}', 'sleutel.chats.v1': chats(2, 50), 'sleutel.vault.v1': '{"iv":"x"}' };
  const out = run(`refuse = k => k === 'sleutel.u.${ME}.chats.v1'; out.r = account.firstSignIn(${JSON.stringify(ME)}); out.after = dump();`, { preload });
  assert.deepEqual(out.r, { ok: false, why: 'full' });
  assert.deepEqual(out.after, Object.fromEntries(Object.entries(preload).sort()), 'this browser holds what it held before');
  // The storage refuses the account's name itself: the same.
  const two = run(`refuse = k => k === 'sleutel.account'; out.r = account.firstSignIn(${JSON.stringify(ME)}); out.after = dump();`, { preload });
  assert.deepEqual([two.r, two.after], [{ ok: false, why: 'full' }, Object.fromEntries(Object.entries(preload).sort())]);
});

test('firstSignIn: a part the account already has here is left as it is, and so is the account\'s copy; the rest moves', () => {
  const preload = { 'sleutel.settings.v1': '{"name":"local"}', 'sleutel.chats.v1': chats(1, 10, 'l'), [`sleutel.u.${ME}.settings.v1`]: '{"name":"account"}' };
  const out = run(`out.r = account.firstSignIn(${JSON.stringify(ME)}); out.after = dump();`, { preload });
  assert.deepEqual(out.r, { ok: true, moved: ['chats.v1'], held: ['settings.v1'] });
  assert.deepEqual(out.after, { 'sleutel.account': ME, 'sleutel.settings.v1': '{"name":"local"}', [`sleutel.u.${ME}.chats.v1`]: chats(1, 10, 'l'), [`sleutel.u.${ME}.settings.v1`]: '{"name":"account"}' });
});

test('firstSignIn moves only what the settings the account goes on with can read: no readable chats into an encrypted copy, no vault under another lock', () => {
  const locked = salt => JSON.stringify({ name: 'x', lock: { salt, check: {} } }), plain = chats(1, 10, 'p'), vault = '{"iv":"v","data":"sealed"}';
  // This browser holds the account's encrypted copy already: readable chats kept without an account would be dropped there.
  const a = run(`out.r = account.firstSignIn(${JSON.stringify(ME)}); out.after = dump(); out.kept = account.keptAccounts(undefined, ${JSON.stringify(ME)});`,
    { preload: { 'sleutel.chats.v1': plain, [`sleutel.u.${ME}.settings.v1`]: locked('S1'), [`sleutel.u.${ME}.vault.v1`]: vault } });
  assert.deepEqual(a.r, { ok: true, moved: [], held: ['chats.v1'] });
  assert.equal(a.after['sleutel.chats.v1'], plain, 'the readable chats stay where they were');
  assert.deepEqual(a.kept, [{ acct: '', n: 1, chats: 1, projects: 0, readable: true }], 'and are offered');
  // Encrypted without an account, nothing of the account here: everything moves, the vault with its lock.
  const b = run(`out.r = account.firstSignIn(${JSON.stringify(ME)});`, { preload: { 'sleutel.settings.v1': locked('L1'), 'sleutel.vault.v1': vault } });
  assert.deepEqual(b.r, { ok: true, moved: ['settings.v1', 'vault.v1'], held: [] });
  // The account's settings here have no lock (or another one): a vault sealed under the lock kept here stays.
  for (const acct of ['{"name":"y"}', locked('S2')]) {
    const c = run(`out.r = account.firstSignIn(${JSON.stringify(ME)});`, { preload: { 'sleutel.settings.v1': locked('L1'), 'sleutel.vault.v1': vault, [`sleutel.u.${ME}.settings.v1`]: acct } });
    assert.deepEqual(c.r, { ok: true, moved: [], held: ['settings.v1', 'vault.v1'] }, acct);
  }
  // The settings were moved by an earlier sign-in (the page before stopped halfway): the vault follows them.
  const d = run(`out.r = account.firstSignIn(${JSON.stringify(ME)});`, { preload: { 'sleutel.vault.v1': vault, [`sleutel.u.${ME}.settings.v1`]: locked('L1') } });
  assert.deepEqual(d.r, { ok: true, moved: ['vault.v1'], held: [] });
});

test('reloadOnce: the page reloads by itself once; a second time within a minute it does not, and a start that needs no switch clears that', () => {
  const out = run(`
    out.first = account.reloadOnce({ now: 1000 }); out.second = account.reloadOnce({ now: 30000 }); out.later = account.reloadOnce({ now: 62000 });
    account.settled(); out.afterStart = account.reloadOnce({ now: 63000 }); out.reloads = reloads;`);
  assert.deepEqual(out, { first: true, second: false, later: true, afterStart: true, reloads: 3 });
});

test('switchAccount, first sign-in: one reload when every part moved; none when the storage refused, nor a second within a minute', () => {
  const preload = { 'sleutel.chats.v1': chats(1, 10) };
  const ok = run(`out.r = await account.switchAccount(${JSON.stringify(ME)}); out.reloads = reloads; out.acct = store.get('sleutel.account');`, { preload });
  assert.deepEqual(ok, { r: { reloading: true }, reloads: 1, acct: ME });
  const full = run(`refuse = k => k.startsWith('sleutel.u.'); out.r = await account.switchAccount(${JSON.stringify(ME)}); out.reloads = reloads; out.after = dump();`, { preload });
  assert.deepEqual(full, { r: { stopped: 'full' }, reloads: 0, after: preload });
  const again = run(`out.r = await account.switchAccount(${JSON.stringify(ME)}); out.reloads = reloads;`, { preload, session: { 'sleutel.reloads': JSON.stringify([Date.now() - 5000]) } });
  assert.deepEqual(again, { r: { stopped: 'reload' }, reloads: 0 });
});

test('switchAccount, another address: nothing unsent drops the previous copy; something unsent keeps its keys, with how many', () => {
  const preload = { 'sleutel.account': ME, [`sleutel.u.${ME}.chats.v1`]: chats(1, 10), [`sleutel.u.${ME}.sync.v1`]: '{"since":3}' };
  const drop = run(`out.r = await account.switchAccount(${JSON.stringify(OTHER)}, { keep: false }); out.after = dump();`, { preload });
  assert.deepEqual(drop, { r: { reloading: true }, after: { 'sleutel.account': OTHER } });
  const keep = run(`out.r = await account.switchAccount(${JSON.stringify(OTHER)}, { keep: true, n: 2 }); out.after = dump();`, { preload });
  assert.equal(keep.after['sleutel.account'], OTHER);
  assert.equal(keep.after[`sleutel.u.${ME}.chats.v1`], preload[`sleutel.u.${ME}.chats.v1`], 'its chats stay untouched');
  assert.equal(keep.after[`sleutel.u.${ME}.sync.v1`], '{"since":3}', 'and so do its notes');
  assert.equal(JSON.parse(keep.after[`sleutel.u.${ME}.kept.v1`]).n, 2);
  // Not known (encryption on): kept, without a number.
  const unknown = run(`await account.switchAccount(${JSON.stringify(OTHER)}, { keep: true, n: null }); out.kept = JSON.parse(store.get('sleutel.u.${ME}.kept.v1')).n;`, { preload });
  assert.equal(unknown.kept, null);
});

test('keptAccounts names what another address left, keptCopy reads it, forgetKept removes it and nothing of the account that is open', () => {
  const preload = { 'sleutel.account': OTHER, [`sleutel.u.${OTHER}.chats.v1`]: chats(1, 5, 'o'),
    [`sleutel.u.${ME}.chats.v1`]: chats(2, 5, 'm'), [`sleutel.u.${ME}.projects.v1`]: '[{"id":"p1","name":"Home"}]', [`sleutel.u.${ME}.kept.v1`]: '{"n":2,"at":1}',
    'sleutel.u.sealed@example.com.vault.v1': '{"iv":"x"}', 'sleutel.u.sealed@example.com.kept.v1': '{"n":null,"at":1}' };
  const out = run(`
    out.kept = account.keptAccounts().sort((a, b) => a.acct < b.acct ? -1 : 1);
    const copy = account.keptCopy(${JSON.stringify(ME)}); out.copy = [copy.chats.map(c => c.id), copy.projects.map(p => p.id)];
    out.sealed = account.keptCopy('sealed@example.com');
    await account.forgetKept(${JSON.stringify(ME)}); out.after = Object.keys(dump());`, { preload });
  assert.deepEqual(out.kept, [{ acct: ME, n: 2, readable: true }, { acct: 'sealed@example.com', n: null, readable: false }]);
  assert.deepEqual(out.copy, [['m0', 'm1'], ['p1']]);
  assert.equal(out.sealed, null, 'an encrypted copy cannot be read without its passphrase');
  assert.deepEqual(out.after, ['sleutel.account', `sleutel.u.${OTHER}.chats.v1`, 'sleutel.u.sealed@example.com.kept.v1', 'sleutel.u.sealed@example.com.vault.v1']);
});

test('keptAccounts names what this browser kept without an account and could not move, only where this account lacks it', () => {
  const preload = { 'sleutel.account': ME, [`sleutel.u.${ME}.chats.v1`]: chats(2, 5, 'a'), 'sleutel.settings.v1': '{"name":"local"}' };
  // Only local settings beside the account's: nothing to offer (a page without an account writes its settings at once).
  assert.deepEqual(run('out.kept = account.keptAccounts();', { preload }).kept, []);
  // Local chats the account has too (written once more just before the reload) are no data apart either; others are.
  const both = { ...preload, 'sleutel.chats.v1': JSON.stringify([...JSON.parse(chats(2, 5, 'a')), ...JSON.parse(chats(1, 5, 'z'))]) };
  const out = run(`out.kept = account.keptAccounts(); out.copy = account.keptCopy('').chats.map(c => c.id); await account.forgetKept(''); out.after = Object.keys(dump());`, { preload: both });
  assert.deepEqual(out.kept, [{ acct: '', n: 1, chats: 1, projects: 0, readable: true }]);
  assert.deepEqual(out.copy, ['z0']);
  assert.deepEqual(out.after, ['sleutel.account', `sleutel.u.${ME}.chats.v1`]);
});

// The drafts of the message box (ui/drafts.js) kept without an account go with the chats at the first sign-in, whether
// they are readable or sealed, and under whatever lock: drafts.js seals a readable one at the next unlock and replaces
// one it cannot open at its next write. None stays under the name without an account, to come back in the box after a
// sign-out. Seen failing before the cure: drafts.v1 was not among the parts that move, and Remove left it.
test('firstSignIn moves the drafts written without an account along, readable or sealed, and forgetKept removes them where they stay', () => {
  const locked = salt => JSON.stringify({ name: 'x', lock: { salt, check: {} } });
  const readable = JSON.stringify({ v: 1, lock: '', drafts: { new: { text: 'half a thought', files: [], at: 1 } } });
  const sealed = JSON.stringify({ v: 1, lock: 'L2', iv: 'aXY=', data: 'c2VhbGVk' });
  const a = run(`out.r = account.firstSignIn(${JSON.stringify(ME)}); out.after = dump();`, { preload: { 'sleutel.settings.v1': '{"name":"Ann"}', 'sleutel.drafts.v1': readable } });
  assert.deepEqual(a.r, { ok: true, moved: ['settings.v1', 'drafts.v1'], held: [] });
  assert.equal(a.after[`sleutel.u.${ME}.drafts.v1`], readable, 'the account holds the drafts');
  assert.equal(a.after['sleutel.drafts.v1'], undefined, 'none stay without an account');
  const b = run(`out.r = account.firstSignIn(${JSON.stringify(ME)}); out.after = dump();`, { preload: { 'sleutel.settings.v1': locked('L1'), 'sleutel.drafts.v1': sealed } });
  assert.deepEqual(b.r, { ok: true, moved: ['settings.v1', 'drafts.v1'], held: [] }, 'sealed under another lock, they move all the same');
  assert.equal(b.after[`sleutel.u.${ME}.drafts.v1`], sealed);
  // The account has drafts of its own here: those kept without an account are held, and Remove takes them along.
  const c = run(`out.r = account.firstSignIn(${JSON.stringify(ME)}); out.held = dump()['sleutel.drafts.v1']; await account.forgetKept(''); out.after = dump();`,
    { preload: { 'sleutel.account': ME, 'sleutel.drafts.v1': readable, [`sleutel.u.${ME}.drafts.v1`]: sealed } });
  assert.deepEqual(c.r, { ok: true, moved: [], held: ['drafts.v1'] });
  assert.equal(c.held, readable, 'held, they stay where they were');
  assert.deepEqual(c.after, { 'sleutel.account': ME, [`sleutel.u.${ME}.drafts.v1`]: sealed }, 'Remove takes them, and leaves the account\'s own');
});
