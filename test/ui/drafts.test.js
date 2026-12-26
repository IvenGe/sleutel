'use strict';
// Drafts of the message box (ui/drafts.js): what is typed and attached in a chat and not sent stays with that chat, and
// with the chat not started yet, through a switch, New chat, a reload and a lock. A send takes it along; a private chat's
// box is never kept anywhere; a chat deleted for good takes its draft, and the open chat deleted keeps its words in the
// box (Undo brings them back with it, and the new chat's own draft back to the new chat); an archived chat keeps its own.
// Sealed while encryption is on, readable again once it is off, and never left readable when there is no room for them
// sealed. Two tabs of a browser keep their own drafts, what is typed in one box is never changed from the other, a
// message sent from one tab is not left in the other's box (also when it was begun in the other tab), and a tab that
// empties or sends its own words leaves the other's. A full storage keeps the chats first, and the drafts held meanwhile
// are kept. Sign out says that what was not sent goes too. With a Sleutel of its own (see lib.js), on the shared runner
// as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/drafts.test.js
// Seen failing at the base (f107c48), before ui/drafts.js: the box kept its words through every switch and lost its
// files, nothing of it was stored, so a reload, a lock and a file all lost what was written (see the report of the step).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

const PASS = 'correct horse battery staple';
let app, ui, page;
// Every toast's words, in order, also across a reload (an init script of the context).
const watchToasts = () => {
  const start = () => {
    const t = document.getElementById('toast'); if (!t || window.__toasts) return;
    window.__toasts = [];
    new MutationObserver(() => { const w = (t.querySelector('.toast-text') || t).textContent; if (w && w !== window.__toasts[window.__toasts.length - 1]) window.__toasts.push(w); })
      .observe(t, { childList: true, characterData: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
};
before(async () => {
  app = await stack();
  ui = await open(app); page = ui.page;
  await ui.ctx.addInitScript(watchToasts); await page.evaluate(watchToasts);
  await ui.use('anthropic', 'claude-haiku-5-5');
  // No title is made after a first reply (its name stays the first message), and a toast stays until it is closed, so
  // that an Undo does not run out while the test looks.
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; S.look = { ...(S.look || {}), popups: 'stay' }; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, see, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(150); }
}
const box = (p = page) => p.inputValue('#input');
const type = (text, p = page) => p.fill('#input', text);
const focus = (p = page) => p.evaluate(() => document.activeElement && document.activeElement.id);
const currentId = (p = page) => p.evaluate(() => window.__sl.app.currentId);
const chips = (p = page) => p.locator('#chips .chip').allInnerTexts();
// The stored drafts as they are kept (null when there are none), and the keys of the storage whose value holds text.
const stored = (p = page) => p.evaluate(() => { const k = Object.keys(localStorage).find(n => /\.drafts\.v1$/.test(n)); return k ? JSON.parse(localStorage.getItem(k)) : null; });
const valuesWith = (text, p = page) => p.evaluate(t => Object.keys(localStorage).filter(k => (localStorage.getItem(k) || '').includes(t)), text);
const idOf = (title, p = page) => p.evaluate(t => (window.__sl.chats.find(c => c.title === t) || {}).id, title);
const row = (name, p = page) => p.locator('#chatList .chat-item').filter({ has: p.locator(`.chat-more[aria-label="Options for ${name}"]`) });
const openRow = (name, p = page) => row(name, p).locator('.chat-link').click();
async function rowMenu(name, entry, p = page) {
  const r = row(name, p);
  await r.hover(); await r.locator('.chat-more').click(); await p.waitForSelector('.menu');
  await p.locator('.menu button', { hasText: new RegExp(`^${entry}$`) }).click();
}
const toasts = (p = page) => p.evaluate(() => window.__toasts || []);
// A chat with one question and its reply, made as a person makes one: New chat, a message, Send. Its name is the message.
async function chatWith(word) {
  await page.click('#newChat'); await type('');
  await ui.say('say: ' + word); await ui.reply(new RegExp(word));
  return idOf('say: ' + word);
}
// The box of the chat not started yet, emptied (and so its draft), with the start screen open.
async function freshNew() { await page.click('#newChat'); await type(''); await sleep(500); }
async function settled(p = page) { await sleep(600); return stored(p); }
const security = () => ui.sl(() => window.__sl.openSettingsTab('security'));
const closeSettings = () => page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
const press = button => page.locator('#lockRow button', { hasText: button }).click();
// Encryption turned on as a person does it (Yes to the question of readable deleted chats on the server, when asked).
async function encrypt() {
  await security();
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await page.click('#edSave');
  await until('encryption on', async () => {
    if (await page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await page.click('#cfYes');
    return page.evaluate(() => document.getElementById('toast').textContent === 'Encryption is on');
  }, 30000);
  await closeSettings();
}
async function turnOff() {
  await security(); await press('Turn encryption off');
  await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
  await until('encryption off', () => page.evaluate(() => !window.__sl.S.lock && document.getElementById('toast').textContent === 'Encryption is off'), 30000);
  await closeSettings();
}
async function unlock() {
  await page.waitForFunction(() => !!document.getElementById('unlock') && document.getElementById('unlock').open, null, { timeout: 20000 });
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
}
async function signOutText() {
  await ui.sl(() => window.__sl.openSettingsTab('account'));
  await page.click('#signOut');
  await page.waitForSelector('#confirm[open]');
  const text = await page.textContent('#cfText');
  await page.click('#cfNo');
  await page.waitForFunction(() => !document.getElementById('confirm').open);
  await closeSettings();
  return text;
}

/* ================= the tests ================= */

test('Sign out says that what was not sent goes too', async () => {
  assert.doesNotMatch(await signOutText(), /What you wrote and did not send goes too\./, 'without drafts it says nothing of them');
  await page.click('#newChat'); await type('unsent words');
  assert.match(await signOutText(), /This browser forgets its copy and your API keys, and you sign in again with your e-mail next time\. What you wrote and did not send goes too\.$/);
  assert.equal(await box(), 'unsent words', 'Cancel leaves the box as it was');
  await freshNew();
  assert.doesNotMatch(await signOutText(), /What you wrote and did not send goes too\./);
});

test('what is typed stays with its chat', async () => {
  await chatWith('alpha'); await chatWith('bravo');
  await openRow('say: alpha'); await type('half a thought');
  await openRow('say: bravo');
  assert.equal(await box(), '', 'another chat opens with an empty box');
  assert.equal(await focus(), 'input');
  await type('for B');
  await page.click('#newChat');
  assert.equal(await box(), ''); assert.equal(await focus(), 'input');
  await type('for new');
  await openRow('say: alpha');
  assert.equal(await box(), 'half a thought'); assert.equal(await focus(), 'input');
  await openRow('say: bravo');
  assert.equal(await box(), 'for B'); assert.equal(await focus(), 'input');
  await page.click('#newChat');
  assert.equal(await box(), 'for new'); assert.equal(await focus(), 'input');
});

test('a draft is still there after a reload, with a small file', async () => {
  const C = await chatWith('charlie');
  await type('see the notes');
  await page.setInputFiles('#file', { name: 'small.txt', mimeType: 'text/plain', buffer: Buffer.from('n'.repeat(2048)) });
  await page.locator('#chips .chip', { hasText: 'small.txt' }).waitFor();
  await settled();
  await ui.reload();
  await openRow('say: charlie');
  assert.equal(await box(), 'see the notes');
  assert.deepEqual(await chips(), ['small.txt']);
  const n = app.model.requests.length;
  await page.click('#send'); await ui.reply();
  const sent = JSON.stringify(app.model.requests.slice(n).filter(r => r.body && r.body.messages).pop().body.messages);
  assert.ok(sent.includes('n'.repeat(2048)) && sent.includes('see the notes'), 'the request holds the file and the text');
  assert.equal(await box(), ''); assert.deepEqual(await chips(), []);
  await settled();
  await ui.reload();
  await openRow('say: charlie');
  assert.equal(await box(), '');
  const s = await stored();
  assert.ok(!s || !s.drafts || !(C in s.drafts), 'the drafts hold nothing for the chat');
});

test('a draft typed just before a reload is kept', async () => {
  await openRow('say: alpha'); await type('quick words');
  await ui.reload();
  await openRow('say: alpha');
  assert.equal(await box(), 'quick words');
});

test('a message sent from a new chat takes its draft along', async () => {
  await freshNew();
  await type('say: delta'); await page.click('#send'); await ui.reply(/delta/);
  await page.click('#newChat');
  assert.equal(await box(), '');
  await settled();
  await ui.reload();
  assert.equal(await box(), '', 'the start screen after the reload');
  await page.click('#newChat');
  assert.equal(await box(), '');
});

test('a file too large to keep is named after a reload', async () => {
  await openRow('say: alpha'); await type('with a big file');
  await page.setInputFiles('#file', { name: 'big.txt', mimeType: 'text/plain', buffer: Buffer.from('b'.repeat(1024 * 1024)) });
  await page.locator('#chips .chip', { hasText: 'big.txt' }).waitFor();
  await settled();
  await ui.reload();
  await openRow('say: alpha');
  assert.equal(await box(), 'with a big file');
  assert.deepEqual(await chips(), [], 'the file was not kept');
  await until('the toast', async () => (await toasts()).includes('big.txt was not kept with what you wrote here: add it again.'));
  // Said once: the note goes with it.
  const s = await settled(), A = await idOf('say: alpha');
  assert.equal(s.drafts[A].text, 'with a big file');
  assert.equal(s.drafts[A].left, undefined);
});

test('a private chat\'s box is never kept', async () => {
  await freshNew();
  await page.click('#privBtn');
  await type('secret words');
  await sleep(600);
  assert.deepEqual(await valuesWith('secret words'), [], 'nothing of it is in the storage');
  await page.click('#privBtn');
  assert.equal(await box(), 'secret words', 'Private off: the words stay in the box');
  assert.equal((await settled()).drafts.new.text, 'secret words', 'and are the draft of the new chat');
  await page.click('#privBtn');
  await sleep(600);
  assert.deepEqual(await valuesWith('secret words'), [], 'Private on again: gone from the storage');
  await page.click('#privBtn');
  await freshNew();
});

// The owner's choice (f): Private turned on in a new chat whose draft nothing was typed into since it was filled puts that
// draft aside for the next ordinary new chat; what is typed after goes with the private chat.
test('Private on puts the new chat\'s draft aside when nothing was typed since it was filled', async () => {
  await freshNew();
  await type('for later');
  await openRow('say: alpha'); await page.click('#newChat');
  assert.equal(await box(), 'for later');
  await page.click('#privBtn');
  assert.equal(await box(), '', 'the private chat starts with an empty box');
  assert.equal((await settled()).drafts.new.text, 'for later', 'the draft stays for the next new chat');
  await type('private words');
  await sleep(600);
  assert.deepEqual(await valuesWith('private words'), []);
  await page.click('#newChat');
  assert.equal(await box(), 'for later', 'New chat: the draft is back, the private words went with the private chat');
  assert.deepEqual(await valuesWith('private words'), []);
  await freshNew();
});

test('the open chat deleted keeps its words, and Undo brings them back with it', async () => {
  await freshNew();
  const E = await chatWith('echo'); await type('words for echo');
  await rowMenu('say: echo', 'Delete');
  assert.equal(await currentId(), null, 'the start screen');
  assert.equal(await box(), 'words for echo');
  await page.click('#toast .toast-undo');
  assert.equal(await currentId(), E);
  assert.equal(await box(), 'words for echo');
  await rowMenu('say: echo', 'Delete');
  await page.click('#toast .toast-x');
  const s = await settled();
  assert.ok(s && s.drafts && !(E in s.drafts), 'the drafts hold nothing for the deleted chat');
  await page.click('#newChat');
  assert.equal(await box(), 'words for echo', 'the new chat holds the words');
  await freshNew();
});

test('Undo of a delete while chat B or a private chat is open keeps the words where they were written', async () => {
  await freshNew();
  const F = await chatWith('foxtrot'); await chatWith('golf'); const H = await chatWith('hotel');
  await openRow('say: foxtrot'); await type('words for foxtrot');
  await rowMenu('say: foxtrot', 'Delete');
  await openRow('say: golf'); await type('words for golf');
  await page.click('#toast .toast-undo');
  assert.equal(await currentId(), F, 'the chat is open again');
  await openRow('say: golf');
  assert.equal(await box(), 'words for golf', 'the other chat holds only its own words');
  await page.click('#newChat');
  assert.equal(await box(), 'words for foxtrot', 'the new chat holds the words written in the deleted one');
  // A private chat started after a delete: Undo opens the chat again, and the private words go nowhere.
  await openRow('say: hotel');
  await rowMenu('say: hotel', 'Delete');
  await page.click('#privBtn');
  await type('secret words');
  await page.click('#toast .toast-undo');
  assert.equal(await currentId(), H);
  assert.equal(await box(), '');
  await sleep(600);
  assert.deepEqual(await valuesWith('secret words'), []);
  await page.click('#newChat');
  assert.equal(await box(), 'words for foxtrot', 'the draft of the new chat stayed for it');
  await freshNew();
});

// The open chat deleted while the new chat has a draft of its own: the box joins the two, and an Undo before anything was
// typed puts each back where it was written (seen failing on the branch before the cure: the chat got both, and the new
// chat's own words and file were gone from it).
test('Undo of a delete puts the new chat\'s own draft back in the new chat', async () => {
  await freshNew();
  const N = await chatWith('november');
  await page.click('#newChat'); await type('words of the new chat');
  await page.setInputFiles('#file', { name: 'new-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('new notes') });
  await page.locator('#chips .chip', { hasText: 'new-notes.txt' }).waitFor();
  await openRow('say: november'); await type('words for november');
  assert.deepEqual(await chips(), []);
  await rowMenu('say: november', 'Delete');
  assert.equal(await box(), 'words of the new chat\n\nwords for november', 'the start screen\'s box holds both');
  assert.deepEqual(await chips(), ['new-notes.txt']);
  await page.click('#toast .toast-undo');
  assert.equal(await currentId(), N);
  assert.equal(await box(), 'words for november', 'the chat has only its own words');
  assert.deepEqual(await chips(), [], 'and not the new chat\'s file');
  const s = await settled();
  assert.equal(s.drafts[N].text, 'words for november');
  assert.equal(s.drafts.new.text, 'words of the new chat');
  assert.deepEqual(s.drafts.new.files.map(f => f.name), ['new-notes.txt']);
  await page.click('#newChat');
  assert.equal(await box(), 'words of the new chat', 'the new chat keeps the words written in it');
  assert.deepEqual(await chips(), ['new-notes.txt'], 'and its file');
  await page.click('#chips button[aria-label="Remove new-notes.txt"]'); await type('');
  await openRow('say: november'); await type('');
  await freshNew();
});

test('archiving the open chat keeps its words with it', async () => {
  await freshNew();
  await chatWith('india'); await type('archived words');
  await rowMenu('say: india', 'Archive');
  assert.notEqual(await box(), 'archived words', 'the box no longer holds them');
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await page.locator('#setArchived .pn-row').filter({ has: page.locator('.pn-main > b', { hasText: /^say: india$/ }) }).locator('button', { hasText: /^Open$/ }).click();
  await page.waitForFunction(() => !document.getElementById('settings').open);
  assert.equal(await box(), 'archived words');
});

test('two tabs keep their own drafts', async () => {
  await chatWith('juliet'); await chatWith('kilo');
  const p2 = await ui.ctx.newPage();
  try {
    await p2.goto(app.url); await p2.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 30000 });
    await openRow('say: juliet'); await type('one in juliet');
    await openRow('say: kilo', p2); await type('two in kilo', p2);
    await sleep(700);
    await ui.reload(); await p2.reload(); await p2.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 30000 });
    await openRow('say: juliet'); assert.equal(await box(), 'one in juliet');
    await openRow('say: kilo'); assert.equal(await box(), 'two in kilo');
    await openRow('say: juliet', p2); assert.equal(await box(p2), 'one in juliet');
    // The other tab, its box as it was filled, gets the new words; once typed into, it keeps its own.
    await openRow('say: juliet'); await type('one in juliet, more');
    await until('the new words in the other tab', async () => (await box(p2)) === 'one in juliet, more');
    await type('one in juliet, more and mine', p2);
    await type('one in juliet, again');
    await sleep(1000);
    assert.equal(await box(p2), 'one in juliet, more and mine');
    assert.equal(await box(), 'one in juliet, again');
  } finally { await p2.close(); }
});

// Typed in one tab and sent from another: the words are in the chat and not left in the first tab's box, to be written
// back and sent twice; a file this browser could not keep, which the other tab never had, stays where it was attached.
// Seen failing on the branch before the cure: the first tab's box still held the message, also after a reload.
test('a message typed in one tab and sent from another is not left in the first tab\'s box', async () => {
  const O = await chatWith('oscar');
  const p2 = await ui.ctx.newPage();
  const sendThere = async (words) => {
    const n = app.model.requests.length;
    await p2.click('#send');
    await until('the reply in the other tab', () => p2.evaluate(() => !document.querySelector('#thread .live-dot') && document.querySelector('#send').getAttribute('aria-label') !== 'Stop reply'));
    const sent = JSON.stringify(app.model.requests.slice(n).filter(r => r.body && r.body.messages).map(r => r.body.messages));
    assert.ok(sent.includes(words), 'the other tab sent the words');
    return sent;
  };
  try {
    await p2.goto(app.url); await p2.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 30000 });
    await openRow('say: oscar'); await openRow('say: oscar', p2);
    await type('say: typed here, sent there');
    await until('the words in the other tab', async () => (await box(p2)) === 'say: typed here, sent there');
    await sendThere('typed here, sent there');
    await until('the box of this tab emptied', async () => (await box()) === '');
    await sleep(800);
    const s = await stored();
    assert.ok(!s || !s.drafts || !(O in s.drafts), 'no draft is written back for the chat');
    // A file too large to keep in this browser: the other tab gets the words and is told to add the file again.
    await type('say: and a big file');
    await page.setInputFiles('#file', { name: 'big.txt', mimeType: 'text/plain', buffer: Buffer.from('b'.repeat(1024 * 1024)) });
    await page.locator('#chips .chip', { hasText: 'big.txt' }).waitFor();
    await settled();
    await openRow('say: alpha', p2); await openRow('say: oscar', p2);
    assert.equal(await box(p2), 'say: and a big file');
    const sent = await sendThere('and a big file');
    assert.ok(!sent.includes('b'.repeat(1000)), 'without the file');
    await until('the words gone from this tab\'s box', async () => (await box()) === '');
    assert.deepEqual(await chips(), ['big.txt'], 'the file that was not sent stays');
  } finally { await p2.close(); }
  await ui.reload();
  await openRow('say: oscar');
  assert.equal(await box(), '', 'after a reload the box holds nothing that was sent');
  await until('the file named', async () => (await toasts()).includes('big.txt was not kept with what you wrote here: add it again.'));
});

// A message begun in one tab, shown in a second tab, finished or changed there and sent from there: the second box went
// on from the first tab's words, so the send takes them out of the first box and out of the storage. Seen failing on
// the branch before the cure (98a9be7): the first tab kept its start, wrote it back, and had it after a reload.
test('a message begun in one tab and finished in another is not left in the first tab\'s box', async () => {
  const R = await chatWith('romeo'), Si = await chatWith('sierra');
  const p2 = await ui.ctx.newPage();
  const finishThere = async (word, how) => {
    await openRow('say: ' + word); await openRow('say: ' + word, p2);
    const start = `say: the start of a question in ${word}`;
    await type(start);
    await until('the start in the other tab', async () => (await box(p2)) === start);
    await type(how(start), p2);
    await sleep(1200);
    const n = app.model.requests.length;
    await p2.click('#send');
    await until('the reply in the other tab', () => p2.evaluate(() => !document.querySelector('#thread .live-dot') && document.querySelector('#send').getAttribute('aria-label') !== 'Stop reply'));
    const sent = JSON.stringify(app.model.requests.slice(n).filter(r => r.body && r.body.messages).map(r => r.body.messages));
    assert.ok(sent.includes(how(start).slice(5)), 'the other tab sent what it holds');
    await until('the start gone from this tab\'s box', async () => (await box()) === '');
  };
  try {
    await p2.goto(app.url); await p2.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 30000 });
    await finishThere('romeo', s => s + ', finished in the other tab');
    await finishThere('sierra', s => s.replace('the start', 'the beginning'));
    await sleep(1500);
    const s = await stored();
    assert.ok(!s || !s.drafts || (!(R in s.drafts) && !(Si in s.drafts)), 'no draft is written back for either chat');
  } finally { await p2.close(); }
  await ui.reload();
  await openRow('say: romeo'); assert.equal(await box(), '', 'after a reload');
  await openRow('say: sierra'); assert.equal(await box(), '');
});

// Two tabs on one chat, and on New chat, whose boxes each hold words of their own: each showed the other's first words
// and was typed into, so the later words of the first tab never were in the second tab's box. Emptying that box, or
// sending what it holds, drops nothing of the first tab's words, neither from its box nor from the storage. Seen failing
// on the branch before the cure: the first tab's box was emptied each time, and after a reload its words were gone.
test('a tab that empties or sends its own words leaves the words another tab wrote', async () => {
  const P = await chatWith('papa'), Q = await chatWith('quebec');
  const p2 = await ui.ctx.newPage();
  const diverge = async (mine, theirs) => {
    await type('first words of this tab');
    await until('the words in the other tab', async () => (await box(p2)) === 'first words of this tab');
    await type(theirs, p2);
    await sleep(800);
    assert.equal(await box(), 'first words of this tab', 'this tab keeps its own box');
    await type(mine);
    await sleep(800);
    assert.equal(await box(p2), theirs, 'the other tab keeps its own: it never shows the later words of this tab');
  };
  const sendThere = async (words, mine) => {
    const n = app.model.requests.length;
    await p2.click('#send');
    await until('the reply in the other tab', () => p2.evaluate(() => !document.querySelector('#thread .live-dot') && document.querySelector('#send').getAttribute('aria-label') !== 'Stop reply'));
    const sent = JSON.stringify(app.model.requests.slice(n).filter(r => r.body && r.body.messages).map(r => r.body.messages));
    assert.ok(sent.includes(words) && !sent.includes(mine), 'the other tab sent only its own words');
  };
  try {
    await p2.goto(app.url); await p2.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 30000 });
    // Emptied there.
    await openRow('say: papa'); await openRow('say: papa', p2);
    await diverge('words of this tab only, in papa', 'words of the other tab, in papa');
    await type('', p2);
    await sleep(1500);
    assert.equal(await box(), 'words of this tab only, in papa', 'emptied there: kept here');
    assert.equal((await stored()).drafts[P].text, 'words of this tab only, in papa', 'and in the storage');
    // Sent there.
    await openRow('say: quebec'); await openRow('say: quebec', p2);
    await diverge('words of this tab, not sent, in quebec', 'say: words the other tab sends, in quebec');
    await sendThere('words the other tab sends, in quebec', 'not sent, in quebec');
    await sleep(1500);
    assert.equal(await box(), 'words of this tab, not sent, in quebec', 'sent there: kept here');
    assert.equal((await stored()).drafts[Q].text, 'words of this tab, not sent, in quebec');
    // Sent there from New chat, which makes a chat of the other tab's box.
    await page.click('#newChat'); await type('');
    await p2.click('#newChat'); await type('', p2);
    await sleep(600);
    await diverge('words of this tab, in the new chat', 'say: the other tab sends this from its new chat');
    await sendThere('the other tab sends this from its new chat', 'this tab, in the new chat');
    await sleep(1500);
    assert.equal(await box(), 'words of this tab, in the new chat', 'a chat made there: kept here');
    assert.equal((await stored()).drafts.new.text, 'words of this tab, in the new chat');
  } finally { await p2.close(); }
  await ui.reload();
  await openRow('say: papa'); assert.equal(await box(), 'words of this tab only, in papa', 'after a reload'); await type('');
  await openRow('say: quebec'); assert.equal(await box(), 'words of this tab, not sent, in quebec'); await type('');
  await page.click('#newChat'); assert.equal(await box(), 'words of this tab, in the new chat');
  await freshNew();
});

test('a full storage keeps the chats first', async () => {
  await chatWith('lima'); await type('kept while full');
  const L = await idOf('say: lima'), J = await idOf('say: juliet');
  assert.equal((await settled()).drafts[L].text, 'kept while full');
  await page.evaluate(() => {
    localStorage.removeItem('zz-test-filler');
    let lo = 0, hi = 12e6;
    while (hi - lo > 1000) { const mid = Math.floor((lo + hi) / 2); try { localStorage.setItem('zz-test-filler', 'x'.repeat(mid)); lo = mid; } catch { hi = mid; } }
    localStorage.setItem('zz-test-filler', 'x'.repeat(lo));
  });
  // A chat saved while the storage refuses it: the drafts make room at once, and the box keeps its words.
  await ui.sl(j => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === j); c.messages.push({ role: 'user', content: [{ type: 'text', text: 'w'.repeat(200000) }] }); c.updatedAt = Date.now(); sl.saveChats([j]); }, J);
  assert.equal(await stored(), null, 'the drafts are gone from the storage');
  assert.equal(await box(), 'kept while full');
  await page.evaluate(() => localStorage.removeItem('zz-test-filler'));
  await ui.sl(() => window.__sl.saveChats());
  assert.equal((await settled()).drafts[L].text, 'kept while full', 'the drafts are written again');
});

// The storage refused the chats, so the drafts gave them their room and are held in this tab; another tab writes its own
// draft into that room meanwhile: the drafts held here are not dropped for it, and are written again with it once there
// is room. Seen failing on the branch before the cure: the draft of alpha was gone after a reload.
test('drafts held while the storage is full are kept when another tab writes meanwhile', async () => {
  await openRow('say: alpha'); await type('alpha while full');
  await openRow('say: bravo'); await type('bravo while full');
  const A = await idOf('say: alpha'), B = await idOf('say: bravo'), K = await idOf('say: kilo');
  assert.equal((await settled()).drafts[A].text, 'alpha while full');
  const p2 = await ui.ctx.newPage();
  try {
    await p2.goto(app.url); await p2.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 30000 });
    await page.evaluate(() => {
      localStorage.removeItem('zz-test-filler');
      let lo = 0, hi = 12e6;
      while (hi - lo > 1000) { const mid = Math.floor((lo + hi) / 2); try { localStorage.setItem('zz-test-filler', 'x'.repeat(mid)); lo = mid; } catch { hi = mid; } }
      localStorage.setItem('zz-test-filler', 'x'.repeat(lo));
    });
    await ui.sl(k => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === k); c.messages.push({ role: 'user', content: [{ type: 'text', text: 'w'.repeat(200000) }] }); c.updatedAt = Date.now(); sl.saveChats([k]); }, K);
    assert.equal(await stored(), null, 'the drafts gave the chats their room');
    await openRow('say: charlie', p2); await type('from the other tab', p2);
    await until('the other tab\'s draft in the room', async () => { const s = await stored(); return !!s && !!s.drafts && Object.values(s.drafts).some(d => d.text === 'from the other tab'); });
    await sleep(300);
    await page.evaluate(() => localStorage.removeItem('zz-test-filler'));
    await ui.sl(k => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === k); c.messages.pop(); c.updatedAt = Date.now(); sl.saveChats([k]); }, K);
    const s = await settled();
    assert.equal(s.drafts[A] && s.drafts[A].text, 'alpha while full', 'written again once there is room');
    assert.equal(s.drafts[B] && s.drafts[B].text, 'bravo while full');
    assert.ok(Object.values(s.drafts).some(d => d.text === 'from the other tab'), 'with the other tab\'s draft');
  } finally { await page.evaluate(() => localStorage.removeItem('zz-test-filler')); await p2.close(); }
  await ui.reload();
  await openRow('say: alpha'); assert.equal(await box(), 'alpha while full'); await type('');
  await openRow('say: bravo'); assert.equal(await box(), 'bravo while full'); await type('');
  await openRow('say: charlie'); assert.equal(await box(), 'from the other tab'); await type('');
  await settled();
});

test('turning encryption on seals what was written before; turning it off writes it readable', async () => {
  await openRow('say: alpha'); await type('before the lock');
  await settled();
  assert.equal((await valuesWith('before the lock')).length, 1);
  await encrypt();
  await until('the draft sealed', async () => (await valuesWith('before the lock')).length === 0);
  const s = await stored();
  assert.ok(s.lock && s.iv && s.data && !s.drafts, 'sealed');
  await turnOff();
  await until('the draft readable again', async () => { const t = await stored(); return t && t.drafts && Object.values(t.drafts).some(d => d.text === 'before the lock'); });
});

// Encryption turned on while the storage has room for the vault but refuses the drafts sealed (a stand-in for a storage
// that is nearly full: every write of the drafts sealed is refused): the words written before are not left readable,
// neither while unlocked nor while locked, and they stay in the box. Seen failing on the branch before the cure: the
// readable copy from before the lock stayed under the drafts key, also while locked.
test('encryption turned on without room for the drafts sealed leaves no word of them readable', async () => {
  await openRow('say: alpha'); await type('leak-words of alpha');
  await settled();
  assert.equal((await valuesWith('leak-words')).length, 1, 'readable before the lock, as it should be');
  const refuse = on => page.evaluate(on => {
    if (!window.__setItem) window.__setItem = Storage.prototype.setItem;
    const set = window.__setItem;
    Storage.prototype.setItem = on ? function (k, v) {
      if (/\.drafts\.v1$/.test(k) && String(v).includes('"iv"')) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return set.call(this, k, v);
    } : set;
  }, on);
  await refuse(true);
  try {
    await encrypt();
    await sleep(800);
    assert.deepEqual(await valuesWith('leak-words'), [], 'no value holds the words while unlocked');
    await security(); await press('Lock now');
    await page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 20000 });
    assert.deepEqual(await valuesWith('leak-words'), [], 'nor while locked');
    await unlock();
    assert.equal(await box(), 'leak-words of alpha', 'the words are still in the box');
  } finally { await refuse(false); }
  // Room again: the next change is written sealed.
  await type('leak-words of alpha, more');
  await until('the draft sealed', async () => { const s = await stored(); return !!s && !!s.lock && !!s.data; });
  assert.deepEqual(await valuesWith('leak-words'), []);
  await type('');
  await turnOff();
});

test('with encryption on the drafts are sealed', async () => {
  await encrypt();
  await openRow('say: alpha'); await type('sealed words');
  const A = await idOf('say: alpha');
  await sleep(600);
  assert.deepEqual(await valuesWith('sealed words'), [], 'no value holds them');
  const s = await stored();
  assert.ok(s.lock && s.iv && s.data, 'the drafts value has lock, iv and data');
  await security(); await press('Lock now');
  await unlock();
  assert.equal(await currentId(), A, 'the chat is open again');
  assert.equal(await box(), 'sealed words');
  await page.reload(); await unlock(); await ui.ready();
  await openRow('say: alpha');
  assert.equal(await box(), 'sealed words');
  assert.deepEqual(await valuesWith('sealed words'), []);
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
