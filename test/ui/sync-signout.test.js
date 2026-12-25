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
// Seen failing against OLD (step A1), Sign out while a chat is not on the server (agents/1/t8-signout.js):
//   'local-copy-dropped-unsynced: ...' and 'Download them first ...' both failed with "waited 30 s for the question
//   of what is not on the server": today's Sign out pushed, ignored that the push failed, and forgot this browser's copy
//   at once, so the chat written while the server could not be reached was gone, here and everywhere.
// Devices A (a) and B (b) of one person, and C (c) for Sign out. Every value is made up.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, a, b, repo, other;
const PASS = 'correct horse battery staple';
before(async () => { repo = probe.repoUnderTest(); app = await stack({ repo }); a = await open(app); b = await open(app); });
after(async () => { for (const u of [b, a]) if (u) await u.close(); for (const x of [app, other]) if (x) await x.stop(); await done(); });
// The tests of Sign out have a Sleutel of their own, so that their chats are not among those the test of encryption
// counts, and the deleted chats nobody encrypted are not in its trash.
const signOutStack = async () => other || (other = await stack({ repo }));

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

// Sign out: Settings › Account › Sign out, and Yes to its first question.
async function signOutAsked(u) {
  await u.sl(() => window.__sl.openSettingsTab('account'));
  await u.page.click('#signOut');
  await u.page.waitForSelector('#confirm[open]');
  assert.deepEqual(await u.page.evaluate(() => [document.getElementById('cfTitle').textContent, document.getElementById('cfYes').textContent]), ['Sign out?', 'Sign out']);
  await u.page.click('#cfYes');
}
// The question of what is not on the server, once it is asked: its title, text and buttons.
async function unsentAsked(u) {
  await until('the question of what is not on the server', () => u.page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Not everything is on the server').catch(() => false));
  return u.page.evaluate(() => ({ text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent, red: document.getElementById('cfYes').classList.contains('btn-danger-solid'),
    alt: document.getElementById('cfAlt').hidden ? null : document.getElementById('cfAlt').textContent, no: document.getElementById('cfNo').textContent }));
}
// Changed with the repair of the no-function-lost lens (a nit): one change is 'it' on the buttons as well, where they said
// 'Sign out and remove them' and 'Download them first' under a text about one change.
const ASKED = n => ({ text: `${n === 1 ? '1 change is' : `${n} changes are`} not on the server yet (the server cannot be reached). Signing out removes ${n === 1 ? 'it' : 'them'} from this browser.`,
  yes: n === 1 ? 'Sign out and remove it' : 'Sign out and remove them', red: true, alt: n === 1 ? 'Download it first' : 'Download them first', no: 'Stay signed in' });
const API = /\/api\//;
const keysOf = u => u.page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('sleutel.u.') || k === 'sleutel.account'));

test('local-copy-dropped-unsynced: the API unreachable, write a chat, sign out: a question with the count; Stay signed in keeps it and it is sent when the API is back; Sign out and remove them removes it', async () => {
  const app = await signOutStack(), c = await open(app);
  try {
    await addChats(c, [chatOf('signout-synced-1', 'Synced chat', 'hello')]);
    await until('the synced chat on the server', async () => { await round(c); return !!(await probe.chatOnServer(app, 'signout-synced-1')); });
    // The server can no longer be reached; a chat is written meanwhile.
    await c.page.route(API, r => r.abort());
    await addChats(c, [chatOf('signout-unsent-1', 'Not on the server yet', 'zq-important text')]);
    await signOutAsked(c);
    assert.deepEqual(await unsentAsked(c), ASKED(1));
    // Stay signed in: nothing goes.
    await c.page.click('#cfNo');
    assert.equal(await c.page.evaluate(() => localStorage.getItem('sleutel.account')), app.email, 'still signed in');
    assert.deepEqual(await titles(c), ['Not on the server yet', 'Synced chat']);
    // The server is back: the chat goes up.
    await c.page.unroute(API);
    await until('the chat written while the server could not be reached, on the server', async () => { await round(c); return !!(await probe.chatOnServer(app, 'signout-unsent-1')); });
    // Again out of reach, another chat, and this time Sign out and remove them.
    await c.page.route(API, r => r.abort());
    await addChats(c, [chatOf('signout-unsent-2', 'Also not on the server', 'zq-removed with the sign-out')]);
    await signOutAsked(c);
    assert.deepEqual(await unsentAsked(c), ASKED(1));
    const gone = c.page.waitForURL(/\/cdn-cgi\/access\/logout$/);
    await c.page.click('#cfYes'); await gone;
    assert.deepEqual(await keysOf(c), [], 'this browser forgot the account and its copy');
    await c.page.unroute(API);
    assert.equal(await probe.chatOnServer(app, 'signout-unsent-2'), null, 'what was removed never reached the server');
    assert.ok(await probe.chatOnServer(app, 'signout-unsent-1'), 'what was sent stays there');
  } finally { await c.close(); }
});

test('Download them first gives the backup file and asks again', async () => {
  const app = await signOutStack(), c = await open(app);
  try {
    await c.page.route(API, r => r.abort());
    await addChats(c, [chatOf('signout-unsent-3', 'Only in this browser', 'zq-kept in the backup file')]);
    await signOutAsked(c);
    assert.deepEqual(await unsentAsked(c), ASKED(1));
    const got = c.page.waitForEvent('download');
    await c.page.click('#cfAlt');
    const file = await got, name = file.suggestedFilename();
    assert.match(name, /^sleutel-chats-\d{4}-\d{2}-\d{2}\.json$/, 'the file of Export chats');
    const data = JSON.parse(require('fs').readFileSync(await file.path(), 'utf8'));
    assert.ok(data.chats.some(x => x.id === 'signout-unsent-3' && JSON.stringify(x.messages).includes('zq-kept in the backup file')), 'the chat that is not on the server is in it');
    // Then the question again; Stay signed in keeps everything, and once the server is back the chat goes up.
    assert.deepEqual(await unsentAsked(c), ASKED(1));
    await c.page.click('#cfNo');
    assert.equal(await c.page.evaluate(() => localStorage.getItem('sleutel.account')), app.email);
    await c.page.unroute(API);
    await until('the chat on the server', async () => { await round(c); return !!(await probe.chatOnServer(app, 'signout-unsent-3')); });
  } finally { await c.close(); }
});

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

// Repair, no-function-lost lens (probe 'status'). Seen failing on the branch before the repair: a project file whose upload
// failed was marked 'only on this device' by features/kb.js, but the sync line said "Everything is on the server", and Sign
// out asked only its first question and removed it with the browser's copy. It now counts as a change not on the server:
// the line says so, Sign out asks, and the file goes up after the next round that ends well. Since the second repair it
// waits before it is tried again (the test below); once sync works again after the server could not be reached, it is
// tried at the next good round, which is the round this test makes. Changed in run F: that holds for a file whose own last
// try got no answer, so the file's upload here gets none (it was refused with a 500, which now keeps its wait: the last test).
test('a project file that could not go up: the line counts it, Sign out asks, and it goes up after the next good round', async () => {
  const app = await signOutStack(), c = await open(app);
  try {
    await c.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'proj-ledger', name: 'Ledger', instructions: '', files: [], kb: [] }); sl.saveProjects(); sl.renderAll(); });
    await until('the project on the server', async () => { await round(c); const s = await probe.serverCopy(app); return !!(s.projects && JSON.stringify(s.projects.data).includes('proj-ledger')); });
    const refuse = r => r.abort('connectionrefused');                // the file's upload gets no answer
    await c.page.route(/\/api\/kb\//, refuse);
    await c.sl(async () => { const sl = window.__sl, pr = sl.projects.find(p => p.id === 'proj-ledger'); await sl.kbAdd(pr, [new File(['The ledger of 2026: rent 900, food 400.'], 'ledger.txt', { type: 'text/plain' })]); });
    for (let i = 0; i < 3; i++) await round(c);
    await c.sl(() => window.__sl.openSettingsTab('account'));
    const line = () => c.page.evaluate(() => ({ text: document.getElementById('syncState').textContent, detail: (document.getElementById('syncDetail') || {}).textContent || '' }));
    await until('the line to count the file', async () => /^1 change is not on the server yet/.test((await line()).text));
    assert.match((await line()).detail, /your project files/);
    const id = await c.sl(() => window.__sl.projects.find(p => p.id === 'proj-ledger').kb[0].id);
    await c.page.click('#signOut');
    await c.page.waitForSelector('#confirm[open]');
    await c.page.click('#cfYes');
    const asked = await unsentAsked(c);
    assert.match(asked.text, /^1 change is not on the server yet/);
    await c.page.click('#cfNo');
    assert.equal(await c.page.evaluate(() => localStorage.getItem('sleutel.account')), app.email, 'still signed in');
    await c.page.unroute(/\/api\/kb\//, refuse);
    const away = r => r.abort('connectionrefused');                  // a round that cannot reach the server
    await c.page.route(SYNC_ROUTES, away); await round(c); await c.page.unroute(SYNC_ROUTES, away);
    await until('the file on the server', async () => { await round(c); return (await fetch(`http://127.0.0.1:${app.apiPort}/api/kb/${id}`)).status === 200; });
    await until('the line to say everything is on the server', async () => { await round(c); return /^Everything is on the server/.test((await line()).text); });
  } finally { await c.close(); }
});

// Repair round 2, no-function-lost lens (probe kb-retry). Seen failing on the branch before the cure: after the first
// repair every round that ended well sent every project file marked to go up again, with no wait, so a file the server
// kept refusing (507, no room) went up at every round, the half-minute pull of an idle page too (four times in 95 s for a
// 1 MB file: about 120 MB an hour for each MB, on a phone's data as well). It is now tried again after 30 s, then after
// twice as long each time, up to 30 minutes.
test('a project file the server keeps refusing is not sent again at every round that ends well, only after a wait that grows', async () => {
  const app = await signOutStack(), c = await open(app);
  try {
    await c.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'proj-refused', name: 'Refused', instructions: '', files: [], kb: [] }); sl.saveProjects(); sl.renderAll(); });
    await until('the project on the server', async () => { await round(c); const s = await probe.serverCopy(app); return !!(s.projects && JSON.stringify(s.projects.data).includes('proj-refused')); });
    const puts = [];
    await c.page.route(/\/api\/kb\//, r => { if (r.request().method() === 'PUT') puts.push(Date.now()); return r.fulfill({ status: 507, contentType: 'application/json', body: '{"error":"no room"}' }); });
    await c.sl(async () => { const sl = window.__sl, pr = sl.projects.find(p => p.id === 'proj-refused'); await sl.kbAdd(pr, [new File(['The budget of 2026: rent 900, food 400.'], 'budget.txt', { type: 'text/plain' })]); });
    const first = puts.length;
    assert.equal(first, 1, 'it was sent once when it was added');
    for (let i = 0; i < 8; i++) { await round(c); await sleep(400); }
    assert.equal(puts.length, first, 'the rounds right after do not send it again');
    await until('the next try', async () => { await round(c); return puts.length > first; }, 50000);
    const waited = (puts[first] - puts[first - 1]) / 1000;
    assert.ok(waited >= 29, `tried again after ${waited.toFixed(1)} s, not at once`);
    for (let i = 0; i < 8; i++) { await round(c); await sleep(400); }
    assert.equal(puts.length, first + 1, 'and not again at once after that: the wait has grown');
  } finally { await c.close(); }
});

// Run F, the first of the three items run E left open (its probe kb-retry-batchfail). Seen failing on a730b65: "6 uploads
// in 95 s" (the 1 MB file at 21.6, 29.9, 49.9, 59.9, 79.9 and 89.9 s, 6,120,732 bytes; run-F/f1-close-open/). A server
// whose disk is full refuses the chat batch too, so every round went 'ok' (the pull) and then 'offline' (the push), and
// the 'ok' after 'offline' started every file's wait again as if the server had come back. Only a file whose own last
// try got no answer (or ended with the session, or with the question of the lock) starts its wait again then; a file the
// server refused (413, 507, an error of its own) keeps the wait that grows.
test('a project file the server refuses while it refuses the chat batch too is not sent at every round', async () => {
  const app = await signOutStack(), c = await open(app);
  try {
    await c.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'proj-full', name: 'Full', instructions: '', files: [], kb: [] }); sl.saveProjects(); sl.renderAll(); });
    await until('the project on the server', async () => { await round(c); const s = await probe.serverCopy(app); return !!(s.projects && JSON.stringify(s.projects.data).includes('proj-full')); });
    const puts = [];
    let batches = 0;
    await c.page.route(/\/api\/kb\//, r => { if (r.request().method() === 'PUT') puts.push(Date.now()); return r.fulfill({ status: 507, contentType: 'application/json', body: '{"error":"no room"}' }); });
    await c.page.route(/\/api\/batch\b/, r => { batches++; return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"disk"}' }); });
    await addChats(c, [chatOf('chat-waits', 'Waits', 'A chat that waits to go up')]);
    const text = 'The ledger of 2026: rent 900, food 400, books 120. '.repeat(20000);        // about 1 MB
    await c.sl(async t => { const sl = window.__sl, pr = sl.projects.find(p => p.id === 'proj-full'); await sl.kbAdd(pr, [new File([t], 'ledger.txt', { type: 'text/plain' })]); }, text);
    const t0 = Date.now(), first = puts.length, b0 = batches;
    assert.equal(first, 1, 'it was sent once when it was added');
    await sleep(95000);                                                      // the page idle: its own rounds only
    const later = puts.slice(first).map(t => ((t - t0) / 1000).toFixed(1));
    assert.ok(batches - b0 >= 3, `the rounds went on, the chat batch refused ${batches - b0} times`);
    assert.ok(later.length >= 1 && later.length <= 2, `${later.length} uploads in 95 s, at s ${JSON.stringify(later)}`);
  } finally { await c.close(); }
});

// Run F's closing check (its probe kb-noanswer-batchfail). Seen failing on 615d08a: "6 uploads in 95 s, at s [21.6, 29.9,
// 50.0, 59.9, 79.9, 89.9]" (6,120,732 bytes). The test above, with an upload that gets no answer instead of a refusal (a
// big upload that dies on a slow or unstable connection while the small requests of sync get through): every round went
// 'ok' at the pull and 'offline' at the push, and the 'ok' after 'offline' started the file's wait again, as if the server
// had come back. A file whose try got no answer right after a round that reached the server now keeps its wait as well.
test('a project file whose upload gets no answer while the server refuses the chat batch is not sent at every round, and goes up once it can', async () => {
  const app = await signOutStack(), c = await open(app);
  try {
    await c.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'proj-slow', name: 'Slow', instructions: '', files: [], kb: [] }); sl.saveProjects(); sl.renderAll(); });
    await until('the project on the server', async () => { await round(c); const s = await probe.serverCopy(app); return !!(s.projects && JSON.stringify(s.projects.data).includes('proj-slow')); });
    const puts = [];
    let batches = 0;
    const lost = r => { if (r.request().method() !== 'PUT') return r.continue(); puts.push(Date.now()); return r.abort('connectionreset'); };
    const full = r => { batches++; return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"disk"}' }); };
    await c.page.route(/\/api\/kb\//, lost);
    await c.page.route(/\/api\/batch\b/, full);
    await addChats(c, [chatOf('chat-waits-too', 'Waits too', 'A chat that waits to go up')]);
    const text = 'The ledger of 2027: rent 950, food 420, books 130. '.repeat(20000);        // about 1 MB
    await c.sl(async t => { const sl = window.__sl, pr = sl.projects.find(p => p.id === 'proj-slow'); await sl.kbAdd(pr, [new File([t], 'ledger.txt', { type: 'text/plain' })]); }, text);
    const t0 = Date.now(), first = puts.length, b0 = batches;
    assert.equal(first, 1, 'it was sent once when it was added');
    await sleep(95000);                                                      // the page idle: its own rounds only
    const later = puts.slice(first).map(t => ((t - t0) / 1000).toFixed(1));
    assert.ok(batches - b0 >= 3, `the rounds went on, the chat batch refused ${batches - b0} times`);
    assert.ok(later.length >= 1 && later.length <= 2, `${later.length} uploads in 95 s, at s ${JSON.stringify(later)}`);
    await c.page.unroute(/\/api\/kb\//, lost); await c.page.unroute(/\/api\/batch\b/, full);
    const id = await c.sl(() => window.__sl.projects.find(p => p.id === 'proj-slow').kb[0].id);
    await until('the file on the server once it can go up', async () => (await fetch(`http://127.0.0.1:${app.apiPort}/api/kb/${id}`)).status === 200, 150000);
  } finally { await c.close(); }
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual([real(a.errors), real(b.errors)], [[], []]);
});
