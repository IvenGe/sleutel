'use strict';
// Where saved passwords may go, checked without a browser.
//   node --test test/unit/vault-safety.test.js
// Saved passwords (core/passwords.js) exist only while encryption is on and are only ever kept and sent sealed. The
// first tests read the code, in the style of test/arch.test.js: only a few core modules name the store, and the chat and
// the sandbox never reach the page of the vault. The others run the app's own modules in a Node process with a pretend
// browser storage and a pretend Sleutel server, and look for made-up passwords wherever something readable is written.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url'), { execFileSync } = require('child_process');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const LIMIT = { timeout: 120000 };

/* ---- Reading the code ---- */

function modules(dir = APP, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) modules(p, out); else if (e.name.endsWith('.js')) out.push(path.relative(APP, p).split(path.sep).join('/'));
  }
  return out.sort();
}
const files = modules(), source = f => fs.readFileSync(path.join(APP, f), 'utf8');
const resolve = (file, to) => path.posix.normalize(path.posix.join(path.posix.dirname(file), to));
// What a module imports: static and dynamic imports, and the modules it re-exports from (as test/arch.test.js reads them).
function importsIn(text, file) {
  const out = [];
  for (const m of text.matchAll(/^import\s*(?:[^'"]*?\sfrom\s*)?['"]([^'"]+)['"]/gm)) out.push(resolve(file, m[1]));
  for (const m of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) if (m[1].startsWith('.')) out.push(resolve(file, m[1]));
  out.push(...reexportsIn(text, file));
  return out;
}
const reexportsIn = (text, file) => [...text.matchAll(/^export\s[^'"]*?\sfrom\s*['"]([^'"]+)['"]/gm)].map(m => resolve(file, m[1]));

// The code of a module as it runs, without what only people read: comments are gone, and every string, template text and
// regular expression is blanked. A string that is exactly 'passwords' becomes "P", any other "S"; a regular expression
// becomes /R/; the code inside ${ } of a template stays, between ( and ). Line breaks stay where they were. Throws when
// something is not closed, so that a module this cannot read fails the test instead of passing it.
const BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const WORD = /[\w$#]+/y;
function codeOf(src) {
  let out = '', i = 0, last = '';            // last: the token before, which tells a regular expression from a division
  const open = [];                           // for each ${ of a template that is open: how many { are open inside it
  const breaks = t => t.replace(/[^\n]/g, '');
  const text = (t, exact) => { out += (exact && t === 'passwords' ? '"P"' : '"S"') + breaks(t); last = 'value'; };
  function quoted(q) {
    let j = i + 1, t = '';
    for (;;) {
      const c = src[j];
      if (c === undefined || c === '\n') throw new Error(`a string is not closed (offset ${i})`);
      if (c === '\\') { t += src.slice(j, j + 2); j += 2; continue; }
      if (c === q) break;
      t += c; j++;
    }
    i = j + 1; text(t, true);
  }
  function templatePart(whole) {             // from just after ` (whole: the start of the template) or after the } of a ${
    let t = '';
    for (;;) {
      const c = src[i];
      if (c === undefined) throw new Error('a template is not closed');
      if (c === '\\') { t += src.slice(i, i + 2); i += 2; continue; }
      if (c === '`') { i++; text(t, whole); return; }
      if (c === '$' && src[i + 1] === '{') { i += 2; open.push(0); out += '"S"(' + breaks(t); last = '('; return; }
      t += c; i++;
    }
  }
  function regex() {
    let j = i + 1, inClass = false;
    for (;;) {
      const c = src[j];
      if (c === undefined || c === '\n') throw new Error(`a regular expression is not closed (offset ${i})`);
      if (c === '\\') { j += 2; continue; }
      if (c === '[') inClass = true; else if (c === ']') inClass = false; else if (c === '/' && !inClass) break;
      j++;
    }
    j++; while (/[a-z]/i.test(src[j] || '')) j++;
    i = j; out += '/R/'; last = 'value';
  }
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); if (e < 0) throw new Error('a comment is not closed'); out += ' ' + breaks(src.slice(i, e)); i = e + 2; continue; }
    if (c === '"' || c === "'") { quoted(c); continue; }
    if (c === '`') { i++; templatePart(true); continue; }
    if (c === '/') {
      if (last === '' || last === 'word' || !['value', ')', ']', '}'].includes(last)) { regex(); continue; }
      out += c; last = c; i++; continue;
    }
    // x++ and x-- end a value, so a / after them divides (done++ / total). A ++ before a value is followed by that value.
    if ((c === '+' || c === '-') && d === c) { out += c + d; i += 2; last = 'value'; continue; }
    WORD.lastIndex = i;
    const word = WORD.exec(src);
    if (word) { out += word[0]; i += word[0].length; last = BEFORE_REGEX.has(word[0]) ? 'word' : 'value'; continue; }
    if (c === '{' && open.length) open[open.length - 1]++;
    if (c === '}' && open.length) {
      if (open[open.length - 1] === 0) { open.pop(); out += ')'; i++; templatePart(false); continue; }
      open[open.length - 1]--;
    }
    out += c; i++;
    if (!/\s/.test(c)) last = c;
  }
  if (open.length) throw new Error('a template is not closed');
  return out;
}
// Do the brackets of the code come in pairs? Read right, every module's do.
function paired(code) {
  const stack = [], pair = { ')': '(', ']': '[', '}': '{' };
  for (const c of code) {
    if ('([{'.includes(c)) stack.push(c);
    else if (pair[c] && stack.pop() !== pair[c]) return false;
  }
  return stack.length === 0;
}
// The bracket that is open at a place in the code, innermost.
function openAt(code, at) {
  const stack = [];
  for (let i = 0; i < at; i++) { const c = code[i]; if ('([{'.includes(c)) stack.push(c); else if (')]}'.includes(c)) stack.pop(); }
  return stack[stack.length - 1] || '';
}
// Where code names the property passwords, as "line: what": S.passwords (also ?.), S['passwords'], 'passwords' in S,
// a key passwords: or 'passwords': of an object, and passwords in the braces of an object or a destructuring
// ({ passwords } or { a, passwords, ...rest }). A variable of that name, the word in a text or a comment, and other
// names that hold it (savedPasswords, S.passwordsShown) are not the property.
function namings(src) {
  const code = codeOf(src), found = [];
  const lineOf = at => code.slice(0, at).split('\n').length;
  const forms = [
    [/(?<!\.\.)\.\s*passwords(?![\w$])/g, () => true],
    [/\[\s*"P"\s*\]/g, () => true],
    [/"P"\s*in(?![\w$])/g, () => true],
    [/[{,]\s*(?:passwords|"P")\s*:/g, () => true],
    [/[{,]\s*passwords\s*(?=[,}])/g, at => openAt(code, at + 1) === '{'],
  ];
  for (const [re, holds] of forms) for (const m of code.matchAll(re)) if (holds(m.index)) found.push(`${lineOf(m.index)}: ${m[0].replace(/\s+/g, ' ').trim()}`);
  return found;
}

// The modules that may name the store, and the reason: secrets.js says which secrets there are, settings.js reads the
// settings, local.js writes this browser's copy (and drops them without a lock), sync.js and sync-rules.js merge them,
// wire.js seals them, passwords.js is the one way every other module reads and changes them.
const MAY_NAME = ['core/secrets.js', 'core/settings.js', 'core/local.js', 'core/sync.js', 'core/sync-rules.js', 'core/wire.js', 'core/passwords.js'];

test('only core/secrets.js, core/settings.js, core/local.js, core/sync.js, core/sync-rules.js, core/wire.js and core/passwords.js name the property passwords', () => {
  const naming = {};
  for (const f of files) {
    let code;
    try { code = codeOf(source(f)); } catch (e) { assert.fail(`${f} could not be read: ${e.message}`); }
    assert.ok(paired(code), `${f}: its brackets do not come in pairs as read here, so strings, comments or regular expressions were misread`);
    const found = namings(source(f));
    if (found.length) naming[f] = found;
  }
  const others = Object.keys(naming).filter(f => !MAY_NAME.includes(f));
  assert.deepEqual(others, [], 'modules that name the saved passwords themselves:\n' + others.map(f => `  ${f}  ${naming[f].join(' | ')}`).join('\n') +
    '\nRead and change them through core/passwords.js (listItems, putItem, dropItem, ...) instead.');
  // The store is found where it is made and used, so the search above searched.
  for (const f of ['core/secrets.js', 'core/sync-rules.js', 'core/sync.js', 'core/wire.js', 'core/passwords.js']) assert.ok(naming[f], `${f} names them, but was not found to`);
});

test('the search for the property passwords finds every form of it, and not the word in texts, comments or other names', () => {
  const names = [
    'S.passwords = x;', 'S?.passwords.items;', 'S\n  .passwords;', "S['passwords'];", 'S["passwords"];', 'S[`passwords`];', "if ('passwords' in s) f();",
    'f({ passwords: x });', "f({ 'passwords': x });", 'f({ a, passwords });', 'const g = ({ passwords, ...rest }) => rest;', 'const { passwords } = S;',
    'const t = `${S.passwords.items.length} saved`;', "const y = /a'b/.test(x) ? S.passwords : 0;", 'const n = a / b; S.passwords;',
    'const half = done-- / total; S.passwords;', 'let n = ++i; const r = /x/.test(t) && S.passwords;',
  ];
  const notNames = [
    '// S.passwords', '/* S.passwords\n and S["passwords"] */', "f('Saved passwords');", 'f("S.passwords");', 'f(`S.passwords and ${n} more`);',
    'const passwords = 1; f(passwords); g([passwords]); h(a, passwords); const y = x ? passwords : 0; const z = [...passwords];',
    'savedPasswords.length; S.passwordsShown; S.passwords2;', "openSettingsAt('passwords');", "const k = x ? 'passwords' : 'keys';",
    "const s = t.replace(/['\"]/g, '') + 'S.passwords';", 'const r = /S\\.passwords/;', 'const n = a / b / c;',
    'const half = done++ / total;', "const m = (k++) / 2 + 'S.passwords'.length;",
  ];
  for (const sample of names) assert.equal(namings(sample).length, 1, `not found in: ${sample}`);
  for (const sample of notNames) assert.deepEqual(namings(sample), [], `found in: ${sample}`);
  for (const broken of ["f('not closed);", 'f(`not closed);', '/* not closed', 'f(/not closed);']) assert.throws(() => codeOf(broken), Error, broken);
});

test('chat/* and sandbox/* never import features/vault*.js', () => {
  const vaultPage = f => /^features\/vault[^/]*\.js$/.test(f);
  // What a module imports, and what those modules pass on of other modules by re-exporting them.
  function reached(f) {
    const out = new Set(), next = importsIn(source(f), f);
    while (next.length) {
      const to = next.pop();
      if (out.has(to)) continue;
      out.add(to);
      if (files.includes(to)) next.push(...reexportsIn(source(to), to));
    }
    return out;
  }
  const users = files.filter(f => /^(chat|sandbox)\//.test(f));
  assert.ok(users.some(f => f.startsWith('chat/')) && users.some(f => f.startsWith('sandbox/')), 'the chat and the sandbox were found');
  assert.ok(reached('chat/send.js').size > 5, 'what chat/send.js imports was found');
  const bad = [];
  for (const f of users) for (const to of reached(f)) if (vaultPage(to)) bad.push(`${f} -> ${to}`);
  assert.deepEqual(bad, [], 'the chat and the sandbox use saved passwords through core/passwords.js only:\n  ' + bad.join('\n  '));
  // The reading of imports finds each kind of import of a module of the vault page.
  for (const line of ["import { a } from '../features/vault.js';", "const m = await import('../features/vault-formats.js');", "export { b } from '../features/vault-import.js';"]) {
    assert.ok(importsIn(line, 'chat/x.js').some(vaultPage), line);
  }
});

/* ---- Running the code ---- */

// Runs script in a Node process of its own, after the start below, and gives back what it put in `out`. preload: what
// the browser storage holds when the page loads. The start: the pretend browser storage (store), a pretend Sleutel
// server that keeps the settings and projects as the API does and every body it was sent (server), the modules, and
// lockOn() (encryption on, as ui/lock.js turns it on, with a key made from a made-up passphrase; the app stays unlocked),
// keyFor() (another passphrase's key and lock) and settled() (once the write of the vault, which waits a moment, is done).
function device(script, preload = {}) {
  const url = f => JSON.stringify(pathToFileURL(path.join(APP, f)).href);
  const start = `
    const store = new Map(Object.entries(${JSON.stringify(preload)}));
    globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); }, key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
    globalThis.location = { protocol: 'https:', href: '', reload() {} };
    globalThis.document = { visibilityState: 'visible', addEventListener() {} };
    globalThis.window = { addEventListener() {} };
    const server = { rev: 0, blobs: {}, bodies: [] };
    const reply = (status, x) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
    globalThis.fetch = async (to, o = {}) => {
      const m = /^\\/api(\\/[^?]*)(?:\\?(.*))?$/.exec(String(to)), method = o.method || 'GET';
      if (!m) return new Response('not here', { status: 404 });
      if (o.body !== undefined) server.bodies.push({ where: m[1], body: String(o.body) });
      const [, where, query] = m;
      if (where === '/me') return reply(200, { email: 'me@example.com' });
      // As the server of Release 1 answers a labelled pull: the settings or projects a tab wrote itself come to that tab as
      // same, without their data (no echo); another device's write (set straight into server.blobs) comes with its data.
      if (where === '/sync') {
        const q = new URLSearchParams(query), since = Number(q.get('since')) || 0, r = { now: server.rev, chats: [], deleted: [] };
        for (const n of ['settings', 'projects']) if (server.blobs[n] && server.blobs[n].rev > since) r[n] = server.blobs[n].by && server.blobs[n].by === q.get('tab') ? { rev: server.blobs[n].rev, same: 1 } : server.blobs[n];
        return reply(200, r);
      }
      if (method === 'PUT' && (where === '/settings' || where === '/projects')) { const b = JSON.parse(o.body); server.blobs[where.slice(1)] = { rev: ++server.rev, data: b.data, by: b.tab }; return reply(200, { rev: server.rev }); }
      if (method === 'POST' && where === '/batch') return reply(200, { revs: {}, now: server.rev });
      return reply(404, { error: 'not here' });
    };
    const { S } = await import(${url('core/settings.js')});
    const { app } = await import(${url('core/app.js')});
    const { on } = await import(${url('core/events.js')});
    const { LS_VAULT } = await import(${url('core/vault.js')});
    const { emptySecrets, withoutSecrets } = await import(${url('core/secrets.js')});
    const { syncedSettings } = await import(${url('core/sync-rules.js')});
    const { wireSettings } = await import(${url('core/wire.js')});
    const { saveSettings } = await import(${url('core/save.js')});
    const { SYNC } = await import(${url('core/sync.js')});
    const seal = await import(${url('core/seal.js')});
    const P = await import(${url('core/passwords.js')});
    const out = {};
    if (!Array.isArray(app.chats)) app.chats = [];         // as the app has them once it started (core/chats.js)
    if (!Array.isArray(app.projects)) app.projects = [];
    async function keyFor(passphrase) {
      const salt = seal.b64(crypto.getRandomValues(new Uint8Array(16))), key = await seal.deriveKey(passphrase, salt);
      return { key, lock: { salt, check: await seal.seal({ ok: true }, key) } };
    }
    async function lockOn() { const { key, lock } = await keyFor('a made-up passphrase'); app.vaultKey = key; S.lock = lock; saveSettings(); return key; }
    // The answers to the questions of a lock that changed elsewhere, as ui/lock.js gives them (SYNC-DESIGN 6.6): the
    // passphrase of the account's lock taken (what is here sealed under it), or encryption turned off here too.
    const lockTold = { asked: [], choice: [] }; on('passphrase-needed', a => lockTold.asked.push(a.action)); on('lock-choice', a => lockTold.choice.push(a.action));
    const takeLock = (key, lock) => { app.vaultKey = key; S.lock = lock; saveSettings(); SYNC.lockAnswered(); };
    async function offHereToo() {
      const V = await import(${url('core/vault.js')}), key = app.vaultKey;
      P.dropAllPasswords(); delete S.lock; saveSettings(); V.removeVault(); V.forgetKey(); SYNC.lockAnswered(key);
    }
    const settled = () => new Promise(done => setTimeout(done, 300));
  `;
  const end = `\nprocess.stdout.write(JSON.stringify(out) + '\\n', () => process.exit(0));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', start + script + end], { encoding: 'utf8', timeout: 100000 }));
}

// Every value of these items is made up and holds MARK, so that a copy of any of them is found wherever it lands.
const MARK = 'zq-fake';
const ITEMS = [
  { kind: 'login', name: 'zq-fake Example', url: 'https://zq-fake.example.com/login', user: 'zq-fake-user@example.com', pass: 'zq-fake-pass-1', note: 'zq-fake-note', totp: 'zq-fake-totp' },
  { kind: 'note', name: 'zq-fake wifi', note: 'zq-fake-wifi-code' },
  { kind: 'secret', name: 'ZQ_TOKEN', pass: 'zq-fake-token', env: '*' },
];

test('fake passwords never reach withoutSecrets(S) or a readable push', LIMIT, () => {
  const out = device(`
    await lockOn();
    P.putItems(${JSON.stringify(ITEMS)});
    out.held = JSON.stringify(S.passwords).split(${JSON.stringify(MARK)}).length - 1;
    out.without = JSON.stringify(withoutSecrets(S));
    // The settings as a push sends them: readable, with the secrets sealed in the vault next to them.
    const push = await wireSettings(), { vault, ...readable } = push;
    out.readable = JSON.stringify(readable); out.push = JSON.stringify(push);
    out.sealed = (await seal.unseal(vault, app.vaultKey)).passwords.items.map(x => x.pass || x.note);
    await settled();
    out.local = [...store.values()].join('\\n');
    out.localVault = (await seal.unseal(JSON.parse(store.get(LS_VAULT)), app.vaultKey)).passwords.items.length;
    // Encryption off while S still holds them (as an older version or a mistake could leave them): a push is readable
    // then, and carries none of them, nor does withoutSecrets.
    delete S.lock;
    out.offPush = JSON.stringify(await wireSettings());
    out.offSynced = JSON.stringify(syncedSettings(S));
    out.offWithout = JSON.stringify(withoutSecrets(S));
  `);
  assert.equal(out.held, 9, 'the made-up values are kept, in memory');
  for (const [where, text] of Object.entries({ 'withoutSecrets(S)': out.without, 'the readable part of a push': out.readable, 'a push, sealed vault and all': out.push,
    'the browser storage': out.local, 'a push without a lock': out.offPush, 'syncedSettings without a lock': out.offSynced, 'withoutSecrets without a lock': out.offWithout })) {
    assert.ok(!text.includes(MARK), `a made-up value is readable in ${where}`);
  }
  assert.deepEqual(out.sealed, ['zq-fake-pass-1', 'zq-fake-wifi-code', 'zq-fake-token'], 'the push carries them, sealed');
  assert.equal(out.localVault, 3, 'the vault of this browser keeps them, sealed');
  assert.match(out.readable, /"passwords":\{"items":\[\],"gone":\[\]\}/, 'the readable settings carry the store empty');
});

test('settings read from this browser never bring saved passwords in readable: without a lock they go, with one they are emptied', LIMIT, () => {
  const saved = { theme: 'light', keys: {}, passwords: { items: ITEMS.map((x, i) => ({ ...x, id: 'item-' + i, updatedAt: 1 })), gone: [] } };
  const off = device(`out.has = 'passwords' in S; out.theme = S.theme; saveSettings(); out.local = [...store.values()].join('\\n');`,
    { 'sleutel.settings.v1': JSON.stringify(saved) });
  assert.deepEqual([off.has, off.theme], [false, 'light'], 'the settings are read, without the saved passwords');
  assert.ok(!off.local.includes(MARK), 'and they are not written back');
  const locked = device(`out.passwords = S.passwords; out.locked = !!S.lock;`,
    { 'sleutel.settings.v1': JSON.stringify({ ...saved, lock: { salt: 'c2FsdA==', check: { iv: 'aXY=', data: 'ZGF0YQ==' } } }) });
  assert.deepEqual([locked.locked, locked.passwords], [true, { items: [], gone: [] }], 'with a lock they only come from the vault');
});

test('the sealed secrets are sealed again only when they change, and a notice tells once of over 2,000 saved passwords', LIMIT, () => {
  const out = device(`
    await lockOn();
    // Counts the sealings of the secrets alone, as they go over the line (this browser's vault holds the chats first).
    let sealings = 0;
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    crypto.subtle.encrypt = (how, key, data) => { if (new TextDecoder().decode(data).startsWith('{"keys"')) sealings++; return encrypt(how, key, data); };
    const notices = []; on('notice', t => notices.push(t));
    const many = n => Array.from({ length: n }, (_, i) => ({ kind: 'login', name: 'Site ' + i, url: 'https://site' + i + '.example.com', user: 'user' + i + '@example.com', pass: 'made-up-pass-' + i, note: 'A made-up note that makes the item longer, number ' + i }));
    P.putItems(many(2000)); await settled();
    const w1 = await wireSettings(); out.at2000 = [sealings, notices.length];
    P.putItem({ kind: 'note', name: 'one more', note: 'made-up' }); await settled();
    const w2 = await wireSettings(), w3 = await wireSettings();
    S.spend = { total: 1 };                        // not a secret: the sealed copy stays
    const w4 = await wireSettings();
    out.after = [sealings, notices];
    out.size = JSON.stringify(w2.vault).length;
    out.same = [JSON.stringify(w2.vault) === JSON.stringify(w3.vault), JSON.stringify(w3.vault) === JSON.stringify(w4.vault), JSON.stringify(w1.vault) === JSON.stringify(w2.vault)];
    out.spendSent = w4.spend;
    const first = P.listItems()[0];
    P.putItem({ ...first, pass: 'made-up-changed' }); await settled();
    const w5 = await wireSettings();
    out.changed = [sealings, (await seal.unseal(w5.vault, app.vaultKey)).passwords.items[0].pass];
    // Another key (the passphrase changed): sealed again, with that key.
    const other = await keyFor('another made-up passphrase'); app.vaultKey = other.key;
    const w6 = await wireSettings();
    out.otherKey = [sealings, (await seal.unseal(w6.vault, other.key)).passwords.items.length, notices.length];
  `);
  assert.deepEqual(out.at2000, [1, 0], '2,000 saved passwords: sealed once, no notice');
  assert.equal(out.after[0], 2, 'sealed again once after a change, not for a push that changes nothing in them');
  assert.deepEqual(out.after[1], ['You keep over 2,000 passwords. Syncing them takes longer; consider deleting old ones.']);
  assert.ok(out.size > 300000, `the sealed copy is large (${out.size} characters), larger than a browser can turn into text in one go`);
  assert.deepEqual(out.same, [true, true, false], 'the same sealed copy until the secrets change');
  assert.deepEqual(out.spendSent, { total: 1 }, 'the rest of the settings is sent as it is now');
  assert.deepEqual(out.changed, [3, 'made-up-changed'], 'a changed password is sealed anew, as it is now');
  assert.deepEqual(out.otherKey, [4, 2001, 1], 'another key seals anew; the notice is not told again');
});

test('a changed address is sealed into the vault of this browser at once, and no write of the vault puts back one that a lock took away or sealed anew', LIMIT, () => {
  const out = device(`
    const { forgetKey, removeVault } = await import(${JSON.stringify(pathToFileURL(path.join(APP, 'core/vault.js')).href)});
    // The address of the local model in the vault of this browser, opened with key; false when it cannot be opened with it.
    const inVault = async key => { try { return (await seal.unseal(JSON.parse(store.get(LS_VAULT)), key)).localUrl; } catch { return false; } };
    const soon = () => new Promise(done => setTimeout(done, 50));          // less than the moment other changes wait
    const key = await lockOn(); await settled();
    // The address changes: the vault has it at once, as unlocking takes it from there.
    S.localUrl = 'https://changed.example.test/v1'; saveSettings(); await soon();
    out.atOnce = await inVault(key);
    // Another address, and while it is being sealed the key goes, and the vault with it (as a passphrase set on another
    // device takes them, core/sync.js relock): the vault does not come back.
    S.localUrl = 'https://forgotten.example.test/v1'; saveSettings(); await Promise.resolve();
    forgetKey(); removeVault(); await settled();
    out.gone = !store.has(LS_VAULT);
    // Unlocked again; another address, and while it is being sealed a passphrase is set here, which seals the vault anew
    // (ui/lock.js enableLock): the vault still opens with the new key.
    app.vaultKey = key; saveSettings(); await settled();
    const other = await keyFor('another made-up passphrase'), anew = JSON.stringify(await seal.seal({ localUrl: 'sealed anew' }, other.key));
    S.localUrl = 'https://replaced.example.test/v1'; saveSettings(); await Promise.resolve();
    app.vaultKey = other.key; S.lock = other.lock; store.set(LS_VAULT, anew); await settled();
    out.opensWithNewKey = (await inVault(other.key)) !== false;
  `);
  assert.deepEqual(out, { atOnce: 'https://changed.example.test/v1', gone: true, opensWithNewKey: true });
});

test('sync with a pretend server: saved passwords are merged on mix, take and keep, sent back when the server lacks some, left alone on relock, and dropped when encryption goes off', LIMIT, () => {
  const out = device(`
    const T0 = ${Date.UTC(2026, 11, 8, 12)}, DAY = 86400000;
    let clock = T0; Date.now = () => clock;
    const steps = {}, replaced = []; on('settings-replaced', () => replaced.push(1));
    const key = await lockOn();
    const mine = P.putItems([{ kind: 'login', name: 'A1', pass: 'zq-fake-a1' }, { kind: 'note', name: 'A2', note: 'zq-fake-a2' }]);
    const [A1, A2] = mine.map(x => x.id);
    // What another device sends: the readable settings, and its saved passwords sealed in the vault next to them (with
    // the address of the local model, as this version seals it: a vault without one is sealed again, see core/sync.js).
    const vaultOf = (passwords, k = key) => seal.seal({ keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] }, passwords, localUrl: '' }, k);
    const readable = () => { const { vault, ...rest } = server.blobs.settings ? server.blobs.settings.data : withoutSecrets(syncedSettings(S)); return rest; };
    const otherSends = async (passwords, more = {}, k = key) => {
      server.blobs.settings = { rev: ++server.rev, data: { ...readable(), ...more, vault: await vaultOf(passwords, k) } };
    };
    const onServer = async (k = key) => (await seal.unseal(server.blobs.settings.data.vault, k)).passwords;
    const ids = p => p.items.map(x => x.name);
    const gone = p => p.gone.map(g => g.id);
    const puts = () => server.bodies.filter(b => b.where === '/settings').length;
    // Another device has B1; its settings are on the server.
    const B1 = { id: 'b1', kind: 'login', name: 'B1', pass: 'zq-fake-b1', updatedAt: T0 - DAY };
    await otherSends({ items: [B1], gone: [] }, { theme: 'light' });

    // 1. First sync of this device ('mix'): the items of both, this device's first; the server lacks A1 and A2, so they go up.
    await SYNC.init(); await SYNC.push();
    steps.mix = { here: ids(S.passwords), server: ids(await onServer()), theme: S.theme, replaced: replaced.length };

    // 2. 'take': the other device added B2 and deleted A2; a deletion it made long ago is still in its vault.
    clock += 60000;
    const B2 = { id: 'b2', kind: 'login', name: 'B2', pass: 'zq-fake-b2', updatedAt: clock };
    await otherSends({ items: [{ ...mine[0] }, B1, B2], gone: [{ id: A2, at: clock }, { id: 'old', at: clock - 91 * DAY }] });
    let before = puts(); await SYNC.pull(); await SYNC.push();
    steps.take = { here: ids(S.passwords), gone: gone(S.passwords).map(id => id === A2 ? 'A2' : id), sent: puts() - before, replaced: replaced.length };

    // 3. 'take' after a stale push: a device that had not pulled sent its older vault, without B2 and without the deletion
    // of A2. This device has both and sends them back.
    await otherSends({ items: [{ ...mine[0] }, { ...mine[1] }, B1], gone: [] });
    before = puts(); await SYNC.pull(); await SYNC.push();
    const back = await onServer();
    steps.stale = { here: ids(S.passwords), server: ids(back), serverGone: gone(back).map(id => id === A2 ? 'A2' : id), sent: puts() - before };

    // 4. 'keep': a reply changed what was spent here, while the other device added B3 and changed B1. The push that
    // follows carries both, and this device has them too.
    clock += 60000;
    S.spend = { total: 0.25 }; saveSettings();
    await otherSends({ items: [{ ...mine[0] }, { ...B1, pass: 'zq-fake-b1-new', updatedAt: clock }, B2, { id: 'b3', kind: 'note', name: 'B3', note: 'zq-fake-b3', updatedAt: clock }], gone: [{ id: A2, at: clock - 60000 }] });
    let told = replaced.length;
    await SYNC.pull(); await SYNC.push();
    const kept = await onServer();
    steps.keep = { here: ids(S.passwords), b1: S.passwords.items.find(x => x.id === 'b1').pass, server: ids(kept), spend: server.blobs.settings.data.spend, told: replaced.length - told };
    await settled();
    steps.keep.local = ids((await seal.unseal(JSON.parse(store.get(LS_VAULT)), key)).passwords);

    // 5. 'keep' with nothing new on the server: nothing is told.
    S.spend = { total: 0.5 }; saveSettings();
    told = replaced.length; await SYNC.pull(); await SYNC.push();
    steps.keepSame = { told: replaced.length - told, here: ids(S.passwords) };

    // 6. The passphrase was changed on the other device, which added B4 (SYNC-DESIGN 6.6, p1Lock: ask-changed). This
    // device cannot open that vault: it asks for the new passphrase, merges nothing, keeps what it has as it is (sealed in
    // its vault, readable nowhere) and sends nothing until it is answered.
    const other = await keyFor('another made-up passphrase');
    await otherSends({ items: [B1, { id: 'b4', kind: 'login', name: 'B4', pass: 'zq-fake-b4', updatedAt: clock }], gone: [] }, { lock: other.lock }, other.key);
    before = puts(); await SYNC.pull(); await SYNC.push(); await settled();
    steps.relock = { here: ids(S.passwords), paused: SYNC.paused(), asked: lockTold.asked, lock: S.lock.salt !== other.lock.salt, sent: puts() - before, vault: store.has(LS_VAULT),
      local: [...store.values()].join('\\n').includes(${JSON.stringify(MARK)}) };
    // The new passphrase given (as ui/lock.js takes it): the next pull merges what this device kept with the server's
    // vault and sends the result, sealed with the new key.
    takeLock(other.key, other.lock);
    await SYNC.pull(); await SYNC.push();
    steps.unlocked = { here: ids(S.passwords), server: ids(await onServer(other.key)) };

    // 7. Encryption turned off on the other device: its settings come without a lock (and, as no device should send
    // them, with saved passwords in the open). This device does not follow by itself (p1Lock: follow, asked as a choice
    // until a proof says it may): it keeps its lock and takes nothing. Turned off here too, as the person chooses, it drops
    // its saved passwords and takes none.
    server.blobs.settings = { rev: ++server.rev, data: { ...(({ lock, vault, ...rest }) => rest)(readable()), passwords: { items: [{ id: 'x', name: 'X', pass: 'zq-alien-pass' }], gone: [] } } };
    await SYNC.pull(); await SYNC.push(); await settled();
    steps.follow = { choice: lockTold.choice, lock: !!S.lock, key: !!app.vaultKey, here: ids(S.passwords) };
    await offHereToo();
    await SYNC.pull(); await SYNC.push(); await settled();
    steps.off = { has: 'passwords' in S, lock: !!S.lock, key: !!app.vaultKey, vault: store.has(LS_VAULT), push: JSON.stringify(await wireSettings()) };
    out.steps = steps;
    out.local = [...store.values()].join('\\n');
    out.bodies = server.bodies.map(b => b.body);
    out.readableBodies = out.bodies.map(b => { const x = JSON.parse(b); if (x.data && x.data.vault) delete x.data.vault; return JSON.stringify(x); });
  `, { 'sleutel.account': 'me@example.com' });
  const s = out.steps;
  assert.deepEqual(s.mix, { here: ['A1', 'A2', 'B1'], server: ['A1', 'A2', 'B1'], theme: 'light', replaced: 1 }, 'mix');
  assert.deepEqual(s.take, { here: ['A1', 'B1', 'B2'], gone: ['A2'], sent: 0, replaced: 2 }, 'take: B2 added, A2 deleted (its deletion kept, the one of long ago forgotten), nothing to send back');
  assert.deepEqual(s.stale.here, ['A1', 'B1', 'B2'], 'stale push: nothing lost or brought back here');
  assert.deepEqual([s.stale.server, s.stale.serverGone, s.stale.sent], [['A1', 'B1', 'B2'], ['A2'], 1], 'stale push: B2 and the deletion of A2 went back up');
  assert.deepEqual(s.keep.here, ['A1', 'B1', 'B2', 'B3'], 'keep: the other device\'s new item is merged in');
  assert.deepEqual([s.keep.b1, s.keep.spend, s.keep.told], ['zq-fake-b1-new', { total: 0.25 }, 1], 'keep: its change too, and this device\'s settings go up');
  assert.deepEqual([s.keep.server, s.keep.local], [['A1', 'B1', 'B2', 'B3'], ['A1', 'B1', 'B2', 'B3']], 'keep: on the server and in this browser\'s vault');
  assert.deepEqual(s.keepSame, { told: 0, here: ['A1', 'B1', 'B2', 'B3'] }, 'keep: nothing gained, nothing told');
  assert.deepEqual(s.relock, { here: ['A1', 'B1', 'B2', 'B3'], paused: false, asked: ['ask-changed'], lock: true, sent: 0, vault: true, local: false },
    'another passphrase: asked, nothing merged or sent, everything kept as it was, sealed');
  assert.deepEqual([s.unlocked.here, s.unlocked.server], [['A1', 'B1', 'B2', 'B3', 'B4'], ['A1', 'B1', 'B2', 'B3', 'B4']], 'unlocked: the items of both');
  assert.deepEqual(s.follow, { choice: ['follow'], lock: true, key: true, here: ['A1', 'B1', 'B2', 'B3', 'B4'] }, 'encryption off elsewhere: asked, nothing followed by itself');
  assert.deepEqual([s.off.has, s.off.lock, s.off.key, s.off.vault], [false, false, false, false], 'encryption off here too: no saved passwords, lock, key or vault');
  for (const [where, text] of [['the browser storage', out.local], ['a push', s.off.push], ...out.readableBodies.map((b, i) => [`the readable part of request ${i + 1}`, b])]) {
    assert.ok(!text.includes(MARK) && !text.includes('zq-alien'), `a made-up password is readable in ${where}`);
  }
  assert.ok(out.bodies.every(b => !b.includes(MARK)), 'no request this device sent holds one, sealed vault and all');
  assert.ok(out.bodies.length >= 6, 'the device sent its settings several times');
});

// What another device sends with encryption on: its saved passwords, sealed with key k in the vault next to the settings
// (with the address of the local model, as this version seals it).
const VAULT_OF = `const vaultOf = (passwords, k) => seal.seal({ keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] }, passwords, localUrl: '' }, k);
  const later = () => new Promise(done => setTimeout(done, 2500));      // the push that saveSettings schedules has gone
  const puts = () => server.bodies.filter(b => b.where === '/settings').map(b => JSON.parse(b.body).data);`;

test('a push that does not follow a pull merges what the server has first: what another device added or deleted is never dropped or brought back', LIMIT, () => {
  const out = device(`${VAULT_OF}
    const T0 = ${Date.UTC(2026, 11, 9, 12)}; let clock = T0; Date.now = () => clock;
    const key = await lockOn();
    const [A1, A2] = P.putItems([{ kind: 'login', name: 'A1', pass: 'zq-fake-a1' }, { kind: 'note', name: 'A2', note: 'zq-fake-a2' }]);
    await SYNC.init(); await SYNC.push();
    const opened = async data => (await seal.unseal(data.vault, key)).passwords;
    const shown = p => ({ items: p.items.map(x => x.name), gone: p.gone.map(g => g.id === A2.id ? 'A2' : g.id) });
    // Another device adds B1 and deletes A2, and sends its settings. This device has not pulled since.
    clock += 60000;
    const { vault, ...readable } = server.blobs.settings.data;
    const B1 = { id: 'b1', kind: 'login', name: 'B1', pass: 'zq-fake-b1', updatedAt: clock };
    server.blobs.settings = { rev: ++server.rev, data: { ...readable, vault: await vaultOf({ items: [A1, B1], gone: [{ id: A2.id, at: clock }] }, key) } };
    // A reply here: what it cost changes the settings, and the push that saveSettings schedules goes by itself.
    const before = puts().length, told = []; on('settings-replaced', () => told.push(1));
    S.spend = { total: 0.25 }; saveSettings();
    await later();
    out.sent = [];
    for (const d of puts().slice(before)) out.sent.push({ ...shown(await opened(d)), spend: d.spend });
    out.server = shown(await opened(server.blobs.settings.data));
    out.here = shown(S.passwords); out.told = told.length;
    await settled();
    out.local = shown((await seal.unseal(JSON.parse(store.get(LS_VAULT)), key)).passwords);
  `, { 'sleutel.account': 'me@example.com' });
  const both = { items: ['A1', 'B1'], gone: ['A2'] };
  assert.deepEqual(out.sent, [{ ...both, spend: { total: 0.25 } }], 'one push, with the item added elsewhere, the deletion made elsewhere, and what was spent here');
  assert.deepEqual([out.server, out.here, out.local], [both, both, both], 'the same on the server, here and in this browser\'s vault');
  assert.equal(out.told, 1, 'this device gained something: the open page is told');
});

// The start of the runs below: this device has synced with encryption on and one saved password (A1), and another
// device has added B1 since. meanwhile(f): f runs right after the next opening of something sealed, before sync goes on.
const SYNCED = `${VAULT_OF}
    const key = await lockOn();
    const [A1] = P.putItems([{ kind: 'login', name: 'A1', pass: 'zq-fake-a1' }]);
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();     // synced: the pull below is not this device's first
    const { vault, ...readable } = server.blobs.settings.data;
    const B1 = { id: 'b1', kind: 'login', name: 'B1', pass: 'zq-fake-b1', updatedAt: Date.now() };
    server.blobs.settings = { rev: ++server.rev, data: { ...readable, vault: await vaultOf({ items: [A1, B1], gone: [] }, key) } };
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    let then = null;
    crypto.subtle.decrypt = async (...a) => { const r = await decrypt(...a); if (then) { const f = then; then = null; f(); } return r; };
    const meanwhile = f => { then = f; };
    const turnOff = () => { P.dropAllPasswords(); delete S.lock; app.vaultKey = null; };   // as vault-lock's turnLockOff does it
    const lockApp = () => { app.vaultKey = null; Object.assign(S, emptySecrets(S)); };       // as ui/lock.js lockNow does it`;

test('the server\'s vault being opened while encryption is turned off or the app locked here: no saved password comes back, whether the settings here changed (keep) or not (take)', LIMIT, () => {
  const run = (changedHere, f) => device(`${SYNCED}
    ${changedHere ? 'S.spend = { total: 1 };' : ''}
    meanwhile(${f});
    await SYNC.pull();
    out.r = { has: 'passwords' in S, items: S.passwords ? S.passwords.items.length : 0, listed: P.listItems().length, keys: Object.keys(S.keys).length };
  `, { 'sleutel.account': 'me@example.com' }).r;
  const none = { has: false, items: 0, listed: 0, keys: 0 }, empty = { has: true, items: 0, listed: 0, keys: 0 };
  assert.deepEqual(run(true, 'turnOff'), none, 'changed here, turned off meanwhile: none in memory, none served');
  assert.deepEqual(run(true, 'lockApp'), empty, 'changed here, locked meanwhile: none in memory until it is unlocked');
  assert.deepEqual(run(false, 'turnOff'), none, 'taken from the server, turned off meanwhile: none in memory, none served');
  assert.deepEqual(run(false, 'lockApp'), empty, 'taken from the server, locked meanwhile: none in memory until it is unlocked');
});

test('a passphrase changed here while the server\'s vault is being opened stays: the lock of the server does not undo it, and the new one goes up', LIMIT, () => {
  const out = device(`${SYNCED}
    const other = await keyFor('another made-up passphrase');
    meanwhile(() => { app.vaultKey = other.key; S.lock = other.lock; saveSettings(); });   // as ui/lock.js enableLock sets them
    await SYNC.pull(); await SYNC.push();
    const which = l => !l ? 'none' : l.salt === other.lock.salt ? 'the new one' : 'the old one';
    out.r = { here: which(S.lock), server: which(server.blobs.settings.data.lock), key: app.vaultKey === other.key };
  `, { 'sleutel.account': 'me@example.com' });
  assert.deepEqual(out.r, { here: 'the new one', server: 'the new one', key: true });
});

test('the app locked while the answer of a pull or of a push is on its way: none of it is counted as taken or sent over, and once unlocked another device\'s key and project arrive', LIMIT, () => {
  const run = via => device(`${VAULT_OF}
    const { secretsFrom } = await import(${JSON.stringify(pathToFileURL(path.join(APP, 'core/secrets.js')).href)});
    const key = await lockOn();
    S.keys.openai = 'sk-test-here'; app.projects = [{ id: 'p1', name: 'Mine' }]; saveSettings();
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();
    // Another device changes the key and adds a project.
    const { vault, ...readable } = server.blobs.settings.data;
    const theirs = { keys: { openai: 'sk-test-there' }, localKey: '', connectors: [], memory: { on: true, items: [] } };
    server.blobs.settings = { rev: ++server.rev, data: { ...readable, vault: await seal.seal(theirs, key) } };
    server.blobs.projects = { rev: ++server.rev, data: { enc: await seal.seal([{ id: 'p1', name: 'Mine' }, { id: 'p2', name: 'Theirs' }], key) } };
    // The answer of the next GET /api/sync comes after the app was locked, as ui/lock.js lockNow locks it.
    const notes = () => JSON.parse(store.get([...store.keys()].find(k => /\\.sync\\.v1$/.test(k))));
    const since = notes().since, sent = server.bodies.length, answer = globalThis.fetch;
    globalThis.fetch = async (to, o) => {
      const r = await answer(to, o);
      if (!String(to).startsWith('/api/sync')) return r;
      globalThis.fetch = answer;
      app.vaultKey = null; app.chats = []; app.projects = []; Object.assign(S, emptySecrets(S));
      return r;
    };
    if (${JSON.stringify(via)} === 'pull') await SYNC.pull(); else { S.theme = 'light'; saveSettings(); await later(); }
    out.locked = { since: notes().since === since, sent: server.bodies.length - sent, state: SYNC.state() };
    // Unlocked as ui/lock.js does it, from this browser's vault; the pull that unlocking starts, and the push after it.
    const data = await seal.unseal(JSON.parse(store.get(LS_VAULT)), key);
    app.vaultKey = key; app.chats = data.chats; app.projects = data.projects; Object.assign(S, secretsFrom(data));
    await SYNC.pull(); await later();
    const onServer = (await seal.unseal(server.blobs.settings.data.vault, key)).keys.openai;
    out.unlocked = { key: S.keys.openai, projects: app.projects.map(p => p.name), server: onServer };
  `, { 'sleutel.account': 'me@example.com' });
  const pull = run('pull');
  assert.deepEqual(pull.locked, { since: true, sent: 0, state: 'locked' }, 'pull: locked on the way, nothing of the answer counted as taken');
  assert.deepEqual(pull.unlocked, { key: 'sk-test-there', projects: ['Mine', 'Theirs'], server: 'sk-test-there' },
    'pull: once unlocked, the other device\'s key and project are here, and its key stays on the server');
  // A push takes the news in first: locked on the way, it sends nothing (and does not fail for want of the key).
  const push = run('push');
  assert.deepEqual(push.locked, { since: true, sent: 0, state: 'locked' }, 'push: locked on the way, nothing taken and nothing sent');
  assert.deepEqual(push.unlocked.projects, ['Mine', 'Theirs'], 'push: once unlocked, the other device\'s project is here');
});

// Hand-off (b) of fix-2a-lock-secrets, step L3b: whoever can write the readable settings without the passphrase could have
// put those addresses there, next to a vault an older version sealed (or put back). Before, this device took them and sent
// its keys there at once. Now it still takes them (it sends no empty ones, nothing of the account is lost), but sends them
// no key and nothing else until the person confirms them; only then are they sealed into the vault, with the signature of
// the readable addresses (addrSig), so that every device knows them vouched for.
test('a device that joins an account whose vault an older version sealed, without the addresses, keeps those of the account, sends no empty ones, and no key goes to them until the person confirms them; then the vault gets them', LIMIT, () => {
  const out = device(`
    const { ready, keyOf } = await import(${JSON.stringify(pathToFileURL(path.join(APP, 'core', 'settings.js')).href)});
    const R = await import(${JSON.stringify(pathToFileURL(path.join(APP, 'core', 'sync-rules.js')).href)});
    const unconfirmed = []; on('addresses-unconfirmed', a => unconfirmed.push(a));
    const { key, lock } = await keyFor('a made-up passphrase'), at = l => [l.localUrl, (l.services || []).map(s => s.base)];
    const empty = { keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] } };
    const services = [{ id: 'own-a1', name: 'Example AI', base: 'https://ai.example.test/v1' }];
    server.blobs.settings = { rev: ++server.rev, data: { ...empty, theme: 'light', localUrl: 'http://127.0.0.1:11434/v1', services, lock,
      vault: await seal.seal({ ...empty, keys: { 'own-a1': 'sk-test-own' } }, key) } };
    await SYNC.init();                                                  // the passphrase of the account's lock is asked, nothing taken
    out.locked = { asked: lockTold.asked, here: at(S) };
    takeLock(key, lock); await SYNC.pull(); await SYNC.push();          // the passphrase given (ui/lock.js), and in step
    let d = server.blobs.settings.data, v = await seal.unseal(d.vault, key);
    out.unlocked = { here: at(S), key: S.keys['own-a1'], sent: [keyOf('own-a1'), ready('local')], told: unconfirmed.length,
      readable: at(d), vault: at(v), sig: 'addrSig' in v };
    SYNC.confirmAddresses(); await SYNC.push();                          // the person confirms them (ui/lock.js)
    d = server.blobs.settings.data; v = await seal.unseal(d.vault, key);
    out.confirmed = { sent: [keyOf('own-a1'), ready('local')], vault: at(v), sig: v.addrSig === R.addressSig(d), mark: '_unconfirmed' in S };
  `, { 'sleutel.account': 'me@example.com' });
  const account = ['http://127.0.0.1:11434/v1', ['https://ai.example.test/v1']];
  assert.deepEqual(out.locked, { asked: ['ask-on'], here: ['', []] }, 'asked: nothing of the account is taken before its passphrase is given');
  assert.deepEqual(out.unlocked, { here: account, key: 'sk-test-own', sent: ['', false], told: 1, readable: account, vault: [null, []], sig: false },
    'unlocked: here and on the server as they were, but no key goes to them, and the vault does not vouch for them');
  assert.deepEqual(out.confirmed, { sent: ['sk-test-own', true], vault: account, sig: true, mark: false }, 'confirmed: the keys go there, and the vault holds them');
});

// SYNC-DESIGN 6.6 (p1Lock, step L3a): a device that missed encryption being turned on asks for the passphrase and keeps
// everything it has, takes nothing and sends nothing until it is given; one that missed it being turned off asks too
// (it never follows a lock that went from the readable settings by itself), and follows once the person chooses so.
test('the account\'s lock wins over settings changed here: a device that missed encryption being turned on, changed or off asks and sends nothing over it, and a lock changed here still goes up', LIMIT, () => {
  const out = device(`${VAULT_OF}
    const steps = {}, asked = lockTold.asked;
    const lockOnServer = () => { const l = server.blobs.settings.data.lock; return l ? l.salt : 'none'; };
    const holds = async k => (await seal.unseal(server.blobs.settings.data.vault, k)).passwords.items.map(x => x.name);
    await SYNC.init(); await SYNC.push();                       // this device syncs, without encryption

    // 1. Another device turns encryption on and saves two passwords. This device changes a setting before it pulls:
    // its push looks at the lock first, and asks for the passphrase instead of sending its settings over the lock. It
    // keeps its own setting until then.
    const other = await keyFor('another made-up passphrase');
    const { vault: none, ...readable } = server.blobs.settings.data;
    server.blobs.settings = { rev: ++server.rev, data: { ...withoutSecrets(readable), lock: other.lock,
      vault: await vaultOf({ items: [{ id: 'o1', kind: 'login', name: 'O1', pass: 'zq-fake-o1', updatedAt: 1 },
        { id: 'o2', kind: 'note', name: 'O2', note: 'zq-fake-o2', updatedAt: 1 }], gone: [] }, other.key) } };
    let before = puts().length;
    S.theme = 'light'; saveSettings(); await later();
    steps.turnedOn = { sent: puts().length - before, paused: SYNC.paused(), asked: [...asked], here: !!S.lock, theme: S.theme,
      server: lockOnServer() === other.lock.salt, items: await holds(other.key) };

    // 2. That passphrase given (as ui/lock.js takes it), it syncs again: the change made here gives way to the account's.
    takeLock(other.key, other.lock); await SYNC.pull(); await SYNC.push();
    steps.unlocked = { here: P.listItems().map(x => x.name), paused: SYNC.paused(), theme: S.theme, server: server.blobs.settings.data.theme };

    // 3. The passphrase is changed here (as ui/lock.js does), and a pull comes before the push: the new lock goes up.
    const mine = await keyFor('a third made-up passphrase');
    app.vaultKey = mine.key; S.lock = mine.lock; saveSettings();
    await SYNC.pull(); await later();
    steps.changedHere = { server: lockOnServer() === mine.lock.salt, items: await holds(mine.key), paused: SYNC.paused() };

    // 4. Another device turns encryption off, while what this device spent waits to go up: this device asks (it does
    // not follow by itself) and sends nothing; turned off here too, as the person chooses, it stays off, and the saved
    // passwords go here too.
    const { lock: l4, vault: v4, ...rest } = server.blobs.settings.data;
    server.blobs.settings = { rev: ++server.rev, data: { ...rest, theme: 'dark' } };
    before = puts().length;
    S.spend = { total: 1 }; saveSettings(); await later();
    steps.askedOff = { choice: lockTold.choice, sent: puts().length - before, here: !!S.lock, server: lockOnServer() };
    await offHereToo(); await later();
    steps.turnedOff = { server: lockOnServer(), sent: puts().slice(before).map(d => [!!d.lock, 'passwords' in d]), here: !!S.lock, has: 'passwords' in S,
      key: !!app.vaultKey, vault: store.has(LS_VAULT) };

    // 5. Encryption is turned on here, and a pull comes before the push: it goes up.
    const again = await keyFor('a fourth made-up passphrase');
    app.vaultKey = again.key; S.lock = again.lock; saveSettings();
    await SYNC.pull(); await later();
    steps.onHere = lockOnServer() === again.lock.salt;

    // 6. And turned off here, with a pull before the push: it goes up as well.
    delete S.lock; app.vaultKey = null; saveSettings();
    await SYNC.pull(); await later();
    steps.offHere = lockOnServer();
    out.steps = steps;
  `, { 'sleutel.account': 'me@example.com' });
  const s = out.steps;
  assert.deepEqual(s.turnedOn, { sent: 0, paused: false, asked: ['ask-on'], here: false, theme: 'light', server: true, items: ['O1', 'O2'] },
    'turned on elsewhere: nothing sent, the lock and the saved passwords stay on the server, the passphrase is asked, and nothing here is removed or taken');
  assert.deepEqual(s.unlocked, { here: ['O1', 'O2'], paused: false, theme: 'dark', server: 'dark' }, 'once the passphrase is given, the saved passwords are here, and the change made here gave way');
  assert.deepEqual(s.askedOff, { choice: ['follow'], sent: 0, here: true, server: 'none' }, 'turned off elsewhere: asked, and nothing sent over it');
  assert.deepEqual(s.changedHere, { server: true, items: ['O1', 'O2'], paused: false }, 'a passphrase changed here goes up, with the saved passwords sealed with it');
  assert.deepEqual(s.turnedOff, { server: 'none', sent: [[false, false]], here: false, has: false, key: false, vault: false },
    'turned off elsewhere: it stays off, nothing sealed or saved is left here, and no lock goes back up');
  assert.equal(s.onHere, true, 'encryption turned on here goes up');
  assert.equal(s.offHere, 'none', 'encryption turned off here goes up');
});

test('a page from before kept no note of the server\'s lock: the lock this device has stands in for it, so a stale change does not drop the account\'s lock', LIMIT, () => {
  // The notes of the last sync as the page before this version kept them (no lockSeen), with a change of the settings waiting.
  const A = 'sleutel.u.me@example.com.', OLD_META = JSON.stringify({ since: 5, sig: {}, set: 'changed here', proj: '' });
  const out = device(`${VAULT_OF}
    // The server holds the lock of another device; this device's notes are those of the page before this version.
    const other = await keyFor('another made-up passphrase');
    server.rev = 10;
    server.blobs.settings = { rev: 10, data: { theme: 'dark', keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] }, lock: other.lock,
      vault: await vaultOf({ items: [{ id: 'o1', kind: 'login', name: 'O1', pass: 'zq-fake-o1', updatedAt: 1 }], gone: [] }, other.key) } };
    await SYNC.init(); await later();
    out.after = { asked: lockTold.asked, here: !!S.lock, sent: puts().length, server: !!server.blobs.settings.data.lock };
  `, { 'sleutel.account': 'me@example.com', [A + 'settings.v1']: JSON.stringify({ theme: 'light' }), [A + 'sync.v1']: OLD_META });
  assert.deepEqual(out.after, { asked: ['ask-on'], here: false, sent: 0, server: true }, 'without a lock here: the account\'s passphrase is asked, nothing is sent');
  // With the same lock as the server's, unlocked, and a change waiting: the change goes up as before (keep).
  const LOCK = { salt: 'c2FtZSBzYWx0IGhlcmU=', check: { iv: 'aXY=', data: 'ZGF0YQ==' } };
  const same = device(`${VAULT_OF}
    app.vaultKey = await seal.deriveKey('a made-up passphrase', ${JSON.stringify(LOCK.salt)});
    server.rev = 10;
    server.blobs.settings = { rev: 10, data: { theme: 'dark', keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] }, lock: ${JSON.stringify(LOCK)},
      vault: await vaultOf({ items: [{ id: 'o1', kind: 'login', name: 'O1', pass: 'zq-fake-o1', updatedAt: 1 }], gone: [] }, app.vaultKey) } };
    await SYNC.init(); await later();
    out.after = { paused: SYNC.paused(), sent: puts().map(d => [d.theme, d.name, d.lock.salt]), here: P.listItems().map(x => x.name) };
  `, { 'sleutel.account': 'me@example.com', [A + 'settings.v1']: JSON.stringify({ theme: 'light', name: 'Made here', lock: LOCK }), [A + 'sync.v1']: OLD_META });
  // Since Release 1 settings changed here are merged with the server's without a base (merge3): what only this device
  // has goes up, and a switch both have gives way to the server's (SYNC-DESIGN 11.2 item 6); before, the whole settings
  // here went up over the server's.
  assert.deepEqual(same.after, { paused: false, sent: [['dark', 'Made here', LOCK.salt]], here: ['O1'] }, 'with the same lock here: the change made here goes up, the saved passwords merged in');
});

// Repair, lock-secrets lens (finding H1, linesForMerge J1 of step G2, decision 9(c)). What a settings merge kept aside
// (S.asides) can hold a key's full value; with encryption on it belongs to the sealed part (SYNC-DESIGN 4.1). Seen failing
// before the cure: the vault of this browser and of a push held no asides (a reload lost them: Kept aside said "Nothing is
// kept aside."), and emptySecrets left them in memory at Lock now, from where "I do not know the previous passphrase"
// wrote them readable into the settings of this browser.
const SECRETS_URL = pathToFileURL(path.join(APP, 'core', 'secrets.js')).href;
test('what a merge kept aside goes sealed with the secrets: the vault and a push carry it, nothing readable does, and an opened vault gives it back', LIMIT, () => {
  const out = device(`
    const { secretsFrom } = await import(${JSON.stringify(SECRETS_URL)});
    await lockOn();
    S.asides = [{ id: 'a1', at: 1, dev: 'd', path: 'keys.openai', value: 'sk-test-zq-fake-aside', why: 'both' }, { id: 'a2', dismissed: 5 }];
    saveSettings(); await settled();
    const push = await wireSettings(), { vault, ...readable } = push;
    out.readable = JSON.stringify(readable);
    out.sealed = (await seal.unseal(vault, app.vaultKey)).asides;
    const kept = await seal.unseal(JSON.parse(store.get(LS_VAULT)), app.vaultKey);
    out.localVault = kept.asides;
    out.local = [...store.entries()].filter(([k]) => k !== LS_VAULT).map(([, v]) => v).join('\\n');
    out.emptied = emptySecrets(S).asides; out.without = JSON.stringify(withoutSecrets(S));
    out.back = secretsFrom(kept).asides;
    out.none = 'asides' in secretsFrom({ keys: {} });
  `);
  const want = [{ id: 'a1', at: 1, dev: 'd', path: 'keys.openai', value: 'sk-test-zq-fake-aside', why: 'both' }, { id: 'a2', dismissed: 5 }];
  assert.deepEqual(out.sealed, want, 'a push carries them sealed');
  assert.deepEqual(out.localVault, want, 'the vault of this browser keeps them');
  assert.deepEqual(out.back, want, 'an opened vault gives them back');
  assert.equal(out.none, false, 'a vault without them leaves those of the settings as they are');
  assert.deepEqual(out.emptied, [], 'the readable settings carry none (and Lock now empties them)');
  for (const [where, text] of Object.entries({ 'the readable part of a push': out.readable, 'the browser storage': out.local, 'withoutSecrets(S)': out.without })) {
    assert.ok(!text.includes('zq-fake-aside'), `the value kept aside is readable in ${where}`);
  }
});
