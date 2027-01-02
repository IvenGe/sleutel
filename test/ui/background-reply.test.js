'use strict';
// IMPROVE5 note 19 (ideas-1 of the review of 1b71d6a): a reply is written in its own chat. While a reply is being
// written in chat A and the person works in chat B, Send of B is Send message, and Send, Enter and Esc in B never stop
// the reply of A: the message of B is not sent, and a toast says where the reply is being written, with 'Open it'. Its
// row in the list says 'Writing…' while it is written. In A itself Send is Stop reply and Esc stops it, as before. With a
// Sleutel of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/background-reply.test.js
// Seen failing at 018f304: in B the button was 'Stop reply' and a click on it, Enter or Esc stopped the reply of A (the
// probe verify2/v-background of the review: {"send":"Stop reply", ... "aStopped":true}).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const { fakePyodide } = require('./fake-pyodide');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  // A reply long enough to work in another chat meanwhile: 10,000 characters in pieces of 48, 60 ms apart (about 12 s),
  // and one three times as long for the tests that do more meanwhile (it is stopped once they are done).
  app.model.script(req => req.stream && /very long reply please/.test(req.said || '') ? { text: 'word '.repeat(6000), pace: 60 }
    : req.stream && /long reply please/.test(req.said || '') ? { text: 'word '.repeat(2000), pace: 60 } : undefined);
});
after(async () => { if (u) await u.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const TOLD = title => `A reply is being written in “${title}”. Send this once it is done.`;
// The state of the page: which chat is open, the name of Send, whether a reply is written and into which chat, the last
// message of A, the box, its chips and the files it holds, and the toast.
const stateOf = (aId, bId) => page.evaluate(([aId, bId]) => {
  const sl = window.__sl, a = sl.chats.find(c => c.id === aId), b = sl.chats.find(c => c.id === bId), last = a.messages[a.messages.length - 1];
  const t = document.getElementById('toast');
  return { open: sl.app.currentId === bId ? 'B' : sl.app.currentId === aId ? 'A' : String(sl.app.currentId), send: document.getElementById('send').getAttribute('aria-label'),
    writing: sl.app.streaming ? (sl.app.streaming.chatId === aId ? 'A' : 'other') : '', aStopped: !!last.stopped, aPending: !!last.pending, msgsB: b.messages.length,
    box: document.getElementById('input').value, chips: [...document.querySelectorAll('#chips .chip')].map(c => c.textContent.replace(/\s+/g, ' ').trim()),
    files: sl.app.pendingFiles.length, toast: t && t.classList.contains('is-on') ? t.querySelector('.toast-text') ? t.querySelector('.toast-text').textContent : t.textContent : '' };
}, [aId, bId]);
const rowOf = id => page.evaluate(id => { const l = [...document.querySelectorAll('#chatList .chat-link')].find(x => x.dataset.key === 'chat:' + id);
  return l ? { writing: [...l.querySelectorAll('.chat-writing')].map(s => s.textContent), waits: l.querySelectorAll('.chat-wait:not(.chat-writing)').length, row: l.closest('.chat-item').className } : null; }, id);
const clearToast = () => page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); });

// B is a chat with one answer; A gets the long reply (or the one asked). B is opened as a person does: with a click on
// its row.
async function setup(ask = 'long reply please') {
  await ui.sl(() => window.__sl.newChat());
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.say('say: the first answer in chat B');
  await ui.reply(/first answer in chat B/);
  const bId = await ui.sl(() => window.__sl.app.currentId);
  await ui.sl(() => window.__sl.newChat());
  await ui.say(ask);
  await page.waitForFunction(() => !!window.__sl.app.streaming, null, { timeout: 10000 });
  const aId = await ui.sl(() => window.__sl.app.currentId);
  await page.locator(`#chatList .chat-link[data-key="chat:${bId}"]`).click();
  await page.waitForFunction(id => window.__sl.app.currentId === id, bId);
  return { aId, bId };
}

test('in another chat Send, Enter and Esc leave a reply that is being written alone, and say where it is written', async () => {
  const { aId, bId } = await setup();
  const title = await ui.sl(id => window.__sl.chats.find(c => c.id === id).title, aId);
  const row = await rowOf(aId);
  assert.deepEqual([row.writing, row.waits], [['Writing…'], 0], 'the row of A says that its reply is being written');
  assert.match(row.row, /\bis-writing\b/);
  assert.deepEqual((await rowOf(bId)).writing, [], 'the row of B says nothing');
  // A question of B, with a file: Send is Send message, not Stop reply.
  await page.fill('#input', 'another question for chat B');
  await page.setInputFiles('#file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Notes for chat B.') });
  await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 1);
  const was = await stateOf(aId, bId);
  assert.deepEqual([was.open, was.send, was.writing, was.aStopped, was.box, was.chips, was.files], ['B', 'Send message', 'A', false, 'another question for chat B', ['notes.txt'], 1]);
  assert.equal(await page.getAttribute('#send', 'aria-disabled'), null, 'Send can be pressed');
  const same = s => [s.open, s.writing, s.aStopped, s.msgsB, s.box, s.chips, s.files];
  // A click on Send: nothing goes, A goes on, and the toast says where the reply is being written.
  await page.click('#send');
  await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on'));
  let now = await stateOf(aId, bId);
  assert.deepEqual(same(now), same(was), 'the click stopped nothing and sent nothing');
  assert.equal(now.toast, TOLD(title));
  assert.equal(await page.locator('#toast button', { hasText: 'Open it' }).count(), 1, 'with Open it');
  // Enter in the box: the same.
  await clearToast();
  await page.focus('#input'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on'));
  now = await stateOf(aId, bId);
  assert.deepEqual(same(now), same(was), 'Enter stopped nothing and sent nothing');
  assert.equal(now.toast, TOLD(title));
  // Esc in the box: it stops nothing.
  await clearToast();
  await page.focus('#input'); await page.keyboard.press('Escape');
  await sleep(500);
  now = await stateOf(aId, bId);
  assert.deepEqual(same(now), same(was), 'Esc stopped nothing');
  assert.equal(now.send, 'Send message');
  // The draft of B is as it was: B opened again after A still holds the question and its file.
  assert.ok((await ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.slice(-1)[0].pending, aId)), 'A is still being written');
  // Open it opens A, where Send is Stop reply.
  await page.click('#send');
  await page.locator('#toast button', { hasText: 'Open it' }).click();
  await page.waitForFunction(id => window.__sl.app.currentId === id, aId);
  now = await stateOf(aId, bId);
  assert.deepEqual([now.open, now.send, now.writing, now.aStopped], ['A', 'Stop reply', 'A', false]);
  // Back in B the box and the file are there still.
  await page.locator(`#chatList .chat-link[data-key="chat:${bId}"]`).click();
  await page.waitForFunction(id => window.__sl.app.currentId === id, bId);
  now = await stateOf(aId, bId);
  assert.deepEqual([now.box, now.chips, now.files], ['another question for chat B', ['notes.txt'], 1], 'the draft of B stayed');
  // The reply ends whole; the row no longer says Writing…, and the question of B goes now.
  await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 60000 });
  now = await stateOf(aId, bId);
  assert.deepEqual([now.aStopped, now.aPending], [false, false], 'A ended by itself');
  assert.equal(await ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.slice(-1)[0].content[0].text.length, aId), 10000, 'the whole reply');
  assert.deepEqual((await rowOf(aId)).writing, [], 'no Writing… once it is done');
  await page.click('#send');
  await ui.reply();
  assert.equal(await ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.length, bId), 4, 'the question of B went once the reply was done');
});

test('in the chat that is being written Send is Stop reply, and Esc stops it, as before', async () => {
  await ui.sl(() => window.__sl.newChat());
  await ui.say('long reply please');
  await page.waitForFunction(() => !!window.__sl.app.streaming, null, { timeout: 10000 });
  const id = await ui.sl(() => window.__sl.app.currentId);
  assert.equal(await page.getAttribute('#send', 'aria-label'), 'Stop reply');
  assert.deepEqual((await rowOf(id)).writing, ['Writing…']);
  await page.focus('#input'); await page.keyboard.press('Escape');
  await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 10000 });
  assert.equal(await ui.sl(id => !!window.__sl.chats.find(c => c.id === id).messages.slice(-1)[0].stopped, id), true, 'Esc stopped it');
  // Send while it is written stops it too.
  await ui.say('long reply please');
  await page.waitForFunction(() => !!window.__sl.app.streaming, null, { timeout: 10000 });
  await page.click('#send');
  await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 10000 });
  assert.equal(await ui.sl(id => !!window.__sl.chats.find(c => c.id === id).messages.slice(-1)[0].stopped, id), true, 'Stop reply stopped it');
  assert.deepEqual((await rowOf(id)).writing, []);
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});

// Fix round of IMPROVE5 step 5 (the check of the step). The toast asked the person to wait, and nothing said when the
// wait was over: it still read 'is being written' after the reply had ended, and a screen reader in B heard nothing (the
// status line of the thread speaks for the open chat only). Once that reply is done the toast goes, and a toast says so
// (the toast is a status: a screen reader hears it). In the chat whose reply ended its own status line says that, and no
// toast. Seen failing before the fix: after the end the toast still read 'A reply is being written in …' (probe
// p5-end-elsewhere (a) of the person lens).
const DONE = title => `The reply in “${title}” is done. You can send your message now.`;
const toastText = () => page.evaluate(() => { const t = document.getElementById('toast');
  return t.classList.contains('is-on') ? (t.querySelector('.toast-text') || t).textContent : ''; });
const untilToast = (text, ms = 5000) => page.waitForFunction(w => { const t = document.getElementById('toast');
  return t.classList.contains('is-on') && (t.querySelector('.toast-text') || t).textContent === w; }, text, { timeout: ms }).catch(() => {});
const titleOf = id => ui.sl(id => window.__sl.chats.find(c => c.id === id).title, id);
test('once the reply in the other chat is done, a toast says so; in that chat its status line does', async () => {
  const { aId, bId } = await setup();
  const title = await titleOf(aId);
  await page.fill('#input', 'a question for B once A is done');
  await page.click('#send');
  await untilToast(TOLD(title));
  assert.equal(await toastText(), TOLD(title));
  await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 60000 });
  await untilToast(DONE(title));
  let now = await stateOf(aId, bId);
  assert.equal(now.toast, DONE(title), 'the toast says the wait is over');
  assert.equal(await page.getAttribute('#toast', 'role'), 'status', 'a screen reader hears it');
  assert.equal(await page.locator('#toast button', { hasText: 'Open it' }).count(), 0, 'with no step of its own');
  assert.deepEqual([now.open, now.send, now.box], ['B', 'Send message', 'a question for B once A is done'], 'the message of B waits in its box');
  // The other way round: a reply written in B, Send in A, and Open it back to B, where the reply then ends. Its status
  // line says so (chat/send.js replyNews); no toast is added.
  await clearToast();
  await page.fill('#input', 'long reply please');
  await page.click('#send');
  await page.waitForFunction(id => !!window.__sl.app.streaming && window.__sl.app.streaming.chatId === id, bId, { timeout: 10000 });
  const titleB = await titleOf(bId);
  await page.locator(`#chatList .chat-link[data-key="chat:${aId}"]`).click();
  await page.waitForFunction(id => window.__sl.app.currentId === id, aId);
  await page.fill('#input', 'a question for A');
  await page.click('#send');
  await untilToast(TOLD(titleB));
  await page.locator('#toast button', { hasText: 'Open it' }).click();
  await page.waitForFunction(id => window.__sl.app.currentId === id, bId);
  await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 60000 });
  await page.waitForFunction(() => /^Reply finished/.test(document.getElementById('replyNews').textContent), null, { timeout: 5000 });
  await sleep(1500);
  assert.equal(await toastText(), '', 'no toast in the chat whose reply ended');
  await ui.sl(id => window.__sl.openChat(id), aId);
  assert.equal(await page.inputValue('#input'), 'a question for A', 'the message of A waits in its box');
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});

// Fix round of IMPROVE5 step 5: a reply that waits for the OK of a command is written no further until the person
// answers it in its chat, so Send in another chat says that, not that it is being written (its row in the list already
// says 'Waits for your OK'). Seen failing before the fix: 'A reply is being written in “run: echo …”. Send this once it
// is done.' (probe p2-awake-ok, third test, of the person lens).
const WAITS = title => `The reply in “${title}” waits for your OK of a command. Answer it there, then send this.`;
test('while the reply of the other chat waits for the OK of a command, Send in this chat says so', async t => {
  if (!process.env.SLEUTEL_RUNNER_URL) { t.skip('no sandbox runner (SLEUTEL_RUNNER_URL) to test against'); return; }
  await ui.sl(() => window.__sl.newChat());
  await ui.say('say: the chat B of the OK');
  await ui.reply(/the chat B of the OK/);
  const bId = await ui.sl(() => window.__sl.app.currentId);
  await ui.sl(() => window.__sl.newChat());
  // The computer on, and every command asks first (as the person can choose in Settings › Computer).
  await page.fill('#input', '/computer'); await page.press('#input', 'Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('#modes .pill')].some(p => /Computer/.test(p.textContent)));
  await ui.sl(() => window.__sl.openSettingsTab('computer'));
  await page.waitForSelector('#settings[open] #sbxApprove');
  const approve = await page.inputValue('#sbxApprove');
  await page.selectOption('#sbxApprove', 'always');
  await page.click('#setClose');
  await page.waitForFunction(() => !document.getElementById('settings').open);
  try {
    await ui.say('run: echo waits-for-an-ok');
    const question = page.locator('.msg-assistant').last().locator('.cmd-ask');
    await question.waitFor({ timeout: 60000 });
    const aId = await ui.sl(() => window.__sl.app.currentId), title = await titleOf(aId);
    await page.locator(`#chatList .chat-link[data-key="chat:${bId}"]`).click();
    await page.waitForFunction(id => window.__sl.app.currentId === id, bId);
    assert.deepEqual((await rowOf(aId)).waits, 1, 'the row of A says it waits for an OK');
    await clearToast();
    await page.fill('#input', 'a question for B');
    await page.click('#send');
    await untilToast(WAITS(title));
    assert.equal(await toastText(), WAITS(title));
    assert.equal(await ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.length, bId), 2, 'nothing of B went');
    // Open it, and the question is there to answer.
    await page.locator('#toast button', { hasText: 'Open it' }).click();
    await page.waitForFunction(id => window.__sl.app.currentId === id, aId);
    await page.locator('.msg-assistant').last().locator('.cmd-ask').getByRole('button', { name: 'Skip', exact: true }).click();
    await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 60000 });
  } finally {
    // A reply still waiting (the test stopped early) is stopped, so that the next test starts with none.
    await ui.sl(() => { const s = window.__sl.app.streaming; if (s) s.controller.abort(); });
    await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 20000 });
    await ui.sl(() => window.__sl.openSettingsTab('computer'));
    await page.waitForSelector('#settings[open] #sbxApprove');
    await page.selectOption('#sbxApprove', approve);
    await page.click('#setClose');
    await page.waitForFunction(() => !document.getElementById('settings').open);
  }
});

// Fix round of IMPROVE5 step 5: the other ways to send leave a reply written in another chat alone as Send does, and
// say the same: Retry under a reply that failed, Continue under one that was stopped, and Send the result to Sleutel
// under a Python run. Seen failing before the fix: Retry did nothing and said nothing; Continue and Send the result said
// only 'Wait until the reply is finished', with no chat named and no Open it (probe p3-other-doors of the person lens).
test('Retry, Continue and Send the result in another chat leave the reply alone too, and say where it is written', async () => {
  await fakePyodide(ui.ctx);
  // B: a reply that failed, with Retry under it.
  await ui.sl(() => window.__sl.newChat());
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.say('fail: 500 boom');
  await ui.reply();
  const bId = await ui.sl(() => window.__sl.app.currentId);
  // C: a reply that was stopped, with Continue and a block of Python under it.
  const F = '```';
  const cId = await ui.sl(text => { const sl = window.__sl, id = 'py' + Date.now().toString(36), at = Date.now();
    sl.chats.push({ id, title: 'Python chat', titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'Work it out.' }] },
      { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-sonnet-5', stopped: true }] });
    sl.saveChats(); return id; }, 'Here it is.\n\n' + F + 'python\nprint("forty-two")\n' + F);
  // A: the long reply.
  await ui.sl(() => window.__sl.newChat());
  await ui.say('very long reply please');
  await page.waitForFunction(() => !!window.__sl.app.streaming, null, { timeout: 10000 });
  const aId = await ui.sl(() => window.__sl.app.currentId), title = await titleOf(aId);
  const count = id => ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.length, id);
  const [inB, inC] = [await count(bId), await count(cId)];
  const stillA = () => ui.sl(id => { const s = window.__sl.app.streaming, a = window.__sl.chats.find(c => c.id === id);
    return !!s && s.chatId === id && !a.messages.slice(-1)[0].stopped; }, aId);
  const told = async what => {
    await untilToast(TOLD(title));
    assert.equal(await toastText(), TOLD(title), what + ' says where the reply is written');
    assert.equal(await page.locator('#toast button', { hasText: 'Open it' }).count(), 1, what + ': with Open it');
    assert.equal(await stillA(), true, what + ' left the reply of A alone');
    await clearToast();
  };
  // Retry in B: nothing of B changes.
  await ui.sl(id => window.__sl.openChat(id), bId);
  await clearToast();
  await page.locator('#thread button', { hasText: /^Retry$/ }).last().click();
  await told('Retry');
  assert.equal(await count(bId), inB, 'Retry sent nothing');
  // Continue in C: no question is added.
  await ui.sl(id => window.__sl.openChat(id), cId);
  await page.click(`#continue-${cId}-1`);
  await told('Continue');
  assert.equal(await count(cId), inC, 'Continue sent nothing');
  // Send the result to Sleutel in C: nothing goes, and the box stays as it was.
  await page.fill('#input', 'my own words in C');
  await page.locator('#thread button[title="Run this Python code in your browser"]').click();
  await page.waitForFunction(() => !!document.querySelector('#thread .run-out .run-meta'), null, { timeout: 30000 });
  await clearToast();
  await page.locator('#thread .run-row button', { hasText: 'Send the result to Sleutel' }).click();
  await told('Send the result to Sleutel');
  assert.equal(await count(cId), inC, 'the result did not go');
  assert.equal(await page.inputValue('#input'), 'my own words in C');
  // A is stopped where it is written.
  await ui.sl(id => window.__sl.openChat(id), aId);
  await page.click('#send');
  await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 10000 });
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});

// Fix round of IMPROVE5 step 5 (server-and-privacy lens): with encryption on, Lock now while the toast names the chat
// whose reply is being written. That reply goes on while Sleutel is locked; when it ends then, nothing says so (the toast
// would name the chat in the locked page). Its own words go at the lock as well: the last test.
const PASS = ['zq', 'elsewhere', 'test', 'pass'].join('-');
let u = null;
async function lockedAfterToast() {
  const p = u.page;
  await u.sl(() => window.__sl.newChat());
  await u.say('say: the chat B of the lock');
  await u.reply(/the chat B of the lock/);
  const bId = await u.sl(() => window.__sl.app.currentId);
  await u.sl(() => window.__sl.newChat());
  await u.say('long reply please about Salary talks with Dr Example');
  await p.waitForFunction(() => !!window.__sl.app.streaming, null, { timeout: 10000 });
  const title = await u.sl(() => window.__sl.chats.find(c => c.id === window.__sl.app.streaming.chatId).title);
  await u.sl(id => window.__sl.openChat(id), bId);
  await p.fill('#input', 'a question for B');
  await p.focus('#input'); await p.keyboard.press('Enter');
  await p.waitForFunction(w => (document.querySelector('#toast .toast-text') || {}).textContent === w, TOLD(title));
  await u.sl(() => window.__sl.openSettingsTab('security'));
  await p.evaluate(() => document.getElementById('lockNow').click());
  await p.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 15000 });
  return title;
}
const unlockU = async () => {
  await u.page.fill('#ulPass', PASS); await u.page.click('#ulGo');
  await u.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
};
test('a reply that ends while Sleutel is locked is not said in the locked page', async () => {
  u = await open(app);
  const p = u.page;
  await u.sl(() => window.__sl.openSettingsTab('security'));
  await p.click('#lockRow button.btn-primary');
  await p.fill('#ed-p1', PASS); await p.fill('#ed-p2', PASS);
  await p.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await p.click('#edSave');
  await p.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await p.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  try {
    const title = await lockedAfterToast();
    await p.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 60000 });
    await sleep(1500);
    const shown = await p.evaluate(() => { const t = document.getElementById('toast'); return { on: t.classList.contains('is-on'), text: t.textContent }; });
    assert.equal(shown.on, false, 'no toast shows in the locked page');
    assert.equal(shown.text.includes('The reply in'), false, 'the end of the reply is not said: ' + shown.text);
    assert.equal((await p.locator('#unlock').ariaSnapshot()).includes(DONE(title)), false);
  } finally {
    if (await p.evaluate(() => document.getElementById('unlock').open)) await unlockU();
  }
});
// The words of the toast itself stay in the page after Lock now: ui/toast.js takes away its step (Open it) and its look,
// and moves it into the unlock dialog, the one part of the locked page that is not inert, where a screen reader read the
// chat's title (probe P3 elsewhere-privacy of the server-and-privacy lens). The cure is a line of ui/toast.js, which this
// step does not change: it is a line for the merge, and this test is todo until it is in.
test('Lock now takes away the words of the toast that named the chat being written', { todo: 'the line of ui/toast.js for the merge' }, async () => {
  try {
    const title = await lockedAfterToast(), p = u.page;
    await sleep(500);
    const where = await p.evaluate(() => ({ text: document.getElementById('toast').textContent, buttons: document.querySelectorAll('#toast button').length }));
    assert.equal(where.text.includes(title), false, 'no chat title kept in the toast while locked: ' + where.text);
    assert.equal(where.buttons, 0, 'no button of the toast left to reach');
    assert.equal((await p.locator('#unlock').ariaSnapshot()).includes(title.slice(0, 20)), false, 'a screen reader does not find the title in the unlock dialog');
    await p.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 60000 });
  } finally { await u.close(); u = null; }
});
