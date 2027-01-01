'use strict';
// Files put in the message box are checked before they go (ui/attachments.js, ui/composer.js, ui/events.js): each file
// shows a chip at once, which says it is being read until it is; Send and Enter wait for it, and a file still being read
// when the box goes to another chat lands in the chat it was attached in. A paste from a spreadsheet, a document or a web
// page keeps its text and attaches nothing; a pasted screenshot or a file copied in a file manager is attached. A picture
// longer than 8000 px on a side, or with more pixels than every browser can draw, is made smaller; one that fits goes as
// it is. With a Sleutel of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/composer-files.test.js
// The reads of the page wait for window.__go() while window.__hold() holds them: FileReader's readAsDataURL and
// readAsText are wrapped in the page (holdReads below), as a large file or a slow phone makes them wait.
// Seen failing at the base (ce817de): no chip showed until a file was read, Enter sent the message without it, a paste
// from a spreadsheet attached its picture and lost its text, and a PNG of 1000 x 9000 px went as it was.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
// Every toast's words, in order.
const watchToasts = () => {
  const t = document.getElementById('toast'); if (!t || window.__toasts) return;
  window.__toasts = [];
  new MutationObserver(() => { const w = (t.querySelector('.toast-text') || t).textContent; if (w && w !== window.__toasts[window.__toasts.length - 1]) window.__toasts.push(w); })
    .observe(t, { childList: true, characterData: true, subtree: true });
};
const holdReads = () => {
  if (window.__go) return;
  let held = false; const waits = [];
  window.__hold = () => { held = true; };
  window.__go = () => { held = false; waits.splice(0).forEach(f => f()); };
  for (const how of ['readAsDataURL', 'readAsText']) {
    const real = FileReader.prototype[how];
    FileReader.prototype[how] = function (...a) { if (held) waits.push(() => real.apply(this, a)); else real.apply(this, a); };
  }
};
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await page.evaluate(watchToasts); await page.evaluate(holdReads);
  await ui.use('anthropic', 'claude-sonnet-5');
  // No title is made after a first reply, and a toast stays until it is closed, so that the test reads it in time.
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; S.look = { ...(S.look || {}), popups: 'stay' }; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const chats = () => app.model.requests.filter(r => r.body.stream);
const lastBlocks = r => { const m = r.body.messages.filter(x => x.role === 'user').pop(); return Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]; };
const toasts = () => page.evaluate(() => window.__toasts || []);
const lastToast = async () => (await toasts()).slice(-1)[0] || '';
// The chips of the box in their order: the name of each, after 'reading ' while it is being read.
const order = () => page.$$eval('#chips > *', els => els.map(e => (e.classList.contains('chip-wait') ? 'reading ' : '') + (e.querySelector('button[aria-label^="Remove "]') || { getAttribute: () => '?' }).getAttribute('aria-label').slice(7)));
const state = () => page.evaluate(() => ({ files: window.__sl.app.pendingFiles.map(f => f.name), reading: (window.__sl.app.reading || []).length }));
// A new chat with an empty box, and the reads going on as they do.
async function fresh() {
  await page.evaluate(() => window.__go());
  await page.click('#newChat');
  const remove = page.locator('#chips button[aria-label^="Remove "]');
  while (await remove.count()) await remove.first().click();
  await page.fill('#input', '');
  await page.evaluate(() => { const t = document.getElementById('toast'); t.textContent = ''; window.__toasts.length = 0; });
  app.model.requests.length = 0;
}
// A paste on the message box, as the browser gives it: what the clipboard holds (text/plain, text/html, files).
const paste = ({ text = null, html = null, files = [] }) => page.evaluate(async ({ text, html, files }) => {
  const dt = new DataTransfer();
  if (text !== null) dt.setData('text/plain', text);
  if (html !== null) dt.setData('text/html', html);
  for (const f of files) { const bin = atob(f.b64), u = Uint8Array.from(bin, c => c.charCodeAt(0)); dt.items.add(new File([u], f.name, { type: f.type })); }
  const input = document.getElementById('input'); input.focus();
  const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
  input.dispatchEvent(e);
  return { prevented: e.defaultPrevented, reading: (window.__sl.app.reading || []).length, files: window.__sl.app.pendingFiles.length };
}, { text, html, files: files.map(f => ({ ...f, b64: Buffer.from(f.body).toString('base64') })) });

/* ================= files being read ================= */

test('Send and Enter wait while a file is read', async () => {
  await fresh();
  await page.evaluate(() => window.__hold());
  await page.setInputFiles('#file', { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
  // a chip at once, that says the file is being read
  const wait = page.locator('#chips .chip-wait');
  await wait.waitFor({ timeout: 3000 });
  assert.equal(await wait.getAttribute('aria-busy'), 'true');
  assert.match(await wait.textContent(), /photo\.png[\s\S]*Reading…/);
  assert.equal(await wait.locator('button[aria-label="Remove photo.png"]').count(), 1);
  assert.equal(await page.locator('#chips .chip').count(), 0, 'no file is there yet');
  // Enter sends nothing and says why; Send waits as well
  await page.fill('#input', 'say: The photo is here.');
  await page.press('#input', 'Enter');
  await sleep(600);
  assert.equal(chats().length, 0, 'no request reached the model');
  assert.equal(await lastToast(), 'The files are still being read. Send the message once they are there.');
  const send = page.locator('#send');
  assert.equal(await send.isDisabled(), true);
  assert.equal(await send.getAttribute('title'), 'The files are still being read');
  assert.equal(await send.getAttribute('aria-label'), 'Send message');
  assert.equal(await page.inputValue('#input'), 'say: The photo is here.', 'what was typed stays');
  // once it is read the chip is whole, and Send can be pressed: nothing went by itself
  await page.evaluate(() => window.__go());
  await page.locator('#chips .chip', { hasText: 'photo.png' }).waitFor();
  assert.equal(await page.locator('#chips .chip-wait').count(), 0);
  assert.equal(await send.isDisabled(), false);
  assert.equal(await send.getAttribute('title'), 'Send message');
  await sleep(300);
  assert.equal(chats().length, 0, 'nothing is sent by itself');
  await page.press('#input', 'Enter');
  await ui.reply(/The photo is here/);
  const blocks = lastBlocks(chats()[0]);
  assert.ok(blocks.some(b => b.type === 'image' && b.source && b.source.media_type === 'image/png' && b.source.data === PNG.toString('base64')), 'the picture went with it');
  assert.ok(blocks.some(b => b.type === 'text' && /say: The photo is here\./.test(b.text)), 'and the text');
});

test('three files show three chips at once, in their order', async () => {
  await fresh();
  await page.evaluate(() => window.__hold());
  await page.setInputFiles('#file', ['a.txt', 'b.txt', 'c.txt'].map(name => ({ name, mimeType: 'text/plain', buffer: Buffer.from(`The file ${name}.`) })));
  await until('three chips', async () => (await order()).length === 3, 3000);
  assert.deepEqual(await order(), ['reading a.txt', 'reading b.txt', 'reading c.txt']);
  await page.evaluate(() => window.__go());
  await until('the three files read', async () => (await state()).files.length === 3);
  assert.deepEqual(await order(), ['a.txt', 'b.txt', 'c.txt']);
  assert.deepEqual(await state(), { files: ['a.txt', 'b.txt', 'c.txt'], reading: 0 });
});

test('a chip removed while it is read adds nothing', async () => {
  await fresh();
  await page.evaluate(() => window.__hold());
  await page.setInputFiles('#file', { name: 'gone.txt', mimeType: 'text/plain', buffer: Buffer.from('Not wanted after all.') });
  await page.locator('#chips .chip-wait').waitFor({ timeout: 3000 });
  await page.click('#chips button[aria-label="Remove gone.txt"]');
  assert.deepEqual(await order(), []);
  assert.equal(await page.locator('#send').isDisabled(), true, 'an empty box has nothing to send');
  await page.evaluate(() => window.__go());
  await sleep(600);
  assert.deepEqual(await order(), []);
  assert.deepEqual(await state(), { files: [], reading: 0 });
  assert.equal(await page.locator('#send').isDisabled(), true);
});

test('a file still being read when another chat is opened lands in the chat it was attached in', async () => {
  await fresh();
  await ui.say('say: Chat A.'); await ui.reply(/Chat A/);
  const A = await page.evaluate(() => window.__sl.app.currentId);
  await page.click('#newChat');
  await ui.say('say: Chat B.'); await ui.reply(/Chat B/);
  const B = await page.evaluate(() => window.__sl.app.currentId);
  await page.evaluate(id => window.__sl.openChat(id), A);
  assert.equal(await page.inputValue('#input'), '');
  await page.evaluate(() => window.__hold());
  await page.setInputFiles('#file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Notes that belong to chat A.') });
  await page.locator('#chips .chip-wait').waitFor({ timeout: 3000 });
  await page.evaluate(id => window.__sl.openChat(id), B);
  assert.deepEqual(await order(), [], 'B shows nothing of it');
  await page.evaluate(() => window.__go());
  await sleep(800);
  assert.deepEqual(await order(), [], 'B has no chip once it is read');
  assert.deepEqual(await state(), { files: [], reading: 0 });
  await page.evaluate(id => window.__sl.openChat(id), A);
  await until('the chip in A', async () => (await order()).join() === 'notes.txt', 5000);
  // and it goes with the next message of A
  app.model.requests.length = 0;
  await ui.say('say: With the notes.'); await ui.reply(/With the notes/);
  assert.match(JSON.stringify(lastBlocks(chats()[0])), /Notes that belong to chat A\./);
  assert.equal(await page.evaluate(() => window.__sl.app.currentId), A);
});

// A feature that sends by itself (features/python.js sendRun: Send the result to Sleutel) does not wait: the file still
// being read stays in the box, and comes with the next message.
test('a message a feature sends while a file is read leaves the file for the next one', async () => {
  await fresh();
  await page.evaluate(() => window.__hold());
  await page.setInputFiles('#file', { name: 'later.txt', mimeType: 'text/plain', buffer: Buffer.from('The file that comes later.') });
  await page.locator('#chips .chip-wait').waitFor({ timeout: 3000 });
  await page.evaluate(async () => { document.getElementById('input').value = 'say: Sent by a feature.'; (await import('/app/chat/send.js')).submit(); });
  await ui.reply(/Sent by a feature/);
  assert.doesNotMatch(JSON.stringify(lastBlocks(chats()[0])), /The file that comes later/, 'the first message went without it');
  assert.deepEqual(await order(), ['reading later.txt'], 'it is still being read in the box');
  await page.evaluate(() => window.__go());
  await until('its chip', async () => (await order()).join() === 'later.txt', 5000);
  await ui.say('say: Now with the file.'); await ui.reply(/Now with the file/);
  assert.match(JSON.stringify(lastBlocks(chats()[1])), /The file that comes later\./);
});

/* ================= paste ================= */

test('a paste from a spreadsheet keeps its text and attaches nothing', async () => {
  await fresh();
  const got = await paste({ text: 'a\tb\n1\t2', html: '<table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table>', files: [{ name: 'image.png', type: 'image/png', body: PNG }] });
  assert.deepEqual(got, { prevented: false, reading: 0, files: 0 }, 'the browser pastes the text; the picture of the table is not attached');
  await sleep(500);
  assert.deepEqual(await order(), []);
});

test('a pasted screenshot is attached', async () => {
  await fresh();
  const got = await paste({ files: [{ name: 'image.png', type: 'image/png', body: PNG }] });
  assert.equal(got.prevented, true);
  assert.equal(got.reading + got.files, 1, 'its chip is there at once');
  await until('the chip', async () => (await order()).join() === 'image.png', 5000);
});

test('a file copied in a file manager is attached without its name as text', async () => {
  await fresh();
  const files = [{ name: 'report.txt', type: 'text/plain', body: Buffer.from('The report.') }, { name: 'plan.md', type: 'text/markdown', body: Buffer.from('# The plan') }];
  const got = await paste({ text: '/home/me/Documents/report.txt\nplan.md', files });
  assert.equal(got.prevented, true, 'the names do not go into the box');
  await until('the two chips', async () => (await order()).join() === 'report.txt,plan.md', 5000);
  assert.equal(await page.inputValue('#input'), '');
  // a name alone, with a folder of Windows before it
  await fresh();
  assert.equal((await paste({ text: 'C:\\Users\\me\\report.txt', files: files.slice(0, 1) })).prevented, true);
  await until('the chip', async () => (await order()).join() === 'report.txt', 5000);
});

test('a file with other text is attached and the text pasted', async () => {
  await fresh();
  const got = await paste({ text: 'Look at this one', files: [{ name: 'notes.txt', type: 'text/plain', body: Buffer.from('Some notes.') }] });
  assert.equal(got.prevented, false, 'the browser pastes the text');
  await until('the chip', async () => (await order()).join() === 'notes.txt', 5000);
});

/* ================= pictures ================= */

test('a picture longer than 8000 px is made smaller, a fitting one goes as it is', async () => {
  await fresh();
  const made = await page.evaluate(async () => {
    const make = (w, h, type, draw) => new Promise(ok => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); c.toBlob(ok, type, 0.9); });
    const flat = (g, w, h) => { g.fillStyle = '#3a7'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.fillRect(w / 4, h / 4, w / 2, h / 2); };
    const tall = await make(1000, 9000, 'image/png', flat), wide = await make(9000, 3000, 'image/png', flat);
    const photo = await make(2000, 1500, 'image/jpeg', (g, w, h) => {
      const grd = g.createLinearGradient(0, 0, w, h); grd.addColorStop(0, '#246'); grd.addColorStop(1, '#fc8'); g.fillStyle = grd; g.fillRect(0, 0, w, h);
      let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 3000; i++) { g.fillStyle = `hsl(${Math.floor(rnd() * 360)},60%,${Math.floor(30 + rnd() * 40)}%)`; g.fillRect(rnd() * w, rnd() * h, 4 + rnd() * 40, 4 + rnd() * 40); }
    });
    const dt = new DataTransfer();
    dt.items.add(new File([tall], 'tall.png', { type: 'image/png' })); dt.items.add(new File([wide], 'wide.png', { type: 'image/png' })); dt.items.add(new File([photo], 'photo.jpg', { type: 'image/jpeg' }));
    const input = document.getElementById('file'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    const b64 = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(photo); });
    return { photo: b64, sizes: [tall.size, wide.size, photo.size] };
  });
  assert.ok(made.sizes.every(n => n < 3.7 * 1024 * 1024), 'each is small enough in bytes: ' + made.sizes);
  await until('the three chips', async () => (await order()).join() === 'tall.png,wide.png,photo.jpg', 60000);
  await ui.say('say: Three pictures.'); await ui.reply(/Three pictures/, 120000);
  const images = lastBlocks(chats()[0]).filter(b => b.type === 'image').map(b => b.source);
  assert.equal(images.length, 3);
  const dims = await page.evaluate(list => Promise.all(list.map(async ({ media_type, data }) => {
    const bin = atob(data), u = Uint8Array.from(bin, c => c.charCodeAt(0)), bm = await createImageBitmap(new Blob([u], { type: media_type }));
    return [bm.width, bm.height];
  })), images);
  const [[tw, th], [ww, wh]] = dims;
  assert.equal(images[0].media_type, 'image/png', 'a PNG too large only in pixels stays a PNG');
  assert.ok(th <= 8000 && tw <= 8000 && th > 7000, `the tall one is at most 8000 px high: ${tw}x${th}`);
  assert.ok(Math.abs(tw / th - 1000 / 9000) < 0.01, 'and keeps its shape');
  assert.ok(ww <= 8000 && wh <= 8000 && ww * wh <= 16777216, `the wide one fits 8000 px and 16,777,216 px: ${ww}x${wh}`);
  assert.equal(images[2].media_type, 'image/jpeg');
  assert.equal(images[2].data, made.photo, 'the photo that fits goes as it is');
  const said = await toasts();
  assert.ok(said.includes('tall.png was made smaller so the AI services accept it.'), said.join(' | '));
  assert.ok(said.includes('wide.png was made smaller so the AI services accept it.'), said.join(' | '));
  assert.ok(!said.some(t => /photo\.jpg was made smaller/.test(t)), said.join(' | '));
});

// A PNG of 16 x 16 px, whole, or with its pixel data broken (its header still says 16 x 16, as a file cut short or
// damaged on the way does): made here, with the checksums of its chunks right.
function pngOf({ broken = false } = {}) {
  const zlib = require('zlib');
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(16, 0); ihdr.writeUInt32BE(16, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = Buffer.concat(Array.from({ length: 16 }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.alloc(64, y * 16)])));
  const idat = zlib.deflateSync(rows);
  if (broken) idat.fill(0xff, 2, idat.length - 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// The AI services refuse a picture sent under another type than its bytes have, and one they cannot decode; either then
// goes with every later message and stops the whole chat. A PNG saved as photo.jpg goes as the PNG it is, and a picture
// that cannot be drawn goes as a file (its name, type and size), as one this browser cannot read always did.
test('a picture goes under the type its bytes say, and one that cannot be drawn goes as a file', async () => {
  await fresh();
  const good = pngOf(), bad = pngOf({ broken: true });
  await page.setInputFiles('#file', [{ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: good }, { name: 'broken.png', mimeType: 'image/png', buffer: bad }]);
  await until('the two chips', async () => (await order()).join() === 'photo.jpg,broken.png', 20000);
  await ui.say('say: Two pictures.'); await ui.reply(/Two pictures/, 60000);
  const blocks = lastBlocks(chats()[0]), images = blocks.filter(b => b.type === 'image');
  assert.deepEqual(images.map(b => b.source.media_type), ['image/png'], 'the PNG named .jpg goes as a PNG, and only it goes as a picture');
  assert.equal(images[0].source.data, good.toString('base64'), 'as it is');
  const file = blocks.find(b => b.type === 'text' && /^<file name="broken\.png"/.test(b.text || ''));
  assert.ok(file, 'the broken one goes as a file: ' + JSON.stringify(blocks.map(b => b.type + ' ' + (b.text || '').slice(0, 60))));
  assert.match(file.text, /type="image\/png"[^>]*>\[This is a binary file\./);
  assert.ok((await toasts()).includes("broken.png can't be read by the AI services. Only its name, type and size are sent."), (await toasts()).join(' | '));
});

// A 64 x 48 px BMP of 24 bits: none of the four types the AI services take (PNG, JPEG, GIF, WebP), which the browser
// decodes all the same, as Chrome does an AVIF and Safari a HEIC.
function bmpOf() {
  const w = 64, h = 48, row = Math.ceil(w * 3 / 4) * 4, size = 54 + row * h, b = Buffer.alloc(size);
  b.write('BM', 0); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22);
  b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = 54 + y * row + x * 3; b[o] = x * 4; b[o + 1] = y * 5; b[o + 2] = 200; }
  return b;
}

// A picture whose bytes are none of the four types, saved under the name of one of them (a picture saved from a site
// that picks the format, as an AVIF named .jpg), went as it was under the type its name gave: the AI services refuse it,
// and it went with every later message of the chat. It is drawn anew as a real PNG or JPEG.
// Seen failing before the cure (12f84ea..e7dd06b): both went as the BMP they are, under image/png and image/jpeg.
test('a picture whose bytes are none of the four types is drawn anew, whatever its name says', async () => {
  await fresh();
  const bmp = bmpOf();
  await page.setInputFiles('#file', [{ name: 'bitmap-named.png', mimeType: 'image/png', buffer: bmp }, { name: 'bitmap-named.jpg', mimeType: 'image/jpeg', buffer: bmp }]);
  await until('the two chips', async () => (await order()).join() === 'bitmap-named.png,bitmap-named.jpg', 20000);
  await ui.say('say: Two bitmaps.'); await ui.reply(/Two bitmaps/, 60000);
  const images = lastBlocks(chats()[0]).filter(b => b.type === 'image').map(b => b.source);
  const head = s => Buffer.from(s.data, 'base64').subarray(0, 3).toString('hex');
  assert.deepEqual(images.map(s => [s.media_type, head(s)]), [['image/png', '89504e'], ['image/jpeg', 'ffd8ff']], 'each goes as the PNG or JPEG its type says');
  const dims = await page.evaluate(list => Promise.all(list.map(async ({ media_type, data }) => {
    const bin = atob(data), u = Uint8Array.from(bin, c => c.charCodeAt(0)), bm = await createImageBitmap(new Blob([u], { type: media_type }));
    return [bm.width, bm.height];
  })), images);
  assert.deepEqual(dims, [[64, 48], [64, 48]], 'at its own size');
  const said = await toasts();
  for (const n of ['bitmap-named.png', 'bitmap-named.jpg']) assert.ok(said.includes(`${n} was made smaller so the AI services accept it.`), said.join(' | '));
});

// IMPROVE4 note 20 (gui-4 of the review of 0cd4726): the × of a chip gives the focus to the Remove of the chip now in its
// place, else of the one before, else to the message box where the pointer is fine and to the + button where it is
// coarse (no keyboard opens by itself on a phone); a chip still being read as well. Seen failing at 5a0c459: the focus
// fell to <body> after each Remove (probe z16 of the review).
const focusName = (p = page) => p.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? 'BODY' : a.getAttribute('aria-label') && a.closest('#chips') ? a.getAttribute('aria-label') : a.id || a.tagName; });
test('the × of a chip gives the focus to the next Remove, else the one before, else the message box', async () => {
  await fresh();
  await page.setInputFiles('#file', ['notes-one.txt', 'notes-two.txt', 'notes-three.txt'].map(name => ({ name, mimeType: 'text/plain', buffer: Buffer.from(`The file ${name}.`) })));
  await until('the three files', async () => (await state()).files.length === 3);
  await page.focus('#chips button[aria-label="Remove notes-one.txt"]');
  await page.keyboard.press('Enter');
  assert.deepEqual(await order(), ['notes-two.txt', 'notes-three.txt']);
  assert.equal(await focusName(), 'Remove notes-two.txt', 'the Remove of the chip in its place');
  await page.focus('#chips button[aria-label="Remove notes-three.txt"]');
  await page.keyboard.press('Enter');
  assert.equal(await focusName(), 'Remove notes-two.txt', 'the last one gives it to the one before');
  await page.keyboard.press('Enter');
  assert.deepEqual(await order(), []);
  assert.equal(await focusName(), 'input', 'with no chip left, the message box');
  // A chip still being read: its Remove does the same.
  await page.evaluate(() => window.__hold());
  await page.setInputFiles('#file', ['wait-a.txt', 'wait-b.txt'].map(name => ({ name, mimeType: 'text/plain', buffer: Buffer.from(name) })));
  await until('two chips being read', async () => (await order()).length === 2, 3000);
  await page.focus('#chips button[aria-label="Remove wait-a.txt"]');
  await page.keyboard.press('Enter');
  assert.deepEqual(await order(), ['reading wait-b.txt']);
  assert.equal(await focusName(), 'Remove wait-b.txt');
  await page.keyboard.press('Enter');
  assert.equal(await focusName(), 'input');
  await page.evaluate(() => window.__go());
  await sleep(300);
  assert.deepEqual(await state(), { files: [], reading: 0 });
});

test('on a phone the last Remove leaves the focus on the + button, so that no keyboard opens by itself', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
  try {
    await phone.page.setInputFiles('#file', ['notes-one.txt', 'notes-two.txt'].map(name => ({ name, mimeType: 'text/plain', buffer: Buffer.from(`The file ${name}.`) })));
    await phone.page.locator('#chips .chip').nth(1).waitFor();
    await phone.page.tap('#chips button[aria-label="Remove notes-one.txt"]');
    assert.equal(await focusName(phone.page), 'Remove notes-two.txt');
    await phone.page.tap('#chips button[aria-label="Remove notes-two.txt"]');
    assert.equal(await phone.page.locator('#chips > *').count(), 0);
    assert.equal(await focusName(phone.page), 'attach', 'the + button, not the message box');
  } finally { await phone.close(); }
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors, []);
});
