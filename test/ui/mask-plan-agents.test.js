'use strict';
// The features that change how a reply is made: the privacy mask, the discussion between agents, the work plan,
// comparing models, and the token saver, in which a model on your own computer decides who answers.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');
const probe = require('./sync-probe');
const { A } = require('../mock/events');

let app, ui, start;
const CDN = /^https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)\//, cdnDown = [];     // libraries the page could not fetch
before(async () => {
  app = await stack(); ui = await open(app);
  // While its tab is in view the page asks the server for news every 30 seconds and then swaps its settings and
  // chats for the server's copies, also under a menu that happens to be open. Here the tab says it is in the
  // background, so that no test depends on where those 30 seconds fall. Saving to the server goes on as usual.
  const background = () => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); };
  await ui.ctx.addInitScript(background); await ui.sl(background);
  ui.page.on('requestfailed', r => { if (CDN.test(r.url())) cdnDown.push(r.url()); });
  ui.page.on('response', r => { if (CDN.test(r.url()) && !r.ok()) cdnDown.push(r.url()); });
  await ui.use('anthropic', 'claude-sonnet-5');
  // No request for a name of the chat after the first answer, unless a test is about that name.
  start = await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); return JSON.stringify(S); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ---- what left the page ---- */
// The instructions of a request: a request to Claude for a reply sends them as text blocks with a cache marker (SEND step 4).
const sysOf = r => r.format === 'anthropic' ? [].concat(r.body.system || []).map(b => typeof b === 'string' ? b : b.text || '').join('\n') : ((r.body.messages || []).find(m => m.role === 'system') || {}).content || r.body.instructions || '';
// The note for this message: what Sleutel adds after the person's words in the newest question of a request to Claude
// (what the agents said, the step of a work plan, the canvas, passages of the project's files); the other services get it
// in the instructions (sysOf).
const LEAD = 'Notes from Sleutel for this message (the user did not write these):';
const noteIn = b => { const u = [...(b.messages || b.input || [])].reverse().find(m => m.role === 'user'), c = u ? u.content : '';
  const t = typeof c === 'string' ? c : (c || []).map(x => x.text || '').join('\n'), i = t.indexOf(LEAD); return i < 0 ? '' : t.slice(i); };
const noteOf = r => noteIn(r.body);
// What a request tells the model besides the conversation: its instructions and the note for this message.
const toldAll = r => sysOf(r) + '\n' + noteOf(r), bodyTold = b => bodySys(b) + '\n' + noteIn(b);
const bodySys = b => b.system ? [].concat(b.system).map(x => typeof x === 'string' ? x : x.text || '').join('\n') : ((b.messages || []).find(m => m.role === 'system') || {}).content || b.instructions || '';
// What a request was for. Nothing in a request says so; the first words of its system text tell them apart.
const kind = r => { const s = sysOf(r); return /^You name conversations/.test(s) ? 'title' : /^You are the router/.test(s) ? 'router' : /^You shorten a chat/.test(s) ? 'summary' : /^List the personal names/.test(s) ? 'names'
  : /You plan work for a chat assistant/.test(s) ? 'plan' : /You are "[^"]+", one of \d+ AI agents/.test(s) ? 'agent' : r.stream ? 'chat' : 'second'; };
const sent = what => app.model.requests.filter(r => kind(r) === what);
const raw = r => JSON.stringify(r.body);
// Where in these requests (or this one) something shows that should not be in them, with a little of what is around it.
const leaks = (reqs, re) => [].concat(reqs).flatMap(r => { const m = new RegExp('.{0,40}(?:' + re.source + ').{0,40}', re.flags).exec(raw(r)); return m ? [`${r.provider}, ${kind(r)}: ${m[0]}`] : []; });
const textOf = c => typeof c === 'string' ? c : (c || []).map(b => b.text || '').join('\n');
const agentOf = r => (/You are "([^"]+)", one of/.exec(sysOf(r)) || [])[1] || '';
const stepOf = r => +(/Do only step (\d+) now/.exec(toldAll(r)) || [])[1] || 0;      // Claude has the step in the note for this message
const latest = r => r.said.split('Latest message:\n').pop();                         // the router also gets the conversation so far
const asked = () => app.model.requests.map(r => stepOf(r) ? 'step ' + stepOf(r) : kind(r));

/* ---- the screen ---- */
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const item = label => ui.page.locator('.menu button', { hasText: new RegExp('^' + esc(label)) });
// Opens the + menu and goes down it: plus('Privacy mask', 'Words to always hide').
async function plus(...labels) { await ui.page.click('#attach'); for (const l of labels) await item(l).click(); }
// Esc, and again while a menu is open: since IMPROVE1 (note 14) Esc in a menu of the + menu goes back to the + menu first.
const shut = async () => { await ui.page.keyboard.press('Escape'); for (let i = 0; i < 3 && await ui.page.locator('.menu').count(); i++) await ui.page.keyboard.press('Escape'); };
const pills = () => ui.page.locator('#modes .pill-text').allInnerTexts();
const answer = () => ui.page.locator('.msg-assistant').last();
// The steps above the last answer, each as 'label | detail', and the state each one is in ('' for a step without one).
const steps = () => answer().locator('.step-row').evaluateAll(rows => rows.map(r => [...r.querySelectorAll('.step-label, .step-sub')].map(x => x.textContent).join(' | ')));
const states = () => answer().locator('.step-row').evaluateAll(rows => rows.map(r => (r.querySelector('.step-state') || {}).textContent || ''));
const head = () => answer().locator('.steps-head .step-label').innerText();
const toast = () => ui.page.locator('#toast').textContent();
const problem = () => ui.page.locator('#editor [role="alert"]').innerText();
async function attach(name, mimeType, buffer) { await ui.page.setInputFiles('#file', { name, mimeType, buffer }); await ui.page.locator('#chips .chip', { hasText: name }).waitFor(); }
const panel = () => ui.page.locator('#planPanel');
const planLine = () => panel().locator('.plan-sub').innerText();
const planSteps = () => panel().locator('.plan-step').evaluateAll(l => l.map(x => x.className.replace('plan-step ', '') + ': ' + x.textContent));
const planButtons = () => panel().locator('.plan-actions button').allInnerTexts();
const planButton = label => panel().locator('.plan-actions button', { hasText: label });
// Waits until the line under "Work plan" fits. A panel that is not shown still holds the plan of an earlier chat.
const planIs = re => ui.page.waitForFunction(src => { const p = document.querySelector('#planPanel'); return !p.hidden && new RegExp(src).test((p.querySelector('.plan-sub') || {}).textContent || ''); }, re.source, { timeout: 20000 });

/* ---- waiting, holding back, the server ---- */
const until = async (fn, what, ms = 10000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited in vain for ' + what); await new Promise(r => setTimeout(r, 25)); } };
// The pretend models answer at once. To see the page while it waits for one, a request is held back in the browser:
// hold(pick) keeps every request to a model whose body fits pick, until release() lets them go on. After the page
// itself gave up on them (a reply that was stopped, a page that was loaded again) drop() throws them away: the
// browser would still send such a request when it is let go.
const MODEL = url => /\/(messages|chat\/completions|responses)$/.test(url.pathname);
const gates = [];
async function hold(pick) {
  const waiting = []; let open = false;
  const handler = route => { let b = null; try { b = route.request().postDataJSON(); } catch {} if (open || !b || !pick(b)) return route.fallback(); waiting.push(route); };
  await ui.page.route(MODEL, handler);
  const end = how => async () => { open = true; for (const r of waiting.splice(0)) await r[how]().catch(() => {}); await ui.page.unroute(MODEL, handler); };
  const gate = { count: () => waiting.length, release: end('fallback'), drop: end('abort') };
  gates.push(gate); return gate;
}
// The local model gets 3 minutes to read for names (Settings › Modes › Privacy mask), and as long again for the files.
// quick() makes such limits last a moment (6 seconds; 2 for 1 minute), so that a test sees what happens when they run
// out; fresh() puts the real ones back.
const quick = () => ui.sl(() => { const t = AbortSignal.timeout; if (!t.real) AbortSignal.timeout = Object.assign(ms => t.call(AbortSignal, ms >= 45000 ? ms / 30 : ms), { real: t }); });
const unquick = () => ui.sl(() => { if (AbortSignal.timeout.real) AbortSignal.timeout = AbortSignal.timeout.real; });
// What the server holds, asked the way another device would ask (as a device of Release 1: sync-probe.js).
const server = () => probe.serverCopy(app);
// The server's copy of the open chat, once it fits. The page saves a moment after each change; here it is told to do it now.
async function stored(fits) {
  const id = await ui.sl(() => { window.__sl.sync.push(); return window.__sl.current().id; });
  let chat = null;
  await until(async () => { chat = ((await server()).chats || []).map(c => c.data).find(c => c && c.id === id); return chat && fits(chat); }, 'the chat on the server');
  return chat;
}

// Every test starts from the same place: nothing running, the settings of a new account with Claude Sonnet 5 as the
// chat model, an empty new chat, and no requests remembered. local: a model on this computer is connected too.
// set: settings on top of that, the way the menus would have left them.
async function fresh({ local = false, set = {} } = {}) {
  for (const g of gates.splice(0)) await g.drop();
  await unquick();
  app.model.script(null); cdnDown.length = 0;
  await shut();
  await ui.sl(() => { const b = document.querySelector('#send'); if (b.getAttribute('aria-label') === 'Stop reply') b.click(); });
  await ui.page.waitForSelector('#send[aria-label="Send message"]');
  await ui.sl(([was, more]) => {
    const S = window.__sl.S; Object.keys(S).forEach(k => delete S[k]); Object.assign(S, JSON.parse(was));
    for (const [k, v] of Object.entries(more)) S[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...S[k], ...v } : v;
    window.__sl.saveSettings();
  }, [start, set]);
  if (local) await ui.use('local', 'local-test-model');
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.page.click('#newChat');
  app.model.requests.length = 0;
}

/* ---- files to attach ---- */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
// A PDF of one page with these lines of text; without lines it is a page with nothing to read, like a scan.
function pdf(lines) {
  const stream = 'BT /F1 12 Tf 50 750 Td 14 TL ' + lines.map(l => `(${l.replace(/[\\()]/g, '\\$&')}) Tj T*`).join(' ') + ' ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/* ================= the privacy mask ================= */

test('the privacy mask is switched on in the + menu and off again with its pill', async () => {
  await fresh();
  await plus('Privacy mask');
  assert.match(await item('Let your local model spot names').innerText(), /Needs a local model/);
  await item('Privacy mask').click();
  assert.equal(await item('Privacy mask').getAttribute('aria-checked'), 'true');          // a switch
  await shut();
  assert.deepEqual(await pills(), ['Privacy mask']);
  await ui.say('say: Write to jan.peeters@voorbeeld.be today.');
  await ui.reply(/Write to/);
  await ui.page.click('#modes button[aria-label="Turn off Privacy mask"]');
  assert.deepEqual(await pills(), []);
  await ui.say('say: And to an.claes@voorbeeld.be.');
  await ui.reply(/And to/);
  assert.deepEqual(sent('chat').map(r => r.said), ['say: Write to ⟦EMAIL-1⟧ today.', 'say: And to an.claes@voorbeeld.be.']);
});

test('addresses, numbers and company names leave the page as placeholders and come back as themselves', async () => {
  await fresh({ set: { mask: { on: true } } });
  const real = 'Mail jan.peeters@voorbeeld.be or call +32 475 12 34 56, pay to BE68 5390 0754 7034, server 192.168.1.20, the VAT number is BE 0123.456.789 and the company number 0456.789.123, for the people of Acme Holding NV.';
  await ui.say('say: ' + real);
  const text = await ui.reply(/Mail jan/);
  assert.equal(app.model.requests.length, 1);
  const [r] = sent('chat');
  assert.equal(r.said, 'say: Mail ⟦EMAIL-1⟧ or call ⟦PHONE-1⟧, pay to ⟦IBAN-1⟧, server ⟦IP-1⟧, the VAT number is ⟦VAT-1⟧ and the company number ⟦COMPANYNR-1⟧, for the people of ⟦ORG-1⟧.');
  for (const v of ['jan.peeters@voorbeeld.be', '+32 475 12 34 56', 'BE68 5390 0754 7034', '192.168.1.20', 'BE 0123.456.789', '0456.789.123', 'Acme Holding NV']) assert.ok(!raw(r).includes(v), v + ' left the page');
  assert.match(sysOf(r), /Privacy: some values in this conversation are replaced by placeholders/);      // the model is told to copy them as they are
  // on the screen and in the chat as it is kept, the real values are back
  assert.ok(text.includes(real), text);
  assert.doesNotMatch(await ui.page.locator('#thread').innerText(), /⟦/);
  assert.match(text, /^Masked 7 private values/);
  assert.deepEqual(await steps(), ['Masked 7 private values | 7 new, no local model looks for names, so only the built-in patterns and your own words were used']);
  assert.equal(await ui.sl(() => window.__sl.current().messages[1].content[0].text), real);
  const theirs = await stored(c => c.messages.length === 2);
  assert.equal(theirs.messages[1].content[0].text, real);
  assert.equal(theirs.maskMap['⟦IBAN-1⟧'], 'BE68 5390 0754 7034');      // with this, another device goes on with the same placeholders
});

test('a value keeps its placeholder through the conversation, and earlier messages stay masked', async () => {
  await fresh({ set: { mask: { on: true } } });
  await ui.say('say: Ask jan@voorbeeld.be.');
  await ui.reply(/Ask jan/);
  await ui.say('say: Now ask jan@voorbeeld.be and els@voorbeeld.be.');
  await ui.reply(/Now ask/);
  const r = sent('chat')[1];
  assert.deepEqual(r.body.messages.map(m => textOf(m.content)), ['say: Ask ⟦EMAIL-1⟧.', 'Ask ⟦EMAIL-1⟧.', 'say: Now ask ⟦EMAIL-1⟧ and ⟦EMAIL-2⟧.']);
  assert.deepEqual(leaks(r, /voorbeeld/), []);
  assert.deepEqual(await steps(), ['Masked 2 private values | 1 new, no local model looks for names, so only the built-in patterns and your own words were used']);
});

test('words to always hide are typed in once and masked however they are written', async () => {
  await fresh({ set: { mask: { on: true } } });
  await plus('Privacy mask', 'Words to always hide');
  assert.equal(await ui.page.locator('#edTitle').innerText(), 'Words to always hide');
  await ui.page.fill('#ed-words', 'Numonix\nProject Falcon');
  await ui.page.click('#edSave');
  await plus('Privacy mask');
  assert.match(await item('Words to always hide').innerText(), /Numonix, Project Falcon/);
  await shut();
  await ui.say('say: The numonix team shows PROJECT FALCON to Numonix.');
  const text = await ui.reply(/team shows/);
  const [r] = sent('chat');
  assert.equal(r.said, 'say: The ⟦NAME-2⟧ team shows ⟦NAME-1⟧ to ⟦NAME-2⟧.');
  assert.deepEqual(leaks(r, /numonix|falcon/i), []);
  assert.match(text, /team shows Project Falcon to Numonix\./);
  assert.deepEqual(await steps(), ['Masked 2 private values | 2 new, no local model looks for names, so only the built-in patterns and your own words were used']);
});

test('the mask also covers your instructions and what Sleutel remembers about you', async () => {
  await fresh({ set: { mask: { on: true }, system: 'Sign every answer as kim@voorbeeld.be.', memory: { on: true, items: [{ id: 'm1', text: 'The user works for Bakkerij Janssens BV.', at: 1 }] } } });
  await ui.say('say: Hello.');
  await ui.reply(/Hello\./);
  const [r] = sent('chat');
  assert.match(sysOf(r), /Sign every answer as ⟦EMAIL-1⟧\./);
  assert.match(sysOf(r), /The user works for ⟦ORG-1⟧\./);
  assert.deepEqual(leaks(r, /voorbeeld|Janssens/), []);
});

test('an attached text file is sent with its private values replaced', async () => {
  await fresh({ set: { mask: { on: true, words: ['Falcon'] } } });
  await attach('notes.txt', 'text/plain', Buffer.from('Meeting notes of project Falcon.\nContact: els@voorbeeld.be, phone 0475 12 34 56.\n'));
  await ui.say('say: Summarise the notes for els@voorbeeld.be.');
  assert.match(await ui.reply(/Summarise the notes/), /Summarise the notes for els@voorbeeld\.be\./);
  const [r] = sent('chat'), [file, said] = r.body.messages[0].content.map(b => b.text);
  assert.match(file, /^<file name="notes\.txt">\nMeeting notes of project ⟦NAME-1⟧\.\nContact: ⟦EMAIL-1⟧, phone ⟦PHONE-1⟧\.\s*<\/file>$/);
  assert.equal(said, 'say: Summarise the notes for ⟦EMAIL-1⟧.');
  assert.deepEqual(leaks(r, /Falcon|voorbeeld|0475/), []);
  assert.deepEqual(await steps(), ['Masked 3 private values | 3 new, no local model looks for names, so only the built-in patterns and your own words were used']);
  assert.deepEqual(await ui.page.locator('.msg-user .msg-files .chip').allInnerTexts(), ['notes.txt']);
});

test('a picture is not sent while the mask is on', async () => {
  await fresh({ set: { mask: { on: true } } });
  await attach('photo.png', 'image/png', PNG);
  await ui.say('say: What is on the photo?');
  await ui.reply(/What is on the photo\?/);
  const [r] = sent('chat');
  assert.deepEqual(r.body.messages[0].content.map(b => b.text), ['[The image "photo.png" was not sent: the privacy mask is on and images can\'t be masked.]', 'say: What is on the photo?']);
  assert.deepEqual(leaks(r, /"type":"image"|base64/), []);
  assert.match((await steps())[0], /1 file not sent/);
  assert.equal(await ui.page.locator('.msg-user .msg-files img').count(), 1);       // the picture itself stays in the chat
});

test('the step about the mask speaks of PDFs only when there is one', async () => {
  await fresh({ set: { mask: { on: true } } });
  await attach('photo.png', 'image/png', PNG);
  await ui.say('say: What is on the photo?');
  await ui.reply(/What is on the photo\?/);
  assert.doesNotMatch((await steps())[0], /PDF/);
});

test('a PDF that cannot be read on this device is held back, not sent as it is', async () => {
  await ui.reload();                                        // a page that has read no PDF yet: it fetches its PDF reader the first time
  await fresh({ set: { mask: { on: true } } });
  const reader = /\/pdf\.js\//, block = route => route.abort();
  await ui.page.route(reader, block);
  try {
    await attach('contract.pdf', 'application/pdf', pdf(['Contract between Acme Holding NV and Jan.']));
    await ui.say('say: Summarise the contract.');
    await ui.reply(/Summarise the contract\./);
  } finally { await ui.page.unroute(reader, block); }
  const [r] = sent('chat');
  assert.match(r.body.messages[0].content[0].text, /^\[The PDF "contract\.pdf" was not sent: the privacy mask is on/);
  assert.deepEqual(leaks(r, /"type":"document"|base64|Acme/), []);
  assert.match((await steps())[0], /1 file not sent/);
});

test('a PDF is read on this device and sent as text with its private values replaced; a scan is not sent', async t => {
  await fresh({ set: { mask: { on: true } } });
  await attach('contract.pdf', 'application/pdf', pdf(['Contract between Acme Holding NV and Jan.', 'Contact: jan@voorbeeld.be']));
  await attach('scan.pdf', 'application/pdf', pdf([]));
  await ui.say('say: Summarise the contract.');
  await ui.reply(/Summarise the contract\./);
  if (cdnDown.length) return t.skip('the PDF reader could not be fetched from its CDN: ' + cdnDown[0]);
  const [r] = sent('chat');
  assert.deepEqual(r.body.messages[0].content.map(b => b.text), [
    '<file name="contract.pdf" note="PDF text read on the user\'s device; private values replaced">\n--- page 1 ---\nContract between ⟦ORG-1⟧ and Jan.\nContact: ⟦EMAIL-1⟧\n</file>',
    '[The PDF "scan.pdf" was not sent: the privacy mask is on and this PDF has no readable text (probably a scan).]',
    'say: Summarise the contract.']);
  assert.deepEqual(leaks(r, /"type":"document"|base64|Acme|voorbeeld/), []);
  assert.deepEqual(await steps(), ['Masked 2 private values | 2 new, PDFs read on your device, 1 file not sent, no local model looks for names, so only the built-in patterns and your own words were used']);
  assert.deepEqual(await ui.page.locator('.msg-user .msg-files .chip').allInnerTexts(), ['contract.pdf', 'scan.pdf']);       // the files themselves stay in the chat
});

test('with a local model connected, the names it finds in the message and in a file are masked too', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  // (a name the text does not write, made up by the local model, holds the message: test/ui/mask-reading.test.js)
  app.model.script(r => kind(r) === 'names' ? { text: 'Here are the names: ["Sofie Janssens", "Bakkerij De Molen", "x"]' } : null);
  await attach('minutes.txt', 'text/plain', Buffer.from('Minutes. Present: Sofie Janssens and Tom Maes of Bakkerij De Molen.\nNext meeting in Gent.\n'));
  await ui.say('say: Sofie Janssens works at Bakkerij De Molen.');
  assert.match(await ui.reply(/works at/), /Sofie Janssens works at Bakkerij De Molen\./);
  // the local model reads the real text: first the message, then the file, which is short enough to be read whole
  const names = sent('names');
  assert.deepEqual(names.map(r => [r.provider, r.stream]), [['local', false], ['local', false]]);
  assert.equal(names[0].said, 'say: Sofie Janssens works at Bakkerij De Molen.');
  assert.equal(names[1].said, '<file name="minutes.txt">\nMinutes. Present: Sofie Janssens and Tom Maes of Bakkerij De Molen.\nNext meeting in Gent.\n\n</file>');
  // the cloud model gets placeholders for the names the local model gave, and nothing for an item of one character
  const [r] = sent('chat');
  assert.equal(r.provider, 'anthropic');
  assert.equal(r.said, 'say: ⟦NAME-2⟧ works at ⟦NAME-1⟧.');
  assert.match(r.body.messages[0].content[0].text, /Present: ⟦NAME-2⟧ and Tom Maes of ⟦NAME-1⟧\./);
  assert.deepEqual(leaks(r, /Sofie|Molen/), []);
  assert.deepEqual(await steps(), ['Masked 2 private values | 2 new']);
});

test('the local model is not asked for names once that is switched off', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  await plus('Privacy mask', 'Let your local model spot names');
  await shut();
  await ui.say('say: Sofie Janssens says hello to jan@voorbeeld.be.');
  await ui.reply(/says hello/);
  assert.deepEqual(app.model.requests.map(kind), ['chat']);
  assert.equal(sent('chat')[0].said, 'say: Sofie Janssens says hello to ⟦EMAIL-1⟧.');     // a bare name is not found by the built-in patterns
});

test('when the local model cannot be reached, nothing goes to the service, and Retry sends it masked once it can be', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  const down = route => { let b = null; try { b = route.request().postDataJSON(); } catch {} return b && /^List the personal names/.test(bodySys(b)) ? route.abort() : route.fallback(); };
  await ui.page.route(MODEL, down);
  try {
    await attach('minutes.txt', 'text/plain', Buffer.from('Minutes. Present: Sofie Janssens and Tom Maes.\nMail: tom@voorbeeld.be\n'));
    await ui.say('say: Sofie Janssens mails jan@voorbeeld.be.');
    await ui.reply();
  } finally { await ui.page.unroute(MODEL, down); }
  assert.deepEqual(sent('chat'), [], 'nothing went to the service, not even with the addresses hidden');
  const box = ui.page.locator('.msg-error-box').last();
  assert.equal(await box.locator('.msg-error').innerText(), 'Your local model could not be reached to look for names, so nothing was sent: the privacy mask sends nothing your local model has not read. Check that it runs, then choose Retry.');
  assert.deepEqual(await box.getByRole('button').allInnerTexts(), ['Check the local model']);
  assert.deepEqual(await steps(), ['Nothing was sent | your local model could not be reached to look for names']);
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens', 'Tom Maes')(r) : null);
  await answer().hover(); await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  await ui.reply(/mails/);
  assert.match(sent('chat')[0].said, /^say: ⟦NAME-\d⟧ mails ⟦EMAIL-\d⟧\.$/);
  assert.deepEqual(leaks(sent('chat'), /Sofie|Janssens|Maes|voorbeeld/), []);
});

test('a chat with the local model itself is not masked', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  await ui.use('local', 'local-test-model');
  await ui.say('say: Mail jan@voorbeeld.be.');
  const text = await ui.reply(/Mail jan@voorbeeld\.be\./);
  assert.deepEqual(app.model.requests.map(r => [r.provider, kind(r), r.said]), [['local', 'chat', 'say: Mail jan@voorbeeld.be.']]);
  assert.doesNotMatch(sysOf(app.model.requests[0]), /placeholders/);
  assert.doesNotMatch(text, /Masked|Nothing private/);
});

test('the name of the chat is asked with placeholders and shown with the real values', async () => {
  await fresh({ set: { mask: { on: true }, autoTitle: true } });
  app.model.script(r => kind(r) === 'title' ? { text: 'Mail for ' + ((r.said.match(/⟦EMAIL-\d+⟧/) || [])[0] || 'nobody') } : null);
  await ui.say('say: Write to jan@voorbeeld.be.');
  await ui.reply(/Write to/);
  await ui.page.waitForFunction(() => /Mail for jan@voorbeeld\.be/.test(document.querySelector('#chatList').innerText));
  assert.equal(await ui.page.locator('#topTitle').innerText(), 'Mail for jan@voorbeeld.be');
  const [title] = sent('title');
  assert.match(title.said, /^User message:\nsay: Write to ⟦EMAIL-1⟧\.\n\nStart of the reply:\nWrite to ⟦EMAIL-1⟧\./);
  assert.deepEqual(leaks(title, /voorbeeld/), []);
});

test('the thinking and the reply show the real values, also while the reply is being written', async () => {
  await fresh({ set: { mask: { on: true } } });
  app.model.script(r => /^Write/.test(r.said) ? { think: 'The user wants a mail to ⟦EMAIL-1⟧.', text: 'I wrote to ⟦EMAIL-1⟧.' } : null);
  await ui.say('Write to jan@voorbeeld.be.');
  assert.match(await ui.reply(/I wrote to/), /^Masked 1 private value \(no local model looks for names\), thought it through\n\nI wrote to jan@voorbeeld\.be\./);
  assert.deepEqual(await steps(), ['Masked 1 private value | 1 new, no local model looks for names, so only the built-in patterns and your own words were used', 'The user wants a mail to jan@voorbeeld.be.']);
  // a slow reply, stopped halfway: what is on the screen by then, and what is kept of it
  await ui.say('slow: Then also tell jan@voorbeeld.be that ' + Array.from({ length: 40 }, (_, i) => 'word' + i).join(' '));
  await ui.page.waitForFunction(() => /word3\b/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 15000 });
  assert.match(await answer().innerText(), /Then also tell jan@voorbeeld\.be that word0/);
  await ui.page.click('#send');
  const text = await ui.reply(/You stopped this reply/);
  assert.match(text, /Then also tell jan@voorbeeld\.be that word0/); assert.doesNotMatch(text, /⟦|word39/);
  assert.match(await ui.sl(() => window.__sl.current().messages[3].content[0].text), /^Then also tell jan@voorbeeld\.be that word0/);
});

test('the mask works the same for OpenAI and DeepSeek, also when OpenAI searches the web', async () => {
  for (const [provider, model, web, format] of [['openai', 'gpt-6-sol', false, 'chat'], ['deepseek', 'deepseek-flash', false, 'chat'], ['openai', 'gpt-6-sol', true, 'responses']]) {
    await fresh({ set: { mask: { on: true }, system: 'Sign as an@voorbeeld.be.', webSearch: web } });
    await ui.use(provider, model);
    await ui.say('say: Write to kim@voorbeeld.be now.');
    assert.match(await ui.reply(/Write to/), /Write to kim@voorbeeld\.be now\./);
    await ui.say('say: And to bo@voorbeeld.be.');
    assert.match(await ui.reply(/And to/), /And to bo@voorbeeld\.be\./);
    const reqs = sent('chat');
    assert.deepEqual(reqs.map(r => [r.provider, r.format]), [[provider, format], [provider, format]]);
    assert.equal(reqs[1].said, 'say: And to ⟦EMAIL-3⟧.');
    assert.match(sysOf(reqs[1]), /Sign as ⟦EMAIL-2⟧\./);
    assert.deepEqual(leaks(reqs, /voorbeeld/), []);
  }
});

test('the notes of the environment of the Computer are masked like everything else', async () => {
  const env = { id: 'env-test', name: 'Numonix code', image: 'base', net: 'none', notes: 'The code of Numonix is in /workspace/numonix; ask kim@numonix.example when stuck.' };
  await fresh({ set: { mask: { on: true, words: ['Numonix'] }, sandbox: { on: true, env: env.id, envs: [env] } } });
  await ui.say('say: Hello Numonix.');
  await ui.reply(/Hello Numonix\./);
  const [r] = sent('chat');
  assert.equal(r.said, 'say: Hello ⟦NAME-1⟧.');
  assert.deepEqual(leaks(r, /numonix/i), []);
});

test('a phone number written with a slash or after "tel:" is masked too', async () => {
  await fresh({ set: { mask: { on: true } } });
  await ui.say('say: Call 0475/12.34.56 or tel:0475123456 today.');
  await ui.reply(/Call/);
  assert.doesNotMatch(sent('chat')[0].said, /0475/);
});

test('under the mask the agents of a discussion get placeholders too, and what they said is shown with the real values', async () => {
  await fresh({ set: { mask: { on: true }, council: { on: true, rounds: 1 } } });
  app.model.script(r => agentOf(r) ? { text: 'I would mail ' + ((r.said.match(/⟦EMAIL-\d+⟧/) || [])[0] || 'nobody') + '.' } : r.stream ? { text: 'The panel says: mail ⟦EMAIL-1⟧.' } : null);
  await ui.say('Should I mail jan@voorbeeld.be?');
  assert.match(await ui.reply(/The panel says/), /The panel says: mail jan@voorbeeld\.be\./);
  assert.deepEqual(asked(), ['agent', 'agent', 'agent', 'chat']);
  assert.deepEqual(leaks(app.model.requests, /voorbeeld/), []);
  assert.match(noteOf(sent('chat')[0]), /### Analyst, round 1\nI would mail ⟦EMAIL-1⟧\./);
  assert.deepEqual(await answer().locator('.step .step-body').evaluateAll(l => l.map(x => x.textContent)), Array(3).fill('I would mail jan@voorbeeld.be.'));
});

test('under the mask a work plan is asked for with placeholders and shown with the real values', async () => {
  await fresh({ set: { mask: { on: true }, planMode: true, planReview: true } });
  app.model.script(r => kind(r) === 'plan' ? { text: '{"title":"Mails for ⟦EMAIL-1⟧","steps":[{"title":"Draft the mail to ⟦EMAIL-1⟧"},{"title":"Check the tone"}]}' } : r.stream ? { text: 'Done for ⟦EMAIL-1⟧.' } : null);
  await ui.say('Prepare two mails for jan@voorbeeld.be.');
  await planIs(/not started$/);
  assert.equal(await planLine(), 'Mails for jan@voorbeeld.be · 0 of 2 done · not started');
  assert.deepEqual(await planSteps(), ['todo: Draft the mail to jan@voorbeeld.be', 'todo: Check the tone']);
  assert.equal(sent('plan')[0].said, 'Prepare two mails for ⟦EMAIL-1⟧.');
  await planButton('Start').click();
  await planIs(/2 of 2 done$/);
  assert.match(await ui.reply(/Done for/), /Done for jan@voorbeeld\.be\./);
  assert.deepEqual(asked(), ['plan', 'step 1', 'step 2']);
  assert.equal(sent('chat')[0].said, 'Step 1 of 2: Draft the mail to ⟦EMAIL-1⟧');
  assert.deepEqual(leaks(app.model.requests, /voorbeeld/), []);
});

test('with a work plan too, the names the local model finds are hidden from the cloud', async () => {
  await fresh({ local: true, set: { mask: { on: true }, planMode: true } });
  app.model.script(r => kind(r) === 'names' ? { text: '["Sofie Janssens"]' } : kind(r) === 'plan' ? { text: '{"title":"Two mails","steps":[{"title":"Write the first mail"},{"title":"Write the second mail"}]}' } : r.stream ? { text: 'Done.' } : null);
  await ui.say('Write two mails for Sofie Janssens.');
  await planIs(/2 of 2 done$/);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie/), []);
});

test('under the mask only a model of the same service is asked for a second answer', async () => {
  await fresh({ set: { mask: { on: true }, keys: { openai: 'sk-test-openai' }, compare: { on: true, models: ['openai::gpt-6-sol', 'anthropic::claude-haiku-5-5'] } } });
  app.model.script(r => kind(r) === 'second' ? { text: 'Second: ' + r.said } : r.stream ? { text: 'First: ' + r.said } : null);
  await ui.say('Compare for piet@voorbeeld.be please');
  await ui.reply(/First: Compare for piet@voorbeeld\.be please/);
  assert.deepEqual(app.model.requests.map(r => `${kind(r)}: ${r.provider}, ${r.body.model}`).sort(), ['chat: anthropic, claude-sonnet-5', 'second: anthropic, claude-haiku-5-5']);
  assert.deepEqual(leaks(app.model.requests, /voorbeeld/), []);
  assert.deepEqual(await ui.page.locator('.cmp-name').allInnerTexts(), ['Claude Haiku 5.5']);
  assert.equal(await ui.page.locator('.cmp-body').innerText(), 'Second: Compare for piet@voorbeeld.be please');
});

/* ================= multi-agent: several agents discuss, then one final answer ================= */
// The pretend model as a panel: every agent says who it is and whether it has read the others; the chat model
// writes the final answer.
const panelists = r => agentOf(r) ? { text: `${agentOf(r)} thinks ${/This is round \d of \d/.test(sysOf(r)) ? 'again' : 'first'}.` } : r.stream ? { text: 'The final answer.' } : null;
const PANEL = ['Analyst', 'Critic', 'Pragmatist'];

test('in a discussion every agent answers in every round, and the final answer is written with all of it at hand', async () => {
  await fresh();
  await plus('Multi-agent', 'Multi-agent discussion');
  assert.match(await ui.page.locator('.menu .menu-note').innerText(), /one question costs about 7 requests/);
  await shut();
  assert.deepEqual(await pills(), ['3 agents']);
  app.model.script(panelists);
  await ui.say('Should we move the office?');
  const text = await ui.reply(/The final answer\./);
  assert.deepEqual(asked(), ['agent', 'agent', 'agent', 'agent', 'agent', 'agent', 'chat']);
  const agents = sent('agent'), [final] = sent('chat');
  assert.ok(agents.every(r => !r.stream && r.body.model === 'claude-sonnet-5' && r.said === 'Should we move the office?'));
  // round 1: each agent on its own, in its own role. Round 2: each one reads what all three said
  const one = agents.slice(0, 3), two = agents.slice(3);
  assert.deepEqual(one.map(agentOf).sort(), PANEL); assert.deepEqual(two.map(agentOf).sort(), PANEL);
  for (const r of one) { assert.match(sysOf(r), /one of 3 AI agents \(Analyst, Critic, Pragmatist\) on a panel/); assert.match(sysOf(r), /Give your own answer to the user's latest message\./); assert.doesNotMatch(sysOf(r), /thinks first/); }
  assert.match(sysOf(one.find(r => agentOf(r) === 'Critic')), /Be a sharp but fair critic\./);
  for (const r of two) { assert.match(sysOf(r), /This is round 2 of 2\. What the panel said in the previous round:/); for (const who of PANEL) assert.ok(sysOf(r).includes(`### ${who}\n${who} thinks first.`), `${agentOf(r)} reads ${who}`); }
  // the final answer: streamed, with the whole discussion in its instructions
  assert.equal(final.said, 'Should we move the office?');
  assert.match(noteOf(final), /Before you answer, a panel of AI agents \(Analyst, Critic, Pragmatist\) discussed the user's latest message\./);
  for (const who of PANEL) { assert.ok(noteOf(final).includes(`### ${who}, round 1\n${who} thinks first.`)); assert.ok(noteOf(final).includes(`### ${who}, round 2\n${who} thinks again.`)); }
  assert.match(noteOf(final), /Now write the final answer for the user\./);
  // on the screen: the answer, and above it who said what
  assert.match(text, /^3 agents discussed in 2 rounds\n\nThe final answer\./);
  assert.deepEqual(await steps(), [...[1, 2].flatMap(() => PANEL.map(who => `${who} | Claude Sonnet 5 · Anthropic`)), 'Final answer | Claude Sonnet 5 · Anthropic']);
  assert.deepEqual(await states(), [...Array(6).fill('Answered'), '']);
  assert.deepEqual(await answer().locator('.step-round').allTextContents(), ['Round 1 · 3 of 3 answered', 'Round 2 · 3 of 3 answered']);
  assert.deepEqual(await answer().locator('.step .agent-dot').evaluateAll(l => l.map(d => d.dataset.i)), ['1', '2', '3', '1', '2', '3']);
  const box = answer().locator('details.steps');
  if (!await box.evaluate(d => d.open)) await box.locator('summary.steps-head').click();
  await box.locator('summary.step-row', { hasText: 'Critic' }).nth(1).click();
  assert.equal(await box.locator('details.step[open] .step-body').innerText(), 'Critic thinks again.');
});

test('while the agents discuss the screen shows who is at work, and stopping ends the discussion without a final answer', async () => {
  await fresh({ set: { council: { on: true } } });
  app.model.script(panelists);
  const gate = await hold(b => /This is round 2 of 2/.test(bodySys(b)));
  await ui.say('Should we move the office?');
  await until(() => gate.count() === 3, 'the three agents to start round 2');
  // the page draws the head of round 2 after the third ask has left it: under load that can be a moment later
  await until(async () => /^Round 2 of 2 /.test(await head()), 'the head of round 2');
  assert.match(await head(), /^Round 2 of 2 · Analyst, Critic and Pragmatist are answering… \d:\d\d$/);
  assert.deepEqual(await steps(), [1, 2].flatMap(() => PANEL.map(who => `${who} | Claude Sonnet 5 · Anthropic`)));
  assert.deepEqual(await states(), [...Array(3).fill('Answered'), ...Array(3).fill('Answering…')]);
  assert.equal(await answer().locator('.step.is-live').count(), 3);                     // the three of round 2 at work at the same time
  assert.equal(await answer().locator('.waiting').count(), 1);                          // nothing of the answer yet
  assert.equal(await ui.page.getAttribute('#send', 'aria-label'), 'Stop reply');
  await ui.page.click('#send');
  await ui.reply(/You stopped this reply/);
  await gate.drop();
  assert.equal(await head(), 'Stopped in round 2: 0 of 3 agents answered');
  assert.deepEqual(await states(), [...Array(3).fill('Answered'), ...Array(3).fill('Stopped')]);
  assert.equal(await ui.page.getAttribute('#send', 'aria-label'), 'Send message');
  assert.deepEqual(asked(), ['agent', 'agent', 'agent']);                               // round 2 and the final answer never left the page
});

test('an agent that fails is passed over', async () => {
  await fresh({ set: { council: { on: true } } });
  app.model.script(r => agentOf(r) === 'Critic' ? { error: { status: 500, message: 'The critic is out.' } } : panelists(r));
  await ui.say('Should we paint the office?');
  await ui.reply(/The final answer\./);
  assert.equal(sent('agent').length, 6);                                                // the critic is asked again in round 2
  assert.equal((await steps())[1], 'Critic | Claude Sonnet 5 · Anthropic');
  assert.deepEqual(await states(), ['Answered', 'Could not answer', 'Answered', 'Answered', 'Could not answer', 'Answered', '']);
  assert.deepEqual(await answer().locator('.step.is-bad .step-body').allTextContents(), Array(2).fill("Anthropic's API had a problem. The other agents went on without it."));
  assert.equal(await head(), '3 agents discussed in 2 rounds, 1 could not answer');
  const sys = noteOf(sent('chat')[0]);
  assert.match(sys, /### Analyst, round 2\nAnalyst thinks again\./); assert.match(sys, /### Pragmatist, round 1\nPragmatist thinks first\./);
  assert.doesNotMatch(sys, /### Critic/);
});

test('when no agent answers, the reply is written without a discussion', async () => {
  await fresh({ set: { council: { on: true } } });
  app.model.script(r => agentOf(r) ? { error: { status: 500, message: 'Nobody home.' } } : r.stream ? { text: 'The answer alone.' } : null);
  await ui.say('Should we sell the office?');
  await ui.reply(/The answer alone\./);
  assert.deepEqual(asked(), ['agent', 'agent', 'agent', 'chat']);                       // no second round after a first one without answers
  assert.equal(await head(), 'The agents could not answer');
  assert.deepEqual(await states(), ['Could not answer', 'Could not answer', 'Could not answer', '']);
  assert.doesNotMatch(toldAll(sent('chat')[0]), /a panel of AI agents/);
});

test('the number of rounds is set in the menu', async () => {
  await fresh({ set: { council: { on: true } } });
  await plus('Multi-agent');
  assert.match(await item('Rounds of discussion').innerText(), /2$/);
  assert.equal(await item('Rounds of discussion').getAttribute('aria-haspopup'), 'menu');
  await item('Rounds of discussion').click();                                           // a pick-one list, which opens on the choice
  assert.deepEqual(await ui.page.locator('.menu button').allInnerTexts(), ['Back', '1 round\nEach agent answers once', '2 rounds\nAgents react to each other once', '3 rounds\nAgents react to each other twice']);
  assert.deepEqual(await ui.page.locator('.menu [role="menuitemradio"]').evaluateAll(l => l.map(b => b.getAttribute('aria-checked'))), ['false', 'true', 'false']);
  assert.equal(await ui.page.evaluate(() => document.activeElement.textContent), '2 roundsAgents react to each other once');
  await item('3 rounds').click();
  assert.match(await item('Rounds of discussion').innerText(), /3$/);
  assert.equal(await ui.page.evaluate(() => document.activeElement.textContent), 'Rounds of discussion3', 'back on the line it came from');
  await ui.page.keyboard.press('Enter');                                                  // the same with the keyboard
  assert.equal(await ui.page.evaluate(() => document.activeElement.textContent), '3 roundsAgents react to each other twice');
  for (const key of ['ArrowUp', 'ArrowUp', 'Enter']) await ui.page.keyboard.press(key);
  assert.equal(await ui.page.evaluate(() => document.activeElement.textContent), 'Rounds of discussion1');
  assert.match(await item('Multi-agent discussion').innerText(), /3 agents, 1 round, then one final answer/);
  await shut();
  app.model.script(panelists);
  await ui.say('One round, please.');
  assert.match(await ui.reply(/The final answer\./), /^3 agents discussed\n/);
  assert.deepEqual(asked(), ['agent', 'agent', 'agent', 'chat']);
});

test('the agents do not search the web; the final answer can', async () => {
  await fresh({ set: { webSearch: true, council: { on: true, rounds: 1 } } });
  app.model.script(panelists);
  await ui.say('What is new today?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(app.model.requests.map(r => [kind(r), r.web]), [['agent', false], ['agent', false], ['agent', false], ['chat', true]]);
});

test('an agent of your own is added, gets its own model, and takes part in the discussion', async () => {
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  await plus('Multi-agent', 'Add an agent');
  assert.equal(await ui.page.locator('#edTitle').innerText(), 'New agent');
  await ui.page.click('#edSave');
  assert.equal(await problem(), 'Give the agent a name.');
  await ui.page.fill('#ed-name', 'Lawyer');
  await ui.page.click('#edSave');
  assert.equal(await problem(), 'Describe how this agent should think.');
  await ui.page.fill('#ed-role', 'Look at everything as a lawyer would.');
  await ui.page.click('#edSave');
  assert.equal(await toast(), 'Agent saved');
  assert.deepEqual(await pills(), ['4 agents']);
  await plus('Multi-agent', 'Lawyer', 'Claude Haiku 5.5');
  await item('Back').click();
  assert.match(await item('Lawyer').innerText(), /^Lawyer\nClaude Haiku 5\.5 · Anthropic$/);
  assert.match(await item('Analyst').innerText(), /^Analyst\nChat model: Claude Sonnet 5 · Anthropic$/);
  await shut();
  app.model.script(panelists);
  await ui.say('Can we sign this?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('agent').map(r => `${agentOf(r)}: ${r.body.model}`).sort(), ['Analyst: claude-sonnet-5', 'Critic: claude-sonnet-5', 'Lawyer: claude-haiku-5-5', 'Pragmatist: claude-sonnet-5']);
  assert.match(sysOf(sent('agent').find(r => agentOf(r) === 'Lawyer')), /You are "Lawyer", one of 4 AI agents \(Analyst, Critic, Pragmatist, Lawyer\) on a panel[^\n]* Look at everything as a lawyer would\./);
  assert.equal((await steps())[3], 'Lawyer | Claude Haiku 5.5 · Anthropic');
  assert.match(noteOf(sent('chat')[0]), /### Lawyer, round 1\nLawyer thinks first\./);
});

// Remove this agent asks first; the answer is given here.
async function confirm(yes) {
  await ui.page.locator('#confirm[open]').waitFor();
  const asked = [await ui.page.locator('#cfTitle').innerText(), await ui.page.locator('#cfText').innerText(), await ui.page.locator('#cfYes').innerText()];
  await ui.page.click(yes ? '#cfYes' : '#cfNo');
  return asked;
}

test('an agent is removed in the menu', async () => {
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  await plus('Multi-agent', 'Critic', 'Remove this agent');
  assert.deepEqual(await confirm(false), ['Remove Critic?', 'It no longer takes part in discussions. Your chats stay as they are.', 'Remove agent']);
  assert.equal(await item('Edit name and role').count(), 1, 'no: back in the menu of the Critic');
  const line = () => ui.page.evaluate(() => document.activeElement.textContent);
  assert.equal(await line(), 'Remove this agent', 'on the line that asked');
  await ui.page.keyboard.press('Enter');
  await confirm(true);
  assert.equal(await item('Critic').count(), 0);
  assert.match(await item('Multi-agent discussion').innerText(), /2 agents, 1 round/);
  assert.match(await line(), /^Pragmatist/, 'on the agent that took its place');
  // with two agents left, there is nothing to remove any more
  await item('Analyst').click();
  assert.equal(await item('Remove this agent').count(), 0);
  await shut();
  app.model.script(panelists);
  await ui.say('Who is left?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('agent').map(agentOf).sort(), ['Analyst', 'Pragmatist']);
  assert.deepEqual(await pills(), ['2 agents']);
});

test('the pill counts the agents that are left as soon as one is removed', async () => {
  await fresh({ set: { council: { on: true } } });
  await plus('Multi-agent', 'Critic', 'Remove this agent');
  await confirm(true);
  await shut();
  assert.deepEqual(await pills(), ['2 agents']);
});

test('an agent gets another name and role in the menu, and five agents is the most', async () => {
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  await plus('Multi-agent', 'Critic', 'Edit name and role');
  assert.equal(await ui.page.locator('#edTitle').innerText(), 'Edit agent');
  assert.equal(await ui.page.inputValue('#ed-name'), 'Critic');
  await ui.page.fill('#ed-name', 'Sceptic'); await ui.page.fill('#ed-role', 'Doubt everything.');
  await ui.page.click('#edSave');
  assert.equal(await toast(), 'Agent saved');
  for (const who of ['Lawyer', 'Poet']) { await plus('Multi-agent', 'Add an agent'); await ui.page.fill('#ed-name', who); await ui.page.fill('#ed-role', `Think as a ${who.toLowerCase()} would.`); await ui.page.click('#edSave'); }
  assert.deepEqual(await pills(), ['5 agents']);
  await plus('Multi-agent');
  assert.equal(await item('Add an agent').count(), 0);                                  // no room for a sixth
  assert.match(await ui.page.locator('.menu .menu-note').innerText(), /one question costs about 6 requests/);
  await shut();
  app.model.script(panelists);
  await ui.say('Five views, please.');
  assert.match(await ui.reply(/The final answer\./), /^5 agents discussed\n/);
  assert.deepEqual(sent('agent').map(agentOf).sort(), ['Analyst', 'Lawyer', 'Poet', 'Pragmatist', 'Sceptic']);
  assert.match(sysOf(sent('agent').find(r => agentOf(r) === 'Sceptic')), /You are "Sceptic", one of 5 AI agents \(Analyst, Sceptic, Pragmatist, Lawyer, Poet\) on a panel[^\n]* Doubt everything\.\n/);
});

test('Mix AI services spreads the agents over the services you have a key for', async () => {
  await fresh({ set: { keys: { openai: 'sk-test-openai', deepseek: 'sk-test-deepseek' }, council: { on: true, rounds: 1 } } });
  await plus('Multi-agent', 'Mix AI services');
  assert.equal(await item('Mix AI services').getAttribute('aria-checked'), 'true');
  assert.match(await item('Mix AI services').innerText(), /Agents take turns on Anthropic, OpenAI, DeepSeek/);
  assert.match(await ui.page.locator('.menu .menu-note').innerText(), /your conversation goes to each of these companies/);
  await shut();
  assert.deepEqual(await pills(), ['3 agents, mixed']);
  app.model.script(panelists);
  await ui.say('A mixed question?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('agent').map(r => `${agentOf(r)}: ${r.provider}, ${r.body.model}`).sort(), ['Analyst: anthropic, claude-sonnet-5', 'Critic: openai, gpt-6-sol', 'Pragmatist: deepseek, deepseek-flash']);
  assert.deepEqual(await steps(), ['Analyst | Claude Sonnet 5 · Anthropic', 'Critic | gpt-6-sol · OpenAI', 'Pragmatist | deepseek-flash · DeepSeek', 'Final answer | Claude Sonnet 5 · Anthropic']);
  assert.equal(sent('chat')[0].provider, 'anthropic');                                  // the final answer comes from the chat model
  assert.match(noteOf(sent('chat')[0]), /### Critic, round 1\nCritic thinks first\./);
});

test('a service can be left out of the mix, or take part with a model you choose', async () => {
  await fresh({ set: { keys: { openai: 'sk-test-openai', deepseek: 'sk-test-deepseek' }, council: { on: true, rounds: 1, mix: true } } });
  await plus('Multi-agent', 'DeepSeek', 'Use DeepSeek in the discussion');
  await item('Back').click();
  assert.match(await item('DeepSeek').innerText(), /Not used in the discussion/);
  await item('OpenAI').click(); await item('gpt-6-luna').click();
  await item('Back').click();
  assert.match(await item('OpenAI').innerText(), /Takes part, with gpt-6-luna/);
  assert.match(await item('Mix AI services').innerText(), /Agents take turns on Anthropic, OpenAI$/);
  await shut();
  app.model.script(panelists);
  await ui.say('A mixed question?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('agent').map(r => `${agentOf(r)}: ${r.provider}, ${r.body.model}`).sort(), ['Analyst: anthropic, claude-sonnet-5', 'Critic: openai, gpt-6-luna', 'Pragmatist: anthropic, claude-sonnet-5']);
});

test('with a picture in the conversation the agents skip DeepSeek, which cannot look at it', async () => {
  await fresh({ set: { keys: { openai: 'sk-test-openai', deepseek: 'sk-test-deepseek' }, council: { on: true, rounds: 1, mix: true } } });
  await attach('photo.png', 'image/png', PNG);
  app.model.script(panelists);
  await ui.say('What is on the photo?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('agent').map(r => `${agentOf(r)}: ${r.provider}`).sort(), ['Analyst: anthropic', 'Critic: openai', 'Pragmatist: anthropic']);
  assert.ok(sent('agent').every(r => /"type":"image(_url)?"/.test(raw(r))));           // and each of them gets the picture
});

test('mixing services is paused while the mask is on: the conversation stays with one company', async () => {
  await fresh({ set: { keys: { openai: 'sk-test-openai', deepseek: 'sk-test-deepseek' }, council: { on: true, rounds: 1, mix: true } } });
  await plus('Privacy mask', 'Privacy mask');
  await shut();
  assert.deepEqual(await pills(), ['3 agents', 'Privacy mask']);
  assert.match(await ui.page.locator('#modes .pill').first().getAttribute('title'), /Mixing AI services is paused while Privacy mask is on\./);
  app.model.script(panelists);
  await ui.say('A mixed question for jan@voorbeeld.be?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(app.model.requests.map(r => r.provider), ['anthropic', 'anthropic', 'anthropic', 'anthropic']);
});

/* ================= the work plan ================= */
const PLAN = { title: 'Three chapters', steps: [{ title: 'Write chapter one', detail: 'About the start' }, { title: 'Write chapter two' }, { title: 'Write chapter three' }] };
// The pretend model as planner and as worker: it gives this plan, and does every step with 'Result of step n.'.
// first: a function that may answer a request before that.
const planner = (first, plan = PLAN) => r => (first && first(r)) || (kind(r) === 'plan' ? { text: 'Here is the plan: ' + JSON.stringify(plan) } : stepOf(r) && r.stream ? { text: `Result of step ${stepOf(r)}.` } : null);
const breaks = (n, on) => r => stepOf(r) === n && on() ? { error: { status: 500, message: `Step ${n} broke.` } } : null;

test('a big request becomes a work plan, and its steps are done one by one', async () => {
  await fresh();
  await plus('Work plan', 'Work plan');
  await shut();
  assert.deepEqual(await pills(), ['Work plan']);
  app.model.script(planner());
  await ui.say('Write a book in three chapters.');
  await planIs(/3 of 3 done$/);
  assert.equal(await toast(), 'Work plan finished: 3 steps');
  assert.match(await ui.reply(/Result of step 3\./), /^Result of step 3\./);
  // one request for the plan, then one per step, each with the plan and the conversation so far
  assert.deepEqual(asked(), ['plan', 'step 1', 'step 2', 'step 3']);
  const [plan] = sent('plan'), work = sent('chat');
  assert.equal(plan.stream, false); assert.equal(plan.said, 'Write a book in three chapters.');
  assert.ok(noteOf(work[1]).includes('You are working through a work plan for the user, one step per reply.\nPlan: Three chapters\n1. Write chapter one (About the start) [done]\n2. Write chapter two [now]\n3. Write chapter three\n\nDo only step 2 now'));
  assert.doesNotMatch(noteOf(work[1]), /This is the last step\./); assert.match(noteOf(work[2]), /This is the last step\./);
  // the questions as the person (or the plan) wrote them: the step's note goes after the last one (SEND step 4)
  const asWritten = c => textOf(typeof c === 'string' ? c : c.filter(b => !String(b.text || '').startsWith(LEAD)));
  assert.deepEqual(work[1].body.messages.map(m => [m.role, asWritten(m.content)]), [['user', 'Write a book in three chapters.'],
    ['assistant', '**Work plan: Three chapters**\n\n1. Write chapter one\n2. Write chapter two\n3. Write chapter three'],
    ['user', 'Step 1 of 3: Write chapter one\nAbout the start'], ['assistant', 'Result of step 1.'], ['user', 'Step 2 of 3: Write chapter two']]);
  // in the chat: the plan, then every step with its result. Next to it: the progress. (The plan is a numbered
  // list; the page shows the numbers as text when its Markdown library could not be fetched.)
  assert.match(await ui.page.locator('.msg-assistant').first().innerText(), /^Work plan: Three chapters\n\n(1\. )?Write chapter one\n(2\. )?Write chapter two\n(3\. )?Write chapter three\n/);
  assert.deepEqual(await ui.page.locator('.msg-user.is-step').allInnerTexts(), ['Step 1 of 3: Write chapter one\nAbout the start', 'Step 2 of 3: Write chapter two', 'Step 3 of 3: Write chapter three']);
  assert.deepEqual((await ui.page.locator('.msg-assistant .prose').allInnerTexts()).slice(1), ['Result of step 1.', 'Result of step 2.', 'Result of step 3.']);
  assert.equal(await planLine(), 'Three chapters · 3 of 3 done');
  assert.deepEqual(await planSteps(), ['done: Write chapter one', 'done: Write chapter two', 'done: Write chapter three']);
  assert.deepEqual(await planButtons(), ['Remove plan']);
  assert.deepEqual((await stored(c => c.plan && c.plan.state === 'done')).plan.steps.map(s => s.status), ['done', 'done', 'done']);
});

test('the progress can be put away, brought back, and removed when the plan is done', async () => {
  await fresh({ set: { planMode: true } });
  app.model.script(planner());
  await ui.say('Write a book in three chapters.');
  await planIs(/3 of 3 done$/);
  await panel().locator('button[aria-label="Hide the work plan"]').click();
  assert.equal(await panel().isHidden(), true);
  assert.equal(await ui.page.locator('#planBtn').innerText(), 'Work plan 3/3');
  assert.equal(await ui.page.locator('#planBtn').getAttribute('aria-label'), 'Show the work plan');
  await ui.page.click('#planBtn');
  assert.equal(await panel().isVisible(), true);
  assert.equal(await ui.page.locator('#planBtn').isHidden(), true);
  await planButton('Remove plan').click();
  assert.equal(await panel().isHidden(), true);
  assert.equal(await ui.page.locator('#planBtn').isHidden(), true);
  assert.equal(await ui.page.locator('.msg-user.is-step').count(), 3);                  // the work itself stays in the chat
});

test('with "Let me check the plan first" the plan waits until it is started, and can be changed before that', async () => {
  await fresh({ set: { planMode: true } });
  await plus('Work plan', 'Let me check the plan first');
  await shut();
  app.model.script(planner());
  await ui.say('Write a book in three chapters.');
  await planIs(/not started$/);
  assert.equal(await planLine(), 'Three chapters · 0 of 3 done · not started');
  assert.deepEqual(await planSteps(), ['todo: Write chapter one', 'todo: Write chapter two', 'todo: Write chapter three']);
  assert.deepEqual(await planButtons(), ['Start', 'Edit steps', 'Cancel']);
  assert.deepEqual(asked(), ['plan']);                                                  // no step is done yet
  await planButton('Edit steps').click();
  assert.equal(await ui.page.locator('#edTitle').innerText(), 'Edit work plan');
  assert.equal(await ui.page.inputValue('#ed-title'), 'Three chapters');
  assert.equal(await ui.page.inputValue('#ed-steps'), 'Write chapter one — About the start\nWrite chapter two\nWrite chapter three');
  await ui.page.fill('#ed-steps', '');
  await ui.page.click('#edSave');
  assert.equal(await problem(), 'Give at least one step.');
  await ui.page.fill('#ed-title', 'A short book');
  await ui.page.fill('#ed-steps', 'Write chapter one — About the start\nWrite the epilogue — A short ending');
  await ui.page.click('#edSave');
  assert.equal(await planLine(), 'A short book · 0 of 2 done · not started');
  assert.deepEqual(await planSteps(), ['todo: Write chapter one', 'todo: Write the epilogue']);
  assert.match(await answer().innerText(), /^Work plan: A short book\n\n(1\. )?Write chapter one\n(2\. )?Write the epilogue\n/);     // the plan in the chat follows
  await planButton('Start').click();
  await planIs(/2 of 2 done$/);
  assert.deepEqual(asked(), ['plan', 'step 1', 'step 2']);
  const last = sent('chat')[1];
  assert.equal(last.said, 'Step 2 of 2: Write the epilogue\nA short ending');
  assert.ok(noteOf(last).includes('Plan: A short book\n1. Write chapter one (About the start) [done]\n2. Write the epilogue (A short ending) [now]\n'));
});

test('a plan that is cancelled before it starts does nothing', async () => {
  await fresh({ set: { planMode: true, planReview: true } });
  app.model.script(planner());
  await ui.say('Write a book in three chapters.');
  await planIs(/not started$/);
  await planButton('Cancel').click();
  assert.equal(await panel().isHidden(), true);
  assert.deepEqual(asked(), ['plan']);
  assert.equal(await ui.page.locator('.msg-user.is-step').count(), 0);
});

test('a small request, or one for which no plan comes back, is simply answered', async () => {
  for (const reply of [{ text: '{"title":"Greeting","steps":[{"title":"Say hello"}]}' }, { text: 'Sorry, I have no plan for this.' }, { error: { status: 500, message: 'No plan today.' } }]) {
    await fresh({ set: { planMode: true } });
    app.model.script(r => kind(r) === 'plan' ? reply : null);
    await ui.say('say: Hello there.');
    await ui.reply(/Hello there\./);
    assert.deepEqual(asked(), ['plan', 'chat'], JSON.stringify(reply));
    assert.doesNotMatch(toldAll(sent('chat')[0]), /work plan/);
    assert.equal(await ui.page.locator('.msg-assistant').count(), 1);                   // no plan is left in the chat
    assert.equal(await panel().isHidden(), true);
  }
});

test('a chat that is not saved is answered without a plan', async () => {
  await fresh({ set: { planMode: true } });
  await ui.page.click('#privBtn');
  await ui.say('say: A private question.');
  await ui.reply(/A private question\./);
  assert.deepEqual(asked(), ['chat']);
  assert.equal(await panel().isHidden(), true);
});

test('while the plan is being made the screen says so, and stopping then leaves no plan', async () => {
  await fresh({ set: { planMode: true } });
  app.model.script(planner());
  const gate = await hold(b => /You plan work for a chat assistant/.test(bodySys(b)));
  await ui.say('Write a book in three chapters.');
  await until(() => gate.count() === 1, 'the request for the plan');
  assert.match(await answer().innerText(), /Making a work plan/);
  await ui.page.click('#send');
  await ui.reply(/You stopped this reply/);
  await gate.drop();
  assert.equal(await panel().isHidden(), true);
  assert.equal(await ui.page.locator('.msg-user.is-step').count(), 0);
  assert.deepEqual(asked(), []);                                                        // no step was asked for either
});

test('a step that fails pauses the plan, and Continue takes it up again at that step', async () => {
  await fresh({ set: { planMode: true } });
  let broken = true;
  app.model.script(planner(breaks(2, () => broken)));
  await ui.say('Write a book in three chapters.');
  await planIs(/paused$/);
  assert.equal(await planLine(), 'Three chapters · 1 of 3 done · paused');
  assert.deepEqual(await planSteps(), ['done: Write chapter one', 'failed: Write chapter two', 'todo: Write chapter three']);
  assert.deepEqual(await planButtons(), ['Continue', 'Edit steps', 'Stop plan']);
  assert.match(await answer().locator('.msg-error').innerText(), /Anthropic's API had a problem/);
  assert.deepEqual(asked(), ['plan', 'step 1', 'step 2']);
  broken = false;
  await planButton('Continue').click();
  await planIs(/3 of 3 done$/);
  assert.deepEqual(asked(), ['plan', 'step 1', 'step 2', 'step 2', 'step 3']);
  assert.deepEqual(await planSteps(), ['done: Write chapter one', 'done: Write chapter two', 'done: Write chapter three']);
});

test('Continue after a failed step leaves one Step 2 of 3 question, and no request holds two user turns in a row', async () => {
  await fresh({ set: { planMode: true } });
  let broken = true;
  app.model.script(planner(breaks(2, () => broken)));
  await ui.say('Write a book in three chapters.');
  await planIs(/paused$/);
  assert.equal(await panel().locator('.plan-why').innerText(), 'Step 2 failed. Continue asks for it again.');
  broken = false;
  await planButton('Continue').click();
  await planIs(/3 of 3 done$/);
  assert.equal(await panel().locator('.plan-why').count(), 0);
  assert.deepEqual(await ui.page.locator('.msg-user.is-step').allInnerTexts(), ['Step 1 of 3: Write chapter one\nAbout the start', 'Step 2 of 3: Write chapter two', 'Step 3 of 3: Write chapter three']);
  assert.equal(await ui.page.locator('.msg-error').count(), 0);                       // the reply that failed made room for the new one
  for (const r of sent('chat')) {
    const roles = r.body.messages.map(m => m.role);
    assert.ok(roles.every((x, i) => i === 0 || x !== roles[i - 1]), `step ${stepOf(r)}: ${roles.join(', ')}`);
  }
  const theirs = await stored(c => c.plan && c.plan.state === 'done');
  assert.equal(theirs.messages.filter(m => m.planStep === 2).length, 1);
  assert.equal('why' in theirs.plan, false);
});

// A reply written out in the page itself, as the service would send it: here one that reaches the length limit.
const stream = events => ({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' },
  body: events.flat(Infinity).map(e => typeof e === 'string' ? e : `data: ${JSON.stringify(e)}\n\n`).join('') });

test('a step cut off at the length limit pauses the plan, and Continue asks for that step again', async () => {
  await fresh({ set: { planMode: true } });
  app.model.script(planner());
  let cut = 0;      // the first request for step 2 is answered in the page, and does not reach the pretend models
  const handler = route => { let b = null; try { b = route.request().postDataJSON(); } catch {}
    if (cut || !b || !/Do only step 2 now/.test(bodyTold(b))) return route.fallback();
    cut++; return route.fulfill(stream(A.said('Half of step 2.', 'max_tokens'))); };
  await ui.page.route(MODEL, handler);
  try {
    await ui.say('Write a book in three chapters.');
    await planIs(/paused$/);
    assert.equal(cut, 1);
    assert.equal(await planLine(), 'Three chapters · 1 of 3 done · paused');
    assert.deepEqual(await planSteps(), ['done: Write chapter one', 'todo: Write chapter two', 'todo: Write chapter three']);
    assert.equal(await panel().locator('.plan-why').innerText(), 'Step 2 reached the length limit and was cut off. Continue asks for it again.');
    assert.deepEqual(await planButtons(), ['Continue', 'Edit steps', 'Stop plan']);
    assert.match(await answer().locator('.msg-note').innerText(), /reached the length limit and was cut off/);
    assert.deepEqual(asked(), ['plan', 'step 1']);
    await planButton('Continue').click();
    await planIs(/3 of 3 done$/);
    assert.deepEqual(asked(), ['plan', 'step 1', 'step 2', 'step 3']);
    assert.equal(sent('chat')[1].said, 'Step 2 of 3: Write chapter two');
    // the step was asked once more, and what was cut off stays as the first version of its reply
    assert.equal(await ui.page.locator('.msg-user.is-step').count(), 3);
    const theirs = await stored(c => c.plan && c.plan.state === 'done');
    const reply = theirs.messages[theirs.messages.findIndex(m => m.planStep === 2) + 1];
    assert.deepEqual(reply.versions.map(v => textOf(v[0].content)), ['Half of step 2.', 'Result of step 2.']);
    assert.deepEqual(sent('chat').map(r => r.body.messages.map(m => m.role).slice(-2)), [['assistant', 'user'], ['assistant', 'user'], ['assistant', 'user']]);
  } finally { await ui.page.unroute(MODEL, handler); }
});

test('a failed step that works on Retry counts as done', async () => {
  await fresh({ set: { planMode: true } });
  let broken = true;
  app.model.script(planner(breaks(2, () => broken)));
  await ui.say('Write a book in three chapters.');
  await planIs(/paused$/);
  broken = false;
  await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  await ui.reply(/Result of step 2\./);
  assert.equal((await planSteps())[1], 'done: Write chapter two');
});

test('Retry under the reply of a step asks for that step again', async () => {
  await fresh({ set: { planMode: true } });
  app.model.script(planner());
  await ui.say('Write a book in three chapters.');
  await planIs(/3 of 3 done$/);
  app.model.requests.length = 0;
  await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  assert.match(await ui.reply(/2\/2/), /^Result of step 3\./);
  assert.deepEqual(asked(), ['step 3']);
  assert.equal(app.model.requests[0].said, 'Step 3 of 3: Write chapter three');
  assert.ok(noteOf(app.model.requests[0]).includes('3. Write chapter three [now]'));
  assert.equal(await planLine(), 'Three chapters · 3 of 3 done');
});

test('the steps can be changed halfway: what is done stays done', async () => {
  await fresh({ set: { planMode: true } });
  let broken = true;
  app.model.script(planner(breaks(2, () => broken)));
  await ui.say('Write a book in three chapters.');
  await planIs(/paused$/);
  broken = false;
  await planButton('Edit steps').click();
  await ui.page.fill('#ed-steps', 'Write chapter one — About the start\nWrite chapter two, but shorter\nWrite chapter three\nWrite the index');
  await ui.page.click('#edSave');
  assert.equal(await planLine(), 'Three chapters · 1 of 4 done · paused');
  assert.deepEqual(await planSteps(), ['done: Write chapter one', 'todo: Write chapter two, but shorter', 'todo: Write chapter three', 'todo: Write the index']);
  app.model.requests.length = 0;
  await planButton('Continue').click();
  await planIs(/4 of 4 done$/);
  assert.deepEqual(asked(), ['step 2', 'step 3', 'step 4']);
  assert.equal(app.model.requests[0].said, 'Step 2 of 4: Write chapter two, but shorter');
});

test('steps changed in the editor are kept when a new copy of the chat came from the server meanwhile', async () => {
  await fresh({ set: { planMode: true, planReview: true } });
  app.model.script(planner());
  await ui.say('Write a book in three chapters.');
  await planIs(/not started$/);
  await planButton('Edit steps').click();
  await ui.page.fill('#ed-steps', 'Write chapter one — About the start\nWrite chapter two\nWrite chapter three\nWrite the index');
  // while the editor is open another device renames the chat: its copy waits, as the chat is busy (SYNC-DESIGN 5.7), and
  // is merged with what the editor saved once it closes (sync-probe.js anew)
  assert.equal(await probe.anew(app, ui, { chat: await ui.sl(() => window.__sl.current().id), title: 'A book, named on the phone' }, { ms: 4000 }), false);
  await ui.page.click('#edSave');
  assert.equal(await planLine(), 'Three chapters · 0 of 4 done · not started');
  assert.deepEqual(await planSteps(), ['todo: Write chapter one', 'todo: Write chapter two', 'todo: Write chapter three', 'todo: Write the index']);
  const theirs = await stored(c => c.plan && c.plan.steps.length === 4 && c.title === 'A book, named on the phone');
  assert.equal(theirs.plan.steps[3].title, 'Write the index');
  assert.match(textOf(theirs.messages.find(m => m.planMsg).content), /4\. Write the index$/);
});

test('the plan pauses after the step at hand when asked, and goes on with Keep going or Continue', async () => {
  await fresh({ set: { planMode: true } });
  app.model.script(planner());
  const gate = await hold(b => /Do only step 1 now/.test(bodyTold(b)));
  await ui.say('Write a book in three chapters.');
  await until(() => gate.count() === 1, 'step 1 to be asked');
  assert.equal(await planLine(), 'Three chapters · 0 of 3 done');
  assert.deepEqual(await planSteps(), ['running: Write chapter one', 'todo: Write chapter two', 'todo: Write chapter three']);
  assert.deepEqual(await planButtons(), ['Pause after this step']);
  await planButton('Pause after this step').click();
  assert.equal(await toast(), 'The plan pauses when this step is finished');
  assert.equal(await planLine(), 'Three chapters · 0 of 3 done · pausing after this step');
  assert.deepEqual(await planButtons(), ['Keep going']);
  await planButton('Keep going').click();                                               // changed my mind
  assert.equal(await planLine(), 'Three chapters · 0 of 3 done');
  await planButton('Pause after this step').click();
  await gate.release();
  await planIs(/1 of 3 done · paused$/);
  assert.deepEqual(asked(), ['plan', 'step 1']);
  assert.deepEqual(await planButtons(), ['Continue', 'Edit steps', 'Stop plan']);
  await planButton('Continue').click();
  await planIs(/3 of 3 done$/);
  assert.deepEqual(asked(), ['plan', 'step 1', 'step 2', 'step 3']);
});

test('stopping the reply of a step pauses the plan with that step still to do, and Stop plan ends it', async () => {
  await fresh({ set: { planMode: true } });
  app.model.script(planner());
  const gate = await hold(b => /Do only step 2 now/.test(bodyTold(b)));
  await ui.say('Write a book in three chapters.');
  await until(() => gate.count() === 1, 'step 2 to be asked');
  await ui.page.click('#send');
  await ui.reply(/You stopped this reply/);
  await gate.drop();
  await planIs(/1 of 3 done · paused$/);
  assert.deepEqual(await planSteps(), ['done: Write chapter one', 'todo: Write chapter two', 'todo: Write chapter three']);
  assert.deepEqual(asked(), ['plan', 'step 1']);
  await planButton('Stop plan').click();
  assert.equal(await panel().isHidden(), true);
  assert.equal(await ui.sl(() => 'plan' in window.__sl.current()), false);
});

test('a step stopped after some of its text came keeps that text as an earlier version when Continue asks for it again', async () => {
  await fresh({ set: { planMode: true } });
  // the first answer to step 2 comes a word at a time, so that it can be stopped halfway
  const slow = { text: 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau.', slow: true };
  let first = true;
  app.model.script(planner(r => stepOf(r) === 2 && r.stream && first ? (first = false, slow) : null));
  await ui.say('Write a book in three chapters.');
  await ui.page.waitForFunction(() => /gamma delta epsilon/.test(document.querySelector('#thread').innerText));
  await ui.page.click('#send');
  await planIs(/1 of 3 done · paused$/);
  assert.equal(await panel().locator('.plan-why').innerText(), 'Step 2 was stopped. Continue asks for it again.');
  await planButton('Continue').click();
  await planIs(/3 of 3 done$/);
  assert.deepEqual(asked(), ['plan', 'step 1', 'step 2', 'step 2', 'step 3']);
  // the step was asked once more, and what came before the stop is the first version of its reply
  assert.equal(await ui.page.locator('.msg-user.is-step').count(), 3);
  const theirs = await stored(c => c.plan && c.plan.state === 'done');
  const reply = theirs.messages[theirs.messages.findIndex(m => m.planStep === 2) + 1];
  const texts = reply.versions.map(v => textOf(v[0].content));
  assert.equal(texts.length, 2);
  assert.match(texts[0], /^Alpha beta gamma delta epsilon/);
  assert.equal(texts[1], 'Result of step 2.');
  assert.equal(reply.versions[0][0].stopped, true);
  for (const r of sent('chat')) {
    const roles = r.body.messages.map(m => m.role);
    assert.ok(roles.every((x, i) => i === 0 || x !== roles[i - 1]), `step ${stepOf(r)}: ${roles.join(', ')}`);
  }
});

test('a paused plan is kept: it is on the server, and still there when the page is loaded again', async () => {
  await fresh({ set: { planMode: true } });
  let broken = true;
  app.model.script(planner(breaks(2, () => broken)));
  await ui.say('Write a saga in three chapters.');                                      // a chat with a name of its own, to find it again in the list
  await planIs(/1 of 3 done · paused$/);
  const theirs = await stored(c => c.plan && c.plan.state === 'paused');
  assert.deepEqual(theirs.plan.steps.map(s => s.status), ['done', 'failed', 'todo']);
  await ui.reload();
  await ui.page.locator('#chatList .chat-item', { hasText: 'Write a saga in three chapters.' }).click();
  await planIs(/1 of 3 done · paused$/);
  assert.deepEqual(await planSteps(), ['done: Write chapter one', 'failed: Write chapter two', 'todo: Write chapter three']);
  broken = false;
  await planButton('Continue').click();
  await planIs(/3 of 3 done$/);
});

test('a finished step stays finished when the page is loaded again during the next one', async () => {
  await fresh({ set: { planMode: true } });
  app.model.script(planner());
  const gate = await hold(b => /Do only step 3 now/.test(bodyTold(b)));
  await ui.say('Write a trilogy in three chapters.');
  await until(() => gate.count() === 1, 'step 3 to be asked');
  await ui.reload();
  await gate.drop();
  await ui.page.locator('#chatList .chat-item', { hasText: 'Write a trilogy in three chapters.' }).click();
  await planIs(/paused$/);
  assert.deepEqual((await planSteps()).slice(0, 2), ['done: Write chapter one', 'done: Write chapter two']);
});

test('a long plan folds the steps that are done', async () => {
  await fresh({ set: { planMode: true } });
  app.model.script(planner(null, { title: 'Six parts', steps: [1, 2, 3, 4, 5, 6].map(n => ({ title: 'Part ' + n })) }));
  await ui.say('Write six parts.');
  await planIs(/6 of 6 done$/);
  assert.deepEqual(await planSteps(), ['done: Part 5', 'done: Part 6']);
  const fold = panel().locator('.plan-more');
  assert.equal(await fold.innerText(), '4 earlier steps');
  await fold.click();
  assert.deepEqual(await planSteps(), [1, 2, 3, 4, 5, 6].map(n => 'done: Part ' + n));
  assert.equal(await fold.innerText(), 'Fold finished steps');
  await fold.click();
  assert.equal((await planSteps()).length, 2);
});

test('every step of a plan is discussed by the agents, and no second answer is asked for a step', async () => {
  await fresh({ set: { planMode: true, council: { on: true, rounds: 1 }, compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(planner(r => agentOf(r) ? { text: `${agentOf(r)} thinks first.` } : null));
  await ui.say('Write a book in three chapters.');
  await planIs(/3 of 3 done$/);
  assert.deepEqual(asked(), ['plan', ...[1, 2, 3].flatMap(n => ['agent', 'agent', 'agent', 'step ' + n])]);
  assert.equal(sent('agent')[3].said, 'Step 2 of 3: Write chapter two');               // the agents discuss the step at hand
  assert.equal(await ui.page.locator('.cmp').count(), 0);
});

// The line above Start or Continue says what the steps still to do ask: a request for each step, and with Multi-agent on
// one more for every agent in every round. A screen reader hears it with the button.
const planCost = () => panel().locator('.plan-cost').innerText();
test('Start says what the steps will ask, and they ask just that: 3 steps with 3 agents in 2 rounds are 21 requests, 22 with the plan', async () => {
  await fresh({ set: { planMode: true, planReview: true, council: { on: true, rounds: 2 } } });
  app.model.script(planner(r => agentOf(r) ? { text: `${agentOf(r)} thinks.` } : null));
  await ui.say('Write a book in three chapters.');
  await planIs(/not started$/);
  assert.deepEqual(asked(), ['plan']);
  assert.equal(await planCost(), '3 steps to do: 21 requests (7 a step, with Multi-agent).');
  assert.equal(await planButton('Start').getAttribute('aria-describedby'), 'planCost');
  // the line follows Multi-agent at once, though nothing else draws the panel when it is switched in its menu
  await plus('Multi-agent', 'Multi-agent discussion'); await shut();
  assert.equal(await planCost(), '3 steps to do: 3 requests.');
  await plus('Multi-agent', 'Multi-agent discussion'); await shut();
  assert.equal(await planCost(), '3 steps to do: 21 requests (7 a step, with Multi-agent).');
  assert.deepEqual(await planButtons(), ['Start', 'Edit steps', 'Cancel']);
  await planButton('Start').click();
  await planIs(/3 of 3 done$/);
  assert.equal(app.model.requests.length, 22);
  assert.deepEqual(asked(), ['plan', ...[1, 2, 3].flatMap(n => [...Array(6).fill('agent'), 'step ' + n])]);
  assert.equal(await panel().locator('.plan-cost').count(), 0);                         // nothing is left to ask
});

test('Continue says what the steps still to do will cost, by what the finished steps cost', async () => {
  for (const local of [false, true]) {
    await fresh({ local, set: { planMode: true } });
    if (local) await ui.use('local', 'local-test-model');
    let broken = true;
    // A million tokens in and a tenth of that out: with Claude Sonnet 5 at $2 and $10 a million, $3.00 a step.
    app.model.script(planner(r => breaks(2, () => broken)(r) || (stepOf(r) && r.stream ? { text: `Result of step ${stepOf(r)}.`, usage: { in: 1000000, out: 100000 } } : null)));
    await ui.say('Write a book in three chapters.');
    await planIs(/1 of 3 done · paused$/);
    // on this computer nothing is said of a price, as it costs nothing
    assert.equal(await planCost(), local ? '2 steps to do: 2 requests.' : '2 steps to do: 2 requests, about $6.00.', local ? 'local' : 'Claude');
    assert.equal(await planButton('Continue').getAttribute('aria-describedby'), 'planWhy planCost');
    assert.equal(await panel().locator('.plan-why#planWhy').innerText(), 'Step 2 failed. Continue asks for it again.');
    broken = false;
    await planButton('Continue').click();
    await planIs(/3 of 3 done$/);
  }
});

test('the menus say what a plan and a discussion ask', async () => {
  const note = () => ui.page.locator('.menu .menu-note').innerText();
  await fresh();
  await plus('Work plan');
  assert.match(await note(), /a plan of 10 steps costs about 11 requests\./);
  await shut();
  await fresh({ set: { council: { on: true, rounds: 2 } } });
  await plus('Work plan');
  assert.match(await note(), /a plan of 10 steps costs about 71 requests, as Multi-agent discusses every step\./);
  await shut();
  await fresh({ set: { planMode: true } });
  await plus('Multi-agent');
  assert.match(await note(), /With Work plan on, every step is discussed too: a plan of 10 steps costs about 71 requests\./);
  await shut();
  await fresh({ set: { planMode: false } });
  await plus('Multi-agent');
  assert.doesNotMatch(await note(), /With Work plan on/);
  await shut();
});

// A run of a plan (from Send, Start or Continue) pauses before it would ask more requests than the limit of Settings ›
// Modes › Work plan, and before a step while this month's costs are over the budget of Usage & costs. The first step of
// a run always goes, so Continue goes on.
const agentsAnswer = r => agentOf(r) ? { text: `${agentOf(r)} thinks first.` } : null;
const stepQuestions = () => ui.page.locator('.msg-user.is-step');
const LIMIT_WHY = 'Paused after 9 requests, at your limit of 10 (Settings › Modes › Work plan). Continue goes on with step 3.';
test('a plan pauses before it passes the request limit, says so, and Continue goes on with the next step', async () => {
  await fresh({ set: { planMode: true, planLimit: 10, council: { on: true, rounds: 1 } } });
  app.model.script(planner(agentsAnswer));
  await ui.say('Write a book in three chapters.');
  await planIs(/2 of 3 done · paused$/);
  // the plan and two steps of 4 make 9: a third step would make 13
  assert.deepEqual(asked(), ['plan', 'agent', 'agent', 'agent', 'step 1', 'agent', 'agent', 'agent', 'step 2']);
  assert.equal(await panel().locator('.plan-why').innerText(), LIMIT_WHY);
  assert.equal(await toast(), 'Work plan paused at your limit of 10 requests');
  assert.deepEqual(await planSteps(), ['done: Write chapter one', 'done: Write chapter two', 'todo: Write chapter three']);
  assert.equal(await stepQuestions().count(), 2, 'nothing of step 3 was asked or written');
  assert.equal(await planCost(), '1 step to do: 4 requests (4 a step, with Multi-agent).');
  assert.equal(await planButton('Continue').getAttribute('aria-describedby'), 'planWhy planCost');
  await planButton('Continue').click();
  await planIs(/3 of 3 done$/);
  assert.deepEqual(asked().slice(9), ['agent', 'agent', 'agent', 'step 3']);
  assert.equal(await stepQuestions().count(), 3);
  assert.equal('why' in (await stored(c => c.plan && c.plan.state === 'done')).plan, false);
});

test('Edit steps during a pause takes its note away, and Continue goes on with the first step not done', async () => {
  await fresh({ set: { planMode: true, planLimit: 10, council: { on: true, rounds: 1 } } });
  app.model.script(planner(agentsAnswer));
  await ui.say('Write a book in three chapters.');
  await planIs(/2 of 3 done · paused$/);
  assert.equal(await panel().locator('.plan-why').innerText(), LIMIT_WHY);
  await planButton('Edit steps').click();
  const was = await ui.page.inputValue('#ed-steps');
  assert.equal(was, 'Write chapter one — About the start\nWrite chapter two\nWrite chapter three');
  await ui.page.fill('#ed-steps', was + '\nWrite an epilogue');
  await ui.page.click('#edSave');
  await planIs(/2 of 4 done · paused$/);
  // the step the note named may be another one after an edit
  assert.equal(await panel().locator('.plan-why').count(), 0);
  assert.equal(await planCost(), '2 steps to do: 8 requests (4 a step, with Multi-agent).');
  assert.equal(await planButton('Continue').getAttribute('aria-describedby'), 'planCost');
  await planButton('Continue').click();
  await planIs(/4 of 4 done$/);
  assert.deepEqual(asked().slice(9), ['agent', 'agent', 'agent', 'step 3', 'agent', 'agent', 'agent', 'step 4']);
});

test('Start of a plan larger than the limit says where it pauses, and each Continue goes as far as the limit', async () => {
  await fresh({ set: { planMode: true, planReview: true, planLimit: 10 } });
  app.model.script(planner(agentsAnswer, { title: 'Six parts', steps: [1, 2, 3, 4, 5, 6].map(n => ({ title: 'Part ' + n })) }));
  await ui.say('Write six parts.');
  await planIs(/0 of 6 done · not started$/);
  assert.equal(await planCost(), '6 steps to do: 6 requests.');
  await ui.sl(() => { const sl = window.__sl; Object.assign(sl.S.council, { on: true, rounds: 1 }); sl.saveSettings(); sl.renderAll(); });
  assert.equal(await planCost(), '6 steps to do: 24 requests (4 a step, with Multi-agent). It pauses after 2 steps (8 requests), at your limit of 10.');
  await planButton('Start').click();
  await planIs(/2 of 6 done · paused$/);
  // (with the price the two steps done tell, whatever the small replies of the pretend models come to)
  assert.match(await planCost(), /^4 steps to do: 16 requests \(4 a step, with Multi-agent\)(, about \$[\d.]+)?\. It pauses after 2 steps \(8 requests\), at your limit of 10\.$/);
  await planButton('Continue').click();
  await planIs(/4 of 6 done · paused$/);
  await planButton('Continue').click();
  await planIs(/6 of 6 done$/);
  assert.equal(app.model.requests.length, 25);
  assert.deepEqual(asked().filter(k => k !== 'agent'), ['plan', 'step 1', 'step 2', 'step 3', 'step 4', 'step 5', 'step 6']);
});

test('a step asked again after a busy service counts once', async () => {
  await fresh({ set: { planMode: true, planLimit: 10, council: { on: true, rounds: 1 } } });
  app.model.script(planner(agentsAnswer));
  let busy = 0;      // the first request for the answer of step 1 is answered in the page, and does not reach the pretend models
  const handler = route => { let b = null; try { b = route.request().postDataJSON(); } catch {}
    if (busy || !b || !/Do only step 1 now/.test(bodyTold(b))) return route.fallback();
    busy++;
    return route.fulfill({ status: 529, headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'retry-after', 'retry-after': '0', 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }) }); };
  await ui.page.route(MODEL, handler);
  try {
    await ui.say('Write a book in three chapters.');
    await planIs(/2 of 3 done · paused$/);
    assert.equal(busy, 1);
    // the reply to step 1 waited and asked again, inside the one ask of its step
    const labels = await ui.sl(() => { const ms = window.__sl.current().messages; return (ms[ms.findIndex(m => m.planStep === 1) + 1].steps || []).map(st => st.label); });
    assert.ok(labels.includes('The service is busy, trying again'), labels.join(', '));
    assert.equal(await panel().locator('.plan-why').innerText(), LIMIT_WHY);
    assert.deepEqual(asked(), ['plan', 'agent', 'agent', 'agent', 'step 1', 'agent', 'agent', 'agent', 'step 2']);
  } finally { await ui.page.unroute(MODEL, handler); }
});

test('a plan pauses when this month is over the budget, and each Continue asks one step', async () => {
  // today as Usage & costs counts it (features/costs.js dayKey): the date of the page, where it is
  const day = await ui.sl(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  // $2.00 this month (a million tokens in at $2 a million), over a budget of $1.00. Send asked and warned today already,
  // so neither its question nor the daily toast comes.
  const spend = { budget: 1, asked: day, warned: day, days: { [day]: { 'anthropic::claude-sonnet-5': { in: 1000000, out: 0, n: 1 } } } };
  await fresh({ set: { planMode: true, spend } });
  app.model.script(planner());
  await ui.say('Write a book in three chapters.');
  await planIs(/1 of 3 done · paused$/);
  assert.deepEqual(asked(), ['plan', 'step 1']);
  assert.equal(await panel().locator('.plan-why').innerText(), "Paused: this month's costs, $2.00, are over your budget of $1.00 (Usage & costs). Continue goes on with step 2.");
  assert.equal(await toast(), 'Work plan paused: this month is over your budget');
  assert.ok((await planCost()).endsWith(" This month's costs are over your budget, so it pauses after each step."), await planCost());
  await planButton('Continue').click();
  await planIs(/2 of 3 done · paused$/);
  assert.deepEqual(asked(), ['plan', 'step 1', 'step 2']);
  // with a budget the month is not over, Continue goes on to the end
  await ui.sl(() => { const sl = window.__sl; sl.S.spend.budget = 100; sl.saveSettings(); });
  await planButton('Continue').click();
  await planIs(/3 of 3 done$/);
  assert.deepEqual(asked(), ['plan', 'step 1', 'step 2', 'step 3']);
  // a chat model on this computer costs nothing and is not paused for the budget, as Send asks nothing for it either
  await fresh({ local: true, set: { planMode: true, spend } });
  await ui.use('local', 'local-test-model');
  app.model.script(planner());
  await ui.say('Write a book in three chapters.');
  await planIs(/3 of 3 done$/);
  assert.deepEqual(asked(), ['plan', 'step 1', 'step 2', 'step 3']);
});

// A step whose answer runs commands asks its model once more for every round of them, each time with the whole
// conversation. The run counts those rounds once the step is done, and reckons the next step to ask as much, so that it
// still pauses at its limit. The commands are answered here, as a computer would answer them.
test('a step whose answer runs commands counts a request for every round of them, and the plan pauses at its limit', async () => {
  await fresh({ set: { planMode: true, planReview: true, planLimit: 10, sandbox: { on: true } } });
  const ran = [], computer = async route => { const b = route.request().postDataJSON(); ran.push(b.command);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ exit: 0, stdout: `ran: ${b.command}\n`, stderr: '', ms: 12, gen: 'g1', up: 'u1' }) }); };
  await ui.page.route('**/api/sandbox/run', computer);
  try {
    // the answer of every step runs a command in three rounds, one after the other, and then answers: four requests
    let round = 0;
    app.model.script(planner(r => {
      if (!r.stream || kind(r) !== 'chat') return null;
      round = stepOf(r) ? 1 : round + 1;
      return round <= 3 ? { tools: [{ name: 'run_command', input: { command: 'echo round ' + round, timeout_seconds: 60 } }] } : { text: 'Result of this step.' };
    }, { title: 'Four parts', steps: [1, 2, 3, 4].map(n => ({ title: 'Part ' + n })) }));
    await ui.say('Write four parts.');
    await planIs(/0 of 4 done · not started$/);
    assert.equal(await planCost(), '4 steps to do: 4 requests.', 'what a step runs is not known before it runs');
    await planButton('Start').click();
    await planIs(/(· paused|4 of 4 done)$/);
    // two steps of four requests make 8: a third step, reckoned to ask as much, would make 12
    assert.equal(await planLine(), 'Four parts · 2 of 4 done · paused');
    assert.deepEqual(asked(), ['plan', 'step 1', 'chat', 'chat', 'chat', 'step 2', 'chat', 'chat', 'chat']);
    assert.equal(ran.length, 6);
    assert.equal(await panel().locator('.plan-why').innerText(), 'Paused after 8 requests, at your limit of 10 (Settings › Modes › Work plan). Continue goes on with step 3.');
    await planButton('Continue').click();
    await planIs(/4 of 4 done$/);
    assert.equal(asked().length, 17);
    assert.equal(ran.length, 12);
  } finally { await ui.page.unroute('**/api/sandbox/run', computer); }
  // the line cannot know the rounds before a step runs: the note of + › Work plan says how they count
  await plus('Work plan');
  assert.ok((await ui.page.locator('.menu .menu-note').innerText()).includes(' A step that runs commands asks once more for each round of them. '), 'the note of + › Work plan says so');
  await shut();
});

// After the first answer of a chat that has no name yet, Sleutel asks the small model of its service for one. That
// request goes with the first step of a run (from Send, Start or Continue): the line above Start says so, and the run
// counts it.
test('the request that names a new chat counts too: Start says so, and the plan pauses at its limit', async () => {
  await fresh({ set: { planMode: true, planReview: true, autoTitle: true, planLimit: 10 } });
  app.model.script(planner(null, { title: 'Twelve parts', steps: Array.from({ length: 12 }, (_, i) => ({ title: 'Part ' + (i + 1) })) }));
  await ui.say('Write twelve parts.');
  await planIs(/0 of 12 done · not started$/);
  assert.equal(await planCost(), '12 steps to do: 13 requests (one to name the chat). It pauses after 9 steps (10 requests), at your limit of 10.');
  await planButton('Start').click();
  await planIs(/(· paused|12 of 12 done)$/);
  assert.equal(await planLine(), 'Twelve parts · 9 of 12 done · paused');
  // the name is asked while the next step goes, so where it comes among the steps may differ
  assert.deepEqual(asked().filter(k => k !== 'title'), ['plan', ...Array.from({ length: 9 }, (_, i) => 'step ' + (i + 1))]);
  assert.equal(sent('title').length, 1);
  assert.equal(await panel().locator('.plan-why').innerText(), 'Paused after 10 requests, at your limit of 10 (Settings › Modes › Work plan). Continue goes on with step 10.');
  // the chat has its name now: the steps left are counted alone
  assert.match(await planCost(), /^3 steps to do: 3 requests(, about \$[\d.]+)?\.$/);
  await planButton('Continue').click();
  await planIs(/12 of 12 done$/);
  assert.equal(sent('title').length, 1);
});

// More than five agents can come together: two devices that each add a fifth to four merge their lists. Five of them
// take part (runCouncil), and both notes that say what a plan asks count those five.
test('with six agents the menus count the five that take part', async () => {
  const note = () => ui.page.locator('.menu .menu-note').innerText();
  const six = Array.from({ length: 6 }, (_, i) => ({ id: 'six' + i, name: 'Agent ' + (i + 1), role: `Think as number ${i + 1}.`, model: '' }));
  await fresh({ set: { planMode: true, council: { on: true, rounds: 2, agents: six } } });
  await plus('Multi-agent');
  assert.match(await note(), /With Work plan on, every step is discussed too: a plan of 10 steps costs about 111 requests\./);
  await shut();
  await fresh({ set: { planMode: true, council: { on: true, rounds: 2, agents: six } } });
  await plus('Work plan');
  assert.match(await note(), /a plan of 10 steps costs about 111 requests, as Multi-agent discusses every step\./);
  await shut();
});

// What one question costs is counted the same way: the five agents that take part, two rounds each, and the final
// answer, in the note of + › Multi-agent and in its row in Settings. With six agents listed above it, both say first that
// only five take part, so that the sum reads right.
test('with six agents one question costs what the five that take part ask, in the menu and in Settings', async () => {
  const six = Array.from({ length: 6 }, (_, i) => ({ id: 'six' + i, name: 'Agent ' + (i + 1), role: `Think as number ${i + 1}.`, model: '' }));
  await fresh({ set: { council: { on: true, rounds: 2, agents: six } } });
  await plus('Multi-agent');
  assert.match(await ui.page.locator('.menu .menu-note').innerText(), /^Only the first 5 agents take part\. Each agent makes its own request in every round, so one question costs about 11 requests\. /);
  await item('Settings').click();
  await ui.page.waitForFunction(() => document.getElementById('settings').open);
  assert.equal(await ui.page.locator('#setCouncil [data-row="councilOn"] .set-row-desc').innerText(), 'Several agents discuss, then one final answer. Only the first 5 agents take part. About 11 requests per question; agents on your computer cost nothing.');
  await ui.sl(() => document.getElementById('setClose').click());
  await ui.page.waitForFunction(() => !document.getElementById('settings').open);
});

// A step is never cut short, and the rounds of commands of its answer are known only once it is done: the run reckons
// the next step to ask as much as the step before. A step that runs more rounds than that takes the run past its limit,
// and the plan then says it passed the limit and why: in the pause, or in the toast when the plan finishes.
test('a step that runs more rounds of commands than the one before can take a run past its limit, and the plan says so', async () => {
  await fresh({ set: { planMode: true, planReview: true, planLimit: 10, sandbox: { on: true } } });
  const ran = [], computer = async route => { const b = route.request().postDataJSON(); ran.push(b.command);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ exit: 0, stdout: `ran: ${b.command}\n`, stderr: '', ms: 12, gen: 'g1', up: 'u1' }) }); };
  await ui.page.route('**/api/sandbox/run', computer);
  try {
    // the answer of step 3 runs a command in 8 rounds, one after the other, and that of step 5 in 9; the others run none
    const rounds = [0, 0, 8, 0, 9];
    let at = 0, round = 0;
    app.model.script(planner(r => {
      if (!r.stream || kind(r) !== 'chat') return null;
      if (stepOf(r)) { at = stepOf(r); round = 0; }
      return round < rounds[at - 1] ? { tools: [{ name: 'run_command', input: { command: `echo step ${at} round ${++round}`, timeout_seconds: 60 } }] } : { text: 'Result of this step.' };
    }, { title: 'Five parts', steps: [1, 2, 3, 4, 5].map(n => ({ title: 'Part ' + n })) }));
    await ui.say('Write five parts.');
    await planIs(/0 of 5 done · not started$/);
    await planButton('Start').click();
    await planIs(/(· paused|5 of 5 done)$/);
    // steps 1 and 2 ask one each; step 3, reckoned to ask one as well, asks 9: 11, past the limit of 10
    assert.equal(await planLine(), 'Five parts · 3 of 5 done · paused');
    assert.deepEqual(asked(), ['plan', 'step 1', 'step 2', 'step 3', ...Array(8).fill('chat')]);
    assert.equal(ran.length, 8);
    assert.equal(await panel().locator('.plan-why').innerText(), 'Paused after 11 requests, past your limit of 10, as a step ran commands (Settings › Modes › Work plan). Continue goes on with step 4.');
    assert.equal(await toast(), 'Work plan paused after 11 requests, past your limit of 10');
    // Continue: step 4 asks one, and step 5, reckoned from it to ask one too, asks 10: the plan finishes past the limit
    await planButton('Continue').click();
    await planIs(/(· paused|5 of 5 done)$/);
    assert.equal(await planLine(), 'Five parts · 5 of 5 done');
    assert.deepEqual(asked().slice(12), ['step 4', 'step 5', ...Array(9).fill('chat')]);
    assert.equal(ran.length, 17);
    assert.equal(await toast(), 'Work plan finished: 5 steps. Its last run asked 11 requests, past your limit of 10, as a step ran commands');
  } finally { await ui.page.unroute('**/api/sandbox/run', computer); }
});

// The first step of a run always goes, so that Continue always goes on: one that alone asks more than the limit (here 4
// agents in 3 rounds, 13 requests) takes the run past it. Start says so, and so does the pause.
test('a step that alone asks more than the limit goes all the same, and the plan says it passes the limit', async () => {
  const four = Array.from({ length: 4 }, (_, i) => ({ id: 'four' + i, name: 'Agent ' + (i + 1), role: `Think as number ${i + 1}.`, model: '' }));
  await fresh({ set: { planMode: true, planReview: true, planLimit: 10, council: { on: true, rounds: 3, agents: four } } });
  app.model.script(planner(agentsAnswer));
  await ui.say('Write a book in three chapters.');
  await planIs(/0 of 3 done · not started$/);
  assert.equal(await planCost(), '3 steps to do: 39 requests (13 a step, with Multi-agent). It pauses after 1 step (13 requests), past your limit of 10, as the first step of a run always goes.');
  await planButton('Start').click();
  await planIs(/1 of 3 done · paused$/);
  assert.deepEqual(asked().filter(k => k !== 'agent'), ['plan', 'step 1']);
  assert.equal(sent('agent').length, 12);
  assert.equal(await panel().locator('.plan-why').innerText(), 'Paused after 13 requests, past your limit of 10, as the first step of a run always goes (Settings › Modes › Work plan). Continue goes on with step 2.');
  assert.equal(await toast(), 'Work plan paused after 13 requests, past your limit of 10');
});

test('/plan, /agents and /compare in the message box switch those on and off', async () => {
  await fresh({ set: { compare: { on: false, models: ['anthropic::claude-haiku-5-5'] } } });     // a model to compare with is chosen already
  // The list of commands closes itself a moment after the message box lost the focus, which for a test can be
  // just now: then the command is typed again.
  const pick = word => ui.page.locator('#slash button', { hasText: '/' + word });
  const slash = word => until(async () => { await ui.page.fill('#input', '/' + word); return pick(word).click({ timeout: 500 }).then(() => true, () => false); }, 'the list of commands with /' + word);
  await slash('plan');
  assert.equal(await toast(), 'Work plan on'); assert.deepEqual(await pills(), ['Work plan']);
  await slash('agents');
  assert.equal(await toast(), 'Multi-agent on'); assert.deepEqual(await pills(), ['Work plan', '3 agents']);
  await slash('compare');
  assert.equal(await toast(), 'Compare models on'); assert.deepEqual(await pills(), ['Work plan', '3 agents', 'Compare']);
  await slash('plan'); await slash('agents'); await slash('compare');
  assert.equal(await toast(), 'Compare models off'); assert.deepEqual(await pills(), []);
  assert.equal(await ui.page.inputValue('#input'), '');
});

/* ================= comparing models ================= */
const twice = r => /A or B/.test(r.said) ? (kind(r) === 'second' ? { text: 'Haiku says **B**.' } : r.stream ? { text: 'Sonnet says A.' } : null) : null;

test('Compare models gives the same question to a second model and shows its answer next to the first', async () => {
  await fresh();
  await plus('Compare models');
  assert.equal(await ui.page.locator('.menu .menu-head').innerText(), 'Compare Claude Sonnet 5 with (up to 2)');
  await item('Claude Haiku 5.5').click();                                               // choosing a model also switches comparing on
  assert.equal(await item('Compare models').getAttribute('aria-checked'), 'true');
  await shut();
  assert.deepEqual(await pills(), ['Compare']);
  app.model.script(twice);
  await ui.say('Which is better, A or B?');
  assert.match(await ui.reply(/Sonnet says A\./), /^Sonnet says A\./);
  assert.deepEqual(asked().sort(), ['chat', 'second']);
  const [first] = sent('chat'), [second] = sent('second');
  assert.equal(first.body.model, 'claude-sonnet-5'); assert.equal(second.body.model, 'claude-haiku-5-5');
  assert.equal(second.stream, false); assert.equal(second.body.max_tokens, 8000);
  // the very same question: the instructions as text (the chat request sends them as a block, SEND step 4), the
  // messages without the cache markers of the chat request
  const unmarked = v => JSON.parse(JSON.stringify(v, (k, x) => k === 'cache_control' ? undefined : x));
  assert.equal(sysOf(second), sysOf(first)); assert.deepEqual(second.body.messages, unmarked(first.body.messages));
  const cmp = answer().locator('.cmp');
  assert.equal(await cmp.locator('.cmp-head').innerText(), 'Same question, other model');
  assert.equal(await cmp.locator('.cmp-name').innerText(), 'Claude Haiku 5.5');
  assert.equal(await cmp.locator('.cmp-body').innerText(), 'Haiku says B.');
  assert.equal(await cmp.locator('.cmp-body strong').innerText(), 'B');
  assert.deepEqual(await cmp.locator('.cmp-card button').allInnerTexts(), ['Use this answer', 'Copy']);
});

test('the second answer shows "Writing…" until it is there', async () => {
  await fresh({ set: { compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(twice);
  const gate = await hold(b => !b.stream && b.max_tokens === 8000);
  await ui.say('Which is better, A or B?');
  await ui.page.waitForFunction(() => /Writing…/.test((document.querySelector('.cmp-body') || {}).innerText || ''));
  assert.equal(await answer().locator('.prose').first().innerText(), 'Sonnet says A.');   // the first answer does not wait for the second
  assert.equal(await ui.page.locator('.cmp-card button').count(), 0);                   // nothing to choose yet
  await gate.release();
  await ui.reply(/Haiku says B\./);
  assert.deepEqual(await ui.page.locator('.cmp-card button').allInnerTexts(), ['Use this answer', 'Copy']);
});

test('choosing the other answer swaps the two, and the conversation goes on with the chosen one', async () => {
  await fresh({ set: { compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(twice);
  await ui.say('Which is better, A or B?');
  await ui.reply(/Sonnet says A\./);
  await ui.page.locator('.cmp-card button', { hasText: 'Use this answer' }).click();
  assert.equal(await toast(), 'Continuing with Claude Haiku 5.5');
  assert.equal(await answer().locator('.prose').first().innerText(), 'Haiku says B.');
  assert.equal(await answer().locator('.cmp-head').innerText(), 'Same question, other model');
  assert.equal(await answer().locator('.cmp-name').innerText(), 'Claude Sonnet 5');
  assert.equal(await answer().locator('.cmp-body').innerText(), 'Sonnet says A.');
  const theirs = await stored(c => c.messages.length === 2 && c.messages[1].model === 'claude-haiku-5-5');
  assert.equal(theirs.messages[1].content[0].text, 'Haiku says **B**.');
  assert.deepEqual(theirs.messages[1].compare.map(c => [c.model, c.text]), [['claude-sonnet-5', 'Sonnet says A.']]);
  await ui.page.click('#modes button[aria-label="Turn off Compare"]');
  await ui.say('say: Thanks.');
  await ui.reply(/Thanks\./);
  assert.deepEqual(app.model.requests[app.model.requests.length - 1].body.messages.map(m => textOf(m.content)), ['Which is better, A or B?', 'Haiku says **B**.', 'say: Thanks.']);
});

test('a compared model that fails says what went wrong and cannot be chosen', async () => {
  await fresh({ set: { keys: { openai: 'sk-test-openai' }, compare: { on: true, models: ['openai::gpt-6-sol', 'anthropic::claude-haiku-5-5'] } } });
  app.model.script(r => kind(r) !== 'second' ? (r.stream ? { text: 'First answer.' } : null) : r.provider === 'openai' ? { error: { status: 429, message: 'Slow down.' } } : { text: 'Second answer.' });
  await ui.say('Compare these.');
  await ui.reply(/First answer\./);
  assert.equal(await ui.page.locator('.cmp-head').innerText(), 'Same question, other models');
  assert.deepEqual(await ui.page.locator('.cmp-name').allInnerTexts(), ['gpt-6-sol · OpenAI', 'Claude Haiku 5.5']);
  const cards = ui.page.locator('.cmp-card');
  // A card has no Retry (nor any button): its words name none (chat/api.js withoutRetry).
  assert.equal(await cards.nth(0).locator('.cmp-body.is-err').innerText(), 'OpenAI is over a rate or spending limit of your key. Wait a minute. If it keeps happening, check the limits of your OpenAI account. Slow down.');
  assert.equal(await cards.nth(0).locator('button').count(), 0);
  assert.equal(await cards.nth(1).locator('.cmp-body').innerText(), 'Second answer.');
  assert.deepEqual(await cards.nth(1).locator('button').allInnerTexts(), ['Use this answer', 'Copy']);
  // the other service is asked in its own way
  const other = app.model.requests.find(r => r.provider === 'openai');
  assert.deepEqual([other.format, other.body.model, other.stream, other.said], ['chat', 'gpt-6-sol', false, 'Compare these.']);
});

// The first model fails, the second one answers.
const onlySecond = r => kind(r) === 'second' ? { text: 'Haiku says B.' } : r.stream && /A or B/.test(r.said) ? { error: { status: 500, message: 'Sonnet is out.' } } : null;

test('when the first model fails, the second answer can still be chosen', async () => {
  await fresh({ set: { compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(onlySecond);
  await ui.say('Which is better, A or B?');
  assert.match(await answer().locator('.msg-error').innerText(), /Anthropic's API had a problem/);
  await ui.page.locator('.cmp-card button', { hasText: 'Use this answer' }).click();
  assert.equal(await toast(), 'Continuing with Claude Haiku 5.5');
  assert.equal(await answer().locator('.prose').first().innerText(), 'Haiku says B.');
  assert.equal(await answer().locator('.msg-error').count(), 0);
  await ui.page.click('#modes button[aria-label="Turn off Compare"]');
  app.model.requests.length = 0;
  await ui.say('say: Thanks.');
  await ui.reply(/Thanks\./);
  assert.deepEqual(app.model.requests[0].body.messages.map(m => textOf(m.content)), ['Which is better, A or B?', 'Haiku says B.', 'say: Thanks.']);
});

test('the answer of a model that failed is not offered as a choice', async () => {
  await fresh({ set: { compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(onlySecond);
  await ui.say('Which is better, A or B?');
  await ui.page.locator('.cmp-card button', { hasText: 'Use this answer' }).click();
  assert.equal(await answer().locator('.prose').first().innerText(), 'Haiku says B.');
  assert.deepEqual(await ui.page.locator('.cmp-card:has(button)').allInnerTexts(), []);
  assert.match(await ui.page.locator('.cmp-card .cmp-body.is-err').innerText(), /Anthropic's API had a problem/);    // what happened to it is still said
});

test('a second answer that comes after a new copy of the chat came from the server lands in the chat', async () => {
  await fresh({ set: { compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(twice);
  const gate = await hold(b => !b.stream && b.max_tokens === 8000);
  await ui.say('Which is better, A or B?');
  await until(() => gate.count() === 1, 'the question for the second model');
  await ui.page.waitForSelector('#send[aria-label="Send message"]');
  assert.equal(await answer().locator('.prose').first().innerText(), 'Sonnet says A.');
  // another device renames the chat: its copy waits while the second answer is on its way, as the chat is busy
  // (SYNC-DESIGN 5.7), and is merged with the answer once it is there (sync-probe.js anew)
  assert.equal(await probe.anew(app, ui, { chat: await ui.sl(() => window.__sl.current().id), title: 'A or B, named on the phone' }, { ms: 4000 }), false);
  assert.match(await answer().locator('.cmp-body').innerText(), /Writing…/);           // still on its way
  await gate.release();
  await ui.reply(/Haiku says B\./);
  assert.deepEqual(await ui.page.locator('.cmp-card button').allInnerTexts(), ['Use this answer', 'Copy']);
  const theirs = await stored(c => c.messages[1] && c.messages[1].compare && !c.messages[1].compare[0].busy && c.title === 'A or B, named on the phone');
  assert.equal(theirs.messages[1].compare[0].text, 'Haiku says **B**.');
  await ui.page.locator('.cmp-card button', { hasText: 'Use this answer' }).click();
  assert.equal(await answer().locator('.prose').first().innerText(), 'Haiku says B.');
});

test('a second answer that was on its way when the page was loaded again says it stopped', async () => {
  await fresh({ set: { compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(twice);
  const gate = await hold(b => !b.stream && b.max_tokens === 8000);
  await ui.say('Reloaded: A or B?');
  await until(() => gate.count() === 1, 'the question for the second model');
  await ui.page.waitForSelector('#send[aria-label="Send message"]');
  await stored(c => c.messages[1] && c.messages[1].compare && c.messages[1].compare[0].busy);
  await ui.reload();
  await gate.drop();
  await ui.page.locator('#chatList .chat-item', { hasText: 'Reloaded: A or B?' }).click();
  assert.equal(await answer().locator('.prose').first().innerText(), 'Sonnet says A.');
  assert.equal(await answer().locator('.cmp-body.is-err').innerText(), 'Stopped.');
  assert.equal(await answer().locator('.cmp-card button').count(), 0);
  assert.equal(await ui.page.locator('#thread .live-dot').count(), 0);
});

test('at most two models are compared: a third takes the place of the first', async () => {
  await fresh({ set: { keys: { openai: 'sk-test-openai' } } });
  const chosen = async () => (await ui.page.locator('.menu button[aria-checked="true"]').allInnerTexts()).map(t => t.split('\n')[0]);
  await plus('Compare models');
  await item('Compare models').click();
  assert.equal(await ui.page.locator('.menu .menu-intro').innerText(), 'Pick one or two models to compare with');
  await item('Claude Haiku 5.5').click(); await item('gpt-6-sol').click();
  assert.deepEqual(await chosen(), ['Compare models', 'Claude Haiku 5.5', 'gpt-6-sol']);
  await item('gpt-6-luna').click();
  assert.deepEqual(await chosen(), ['Compare models', 'gpt-6-sol', 'gpt-6-luna']);
  await item('gpt-6-luna').click();
  assert.deepEqual(await chosen(), ['Compare models', 'gpt-6-sol']);
  await item('Compare models').click();
  assert.deepEqual(await chosen(), ['gpt-6-sol']);
  await shut();
  assert.deepEqual(await pills(), []);
});

/* ================= saving tokens: a local model decides who answers ================= */
const route = (model, reason, web = false) => ({ text: JSON.stringify({ model, web, reason }) });
const LONG = 'say: ' + Array.from({ length: 150 }, (_, i) => `Tulip fact number ${i}.`).join(' ');

test('Save tokens asks for a local model first', async () => {
  await fresh();
  await plus('Save tokens');
  assert.deepEqual(await ui.page.locator('.menu button').allInnerTexts(), ['Back', 'Connect a local model first']);
  assert.match(await ui.page.locator('.menu .menu-note').innerText(), /Save tokens needs a model on your own computer/);
  await shut();
});

test('with Save tokens on, an easy question is answered by the local model', async () => {
  await fresh({ local: true });
  await plus('Save tokens', 'Save tokens');
  await shut();
  assert.deepEqual(await pills(), ['Save tokens']);
  app.model.script(r => kind(r) === 'router' ? route('local-test-model', 'a simple fact') : r.provider === 'local' && r.stream ? { text: 'Local says: Paris.' } : null);
  await ui.say('What is the capital of France?');
  const text = await ui.reply(/Local says: Paris\./);
  assert.deepEqual(app.model.requests.map(r => `${kind(r)}: ${r.provider}`), ['router: local', 'chat: local']);          // nothing went to the cloud
  // the local model is asked who should answer, with the models it may choose from, cheapest first
  const [router] = sent('router'), [chat] = sent('chat');
  assert.equal(router.stream, false); assert.equal(router.body.temperature, 0);
  const list = sysOf(router).split('\n\n')[0].split('\n');
  assert.equal(list[0], 'You are the router of a chat app. The user allows only these models, listed from cheapest to most expensive:');
  assert.match(list[1], /^1\. "local-test-model" — runs on the user's own computer/);
  assert.deepEqual(list.slice(2), ['2. "claude-haiku-5-5" — Anthropic cloud model, small, cheap and fast, can search the web', '3. "claude-sonnet-5" — Anthropic cloud model, mid-sized, medium price, can search the web']);
  assert.match(router.said, /^Today is \d{4}-\d\d-\d\d\.\n\nLatest message:\nUser: What is the capital of France\?$/);
  assert.equal(chat.body.model, 'local-test-model'); assert.equal(chat.said, 'What is the capital of France?');
  assert.deepEqual(await steps(), ['Answered by your local model | a simple fact']);
  assert.match(text, /^Answered by your local model\n\nLocal says: Paris\./);
  assert.match(text, /local-test-model, on your computer/);
});

test('"Ask … instead" sends the question to the chosen cloud model after all, without asking the router', async () => {
  await fresh({ local: true, set: { saveTokens: true } });
  app.model.script(r => kind(r) === 'router' ? route('local-test-model', 'a simple fact') : r.stream ? { text: r.provider === 'local' ? 'Local says: Paris.' : 'Cloud says: Paris.' } : null);
  await ui.say('What is the capital of France?');
  await ui.reply(/Local says: Paris\./);
  app.model.requests.length = 0;
  await answer().locator('.msg-actions button', { hasText: 'Ask Claude Sonnet 5 instead' }).click();
  const text = await ui.reply(/Cloud says: Paris\./);
  assert.deepEqual(app.model.requests.map(r => `${kind(r)}: ${r.provider}, ${r.body.model}`), ['chat: anthropic, claude-sonnet-5']);
  assert.deepEqual(await steps(), ['Sent to Claude Sonnet 5 | because you asked for it']);
  assert.match(text, /2\/2/);                                                           // the local answer is still there, as the first version
  assert.equal(await answer().locator('.msg-actions button', { hasText: /^Ask / }).count(), 0);
});

test('a harder question goes to the cloud model the router picks, with no more effort than that model is worth', async () => {
  await fresh({ local: true, set: { saveTokens: true, effort: 'high' } });
  app.model.script(r => kind(r) !== 'router' ? null : /theorem/.test(latest(r)) ? route('claude-sonnet-5', 'needs careful reasoning') : route('claude-haiku-5-5', 'a short lookup'));
  await ui.say('say: Prove this theorem.');
  assert.match(await ui.reply(/Prove this theorem\./), /Claude Sonnet 5, medium effort/);
  assert.deepEqual(await steps(), ['Sent to Claude Sonnet 5 | needs careful reasoning']);
  await ui.say('say: What is 2 + 2?');
  assert.match(await ui.reply(/What is 2 \+ 2\?/), /Claude Haiku 5\.5, low effort/);
  assert.deepEqual(await steps(), ['Sent to Claude Haiku 5.5 | a short lookup']);
  assert.deepEqual(sent('chat').map(r => [r.provider, r.body.model, r.body.output_config.effort]), [['anthropic', 'claude-sonnet-5', 'medium'], ['anthropic', 'claude-haiku-5-5', 'low']]);
  // the router reads the conversation so far along with the new message
  assert.match(sent('router')[1].said, /\n\nConversation so far:\nUser: say: Prove this theorem\.\nAssistant: Prove this theorem\.\n\nLatest message:\nUser: say: What is 2 \+ 2\?$/);
});

test('the router can ask for a web search, unless you switched that off', async () => {
  await fresh({ local: true, set: { saveTokens: true } });
  app.model.script(r => kind(r) === 'router' ? route('claude-haiku-5-5', 'needs current prices', true) : null);
  await ui.say('say: What is the price of gold today?');
  await ui.reply(/price of gold/);
  assert.deepEqual(await steps(), ['Sent to Claude Haiku 5.5, with web search | needs current prices']);
  assert.deepEqual(sent('chat')[0].body.tools.map(t => t.type), ['web_search_20250305']);
  await plus('Save tokens', 'Search the web when needed');
  await shut();
  await ui.say('say: And the price of silver?');
  await ui.reply(/price of silver/);
  assert.deepEqual(await steps(), ['Sent to Claude Haiku 5.5 | needs current prices']);
  assert.equal(sent('chat')[1].web, false);
});

test('a picture, a PDF, research or a connector skips the router and goes to the strongest model that is allowed', async () => {
  const cases = [['the message has an image', () => attach('photo.png', 'image/png', PNG)], ['the local model cannot read PDF files', () => attach('contract.pdf', 'application/pdf', pdf(['A contract.']))],
    ['research needs the cloud model', () => plus('Research')], ['connectors need the cloud model', null, { connectors: [{ id: 'c1', name: 'notes', url: 'https://mcp.example.test/mcp', token: '', on: true }] }]];
  for (const [reason, prepare, set = {}] of cases) {
    await fresh({ local: true, set: { saveTokens: true, ...set } });
    await ui.use('anthropic', 'claude-haiku-5-5');                                      // also when the small model is the one next to the send button
    if (prepare) await prepare();
    await ui.say('say: Look at this.');
    await ui.reply(/Look at this\./);
    assert.deepEqual(app.model.requests.map(r => `${kind(r)}: ${r.provider}, ${r.body.model}`), ['chat: anthropic, claude-sonnet-5'], reason);
    assert.equal((await steps())[0], `Sent to Claude Sonnet 5 | ${reason}`);
  }
});

test('when the router fails or says something unclear, the strongest allowed model gets the question', async () => {
  await fresh({ local: true, set: { saveTokens: true } });
  await ui.use('anthropic', 'claude-haiku-5-5');
  app.model.script(r => kind(r) !== 'router' ? null : /first/.test(latest(r)) ? { error: { status: 500, message: 'The local model crashed.' } } : { text: 'Hard to say, maybe the big one?' });
  await ui.say('say: The first question.');
  await ui.reply(/The first question\./);
  assert.deepEqual(await steps(), ['Sent to Claude Sonnet 5 | the local model did not respond']);
  await ui.say('say: Another question.');
  await ui.reply(/Another question\./);
  assert.deepEqual(await steps(), ['Sent to Claude Sonnet 5']);
  assert.deepEqual(sent('chat').map(r => r.body.model), ['claude-sonnet-5', 'claude-sonnet-5']);
});

test('the router may answer with JSON or in plain words', async () => {
  await fresh({ local: true, set: { saveTokens: true } });
  const cases = [['{"route":"claude-haiku-5-5"}', 'Sent to Claude Haiku 5.5'], ['I would use claude-haiku-5-5 for this.', 'Sent to Claude Haiku 5.5'], ['Keep it local, please.', 'Answered by your local model'],
    ['<think>Or claude-sonnet-5?</think>{"model":"claude-haiku-5-5","web":false,"reason":"easy"}', 'Sent to Claude Haiku 5.5 | easy'], ['claude-haiku-5-5, and search the web', 'Sent to Claude Haiku 5.5, with web search']];
  let now = 0;
  app.model.script(r => kind(r) === 'router' ? { text: cases[now][0] } : null);
  for (now = 0; now < cases.length; now++) {
    await ui.say(`say: Question ${now}.`);
    await ui.reply(new RegExp(`Question ${now}\\.`));
    assert.deepEqual(await steps(), [cases[now][1]], cases[now][0]);
  }
});

test('the router only chooses between the models you allow', async () => {
  await fresh({ local: true, set: { saveTokens: true } });
  const allowed = async () => (await ui.page.locator('.menu button[aria-checked="true"]').allInnerTexts()).map(t => t.split('\n')[0]);
  await plus('Save tokens', 'Models the router may choose from');
  assert.deepEqual(await allowed(), ['Claude Haiku 5.5', 'Claude Sonnet 5']);
  await item('Claude Sonnet 5').click();
  assert.deepEqual(await allowed(), ['Claude Haiku 5.5']);
  await shut();
  app.model.script(r => kind(r) === 'router' ? route('claude-sonnet-5', 'wants the big one') : null);
  await ui.say('say: A hard question.');
  await ui.reply(/A hard question\./);
  assert.doesNotMatch(sysOf(sent('router')[0]), /claude-sonnet-5/);
  assert.equal(sent('chat')[0].body.model, 'claude-haiku-5-5');                         // a model that is not on the list is not used
  // with no cloud model allowed, the model next to the send button answers and the router is not asked
  await plus('Save tokens', 'Models the router may choose from', 'Claude Haiku 5.5');
  await item('Back').click();
  assert.match(await item('Models the router may choose from').innerText(), /None yet, pick some/);
  await shut();
  app.model.requests.length = 0;
  await ui.say('say: Another one.');
  await ui.reply(/Another one\./);
  assert.deepEqual(app.model.requests.map(r => `${kind(r)}: ${r.body.model}`), ['chat: claude-sonnet-5']);
  assert.deepEqual(await steps(), ['Sent to Claude Sonnet 5 | no cloud models allowed, using your chosen model']);
});

test('the router may pick a model of another service once you allow it, and a question for the web goes to one that can search', async () => {
  await fresh({ local: true, set: { saveTokens: true, keys: { openai: 'sk-test-openai', deepseek: 'sk-test-deepseek' } } });
  await plus('Save tokens', 'Models the router may choose from', 'gpt-6-luna');
  await item('deepseek-flash').click();
  await item('Back').click();
  assert.match(await item('Models the router may choose from').innerText(), /deepseek-flash, gpt-6-luna, Claude Haiku 5\.5, Claude Sonnet 5$/);     // cheapest first
  await shut();
  app.model.script(r => kind(r) !== 'router' ? null : /gold/.test(latest(r)) ? route('deepseek-flash', 'a current price', true) : route('gpt-6-luna', 'cheap and good enough'));
  await ui.say('say: A quick one.');
  await ui.reply(/A quick one\./);
  assert.match(sysOf(sent('router')[0]), /\n2\. "deepseek-flash" — DeepSeek cloud model, small, cheap and fast, no web search\n3\. "gpt-6-luna" — OpenAI cloud model, small, cheap and fast, can search the web\n4\. "claude-haiku-5-5" /);
  assert.deepEqual(await steps(), ['Sent to gpt-6-luna (OpenAI) | cheap and good enough']);
  assert.deepEqual(sent('chat').map(r => [r.provider, r.format, r.body.model]), [['openai', 'chat', 'gpt-6-luna']]);
  // DeepSeek cannot search the web: a question that needs it goes to the cheapest allowed model that can
  await ui.say('say: The price of gold?');
  await ui.reply(/The price of gold\?/);
  assert.deepEqual(await steps(), ['Sent to gpt-6-luna (OpenAI), with web search | a current price']);
  const r = sent('chat')[1];
  assert.deepEqual([r.provider, r.format, r.body.model, r.web], ['openai', 'responses', 'gpt-6-luna', true]);
});

test('with Extreme saving the local model shortens the conversation and the cloud model gets its notes', async () => {
  await fresh({ local: true });
  await plus('Save tokens', 'Extreme saving');                                          // switches Save tokens on as well
  await shut();
  assert.deepEqual(await pills(), ['Extreme saving']);
  app.model.script(r => kind(r) === 'router' ? route('claude-sonnet-5', 'needs the big model') : kind(r) === 'summary' ? { text: 'NOTES: the user listed 150 facts about tulips.' } : null);
  await ui.say(LONG);
  await ui.reply(/Tulip fact number 149\./);
  assert.deepEqual(asked(), ['router', 'chat']);
  assert.deepEqual(await steps(), ['Sent to Claude Sonnet 5 | needs the big model', 'Sent as it is | too short to shorten']);
  assert.match(sysOf(sent('chat')[0]), /^Keep the answer as short as completeness allows\./);       // and the answer is asked to be brief
  // from the second message on: the notes instead of the earlier conversation, and the last reply word for word
  app.model.requests.length = 0;
  await ui.say('say: And what about roses?');
  await ui.reply(/And what about roses\?/);
  assert.deepEqual(app.model.requests.map(r => `${kind(r)}: ${r.provider}`), ['router: local', 'summary: local', 'chat: anthropic']);
  assert.match(sent('summary')[0].said, /^Conversation:\nUser: say: Tulip fact number 0\. /);
  assert.deepEqual(sent('chat')[0].body.messages.map(m => [m.role, textOf(m.content)]), [
    ['user', 'Notes on our conversation so far (shortened to save tokens):\nNOTES: the user listed 150 facts about tulips.'], ['assistant', LONG.slice(5)], ['user', 'say: And what about roses?']]);
  assert.match((await steps())[1], /^Shortened the conversation on your computer \| about [\d.,\s]+ → [\d.,\s]+ tokens$/);
  // the next time the notes are brought up to date instead of made anew
  app.model.requests.length = 0;
  await ui.say('say: And daisies?');
  await ui.reply(/And daisies\?/);
  assert.match(sent('summary')[0].said, /^Summary so far:\nNOTES: the user listed 150 facts about tulips\.\n\nNew messages since then:\nAssistant: Tulip fact number 0\. [\s\S]*\nUser: say: And what about roses\?$/);
  await plus('Save tokens');
  assert.match(await ui.page.locator('.menu .menu-note').innerText(), /So far 0 of 3 questions stayed on your computer, and shortening saved about [\d.,\s]+ tokens\./);
  await shut();
});

test('a long last reply is only sent again when the new message points back at it', async () => {
  const longer = 'say: ' + Array.from({ length: 320 }, (_, i) => `Tulip fact number ${i}.`).join(' '), notes = 'Notes on our conversation so far (shortened to save tokens):\nNOTES: many facts about tulips.';
  for (const [next, messages] of [['And roses?', [['user', notes + '\n\nMy message now:\nAnd roses?']]], ['Make that shorter.', [['user', notes], ['assistant', longer.slice(5)], ['user', 'Make that shorter.']]]]) {
    await fresh({ local: true, set: { saveTokens: true, saveExtreme: true } });
    app.model.script(r => kind(r) === 'router' ? route('claude-sonnet-5', 'needs the big model') : kind(r) === 'summary' ? { text: 'NOTES: many facts about tulips.' } : r.stream && !/^say:/.test(r.said) ? { text: 'Done.' } : null);
    await ui.say(longer);
    await ui.reply(/Tulip fact number 319\./);
    await ui.say(next);
    await ui.reply(/Done\./);
    assert.deepEqual(sent('chat')[1].body.messages.map(m => [m.role, textOf(m.content)]), messages);
  }
});

test('when the local model cannot shorten the conversation, or its notes are no shorter, it is sent in full', async () => {
  for (const [notes, step] of [[() => ({ error: { status: 500, message: 'Out of memory.' } }), /^Sent in full \| the local model could not shorten it$/], [r => ({ text: r.said }), /^Sent /]]) {
    await fresh({ local: true, set: { saveTokens: true, saveExtreme: true } });
    app.model.script(r => kind(r) === 'router' ? route('claude-sonnet-5', 'needs the big model') : kind(r) === 'summary' ? notes(r) : null);
    await ui.say(LONG);
    await ui.reply(/Tulip fact number 149\./);
    await ui.say('say: And what about roses?');
    await ui.reply(/And what about roses\?/);
    assert.match((await steps())[1], step);
    assert.deepEqual(sent('chat')[1].body.messages.map(m => textOf(m.content)), [LONG, LONG.slice(5), 'say: And what about roses?']);
  }
});

test('the Save tokens menu counts the questions that stayed on your computer', async () => {
  await fresh({ local: true, set: { saveTokens: true } });
  app.model.script(r => kind(r) === 'router' ? route(/capital/.test(latest(r)) ? 'local-test-model' : 'claude-sonnet-5', 'because') : null);
  for (const q of ['The capital of France is Paris.', 'Prove it.', 'Another capital.']) { await ui.say('say: ' + q); await ui.reply(new RegExp(esc(q))); }
  assert.deepEqual(sent('chat').map(r => r.provider), ['local', 'anthropic', 'local']);
  await plus('Save tokens');
  assert.match(await ui.page.locator('.menu .menu-note').innerText(), /So far 2 of 3 questions stayed on your computer\.$/);
  await shut();
});

test('with a local model as the chat model there is nothing to route', async () => {
  await fresh({ local: true, set: { saveTokens: true } });
  await ui.use('local', 'local-test-model');
  assert.equal(await ui.page.locator('#modes .pill.is-off .pill-text').innerText(), 'Save tokens');
  await ui.say('say: Hello.');
  await ui.reply(/Hello\./);
  assert.deepEqual(app.model.requests.map(r => `${kind(r)}: ${r.provider}`), ['chat: local']);
});

test('under the mask the local model reads the real text, and its notes are masked before they go to the cloud', async () => {
  await fresh({ local: true, set: { saveTokens: true, saveExtreme: true, mask: { on: true, detect: false } } });
  app.model.script(r => kind(r) === 'router' ? route(/local/.test(latest(r)) ? 'local-test-model' : 'claude-sonnet-5', 'because') : kind(r) === 'summary' ? { text: 'NOTES: a long text about tulips, with greetings to jan@voorbeeld.be.' } : null);
  await ui.say(LONG + ' Greetings to jan@voorbeeld.be.');
  await ui.reply(/Greetings to jan@voorbeeld\.be\./);
  await ui.say('say: Write to els@voorbeeld.be about roses.');
  await ui.reply(/Write to els@voorbeeld\.be about roses\./);
  assert.match(sent('router')[1].said, /User: say: Write to els@voorbeeld\.be about roses\.$/);
  assert.match(sent('summary')[0].said, /Greetings to jan@voorbeeld\.be\.$/);
  const cloud = sent('chat')[1];
  assert.deepEqual([textOf(cloud.body.messages[0].content), cloud.said], ['Notes on our conversation so far (shortened to save tokens):\nNOTES: a long text about tulips, with greetings to ⟦EMAIL-1⟧.', 'say: Write to ⟦EMAIL-2⟧ about roses.']);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /voorbeeld/), []);
  assert.deepEqual((await steps()).slice(1), ['Shortened the conversation on your computer | ' + (await steps())[1].split(' | ')[1], 'Masked 2 private values | 1 new, no local model looks for names, so only the built-in patterns and your own words were used']);
  // a question the router keeps on this computer is answered there, with the real text
  await ui.say('say: Stay local for an@voorbeeld.be.');
  assert.match(await ui.reply(/Stay local/), /^Answered by your local model\n\nStay local for an@voorbeeld\.be\./);
  const here = sent('chat')[2];
  assert.equal(here.provider, 'local'); assert.equal(here.said, 'say: Stay local for an@voorbeeld.be.');
  assert.deepEqual(leaks(here, /⟦/), []);
});

test('a question the router keeps on your computer is not sent to the cloud by the agents', async () => {
  await fresh({ local: true, set: { saveTokens: true, council: { on: true, rounds: 1 } } });
  // the Critic has a model of its own on a service: for this question it answers on this computer too
  await ui.sl(() => { const S = window.__sl.S; S.council.agents[1].model = 'anthropic::claude-haiku-5-5'; window.__sl.saveSettings(); });
  app.model.script(r => kind(r) === 'router' ? route('local-test-model', 'a simple fact') : panelists(r));
  await ui.say('What is the capital of France?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(app.model.requests.filter(r => r.provider !== 'local').map(r => `${kind(r)}: ${r.provider}, ${r.body.model}`), []);
  assert.deepEqual(sent('agent').map(r => `${agentOf(r)}: ${r.body.model}`).sort(), PANEL.map(who => `${who}: local-test-model`));
  // each row says where its agent answered, and so does the row of the final answer
  assert.deepEqual(await steps(), ['Answered by your local model | a simple fact', ...PANEL.map(who => `${who} | local-test-model · on your computer`), 'Final answer | local-test-model · on your computer']);
  // Retry asks the router again (chat/send.js runAssistant, as for a step of a work plan and Continue), and the
  // discussion follows its choice again
  app.model.requests.length = 0;
  await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  await ui.reply(/The final answer\./);
  assert.deepEqual(app.model.requests.map(r => `${kind(r)}: ${r.provider}`), ['router: local', 'agent: local', 'agent: local', 'agent: local', 'chat: local']);
  // a question the router sends to the cloud is discussed there, with the Critic on its own model
  app.model.requests.length = 0;
  app.model.script(r => kind(r) === 'router' ? route('claude-sonnet-5', 'a hard question') : panelists(r));
  await ui.say('Why is the sky blue at noon and red at dusk?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('agent').map(r => `${agentOf(r)}: ${r.provider}, ${r.body.model}`).sort(), ['Analyst: anthropic, claude-sonnet-5', 'Critic: anthropic, claude-haiku-5-5', 'Pragmatist: anthropic, claude-sonnet-5']);
});

// The note under + › Multi-agent, and its sentence on where the agents answer while Save tokens is on.
const councilNote = async () => { await plus('Multi-agent'); const t = await ui.page.locator('.menu .menu-note').innerText(); await shut(); return t; };
const FOLLOWS = /With Save tokens on, an agent without a model of its own answers on the model it picks, unless it costs more than the chat model\./;
const agentSeats = () => sent('agent').map(r => `${agentOf(r)}: ${r.provider}, ${r.body.model}`).sort();

// Save tokens sends a question it thinks easy to a cheaper cloud model; the agents without a model of their own discuss it
// there too, as the reply is written there. An agent with a model of its own keeps it, as you chose it for that agent.
test('a question the router sends to a cheaper cloud model is discussed on that model by every agent without a model of its own', async () => {
  await fresh({ local: true, set: { saveTokens: true, council: { on: true, rounds: 1 } } });
  // + › Multi-agent says so (in a mix of two services or more such an agent takes its turn in the mix instead: below)
  assert.match(await councilNote(), FOLLOWS);
  await ui.sl(() => { const S = window.__sl.S; S.council.agents[1].model = 'anthropic::claude-sonnet-5'; window.__sl.saveSettings(); });
  app.model.script(r => kind(r) === 'router' ? route('claude-haiku-5-5', 'a short lookup') : panelists(r));
  await ui.say('What is the boiling point of water?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('agent').map(r => `${agentOf(r)}: ${r.provider}, ${r.body.model}`).sort(), ['Analyst: anthropic, claude-haiku-5-5', 'Critic: anthropic, claude-sonnet-5', 'Pragmatist: anthropic, claude-haiku-5-5']);
  assert.deepEqual(sent('chat').map(r => r.body.model), ['claude-haiku-5-5']);
  assert.deepEqual(await steps(), ['Sent to Claude Haiku 5.5 | a short lookup', 'Analyst | Claude Haiku 5.5 · Anthropic', 'Critic | Claude Sonnet 5 · Anthropic',
    'Pragmatist | Claude Haiku 5.5 · Anthropic', 'Final answer | Claude Haiku 5.5 · Anthropic']);
  // 'Ask … instead' is offered only under a reply the local model wrote (features/save-tokens.js askCloud). Retry asks the
  // router again, and the discussion follows its new choice
  assert.equal(await answer().locator('.msg-actions button', { hasText: /^Ask / }).count(), 0);
  app.model.requests.length = 0;
  app.model.script(r => kind(r) === 'router' ? route('claude-sonnet-5', 'a hard question') : panelists(r));
  await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('agent').map(r => `${agentOf(r)}: ${r.provider}, ${r.body.model}`).sort(), PANEL.map(who => `${who}: anthropic, claude-sonnet-5`));
  assert.deepEqual(sent('chat').map(r => r.body.model), ['claude-sonnet-5']);
  assert.equal((await steps())[0], 'Sent to Claude Sonnet 5 | a hard question');
});

// The agents that follow the cloud route are on a service: under the mask they get placeholders and the mask's rules,
// as any agent on a service does.
test("under the mask, agents that follow the cloud route get placeholders and the mask's rules", async () => {
  await fresh({ local: true, set: { saveTokens: true, mask: { on: true }, council: { on: true, rounds: 1 } } });
  app.model.script(r => kind(r) === 'router' ? route('claude-haiku-5-5', 'a short lookup') : kind(r) === 'names' ? { text: '["Sofie Janssens"]' } : panelists(r));
  await ui.say('Sofie Janssens mails jan@voorbeeld.be, right?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie|Janssens|voorbeeld/), []);
  const agents = sent('agent');
  assert.deepEqual(agents.map(r => `${agentOf(r)}: ${r.provider}, ${r.body.model}`).sort(), PANEL.map(who => `${who}: anthropic, claude-haiku-5-5`));
  for (const r of agents) {
    assert.match(sysOf(r), /Privacy: some values in this conversation are replaced by placeholders/, agentOf(r));
    assert.equal(r.said, '⟦NAME-1⟧ mails ⟦EMAIL-1⟧, right?', agentOf(r));
  }
});

// Save tokens also sends a question up: a hard one, one with a picture, and any question the local model does not answer
// go to the strongest model it may use. That model writes the reply, but the agents stay on the chat model, so that a
// discussion never costs more with Save tokens than without it.
test('a question the router sends to a larger model than the chat model is discussed on the chat model', async () => {
  const HAIKU = PANEL.map(who => `${who}: anthropic, claude-haiku-5-5`);
  const onHaiku = async () => {
    await fresh({ local: true, set: { saveTokens: true, allowed: ['anthropic::claude-haiku-5-5', 'anthropic::claude-sonnet-5'], council: { on: true, rounds: 1 } } });
    await ui.use('anthropic', 'claude-haiku-5-5');
  };
  // a hard question
  await onHaiku();
  app.model.script(r => kind(r) === 'router' ? route('claude-sonnet-5', 'a hard question') : panelists(r));
  await ui.say('Prove that there are infinitely many primes.');
  await ui.reply(/The final answer\./);
  assert.deepEqual(agentSeats(), HAIKU);
  assert.deepEqual(sent('chat').map(r => r.body.model), ['claude-sonnet-5']);
  assert.deepEqual(await steps(), ['Sent to Claude Sonnet 5 | a hard question', ...PANEL.map(who => `${who} | Claude Haiku 5.5 · Anthropic`), 'Final answer | Claude Sonnet 5 · Anthropic']);
  // a picture, which goes to the strongest model without asking the local model
  await onHaiku();
  app.model.script(panelists);
  await attach('dot.png', 'image/png', PNG);
  await ui.say('What is in this picture?');
  await ui.reply(/The final answer\./);
  assert.equal((await steps())[0], 'Sent to Claude Sonnet 5 | the message has an image');
  assert.deepEqual(agentSeats(), HAIKU);
  // a local model that does not answer
  await onHaiku();
  app.model.script(r => kind(r) === 'router' ? { error: { status: 500, message: 'down' } } : panelists(r));
  await ui.say('What is two plus two?');
  await ui.reply(/The final answer\./);
  assert.equal((await steps())[0], 'Sent to Claude Sonnet 5 | the local model did not respond');
  assert.deepEqual(agentSeats(), HAIKU);
  // Save tokens allows every model of the chat model's service unless you chose, the largest one among them
  await fresh({ local: true, set: { saveTokens: true, council: { on: true, rounds: 1 } } });
  await ui.sl(() => { const S = window.__sl.S; S.models.anthropic = [...S.models.anthropic, { id: 'claude-opus-5', name: 'Claude Opus 5' }]; delete S.allowed; window.__sl.saveSettings(); });
  app.model.script(r => kind(r) === 'router' ? route('claude-opus-5', 'a hard question') : panelists(r));
  await ui.say('Design the data model of a bank.');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('chat').map(r => r.body.model), ['claude-opus-5']);
  assert.deepEqual(agentSeats(), PANEL.map(who => `${who}: anthropic, claude-sonnet-5`));
});

// The name of a model says little of its price on some services: every Gemini model has 'mini' in its name, and on
// OpenRouter Kimi K3.1 Pro and Claude Opus 5 hold no word of size. So the agents follow the model Save tokens picks only
// when it costs no more than the chat model, by the prices of Usage & costs (yours, the list's, then the default lines),
// and by the size its name tells only when a price is not known: then only a smaller model is taken to cost less.
test('a question the router sends to a model that costs more than the chat model is discussed on the chat model, also on Gemini and OpenRouter', async () => {
  const pick = model => app.model.script(r => kind(r) === 'router' ? route(model, 'the pick') : panelists(r));
  const ask = async text => { await ui.say(text); await ui.reply(/The final answer\./); };
  // Gemini 3.8 Flash as the chat model, every Gemini model allowed: Gemini 4 Hydrogen costs more, 3.5 Flash Lite less
  const onFlash = async (prices = '') => {
    await fresh({ local: true, set: { saveTokens: true, prices, keys: { gemini: 'AIza-test' }, council: { on: true, rounds: 1 } } });
    await ui.sl(async () => { delete window.__sl.S.allowed; window.__sl.saveSettings(); await window.__sl.refreshModels(); });
    await ui.use('gemini', 'gemini-3.8-flash');
    await ui.page.click('#newChat'); app.model.requests.length = 0;
  };
  await onFlash();
  assert.match(await councilNote(), FOLLOWS);
  pick('gemini-4-hydrogen');
  await ask('Design the data model of a bank.');
  assert.deepEqual(sent('chat').map(r => `${r.provider}, ${r.body.model}`), ['gemini, gemini-4-hydrogen']);
  assert.deepEqual(agentSeats(), PANEL.map(who => `${who}: gemini, gemini-3.8-flash`));
  assert.deepEqual(await steps(), ['Sent to Gemini 4 Hydrogen | the pick', ...PANEL.map(who => `${who} | Gemini 3.8 Flash · Gemini`), 'Final answer | Gemini 4 Hydrogen · Gemini']);
  await onFlash();
  pick('gemini-3.5-flash-lite');
  await ask('What is the capital of Belgium?');
  assert.deepEqual(agentSeats(), PANEL.map(who => `${who}: gemini, gemini-3.5-flash-lite`));
  // with a price of your own for Gemini 4 Hydrogen below that of Gemini 3.8 Flash, the agents follow it there
  await onFlash('gemini-4-hydrogen = 0.5 / 2');
  pick('gemini-4-hydrogen');
  await ask('Design the data model of a bank.');
  assert.deepEqual(agentSeats(), PANEL.map(who => `${who}: gemini, gemini-4-hydrogen`));
  // OpenRouter: Kimi K3.1 Pro as the chat model, with the models taken from its list
  const onOpenRouter = async (chat, models) => {
    await fresh({ local: true, set: { saveTokens: true, council: { on: true, rounds: 1 } } });
    await ui.sl(list => { const S = window.__sl.S; S.keys.openrouter = 'sk-or-test'; S.models.openrouter = list; delete S.allowed; window.__sl.saveSettings(); }, models);
    await ui.use('openrouter', chat);
    await ui.page.click('#newChat'); app.model.requests.length = 0;
  };
  // by the prices of the list Claude Opus 5 costs more
  await onOpenRouter('moonshotai/kimi-k3.1-pro', [{ id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', price: [0.253, 8.8] }, { id: 'anthropic/claude-opus-5', name: 'Claude Opus 5', price: [5, 25] }]);
  pick('anthropic/claude-opus-5');
  await ask('Design the data model of a bank.');
  assert.deepEqual(sent('chat').map(r => `${r.provider}, ${r.body.model}`), ['openrouter, anthropic/claude-opus-5']);
  assert.deepEqual(agentSeats(), PANEL.map(who => `${who}: openrouter, moonshotai/kimi-k3.1-pro`));
  // a chat model whose price no line knows: a model of the same size is not followed, a smaller one is
  const UNPRICED = [{ id: 'acme/thinker-large', name: 'Thinker Large' }, { id: 'acme/thinker-small', name: 'Thinker Small' }, { id: 'anthropic/claude-opus-5', name: 'Claude Opus 5' }];
  await onOpenRouter('acme/thinker-large', UNPRICED);
  pick('anthropic/claude-opus-5');
  await ask('Design the data model of a bank.');
  assert.deepEqual(agentSeats(), PANEL.map(who => `${who}: openrouter, acme/thinker-large`));
  await onOpenRouter('acme/thinker-large', UNPRICED);
  pick('acme/thinker-small');
  await ask('What is the capital of Belgium?');
  assert.deepEqual(agentSeats(), PANEL.map(who => `${who}: openrouter, acme/thinker-small`));
});

// Mix AI services with one service in it mixes nothing (its line says it needs two): an agent without a model of its own
// answers on the chat model there, and follows the route as it does without the mix. In a mix of two services or more
// each agent keeps its turn, as + › Multi-agent names it, and the note says nothing about the route.
test('in a mix of one service the agents follow the route as without the mix, in a mix of two they keep their turns', async () => {
  await fresh({ local: true, set: { saveTokens: true, council: { on: true, rounds: 1, mix: true } } });
  await plus('Multi-agent');
  assert.equal(await item('Mix AI services').innerText(), 'Mix AI services\nNeeds two services: switch on another one below');
  assert.equal(await item('Analyst').innerText(), 'Analyst\nChat model: Claude Sonnet 5 · Anthropic');
  await shut();
  assert.match(await councilNote(), FOLLOWS);
  app.model.script(r => kind(r) === 'router' ? route('claude-haiku-5-5', 'a short lookup') : panelists(r));
  await ui.say('What is the capital of Belgium?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(agentSeats(), PANEL.map(who => `${who}: anthropic, claude-haiku-5-5`));
  assert.deepEqual(await steps(), ['Sent to Claude Haiku 5.5 | a short lookup', ...PANEL.map(who => `${who} | Claude Haiku 5.5 · Anthropic`), 'Final answer | Claude Haiku 5.5 · Anthropic']);
  // OpenAI in the mix too
  await fresh({ local: true, set: { saveTokens: true, keys: { openai: 'sk-test-openai' }, council: { on: true, rounds: 1, mix: true } } });
  await ui.sl(async () => { await window.__sl.refreshModels(); });
  assert.doesNotMatch(await councilNote(), FOLLOWS);
  app.model.script(r => kind(r) === 'router' ? route('claude-haiku-5-5', 'a short lookup') : panelists(r));
  await ui.say('What is the capital of Belgium?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(agentSeats(), ['Analyst: anthropic, claude-sonnet-5', 'Critic: openai, gpt-6-sol', 'Pragmatist: anthropic, claude-sonnet-5']);
  assert.deepEqual(sent('chat').map(r => r.body.model), ['claude-haiku-5-5']);
});

// Save tokens picks no model when the chat model runs on this computer or no model on this computer is connected: then
// + › Multi-agent does not say that the agents follow its pick.
test('the note says the agents follow Save tokens only where Save tokens picks a model', async () => {
  await fresh({ local: true, set: { saveTokens: true, council: { on: true, rounds: 1 } } });
  assert.match(await councilNote(), FOLLOWS);
  await ui.use('local', 'local-test-model');
  assert.doesNotMatch(await councilNote(), FOLLOWS, 'the chat model runs on this computer');
  await fresh({ set: { saveTokens: true, council: { on: true, rounds: 1 } } });
  assert.doesNotMatch(await councilNote(), FOLLOWS, 'no model on this computer to pick with');
});

// Claude Haiku 5.5 costs more for a request over 100K tokens (core/prices.js longPrompt). A conversation that long is not
// sent to the agents on it when Save tokens picks it under a chat model without such a price: they stay on the chat
// model. A short one goes to the pick as before.
test('a long conversation is not discussed on a pick that costs more past a length the chat model has no such price for', async () => {
  await fresh({ local: true, set: { saveTokens: true, keys: { openai: 'sk-test-openai' }, allowed: ['anthropic::claude-haiku-5-5', 'openai::gpt-6-luna'], council: { on: true, rounds: 1 } } });
  await ui.sl(async () => { await window.__sl.refreshModels(); });
  await ui.use('openai', 'gpt-6-luna');
  await ui.page.click('#newChat'); app.model.requests.length = 0;
  app.model.script(r => kind(r) === 'router' ? route('claude-haiku-5-5', 'the pick') : panelists(r));
  await ui.say('What is the capital of Belgium?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(agentSeats(), PANEL.map(who => `${who}: anthropic, claude-haiku-5-5`), 'a short conversation follows the pick');
  // A conversation of some 120K tokens
  await ui.sl(() => {
    const sl = window.__sl, at = Date.now(), id = 'long' + at.toString(36);
    const text = Array.from({ length: 12000 }, (_, i) => `Line ${i} of the long notes, about trees, rivers and the weather here.`).join('\n');
    sl.chats.push({ id, title: 'Long notes', titled: true, createdAt: at, updatedAt: at, messages: [
      { role: 'user', content: [{ type: 'text', text }] }, { role: 'assistant', content: [{ type: 'text', text: 'Noted.' }], provider: 'openai', model: 'gpt-6-luna' }] });
    sl.saveChats(); sl.openChat(id);
  });
  app.model.requests.length = 0;
  await ui.say('Sum up what we said.');
  await ui.reply(/The final answer\./);
  assert.deepEqual(agentSeats(), PANEL.map(who => `${who}: openai, gpt-6-luna`), 'a long conversation stays on the chat model');
});

test('under the mask a name that the local model would hide is not sent to the cloud by the agents', async () => {
  await fresh({ local: true, set: { saveTokens: true, mask: { on: true }, council: { on: true, rounds: 1 } } });
  app.model.script(r => kind(r) === 'router' ? route('local-test-model', 'a simple question') : kind(r) === 'names' ? { text: '["Sofie Janssens"]' } : panelists(r));
  await ui.say('Sofie Janssens mails jan@voorbeeld.be, right?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie|voorbeeld/), []);
});

test('under the mask, with the chat model on your computer, an agent on a service gets the names the local model finds hidden', async () => {
  await fresh({ local: true, set: { mask: { on: true }, council: { on: true, rounds: 1 } } });
  await ui.use('local', 'local-test-model');
  await ui.sl(() => { const S = window.__sl.S; S.council.agents[1].model = 'anthropic::claude-haiku-5-5'; window.__sl.saveSettings(); });
  app.model.script(r => kind(r) === 'names' ? { text: '["Sofie Janssens"]' } : panelists(r));
  await ui.say('Sofie Janssens mails jan@voorbeeld.be, right?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(app.model.requests.map(r => `${kind(r)}: ${r.provider}`).sort(), ['agent: anthropic', 'agent: local', 'agent: local', 'chat: local', 'names: local']);   // the names are looked for once
  const critic = sent('agent').find(r => r.provider === 'anthropic');
  assert.deepEqual(leaks(critic, /Sofie|Janssens|voorbeeld/), []);
  assert.equal(critic.said, '⟦NAME-1⟧ mails ⟦EMAIL-1⟧, right?');
  // on this computer the agents and the final answer read the message as it is
  assert.ok(sent('agent').filter(r => r.provider === 'local').every(r => r.said === 'Sofie Janssens mails jan@voorbeeld.be, right?'));
  assert.deepEqual(await steps(), ['Masked 2 private values | 2 new', 'Analyst | local-test-model · on your computer', 'Critic | Claude Haiku 5.5 · Anthropic',
    'Pragmatist | local-test-model · on your computer', 'Final answer | local-test-model · on your computer']);
  assert.equal(await answer().locator('.step .step-body').nth(1).textContent(), 'Critic thinks first.');
});

test('under the mask, a name from an earlier message that stayed on your computer is hidden from an agent on a service too', async () => {
  await fresh({ local: true, set: { mask: { on: true }, council: { on: false, rounds: 1 } } });
  await ui.use('local', 'local-test-model');
  const NAMES = ['Sofie Janssens', 'Jan Peeters'];
  app.model.script(r => kind(r) === 'names' ? { text: JSON.stringify(NAMES.filter(n => r.said.includes(n))) } : panelists(r));
  await ui.say('Sofie Janssens is my neighbour.');
  await ui.reply(/The final answer\./);
  assert.deepEqual(app.model.requests.map(r => `${kind(r)}: ${r.provider}`), ['chat: local'], 'nothing left this computer, so nothing was looked for');
  // the next question is discussed, with the Critic on a service
  await ui.sl(() => { const S = window.__sl.S; S.council.on = true; S.council.agents[1].model = 'anthropic::claude-haiku-5-5'; window.__sl.saveSettings(); window.__sl.renderModes(); });
  app.model.requests.length = 0;
  await ui.say('What should I bring her?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie|Janssens/), []);
  assert.equal(sent('agent').filter(r => r.provider === 'anthropic').length, 1);
  // the new message is read for names first, on its own; then the reply written on this computer and the earlier
  // message, newest first, together
  assert.deepEqual(sent('names').map(r => r.said), ['What should I bring her?', 'The final answer.\n\nSofie Janssens is my neighbour.']);
  assert.equal((await steps())[0], 'Masked 1 private value | 1 new');
  // a message read once is not read again: the next discussion reads only the new message and the reply since then
  app.model.requests.length = 0;
  await ui.say('And what about Jan Peeters?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('names').map(r => r.said), ['And what about Jan Peeters?', 'The final answer.']);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie|Janssens|Peeters/), []);
});

test('under the mask, a name from an earlier message that stayed on your computer is hidden when the chat moves to a service', async () => {
  await fresh({ local: true, set: { mask: { on: true }, council: { on: false } } });
  await ui.use('local', 'local-test-model');
  app.model.script(r => kind(r) === 'names' ? { text: JSON.stringify(['Sofie Janssens'].filter(n => r.said.includes(n))) } : panelists(r));
  await ui.say('Sofie Janssens is my neighbour.');
  await ui.reply(/The final answer\./);
  await ui.use('anthropic', 'claude-sonnet-5');
  app.model.requests.length = 0;
  await ui.say('What should I bring her?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('chat').map(r => r.provider), ['anthropic']);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie|Janssens/), []);
  // the new message is read first, then the reply written on this computer and the earlier message, in one request
  assert.deepEqual(sent('names').map(r => r.said), ['What should I bring her?', 'The final answer.\n\nSofie Janssens is my neighbour.']);
  assert.equal((await steps())[0], 'Masked 1 private value | 1 new');
});

// The local model finds a full name, and a first name that stands by itself.
const someNames = s => [...(s.includes('Sofie Janssens') ? ['Sofie Janssens'] : []), ...(/Sofie(?! Janssens)/.test(s) ? ['Sofie'] : [])];

test('under the mask, a name in a reply written on your computer is hidden when the chat moves to a service', async () => {
  await fresh({ local: true, set: { mask: { on: true }, council: { on: false } } });
  await ui.use('local', 'local-test-model');
  app.model.script(r => kind(r) === 'names' ? { text: JSON.stringify(someNames(r.said)) } : r.stream ? { text: r.provider === 'local' ? 'Then bring Sofie a plant.' : 'Or a cake.' } : null);
  await ui.say('Sofie Janssens is my neighbour.');
  await ui.reply(/bring Sofie a plant/);
  await ui.use('anthropic', 'claude-sonnet-5');
  app.model.requests.length = 0;
  await ui.say('What else?');
  await ui.reply(/Or a cake\./);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie|Janssens/), []);
  assert.match(raw(sent('chat')[0]), /Then bring ⟦NAME-2⟧ a plant\./);
  assert.deepEqual(sent('names').map(r => r.said), ['What else?', 'Then bring Sofie a plant.\n\nSofie Janssens is my neighbour.']);
});

test('under the mask, the names in a file of a turn that stayed on your computer are hidden when the chat moves to a service', async () => {
  await fresh({ local: true, set: { mask: { on: true }, council: { on: false } } });
  await ui.use('local', 'local-test-model');
  const NAMES = ['Sofie Janssens', 'Tom Maes'];
  app.model.script(r => kind(r) === 'names' ? { text: JSON.stringify(NAMES.filter(n => r.said.includes(n))) } : r.stream ? { text: 'Noted.' } : null);
  await attach('minutes.txt', 'text/plain', Buffer.from('Minutes. Present: Sofie Janssens and Tom Maes.\n'));
  await ui.say('Keep these minutes.');
  await ui.reply(/Noted\./);
  assert.deepEqual(sent('names'), [], 'nothing left this computer, so nothing was looked for');
  await ui.use('anthropic', 'claude-sonnet-5');
  app.model.requests.length = 0;
  await ui.say('Who was there?');
  await ui.reply(/Noted\./);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie|Janssens|Maes/), []);
  // the new message is read first, then the earlier turn, then the earlier file, which is short enough to be read whole
  const names = sent('names');
  assert.deepEqual(names.map(r => r.said.split('\n')[0]), ['Who was there?', 'Noted.', '<file name="minutes.txt">']);
  assert.match(names[2].said, /\bPresent: Sofie Janssens and Tom Maes\./);
});

test('under the mask, a message read for names is not read again after the page is loaded again', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? { text: JSON.stringify(someNames(r.said)) } : null);
  await ui.say('say: Sofie Janssens lives next door.');
  await ui.reply(/lives next door/);
  assert.deepEqual(sent('names').map(r => r.said), ['say: Sofie Janssens lives next door.']);
  await ui.reload();
  await ui.page.locator('#chatList .chat-item', { hasText: 'Sofie Janssens lives next door.' }).click();
  app.model.requests.length = 0;
  await ui.say('say: What should I bring her?');
  await ui.reply(/bring her/);
  assert.deepEqual(sent('names').map(r => r.said), ['say: What should I bring her?']);
  assert.deepEqual(leaks(sent('chat'), /Sofie|Janssens/), []);
});

test('under the mask, a message the local model could not read for names is held, and read on Retry once it works', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  let down = true;
  app.model.script(r => kind(r) !== 'names' ? null : down ? { error: { status: 500, message: 'The model is still loading.' } } : { text: JSON.stringify(someNames(r.said)) });
  await ui.say('say: Sofie Janssens moved in.');
  await ui.reply();
  assert.equal(sent('names').length, 1);
  assert.deepEqual(sent('chat'), []);
  down = false;
  app.model.requests.length = 0;
  await answer().hover(); await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  await ui.reply(/moved in/);
  assert.deepEqual(sent('names').map(r => r.said), ['say: Sofie Janssens moved in.']);
  assert.deepEqual(leaks(sent('chat'), /Sofie|Janssens/), []);
});

test('under the mask, what an agent on your computer said is read for names before agents on a service hear it', async () => {
  await fresh({ local: true, set: { mask: { on: true }, council: { on: true, rounds: 2 } } });
  await ui.sl(() => { const S = window.__sl.S; S.council.agents[0].model = 'local::local-test-model'; window.__sl.saveSettings(); });
  app.model.script(r => kind(r) === 'names' ? { text: JSON.stringify(someNames(r.said)) } : agentOf(r) === 'Analyst' ? { text: 'Bring Sofie some flowers.' } : panelists(r));
  await ui.say('Sofie Janssens is my neighbour. What should I bring her?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent('agent').filter(r => r.provider === 'local').map(agentOf), ['Analyst', 'Analyst']);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie|Janssens/), []);
  // the message is read before the discussion, and what the Analyst said after each round, as the final answer hears it too
  assert.deepEqual(sent('names').map(r => r.said), ['Sofie Janssens is my neighbour. What should I bring her?', 'Bring Sofie some flowers.', 'Bring Sofie some flowers.']);
});

/* ---- reading for names: in which order, what the local model answers, and how long it may take ---- */
// A request to the local model that asks for names; and a pretend local model that finds these names wherever they
// stand whole in what it reads.
const forNames = b => /^List the personal names/.test(bodySys(b));
const finds = (...names) => r => ({ text: JSON.stringify(names.filter(n => r.said.includes(n))) });

test('under the mask, the newest message is read for names first, before earlier turns that stayed on your computer', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  await ui.use('local', 'local-test-model');
  app.model.script(r => kind(r) === 'names' ? finds('Piet Peeters')(r) : r.stream ? { text: 'Noted.' } : null);
  await ui.say('We talked about the garden, the hedge and the fence again. '.repeat(120));      // about 7000 characters, no names
  await ui.reply(/Noted\./);
  await ui.use('anthropic', 'claude-sonnet-5');
  // the local model takes its time over the long earlier message: its request waits until the test lets it go
  const slow = await hold(b => forNames(b) && /the hedge and the fence/.test(JSON.stringify(b)));
  app.model.requests.length = 0;
  await ui.say('Please write to Piet Peeters about the party.');
  await until(() => slow.count() > 0, 'the local model reading the earlier message');
  assert.deepEqual(sent('names').map(r => r.said).slice(0, 1), ['Please write to Piet Peeters about the party.']);
  await slow.release();
  await ui.reply(/Noted\./);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Piet|Peeters/), []);
  assert.deepEqual(await steps(), ['Masked 1 private value | 1 new']);
});

test('under the mask, a message the local server will not read holds the reply, and Retry sends it once the server reads it', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  let small = true;
  // the local server is too small for the message: it refuses it, also when it is asked with less room for the answer
  app.model.script(r => kind(r) !== 'names' ? null : small && /tulips/.test(r.said) ? { error: { status: 400, message: 'The context is too long for this model.' } } : finds('Sofie Janssens')(r));
  await ui.say('say: Sofie Janssens grows tulips.');
  await ui.reply();
  assert.deepEqual(sent('names').map(r => r.said).filter(s => /tulips/.test(s)), ['say: Sofie Janssens grows tulips.', 'say: Sofie Janssens grows tulips.']);
  assert.deepEqual(sent('chat'), []);
  assert.deepEqual(await steps(), ['Nothing was sent | your local model gave an error while it looked for names']);
  small = false;
  await answer().hover(); await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  await ui.reply(/grows tulips/);
  assert.equal(sent('chat')[0].said, 'say: ⟦NAME-1⟧ grows tulips.');
});

// A list cut off at its limit gives the names it holds whole, and they are kept; the rest of the text is not read, so
// nothing is sent still. (Before MASK-AFTER step 2 a cut-off list kept no names. A list of objects, each with a name,
// was no usable answer here too; it is a list of names now, read at once: test/ui/mask-reading.test.js.)
for (const [what, bad, kept] of [['refuses in words', 'Sorry, I cannot help with listing personal data.', []], ['is cut off at its limit', '["Sofie Janssens", "Tom Ma', ['Sofie Janssens']]]) {
  test(`under the mask, nothing is sent when the local model ${what}, also when it is asked once more`, async () => {
    await fresh({ local: true, set: { mask: { on: true } } });
    let broken = true;
    app.model.script(r => kind(r) !== 'names' ? null : broken ? { text: bad } : finds('Sofie Janssens')(r));
    await ui.say('say: Sofie Janssens moved in.');
    await ui.reply();
    assert.deepEqual(sent('names').map(r => r.said).filter(s => /moved in/.test(s)), ['say: Sofie Janssens moved in.', 'say: Sofie Janssens moved in.'], 'asked once more at once');
    assert.deepEqual(sent('chat'), []);
    assert.deepEqual(await steps(), ['Nothing was sent | your local model gave no usable answer when it looked for names']);
    assert.deepEqual(await ui.sl(() => window.__sl.current().maskWords || []), kept, 'the names it gave whole are kept');
    broken = false;
  await answer().hover(); await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
    await ui.reply(/moved in/);
    assert.equal(sent('chat')[0].said, 'say: ⟦NAME-1⟧ moved in.');
  });
}

test('under the mask, a name the local model writes with other capitals than the message is hidden too', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? { text: '["Sofie Janssens"]' } : null);
  await ui.say('say: SOFIE JANSSENS moved in.');
  await ui.reply(/moved in/);
  assert.equal(sent('chat')[0].said, 'say: ⟦NAME-1⟧ moved in.');
});

test('under the mask, a long message is read in pieces that overlap, so that a name where it is cut is read whole', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : null);
  // the local model reads 6000 characters at once; the name starts ten characters before that
  await ui.say('say: ' + 'We sat in the garden. '.repeat(272) + ' Sofie Janssens planted tulips.');
  await ui.reply(/planted tulips/);
  assert.deepEqual(leaks(sent('chat'), /Sofie|Janssens/), []);
});

test('under the mask, Stop ends the reply at once while the local model reads for names', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  const slow = await hold(forNames);
  await ui.say('say: Sofie Janssens moved in.');
  await until(() => slow.count() > 0, 'the local model reading');
  await ui.page.click('#send');                                  // while a reply is written this button stops it
  await ui.page.waitForSelector('#send[aria-label="Send message"]', { timeout: 3000 });
  assert.deepEqual(sent('chat'), []);
});

test('under the mask, a file the local server would not read holds the reply, the other files are read all the same, and Retry reads only what was left', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  let down = true;
  app.model.script(r => kind(r) !== 'names' ? null : down && /Sofie/.test(r.said) ? { error: { status: 500, message: 'The model is still loading.' } } : finds('Sofie Janssens', 'Tom Maes')(r));
  await attach('minutes.txt', 'text/plain', Buffer.from('Minutes. Present: Sofie Janssens.\n'));
  await attach('guests.txt', 'text/plain', Buffer.from('Guests. Present: Tom Maes.\n'));
  await ui.say('say: Keep these lists.');
  await ui.reply();
  assert.deepEqual(sent('chat'), []);
  assert.ok(sent('names').some(r => /Tom Maes/.test(r.said)), 'the file after the one that was not read is read all the same');
  down = false;
  app.model.requests.length = 0;
  await answer().hover(); await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  await ui.reply(/Keep these lists/);
  assert.ok(!sent('names').some(r => /Tom Maes/.test(r.said) && !/Sofie/.test(r.said)), 'the file that was read is not read again');
  assert.deepEqual(leaks(sent('chat'), /Sofie|Janssens|Maes/), []);
});

test('under the mask, a name late in a long file is found too', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : null);
  const shelves = Array.from({ length: 700 }, (_, i) => `Part${String(i).padStart(3, '0')} lies on shelf ${i}.`).join(' ');      // 700 words that could be names
  await attach('inventory.txt', 'text/plain', Buffer.from(`Inventory. ${shelves}\nChecked by Sofie Janssens.\n`));
  await ui.say('say: Summarise the inventory.');
  await ui.reply(/Summarise the inventory/);
  assert.deepEqual(leaks(sent('chat'), /Sofie|Janssens/), []);
});

test('under the mask, a name written in small letters in a file is found too', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? finds('sofie janssens')(r) : null);
  await attach('notes.txt', 'text/plain', Buffer.from('Notes of the meeting.\nPresent: sofie janssens and the board.\n'));
  await ui.say('say: Summarise my notes.');
  await ui.reply(/Summarise my notes/);
  assert.deepEqual(leaks(sent('chat'), /sofie|janssens/i), []);
});

test('under the mask, the name of an attached picture is read for names with the message', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : null);
  await attach('Passport Sofie Janssens.png', 'image/png', PNG);
  await ui.say('say: Is this still valid?');
  await ui.reply(/still valid/);
  assert.deepEqual(sent('names').map(r => r.said), ['Passport Sofie Janssens.png\nsay: Is this still valid?']);
  assert.deepEqual(leaks(sent('chat'), /Sofie|Janssens/), []);
  assert.equal(sent('chat')[0].body.messages[0].content[0].text, '[The image "Passport ⟦NAME-1⟧.png" was not sent: the privacy mask is on and images can\'t be masked.]');
});

test('under the mask, a turn on which the local model is too slow sends nothing, and does not wait for it again over the files of earlier turns', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  await ui.use('local', 'local-test-model');
  app.model.script(r => r.stream ? { text: 'Noted.' } : null);
  await attach('minutes.txt', 'text/plain', Buffer.from('Minutes. Present: Sofie Janssens and Tom Maes.\n'));
  await ui.say('Keep these minutes.');
  await ui.reply(/Noted\./);
  await ui.use('anthropic', 'claude-sonnet-5');
  await quick();
  const stuck = await hold(forNames);                              // the local model does not answer at all
  await ui.say('say: Who was there?');
  await ui.reply();
  assert.equal(stuck.count(), 1, 'the local model was asked once: for the newest message, not for the file of the earlier turn as well');
  assert.deepEqual(app.model.requests.filter(r => r.provider !== 'local'), [], 'nothing went to the service');
  assert.deepEqual(await steps(), ['Nothing was sent | your local model did not finish looking for names within 3 minutes']);
  assert.equal(await answer().locator('.msg-error').innerText(), 'Your local model did not finish looking for names within 3 minutes, so nothing was sent: the privacy mask sends nothing your local model has not read. Choose Retry, or let it wait longer in Settings › Modes › Privacy mask.');
});

// The two messages that the mask held offer the setting they name, next to Retry: the wait for the local model (Settings
// › Modes › Privacy mask) and the local model that reads (Settings › Modes › Save tokens), each with the focus on it.
// Every other held message keeps Check the local model.
test('under the mask, a held message offers the setting it names: the wait, or the local model that reads', async () => {
  const opened = async name => {
    const box = answer().locator('.msg-error-box');
    assert.deepEqual((await box.getByRole('button').allInnerTexts()).map(t => t.trim()), [name]);
    assert.equal(await box.getByRole('button').getAttribute('aria-haspopup'), 'dialog');
    await box.getByRole('button', { name }).click();
    await ui.page.waitForFunction(() => document.getElementById('settings').open && !!document.activeElement && /^(maskWait|maskOn|saveRouter)$/.test(document.activeElement.id), null, { timeout: 15000 });
    const at = await ui.sl(() => ({ page: document.querySelector('#setTabs .set-tab.is-on').id.replace(/^tab-/, ''), focus: document.activeElement.id }));
    await ui.sl(() => document.getElementById('setClose').click());
    await ui.page.waitForFunction(() => !document.getElementById('settings').open);
    return at;
  };
  await fresh({ local: true, set: { mask: { on: true } } });
  await quick();
  await hold(forNames);                                            // the local model does not answer at all
  await ui.say('say: Who was there?');
  await ui.reply();
  assert.match(await answer().locator('.msg-error').innerText(), /^Your local model did not finish looking for names within 3 minutes, /);
  assert.deepEqual(await opened('Change the wait'), { page: 'modes', focus: 'maskWait' });
  // With the mask turned off since, the wait is drawn but cannot be changed: the focus goes to the switch of the mask.
  await ui.sl(() => { window.__sl.S.mask.on = false; window.__sl.saveSettings(); });
  assert.deepEqual(await opened('Change the wait'), { page: 'modes', focus: 'maskOn' });
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? { text: 'Sorry, I cannot help with listing personal data.' } : null);
  await ui.say('say: Sofie Janssens moved in.');
  await ui.reply();
  assert.match(await answer().locator('.msg-error').innerText(), /^Your local model gave no usable answer when it looked for names, /);
  assert.deepEqual(await opened('Choose the local model'), { page: 'modes', focus: 'saveRouter' });
  assert.deepEqual(app.model.requests.filter(r => r.provider !== 'local'), [], 'nothing went to the service');
});

test('under the mask, the local model gets 3 minutes to look for names, as long as you set, or as long as it takes', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  // every time limit the page sets, in milliseconds
  await ui.sl(() => { const t = AbortSignal.timeout; window.__limits = []; AbortSignal.timeout = Object.assign(ms => { window.__limits.push(ms); return t.call(AbortSignal, ms); }, { real: t }); });
  const limits = async q => { await ui.sl(() => { window.__limits.length = 0; }); await ui.say('say: ' + q); await ui.reply(new RegExp(esc(q))); return ui.sl(() => window.__limits.slice()); };
  assert.ok((await limits('First.')).includes(180000), 'three minutes from the start');
  await ui.sl(() => { window.__sl.S.mask.wait = 600; window.__sl.saveSettings(); });
  assert.ok((await limits('Second.')).includes(600000), 'ten minutes when that is set');
  await ui.sl(() => { window.__sl.S.mask.wait = 0; window.__sl.saveSettings(); });
  const none = await limits('Third.');
  assert.ok(!none.includes(180000) && !none.includes(600000), 'no limit for the local model when it may take as long as it takes: ' + none.join(', '));
  await unquick();
});

test('under the mask, the files of earlier turns share one time limit, and nothing is sent when it runs out', async () => {
  await fresh({ local: true, set: { mask: { on: true, wait: 60 } } });
  await ui.use('local', 'local-test-model');
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens', 'Tom Maes')(r) : r.stream ? { text: 'Noted.' } : null);
  await attach('minutes.txt', 'text/plain', Buffer.from('Minutes. Present: Sofie Janssens.\n'));
  await attach('guests.txt', 'text/plain', Buffer.from('Guests. Present: Tom Maes.\n'));
  await ui.say('Keep these lists.');
  await ui.reply(/Noted\./);
  await ui.use('anthropic', 'claude-sonnet-5');
  await quick();
  // the local model needs 1.2 seconds for each file, and the files may take 2 seconds together (1 minute, made quick)
  const slowFiles = async route => {
    let b = null; try { b = route.request().postDataJSON(); } catch {}
    if (b && forNames(b) && /Sofie Janssens|Tom Maes/.test(JSON.stringify(b))) await new Promise(r => setTimeout(r, 1200));
    return route.fallback().catch(() => {});
  };
  await ui.page.route(MODEL, slowFiles);
  try {
    await ui.say('say: Who was there?');
    await ui.reply();
  } finally { await ui.page.unroute(MODEL, slowFiles); }
  assert.deepEqual(app.model.requests.filter(r => r.provider !== 'local' && kind(r) !== 'names'), []);
  assert.deepEqual(await steps(), ['Nothing was sent | your local model did not finish looking for names within 1 minute']);
});

test('under the mask, the names in an attached file are hidden from the request for a work plan', async () => {
  await fresh({ local: true, set: { mask: { on: true }, planMode: true, planReview: true } });
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens', 'Tom Maes')(r)
    : kind(r) === 'plan' ? { text: '{"title":"Minutes","steps":[{"title":"Summarise"},{"title":"List the actions"}]}' } : null);
  await attach('minutes.txt', 'text/plain', Buffer.from('Minutes. Present: Sofie Janssens and Tom Maes.\n'));
  await ui.say('Summarise these minutes in two steps.');
  await planIs(/not started$/);
  assert.equal(sent('plan').length, 1);
  assert.deepEqual(leaks(sent('plan'), /Sofie|Janssens|Maes/), []);
});

test('under the mask, a name typed into a step of the work plan is hidden before that step runs', async () => {
  await fresh({ local: true, set: { mask: { on: true }, planMode: true, planReview: true } });
  app.model.script(r => kind(r) === 'names' ? finds('Piet Peeters')(r)
    : kind(r) === 'plan' ? { text: '{"title":"Two mails","steps":[{"title":"Write the first mail"},{"title":"Write the second mail"}]}' } : r.stream ? { text: 'Done.' } : null);
  await ui.say('Write two mails for the club.');
  await planIs(/not started$/);
  await planButton('Edit steps').click();
  await ui.page.fill('#ed-steps', 'Write the first mail\nWrite the second mail to Piet Peeters');
  await ui.page.click('#edSave');
  app.model.requests.length = 0;
  await planButton('Start').click();
  await planIs(/2 of 2 done$/);
  assert.deepEqual(asked().filter(k => k !== 'names'), ['step 1', 'step 2']);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Piet|Peeters/), []);
});

test('under the mask, a reply written while the mask was off is read for names before the chat goes on', async () => {
  await fresh({ local: true, set: { mask: { on: false } } });
  app.model.script(r => kind(r) === 'names' ? finds('Piet Peeters', 'Mr Peeters')(r)
    : r.stream ? { text: r.provider === 'anthropic' ? 'Dear Mr Peeters, thank you for the flowers.' : 'A warmer version.' } : null);
  await ui.say('Write a short thank-you note to my neighbour Piet Peeters.');
  await ui.reply(/Dear Mr Peeters/);
  await ui.sl(() => { const S = window.__sl.S; S.mask.on = true; window.__sl.saveSettings(); window.__sl.renderModes(); });
  await ui.use('openai', 'gpt-6-sol');
  app.model.requests.length = 0;
  await ui.say('Make it warmer.');
  await ui.reply(/A warmer version/);
  assert.deepEqual(sent('names').map(r => r.said), ['Make it warmer.', 'Dear Mr Peeters, thank you for the flowers.\n\nWrite a short thank-you note to my neighbour Piet Peeters.']);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Piet|Peeters/), []);
  // a reply that came back under the mask is not read again: the service only had placeholders to write it with
  app.model.requests.length = 0;
  await ui.say('Shorter, please.');
  await ui.reply(/A warmer version/);
  assert.deepEqual(sent('names').map(r => r.said), ['Shorter, please.']);
});

test('under the mask, while the local model reads what an agent on your computer said, a step says so, and nothing goes on when it fails', async () => {
  await fresh({ local: true, set: { mask: { on: true }, council: { on: true, rounds: 2 } } });
  await ui.sl(() => { const S = window.__sl.S; S.council.agents[0].model = 'local::local-test-model'; window.__sl.saveSettings(); });
  app.model.script(r => kind(r) === 'names' ? { text: JSON.stringify(someNames(r.said)) } : agentOf(r) === 'Analyst' ? { text: 'Bring Sofie some flowers.' } : panelists(r));
  const reading = await hold(b => forNames(b) && /Bring Sofie/.test(JSON.stringify(b)));
  await ui.say('Sofie Janssens is my neighbour. What should I bring her?');
  await until(() => reading.count() > 0, 'the local model reading what the Analyst said');
  await until(async () => (await steps()).includes('Masking private values | your local model looks for names in what was said'), 'the step while it reads');
  const before = app.model.requests.length;
  await reading.drop();                                          // the local server goes away halfway
  await ui.reply();
  assert.deepEqual(app.model.requests.slice(before).filter(r => r.provider !== 'local' && kind(r) !== 'names').map(kind), [], 'no second round and no final answer');
  assert.deepEqual((await steps()).filter(s => /^Nothing was sent/.test(s)), ['Nothing was sent | your local model could not be reached to look for names']);
});

test('under the mask, the step says that what your connectors return is not masked', async () => {
  await fresh({ set: { mask: { on: true }, connectors: [{ id: 'c1', name: 'Files', url: 'https://mcp.example.com/sse', on: true }] } });
  await ui.say('say: Hello.');
  await ui.reply(/Hello\./);
  assert.deepEqual(await steps(), ['Names not checked | no local model looks for names, so only the built-in patterns and your own words were used, what your connectors return is not masked']);
});

test('under the mask, the step says that a dictated message went to a speech service as sound', async () => {
  await fresh({ set: { mask: { on: true } } });
  // the speech recognition of the browser, as it hands over what it heard
  await ui.sl(() => { window.SpeechRecognition = class { start() { setTimeout(() => { const heard = [{ transcript: 'say: Hello from my voice.' }]; heard.isFinal = true; this.onresult({ resultIndex: 0, results: [heard] }); this.onend(); }); } stop() {} }; });
  try {
    await ui.page.click('#mic');
    await until(async () => (await ui.page.inputValue('#input')) === 'say: Hello from my voice.', 'the dictated text in the message box');
    await ui.page.click('#send');
    await ui.reply(/Hello from my voice\./);
    assert.deepEqual(await steps(), ["Names not checked | no local model looks for names, so only the built-in patterns and your own words were used, what you dictated went to your browser's speech service as sound and was not masked"]);
    await ui.say('say: Typed this time.');
    await ui.reply(/Typed this time\./);
    assert.deepEqual(await steps(), ['Names not checked | no local model looks for names, so only the built-in patterns and your own words were used']);
  } finally { await ui.sl(() => { delete window.SpeechRecognition; }); }
});

/* ---- reading for names with a local model as it really is ---- */
// A pretend local model that keeps to the length the request allows (max_tokens), as a real one does: its answer
// stops there, counted generously as 4 characters a token.
const within = answer => r => { const text = answer(r).text, cap = (r.body.max_tokens || 0) * 4; return { text: cap ? text.slice(0, cap) : text }; };
// 150 people: 15 first names and 10 family names.
const FIRST = ['Jan', 'Piet', 'Els', 'Tom', 'Griet', 'Wim', 'Lies', 'Koen', 'Sara', 'Bart', 'Ine', 'Dirk', 'Eva', 'Joris', 'Mieke'];
const PEOPLE = FIRST.flatMap(f => ['Peeters', 'Maes', 'Jacobs', 'Mertens', 'Willems', 'Claes', 'Goossens', 'Wouters', 'Dubois', 'Hermans'].map(l => `${f} ${l}`));
const anyOf = list => new RegExp(list.map(esc).join('|'));
// A pretend local model that writes a name with one space, as a person writes it, also where the text breaks it over
// two lines or holds a non-breaking space in it.
const findsAsWritten = (...names) => r => ({ text: JSON.stringify(names.filter(n => new RegExp(n.replace(/ /g, '\\s+')).test(r.said))) });

test('under the mask, a message with many names is read for names whole, and once', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? within(finds(...PEOPLE))(r) : null);
  await ui.say(`say: The guests: ${PEOPLE.join(', ')}.`);
  await ui.reply(/The guests:/);
  assert.deepEqual(leaks(sent('chat'), anyOf(PEOPLE)), []);
  assert.deepEqual(await steps(), ['Masked 150 private values | 150 new']);
  app.model.requests.length = 0;
  await ui.say('say: Who comes first?');
  await ui.reply(/Who comes first/);
  assert.deepEqual(sent('names').map(r => r.said), ['say: Who comes first?'], 'the list of guests is not read again');
  assert.deepEqual(leaks(sent('chat'), anyOf(PEOPLE)), []);
});

test('under the mask, a local model that thinks before it answers gets to its list of names', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  const thought = 'Let me go through the text word by word and decide for each word whether it names a person. '.repeat(20);
  app.model.script(r => kind(r) === 'names' ? within(x => ({ text: `<think>${thought}</think>${finds('Sofie Janssens')(x).text}` }))(r) : null);
  await ui.say('say: Please write to Sofie Janssens about the party.');
  await ui.reply(/about the party/);
  assert.deepEqual(leaks(sent('chat'), /Sofie|Janssens/), []);
  assert.deepEqual(await steps(), ['Masked 1 private value | 1 new']);
});

test('under the mask, a long file with many names is read to its end on the first turn, and not again', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  const all = [...PEOPLE, 'Sofie Janssens'];
  app.model.script(r => kind(r) === 'names' ? within(finds(...all))(r) : null);
  const rows = PEOPLE.map((n, i) => `${n}, member number ${i + 1} since ${2000 + i % 25}, pays the yearly fee by bank transfer in March`);
  await attach('members.txt', 'text/plain', Buffer.from(`Members of the garden club\n${rows.join('\n')}\nThe list was checked by Sofie Janssens.\n`));      // about 14000 characters
  await ui.say('say: Who checked the list?');
  await ui.reply(/checked the list/);
  assert.deepEqual(leaks(sent('chat'), anyOf(all)), []);
  app.model.requests.length = 0;
  await ui.say('say: Thanks.');
  await ui.reply(/Thanks\./);
  assert.deepEqual(sent('names').map(r => r.said), ['say: Thanks.'], 'the file is not read again');
  assert.deepEqual(leaks(sent('chat'), anyOf(all)), []);
});

test('under the mask, a name in small letters in a long file with capitals elsewhere is found too', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? finds('sofie janssens', 'tom maes')(r) : null);
  const lines = n => Array.from({ length: n }, (_, i) => `line ${i}: the hedge was cut and the leaves were swept up.`).join('\n');
  await attach('garden.txt', 'text/plain', Buffer.from(`Minutes of the garden committee\n${lines(150)}\npresent: sofie janssens and tom maes\n${lines(150)}\n`));      // about 17000 characters
  await ui.say('say: Summarise the garden notes.');
  await ui.reply(/Summarise the garden notes/);
  assert.deepEqual(leaks(sent('chat'), /sofie|janssens|maes/i), []);
});

test('under the mask, a list of names followed by a word of explanation with another list in it holds the message, and keeps the names of both', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? { text: r.said.includes('Sofie Janssens') ? '["Sofie Janssens"]\n\nI left out ["Brussels"], because it is a place.' : '[]' } : null);
  await ui.say('say: Please write to Sofie Janssens in Brussels about the party.');
  await ui.reply();
  assert.equal(sent('names').filter(r => r.said.includes('Sofie Janssens')).length, 2, 'asked once more at once');
  assert.deepEqual(sent('chat'), []);
  assert.deepEqual(await steps(), ['Nothing was sent | your local model gave no usable answer when it looked for names']);
  assert.deepEqual(await ui.sl(() => window.__sl.current().maskWords || []), ['Sofie Janssens', 'Brussels']);
});

test('under the mask, a name with a non-breaking space in it is hidden too', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? findsAsWritten('Sofie Janssens')(r) : null);
  await ui.say('say: Please write to Sofie Janssens about the party.');
  await ui.reply(/about the party/);
  assert.equal(sent('chat')[0].said, 'say: Please write to ⟦NAME-1⟧ about the party.');
});

test('under the mask, a name that a text file breaks over two lines is hidden too', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? findsAsWritten('Sofie Janssens', 'Tom Maes')(r) : null);
  await attach('minutes.txt', 'text/plain', Buffer.from('Minutes of the board meeting. Present: Tom Maes and Sofie\nJanssens, who chaired it.\n'));
  await ui.say('say: Summarise the minutes.');
  await ui.reply(/Summarise the minutes/);
  assert.deepEqual(leaks(sent('chat'), /Sofie|Janssens|Maes/), []);
  assert.match(sent('chat')[0].body.messages[0].content[0].text, /Present: ⟦NAME-\d⟧ and ⟦NAME-\d⟧, who chaired it\./);
});

test('under the mask, a name that a PDF breaks over two lines is hidden too', async t => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? findsAsWritten('Sofie Janssens', 'Tom Maes')(r) : null);
  await attach('report.pdf', 'application/pdf', pdf(['Report of the board meeting, written by Tom', 'Maes and read by Sofie Janssens.']));
  await ui.say('say: Summarise the report.');
  await ui.reply(/Summarise the report/);
  if (cdnDown.length) return t.skip('the PDF reader could not be fetched from its CDN: ' + cdnDown[0]);
  assert.deepEqual(leaks(sent('chat'), /Sofie|Janssens|Maes/), []);
});

test('under the mask, a small local model that says in words that there are no names is not taken at its word: it is asked once more, and nothing is sent', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  await ui.use('local', 'local-test-model');
  // a small local model: when there are no names it says so in a sentence, not with []. That says nothing of the street
  // addresses and usernames it is asked for as well.
  app.model.script(r => kind(r) === 'names' ? { text: 'There are no names in this text.' } : r.stream && r.provider === 'local' ? { text: 'Noted.' } : null);
  for (const q of ['The hedge needs trimming.', 'The fence needs paint.']) { await ui.say(q); await ui.reply(/Noted\./); }
  await ui.use('anthropic', 'claude-sonnet-5');
  for (const q of ['What first?', 'And then?']) {
    app.model.requests.length = 0;
    await ui.say('say: ' + q);
    await ui.reply();
    assert.equal(sent('names').filter(r => r.said === 'say: ' + q).length, 2, q + ': asked once more at once');
    assert.ok(sent('names').some(r => /hedge|fence/.test(r.said)), q + ': the turns that stayed on this computer are asked about, and stay unread');
    assert.deepEqual(app.model.requests.filter(r => r.provider !== 'local').map(r => kind(r)), [], q + ': nothing went to the service');
    assert.deepEqual(await steps(), ['Nothing was sent | your local model gave no usable answer when it looked for names'], q);
  }
});

test('under the mask, messages that the local server will not read together are read one by one', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  await ui.use('local', 'local-test-model');
  // a local server with a small context: it will not read more than 2500 characters at once
  app.model.script(r => kind(r) === 'names' ? (r.said.length > 2500 ? { error: { status: 400, message: 'the request exceeds the available context size' } } : finds('Tom Maes')(r))
    : r.stream && r.provider === 'local' ? { text: 'Noted.' } : null);
  await ui.say('Here are my notes. ' + 'We talked about the garden and the fence. '.repeat(58));      // about 2450 characters
  await ui.reply(/Noted\./);
  await ui.say('Tom Maes called about the fence.');
  await ui.reply(/Noted\./);
  await ui.use('anthropic', 'claude-sonnet-5');
  app.model.requests.length = 0;
  await ui.say('say: Who called?');
  await ui.reply(/Who called/);
  assert.deepEqual(leaks(sent('chat'), /Maes/), []);
  assert.deepEqual(await steps(), ['Masked 1 private value | 1 new']);
});

test('under the mask, a message held while the local model gave an error goes out masked on Retry once it works', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  let down = true;
  app.model.script(r => kind(r) === 'names' ? (down ? { error: { status: 500, message: 'The model is still loading.' } } : finds('Sofie Janssens')(r))
    : r.stream ? { text: 'Dear ⟦NAME-1⟧, we would love to see you at the party.' } : null);
  await ui.say('Write an invitation to my neighbour Sofie Janssens for the party.');
  await ui.reply();
  assert.deepEqual(sent('chat'), []);
  assert.deepEqual(await steps(), ['Nothing was sent | your local model gave an error while it looked for names']);
  assert.match(await answer().locator('.msg-error').innerText(), /^Your local model gave an error while it looked for names, so nothing was sent: /);
  down = false;
  await answer().hover(); await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  await ui.reply(/Dear Sofie Janssens/);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Janssens/), []);
  // the reply came back under the mask while all that went out was read: the next turn does not read it for names
  app.model.requests.length = 0;
  await ui.say('Make it shorter.');
  await ui.reply();
  assert.deepEqual(sent('names').map(r => r.said), ['Make it shorter.']);
});

test('under the mask, an answer of your local model that you choose in Compare models is read for names before the chat goes on', async () => {
  await fresh({ local: true, set: { mask: { on: true }, compare: { on: true, models: ['local::local-test-model'] } } });
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens', 'Mrs Janssens')(r)
    : r.provider === 'local' && kind(r) === 'second' ? { text: 'Dear Mrs Janssens, thank you so much for the tulips.' }
    : r.provider === 'anthropic' && r.stream ? { text: /shorter/.test(r.said) ? 'A shorter note.' : 'Dear ⟦NAME-1⟧, thanks for the tulips.' } : null);
  await ui.say('Write a thank-you note to my neighbour Sofie Janssens for the tulips.');
  await ui.reply(/thanks for the tulips/);
  const use = ui.page.locator('.cmp-card button', { hasText: 'Use this answer' });
  await use.waitFor();
  await use.click();
  await until(async () => /Mrs Janssens/.test(await answer().locator('.prose').first().innerText()), 'the answer of the local model in its place');
  app.model.requests.length = 0;
  await ui.say('Make it shorter.');
  await ui.reply(/A shorter note/);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Janssens/), []);
});

test('under the mask, with Extreme saving, the last reply that is sent again word for word is not read for names again', async () => {
  await fresh({ local: true, set: { mask: { on: true }, saveTokens: true, saveExtreme: true } });
  const facts = Array.from({ length: 100 }, (_, i) => `Tulip fact number ${i}.`).join(' ');
  app.model.script(r => kind(r) === 'router' ? route('claude-sonnet-5', 'needs the big model') : kind(r) === 'summary' ? { text: 'Sofie Janssens told about tulips.' }
    : kind(r) === 'names' ? finds('Sofie Janssens')(r) : null);
  await ui.say(`say: Sofie Janssens asked about tulips. ${facts}`);
  await ui.reply(/Tulip fact number 99\./);
  app.model.requests.length = 0;
  await ui.say('say: And what about roses?');
  await ui.reply(/what about roses/);
  assert.match(raw(sent('chat')[0]), /Tulip fact number 99\./, 'the last reply is sent again word for word');
  assert.deepEqual(sent('names').filter(r => r.said.includes('Tulip fact number 99.')).map(r => r.said.slice(0, 40)), [], 'it came back under the mask and is not read again');
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie|Janssens/), []);
});

test('under the mask, in a chat saved before replies were marked, the replies that came back under the mask are not read again', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : null);
  for (const q of ['Is the first question clear?', 'And the second one?']) { await ui.say('say: ' + q); await ui.reply(new RegExp(esc(q))); }
  // the chat as an earlier version saved it: the steps of the replies are there, their marks are not
  await ui.sl(() => { window.__sl.current().messages.forEach(m => { delete m.masked; }); window.__sl.saveChats(); });
  await ui.reload();
  await ui.page.locator('#chatList .chat-item', { hasText: 'Is the first question clear?' }).first().click();
  app.model.requests.length = 0;
  await ui.say('say: And a third?');
  await ui.reply(/And a third\?/);
  assert.deepEqual(sent('names').map(r => r.said), ['say: And a third?']);
});

test('under the mask, a work plan the service made is not read for names again at its steps', async () => {
  await fresh({ local: true, set: { mask: { on: true }, planMode: true } });
  const plan = { title: 'Mails for ⟦NAME-1⟧', steps: [{ title: 'Draft the mail to ⟦NAME-1⟧', detail: 'Friendly, about the garden of ⟦NAME-1⟧' }, { title: 'Check the mail to ⟦NAME-1⟧' }, { title: 'Send the mail to ⟦NAME-1⟧' }] };
  app.model.script(planner(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : null, plan));
  await ui.say('Write three mails for Sofie Janssens.');
  await planIs(/3 of 3 done$/);
  assert.deepEqual(asked(), ['names', 'plan', 'step 1', 'step 2', 'step 3']);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Sofie|Janssens/), []);
});

test('under the mask, when the local model could not read before a work plan was asked for, no plan is asked for and nothing is sent', async () => {
  await fresh({ local: true, set: { mask: { on: true }, planMode: true, planReview: true } });
  app.model.script(r => kind(r) === 'names' ? { error: { status: 500, message: 'out of memory' } }
    : kind(r) === 'plan' ? { text: '{"title":"Two mails","steps":[{"title":"Write the first mail"},{"title":"Write the second mail"}]}' } : null);
  await ui.say('Write two mails for Sofie Janssens.');
  await answer().locator('.msg-error').waitFor();
  await ui.reply();
  assert.deepEqual(app.model.requests.filter(r => r.provider !== 'local').map(kind), []);
  assert.deepEqual(await steps(), ['Nothing was sent | your local model gave an error while it looked for names']);
});

test('under the mask, Stop while the local model reads what an agent said leaves that step stopped', async () => {
  await fresh({ local: true, set: { mask: { on: true }, council: { on: true, rounds: 2 } } });
  await ui.sl(() => { const S = window.__sl.S; S.council.agents[0].model = 'local::local-test-model'; window.__sl.saveSettings(); });
  app.model.script(r => kind(r) === 'names' ? { text: JSON.stringify(someNames(r.said)) } : agentOf(r) === 'Analyst' ? { text: 'Bring Sofie some flowers.' } : panelists(r));
  const reading = await hold(b => forNames(b) && /Bring Sofie/.test(JSON.stringify(b)));
  await ui.say('Sofie Janssens is my neighbour. What should I bring her?');
  await until(() => reading.count() > 0, 'the local model reading what the Analyst said');
  await ui.page.click('#send');                                  // while a reply is written this button stops it
  await ui.page.waitForSelector('#send[aria-label="Send message"]', { timeout: 3000 });
  const rows = await steps(), said = await states(), i = rows.findIndex(s => /what was said/.test(s));
  assert.deepEqual([rows[i], said[i]], ['Masking private values | your local model looks for names in what was said', 'Stopped']);
});

test('under the mask, the role you gave an agent is read for names before it goes to a service', async () => {
  await fresh({ local: true, set: { mask: { on: true }, council: { on: true, rounds: 1 } } });
  await ui.sl(() => { const S = window.__sl.S; S.council.agents[0].role = 'Answer as the lawyer of Tom Maes, who rents the flat at Kerkstraat 12.'; window.__sl.saveSettings(); });
  app.model.script(r => kind(r) === 'names' ? finds('Tom Maes', 'Kerkstraat 12')(r) : panelists(r));
  await ui.say('Can the landlord raise the rent this year?');
  await ui.reply(/The final answer\./);
  assert.match(sysOf(sent('agent').find(r => agentOf(r) === 'Analyst')), /Answer as the lawyer of ⟦NAME-\d⟧, who rents the flat at ⟦NAME-\d⟧\./);
  assert.deepEqual(leaks(app.model.requests.filter(r => r.provider !== 'local'), /Maes|Kerkstraat/), []);
});

/* ---- the name the local model found, and the form it has in the text ---- */
// Everything that went to a service, not to the model on this computer.
const away = () => app.model.requests.filter(r => r.provider !== 'local');
// A pretend local model that writes a name as a person writes it, with a space, also where the text joins its parts
// with an underscore, a dash or a dot, as the name of a file or a web address does.
const spaced = (...names) => r => ({ text: JSON.stringify(names.filter(n => new RegExp(n.split(' ').join('[\\s_.-]+'), 'i').test(r.said))) });

test('under the mask, a name that the name of a picture, a file or a web address writes with underscores or dashes is hidden too', async () => {
  await fresh({ local: true, set: { mask: { on: true }, readLinks: false } });
  app.model.script(r => kind(r) === 'names' ? spaced('Sofie Janssens')(r) : null);
  await attach('IMG_Sofie_Janssens.png', 'image/png', PNG);
  await attach('notes-sofie-janssens.txt', 'text/plain', Buffer.from('Garden: cut the hedge, sweep the leaves.\n'));
  await ui.say('say: Is https://example.com/team/sofie-janssens the right page to send?');
  await ui.reply(/right page/);
  assert.deepEqual(leaks(away(), /sofie[\s_.-]+janssens/i), []);
  // and the reply shows the address as it was written
  assert.match(await answer().locator('.prose').first().innerText(), /https:\/\/example\.com\/team\/sofie-janssens the right page/);
});

test('under the mask, a name that the text writes with a curly apostrophe, a soft hyphen or a hyphen at the end of a line is hidden too', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  // the local model writes each name as it is meant: a straight apostrophe, no hyphen
  app.model.script(r => kind(r) !== 'names' ? null : { text: JSON.stringify([/Sinéad O.Brien/.test(r.said) && "Sinéad O'Brien", /Sofie Jans­sens/.test(r.said) && 'Sofie Janssens',
    /Tom Mer-\ntens/.test(r.said) && 'Tom Mertens'].filter(Boolean)) });
  await attach('minutes.txt', 'text/plain', Buffer.from('Minutes of the residents\' meeting. The meeting was chaired by Tom Mer-\ntens, who thanked everyone for coming.\n'));
  await ui.say('say: Write to Sinéad O’Brien and to Sofie Jans­sens about the minutes.');
  await ui.reply(/about the minutes/);
  assert.deepEqual(leaks(away(), /Brien|Jans­sens|Mer-(?:\s|\\n)*tens/), []);
  assert.match(sent('chat')[0].said, /^say: Write to ⟦NAME-\d⟧ and to ⟦NAME-\d⟧ about the minutes\.$/);
});

test('under the mask, a name with an s or with digits glued to it is hidden too', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  // the local model lists the name as it is, without the s of the Dutch possessive, or the year of a file name
  app.model.script(r => kind(r) === 'names' ? finds('Sofie', 'Janssens')(r) : null);
  await attach('offerte_Janssens2024.txt', 'text/plain', Buffer.from('Price for the new kitchen: 12 400 euro, placed in March.\n'));
  await ui.say('say: Morgen is het Sofies verjaardag. Is deze prijs goed?');
  await ui.reply(/verjaardag/);
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), []);
  assert.match(sent('chat')[0].said, /^say: Morgen is het ⟦NAME-\d⟧s verjaardag\./);
  assert.match(await answer().locator('.prose').first().innerText(), /Morgen is het Sofies verjaardag\./);
});

test('under the mask, names that the local model lists with what kind of name each one is are hidden too', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) !== 'names' ? null
    : { text: r.said.includes('Sofie Janssens') ? '["Sofie Janssens (person)", "Person: Tom Maes", "Company: Bouwbedrijf Peeters (company)"]' : '[]' });
  await ui.say('say: Write to Sofie Janssens and Tom Maes of Bouwbedrijf Peeters about the invoice.');
  await ui.reply(/the invoice/);
  assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes|Peeters/), []);
  assert.deepEqual(await steps(), ['Masked 3 private values | 3 new']);
});

test('under the mask, the local model is asked for every form in which a name appears', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  await ui.say('say: Hello.');
  await ui.reply(/Hello\./);
  assert.match(sysOf(sent('names')[0]), / List every form in which a name appears, also a first name or surname on its own\./);
});

test('under the mask, a local server with a small context reads a long file once it is given less room for its answer', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  // as vLLM does: a request whose text and room for the answer (max_tokens) do not fit in 4096 tokens is refused
  const fits = r => Math.ceil(JSON.stringify(r.body.messages || []).length / 4) + (+r.body.max_tokens || 0) <= 4096;
  app.model.script(r => kind(r) !== 'names' ? null : fits(r) ? finds('Sofie Janssens')(r) : { error: { status: 400, message: 'This model\'s maximum context length is 4096 tokens.' } });
  const points = n => Array.from({ length: n }, (_, i) => `Point ${i + 1}: the hedge along the street is cut back to one metre.`).join('\n');
  await attach('minutes.txt', 'text/plain', Buffer.from(`Minutes of the residents' meeting\n${points(36)}\nChaired by Sofie Janssens.\n${points(36)}\n`));      // about 4600 characters
  await ui.say('say: Summarise the minutes.');
  await ui.reply(/Summarise the minutes/);
  assert.deepEqual(leaks(away(), /Janssens/), []);
  assert.deepEqual(await steps(), ['Masked 1 private value | 1 new']);
});

/* ---- what came back while the local model did not look for names ---- */

test('under the mask, a reply written while the local model did not look for names is read for names once it does', async () => {
  await fresh({ local: true, set: { mask: { on: true, detect: false } } });
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens', 'Ms Janssens')(r)
    : r.stream ? { text: /shorter/.test(r.said) ? 'A shorter invitation.' : 'Dear Ms Janssens, we would love to see you at the party on Saturday.' } : null);
  await ui.say('Write an invitation to my neighbour Sofie Janssens for the party.');
  await ui.reply(/Dear Ms Janssens/);
  await ui.sl(() => { window.__sl.S.mask.detect = true; window.__sl.saveSettings(); });          // "Let your local model spot names" switched on
  app.model.requests.length = 0;
  await ui.say('Make it shorter.');
  await ui.reply(/A shorter invitation/);
  assert.deepEqual(leaks(away(), /Janssens/), []);
});

test('under the mask, a work plan made while the local model did not look for names is read for names once it does', async () => {
  await fresh({ local: true, set: { mask: { on: true, detect: false }, planMode: true, planReview: true } });
  const plan = { title: 'Mails for Ms Janssens', steps: [{ title: 'Write the first mail to Ms Janssens' }, { title: 'Write the second mail to Ms Janssens' }] };
  app.model.script(planner(r => kind(r) === 'names' ? finds('Sofie Janssens', 'Ms Janssens')(r) : null, plan));
  await ui.say('Write two mails for my neighbour Sofie Janssens.');
  await planIs(/not started$/);
  await ui.sl(() => { window.__sl.S.mask.detect = true; window.__sl.saveSettings(); });
  app.model.requests.length = 0;
  await planButton('Start').click();
  await planIs(/2 of 2 done$/);
  assert.deepEqual(leaks(away(), /Janssens/), []);
});

/* ---- how often the local model is asked ---- */
// A local model that finds no names: the empty list, which counts as read.
const noNames = { text: '[]' };
// One turn on the service: how many requests for names it made, and how many of them were about texts that fit about.
async function turn(q, about) {
  app.model.requests.length = 0;
  await ui.say('say: ' + q);
  await ui.reply(new RegExp(esc(q)));
  return [sent('names').length, sent('names').filter(r => about.test(r.said)).length];
}

test('under the mask, earlier texts in which the local model finds no names are asked about together, once, also after the page is loaded again', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  await ui.use('local', 'local-test-model');
  app.model.script(r => kind(r) === 'names' ? noNames : r.stream && r.provider === 'local' ? { text: 'Noted.' } : null);
  for (let i = 1; i <= 6; i++) { await ui.say(`Garden note ${i}: the hedge by the shed needs trimming.`); await ui.reply(/Noted\./); }
  await ui.use('anthropic', 'claude-sonnet-5');
  const turns = [await turn('What first?', /Garden note/), await turn('And then?', /Garden note/), await turn('Anything else?', /Garden note/)];
  const id = await ui.sl(() => window.__sl.current().id);
  await ui.reload();
  await ui.sl(id => window.__sl.openChat(id), id);
  turns.push(await turn('After the reload?', /Garden note/));
  // the first turn: the new message on its own and the earlier texts together; after that only the new message
  assert.deepEqual(turns, [[2, 1], [1, 0], [1, 0], [1, 0]]);
});

test('under the mask, what is remembered in which the local model finds no names is not asked about again in every new chat', async () => {
  const facts = Array.from({ length: 8 }, (_, i) => ({ id: 'f' + i, text: `The user waters raised bed number ${i} on Mondays.`, at: 1 }));
  await fresh({ local: true, set: { mask: { on: true }, memory: { on: true, items: facts } } });
  app.model.script(r => kind(r) === 'names' ? noNames : null);
  const asked = [];
  for (const q of ['Hello.', 'Good morning.', 'Hi there.']) {
    await ui.page.click('#newChat');
    asked.push((await turn(q, /raised bed/))[1], (await turn('Thanks.', /raised bed/))[1]);
  }
  // in the first chat they are asked about together, once; after that they count as read, also in a new chat
  assert.deepEqual(asked, [1, 0, 0, 0, 0, 0]);
});

test('under the mask, a local server that gives an error holds every turn, and is not asked more often on every turn', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? { error: { status: 500, message: 'model failed to load' } } : null);
  const asked = [];
  for (const q of ['Question 1?', 'Question 2?', 'Question 3?', 'Question 4?']) {
    app.model.requests.length = 0;
    await ui.say('say: ' + q);
    await ui.reply();
    assert.deepEqual(sent('chat'), [], q);
    asked.push(sent('names').length);
  }
  // the new message on its own, then the earlier texts together: they stay unread, to be read once the server works
  assert.deepEqual(asked, [1, 2, 2, 2]);
});

test('under the mask, a file in which the local model finds no names is read once', async () => {
  await fresh({ local: true, set: { mask: { on: true } } });
  app.model.script(r => kind(r) === 'names' ? noNames : null);
  const weeks = Array.from({ length: 40 }, (_, i) => `Week ${i + 1}: the hedge was trimmed, the roses got water and the fence got a new coat of paint.`).join('\n');
  await attach('garden.txt', 'text/plain', Buffer.from(weeks));
  const reads = [];
  for (const q of ['What did we do in the garden?', 'Thanks.', 'And now?', 'One more.']) reads.push((await turn(q, /Week 1:/))[1]);
  assert.deepEqual(reads, [1, 0, 0, 0]);
});

/* ---- Compare models with the mask off ---- */

test('with the mask off, Compare models saves no mark of the mask with the answers, also when the other one is chosen', async () => {
  await fresh({ set: { compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } } });
  app.model.script(twice);
  await ui.say('Which is better, A or B?');
  await ui.reply(/Sonnet says A\./);
  await until(() => ui.sl(() => { const m = window.__sl.current().messages[1]; return !!m.compare && !m.compare[0].busy; }), 'the second answer');
  const marks = () => ui.sl(() => { const m = window.__sl.current().messages[1]; return ['masked' in m, ...m.compare.map(c => 'masked' in c)]; });
  assert.deepEqual(await marks(), [false, false]);
  await ui.page.locator('.cmp-card button', { hasText: 'Use this answer' }).click();
  assert.equal(await toast(), 'Continuing with Claude Haiku 5.5');
  assert.deepEqual(await marks(), [false, false]);
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
