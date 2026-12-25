'use strict';
// What a device holds that never reached the server is not lost when it leaves the account's sync (SYNC-DESIGN 5.9,
// 6.4, 6.6; local-copy-dropped-unsynced): here, when another device turns encryption on while this one holds a chat it
// wrote offline. With a Sleutel of its own (see lib.js), of this checkout or of the one SYNC_REPO names:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-signout.test.js
//
// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step L3a), and on the branch before the
// cure (at 01dbc7c) for the same reason:
//   'B writes offline while A turns on encryption ...' failed with "B keeps its chat while it asks" (B held only the
//   shared chat): today's relock emptied B's chats and vault before the unlock dialog, so the chat written offline never
//   reached the server (agents/1/t7-lockother.js).
// Devices A (a) and B (b) of one person. Every value is made up.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, a, b, repo;
const PASS = 'correct horse battery staple';
before(async () => { repo = probe.repoUnderTest(); app = await stack({ repo }); a = await open(app); b = await open(app); });
after(async () => { for (const u of [b, a]) if (u) await u.close(); if (app) await app.stop(); await done(); });

async function until(what, see, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
const round = u => u.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
const SYNC_ROUTES = /\/api\/(sync|settings|projects|batch)\b/;
const titles = u => u.sl(() => window.__sl.app.chats.filter(c => !c.private).map(c => c.title).sort());
const chatOf = (id, title, text, at = Date.now()) => ({ id, title, pinned: false, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text }] }] });
const addChats = (u, list) => u.sl(list => { const sl = window.__sl; sl.app.chats.unshift(...list); sl.saveChats(); sl.renderAll(); }, list);
const serverLock = async () => { const s = await probe.settingsOnServer(app); return s && s.lock && s.lock.salt ? s.lock.salt : ''; };
// The chats on the server, opened with the passphrase: id, whether it was sealed, and its title.
async function serverChats() {
  const copy = await probe.serverCopy(app), lock = copy.settings && copy.settings.data && copy.settings.data.lock;
  const seal = await import(pathToFileURL(path.join(repo, 'web', 'app', 'core', 'seal.js')).href), key = lock ? await seal.deriveKey(PASS, lock.salt) : null;
  const out = [];
  for (const c of copy.chats) out.push([c.id, !!c.data.enc, c.data.enc ? (await seal.unseal(c.data.enc, key)).title : c.data.title]);
  return out.sort();
}

test('B writes offline while A turns on encryption: after the passphrase the chat is on the server, sealed', async () => {
  await addChats(a, [chatOf('shared-chat-1', 'Shared chat', 'hello from A')]);
  await round(a);
  await until('the shared chat on B', async () => { await round(b); return (await titles(b)).includes('Shared chat'); });
  // B goes offline and writes a chat there.
  await b.page.route(SYNC_ROUTES, r => r.abort());
  await addChats(b, [chatOf('only-on-b-1', 'Written on B while offline', 'zq-only-on-b: important text')]);
  // A turns encryption on.
  await a.sl(() => window.__sl.openSettingsTab('security'));
  await a.page.click('#lockRow button.btn-primary');
  await a.page.fill('#ed-p1', PASS); await a.page.fill('#ed-p2', PASS);
  await a.page.click('#edSave');
  await a.page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 30000 });
  await a.sl(() => document.getElementById('settings').close());
  await round(a);
  const salt = await serverLock();
  assert.ok(salt, 'the lock on the server');
  // B is back: it asks for the passphrase, and keeps what it holds meanwhile.
  await b.page.unroute(SYNC_ROUTES);
  await until('the passphrase asked on B', async () => { await b.sl(() => window.__sl.sync.pull()); return b.sl(() => document.getElementById('unlock').open); });
  assert.deepEqual(await titles(b), ['Shared chat', 'Written on B while offline'], 'B keeps its chat while it asks');
  assert.equal((await serverChats()).some(([id]) => id === 'only-on-b-1'), false, 'and sends nothing before the passphrase');
  await b.page.fill('#ulPass', PASS); await b.page.click('#ulGo');
  await b.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
  await until('the chat of B on the server, sealed', async () => { await round(b); return (await serverChats()).some(([id, sealed]) => id === 'only-on-b-1' && sealed); });
  assert.deepEqual(await serverChats(), [['only-on-b-1', true, 'Written on B while offline'], ['shared-chat-1', true, 'Shared chat']]);
  assert.deepEqual({ lock: await b.sl(() => window.__sl.S.lock && window.__sl.S.lock.salt), server: await serverLock(), titles: await titles(b) },
    { lock: salt, server: salt, titles: ['Shared chat', 'Written on B while offline'] });
  await until('the chat of B on A', async () => { await round(a); return (await titles(a)).includes('Written on B while offline'); });
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual([real(a.errors), real(b.errors)], [[], []]);
});
