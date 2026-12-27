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
const probe = require('./sync-probe');
const dataFolder = require('../helpers/data-folder');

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
// A request of the same person to the API, as another device of theirs makes it. Its chats go up as a device of Release
// 1 sends them (phone), and the server is read as such a device reads it (test/ui/sync-probe.js).
const api = (method, route, body) => fetch(app.url + 'api' + route, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
const phone = () => probe.asDevice(app, 'phone');
const toast = re => seen(`the message ${re}`, ([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags]);
// The question the page asks before it goes ahead: title, text and the button that goes ahead.
async function question() {
  await ui.page.waitForSelector('#confirm[open]');
  return ui.page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
}
// The page sends its changes now, as a page does that goes to the background.
const push = () => ui.sl(() => { document.dispatchEvent(new Event('visibilitychange')); });
// The page fetches the news from the server now, as it does when the network is back, and has taken it in: its cursor
// (since) is at least where a pull from 0 ends now (the account's revision; today's server: its clock).
async function news() {
  const now = await probe.cursorOf(app);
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
  // A chat deleted before (by another device) is kept readable in the server's trash: turning encryption on says it
  // removes it, and asks first (ui/lock.js, SYNC-DESIGN 6.4).
  await ui.page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 20000 });
  if (await ui.sl(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await ui.page.click('#cfYes');
  await toast(/^Encryption is on$/); await push();
  await until(async () => { const s = await probe.serverCopy(app); return s.settings && s.settings.data.lock && s.chats.every(c => c.data.enc); }, 'encryption on the server');
}
// The copy the server keeps of a chat.
const kept = id => probe.chatOnServer(app, id);
// What a server before this version wrote while encryption was on: the answer of a task, readable, in the record of its
// chat. The server of Release 1 refuses any request that would put that there (a readable chat under a lock, and every
// unlabelled request once the lock changed: 401), so it is put in the data folder as such a server left it after the
// update, on a new revision of the account, written by the task (test/helpers/data-folder.js gives the shape of a head).
// It gives the revision, where a pull from 0 ends now.
function asOlderServer(data) {
  const user = path.join(app.dataDir, 'users', fs.readdirSync(path.join(app.dataDir, 'users'))[0]), idxFile = path.join(user, 'index.json');
  const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')), file = path.join(user, 'chats', data.id + '.json');
  const before = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null, rev = (Number(idx.rev) || 0) + 1;
  const hist = before ? [[before.rev, before.wid || ''], ...(before.hist || [])].slice(0, 32) : [];
  fs.writeFileSync(file, JSON.stringify(dataFolder.head({ rev, by: 'task:' + data.taskId, hist, data })));
  idx.chats[data.id] = rev; delete idx.deleted[data.id]; idx.rev = rev;
  fs.writeFileSync(idxFile, JSON.stringify(idx));
  return rev;
}

/* ================= shared links ================= */

test('a chat that another device deleted: sharing it says so, and stopping its link counts as done', async () => {
  await phone().put(chat('chat-peonies', 'Peonies')); await phone().put(chat('chat-tulips', 'Tulips')); await news();
  // The page reads its list of links four seconds after it loads; a link made before that would be forgotten.
  await seen('the page to have read its list of shared links', () => performance.getEntriesByType('resource').some(e => /\/api\/shares$/.test(e.name)));
  // On purpose since links have a lifetime: the question is an editor, and Create link is its Save.
  await menu('Tulips', 'Share link'); await ui.page.waitForSelector('#editor[open]'); await ui.page.click('#edSave'); await toast(/^Link copied\. Anyone with it can read this chat\.$/);
  const [link] = (await api('GET', '/shares')).shares; assert.equal(link.chatId, 'chat-tulips');
  // Another device deletes both chats, and with them the link. This one has not heard of it yet.
  await phone().del('chat-peonies'); await phone().del('chat-tulips');
  assert.equal((await fetch(app.url + 'share/' + link.id)).status, 404);
  await menu('Tulips', 'Stop sharing');
  assert.deepEqual(await question(), { title: 'Stop sharing “Tulips”?', text: 'The link stops working. The chat stays.', yes: 'Stop sharing' });
  await ui.page.click('#cfYes'); await toast(/^Sharing stopped\. The link no longer works\.$/);
  assert.ok(!(await menu('Tulips')).includes('Stop sharing'));      // this device no longer counts the link either
  await menu('Peonies', 'Share link'); await ui.page.waitForSelector('#editor[open]'); await ui.page.click('#edSave');
  await toast(/^This chat was deleted on another device, so it cannot be shared\.$/);
  await ui.page.waitForFunction(() => !document.getElementById('editor').open);      // a refusal that trying again would not change closes the question
  assert.deepEqual((await api('GET', '/shares')).shares, []);
  await seen('the deleted chats to leave the sidebar', () => !document.querySelector('.chat-more[aria-label="Options for Peonies"], .chat-more[aria-label="Options for Tulips"]'));
});

/* ================= what scheduled tasks cost ================= */

test('what scheduled tasks cost on the server is in Usage & costs and counts for the budget; what the key of the site paid is shown apart', async () => {
  await ui.sl(() => { window.__sl.S.spend.budget = 10; window.__sl.saveSettings(); });
  await api('PUT', '/tasks', { tasks: [{ id: 'task-costly', title: 'Costly', prompt: 'say: costly', time: '08:00', repeat: 'daily', tz: await zone(), provider: 'anthropic', model: 'claude-sonnet-5', web: false, enabled: false }] });
  const run = async () => { await api('POST', '/tasks/task-costly/run', {}); await until(async () => (await api('GET', '/tasks')).tasks[0].lastResult === 'ok', 'a run of the task'); };
  const usage = () => ui.page.evaluate(() => ({ big: Object.fromEntries([...document.querySelectorAll('#setUsage .pn-big > div')].map(d => [d.querySelector('span').textContent, d.querySelector('b').textContent])),
    table: [...document.querySelectorAll('#setUsage .pn-table tr')].slice(1).map(r => [...r.querySelectorAll('td')].map(td => td.textContent)), notes: [...document.querySelectorAll('#setUsage .pn-note')].map(p => p.textContent) }));
  const SITE = 'Scheduled tasks also asked a model 1 time this month with the API key of this Sleutel server, about $12.00. Whoever runs the server pays for that, so it is not in your costs or your budget.';

  await run();      // the user saved no key of their own: the key of the site pays
  await ui.sl(() => window.__sl.openCosts());
  await seen('the costs with what the server counted', s => document.getElementById('setUsage').innerText.includes(s), SITE);
  let u = await usage();
  assert.equal(u.big['this month'], '$0.000'); assert.deepEqual(u.table, [['Nothing used yet this month.']]); assert.ok(u.notes.includes(SITE));
  assert.equal(await ui.sl(() => window.__sl.S.spend.warned), undefined);      // over the budget of $10, but not with money of the user

  await ui.page.keyboard.press('Escape');
  await ui.sl(() => { window.__sl.S.keys.anthropic = 'sk-own-key'; window.__sl.saveSettings(); }); await push();
  await until(async () => { const s = await probe.settingsOnServer(app); return !!s && s.keys && s.keys.anthropic === 'sk-own-key'; }, 'the key of the user on the server');
  for (let k = 0; k < 3; k++) await run();      // on the key of the user now: $12 each
  await ui.reload();      // a page that starts asks the server what the tasks cost, and warns
  await toast(/^You passed your monthly budget of \$10\.00 \(now \$36\.00\)\.$/);
  await ui.sl(() => window.__sl.openCosts());
  await seen('the costs of the tasks', () => document.querySelectorAll('#setUsage .pn-table td').length === 5);
  u = await usage();
  assert.equal(u.big['this month'], '$36.00'); assert.deepEqual(u.table.map(r => r.slice(1)), [['3', '3,000,000', '3,000,000', '$36.00']]);
  assert.ok(u.notes.some(n => n.endsWith('Scheduled tasks cost $36.00 of this month.')), u.notes.join('\n')); assert.ok(u.notes.includes(SITE));
  assert.ok(u.notes.includes('$36.00 of your $10.00 monthly budget'));

  // Reset clears the count of the server as well: otherwise the costs would be back at the next look.
  await ui.page.click('#setUsage .pn-foot button:has-text("Reset")'); await question(); await ui.page.click('#cfYes');
  await until(async () => { const s = await api('GET', '/spend'); return !Object.keys(s.days).length && !Object.keys(s.siteDays).length; }, 'the count of the server to be cleared');
  await seen('empty costs', s => { const t = document.getElementById('setUsage').innerText; return t.includes('Nothing used yet this month.') && !t.includes(s); }, SITE);
  await ui.page.keyboard.press('Escape');
});

/* ================= encryption ================= */

test('with encryption on, the tasks are still listed, to be paused or deleted, with a note that what they do is readable on the server', async () => {
  await api('PUT', '/tasks', { tasks: [{ id: 'task-morning', title: 'Morning check', prompt: 'say: the secret morning prompt', time: '07:30', repeat: 'weekdays', tz: await zone(), provider: 'anthropic', model: 'claude-sonnet-5', web: true, enabled: true }] });
  await lockOn();
  await ui.sl(() => window.__sl.openTasks());
  const box = () => ui.page.evaluate(() => ({ notes: [...document.querySelectorAll('#setTasks .task-note')].map(p => [[...p.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(''), ...[...p.querySelectorAll('button')].map(b => b.textContent)]),
    rows: [...document.querySelectorAll('#setTasks .pn-row')].map(r => [r.querySelector('b').textContent, ...[...r.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || b.textContent)]), newTask: !!document.getElementById('taskNew') }));
  // Options for <task>: its lines; or, with a line, that line picked.
  const options = async line => {
    await ui.page.click('#setTasks .pn-row .row-menu'); await ui.page.waitForSelector('.menu');
    if (line) return ui.page.getByRole('menuitem', { name: line, exact: true }).click();
    const lines = await ui.page.$$eval('.menu [role^=menuitem]', bs => bs.map(b => b.querySelector('span').firstChild.textContent)); await ui.page.keyboard.press('Escape');
    return lines;
  };
  await seen('the tasks under encryption', () => document.querySelectorAll('#setTasks .pn-row').length === 1);
  assert.deepEqual(await box(), { notes: [['Scheduled tasks run on the server, where what they do is readable. Turn encryption off in Settings › Security to use them.', 'Security']],
    rows: [['Morning check', 'Options for Morning check']], newTask: false });      // no Run now, Edit or New task
  // The server holds the task while encryption is on; a run that is asked for meanwhile (by an older page) is skipped,
  // and the row says why.
  assert.equal(await ui.page.textContent('#setTasks .pn-row .pn-col'), 'Next run: On hold');
  assert.deepEqual(await api('POST', '/tasks/task-morning/run', {}), { started: false, paused: 'encryption is on' });
  await ui.sl(() => window.__sl.refreshPart('setTasks'));
  await seen('the skipped run', () => /Last run skipped, because encryption was on$/.test((document.querySelector('#setTasks .pn-row .pn-main') || {}).textContent));
  assert.deepEqual(await options(), ['Open chat', 'Pause', 'Delete']);
  await options('Pause');
  await until(async () => (await api('GET', '/tasks')).tasks[0].enabled === false, 'the task to be paused on the server');
  await seen('the task to show as paused', () => (document.querySelector('#setTasks .pn-row .pn-col') || {}).textContent === 'Next run: Paused');
  assert.deepEqual(await options(), ['Open chat', 'Resume', 'Delete']);
  await options('Delete');
  assert.deepEqual(await question(), { title: 'Delete this task?', text: '“Morning check” and what it should do are removed from the server. The chat with its results stays.', yes: 'Delete task' });
  assert.ok(await ui.page.$eval('#cfYes', b => b.classList.contains('btn-danger-solid')), 'Delete task is red');
  await ui.page.click('#cfYes'); await toast(/^Task deleted$/);
  assert.deepEqual((await api('GET', '/tasks')).tasks, []); assert.deepEqual(where('the secret morning prompt'), []);
  await seen('no tasks in the list', () => !document.querySelector('#setTasks .pn-row'));
  // The note stays, and its button opens Settings › Security, where encryption is turned off.
  await ui.page.click('#taskSecurity');
  await seen('Settings › Security', () => { const r = document.getElementById('lockRow'); return !!r && r.getClientRects().length > 0 && !r.closest('.set-sec[hidden]'); });
  await ui.page.keyboard.press('Escape');
});

test('a chat that an older server wrote readable while encryption was on is sent again sealed, also when this device took it in before', async () => {
  if (!(await ui.sl(() => !!window.__sl.S.lock))) await lockOn();
  const at = Date.now(), digest = { id: 'tasktask-digest', title: 'Digest', pinned: false, createdAt: at, updatedAt: at, taskId: 'task-digest', unread: true,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'old task prompt secret' }], task: 'task-digest', at }, { role: 'assistant', content: [{ type: 'text', text: 'The digest of today.' }], provider: 'anthropic', model: 'claude-sonnet-5', task: 'task-digest', at }] };
  const sealed = async () => { const c = await kept(digest.id); return !!c && !!c.enc && where('old task prompt secret').length === 0; };

  // The server before this version wrote the answer of a task like this, while encryption was on.
  asOlderServer(digest);
  await news();
  await until(sealed, 'the chat to be sent again, sealed');
  assert.ok(await listed('Digest'));

  // The same once more, for a device that took the readable copy in with an older page: it has the chat, counts it
  // as sent, and asks the server only for what came after it.
  const now = asOlderServer(digest);
  assert.equal((await kept(digest.id)).enc, undefined);
  await sleep(800);      // the encrypted copy in this browser is written
  await ui.ctx.addInitScript(since => {
    if (sessionStorage.getItem('as-before')) return; sessionStorage.setItem('as-before', '1');
    const k = Object.keys(localStorage).find(x => /\.sync\.v1$/.test(x)), meta = JSON.parse(localStorage.getItem(k));
    meta.since = since; delete meta.sealedTasks; localStorage.setItem(k, JSON.stringify(meta));
  }, now);
  await ui.page.reload();
  await ui.page.waitForSelector('#unlock[open]'); await ui.page.fill('#ulPass', PASS); await ui.page.click('#ulGo'); await ui.ready();
  await until(sealed, 'the chat to be sent again, sealed, by a device that had it already');
  assert.ok(await listed('Digest'));
});
