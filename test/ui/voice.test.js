'use strict';
// Talking with Sleutel without the hands (features/voice.js): the hands-free button next to the microphone listens, sends
// what was said after a pause of two seconds, reads the reply aloud and listens again, until Stop or a minute without
// speech. Reading aloud stops when another chat opens, a new chat starts or Sleutel locks, and the voice bar keeps a Stop
// in reach from anywhere, in a dialog too. The speech of the browser is stood in for (SPEECH below), and the page has a
// clock that the tests move on (page.clock), so that a pause or a minute takes no time. With a Sleutel of its own:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/voice.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, page;

// What stands in for the speech of the browser, in every tab of a context.
// - A speech recognition: every recognizer made is in window.__recs; stop() ends it a moment later (onend), abort() too
//   (onerror 'aborted', then onend). window.__hear([[words, final], …]) is what the last one heard, window.__speech('start'
//   or 'end') says that someone began or stopped speaking, window.__endRec(error) ends it by itself (Chrome ends one after
//   a while of silence), and with window.__failStart a start() throws.
// - A speech synthesis with a queue: speaking and pending are true while it reads. Each piece is read in window.__readMs
//   (30 ms), or until window.__readDone() while window.__holdReading is set. window.__spoken holds what was read (empty
//   pieces are left out) and window.__spokenBy the voice of each piece; cancel() empties the queue, counts window.__cancels
//   and calls no onend. Its voices are window.__voiceList: one on this device, one that sends the text to Google.
// opts leave the recognition or the synthesis out, as a browser without them.
const SPEECH = opts => {
  const o = opts || {};
  window.__voiceList = [{ voiceURI: 'test-samantha', name: 'Samantha', lang: 'en-US', localService: true, default: true },
    { voiceURI: 'test-google-us', name: 'Google US English', lang: 'en-US', localService: false, default: false }];
  window.__spoken = []; window.__spokenBy = []; window.__cancels = 0; window.__readMs = 30; window.__holdReading = false;
  const queue = [], listeners = {};
  let now = null, timer = 0;
  const synth = { speaking: false, pending: false, paused: false,
    getVoices: () => window.__voiceList.slice(),
    speak(u) { if (!u || !u.text) return; queue.push(u); if (!now) next(); else synth.pending = true; },
    cancel() { window.__cancels++; queue.length = 0; clearTimeout(timer); timer = 0; now = null; synth.speaking = synth.pending = false; },
    pause() {}, resume() {},
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] || []).filter(f => f !== fn); },
    dispatchEvent(e) { (listeners[e.type] || []).slice().forEach(f => f(e)); return true; } };
  function next() {
    now = queue.shift() || null; synth.speaking = !!now; synth.pending = queue.length > 0;
    if (!now) return;
    window.__spoken.push(now.text.trim()); window.__spokenBy.push(now.voice ? now.voice.name : '');
    if (!window.__holdReading) timer = setTimeout(end, window.__readMs);
  }
  function end() { const u = now; clearTimeout(timer); timer = 0; now = null; if (u && u.onend) u.onend({}); next(); }
  window.__readDone = () => { while (now) end(); };
  if (o.synthesis === false) Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true });
  else {
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text == null ? '' : String(text); this.lang = ''; this.voice = null; this.rate = 1; this.onend = this.onerror = null; } };
  }
  window.__recs = []; window.__failStart = false;
  class Recognition {
    constructor() { this.lang = ''; this.continuous = false; this.interimResults = false; this.onresult = this.onend = this.onerror = this.onspeechstart = this.onspeechend = null; this.running = false; window.__recs.push(this); }
    start() { if (window.__failStart) throw new Error('the recognition could not start'); this.running = true; }
    stop() { if (!this.running) return; this.running = false; setTimeout(() => { if (this.onend) this.onend(); }, 0); }
    abort() { if (!this.running) return; this.running = false; setTimeout(() => { if (this.onerror) this.onerror({ error: 'aborted' }); if (this.onend) this.onend(); }, 0); }
  }
  if (o.recognition === false) for (const k of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(window, k, { value: undefined, configurable: true, writable: true });
  else window.SpeechRecognition = window.webkitSpeechRecognition = Recognition;
  const last = () => window.__recs[window.__recs.length - 1];
  window.__hear = parts => { const r = last(); if (r && r.onresult) r.onresult({ resultIndex: 0, results: parts.map(([t, f]) => Object.assign([{ transcript: t, confidence: 1 }], { isFinal: !!f })) }); };
  window.__speech = what => { const r = last(), f = r && r['onspeech' + what]; if (f) f({}); };
  window.__endRec = error => { const r = last(); if (!r || !r.running) return; r.running = false; if (error && r.onerror) r.onerror({ error }); if (r.onend) r.onend(); };
};

// Every toast as it shows (a toast goes after a few seconds, and the clock is moved on): window.__toasts.
const TOASTS = () => {
  const watch = () => {
    const t = document.getElementById('toast'); if (!t) return;
    let last = '';
    window.__toasts = [];
    new MutationObserver(() => {
      const text = t.classList.contains('is-on') ? (t.querySelector('.toast-text') || t).textContent : '';
      if (text && text !== last) window.__toasts.push(text);
      last = text;
    }).observe(t, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch();
};

const PASS = 'correct horse battery staple';
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await ui.ctx.addInitScript(SPEECH); await ui.ctx.addInitScript(TOASTS);
  // The page gets a clock that the tests move on where they wait for a pause or a minute (time also runs by itself).
  await page.clock.install();
  await ui.reload();
  await ui.use('anthropic', 'claude-haiku-5-5');
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const S = (fn, arg) => ui.sl(fn, arg);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, what, ms = 15000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(25); } };
const ff = ms => page.clock.fastForward(ms);
// The requests for a reply (a name for the chat and the reading for names are not streamed).
const replies = () => app.model.requests.filter(r => r.stream);
const pressed = () => page.getAttribute('#handsFree', 'aria-pressed');
const recs = () => page.evaluate(() => window.__recs.length);
const running = () => page.evaluate(() => window.__recs.filter(r => r.running).length);
const hear = parts => page.evaluate(p => window.__hear(p), parts);
const spoken = () => page.evaluate(() => window.__spoken.slice());
const cancels = () => page.evaluate(() => window.__cancels);
const box = () => page.inputValue('#input');
const toasts = () => page.evaluate(() => window.__toasts.slice());
const lastToast = () => page.evaluate(() => window.__toasts[window.__toasts.length - 1] || '');
const toasted = text => until(async () => (await toasts()).includes(text), `the toast "${text}"`);
const noToasts = () => page.evaluate(() => { window.__toasts.length = 0; });
const focused = () => page.evaluate(() => { const a = document.activeElement; return a ? a.id || a.getAttribute('aria-label') || a.tagName : null; });
// The voice bar: what its state says, the name of its Stop, and whether it stands in a dialog.
const bar = () => page.evaluate(() => {
  const b = document.getElementById('voiceBar'); if (!b) return null;
  const s = b.querySelector('[role="status"]'), stop = b.querySelector('button');
  return { said: s ? s.textContent : '', stop: stop ? stop.getAttribute('aria-label') : '', inDialog: !!b.closest('dialog') };
});
const says = what => until(async () => ((await bar()) || {}).said === what, `the bar to say ${what}`);
// Every state the bar said, in order, from now on.
const recordBar = () => page.evaluate(() => {
  window.__barSaid = []; let last = null;
  if (window.__barWatch) window.__barWatch.disconnect();
  window.__barWatch = new MutationObserver(() => {
    const s = document.querySelector('#voiceBar [role="status"]'), t = s ? s.textContent : '';
    if (t && t !== last) window.__barSaid.push(t);
    last = t;
  });
  window.__barWatch.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
});
const barSaid = () => page.evaluate(() => window.__barSaid.slice());
// Whether the Stop of the bar is what is at its own centre: nothing lies over it.
const stopOnTop = () => page.evaluate(() => {
  const b = document.querySelector('#voiceBar button'); if (!b) return 'no bar';
  const r = b.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return at === b || b.contains(at) ? 'stop' : at ? at.id || String(at.className) || at.tagName : 'nothing';
});
const lastUser = () => S(() => { const c = window.__sl.current(); const u = c && c.messages.filter(m => m.role === 'user').pop(); return u ? { text: (u.content.find(b => b.type === 'text') || {}).text, dictated: u.dictated || null } : null; });
const openChat = id => S(id => window.__sl.openChat(id), id);
const closeSettings = () => page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });

// Each test starts with hands-free off, nothing read aloud, no dialog, an empty message box and a new chat.
async function reset() {
  await page.evaluate(() => {
    const b = document.querySelector('#voiceBar button'); if (b) b.click();
    window.__holdReading = false; window.__readDone(); window.__failStart = false;
    for (const d of document.querySelectorAll('dialog[open]')) if (d.id !== 'unlock') d.close();
  });
  app.model.script(null);
  await S(() => { const sl = window.__sl, s = sl.S; s.planMode = false; s.voice.autoRead = false; sl.saveSettings(); sl.renderModes(); sl.newChat(); });
  await page.fill('#input', '');
  await noToasts();
}
// A new chat with one question and its answer; gives its id.
async function chat(text, re) {
  await reset();
  await ui.say(text); await ui.reply(re);
  return S(() => window.__sl.current().id);
}
// Hands-free on, as a tap does it, and listening.
async function tap() { await page.click('#handsFree'); await says('Listening…'); }
// Words heard, and the pause after them.
async function talk(words) { await hear([[words, true]]); await ff(2100); }

test('hands-free is offered only where the browser can listen and read aloud', async () => {
  await reset();
  const shape = () => page.evaluate(() => {
    const b = document.getElementById('handsFree');
    return b && { after: b.previousElementSibling ? b.previousElementSibling.id : '', pressed: b.getAttribute('aria-pressed'), name: b.getAttribute('aria-label'),
      title: b.title, shown: !b.hidden && b.getClientRects().length > 0 };
  });
  assert.deepEqual(await shape(), { after: 'mic', pressed: 'false', name: 'Talk hands-free', title: 'Talk hands-free: Sleutel listens, answers aloud and listens again', shown: true });
  // Whoever chose OpenAI for speech to text does not want the browser's recognition to hear them.
  await S(() => window.__sl.openSettingsTab('voice'));
  await page.selectOption('#voiceEngine', 'openai');
  assert.equal((await shape()).shown, false, 'no hands-free with OpenAI for speech to text');
  await page.selectOption('#voiceEngine', 'auto');
  assert.equal((await shape()).shown, true, 'hands-free again with Automatic');
  await closeSettings();
  // A browser without speech recognition, and one without speech synthesis: no button. Each in a browser of its own
  // whose calls to the server all fail, so that it changes nothing for the other tests.
  for (const opts of [{ recognition: false }, { synthesis: false }]) {
    const ctx = await page.context().browser().newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); } catch {} });
      await ctx.addInitScript(SPEECH, opts);
      await ctx.route(/\/api\//, r => r.abort());
      const p = await ctx.newPage(); await p.goto(app.url);
      await p.waitForFunction(() => window.__sl && window.__sl.sync && document.getElementById('mic').getAttribute('aria-pressed') === 'false', null, { timeout: 30000 });
      assert.equal(await p.evaluate(() => { const b = document.getElementById('handsFree'); return !!b && !b.hidden && b.getClientRects().length > 0; }), false, JSON.stringify(opts));
    } finally { await ctx.close(); }
  }
});

test('a hands-free round: words, a pause, the send, the reply read aloud, and listening again', async () => {
  await chat('say: Trees are tall.', /Trees are tall/);
  await page.focus('#input');
  await recordBar();
  // The tap moves no focus: a click that comes without one, as a tap of a switch control can.
  await page.locator('#handsFree').dispatchEvent('click');
  assert.equal(await pressed(), 'true');
  await says('Listening…');
  assert.equal(await running(), 1, 'one recognizer listens');
  assert.equal(await focused(), 'input', 'the focus stays where it was');
  await toasted('Hands-free: speak, then pause. Sleutel answers aloud and listens again.');
  const sent = replies().length;
  await hear([['say: Trees grow slowly.', true]]);
  assert.equal(await box(), 'say: Trees grow slowly.');
  await ff(1900);
  assert.equal(replies().length, sent, 'nothing is sent before the pause is over');
  assert.equal(await running(), 1);
  await ff(200);
  await until(() => replies().length === sent + 1, 'the message to go');
  assert.equal(await running(), 0, 'the recognizer stopped before the send');
  assert.equal(replies()[sent].said, 'say: Trees grow slowly.');
  assert.deepEqual(await lastUser(), { text: 'say: Trees grow slowly.', dictated: 'browser' });
  assert.equal(await box(), '');
  await until(async () => (await spoken()).includes('Trees grow slowly.'), 'the reply to be read aloud');
  await until(async () => (await barSaid()).includes('Reading the reply…'), 'the bar to say Reading the reply…');
  await ff(500);
  await says('Listening…');
  assert.equal(await running(), 1, 'a new recognizer listens');
  const said = await barSaid();
  assert.deepEqual(said.filter(s => s !== 'Sending…'), ['Listening…', 'Sleutel is answering…', 'Reading the reply…', 'Listening…']);
  assert.equal(await pressed(), 'true');
  await page.click('#voiceBar button');
  await toasted('Hands-free ended.');

  // Started on the start screen, the round goes on in the chat its send made.
  await S(() => window.__sl.newChat());
  await tap();
  const before = replies().length;
  await talk('say: Leaves fall in autumn.');
  await until(() => replies().length === before + 1, 'the message to go');
  await until(async () => (await spoken()).includes('Leaves fall in autumn.'), 'the reply to be read aloud');
  await ff(500);
  await says('Listening…');
  assert.equal(await running(), 1);
  assert.equal(await pressed(), 'true', 'the new chat is the chat of the round');
  assert.deepEqual(await lastUser(), { text: 'say: Leaves fall in autumn.', dictated: 'browser' });
  // Stop reading on the reply skips the reading, and it listens again.
  await page.evaluate(() => { window.__holdReading = true; });
  await talk('say: Pines stay green.');
  await until(async () => (await spoken()).includes('Pines stay green.'), 'the reply to be read aloud');
  const made = await recs();
  await page.locator('.msg-assistant').last().locator('button[title="Stop reading"]').click();
  await ff(500);
  await says('Listening…');
  assert.deepEqual([await recs(), await running(), await pressed()], [made + 1, 1, 'true']);
  await page.evaluate(() => { window.__holdReading = false; window.__readDone(); });
  await page.click('#voiceBar button');
});

test('nothing is sent while the person is still speaking', async () => {
  await chat('say: Rivers are long.', /Rivers are long/);
  await tap();
  const sent = replies().length, words = 'say: Rivers run to the sea and the sea is wide.'.split(' ');
  // What is heard keeps coming, every 1.5 s for 6 s: never a pause of two seconds.
  for (let k = 1; k <= 4; k++) { await hear([[words.slice(0, k * 3).join(' '), false]]); await ff(1500); }
  assert.equal(replies().length, sent, 'nothing sent while words come in');
  await hear([[words.join(' '), true]]);
  // Someone speaks without a word heard yet: no send for as long as they speak.
  await page.evaluate(() => window.__speech('start'));
  await ff(4000);
  assert.equal(replies().length, sent, 'nothing sent while someone speaks');
  await page.evaluate(() => window.__speech('end'));
  await ff(1900);
  assert.equal(replies().length, sent);
  // The reading is held, so that no new recognizer listens yet: what the old one hears comes after the send.
  await page.evaluate(() => { window.__holdReading = true; });
  await ff(200);
  await until(() => replies().length === sent + 1, 'the message to go');
  await sleep(300);
  assert.equal(replies().length, sent + 1, 'sent once');
  assert.equal(replies()[sent].said, words.join(' '), 'the whole text');
  await hear([['and more words', true]]);
  assert.equal(await box(), '', 'a result after the send writes nothing');
  await page.evaluate(() => { window.__holdReading = false; window.__readDone(); });
  await page.click('#voiceBar button');
});

test('Stop is in reach from anywhere and ends it all', async () => {
  // A long chat scrolled up.
  const long = Array.from({ length: 60 }, (_, k) => `Line ${k + 1} of a long answer about trees.`).join('\n\n');
  await chat('say: ' + long, /Line 60 of a long answer/);
  await page.evaluate(() => { document.getElementById('scroll').scrollTop = 0; });
  await tap();
  assert.equal(await stopOnTop(), 'stop', 'with the chat scrolled up');
  // With the canvas open.
  await S(() => { const sl = window.__sl, c = sl.current(); c.canvas = { title: 'Notes', kind: 'doc', lang: '', file: '', open: true, vi: 0, versions: [{ text: 'Trees grow slowly.', at: Date.now(), note: 'Start' }] }; sl.saveChats(); sl.renderAll(); });
  await page.waitForSelector('#canvas:not([hidden])');
  assert.equal(await stopOnTop(), 'stop', 'with the canvas open');
  await S(() => { const sl = window.__sl, c = sl.current(); c.canvas.open = false; sl.saveChats(); sl.renderAll(); });
  // On a phone, with the list of chats open.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(async () => (await import('/app/ui/theme.js')).setSide(false));
  assert.equal(await stopOnTop(), 'stop', 'on a phone with the sidebar open');
  await page.evaluate(async () => (await import('/app/ui/theme.js')).setSide(true));
  // With Settings open the bar stands in the dialog, and Stop there ends hands-free; the focus stays in Settings.
  await S(() => window.__sl.openSettingsTab('voice'));
  await until(async () => ((await bar()) || {}).inDialog, 'the bar in Settings');
  assert.equal(await stopOnTop(), 'stop', 'on a phone with Settings open');
  await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(await stopOnTop(), 'stop', 'with Settings open');
  await page.focus('#voiceEngine');
  await page.click('#voiceBar button');
  await toasted('Hands-free ended.');
  assert.equal(await pressed(), 'false');
  assert.equal(await bar(), null);
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('#settings')), true, 'the focus stays in Settings');
  await closeSettings();

  // Stop while the reply is read: the recognizer, the reading and the bar go; the focus goes back to the button.
  await reset();
  await tap();
  await page.evaluate(() => { window.__holdReading = true; });
  await talk('say: Oaks live long.');
  await until(async () => (await spoken()).includes('Oaks live long.'), 'the reply to be read aloud');
  const was = await cancels();
  await page.click('#voiceBar button');
  await toasted('Hands-free ended.');
  assert.equal(await running(), 0, 'no recognizer runs');
  assert.ok(await cancels() > was, 'the reading was cancelled');
  assert.equal(await pressed(), 'false');
  assert.equal(await bar(), null);
  assert.equal(await focused(), 'handsFree');
  await ff(1000);
  assert.equal(await running(), 0, 'nothing listens again');

  // The same through the hands-free button, and through the microphone, which starts no dictation then.
  await reset();
  await tap();
  await page.click('#handsFree');
  await toasted('Hands-free ended.');
  assert.deepEqual([await pressed(), await bar(), await running()], ['false', null, 0]);
  await reset();
  await tap();
  const made = await recs();
  await page.click('#mic');
  await toasted('Hands-free ended.');
  assert.deepEqual([await pressed(), await bar(), await running(), await recs()], ['false', null, 0, made]);
  assert.equal(await page.getAttribute('#mic', 'aria-pressed'), 'false', 'no dictation starts');
});

test('a minute without speech ends hands-free', async () => {
  await reset();
  await tap();
  await ff(30000);
  const made = await recs();
  // Chrome ends a recognition by itself after a while of silence: it is started again at once.
  await page.evaluate(() => window.__endRec('no-speech'));
  assert.deepEqual([await recs(), await running()], [made + 1, 1]);
  await ff(29000);
  assert.equal(await pressed(), 'true', 'still on after 59 s');
  await ff(2000);
  await until(async () => (await pressed()) === 'false', 'hands-free to end');
  await toasted('Hands-free ended after a minute without speech.');
  assert.deepEqual([await running(), await bar()], [0, null]);
});

test('what ends a round says why, and what does not end it', async () => {
  // Typing in the message box.
  await reset();
  await tap();
  await page.type('#input', 'my own words');
  await toasted('Hands-free ended: the message box was changed.');
  assert.deepEqual([await pressed(), await running(), await box()], ['false', 0, 'my own words']);

  // A reply that fails.
  await reset();
  await tap();
  await talk('fail: 500 The pretend model failed.');
  await toasted('Hands-free ended: the reply did not come.');
  assert.deepEqual([await pressed(), await running(), await bar()], ['false', 0, null]);

  // Stop reply while it answers.
  await reset();
  await tap();
  await talk('slow: ' + Array.from({ length: 40 }, (_, k) => `word${k}`).join(' '));
  await says('Sleutel is answering…');
  await page.click('#send[aria-label="Stop reply"]');
  await toasted('Hands-free ended: the reply was stopped.');
  assert.deepEqual([await pressed(), await running()], ['false', 0]);

  // A send that does not go: the question about a key in the message, answered Cancel. The bar stands in the question.
  await reset();
  await S(() => { const sl = window.__sl; sl.S.keys.deepseek = 'dictated-key-7788'; sl.saveSettings(); });
  try {
    await tap();
    await talk('say: the key is dictated-key-7788');
    await page.waitForSelector('#confirm[open]');
    assert.equal((await bar()).inDialog, true, 'the bar stands in the question');
    assert.equal(await stopOnTop(), 'stop');
    await page.click('#cfNo');
    await toasted('Hands-free ended: the message was not sent.');
    assert.equal(await box(), 'say: the key is dictated-key-7788', 'the words stay in the box');
    assert.deepEqual([await pressed(), await running()], ['false', 0]);
  } finally { await S(() => { const sl = window.__sl; delete sl.S.keys.deepseek; sl.saveSettings(); }); }

  // The microphone is not allowed.
  await reset();
  await tap();
  await page.evaluate(() => window.__endRec('not-allowed'));
  await toasted('Allow the microphone for this site to speak.');
  assert.deepEqual([await pressed(), await running()], ['false', 0]);

  // Plan mode on at the tap: nothing starts.
  await reset();
  await S(() => { const sl = window.__sl; sl.S.planMode = true; sl.saveSettings(); sl.renderModes(); });
  const made = await recs();
  await page.click('#handsFree');
  await toasted('Hands-free cannot run while Plan mode is on.');
  assert.deepEqual([await pressed(), await recs(), await bar()], ['false', made, null]);

  // Plan mode turned on while it listens: the words stay in the box, nothing is sent.
  await reset();
  await tap();
  await hear([['say: Plans are good.', true]]);
  await S(() => { const sl = window.__sl; sl.S.planMode = true; sl.saveSettings(); sl.renderModes(); });
  const before = replies().length;
  await ff(2100);
  await toasted('Hands-free cannot run while Plan mode is on.');
  assert.deepEqual([await pressed(), await running(), await box(), replies().length], ['false', 0, 'say: Plans are good.', before]);

  // A pause that ends while a reply of another chat is being written: nothing is sent and nothing is stopped; the words
  // go once that reply is done.
  const x = await chat('say: Cats sleep a lot.', /Cats sleep/);
  const long = Array.from({ length: 60 }, (_, k) => `cat${k}`).join(' ');
  await ui.say('slow: ' + long);
  await until(() => S(() => !!window.__sl.app.streaming), 'the reply in the other chat to begin');
  await S(() => window.__sl.newChat());
  await tap();
  const asked = replies().length;
  await talk('say: Dogs bark.');
  assert.equal(replies().length, asked, 'nothing is sent while another reply is written');
  assert.equal(await S(() => window.__sl.app.streaming && window.__sl.app.streaming.chatId), x, 'that reply goes on');
  await until(() => S(() => !window.__sl.app.streaming), 'the other reply to end', 30000);
  assert.deepEqual(await S(id => { const m = window.__sl.app.chats.find(c => c.id === id).messages.pop(); return [!!m.stopped, !!m.error, (m.content[0].text || '').trim().split(' ').length]; }, x), [false, false, 60]);
  await until(() => replies().length === asked + 1, 'the words to go');
  assert.equal(replies()[asked].said, 'say: Dogs bark.');
  await until(async () => (await spoken()).includes('Dogs bark.'), 'the reply to be read aloud');
  await page.click('#voiceBar button');

  // The open chat deleted while hands-free is on: it ends without a toast of its own, so that the delete's Undo stays.
  await chat('say: Owls hunt at night.', /Owls hunt/);
  await tap();
  await noToasts();
  await page.evaluate(async () => { const { deleteEntry } = await import('/app/ui/chat-menu.js'); deleteEntry(window.__sl.current()).run(); });
  await until(async () => (await pressed()) === 'false', 'hands-free to end');
  assert.equal(await running(), 0);
  assert.deepEqual(await toasts(), ['Chat deleted']);
  assert.equal(await page.evaluate(() => document.getElementById('toast').classList.contains('is-undo')), true, 'the Undo is still offered');
  const gone = await S(() => window.__sl.app.chats.length);
  await page.click('#toast .toast-undo');
  await until(async () => (await S(() => window.__sl.app.chats.length)) === gone + 1, 'the chat to come back');
});

test('under the privacy mask a dictated message goes the way of a typed one', async () => {
  await reset();
  await ui.use('local', 'local-test-model'); await ui.use('anthropic', 'claude-haiku-5-5');
  const sysOf = r => { const b = r.body || {}; return typeof b.system === 'string' ? b.system : Array.isArray(b.system) ? b.system.map(x => (x && x.text) || '').join('\n') : ((b.messages || []).find(m => m.role === 'system') || {}).content || ''; };
  app.model.script(r => /^List the personal names/.test(sysOf(r)) ? { text: '["Sofie Janssens"]' } : null);
  await S(() => { const sl = window.__sl; sl.S.mask = { ...(sl.S.mask || {}), on: true }; sl.saveSettings(); });
  try {
    await tap();
    const asked = replies().length;
    await talk('say: Sofie Janssens plants trees.');
    await until(() => replies().length === asked + 1, 'the message to go');
    const r = replies()[asked], raw = JSON.stringify(r.body);
    assert.equal(raw.includes('Sofie'), false, 'the name is not in the request');
    assert.match(r.said, /^say: ⟦[A-Z]+-1⟧ plants trees\.$/);
    assert.deepEqual(await lastUser(), { text: 'say: Sofie Janssens plants trees.', dictated: 'browser' });
    await ui.reply(/plants trees/);
    const step = await page.locator('.msg-assistant').last().locator('.step-row').first().evaluate(row => [...row.querySelectorAll('.step-label, .step-sub')].map(x => x.textContent).join(' | '));
    assert.match(step, /what you dictated went to your browser's speech service as sound and was not masked/);
    // Read by the voice on this device.
    await until(async () => (await spoken()).includes('Sofie Janssens plants trees.'), 'the reply to be read aloud');
    assert.equal(await page.evaluate(() => window.__spokenBy[window.__spokenBy.length - 1]), 'Samantha');
    await ff(500);
    await says('Listening…');

    // While the voices still load (Chrome and Edge give them only once asked), nothing listens, and the reply is read
    // once: Read replies aloud automatically began it, and hands-free waits for that reading.
    await S(() => { const sl = window.__sl; sl.S.voice.autoRead = true; sl.saveSettings(); });
    await page.evaluate(() => { window.__voiceList = []; });
    const again = replies().length;
    await talk('say: Sofie Janssens plants more trees.');
    await until(() => replies().length === again + 1, 'the message to go');
    await ui.reply(/plants more trees/);
    await says('Reading the reply…');
    assert.equal(await running(), 0, 'nothing listens while the voices load');
    assert.equal((await spoken()).filter(t => t === 'Sofie Janssens plants more trees.').length, 0);
    await page.evaluate(() => {
      window.__voiceList = [{ voiceURI: 'test-samantha', name: 'Samantha', lang: 'en-US', localService: true, default: true }, { voiceURI: 'test-google-us', name: 'Google US English', lang: 'en-US', localService: false, default: false }];
      speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    });
    await until(async () => (await spoken()).includes('Sofie Janssens plants more trees.'), 'the reply to be read aloud');
    await ff(500);
    await says('Listening…');
    assert.equal((await spoken()).filter(t => t === 'Sofie Janssens plants more trees.').length, 1, 'read once');
    assert.equal(await running(), 1);

    // With no voice on this device: the mask's words, and the end, with nothing listening after it.
    await S(() => { const sl = window.__sl; sl.S.voice.autoRead = false; sl.saveSettings(); });
    await page.evaluate(() => { window.__voiceList = [{ voiceURI: 'test-google-us', name: 'Google US English', lang: 'en-US', localService: false, default: false }]; });
    await noToasts();
    await talk('say: Sofie Janssens waters the trees.');
    await toasted('Under the privacy mask a reply is read aloud only by a voice on this device, and this browser has none for this language.');
    await until(async () => (await pressed()) === 'false', 'hands-free to end');
    const made = await recs();
    await ff(1000);
    assert.deepEqual([await running(), await recs(), await bar()], [0, made, null]);
    assert.equal(await lastToast(), 'Under the privacy mask a reply is read aloud only by a voice on this device, and this browser has none for this language.', 'no toast of its own after it');
  } finally {
    app.model.script(null);
    await S(() => { const sl = window.__sl; sl.S.mask = { ...(sl.S.mask || {}), on: false }; sl.S.voice.autoRead = false; sl.saveSettings(); });
    await page.evaluate(() => { window.__voiceList = [{ voiceURI: 'test-samantha', name: 'Samantha', lang: 'en-US', localService: true, default: true }, { voiceURI: 'test-google-us', name: 'Google US English', lang: 'en-US', localService: false, default: false }]; });
  }
});

test('Send or Enter while it listens sends as the pause would: the reply is read aloud and it listens again', async () => {
  // Send, Enter, and Enter with what the box held before the tap and no word said since: the box goes as it is.
  for (const how of ['click', 'enter', 'draft']) {
    await chat('say: Trees are tall.', /Trees are tall/);
    const words = how === 'draft' ? 'say: A draft from before.' : `say: Sent by ${how}.`;
    if (how === 'draft') await page.fill('#input', words);
    await tap();
    const sent = replies().length;
    if (how !== 'draft') { await hear([[words, true]]); await ff(500); }
    await page.evaluate(() => { window.__holdReading = true; });
    if (how === 'click') await page.click('#send'); else { await page.focus('#input'); await page.keyboard.press('Enter'); }
    await until(() => replies().length === sent + 1, 'the message to go');
    assert.equal(replies()[sent].said, words, how);
    await until(async () => (await spoken()).includes(words.slice(5)), `the reply to be read aloud (${how})`, 5000);
    assert.deepEqual([await running(), (await bar()).said, await pressed()], [0, 'Reading the reply…', 'true'], `no recognizer runs while it is read (${how})`);
    await page.evaluate(() => { window.__holdReading = false; window.__readDone(); });
    await ff(500);
    await says('Listening…');
    assert.equal(await running(), 1, how);
    // The next words are written and go after the pause, as in any round.
    await hear([[`say: Next after ${how}.`, true]]);
    assert.equal(await box(), `say: Next after ${how}.`);
    await ff(2100);
    await until(() => replies().length === sent + 2, 'the next words to go');
    assert.equal(replies()[sent + 1].said, `say: Next after ${how}.`);
    await until(async () => (await spoken()).includes(`Next after ${how}.`), 'the next reply to be read aloud');
    await page.click('#voiceBar button');
    await toasted('Hands-free ended.');
  }
});

test('a recognizer that ends by itself after the words does not hold them back', async () => {
  await reset();
  await tap();
  const sent = replies().length;
  await hear([['say: Self ending recognizer.', true]]);
  // Chrome on Android ends a recognition after a moment of silence, here every second: it is started again each time,
  // and the pause after the last words runs on.
  for (let k = 0; k < 6; k++) { await ff(1000); await page.evaluate(() => window.__endRec()); }
  await until(() => replies().length === sent + 1, 'the words to go', 1500);
  assert.equal(replies()[sent].said, 'say: Self ending recognizer.');
  await until(async () => (await spoken()).includes('Self ending recognizer.'), 'the reply to be read aloud');
  await page.click('#voiceBar button');
});

test('a file still being read when the pause ends goes with the words, once it is there', async () => {
  await chat('say: Trees are tall.', /Trees are tall/);
  await tap();
  const sent = replies().length;
  await hear([['say: Look at this file.', true]]);
  // The file is read only once the test lets it.
  await page.evaluate(() => {
    const P = FileReader.prototype, waits = window.__fileWaits = [], real = window.__fileReal = {};
    for (const how of ['readAsText', 'readAsDataURL', 'readAsArrayBuffer']) { real[how] = P[how]; P[how] = function (...a) { waits.push(() => real[how].apply(this, a)); }; }
  });
  try {
    await page.setInputFiles('#file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('the text of the file') });
    await page.waitForSelector('#chips .chip-wait');
    await ff(2100); await sleep(500);
    assert.equal(replies().length, sent, 'nothing goes while the file is read');
    assert.deepEqual([await pressed(), (await bar()).said], ['true', 'Listening…']);
  } finally {
    await page.evaluate(() => { Object.assign(FileReader.prototype, window.__fileReal); window.__fileWaits.splice(0).forEach(f => f()); });
  }
  await until(() => replies().length === sent + 1, 'the words and the file to go');
  const r = replies()[sent];
  assert.equal(r.said, 'say: Look at this file.');
  assert.equal(JSON.stringify(r.body).includes('the text of the file'), true, 'the file goes with the words');
  assert.equal(await S(() => window.__sl.app.pendingFiles.length), 0, 'nothing is left for the next message');
  await until(async () => (await spoken()).includes('Look at this file.'), 'the reply to be read aloud');
  await page.click('#voiceBar button');
});

test('words that wait for the reply of another chat are no minute without speech', async () => {
  const x = await chat('say: Cats nap.', /Cats nap/);
  await ui.say('slow: ' + Array.from({ length: 100 }, (_, k) => `cat${k}`).join(' '));
  await until(() => S(() => !!window.__sl.app.streaming), 'the reply in the other chat to begin');
  await S(() => window.__sl.newChat());
  await tap();
  const asked = replies().length;
  await talk('say: Dogs bark.');
  await ff(61000);
  assert.equal(await S(() => !!window.__sl.app.streaming), true, 'the other reply is still being written');
  assert.deepEqual([await pressed(), replies().length, await box()], ['true', asked, 'say: Dogs bark.'], 'still on, the words waiting');
  assert.equal((await toasts()).includes('Hands-free ended after a minute without speech.'), false);
  await until(() => S(() => !window.__sl.app.streaming), 'the other reply to end', 30000);
  assert.deepEqual(await S(id => { const m = window.__sl.app.chats.find(c => c.id === id).messages.pop(); return [!!m.stopped, !!m.error]; }, x), [false, false]);
  await until(() => replies().length === asked + 1, 'the words to go');
  assert.equal(replies()[asked].said, 'say: Dogs bark.');
  await until(async () => (await spoken()).includes('Dogs bark.'), 'the reply to be read aloud');
  // The minute counts again from the next listening.
  await ff(500);
  await says('Listening…');
  await ff(61000);
  await toasted('Hands-free ended after a minute without speech.');
});

test('Listen on the Voice page ends hands-free first: the recognizer would hear the sample', async () => {
  await chat('say: Trees are tall.', /Trees are tall/);
  await tap();
  await page.evaluate(() => { window.__holdReading = true; });
  await S(() => window.__sl.openSettingsTab('voice'));
  const sent = replies().length;
  await page.click('#voiceListen');
  await toasted('Hands-free ended.');
  assert.equal(await page.evaluate(() => window.__spoken[window.__spoken.length - 1]), 'This is how replies are read aloud.');
  assert.equal(await page.evaluate(() => speechSynthesis.speaking), true, 'the sample is read');
  assert.deepEqual([await running(), await pressed(), await bar()], [0, 'false', null]);
  // What the loudspeaker says is heard by no one, and nothing goes.
  await hear([['This is how replies are read aloud.', true]]);
  await ff(2100); await sleep(300);
  assert.deepEqual([replies().length, await box()], [sent, '']);
  await page.evaluate(() => { window.__holdReading = false; window.__readDone(); });
  await closeSettings();
});

test('under the mask with no voice here, a reply read on its own keeps the Undo of a delete', async () => {
  const other = await chat('say: Plums are blue.', /Plums are blue/);
  await chat('say: Apples are red.', /Apples are red/);
  await ui.use('local', 'local-test-model'); await ui.use('anthropic', 'claude-haiku-5-5');
  const sysOf = r => { const b = r.body || {}; return typeof b.system === 'string' ? b.system : Array.isArray(b.system) ? b.system.map(x => (x && x.text) || '').join('\n') : ((b.messages || []).find(m => m.role === 'system') || {}).content || ''; };
  app.model.script(r => /^List the personal names/.test(sysOf(r)) ? { text: '[]' } : null);
  await S(() => { const sl = window.__sl; sl.S.mask = { ...(sl.S.mask || {}), on: true }; sl.saveSettings(); });
  await page.evaluate(() => { window.__voiceList = [{ voiceURI: 'test-google-us', name: 'Google US English', lang: 'en-US', localService: false, default: false }]; });
  try {
    await tap();
    await talk('slow: ' + Array.from({ length: 30 }, (_, k) => `word${k}`).join(' ') + '.');
    await says('Sleutel is answering…');
    await noToasts();
    // Another chat deleted while the reply is written: its Undo is offered.
    await page.evaluate(async id => { const { deleteEntry } = await import('/app/ui/chat-menu.js'); deleteEntry(window.__sl.app.chats.find(c => c.id === id)).run(); }, other);
    await toasted('Chat deleted');
    await ui.reply(/word29/);
    await until(async () => (await pressed()) === 'false', 'hands-free to end');
    await sleep(300);
    assert.deepEqual(await toasts(), ['Chat deleted'], 'no toast of its own');
    assert.equal(await page.evaluate(() => document.getElementById('toast').classList.contains('is-undo')), true, 'the Undo is still offered');
    assert.deepEqual([await running(), await bar()], [0, null]);
    const gone = await S(() => window.__sl.app.chats.length);
    await page.click('#toast .toast-undo');
    await until(async () => (await S(() => window.__sl.app.chats.length)) === gone + 1, 'the chat to come back');
  } finally {
    app.model.script(null);
    await S(() => { const sl = window.__sl; sl.S.mask = { ...(sl.S.mask || {}), on: false }; sl.saveSettings(); });
    await page.evaluate(() => { window.__voiceList = [{ voiceURI: 'test-samantha', name: 'Samantha', lang: 'en-US', localService: true, default: true }, { voiceURI: 'test-google-us', name: 'Google US English', lang: 'en-US', localService: false, default: false }]; });
  }
});

test('no menu lies over Stop: a long one starts under the bar and keeps its foot by its button', async () => {
  // The open menu: where it is, whether it scrolls, whether its last line can be scrolled into sight, and what is at the
  // centre of its button (a click there closes it).
  const menu = () => page.evaluate(() => {
    const m = document.querySelector('.menu'); if (!m) return null;
    const r = m.getBoundingClientRect(), v = document.getElementById('voiceBar'), bar = v ? v.getBoundingClientRect() : { bottom: NaN };
    const a = document.querySelector('[aria-haspopup="menu"][aria-expanded="true"]'), ar = a && a.getBoundingClientRect();
    const at = ar && document.elementFromPoint(ar.left + ar.width / 2, ar.top + ar.height / 2);
    const lines = m.querySelectorAll('[role^="menuitem"]'), last = lines[lines.length - 1];
    const keep = m.scrollTop; m.scrollTop = m.scrollHeight; const lr = last.getBoundingClientRect(); m.scrollTop = keep;
    return { under: r.top >= bar.bottom, foot: Math.round(r.bottom), button: ar ? Math.round(ar.top) : null, buttonFree: !!a && !!at && a.contains(at),
      scrolls: m.scrollHeight > m.clientHeight, lastSeen: lr.top >= r.top - 1 && lr.bottom <= r.bottom + 1, id: a ? a.id : '' };
  });
  const shut = async () => { await page.keyboard.press('Escape'); await until(async () => !(await menu()), 'the menu to close'); };
  const side = closed => page.evaluate(async c => (await import('/app/ui/theme.js')).setSide(c), closed);
  const wasClosed = await page.evaluate(() => document.getElementById('app').classList.contains('side-closed'));
  await chat('say: Apples are red.', /Apples are red/);
  await tap();
  for (const [w, h] of [[1280, 900], [390, 844], [280, 640]]) {
    await page.setViewportSize({ width: w, height: h });
    if (w < 820) await side(true);                           // a phone shows the list of chats only when asked
    // The + menu reaches up to the top of the window (on a computer beside its button, on a phone above it).
    await page.click('#attach');
    await until(async () => !!(await menu()), 'the + menu');
    assert.equal(await stopOnTop(), 'stop', `the + menu at ${w} wide`);
    const plus = await menu();
    assert.deepEqual([plus.under, plus.buttonFree, plus.lastSeen], [true, true, true], `the + menu at ${w} wide: ${JSON.stringify(plus)}`);
    if (w < 820) assert.ok(plus.foot <= plus.button, `on a phone it ends above its button: ${JSON.stringify(plus)}`);
    // ui/menu.js places it again when its button moves: it stays clear of the bar.
    await page.evaluate(() => document.dispatchEvent(new Event('scroll')));
    await sleep(100);
    assert.equal(await stopOnTop(), 'stop', `the + menu placed again at ${w} wide`);
    await shut();
  }
  // On a phone the menu of the chat's title opens under the title, where the bar is: it moves down whole.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#topTitleBtn');
  await until(async () => !!(await menu()), 'the menu of the title');
  assert.equal(await stopOnTop(), 'stop', 'the menu of the title');
  assert.deepEqual([(await menu()).under, (await menu()).scrolls], [true, false], 'all of it under the bar');
  await shut();
  // So does the list of what a merge kept aside, which opens under its chip next to the title.
  const asides = list => S(list => { const sl = window.__sl, c = sl.current(); c.asides = list; sl.saveChats(); sl.renderAll(); }, list);
  await asides([{ id: 'a1', path: 'title', value: 'An older name', at: Date.now(), why: 'merge' }]);
  await page.click('#asideChip');
  await until(() => page.evaluate(() => !document.getElementById('asidePop').hidden), 'the list kept aside');
  assert.equal(await stopOnTop(), 'stop', 'the list kept aside');
  assert.equal(await page.evaluate(() => document.getElementById('asidePop').getBoundingClientRect().top >= document.getElementById('voiceBar').getBoundingClientRect().bottom), true);
  await page.keyboard.press('Escape');
  await asides([]);
  await page.click('#voiceBar button');
  await toasted('Hands-free ended.');
  // A reading that starts while a menu is open: the bar comes, and the menu makes room for it.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('#attach');
  await until(async () => !!(await menu()), 'the + menu');
  await page.evaluate(async () => { window.__holdReading = true; const { speak } = await import('/app/features/voice.js'); const c = window.__sl.current(); speak(c.messages[c.messages.length - 1]); });
  await says('Reading aloud…');
  assert.equal(await stopOnTop(), 'stop', 'the bar that came while the menu was open');
  assert.equal((await menu()).under, true);
  await shut();
  await page.click('#voiceBar button');
  await until(async () => !(await bar()), 'the bar to go');
  await page.evaluate(() => { window.__holdReading = false; window.__readDone(); });
  await side(wasClosed);
});

test('after Send, words held for a file being read wait while the person still speaks, and go as one message', async () => {
  await chat('say: Cows moo.', /Cows moo/);
  // The file is read only once the test lets it.
  await page.evaluate(() => {
    const P = FileReader.prototype, waits = window.__fileWaits = [], real = window.__fileReal = {};
    for (const how of ['readAsText', 'readAsDataURL', 'readAsArrayBuffer']) { real[how] = P[how]; P[how] = function (...a) { waits.push(() => real[how].apply(this, a)); }; }
  });
  let sent;
  try {
    await tap();
    sent = replies().length;
    await hear([['say: With a file', true]]);
    // A recognizer slow to stop: the round sends without its end after a moment and a half.
    await page.evaluate(() => { const r = window.__recs[window.__recs.length - 1]; r.stop = function () { this.running = false; }; });
    await page.click('#send');
    // While it stops, a file is added that is still being read: the send waits, and it listens on.
    await page.setInputFiles('#file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('the text of the file') });
    await page.waitForSelector('#chips .chip-wait');
    await ff(1600); await sleep(300);
    assert.equal(replies().length, sent, 'nothing goes while the file is read');
    assert.deepEqual([await running(), (await bar()).said, await pressed()], [1, 'Listening…', 'true']);
    // The person speaks on, and the file is read meanwhile.
    await page.evaluate(() => window.__speech('start'));
    await hear([['and more words', false]]);
  } finally {
    await page.evaluate(() => { Object.assign(FileReader.prototype, window.__fileReal); window.__fileWaits.splice(0).forEach(f => f()); });
  }
  await until(async () => !(await page.$('#chips .chip-wait')), 'the file to be read');
  await ff(2100); await sleep(500);
  assert.equal(replies().length, sent, 'nothing goes while the person still speaks');
  assert.equal(await box(), 'say: With a file and more words');
  await hear([['and more words.', true]]);
  await page.evaluate(() => window.__speech('end'));
  await ff(2100);
  await until(() => replies().length === sent + 1, 'the words and the file to go');
  await sleep(500);
  assert.equal(replies().length, sent + 1, 'one message, not two');
  assert.equal(replies()[sent].said, 'say: With a file and more words.');
  assert.equal(JSON.stringify(replies()[sent].body).includes('the text of the file'), true, 'the file goes with the words');
  await until(async () => (await spoken()).includes('With a file and more words.'), 'the reply to be read aloud');
  await page.click('#voiceBar button');
  await toasted('Hands-free ended.');
});

test('typed while the reply is read aloud, Send or Enter stops the reading and goes by the round', async () => {
  const long = Array.from({ length: 200 }, (_, k) => `w${k}`).join(' ');
  for (const how of ['enter', 'click']) {
    await chat('say: Fish swim.', /Fish swim/);
    await tap();
    const sent = replies().length, typed = `say: Typed by ${how} while reading.`;
    await page.evaluate(() => { window.__holdReading = true; });
    await talk('say: Birds sing.');
    await until(async () => (await spoken()).includes('Birds sing.'), 'the reply to be read aloud');
    await says('Reading the reply…');
    // Typing while it is read keeps hands-free on: no recognizer runs then, so the box is the person's.
    await page.fill('#input', typed);
    assert.equal(await pressed(), 'true', how);
    // The reply to the typed words comes slowly: while it is written no recognizer may run.
    app.model.script(r => r.stream && r.said === typed ? { text: `Typed by ${how} while reading. ${long}.`, pace: 100 } : null);
    const was = await cancels();
    if (how === 'click') await page.click('#send'); else { await page.focus('#input'); await page.keyboard.press('Enter'); }
    try {
      await until(() => replies().length === sent + 2, 'the typed words to go');
      await until(() => S(() => !!window.__sl.app.streaming), 'the reply to the typed words to begin');
      assert.equal(await page.evaluate(() => speechSynthesis.speaking), false, `the reading of the old reply stopped (${how})`);
      assert.ok(await cancels() > was, `the old reading was cancelled (${how})`);
      // Whatever might still be read ends now; a moment later nothing listens while the reply is written.
      await page.evaluate(() => window.__readDone());
      await ff(500); await sleep(100);
      assert.equal(await S(() => !!window.__sl.app.streaming), true, 'the reply is still being written');
      assert.deepEqual([await running(), (await bar()).said, await pressed()], [0, 'Sleutel is answering…', 'true'], `no recognizer while the reply is written (${how})`);
      await until(() => S(() => !window.__sl.app.streaming), 'the reply to end', 30000);
      await until(async () => (await spoken()).includes(`Typed by ${how} while reading.`), `the reply to the typed words to be read aloud (${how})`, 5000);
      assert.equal((await bar()).said, 'Reading the reply…');
    } finally { app.model.script(null); }
    assert.equal(replies().length, sent + 2, `sent once (${how})`);
    assert.deepEqual(await lastUser(), { text: typed, dictated: null });
    await page.evaluate(() => { window.__holdReading = false; window.__readDone(); });
    await ff(500);
    await says('Listening…');
    assert.deepEqual([await running(), await pressed(), await box()], [1, 'true', ''], how);
    await page.click('#voiceBar button');
    await toasted('Hands-free ended.');
  }
});

test('in a short window a menu still starts under the bar, a line high at the least, and scrolls', async () => {
  // A phone on its side with the browser's bars shown, and a short one upright: a tab of its own that knows touch.
  const phone = await open(app, { viewport: { width: 667, height: 320 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  const look = () => p.evaluate(() => {
    const v = document.getElementById('voiceBar'), b = v && v.querySelector('button'), m = document.querySelector('.menu');
    if (!b || !m) return null;
    const r = b.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const mr = m.getBoundingClientRect(), f = m.contains(document.activeElement) ? document.activeElement.getBoundingClientRect() : null;
    return { stop: at === b || b.contains(at) ? 'stop' : at ? at.id || String(at.className) || at.tagName : 'nothing',
      under: mr.top >= v.getBoundingClientRect().bottom, inWindow: mr.bottom <= innerHeight, high: Math.round(mr.height), scrolls: m.scrollHeight > m.clientHeight,
      focusSeen: !!f && f.top >= mr.top - 1 && f.bottom <= mr.bottom + 1, at: [Math.round(mr.top), Math.round(mr.bottom)] };
  });
  try {
    await phone.ctx.addInitScript(SPEECH); await phone.ctx.addInitScript(TOASTS);
    await phone.reload(); await phone.use('anthropic', 'claude-haiku-5-5');
    await p.evaluate(() => window.__sl.newChat());
    await phone.say('say: Apples are red.'); await phone.reply(/Apples are red/);
    await p.tap('#handsFree');
    await p.waitForFunction(() => (document.querySelector('#voiceBar [role="status"]') || {}).textContent === 'Listening…');
    // the last three: a common phone on its side with the browser's status and address bars, and lower still
    for (const [w, h] of [[667, 320], [568, 320], [740, 340], [390, 300], [640, 280], [568, 270], [390, 290]]) {
      await p.setViewportSize({ width: w, height: h });
      for (const sel of ['#attach', '#modelBtn']) {
        await p.tap(sel);
        await until(async () => !!(await look()), `the menu of ${sel} at ${w} x ${h}`);
        await sleep(100);
        const m = await look();
        assert.deepEqual([m.stop, m.under, m.inWindow, m.scrolls, m.focusSeen], ['stop', true, true, true, true], `${sel} at ${w} x ${h}: ${JSON.stringify(m)}`);
        assert.ok(m.high >= 48, `a line of a phone's menu at the least: ${sel} at ${w} x ${h}: ${JSON.stringify(m)}`);
        await p.keyboard.press('Escape');
        await until(async () => !(await p.$('.menu')), 'the menu to close');
      }
    }
    await p.tap('#voiceBar button');
    await p.waitForFunction(() => !document.getElementById('voiceBar'));
    assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await phone.close(); }
});

// IMPROVE5 note (12), n13 of IMPROVE4 step 7: Enter while hands-free listens follows the Enter key of this device. On a
// phone, where Enter makes a new line in every box that sends (ui/composer.js enterSends), Enter while it listens makes a
// new line too, and nothing is sent; Ctrl+Enter still sends by the round. Seen failing before the cure: Enter was taken
// as Send while it listens, made no new line and sent the words heard ('a' went as a message). It stands before the test
// that turns encryption on: a new device of an account with encryption on asks for the passphrase before it syncs.
test('on a phone where Enter makes a new line, Enter while hands-free listens makes a new line and sends nothing', async () => {
  await reset();
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } }), pp = phone.page;
  try {
    await phone.ctx.addInitScript(SPEECH); await phone.ctx.addInitScript(TOASTS);
    await phone.reload();
    await phone.sl(() => { const sl = window.__sl, s = sl.S; s.voice = { ...s.voice, engine: 'auto' }; s.planMode = false; sl.saveSettings(); sl.newChat(); });
    assert.equal(await pp.getAttribute('#input', 'enterkeyhint'), 'enter', 'on this phone Enter makes a new line');
    const said = () => pp.evaluate(() => { const s = document.querySelector('#voiceBar [role="status"]'); return s ? s.textContent : ''; });
    const sent = () => pp.locator('#thread .msg-user').count();
    await pp.tap('#handsFree');
    await until(async () => await said() === 'Listening…', 'hands-free to listen on the phone');
    await pp.evaluate(() => window.__hear([['a', true]]));
    await until(async () => await pp.inputValue('#input') === 'a', 'the words heard in the box');
    await pp.evaluate(() => { const i = document.getElementById('input'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); });
    await pp.keyboard.press('Enter');
    await sleep(1500);                                  // what Send while it listens does is done by then
    assert.deepEqual({ box: await pp.inputValue('#input'), sent: await sent() }, { box: 'a\n', sent: 0 }, 'Enter made a new line, and nothing was sent');
    await pp.keyboard.type('b');
    await sleep(2600);                                  // past the pause after which hands-free would send
    assert.deepEqual({ box: await pp.inputValue('#input'), sent: await sent() }, { box: 'a\nb', sent: 0 }, 'a new line, and nothing was sent');
    // Ctrl+Enter while it listens sends by the round, as on a computer.
    await pp.fill('#input', '');
    if (await pp.getAttribute('#handsFree', 'aria-pressed') !== 'true') await pp.tap('#handsFree');
    await until(async () => await said() === 'Listening…', 'hands-free to listen again');
    await pp.evaluate(() => window.__hear([['say: Sent with Ctrl and Enter.', true]]));
    await until(async () => await pp.inputValue('#input') === 'say: Sent with Ctrl and Enter.', 'the next words in the box');
    await pp.focus('#input'); await pp.keyboard.press('Control+Enter');
    await until(async () => await sent() === 1, 'the message to go by the round');
    assert.equal(await pp.locator('#thread .msg-user').last().innerText(), 'say: Sent with Ctrl and Enter.');
  } finally {
    await pp.evaluate(() => { const b = document.querySelector('#voiceBar button'); if (b) b.click(); }).catch(() => {});
    assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
    await phone.close();
  }
});

// Last of the file: it turns encryption on.
test('reading stops when another chat opens, a new chat starts or Sleutel locks', async () => {
  const a = await chat('say: Apples are red. Pears are green.', /Pears are green/);
  const b = await chat('say: Plums are blue.', /Plums are blue/);
  const readButton = () => page.locator('.msg-assistant').last().locator('button[title="Read aloud"], button[title="Stop reading"]').first();
  await openChat(a);
  await page.evaluate(() => { window.__holdReading = true; });
  await page.locator('.msg-assistant').last().locator('button[title="Read aloud"]').click();
  await until(async () => (await spoken()).includes('Apples are red.'), 'the reply to be read aloud');
  await says('Reading aloud…');                  // the bar's state comes a frame after the bar, so that it is read out
  assert.deepEqual(await bar(), { said: 'Reading aloud…', stop: 'Stop reading', inDialog: false });
  assert.equal(await readButton().getAttribute('title'), 'Stop reading');
  let was = await cancels();
  await openChat(b);
  await sleep(300);
  assert.ok(await cancels() > was, 'the reading was cancelled');
  assert.equal(await bar(), null);
  await openChat(a);
  assert.equal(await readButton().getAttribute('title'), 'Read aloud', "A's reply says Read aloud again");

  // Hands-free reading in A, then B opened: it ends, and nothing is read or written in B.
  await tap();
  await talk('say: Apples grow on trees.');
  await until(async () => (await spoken()).includes('Apples grow on trees.'), 'the reply to be read aloud');
  const heard = (await spoken()).length, made = await recs();
  was = await cancels();
  await noToasts();
  await openChat(b);
  await toasted('Hands-free ended: another chat was opened.');
  assert.ok(await cancels() > was, 'the reading was cancelled');
  await ff(1000);
  assert.deepEqual([await pressed(), await running(), await recs(), (await spoken()).length, await box(), await bar()], ['false', 0, made, heard, '', null]);

  // The same with New chat.
  await openChat(a);
  await tap();
  await talk('say: Apples fall down.');
  await until(async () => (await spoken()).includes('Apples fall down.'), 'the reply to be read aloud');
  await noToasts();
  await S(() => window.__sl.newChat());
  await ff(300);
  await toasted('Hands-free ended: another chat was opened.');
  await ff(1000);
  assert.deepEqual([await pressed(), await running(), await box(), await bar()], ['false', 0, '', null]);

  // Lock now, with encryption on.
  await page.evaluate(() => { window.__holdReading = false; window.__readDone(); });
  await S(() => window.__sl.openSettingsTab('security'));
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await page.click('#edSave');
  await toasted('Encryption is on');
  await closeSettings();
  await openChat(a);
  await page.evaluate(() => { window.__holdReading = true; });
  await tap();
  await talk('say: Apples keep well.');
  await until(async () => (await spoken()).includes('Apples keep well.'), 'the reply to be read aloud');
  await noToasts();
  was = await cancels();
  await S(() => window.__sl.openSettingsTab('security'));
  await page.click('#lockNow');
  await page.waitForSelector('#unlock[open]');
  await ff(300);
  await toasted('Hands-free ended: Sleutel locked.');
  assert.ok(await cancels() > was, 'the reading was cancelled');
  assert.deepEqual([await pressed(), await running(), await bar()], ['false', 0, null]);
  await page.evaluate(() => { window.__holdReading = false; window.__readDone(); });
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
});

// Dictation through OpenAI whose recording could not be turned into text (IMPROVE2 errors-5): the toast says why, without
// the Retry of a reply, and offers Try again, which sends the same recording once more; the recording is kept in the
// page's memory until it became text, a new recording starts, Sleutel locks or ten minutes have passed. A microphone and a
// recorder stand in for the browser's: each recording holds its own bytes. After the test above, which turned encryption
// on, so that Lock now can be used.
test('a dictation that could not be turned into text is kept for Try again, until a new recording, the lock or ten minutes', async () => {
  await reset();
  await page.evaluate(() => {
    window.__recordings = 0;
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    window.MediaRecorder = class { constructor() { this.mimeType = 'audio/webm'; this.n = ++window.__recordings; } start() {}
      stop() { this.ondataavailable({ data: new Blob(['pretend speech ' + this.n], { type: 'audio/webm' }) }); setTimeout(() => this.onstop(), 0); } };
  });
  const was = await S(() => JSON.stringify({ voice: window.__sl.S.voice, key: window.__sl.S.keys.openai || null }));
  await S(() => { const s = window.__sl.S; s.keys.openai = s.keys.openai || 'sk-test-openai'; s.voice = { ...s.voice, engine: 'openai' }; window.__sl.saveSettings(); });
  // The transcriptions, answered in turn from answers (500 when none is left), and what each one sent.
  const AT = /api\.openai\.com\/v1\/audio\/transcriptions/, answers = [], sent = [];
  await page.route(AT, r => {
    sent.push(String(r.request().postDataBuffer() || ''));
    const a = answers.shift() || { status: 500 };
    return a === 'offline' ? r.abort('internetdisconnected') : r.fulfill({ status: a.status, contentType: 'application/json',
      body: JSON.stringify(a.body || { error: { message: 'The server had an error while processing your request.' } }) });
  });
  const shown = () => page.evaluate(() => { const t = document.getElementById('toast'); return { on: t.classList.contains('is-on'), text: (t.querySelector('.toast-text') || t).textContent,
    buttons: [...t.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || b.textContent) }; });
  const record = async () => { await noToasts(); await page.click('#mic'); await toasted('Recording… tap the microphone again to stop'); await page.click('#mic'); };
  const KEPT = ' Choose Try again while this message shows: the recording is kept until then.', PROBLEM = "Your recording could not be turned into text. OpenAI's API had a problem." + KEPT;
  const fails = async text => { await toasted(text); assert.deepEqual(await shown(), { on: true, text, buttons: ['Try again', 'Close message'] }); };
  try {
    // OpenAI answers 500: said without Retry, with Try again, and the box is as it was.
    answers.push({ status: 500 });
    await record();
    await fails(PROBLEM);
    assert.doesNotMatch(PROBLEM, /Retry/);
    assert.equal(await box(), '');
    // Try again sends the same recording again, and its text is put in the box.
    answers.push({ status: 200, body: { text: 'hello there' } });
    await page.click('#toast .toast-act');
    await toasted('Turning your speech into text…');
    await until(async () => await box() === 'hello there', 'the text in the box');
    assert.equal(await page.evaluate(() => window.__recordings), 1, 'one recording made');
    assert.equal(sent.length, 2, 'two transcription requests');
    assert.ok(sent.every(b => b.includes('pretend speech 1')), 'both of the one recording');
    // No connection: the toast says to check it.
    await page.fill('#input', '');
    answers.push('offline');
    await record();
    await fails('Your recording could not be turned into text. Could not reach api.openai.com. Check your internet connection. If the connection is fine, OpenAI may be refusing requests that come straight from a browser page.' + KEPT);
    // A new recording lets go of the one kept: Try again then sends the new one alone.
    answers.push({ status: 500 });
    await record();
    await fails(PROBLEM);
    sent.length = 0;
    answers.push({ status: 200, body: { text: 'the second time' } });
    await page.click('#toast .toast-act');
    await until(async () => await box() === 'the second time', 'the text of the new recording');
    assert.equal(sent.length, 1);
    assert.ok(sent[0].includes('pretend speech 3') && !sent[0].includes('pretend speech 2'), 'the new recording only');
    // Ten minutes on, the recording kept goes, and with it the toast that offers it, also while the pointer rests on it.
    await page.fill('#input', '');
    answers.push({ status: 500 });
    await record();
    await fails(PROBLEM);
    await page.hover('#toast .toast-text');
    await ff(9 * 60 * 1000);
    assert.equal((await shown()).on, true, 'still offered after nine minutes');
    await ff(61 * 1000);
    assert.equal((await shown()).on, false, 'gone after ten');
    await page.mouse.move(5, 5);
    // Sleutel locks: the recording kept goes, with its toast.
    answers.push({ status: 500 });
    await record();
    await fails(PROBLEM);
    await S(() => window.__sl.openSettingsTab('security'));
    await page.click('#lockNow');
    await page.waitForSelector('#unlock[open]');
    await ff(300);
    const offered = async () => { const t = await shown(); return t.on && t.buttons.includes('Try again'); };
    assert.equal(await offered(), false, 'no Try again once locked');
    await page.fill('#ulPass', PASS); await page.click('#ulGo');
    await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
    assert.equal(await offered(), false, 'nor once unlocked');
    sent.length = 0;
    await page.evaluate(() => { const b = document.querySelector('#toast .toast-act'); if (b) b.click(); });
    await sleep(300);
    assert.equal(sent.length, 0, 'the recording is not sent again');
    // No model of speech to text on the account: nothing to try again.
    answers.push({ status: 404 }, { status: 404 }, { status: 404 });
    await closeSettings();
    await record();
    await toasted('No speech-to-text model is available on your OpenAI account.');
    assert.equal(await offered(), false);
    assert.equal(sent.length, 3, 'the three models were asked');
  } finally {
    await page.unroute(AT);
    await S(w => { const o = JSON.parse(w), s = window.__sl.S; s.voice = o.voice; if (o.key) s.keys.openai = o.key; else delete s.keys.openai; window.__sl.saveSettings(); }, was);
  }
});

// The recording kept for Try again goes with the toast that offers it (review of IMPROVE2 part 3): once that toast is gone
// (its two minutes, Close message, another toast in its place), nothing can send the recording again, so its bytes are
// let go at once instead of staying in the page's memory until the ten minutes are over. Counted in the page's memory
// itself: the Blobs of the size of the pretend recording that are still alive after a garbage collection (an object that
// only borrows the prototype of a Blob, as a test before may leave, has no size to read).
test('a recording kept for Try again goes with its toast, and its bytes with it', async () => {
  await reset();
  const SIZE = 54321;
  await page.evaluate(size => {
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    window.MediaRecorder = class { constructor() { this.mimeType = 'audio/webm'; } start() {}
      stop() { this.ondataavailable({ data: new Blob([new Uint8Array(size)], { type: 'audio/webm' }) }); setTimeout(() => this.onstop(), 0); } };
  }, SIZE);
  const was = await S(() => JSON.stringify({ voice: window.__sl.S.voice, key: window.__sl.S.keys.openai || null }));
  await S(() => { const s = window.__sl.S; s.keys.openai = s.keys.openai || 'sk-test-openai'; s.voice = { ...s.voice, engine: 'openai' }; window.__sl.saveSettings(); });
  const AT = /api\.openai\.com\/v1\/audio\/transcriptions/;
  const refuse = r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The server had an error while processing your request.' } }) });
  await page.route(AT, refuse);
  const FAILED = "Your recording could not be turned into text. OpenAI's API had a problem. Choose Try again while this message shows: the recording is kept until then.";
  const kept = async () => {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('HeapProfiler.enable'); await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage');
      const proto = await cdp.send('Runtime.evaluate', { expression: 'Blob.prototype' });
      const all = await cdp.send('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId });
      const n = await cdp.send('Runtime.callFunctionOn', { objectId: all.objects.objectId, functionDeclaration: `function () { return this.filter(b => { try { return b.size === ${SIZE}; } catch { return false; } }).length; }`, returnByValue: true });
      return n.result.value;
    } finally { await cdp.detach(); }
  };
  const offered = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && !!t.querySelector('.toast-act'); });
  const fail = async () => { await noToasts(); await page.click('#mic'); await toasted('Recording… tap the microphone again to stop'); await page.click('#mic'); await toasted(FAILED); };
  try {
    await page.mouse.move(5, 5);
    // Kept while its toast offers Try again; gone, bytes and all, once its two minutes are over.
    await fail();
    assert.ok(await kept() >= 1, 'kept while Try again is offered');
    await ff(121000);
    assert.equal(await offered(), false);
    assert.equal(await kept(), 0, 'let go with its toast');
    // Close message.
    await fail();
    await page.click('#toast .toast-x');
    assert.equal(await kept(), 0, 'let go when its toast is closed');
    // Another toast in its place.
    await fail();
    await page.evaluate(async () => (await import('/app/ui/toast.js')).toast('Something else'));
    assert.equal(await kept(), 0, 'let go when another toast takes its place');
  } finally {
    await page.unroute(AT, refuse);
    await S(w => { const o = JSON.parse(w), s = window.__sl.S; s.voice = o.voice; if (o.key) s.keys.openai = o.key; else delete s.keys.openai; window.__sl.saveSettings(); }, was);
  }
});

// What dictation says when the speech of the browser or the microphone fails (IMPROVE3 step 5 (g), errors-10 of the
// review of a8a7e0b): a sentence a person can act on, never the code of the browser ('Speech recognition stopped
// (network).'). No speech and a stop by hand stay silent, as before.
test('a dictation that fails says why in words, never in the code of the browser', async () => {
  await reset();
  // The toast before goes first: the same words twice in a row (Listening…) are one toast to the watch of this file.
  const dictate = async code => {
    await page.evaluate(() => document.getElementById('toast').classList.remove('is-on'));
    await noToasts();
    await page.click('#mic'); await toasted('Listening… tap the microphone again to stop');
    await page.evaluate(c => window.__endRec(c), code);
    await until(async () => (await S(() => document.getElementById('mic').getAttribute('aria-pressed'))) === 'false', 'the microphone to stop');
    await sleep(100);
    return (await toasts()).filter(t => !/^Listening/.test(t));
  };
  assert.deepEqual(await dictate('network'), ['Speech recognition needs an internet connection. Check it, then tap the microphone again.']);
  assert.deepEqual(await dictate('audio-capture'), ['No microphone was found on this device.']);
  assert.deepEqual(await dictate('language-not-supported'), ['Speech recognition does not know the language set in Settings › Voice.']);
  assert.deepEqual(await dictate('bad-grammar'), ['Speech recognition stopped. Tap the microphone to try again.']);
  assert.deepEqual(await dictate('not-allowed'), ['Allow the microphone for this site to speak.']);
  assert.deepEqual(await dictate('no-speech'), []);
  assert.deepEqual(await dictate('aborted'), []);
  // Through OpenAI the microphone itself is asked for: a device without one, or one that another app holds, says so.
  const was = await S(() => JSON.stringify({ voice: window.__sl.S.voice, key: window.__sl.S.keys.openai || null }));
  await S(() => { const s = window.__sl.S; s.keys.openai = s.keys.openai || 'sk-test-openai'; s.voice = { ...s.voice, engine: 'openai' }; window.__sl.saveSettings(); });
  try {
    const record = async name => {
      await noToasts();
      await page.evaluate(n => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('The device said no.', n); }; }, name);
      await page.click('#mic');
      await until(async () => (await toasts()).length > 0, 'a toast');
      await sleep(100);
      return toasts();
    };
    assert.deepEqual(await record('NotFoundError'), ['No microphone was found on this device.']);
    assert.deepEqual(await record('NotReadableError'), ['The microphone is in use by another app.']);
    assert.deepEqual(await record('NotAllowedError'), ['Allow the microphone for this site to speak.']);
    assert.equal(await S(() => document.getElementById('mic').getAttribute('aria-pressed')), 'false');
  } finally {
    await S(w => { const o = JSON.parse(w), s = window.__sl.S; s.voice = o.voice; if (o.key) s.keys.openai = o.key; else delete s.keys.openai; window.__sl.saveSettings(); }, was);
  }
});

// Through OpenAI, the microphone is given before a recording can start: when the recorder cannot be made (this browser
// has no MediaRecorder for the sound, an old Safari) or cannot start, the microphone is let go at once, so that the
// browser stops showing that it records, and the toast says so as any other failure of the microphone does.
test('a recording that cannot start lets the microphone go', async () => {
  await reset();
  const was = await S(() => JSON.stringify({ voice: window.__sl.S.voice, key: window.__sl.S.keys.openai || null }));
  await S(() => { const s = window.__sl.S; s.keys.openai = s.keys.openai || ['sk', 'test', 'openai'].join('-'); s.voice = { ...s.voice, engine: 'openai' }; window.__sl.saveSettings(); });
  const keep = await page.evaluate(() => { window.__keptRecorder = window.MediaRecorder; return true; });
  try {
    for (const where of ['constructor', 'start']) {
      // The toast before goes first: the same words twice in a row are one toast to the watch of this file.
      await page.evaluate(() => document.getElementById('toast').classList.remove('is-on'));
      await noToasts();
      await page.evaluate(w => {
        window.__stopped = 0;
        navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() { window.__stopped++; } }] });
        window.MediaRecorder = class { constructor() { if (w === 'constructor') throw new DOMException('No recorder for this sound.', 'NotSupportedError'); this.mimeType = 'audio/webm'; }
          start() { if (w === 'start') throw new DOMException('The recorder cannot start.', 'InvalidStateError'); } stop() {} };
      }, where);
      await page.click('#mic');
      await until(async () => (await toasts()).length > 0, 'a toast');
      await sleep(100);
      assert.deepEqual({ stopped: await page.evaluate(() => window.__stopped), pressed: await S(() => document.getElementById('mic').getAttribute('aria-pressed')), toasts: await toasts() },
        { stopped: 1, pressed: 'false', toasts: ['Speech recognition stopped. Tap the microphone to try again.'] }, `a recorder that throws in its ${where}`);
    }
  } finally {
    if (keep) await page.evaluate(() => { window.MediaRecorder = window.__keptRecorder; });
    await S(w => { const o = JSON.parse(w), s = window.__sl.S; s.voice = o.voice; if (o.key) s.keys.openai = o.key; else delete s.keys.openai; window.__sl.saveSettings(); }, was);
  }
});

// A Quote (ui/quote.js) puts words in the box as typing does, so it ends hands-free too: the words say the box was
// changed, not that the person typed (they typed nothing). Nothing is sent, and the quote stays in the box.
test('a Quote while hands-free listens ends it, says the message box was changed and sends nothing', async () => {
  await chat('say: Owls hunt at night.', /Owls hunt/);
  await tap();
  const before = replies().length;
  const at = await page.evaluate(() => {
    const prose = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(), walk = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) { const i = t.data.indexOf('hunt'); if (i < 0) continue; const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 4); const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }
    return null;
  });
  await page.mouse.dblclick(at.x, at.y);
  await page.waitForSelector('.quote-btn:not([hidden])');
  await page.click('.quote-btn');
  await toasted('Hands-free ended: the message box was changed.');
  assert.deepEqual([await pressed(), await running(), await box()], ['false', 0, '> hunt\n\n']);
  await ff(3000);
  assert.equal(replies().length, before, 'nothing was sent');
});

// IMPROVE5 note (11), errors-2 of the review of 1b71d6a: dictation through OpenAI that OpenAI refused for the recording
// itself. Only a model that is not there (a 404, or a 400 whose words name the model) gives way to the next model; any
// other answer ends it at once, in words of its own: a recording too short (400 audio_too_short) and one too long (413)
// say what to do and offer no Try again (the recording is let go); another 400 says why, with Try again; 'No
// speech-to-text model is available on your OpenAI account.' only when every model was not there. One request per
// recording unless a model is not there. Seen failing before the cure: a recording too short, and a file OpenAI could not
// read, asked all three models and said 'No speech-to-text model is available on your OpenAI account.'; one too long said
// '… still too large for OpenAI … Remove an attachment, or turn on the computer …' with Try again (the probe
// errors/p3-dictation of the review saw the same).
test('a dictation OpenAI refused for the recording itself says why in one request, and only a model that is not there gives way to the next', async () => {
  await reset();
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    window.MediaRecorder = class { constructor() { this.mimeType = 'audio/webm'; } start() {}
      stop() { this.ondataavailable({ data: new Blob(['pretend speech'], { type: 'audio/webm' }) }); setTimeout(() => this.onstop(), 0); } };
  });
  const was = await S(() => JSON.stringify({ voice: window.__sl.S.voice, key: window.__sl.S.keys.openai || null }));
  await S(() => { const s = window.__sl.S; s.keys.openai = s.keys.openai || 'sk-test-openai'; s.voice = { ...s.voice, engine: 'openai' }; window.__sl.saveSettings(); });
  // The transcriptions, answered in turn from answers, and the model each one asked for.
  const AT = /api\.openai\.com\/v1\/audio\/transcriptions/, answers = [], models = [];
  await page.route(AT, r => {
    models.push((String(r.request().postDataBuffer() || '').match(/name="model"\r\n\r\n([^\r]+)/) || [])[1]);
    const a = answers.shift() || { status: 500, body: { error: { message: 'The server had an error while processing your request.' } } };
    return r.fulfill({ status: a.status, contentType: 'application/json', body: JSON.stringify(a.body) });
  });
  const shown = () => page.evaluate(() => { const t = document.getElementById('toast'); return { text: (t.querySelector('.toast-text') || t).textContent,
    tryAgain: !!t.querySelector('.toast-act') }; });
  const dictate = async (...given) => {
    answers.length = 0; answers.push(...given); models.length = 0;
    await page.fill('#input', ''); await noToasts();
    await page.click('#mic'); await toasted('Recording… tap the microphone again to stop'); await page.click('#mic');
    await toasted('Turning your speech into text…');
    await until(async () => { const t = (await toasts()).filter(x => x !== 'Recording… tap the microphone again to stop' && x !== 'Turning your speech into text…'); return t.length > 0 || await box(); }, 'what the dictation came to');
    await sleep(300);
    return { ...(await shown()), models: models.slice(), box: await box() };
  };
  const err = (status, error) => ({ status, body: { error: { type: 'invalid_request_error', ...error } } });
  const KEPT = ' Choose Try again while this message shows: the recording is kept until then.';
  try {
    // Too short: one request, what to do, no Try again.
    const short = await dictate(err(400, { message: 'Audio file is too short. Minimum audio length is 0.1 seconds.', param: 'file', code: 'audio_too_short' }));
    assert.deepEqual(short, { text: 'Your recording was too short to turn into text. Tap the microphone and speak a little longer.', tryAgain: false, models: ['gpt-4o-transcribe'], box: '' });
    // A 400 of the words too short with no code, as some answers have it: the same.
    const shortWords = await dictate(err(400, { message: 'Audio file is too short. Minimum audio length is 0.1 seconds.', param: 'file' }));
    assert.deepEqual([shortWords.text, shortWords.tryAgain, shortWords.models.length], ['Your recording was too short to turn into text. Tap the microphone and speak a little longer.', false, 1]);
    // A file OpenAI cannot read: one request, OpenAI's words, with Try again.
    const bad = await dictate(err(400, { message: 'Invalid file format. Supported formats: flac, mp3, webm', param: 'file', code: 'invalid_value' }));
    assert.deepEqual(bad, { text: 'Your recording could not be turned into text. OpenAI refused it (error 400): Invalid file format. Supported formats: flac, mp3, webm.' + KEPT, tryAgain: true, models: ['gpt-4o-transcribe'], box: '' });
    assert.doesNotMatch(bad.text, /No speech-to-text model|Change the message|attachment/);
    await page.evaluate(() => { const x = document.querySelector('#toast .toast-x'); if (x) x.click(); });
    // Too long: OpenAI takes at most 25 MB; no Try again, and nothing about attachments or the computer.
    const long = await dictate({ status: 413, body: { error: { message: 'Maximum content size limit (26214400) exceeded (26234567 bytes read)', type: 'server_error', code: null } } });
    assert.deepEqual(long, { text: 'Your recording could not be turned into text: it is too long for OpenAI (at most 25 MB). Record it in shorter parts.', tryAgain: false, models: ['gpt-4o-transcribe'], box: '' });
    // A model that is not there gives way to the next: a 404 model_not_found, and a 400 that names the model.
    const next = await dictate(err(404, { message: 'The model `gpt-4o-transcribe` does not exist or you do not have access to it.', code: 'model_not_found' }),
      err(400, { message: 'This model is not available for audio transcription.', param: 'model' }), { status: 200, body: { text: 'hello there' } });
    assert.deepEqual([next.models, next.box], [['gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'whisper-1'], 'hello there']);
    // The fix round of note (11) (the checkers' findings): a project that may not use a model, which OpenAI answers with a
    // 403 model_not_found, gives way to the next model too; seen failing before the cure: only gpt-4o-transcribe was asked,
    // and the toast ran OpenAI's words into the next sentence ('… model `gpt-4o-transcribe` Choose Try again …').
    const denied = await dictate(err(403, { message: 'Project `proj_test` does not have access to model `gpt-4o-transcribe`', code: 'model_not_found' }),
      { status: 200, body: { text: 'hello from the next model' } });
    assert.deepEqual([denied.models, denied.box], [['gpt-4o-transcribe', 'gpt-4o-mini-transcribe'], 'hello from the next model']);
    // A refusal about the account (its billing limit) says to check the account, never a message, with Try again.
    const bill = await dictate(err(400, { message: 'Billing hard limit has been reached', param: null, code: 'billing_hard_limit_reached' }));
    assert.deepEqual(bill, { text: 'Your recording could not be turned into text. OpenAI refused this for your account (error 400): Billing hard limit has been reached. Check your OpenAI account.' + KEPT,
      tryAgain: true, models: ['gpt-4o-transcribe'], box: '' });
    await page.evaluate(() => { const x = document.querySelector('#toast .toast-x'); if (x) x.click(); });
    // None of the three there: only then no model is available.
    const none = await dictate(err(404, { message: 'The model `gpt-4o-transcribe` does not exist or you do not have access to it.', code: 'model_not_found' }),
      err(400, { message: 'This model is not available for audio transcription.', param: 'model' }), err(400, { message: 'Invalid model whisper-1.', param: null }));
    assert.deepEqual(none, { text: 'No speech-to-text model is available on your OpenAI account.', tryAgain: false, models: ['gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'whisper-1'], box: '' });
  } finally {
    await page.unroute(AT);
    await S(w => { const o = JSON.parse(w), s = window.__sl.S; s.voice = o.voice; if (o.key) s.keys.openai = o.key; else delete s.keys.openai; window.__sl.saveSettings(); }, was);
  }
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
