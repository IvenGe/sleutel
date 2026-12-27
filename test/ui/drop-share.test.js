'use strict';
// Files dropped anywhere go into the message, and words shared from a phone open a new chat with them in the box
// (ui/events.js wireDrop, ui/install.js, web/manifest.webmanifest, web/sw.js). Files brought in from outside the page
// show an overlay while they are over it and land in the message box of what is open, wherever they are dropped; the
// overlay goes when the drag stops coming, ends or Esc is pressed. An open dialog (Settings, the unlock dialog of a locked
// Sleutel) keeps its drops: nothing is added there. A picture dragged from the thread shows nothing, and text dragged into
// the message box still goes in. Text, links and titles shared to Sleutel open a new chat with the words in its box,
// after an unsent draft of the new chat, and only once Sleutel is unlocked; nothing is sent until Send is pressed. With a
// Sleutel of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/drop-share.test.js
// A file drag is a real drag of the browser: CDP's Input.dispatchDragEvent carries files by their path (data.files) in
// this Chromium, and the page gets them as dataTransfer.files with the type 'Files', as from a file manager.
// Seen failing at the base (53cce3f): a file dropped beside the message box was not attached and no overlay showed, and
// the words of a share stayed in the address, unread.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { stack, open, done, sleep, ROOT } = require('./lib');

const PASS = 'correct horse battery staple';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let app, ui, page, dir, FILE;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-drop-')); FILE = path.join(dir, 'flowers.txt');
  fs.writeFileSync(FILE, 'Tulips and roses.\n'); fs.writeFileSync(path.join(dir, 'dot.png'), PNG);
  app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await ui.use('anthropic', 'claude-haiku-5-5');
  // No title is made after a first reply (its name stays the first message), and a toast stays until it is closed.
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; S.look = { ...(S.look || {}), popups: 'stay' }; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(80); }
}
const box = () => page.inputValue('#input');
const focus = () => page.evaluate(() => document.activeElement && document.activeElement.id);
const chips = () => page.locator('#chips .chip').allInnerTexts();
const chats = () => app.model.requests.filter(r => r.body && r.body.stream);
const lastText = r => { const m = r.body.messages.filter(x => x.role === 'user').pop(); return Array.isArray(m.content) ? m.content.filter(b => b.type === 'text').map(b => b.text).join('') : m.content; };
// The overlay as it is now: shown (on screen) and its words.
const zone = () => page.evaluate(() => { const z = document.getElementById('dropZone'); return z ? { shown: !z.hidden && z.checkVisibility(), text: z.textContent } : null; });
// The middle of what a locator finds, or the point itself.
async function pointOf(where) {
  if (!where.boundingBox) return where;
  const r = await where.boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}
// One step of a real drag of the browser at the point: 'dragEnter', 'dragOver', 'drop' or 'dragCancel'. files: the paths
// of the files it carries; items: [mimeType, data] pairs (text, a link).
async function drag(types, where, { files = [], items = [] } = {}) {
  const { x, y } = await pointOf(where);
  const data = { items: items.map(([mimeType, data]) => ({ mimeType, data })), ...(files.length ? { files } : {}), dragOperationsMask: 1 };
  const cdp = await ui.ctx.newCDPSession(page);
  try { for (const type of [].concat(types)) await cdp.send('Input.dispatchDragEvent', { type, x, y, data }); }
  finally { await cdp.detach().catch(() => {}); }
}
// The whole drag, as test/ui/sweep.test.js makes it.
const dragOnto = (where, items) => drag(['dragEnter', 'dragOver', 'drop'], where, { items });
// What the page did with the browser's own dragover and drop, seen after Sleutel's own listeners: whether it stopped
// them, the drop effect it chose, and whether the overlay was on screen at that moment. From now on.
const watchDrops = () => page.evaluate(() => {
  window.dropped = []; window.over = []; window.overs = [];
  if (window.watching) return; window.watching = true;
  const seen = () => { const z = document.getElementById('dropZone'); return !!z && !z.hidden && z.checkVisibility(); };
  window.addEventListener('dragover', e => { window.over.push(e.defaultPrevented); window.overs.push({ effect: e.dataTransfer ? e.dataTransfer.dropEffect : '', zone: seen() }); });
  window.addEventListener('drop', e => window.dropped.push(e.defaultPrevented));
});
const drops = () => page.evaluate(() => ({ over: [...new Set(window.over)], dropped: window.dropped }));
const overs = () => page.evaluate(() => window.overs);
// Whether the overlay was on screen at the dragovers since watchDrops, and the drop effects the page chose: each once.
const zones = async () => [...new Set((await overs()).map(o => o.zone))];
const effects = async () => [...new Set((await overs()).map(o => o.effect))];
const security = () => ui.sl(() => window.__sl.openSettingsTab('security'));
const closeSettings = () => page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
// Encryption turned on as a person does it (Yes to the question of readable deleted chats on the server, when asked).
async function encrypt() {
  await security();
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await page.click('#edSave');
  await until('encryption on', async () => {
    if (await page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await page.click('#cfYes');
    return page.evaluate(() => document.getElementById('toast').textContent === 'Encryption is on');
  }, 30000);
  await closeSettings();
}
async function turnOff() {
  await security(); await page.locator('#lockRow button', { hasText: 'Turn encryption off' }).click();
  await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
  await until('encryption off', () => page.evaluate(() => !window.__sl.S.lock && document.getElementById('toast').textContent === 'Encryption is off'), 30000);
  await closeSettings();
}
async function unlock() {
  await page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 20000 });
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
}
const answer = () => page.locator('#thread .msg-assistant').last();
const removeChip = name => page.click(`#chips [aria-label="Remove ${name}"]`);
const shareUrl = q => app.url + '?' + Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
// A page load of a share, signed in and in sync as any page load.
async function share(q) { await page.goto(shareUrl(q)); await ui.ready(); }

/* ================= files dropped anywhere ================= */

test('a file dropped on the list of chats or on a reply is added to the message', async () => {
  await page.click('#newChat');
  await ui.say('say: A reply to drop things on.'); await ui.reply(/A reply to drop things on/);
  const id = await ui.sl(() => window.__sl.app.currentId), url = page.url();
  assert.equal(await page.locator('#dropZone').count(), 1, 'the overlay is made once, when the page starts');
  assert.deepEqual(await zone(), { shown: false, text: 'Drop files to add them to your message' }, 'it is hidden while nothing is dragged');
  assert.equal(await page.getAttribute('#dropZone', 'aria-hidden'), 'true');
  for (const [name, where] of [['a reply', answer().locator('.prose')], ['the list of chats', page.locator('#chatList .chat-item').first()]]) {
    await watchDrops();
    await drag(['dragEnter', 'dragOver'], where, { files: [FILE] });
    assert.deepEqual(await zones(), [true], name + ': the overlay shows during the drag');
    assert.deepEqual(await effects(), ['copy']);
    assert.deepEqual(await zone(), { shown: true, text: 'Drop files to add them to your message' });
    await drag('drop', where, { files: [FILE] });
    await page.locator('#chips .chip', { hasText: 'flowers.txt' }).waitFor({ timeout: 10000 });
    assert.deepEqual(await drops(), { over: [true], dropped: [true] }, name + ': the browser does not open the file in place of Sleutel');
    assert.deepEqual(await ui.sl(() => [window.__sl.app.currentId, window.__sl.app.pendingFiles.map(f => f.name)]), [id, ['flowers.txt']], name + ': in the box of the open chat');
    assert.equal(page.url(), url, name + ': the page stays');
    assert.equal(await focus(), 'input', name + ': the focus is in the message box');
    assert.equal((await zone()).shown, false, name + ': the overlay is gone');
    await removeChip('flowers.txt');
  }
  assert.match(await answer().innerText(), /A reply to drop things on/);
});

test('the overlay goes when the drag leaves, ends or Esc is pressed', async () => {
  const where = answer().locator('.prose');
  await watchDrops();
  await drag(['dragEnter', 'dragOver'], where, { files: [FILE] });
  assert.deepEqual(await zones(), [true]);
  // no dragover comes any more (the drag left the window): it goes after 400 ms
  await sleep(150);
  assert.equal((await zone()).shown, true, 'it stays while the drag may still be there');
  await until('the overlay gone without dragovers', async () => !(await zone()).shown, 3000);
  // the drag ends
  await drag('dragOver', where, { files: [FILE] });
  assert.equal((await overs()).slice(-1)[0].zone, true, 'a dragover shows it again');
  await page.evaluate(() => document.body.dispatchEvent(new DragEvent('dragend', { bubbles: true })));
  assert.equal((await zone()).shown, false, 'dragend hides it');
  // Esc
  await drag('dragOver', where, { files: [FILE] });
  assert.equal((await overs()).slice(-1)[0].zone, true);
  await page.keyboard.press('Escape');
  assert.equal((await zone()).shown, false, 'Esc hides it');
  await drag(['dragEnter', 'dragOver'], where, { files: [FILE] });
  assert.equal((await overs()).slice(-1)[0].zone, true, 'the next drag shows it again');
  await drag('dragCancel', where, { files: [FILE] });
  await until('the overlay gone after the drag', async () => !(await zone()).shown, 3000);
  assert.deepEqual(await chips(), [], 'nothing was dropped');
});

test('with Settings open, or Sleutel locked, a drop adds nothing', async () => {
  const url = page.url(), middle = { x: 640, y: 430 };
  await ui.sl(() => window.__sl.openSettingsTab('general'));
  await watchDrops();
  await drag(['dragEnter', 'dragOver', 'drop'], middle, { files: [FILE] });
  await sleep(500);
  assert.deepEqual(await zones(), [false], 'Settings open: no overlay');
  assert.deepEqual(await effects(), ['none'], 'the drop is refused');
  const d = await drops();
  assert.deepEqual(d.over, [true], 'the browser does not open the file');
  assert.ok(d.dropped.every(Boolean), 'a drop that comes is stopped');
  assert.deepEqual(await ui.sl(() => window.__sl.app.pendingFiles.map(f => f.name)), [], 'nothing is added');
  assert.equal(page.url(), url);
  await closeSettings();
  // locked: the unlock dialog keeps its drops too
  await encrypt();
  await security(); await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
  await page.waitForSelector('#unlock[open]');
  await watchDrops();
  await drag(['dragEnter', 'dragOver', 'drop'], middle, { files: [FILE] });
  await sleep(500);
  assert.deepEqual(await zones(), [false], 'locked: no overlay');
  assert.deepEqual(await effects(), ['none']);
  assert.deepEqual((await drops()).over, [true]);
  assert.ok((await drops()).dropped.every(Boolean));
  assert.equal(page.url(), url);
  await unlock();
  assert.deepEqual(await chips(), [], 'nothing was added while locked');
  assert.deepEqual(await ui.sl(() => window.__sl.app.pendingFiles.map(f => f.name)), []);
  await turnOff();
});

test('a picture dragged from a reply shows no overlay', async () => {
  await closeSettings();
  // A message with a picture: its thumbnail stands in the thread.
  await page.click('#newChat');
  await page.setInputFiles('#file', path.join(dir, 'dot.png'));
  await page.locator('#chips .chip', { hasText: 'dot.png' }).waitFor();
  await ui.say('say: A picture to drag.'); await ui.reply(/A picture to drag/);
  const img = page.locator('#thread img').first();
  await img.waitFor();
  // A drag that starts in the page: its dragstart, then the drag with the picture's file over the thread, as Chrome
  // carries the file of a picture dragged from a page. (A drag made with the mouse here would lose the file: Playwright
  // carries only the text and the link of what is dragged.)
  await img.evaluate(i => i.dispatchEvent(new DragEvent('dragstart', { bubbles: true })));
  await watchDrops();
  await drag(['dragEnter', 'dragOver', 'drop'], page.locator('#thread .msg-assistant .prose').last(), { files: [path.join(dir, 'dot.png')] });
  await sleep(300);
  assert.deepEqual(await zones(), [false], 'no overlay for a drag from the page itself');
  assert.deepEqual(await chips(), [], 'dropped on the thread, it adds nothing');
  await img.evaluate(i => i.dispatchEvent(new DragEvent('dragend', { bubbles: true })));
  // a file from outside again shows it
  await watchDrops();
  await drag(['dragEnter', 'dragOver'], page.locator('#thread .msg-assistant .prose').last(), { files: [FILE] });
  assert.deepEqual(await zones(), [true], 'once that drag ended, a file from outside shows it');
  await drag('dragCancel', page.locator('#thread .msg-assistant .prose').last(), { files: [FILE] });
  await until('the overlay gone', async () => !(await zone()).shown, 3000);
});

test('text dragged into the message box still goes in', async () => {
  await closeSettings();
  await page.click('#newChat');
  await page.fill('#input', 'Hello ');
  await watchDrops();
  const r = await page.locator('#input').boundingBox();
  await dragOnto({ x: r.x + r.width - 30, y: r.y + r.height / 2 }, [['text/plain', 'world']]);
  await until('the text in the box', async () => /world/.test(await box()), 5000);
  assert.deepEqual(await drops(), { over: [false], dropped: [false] });
  assert.deepEqual(await zones(), [false], 'no overlay for text');
  await page.fill('#input', ''); await sleep(600);
});

// A preview of a reply (.vis-frame, a frame of its own) would take the drag for itself: a file dropped on it was ignored
// without a word. While the overlay shows, frames let the drag through to the page.
test('a drag that comes over the thread and is dropped on a preview of a reply is added', async () => {
  await closeSettings();
  const id = 'dropframe' + Date.now().toString(36), FENCE = '```';
  await ui.sl(([id, text]) => {
    const sl = window.__sl, at = Date.now();
    sl.chats.push({ id, title: 'A preview', titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'Draw it.' }] },
      { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
    sl.saveChats(); sl.openChat(id);
  }, [id, 'A page.\n\n' + FENCE + 'html page.html\n<div style="height:300px;background:#eee">static</div>\n' + FENCE]);
  const frame = page.locator('.vis-frame').last();
  await frame.waitFor({ timeout: 15000 });
  await frame.scrollIntoViewIfNeeded(); await sleep(500);
  const r = await frame.boundingBox(), above = { x: r.x + r.width / 2, y: Math.max(5, r.y - 30) }, on = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  await watchDrops();
  await drag(['dragEnter', 'dragOver'], above, { files: [FILE] });
  assert.deepEqual(await zones(), [true], 'over the thread: the overlay shows');
  for (let i = 0; i < 3; i++) { await drag('dragOver', on, { files: [FILE] }); await sleep(120); }
  assert.equal((await zone()).shown, true, 'over the frame it stays');
  await drag('drop', on, { files: [FILE] });
  await page.locator('#chips .chip', { hasText: 'flowers.txt' }).waitFor({ timeout: 10000 });
  assert.deepEqual(await ui.sl(() => [window.__sl.app.currentId, window.__sl.app.pendingFiles.map(f => f.name)]), [id, ['flowers.txt']], 'in the box of the chat');
  assert.equal(await focus(), 'input');
  await removeChip('flowers.txt');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.vis-frame')).pointerEvents), 'auto', 'the frame takes the pointer again once the overlay is gone');
});

/* ================= words shared from the phone ================= */

test('words shared from the phone open a new chat with them in the box, unsent', async () => {
  const words = 'Recipe: soup https://example.com/soup';
  const n = chats().length;
  await share({ shared_title: 'Recipe', shared_text: words, shared_url: 'https://example.com/soup' });
  await until('the words in the box', async () => (await box()) === words, 10000);
  assert.equal(await ui.sl(() => window.__sl.current()), null, 'a new chat');
  assert.deepEqual(await page.evaluate(() => [location.pathname, location.search]), ['/', ''], 'the address is clean');
  assert.equal(await focus(), 'input');
  assert.deepEqual(await page.evaluate(() => { const b = document.getElementById('input'); return [b.selectionStart, b.selectionEnd]; }), [words.length, words.length], 'the cursor at the end');
  await sleep(2000);
  assert.equal(chats().length, n, 'nothing was sent');
  assert.equal(await box(), words);
  await page.click('#send');
  await ui.reply();
  assert.equal(chats().length, n + 1);
  assert.equal(lastText(chats().slice(-1)[0]), words, 'Send sends the words');
});

test('shared words go after an unsent draft of a new chat', async () => {
  await page.click('#newChat');
  await page.fill('#input', 'My own words'); await sleep(700);
  await share({ shared_text: 'Words from the phone' });
  await until('the words in the box', async () => /Words from the phone/.test(await box()), 10000);
  assert.equal(await box(), 'My own words\n\nWords from the phone');
  assert.equal(await ui.sl(() => window.__sl.current()), null);
  // they are the new chat's draft, as typed words are
  await page.reload(); await ui.ready();
  await page.click('#newChat');
  assert.equal(await box(), 'My own words\n\nWords from the phone', 'kept as the draft of the new chat');
  await page.fill('#input', ''); await sleep(700);
});

test('a locked page puts shared words in the box only once unlocked', async () => {
  await encrypt();
  const n = chats().length;
  await page.goto(shareUrl({ shared_text: 'Words for later' }));
  await page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 20000 });
  await sleep(500);
  assert.equal(await box(), '', 'while locked the box is empty');
  assert.deepEqual(await page.evaluate(() => location.search), '', 'the address is clean at once');
  await unlock(); await ui.ready();
  await until('the words in the box', async () => (await box()) === 'Words for later', 10000);
  assert.equal(await ui.sl(() => window.__sl.current()), null, 'a new chat');
  assert.equal(await focus(), 'input');
  await sleep(1000);
  assert.equal(chats().length, n, 'nothing was sent');
  await page.fill('#input', ''); await sleep(700);
});

// A share into an open Sleutel is a page load of its own: Back then loads the page before it again, and the browser put
// back what the box held when that page was left, over the draft (ui/drafts.js) that holds both shares. The next key
// then wrote the old text over the draft, and the words of the second share were gone.
test('Back after two shares keeps the words of both', async () => {
  if (await ui.sl(() => !!window.__sl.S.lock)) await turnOff();          // the test before left encryption on
  await page.click('#newChat'); await page.fill('#input', ''); await sleep(700);
  await share({ shared_text: 'First share' });
  await until('the first words', async () => (await box()) === 'First share', 10000);
  await sleep(700);
  await share({ shared_text: 'Second share' });
  await until('the second words', async () => (await box()) === 'First share\n\nSecond share', 10000);
  await sleep(700);
  await page.goBack(); await ui.ready(); await sleep(1200);
  assert.equal(await box(), 'First share\n\nSecond share', 'the box holds the draft, not what the page before held');
  await page.focus('#input'); await page.keyboard.press('End'); await page.keyboard.type(' and more'); await sleep(900);
  await page.reload(); await ui.ready(); await page.click('#newChat');
  assert.equal(await box(), 'First share\n\nSecond share and more');
  await page.fill('#input', ''); await sleep(700);
});

// What keeps the browser from putting old text back (autocomplete="off") is on the message box only while the page
// loads, when the browser does that: Chrome on Android tells the keyboard of a box with it to show no word suggestions,
// and with them the corrections picked from the strip, for every message typed on a phone.
// Seen failing before the cure (9ed0433..e7dd06b): the box kept autocomplete="off" for good.
test('once the page has loaded, the message box keeps the word suggestions of a phone keyboard', async () => {
  const off = () => page.evaluate(() => document.readyState === 'complete' && !document.getElementById('input').hasAttribute('autocomplete'));
  await page.reload(); await ui.ready();
  await until('the box without autocomplete after a page load', off, 5000);
  await share({ shared_text: 'Words with suggestions' });
  await until('the shared words', async () => (await box()) === 'Words with suggestions', 10000);
  await until('the box without autocomplete after a share', off, 5000);
  await page.goBack(); await ui.ready();
  await until('the box without autocomplete after Back', off, 5000);
  await page.click('#newChat'); await page.fill('#input', ''); await sleep(700);
});

// The page of a share has the words in its address until it read them, and a page names its address in the Referer of
// what it asks for: with the worker of the page (web/sw.js), which asks the server for / alone, nothing that reaches the
// server carries the words, neither in its address nor in its Referer.
test('with the worker, the shared words reach the server in no address and no Referer', async () => {
  const http = require('http'), emit = http.Server.prototype.emit, hits = [];
  http.Server.prototype.emit = function (ev, req, ...rest) {
    if (ev === 'request' && req && req.url) hits.push({ url: req.url, referer: req.headers.referer || '' });
    return emit.call(this, ev, req, ...rest);
  };
  try {
    await page.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
    await page.reload(); await ui.ready();
    await until('the page under the worker', () => page.evaluate(() => !!navigator.serviceWorker.controller), 15000);
    await page.reload(); await ui.ready();
    hits.length = 0;
    const MARK = 'SharedWords' + Date.now();
    await share({ shared_text: MARK + ' text', shared_url: 'https://example.com/' + MARK });
    await until('the words in the box', async () => (await box()).includes(MARK), 10000);
    await sleep(2000);
    assert.ok(hits.length > 0, 'the page asked the server for things');
    assert.deepEqual(hits.filter(h => h.url.includes(MARK)).map(h => h.url.slice(0, 80)), [], 'in no address');
    assert.deepEqual([...new Set(hits.filter(h => h.referer.includes(MARK)).map(h => h.url.split('?')[0]))].slice(0, 5), [], 'in no Referer');
  } finally {
    http.Server.prototype.emit = emit;
    await page.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); });
    await page.reload(); await ui.ready();
    await page.click('#newChat'); await page.fill('#input', ''); await sleep(700);
  }
});

test('the manifest offers a share target for text and links', () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'manifest.webmanifest'), 'utf8'));
  assert.deepEqual(m.share_target, { action: '/', method: 'GET', params: { title: 'shared_title', text: 'shared_text', url: 'shared_url' } });
  assert.equal('files' in m.share_target.params, false, 'no files');
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
