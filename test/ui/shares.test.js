'use strict';
// Shared links and how long they live (web/app/features/shares.js, api/lib/shares.js): Share link asks for how long
// the link works, a week unless the person picks another; Settings › Data controls › Shared links says when each link
// ends and when it was last opened; an ended link leaves the list and its page says it ended; a chat that is still
// being fetched is not shared; and Update link puts the chat as it is now under the same address.
// The page runs on an English clock of 24 hours, in Brussels, so that a time reads as HH:MM.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { stack, open, done } = require('./lib');
const probe = require('./sync-probe');

const CLOCK = { locale: 'en-GB', timezoneId: 'Europe/Brussels' }, DAY = 864e5;
let app, ui, page;
before(async () => {
  app = await stack();
  ui = await open(app, { context: CLOCK }); page = ui.page;
  await ui.use('anthropic', 'claude-haiku-5-5');
  // The page reads its list of links four seconds after it loads, and would forget a link made before that.
  await seen('the page to have read its list of shared links', () => performance.getEntriesByType('resource').some(e => /\/api\/shares$/.test(e.name)));
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// A test that failed halfway leaves nothing open for the next one.
beforeEach(async () => {
  await page.evaluate(async () => {
    (await import('/app/ui/menu.js')).closeMenu();
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    for (const id of ['editor', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); }
  });
});

/* ================= what the tests share ================= */

function seen(what, fn, arg, ms = 20000, p = page) { return p.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); }); }
const toast = (re, p = page) => seen(`the message ${re}`, ([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test((t.querySelector('.toast-text') || t).textContent); }, [re.source, re.flags], 20000, p);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(see, what, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
// The links of the person, as the server lists them.
const links = async () => (await (await fetch(app.url + 'api/shares')).json()).shares;
// Create link, and the server's answer to it: the 'Link copied.' of the test before may still be on screen, so that
// message alone does not say this link is made yet (the server answers later when the machine is busy).
const createLink = async () => {
  const made = page.waitForResponse(r => /\/api\/share$/.test(r.url()) && r.request().method() === 'POST', { timeout: 30000 });
  await page.click('#edSave');
  return made;
};
// A chat with a question and its answer, put in as another device of the person puts one in (as data.test.js does): saved
// here, in the sidebar, and on the server.
const chat = (id, title) => ({ id, title, pinned: false, createdAt: Date.now(), updatedAt: Date.now(),
  messages: [{ role: 'user', content: [{ type: 'text', text: 'About ' + title }] }, { role: 'assistant', content: [{ type: 'text', text: 'All about ' + title }], provider: 'anthropic', model: 'claude-sonnet-5' }] });
async function put(c, u = ui) {
  await u.sl(async c => { const sl = window.__sl; sl.app.chats.unshift(c); sl.saveChats(); sl.renderAll(); await sl.sync.push(); }, c);
  await until(async () => (await probe.serverCopy(app)).chats.some(x => x.id === c.id), `the server to have ${c.title}`);
}
// The menu of a chat in the sidebar (the ⋯ of its row), and one of its entries.
async function menu(title, entry) {
  const row = page.locator('#chatList .chat-item').filter({ has: page.locator(`.chat-more[aria-label="Options for ${title}"]`) });
  await row.hover(); await row.locator('.chat-more').click(); await page.waitForSelector('.menu');
  await page.locator('.menu button').filter({ hasText: new RegExp('^' + entry) }).first().click();
}
// The question Share link asks: its title, its note, the choices of how long the link works and the one picked, and
// the button that goes ahead.
const question = (p = page) => p.evaluate(() => {
  const s = document.getElementById('ed-ttl');
  return { title: document.getElementById('edTitle').textContent, text: document.getElementById('edf-about').textContent,
    label: document.querySelector('label[for="ed-ttl"]').textContent, ttl: [...s.options].map(o => [o.value, o.textContent]), picked: s.selectedOptions[0].textContent,
    yes: document.getElementById('edSave').textContent };
});
const TTL = [['day', 'A day'], ['week', 'A week'], ['month', 'A month'], ['none', 'Until you stop sharing']];
const ABOUT = 'Anyone with the link can read a copy of this chat as it is now (file names, no file contents). You can stop sharing at any time.';
// The line of a shared link in Settings › Data controls › Shared links, drawn as the server lists the links now.
async function lineOf(title) {
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  const row = page.locator('#setShares .pn-row').filter({ hasText: title });
  await row.first().waitFor();
  return row.first().locator('.pn-main > span').textContent();
}
const hhmm = ms => page.evaluate(ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), ms);
// A moment as the list and the question say it: '3 January 2027 at 14:05' (the year only when it is not this year).
const dayAt = ms => page.evaluate(ms => { const d = new Date(ms); return d.toLocaleDateString([], { day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) + ' at ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }, ms);
const today = () => page.evaluate(() => new Date().toLocaleDateString([], { day: 'numeric', month: 'long' }));
// A link made as another device of the person makes one (as data.test.js does): the server keeps it, and the page learns
// of it when Data controls asks for the list.
const shareOf = (id, title) => ui.sl(async ([id, title]) => (await window.__sl.sync.api('POST', '/share', { chat: { id, title, messages: [{ role: 'user', text: 'About ' + title }] } })).id, [id, title]);
// The ⋯ of a link in Shared links (Options for <title>), and one of its lines.
async function rowOptions(title, line) {
  await page.locator(`#setShares [aria-label="Options for ${title}"]`).click(); await page.waitForSelector('.menu');
  await page.locator('.menu [role^=menuitem]', { hasText: new RegExp(`^${line}$`) }).click();
}
// The question that asks first (#confirm): its title, its text and the button that goes ahead.
const asked = () => page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
// What the server's disk keeps of a link: its copy, and the list of links of the person.
const copyFile = id => path.join(app.dataDir, 'shares', id + '.json');
const listFile = () => path.join(app.dataDir, 'users', crypto.createHash('sha256').update(app.email).digest('hex').slice(0, 32), 'shares.json');
const named = title => page.locator('#setShares .pn-row').filter({ has: page.locator('.pn-main > b', { hasText: new RegExp(`^${title}$`) }) });
const closeSettings = () => page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
// The moments n days of the page's calendar after t, at the same time of day: what a day, a week and a month of a link are
// (api/lib/shares.js endOf), also in the week before a change of summer time, when that is not n times 24 hours. A time
// the clocks have twice (02:30 on the last Sunday of October) has two such moments an hour apart: Date gives the first,
// the server the second, and both are that time of day.
const daysOn = (t, n) => page.evaluate(([t, n]) => { const d = new Date(t); d.setDate(d.getDate() + n); const a = d.getTime(), b = new Date(a + 3600e3);
  return b.getHours() === d.getHours() && b.getMinutes() === d.getMinutes() ? [a, a + 3600e3] : [a]; }, [t, n]);
const endsOn = (end, ok) => ok.some(w => Math.abs(end - w) < 60000);

/* ================= the tests ================= */

test('Share link asks for how long, a week first, and the link says when it ends', async () => {
  await put(chat('c-daisies', 'Daisies'));
  await menu('Daisies', 'Share link');
  await page.waitForSelector('#editor[open]');
  assert.deepEqual(await question(), { title: 'Share this chat?', text: ABOUT, label: 'Link works for', ttl: TTL, picked: 'A week', yes: 'Create link' });
  await page.selectOption('#ed-ttl', 'day');
  const t0 = Date.now(), asked = page.waitForRequest(r => /\/api\/share$/.test(r.url()) && r.method() === 'POST');
  await createLink(); await toast(/^Link copied\. Anyone with it can read this chat\.$/);
  await seen('the question to close', () => !document.getElementById('editor').open);
  // The page says in which time zone its days are, so that a day ends at the same time of day here (and nothing else of it).
  assert.deepEqual(((({ ttl, tz }) => ({ ttl, tz }))(JSON.parse((await asked).postData()))), { ttl: 'day', tz: 'Europe/Brussels' });
  const mine = (await links()).find(x => x.title === 'Daisies');
  assert.ok(endsOn(mine.endsAt, await daysOn(t0, 1)), `a day after it was made, not ${new Date(mine.endsAt).toISOString()}`);
  const line = await lineOf('Daisies');
  // On purpose since the list says when a link was last opened: nobody opened this one yet.
  assert.match(line, /^shared on .+ · ends .+ at \d\d:\d\d · no opens counted yet · https?:/);
  assert.ok(line.includes(` at ${await hhmm(mine.endsAt)} · `), line);
  assert.ok(line.endsWith('/share/' + mine.id), line);
  assert.equal((await fetch(app.url + 'share/' + mine.id)).status, 200);
  await closeSettings();
});

test('a link that works until stopped says so', async () => {
  await put(chat('c-ferns', 'Ferns'));
  await menu('Ferns', 'Share link'); await page.waitForSelector('#editor[open]');
  await page.selectOption('#ed-ttl', 'none');
  await createLink(); await toast(/^Link copied\./);
  const mine = (await links()).find(x => x.title === 'Ferns');
  assert.equal(Object.hasOwn(mine, 'endsAt'), false);
  // On purpose since the list says when a link was last opened: nobody opened this one yet.
  assert.match(await lineOf('Ferns'), /^shared on .+ · works until you stop sharing · no opens counted yet · https?:\/\/.+\/share\/[A-Za-z0-9_-]{20}$/);
  await closeSettings();
});

test('an ended link leaves the list and its page says it ended', async () => {
  await put(chat('c-moss', 'Moss'));
  await menu('Moss', 'Share link'); await page.waitForSelector('#editor[open]');
  await createLink(); await toast(/^Link copied\./);
  const mine = (await links()).find(x => x.title === 'Moss');
  assert.ok(endsOn(mine.endsAt, await daysOn(Date.now(), 7)), 'a week, as nothing else was picked');
  await lineOf('Moss');
  // Its end has come: the copy and the list on the server's disk say so (as a week from now would).
  const copyFile = path.join(app.dataDir, 'shares', mine.id + '.json'), listFile = path.join(app.dataDir, 'users', crypto.createHash('sha256').update(app.email).digest('hex').slice(0, 32), 'shares.json');
  const ended = Date.now() - 60000, copy = JSON.parse(fs.readFileSync(copyFile, 'utf8')), list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
  fs.writeFileSync(copyFile, JSON.stringify({ ...copy, endsAt: ended }));
  fs.writeFileSync(listFile, JSON.stringify({ list: list.list.map(x => (x.id === mine.id ? { ...x, endsAt: ended } : x)) }));
  const r = await fetch(app.url + 'share/' + mine.id), html = await r.text();
  assert.equal(r.status, 410); assert.match(html, /This link has ended\. The person who shared the chat can share it again\./); assert.equal(html.includes('About Moss'), false);
  await closeSettings();
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await seen('the ended link to leave the list', () => !!document.querySelector('#setShares') && ![...document.querySelectorAll('#setShares .pn-row')].some(r => /Moss/.test(r.textContent)));
  assert.equal((await links()).some(x => x.id === mine.id), false);
  await closeSettings();
});

test('a chat that is still being fetched is not shared', async () => {
  await put(chat('c-reeds', 'Reeds'));
  const posts = [], post = q => { if (q.method() === 'POST' && /\/api\/share$/.test(q.url())) posts.push(q.url()); };
  page.on('request', post);
  try {
    await ui.sl(() => { window.__sl.chats.find(c => c.id === 'c-reeds')._slim = true; });
    await menu('Reeds', 'Share link');
    await toast(/^This chat is still being fetched from the Sleutel server\. Try again in a moment\.$/);
    await sleep(300);
    assert.equal(await page.evaluate(() => document.getElementById('editor').open), false);
    assert.deepEqual(posts, []);
  } finally { page.off('request', post); await ui.sl(() => { delete window.__sl.chats.find(c => c.id === 'c-reeds')._slim; }); }
  assert.equal((await links()).some(x => x.title === 'Reeds'), false);
});

test('the question works by keyboard alone', async () => {
  await put(chat('c-clover', 'Clover'));
  const row = page.locator('#chatList .chat-item').filter({ has: page.locator('.chat-more[aria-label="Options for Clover"]') });
  await row.hover(); await row.locator('.chat-more').focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.menu');
  const at = () => page.evaluate(() => { const a = document.activeElement; return a.closest('.menu') ? a.textContent.trim() : a.id; });
  for (let i = 0; i < 12 && !/^Share link/.test(await at()); i++) await page.keyboard.press('ArrowDown');
  assert.match(await at(), /^Share link/);
  await page.keyboard.press('Enter'); await page.waitForSelector('#editor[open]');
  assert.equal(await at(), 'ed-ttl');                                            // the question opens on its one choice
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.inputValue('#ed-ttl'), 'month');
  for (let i = 0; i < 4 && (await at()) !== 'edSave'; i++) await page.keyboard.press('Tab');
  assert.equal(await at(), 'edSave');
  const t0 = Date.now();
  await page.keyboard.press('Enter'); await toast(/^Link copied\. Anyone with it can read this chat\.$/);
  const mine = (await links()).find(x => x.title === 'Clover');
  assert.ok(endsOn(mine.endsAt, await daysOn(t0, 30)), 'a month');
});

test('on a phone the question fits', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { ...CLOCK, hasTouch: true, isMobile: true } }), p = phone.page;
  try {
    await phone.use('anthropic', 'claude-haiku-5-5');
    await put(chat('c-ivy', 'Ivy'), phone);
    await phone.sl(() => window.__sl.openChat('c-ivy'));
    await p.click('#topTitleBtn'); await p.waitForSelector('.menu');
    await p.locator('.menu button').filter({ hasText: /^Share link/ }).first().click();
    await p.waitForSelector('#editor[open]');
    assert.deepEqual(await question(p), { title: 'Share this chat?', text: ABOUT, label: 'Link works for', ttl: TTL, picked: 'A week', yes: 'Create link' });
    const look = await p.evaluate(() => {
      const box = id => document.getElementById(id).getBoundingClientRect(), d = box('editor');
      return { page: document.documentElement.scrollWidth, left: d.left >= 0, right: d.right <= 390, select: box('ed-ttl').right <= d.right, save: box('edSave').right <= d.right,
        wide: [...document.querySelectorAll('#editor *')].filter(n => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== 'visible').map(n => n.id || n.className) };
    });
    assert.deepEqual(look, { page: 390, left: true, right: true, select: true, save: true, wide: [] });
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.getElementById('editor').open);
    assert.deepEqual(phone.errors, []);
  } finally { await phone.close(); }
});

test('Update link puts the chat as it is now under the same address', async () => {
  await put(chat('c-tulips', 'Tulips'));
  await menu('Tulips', 'Share link'); await page.waitForSelector('#editor[open]');
  await createLink(); await toast(/^Link copied\./);
  const mine = (await links()).find(x => x.title === 'Tulips');
  // A question and its answer come after the link was made: the link still shows the chat as it was.
  await ui.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'c-tulips');
    c.messages.push({ role: 'user', content: [{ type: 'text', text: 'When do they go in?' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Plant tulips in autumn.' }], provider: 'anthropic', model: 'claude-sonnet-5' });
    sl.saveChats(); });
  assert.equal((await (await fetch(app.url + 'share/' + mine.id)).text()).includes('Plant tulips in autumn.'), false);
  await lineOf('Tulips');
  await rowOptions('Tulips', 'Update link');
  await page.waitForSelector('#confirm[open]');
  assert.deepEqual(await asked(), { title: 'Update the shared copy?', yes: 'Update link',
    text: `Anyone with the link will see “Tulips” as it is now, with what was added since it was shared. The address stays the same, and the link still ends ${await dayAt(mine.endsAt)}.` });
  await page.click('#cfYes'); await toast(/^Link updated\. It shows the chat as it is now\.$/);
  const r = await fetch(app.url + 'share/' + mine.id), html = await r.text();
  assert.equal(r.status, 200); assert.ok(html.includes('Plant tulips in autumn.')); assert.ok(html.includes('All about Tulips'));
  const now = (await links()).find(x => x.id === mine.id);
  assert.deepEqual([now.at, now.endsAt], [mine.at, mine.endsAt]); assert.ok(now.updatedAt >= mine.at && now.updatedAt <= Date.now());
  // The row says it was updated, and the focus is back on its ⋯, whose menu it came from.
  assert.match(await named('Tulips').locator('.pn-main > span').textContent(), new RegExp(`^shared on ${await today()}, updated ${await today()} · ends `));
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Options for Tulips');
  await closeSettings();
});

test('Update says again that the copy shows the real names when the chat has masked names', async () => {
  await put(chat('c-irises', 'Irises'));
  await shareOf('c-irises', 'Irises');
  await lineOf('Irises');
  await rowOptions('Irises', 'Update link'); await page.waitForSelector('#confirm[open]');
  assert.equal((await asked()).text.includes('masked'), false);                // nothing is masked in it yet
  await page.click('#cfNo'); await seen('the question to close', () => !document.getElementById('confirm').open);
  // The chat masks a name now: the question says so, from the chat as it is at that moment.
  await ui.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'c-irises'); c.maskMap = { '[NAME_1]': 'Anna Jansen' }; sl.saveChats(); });
  await rowOptions('Irises', 'Update link'); await page.waitForSelector('#confirm[open]');
  const { text } = await asked();
  assert.ok(text.startsWith('Anyone with the link will see “Irises” as it is now, with what was added since it was shared. The copy shows the real names, not the masked ones. The address stays the same, and the link still ends '), text);
  await page.click('#cfYes'); await toast(/^Link updated\./);
  await closeSettings();
});

test('an ended or stopped link is not updated, and the list follows', async () => {
  await put(chat('c-willows', 'Willows')); await put(chat('c-poplars', 'Poplars'));
  const willows = await shareOf('c-willows', 'Willows'), poplars = await shareOf('c-poplars', 'Poplars');
  await lineOf('Willows'); await named('Poplars').waitFor();
  // Its end has come while the list was open (on the server's disk, as a week from now would).
  const ended = Date.now() - 60000, copy = JSON.parse(fs.readFileSync(copyFile(willows), 'utf8')), list = JSON.parse(fs.readFileSync(listFile(), 'utf8'));
  fs.writeFileSync(copyFile(willows), JSON.stringify({ ...copy, endsAt: ended }));
  fs.writeFileSync(listFile(), JSON.stringify({ list: list.list.map(x => (x.id === willows ? { ...x, endsAt: ended } : x)) }));
  await rowOptions('Willows', 'Update link'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
  await toast(/^This link has ended\. Share the chat again for a new link\.$/);
  await seen('the ended link to leave the list', () => ![...document.querySelectorAll('#setShares .pn-main > b')].some(b => b.textContent === 'Willows'));
  const focus = () => page.evaluate(() => { const a = document.activeElement; return !!a && (a.id === 'ss-setShares' || !!a.closest('#setShares')); });
  assert.equal(await focus(), true, 'the focus stays in the list');
  assert.equal((await fetch(app.url + 'share/' + willows)).status, 410);
  // Stopped on another device while this list was open.
  const r = await fetch(app.url + 'api/share/' + poplars, { method: 'DELETE', headers: { 'x-sleutel': '1', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 200);
  await rowOptions('Poplars', 'Update link'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
  await toast(/^This link was stopped on another device\.$/);
  await seen('the stopped link to leave the list', () => ![...document.querySelectorAll('#setShares .pn-main > b')].some(b => b.textContent === 'Poplars'));
  assert.equal(await focus(), true, 'the focus stays in the list');
  assert.equal((await fetch(app.url + 'share/' + poplars)).status, 404);
  assert.equal((await links()).some(x => x.id === willows || x.id === poplars), false);
  await closeSettings();
});

test('Update after another device deleted the chat says so, fetches that news, and the link leaves the list', async () => {
  await put(chat('c-hazels', 'Hazels')); await put(chat('c-alders', 'Alders'));
  const hazels = await shareOf('c-hazels', 'Hazels'); await shareOf('c-alders', 'Alders');
  await lineOf('Hazels'); await named('Alders').waitFor();
  // The page asks for news by itself only while it says it is in view (every 30 seconds): here it hears of the delete
  // only through what Update link does, not from a pull that happens to come between the delete and the click.
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }));
  try {
    // The other device deletes the chat while this list is open, and the server takes its link along.
    await probe.asDevice(app, 'phone').del('c-hazels');
    await until(async () => !(await links()).some(x => x.id === hazels), 'the server to take the link of Hazels back');
    await rowOptions('Hazels', 'Update link'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    await toast(/^This chat was deleted on another device, so its link cannot be updated\.$/);
    await seen('the deleted chat to leave the sidebar', () => !document.querySelector('#chatList .chat-more[aria-label="Options for Hazels"]'));
    await seen('its link to leave the list', () => ![...document.querySelectorAll('#setShares .pn-main > b')].some(b => b.textContent === 'Hazels'));
  } finally { await page.evaluate(() => { delete document.visibilityState; }); }
  assert.equal(await page.evaluate(() => { const a = document.activeElement; return !!a && (a.id === 'ss-setShares' || !!a.closest('#setShares')); }), true, 'the focus stays in the list');
  assert.equal(await named('Alders').count(), 1);
  assert.equal((await fetch(app.url + 'share/' + hazels)).status, 404);
  await closeSettings();
});

// A 409 says the chat was deleted on another device, but the pull it asks for can keep the chat (one changed here and not
// pushed yet is kept, core/sync-rules.js). The page then forgets nothing of the chat: a link made of it afterwards shows
// in Shared links, with Stop sharing. Seen failing before the cure (8884e18): the chat was taken for deleted for the life
// of the page, so its new link stayed out of the list.
test('a chat that an Update link answer said was deleted, and that the pull keeps, still shows its links', async () => {
  await put(chat('c-maples', 'Maples'));
  const first = await shareOf('c-maples', 'Maples');
  await lineOf('Maples');
  let second = null;
  await page.route('**/api/share/' + first, r => (r.request().method() === 'PUT' ? r.fulfill({ status: 409, json: { error: 'This chat was deleted.' } }) : r.fallback()));
  try {
    await rowOptions('Maples', 'Update link'); await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    await toast(/^This chat was deleted on another device, so its link cannot be updated\.$/);
  } finally { await page.unroute('**/api/share/' + first); }
  try {
    // The server still has the chat, so the pull keeps it.
    await ui.sl(() => window.__sl.sync.pull());
    await sleep(500);
    assert.equal(await page.locator('#chatList .chat-more[aria-label="Options for Maples"]').count(), 1, 'the chat stays');
    await closeSettings();
    second = await shareOf('c-maples', 'Maples');
    await ui.sl(() => window.__sl.openSettingsTab('data'));
    await seen('a link of the chat in the list', () => [...document.querySelectorAll('#setShares .pn-main > b')].some(b => b.textContent === 'Maples'));
  } finally {
    await ui.sl(async ids => { for (const id of ids) if (id) await window.__sl.sync.api('DELETE', '/share/' + id, {}).catch(() => {}); }, [first, second]);
    await closeSettings();
  }
});

test('the list says when each link was last opened', async () => {
  await put(chat('c-lilies', 'Lilies')); await put(chat('c-asters', 'Asters'));
  const lilies = await shareOf('c-lilies', 'Lilies');
  assert.ok((await lineOf('Lilies')).includes(' · no opens counted yet · '));
  await closeSettings();
  const t0 = Date.now();
  assert.equal((await fetch(app.url + 'share/' + lilies)).status, 200);
  await shareOf('c-asters', 'Asters');
  const opened = (await links()).find(x => x.id === lilies).lastOpened;
  assert.ok(opened >= t0 - 1000 && opened <= Date.now(), String(opened));
  const line = await lineOf('Lilies');
  assert.ok(line.includes(` · last opened ${await dayAt(opened)} · `), line);
  assert.ok((await named('Asters').locator('.pn-main > span').textContent()).includes(' · no opens counted yet · '));
  await closeSettings();
});

test('a chat that is not on this device cannot have its link updated here', async () => {
  // A link made on another device, of a chat this one does not have; and one of a private chat, which never leaves it.
  await shareOf('c-elsewhere', 'Elsewhere');
  await ui.sl(() => { const sl = window.__sl; sl.app.chats.unshift({ id: 'c-hushed', title: 'Hushed', private: true, createdAt: Date.now(), updatedAt: Date.now(), messages: [{ role: 'user', content: [{ type: 'text', text: 'Only here' }] }] }); sl.renderAll(); });
  await shareOf('c-hushed', 'Hushed');
  const puts = [], watch = q => { if (q.method() === 'PUT' && /\/api\/share\//.test(q.url())) puts.push(q.url()); };
  page.on('request', watch);
  try {
    await lineOf('Elsewhere'); await named('Hushed').waitFor();
    for (const title of ['Elsewhere', 'Hushed']) {
      await rowOptions(title, 'Update link');
      await toast(/^This chat is not on this device, so its link cannot be updated here\.$/);
      assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false, title);
    }
    await sleep(300);
    assert.deepEqual(puts, []);
  } finally { page.off('request', watch); await ui.sl(() => { const sl = window.__sl; sl.app.chats.splice(sl.app.chats.findIndex(c => c.id === 'c-hushed'), 1); sl.renderAll(); }); }
  await closeSettings();
});

test('a link of no chat has no Update link', async () => {
  // As a link of before could be: its line in the list names no chat.
  const id = 'looseLeaf_0123456789', at = Date.now() - 3 * DAY, list = JSON.parse(fs.readFileSync(listFile(), 'utf8'));
  fs.writeFileSync(copyFile(id), JSON.stringify({ at, owner: path.basename(path.dirname(listFile())), chat: { title: 'Loose leaf', messages: [{ role: 'user', text: 'of no chat', files: [], model: '' }] } }));
  fs.writeFileSync(listFile(), JSON.stringify({ list: [...list.list, { id, title: 'Loose leaf', at }] }));
  await lineOf('Loose leaf');
  const buttons = await named('Loose leaf').locator('.pn-acts > button').evaluateAll(l => l.map(b => b.getAttribute('aria-label') || b.textContent));
  assert.deepEqual(buttons, ['Copy link to Loose leaf', 'Stop sharing Loose leaf']);
  assert.equal(await named('Loose leaf').locator('.row-menu').count(), 0);
  await closeSettings();
});

// A chat of more than 500 messages: the copy holds its last 500 (api/lib/shares.js), and the question, the toast after
// it and Update link say so; a shorter chat keeps the words of before (the tests above).
test('sharing a chat of more than 500 messages says that only its last 500 go into the copy', async () => {
  const c = chat('c-long', 'Long garden diary');
  c.messages = Array.from({ length: 600 }, (_, i) => (i % 2 ? { role: 'assistant', content: [{ type: 'text', text: `answer ${i + 1}` }], provider: 'anthropic', model: 'claude-sonnet-5' }
    : { role: 'user', content: [{ type: 'text', text: `question ${i + 1}` }] }));
  await put(c);
  await menu('Long garden diary', 'Share link'); await page.waitForSelector('#editor[open]');
  assert.equal((await question()).text, 'Anyone with the link can read a copy of this chat as it is now (file names, no file contents). Only its last 500 messages go into the copy. You can stop sharing at any time.');
  await page.click('#edSave');
  await toast(/^Link copied\. Anyone with it can read the last 500 messages of this chat; the 100 before them are not in the copy\.$/);
  const mine = (await links()).find(x => x.title === 'Long garden diary');
  const html = await (await fetch(app.url + 'share/' + mine.id)).text();
  assert.ok(html.includes('The first 100 messages of this chat are not in this copy.'));
  assert.ok(html.includes('answer 600')); assert.equal(html.includes('>question 1<'), false);
  await lineOf('Long garden diary');
  await rowOptions('Long garden diary', 'Update link');
  await page.waitForSelector('#confirm[open]');
  await page.click('#cfYes'); await toast(/^Link updated\. It shows the last 500 messages of the chat as it is now\.$/);
  await closeSettings();
});

// The refusals of an update of a link that ended (410), was stopped (404) or whose chat was deleted (409) are asked
// for above: the browser logs those.
test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: the server responded with a status of (404 \(Not Found\)|409 \(Conflict\)|410 \(Gone\))$/.test(e)), []);
});

// IMPROVE3: shared links keep the floor of sync on the server (api/lib/shares.js): a copy it has no room for is refused
// with 507 { error: 'disk' }, and the page says that the server is full, not that trying again helps.
test('a link the server has no room for says so, on Create link and on Update link', async () => {
  const NO_ROOM = 'The Sleutel server has no room left, so this was not saved. Whoever runs the server can free some space on its disk.';
  await put(chat('c-full', 'Full disk'));
  await shareOf('c-full', 'Full disk');
  await lineOf('Full disk');
  const full = r => (['POST', 'PUT'].includes(r.request().method()) ? r.fulfill({ status: 507, contentType: 'application/json', body: '{"error":"disk"}' }) : r.fallback());
  await page.route(/\/api\/share(\/[A-Za-z0-9_-]+)?$/, full);
  try {
    await rowOptions('Full disk', 'Update link');
    await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    await toast(new RegExp('^' + NO_ROOM.replace(/[.]/g, '\\.') + '$'));
    await closeSettings();
    await menu('Full disk', 'Share link'); await page.waitForSelector('#editor[open]');
    await page.click('#edSave');
    await seen('the words under the question', t => document.querySelector('#edBody [role=alert]').textContent === t, NO_ROOM);
    assert.equal(await page.evaluate(() => document.getElementById('editor').open), true);
    await page.click('#edCancel');
    await seen('the question to close', () => !document.getElementById('editor').open);
  } finally { await page.unroute(/\/api\/share(\/[A-Za-z0-9_-]+)?$/, full); }
  assert.equal((await links()).filter(x => x.title === 'Full disk').length, 1, 'no second link');
});

/* ================= IMPROVE3 part 2: long chats, refusals and a list that cannot be had ================= */

// IMPROVE3 (c7, recent-5): the page keeps to the rules of a copy (features/shares.js copyOf, api/lib/shares.js cleanOf):
// the last messages of the chat, at most 500 and at most 8,000,000 characters of text. It sends only those, with how
// many came before them, so a long chat is no longer refused as too large; and it says how many go into the copy.
// 700 messages of 64,000 characters: 8,000,000 / 64,000 = 125 go, the 575 before them do not. The chat is kept in this
// tab only (it is far larger than a chat the browser or the sync keeps), and it goes again at the end.
test('a chat of 700 messages of 64,000 characters shares its last 125, and the question, the request and the words say so', async () => {
  await ui.sl(() => {
    const sl = window.__sl, part = 'The roof needs new tiles along the north side. '.repeat(1362).slice(0, 64000), now = Date.now();
    sl.app.chats.unshift({ id: 'c-roof', title: 'Roof diary', createdAt: now, updatedAt: now, messages: Array.from({ length: 700 }, (_, i) => (i % 2
      ? { role: 'assistant', content: [{ type: 'text', text: part }], provider: 'anthropic', model: 'claude-sonnet-5' } : { role: 'user', content: [{ type: 'text', text: part }] })) });
  });
  try {
    const shareIt = () => ui.sl(async () => { const m = await import('/app/features/shares.js'); m.shareChat(window.__sl.app.chats.find(c => c.id === 'c-roof')); });
    await shareIt(); await page.waitForSelector('#editor[open]');
    assert.equal((await question()).text, 'Anyone with the link can read a copy of this chat as it is now (file names, no file contents). Only its last 125 messages go into the copy. You can stop sharing at any time.');
    const sent = page.waitForRequest(r => /\/api\/share$/.test(r.url()) && r.method() === 'POST'), statuses = [];
    const onResponse = r => { if (/\/api\/share$/.test(r.url())) statuses.push(r.status()); };
    page.on('response', onResponse);
    try {
      await page.click('#edSave');
      await toast(/^Link copied\. Anyone with it can read the last 125 messages of this chat; the 575 before them are not in the copy\.$/);
    } finally { page.off('response', onResponse); }
    const body = JSON.parse((await sent).postData());
    assert.equal(body.chat.messages.length, 125); assert.equal(body.before, 575); assert.deepEqual(statuses, [200]);
    assert.deepEqual(Object.keys(body.chat), ['id', 'title', 'messages']);
    const mine = (await links()).find(x => x.title === 'Roof diary');
    assert.ok((await (await fetch(app.url + 'share/' + mine.id)).text()).includes('The first 575 messages of this chat are not in this copy.'));
    await lineOf('Roof diary');
    const put = page.waitForRequest(r => /\/api\/share\//.test(r.url()) && r.method() === 'PUT');
    await rowOptions('Roof diary', 'Update link');
    await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    await toast(/^Link updated\. It shows the last 125 messages of the chat as it is now\.$/);
    const again = JSON.parse((await put).postData());
    assert.equal(again.chat.messages.length, 125); assert.equal(again.before, 575);
    await closeSettings();
  } finally {
    await ui.sl(() => { const sl = window.__sl, i = sl.app.chats.findIndex(c => c.id === 'c-roof'); if (i >= 0) sl.app.chats.splice(i, 1); });
  }
});

// A refusal of the server says what it means: a chat too large for this server cannot be shared by trying again, so the
// words do not say to; any other failure says what the Sleutel server did (core/server.js serverWords).
test('a chat the server finds too large says so without Try again, and a failure of the server says what it did', async () => {
  await put(chat('c-refused', 'Refused chat'));
  await shareOf('c-refused', 'Refused chat');
  const answers = [[413, { error: 'too large' }, 'This chat is too large to share on this server.'],
    [500, { error: 'Server error' }, 'The Sleutel server did not answer properly (error 500). Try again in a moment.']];
  let answer = null;
  const refuse = r => (['POST', 'PUT'].includes(r.request().method()) ? r.fulfill({ status: answer[0], contentType: 'application/json', body: JSON.stringify(answer[1]) }) : r.fallback());
  await page.route(/\/api\/share(\/[A-Za-z0-9_-]+)?$/, refuse);
  try {
    await menu('Refused chat', 'Share link'); await page.waitForSelector('#editor[open]');
    for (const a of answers) {
      answer = a;
      await page.click('#edSave');
      await seen(`the words for ${a[0]} under the question`, t => { const l = document.querySelector('#edBody [role=alert]'); return !!l && l.textContent === t; }, a[2]);
      assert.equal(await page.evaluate(() => document.getElementById('editor').open), true);
      if (a[0] === 413) assert.doesNotMatch(await page.locator('#editor').innerText(), /Try again/);
    }
    await page.click('#edCancel');
    await seen('the question to close', () => !document.getElementById('editor').open);
    await lineOf('Refused chat');
    for (const a of answers) {
      answer = a;
      await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
      await rowOptions('Refused chat', 'Update link');
      await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
      await toast(new RegExp('^' + a[2].replace(/[.()]/g, '\\$&') + '$'));
    }
    await closeSettings();
  } finally { await page.unroute(/\/api\/share(\/[A-Za-z0-9_-]+)?$/, refuse); }
  assert.equal((await links()).filter(x => x.title === 'Refused chat').length, 1, 'no second link');
});

// IMPROVE3 (errors-1): a list of links that cannot be had says so, with Try again, and never 'No shared chats': the person
// has links that still work. A list known before in this page load stays under the line. Stop sharing that fails says
// that sharing was not stopped and why.
test('the list of shared links says when it could not be loaded, with Try again, and never that there are none', async () => {
  await put(chat('c-kept', 'Kept link'));
  await shareOf('c-kept', 'Kept link');
  const note = () => page.evaluate(() => { const n = document.querySelector('#setShares .data-note[role=status]'); return n ? n.textContent : null; });
  const heading = () => page.evaluate(() => document.activeElement && document.activeElement.id);
  for (const [down, words] of [[r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) }), 'The Sleutel server did not answer properly (error 500). Try again in a moment.'],
    [r => r.abort('connectionrefused'), 'The Sleutel server could not be reached. Try again in a moment.']]) {
    await page.route('**/api/shares', down);
    try {
      await ui.reload();
      await ui.sl(() => window.__sl.openSettingsTab('data'));
      await seen('the line that the list could not be loaded', () => !!document.querySelector('#setShares .data-note[role=status]'));
      assert.equal(await note(), 'Your shared links could not be loaded. ' + words);
      assert.doesNotMatch(await page.locator('#setShares').innerText(), /No shared chats/);
      const again = page.locator('#setShares button', { hasText: /^Try again$/ });
      assert.match(await again.getAttribute('class'), /^btn btn-small\b/);
      // Try again while the list still cannot be had: the focus goes to the line that says so, drawn anew, so that a
      // reader hears that it failed again (the heading alone would sound the same as a list that came).
      await again.click();
      await seen('the focus on the line that the list could not be loaded', () => { const a = document.activeElement; return !!a && a.matches('#setShares .data-note[role=status]'); });
      assert.equal(await note(), 'Your shared links could not be loaded. ' + words);
      await page.unroute('**/api/shares', down);
      await again.click();
      await named('Kept link').waitFor();
      assert.equal(await note(), null, 'the line goes once the list came');
      await seen('the focus on the heading of Shared links', () => document.activeElement && document.activeElement.id === 'ss-setShares');
      assert.equal(await heading(), 'ss-setShares');
      // A list known before in this page load stays under the line when the next load fails.
      await closeSettings();
      await page.route('**/api/shares', down);
      await ui.sl(() => window.__sl.openSettingsTab('data'));
      await seen('the line again', () => !!document.querySelector('#setShares .data-note[role=status]'));
      assert.equal(await note(), 'Your shared links could not be loaded. ' + words);
      assert.equal(await named('Kept link').count(), 1, 'the row of the list known before stays');
    } finally { await page.unroute('**/api/shares', down); }
    await closeSettings();
  }
  // Stop sharing that fails says that sharing was not stopped only when the page knows: the device is offline, or the
  // server refused it (4xx). The server takes the copy away before it writes the list, so a full disk (507), a failure of
  // 500 and more, or a connection that broke may each have left the link stopped: those say that it may not have
  // stopped, and a full disk says what to do, without two sentences that repeat each other.
  await lineOf('Kept link');
  const OFFLINE = 'offline';
  const answers = [[r => r.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'disk' }) }),
    'Sharing may not have stopped. The Sleutel server has no room left on its disk. Whoever runs the server can free some space; then choose Stop sharing again.'],
  [r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) }),
    'Sharing may not have stopped. The Sleutel server did not answer properly (error 500). Try again in a moment.'],
  [r => r.abort('connectionrefused'), 'Sharing may not have stopped. The Sleutel server could not be reached. Try again in a moment.'],
  [r => r.fulfill({ status: 429, contentType: 'text/html', body: '<html><body>429 Too Many Requests</body></html>' }),
    'Sharing was not stopped. The Sleutel server did not answer properly (error 429). Try again in a moment.'],
  [OFFLINE, 'Sharing was not stopped. This device is offline. Try again once it is back online.']];
  for (const [answer, words] of answers) {
    const lost = r => (r.request().method() === 'DELETE' ? answer(r) : r.fallback());
    if (answer === OFFLINE) await ui.ctx.setOffline(true); else await page.route(/\/api\/share\/[A-Za-z0-9_-]+$/, lost);
    try {
      await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
      await named('Kept link').getByRole('button', { name: 'Stop sharing Kept link' }).click();
      await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
      await toast(new RegExp('^' + words.replace(/[.()]/g, '\\$&') + '$'));
      assert.equal(await named('Kept link').count(), 1, 'the link stays in the list');
    } finally { if (answer === OFFLINE) await ui.ctx.setOffline(false); else await page.unroute(/\/api\/share\/[A-Za-z0-9_-]+$/, lost); }
  }
  await closeSettings();
  assert.equal((await links()).filter(x => x.title === 'Kept link').length, 1, 'the link still works');
});

// IMPROVE3 fix round: a sign-in to this site that ran out is renewed in another tab, which keeps this page and a private
// chat that is open (core/server.js SIGNED_OUT_ELSEWHERE, as a compared answer and an agent say). Shared links, Create
// link, Update link and Stop sharing have no Reload of their own, and a reload would end the private chat without asking;
// and Try again helps once the person signed in from the other tab.
test('signed out of this site while a private chat is open, the shared links say to sign in from another tab, never to reload', async () => {
  const ELSEWHERE = 'You are signed out of this site. Open this site in another tab to sign in again.';
  const exactly = t => new RegExp('^' + t.replace(/[.()]/g, '\\$&') + '$');
  await put(chat('c-signed', 'Signed out chat'));
  await shareOf('c-signed', 'Signed out chat');
  await lineOf('Signed out chat'); await closeSettings();
  await page.click('#newChat'); await page.click('#privBtn');
  await ui.say('say: my private notes about the trip'); await ui.reply(/my private notes about the trip/);
  const priv = await ui.sl(() => { const c = window.__sl.current(); return { id: c.id, private: !!c.private, n: c.messages.length }; });
  assert.equal(priv.private, true);
  const SIGN_IN = r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login' }, body: '' });
  await page.route('**/api/shares', SIGN_IN); await page.route(/\/api\/share(\/[A-Za-z0-9_-]+)?$/, SIGN_IN);
  try {
    await ui.sl(() => window.__sl.openSettingsTab('data'));
    await seen('the line that the list could not be loaded', () => !!document.querySelector('#setShares .data-note[role=status]'));
    assert.equal(await page.evaluate(() => document.querySelector('#setShares .data-note[role=status]').textContent), 'Your shared links could not be loaded. ' + ELSEWHERE);
    assert.doesNotMatch(await page.locator('#setShares').innerText(), /Reload/);
    await rowOptions('Signed out chat', 'Update link');
    await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    await toast(exactly(ELSEWHERE));
    await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
    await named('Signed out chat').getByRole('button', { name: 'Stop sharing Signed out chat' }).click();
    await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    // The sign-in page answered in the API's place: the request never reached it, so the link still works.
    await toast(exactly('Sharing was not stopped. ' + ELSEWHERE));
    await closeSettings();
    await menu('Signed out chat', 'Share link'); await page.waitForSelector('#editor[open]');
    await page.click('#edSave');
    await seen('the words under the question', t => { const l = document.querySelector('#edBody [role=alert]'); return !!l && l.textContent === t; }, ELSEWHERE);
    await page.click('#edCancel');
    assert.deepEqual(await ui.sl(() => { const c = window.__sl.current(); return { id: c.id, private: !!c.private, n: c.messages.length }; }), priv, 'the private chat is still open');
  } finally {
    await page.unroute('**/api/shares', SIGN_IN).catch(() => {}); await page.unroute(/\/api\/share(\/[A-Za-z0-9_-]+)?$/, SIGN_IN).catch(() => {});
    await page.evaluate(() => { for (const id of ['editor', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); } });
    await page.click('#newChat');
  }
  assert.equal((await links()).filter(x => x.title === 'Signed out chat').length, 1, 'the link still works');
});

// Merge of IMPROVE3 part 2: Stop sharing a chat with several links asks the server once for each. When the first ones
// stop and a later one fails, the words say how many stopped, and speak of the rest as not stopped (the server refused
// it) or as perhaps stopped (a failure of the server, whose answer may have come after the copy went): never that
// sharing was not stopped, which would be wrong for the links that did stop.
test('Stop sharing a chat of two links whose second one fails says that one of them stopped', async () => {
  const exactly = t => new RegExp('^' + t.replace(/[.()]/g, '\\$&') + '$');
  const cases = [[r => r.fulfill({ status: 429, contentType: 'text/html', body: '<html><body>429 Too Many Requests</body></html>' }),
    '1 of its 2 links stopped working. The other link was not stopped. The Sleutel server did not answer properly (error 429). Try again in a moment.'],
  [r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) }),
    '1 of its 2 links stopped working. The other link may not have stopped. The Sleutel server did not answer properly (error 500). Try again in a moment.']];
  for (const [i, [answer, words]] of cases.entries()) {
    const id = 'c-two-' + i, title = 'Two links ' + i;
    await put(chat(id, title));
    const ids = [await shareOf(id, title), await shareOf(id, title)];
    await lineOf(title); await closeSettings();
    let n = 0;
    const second = r => (r.request().method() === 'DELETE' && ++n === 2 ? answer(r) : r.fallback());
    await page.route(/\/api\/share\/[A-Za-z0-9_-]+$/, second);
    try {
      await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
      await menu(title, 'Stop sharing');
      await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
      await toast(exactly(words));
    } finally { await page.unroute(/\/api\/share\/[A-Za-z0-9_-]+$/, second); }
    const left = (await links()).filter(x => ids.includes(x.id));
    assert.equal(n, 2, 'both links were asked');
    assert.equal(left.length, 1, 'one link stopped, the other still works');
    // The page's list follows: the link that stopped has left it, the other stays, and Stop sharing still shows.
    await lineOf(title); await closeSettings();
    assert.equal(await named(title).count(), 1, 'only the link that still works is listed');
  }
});

// IMPROVE4 note 16 (recent-3): the page asks the server for the list of shared links four seconds after it loads. When
// that one answer failed (nginx restarting, a slow server), nothing asked again in that page load: the menu of a shared
// chat had only Share link, no Stop sharing, and its Delete kept silent about the link. Now, while no list came, the list
// is asked again after each round of sync that ends well, at most once a minute, and when the device comes back online,
// until one answers; and until then Delete says that any shared links stop working too. Seen failing at the base
// (569a6c8): GET /api/shares was asked once in 12 s, the menu had only Share link and Delete added nothing (the probe
// recent/shares-first-load of the review of 0cd4726).
const NGINX_502 = '<html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body>\r\n<center><h1>502 Bad Gateway</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n';
// The page's clock s seconds ahead (Date.now only), and back.
const ahead = s => page.evaluate(s => { if (!window.__realNow) window.__realNow = Date.now.bind(Date); Date.now = () => window.__realNow() + s * 1000; }, s);
const clockBack = () => page.evaluate(() => { if (window.__realNow) { Date.now = window.__realNow; delete window.__realNow; } });
// What the menu of a chat offers of sharing, and what its Delete adds about links.
const sharing = id => ui.sl(async id => { const m = await import('/app/features/shares.js'), c = window.__sl.chats.find(x => x.id === id); return { menu: m.shareEntries(c).map(e => e.label), note: m.linksNote(id) }; }, id);
const round = () => ui.sl(() => window.__sl.sync.push());
const UNKNOWN = 'If it has shared links, they stop working too.';
test('a list of shared links that failed at the load is asked again after a round of sync, at most once a minute, until one comes', async () => {
  await put(chat('c-late', 'Late list'));
  await shareOf('c-late', 'Late list');
  let asked = 0, fail = true;
  const gate = r => { if (r.request().method() !== 'GET') return r.fallback(); asked++; return fail ? r.fulfill({ status: 502, contentType: 'text/html', body: NGINX_502 }) : r.fallback(); };
  await page.route('**/api/shares', gate);
  try {
    await ui.reload();
    await until(() => asked === 1, 'the first ask of the list, four seconds after the load');
    await sleep(300);
    assert.deepEqual(await sharing('c-late'), { menu: ['Share link'], note: UNKNOWN }, 'no list yet: Delete cannot know of a link, and says so');
    // The Delete of the chat says it, and Undo puts the chat back.
    await menu('Late list', 'Delete');
    await toast(new RegExp('^Chat deleted\\. ' + UNKNOWN.replace(/\./g, '\\.') + '$'));
    await page.locator('#toast button', { hasText: 'Undo' }).click();
    await until(() => ui.sl(() => window.__sl.chats.some(c => c.id === 'c-late')), 'the chat back after Undo');
    // Rounds of sync that end well within the minute of the last ask do not ask again.
    for (let k = 0; k < 3; k++) await round();
    await sleep(300);
    assert.equal(asked, 1, 'not asked again within the minute');
    // A minute on, the next round that ends well asks again (it still fails), and one more round right after it does not.
    await ahead(61); await round();
    await until(() => asked === 2, 'the list asked again after a round a minute later');
    await round(); await sleep(300);
    assert.equal(asked, 2, 'at most once a minute');
    assert.equal((await sharing('c-late')).note, UNKNOWN);
    // Another minute on the list comes: the menu offers Stop sharing, and Delete names the link.
    fail = false;
    await ahead(122); await round();
    await until(async () => (await sharing('c-late')).menu.includes('Stop sharing'), 'the menu to offer Stop sharing');
    assert.equal(asked, 3);
    assert.equal((await sharing('c-late')).note, 'Its shared link stops working too.');
    // A list that came stops the asking: neither a round a minute later nor coming back online asks again.
    await ahead(300); await round();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await sleep(500);
    assert.equal(asked, 3, 'asked no more once a list came');
  } finally { await page.unroute('**/api/shares', gate); await clockBack(); }
});

test('a list of shared links that failed at the load is asked again when the device comes back online', async () => {
  let asked = 0, fail = true;
  const gate = r => { if (r.request().method() !== 'GET') return r.fallback(); asked++; return fail ? r.abort('connectionrefused') : r.fallback(); };
  await page.route('**/api/shares', gate);
  try {
    await ui.reload();
    await until(() => asked === 1, 'the first ask of the list');
    await sleep(300);
    assert.deepEqual(await sharing('c-late'), { menu: ['Share link'], note: UNKNOWN });
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(() => asked === 2, 'the list asked again when the device came back online');
    fail = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(async () => (await sharing('c-late')).menu.includes('Stop sharing'), 'the menu to offer Stop sharing');
    assert.equal(asked, 3);
  } finally { await page.unroute('**/api/shares', gate); }
});

// The sign-in check (GET /api/me) of the load failed, as it does while nginx answers 502 during the restart of the API at
// every update: sync is not on yet at the first ask of the list, four seconds after the load, so that ask cannot be made.
// It is not lost: the first round of sync that ends well once sync is on (core/sync.js asks /api/me again 20 s later)
// asks for the list. Seen failing before the repair (the probe p4-shares of the person's check of IMPROVE4 step 4):
// GET /api/shares was never asked in that page load, the menu had only Share link, and every Delete said it could not
// know of a link.
test('a list of shared links that could not be asked at the load, as the sign-in check failed, is asked once sync is on', async () => {
  let asked = 0, me = 1;
  const count = r => { if (r.request().method() === 'GET') asked++; return r.fallback(); };
  const sign = r => (me-- > 0 ? r.fulfill({ status: 502, contentType: 'text/html', body: NGINX_502 }) : r.fallback());
  await page.route('**/api/shares', count);
  await page.route('**/api/me', sign);
  try {
    await page.reload();
    await sleep(6000);
    assert.equal(await ui.sl(() => window.__sl.sync.on()), false, 'sync is not on: the sign-in check failed');
    assert.equal(asked, 0, 'no list can be asked without the server');
    await until(() => ui.sl(() => window.__sl.sync.on() && window.__sl.sync.fresh()), 'sync on, after the sign-in check was asked again', 60000);
    await round();
    await until(async () => (await sharing('c-late')).menu.includes('Stop sharing'), 'the menu to offer Stop sharing');
    assert.equal(asked, 1, 'asked once');
    assert.equal((await sharing('c-late')).note, 'Its shared link stops working too.');
  } finally { await page.unroute('**/api/shares', count); await page.unroute('**/api/me', sign); }
});

// A text pasted into a question (an attachment of its own since IMPROVE3, core/message.js pastedText) goes whole into the
// copy, in the text of the question (shownOf), although the thread shows it under a file chip: the questions of Share
// link and Update link say so, so that nobody takes '(no file contents)' for it. A chat without one reads as before.
const PASTED = Array.from({ length: 120 }, (_, i) => `row ${i + 1}: order 4417 shipped`).join('\n');
const pastedChat = (id, title) => ({ ...chat(id, title), messages: [
  { role: 'user', content: [{ type: 'text', fileName: 'Pasted text.txt', text: `<file name="Pasted text.txt">\n${PASTED}\n</file>`, pasted: true }, { type: 'text', text: 'Which orders shipped?' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'All of them.' }], provider: 'anthropic', model: 'claude-sonnet-5' }] });
test('Share link and Update link say that the texts pasted into the questions are in the copy', async () => {
  await put(pastedChat('c-pasted', 'Orders'));
  await menu('Orders', 'Share link'); await page.waitForSelector('#editor[open]');
  assert.equal((await question()).text, 'Anyone with the link can read a copy of this chat as it is now (file names, no file contents; the texts you pasted into your messages are in it). You can stop sharing at any time.');
  let body = null;
  const seeBody = r => { if (r.request().method() === 'POST') body = r.request().postDataJSON(); return r.fallback(); };
  await page.route('**/api/share', seeBody);
  try { await createLink(); await toast(/^Link copied\./); } finally { await page.unroute('**/api/share', seeBody); }
  assert.ok(body.chat.messages[0].text.includes('row 120: order 4417 shipped'), 'the pasted text is in the copy');
  await lineOf('Orders');
  await rowOptions('Orders', 'Update link'); await page.waitForSelector('#confirm[open]');
  const { text } = await asked();
  assert.ok(text.startsWith('Anyone with the link will see “Orders” as it is now, with what was added since it was shared. The texts you pasted into your messages are in it. The address stays the same'), text);
  await page.click('#cfNo'); await seen('the question to close', () => !document.getElementById('confirm').open);
  await closeSettings();
  // A chat without a pasted text: the words of before.
  await menu('Late list', 'Share link'); await page.waitForSelector('#editor[open]');
  assert.equal((await question()).text, ABOUT);
  await page.evaluate(() => document.getElementById('editor').close());
});

// A reason to ask that comes while an ask is still on its way is not lost: the device comes back online while the ask
// made before is still failing, and the list is asked once more after it. Seen failing before the repair: the 'online'
// was dropped while an ask was on its way, so the menu kept only Share link (the flaky run of the test before this one).
test('coming back online while an ask of the list is still failing asks once more after it', async () => {
  let asked = 0, fail = true, slow = null;
  const gate = async r => {
    if (r.request().method() !== 'GET') return r.fallback();
    asked++;
    if (!fail) return r.fallback();
    if (asked === 2) await new Promise(ok => { slow = ok; });      // the second ask hangs until the test lets it fail
    return r.abort('connectionrefused');
  };
  await page.route('**/api/shares', gate);
  try {
    await ui.reload();
    await until(() => asked === 1, 'the first ask of the list');
    await sleep(300);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(() => asked === 2 && slow, 'the second ask, on its way');
    fail = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));     // while the second ask is on its way
    await sleep(300);
    slow();
    await until(async () => (await sharing('c-late')).menu.includes('Stop sharing'), 'the menu to offer Stop sharing');
    assert.equal(asked, 3);
  } finally { if (slow) slow(); await page.unroute('**/api/shares', gate); }
});

// IMPROVE5 note 7 (ideas-3): Share this reply, under a reply, makes a link to that reply and the question nearest before
// it, and to nothing else of the chat. Before it, the only way to share was the whole chat (Share link in the chat's
// menu): the buttons under a reply had no share (the review's PROBE-C: Copy reply, Read aloud, Open in canvas, Download
// reply, Branch from here, Retry, Delete reply), and the only dialog said 'a copy of this chat' (PROBE-G). The copy, its
// line in the list and the POST say part: true; Settings › Data controls › Shared links names the row 'One reply · ' with
// Copy link and Stop sharing and no Update link; Stop sharing from the chat's menu stops it with the chat's other links.
const twoTurns = (id, title) => ({ ...chat(id, title), messages: [
  { role: 'user', content: [{ type: 'text', text: 'What grows in shade?' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'Ferns and hostas grow in shade.' }], provider: 'anthropic', model: 'claude-sonnet-5' },
  { role: 'user', content: [{ type: 'text', text: 'And my neighbour, second question?' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'private answer two' }], provider: 'anthropic', model: 'claude-sonnet-5' }] });
const shareReplyOf = (k, p = page) => p.locator('#thread .msg-assistant').nth(k).locator('button[aria-label="Share this reply"]');
// Changed on purpose by the fix round of IMPROVE5 step 2: the page of the link shows the chat's title (in its head and
// in the title of the tab, which link previews show), and the question says so.
const ABOUT_REPLY = 'Anyone with the link can read your question and this reply under the chat\'s title “Shade garden”, nothing else of the chat (file names, no file contents). You can stop sharing at any time.';
test('Share this reply shares the question and that reply, nothing else of the chat, and its link is listed as one reply', async () => {
  await put(twoTurns('c-shade', 'Shade garden'));
  await ui.sl(id => window.__sl.openChat(id), 'c-shade');
  await seen('the two replies', () => document.querySelectorAll('#thread .msg-assistant').length === 2);
  for (const k of [0, 1]) {
    const b = shareReplyOf(k);
    assert.equal(await b.count(), 1, `reply ${k + 1} has Share this reply`);
    assert.equal(await b.getAttribute('title'), 'Share this reply: a link to your question and this reply only');
  }
  // In the row, after Download reply.
  const row = await page.locator('#thread .msg-assistant').first().locator('.msg-actions button').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label') || b.textContent.trim()));
  assert.equal(row[row.indexOf('Download reply') + 1], 'Share this reply', row.join(', '));
  await shareReplyOf(0).click(); await page.waitForSelector('#editor[open]');
  assert.deepEqual(await question(), { title: 'Share this reply?', text: ABOUT_REPLY, label: 'Link works for', ttl: TTL, picked: 'A week', yes: 'Create link' });
  let body = null;
  const seeBody = r => { if (r.request().method() === 'POST') body = r.request().postDataJSON(); return r.fallback(); };
  await page.route('**/api/share', seeBody);
  let made;
  try { made = await (await createLink()).json(); await toast(/^Link copied\. Anyone with it can read this question and its reply\.$/); } finally { await page.unroute('**/api/share', seeBody); }
  assert.deepEqual(body.chat.messages.map(m => [m.role, m.text]), [['user', 'What grows in shade?'], ['assistant', 'Ferns and hostas grow in shade.']]);
  assert.deepEqual([body.chat.id, body.chat.title, body.before, body.part, body.ttl], ['c-shade', 'Shade garden', 0, true, 'week']);
  assert.equal(/private answer two|second question/.test(JSON.stringify(body)), false, 'nothing else of the chat goes to the server');
  // The server keeps the mark, on the copy and the line; the page of the link says it is one reply, and shows no more.
  assert.equal(JSON.parse(fs.readFileSync(copyFile(made.id), 'utf8')).part, true);
  assert.deepEqual((await links()).filter(x => x.chatId === 'c-shade').map(x => [x.id, x.part]), [[made.id, true]]);
  const html = await (await fetch(app.url + 'share/' + made.id)).text();
  assert.ok(html.includes('One reply from a chat.') && html.includes('Ferns and hostas grow in shade.'), html.slice(0, 300));
  assert.equal(/private answer two|second question/.test(html), false);
  // Settings › Data controls › Shared links: the chat's title, 'One reply · ' before the detail of today, Copy link and
  // Stop sharing, and no Update link (no ⋯).
  // Changed on purpose by the fix round of IMPROVE5 step 2: the row names the reply it shares by the first words of its
  // question, and its buttons say they act on one reply of the chat.
  assert.match(await lineOf('Shade garden'), new RegExp(`^One reply · “What grows in shade\\?” · shared on ${await today()} · ends .+ at \\d\\d:\\d\\d · last opened .+ at \\d\\d:\\d\\d · https?:\\/\\/.+\\/share\\/${made.id}$`));
  const r = named('Shade garden');
  assert.deepEqual(await r.locator('button').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label') || b.textContent.trim())),
    ['Copy link to one reply of Shade garden, “What grows in shade?”', 'Stop sharing one reply of Shade garden, “What grows in shade?”']);
  assert.equal(await page.locator('#setShares [aria-label="Options for Shade garden"]').count(), 0, 'no Update link');
  await closeSettings();
  // The chat's menu counts it, and its Stop sharing stops it.
  assert.deepEqual(await sharing('c-shade'), { menu: ['Share link', 'Stop sharing'], note: 'Its shared link stops working too.' });
  await menu('Shade garden', 'Stop sharing'); await page.waitForSelector('#confirm[open]');
  assert.equal((await asked()).text, 'The link stops working. The chat stays.');
  await page.click('#cfYes'); await toast(/^Sharing stopped\./);
  assert.deepEqual((await links()).filter(x => x.chatId === 'c-shade'), []);
  assert.equal((await fetch(app.url + 'share/' + made.id)).status, 404);
});

// A private chat never shows the button (nothing of it goes to the server), nor does a page without a Sleutel server: the
// chat's menu says so there, and the button is not there to press.
test('a private chat, and a page without a server, have no Share this reply', async () => {
  await ui.sl(() => { const sl = window.__sl, c = { id: 'c-hidden', title: 'Hidden', private: true, pinned: false, createdAt: Date.now(), updatedAt: Date.now(),
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Only here?' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Only here.' }], provider: 'anthropic', model: 'claude-sonnet-5' }] };
  sl.app.chats.unshift(c); sl.openChat(c.id); });
  await seen('the private reply', () => /Only here\./.test((document.querySelector('#thread .msg-assistant') || {}).textContent || ''));
  assert.equal(await page.locator('#thread .msg-actions').count() > 0, true);
  assert.equal(await shareReplyOf(0).count(), 0, 'no Share this reply in a private chat');
  await ui.sl(async () => { const sl = window.__sl; sl.app.chats = sl.app.chats.filter(c => c.id !== 'c-hidden'); sl.app.currentId = null; sl.renderAll(); });
  await put(twoTurns('c-sun', 'Sun garden'));
  await ui.sl(id => window.__sl.openChat(id), 'c-sun');
  await seen('the two replies', () => document.querySelectorAll('#thread .msg-assistant').length === 2);
  try {
    // A page without a server (as one opened from a file, or whose account never signed in). The conversation is drawn
    // anew from scratch (renderAll keeps a message that did not change).
    await ui.sl(async () => { const { SYNC } = await import('/app/core/sync.js'); SYNC.wasOn = SYNC.on; SYNC.on = () => false; (await import('/app/ui/thread.js')).renderThread(); });
    assert.equal(await shareReplyOf(0).filter({ visible: true }).count(), 0, 'no Share this reply without a server');
  } finally {
    // Sync comes on after the conversation was drawn, as at every load (core/sync.js init asks /api/me first): the reply
    // drawn before keeps its place (renderThread({ keep: true })), and its Share this reply shows once sync says so.
    await ui.sl(async () => { const { SYNC } = await import('/app/core/sync.js'), { emit } = await import('/app/core/events.js'); SYNC.on = SYNC.wasOn; delete SYNC.wasOn; emit('sync-state-changed', 'ok', Date.now()); });
  }
  assert.equal(await shareReplyOf(0).filter({ visible: true }).count(), 1, 'with the server there, it shows');
});

// The fix round of IMPROVE5 step 2 (the review's person lens): under the rest of a reply that Continue went on with, Share
// this reply shared Sleutel's own instruction ('Continue your reply from exactly where it stopped. ...') as 'your
// question' and only the second part of the answer, leaving out the person's question and the start of the reply. The
// parts of a continued reply are joined, and the question is the person's own, before its first part.
const CONT = 'Continue your reply from exactly where it stopped. Do not repeat what you already wrote.';
test('Share this reply under the rest of a continued reply shares the whole reply and the person\'s own question', async () => {
  await put({ ...chat('c-fox', 'Long story'), messages: [
    { role: 'user', content: [{ type: 'text', text: 'Tell me a long story about a fox.' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Once upon a time a fox' }], provider: 'anthropic', model: 'claude-sonnet-5', stopReason: 'max_tokens' },
    { role: 'user', cont: true, content: [{ type: 'text', text: CONT }] },
    { role: 'assistant', content: [{ type: 'text', text: ' walked into the woods and was happy.' }], provider: 'anthropic', model: 'claude-sonnet-5' }] });
  await ui.sl(id => window.__sl.openChat(id), 'c-fox');
  await seen('the two parts of the reply', () => document.querySelectorAll('#thread .msg-assistant').length === 2);
  await shareReplyOf(1).click(); await page.waitForSelector('#editor[open]');
  assert.equal((await question()).text, 'Anyone with the link can read your question and this reply under the chat\'s title “Long story”, nothing else of the chat (file names, no file contents). You can stop sharing at any time.');
  let body = null;
  const seeBody = r => { if (r.request().method() === 'POST') body = r.request().postDataJSON(); return r.fallback(); };
  await page.route('**/api/share', seeBody);
  let made;
  try { made = await (await createLink()).json(); await toast(/^Link copied\. Anyone with it can read this question and its reply\.$/); } finally { await page.unroute('**/api/share', seeBody); }
  assert.deepEqual(body.chat.messages.map(m => [m.role, m.text]), [['user', 'Tell me a long story about a fox.'], ['assistant', 'Once upon a time a fox walked into the woods and was happy.']]);
  const html = await (await fetch(app.url + 'share/' + made.id)).text();
  assert.ok(html.includes('Tell me a long story about a fox.') && html.includes('Once upon a time a fox walked into the woods and was happy.'), html.slice(html.indexOf('<main>'), html.indexOf('<main>') + 400));
  assert.equal(html.includes('Continue your reply'), false, 'Sleutel\'s own instruction is not in the copy');
  await ui.sl(async id => window.__sl.sync.api('DELETE', '/share/' + id, {}), made.id);
});

// The fix round of IMPROVE5 step 2 (the review's person lens): several replies shared from one chat were rows of the same
// name, detail and buttons in Shared links. Each row names the reply by the first words of its question, and its buttons
// say which reply they act on, so a reader hears which link Copy link or Stop sharing takes.
test('the links of several replies of one chat are told apart in Shared links', async () => {
  await put(twoTurns('c-two', 'Two replies'));
  await ui.sl(id => window.__sl.openChat(id), 'c-two');
  await seen('the two replies', () => document.querySelectorAll('#thread .msg-assistant').length === 2);
  const made = [];
  for (const k of [0, 1]) {
    await shareReplyOf(k).click(); await page.waitForSelector('#editor[open]');
    made.push(await (await createLink()).json()); await toast(/^Link copied\. Anyone with it can read this question and its reply\.$/);
  }
  assert.deepEqual((await links()).filter(x => x.chatId === 'c-two').map(x => [x.id, x.label]), [[made[0].id, 'What grows in shade?'], [made[1].id, 'And my neighbour, second question?']]);
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await named('Two replies').first().waitFor();
  const rows = await named('Two replies').evaluateAll(rs => rs.map(r => [r.querySelector('.pn-main > span').textContent.replace(/ · shared on .*/, ''), [...r.querySelectorAll('button')].map(b => b.getAttribute('aria-label'))]));
  // The list shows the link made last first.
  assert.deepEqual(rows, [
    ['One reply · “And my neighbour, second question?”', ['Copy link to one reply of Two replies, “And my neighbour, second question?”', 'Stop sharing one reply of Two replies, “And my neighbour, second question?”']],
    ['One reply · “What grows in shade?”', ['Copy link to one reply of Two replies, “What grows in shade?”', 'Stop sharing one reply of Two replies, “What grows in shade?”']]]);
  // Stop sharing one of them stops that one only.
  await page.click('#setShares button[aria-label="Stop sharing one reply of Two replies, “What grows in shade?”"]'); await page.waitForSelector('#confirm[open]');
  await page.click('#cfYes'); await toast(/^Sharing stopped\./);
  assert.deepEqual((await links()).filter(x => x.chatId === 'c-two').map(x => x.id), [made[1].id]);
  await closeSettings();
  await ui.sl(async id => window.__sl.sync.api('DELETE', '/share/' + id, {}), made[1].id);
});

// The fix round of IMPROVE5 step 2 (both lenses): a list whose line of a reply link lost its mark (the copy keeps it: the
// server refuses the update of it) offered Update link, and the refusal was taken for a chat deleted on another device:
// 'This chat was deleted on another device, so its link cannot be updated.', with the chat's links dropped from the list
// and a pull. The server's own words are said, the links stay, and the row no longer offers Update link.
test('Update link of a reply link that the list names without its mark says what the server said, and the links stay', async () => {
  await put(twoTurns('c-mark', 'Lost mark'));
  await ui.sl(id => window.__sl.openChat(id), 'c-mark');
  await seen('the two replies', () => document.querySelectorAll('#thread .msg-assistant').length === 2);
  await shareReplyOf(0).click(); await page.waitForSelector('#editor[open]');
  const made = await (await createLink()).json(); await toast(/^Link copied/);
  // The list as a page reads it that does not know the mark.
  const strip = async r => { const res = await r.fetch(); const j = await res.json(); j.shares = j.shares.map(({ part, label, ...x }) => x); await r.fulfill({ response: res, json: j }); };
  await page.route('**/api/shares', strip);
  try {
    await ui.sl(() => window.__sl.openSettingsTab('data'));
    await page.locator('#setShares [aria-label="Options for Lost mark"]').waitFor();
    let put409 = 0;
    const seePut = r => { if (r.request().method() === 'PUT') put409++; return r.fallback(); };
    await page.route('**/api/share/*', seePut);
    try {
      await rowOptions('Lost mark', 'Update link'); await page.waitForSelector('#confirm[open]');
      await page.click('#cfYes');
      await toast(/^This link shares one reply; make a new link for it instead\.$/);
    } finally { await page.unroute('**/api/share/*', seePut); }
    assert.equal(put409, 1);
    assert.deepEqual(await ui.sl(async () => (await import('/app/features/shares.js')).shares.filter(x => x.chatId === 'c-mark').map(x => [x.id, x.part])), [[made.id, true]]);
    assert.equal(await page.locator('#setShares [aria-label="Options for Lost mark"]').count(), 0, 'no Update link any more');
    assert.equal(await named('Lost mark').count(), 1, 'the row stays');
    assert.deepEqual((await links()).filter(x => x.chatId === 'c-mark').map(x => x.id), [made.id]);
  } finally {
    await page.unroute('**/api/shares', strip);
    await closeSettings();
    await ui.sl(async () => (await import('/app/features/shares.js')).loadShares());
    await ui.sl(async id => window.__sl.sync.api('DELETE', '/share/' + id, {}), made.id);
  }
});

// IMPROVE5 step 4 fix round (check-person should, check-server-and-privacy nit): a reply the person edited (Edit reply,
// chat/versions.js editedReply) stood on the page of a shared link under the model's name alone, so visitors read the
// person's words as the model's; in the chat the same reply says 'Edited by you'. The copy names the model and that
// the person who shared it edited the reply, in the meta line under it (the server keeps the model line as it is sent, at
// most 80 characters), for Share this reply and Share link alike. Seen failing on the branch: the page read
// '…in place of the model.</p><div class="meta">Claude Sonnet 5</div>'.
test('the page of a shared link says that a reply was edited by the person who shared it', async () => {
  const c = { ...chat('c-edited', 'Edited bridge'), messages: [
    { role: 'user', content: [{ type: 'text', text: 'When did the bridge open?' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'I think it opened in 1901, but check it.' }], provider: 'anthropic', model: 'claude-sonnet-5', edited: Date.now(), copied: true }] };
  await put(c);
  await ui.sl(id => window.__sl.openChat(id), 'c-edited');
  await seen('the reply', () => document.querySelectorAll('#thread .msg-assistant').length === 1);
  const made = [];
  try {
    let body = null;
    const seeBody = r => { if (r.request().method() === 'POST') body = r.request().postDataJSON(); return r.fallback(); };
    await page.route('**/api/share', seeBody);
    try {
      await shareReplyOf(0).click(); await page.waitForSelector('#editor[open]');
      made.push(await (await createLink()).json()); await toast(/^Link copied/);
    } finally { await page.unroute('**/api/share', seeBody); }
    const META = 'Claude Sonnet 5, edited by the person who shared this';
    assert.deepEqual(body.chat.messages.map(m => [m.role, m.model || '']), [['user', ''], ['assistant', META]]);
    const html = await (await fetch(app.url + 'share/' + made[0].id)).text();
    assert.ok(html.includes(`I think it opened in 1901, but check it.</p><div class="meta">${META}</div>`), html.slice(html.indexOf('1901') - 50, html.indexOf('1901') + 200));
    // Share link of the whole chat says it too.
    await menu('Edited bridge', 'Share link'); await page.waitForSelector('#editor[open]');
    made.push(await (await createLink()).json()); await toast(/^Link copied/);
    assert.ok((await (await fetch(app.url + 'share/' + made[1].id)).text()).includes(`<div class="meta">${META}</div>`));
  } finally {
    for (const m of made) await ui.sl(async id => window.__sl.sync.api('DELETE', '/share/' + id, {}), m.id);
    await ui.sl(async () => (await import('/app/features/shares.js')).loadShares());
  }
});
