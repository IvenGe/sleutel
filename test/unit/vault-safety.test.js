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
// settings, local.js writes this browser's copy (and drops them without a lock), sync.js and sync-merge.js merge them,
// wire.js seals them, passwords.js is the one way every other module reads and changes them.
const MAY_NAME = ['core/secrets.js', 'core/settings.js', 'core/local.js', 'core/sync.js', 'core/sync-merge.js', 'core/wire.js', 'core/passwords.js'];

test('only core/secrets.js, core/settings.js, core/local.js, core/sync.js, core/sync-merge.js, core/wire.js and core/passwords.js name the property passwords', () => {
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
  for (const f of ['core/secrets.js', 'core/sync-merge.js', 'core/sync.js', 'core/wire.js', 'core/passwords.js']) assert.ok(naming[f], `${f} names them, but was not found to`);
});

test('the search for the property passwords finds every form of it, and not the word in texts, comments or other names', () => {
  const names = [
    'S.passwords = x;', 'S?.passwords.items;', 'S\n  .passwords;', "S['passwords'];", 'S["passwords"];', 'S[`passwords`];', "if ('passwords' in s) f();",
    'f({ passwords: x });', "f({ 'passwords': x });", 'f({ a, passwords });', 'const g = ({ passwords, ...rest }) => rest;', 'const { passwords } = S;',
    'const t = `${S.passwords.items.length} saved`;', "const y = /a'b/.test(x) ? S.passwords : 0;", 'const n = a / b; S.passwords;',
  ];
  const notNames = [
    '// S.passwords', '/* S.passwords\n and S["passwords"] */', "f('Saved passwords');", 'f("S.passwords");', 'f(`S.passwords and ${n} more`);',
    'const passwords = 1; f(passwords); g([passwords]); h(a, passwords); const y = x ? passwords : 0; const z = [...passwords];',
    'savedPasswords.length; S.passwordsShown; S.passwords2;', "openSettingsAt('passwords');", "const k = x ? 'passwords' : 'keys';",
    "const s = t.replace(/['\"]/g, '') + 'S.passwords';", 'const r = /S\\.passwords/;', 'const n = a / b / c;',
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
      if (where === '/sync') {
        const since = Number(new URLSearchParams(query).get('since')) || 0, r = { now: server.rev, chats: [], deleted: [] };
        for (const n of ['settings', 'projects']) if (server.blobs[n] && server.blobs[n].rev > since) r[n] = server.blobs[n];
        return reply(200, r);
      }
      if (method === 'PUT' && (where === '/settings' || where === '/projects')) { server.blobs[where.slice(1)] = { rev: ++server.rev, data: JSON.parse(o.body).data }; return reply(200, { rev: server.rev }); }
      if (method === 'POST' && where === '/batch') return reply(200, { revs: {}, now: server.rev });
      return reply(404, { error: 'not here' });
    };
    const { S } = await import(${url('core/settings.js')});
    const { app } = await import(${url('core/app.js')});
    const { on } = await import(${url('core/events.js')});
    const { LS_VAULT } = await import(${url('core/vault.js')});
    const { withoutSecrets } = await import(${url('core/secrets.js')});
    const { syncedSettings } = await import(${url('core/sync-merge.js')});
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

test('sync with a pretend server: saved passwords are merged on mix, take and keep, sent back when the server lacks some, left alone on relock, and dropped when encryption goes off', LIMIT, () => {
  const out = device(`
    const T0 = ${Date.UTC(2026, 11, 8, 12)}, DAY = 86400000;
    let clock = T0; Date.now = () => clock;
    const steps = {}, replaced = []; on('settings-replaced', () => replaced.push(1));
    const key = await lockOn();
    const mine = P.putItems([{ kind: 'login', name: 'A1', pass: 'zq-fake-a1' }, { kind: 'note', name: 'A2', note: 'zq-fake-a2' }]);
    const [A1, A2] = mine.map(x => x.id);
    // What another device sends: the readable settings, and its saved passwords sealed in the vault next to them.
    const vaultOf = (passwords, k = key) => seal.seal({ keys: {}, localKey: '', connectors: [], memory: { on: true, items: [] }, passwords }, k);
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

    // 6. 'relock': the passphrase was changed on the other device, which added B4. This device cannot open that vault:
    // it merges nothing, keeps what it has in memory, writes nothing readable and sends nothing until it is unlocked.
    const other = await keyFor('another made-up passphrase');
    await otherSends({ items: [B1, { id: 'b4', kind: 'login', name: 'B4', pass: 'zq-fake-b4', updatedAt: clock }], gone: [] }, { lock: other.lock }, other.key);
    before = puts(); await SYNC.pull(); await SYNC.push();
    steps.relock = { here: ids(S.passwords), paused: SYNC.paused(), sent: puts() - before, vault: store.has(LS_VAULT), local: [...store.values()].join('\\n').includes(${JSON.stringify(MARK)}) };
    // Unlocked with the new passphrase (as ui/lock.js does it): the next pull merges what this device kept with the
    // server's vault and sends the result, sealed with the new key.
    app.vaultKey = other.key;
    await SYNC.pull(); await SYNC.push();
    steps.unlocked = { here: ids(S.passwords), server: ids(await onServer(other.key)) };

    // 7. Encryption turned off on the other device: its settings come without a lock (and, as no device should send
    // them, with saved passwords in the open). This device drops its saved passwords and takes none.
    server.blobs.settings = { rev: ++server.rev, data: { ...(({ lock, vault, ...rest }) => rest)(readable()), passwords: { items: [{ id: 'x', name: 'X', pass: 'zq-alien-pass' }], gone: [] } } };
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
  assert.deepEqual(s.relock, { here: ['A1', 'B1', 'B2', 'B3'], paused: true, sent: 0, vault: false, local: false }, 'relock');
  assert.deepEqual([s.unlocked.here, s.unlocked.server], [['A1', 'B1', 'B2', 'B3', 'B4'], ['A1', 'B1', 'B2', 'B3', 'B4']], 'unlocked: the items of both');
  assert.deepEqual([s.off.has, s.off.lock, s.off.key, s.off.vault], [false, false, false, false], 'encryption off: no saved passwords, lock, key or vault');
  for (const [where, text] of [['the browser storage', out.local], ['a push', s.off.push], ...out.readableBodies.map((b, i) => [`the readable part of request ${i + 1}`, b])]) {
    assert.ok(!text.includes(MARK) && !text.includes('zq-alien'), `a made-up password is readable in ${where}`);
  }
  assert.ok(out.bodies.every(b => !b.includes(MARK)), 'no request this device sent holds one, sealed vault and all');
  assert.ok(out.bodies.length >= 6, 'the device sent its settings several times');
});
