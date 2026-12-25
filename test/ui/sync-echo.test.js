'use strict';
// What a page of Release 1 gets back of what it sent itself: nothing but a note that it is its own (SYNC-DESIGN 3.3,
// 5.12: no echo). With a Sleutel of its own (see lib.js), of this checkout or of the one SYNC_REPO names:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-echo.test.js
//
// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step E1):
//   'own-push-echo: after a send the next round brings no content back' failed with "the rounds after the send brought
//   72,894 bytes back: [36239,45,36565,45]": today's server hands this device's own chat (about 36 KB with its settings)
//   back in the pull after each push of it.
// Seen failing against OLD (step E1b), each test once with SYNC_REPO set as above:
//   'sync-echo-redraw: an open edit box and a text selection survive 30 seconds of rounds' failed with "selected: 0" for
//   "selected: 574": the first pull after the push brought this device's own upload back and drew the thread anew, so
//   the selection of the answer was gone. The edit box and its text were kept there too (topbar-canvas, in solid).
//   'a round with nothing new emits no data-changed' failed with ['no argument'] for []: today's page told the screen
//   of its own upload as news, once, without saying which chat.
//   'a chat replaced by another device's copy keeps its place in the sidebar and its scroll position' failed with
//   'no argument' for ['echo-long-chat']: the news did not say which chat came. The place in the sidebar and in the list
//   of chats and the scroll position held on OLD too, so those parts are a guard.
// Seen failing against OLD (step E3, busy chats), each test once with SYNC_REPO set as above:
//   'own-sync-echo-replaces-chat: an edit box stays open and a compared answer ...' failed with "the chat here is the
//   object it was": today's page took the other device's copy at once, while a question was being edited and an answer
//   was on its way. The box and the card held there too (topbar-canvas and Compare by id, in solid): that part is a guard.
//   'an agent stored without an id keeps the model picked in its menu across a pull' failed with "the model picked is
//   the Critic's" ('' for claude-sonnet-5): the pull put new agent objects in place, and the menu found its agent no more.
//   'a title made while another device's copy replaced the chat lands on the chat' failed with "waited for the name of
//   the model": the copy took the place of the chat, and the name went to the chat that was no longer in the list.
//   'editor-edits-lost-after-sync: the plan editor and the agent editor keep their edit across a pull' passed against
//   OLD: both editors save into what they find by id (keep-place and wave 3). It is a guard here: with the busy rule,
//   the other device's copy waits until the editor closes, and only a merge on the base the chat had then keeps both
//   (a copy of this step without that merge failed it with the fourth step 'Write the index' kept aside).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
before(async () => { app = await stack({ repo: probe.repoUnderTest() }); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

async function until(what, fn, ms = 30000) {
  for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(150); }
}
// A chat of 40 questions and answers, about 30 KB as it travels: its echo would not go unnoticed.
const ID = 'echo-long-chat';
function longChat() {
  const messages = [];
  for (let i = 0; i < 40; i++) {
    messages.push({ role: 'user', content: [{ type: 'text', text: 'Question ' + i }] },
      { role: 'assistant', content: [{ type: 'text', text: ('Answer ' + i + '. ').repeat(60) }], provider: 'anthropic', model: 'claude-haiku-5-5' });
  }
  return { id: ID, title: 'Long chat', pinned: false, createdAt: Date.now(), updatedAt: Date.now(), titled: true, messages };
}
const texts = c => (c ? c.messages : []).map(m => (m.content || []).map(b => b.text || '').join(''));

test('own-push-echo: after a send the next round brings no content back', async t => {
  await ui.sl(c => { const sl = window.__sl; sl.app.chats.unshift(c); sl.saveChats(); sl.renderAll(); }, longChat());
  await until('the chat on the server', async () => { await ui.sl(() => window.__sl.sync.push()); return !!await probe.chatOnServer(app, ID); });

  // A short question in it, and its answer: the chat (and the settings, which count the cost) go up. From here on what
  // the server sends is counted: the rounds that send them, and two rounds after the server has them.
  await ui.sl(id => window.__sl.openChat(id), ID);
  const sizes = [], reading = [];
  const count = r => { if (/\/api\/sync\b/.test(r.url())) reading.push(r.body().then(b => sizes.push(b.length), () => {})); };
  page.on('response', count);
  try {
    await ui.say('say: Noted, thanks.'); await ui.reply(/Noted, thanks/);
    await until('the answer on the server', async () => {
      await ui.sl(() => window.__sl.sync.push());
      return texts(await probe.chatOnServer(app, ID)).includes('Noted, thanks.');
    });
    // The chat this page holds stays the object it was.
    await ui.sl(id => { window.__held = window.__sl.app.chats.find(c => c.id === id); }, ID);
    for (let i = 0; i < 2; i++) { await ui.sl(() => window.__sl.sync.pull()); await sleep(300); }
    await Promise.all(reading);
  } finally { page.off('response', count); }
  const total = sizes.reduce((n, x) => n + x, 0);
  t.diagnostic(`the sizes of the /api/sync answers from the send on: ${JSON.stringify(sizes)}`);
  assert.ok(sizes.length >= 2, `the rounds asked the server: ${sizes.length} answers`);
  assert.ok(total < 4096, `the rounds after the send brought ${total.toLocaleString('en-US')} bytes back: ${JSON.stringify(sizes)}`);
  assert.equal(await ui.sl(id => window.__sl.app.chats.find(c => c.id === id) === window.__held, ID), true, 'the chat here is the object it was');
  assert.ok(texts(await ui.sl(id => window.__sl.app.chats.find(c => c.id === id), ID)).includes('Noted, thanks.'), 'and it holds the answer');
});

// What the page heard of 'data-changed' (core/events.js, the module the page runs), from the moment this is called: the
// first argument of each.
const listen = () => page.evaluate(async () => {
  const { on } = await import('/app/core/events.js');
  if (window.__offNews) window.__offNews();
  window.__news = []; window.__offNews = on('data-changed', (...args) => window.__news.push(args.length ? args[0] : 'no argument'));
});
const heard = () => page.evaluate(() => window.__news);
// The thread as the rounds leave it: what an open edit box holds (null: there is none) and how much text is selected.
const kept = () => page.evaluate(() => {
  const ta = document.querySelector('#thread > .edit-box textarea');
  return { typed: ta ? ta.value : null, selected: String(getSelection()).length };
});

test('sync-echo-redraw: an open edit box and a text selection survive 30 seconds of rounds', async () => {
  await ui.sl(id => window.__sl.openChat(id), ID);
  await ui.say('say: Selected here. ' + 'Lorem ipsum dolor sit amet. '.repeat(20)); await ui.reply(/Selected here/);
  await until('the answer on the server', async () => {
    await ui.sl(() => window.__sl.sync.push());
    return texts(await probe.chatOnServer(app, ID)).some(t => t.startsWith('Selected here'));
  });
  // The first question is being edited, and the last answer is selected, to be copied (agents/3: t5-editbox, t6-scroll).
  await page.locator('#thread .msg-user').first().getByRole('button', { name: 'Edit message' }).click();
  await page.fill('#thread > .edit-box textarea', 'my carefully rewritten question, half typed');
  await page.evaluate(() => {
    const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(), r = document.createRange(), s = getSelection();
    r.selectNodeContents(p); s.removeAllRanges(); s.addRange(r);
  });
  const before = await kept();
  assert.equal(before.typed, 'my carefully rewritten question, half typed');
  assert.ok(before.selected > 500, `the answer is selected: ${before.selected} characters`);
  // Half a minute of rounds, a pull and a push every few seconds: today's page took its own upload back in the first one
  // and drew the thread again.
  for (const end = Date.now() + 30000; Date.now() < end;) {
    await ui.sl(() => window.__sl.sync.pull()); await sleep(1500);
    await ui.sl(() => window.__sl.sync.push()); await sleep(1500);
  }
  assert.deepEqual(await kept(), before, 'the box keeps what was typed, and the selection stays');
  await page.press('#thread > .edit-box textarea', 'Escape');
  assert.equal((await kept()).typed, null);
});

test('a round with nothing new emits no data-changed', async () => {
  await listen();
  // A change made here goes up; the rounds after that bring nothing another device wrote.
  await ui.sl(id => { const c = window.__sl.app.chats.find(x => x.id === id); c.title = 'Long chat, renamed here'; window.__sl.saveChats(); }, ID);
  await until('the new name on the server', async () => {
    await ui.sl(() => window.__sl.sync.push());
    const c = await probe.chatOnServer(app, ID);
    return !!c && c.title === 'Long chat, renamed here';
  });
  for (let i = 0; i < 3; i++) { await ui.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); }); await sleep(300); }
  assert.deepEqual(await heard(), [], 'the screen heard of no change');
});

// Two small chats around the long one, which another device then renames: the sidebar lists the chats by their last
// change (updatedAt), newest first, so one is a minute newer and one a minute older.
const small = (id, title, updatedAt) => ({ id, title, pinned: false, createdAt: updatedAt, updatedAt, titled: true,
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello from ' + title }] }] });
const ABOVE = 'echo-chat-above', BELOW = 'echo-chat-below';
// The chats of the sidebar, top to bottom, by id.
const rows = () => page.evaluate(() => [...document.querySelectorAll('#chatList .chat-link[data-key^="chat:"]')].map(b => b.dataset.key.slice(5)));
const scrollTop = () => page.evaluate(() => document.getElementById('scroll').scrollTop);

test('a chat replaced by another device\'s copy keeps its place in the sidebar and its scroll position', async () => {
  const last = await ui.sl(id => window.__sl.app.chats.find(c => c.id === id).updatedAt, ID);
  await ui.sl(([a, b]) => { const sl = window.__sl; sl.app.chats.unshift(a); sl.app.chats.push(b); sl.saveChats(); sl.renderAll(); },
    [small(ABOVE, 'Above', last + 60000), small(BELOW, 'Below', last - 60000)]);
  await until('the three chats on the server', async () => {
    await ui.sl(() => window.__sl.sync.push());
    return !!(await probe.chatOnServer(app, ABOVE)) && !!(await probe.chatOnServer(app, BELOW));
  });
  await ui.sl(id => window.__sl.openChat(id), ID);
  await page.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTop = Math.round((s.scrollHeight - s.clientHeight) / 2); });
  await sleep(300);
  const place = await rows(), at = await ui.sl(id => window.__sl.app.chats.findIndex(c => c.id === id), ID), top = await scrollTop();
  assert.ok(place.indexOf(ABOVE) < place.indexOf(ID) && place.indexOf(ID) < place.indexOf(BELOW), `the sidebar: ${place.join(', ')}`);
  assert.ok(top > 200, `the thread is scrolled to its middle: ${top}`);
  await ui.sl(id => { window.__held = window.__sl.app.chats.find(c => c.id === id); }, ID);

  // The phone renames it. The page takes the phone's copy in its place: the same row, the same place in the list of
  // chats (the object is new), and the thread drawn again where it was read.
  await listen();
  await probe.asDevice(app, 'phone').editChat(ID, c => { c.title = 'Renamed on the phone'; });
  await until('the phone\'s name here', async () => {
    await ui.sl(() => window.__sl.sync.pull());
    return (await page.textContent('#topTitle')) === 'Renamed on the phone';
  });
  await sleep(300);
  assert.deepEqual(await rows(), place, 'every chat keeps its place in the sidebar');
  assert.equal(await page.textContent(`#chatList [data-key="chat:${ID}"]`), 'Renamed on the phone');
  assert.equal(await ui.sl(id => window.__sl.app.chats.findIndex(c => c.id === id), ID), at, 'and its place in the list of chats');
  assert.equal(await ui.sl(id => window.__sl.app.chats.find(c => c.id === id) !== window.__held, ID), true, 'it is the phone\'s copy');
  assert.ok(Math.abs((await scrollTop()) - top) <= 2, `the thread stays where it was read: ${top}, now ${await scrollTop()}`);
  assert.deepEqual(await heard(), [[ID]], 'the screen heard once, of that chat');

  // The phone deletes the chat below: the screen hears of it by its id.
  await listen();
  await probe.asDevice(app, 'phone').del(BELOW);
  await until('the delete here', async () => {
    await ui.sl(() => window.__sl.sync.pull());
    return !(await rows()).includes(BELOW);
  });
  assert.deepEqual(await rows(), place.filter(id => id !== BELOW));
  assert.deepEqual(await heard(), [[BELOW]], 'the screen heard once, of the chat that went');
});

/* ---- busy chats (SYNC-DESIGN 5.7): what another device wrote waits while a chat is being edited, answered or named ---- */

// The + menu and its lines (as agents-live.test.js reaches them).
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const item = label => page.locator('.menu button', { hasText: new RegExp('^' + esc(label)) });
async function plus(...labels) { await page.click('#attach'); for (const l of labels) await item(l).click(); }
// A request to the pretend models held back in the browser until release() (pick: its body, read as JSON). count: how
// many are held now.
const MODEL = /\/(messages|chat\/completions|responses)$/;
async function holdModel(pick) {
  const waiting = []; let open = false;
  const handler = route => { let b = null; try { b = route.request().postDataJSON(); } catch {} if (open || !b || !pick(b)) return route.fallback(); waiting.push(route); };
  await page.route(MODEL, handler);
  return { count: () => waiting.length, async release() { open = true; for (const r of waiting.splice(0)) await r.fallback().catch(() => {}); await page.unroute(MODEL, handler); } };
}
const sysText = b => (typeof b.system === 'string' ? b.system : Array.isArray(b.system) ? b.system.map(x => x.text || '').join('\n') : '');
// The open chat as this page holds it, as plain values.
const here = () => ui.sl(() => JSON.parse(JSON.stringify(window.__sl.current())));
// A mark on the last reply on screen; it is gone once the thread was drawn again.
const mark = () => page.evaluate(() => { [...document.querySelectorAll('#thread .msg-assistant')].pop().dataset.mark = 'kept'; });
const marked = () => page.evaluate(() => !!document.querySelector('#thread .msg-assistant[data-mark]'));
const rounds = async (n = 3) => { for (let i = 0; i < n; i++) { await ui.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); }); await sleep(300); } };

test('own-sync-echo-replaces-chat: an edit box stays open and a compared answer from a slow model fills its card while another device\'s copy arrives', async () => {
  const other = await ui.sl(() => (window.__sl.S.model === 'claude-sonnet-5' ? 'claude-haiku-5-5' : 'claude-sonnet-5'));
  await ui.sl(m => { const sl = window.__sl; sl.S.compare = { on: true, models: ['anthropic::' + m] }; sl.saveSettings(); sl.renderModes(); sl.newChat(); }, other);
  // The model compared with is slow (agents/31 t6-echo): its answer is held back until the test lets it go.
  app.model.script(q => (!q.stream && q.body.max_tokens === 8000 && q.body.model === other ? { text: 'The other model agrees.' } : undefined));
  const slow = await holdModel(b => !b.stream && b.max_tokens === 8000);
  try {
    await ui.say('say: Compare me, please.');
    await until('the compared answer asked for', async () => slow.count() === 1);
    await page.waitForSelector('#send[aria-label="Send message"]');           // the reply is done; the other model's card waits
    assert.match(await page.locator('#thread .msg-assistant .prose').first().innerText(), /Compare me, please/);
    const id = await ui.sl(() => window.__sl.app.currentId);
    await until('the chat on the server', async () => { await ui.sl(() => window.__sl.sync.push()); const c = await probe.chatOnServer(app, id); return !!c && c.messages.length === 2; });
    assert.match(await page.locator('.cmp-card .cmp-body').innerText(), /Writing…/);
    // A question is being edited, and another device pins the chat.
    await page.locator('#thread .msg-user').first().getByRole('button', { name: 'Edit message' }).click();
    await page.fill('#thread > .edit-box textarea', 'say: Compare me, rewritten.');
    await mark(); await ui.sl(() => { window.__held = window.__sl.current(); });
    await probe.asDevice(app, 'phone').editChat(id, c => { c.pinned = true; });
    await rounds();
    // While the chat is busy, nothing of the other device's copy is taken: the chat is the object it was, nothing is drawn
    // again, the box keeps what was typed and the card still waits.
    assert.equal(await ui.sl(() => window.__sl.current() === window.__held), true, 'the chat here is the object it was');
    assert.equal(await marked(), true, 'the thread was not drawn again');
    assert.equal(await page.inputValue('#thread > .edit-box textarea'), 'say: Compare me, rewritten.');
    assert.match(await page.locator('.cmp-card .cmp-body').innerText(), /Writing…/);
    assert.equal((await here()).pinned, false, 'the other device\'s change waits');
    // The slow answer comes: it fills its card in the chat, and the box stays open.
    await slow.release();
    await until('the compared answer in its card', async () => /The other model agrees/.test(await page.locator('.cmp-card .cmp-body').innerText()));
    assert.equal(await page.inputValue('#thread > .edit-box textarea'), 'say: Compare me, rewritten.');
    // The box is closed: what waited is merged, and the chat keeps both the answer and the pin.
    await page.press('#thread > .edit-box textarea', 'Escape');
    await until('the pin of the other device here', async () => { await ui.sl(() => window.__sl.sync.pull()); return (await here()).pinned === true; });
    const c = await here();
    assert.equal(c.messages[1].compare[0].text, 'The other model agrees.');
    assert.equal(c.messages[1].compare[0].busy, undefined);
    await until('both on the server', async () => {
      await ui.sl(() => window.__sl.sync.push());
      const s = await probe.chatOnServer(app, id);
      return !!s && s.pinned === true && s.messages[1].compare[0].text === 'The other model agrees.';
    });
    assert.deepEqual((await probe.chatOnServer(app, id)).asides || [], [], 'nothing was kept aside');
  } finally { await slow.release(); app.model.script(null); await ui.sl(() => { const sl = window.__sl; sl.S.compare = { on: false, models: [] }; sl.saveSettings(); sl.renderModes(); }); }
});

// A chat with a work plan that is not started yet, as features/plan.js keeps one.
const PLAN_ID = 'echo-plan-chat';
const planChat = () => ({ id: PLAN_ID, title: 'A book', pinned: false, createdAt: Date.now(), updatedAt: Date.now(), titled: true,
  plan: { title: 'Three chapters', state: 'draft', created: Date.now(), steps: ['one', 'two', 'three'].map(n => ({ title: 'Write chapter ' + n, detail: '', status: 'todo' })) },
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Write a book in three chapters.' }] },
    { role: 'assistant', planMsg: true, content: [{ type: 'text', text: '**Work plan: Three chapters**\n\n1. Write chapter one\n2. Write chapter two\n3. Write chapter three' }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
const FOUR = ['Write chapter one', 'Write chapter two', 'Write chapter three', 'Write the index'];

test('editor-edits-lost-after-sync: the plan editor and the agent editor keep their edit across a pull', async () => {
  // The plan editor (2/e12: Edit plan, then the half-minute pull).
  await ui.sl(c => { const sl = window.__sl; sl.app.chats.unshift(c); sl.saveChats(); sl.renderAll(); }, planChat());
  await until('the chat with its plan on the server', async () => { await ui.sl(() => window.__sl.sync.push()); return !!await probe.chatOnServer(app, PLAN_ID); });
  await ui.sl(id => window.__sl.openChat(id), PLAN_ID);
  await page.locator('#planPanel .plan-actions button', { hasText: 'Edit steps' }).click();
  await page.locator('#editor[open]').waitFor();
  await page.fill('#ed-steps', FOUR.join('\n'));
  await probe.asDevice(app, 'phone').editChat(PLAN_ID, c => { c.pinned = true; });
  await rounds(2);
  await page.click('#edSave');
  await until('the pin of the other device here', async () => { await ui.sl(() => window.__sl.sync.pull()); return (await here()).pinned === true; });
  assert.deepEqual((await here()).plan.steps.map(s => s.title), FOUR, 'the steps as edited, here');
  await until('both on the server', async () => {
    await ui.sl(() => window.__sl.sync.push());
    const s = await probe.chatOnServer(app, PLAN_ID);
    return !!s && s.pinned === true && s.plan.steps.length === 4;
  });
  const s = await probe.chatOnServer(app, PLAN_ID);
  assert.deepEqual(s.plan.steps.map(x => x.title), FOUR, 'the steps as edited, on the server');
  assert.match(s.messages.find(m => m.planMsg).content[0].text, /4\. Write the index$/);

  // The agent editor (+ › Multi-agent › Critic › Edit name and role): another device changes the rounds meanwhile.
  await plus('Multi-agent', 'Critic', 'Edit name and role');
  await page.locator('#editor[open]').waitFor();
  await page.fill('#ed-role', 'Look for the weakest point first, then say how to fix it.');
  await probe.asDevice(app, 'phone').editSettings(d => { d.council = { ...d.council, rounds: 3 }; });
  await until('the rounds of the other device here', async () => { await ui.sl(() => window.__sl.sync.pull()); return await ui.sl(() => window.__sl.S.council.rounds) === 3; });
  await page.click('#edSave');
  await until('the editor closed', async () => !(await page.$('#editor[open]')));
  const critic = () => ui.sl(() => window.__sl.S.council.agents.find(a => a.name === 'Critic').role);
  assert.equal(await critic(), 'Look for the weakest point first, then say how to fix it.');
  await until('both in the settings on the server', async () => {
    await ui.sl(() => window.__sl.sync.push());
    const d = await probe.settingsOnServer(app);
    return !!d && d.council.rounds === 3 && d.council.agents.some(a => a.name === 'Critic' && /weakest point/.test(a.role));
  });
});

test('an agent stored without an id keeps the model picked in its menu across a pull', async () => {
  // An older version kept the agents without an id: on the server, and in this browser.
  await until('the agents on the server', async () => { await ui.sl(() => window.__sl.sync.push()); const d = await probe.settingsOnServer(app); return !!d && !!d.council && Array.isArray(d.council.agents); });
  await probe.asDevice(app, 'old').editSettings(d => { d.council = { ...d.council, rounds: 1, agents: d.council.agents.map(({ id: _id, ...a }) => a) }; });
  await until('the settings of the older version here', async () => { await ui.sl(() => window.__sl.sync.pull()); return await ui.sl(() => window.__sl.S.council.rounds) === 1; });
  await ui.sl(() => {
    const k = Object.keys(localStorage).find(x => /settings\.v1$/.test(x)), s = JSON.parse(localStorage.getItem(k));
    s.council.agents = s.council.agents.map(({ id: _id, ...a }) => a); localStorage.setItem(k, JSON.stringify(s));
  });
  await ui.reload();
  await rounds(2);
  const names = await ui.sl(() => window.__sl.S.council.agents.map(a => a.name));
  // The menu of the Critic is open when another device changes the Analyst.
  await plus('Multi-agent', 'Critic');
  await probe.asDevice(app, 'old').editSettings(d => { const a = d.council.agents.find(x => x.name === 'Analyst'); a.role += ' Keep it short.'; });
  await until('the change of the other device here', async () => {
    await ui.sl(() => window.__sl.sync.pull());
    return await ui.sl(() => / Keep it short\.$/.test(window.__sl.S.council.agents.find(a => a.name === 'Analyst').role));
  });
  await item('Claude Sonnet 5').click();
  const model = () => ui.sl(() => window.__sl.S.council.agents.find(a => a.name === 'Critic').model);
  assert.match(String(await model()), /claude-sonnet-5$/, 'the model picked is the Critic\'s');
  assert.deepEqual(await ui.sl(() => window.__sl.S.council.agents.map(a => a.name)), names, 'and no agent came twice');
  await page.keyboard.press('Escape');
  await until('the model on the server', async () => {
    await ui.sl(() => window.__sl.sync.push());
    const d = await probe.settingsOnServer(app), c = d && d.council.agents.find(a => a.name === 'Critic');
    return !!c && /claude-sonnet-5$/.test(c.model);
  });
  assert.deepEqual((await probe.settingsOnServer(app)).council.agents.map(a => a.name), names, 'the server has each agent once');
});

test('a title made while another device\'s copy replaced the chat lands on the chat', async () => {
  await ui.sl(() => window.__sl.newChat());
  app.model.script(q => (!q.stream && /^User message:\nsay: Name me later/.test(q.said) ? { text: 'Named by the model' } : undefined));
  const naming = await holdModel(b => !b.stream && /^You name conversations/.test(sysText(b)) && /Name me later/.test(JSON.stringify(b.messages)));
  try {
    await ui.say('say: Name me later, please.'); await ui.reply(/Name me later/);
    await until('the name asked for', async () => naming.count() === 1);
    const id = await ui.sl(() => window.__sl.app.currentId), was = (await here()).title;
    await until('the chat on the server', async () => { await ui.sl(() => window.__sl.sync.push()); const c = await probe.chatOnServer(app, id); return !!c && c.messages.length === 2; });
    // Another device pins the chat while the model thinks of a name; the pulls bring its copy.
    await probe.asDevice(app, 'phone').editChat(id, c => { c.pinned = true; });
    await rounds(2);
    await naming.release();
    await until('the name of the model', async () => (await page.textContent('#topTitle')) === 'Named by the model', 15000);
    await until('the pin of the other device here', async () => { await ui.sl(() => window.__sl.sync.pull()); return (await here()).pinned === true; });
    assert.equal((await here()).title, 'Named by the model', `the name landed on the chat (it was ${JSON.stringify(was)})`);
    await until('both on the server', async () => {
      await ui.sl(() => window.__sl.sync.push());
      const s = await probe.chatOnServer(app, id);
      return !!s && s.pinned === true && s.title === 'Named by the model';
    });
    assert.deepEqual((await probe.chatOnServer(app, id)).asides || [], [], 'nothing was kept aside');
  } finally { await naming.release(); app.model.script(null); }
});

/* ================= the repair of the no-function-lost lens ================= */

// Seen failing on the branch before the repair (the lens's probes rounds S1 and S2, rounds2 S10c): news of another chat, or
// of the settings only, drew the open conversation anew (main.js gave every data-changed to renderAll), so a text selected
// in it was lost (689 characters to 0) and the focus on Copy reply fell to the body; and closing an edit box with Esc while
// another device's copy of that chat waited left the focus on the body once that copy came. Now only news of the open chat
// draws it again, and a redraw of the same chat gives the focus back to the same button of the same message.
const nfChat = (id, title, n = 4) => {
  const messages = [];
  for (let i = 0; i < n; i++) messages.push({ role: 'user', content: [{ type: 'text', text: `Question ${i} of ${title}` }] },
    { role: 'assistant', content: [{ type: 'text', text: (`Answer ${i} of ${title}. `).repeat(30) }], provider: 'anthropic', model: 'claude-haiku-5-5' });
  return { id, title, pinned: false, createdAt: Date.now(), updatedAt: Date.now(), titled: true, messages };
};
const titleOf = id => ui.sl(i => (window.__sl.app.chats.find(c => c.id === i) || {}).title, id);
const focusIs = () => page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName} [${e.getAttribute('aria-label') || ''}]` : ''; });
test('news of another chat or of the settings keeps a selection and the focus in the open chat; Esc in an edit box keeps the focus on Edit message when the copy that waited comes', async () => {
  const phone = probe.asDevice(app, 'phone');
  await ui.sl(l => { const sl = window.__sl; sl.app.chats.unshift(...l); sl.saveChats(); sl.renderAll(); }, [nfChat('nf-open', 'Open chat'), nfChat('nf-other', 'Other chat')]);
  await until('both on the server', async () => { await rounds(1); return !!(await probe.chatOnServer(app, 'nf-open')) && !!(await probe.chatOnServer(app, 'nf-other')); });
  await ui.sl(() => window.__sl.openChat('nf-open'));
  // A selection in the open chat; the phone renames the other chat.
  const sel = await page.evaluate(() => { const p = document.querySelectorAll('#thread .msg-assistant .prose')[2]; const r = document.createRange(); r.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString().length; });
  assert.ok(sel > 100);
  await phone.editChat('nf-other', c => { c.title = 'Other chat, renamed on the phone'; c.updatedAt = Date.now(); });
  await until('the new name here', async () => { await ui.sl(() => window.__sl.sync.pull()); return (await titleOf('nf-other')) === 'Other chat, renamed on the phone'; });
  assert.equal(await page.evaluate(() => getSelection().toString().length), sel, 'the selection stays');
  // The focus on Copy reply of a message; the phone changes a setting.
  await page.evaluate(() => { const b = [...document.querySelectorAll('#thread .msg-assistant button')].find(x => /^Copy/i.test(x.getAttribute('aria-label') || '')); b.focus(); window.__nfFocus = b; });
  const was = await focusIs();
  await phone.editSettings(d => { d.instructions = 'Answer in short sentences (from the phone).'; });
  await until('the setting here', async () => { await ui.sl(() => window.__sl.sync.pull()); return ui.sl(() => window.__sl.S.instructions === 'Answer in short sentences (from the phone).'); });
  assert.equal(await page.evaluate(() => document.activeElement === window.__nfFocus), true, `the focus stays on ${was}, not ${await focusIs()}`);
  // An edit box open; the phone renames the open chat, whose copy waits; Esc.
  const q = page.locator('#thread .msg-user').nth(1);
  await q.hover(); await q.locator('button[aria-label="Edit message"]').click();
  await page.waitForSelector('#thread .edit-box textarea');
  await page.fill('#thread .edit-box textarea', 'Typed and cancelled');
  await phone.editChat('nf-open', c => { c.title = 'Open chat, renamed on the phone'; c.updatedAt = Date.now(); });
  for (let i = 0; i < 2; i++) { await ui.sl(() => window.__sl.sync.pull()); await sleep(300); }
  await page.keyboard.press('Escape');
  await until('the new name of the open chat', async () => { await ui.sl(() => window.__sl.sync.pull()); return /renamed on the phone/.test(await page.textContent('#topTitle')); });
  await sleep(500);
  assert.equal(await focusIs(), 'BUTTON [Edit message]', 'the focus stays on Edit message of that question');
});
