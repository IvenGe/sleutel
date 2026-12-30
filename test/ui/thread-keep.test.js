'use strict';
// The conversation keeps what did not change (web/app/ui/thread.js, renderThread({ keep: true }), which renderAll uses):
// a reply that starts or ends, a click in the list, a pill, Undo or a version switch draw only the messages that changed.
// A message that is the same, at the same place, among the same messages, keeps its element, and with it a preview frame
// that runs, a picture that was loaded, an open step and the focus; the reply before the last gets only its notes and its
// row of buttons made anew. A newer copy of the chat from another device, a private chat, a lock and saved settings draw
// everything anew, as before. Elements are marked with data-keep: a mark that is still there is the same element.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/thread-keep.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await ui.use('anthropic', 'claude-haiku-5-5');
  // A toast stays until it is closed, so that the Undo below does not run out while the test looks at the chat.
  await ui.sl(() => { const S = window.__sl.S; S.look = { ...(S.look || {}), popups: 'stay' }; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
beforeEach(async () => {
  await page.evaluate(async () => { (await import('/app/ui/toast.js')).endUndo(); (await import('/app/ui/menu.js')).closeMenu(); });
});

async function until(what, fn, ms = 20000) {
  for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(120); }
}
const FENCE = '```';
const user = text => ({ role: 'user', content: [{ type: 'text', text }] });
const reply = (text, extra = {}) => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5', ...extra });
// A page that changes its own text once its script runs (Run scripts).
const PAGE = `A page.\n\n${FENCE}html page.html\n<div id="out">static</div><script>document.getElementById("out").textContent = "ran"</script>\n${FENCE}`;
// Puts a chat with these messages in the page as if it had been stored, as test/ui/render-cost.test.js does, and opens
// it. Gives its id. The wait lets the round of sync after the save end before a test marks what is drawn.
const put = async (messages, extra = {}) => {
  const id = await ui.sl(([messages, extra]) => {
    const sl = window.__sl, at = Date.now(), id = 'tk' + Math.random().toString(36).slice(2, 8) + at.toString(36);
    sl.chats.push({ id, title: 'Chat ' + id, titled: true, createdAt: at, updatedAt: at, messages, ...extra });
    sl.saveChats(); sl.openChat(id);
    return id;
  }, [messages, extra]);
  await sleep(1200);
  return id;
};
const renderAll = () => ui.sl(() => window.__sl.renderAll());
// Marks every element of the thread with its place, and keeps the open chat object, to see after a draw what stayed.
const mark = () => page.evaluate(() => { [...document.getElementById('thread').children].forEach((n, i) => { n.dataset.keep = String(i); }); window.__shown = window.__sl.current(); });
// The mark of each element of the thread, in order: its place when it was marked, or null for an element drawn since.
const marks = () => page.evaluate(() => [...document.getElementById('thread').children].map(n => (n.dataset.keep === undefined ? null : n.dataset.keep)));
const sameChat = () => page.evaluate(() => window.__sl.current() === window.__shown);
// What each message says: the bubble of a question, the text of a reply.
const texts = () => page.evaluate(() => [...document.querySelectorAll('#thread > .msg')].map(m => (m.querySelector('.bubble') || m.querySelector('.prose') || m).textContent.trim()));
const msg = i => page.locator('#thread > *').nth(i);
// The calls one renderAll makes to the libraries that parse, sanitize and highlight (as test/ui/render-cost.test.js counts).
const redrawCalls = () => ui.sl(() => {
  const c = { parse: 0, sanitize: 0, highlight: 0, highlightAuto: 0 }, undo = [];
  const count = (lib, name) => { const f = lib[name]; lib[name] = function (...a) { c[name]++; return f.apply(this, a); }; undo.push(() => { lib[name] = f; }); };
  count(marked, 'parse'); count(DOMPurify, 'sanitize'); count(hljs, 'highlight'); count(hljs, 'highlightAuto');
  try { window.__sl.renderAll(); } finally { undo.forEach(u => u()); }
  return c;
});
// Run scripts on the preview of message i, and the wait until its script ran.
async function runScripts(i) {
  await msg(i).locator('.vis button', { hasText: /^Run scripts$/ }).click();
  await until('the script of the page', async () => (await frameOf(i).catch(() => null)) && ranIn(await frameOf(i)));
}
const frameOf = async i => (await msg(i).locator('.vis-frame').elementHandle()).contentFrame();
const ranIn = frame => frame.evaluate(() => !!document.getElementById('out') && document.getElementById('out').textContent === 'ran').catch(() => false);
// A mark inside the frame (in the page it runs) and on the frame element itself.
async function markFrame(i) {
  await (await frameOf(i)).evaluate(() => { window.__kept = 1; });
  await msg(i).locator('.vis-frame').evaluate(f => { f.dataset.old = '1'; });
}
const frameKept = async i => ({
  element: await msg(i).locator('.vis-frame').evaluate(f => f.dataset.old === '1'),
  inside: await (await frameOf(i)).evaluate(() => window.__kept === 1).catch(() => false),
  ran: await ranIn(await frameOf(i)),
});

test('renderAll without a change keeps every message and its preview frame', async () => {
  await put([user('Show me'), reply(PAGE), user('Thanks'), reply(`You are welcome, with \`code\`.\n\n${FENCE}js\nconst a = 1;\n${FENCE}`)]);
  await runScripts(1); await markFrame(1); await mark();
  assert.deepEqual(await redrawCalls(), { parse: 0, sanitize: 0, highlight: 0, highlightAuto: 0 });
  assert.equal(await sameChat(), true);
  assert.deepEqual(await marks(), ['0', '1', '2', '3'], 'every message keeps its element');
  assert.deepEqual(await frameKept(1), { element: true, inside: true, ran: true }, 'the frame and the page in it stay');
  await renderAll();
  assert.deepEqual(await marks(), ['0', '1', '2', '3']);
});

test('a reply that ends keeps the messages before it; the reply before it loses Retry and keeps its frame', async () => {
  const id = await put([user('Show me'), reply(PAGE)]);
  await runScripts(1); await markFrame(1); await mark();
  const retries = () => page.evaluate(() => [...document.querySelectorAll('#thread > .msg')].map(m => [...m.querySelectorAll('.msg-actions button')].some(b => b.textContent.trim() === 'Retry')));
  assert.deepEqual(await retries(), [false, true]);
  const spent = () => ui.sl(() => Object.values(window.__sl.S.spend.days || {}).reduce((n, d) => n + Object.values(d).reduce((k, r) => k + (r.n || 0), 0), 0));
  const before = await spent();
  await ui.say('say: Thanks for the page.'); await ui.reply(/Thanks for the page/);
  assert.ok(await spent() > before, 'the reply counted what it used, which saved the settings (features/costs.js addSpend)');
  assert.equal(await ui.sl(() => window.__sl.app.currentId), id);
  assert.deepEqual((await marks()).slice(0, 2), ['0', '1'], 'the question and the reply before the new ones keep their elements');
  const now = await texts();
  assert.deepEqual([now.length, now[0], now[2], now[3]], [4, 'Show me', 'say: Thanks for the page.', 'Thanks for the page.']);
  assert.deepEqual(await retries(), [false, false, false, true], 'Retry is under the last reply only');
  assert.deepEqual(await frameKept(1), { element: true, inside: true, ran: true }, 'the frame of the reply before it stays');
});

test('a private chat is drawn whole on every renderAll', async () => {
  // Put in the page and opened at once: a draw of the page between the two would take a private chat that is not open away.
  await ui.sl(() => {
    const sl = window.__sl, at = Date.now(), id = 'tkp' + at.toString(36);
    sl.chats.push({ id, title: 'Private', private: true, createdAt: at, updatedAt: at, messages: [
      { role: 'user', content: [{ type: 'text', text: 'Hush' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Quiet words.' }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
    sl.openChat(id);
  });
  await mark();
  await renderAll();
  assert.deepEqual(await marks(), [null, null], 'nothing drawn of a private chat is kept');
  assert.deepEqual(await texts(), ['Hush', 'Quiet words.']);
  await ui.sl(() => window.__sl.newChat());
});

test('a message changed in place is drawn anew, and only that one', async () => {
  await put([user('One'), reply('First reply.'), user('Two'), reply('Second reply.')]);
  await mark();
  await ui.sl(() => { const c = window.__sl.current(); c.messages[1].content[0].text = 'First reply, changed.'; window.__sl.renderAll(); });
  assert.deepEqual(await marks(), ['0', null, '2', '3']);
  assert.deepEqual(await texts(), ['One', 'First reply, changed.', 'Two', 'Second reply.']);
});

test('Delete message and Undo give the messages after it their new places', async () => {
  const id = await put([user('Q0'), reply('R1'), user('Q2'), reply('R3'), user('Q4'), reply('R5')]);
  await mark();
  // Each element: its mark, the id of the Delete button in it, and its text.
  const places = () => page.evaluate(() => [...document.getElementById('thread').children].map(n => ({ keep: n.dataset.keep === undefined ? null : n.dataset.keep,
    del: (n.querySelector('.msg-del') || {}).id || null, text: (n.querySelector('.bubble') || n.querySelector('.prose')).textContent.trim() })));
  const want = (list, kept) => list.map((text, i) => ({ keep: i < kept ? String(i) : null, del: `msgdel-${id}-${i}`, text }));
  await page.click(`#msgdel-${id}-2`);
  await page.waitForFunction(() => { const t = document.querySelector('#toast.is-on .toast-text'); return !!t && t.textContent === 'Question and its reply deleted' && !!document.querySelector('#toast .toast-undo'); });
  assert.deepEqual(await places(), want(['Q0', 'R1', 'Q4', 'R5'], 2), 'the messages before keep their elements, those after it are drawn at their new places');
  await page.click('#toast .toast-undo');
  await until('the messages back', async () => (await texts()).length === 6);
  assert.deepEqual(await places(), want(['Q0', 'R1', 'Q2', 'R3', 'Q4', 'R5'], 2));
});

test('a version switch, Continue, another device\'s copy, saved prices, and a lock and unlock draw what changed', async () => {
  // A version switch: the question with versions and what comes after it are drawn anew, what comes before it stays.
  const q2a = user('Q2 first'), r3a = reply('R3 first'), q2b = user('Q2 second'), r3b = reply('R3 second');
  await put([user('Q0'), reply('R1'), { ...q2b, versions: [[q2a, r3a], [q2b, r3b]], vi: 1 }, r3b]);
  await mark();
  await msg(2).getByRole('button', { name: 'Previous version' }).click();
  await until('the first version', async () => (await texts())[2] === 'Q2 first');
  assert.deepEqual(await marks(), ['0', '1', null, null]);
  assert.deepEqual(await texts(), ['Q0', 'R1', 'Q2 first', 'R3 first']);
  assert.equal(await msg(2).locator('.ver span').textContent(), '1/2');

  // Continue under a reply that was cut off; once its question is sent, the button goes and the reply stays.
  const id = await put([user('Write a lot'), reply('A long text that stops', { stopReason: 'max_tokens' })]);
  await mark();
  assert.equal(await page.locator(`#continue-${id}-1`).count(), 1);
  await page.click(`#continue-${id}-1`);
  await until('the question of Continue and its reply', async () => (await texts()).length === 4);
  await ui.reply();
  assert.equal(await page.locator(`#continue-${id}-1`).count(), 0, 'Continue is gone once it was sent');
  assert.deepEqual((await marks()).slice(0, 2), ['0', '1']);

  // A newer copy of the open chat from another device is a new object: everything is drawn anew, with its words.
  await until('the chat on the server', async () => { await ui.sl(() => window.__sl.sync.push()); return !!(await probe.chatOnServer(app, id)); });
  const theirs = await probe.chatOnServer(app, id), words = await texts();
  await probe.asDevice(app, 'phone').put({ ...theirs, title: 'Changed on the phone', updatedAt: Date.now() + 1000 });
  await mark();
  await page.evaluate(() => window.__sl.sync.pull());
  await until('the copy of the phone', async () => !(await sameChat()));
  assert.deepEqual(await marks(), [null, null, null, null]);
  assert.deepEqual(await texts(), words);
  assert.equal(await page.textContent('#topTitle'), 'Changed on the phone');

  // Saved prices: the next renderAll shows what the reply costs at the new prices.
  await put([user('Price?'), reply('Cheap.', { usage: { in: 1e6, out: 1e6 } })]);
  const usage = () => msg(1).locator('.usage').textContent();
  assert.match(await usage(), /\$0\.60/);
  await mark();
  await ui.sl(() => { const sl = window.__sl; sl.S.prices = 'claude-haiku-5-5 = 2 / 10'; sl.saveSettings(); sl.renderAll(); });
  assert.match(await usage(), /\$12\.00/);
  assert.deepEqual(await marks(), [null, null]);
  await ui.sl(() => { window.__sl.S.prices = ''; window.__sl.saveSettings(); });

  // Lock now and unlock, with encryption on as a person turns it on in Settings › Security: every message is drawn anew.
  const pass = 'zq-thread keep passphrase', shown = await texts(), open = await ui.sl(() => window.__sl.app.currentId);
  await mark();
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', pass); await page.fill('#ed-p2', pass);
  await ui.sl(() => { document.getElementById('toast').textContent = ''; });
  await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on');
  if (await page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await page.click('#cfYes');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
  await page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 20000 });
  await page.fill('#ulPass', pass); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
  await ui.sl(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  await ui.sl(id => { if (window.__sl.app.currentId !== id) window.__sl.openChat(id); }, open);
  await until('the chat after the unlock', async () => JSON.stringify(await texts()) === JSON.stringify(shown));
  assert.deepEqual(await marks(), [null, null]);
});

test('Read aloud still turns into Stop reading', async () => {
  await put([user('Read it'), reply('Words to read aloud.')]);
  await ui.sl(() => {
    window.__voices = { speak: speechSynthesis.speak, cancel: speechSynthesis.cancel };
    speechSynthesis.speak = () => {}; speechSynthesis.cancel = () => {};          // it reads until it is stopped
  });
  try {
    await msg(1).getByRole('button', { name: 'Read aloud' }).click();
    assert.equal(await msg(1).getByRole('button', { name: 'Stop reading' }).count(), 1);
    await renderAll();
    assert.equal(await msg(1).getByRole('button', { name: 'Stop reading' }).count(), 1, 'still reading after a redraw');
    await msg(1).getByRole('button', { name: 'Stop reading' }).click();
    assert.equal(await msg(1).getByRole('button', { name: 'Read aloud' }).count(), 1);
  } finally {
    await ui.sl(() => { speechSynthesis.speak = window.__voices.speak; speechSynthesis.cancel = window.__voices.cancel; });
  }
});

test('an open edit box keeps what was typed, the cursor and the focus through a kept redraw', async () => {
  await put([user('Edit me'), reply('A reply.')]);
  const editBox = () => page.evaluate(() => {
    const th = document.getElementById('thread'), box = th.querySelector(':scope > .edit-box'), ta = box && box.querySelector('textarea');
    return ta ? { text: ta.value, focused: document.activeElement === ta, cursor: [ta.selectionStart, ta.selectionEnd], at: [...th.children].indexOf(box) } : null;
  });
  await msg(0).getByRole('button', { name: 'Edit message' }).click();
  await page.waitForSelector('#thread > .edit-box textarea');
  await page.fill('#thread > .edit-box textarea', 'Edit me, please');
  await page.evaluate(() => document.querySelector('#thread > .edit-box textarea').setSelectionRange(5, 7));
  const typed = { text: 'Edit me, please', focused: true, cursor: [5, 7], at: 0 };
  assert.deepEqual(await editBox(), typed);
  await renderAll();
  assert.deepEqual(await editBox(), typed);
  assert.deepEqual(await texts(), ['A reply.']);
  await page.press('#thread > .edit-box textarea', 'Escape');
  assert.equal(await editBox(), null);
});

test('the page logged no errors', () => {
  // The still page of the tests above has a script: the browser says it did not run it, before Run scripts.
  const said = /^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.$/;
  assert.deepEqual(ui.errors.filter(e => !said.test(e)), []);
});
