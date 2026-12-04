'use strict';
// What the server does while no page is open, as the page shows it: shared links of chats that another device
// deleted, what scheduled tasks cost (Usage & costs and the budget), and the tasks and their chats once encryption
// is on.
//
// The tests build on each other in this order: the last two turn encryption on and leave it on. "Another device"
// is played by requests to the API, and the tab says it is in the background, so that it only hears from the
// server when a test says so (news), as a device that has not synced yet.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, sleep } = require('./lib');

let app, ui;
const PASS = 'correct horse battery';
// The answer of a scheduled task in these tests is dear, a million tokens in and out, so that its cost shows.
const script = req => (!req.stream && /^say: costly/.test(req.said) ? { text: 'A costly answer.', usage: { in: 1e6, out: 1e6 } } : undefined);
const background = () => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });

before(async () => {
  app = await stack(); app.model.script(script);
  ui = await open(app); await ui.ctx.addInitScript(background); await ui.page.evaluate(background);
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

// Waits until see() gives something true, and gives that; says what it waited for when it never comes.
async function until(see, what, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
const seen = (what, fn, arg, ms = 20000) => ui.page.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); });
// A request of the same person to the API, as another device of theirs makes it.
const api = (method, route, body) => fetch(app.url + 'api' + route, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
const toast = re => seen(`the message ${re}`, ([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags]);
// The question the page asks before it goes ahead: title, text and the button that goes ahead.
async function question() {
  await ui.page.waitForSelector('#confirm[open]');
  return ui.page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
}
// The page sends its changes now, as a page does that goes to the background.
const push = () => ui.sl(() => { document.dispatchEvent(new Event('visibilitychange')); });
// The page fetches the news from the server now, as it does when the network is back, and has taken it in.
async function news() {
  const now = Date.now();
  await ui.sl(() => { window.dispatchEvent(new Event('online')); });
  await seen('the news from the server', t => { const k = Object.keys(localStorage).find(k => /\.sync\.v1$/.test(k)); return !!k && (JSON.parse(localStorage.getItem(k)).since || 0) >= t; }, now);
}
// Opens the menu of a chat in the sidebar and chooses an entry; without an entry, gives the entries and closes it.
async function menu(name, entry) {
  const row = ui.page.locator('#chatList .chat-item').filter({ has: ui.page.locator(`.chat-more[aria-label="Options for ${name}"]`) });
  await row.hover(); await row.locator('.chat-more').click(); await ui.page.waitForSelector('.menu');
  const all = await ui.page.locator('.menu button').evaluateAll(bs => bs.map(b => b.querySelector('span').firstChild.textContent.trim())), i = all.indexOf(entry);
  if (!entry) { await ui.page.keyboard.press('Escape'); return all; }
  assert.ok(i >= 0, `the menu has no "${entry}", it has: ${all.join(', ')}`);
  await ui.page.locator('.menu button').nth(i).click();
}
// Is there a chat of this name in the sidebar?
const listed = name => ui.page.evaluate(n => !!document.querySelector(`.chat-more[aria-label="Options for ${n}"]`), name);
const chat = (id, title) => ({ id, title, pinned: false, createdAt: Date.now(), updatedAt: Date.now(),
  messages: [{ role: 'user', content: [{ type: 'text', text: 'About ' + title }] }, { role: 'assistant', content: [{ type: 'text', text: 'All about ' + title }], provider: 'anthropic', model: 'claude-sonnet-5' }] });
// Every file in the data folder of the server that holds this text.
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const where = text => files(app.dataDir).filter(f => fs.readFileSync(f, 'utf8').includes(text)).map(f => path.relative(app.dataDir, f));
const zone = () => ui.sl(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
// Encryption on, through Settings › Privacy, and on the server.
async function lockOn() {
  await ui.sl(() => window.__sl.openSettingsTab('privacy'));
  await ui.page.click('#lockRow button.btn-primary');
  await ui.page.fill('#ed-p1', PASS); await ui.page.fill('#ed-p2', PASS); await ui.page.click('#edSave');
  await toast(/^Encryption is on$/); await push();
  await until(async () => { const s = await api('GET', '/sync?since=0'); return s.settings && s.settings.data.lock && s.chats.every(c => c.data.enc); }, 'encryption on the server');
}
// The copy the server keeps of a chat.
const kept = async id => (await api('GET', '/sync?since=0')).chats.map(c => c.data).find(c => c.id === id);

/* ================= shared links ================= */

test('a chat that another device deleted: sharing it says so, and stopping its link counts as done', async () => {
  await api('POST', '/batch', { put: [chat('chat-peonies', 'Peonies'), chat('chat-tulips', 'Tulips')] }); await news();
  // The page reads its list of links four seconds after it loads; a link made before that would be forgotten.
  await seen('the page to have read its list of shared links', () => performance.getEntriesByType('resource').some(e => /\/api\/shares$/.test(e.name)));
  await menu('Tulips', 'Share link'); await question(); await ui.page.click('#cfYes'); await toast(/^Link copied\. Anyone with it can read this chat\.$/);
  const [link] = (await api('GET', '/shares')).shares; assert.equal(link.chatId, 'chat-tulips');
  // Another device deletes both chats, and with them the link. This one has not heard of it yet.
  await api('POST', '/batch', { del: ['chat-peonies', 'chat-tulips'] });
  assert.equal((await fetch(app.url + 'share/' + link.id)).status, 404);
  await menu('Tulips', 'Stop sharing'); await toast(/^Sharing stopped\. The link no longer works\.$/);
  assert.ok(!(await menu('Tulips')).includes('Stop sharing'));      // this device no longer counts the link either
  await menu('Peonies', 'Share link'); await question(); await ui.page.click('#cfYes');
  await toast(/^This chat was deleted on another device, so it cannot be shared\.$/);
  assert.deepEqual((await api('GET', '/shares')).shares, []);
  await seen('the deleted chats to leave the sidebar', () => !document.querySelector('.chat-more[aria-label="Options for Peonies"], .chat-more[aria-label="Options for Tulips"]'));
});
