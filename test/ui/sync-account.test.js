'use strict';
// The first sign-in in a browser and another account in it lose nothing and never loop (SYNC-DESIGN 5.9, 5.12
// p1FirstSignIn; first-signin-reload-loop, local-copy-dropped-unsynced). With a Sleutel of its own (see lib.js), of this
// checkout or of the one SYNC_REPO names:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-account.test.js
//
// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step A1):
//   'first-signin-reload-loop: ...' failed with "one reload at most: 76 loads, 75 answers of /api/me"
//   (agents/1/t5-firstsignin.js): today's first sign-in copied 3 MB of chats next to the original, the storage refused
//   the copy, the error was swallowed and the page reloaded, again and again.
//   'another account signs in ...' failed with "the chat of the first account stays in this browser": today's switch
//   dropped the previous account's copy whatever it had not sent.
//   'the storage refuses during the first sign-in ...' failed with "no reload: 104 loads", for the same reason as the
//   first test.
// One device per test; the server names someone else (or nobody) when a test routes /api/me. Every value is made up.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app;
before(async () => { app = await stack({ repo: probe.repoUnderTest() }); });
after(async () => { if (app) await app.stop(); await done(); });

async function until(what, see, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
const round = u => u.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
const SYNC_ROUTES = /\/api\/(sync|settings|projects|batch|kb)\b/;
const asked = u => u.page.evaluate(() => document.getElementById('confirm').open && { title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent,
  yes: document.getElementById('cfYes').textContent, alt: document.getElementById('cfAlt').hidden ? null : document.getElementById('cfAlt').textContent, no: document.getElementById('cfNo').textContent }).catch(() => false);
const store = u => u.page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith('sleutel.')).map(k => [k, localStorage.getItem(k).length])));
const idsIn = (u, key) => u.page.evaluate(k => { const v = localStorage.getItem(k); return v ? JSON.parse(v).map(c => c.id).sort() : null; }, key);
const ready = (u, email) => until(`the page as ${email || 'nobody'}`, () => u.page.evaluate(m => !!(window.__sl && window.__sl.sync && window.__sl.sync.account() === m && (!m || window.__sl.sync.fresh())), email).catch(() => false));
// What this browser holds before its first sign-in: nothing of an account, the given chats (and settings) kept without
// one. Put in place by a script the browser runs before the page on its next load, once.
function beforeSignIn(u, chats, extra = {}) {
  return u.ctx.addInitScript(([chats, extra]) => {
    if (localStorage.getItem('zz-test-seeded')) return;
    localStorage.setItem('zz-test-seeded', '1');
    for (const k of Object.keys(localStorage)) if (k.startsWith('sleutel.') && k !== 'sleutel.test' && k !== 'sleutel.dev') localStorage.removeItem(k);
    localStorage.setItem('sleutel.settings.v1', JSON.stringify({ name: 'Ann', system: 'My own instructions' }));
    localStorage.setItem('sleutel.chats.v1', JSON.stringify(chats));
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
  }, [chats, extra]);
}
const chatsOf = (n, size, pre) => Array.from({ length: n }, (_, i) => ({ id: pre + String(i).padStart(5, '0'), title: 'Chat from before ' + i, pinned: false, createdAt: 1, updatedAt: 1, titled: true,
  messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }, { role: 'assistant', content: [{ type: 'text', text: 'The quick brown fox jumps over the lazy dog. '.repeat(size) }] }] }));
// How often the page is loaded from here on (each load of the page itself counts, also one that the next reload cuts off
// before it is done), and how often it asks /api/me.
const loadsOf = u => {
  const seen = { loads: 0, me: 0 };
  u.page.on('request', r => { if (r.isNavigationRequest() && r.frame() === u.page.mainFrame()) seen.loads++; else if (/\/api\/me$/.test(r.url())) seen.me++; });
  return seen;
};

test('first-signin-reload-loop: local mode with 3 MB of chats; first sign-in: one reload at most; the chats are under the account and on the server', async () => {
  const u = await open(app);
  try {
    const chats = chatsOf(30, 2200, 'anon');             // 30 chats of 100 KB: 3 MB, more than half of what the browser keeps
    await beforeSignIn(u, chats);
    const seen = loadsOf(u);
    await u.page.reload({ waitUntil: 'commit' });         // what is here is from before an account; the server names one
    const there = await ready(u, app.email).then(() => true, () => false);
    await sleep(3000);
    assert.ok(seen.loads <= 2, `one reload at most: ${seen.loads} loads, ${seen.me} answers of /api/me`);
    assert.ok(there, 'the page as the account');
    const kept = await store(u);
    assert.equal(kept['sleutel.chats.v1'], undefined, 'nothing is left under the name without an account');
    assert.equal(await u.page.evaluate(() => localStorage.getItem('sleutel.account')), app.email);
    assert.deepEqual(await idsIn(u, `sleutel.u.${app.email}.chats.v1`), chats.map(c => c.id).sort(), 'the chats are the account\'s');
    await until('the 30 chats on the server', async () => { await round(u); return (await probe.serverCopy(app)).chats.filter(c => c.id.startsWith('anon')).length === 30; }, 60000);
    assert.equal(seen.loads <= 2, true, `and no reload since: ${seen.loads}`);
  } finally { await u.close(); }
});

test('another account signs in while the first has unsent changes: they stay, and the page says so', async () => {
  const d = await open(app), other = 'someone-else@example.com';
  try {
    // The server cannot be reached; a chat is written meanwhile.
    await d.page.route(SYNC_ROUTES, r => r.abort());
    await d.sl(() => { const sl = window.__sl, at = Date.now(); sl.app.chats.unshift({ id: 'kept-by-first-1', title: 'Written before someone else signed in', pinned: false, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'zq-not lost' }] }] }); sl.saveChats(); sl.renderAll(); });
    // From here on the server names someone else: the page starts again as that account.
    const me = r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ email: other }) });
    await d.page.route(/\/api\/me$/, me);
    await d.page.reload();
    await until('the page to start as the other account', () => d.page.evaluate(o => !!(window.__sl && window.__sl.sync && window.__sl.sync.account() === o), other).catch(() => false));
    assert.ok((await idsIn(d, `sleutel.u.${app.email}.chats.v1`) || []).includes('kept-by-first-1'), 'the chat of the first account stays in this browser');
    const q = await until('the page to say so', () => asked(d));
    assert.deepEqual(q, { title: 'Changes of another account', text: `This browser holds 1 change of ${app.email} that is not on the server. Sign in as that address to send it, or download or remove it.`,
      yes: 'Remove it', alt: 'Download it', no: 'Not now' });
    // Download it: the file holds that chat, and the question comes again.
    const got = d.page.waitForEvent('download');
    await d.page.click('#cfAlt');
    const file = JSON.parse(fs.readFileSync(await (await got).path(), 'utf8'));
    assert.ok(file.chats.some(c => c.id === 'kept-by-first-1'), 'the file holds the chat that is not on the server');
    assert.equal((await until('the question again', () => asked(d))).title, 'Changes of another account');
    await d.page.click('#cfNo');
    // Signed in as the first address again: what waited goes up, and what the other address had here is offered now.
    await d.page.unroute(/\/api\/me$/, me); await d.page.unroute(SYNC_ROUTES);
    await d.page.reload();
    await ready(d, app.email);
    const back = await until('the question about the other address', () => asked(d));
    assert.match(back.text, new RegExp(`^This browser holds \\d+ changes? of ${other.replace(/[.]/g, '\\.')} that`));
    await d.page.click('#cfYes');
    await until('what was kept of the other address to be gone', async () => !(await d.page.evaluate(o => Object.keys(localStorage).some(k => k.startsWith(`sleutel.u.${o}.`)), other)));
    await until('the chat on the server', async () => { await round(d); return !!(await probe.chatOnServer(app, 'kept-by-first-1')); });
    assert.equal(await d.page.evaluate(m => localStorage.getItem(`sleutel.u.${m}.kept.v1`), app.email), null, 'and nothing of it is kept aside any more');
  } finally { await d.close(); }
});

test('the storage refuses during the first sign-in: nothing lost, the message, no loop', async () => {
  const f = await open(app);
  try {
    // The storage refuses this account's chats while the flag is set (as a full storage does).
    await f.ctx.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (this === window.localStorage && /^sleutel\.u\..+\.chats\.v1$/.test(String(k)) && set && window.localStorage.getItem('zz-test-refuse') === '1') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        return set.call(this, k, v);
      };
    });
    const chats = chatsOf(3, 10, 'full');
    await beforeSignIn(f, chats, { 'zz-test-refuse': '1' });
    const seen = loadsOf(f);
    await f.page.reload({ waitUntil: 'commit' });
    const q = await until('the message', () => asked(f)).catch(e => e);
    await sleep(3000);
    assert.equal(seen.loads, 1, `no reload: ${seen.loads} loads`);
    if (q instanceof Error) throw q;
    assert.deepEqual(q, { title: 'Signing in could not finish', text: 'Signing in could not finish: browser storage is full. What this browser holds stays as it was. Download a backup, or make room in Settings › Storage and try again.',
      yes: 'Try again', alt: 'Download a backup', no: 'Not now' });
    const kept = Object.keys(await store(f));
    assert.deepEqual([kept.includes('sleutel.chats.v1'), kept.includes('sleutel.settings.v1'), kept.filter(k => k === 'sleutel.account' || k.startsWith('sleutel.u.'))], [true, true, []],
      'what this browser holds stays as it was, under the names without an account');
    assert.deepEqual(await idsIn(f, 'sleutel.chats.v1'), chats.map(c => c.id).sort());
    assert.deepEqual(await f.sl(() => window.__sl.app.chats.map(c => c.id).sort()), chats.map(c => c.id).sort(), 'and the page shows it');
    // Download a backup: the file of Export chats, and the message again.
    const got = f.page.waitForEvent('download');
    await f.page.click('#cfAlt');
    const file = JSON.parse(fs.readFileSync(await (await got).path(), 'utf8'));
    assert.deepEqual(file.chats.map(c => c.id).sort(), chats.map(c => c.id).sort());
    assert.equal((await until('the message again', () => asked(f))).yes, 'Try again');
    // Room again: Try again signs in, with one reload.
    await f.page.evaluate(() => localStorage.removeItem('zz-test-refuse'));
    await f.page.click('#cfYes');
    await ready(f, app.email);
    assert.equal(seen.loads, 2, 'one reload');
    const mine = await idsIn(f, `sleutel.u.${app.email}.chats.v1`);
    assert.ok(chats.every(c => mine.includes(c.id)), 'the chats are the account\'s now (with what the account had on the server)');
    await until('the chats on the server', async () => { await round(f); const s = await probe.serverCopy(app); return chats.every(c => s.chats.some(x => x.id === c.id)); });
  } finally { await f.close(); }
});
