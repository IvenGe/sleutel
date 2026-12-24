'use strict';
// The panel of what the privacy mask hides in a chat (features/mask.js openMaskPanel): each placeholder with its real
// value, Do not hide this and Hide again for one value, and Also hide… for more words, from the next message on.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { stack, open, done } = require('./lib');

let app, ui, start;
// While its tab is in view the page asks the server for news every 30 seconds and then swaps its settings and chats
// for the server's copies, also under a panel that happens to be open. Here the tab says it is in the background, so
// that no test depends on where those 30 seconds fall. Saving to the server goes on as usual.
const background = () => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); };
before(async () => {
  app = await stack(); ui = await open(app);
  await ui.ctx.addInitScript(background); await ui.sl(background);
  await ui.use('anthropic', 'claude-sonnet-5');
  // No request for a name of the chat after the first answer.
  start = await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); return JSON.stringify(S); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ---- what left the page ---- */
const sysOf = r => r.format === 'anthropic' ? r.body.system || '' : ((r.body.messages || []).find(m => m.role === 'system') || {}).content || r.body.instructions || '';
const kind = r => { const s = sysOf(r); return /^You name conversations/.test(s) ? 'title' : /^List the personal names/.test(s) ? 'names' : r.stream ? 'chat' : 'second'; };
const sent = what => app.model.requests.filter(r => kind(r) === what);
const raw = r => JSON.stringify(r.body);

/* ---- the screen ---- */
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const item = (label, page = ui.page) => page.locator('.menu button', { hasText: new RegExp('^' + esc(label)) });
async function plus(...labels) { await ui.page.click('#attach'); for (const l of labels) await item(l).click(); }
const shown = (page = ui.page) => page.waitForFunction(() => document.getElementById('panel').open, null, { timeout: 10000 });
const gone = (page = ui.page) => page.waitForFunction(() => !document.getElementById('panel').open, null, { timeout: 10000 });
const title = () => ui.page.locator('#pnTitle').innerText();
// The rows of the panel: the real value, its placeholder, what the row says it is, and its button.
const rows = () => ui.page.$$eval('#pnBody .mask-row', rs => rs.map(r => [r.querySelector('.mask-value').textContent, r.querySelector('.mask-ph').textContent,
  r.querySelector('.mask-kept') ? r.querySelector('.mask-kept').textContent : '', r.querySelector('button').textContent]));
const button = ph => ui.page.locator(`#pnBody .mask-row[data-key="${ph}"] button`);
const focused = () => ui.sl(() => { const a = document.activeElement; return a ? (a.id ? '#' + a.id : (a.textContent || '').trim()) : ''; });
const focusOn = id => ui.page.waitForFunction(x => document.activeElement && document.activeElement.id === x, id, { timeout: 5000 });
// Through the + menu: Privacy mask › Hidden in this chat.
async function openHidden() { await plus('Privacy mask', 'Hidden in this chat'); await shown(); }
const close = async () => { await ui.page.keyboard.press('Escape'); await gone(); };
const chat = () => ui.sl(() => JSON.parse(JSON.stringify(window.__sl.current())));
async function turn(q) { app.model.requests.length = 0; await ui.say(q); await ui.reply(); return sent('chat').pop(); }
const answers = () => ui.page.locator('.msg-assistant .prose').allInnerTexts();

/* ---- the server ---- */
const until = async (fn, what, ms = 10000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited in vain for ' + what); await new Promise(r => setTimeout(r, 25)); } };
const server = () => new Promise((resolve, reject) => { http.get(app.url + 'api/sync?since=0', r => { let s = ''; r.on('data', d => { s += d; }); r.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } }); }).on('error', reject); });
// The server's copy of the open chat, once it fits.
async function stored(fits) {
  const id = await ui.sl(() => { window.__sl.sync.push(); return window.__sl.current().id; });
  let c = null;
  await until(async () => { c = ((await server()).chats || []).map(x => x.data).find(x => x && x.id === id); return c && fits(c); }, 'the chat on the server');
  return c;
}

// Every test starts from the same place: nothing open, the settings of a new account with Claude Sonnet 5 as the chat
// model and the privacy mask on (no local model, so the names hidden are the words given), an empty new chat, and no
// requests remembered. set: settings on top of that.
async function fresh({ set = {} } = {}) {
  app.model.script(null);
  for (const id of ['editor', 'panel']) if (await ui.sl(x => document.getElementById(x).open, id)) { await ui.page.keyboard.press('Escape'); await ui.page.waitForFunction(x => !document.getElementById(x).open, id); }
  await ui.page.keyboard.press('Escape');
  await ui.sl(() => { const b = document.querySelector('#send'); if (b.getAttribute('aria-label') === 'Stop reply') b.click(); });
  await ui.page.waitForSelector('#send[aria-label="Send message"]');
  await ui.sl(([was, more]) => {
    const S = window.__sl.S; Object.keys(S).forEach(k => delete S[k]); Object.assign(S, JSON.parse(was));
    for (const [k, v] of Object.entries(more)) S[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...S[k], ...v } : v;
    window.__sl.saveSettings();
  }, [start, { ...set, mask: { on: true, ...(set.mask || {}) } }]);
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.page.click('#newChat');
  app.model.requests.length = 0;
}

test('the panel lists what is hidden in this chat with its placeholder, and only this chat', async () => {
  await fresh({ set: { mask: { words: ['Numonix'] } } });
  await turn('say: Numonix pays BE68 5390 0754 7034; mail jan.peeters@voorbeeld.be or els@voorbeeld.be, call +32 475 12 34 56.');
  const one = (await chat()).id;
  // another chat, with values of its own
  await ui.page.click('#newChat');
  await turn('say: Mail an.claes@voorbeeld.be.');
  await openHidden();
  assert.equal(await title(), 'Hidden in this chat');
  assert.equal(await ui.page.locator('#pnBody .pn-note').first().innerText(),
    'The real values stay on this device. Cloud models see the placeholders. Changes apply from the next message on.');
  assert.deepEqual(await rows(), [['an.claes@voorbeeld.be', '⟦EMAIL-1⟧', '', 'Do not hide this']]);
  await close();
  // the first chat: by kind (names first), then by number; nothing of the other chat
  await ui.sl(id => window.__sl.openChat(id), one);
  await openHidden();
  assert.deepEqual(await rows(), [
    ['Numonix', '⟦NAME-1⟧', '', 'Do not hide this'],
    ['jan.peeters@voorbeeld.be', '⟦EMAIL-1⟧', '', 'Do not hide this'],
    ['els@voorbeeld.be', '⟦EMAIL-2⟧', '', 'Do not hide this'],
    ['+32 475 12 34 56', '⟦PHONE-1⟧', '', 'Do not hide this'],
    ['BE68 5390 0754 7034', '⟦IBAN-1⟧', '', 'Do not hide this']]);
  assert.doesNotMatch(await ui.page.locator('#pnBody').innerText(), /an\.claes/);
  assert.equal(await ui.page.locator('#pnBody .pn-note').count(), 1);
  await close();
  // with the mask off, the panel says what that means for the next messages
  await ui.sl(() => { window.__sl.S.mask.on = false; });
  await openHidden();
  assert.equal(await ui.page.locator('#pnBody .pn-note').nth(1).innerText(), 'The privacy mask is off now, so cloud models get the real values until it is on again.');
  assert.equal((await rows()).length, 5);
  await close();
  await ui.sl(() => { window.__sl.S.mask.on = true; });
  // A real value is shown as the text it is, never as markup, and a placeholder that stands for itself (an export keeps
  // one whose value the chat does not name) hides nothing and has no row.
  await ui.sl(() => { const c = window.__sl.current(); c.maskMap['⟦NAME-2⟧'] = '<img src=x onerror="window.__ran=1">Eva'; c.maskMap['⟦NAME-3⟧'] = '⟦NAME-3⟧'; });
  await openHidden();
  assert.deepEqual((await rows()).slice(0, 2).map(r => r.slice(0, 2)), [['Numonix', '⟦NAME-1⟧'], ['<img src=x onerror="window.__ran=1">Eva', '⟦NAME-2⟧']]);
  assert.equal((await rows()).length, 6);
  assert.equal(await ui.page.locator('#pnBody img').count(), 0);
  assert.equal(await ui.sl(() => window.__ran), undefined);
  assert.equal(await ui.page.locator('#pnBody [style]').count(), 0, 'the panel sets no style attribute (the page policy)');
  await close();
  // a chat with nothing hidden yet says so
  await ui.page.click('#newChat');
  await turn('say: Hello there.');
  await openHidden();
  assert.equal(await ui.page.locator('#pnBody .mask-row').count(), 0);
  assert.match(await ui.page.locator('#pnBody').innerText(), /Nothing is hidden in this chat yet\./);
  await close();
});

test('Do not hide this sends that value as it is from the next message on, and the earlier reply still shows it', async () => {
  await fresh();
  const first = await turn('say: Write to jan.peeters@voorbeeld.be and an.claes@voorbeeld.be today.');
  assert.equal(first.said, 'say: Write to ⟦EMAIL-1⟧ and ⟦EMAIL-2⟧ today.');
  // what masking depends on (maskState: the sandbox keeps the files it masked by it) follows what is kept
  const state = () => ui.sl(async () => (await import('/app/features/mask.js')).maskState(window.__sl.current()));
  const was = await state();
  await openHidden();
  await button('⟦EMAIL-1⟧').click();
  assert.deepEqual(await rows(), [['jan.peeters@voorbeeld.be', '⟦EMAIL-1⟧', 'Sent as it is', 'Hide again'], ['an.claes@voorbeeld.be', '⟦EMAIL-2⟧', '', 'Do not hide this']]);
  assert.deepEqual((await chat()).maskKeep, ['jan.peeters@voorbeeld.be']);
  assert.notEqual(await state(), was);
  // the change is saved with the chat at once
  assert.deepEqual((await stored(c => Array.isArray(c.maskKeep))).maskKeep, ['jan.peeters@voorbeeld.be']);
  await close();
  const next = await turn('say: Thanks, jan.peeters@voorbeeld.be and an.claes@voorbeeld.be.');
  assert.equal(next.said, 'say: Thanks, jan.peeters@voorbeeld.be and ⟦EMAIL-2⟧.');
  // the whole request: the earlier messages go with the value as it is too, the other value stays hidden
  assert.match(raw(next), /Write to jan\.peeters@voorbeeld\.be and ⟦EMAIL-2⟧ today\./);
  assert.doesNotMatch(raw(next), /⟦EMAIL-1⟧|an\.claes/);
  // the placeholder stays in the chat's map, so the earlier reply still shows the value
  assert.equal((await chat()).maskMap['⟦EMAIL-1⟧'], 'jan.peeters@voorbeeld.be');
  assert.deepEqual(await answers(), ['Write to jan.peeters@voorbeeld.be and an.claes@voorbeeld.be today.', 'Thanks, jan.peeters@voorbeeld.be and an.claes@voorbeeld.be.']);
  await ui.sl(id => window.__sl.openChat(id), (await chat()).id);
  assert.deepEqual(await answers(), ['Write to jan.peeters@voorbeeld.be and an.claes@voorbeeld.be today.', 'Thanks, jan.peeters@voorbeeld.be and an.claes@voorbeeld.be.']);
  assert.doesNotMatch(await ui.page.locator('#thread').innerText(), /⟦/);
});

test('Hide again hides it from the next message on, with the same placeholder', async () => {
  await fresh();
  await turn('say: Write to jan.peeters@voorbeeld.be today.');
  await openHidden();
  await button('⟦EMAIL-1⟧').click();
  await close();
  assert.equal((await turn('say: Again jan.peeters@voorbeeld.be.')).said, 'say: Again jan.peeters@voorbeeld.be.');
  await openHidden();
  assert.deepEqual(await rows(), [['jan.peeters@voorbeeld.be', '⟦EMAIL-1⟧', 'Sent as it is', 'Hide again']]);
  await button('⟦EMAIL-1⟧').click();
  assert.deepEqual(await rows(), [['jan.peeters@voorbeeld.be', '⟦EMAIL-1⟧', '', 'Do not hide this']]);
  assert.equal((await chat()).maskKeep, undefined, 'a chat that keeps nothing looks as it did before');
  await close();
  const last = await turn('say: Once more jan.peeters@voorbeeld.be.');
  assert.equal(last.said, 'say: Once more ⟦EMAIL-1⟧.');
  assert.doesNotMatch(raw(last), /jan\.peeters/, 'the earlier messages are hidden again too');
  assert.deepEqual(Object.keys((await chat()).maskMap), ['⟦EMAIL-1⟧'], 'no new placeholder');
  assert.deepEqual(await answers(), ['Write to jan.peeters@voorbeeld.be today.', 'Again jan.peeters@voorbeeld.be.', 'Once more jan.peeters@voorbeeld.be.']);
});

test('Also hide… adds a word that is hidden from the next message on', async () => {
  await fresh();
  assert.equal((await turn('say: Project Falcon starts Monday.')).said, 'say: Project Falcon starts Monday.');
  await openHidden();
  await ui.page.click('#maskAlso');
  await ui.page.waitForSelector('#editor[open]');
  assert.equal(await ui.page.locator('#edTitle').innerText(), 'Also hide in this chat');
  // a word of one letter hides nothing, and the editor says so
  await ui.page.fill('#ed-words', 'Falcon\nX');
  await ui.page.click('#edSave');
  assert.equal(await ui.page.locator('#ed-words-err').innerText(), 'A word to hide needs at least two characters.');
  assert.ok(await ui.sl(() => document.getElementById('editor').open), 'the editor stays open');
  await ui.page.fill('#ed-words', 'Falcon\n\n');
  await ui.page.click('#edSave');
  await ui.page.waitForFunction(() => !document.getElementById('editor').open);
  assert.ok(await ui.sl(() => document.getElementById('panel').open), 'the panel stays open');
  await focusOn('maskAlso');
  assert.deepEqual((await chat()).maskWords, ['Falcon']);
  assert.deepEqual(await ui.sl(() => window.__sl.S.mask.words || []), [], 'only this chat hides it');
  await close();
  const next = await turn('say: Falcon needs a budget.');
  assert.equal(next.said, 'say: ⟦NAME-1⟧ needs a budget.');
  assert.doesNotMatch(raw(next), /Falcon/, 'the earlier message hides it too');
  await openHidden();
  assert.deepEqual(await rows(), [['Falcon', '⟦NAME-1⟧', '', 'Do not hide this']]);
  // a word that was sent as it is and is hidden again with Also hide… is no longer kept
  await button('⟦NAME-1⟧').click();
  assert.deepEqual((await chat()).maskKeep, ['Falcon']);
  await ui.page.click('#maskAlso');
  await ui.page.waitForSelector('#editor[open]');
  await ui.page.fill('#ed-words', 'falcon');
  await ui.page.click('#edSave');
  await ui.page.waitForFunction(() => !document.getElementById('editor').open);
  assert.deepEqual(await rows(), [['Falcon', '⟦NAME-1⟧', '', 'Do not hide this']]);
  assert.equal((await chat()).maskKeep, undefined);
  await close();
  assert.equal((await turn('say: Falcon again.')).said, 'say: ⟦NAME-1⟧ again.');
});

test('the panel opens from the mask menu and gives the focus back when it closes, also by keyboard', async () => {
  await fresh();
  // with no chat open there is nothing to show
  await plus('Privacy mask');
  assert.deepEqual(await ui.page.locator('.menu button').allInnerTexts().then(t => t.map(x => x.split('\n')[0])), ['Back', 'Privacy mask', 'Let your local model spot names', 'Words to always hide']);
  await ui.page.keyboard.press('Escape');
  await turn('say: Hello there.');
  await plus('Privacy mask');
  assert.equal(await item('Hidden in this chat').innerText(), 'Hidden in this chat\nNothing yet');
  await ui.page.keyboard.press('Escape');
  await turn('say: Write to jan.peeters@voorbeeld.be today.');
  await plus('Privacy mask');
  assert.equal(await item('Hidden in this chat').innerText(), 'Hidden in this chat\n1 value');
  assert.equal(await item('Hidden in this chat').getAttribute('aria-haspopup'), 'dialog');
  await item('Hidden in this chat').click();
  await shown();
  await close();
  await focusOn('attach');
  // by keyboard: the + menu, its line, the line of the panel, the button of a row, and Esc
  const to = async (label, key = 'ArrowDown') => {
    for (let i = 0; i < 40; i++) { if ((await focused()).startsWith(label)) return; await ui.page.keyboard.press(key); }
    throw new Error(`${label} never got the focus; it is on ${await focused()}`);
  };
  await ui.page.focus('#attach');
  await ui.page.keyboard.press('Enter');
  await ui.page.waitForSelector('.menu');
  await to('Privacy mask'); await ui.page.keyboard.press('Enter');
  await to('Hidden in this chat'); await ui.page.keyboard.press('Enter');
  await shown();
  await to('Do not hide this', 'Tab');
  await ui.page.keyboard.press('Enter');
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.textContent === 'Hide again', null, { timeout: 5000 });
  assert.equal(await ui.sl(() => document.activeElement.closest('.mask-row').dataset.key), '⟦EMAIL-1⟧', 'the focus stays on the row');
  await ui.page.keyboard.press(' ');
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.textContent === 'Do not hide this', null, { timeout: 5000 });
  await ui.page.keyboard.press('Escape');
  await gone();
  await focusOn('attach');
  assert.equal((await chat()).maskKeep, undefined);
});

test('what is kept stays kept after a reload', async () => {
  await fresh();
  await turn('say: Write to jan.peeters@voorbeeld.be and an.claes@voorbeeld.be today.');
  await openHidden();
  await button('⟦EMAIL-2⟧').click();
  await close();
  const id = (await chat()).id;
  await stored(c => Array.isArray(c.maskKeep));
  await ui.reload();
  await ui.sl(background);
  await ui.sl(x => window.__sl.openChat(x), id);
  assert.deepEqual((await chat()).maskKeep, ['an.claes@voorbeeld.be']);
  await openHidden();
  assert.deepEqual(await rows(), [['jan.peeters@voorbeeld.be', '⟦EMAIL-1⟧', '', 'Do not hide this'], ['an.claes@voorbeeld.be', '⟦EMAIL-2⟧', 'Sent as it is', 'Hide again']]);
  await close();
  const next = await turn('say: To jan.peeters@voorbeeld.be and an.claes@voorbeeld.be again.');
  assert.equal(next.said, 'say: To ⟦EMAIL-1⟧ and an.claes@voorbeeld.be again.');
});

test('on a phone the panel fits and its buttons are at least 40px high', async () => {
  await fresh();
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  try {
    await phone.sl(background);
    await phone.sl(() => { const S = window.__sl.S; S.mask = { ...S.mask, on: true, words: ['Numonix'] }; S.autoTitle = false; window.__sl.saveSettings(); });
    await phone.use('anthropic', 'claude-sonnet-5');
    const long = 'an.extremely.long.mailbox.name.that.goes.on@a-very-long-domain-name-of-a-company-in-ghent.example.be';
    await phone.say(`say: Numonix wrote from ${long} and jan.peeters@voorbeeld.be, call +32 475 12 34 56.`);
    await phone.reply(/Numonix wrote/);
    await p.click('#attach');
    await item('Privacy mask', p).click();
    await item('Hidden in this chat', p).click();
    await shown(p);
    const box = await p.locator('#panel').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, `the panel is ${JSON.stringify(box)}`);
    assert.ok(await p.$eval('#pnBody', b => b.scrollWidth <= b.clientWidth), 'nothing in the panel is wider than it');
    assert.equal(await p.locator('#pnBody .mask-row').count(), 4);
    const value = await p.locator('#pnBody .mask-value', { hasText: 'an.extremely' }).boundingBox();
    assert.ok(value.x + value.width <= box.x + box.width, 'a long value wraps');
    const sizes = await p.$$eval('#pnBody button, #pnClose', bs => bs.map(b => { const r = b.getBoundingClientRect(); return [b.textContent || b.getAttribute('aria-label'), Math.round(r.width), Math.round(r.height)]; }));
    assert.ok(sizes.length >= 5, JSON.stringify(sizes));
    assert.deepEqual(sizes.filter(([, w, h]) => w < 40 || h < 40), []);
    const heights = await p.$$eval('#pnBody .mask-row', rs => rs.map(r => r.getBoundingClientRect().height));
    assert.deepEqual(heights.filter(h => h < 40), []);
    // a tap on a button works as a click
    await p.locator('#pnBody .mask-row[data-key="⟦EMAIL-2⟧"] button').tap();
    await p.waitForFunction(() => (document.querySelector('#pnBody .mask-row[data-key="⟦EMAIL-2⟧"] button') || {}).textContent === 'Hide again');
    assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await phone.close(); }
});

// The menu of a chat gets its line through the Lines for the merge (main.js is another package's file for now).
test('the panel opens from the menu of a chat', { todo: 'needs the main.js lines of linesForMerge' }, async () => {
  await fresh();
  await turn('say: Write to jan.peeters@voorbeeld.be today.');
  await ui.page.click('#topTitleBtn');
  const line = ui.page.getByRole('menuitem', { name: 'Hidden values', exact: true });
  assert.equal(await line.getAttribute('aria-haspopup'), 'dialog');
  await line.click();
  await shown();
  assert.equal(await title(), 'Hidden in this chat');
  assert.deepEqual(await rows(), [['jan.peeters@voorbeeld.be', '⟦EMAIL-1⟧', '', 'Do not hide this']]);
  await close();
  await focusOn('topTitleBtn');
});

// A branch keeps what its chat sends as it is: the keep list of main.js setBranchFields gets maskKeep through the
// Lines for the merge as well.
test('a branch of a chat sends as it is what its chat sends as it is', { todo: 'needs the main.js lines of linesForMerge' }, async () => {
  await fresh();
  await turn('say: Write to jan.peeters@voorbeeld.be and an.claes@voorbeeld.be today.');
  await openHidden();
  await button('⟦EMAIL-1⟧').click();
  await close();
  const id = (await chat()).id, reply = ui.page.locator('.msg-assistant').last();
  await reply.hover();
  await reply.locator('[aria-label="Branch from here"]').click();
  await until(async () => (await ui.sl(() => window.__sl.current().id)) !== id, 'the branch');
  assert.deepEqual((await chat()).maskKeep, ['jan.peeters@voorbeeld.be']);
  const next = await turn('say: To jan.peeters@voorbeeld.be and an.claes@voorbeeld.be.');
  assert.equal(next.said, 'say: To jan.peeters@voorbeeld.be and ⟦EMAIL-2⟧.');
});
