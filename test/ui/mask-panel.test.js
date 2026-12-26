'use strict';
// The panel of what the privacy mask hides in a chat (features/mask.js openMaskPanel): each placeholder with its real
// value, Do not hide this and Hide again for one value, Also hide… for more words, from the next message on, and What
// the model received, the last request the chat sent under the mask.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const probe = require('./sync-probe');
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
// The instructions of a request; a request to Claude for a reply sends them as text blocks (with a cache marker).
const blocksText = s => Array.isArray(s) ? s.map(b => b.text || '').join('\n') : s;
const sysOf = r => r.format === 'anthropic' ? blocksText(r.body.system || '') : ((r.body.messages || []).find(m => m.role === 'system') || {}).content || r.body.instructions || '';
const bodySys = b => b.system ? blocksText(b.system) : ((b.messages || []).find(m => m.role === 'system') || {}).content || b.instructions || '';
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
// The head of the mask step of the last reply: what it says the mask did.
const stepHead = () => ui.sl(() => { const m = [...document.querySelectorAll('.msg-assistant')].pop(), h = m && m.querySelector('.steps-head .step-label'); return h ? h.textContent : ''; });
// Settings › Security: a button of its lock row.
async function security(label) { await ui.sl(() => window.__sl.openSettingsTab('security')); await ui.page.locator('#lockRow button', { hasText: label }).click(); }
const closeSettings = () => ui.sl(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
const PASS = 'correct horse battery staple';
// The words of the chat that are hidden from the next message on and have no row yet (Also hide…), as the panel lists
// them: the word and its button's name for a screen reader.
const waiting = () => ui.page.$$eval('#pnBody .mask-wait', rs => rs.map(r => [r.querySelector('.mask-value').textContent, r.querySelector('button').getAttribute('aria-label')]));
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
const server = () => probe.serverCopy(app);      // read as a device of Release 1 reads it (test/ui/sync-probe.js)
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
  // the step counts what was masked: the value sent as it is is not one of them
  assert.equal(await stepHead(), 'Masked 1 private value (no local model looks for names)');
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
  // the only value goes as it is, so the step does not say that one was masked
  assert.equal(await stepHead(), 'Names not checked (no local model looks for names)');
  await openHidden();
  assert.deepEqual(await rows(), [['jan.peeters@voorbeeld.be', '⟦EMAIL-1⟧', 'Sent as it is', 'Hide again']]);
  await button('⟦EMAIL-1⟧').click();
  assert.deepEqual(await rows(), [['jan.peeters@voorbeeld.be', '⟦EMAIL-1⟧', '', 'Do not hide this']]);
  assert.equal((await chat()).maskKeep, undefined, 'a chat that keeps nothing looks as it did before');
  await close();
  const last = await turn('say: Once more jan.peeters@voorbeeld.be.');
  assert.equal(last.said, 'say: Once more ⟦EMAIL-1⟧.');
  assert.equal(await stepHead(), 'Masked 1 private value (no local model looks for names)');
  assert.doesNotMatch(raw(last), /jan\.peeters/, 'the earlier messages are hidden again too');
  assert.deepEqual(Object.keys((await chat()).maskMap), ['⟦EMAIL-1⟧'], 'no new placeholder');
  assert.deepEqual(await answers(), ['Write to jan.peeters@voorbeeld.be today.', 'Again jan.peeters@voorbeeld.be.', 'Once more jan.peeters@voorbeeld.be.']);
});

// The row says 'Sent as it is': the model gets the value whole, also when a word the chat hides stands inside it, and
// no part of it becomes a new hidden value (features/mask-rules.js maskWith).
test('a value sent as it is goes whole, also with a word the chat hides inside it', async () => {
  await fresh({ set: { mask: { words: ['Peeters'] } } });
  assert.equal((await turn('say: Mail jan.peeters@voorbeeld.be today.')).said, 'say: Mail ⟦EMAIL-1⟧ today.');
  await openHidden();
  await button('⟦EMAIL-1⟧').click();
  await close();
  assert.equal((await turn('say: Again jan.peeters@voorbeeld.be, not Peeters.')).said, 'say: Again jan.peeters@voorbeeld.be, not ⟦NAME-1⟧.');
  await openHidden();
  assert.deepEqual(await rows(), [['Peeters', '⟦NAME-1⟧', '', 'Do not hide this'], ['jan.peeters@voorbeeld.be', '⟦EMAIL-1⟧', 'Sent as it is', 'Hide again']]);
  await close();
});

// A value sent as it is shields only what stands inside it: a longer value that holds it and is not kept itself (a full
// name the chat hides that starts with a kept first name, another address, a double name with a kept surname) is
// hidden whole, as it was before the shorter value was kept (features/mask-rules.js maskWith, unshield).
async function keptInLonger(set, first, ph, next) {
  await fresh(set ? { set: { mask: { words: set } } } : {});
  await turn(first);
  await openHidden();
  await button(ph).click();
  await close();
  return (await turn(next)).said;
}
test('a kept first name does not send a longer name the chat hides that starts with it', async () => {
  assert.equal(await keptInLonger(['Jan', 'Jan Willemsen'], 'say: Hi Jan.', '⟦NAME-1⟧', 'say: Ask Jan Willemsen and Jan.'), 'say: Ask ⟦NAME-2⟧ and Jan.');
  assert.deepEqual((await chat()).maskMap, { '⟦NAME-1⟧': 'Jan', '⟦NAME-2⟧': 'Jan Willemsen' });
  assert.deepEqual(await answers(), ['Hi Jan.', 'Ask Jan Willemsen and Jan.']);
});
test('a kept address does not send another address that holds it', async () => {
  assert.equal(await keptInLonger(null, 'say: Mail info@numonix.be today.', '⟦EMAIL-1⟧', 'say: Also sales-info@numonix.be and info@numonix.be.'),
    'say: Also ⟦EMAIL-2⟧ and info@numonix.be.');
  assert.deepEqual((await chat()).maskMap, { '⟦EMAIL-1⟧': 'info@numonix.be', '⟦EMAIL-2⟧': 'sales-info@numonix.be' });
});
test('a kept surname does not send a double name the chat hides that ends with it', async () => {
  assert.equal(await keptInLonger(['Peeters', 'Claes-Peeters'], 'say: Hi Peeters.', '⟦NAME-1⟧', 'say: Ask Claes-Peeters and Peeters.'), 'say: Ask ⟦NAME-2⟧ and Peeters.');
  await openHidden();
  assert.deepEqual(await rows(), [['Peeters', '⟦NAME-1⟧', 'Sent as it is', 'Hide again'], ['Claes-Peeters', '⟦NAME-2⟧', '', 'Do not hide this']]);
  await close();
});
// A number sent as it is with another number one space after it: the pattern of numbers reads the two as one, which is
// no longer value that holds the kept one. The kept number goes as it is, the other is hidden whole, with its own row.
// Before, both were hidden as one new value as far as the pattern reaches, and the last group of the other went out.
test('a kept phone number with another phone number right after it goes as it is, and the other is hidden whole', async () => {
  const next = await keptInLonger(null, 'say: Call +32 475 12 34 56 today.', '⟦PHONE-1⟧', 'say: Call +32 475 12 34 56 0475 12 34 567 today.');
  assert.equal(next, 'say: Call +32 475 12 34 56 ⟦PHONE-2⟧ today.');
  assert.deepEqual((await chat()).maskMap, { '⟦PHONE-1⟧': '+32 475 12 34 56', '⟦PHONE-2⟧': '0475 12 34 567' });
  assert.doesNotMatch(raw(sent('chat').pop()), /12 34 567|\b567\b/, 'part of the other number went out');
  await openHidden();
  assert.deepEqual(await rows(), [['+32 475 12 34 56', '⟦PHONE-1⟧', 'Sent as it is', 'Hide again'], ['0475 12 34 567', '⟦PHONE-2⟧', '', 'Do not hide this']]);
  await close();
});
test('a kept account number with another account number right after it goes as it is, and the other is hidden whole', async () => {
  const next = await keptInLonger(null, 'say: Pay BE68 5390 0754 7034 today.', '⟦IBAN-1⟧', 'say: Pay BE68 5390 0754 7034 BE71 0961 2345 6769 today.');
  assert.equal(next, 'say: Pay BE68 5390 0754 7034 ⟦IBAN-2⟧ today.');
  assert.deepEqual((await chat()).maskMap, { '⟦IBAN-1⟧': 'BE68 5390 0754 7034', '⟦IBAN-2⟧': 'BE71 0961 2345 6769' });
  await openHidden();
  assert.deepEqual(await rows(), [['BE68 5390 0754 7034', '⟦IBAN-1⟧', 'Sent as it is', 'Hide again'], ['BE71 0961 2345 6769', '⟦IBAN-2⟧', '', 'Do not hide this']]);
  await close();
});
// A longer number that holds the kept one, with another number after it: the pattern of numbers stops after seven
// groups, before the run ends. Before, the kept number was let go for that cut-off hit, and the last group of the other
// number went to the cloud model ('say: Call ⟦PHONE-2⟧ 678 today.'). Now the text is masked as around the kept number's
// placeholder: nothing goes out that goes out without keep.
test('a kept phone number in a longer run of numbers lets no part of the run through', async () => {
  const next = await keptInLonger(null, 'say: Call 0475 12 34 56 today.', '⟦PHONE-1⟧', 'say: Call 0475 12 34 567 02 123 45 678 today.');
  assert.equal(next, 'say: Call 0475 12 34 56⟦NUMBER-1⟧ today.');
  assert.deepEqual((await chat()).maskMap, { '⟦PHONE-1⟧': '0475 12 34 56', '⟦NUMBER-1⟧': '7 02 123 45 678' });
  assert.doesNotMatch(raw(sent('chat').pop()), /678|02 123/, 'part of the run went out');
  await openHidden();
  assert.deepEqual(await rows(), [['0475 12 34 56', '⟦PHONE-1⟧', 'Sent as it is', 'Hide again'], ['7 02 123 45 678', '⟦NUMBER-1⟧', '', 'Do not hide this']]);
  await close();
});
// A kept address with another address glued to it by a dash: the pattern of addresses reads the kept one and the front
// of the other as one address that ends at the other's @. Before, the kept address was hidden in that hit and the
// domain of the other went to the cloud model ('say: Mail ⟦EMAIL-2⟧@numonix.be now.').
test('a kept address with another address glued to it goes as it is, and the other is hidden whole', async () => {
  const next = await keptInLonger(null, 'say: Mail jan@x.be today.', '⟦EMAIL-1⟧', 'say: Mail jan@x.be-info@numonix.be now.');
  assert.equal(next, 'say: Mail jan@x.be⟦EMAIL-2⟧ now.');
  assert.deepEqual((await chat()).maskMap, { '⟦EMAIL-1⟧': 'jan@x.be', '⟦EMAIL-2⟧': '-info@numonix.be' });
  assert.doesNotMatch(raw(sent('chat').pop()), /numonix/, 'the domain of the other address went out');
  await openHidden();
  assert.deepEqual(await rows(), [['jan@x.be', '⟦EMAIL-1⟧', 'Sent as it is', 'Hide again'], ['-info@numonix.be', '⟦EMAIL-2⟧', '', 'Do not hide this']]);
  await close();
});
// A kept address with a phone number glued to it by a dot: the pattern of addresses reads the last group of the number
// and the kept address as one address ('67.info@numonix.be'), or the kept address and the first group of the number.
// Before, the kept address was let go in that hit and the rest of the number went to the cloud model ('say: Tel 02 123
// 45 ⟦EMAIL-2⟧ now.'). Now the number is hidden whole, with its own row, and the kept address goes as it is.
test('a kept address with a phone number glued to it goes as it is, and the phone number is hidden whole', async () => {
  const next = await keptInLonger(null, 'say: Mail info@numonix.be today.', '⟦EMAIL-1⟧', 'say: Tel 02 123 45 67.info@numonix.be now.');
  assert.equal(next, 'say: Tel ⟦PHONE-1⟧.info@numonix.be now.');
  assert.doesNotMatch(raw(sent('chat').pop()), /123 45/, 'part of the phone number before the address went out');
  assert.equal((await turn('say: Mail info@numonix.be.0475 98 76 54 now.')).said, 'say: Mail info@numonix.be.⟦PHONE-2⟧ now.');
  assert.doesNotMatch(raw(sent('chat').pop()), /98 76 54|123 45/, 'part of a phone number went out');
  assert.deepEqual((await chat()).maskMap, { '⟦EMAIL-1⟧': 'info@numonix.be', '⟦PHONE-1⟧': '02 123 45 67', '⟦PHONE-2⟧': '0475 98 76 54' });
  await openHidden();
  assert.deepEqual(await rows(), [['info@numonix.be', '⟦EMAIL-1⟧', 'Sent as it is', 'Hide again'], ['02 123 45 67', '⟦PHONE-1⟧', '', 'Do not hide this'],
    ['0475 98 76 54', '⟦PHONE-2⟧', '', 'Do not hide this']]);
  await close();
});
// The kept address twice in a row in capitals the chat does not write it in, glued, then another address: the pattern
// of addresses reads the first and the front of the second as one address. Before, the second was held and the domain
// of the other address went to the cloud model ('say: Mail JAN@X.BE⟦EMAIL-2⟧@numonix.be now.'). Now the text is masked
// there as it is without keep. Written as the chat knows it, the kept address goes as it is both times.
test('a kept address written twice in other capitals with another address glued after it lets no part of that address through', async () => {
  const next = await keptInLonger(null, 'say: Mail jan@x.be today.', '⟦EMAIL-1⟧', 'say: Mail JAN@X.BE-JAN@X.BE-info@numonix.be now.');
  assert.equal(next, 'say: Mail ⟦EMAIL-2⟧@⟦EMAIL-3⟧ now.');
  assert.doesNotMatch(raw(sent('chat').pop()), /numonix/, 'the domain of the other address went out');
  assert.equal((await turn('say: Mail jan@x.be-jan@x.be-info@numonix.be now.')).said, 'say: Mail jan@x.be-jan@x.be⟦EMAIL-4⟧ now.');
  assert.doesNotMatch(raw(sent('chat').pop()), /numonix/, 'the domain of the other address went out');
  assert.deepEqual((await chat()).maskMap, { '⟦EMAIL-1⟧': 'jan@x.be', '⟦EMAIL-2⟧': 'JAN@X.BE-JAN', '⟦EMAIL-3⟧': 'X.BE-info@numonix.be', '⟦EMAIL-4⟧': '-info@numonix.be' });
  await openHidden();
  assert.deepEqual(await rows(), [['jan@x.be', '⟦EMAIL-1⟧', 'Sent as it is', 'Hide again'], ['JAN@X.BE-JAN', '⟦EMAIL-2⟧', '', 'Do not hide this'],
    ['X.BE-info@numonix.be', '⟦EMAIL-3⟧', '', 'Do not hide this'], ['-info@numonix.be', '⟦EMAIL-4⟧', '', 'Do not hide this']]);
  await close();
});
// A kept phone number in a longer number right after a date, and in a longer number with two digits and a letter after
// it: the longer number held the kept one inside a group, but counted as cut off from a run before or after it, so it
// went to the cloud model as it is ('say: On 03.12.2026 0475 12 34 567 now.'). Now it is hidden whole, with its own row.
test('a longer number that holds a kept one is hidden whole after a date and before two digits and a letter', async () => {
  const next = await keptInLonger(null, 'say: Call 0475 12 34 56 today.', '⟦PHONE-1⟧', 'say: On 03.12.2026 0475 12 34 567 now.');
  assert.equal(next, 'say: On 03.12.2026 ⟦PHONE-2⟧ now.');
  assert.doesNotMatch(raw(sent('chat').pop()), /0475 12 34 567/, 'the longer number went out as it is');
  assert.equal((await turn('say: Ref 0475 12 34 569 12x now.')).said, 'say: Ref ⟦PHONE-3⟧ 12x now.');
  assert.doesNotMatch(raw(sent('chat').pop()), /0475 12 34 56[79]/, 'a longer number went out as it is');
  assert.deepEqual((await chat()).maskMap, { '⟦PHONE-1⟧': '0475 12 34 56', '⟦PHONE-2⟧': '0475 12 34 567', '⟦PHONE-3⟧': '0475 12 34 569' });
  await openHidden();
  assert.deepEqual(await rows(), [['0475 12 34 56', '⟦PHONE-1⟧', 'Sent as it is', 'Hide again'], ['0475 12 34 567', '⟦PHONE-2⟧', '', 'Do not hide this'],
    ['0475 12 34 569', '⟦PHONE-3⟧', '', 'Do not hide this']]);
  await close();
});
// A kept account number written in small letters: the values the chat knows were found in their case only, and the
// pattern of account numbers takes capitals only, so it was hidden in part ('say: Pay be68 ⟦NUMBER-1⟧ ⟦IBAN-2⟧ today.').
test('a kept account number written in small letters goes as it is', async () => {
  const next = await keptInLonger(null, 'say: Pay BE68 5390 0754 7034 today.', '⟦IBAN-1⟧', 'say: Pay be68 5390 0754 7034 BE71 0961 2345 6769 today.');
  assert.equal(next, 'say: Pay be68 5390 0754 7034 ⟦IBAN-2⟧ today.');
  assert.deepEqual((await chat()).maskMap, { '⟦IBAN-1⟧': 'BE68 5390 0754 7034', '⟦IBAN-2⟧': 'BE71 0961 2345 6769' });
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
  // the panel shows the word at once, before a text that holds it is sent: it has no placeholder yet
  assert.deepEqual(await rows(), []);
  assert.deepEqual(await waiting(), [['Falcon', 'Do not hide this: Falcon']]);
  assert.match(await ui.page.locator('#pnBody').innerText(), /Hidden from the next message on, once a text holds them:/);
  await close();
  const next = await turn('say: Falcon needs a budget.');
  assert.equal(next.said, 'say: ⟦NAME-1⟧ needs a budget.');
  assert.doesNotMatch(raw(next), /Falcon/, 'the earlier message hides it too');
  await openHidden();
  assert.deepEqual(await rows(), [['Falcon', '⟦NAME-1⟧', '', 'Do not hide this']]);
  assert.deepEqual(await waiting(), [], 'once it has a row it is no longer waiting');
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

// Hide closes the editor at once, but the browser sends the editor's close event, and the focus goes back to Also
// hide…, only with the next frame: until then the focus is still on Hide or the field, in the closed editor, as the
// Also hide… that opened it was drawn anew with the panel. An Esc in that moment (someone quick, a slow device) is for
// the panel, as it is a moment later: the panel closes, and nothing asks about the editor that closed. Here the click
// on Hide, or Ctrl+Enter, and the Esc go to the browser at once; the moment is short, so a try whose Esc came after the
// close event is made again, with another word.
test('Esc right after Hide closes the panel and asks nothing', async () => {
  await fresh();
  await turn('say: Project Falcon starts Monday.');
  // Esc in the editor still closes the editor alone, and the focus goes back to Also hide…
  await openHidden();
  await ui.page.click('#maskAlso');
  await ui.page.waitForSelector('#editor[open]');
  await ui.page.fill('#ed-words', 'Falcon');
  await ui.page.keyboard.press('Escape'); await ui.page.waitForSelector('#confirm[open]'); await ui.page.click('#cfYes');
  await ui.page.waitForFunction(() => !document.getElementById('editor').open);
  await focusOn('maskAlso');
  assert.ok(await ui.sl(() => document.getElementById('panel').open), 'the panel stays open');
  assert.equal((await chat()).maskWords, undefined, 'nothing is hidden');
  await close();
  const cdp = await ui.page.context().newCDPSession(ui.page);
  const key = (type, k, code, vk, modifiers = 0) => cdp.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers });
  const words = [];
  try {
    for (const [how, name] of [['a click on Hide', 'Falcon'], ['Ctrl+Enter', 'Monday']]) {
      let early = false;
      for (let i = 0; i < 5 && !early; i++) {
        const word = name + (i ? i + 1 : '');
        await openHidden();
        await ui.page.click('#maskAlso');
        await ui.page.waitForSelector('#editor[open]');
        await ui.page.fill('#ed-words', word);
        // whether the Esc came before the close event of the editor, the moment this is about
        await ui.sl(() => {
          const log = window.__esc = { closed: false, early: null, trail: [] };
          addEventListener('focusin', e => { if (window.__esc === log) log.trail.push(e.target.id || e.target.tagName); }, true);
          document.getElementById('editor').addEventListener('close', () => { log.closed = true; }, { once: true });
          addEventListener('keydown', function first(e) { if (e.key !== 'Escape') return; log.early = !log.closed; removeEventListener('keydown', first, true); }, true);
        });
        let hide;
        if (how === 'Ctrl+Enter') hide = [key('rawKeyDown', 'Control', 'ControlLeft', 17, 2), key('rawKeyDown', 'Enter', 'Enter', 13, 2), key('keyUp', 'Enter', 'Enter', 13, 2), key('keyUp', 'Control', 'ControlLeft', 17)];
        else {
          const b = await ui.page.locator('#edSave').boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
          hide = ['mousePressed', 'mouseReleased'].map(type => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }));
        }
        await Promise.all([...hide, key('rawKeyDown', 'Escape', 'Escape', 27), key('keyUp', 'Escape', 'Escape', 27)]);
        await ui.page.waitForFunction(() => !document.getElementById('panel').open || document.getElementById('confirm').open, null, { timeout: 10000 });
        early = await ui.sl(() => window.__esc.early);
        assert.equal(await ui.sl(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent), false, `${how}, then Esc (before the close event: ${early}): no question`);
        await gone();
        words.push(word);
        assert.deepEqual((await chat()).maskWords, words, `${how}: the word is hidden`);
        await focusOn('attach');
        // on the way the focus goes from the closed editor to the + button, never to the message box in between,
        // where a screen reader would read it out for nothing
        if (early) assert.ok(!(await ui.sl(() => window.__esc.trail)).includes('input'), `${how}: the focus never went to the message box on the way (${(await ui.sl(() => window.__esc.trail)).join(' > ')})`);
      }
      assert.ok(early, `${how}: an Esc came before the close event of the editor`);
    }
  } finally {
    await cdp.detach().catch(() => {});
    await ui.sl(() => { if (document.getElementById('confirm').open) document.getElementById('cfNo').click(); });     // a question left open
  }
});

test('a word added with Also hide… by mistake can be taken back before anything is hidden with it', async () => {
  await fresh({ set: { mask: { words: ['Numonix'] } } });
  await turn('say: Write to jan.peeters@voorbeeld.be today.');
  await openHidden();
  await ui.page.click('#maskAlso');
  await ui.page.waitForSelector('#editor[open]');
  await ui.page.fill('#ed-words', 'Peeters\nSofie\nnumonix\nJAN.PEETERS@voorbeeld.be');
  await ui.page.click('#edSave');
  await ui.page.waitForFunction(() => !document.getElementById('editor').open);
  // A word that a row holds already (the address, in whatever case) or that every chat hides (Settings › Words to
  // always hide) is not listed as waiting: only what this panel can take back.
  assert.deepEqual(await waiting(), [['Peeters', 'Do not hide this: Peeters'], ['Sofie', 'Do not hide this: Sofie']]);
  assert.deepEqual(await ui.page.$$eval('#pnBody .mask-waiting', l => l.map(x => [x.getAttribute('role'), x.querySelectorAll('[role="listitem"]').length])), [['list', 2]]);
  // taken back: the chat no longer hides it, the focus goes to the next waiting word, then to Also hide…
  await ui.page.locator('#pnBody .mask-wait[data-word="Peeters"] button').click();
  assert.deepEqual(await waiting(), [['Sofie', 'Do not hide this: Sofie']]);
  assert.equal(await ui.sl(() => document.activeElement.getAttribute('aria-label')), 'Do not hide this: Sofie');
  assert.deepEqual((await chat()).maskWords, ['Sofie', 'numonix', 'JAN.PEETERS@voorbeeld.be']);
  await ui.page.keyboard.press('Enter');
  await focusOn('maskAlso');
  assert.deepEqual(await waiting(), []);
  assert.doesNotMatch(await ui.page.locator('#pnBody').innerText(), /Hidden from the next message on/);
  assert.deepEqual((await chat()).maskWords, ['numonix', 'JAN.PEETERS@voorbeeld.be']);
  // saved with the chat at once
  assert.deepEqual((await stored(c => Array.isArray(c.maskWords) && c.maskWords.length === 2)).maskWords, ['numonix', 'JAN.PEETERS@voorbeeld.be']);
  await close();
  const next = await turn('say: Peeters and Sofie, from Numonix.');
  assert.equal(next.said, 'say: Peeters and Sofie, from ⟦NAME-1⟧.');
});

// The menu of a chat in the list opens the panel of that chat, also when another chat is open (main.js gets that line
// through the Lines for the merge): the panel then says which chat it shows.
test('the panel of a chat that is not the open one says which chat it is', async () => {
  await fresh();
  await turn('say: Write to jan.peeters@voorbeeld.be today.');
  const other = await ui.sl(() => { const c = window.__sl.current(); c.title = 'Lease of the house'; return c.id; });
  await ui.page.click('#newChat');
  await turn('say: Mail an.claes@voorbeeld.be.');
  await ui.sl(async id => (await import('/app/features/mask.js')).openMaskPanel(window.__sl.app.chats.find(c => c.id === id)), other);
  await shown();
  assert.equal(await title(), 'Hidden in this chat');
  assert.equal(await ui.page.locator('#pnBody .pn-note').first().innerText(), 'In the chat “Lease of the house”.');
  assert.deepEqual(await rows(), [['jan.peeters@voorbeeld.be', '⟦EMAIL-1⟧', '', 'Do not hide this']]);
  // a change there redraws that chat's panel, still with its name
  await button('⟦EMAIL-1⟧').click();
  assert.equal(await ui.page.locator('#pnBody .pn-note').first().innerText(), 'In the chat “Lease of the house”.');
  await close();
  // the open chat's panel names no chat
  await openHidden();
  assert.equal(await ui.page.locator('#pnBody .pn-note').first().innerText(), 'The real values stay on this device. Cloud models see the placeholders. Changes apply from the next message on.');
  assert.deepEqual(await rows(), [['an.claes@voorbeeld.be', '⟦EMAIL-1⟧', '', 'Do not hide this']]);
  await close();
});

// For a screen reader the rows are a list, and each button says which value it is for.
test('the rows are a list, and each button names its value', async () => {
  await fresh();
  await turn('say: Write to jan.peeters@voorbeeld.be and an.claes@voorbeeld.be today.');
  await openHidden();
  await button('⟦EMAIL-2⟧').click();
  const list = await ui.page.$eval('#pnBody .mask-rows', l => ({ role: l.getAttribute('role'), items: [...l.children].map(r => r.getAttribute('role')) }));
  assert.deepEqual(list, { role: 'list', items: ['listitem', 'listitem'] });
  assert.deepEqual(await ui.page.locator('#pnBody').getByRole('listitem').locator('button').evaluateAll(bs => bs.map(b => [b.textContent, b.getAttribute('aria-label')])), [
    ['Do not hide this', 'Do not hide this: jan.peeters@voorbeeld.be'], ['Hide again', 'Hide again: an.claes@voorbeeld.be']]);
  assert.equal(await ui.page.getByRole('button', { name: 'Hide again: an.claes@voorbeeld.be', exact: true }).count(), 1);
  await close();
});

// Locked, nothing private stays in the page (ui/lock.js showUnlock): the panel is the one place that lists every real
// value of a chat, and what it last sent, so it is emptied as well, also when it was closed before.
test('after Lock now nothing the panel showed stays in the page', async () => {
  await fresh({ set: { mask: { words: ['Numonix'] } } });
  await turn('say: Numonix mails jan.peeters@voorbeeld.be today.');
  const id = (await chat()).id;
  await openHidden();
  await openReceived();
  await close();
  await security('Encrypt with a passphrase'); await ui.page.waitForSelector('#editor[open]');
  await ui.page.fill('#ed-p1', PASS); await ui.page.fill('#ed-p2', PASS); await ui.page.click('#edSave');
  await ui.page.waitForFunction(() => /Encryption is on/.test(document.getElementById('toast').textContent), null, { timeout: 15000 });
  await closeSettings();
  try {
    await security('Lock now'); await ui.page.waitForSelector('#unlock[open]');
    const left = await ui.sl(() => ({ open: document.getElementById('panel').open, body: document.getElementById('pnBody').textContent }));
    assert.deepEqual(left, { open: false, body: '' });
  } finally {
    if (await ui.sl(() => document.getElementById('unlock').open)) {
      await ui.page.fill('#ulPass', PASS); await ui.page.click('#ulGo');
      await ui.page.waitForFunction(() => !document.getElementById('unlock').open && !!window.__sl.app.vaultKey, null, { timeout: 15000 });
    }
    await closeSettings();
    await security('Turn encryption off'); await ui.page.waitForSelector('#confirm[open]'); await ui.page.click('#cfYes');
    await ui.page.waitForFunction(() => !window.__sl.S.lock);
    await closeSettings();
  }
  // unlocked, the panel shows the chat's values again
  await ui.sl(x => window.__sl.openChat(x), id);
  await openHidden();
  assert.deepEqual((await rows()).map(r => r[0]), ['Numonix', 'jan.peeters@voorbeeld.be']);
  await close();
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
    // 320 wide, the title takes two lines; the close button keeps its 40px all the same
    await p.setViewportSize({ width: 320, height: 640 });
    const narrow = await p.$$eval('#pnBody button, #pnClose, #maskSent > summary', bs => bs.map(b => { const r = b.getBoundingClientRect(); return [b.getAttribute('aria-label') || b.textContent, Math.round(r.width), Math.round(r.height)]; }));
    assert.deepEqual(narrow.filter(([, w, h]) => w < 40 || h < 40), []);
    assert.ok(await p.$eval('#pnBody', b => b.scrollWidth <= b.clientWidth), 'nothing in the panel is wider than it at 320');
    assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await phone.close(); }
});

// The menu of a chat gets its line through the Lines for the merge (main.js is another package's file for now). Its
// line has the name of the mask menu's line and of the panel, so that both ways in read the same.
test('the panel opens from the menu of a chat', async () => {
  await fresh();
  await turn('say: Write to jan.peeters@voorbeeld.be today.');
  await ui.page.click('#topTitleBtn');
  const line = ui.page.getByRole('menuitem', { name: 'Hidden in this chat', exact: true });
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
test('a branch of a chat sends as it is what its chat sends as it is', async () => {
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
    assert.ok(!r.notes.includes('The instructions that went with it are not shown here.'));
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
  assert.deepEqual(r.notes.slice(1), ['The instructions that went with it are not shown here.', '5 earlier messages are not shown.']);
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
test('the instructions of a reply are shown once the send.js line is merged', async () => {
  await fresh({ set: { mask: { words: ['Numonix'] }, system: 'Always sign as Numonix.' } });
  const last = await turn('say: Hello jan.peeters@voorbeeld.be.');
  await openHidden();
  const r = await openReceived();
  assert.deepEqual(r.parts[0], ['Instructions', sysOf(last)]);
  assert.match(r.parts[0][1], /Always sign as ⟦NAME-1⟧\./);
  assert.match(r.parts[0][1], /Privacy: some values in this conversation are replaced by placeholders/);
  assert.deepEqual(r.parts.slice(1), messagesOf(last));
  assert.ok(!r.notes.includes('The instructions that went with it are not shown here.'));
  assert.doesNotMatch(r.text, /Numonix|voorbeeld/);
  await close();
});

// The note for this message (here the step of a work plan) goes to Claude with the newest question, after the person's
// words (SEND step 4): the panel shows it there, as it went, and the instructions without it.
test('What the model received shows the note for this message in the last message, as it went', async () => {
  await fresh({ set: { planMode: true, mask: { words: ['Numonix'] } } });
  app.model.script(r => !r.stream && /You plan work for a chat assistant/.test(sysOf(r)) ? { text: '{"title":"Mails for ⟦NAME-1⟧","steps":[{"title":"Write to ⟦NAME-1⟧"},{"title":"Check the tone"}]}' } : r.stream ? { text: 'Done.' } : null);
  await ui.say('Write two mails to Numonix.');
  await ui.page.waitForFunction(() => /2 of 2 done$/.test((document.querySelector('#planPanel .plan-sub') || {}).textContent || ''), null, { timeout: 30000 });
  await ui.reply();
  const last = sent('chat').pop();
  await openHidden();
  const r = await openReceived();
  assert.deepEqual(r.parts[0], ['Instructions', sysOf(last)]);
  assert.doesNotMatch(r.parts[0][1], /Do only step/);
  const [role, text] = r.parts[r.parts.length - 1];
  assert.equal(role, 'User');
  assert.ok(text.startsWith('Step 2 of 2: Check the tone\n\nNotes from Sleutel for this message (the user did not write these):\n\n'), text.slice(0, 200));
  assert.match(text, /Plan: Mails for ⟦NAME-1⟧\n1\. Write to ⟦NAME-1⟧ \[done\]\n2\. Check the tone \[now\]/);
  assert.match(text, /Do only step 2 now/);
  assert.deepEqual(r.parts.slice(1), messagesOf(last));
  assert.doesNotMatch(r.text, /Numonix/);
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
