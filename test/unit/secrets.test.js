'use strict';
// Which settings are secrets (web/app/core/secrets.js), checked without a browser.
//   node --test test/unit/secrets.test.js
// Everything that stores, seals, sends, takes or locks away the settings asks this module which of them are secret.
// So its functions have to agree with each other, and do exactly what the code did where it named the secrets itself:
// OLD below is that code, copied word for word (S was the settings of the app, app its shared state).
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const secrets = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'secrets.js')).href);
const is = assert.strictEqual, same = assert.deepStrictEqual;
const frozen = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(frozen); } return v; };
const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
// The same text and the same order of keys, all the way down.
const exactly = (a, b, what) => { is(JSON.stringify(a), JSON.stringify(b), what); same(Object.keys(a), Object.keys(b), what); };

const OLD = {
  // core/save.js saveSettingsLocal(): the settings as this browser stores them with encryption on.
  stored: S => ({ ...S, keys: {}, localKey: '', connectors: [], memory: { on: S.memory.on, items: [] } }),
  // core/sync.js wireSettings(): what the server gets with encryption on (d: the settings but the sidebar), and what
  // is sealed in the vault next to them.
  sent: (d, S) => ({ ...d, keys: {}, localKey: '', connectors: [], memory: { on: S.memory.on, items: [] } }),
  sealed: S => ({ keys: S.keys, localKey: S.localKey, connectors: S.connectors, memory: S.memory }),
  // core/vault.js saveVault() and ui/lock.js enableLock(): what this browser keeps in its vault.
  vault: (S, app) => ({ chats: app.chats.filter(c => !c.private), projects: app.projects, keys: S.keys, localKey: S.localKey, connectors: S.connectors, memory: S.memory }),
  // core/sync.js applySettings() and ui/lock.js showUnlock(): the secrets taken from a vault that was opened (v).
  fromVault(S, v) { S.keys = v.keys || {}; S.localKey = v.localKey || ''; S.connectors = Array.isArray(v.connectors) ? v.connectors : []; if (v.memory) S.memory = v.memory; },
  // ui/lock.js lockNow(): what the settings in memory keep of the secrets once the app is locked.
  locked(S) { S.keys = {}; S.localKey = ''; S.connectors = []; S.models = {}; S.memory = { on: S.memory.on, items: [] }; },
};

const memory = (on, ...texts) => ({ on, items: texts.map(text => ({ text })) });
// Settings as the app has them, with the secrets in other places among the other settings, and some without one of
// them (settings that came from somewhere else).
const SETTINGS = [
  () => ({ keys: { openai: 'sk-1', mistral: 'm-1' }, localUrl: 'http://x', localKey: 'lk', effort: 'medium', theme: 'dark',
    connectors: [{ id: 'c1', url: 'https://c' }], memory: memory(true, 'likes tea'), models: { openai: [{ id: 'gpt' }] },
    sideClosed: true, lock: { salt: 'c2FsdA==' } }),
  () => ({ theme: 'light', memory: memory(false), keys: {}, connectors: [], localKey: '', models: {} }),
  () => ({ memory: { on: true, items: [], auto: 'kept?' }, keys: { groq: 'g' }, models: {} }),
  () => ({ keys: { openai: 'sk' }, localKey: 'lk', memory: memory(true, 'a', 'b'), models: {}, extra: [1, 2] }),
];
const VAULTS = [{}, { keys: { openai: 'sk-v' }, localKey: 'lk-v', connectors: [{ id: 'cv' }], memory: memory(false, 'from the vault') },
  { keys: null, localKey: 0, connectors: 'x', memory: null }, { keys: { a: '1' } }, { connectors: [] }, { memory: { on: true, items: [] } },
  { localKey: 'only' }, { keys: '', localKey: null, connectors: {}, memory: 0 }, { chats: [], projects: [] }];

test('the three functions name the same secrets, in the same order', async () => {
  const s = await secrets(), full = SETTINGS[0]();
  const names = Object.keys(s.secretsIn(full));
  same(names, ['keys', 'localKey', 'connectors', 'memory']);
  same(Object.keys(s.emptySecrets(full)), names);
  same(Object.keys(s.secretsFrom(full)), names, 'from a vault that has every secret');
  same(Object.keys(s.secretsFrom({})), names.filter(n => n !== 'memory'), 'from a vault that has none: all but the memory, which then stays');
});

test('the secrets of the settings are the very values the settings hold', async () => {
  const s = await secrets(), S = frozen(SETTINGS[0]()), got = s.secretsIn(S);
  for (const [k, v] of Object.entries(got)) is(v, S[k], k);
  same(s.secretsIn(frozen({ memory: memory(true) })), { keys: undefined, localKey: undefined, connectors: undefined, memory: memory(true) });
});

test('stored or sent with encryption on, the settings carry every secret empty, the switch of the memory aside', async () => {
  const s = await secrets();
  for (const make of SETTINGS) {
    const S = frozen(make()), what = JSON.stringify(S);
    exactly(s.withoutSecrets(S), OLD.stored(S), what);
    const { sideClosed, ...d } = S;
    exactly(s.withoutSecrets(d), OLD.sent(d, S), what);
    exactly(s.secretsIn(S), OLD.sealed(S), what);
    const app = { chats: [{ id: 'a' }, { id: 'p', private: true }], projects: [{ id: 'pr' }] };
    exactly({ chats: app.chats.filter(c => !c.private), projects: app.projects, ...s.secretsIn(S) }, OLD.vault(S, app), what);
    is(s.withoutSecrets(S).memory.on, S.memory.on);
    assert.notStrictEqual(s.emptySecrets(S).keys, s.emptySecrets(S).keys, 'new empty values every time: the settings may change them');
  }
});

test('taken from an opened vault, the secrets are what the old code took, for every vault', async () => {
  const s = await secrets();
  // Whose object a secret is afterwards: the app goes on working on the very objects of the vault.
  const whose = (S, before, vault) => ['keys', 'connectors', 'memory'].map(k => S[k] === vault[k] ? 'vault' : S[k] === before[k] ? 'settings' : 'new');
  for (const make of SETTINGS) for (const v of VAULTS) {
    const was = make(), wasBefore = { ...was }, oldVault = frozen(copy(v)), now = make(), nowBefore = { ...now }, vault = frozen(copy(v));
    const what = JSON.stringify({ settings: was, vault: v });
    OLD.fromVault(was, oldVault);
    Object.assign(now, s.secretsFrom(vault));
    exactly(now, was, what);
    same(whose(now, nowBefore, vault), whose(was, wasBefore, oldVault), what);
  }
});

test('locked away, the settings in memory keep of the secrets only what the old code kept', async () => {
  const s = await secrets();
  for (const make of SETTINGS) {
    const was = make(), now = make();
    OLD.locked(was);
    Object.assign(now, s.emptySecrets(now)); now.models = {};
    exactly(now, was, JSON.stringify(make()));
  }
});

// Saved passwords (core/passwords.js): made up, like everything here.
const PASSWORDS = () => ({ items: [{ id: 'item-1', kind: 'login', name: 'Example', url: 'https://example.com', user: 'me@example.com', pass: 'made-up-pass-1', updatedAt: 1 },
  { id: 'item-2', kind: 'secret', name: 'TOKEN', pass: 'made-up-token-2', env: '*', updatedAt: 2 }], gone: [{ id: 'item-0', at: 1 }] });
const NAMES = ['keys', 'localKey', 'connectors', 'memory'];

test('saved passwords are a secret only where they are: the four functions add them last when the settings or the vault has them', async () => {
  const s = await secrets();
  for (const make of SETTINGS) {
    // Settings without saved passwords: none of the four adds them (the tests above hold them to the old code).
    const S = frozen(make()), what = JSON.stringify(S);
    for (const f of ['secretsIn', 'emptySecrets', 'withoutSecrets']) assert.ok(!('passwords' in s[f](S)), f + ' ' + what);
    // With them: last, after the other secrets; secretsIn gives the very object the settings hold.
    const W = frozen({ ...make(), passwords: PASSWORDS() });
    same(Object.keys(s.secretsIn(W)), [...NAMES, 'passwords'], what);
    is(s.secretsIn(W).passwords, W.passwords);
    same(Object.keys(s.emptySecrets(W)), [...NAMES, 'passwords'], what);
    // withoutSecrets: the settings in their own order, the saved passwords in their place, empty.
    exactly(s.withoutSecrets(W), { ...OLD.stored(W), passwords: { items: [], gone: [] } }, what);
  }
  // From a vault without them: what it gave before. From one with them: the same and the saved passwords last.
  for (const v of VAULTS) {
    const without = s.secretsFrom(frozen(copy(v))), got = s.secretsFrom(frozen({ ...copy(v), passwords: PASSWORDS() })), what = JSON.stringify(v);
    assert.ok(!('passwords' in without), what);
    same(Object.keys(got), [...Object.keys(without), 'passwords'], what);
    same(got.passwords, PASSWORDS(), what);
    const { passwords, ...rest } = got;
    exactly(rest, without, what);
  }
  // Taken from a vault: those of the vault replace those of the settings; a vault without any leaves those of the settings.
  const S = { ...SETTINGS[0](), passwords: { items: [], gone: [] } };
  Object.assign(S, s.secretsFrom(frozen({ passwords: PASSWORDS() })));
  same(S.passwords, PASSWORDS());
  Object.assign(S, s.secretsFrom(frozen({ keys: { openai: 'sk-v' } })));
  same(S.passwords, PASSWORDS(), 'a vault from before there were saved passwords');
  // What a vault from another device or an older version holds is tidied: lists of items with an id of their own.
  const empty = { items: [], gone: [] };
  for (const [given, want] of [[undefined, empty], [null, empty], ['x', empty], [[], empty], [{ items: 'x', gone: {} }, empty],
    [{ items: [null, 1, 'x', [], {}, { id: '' }, { id: 7 }, { id: 'ok', pass: 'made-up' }], gone: [null, { id: 'g', at: 1 }, { at: 2 }] },
      { items: [{ id: 'ok', pass: 'made-up' }], gone: [{ id: 'g', at: 1 }] }]]) {
    same(s.secretsFrom(frozen({ passwords: copy(given) })).passwords, want, JSON.stringify(given));
    same(s.tidyPasswords(frozen(copy(given))), want, JSON.stringify(given));
  }
});

test('saved passwords are sealed: withoutSecrets and emptySecrets empty them', async () => {
  const s = await secrets();
  for (const make of SETTINGS) {
    const S = frozen({ ...make(), passwords: PASSWORDS() }), what = JSON.stringify(make());
    for (const got of [s.withoutSecrets(S), s.emptySecrets(S)]) {
      same(got.passwords, { items: [], gone: [] }, what);
      assert.doesNotMatch(JSON.stringify(got), /made-up|example\.com|item-/, what);
    }
    same(S.passwords, PASSWORDS(), 'the settings given keep them');
    const a = s.emptySecrets(S), b = s.emptySecrets(S);
    assert.notStrictEqual(a.passwords, b.passwords, 'new empty lists every time: the settings may change them');
    assert.notStrictEqual(a.passwords.items, b.passwords.items);
    // Sent with encryption on: the settings but the sidebar, with every secret empty.
    const { sideClosed, ...d } = S;
    assert.doesNotMatch(JSON.stringify(s.withoutSecrets(d)), /made-up|example\.com|item-/, what);
  }
  // Locked away (ui/lock.js lockNow): the settings in memory keep none of them.
  const now = { ...SETTINGS[0](), passwords: PASSWORDS() };
  Object.assign(now, s.emptySecrets(now));
  same(now.passwords, { items: [], gone: [] });
  // And settings without saved passwords are stored and sent byte for byte as before there were any.
  for (const make of SETTINGS) { const S = frozen(make()); is(JSON.stringify(s.withoutSecrets(S)), JSON.stringify(OLD.stored(S))); }
});

// The names the local model found in your own texts (features/mask.js readForNames): they come from the memory, the
// instructions and the projects, which are secrets, so they are one too. Made up, like everything here.
const SEEN = () => ({ '19.abc': ['Els Peeters'], '27.def': [] });
test('the names found in your own texts are a secret where the settings have them: sealed with the others, empty in the readable settings', async () => {
  const s = await secrets();
  for (const make of SETTINGS) {
    const S = frozen({ ...make(), maskSeen: SEEN() }), what = JSON.stringify(make());
    same(Object.keys(s.secretsIn(S)), [...NAMES, 'maskSeen'], what);
    is(s.secretsIn(S).maskSeen, S.maskSeen, what);
    same(Object.keys(s.emptySecrets(S)), [...NAMES, 'maskSeen'], what);
    same(s.withoutSecrets(S).maskSeen, {}, what);
    const { sideClosed, ...d } = S;
    assert.doesNotMatch(JSON.stringify(s.withoutSecrets(d)), /Els Peeters/, what);
    assert.notStrictEqual(s.emptySecrets(S).maskSeen, s.emptySecrets(S).maskSeen, 'a new empty one every time: the settings may change it');
    // With saved passwords too: those stay last.
    same(Object.keys(s.secretsIn({ ...S, passwords: PASSWORDS() })), [...NAMES, 'maskSeen', 'passwords'], what);
  }
  // From a vault: those of the vault; a vault without them, or with something that is not a list of them, leaves those of the settings.
  same(s.secretsFrom(frozen({ maskSeen: SEEN() })).maskSeen, SEEN());
  for (const v of [...VAULTS, { maskSeen: null }, { maskSeen: 'x' }, { maskSeen: [] }]) assert.ok(!('maskSeen' in s.secretsFrom(frozen(copy(v)))), JSON.stringify(v));
  // Locked away (ui/lock.js lockNow): the settings in memory keep none of them.
  const now = { ...SETTINGS[0](), maskSeen: SEEN() };
  Object.assign(now, s.emptySecrets(now));
  same(now.maskSeen, {});
});
