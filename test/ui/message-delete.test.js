'use strict';
// Delete one message of a chat (ui/message-delete.js): Delete message under a question takes it and its reply, Delete
// reply under a reply takes that reply. It goes at once, and the toast offers Undo (ui/toast.js undoable). Nothing of it
// reaches the server before its Undo is over (the chat is held: core/app.js holdChat 'undo'), and once it is made a mark
// in chat.cut (core/cut.js) keeps a copy of another device that still holds the message from bringing it back
// (core/sync-rules.js mergeChat). Its files on the server go with it. With a Sleutel of its own (see lib.js), on the
// shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test test/ui/message-delete.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
// The body of every POST /api/batch this page sends (encryption stays off).
const batches = [];
before(async () => {
  // Files move to the Sleutel server at once (FILES_MIN_FREE_MB 0), and the server keeps those of a deleted chat a week:
  // a file that goes at once went because the page removed it.
  app = await stack({ env: { FILES_MIN_FREE_MB: '0', FILES_GRACE_DAYS: '7' } });
  ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  ui.ctx.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/batch') { try { batches.push(r.postDataJSON() || {}); } catch { batches.push({}); } } });
  await ui.use('anthropic', 'claude-haiku-5-5');
  // No title is made after a first reply (the chat is busy while it is), and a toast stays until it is closed, so that
  // the Undo of these tests does not run out while they look at the chat.
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; S.look = { ...(S.look || {}), popups: 'stay' }; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
beforeEach(async () => {
  await page.evaluate(async () => { const t = await import('/app/ui/toast.js'); t.endUndo(); (await import('/app/ui/menu.js')).closeMenu(); });
});

/* ================= what the tests share ================= */

const S = (fn, arg, p = page) => p.evaluate(fn, arg);
async function until(see, what, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
const push = (p = page) => S(() => window.__sl.sync.push(), undefined, p);
const pull = (p = page) => S(() => window.__sl.sync.pull(), undefined, p);
const q = text => ({ role: 'user', content: [{ type: 'text', text }] });
const r = text => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' });
// A chat made in the page from its texts (question, reply, question, ...; a message as it is), open, and on the server.
async function chatOf(id, texts, p = page) {
  const messages = texts.map((t, i) => (typeof t === 'object' ? t : i % 2 ? r(t) : q(t)));
  await S(([id, messages]) => { const sl = window.__sl, now = Date.now(); sl.app.chats.unshift({ id, title: 'About ' + id, titled: true, pinned: false, createdAt: now, updatedAt: now, messages }); sl.saveChats(); sl.openChat(id); }, [id, messages], p);
  await until(async () => { await push(p); return !!(await probe.chatOnServer(app, id)); }, 'the chat on the server');
}
const textsHere = (id, p = page) => S(i => { const c = window.__sl.app.chats.find(x => x.id === i); return c ? c.messages.map(m => m.content.filter(b => b.type === 'text').map(b => b.text).join('+')) : null; }, id, p);
const textsOnServer = async id => { const c = await probe.chatOnServer(app, id); return c ? c.messages.map(m => m.content.filter(b => b.type === 'text').map(b => b.text).join('+')) : null; };
const carried = id => batches.filter(b => (b.put || []).some(c => c && c.id === id)).length;
// A round, and a second one a moment later: no batch carried the chat.
async function nothingGoes(id, why) {
  const n = carried(id);
  await push(); await sleep(300); await push();
  assert.equal(carried(id), n, why);
}
const toastNow = (p = page) => p.evaluate(() => {
  const t = document.getElementById('toast');
  return { on: t.classList.contains('is-on'), text: (t.querySelector('.toast-text') || t).textContent, undo: !!t.querySelector('.toast-undo') };
});
const asked = () => page.evaluate(() => document.getElementById('confirm').open);
const undo = (p = page) => p.click('#toast .toast-undo');
const closeIt = (p = page) => p.click('#toast .toast-x');
// The Delete button under message i of the chat, as the thread shows it: its name, title and the text of its message.
const delOf = (id, i, p = page) => p.evaluate(([id, i]) => {
  const b = document.getElementById(`msgdel-${id}-${i}`); if (!b) return null;
  const box = b.closest('.msg'), text = box && (box.querySelector('.bubble') || box.querySelector('.prose'));
  return { label: b.getAttribute('aria-label'), title: b.title, of: text ? text.textContent.trim() : null, inRow: !!b.closest('.msg-actions') };
}, [id, i]);
async function deleted(id, i, label, p = page) {
  await p.click(`#msgdel-${id}-${i}`);
  await p.waitForFunction(l => { const t = document.querySelector('#toast.is-on .toast-text'); return !!t && t.textContent === l && !!document.querySelector('#toast .toast-undo'); }, label, { timeout: 5000 });
}
// What has the focus: the id of a button with the text of its message, or another element's id.
const focused = () => page.evaluate(() => {
  const a = document.activeElement; if (!a || a === document.body) return null;
  const box = a.id.startsWith('msgdel-') && a.closest('.msg'), text = box && (box.querySelector('.bubble') || box.querySelector('.prose'));
  return box ? `${a.id} (${text.textContent.trim()})` : a.id || a.tagName;
});
async function focusIs(want, why) {
  await until(async () => (await focused()) === want, why, 5000).catch(() => {});
  assert.equal(await focused(), want, why);
}

/* ================= Delete message, Delete reply ================= */

test('Delete message under a question takes it and its reply at once; Undo puts both back; nothing reaches the server before Close', async () => {
  const id = 'md-plums';
  await chatOf(id, ['About plums', 'Plums are sweet.', 'And pears?', 'Pears are softer.']);
  const was = await S(i => JSON.stringify(window.__sl.app.chats.find(c => c.id === i).messages), id);
  assert.deepEqual(await delOf(id, 2), { label: 'Delete message', title: 'Delete this message and its reply', of: 'And pears?', inRow: true });
  assert.deepEqual(await delOf(id, 3), { label: 'Delete reply', title: 'Delete this reply', of: 'Pears are softer.', inRow: true });
  await deleted(id, 2, 'Question and its reply deleted');
  assert.equal(await asked(), false, 'no question opens');
  assert.deepEqual(await textsHere(id), ['About plums', 'Plums are sweet.']);
  assert.equal(await page.locator('#thread .msg').count(), 2, 'the thread shows the two that are left');
  await nothingGoes(id, 'no batch carries the chat while the delete can be undone');
  assert.deepEqual(await textsOnServer(id), ['About plums', 'Plums are sweet.', 'And pears?', 'Pears are softer.']);
  await undo();
  assert.equal(await S(i => JSON.stringify(window.__sl.app.chats.find(c => c.id === i).messages), id), was, 'the messages exactly as they were');
  assert.equal(await S(i => 'cut' in window.__sl.app.chats.find(c => c.id === i), id), false, 'and no mark of a delete');
  assert.equal(await page.locator('#thread .msg').count(), 4);
  await nothingGoes(id, 'nothing goes after Undo either: the chat is as the server has it');
  // Close makes the delete: the server's copy lacks both.
  await deleted(id, 2, 'Question and its reply deleted');
  await closeIt();
  await until(async () => { await push(); return JSON.stringify(await textsOnServer(id)) === JSON.stringify(['About plums', 'Plums are sweet.']); }, 'the delete on the server');
  assert.equal((await probe.chatOnServer(app, id)).cut.length, 2, 'with the marks of the two that went');
});

test('Delete reply under a reply takes that reply alone', async () => {
  const id = 'md-figs';
  await chatOf(id, ['About figs', 'Figs grow on trees.', 'And dates?', 'Dates grow on palms.']);
  await deleted(id, 1, 'Reply deleted');
  assert.deepEqual(await textsHere(id), ['About figs', 'And dates?', 'Dates grow on palms.']);
  // The question that has no reply now is deleted alone.
  assert.deepEqual(await delOf(id, 0), { label: 'Delete message', title: 'Delete this message', of: 'About figs', inRow: true });
  await deleted(id, 0, 'Message deleted');
  assert.deepEqual(await textsHere(id), ['And dates?', 'Dates grow on palms.']);
  await closeIt();
  await until(async () => { await push(); return JSON.stringify(await textsOnServer(id)) === JSON.stringify(['And dates?', 'Dates grow on palms.']); }, 'both deletes on the server');
});

test('another device that still holds the chat and asks a new question in it before it takes this copy does not bring the deleted pair back', async () => {
  const id = 'md-cherries';
  await chatOf(id, ['About cherries', 'Cherries are red.', 'And grapes?', 'Grapes grow in bunches.']);
  const B = await open(app);
  try {
    await B.use('anthropic', 'claude-haiku-5-5');
    await B.sl(() => { window.__sl.S.autoTitle = false; window.__sl.saveSettings(); });
    await until(async () => { await pull(B.page); return JSON.stringify(await textsHere(id, B.page)) === JSON.stringify(['About cherries', 'Cherries are red.', 'And grapes?', 'Grapes grow in bunches.']); }, 'the chat on the second device');
    await S(i => window.__sl.openChat(i), id, B.page);
    // Here the pair goes, and the server has the delete.
    await deleted(id, 2, 'Question and its reply deleted');
    await closeIt();
    await until(async () => { await push(); return (await textsOnServer(id)).length === 2; }, 'the delete on the server');
    // The second device has not seen it: it asks a new question in its copy, and syncs.
    await B.say('say: Quinces are yellow.');
    await B.reply(/Quinces are yellow/);
    for (let k = 0; k < 3; k++) { await push(B.page); await pull(B.page); await pull(); await push(); await sleep(300); }
    const want = ['About cherries', 'Cherries are red.', 'say: Quinces are yellow.', 'Quinces are yellow.'];
    await until(async () => { await pull(); return JSON.stringify(await textsHere(id)) === JSON.stringify(want); }, 'the question of the second device here');
    assert.deepEqual({ here: await textsHere(id), there: await textsHere(id, B.page), server: await textsOnServer(id) }, { here: want, there: want, server: want });
    const versions = c => c.messages.filter(m => m.versions).length;
    assert.deepEqual([await S(i => window.__sl.app.chats.find(c => c.id === i).messages.filter(m => m.versions).length, id),
      await S(i => window.__sl.app.chats.find(c => c.id === i).messages.filter(m => m.versions).length, id, B.page), versions(await probe.chatOnServer(app, id))], [0, 0, 0], 'no message has versions');
  } finally { await B.close(); }
});

test('the focus goes to the Delete of the message that took its place, and back after Undo; with none left there, to the message box', async () => {
  const id = 'md-lemons';
  await chatOf(id, ['About lemons', 'Lemons are sour.', 'And limes?', 'Limes are green.', 'And oranges?', 'Oranges are round.']);
  await page.focus(`#msgdel-${id}-2`);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#toast.is-on .toast-undo');
  await focusIs(`msgdel-${id}-2 (And oranges?)`, 'on the Delete of the question that took its place');
  await page.keyboard.press('Control+z');
  await focusIs(`msgdel-${id}-2 (And limes?)`, 'back on the Delete of the question that came back');
  assert.deepEqual(await textsHere(id), ['About lemons', 'Lemons are sour.', 'And limes?', 'Limes are green.', 'And oranges?', 'Oranges are round.']);
  // The last reply: nothing takes its place, so the focus goes to the message box.
  await page.focus(`#msgdel-${id}-5`);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#toast.is-on .toast-undo');
  await focusIs('input', 'in the message box');
  await page.click('#toast .toast-undo');
  await focusIs(`msgdel-${id}-5 (Oranges are round.)`, 'back on the Delete of the reply');
});

test('a second Delete in the same chat while the first can be undone deletes too, and makes the first', async () => {
  const id = 'md-apples';
  await chatOf(id, ['About apples', 'Apples are crisp.', 'And kiwis?', 'Kiwis are hairy.', 'And mangoes?', 'Mangoes are juicy.']);
  await deleted(id, 4, 'Question and its reply deleted');
  await deleted(id, 0, 'Question and its reply deleted');
  assert.deepEqual(await textsHere(id), ['And kiwis?', 'Kiwis are hairy.']);
  // Ctrl+Z undoes only the second one: the first was made when the second came.
  await page.keyboard.press('Control+z');
  assert.deepEqual(await textsHere(id), ['About apples', 'Apples are crisp.', 'And kiwis?', 'Kiwis are hairy.']);
  await until(async () => { await push(); return JSON.stringify(await textsOnServer(id)) === JSON.stringify(['About apples', 'Apples are crisp.', 'And kiwis?', 'Kiwis are hairy.']); }, 'the first delete on the server');
});

test('while a reply is being written in the chat, or the chat is still to be fetched, Delete says so and deletes nothing', async () => {
  const id = 'md-melons';
  await chatOf(id, ['About melons', 'Melons are big.']);
  await ui.say('slow: ' + Array.from({ length: 40 }, (_, k) => 'word' + k).join(' '));
  await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Stop reply');
  assert.equal(await delOf(id, 3), null, 'none under the reply being written');
  assert.equal(await delOf(id, 2), null, 'nor under its question');
  await page.click(`#msgdel-${id}-0`);
  await page.waitForFunction(() => (document.querySelector('#toast.is-on .toast-text') || {}).textContent === 'Wait until the reply is done, or stop it, then delete the message.');
  assert.equal((await toastNow()).undo, false);
  assert.equal((await textsHere(id)).length, 4, 'nothing was deleted');
  await ui.reply(/word39/);
  await closeIt();
  // A chat this browser holds shortened (its storage was full, and the copy here lacks what the server has): it is to be
  // fetched first. (Marked and unmarked within one step of the page, so that the sync does not fetch it meanwhile.)
  assert.deepEqual(await S(i => {
    const c = window.__sl.app.chats.find(x => x.id === i); c._slim = true;
    document.getElementById(`msgdel-${i}-0`).click();
    delete c._slim;
    return [(document.querySelector('#toast.is-on .toast-text') || {}).textContent, c.messages.length];
  }, id), ['This chat is still being fetched from the Sleutel server. Try again in a moment.', 4]);
  await closeIt();
  await deleted(id, 0, 'Question and its reply deleted');
  assert.equal((await textsHere(id)).length, 2);
  await closeIt();
});

test('a question sent while the delete can be undone: Undo says the chat changed, and the delete and the question both stay', async () => {
  const id = 'md-peaches';
  await chatOf(id, ['About peaches', 'Peaches are fuzzy.', 'And nectarines?', 'Nectarines are smooth.']);
  await deleted(id, 2, 'Question and its reply deleted');
  await ui.say('say: Apricots are small.');
  await ui.reply(/Apricots are small/);
  assert.equal((await toastNow()).undo, true, 'Undo still shows');
  await undo();
  await page.waitForFunction(() => (document.querySelector('#toast.is-on .toast-text') || {}).textContent === 'The chat changed meanwhile, so the message could not be put back.');
  const want = ['About peaches', 'Peaches are fuzzy.', 'say: Apricots are small.', 'Apricots are small.'];
  assert.deepEqual(await textsHere(id), want);
  await closeIt();
  await until(async () => { await push(); return JSON.stringify(await textsOnServer(id)) === JSON.stringify(want); }, 'the chat on the server as it is here');
});

test('no Delete under a question that was edited; its reply, which has no versions of its own, and the messages before it can go', async () => {
  const id = 'md-berries';
  await chatOf(id, ['About berries', 'Berries are small.']);
  await S(i => {
    const sl = window.__sl, c = sl.app.chats.find(x => x.id === i);
    const tail = [{ role: 'user', content: [{ type: 'text', text: 'And blueberries?' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Blue.' }] }];
    const other = [{ role: 'user', content: [{ type: 'text', text: 'And raspberries?' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Red.' }] }];
    c.messages.push({ ...other[0], versions: [tail, other], vi: 1 }, other[1]);
    sl.saveChats(); sl.renderAll();
  }, id);
  await page.waitForSelector('#thread .msg:nth-child(3)');
  assert.equal(await delOf(id, 2), null, 'none under the edited question');
  assert.equal((await delOf(id, 3)).label, 'Delete reply');
  assert.equal((await delOf(id, 0)).label, 'Delete message');
  assert.equal((await delOf(id, 1)).label, 'Delete reply');
  // A reply that was retried has the switch under it: no Delete there, nor under its question.
  await S(i => {
    const sl = window.__sl, c = sl.app.chats.find(x => x.id === i);
    c.messages = [c.messages[0], { ...c.messages[1], versions: [[{ role: 'assistant', content: [{ type: 'text', text: 'Small.' }] }], [c.messages[1]]], vi: 1 }];
    sl.saveChats(); sl.renderAll();
  }, id);
  await page.waitForFunction(i => document.querySelectorAll('#thread .msg').length === 2 && !document.getElementById(`msgdel-${i}-1`), id);
  assert.equal(await delOf(id, 0), null, 'none under the question of a retried reply');
});

/* ================= the files of a deleted message ================= */

// A picture of about 1 MB that the browser can draw (random pixels, stored without compression).
function png(w, h) {
  const raw = crypto.randomBytes((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, crc]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}
const fileStatus = s => page.evaluate(async path => (await fetch(path)).status, `/api/files/${s.chat}/${s.fid}`);
const refIn = (id, i) => until(() => S(([id, i]) => { const c = window.__sl.app.chats.find(x => x.id === id); const b = c && c.messages[i] && c.messages[i].content.find(x => x.stored); return b ? b.stored : null; }, [id, i]), 'the reference to the file on the server', 60000);

test('a picture attached to the deleted question leaves the server once the delete is made; a branch made before keeps its own copy', async () => {
  await page.waitForSelector('#send[aria-label="Send message"]');
  await page.click('#newChat');
  await ui.say('say: First, no picture.');
  await ui.reply(/First, no picture/);
  await page.setInputFiles('#file', { name: 'photo.png', mimeType: 'image/png', buffer: png(600, 580) });
  await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 1, null, { timeout: 60000 });
  await ui.say('say: A photo of the garden.');
  await ui.reply(/A photo of the garden/);
  const id = await S(() => window.__sl.current().id), s = await refIn(id, 2);
  await until(async () => { await push(); return JSON.stringify((await probe.chatOnServer(app, id)) || '').includes(s.fid); }, 'the reference on the server', 30000);
  assert.equal(await fileStatus(s), 200);
  // A branch with everything up to the reply to the picture, which gets a copy of its own on the server.
  await S(async i => { const { branchChat } = await import('/app/ui/thread.js'); await branchChat(window.__sl.app.chats.find(c => c.id === i), 3); }, id);
  const branch = await until(() => S(i => { const c = window.__sl.current(); return c && c.id !== i ? c.id : null; }, id), 'the branch');
  const own = await refIn(branch, 2);
  assert.equal(own.chat, branch, 'the branch refers to a copy of its own');
  await until(async () => { await push(); return JSON.stringify((await probe.chatOnServer(app, branch)) || '').includes(own.fid); }, 'the branch on the server');
  // Back in the first chat: the question with the picture goes, with its reply.
  await S(i => window.__sl.openChat(i), id);
  await deleted(id, 2, 'Question and its reply deleted');
  await push(); await sleep(300);
  assert.equal(await fileStatus(s), 200, 'the picture stays while the delete can be undone');
  await closeIt();
  await until(async () => (await fileStatus(s)) === 404, 'the picture gone from the server', 30000);
  assert.equal(await fileStatus(own), 200, 'the copy of the branch stays');
  assert.equal(await S(i => window.__sl.app.chats.find(c => c.id === i).messages.length, branch), 4, 'and the branch keeps the message');
});

/* ================= on a phone ================= */

test('on a phone the Delete buttons are in the row under the message, at least 40 px', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } });
  try {
    const id = 'md-phone';
    await chatOf(id, ['About plums on a phone', 'Plums are purple.'], phone.page);
    await phone.page.waitForSelector(`#msgdel-${id}-0`);
    for (const i of [0, 1]) {
      const box = await phone.page.evaluate(sel => { const b = document.querySelector(sel); const r = b.getBoundingClientRect(); return { row: !!b.closest('.msg-actions'), w: Math.round(r.width), h: Math.round(r.height) }; }, `#msgdel-${id}-${i}`);
      assert.equal(box.row, true);
      assert.ok(box.w >= 40 && box.h >= 40, `the Delete under message ${i} is ${box.w}x${box.h}`);
    }
    await phone.page.tap(`#msgdel-${id}-1`);
    await phone.page.waitForSelector('#toast.is-on .toast-undo');
    assert.deepEqual(await textsHere(id, phone.page), ['About plums on a phone']);
    await phone.page.tap('#toast .toast-undo');
    assert.deepEqual(await textsHere(id, phone.page), ['About plums on a phone', 'Plums are purple.']);
  } finally { await phone.close(); }
});

/* ================= deletes one after the other, versions of another device ================= */

// A second device that has not pulled yet, with its own copy of the chat open there.
async function second(id, n) {
  const B = await open(app);
  await B.use('anthropic', 'claude-haiku-5-5');
  await B.sl(() => { window.__sl.S.autoTitle = false; window.__sl.saveSettings(); });
  await until(async () => { await pull(B.page); return ((await textsHere(id, B.page)) || []).length === n; }, 'the chat on the second device');
  return B;
}
const rounds = async (pages, n = 3) => { for (let k = 0; k < n; k++) { for (const p of pages) { await push(p); await pull(p); } await sleep(300); } };

test('two pairs deleted one after the other at one place: another device that asks in its old copy brings neither back', async () => {
  const id = 'md-pears';
  await chatOf(id, ['About pears', 'Pears are soft.', 'And plums?', 'Plums are sweet.', 'And figs?', 'Figs are sticky.']);
  const B = await second(id, 6);
  try {
    await S(i => window.__sl.openChat(i), id, B.page);
    await deleted(id, 2, 'Question and its reply deleted');     // And plums? and its reply
    await deleted(id, 2, 'Question and its reply deleted');     // And figs? and its reply, which took their place
    await closeIt();
    await until(async () => { await push(); return (await textsOnServer(id)).length === 2; }, 'both deletes on the server');
    await B.say('say: Quinces are yellow.');
    await B.reply(/Quinces are yellow/);
    await rounds([B.page, page]);
    const want = ['About pears', 'Pears are soft.', 'say: Quinces are yellow.', 'Quinces are yellow.'];
    assert.deepEqual({ here: await textsHere(id), there: await textsHere(id, B.page), server: await textsOnServer(id) }, { here: want, there: want, server: want });
  } finally { await B.close(); }
});

test('a pair deleted after an edited question does not come back through the version another device switched to', async () => {
  const id = 'md-elms';
  const v0 = [q('Tell me about oaks'), r('Oaks are tall.')];
  const v1 = [q('Tell me about elms'), r('Elms are elegant.'), q('And their leaves?'), r('Serrated leaves.')];
  await chatOf(id, [{ ...v1[0], versions: [v0, v1], vi: 1 }, ...v1.slice(1)]);
  const B = await second(id, 4);
  try {
    // The second device shows the first version again: the switch keeps the tail it showed, the pair with it.
    await B.sl(async i => { const V = await import('/app/chat/versions.js'); const sl = window.__sl, c = sl.app.chats.find(x => x.id === i); V.stepVersion(c, 0, -1); c.updatedAt = Date.now(); sl.saveChats([i]); sl.renderAll(); }, id);
    await deleted(id, 2, 'Question and its reply deleted');
    await closeIt();
    await rounds([page, B.page]);
    const whole = async p => S(i => JSON.stringify(window.__sl.app.chats.find(x => x.id === i) || null), id, p);
    const has = { here: (await whole(page)).includes('Serrated leaves.'), there: (await whole(B.page)).includes('Serrated leaves.'),
      server: JSON.stringify(await probe.chatOnServer(app, id)).includes('Serrated leaves.') };
    assert.deepEqual(has, { here: false, there: false, server: false }, 'the deleted reply is in no copy and no version');
    for (const t of ['Oaks are tall.', 'Elms are elegant.']) assert.ok((await whole(page)).includes(t) && (await whole(B.page)).includes(t), `${t} stays`);
  } finally { await B.close(); }
});

// A stated limit, as any change made here that the server did not have yet (core/sync-rules.js p1Tombstone, row keep):
// another device deletes the whole chat while a message delete in it can still be undone here. Close makes the delete
// of the message, a change the other device never saw, so the chat stays, without the message, and the page says why;
// Undo leaves the chat as the server last had it, and the other device's delete stands.
test('the whole chat deleted on another device while a message delete in it can be undone: Close keeps the chat and says so, Undo lets it go', async () => {
  const phone = probe.asDevice(app, 'phone');
  const kept = 'md-almonds', gone = 'md-peanuts';
  await chatOf(kept, ['About almonds', 'Almonds are long.', 'And cashews?', 'Cashews are curved.']);
  await chatOf(gone, ['About peanuts', 'Peanuts are legumes.', 'And pistachios?', 'Pistachios are green.']);
  await S(i => window.__sl.openChat(i), kept);
  await deleted(kept, 2, 'Question and its reply deleted');
  await phone.del(kept);
  await pull(); await sleep(300);
  await closeIt();
  await until(async () => { await push(); await pull(); return /was deleted on another device, but it had changes that were not on the server yet, so it was kept/.test((await toastNow()).text); }, 'the note that the chat was kept');
  await rounds([page]);
  assert.deepEqual({ here: await textsHere(kept), server: await textsOnServer(kept) }, { here: ['About almonds', 'Almonds are long.'], server: ['About almonds', 'Almonds are long.'] });
  await S(i => window.__sl.openChat(i), gone);
  await deleted(gone, 2, 'Question and its reply deleted');
  await phone.del(gone);
  await pull(); await sleep(300);
  await undo();
  await rounds([page]);
  assert.deepEqual({ here: await textsHere(gone), server: await textsOnServer(gone) }, { here: null, server: null });
});
