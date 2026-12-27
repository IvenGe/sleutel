'use strict';
// Shared links and how long they live (web/app/features/shares.js, api/lib/shares.js): Share link asks for how long
// the link works, a week unless the person picks another; Settings › Data controls › Shared links says when each link
// ends; an ended link leaves the list and its page says it ended; and a chat that is still being fetched is not shared.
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
const closeSettings = () => page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });

/* ================= the tests ================= */

test('Share link asks for how long, a week first, and the link says when it ends', async () => {
  await put(chat('c-daisies', 'Daisies'));
  await menu('Daisies', 'Share link');
  await page.waitForSelector('#editor[open]');
  assert.deepEqual(await question(), { title: 'Share this chat?', text: ABOUT, label: 'Link works for', ttl: TTL, picked: 'A week', yes: 'Create link' });
  await page.selectOption('#ed-ttl', 'day');
  const t0 = Date.now();
  await page.click('#edSave'); await toast(/^Link copied\. Anyone with it can read this chat\.$/);
  await seen('the question to close', () => !document.getElementById('editor').open);
  const mine = (await links()).find(x => x.title === 'Daisies');
  assert.ok(Math.abs(mine.endsAt - (t0 + DAY)) < 60000, `a day after it was made, not ${new Date(mine.endsAt).toISOString()}`);
  const line = await lineOf('Daisies');
  assert.match(line, /^shared on .+ · ends .+ at \d\d:\d\d · https?:/);
  assert.ok(line.includes(` at ${await hhmm(mine.endsAt)} · `), line);
  assert.ok(line.endsWith('/share/' + mine.id), line);
  assert.equal((await fetch(app.url + 'share/' + mine.id)).status, 200);
  await closeSettings();
});

test('a link that works until stopped says so', async () => {
  await put(chat('c-ferns', 'Ferns'));
  await menu('Ferns', 'Share link'); await page.waitForSelector('#editor[open]');
  await page.selectOption('#ed-ttl', 'none');
  await page.click('#edSave'); await toast(/^Link copied\./);
  const mine = (await links()).find(x => x.title === 'Ferns');
  assert.equal(Object.hasOwn(mine, 'endsAt'), false);
  assert.match(await lineOf('Ferns'), /^shared on .+ · works until you stop sharing · https?:\/\/.+\/share\/[A-Za-z0-9_-]{20}$/);
  await closeSettings();
});

test('an ended link leaves the list and its page says it ended', async () => {
  await put(chat('c-moss', 'Moss'));
  await menu('Moss', 'Share link'); await page.waitForSelector('#editor[open]');
  await page.click('#edSave'); await toast(/^Link copied\./);
  const mine = (await links()).find(x => x.title === 'Moss');
  assert.ok(Math.abs(mine.endsAt - (Date.now() + 7 * DAY)) < 60000, 'a week, as nothing else was picked');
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
  assert.ok(Math.abs(mine.endsAt - (t0 + 30 * DAY)) < 60000, 'a month');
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

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors, []);
});
