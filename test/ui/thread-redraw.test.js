'use strict';
// The conversation is drawn again for every change: also when the server sends a copy of the open chat back, the echo
// of what this device sent itself or a newer copy from another device. A question being edited keeps its box then,
// with what was typed in it and the cursor; and the thread is busy only while it shows the chat whose reply is being
// written. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/thread-redraw.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

async function until(what, fn, ms = 20000) {
  for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(120); }
}
// Another device of the same person: what it writes goes up as a device of Release 1 sends it (test/ui/sync-probe.js).
const phone = () => probe.asDevice(app, 'phone');
// The copy of a chat the server keeps, or null, read as such a device reads it.
const onServer = id => probe.chatOnServer(app, id);
// The box in which a question is edited: what it holds, whether it has the focus and where the cursor is, and its place
// among the messages of the thread (-1: there is no box).
const editBox = () => page.evaluate(() => {
  const th = document.getElementById('thread'), box = th.querySelector(':scope > .edit-box'), ta = box && box.querySelector('textarea');
  if (!ta) return null;
  return { text: ta.value, focused: document.activeElement === ta, cursor: [ta.selectionStart, ta.selectionEnd], at: [...th.children].indexOf(box) };
});
// A mark on the first reply on screen; it is gone once the thread was drawn again.
const mark = () => page.evaluate(() => { document.querySelector('#thread .msg-assistant').dataset.mark = 'before'; });
const marked = () => page.evaluate(() => !!document.querySelector('#thread .msg-assistant[data-mark]'));
// A pull, and the wait until the open chat is a new object: the copy from the server took its place.
async function pullNews() {
  await page.evaluate(() => { window.__old = window.__sl.current(); return window.__sl.sync.pull(); });
  await until('the copy from the server', () => page.evaluate(() => window.__sl.current() !== window.__old));
}
const editFirstQuestion = async () => {
  await page.locator('#thread .msg-user').first().getByRole('button', { name: 'Edit message' }).click();
  await page.waitForSelector('#thread > .edit-box textarea');
};

let id;
test('an open edit box keeps what was typed and the cursor when the server sends the chat back', async () => {
  await page.click('#newChat');
  await ui.say('say: Roses are red.'); await ui.reply(/Roses are red/);
  await ui.say('say: Violets are blue.'); await ui.reply(/Violets are blue/);
  id = await ui.sl(() => window.__sl.app.currentId);
  await editFirstQuestion();
  await page.fill('#thread > .edit-box textarea', 'say: Roses are pink.');
  await page.evaluate(() => document.querySelector('#thread > .edit-box textarea').setSelectionRange(11, 14));
  const typed = { text: 'say: Roses are pink.', focused: true, cursor: [11, 14], at: 0 };
  assert.deepEqual(await editBox(), typed);

  // This device's own save: the chat goes up, and the pull after that. Today's server sent it back as a new copy (its
  // echo), which drew the thread again; the server of Release 1 brings no echo of what this tab sent, so the pull stays as
  // a guard that the box is kept, and the next step brings a new copy from another device.
  const sent = await ui.sl(() => { const c = window.__sl.current(); c.updatedAt = Date.now(); window.__sl.saveChats(); return c.updatedAt; });
  await until('the chat on the server', async () => { const c = await onServer(id); return !!c && c.updatedAt === sent; });
  await page.evaluate(() => window.__sl.sync.pull());
  assert.deepEqual(await editBox(), typed, 'the box, what was typed and the cursor are kept');

  // A newer copy from another device, with a new name. While a question of the chat is being edited the chat is busy
  // (SYNC-DESIGN 5.7): the copy waits, so nothing is drawn again and the box stays as it was.
  const theirs = await onServer(id);
  await phone().put({ ...theirs, title: 'Roses and violets', updatedAt: Date.now() + 1000 });
  await mark(); await page.evaluate(() => window.__sl.sync.pull());
  assert.notEqual(await page.textContent('#topTitle'), 'Roses and violets', 'the copy of the other device waits while the box is open');
  assert.equal(await marked(), true, 'nothing was drawn again');
  assert.deepEqual(await editBox(), typed);

  // Send: the edited question goes into the chat as it is now, as its second version, and the box closes. Once its reply
  // is done the chat is free: the copy that waited is merged in, and the title shows the other device's name.
  await page.press('#thread > .edit-box textarea', 'Enter');
  await ui.reply(/Roses are pink/);
  assert.equal(await editBox(), null);
  await until('the name of the other device', async () => { await page.evaluate(() => window.__sl.sync.pull()); return (await page.textContent('#topTitle')) === 'Roses and violets'; });
  const now = await ui.sl(i => {
    const c = window.__sl.app.chats.find(x => x.id === i);
    return { title: c.title, n: c.messages.length, versions: c.messages[0].versions.length, q: JSON.stringify(c.messages[0].content) };
  }, id);
  assert.deepEqual({ ...now, q: /Roses are pink/.test(now.q) }, { title: 'Roses and violets', n: 2, versions: 2, q: true });
  assert.equal(await page.locator('#thread .msg-user').first().locator('.ver span').textContent(), '2/2');
});

test('Esc and Cancel close the box, and another chat does not show it', async () => {
  await editFirstQuestion();
  await page.press('#thread > .edit-box textarea', 'Escape');
  assert.equal(await editBox(), null);
  assert.equal(await page.locator('#thread > .msg-user').count(), 1);
  await editFirstQuestion();
  await page.click('#thread > .edit-box >> text=Cancel');
  assert.equal(await editBox(), null);
  // The box goes with the chat it was opened in: another chat is drawn without it, and so is this one after that.
  await editFirstQuestion();
  await page.click('#newChat');
  await ui.say('say: Tulips are yellow.'); await ui.reply(/Tulips are yellow/);
  assert.equal(await editBox(), null);
  await ui.sl(i => window.__sl.openChat(i), id);
  assert.equal(await editBox(), null);
  assert.equal(await page.locator('#thread > .msg-user').count(), 1);
});

// When the box goes, the keyboard keeps its place: Esc and Cancel give the focus back to Edit message of the question,
// and Send gives it to the message box, where it stays while the reply is written.
test('Esc and Cancel give the focus back to Edit message, and Send to the message box', async () => {
  await page.click('#newChat');
  await ui.say('say: Daisies are white.'); await ui.reply(/Daisies are white/);
  // the chat goes up and a pull follows: today's server sent its echo back; the server of Release 1 brings none, and the
  // push and pull stay as a guard
  await ui.sl(async () => { await window.__sl.sync.push(); await window.__sl.sync.pull(); });
  const focused = () => page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return 'BODY';
    return a.id === 'input' ? '#input' : (a.closest('.msg-user') ? 'question: ' : '') + (a.getAttribute('aria-label') || a.textContent.trim());
  });
  const open = async () => { await page.keyboard.press('Enter'); await page.waitForSelector('#thread > .edit-box textarea'); };
  await page.locator('#thread .msg-user').first().getByRole('button', { name: 'Edit message' }).focus();
  await open(); await page.keyboard.press('Escape');
  assert.equal(await editBox(), null);
  assert.equal(await focused(), 'question: Edit message');
  await open(); await page.keyboard.press('Tab');
  assert.equal(await focused(), 'Cancel');
  await page.keyboard.press('Enter');
  assert.equal(await editBox(), null);
  assert.equal(await focused(), 'question: Edit message');
  await open(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('say: Daisies are yellow.'); await page.keyboard.press('Enter');
  assert.equal(await focused(), '#input');
  await ui.reply(/Daisies are yellow/);
  assert.equal(await focused(), '#input');
});

// Ctrl+Shift+E, Edit your last message, goes to the box of that question when it is open, with what was typed in it:
// from the box itself and from the message box.
test('Ctrl+Shift+E keeps what was typed in the open box of the last question', async () => {
  await page.click('#newChat');
  await ui.say('say: Maples turn red.'); await ui.reply(/Maples turn red/);
  await page.focus('#input'); await page.keyboard.press('Control+Shift+E');
  await page.waitForSelector('#thread > .edit-box textarea');
  await page.fill('#thread > .edit-box textarea', 'say: Maples turn orange.');
  await page.keyboard.press('Control+Shift+E');
  assert.deepEqual(await editBox(), { text: 'say: Maples turn orange.', focused: true, cursor: [24, 24], at: 0 });
  await page.focus('#input'); await page.keyboard.press('Control+Shift+E');
  const box = await editBox();
  assert.deepEqual([box.text, box.focused, box.at], ['say: Maples turn orange.', true, 0]);
  assert.equal(await page.locator('#thread > .edit-box').count(), 1);
  await page.press('#thread > .edit-box textarea', 'Escape');
  assert.equal(await editBox(), null);
});

// The requests to a pretend model, and holding one back until a test lets it go (b: the body of the request).
const MODEL = url => /\/(messages|chat\/completions|responses)$/.test(url.pathname);
async function holdBack(pick, p = page) {
  const waiting = []; let open = false;
  const handler = route => {
    let b = null; try { b = route.request().postDataJSON(); } catch {}
    if (open || !b || !pick(b)) return route.fallback();
    waiting.push(route);
  };
  await p.route(MODEL, handler);
  const end = how => async () => { open = true; for (const r of waiting.splice(0)) await r[how]().catch(() => {}); await p.unroute(MODEL, handler); };
  return { count: () => waiting.length, release: end('fallback'), drop: end('abort') };
}

// The thread is busy only while it shows the chat whose reply is being written: another chat opened meanwhile is not
// busy, and the chat of the reply is again until the reply ends.
test('the thread is busy only while it shows the chat whose reply is being written', async () => {
  await page.click('#newChat');
  await ui.say('say: A finished chat.'); await ui.reply(/A finished chat/);
  const finished = await ui.sl(() => window.__sl.app.currentId);
  const busy = () => page.evaluate(() => document.getElementById('thread').getAttribute('aria-busy'));
  const gate = await holdBack(b => /held back/.test(JSON.stringify(b)));
  try {
    await page.click('#newChat');
    await ui.say('say: This reply is held back.');
    await until('the request of the reply', async () => gate.count() === 1);
    const writing = await ui.sl(() => window.__sl.app.currentId);
    assert.equal(await busy(), 'true');
    await ui.sl(id => window.__sl.openChat(id), finished);
    assert.equal(await busy(), 'false', 'a finished chat opened during the reply is not busy');
    await ui.sl(id => window.__sl.openChat(id), writing);
    assert.equal(await busy(), 'true', 'back in the chat of the reply');
    await gate.release(); await ui.reply(/held back/);
    assert.equal(await busy(), 'false');
  } finally { await gate.drop(); }
});

// The box also stays while a reply in its chat is written (a message sent from the box at the bottom meanwhile). Send
// in the box waits until that reply is finished, as Edit message does, and then sends the edited question.
test('an edited question is sent only once the reply in its chat is finished', async () => {
  await page.click('#newChat');
  await ui.say('say: Lilies are white.'); await ui.reply(/Lilies are white/);
  const lilies = await ui.sl(() => window.__sl.app.currentId);
  const state = () => ui.sl(i => {
    const c = window.__sl.app.chats.find(x => x.id === i); return { n: c.messages.length, versions: (c.messages[0].versions || []).length };
  }, lilies);
  await editFirstQuestion();
  await page.fill('#thread > .edit-box textarea', 'say: Lilies are pink.');
  const gate = await holdBack(b => /still being written/.test(JSON.stringify(b)));
  try {
    await ui.say('say: This reply is still being written.');
    await until('the request of the reply', async () => gate.count() === 1);
    assert.equal((await editBox()).text, 'say: Lilies are pink.', 'the box stays while the reply is written');
    await page.press('#thread > .edit-box textarea', 'Enter');
    await page.waitForFunction(() => {
      const t = document.getElementById('toast'); return t.classList.contains('is-on') && t.textContent === 'Wait until the reply is finished';
    });
    assert.deepEqual(await state(), { n: 4, versions: 0 }, 'nothing is sent yet');
    assert.equal((await editBox()).text, 'say: Lilies are pink.');
    await gate.release(); await ui.reply(/still being written/);
  } finally { await gate.drop(); }
  await page.press('#thread > .edit-box textarea', 'Enter');
  await ui.reply(/Lilies are pink/);
  assert.equal(await editBox(), null);
  assert.deepEqual(await state(), { n: 2, versions: 2 });
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
