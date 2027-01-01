'use strict';
// IMPROVE3 note 19 (ideas-10): a long text pasted into the message box becomes an attachment, 'Pasted text.txt', with a
// chip that says how many lines it has and a button that puts it back in the box (ui/events.js pasted, ui/attachments.js,
// ui/composer.js renderChips). More than 4,000 characters or more than 80 lines counts as long; Ctrl+Shift+V pastes it
// into the box as before. The first time on a device a toast says so. The text goes as any attached text file goes: the
// privacy mask reads it, the draft keeps its chip, a private chat keeps nothing of it. With a Sleutel of its own (see
// lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/paste-long.test.js
// Seen failing at the base (2054301): the 30,000 characters stayed in the box as text and no chip was made (the probe
// ideas 10 of the review of a8a7e0b).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
// Every toast's words, in order, also across a reload (an init script of the context).
const watchToasts = () => {
  const start = () => {
    const t = document.getElementById('toast'); if (!t || window.__toasts) return;
    window.__toasts = [];
    new MutationObserver(() => { const w = (t.querySelector('.toast-text') || t).textContent; if (w && w !== window.__toasts[window.__toasts.length - 1]) window.__toasts.push(w); })
      .observe(t, { childList: true, characterData: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
};
before(async () => {
  app = await stack();
  ui = await open(app, { context: { permissions: ['clipboard-read', 'clipboard-write'] } }); page = ui.page;
  await ui.ctx.addInitScript(watchToasts); await page.evaluate(watchToasts);
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
// 600 lines and 30,000 characters in all, the first line naming what the text is for (a word found nowhere else).
function longText(first = 'the log') {
  const lines = Array.from({ length: 600 }, (_, i) => `line ${String(i + 1).padStart(3, '0')} of ${first}: `);
  const room = 30000 - 599, each = Math.floor(room / 600), extra = room - each * 600;
  return lines.map((l, i) => (l + 'x'.repeat(80)).slice(0, each + (i === 599 ? extra : 0)).padEnd(each + (i === 599 ? extra : 0), 'x')).join('\n');
}
const LONG = longText();
// The words of the toast say the key that keeps a paste in the box since IMPROVE4 note 21 (recent-6), on purpose.
const TOLD = 'Long text added as an attachment. Use Put it in the box on the chip to edit it there, or paste with Ctrl+Shift+V to keep it in the box.';
const PUT = 'Put the pasted text back in the message box';
const toasts = () => page.evaluate(() => window.__toasts || []);
const box = () => page.inputValue('#input');
const chips = () => page.locator('#chips .chip').allInnerTexts();
const files = () => page.evaluate(() => window.__sl.app.pendingFiles.map(f => f.name));
const chats = () => app.model.requests.filter(r => r.body.stream);
const lastBlocks = r => { const m = r.body.messages.filter(x => x.role === 'user').pop(); return Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]; };
// What the clipboard holds, pasted into the message box with these keys (the browser's own paste, as a person does it).
async function paste(text, keys = 'Control+V') {
  await page.evaluate(t => navigator.clipboard.writeText(t), text);
  await page.focus('#input');
  await page.keyboard.press(keys);
}
// A new chat with an empty box.
async function fresh() {
  await page.keyboard.press('Escape');
  await page.click('#newChat');
  const remove = page.locator('#chips button[aria-label^="Remove "]');
  while (await remove.count()) await remove.first().click();
  await page.fill('#input', '');
  app.model.requests.length = 0;
}
const valuesWith = text => page.evaluate(t => Object.keys(localStorage).filter(k => (localStorage.getItem(k) || '').includes(t)), text);

/* ================= a long paste ================= */

test('30,000 characters of 600 lines pasted become an attachment with a chip, and the first time a toast says how to edit them', async () => {
  await fresh();
  assert.equal(LONG.length, 30000); assert.equal(LONG.split('\n').length, 600);
  await paste(LONG);
  await until('the chip', async () => (await chips()).length === 1);
  assert.equal(await box(), '', 'the box stays empty');
  const [chip] = await chips();
  assert.match(chip, /Pasted text/); assert.match(chip, /600 lines/);
  assert.deepEqual(await files(), ['Pasted text.txt']);
  await until('the toast', async () => (await toasts()).includes(TOLD));
  assert.equal(await page.locator('#chips .chip').getByRole('button', { name: PUT }).count(), 1, 'the chip has Put it in the box');
  assert.equal(await page.locator('#chips .chip').getByRole('button', { name: PUT }).textContent(), 'Put it in the box');

  // a second one: its own name, and no toast again
  const told = (await toasts()).filter(t => t === TOLD).length;
  await paste(longText('the second log'));
  await until('the second chip', async () => (await chips()).length === 2);
  assert.deepEqual(await files(), ['Pasted text.txt', 'Pasted text 2.txt']);
  assert.match((await chips())[1], /Pasted text 2/);
  await sleep(300);
  assert.equal((await toasts()).filter(t => t === TOLD).length, told, 'not told a second time');

  // sent: each as a text part with its name, whole
  await ui.say('say: Both logs are here.'); await ui.reply(/Both logs are here/);
  const sent = lastBlocks(chats().pop()).map(b => b.text || '').join('\n');
  assert.ok(sent.includes('<file name="Pasted text.txt">\n' + LONG + '\n</file>'), 'the first text goes whole, with its name');
  assert.ok(sent.includes('<file name="Pasted text 2.txt">'), 'and the second with its own');

  // after a reload the device still knows
  await ui.reload();
  await fresh();
  await paste(longText('a third log'));
  await until('the chip', async () => (await chips()).length === 1);
  await sleep(300);
  assert.deepEqual((await toasts()).filter(t => t === TOLD), [], 'not told after a reload');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => /pasteTold/.test(k)).length), 1, 'a key of this browser');
});

test('a paste of 200 characters stays in the box, and Ctrl+Shift+V pastes a long text there as before', async () => {
  await fresh();
  const short = 'A short note, '.repeat(15).slice(0, 200);
  await paste(short);
  await until('the text in the box', async () => (await box()) === short);
  await sleep(300);
  assert.deepEqual(await chips(), []);
  await page.fill('#input', '');
  await paste(LONG, 'Control+Shift+V');
  await until('the long text in the box', async () => (await box()).length === LONG.length);
  assert.equal(await box(), LONG);
  assert.deepEqual(await chips(), [], 'no chip');
  // eighty-one short lines count as long
  await page.fill('#input', '');
  await paste(Array.from({ length: 81 }, (_, i) => `row ${i}`).join('\n'));
  await until('the chip', async () => (await chips()).length === 1);
  assert.match((await chips())[0], /81 lines/);
  assert.equal(await box(), '');
});

test('Put it in the box puts the text back where the cursor was, takes the chip away and gives the box the focus', async () => {
  await fresh();
  await page.fill('#input', 'Before  after');
  await page.evaluate(() => { const i = document.getElementById('input'); i.focus(); i.setSelectionRange(7, 7); });
  await paste(LONG);
  await until('the chip', async () => (await chips()).length === 1);
  assert.equal(await box(), 'Before  after', 'the paste left the box as it was');
  await page.locator('#chips').getByRole('button', { name: PUT }).click();
  assert.equal(await box(), 'Before ' + LONG + ' after');
  assert.deepEqual(await chips(), []);
  assert.deepEqual(await files(), []);
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.activeElement.selectionStart]), ['input', 7 + LONG.length], 'the focus in the box, after the text');
  // a box that had no cursor gets the text at its end
  await fresh();
  await paste(LONG);
  await until('the chip', async () => (await chips()).length === 1);
  await page.evaluate(() => { const i = document.getElementById('input'); i.value = 'First line'; i.blur(); });
  await page.locator('#chips').getByRole('button', { name: PUT }).click();
  assert.equal(await box(), 'First line' + LONG);
  await page.fill('#input', '');
});

test('the chip comes back with the draft after a reload; a private chat keeps nothing of it', async () => {
  await fresh();
  const kept = longText('the kept draft');
  await paste(kept);
  await until('the chip', async () => (await chips()).length === 1);
  await until('the draft', async () => (await valuesWith('line 001 of the kept draft')).length > 0);
  await ui.reload();
  await until('the chip after the reload', async () => (await chips()).length === 1);
  assert.match((await chips())[0], /Pasted text/); assert.match((await chips())[0], /600 lines/);
  await page.locator('#chips').getByRole('button', { name: PUT }).click();
  assert.equal(await box(), kept, 'and Put it in the box still works');
  await page.fill('#input', '');

  // private: the chip is there, no draft is written
  await fresh();
  await page.click('#privBtn');
  try {
    await paste(longText('the private paste'));
    await until('the chip', async () => (await chips()).length === 1);
    await sleep(800);
    assert.deepEqual(await valuesWith('line 001 of the private paste'), [], 'nothing of it in the storage');
  } finally {
    const remove = page.locator('#chips button[aria-label^="Remove "]');
    while (await remove.count()) await remove.first().click();
    if (await page.evaluate(() => window.__sl.app.privateNext)) await page.click('#privBtn');
  }
});

// What the privacy mask asks the local model, as mask-reading.test.js tells the requests apart.
const sysOf = r => r.format === 'anthropic' ? [].concat(r.body.system || []).map(b => typeof b === 'string' ? b : b.text || '').join('\n') : ((r.body.messages || []).find(m => m.role === 'system') || {}).content || r.body.instructions || '';
test('with the privacy mask on, a name in the pasted text goes out as its placeholder', async () => {
  const was = await ui.sl(() => JSON.stringify(window.__sl.S.mask || {}));
  try {
    await ui.sl(() => { const S = window.__sl.S; S.mask = { ...(S.mask || {}), on: true }; window.__sl.saveSettings(); });
    await ui.use('local', 'local-test-model'); await ui.use('anthropic', 'claude-sonnet-5');
    app.model.script(r => /^List the personal names/.test(sysOf(r)) ? { text: JSON.stringify(['Sofie Janssens'].filter(n => r.said.includes(n))) } : null);
    await fresh();
    const lines = LONG.split('\n'); lines[300] = 'line 301 was written by Sofie Janssens, who keeps the log.';
    await paste(lines.join('\n'));
    await until('the chip', async () => (await chips()).length === 1);
    await ui.say('say: Read it.'); await ui.reply(/Read it\./);
    const out = chats().filter(r => r.provider !== 'local');
    assert.ok(out.length > 0, 'the message went to the service');
    const raw = JSON.stringify(out.map(r => r.body));
    assert.doesNotMatch(raw, /Janssens/, 'the name stays here');
    assert.match(raw, /line 301 was written by ⟦NAME-\d+⟧/, 'its placeholder goes');
  } finally {
    app.model.script(null);
    await ui.sl(m => { window.__sl.S.mask = JSON.parse(m); window.__sl.saveSettings(); }, was);
  }
});

test('on a touch screen the buttons of the chip are 40 px at least', async () => {
  const u = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
  try {
    await u.page.evaluate(() => {
      const dt = new DataTransfer(); dt.setData('text/plain', Array.from({ length: 120 }, (_, i) => `row ${i}`).join('\n'));
      const input = document.getElementById('input'); input.focus();
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await u.page.locator('#chips .chip').waitFor();
    for (const name of [PUT, 'Remove Pasted text.txt']) {
      const b = await u.page.locator('#chips').getByRole('button', { name }).boundingBox();
      assert.ok(b.width >= 40 && b.height >= 40, `${name}: ${JSON.stringify(b)}`);
    }
    const chip = await u.page.locator('#chips .chip').boundingBox();
    assert.ok(chip.x >= 0 && chip.x + chip.width <= 390, `the chip stays on the screen: ${JSON.stringify(chip)}`);
  } finally { await u.close(); }
});

/* ================= the fix round of the checks of step 7 ================= */

// A long text that holds a key Sleutel uses (or a saved password) stays in the box, where Send asks before it goes
// (chat/send.js mayGoOut reads the box): as an attachment it went out without the question. Seen failing at f8beca7:
// the chip 'Pasted text · 600 lines' was made, no question was asked and the key went to the service (the check
// server-and-privacy of step 7, paste-secret.probe.js).
test('a long paste that holds a key Sleutel uses stays in the box, and Send asks before it goes', async () => {
  const key = ['sk', 'test', 'openai', 'madeup', 'zq77'].join('-');
  await ui.sl(k => { window.__sl.S.keys.openai = k; window.__sl.saveSettings(); }, key);
  try {
    await fresh();
    const lines = LONG.split('\n'); lines[300] = `OPENAI_API_KEY=${key}`;
    const text = lines.join('\n');
    await paste(text);
    await until('the text in the box', async () => (await box()) === text);
    await sleep(300);
    assert.deepEqual(await chips(), [], 'no chip');
    const n = app.model.requests.length;
    await page.click('#send');
    await page.waitForSelector('#confirm[open]');
    assert.match(await page.locator('#confirm[open]').innerText(), /^Send a key\?/);
    await page.click('#cfNo');
    await sleep(300);
    assert.equal(app.model.requests.length, n, 'nothing went out');
    assert.equal(await box(), text, 'the text stays in the box');
    await page.fill('#input', '');
  } finally { await ui.sl(() => { delete window.__sl.S.keys.openai; window.__sl.saveSettings(); }); }
});

// A draft keeps 400,000 characters of the files of its box (ui/drafts.js FILES_KEEP) and 1,000,000 of what is typed: a
// paste that would take the files of the box past the first stays in the box, as any paste did before, so that a
// reload loses none of it (the text is nowhere else). Seen failing at f8beca7: the 405,000 characters became a chip that
// the draft did not keep, and after the reload the box was empty (the check server-and-privacy of step 7,
// paste-draft-size.probe.js).
const bigText = (word, n) => Array.from({ length: n }, (_, i) => `${word} ${i} `.padEnd(89, 'y')).join('\n');
test('a paste larger than a draft keeps of its files stays in the box, and comes back after a reload', async () => {
  await fresh();
  const big = bigText('huge line', 4500);
  assert.equal(big.length, 404999);
  await paste(big);
  await until('the text in the box', async () => (await box()).length === big.length);
  assert.deepEqual(await chips(), [], 'no chip');
  await until('the draft', async () => (await valuesWith('huge line 4499 ')).length > 0);
  await ui.reload();
  await until('the text after the reload', async () => (await box()).length === big.length);
  assert.equal(await box(), big);
  assert.deepEqual(await chips(), []);
  await page.fill('#input', '');

  // the second of two pastes that fit one by one, but not together
  await fresh();
  const first = bigText('first part', 2800), second = bigText('second part', 2800);
  await paste(first);
  await until('the chip', async () => (await chips()).length === 1);
  await paste(second);
  await until('the second text in the box', async () => (await box()).length === second.length);
  assert.equal((await chips()).length, 1, 'one chip');
  await until('the draft', async () => (await valuesWith('second part 2799 ')).length > 0 && (await valuesWith('first part 2799 ')).length > 0);
  await ui.reload();
  await until('the chip and the text after the reload', async () => (await chips()).length === 1 && (await box()).length === second.length);
  assert.deepEqual(await files(), ['Pasted text.txt']);
  await fresh();
});

// On a phone the chip of a pasted text shows its name and its lines whole, on two lines where one is too narrow, so that
// two pasted texts can be told apart. Seen failing at f8beca7: at 320 px both read 'Pasted text…' (the check person of
// step 7, p2-paste.test.js and p6-more.test.js).
test('on a phone of 320 px the chips of two pasted texts show their names and lines whole', async () => {
  const u = await open(app, { viewport: { width: 320, height: 640 }, context: { isMobile: true, hasTouch: true } });
  try {
    for (const n of [1234, 120]) {
      await u.page.evaluate(n => {
        const dt = new DataTransfer(); dt.setData('text/plain', Array.from({ length: n }, (_, i) => `row ${i}`).join('\n'));
        const input = document.getElementById('input'); input.focus();
        input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }, n);
    }
    await u.page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 2);
    const shown = await u.page.$$eval('#chips .chip > span:not(.chip-ico)', ss => ss.map(s => ({ text: s.textContent, cut: s.scrollWidth > s.clientWidth + 1 || s.scrollHeight > s.clientHeight + 1 })));
    assert.deepEqual(shown, [{ text: 'Pasted text · 1,234 lines', cut: false }, { text: 'Pasted text 2 · 120 lines', cut: false }]);
    for (const chip of await u.page.locator('#chips .chip').all()) {
      const b = await chip.boundingBox();
      assert.ok(b.x >= 0 && b.x + b.width <= 320, `the chip stays on the screen: ${JSON.stringify(b)}`);
    }
    for (const name of [PUT, 'Remove Pasted text.txt']) {
      const b = await u.page.locator('#chips .chip').first().getByRole('button', { name }).boundingBox();
      assert.ok(b.width >= 40 && b.height >= 40, `${name}: ${JSON.stringify(b)}`);
    }
  } finally { await u.close(); }
});

// With two pasted texts each Put it in the box says which text it puts back, as each Remove does. Seen failing at
// f8beca7: both buttons had the same name and nothing more (the check person of step 7, p2-out.json).
test('each Put it in the box is described by the name and lines of its chip', async () => {
  await fresh();
  await paste(LONG);
  await until('the chip', async () => (await chips()).length === 1);
  await paste(Array.from({ length: 120 }, (_, i) => `row ${i}`).join('\n'));
  await until('the second chip', async () => (await chips()).length === 2);
  const said = await page.$$eval('#chips .chip-put', bs => bs.map(b => [b.getAttribute('aria-label'), (b.getAttribute('aria-describedby') || '').split(' ').map(id => (document.getElementById(id) || {}).textContent).join(' ')]));
  assert.deepEqual(said, [[PUT, 'Pasted text · 600 lines'], [PUT, 'Pasted text 2 · 120 lines']]);
  await fresh();
});

// Once the device was told (the toast the first time), a long paste still tells a screen reader that it became an
// attachment: the box stays empty, and nothing else says what happened. Seen failing at f8beca7: no live region said
// anything (the check person of step 7, p2-out.json 'a second paste').
test('a long paste after the first time is said to a screen reader without a toast', async () => {
  await fresh();
  await page.evaluate(() => {
    window.__said = [];
    new MutationObserver(rs => { for (const r of rs) { const n = r.target.nodeType === 1 ? r.target : r.target.parentElement; const live = n && n.closest('[role=status], [aria-live]'); if (live && live.id !== 'toast' && live.textContent) window.__said.push(live.textContent); } })
      .observe(document.body, { childList: true, characterData: true, subtree: true });
  });
  const shown = (await toasts()).length;
  await paste(LONG);
  await until('the chip', async () => (await chips()).length === 1);
  await until('the words', async () => (await page.evaluate(() => window.__said)).includes('Pasted text added as an attachment, 600 lines.'));
  await paste(Array.from({ length: 81 }, (_, i) => `row ${i}`).join('\n'));
  await until('the words of the second', async () => (await page.evaluate(() => window.__said)).includes('Pasted text 2 added as an attachment, 81 lines.'));
  assert.equal((await toasts()).length, shown, 'no toast');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'input', 'the focus stays in the box');
  await fresh();
});

// IMPROVE4 note 21 (recent-6 of the review of 0cd4726): the keys that paste as plain text on a Mac are ⌥⇧⌘V (Paste and
// Match Style), and ⇧⌘V; Option changes e.key there ('◊'), so the key is known by its code, KeyV. The first-time toast
// names the key as the list of shortcuts writes it on that device, and on a touch screen it says nothing of keys. Seen
// failing at 5a0c459: after ⌥⇧⌘V the 30,000 characters became a chip, and the toast named no key.
const MAC = () => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel', configurable: true });
// A keydown of these keys, as the browser gives it, and then a paste of text on the message box.
const keysThenPaste = (p, keys, text) => p.evaluate(({ keys, text }) => {
  const input = document.getElementById('input'); input.focus();
  input.dispatchEvent(new KeyboardEvent('keydown', { ...keys, bubbles: true, cancelable: true }));
  const dt = new DataTransfer(); dt.setData('text/plain', text);
  const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
  input.dispatchEvent(e);
  if (!e.defaultPrevented) input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');      // the browser's own paste
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return { prevented: e.defaultPrevented, files: window.__sl.app.pendingFiles.length + (window.__sl.app.reading || []).length };
}, { keys, text });
test('on a Mac, ⌥⇧⌘V before a long paste keeps the text in the box, and the first-time toast names ⌥⇧⌘V', async () => {
  const mac = await open(app, { context: { permissions: ['clipboard-read', 'clipboard-write'] } });
  try {
    await mac.ctx.addInitScript(MAC); await mac.ctx.addInitScript(watchToasts); await mac.reload();
    assert.equal(await mac.page.evaluate(() => navigator.platform), 'MacIntel');
    const kept = await keysThenPaste(mac.page, { key: '◊', code: 'KeyV', metaKey: true, altKey: true, shiftKey: true }, LONG);
    assert.deepEqual(kept, { prevented: false, files: 0 }, 'no chip: the text goes into the box');
    assert.equal((await mac.page.inputValue('#input')).length, LONG.length);
    await mac.page.fill('#input', '');
    // ⇧⌘V (without Option) as well.
    assert.deepEqual(await keysThenPaste(mac.page, { key: 'v', code: 'KeyV', metaKey: true, shiftKey: true }, LONG), { prevented: false, files: 0 });
    await mac.page.fill('#input', '');
    // A paste without those keys becomes a chip, and the first time the toast names the key of a Mac.
    const chip = await keysThenPaste(mac.page, { key: 'v', code: 'KeyV', metaKey: true }, longText('a Mac log'));
    assert.equal(chip.prevented, true);
    const words = 'Long text added as an attachment. Use Put it in the box on the chip to edit it there, or paste with ⌥⇧⌘V to keep it in the box.';
    await until('the toast of a Mac', async () => (await mac.page.evaluate(() => window.__toasts || [])).includes(words));
  } finally { await mac.close(); }
});

test('on a touch screen the first-time toast says only how to edit the text: no keys', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
  try {
    await phone.ctx.addInitScript(watchToasts); await phone.page.evaluate(watchToasts);
    const chip = await keysThenPaste(phone.page, {}, longText('a phone log'));
    assert.equal(chip.prevented, true, 'a chip');
    await until('the toast of a phone', async () => (await phone.page.evaluate(() => window.__toasts || [])).includes('Long text added as an attachment. Use Put it in the box on the chip to edit it there.'));
  } finally { await phone.close(); }
});

test('Ctrl+Shift+V keeps a long paste in the box, as the real keys give it', async () => {
  await fresh();
  const kept = await keysThenPaste(page, { key: 'V', code: 'KeyV', ctrlKey: true, shiftKey: true }, LONG);
  assert.deepEqual(kept, { prevented: false, files: 0 });
  // Ctrl+Alt+Shift+V is no plain paste (AltGr on some keyboards): it is attached.
  await page.fill('#input', '');
  assert.equal((await keysThenPaste(page, { key: 'V', code: 'KeyV', ctrlKey: true, altKey: true, shiftKey: true }, LONG)).prevented, true);
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
