'use strict';
// The panel of what the privacy mask hides in a chat (features/mask.js openMaskPanel): each placeholder with its real
// value, Do not hide this and Hide again for one value, Also hide… for more words, from the next message on, and What
// the model received, the last request the chat sent under the mask.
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
const bodySys = b => typeof b.system === 'string' ? b.system : ((b.messages || []).find(m => m.role === 'system') || {}).content || b.instructions || '';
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
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function attach(name, mimeType, buffer) { await ui.page.setInputFiles('#file', { name, mimeType, buffer }); await ui.page.locator('#chips .chip', { hasText: name }).waitFor(); }
// What the model received, the fold of the panel: whether it is open, its notes, each part of the request as its label
// and its text, and all of its text.
const received = () => ui.page.$eval('#maskSent', d => ({ open: d.open, notes: [...d.querySelectorAll('.mask-sent-note')].map(p => p.textContent),
  parts: [...d.querySelectorAll('.mask-sent-msg')].map(m => [m.querySelector('.mask-sent-role').textContent, m.querySelector('.mask-sent-text').textContent]), text: d.textContent }));
async function openReceived() {
  await ui.page.click('#maskSent > summary');
  await ui.page.waitForFunction(() => document.getElementById('maskSent').open);
  return received();
}
// The messages of a request as it left the page, as the fold names them, to hold against what the fold shows.
const ROLE = { user: 'User', assistant: 'Assistant' };
const messagesOf = r => r.body.messages.filter(m => m.role !== 'system').map(m => [ROLE[m.role], typeof m.content === 'string' ? m.content : m.content.map(b => b.text).join('\n\n')]);
const notInstructions = parts => parts.filter(([label]) => label !== 'Instructions');
// The pretend models answer at once. To see the page while it waits for one, a request is held back in the browser:
// hold(pick) keeps every request to a model whose body fits pick (and what it held), until drop() throws them away.
const MODEL = url => /\/(messages|chat\/completions|responses)$/.test(url.pathname);
async function hold(pick) {
  const waiting = [], bodies = []; let open = false;
  const handler = route => { let b = null; try { b = route.request().postDataJSON(); } catch {} if (open || !b || !pick(b)) return route.fallback(); waiting.push(route); bodies.push(b); };
  await ui.page.route(MODEL, handler);
  return { count: () => waiting.length, bodies, drop: async () => { open = true; for (const r of waiting.splice(0)) await r.abort().catch(() => {}); await ui.page.unroute(MODEL, handler); } };
}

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
    // What the model received: its line is a touch target, and open it fits too, long lines and all
    const fold = p.locator('#maskSent > summary');
    assert.ok((await fold.boundingBox()).height >= 40, 'the line that opens What the model received is 40px high');
    await fold.tap();
    await p.waitForFunction(() => document.getElementById('maskSent').open);
    assert.match(await p.locator('#maskSent').innerText(), /⟦EMAIL-1⟧ and ⟦EMAIL-2⟧/);
    assert.ok(await p.$eval('#pnBody', b => b.scrollWidth <= b.clientWidth), 'nothing in the open fold is wider than the panel');
    const text = await p.locator('#maskSent .mask-sent-text').last().boundingBox();
    assert.ok(text.x + text.width <= box.x + box.width, 'a long text wraps inside the panel');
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

/* ---- What the model received: the last request the chat sent under the mask ---- */
test('What the model received shows the last request with its placeholders and no real value', async () => {
  await fresh({ set: { mask: { words: ['Numonix'] } } });
  await turn('say: Numonix mails jan.peeters@voorbeeld.be today.');
  const last = await turn('say: And Numonix again, from an.claes@voorbeeld.be. <img src=x onerror="window.__ran=2">');
  await openHidden();
  // a fold under the rows, before Also hide…, closed at first
  assert.deepEqual(await ui.page.$$eval('#pnBody > *', l => l.map(x => x.id || x.className)), ['pn-note', 'mask-rows', 'maskSent', 'pn-foot']);
  assert.equal(await ui.page.locator('#maskSent > summary').innerText(), 'What the model received');
  assert.equal((await received()).open, false);
  const r = await openReceived();
  assert.match(r.notes[0], /^Sent to Anthropic at \d{1,2}[:.]\d\d[:.]\d\d.*\.$/);
  // each message as its role and its text with the placeholders, the very texts that went
  assert.deepEqual(notInstructions(r.parts), [
    ['User', 'say: ⟦NAME-1⟧ mails ⟦EMAIL-1⟧ today.'],
    ['Assistant', '⟦NAME-1⟧ mails ⟦EMAIL-1⟧ today.'],
    ['User', 'say: And ⟦NAME-1⟧ again, from ⟦EMAIL-2⟧. <img src=x onerror="window.__ran=2">']]);
  assert.deepEqual(notInstructions(r.parts), messagesOf(last));
  assert.doesNotMatch(r.text, /Numonix|voorbeeld/);
  // as text, never as markup
  assert.equal(await ui.page.locator('#pnBody img').count(), 0);
  assert.equal(await ui.sl(() => window.__ran), undefined);
  assert.equal(await ui.page.locator('#pnBody [style]').count(), 0, 'the panel sets no style attribute (the page policy)');
  // a change in the panel draws it again, and the fold stays as it was
  await button('⟦EMAIL-1⟧').click();
  assert.equal((await received()).open, true);
  await close();
  // opened again, it is closed at first
  await openHidden();
  assert.equal((await received()).open, false);
  await close();
  // another chat shows its own request, and one that sent nothing under the mask says so
  await ui.page.click('#newChat');
  await turn('say: Hello there.');
  await openHidden();
  assert.deepEqual(notInstructions((await openReceived()).parts), [['User', 'say: Hello there.']]);
  await close();
  await ui.page.click('#newChat');
  await ui.sl(() => { window.__sl.S.mask.on = false; });
  await turn('say: Plain jan.peeters@voorbeeld.be.');
  await openHidden();
  const none = await openReceived();
  assert.deepEqual([none.notes, none.parts], [['Nothing was sent under the mask since this page was loaded.'], []]);
  await close();
});

test('it is not kept: after a reload it is empty', async () => {
  await fresh();
  await turn('say: Write to jan.peeters@voorbeeld.be today.');
  // a request without the mask leaves the last one under the mask as it was, and keeps nothing of its own
  await ui.sl(() => { window.__sl.S.mask.on = false; });
  await turn('say: Plain an.claes@voorbeeld.be.');
  await ui.sl(() => { window.__sl.S.mask.on = true; });
  await openHidden();
  assert.deepEqual(notInstructions((await openReceived()).parts), [['User', 'say: Write to ⟦EMAIL-1⟧ today.']]);
  await close();
  // nothing of it is saved: not with the chat, not in this browser, not on the server
  const id = (await chat()).id, as = 'Write to ⟦EMAIL-1⟧ today';
  assert.ok(!JSON.stringify(await chat()).includes(as));
  assert.ok(!(await ui.sl(() => Object.keys(localStorage).map(k => localStorage.getItem(k)).join('\n'))).includes(as));
  assert.ok(!JSON.stringify(await stored(c => c.messages.length === 4)).includes(as));
  await ui.reload();
  await ui.sl(background);
  await ui.sl(x => window.__sl.openChat(x), id);
  await openHidden();
  const r = await openReceived();
  assert.deepEqual([r.notes, r.parts], [['Nothing was sent under the mask since this page was loaded.'], []]);
  // the rows of the panel are still there: they are the chat's own
  assert.deepEqual((await rows()).map(x => x[1]), ['⟦EMAIL-1⟧']);
  await close();
});

test('a picture attached under the mask shows as the line that replaced it, never as its data', async () => {
  await fresh();
  await attach('photo.png', 'image/png', PNG);
  const last = await turn('say: What is on the photo of jan.peeters@voorbeeld.be?');
  await openHidden();
  const r = await openReceived();
  assert.deepEqual(notInstructions(r.parts), [['User', '[The image "photo.png" was not sent: the privacy mask is on and images can\'t be masked.]\n\nsay: What is on the photo of ⟦EMAIL-1⟧?']]);
  assert.deepEqual(notInstructions(r.parts), messagesOf(last));
  assert.doesNotMatch(r.text, /iVBOR|base64|data:image/);
  assert.equal(await ui.page.locator('#pnBody img').count(), 0);
  await close();
});

test("an agent's request shows the instructions it was sent with", async () => {
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  // The agents of a round are asked at the same time: their requests are held, so that the last request is an agent's.
  const gate = await hold(b => /You are "[^"]+", one of \d+ AI agents/.test(bodySys(b)));
  try {
    await ui.say('Should I mail jan.peeters@voorbeeld.be?');
    await until(() => gate.count() === 3, 'the three agents');
    await openHidden();
    const r = await openReceived();
    assert.equal(r.parts[0][0], 'Instructions');
    // the instructions of the request shown, word for word: those of one of the three agents, with the placeholders
    const sys = r.parts[0][1], to = gate.bodies.find(b => bodySys(b) === sys);
    assert.ok(to, `the instructions shown are those of none of the agents: ${sys.slice(0, 200)}`);
    assert.match(sys, /You are "(Analyst|Critic|Pragmatist)", one of 3 AI agents/);
    assert.match(sys, /Privacy: some values in this conversation are replaced by placeholders/);
    assert.deepEqual(r.parts.slice(1), to.messages.map(m => [{ user: 'User', assistant: 'Assistant' }[m.role], m.content.map(b => b.text).join('\n\n')]));
    assert.deepEqual(r.parts.slice(1), [['User', 'Should I mail ⟦EMAIL-1⟧?']]);
    assert.ok(!r.notes.includes('The instructions sent along are not shown here yet.'));
    assert.doesNotMatch(r.text, /voorbeeld/);
    await close();
  } finally {
    if (await ui.sl(() => document.getElementById('panel').open)) await close();
    if (await ui.sl(() => document.querySelector('#send').getAttribute('aria-label') === 'Stop reply')) await ui.page.click('#send');
    await ui.reply();
    await gate.drop();
  }
});

// A request whose caller gave no instructions (noteSent) says so; a large one shows its last 20 messages; and while the
// panel is open, a request that goes shows at once, with the fold as it was.
test('a large request shows its last 20 messages, and one sent without its instructions says so', async () => {
  await fresh();
  await turn('say: Hello there.');
  await openHidden();
  assert.equal((await openReceived()).parts.length >= 1, true);
  await ui.sl(async () => {
    const { maskMessages } = await import('/app/features/mask.js');
    const msgs = Array.from({ length: 25 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: `Message ${i + 1} to jan.peeters@voorbeeld.be` }] }));
    maskMessages(window.__sl.current(), 'anthropic', msgs);
  });
  const r = await received();
  assert.equal(r.open, true);
  assert.match(r.notes[0], /^Sent to Anthropic at /);
  assert.deepEqual(r.notes.slice(1), ['The instructions sent along are not shown here yet.', '5 earlier messages are not shown.']);
  assert.equal(r.parts.length, 20);
  assert.deepEqual([r.parts[0], r.parts[19]], [['Assistant', 'Message 6 to ⟦EMAIL-1⟧'], ['User', 'Message 25 to ⟦EMAIL-1⟧']]);
  assert.doesNotMatch(r.text, /voorbeeld/);
  // one whose caller noted that no instructions went along says that
  await ui.sl(async () => {
    const { maskMessages, noteSent } = await import('/app/features/mask.js'), c = window.__sl.current();
    noteSent(c, ''); maskMessages(c, 'anthropic', [{ role: 'user', content: 'Just this.' }]);
  });
  const bare = await received();
  assert.deepEqual([bare.notes.slice(1), bare.parts], [['No instructions were sent along.'], [['User', 'Just this.']]]);
  await close();
});

// The reply's own request gets its instructions through chat/send.js, which is another package's file for now: its line
// is in the Lines for the merge.
test('the instructions of a reply are shown once the send.js line is merged', { todo: 'needs the send.js line of linesForMerge' }, async () => {
  await fresh({ set: { mask: { words: ['Numonix'] }, system: 'Always sign as Numonix.' } });
  const last = await turn('say: Hello jan.peeters@voorbeeld.be.');
  await openHidden();
  const r = await openReceived();
  assert.deepEqual(r.parts[0], ['Instructions', sysOf(last)]);
  assert.match(r.parts[0][1], /Always sign as ⟦NAME-1⟧\./);
  assert.match(r.parts[0][1], /Privacy: some values in this conversation are replaced by placeholders/);
  assert.deepEqual(r.parts.slice(1), messagesOf(last));
  assert.ok(!r.notes.includes('The instructions sent along are not shown here yet.'));
  assert.doesNotMatch(r.text, /Numonix|voorbeeld/);
  await close();
});

// A pull that brings another device's newer copy of the chat puts a new object in the list here: what this page sent
// goes over to it, so the panel does not say that nothing was sent.
test('what the chat last sent stays shown when a pull brings its newer copy from another device', async () => {
  await fresh();
  await turn('say: Write to jan.peeters@voorbeeld.be today.');
  const id = (await chat()).id;
  await stored(c => c.messages.length === 2);
  await ui.sl(() => { window.__before = window.__sl.current(); });
  const other = await open(app);
  try {
    await other.sl(background);
    await until(async () => { await other.sl(() => window.__sl.sync.pull()); return other.sl(x => window.__sl.openChat(x) !== false && !!window.__sl.current() && window.__sl.current().id === x, id); }, 'the chat on the other device');
    await other.sl(async () => { const c = window.__sl.current(); c.title = 'Renamed elsewhere'; (await import('/app/core/save.js')).saveChats(); await window.__sl.sync.push(); });
    await stored(c => c.title === 'Renamed elsewhere');
  } finally { await other.close(); }
  await until(async () => { await ui.sl(() => window.__sl.sync.pull()); return ui.sl(() => window.__sl.current().title === 'Renamed elsewhere' && window.__sl.current() !== window.__before); }, 'the newer copy here');
  await openHidden();
  assert.deepEqual(notInstructions((await openReceived()).parts), [['User', 'say: Write to ⟦EMAIL-1⟧ today.']]);
  await close();
});
