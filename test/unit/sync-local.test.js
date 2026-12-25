'use strict';
// The copy of the chats in this browser when its storage is full (SYNC-DESIGN 5.12, p1WriteLocal; stale-cache-deletes,
// pictures-fill-storage, chat-store-overflow-deletes-on-server, storage-full-deletes-chats, sync-deletes-when-store-full):
//   node --test test/unit/sync-local.test.js
// Each test runs the page's own modules (core/local.js, core/save.js, core/vault.js, core/sync.js) in a Node process of its
// own, with a pretend browser storage that takes only so many characters (as a browser's localStorage does, about five
// million) and a pretend Sleutel server of Release 1. What the storage refuses is never lost from the tab and never deleted
// on the server: the notes say the copy in this browser is older (stale), and the next start checks it against the server.
//
// Seen failing on the branch before the cure (step E5): p1WriteLocal did not exist ('does not provide an export named
// p1WriteLocal'); writeChatsLocal said 'text' and 'nothing'; the notes kept no stale mark, so after a reload the older copy
// went up and the chats made since stayed away; a vault that could not be written was only a notice; a start on older
// settings sent them back over the server's; and nothing warned before the tab closed.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url'), { execFileSync } = require('child_process');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const LIMIT = { timeout: 120000 };
const ACCOUNT = { 'sleutel.account': 'me@example.com' };
const K = n => `sleutel.u.me@example.com.${n}`;

// Runs script in a Node process of its own, after the start below, and gives back what it put in `out`.
//   preload: what the browser storage holds when the page loads; quota: how many characters it takes (keys and values,
//   as a browser counts them); refuse(key): true for a key whose next write the storage refuses (a test sets it);
//   server: what the pretend server holds at the start ({chats: {id: {rev, data}}, settings: {rev, data}, rev}).
// The pretend server answers as Release 1 does: a labelled pull gives what changed since the cursor (this tab's own
// writes as same), list=1 the content-free list, ids= the records asked for; a batch puts each chat on a new revision and
// deletes those named; PUT /settings and /projects keep the data on a new revision. Every body it was sent is in bodies.
// With server.strict a batch checks each base as Release 1 does (a put or a delete on another revision than the server's
// is a conflict). A test may set failIds (a fetch by ids= does not reach the server) and loseNext (the server does the next
// batch, and its answer never comes). As Release 1's server (api/lib/storage.js), an answer to ids= always carries the
// data, also of this tab's own writes, and every answer names the server's boot (server.boot, 'b1' unless a test sets
// another: the API started again, as after a restore from a backup).
function page(script, { preload = {}, quota = 1e7, server = {} } = {}) {
  const url = f => JSON.stringify(pathToFileURL(path.join(APP, f)).href);
  const start = `
    const store = new Map(Object.entries(${JSON.stringify(preload)}));
    let quota = ${JSON.stringify(quota)}, refuse = () => false, failIds = false, loseNext = false;
    const used = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
    globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => { v = String(v); const old = store.has(k) ? k.length + store.get(k).length : 0;
        if (refuse(k) || used() - old + k.length + v.length > quota) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        store.set(k, v); },
      removeItem: k => { store.delete(k); }, key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
    globalThis.location = { protocol: 'https:', href: '', reload() {} };
    globalThis.document = { visibilityState: 'visible', addEventListener() {} };
    const handlers = {};
    globalThis.window = { addEventListener(name, fn) { (handlers[name] = handlers[name] || []).push(fn); } };
    // What the browser does when the tab is about to close: true when a listener asked it to warn first.
    const warns = () => { const e = { returnValue: undefined, prevented: false, preventDefault() { this.prevented = true; } };
      for (const fn of handlers.beforeunload || []) fn(e); return e.prevented || e.returnValue !== undefined; };
    const server = Object.assign({ rev: 0, chats: {}, deleted: {}, settings: null, projects: null, bodies: [] }, ${JSON.stringify(server)});
    const reply = (status, x) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
    const rec = (id, r, tab) => r.by && r.by === tab ? { id, rev: r.rev, same: 1 } : { id, rev: r.rev, data: r.data };
    globalThis.fetch = async (to, o = {}) => {
      const m = /^\\/api(\\/[^?]*)(?:\\?(.*))?$/.exec(String(to)), method = o.method || 'GET';
      if (!m) return new Response('not here', { status: 404 });
      const [, where, query] = m, body = o.body === undefined ? undefined : JSON.parse(o.body);
      if (body !== undefined) server.bodies.push({ where, body });
      if (where === '/me') return reply(200, { email: 'me@example.com' });
      if (where === '/sync') {
        const q = new URLSearchParams(query), since = Number(q.get('since')) || 0, tab = q.get('tab');
        const boot = server.boot || 'b1';
        if (q.get('list')) return reply(200, { now: server.rev, boot, list: { chats: Object.entries(server.chats).map(([id, r]) => [id, r.rev]),
          deleted: Object.entries(server.deleted).map(([id, r]) => [id, r]), settings: server.settings ? server.settings.rev : 0, projects: server.projects ? server.projects.rev : 0 } });
        const r = { now: server.rev, boot, chats: [], deleted: [] };
        if (q.get('ids')) {
          if (failIds) throw new TypeError('Failed to fetch');
          for (const id of q.get('ids').split(',')) {
            if (id === 'settings' || id === 'projects') { if (server[id]) r[id] = rec(undefined, server[id]); continue; }
            if (server.chats[id]) r.chats.push(rec(id, server.chats[id])); else if (server.deleted[id]) r.deleted.push([id, server.deleted[id]]);
          }
          return reply(200, r);
        }
        for (const [id, c] of Object.entries(server.chats)) if (c.rev > since) r.chats.push(rec(id, c, tab));
        for (const [id, d] of Object.entries(server.deleted)) if (d > since) r.deleted.push([id, d]);
        for (const n of ['settings', 'projects']) if (server[n] && server[n].rev > since) r[n] = rec(undefined, server[n], tab);
        return reply(200, r);
      }
      if (method === 'PUT' && (where === '/settings' || where === '/projects')) { server[where.slice(1)] = { rev: ++server.rev, data: body.data, by: body.tab }; return reply(200, { rev: server.rev }); }
      if (method === 'POST' && where === '/batch') {
        const revs = {}, conflicts = [], base = body.base || {};
        const at = id => server.chats[id] ? server.chats[id].rev : server.deleted[id] || 0;
        const clash = id => server.strict && (Number.isFinite(base[id]) ? base[id] : 0) !== at(id) && (conflicts.push({ id, rev: at(id), gone: !server.chats[id] }), true);
        for (const c of body.put || []) { if (clash(c.id)) continue; server.chats[c.id] = { rev: ++server.rev, data: c, by: body.tab }; delete server.deleted[c.id]; revs[c.id] = server.rev; }
        for (const id of body.del || []) { if (clash(id)) continue; delete server.chats[id]; server.deleted[id] = ++server.rev; revs[id] = server.rev; }
        if (loseNext) { loseNext = false; throw new TypeError('Failed to fetch'); }
        return reply(200, { revs, conflicts, refused: [], now: server.rev });
      }
      return reply(404, { error: 'not here' });
    };
    const { S } = await import(${url('core/settings.js')});
    const { app } = await import(${url('core/app.js')});
    const { on } = await import(${url('core/events.js')});
    const local = await import(${url('core/local.js')});
    const { LS_VAULT } = await import(${url('core/vault.js')});
    const { saveChats, saveSettings, saveProjects } = await import(${url('core/save.js')});
    const { SYNC } = await import(${url('core/sync.js')});
    const rules = await import(${url('core/sync-rules.js')});
    const seal = await import(${url('core/seal.js')});
    const out = {}, notices = [];
    on('notice', t => notices.push(t));
    if (!Array.isArray(app.chats)) app.chats = [];
    if (!Array.isArray(app.projects)) app.projects = [];
    const stored = k => { const v = store.get(k); return v === undefined ? undefined : JSON.parse(v); };
    const notes = () => stored(${JSON.stringify(K('sync.v1'))}) || {};
    const chatsHere = () => stored(${JSON.stringify(K('chats.v1'))});
    const settled = () => new Promise(done => setTimeout(done, 400));
    async function lockOn() {
      const salt = seal.b64(crypto.getRandomValues(new Uint8Array(16))), key = await seal.deriveKey('a made-up passphrase', salt);
      app.vaultKey = key; S.lock = { salt, check: await seal.seal({ ok: true }, key) }; saveSettings(); return key;
    }
  `;
  const end = `\nprocess.stdout.write(JSON.stringify(out) + '\\n', () => process.exit(0));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module'], { input: start + script + end, encoding: 'utf8', timeout: 100000, maxBuffer: 1 << 28 }));
}

// A chat as the app keeps it: messages with text, a picture made by the app (m.images, features/visuals.js) or the runs of
// Python (m.runs, features/python.js) as extra.
const text = t => [{ type: 'text', text: t }];
const chat = (id, words, extra = {}) => ({ id, title: 'About ' + id, createdAt: 1, updatedAt: 1, titled: true,
  messages: [{ role: 'user', content: text(words) }, { role: 'assistant', content: text('Noted: ' + id), ...extra }] });

test('p1WriteLocal keeps everything when it fits, else the shortened copy, marked only on the chats that lost something, else nothing', LIMIT, () => {
  const picture = { ia: { data: 'P'.repeat(300000), mime: 'image/png' } };
  const out = page(`
    const chats = [${JSON.stringify(chat('chat-picture', 'Draw a fox.', { images: picture }))}, ${JSON.stringify(chat('chat-plain', 'Hello.'))},
      { ...${JSON.stringify(chat('chat-private', 'Only here.'))}, private: true }];
    out.all = local.p1WriteLocal(chats); out.allStored = chatsHere();
    quota = 100000;                                   // the picture no longer fits; what is left of the chats does
    out.slim = local.p1WriteLocal(chats); out.slimStored = chatsHere();
    out.sig = rules.signature('', chats[0]);
    chats[1].messages.push({ role: 'user', content: [{ type: 'text', text: 'x'.repeat(120000) }] });
    out.none = local.p1WriteLocal(chats); out.noneStored = chatsHere();
    out.memory = chats[0].messages[1].images.ia.data.length;
  `, { preload: ACCOUNT });
  assert.equal(out.all, 'all');
  assert.deepEqual(out.allStored.map(c => [c.id, '_slim' in c]), [['chat-picture', false], ['chat-plain', false]], 'a private chat is never written');
  assert.equal(out.allStored[0].messages[1].images.ia.data.length, 300000);
  assert.equal(out.slim, 'slim');
  const [pic, plain] = out.slimStored;
  assert.deepEqual(pic.messages[1].images.ia, { mime: 'image/png', dropped: true, error: 'This picture was not kept, as this browser\'s storage was full.' });
  assert.equal(pic._slim.of, out.sig, 'the shortened copy says which chat it was made from (core/sync-rules.js slimChat)');
  assert.equal('_slim' in plain, false, 'a chat that lost nothing is not marked');
  assert.equal(out.none, 'none');
  assert.deepEqual(out.noneStored, out.slimStored, 'what could not be written leaves the copy before as it was');
  assert.equal(out.memory, 300000, 'the chats in the tab keep everything');
});

test('p1WriteLocal keeps a reply that is being written as it says it is kept (chat/send.js keptAs), in the shortened copy too', LIMIT, () => {
  const out = page(`
    const c = ${JSON.stringify(chat('chat-reply', 'Write to Ada.', { images: { ia: { data: 'P'.repeat(200000), mime: 'image/png' } } }))};
    const msg = { role: 'assistant', content: [{ type: 'text', text: 'Dear ⟦NAME-1⟧' }], pending: true, unfinished: true };
    Object.defineProperty(msg, 'toJSON', { configurable: true, value: () => ({ ...msg, content: [{ type: 'text', text: 'Dear Ada' }] }) });
    c.messages.push(msg);
    out.all = local.p1WriteLocal([c]); out.allLast = chatsHere()[0].messages[2];
    quota = 100000;
    out.slim = local.p1WriteLocal([c]); out.slimLast = chatsHere()[0].messages[2]; out.slimMark = !!chatsHere()[0]._slim;
  `, { preload: ACCOUNT });
  assert.equal(out.all, 'all'); assert.equal(out.slim, 'slim'); assert.equal(out.slimMark, true);
  for (const last of [out.allLast, out.slimLast]) {
    assert.deepEqual(last.content, [{ type: 'text', text: 'Dear Ada' }], 'the real text, as the end of the reply gives it');
    assert.equal(last.unfinished, true, 'still marked unfinished: a reload says the reply was interrupted (ui/message-parts.js)');
  }
});

test('saveChats says what it kept as all, slim or none; with sync off the two notices of today stay', LIMIT, () => {
  const out = page(`
    app.chats = [${JSON.stringify(chat('chat-a', 'Hello.', { images: { ia: { data: 'P'.repeat(200000), mime: 'image/png' } } }))}];
    out.all = local.writeChatsLocal();
    quota = 100000; saveChats(); out.slim = local.writeChatsLocal();
    app.chats[0].messages.push({ role: 'user', content: [{ type: 'text', text: 'x'.repeat(120000) }] });
    saveChats(); out.none = local.writeChatsLocal();
    out.notices = notices;
  `);
  assert.deepEqual([out.all, out.slim, out.none], ['all', 'slim', 'none']);
  assert.deepEqual(out.notices, ['Browser storage is full. Attached files were not saved with the chat.', 'Browser storage is full. Export and delete old chats to keep saving.']);
});

test('a store that refuses the chats marks the notes stale; the tab still sends them; a write that lands again clears the mark', LIMIT, () => {
  const out = page(`
    await SYNC.init(); await SYNC.push();
    app.chats = [${JSON.stringify(chat('chat-old', 'An old chat.'))}]; saveChats(); await SYNC.push();
    out.before = notes().stale;
    quota = JSON.stringify(store.get(${JSON.stringify(K('sync.v1'))})).length + JSON.stringify(chatsHere()).length + 4000 + [...store].filter(([k]) => !/(chats|sync)\\.v1$/.test(k)).reduce((n, [k, v]) => n + k.length + v.length, 0);
    app.chats.push(${JSON.stringify(chat('chat-new', 'x'.repeat(20000)))}); saveChats();
    out.stale = notes().stale; out.storedIds = chatsHere().map(c => c.id); out.notices = notices.slice();
    await SYNC.push();
    out.onServer = Object.keys(server.chats).sort(); out.afterPush = notes().stale;
    out.starts = server.bodies.length;     // nothing is fetched or checked again in this tab for the mark
    out.line = SYNC.status().quota;
    quota = 1e7; saveChats();
    out.cleared = notes().stale; out.lineAfter = SYNC.status().quota; out.storedAfter = chatsHere().map(c => c.id);
  `, { preload: ACCOUNT });
  assert.equal(out.before, undefined);
  assert.deepEqual(out.storedIds, ['chat-old'], 'the browser kept only the copy before');
  assert.equal(typeof out.stale, 'object', 'the notes say the copy in this browser is older (H2)');
  assert.deepEqual(out.stale.parts, ['chats']); assert.ok(out.stale.at > 0);
  assert.deepEqual(out.notices, ['Browser storage is full; your latest changes are only in this tab until they reach the server.']);
  assert.deepEqual(out.onServer, ['chat-new', 'chat-old'], 'the tab sends what it holds');
  assert.deepEqual(out.afterPush, out.stale, 'the mark stays while the store is behind');
  assert.equal(out.line, true, 'the status line says the storage is full (5.11 row 4)');
  assert.equal(out.cleared, undefined, 'once the chats are written again the notes are no longer stale');
  assert.equal(out.lineAfter, false);
  assert.deepEqual(out.storedAfter, ['chat-old', 'chat-new']);
});

test('a vault that cannot be written marks the notes stale for the vault; with sync on the notice says so; the next write that lands clears it', LIMIT, () => {
  const out = page(`
    await SYNC.init(); await SYNC.push();
    await lockOn(); app.chats = [${JSON.stringify(chat('chat-sealed', 'Sealed.'))}]; saveChats(); await settled(); await SYNC.push();
    out.before = notes().stale;
    refuse = k => k === LS_VAULT;
    app.chats[0].title = 'Renamed'; saveChats(); await settled();
    out.stale = notes().stale; out.notices = notices.slice(); out.line = SYNC.status().quota;
    refuse = () => false;
    saveChats(); await settled();
    out.cleared = notes().stale; out.lineAfter = SYNC.status().quota;
  `, { preload: ACCOUNT });
  assert.equal(out.before, undefined);
  assert.deepEqual(out.stale && out.stale.parts, ['vault']);
  assert.deepEqual(out.notices, ['Browser storage is full; your latest changes are only in this tab until they reach the server.']);
  assert.equal(out.line, true);
  assert.equal(out.cleared, undefined); assert.equal(out.lineAfter, false);
});

test('a vault that cannot be written with sync off says what it said before: export and delete old chats', LIMIT, () => {
  const out = page(`
    await lockOn(); app.chats = [${JSON.stringify(chat('chat-sealed', 'Sealed.'))}]; await settled();
    refuse = k => k === LS_VAULT; saveChats(); await settled();
    out.notices = notices;
  `);
  assert.deepEqual(out.notices, ['Browser storage is full. Export and delete old chats to keep saving.']);
});

test('the next start on notes marked stale: chats this browser lost come back from the server, older copies are merged, and no delete goes up', LIMIT, async () => {
  // The browser kept the list as it was before the storage filled up; the notes know of two more chats and a newer copy.
  const { signature } = await import(pathToFileURL(path.join(APP, 'core/sync-rules.js')).href);
  const old = chat('chat-old', 'First.'), grown = { ...old, messages: [...old.messages, { role: 'user', content: text('A LATER MESSAGE') }] };
  const made = [chat('chat-new1', 'Made after.'), chat('chat-new2', 'Made after too.')];
  const notes = { pv: 1, boot: 'b1', since: 3, set: '', proj: '', del: {}, rev: { 'chat-old': 1, 'chat-new1': 2, 'chat-new2': 3 },
    sig: { 'chat-old': signature('', grown), 'chat-new1': signature('', made[0]), 'chat-new2': signature('', made[1]) } };
  const run = stale => page(`
    app.chats = chatsHere();
    await SYNC.init(); await SYNC.push(); await SYNC.pull();
    out.here = app.chats.map(c => [c.id, c.messages.length]).sort();
    out.dels = server.bodies.filter(b => b.where === '/batch').map(b => b.body.del || []).flat();
    out.puts = server.bodies.filter(b => b.where === '/batch').map(b => (b.body.put || []).map(c => c.id)).flat();
    out.server = Object.keys(server.chats).sort(); out.later = JSON.stringify(server.chats['chat-old'].data).includes('A LATER MESSAGE');
    out.stale = notes().stale;
  `, { preload: { ...ACCOUNT, [K('chats.v1')]: JSON.stringify([old]), [K('sync.v1')]: JSON.stringify({ ...notes, ...(stale ? { stale: { at: 1, parts: ['chats'] } } : {}) }) },
    server: { rev: 3, chats: { 'chat-old': { rev: 1, data: grown }, 'chat-new1': { rev: 2, data: made[0] }, 'chat-new2': { rev: 3, data: made[1] } } } });
  const out = run(true);
  assert.deepEqual(out.here, [['chat-new1', 2], ['chat-new2', 2], ['chat-old', 3]], 'every chat is here again, the newer copy too');
  assert.deepEqual(out.dels, [], 'nothing is deleted for being absent here (H1)');
  assert.deepEqual(out.puts, [], 'the older copy does not go up over the newer one');
  assert.deepEqual(out.server, ['chat-new1', 'chat-new2', 'chat-old']); assert.equal(out.later, true);
  assert.equal(out.stale, undefined, 'the start check ran and the store holds what the tab holds');
  // The same notes without the mark, as the page before this step left them: the older copy went up over the newer one
  // and the chats made since stayed away from this device (nothing was deleted on the server: E1 sends only meta.del).
  const unmarked = run(false);
  assert.deepEqual(unmarked.dels, []);
  assert.deepEqual(unmarked.puts, ['chat-old']); assert.equal(unmarked.later, false);
  assert.deepEqual(unmarked.here, [['chat-old', 2]]);
});

test('the next start on notes marked stale for the settings takes the server\'s copy this device last synced instead of sending older ones back', LIMIT, () => {
  const first = page(`
    await SYNC.init(); await SYNC.push();
    S.name = 'Ada New'; S.keys = { ...S.keys, openai: 'sk-new-key' }; saveSettings(); await SYNC.push();
    out.notes = notes(); out.server = server.settings; out.rev = server.rev;
  `, { preload: ACCOUNT });
  assert.equal(first.server.data.name, 'Ada New');
  // What the notes say went up is newer than the settings this browser keeps: as after a write of them that the storage
  // refused while the push went out (or of the vault, which holds their secrets).
  const older = { name: 'Ada Old', keys: { openai: 'sk-old-key' } };
  const run = stale => page(`
    await SYNC.init(); await SYNC.push(); await SYNC.pull();
    out.name = S.name; out.key = S.keys.openai; out.serverName = server.settings.data.name; out.serverKey = server.settings.data.keys.openai;
    out.stale = notes().stale;
  `, { preload: { ...ACCOUNT, [K('settings.v1')]: JSON.stringify(older), [K('sync.v1')]: JSON.stringify({ ...first.notes, ...(stale ? { stale: { at: 1, parts: ['settings'] } } : {}) }) },
    server: { rev: first.rev, settings: { rev: first.server.rev, data: first.server.data } } });
  const next = run(true);
  assert.equal(next.serverName, 'Ada New', 'the older name did not go up over the newer one');
  assert.equal(next.serverKey, 'sk-new-key');
  assert.equal(next.name, 'Ada New', 'this device takes the copy it last synced');
  assert.equal(next.key, 'sk-new-key');
  assert.equal(next.stale, undefined);
  // Without the mark the settings this browser kept are taken for a change made here, and go up over the newer ones.
  const unmarked = run(false);
  assert.equal(unmarked.serverName, 'Ada Old');
});

test('a reload while the vault is still being written starts with the check: the older copy it opens is merged, not sent over the newer one', LIMIT, () => {
  // With encryption on the chats are written to the vault a moment after a save (core/vault.js saveVault), while the notes
  // are written at once: a page closed in between opens an older vault with newer notes. Here another device's newer copy
  // comes with a pull, and the tab is closed before the vault holds it.
  const first = page(`
    await SYNC.init(); await SYNC.push();
    const key = await lockOn(); out.salt = S.lock.salt;
    app.chats = [${JSON.stringify(chat('chat-sealed', 'First.'))}]; saveChats(); await settled(); await SYNC.push(); await settled();
    const theirs = JSON.parse(JSON.stringify(app.chats[0])); theirs.messages.push({ role: 'user', content: [{ type: 'text', text: 'FROM THE PHONE' }] });
    server.chats['chat-sealed'] = { rev: ++server.rev, data: { k: S.lock.salt, enc: await seal.seal(theirs, key) } };
    await SYNC.pull();
    out.closed = Object.fromEntries(store);                     // what the browser holds when the tab is closed now
    out.stale = notes().stale;
    await settled(); out.after = notes().stale;
    out.server = JSON.parse(JSON.stringify(server));
  `, { preload: ACCOUNT });
  assert.deepEqual(first.stale && first.stale.parts, ['vault'], 'the notes say the vault may be older while its write waits');
  assert.equal(first.after, undefined, 'and no longer once it is written');
  const next = page(`
    // Unlocked as ui/lock.js unlocks: the key from the passphrase, the chats from the vault.
    const key = await seal.deriveKey('a made-up passphrase', ${JSON.stringify(first.salt)});
    const raw = store.get(LS_VAULT), data = await seal.unseal(JSON.parse(raw), key);
    app.vaultKey = key; app.chats = data.chats;
    out.opened = JSON.stringify(app.chats).includes('FROM THE PHONE');
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();
    const there = await seal.unseal(server.chats['chat-sealed'].data.enc, key);
    out.server = JSON.stringify(there).includes('FROM THE PHONE');
    out.here = JSON.stringify(app.chats).includes('FROM THE PHONE');
  `, { preload: first.closed, server: first.server });
  assert.equal(next.opened, false, 'the vault this browser kept is the older one');
  assert.equal(next.server, true, 'the older copy did not go up over the newer one');
  assert.equal(next.here, true, 'the newer copy is here again');
});

test('the tab warns before it is closed only while its store is behind and something is not on the server', LIMIT, () => {
  const out = page(`
    await SYNC.init(); await SYNC.push();
    app.chats = [${JSON.stringify(chat('chat-a', 'Hello.'))}]; saveChats();
    out.fineUnsent = warns();                         // the store keeps it: closing loses nothing
    await SYNC.push(); out.fineSent = warns();
    refuse = k => /chats\\.v1$/.test(k);
    app.chats[0].title = 'Renamed'; saveChats();
    out.fullUnsent = warns();
    await SYNC.push(); out.fullSent = warns();
    // The storage keeps only the shortened copy: a picture that is not on the server yet is only in this tab.
    refuse = () => false; quota = used() + 20000;
    app.chats[0].messages[1].images = { ia: { data: 'P'.repeat(40000), mime: 'image/png' } }; saveChats();
    out.slim = local.writeChatsLocal(); out.slimUnsent = warns();
    await SYNC.push(); out.slimSent = warns();
  `, { preload: ACCOUNT });
  assert.deepEqual(out, { fineUnsent: false, fineSent: false, fullUnsent: true, fullSent: false, slim: 'slim', slimUnsent: true, slimSent: false });
  const off = page(`
    app.chats = [${JSON.stringify(chat('chat-a', 'Hello.'))}]; refuse = k => /chats\\.v1$/.test(k); saveChats();
    out.off = warns();
  `);
  assert.equal(off.off, true, 'without sync whatever the store refused is only in this tab');
});

// Found by the way back of step G1 (test/ui/sync-upgrade.test.js 'the way back after this page\'s storage filled up'):
// today's page takes every chat its notes name (sig) and its list lacks for deleted here (sync-merge.js deletedHere), and
// deletes it on the server. While the copy in this browser was behind, this page's notes named the signature of a chat it
// had sent but could not keep: today's page, opened on them after a way back, deleted that chat on the server. Seen
// failing before the cure: ['chat-new'] for [] (the readable copy and the encrypted one alike).
// Today's rule, as its sync-merge.js has it: the ids its notes name and its list lacks are deleted on the server.
const todayDeletes = (notes, list) => Object.keys((notes && notes.sig) || {}).filter(id => !list.includes(id)).sort();
test('notes marked stale name the signature only of the chats this browser keeps: today\'s page opened on them deletes nothing, and the next start still brings the others back', LIMIT, () => {
  const out = page(`
    await SYNC.init(); await SYNC.push();
    app.chats = [${JSON.stringify(chat('chat-old', 'An old chat.'))}]; saveChats(); await SYNC.push();
    quota = JSON.stringify(store.get(${JSON.stringify(K('sync.v1'))})).length + JSON.stringify(chatsHere()).length + 4000 + [...store].filter(([k]) => !/(chats|sync)\\.v1$/.test(k)).reduce((n, [k, v]) => n + k.length + v.length, 0);
    app.chats.push(${JSON.stringify(chat('chat-new', 'x'.repeat(20000)))}); saveChats(); await SYNC.push(); await SYNC.push();
    out.notes = notes(); out.list = chatsHere().map(c => c.id); out.onServer = Object.keys(server.chats).sort(); out.unsent = SYNC.status().unsent;
    out.closed = Object.fromEntries(store); out.server = JSON.parse(JSON.stringify(server));
    quota = 1e7; saveChats();
    out.after = Object.keys(notes().sig).sort();
  `, { preload: ACCOUNT });
  assert.deepEqual(out.list, ['chat-old'], 'the browser kept only the copy before');
  assert.deepEqual(out.notes.stale && out.notes.stale.parts, ['chats']);
  assert.deepEqual(todayDeletes(out.notes, out.list), [], 'today\'s page, opened on these notes, would delete nothing');
  assert.deepEqual(Object.keys(out.notes.rev).sort(), ['chat-new', 'chat-old'], 'the revisions stay');
  assert.deepEqual(out.onServer, ['chat-new', 'chat-old']);
  assert.deepEqual(out.unsent, { chats: 0, deletes: 0, docs: 0 }, 'the tab itself knows what it sent');
  assert.deepEqual(out.after, ['chat-new', 'chat-old'], 'once the chats are written again the notes name both');
  // The next start on what the browser held then: the chat it could not keep comes back, and nothing goes up.
  const next = page(`
    app.chats = chatsHere();
    await SYNC.init(); await SYNC.push(); await SYNC.pull();
    out.here = app.chats.map(c => c.id).sort();
    out.ups = server.bodies.filter(b => b.where === '/batch').map(b => [...(b.body.put || []).map(c => c.id), ...(b.body.del || [])]).flat();
  `, { preload: out.closed, server: { ...out.server, bodies: [] } });
  assert.deepEqual(next.here, ['chat-new', 'chat-old']);
  assert.deepEqual(next.ups, [], 'nothing is sent or deleted');
  // With encryption on: the chats are in the encrypted copy, which cannot be written.
  const sealed = page(`
    await SYNC.init(); await SYNC.push();
    const key = await lockOn(); app.chats = [${JSON.stringify(chat('chat-sealed', 'Sealed.'))}]; saveChats(); await settled(); await SYNC.push();
    refuse = k => k === LS_VAULT;
    app.chats.push(${JSON.stringify(chat('chat-sealed-new', 'Sealed later.'))}); saveChats(); await settled(); await SYNC.push(); await settled();
    out.notes = notes(); out.list = (await seal.unseal(JSON.parse(store.get(LS_VAULT)), key)).chats.map(c => c.id); out.onServer = Object.keys(server.chats).sort();
    refuse = () => false; saveChats(); await settled();
    out.after = Object.keys(notes().sig).sort();
  `, { preload: ACCOUNT });
  assert.deepEqual(sealed.list, ['chat-sealed'], 'the encrypted copy is the one from before');
  assert.deepEqual(sealed.notes.stale && sealed.notes.stale.parts, ['vault']);
  assert.deepEqual(todayDeletes(sealed.notes, sealed.list), [], 'today\'s page, unlocked on these notes, would delete nothing');
  assert.deepEqual(sealed.onServer, ['chat-sealed', 'chat-sealed-new']);
  assert.deepEqual(sealed.after, ['chat-sealed', 'chat-sealed-new']);
});

// Repair, data-loss lens (seed 5169 of test/unit/sync-sim/p1 and the lens's probe B). A chat deleted here while the storage
// refuses the chat list stays in the copy this browser keeps. Seen failing before the cure: once the server had the delete
// the notes forgot it, and at the next start the chat was shown again and the start check took the copy, with no
// signature, for one changed here (p1Tombstone keep), so the push sent it up again: deleted on no device ({here: [chat-x,
// chat-y], onServer: [chat-x, chat-y]}). A delete still waiting in the notes was shown again the same way, and what the
// person wrote into it was then removed with it.
test('a chat deleted while the storage refuses the chat list is not shown again after a reload and stays deleted on the server, also while its delete still waits', LIMIT, () => {
  const first = page(`
    app.chats = [${JSON.stringify(chat('chat-x', 'Delete me.'))}, ${JSON.stringify(chat('chat-y', 'Keep me.'))}]; saveChats();
    await SYNC.init(); await SYNC.push();
    refuse = k => k.endsWith('chats.v1');            // the storage is full: the chat list can no longer be written
    app.chats = app.chats.filter(c => c.id !== 'chat-x'); SYNC.deleted(['chat-x']); saveChats(); await settled();
    await SYNC.push(); await SYNC.pull(); await settled();
    out.deleted = Object.keys(server.deleted); out.kept = chatsHere().map(c => c.id).sort();
    out.store = Object.fromEntries(store); const { bodies: _b, ...rest } = server; out.server = rest;
  `, { preload: ACCOUNT });
  assert.deepEqual(first.deleted, ['chat-x'], 'the delete reached the server');
  assert.deepEqual(first.kept, ['chat-x', 'chat-y'], 'the list this browser keeps still holds it');
  const next = page(`
    app.chats = chatsHere();
    const started = SYNC.init(); out.shown = app.chats.map(c => c.id).sort(); await started;
    await SYNC.push(); await SYNC.pull(); await settled();
    out.here = app.chats.map(c => c.id).sort(); out.onServer = Object.keys(server.chats).sort(); out.deleted = Object.keys(server.deleted);
    out.puts = server.bodies.filter(b => b.where === '/batch').map(b => (b.body.put || []).map(c => c.id)).flat();
  `, { preload: first.store, server: first.server });
  assert.deepEqual(next.shown, ['chat-y'], 'it is not shown again');
  assert.deepEqual(next.here, ['chat-y']);
  assert.deepEqual(next.onServer, ['chat-y'], 'it stays deleted on the server');
  assert.deepEqual(next.puts, [], 'nothing goes up again');
  // The delete has not reached the server yet (the tab was closed first): it is not shown either, and it goes at the start.
  const waits = page(`
    app.chats = [${JSON.stringify(chat('chat-x', 'Delete me.'))}, ${JSON.stringify(chat('chat-y', 'Keep me.'))}]; saveChats();
    await SYNC.init(); await SYNC.push();
    refuse = k => k.endsWith('chats.v1');
    app.chats = app.chats.filter(c => c.id !== 'chat-x'); SYNC.deleted(['chat-x']); saveChats();
    out.store = Object.fromEntries(store); const { bodies: _b, ...rest } = server; out.server = rest;
  `, { preload: ACCOUNT });
  const after = page(`
    app.chats = chatsHere();
    const started = SYNC.init(); out.shown = app.chats.map(c => c.id).sort(); await started;
    await SYNC.push(); await settled();
    out.onServer = Object.keys(server.chats).sort(); out.deleted = Object.keys(server.deleted);
  `, { preload: waits.store, server: waits.server });
  assert.deepEqual(after.shown, ['chat-y'], 'a delete that waits is not shown again');
  assert.deepEqual([after.onServer, after.deleted], [['chat-y'], ['chat-x']], 'and goes up at the start');
});

// Repair, upgrade-limits lens (the way back after a full storage, SYNC-DESIGN 10.1 step 2). While the chat list is behind,
// the copy this browser keeps of a chat is older than the one the tab sent. Seen failing before the cure: the notes named
// the newer copy's signature and a cursor past its revision, so today's page opened on them took the older stored copy for
// a change made here, pulled nothing and sent it whole over the newer one. The notes now name each kept chat as this
// browser keeps it, with a cursor no later than that copy: today's page sees it unchanged and pulls the newer one.
test('while the chat list is behind, the notes name each chat this browser keeps as it keeps it, with a cursor that still brings the newer copy', LIMIT, () => {
  const out = page(`
    app.chats = [${JSON.stringify(chat('chat-a', 'First words.'))}, ${JSON.stringify(chat('chat-b', 'Other.'))}]; saveChats();
    await SYNC.init(); await SYNC.push(); await SYNC.pull();
    const was = server.chats['chat-a'].rev;
    refuse = k => k.endsWith('chats.v1');
    app.chats[0] = { ...app.chats[0], messages: [...app.chats[0].messages, { role: 'user', content: [{ type: 'text', text: 'A LATER MESSAGE' }] }], updatedAt: 9 };
    saveChats(); await SYNC.push(); await SYNC.pull(); await settled();
    const kept = chatsHere().find(c => c.id === 'chat-a'), n = notes();
    out.laterOnServer = JSON.stringify(server.chats['chat-a'].data).includes('A LATER MESSAGE');
    out.keptHasIt = JSON.stringify(kept).includes('A LATER MESSAGE');
    out.namesKept = n.sig['chat-a'] === rules.signature('', kept);
    out.cursorBrings = n.since < server.chats['chat-a'].rev && n.since >= 0;
    out.revKept = n.rev['chat-a'] === was;
    refuse = () => false; saveChats(); await settled();
    out.afterNamesTab = notes().sig['chat-a'] === rules.signature('', app.chats[0]);
  `, { preload: ACCOUNT });
  assert.deepEqual(out, { laterOnServer: true, keptHasIt: false, namesKept: true, cursorBrings: true, revKept: true, afterNamesTab: true });
});

// Repair round 2, data-loss lens (the random histories of test/unit/sync-sim/p1, seed 29908). Seen failing before the cure:
// a delete here met a newer copy on the server (another device wrote into the chat first): the server kept the chat, and
// the fetch that brings it back (changed-after-delete) lived only in the tab. The tab was closed before that fetch, and as
// the pull had already gone past the chat's revision and a reload runs no start check, this browser never showed it again
// ('here' was ['chat-y']), while the server and every other device kept it. The notes keep it to come back (meta.back).
test('a chat whose delete met a newer copy on the server comes back after a reload, also when the tab was closed before it was fetched', LIMIT, () => {
  const first = page(`
    app.chats = [${JSON.stringify(chat('chat-x', 'Delete me.'))}, ${JSON.stringify(chat('chat-y', 'Keep me.'))}]; saveChats();
    await SYNC.init(); await SYNC.push(); await SYNC.pull();
    server.strict = true;
    const was = server.chats['chat-x'].data;                    // another device writes into it
    server.chats['chat-x'] = { rev: ++server.rev, data: { ...was, messages: [...was.messages, { role: 'user', content: [{ type: 'text', text: 'WRITTEN ELSEWHERE' }] }], updatedAt: 5 }, by: 'p1-other' };
    app.chats = app.chats.filter(c => c.id !== 'chat-x'); SYNC.deleted(['chat-x']); saveChats(); await settled();
    failIds = true;                                             // the fetch that would bring it back does not get through
    await SYNC.pull(); await SYNC.push(); await settled();      // the pull goes past the chat (its delete waits), the push meets it
    out.since = notes().since; out.at = server.chats['chat-x'].rev;
    out.here = app.chats.map(c => c.id).sort(); out.onServer = Object.keys(server.chats).sort();
    out.store = Object.fromEntries(store); const { bodies: _b, ...rest } = server; out.server = rest;
  `, { preload: ACCOUNT });
  assert.deepEqual(first.onServer, ['chat-x', 'chat-y'], 'the server kept it: the delete met a newer copy');
  assert.deepEqual(first.here, ['chat-y'], 'the fetch did not get through before the tab was closed');
  assert.ok(first.since >= first.at, 'the cursor is past the chat: a pull does not bring it again');
  const next = page(`
    app.chats = chatsHere();
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();
    const x = app.chats.find(c => c.id === 'chat-x');
    out.here = app.chats.map(c => c.id).sort(); out.text = !!x && JSON.stringify(x).includes('WRITTEN ELSEWHERE');
    out.back = notes().back || {}; out.deleted = Object.keys(server.deleted);
  `, { preload: first.store, server: first.server });
  assert.deepEqual(next.here, ['chat-x', 'chat-y'], 'it comes back after the reload');
  assert.equal(next.text, true, 'as the server has it');
  assert.deepEqual(next.back, {}, 'and the notes no longer keep it to come back');
  assert.deepEqual(next.deleted, [], 'nothing was deleted on the server');
});

// Repair round 2, data-loss lens (the random histories of test/unit/sync-sim/p1, seed 24624). Seen failing before the cure
// (the server kept the chat pinned, this browser unpinned): a write whose answer never came came back with the next pull as
// this tab's own, and the notes took its revision beside the signature of the copy before that write; the person had
// undone the change here meanwhile, so the copy here looked synced and its unpin never went up. Now it goes up.
test('a write whose answer was lost, and the change undone here before the next round: what is here still reaches the server', LIMIT, () => {
  const out = page(`
    app.chats = [{ ...${JSON.stringify(chat('chat-p', 'Pin me.'))}, pinned: false }]; saveChats();
    await SYNC.init(); await SYNC.push(); await SYNC.pull();
    server.strict = true;
    app.chats[0] = { ...app.chats[0], pinned: true }; saveChats();
    loseNext = true;                                            // the server takes it; its answer never comes
    await SYNC.push(); await settled();
    out.pinnedOnServer = server.chats['chat-p'].data.pinned === true;
    app.chats[0] = { ...app.chats[0], pinned: false }; saveChats();   // the person unpins it again
    await SYNC.push(); await SYNC.pull(); await SYNC.push(); await settled();
    out.server = !!server.chats['chat-p'].data.pinned; out.here = !!app.chats[0].pinned;
  `, { preload: ACCOUNT });
  assert.equal(out.pinnedOnServer, true, 'the write reached the server');
  assert.deepEqual([out.server, out.here], [false, false], 'the server has the chat as it is here');
});

// Run F (the random histories of test/unit/sync-sim/p1, seed 75406). Seen failing on a730b65: the delete went up a second
// time (dels ['chat-x', 'chat-x']) and the chat stayed deleted on the server ({onServer: ['chat-y', 'chat-z']}). The person
// deleted a chat here and the server took the delete; the server was then put back from a backup that holds the chat as
// this tab wrote it, and this tab's cursor was still below that write (an edit box open in another chat kept it there).
// The next pull brought the chat as this tab's own write ('same'); as it was deleted in this tab, the delete went again,
// over whatever another device had written into it since the first delete. A delete the server took is done: the echo of
// such a write can only come from a server put back, and the chat is fetched and shown again, as the server has it.
test('a delete the server took is not sent again when the server is put back to a copy this tab wrote: the chat comes back', LIMIT, () => {
  const out = page(`
    app.chats = [${JSON.stringify(chat('chat-x', 'Delete me.'))}, ${JSON.stringify(chat('chat-y', 'Keep me.'))}, ${JSON.stringify(chat('chat-z', 'Edit me.'))}]; saveChats();
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();
    const z = server.chats['chat-z'].data;                      // another device writes into chat-z while its edit box is open here
    server.chats['chat-z'] = { rev: ++server.rev, data: { ...z, title: 'Renamed elsewhere', updatedAt: 5 }, by: 'p1-other' };
    app.busy.add({ id: 'chat-z', why: 'edit' });
    await SYNC.pull(); await settled();                         // chat-z waits: the cursor stays below it
    app.chats[0] = { ...app.chats[0], title: 'Renamed here', updatedAt: 6 }; saveChats();
    await SYNC.push(); await settled();                         // this tab writes chat-x above the cursor
    const backup = JSON.parse(JSON.stringify({ chats: server.chats, deleted: server.deleted, rev: server.rev }));
    app.chats = app.chats.filter(c => c.id !== 'chat-x'); SYNC.deleted(['chat-x']); saveChats(); await settled();
    await SYNC.push(); await settled();
    out.takenFirst = !!server.deleted['chat-x'];
    Object.assign(server, backup, { boot: 'b2' });              // the server is put back from the backup, and starts again
    await SYNC.pull(); await SYNC.push(); await settled();
    out.dels = server.bodies.filter(b => b.where === '/batch').flatMap(b => b.body.del || []);
    out.onServer = Object.keys(server.chats).sort();
    out.here = app.chats.map(c => c.id).sort();
    const x = app.chats.find(c => c.id === 'chat-x'); out.title = x && x.title;
  `, { preload: ACCOUNT });
  assert.equal(out.takenFirst, true, 'the server took the delete');
  assert.deepEqual(out.dels, ['chat-x'], 'the delete went once');
  assert.deepEqual(out.onServer, ['chat-x', 'chat-y', 'chat-z'], 'the chat the restore brought back stays on the server');
  assert.deepEqual([out.here, out.title], [['chat-x', 'chat-y', 'chat-z'], 'Renamed here'], 'and comes back here, as the server has it');
});

// Run F (the note of run E's last repair, next to seed 29908). Seen failing on a730b65 ({here: [['chat-old', 2]]}, the
// notes kept nothing to come back): the start check on notes marked stale found a chat on the server's list that the copy
// in this browser had lost, at most the cursor, and fetched it; that fetch did not get through, and the tab was closed.
// The start check had taken the stale mark away, so the next load ran none, and the pull, past the chat already, never
// brought it again. The notes now keep it to come back (meta.back) until the server's answer for it is taken. The copy in
// this browser is written here as a store that lost a chat leaves it (two tabs of one browser can; the histories of
// test/unit/sync-sim/p1 never reached it, as the engine's own notes name only the chats the stored list holds).
test('a chat the start check fetches because this browser lost it comes back after a reload, also when the tab was closed before the fetch', LIMIT, async () => {
  const old = chat('chat-old', 'First.'), lost = chat('chat-lost', 'Lost here.');
  const { signature } = await import(pathToFileURL(path.join(APP, 'core/sync-rules.js')).href);
  const notes0 = { pv: 1, boot: 'b1', since: 3, set: '', proj: '', del: {}, rev: { 'chat-old': 1, 'chat-lost': 2 },
    sig: { 'chat-old': signature('', old), 'chat-lost': signature('', lost) }, stale: { at: 1, parts: ['chats'] } };
  const first = page(`
    app.chats = chatsHere();
    failIds = true;                                             // the fetch the start check asks for does not get through
    await SYNC.init(); await SYNC.push(); await settled();
    out.here = app.chats.map(c => c.id).sort(); out.stale = notes().stale; out.back = notes().back;
    out.store = Object.fromEntries(store); const { bodies: _b, ...rest } = server; out.server = rest;
  `, { preload: { ...ACCOUNT, [K('chats.v1')]: JSON.stringify([old]), [K('sync.v1')]: JSON.stringify(notes0) },
    server: { rev: 3, chats: { 'chat-old': { rev: 1, data: old }, 'chat-lost': { rev: 2, data: lost } } } });
  assert.deepEqual(first.here, ['chat-old'], 'the fetch did not get through before the tab was closed');
  assert.equal(first.stale, undefined, 'the start check ran: the notes are no longer marked stale');
  const next = page(`
    app.chats = chatsHere();
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();
    out.here = app.chats.map(c => [c.id, c.messages.length]).sort(); out.back = notes().back || {};
    out.dels = server.bodies.filter(b => b.where === '/batch').map(b => b.body.del || []).flat();
  `, { preload: first.store, server: first.server });
  assert.deepEqual(next.here, [['chat-lost', 2], ['chat-old', 2]], 'it comes back after the reload, as the server has it');
  assert.deepEqual(next.back, {}, 'and the notes no longer keep it to come back');
  assert.deepEqual(next.dels, [], 'nothing was deleted on the server');
});

// Run F's closing check (the random history 97466 of test/unit/sync-sim/p1), in the engine. Seen failing on 615d08a: the
// start check after the restore noted the backup's revision (4) for the copy here, which never took it, and fetched
// nothing; the copy here lacked 'Task answer one.', and as that chat stayed on the list of copies that wait, nothing this
// tab wrote into it went up again (unsent 1). An edit box is open here while another device writes the chat twice; this tab
// passes over both, its cursor going past the first. The server is then put back from a backup taken between the two writes.
// The revision on the list is newer than the one this device last took: the copy is fetched and merged instead.
const holding = `const { holdChat } = await import(${JSON.stringify(pathToFileURL(path.join(APP, 'core/app.js')).href)});
    const said = t => ({ role: 'assistant', content: text(t) }), text = t => [{ type: 'text', text: t }];
    const textsOf = c => c.messages.map(m => m.content[0].text);
    app.chats = [${JSON.stringify(chat('chat-x', 'Hello.'))}]; saveChats();
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();
    const release = holdChat('chat-x', 'edit');                // an edit box is open in the chat here
    const writeElsewhere = (t, at) => { const x = server.chats['chat-x'].data;
      server.chats['chat-x'] = { rev: ++server.rev, data: { ...x, messages: [...x.messages, said(t)], updatedAt: at }, by: 'p1-other' }; };
    writeElsewhere('Task answer one.', 5); await SYNC.pull(); await settled();
    const backup = JSON.parse(JSON.stringify({ chats: server.chats, deleted: server.deleted, rev: server.rev }));
    writeElsewhere('Task answer two.', 6); await SYNC.pull(); await settled();
    out.passedOver = notes().since >= backup.chats['chat-x'].rev && notes().rev['chat-x'] < backup.chats['chat-x'].rev;
    Object.assign(server, backup, { boot: 'b2' });              // the server is put back from the backup, and starts again
    await SYNC.pull(); await settled();
    release(); await settled();`;
test('a busy chat passed over twice, the server put back between the two writes: the copy here gets what the other device wrote, and the edit made here goes up', LIMIT, () => {
  const out = page(`
    ${holding}
    await SYNC.pull(); await SYNC.push(); await settled();
    out.here = textsOf(app.chats.find(c => c.id === 'chat-x')); out.server = textsOf(server.chats['chat-x'].data);
    const i = app.chats.findIndex(c => c.id === 'chat-x');
    app.chats[i] = { ...app.chats[i], messages: [...app.chats[i].messages, { role: 'user', content: text('New here.') }], updatedAt: 9 }; saveChats();
    await SYNC.push(); await settled();
    out.after = textsOf(server.chats['chat-x'].data); out.unsent = SYNC.status().unsent.chats;
  `, { preload: ACCOUNT, server: { strict: true } });
  assert.equal(out.passedOver, true, 'the cursor went past the first write, which the copy here never took');
  assert.deepEqual(out.here, out.server, 'the copy here is the server copy');
  assert.ok(out.here.includes('Task answer one.'), 'with what the other device wrote');
  assert.ok(out.after.includes('Task answer one.') && out.after.includes('New here.'), 'the server keeps both');
  assert.equal(out.unsent, 0, 'nothing waits to go up');
});

// The same history, with the tab closed after the edit made here (seen failing on 615d08a: the server ended with
// ['Hello.', 'Noted: chat-x', 'New here.']; 'Task answer one.', written by the other device, was gone on every device).
test('a busy chat passed over twice, the server put back between the two writes, then a reload: what the other device wrote stays on the server', LIMIT, () => {
  const first = page(`
    ${holding}
    const i = app.chats.findIndex(c => c.id === 'chat-x');
    app.chats[i] = { ...app.chats[i], messages: [...app.chats[i].messages, { role: 'user', content: text('New here.') }], updatedAt: 9 }; saveChats();
    await SYNC.push(); await settled();
    out.store = Object.fromEntries(store); const { bodies: _b, ...rest } = server; out.server = rest;
  `, { preload: ACCOUNT, server: { strict: true } });
  const next = page(`
    app.chats = chatsHere();
    await SYNC.init(); await SYNC.pull(); await SYNC.push(); await settled();
    const textsOf = c => c.messages.map(m => m.content[0].text);
    out.server = textsOf(server.chats['chat-x'].data); out.here = textsOf(app.chats.find(c => c.id === 'chat-x'));
  `, { preload: first.store, server: first.server });
  assert.ok(next.server.includes('Task answer one.') && next.server.includes('New here.'), 'the server keeps both');
  assert.deepEqual(next.here, next.server, 'and so does the copy here');
});

// The same family with a backup taken before the other device's write (the list has the chat at the revision this device
// last took). Seen failing on 615d08a: {server: ['Hello.', 'Noted: chat-x'], unsent: 1}: the copy that waited for the edit
// box was gone with the restore, nothing could bring it again, and the chat stayed on the list of copies that wait, so
// what was written here never went up while the tab was open. Such a copy no longer waits after the start check.
test('a busy chat passed over once, the server put back to a backup from before that write: the edit made here goes up once the box closes', LIMIT, () => {
  const out = page(`
    const { holdChat } = await import(${JSON.stringify(pathToFileURL(path.join(APP, 'core/app.js')).href)});
    const said = t => ({ role: 'assistant', content: text(t) }), text = t => [{ type: 'text', text: t }];
    const textsOf = c => c.messages.map(m => m.content[0].text);
    app.chats = [${JSON.stringify(chat('chat-x', 'Hello.'))}]; saveChats();
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();
    const backup = JSON.parse(JSON.stringify({ chats: server.chats, deleted: server.deleted, rev: server.rev }));
    const release = holdChat('chat-x', 'edit');
    const x = server.chats['chat-x'].data;
    server.chats['chat-x'] = { rev: ++server.rev, data: { ...x, messages: [...x.messages, said('Task answer one.')], updatedAt: 5 }, by: 'p1-other' };
    await SYNC.pull(); await settled();                         // passed over: the chat is busy here
    Object.assign(server, backup, { boot: 'b2' });              // the server is put back to the backup, and starts again
    await SYNC.pull(); await settled();
    release(); await settled();
    const i = app.chats.findIndex(c => c.id === 'chat-x');
    app.chats[i] = { ...app.chats[i], messages: [...app.chats[i].messages, { role: 'user', content: text('New here.') }], updatedAt: 9 }; saveChats();
    await SYNC.push(); await settled();
    out.server = textsOf(server.chats['chat-x'].data); out.unsent = SYNC.status().unsent.chats;
  `, { preload: ACCOUNT, server: { strict: true } });
  assert.deepEqual([out.server, out.unsent], [['Hello.', 'Noted: chat-x', 'New here.'], 0], 'what was written here is on the server');
});

// Run F's closing check, next to seed 75406: the same re-delete, reached through a lost answer. Seen failing on 615d08a:
// dels ['chat-x', 'chat-x'], and the chat the restore brought back was gone from the server ({onServer: ['chat-y',
// 'chat-z']}). The server took the delete but its answer never came; the next round's pull brought the tombstone, which
// cleared the delete from the notes but not from this tab's list of its deletes. The server was then put back from a backup
// that holds the chat as this tab wrote it, with the cursor below that write: the pull brought it as this tab's own write,
// and the delete went once more, over what another device may have written into it since. A tombstone taken is a delete
// done, here as in the notes.
test('a delete whose answer was lost, its tombstone pulled, then the server put back to a copy this tab wrote: the delete is not sent again', LIMIT, () => {
  const out = page(`
    app.chats = [${JSON.stringify(chat('chat-x', 'Delete me.'))}, ${JSON.stringify(chat('chat-y', 'Keep me.'))}, ${JSON.stringify(chat('chat-z', 'Edit me.'))}]; saveChats();
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();
    const z = server.chats['chat-z'].data;                      // another device writes into chat-z while its edit box is open here
    server.chats['chat-z'] = { rev: ++server.rev, data: { ...z, title: 'Renamed elsewhere', updatedAt: 5 }, by: 'p1-other' };
    app.busy.add({ id: 'chat-z', why: 'edit' });
    await SYNC.pull(); await settled();                         // chat-z waits: the cursor stays below it
    app.chats[0] = { ...app.chats[0], title: 'Renamed here', updatedAt: 6 }; saveChats();
    await SYNC.push(); await settled();                         // this tab writes chat-x above the cursor
    const backup = JSON.parse(JSON.stringify({ chats: server.chats, deleted: server.deleted, rev: server.rev }));
    app.chats = app.chats.filter(c => c.id !== 'chat-x'); SYNC.deleted(['chat-x']); saveChats(); await settled();
    loseNext = true;                                            // the server takes the delete; its answer never comes
    await SYNC.push(); await settled();
    out.takenFirst = !!server.deleted['chat-x'];
    await SYNC.push(); await settled();                         // the next round: its pull brings the tombstone
    out.delAfterTomb = Object.keys(notes().del || {});
    Object.assign(server, backup, { boot: 'b2' });              // the server is put back from the backup, and starts again
    await SYNC.pull(); await SYNC.push(); await settled();
    out.dels = server.bodies.filter(b => b.where === '/batch').flatMap(b => b.body.del || []);
    out.onServer = Object.keys(server.chats).sort();
    out.here = app.chats.map(c => c.id).sort();
  `, { preload: ACCOUNT });
  assert.equal(out.takenFirst, true, 'the server took the delete');
  assert.deepEqual(out.delAfterTomb, [], 'the tombstone ended the delete in the notes');
  assert.deepEqual(out.dels, ['chat-x'], 'the delete went once');
  assert.deepEqual(out.onServer, ['chat-x', 'chat-y', 'chat-z'], 'the chat the restore brought back stays on the server');
  assert.deepEqual(out.here, ['chat-x', 'chat-y', 'chat-z'], 'and comes back here');
});

// Run F's closing check, next to the test above (a chat this browser lost, kept in the notes to come back). Seen failing on
// 615d08a: nothing went up ({server: 'About chat-old'}), and the line went from ok to offline at every round. The server
// cannot read that chat's record (a read the disk refuses fails the request: 500 for every ids= that names it). The fetch
// of it threw, the pull part of the round failed with it, and no round of this device reached its push, also after a
// reload, as the notes keep the chat to come back. A fetch the server refuses no longer stops the round: those chats wait
// for the next round, and the chats this browser lost are asked for in requests of their own, so that what changed here is
// fetched, merged and sent all the same.
test('a chat this browser lost whose record the server cannot read keeps no round from sending what changed here, and comes back once it can be read', LIMIT, async () => {
  const old = chat('chat-old', 'First.'), lost = chat('chat-lost', 'Lost here.');
  const { signature } = await import(pathToFileURL(path.join(APP, 'core/sync-rules.js')).href);
  const notes0 = { pv: 1, boot: 'b1', since: 3, set: '', proj: '', del: {}, rev: { 'chat-old': 1, 'chat-lost': 2 },
    sig: { 'chat-old': signature('', old), 'chat-lost': signature('', lost) }, stale: { at: 1, parts: ['chats'] } };
  const unreadable = `let unreadable = true; const f0 = globalThis.fetch;
    globalThis.fetch = async (to, o) => unreadable && /[?&]ids=[^&]*chat-lost/.test(String(to))
      ? new Response('{"error":"Server error"}', { status: 500, headers: { 'content-type': 'application/json' } }) : f0(to, o);
    const states = [], text = t => [{ type: 'text', text: t }]; on('sync-state-changed', s => states.push(s));`;
  const first = page(`
    ${unreadable}
    app.chats = chatsHere().map(c => ({ ...c, messages: [...c.messages, { role: 'user', content: text('Written offline.') }], updatedAt: 2 }));
    await SYNC.init(); await SYNC.push(); await settled();             // the start check fetches chat-old (changed here) and chat-lost
    out.offline = JSON.stringify(server.chats['chat-old'].data).includes('Written offline.'); out.last = states[states.length - 1]; out.back = notes().back || {};
    out.store = Object.fromEntries(store); const { bodies: _b, ...rest } = server; out.server = rest;
  `, { preload: { ...ACCOUNT, [K('chats.v1')]: JSON.stringify([old]), [K('sync.v1')]: JSON.stringify(notes0) },
    server: { rev: 3, chats: { 'chat-old': { rev: 1, data: old }, 'chat-lost': { rev: 2, data: lost } } } });
  assert.deepEqual([first.offline, first.last], [true, 'ok'], 'the change made here offline was merged and went up, and the round ended well');
  assert.deepEqual(Object.keys(first.back), ['chat-lost'], 'the chat that could not be fetched is still kept to come back');
  const next = page(`
    ${unreadable}
    app.chats = chatsHere();
    await SYNC.init(); await SYNC.pull(); await settled();
    const i = app.chats.findIndex(c => c.id === 'chat-old');
    app.chats[i] = { ...app.chats[i], title: 'Renamed here', updatedAt: 9 }; saveChats();
    for (let k = 0; k < 3; k++) { await SYNC.push(); await settled(); }
    out.title = server.chats['chat-old'].data.title; out.offline = states.includes('offline'); out.unsent = SYNC.status().unsent.chats;
    unreadable = false;                                                                        // the server can read it again
    await SYNC.pull(); await SYNC.push(); await settled();
    out.here = app.chats.map(c => c.id).sort(); out.back = notes().back || {};
  `, { preload: first.store, server: first.server });
  assert.deepEqual([next.title, next.offline, next.unsent], ['Renamed here', false, 0], 'after a reload too, what changed here goes up');
  assert.deepEqual([next.here, next.back], [['chat-lost', 'chat-old'], {}], 'and the lost chat comes back once the server can read it');
});

// With the cure above, the guard of what it lets through: a chat the start check fetches to merge first (the server went
// back from a backup while the copy in this browser is older than the one the notes say went up, p1Start row 1) whose
// record the server cannot read is not sent in place of the merge. The proposed cure of the closing check (the round goes
// on past a refused fetch, nothing more) was seen failing it: the older copy went up on the server's revision and
// replaced the server's copy ({kept: false}). It now waits, and is merged and sent once the server can read it.
test('a chat whose fetch to merge first the server refuses waits for that merge: its older copy here does not replace the server\'s', LIMIT, async () => {
  const older = chat('chat-a', 'Asked here.'), newer = { ...older, messages: [...older.messages, { role: 'user', content: text('Written later.') }] };
  const onServer = { ...older, messages: [...older.messages, { role: 'assistant', content: text('Kept by the backup.') }] };
  const { signature } = await import(pathToFileURL(path.join(APP, 'core/sync-rules.js')).href);
  const notes0 = { pv: 1, boot: 'b1', since: 5, set: '', proj: '', del: {}, rev: { 'chat-a': 5 }, sig: { 'chat-a': signature('', newer) }, stale: { at: 1, parts: ['chats'] } };
  const out = page(`
    let unreadable = true; const f0 = globalThis.fetch;
    globalThis.fetch = async (to, o) => unreadable && /[?&]ids=[^&]*chat-a/.test(String(to))
      ? new Response('{"error":"Server error"}', { status: 500, headers: { 'content-type': 'application/json' } }) : f0(to, o);
    const textOf = () => JSON.stringify(server.chats['chat-a'].data);
    app.chats = chatsHere();
    await SYNC.init(); await SYNC.push(); await settled();
    out.kept = textOf().includes('Kept by the backup.'); out.unsent = SYNC.status().unsent.chats;
    unreadable = false;                                                                        // the server can read it again
    await SYNC.pull(); await SYNC.push(); await settled();
    out.after = textOf().includes('Kept by the backup.') && textOf().includes('Asked here.');
    out.here = JSON.stringify(app.chats[0]).includes('Kept by the backup.');
  `, { preload: { ...ACCOUNT, [K('chats.v1')]: JSON.stringify([older]), [K('sync.v1')]: JSON.stringify(notes0) },
    server: { rev: 3, strict: true, chats: { 'chat-a': { rev: 3, data: onServer } } } });
  assert.deepEqual([out.kept, out.unsent], [true, 1], 'the server keeps its copy, and the chat waits here as not on the server yet');
  assert.deepEqual([out.after, out.here], [true, true], 'once it can be read, the two are merged, here and on the server');
});

// Found by the run of this repair over fresh histories (test/unit/sync-sim/p1, seed 107580), the settings' form of the
// lost answer above (seed 24624, a chat). Seen failing on 615d08a and on a730b65: the server kept 'high' and this browser
// 'low' for good ({server: 'high', here: 'low'}). A change of the settings reached the server but its answer never came
// (the connection dropped, or the server stopped right after it wrote); the person set it back before the next round. The
// next pull brought the server's copy as this tab's own write, and the notes took its revision beside the signature of
// the copy before that write, so the settings here looked synced and went up no more, while every other device took the
// server's. They now count as changed here, as a chat does, and go up once more. The projects follow the same rule.
const losing = path => `let lose = false; const f0 = globalThis.fetch;
    globalThis.fetch = async (to, o = {}) => { const r = await f0(to, o); if (lose && o.method === 'PUT' && String(to) === '/api${path}') { lose = false; throw new TypeError('Failed to fetch'); } return r; };`;
test('a change of the settings whose answer was lost, set back here before the next round: the settings here reach the server', LIMIT, () => {
  const out = page(`
    ${losing('/settings')}
    S.effort = 'low'; saveSettings();
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();
    S.effort = 'high'; saveSettings(); lose = true;              // the server takes it; its answer never comes
    await SYNC.push(); await settled();
    out.took = server.settings.data.effort;
    S.effort = 'low'; saveSettings();                            // the person sets it back
    await SYNC.push(); await SYNC.pull(); await SYNC.push(); await settled();
    out.server = server.settings.data.effort; out.here = S.effort;
  `, { preload: ACCOUNT });
  assert.equal(out.took, 'high', 'the change reached the server');
  assert.deepEqual([out.server, out.here], ['low', 'low'], 'the server has the settings as they are here');
});
test('a change of the projects whose answer was lost, undone here before the next round: the projects here reach the server', LIMIT, () => {
  const out = page(`
    ${losing('/projects')}
    await SYNC.init(); await SYNC.push(); await SYNC.pull(); await settled();
    app.projects = [{ id: 'proj-trip', name: 'Trip', instructions: '', files: [], kb: [] }]; saveProjects(); lose = true;
    await SYNC.push(); await settled();
    out.took = JSON.stringify(server.projects.data).includes('proj-trip');
    app.projects = []; saveProjects();                           // the person removes it again
    await SYNC.push(); await SYNC.pull(); await SYNC.push(); await settled();
    out.server = JSON.stringify(server.projects.data).includes('proj-trip'); out.here = app.projects.length;
  `, { preload: ACCOUNT });
  assert.equal(out.took, true, 'the change reached the server');
  assert.deepEqual([out.server, out.here], [false, 0], 'the server has the projects as they are here');
});
