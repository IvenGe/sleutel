'use strict';
// The canvas rewrites in view: a change comes in as it is written, over the text, which stays as it was until the change
// is whole; Stop ends it, and what came becomes a version only with Keep what came; a change cut off at the length limit,
// refused by the service or broken off never takes the place of the canvas, and says so. A change and what it held belong
// to the chat it was asked in, also while another chat is open or the chat comes anew from the server. Under the privacy
// mask the screen shows the real names and the wire the placeholders. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/canvas-live.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');
const { A, C } = require('../mock/events');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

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
    assert.equal(await toastText(), 'Canvas updated');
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
    assert.equal(await toastText(), 'Canvas updated');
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
    assert.equal(await toastText(), 'The change was stopped. The canvas is as it was.');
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
  assert.equal(await toastText(), CUT);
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
    assert.equal(await toastText(), await page.evaluate(async () => (await import('/app/chat/api.js')).explain(Object.assign(new Error('Broken.'), { status: 500 }), window.__sl.S.provider)));
    assert.equal(await helds(), 0);
  } finally { app.model.script(null); }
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
  assert.equal(await toastText(), BROKE);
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
  assert.equal(await toastText(), CUT, 'nothing to keep');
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

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
