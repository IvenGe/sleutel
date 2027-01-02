'use strict';
// The canvas next to the chat: what happens when something else is opened in a canvas that holds work, the Canvas button
// above the conversation that brings the canvas back, Copy, typing that is kept when the page is drawn again and stays in
// the chat it was typed in, a change that lands in the chat it was asked in, and the tools of code blocks in a narrow
// conversation. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/canvas.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

const COMPUTER = { width: 1280, height: 860 }, PHONE = { width: 390, height: 844 };
// What Copy puts on the clipboard is kept where the tests can read it.
const clipboard = () => { window.__copied = []; navigator.clipboard.writeText = t => { window.__copied.push(t); return Promise.resolve(); }; };
let app, ui, page, phone;
before(async () => {
  app = await stack(); ui = await open(app, { viewport: COMPUTER }); page = ui.page;
  await ui.ctx.addInitScript(clipboard); await page.evaluate(clipboard);
});
after(async () => { if (phone) await phone.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const S = (fn, arg, u = ui) => u.sl(fn, arg);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const closeAll = async (p = page) => {
  for (let i = 0; i < 4 && await p.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await p.keyboard.press('Escape');
};
// The lines of the menu that is open: '# text' for the text above the lines that describes the menu, which a screen reader
// says as the focus enters it; '(heading) text' for a heading it does not say; and 'label · sub' with ' (danger)' for a
// red one.
const menuLines = () => page.evaluate(() => [...document.querySelector('.menu').children].map(n => {
  if (n.classList.contains('menu-head')) return '(heading) ' + n.textContent;
  if (n.classList.contains('menu-intro')) return (n.id === document.querySelector('.menu').getAttribute('aria-describedby') ? '# ' : '(text) ') + n.textContent;
  const label = n.querySelector('span'), sub = label.querySelector('.menu-sub');
  return label.childNodes[0].textContent + (sub ? ' · ' + sub.textContent : '') + (n.classList.contains('is-danger') ? ' (danger)' : '');
}));
// A new chat with one question and its answer; gives the id of the chat.
async function chat(text, u = ui) {
  await closeAll(u.page); await S(() => window.__sl.newChat(), null, u);
  await u.say(text); await u.reply();
  return S(() => window.__sl.current().id, null, u);
}
// The canvas of a chat as data: its title, kind, which version is shown, the texts and notes of its versions, and whether it is open.
const canvasOf = (id, u = ui) => S(id => {
  const c = window.__sl.app.chats.find(x => x.id === id), cv = c && c.canvas;
  return cv && { title: cv.title, kind: cv.kind, vi: cv.vi, texts: cv.versions.map(v => v.text), notes: cv.versions.map(v => v.note), open: cv.open };
}, id, u);
// A canvas "Notes on trees" with three versions in this chat, the last two made by Sleutel, open.
const TREES = ['Trees grow slowly.', 'Trees grow slowly and live long.', 'Trees grow slowly, live long and give shade.'];
const NOTES = ['Start', 'Say how long they live', 'Add the shade'];
const trees = (id, open = true, u = ui) => S(([id, texts, notes, open]) => {
  const sl = window.__sl, c = sl.app.chats.find(x => x.id === id), versions = texts.map((text, i) => ({ text, at: Date.now(), note: notes[i] }));
  c.canvas = { title: 'Notes on trees', kind: 'doc', lang: '', file: '', open, vi: 2, versions };
  sl.saveChats(); sl.renderAll();
}, [id, TREES, NOTES, open], u);
// The text of the canvas in its box, to type in (a document opens to be read).
const editMode = async () => {
  if (!(await page.locator('#cvText').count())) await page.click('#canvas [aria-label="Edit"]');
  await page.click('#cvText'); await page.keyboard.press('Control+End');
};
// A command typed in the message box and chosen with Enter.
const run = async (command, p = page) => {
  await p.fill('#input', command); await p.waitForSelector('#slash:not([hidden])'); await p.press('#input', 'Enter');
};
// The requests to a pretend model.
const MODEL = url => /\/(messages|chat\/completions|responses)$/.test(url.pathname);
const count = () => page.textContent('#canvas .ver span');
const lastReply = (p = page) => p.locator('#thread .msg-assistant').last();
const canvasButton = (p = page) => p.evaluate(() => {
  const b = document.getElementById('canvasBtn'); return { hidden: b.hidden, text: b.textContent, title: b.title };
});
// The shape of an icon of core/icons.js, to compare with what a button shows.
const iconOf = (name, p = page) => p.evaluate(async n => {
  const { I } = await import('/app/core/icons.js'), t = document.createElement('template'); t.innerHTML = I[n];
  return t.content.querySelector('svg').innerHTML;
}, name);

test('opening something else in a canvas with work asks first, and Add as a new version keeps the old versions', async () => {
  const id = await chat('say: Trees give shade in summer.');
  await trees(id);
  // Open in canvas under the reply: a menu at that button asks what to do. What the canvas holds stands above its lines,
  // and a screen reader says it as the menu opens.
  const openIt = lastReply().getByRole('button', { name: 'Open in canvas' });
  await openIt.click(); await page.waitForSelector('.menu');
  assert.deepEqual(await menuLines(), ['# The canvas holds “Notes on trees” (3 versions)', 'Add as a new version', 'Show the canvas',
    'Replace the canvas · Its 3 versions are removed (danger)']);
  assert.equal(await page.evaluate(() => document.querySelector('.menu')._anchor.getAttribute('aria-label')), 'Open in canvas');
  assert.deepEqual((await canvasOf(id)).texts, TREES, 'nothing changes before a line is picked');
  await page.getByRole('menuitem', { name: 'Add as a new version' }).click();
  const added = { title: 'Notes on trees', kind: 'doc', texts: [...TREES, 'Trees give shade in summer.'], notes: [...NOTES, 'From the reply'], open: true };
  assert.deepEqual(await canvasOf(id), { ...added, vi: 3 });
  assert.equal(await count(), '4/4');
  // On an older version, Show the canvas shows it as it is.
  await page.click('#canvas [aria-label="Previous version"]');
  assert.equal(await count(), '3/4');
  await openIt.click(); await page.getByRole('menuitem', { name: 'Show the canvas' }).click();
  assert.deepEqual(await canvasOf(id), { ...added, vi: 2 });
  // The same text as the canvas shows opens without a question.
  await page.click('#canvas [aria-label="Next version"]');
  await openIt.click();
  assert.equal(await page.locator('.menu').count(), 0);
  // Code in a canvas with a document: no new version of the document, only Show and Replace.
  await ui.say('say: Here it is.\n\n```python\nprint("trees")\n```'); await ui.reply(/Here it is/);
  await lastReply().getByRole('button', { name: 'Canvas', exact: true }).click(); await page.waitForSelector('.menu');
  assert.deepEqual(await menuLines(), ['# The canvas holds “Notes on trees” (4 versions)', 'Show the canvas',
    'Replace the canvas · Its 4 versions are removed (danger)']);
  await page.keyboard.press('Escape');
  assert.equal((await canvasOf(id)).texts.length, 4);
});

test('Replace the canvas removes its versions', async () => {
  const id = await chat('say: Here is the code.\n\n```python\nprint("oaks")\n```');
  await trees(id);
  await lastReply().getByRole('button', { name: 'Canvas', exact: true }).click(); await page.waitForSelector('.menu');
  await page.getByRole('menuitem', { name: 'Replace the canvas' }).click();
  const cv = await canvasOf(id);
  assert.deepEqual({ ...cv, title: undefined }, { title: undefined, kind: 'code', vi: 0, texts: ['print("oaks")'], notes: ['Start'], open: true });
  assert.match(cv.title, /\.py$/);
  assert.equal(await count(), '1/1');
  assert.equal(await page.inputValue('#cvText'), 'print("oaks")');
  // A canvas with only the version it started with holds no work: something else takes its place without a question.
  await page.locator('#thread .msg-assistant').last().getByRole('button', { name: 'Open in canvas' }).click();
  assert.equal(await page.locator('.menu').count(), 0);
  assert.deepEqual((await canvasOf(id)).notes, ['Start']);
  assert.equal((await canvasOf(id)).kind, 'doc');
});

test('code in another language is no new version of the code in the canvas', async () => {
  const id = await chat('say: Three blocks.\n\n```python\nprint("oaks")\n```\n\n```js\nconsole.log("elms")\n```\n\n```python\nprint("elms")\n```\n\nDone.');
  const canvasOfBlock = n => lastReply().getByRole('button', { name: 'Canvas', exact: true }).nth(n);
  await canvasOfBlock(0).click();
  assert.deepEqual(await canvasOf(id), { title: 'file-1.py', kind: 'code', vi: 0, texts: ['print("oaks")'], notes: ['Start'], open: true });
  await S(() => {
    const sl = window.__sl, cv = sl.current().canvas;
    cv.versions.push({ text: 'print("oaks", "and more")', at: Date.now(), note: 'Your edit' }); cv.vi = 1; sl.saveChats(); sl.renderAll();
  });
  // JavaScript over Python: the canvas can be shown or replaced, not get the JavaScript as a version of its Python file.
  await canvasOfBlock(1).click(); await page.waitForSelector('.menu');
  assert.deepEqual(await menuLines(), ['# The canvas holds “file-1.py” (2 versions)', 'Show the canvas',
    'Replace the canvas · Its 2 versions are removed (danger)']);
  await page.keyboard.press('Escape');
  // More Python is a new version of it, under the name of its file.
  await canvasOfBlock(2).click(); await page.waitForSelector('.menu');
  assert.deepEqual(await menuLines(), ['# The canvas holds “file-1.py” (2 versions)', 'Add as a new version', 'Show the canvas',
    'Replace the canvas · Its 2 versions are removed (danger)']);
  await page.getByRole('menuitem', { name: 'Add as a new version' }).click();
  assert.deepEqual(await canvasOf(id), { title: 'file-1.py', kind: 'code', vi: 2, texts: ['print("oaks")', 'print("oaks", "and more")', 'print("elms")'],
    notes: ['Start', 'Your edit', 'From the reply'], open: true });
  assert.equal(await page.inputValue('#cvText'), 'print("elms")');
  await page.click('#canvas [aria-label="Close the canvas"]');
});

test('the Canvas button brings the canvas back', async () => {
  const id = await chat('say: A chat with notes.');
  await trees(id);
  assert.equal((await canvasButton()).hidden, true, 'no button while the canvas is in view');
  await page.click('#canvas [aria-label="Close the canvas"]');
  assert.equal(await page.isHidden('#canvas'), true);
  assert.deepEqual(await canvasButton(), { hidden: false, text: 'Canvas', title: 'Show the canvas: Notes on trees, 3 versions' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'canvasBtn', 'Close gives the focus to the button that brings the canvas back');
  assert.equal(await page.evaluate(() => document.getElementById('canvasBtn').previousElementSibling.id), 'planBtn');
  await page.click('#canvasBtn');
  assert.equal(await page.isVisible('#canvas'), true);
  assert.equal((await canvasButton()).hidden, true);
  assert.equal((await canvasOf(id)).open, true);
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('#canvas')), true, 'the focus goes into the canvas');
  // Another chat without a canvas has no button; back in this chat with its canvas out of view, it is there again.
  await page.click('#canvas [aria-label="Close the canvas"]');
  const other = await chat('say: No canvas here.');
  assert.equal((await canvasButton()).hidden, true);
  await S(id => window.__sl.openChat(id), id);
  assert.equal((await canvasButton()).hidden, false);
  // The Canvas button does what /canvas does.
  await S(id => window.__sl.openChat(id), other);
  await run('/canvas');
  assert.equal(await page.isVisible('#canvas'), true);
  assert.deepEqual(await canvasOf(other), { title: 'Untitled', kind: 'doc', vi: 0, texts: [''], notes: ['Start'], open: true });
  await page.click('#canvas [aria-label="Close the canvas"]');
});

// The Canvas button puts the focus in the text of the canvas. In code Tab indents there, but the keyboard is never caught
// in it: Esc and then Tab move on, Shift+Tab goes back without typing, and the text says how.
test('in a code canvas Tab indents, and the keyboard can always leave the text', async () => {
  const id = await chat('say: A script.\n\n```python\nprint(1)\n```');
  await lastReply().getByRole('button', { name: 'Canvas', exact: true }).click();
  await page.click('#canvas [aria-label="Close the canvas"]');
  await page.focus('#canvasBtn'); await page.keyboard.press('Enter');
  const at = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'));
  const text = () => page.inputValue('#cvText');
  assert.equal(await at(), 'Canvas text');
  await page.keyboard.press('Control+End'); await page.keyboard.press('Tab');
  assert.equal(await text(), 'print(1)  ');
  assert.equal(await at(), 'Canvas text');
  // Esc lets go of the text, so that Tab moves on; Shift pressed on its own in between does not take that back.
  await page.keyboard.press('Escape'); await page.keyboard.press('Shift'); await page.keyboard.press('Tab');
  assert.equal(await at(), 'Change request');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await at(), 'Canvas text');
  // Back in the text, Tab indents again; Shift+Tab leaves it for the buttons above it and types nothing.
  await page.keyboard.press('Control+End'); await page.keyboard.press('Tab');
  assert.equal(await text(), 'print(1)    ');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await at(), 'Close the canvas');
  assert.equal(await text(), 'print(1)    ');
  await page.keyboard.press('Tab');
  assert.equal(await at(), 'Canvas text');
  // Esc and then any other key than Tab: the next Tab indents again.
  await page.keyboard.press('Escape'); await page.keyboard.press('End'); await page.keyboard.press('Tab');
  assert.equal(await text(), 'print(1)      ');
  assert.equal(await at(), 'Canvas text');
  await page.waitForFunction(() => document.querySelector('#canvas .ver span').textContent === '2/2');
  assert.deepEqual((await canvasOf(id)).texts, ['print(1)', 'print(1)      ']);
  // A screen reader says how to leave the text when the focus enters it; a document says nothing of the kind.
  assert.match(await page.evaluate(() => (document.getElementById(document.getElementById('cvText').getAttribute('aria-describedby')) || {}).textContent),
    /Tab indents; press Esc, then Tab, to move on\.$/);
  await page.click('#canvas [aria-label="Close the canvas"]');
  await chat('say: Some words.'); await lastReply().getByRole('button', { name: 'Open in canvas' }).click(); await editMode();
  assert.equal(await page.getAttribute('#cvText', 'aria-describedby'), null);
  assert.equal(await page.textContent('#canvas .cv-note'), 'Changes are saved as versions. Select text to change only that part. The chat knows what is in the canvas.');
  await page.click('#canvas [aria-label="Close the canvas"]');
});

// A click (or a tap) back into the text after Esc takes the letting go back, as a key does: Tab indents where it was clicked.
test('in a code canvas, Esc and then a click back into the text: Tab indents again', async () => {
  await chat('say: A script.\n\n```python\nprint(1)\n```');
  await lastReply().getByRole('button', { name: 'Canvas', exact: true }).click();
  await page.focus('#cvText'); await page.keyboard.press('Escape');
  await page.click('#cvText', { position: { x: 2, y: 10 } });                  // at the start of the first line
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Canvas text');
  assert.equal(await page.inputValue('#cvText'), '  print(1)');
  await page.click('#canvas [aria-label="Close the canvas"]');
});

test('Copy in the canvas shows a check mark, and says Copied', async () => {
  const id = await chat('say: Copy this canvas.');
  await trees(id);
  const copy = page.locator('#canvas .cv-head [data-key="copy"]');
  await copy.click();
  assert.equal(await copy.locator('svg').innerHTML(), await iconOf('check'));
  assert.equal(await page.evaluate(() => window.__copied.at(-1)), TREES[2]);
  // A screen reader hears the check mark: the button, which has no words of its own, is called Copied meanwhile.
  assert.equal(await copy.getAttribute('aria-label'), 'Copied');
  // The check mark goes back to the icon of Copy after a while, and the button to its name.
  await page.waitForFunction(icon => document.querySelector('#canvas [data-key="copy"] svg').innerHTML === icon, await iconOf('copy'));
  assert.equal(await copy.getAttribute('aria-label'), 'Copy');
  // The same for Copy reply under a reply, also when it is pressed twice in a row.
  const copyReply = lastReply().locator('.msg-actions button.act').first();
  assert.equal(await copyReply.getAttribute('aria-label'), 'Copy reply');
  await copyReply.click(); await copyReply.click();
  assert.equal(await copyReply.getAttribute('aria-label'), 'Copied');
  await page.waitForFunction(() => document.querySelector('#thread .msg-assistant:last-of-type .msg-actions button.act').getAttribute('aria-label') === 'Copy reply');
  // Right after typing, Copy copies what was typed.
  await editMode(); await page.keyboard.type(' Typed just now.');
  await copy.click();
  assert.equal(await page.evaluate(() => window.__copied.at(-1)), TREES[2] + ' Typed just now.');
});

test('typing in the canvas is kept, with the cursor, when the page is drawn again at once', async () => {
  const id = await chat('say: Type in the canvas.');
  await trees(id);
  await editMode(); await page.keyboard.type(' More.');
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  await S(() => window.__sl.renderAll());
  const box = () => page.evaluate(() => {
    const t = document.getElementById('cvText'); return { value: t.value, focus: document.activeElement === t, caret: [t.selectionStart, t.selectionEnd] };
  });
  const typed = text => ({ title: 'Notes on trees', kind: 'doc', vi: 3, texts: [...TREES, text], notes: [...NOTES, 'Your edit'], open: true });
  const end = (TREES[2] + ' More.').length;
  assert.deepEqual(await box(), { value: TREES[2] + ' More.', focus: true, caret: [end - 2, end - 2] });
  assert.deepEqual(await canvasOf(id), typed(TREES[2] + ' More.'), 'saved at once');
  assert.equal(await count(), '4/4');
  // Typing goes on in the same place, into the same version.
  await page.keyboard.type('!');
  await S(() => window.__sl.renderAll());
  assert.deepEqual(await box(), { value: TREES[2] + ' Mor!e.', focus: true, caret: [end - 1, end - 1] });
  assert.deepEqual(await canvasOf(id), typed(TREES[2] + ' Mor!e.'));
  // A change request that is being typed stays as well.
  await page.fill('#canvas [aria-label="Change request"]', 'Make it short');
  await S(() => { const sl = window.__sl; sl.current().canvas.title = 'Notes on old trees'; sl.saveChats(); sl.renderAll(); });
  assert.equal(await page.inputValue('#canvas [aria-label="Change request"]'), 'Make it short');
  assert.equal(await page.textContent('#canvas .cv-title'), 'Notes on old trees');
});

test('typing in one chat and opening another within the pause keeps the text in the first chat', async () => {
  const a = await chat('say: The first chat.'), b = await chat('say: The second chat.');
  await trees(b);
  await S(id => window.__sl.openChat(id), a); await trees(a);
  await editMode(); await page.keyboard.type(' Only in the first chat.');
  await S(id => window.__sl.openChat(id), b);
  assert.equal((await canvasOf(a)).texts.at(-1), TREES[2] + ' Only in the first chat.');
  assert.deepEqual((await canvasOf(b)).texts, TREES);
  await sleep(900);                                                  // past the pause after which typing is saved
  assert.deepEqual((await canvasOf(b)).texts, TREES);
  assert.equal((await canvasOf(a)).texts.length, 4);
});

test('a change asked in one chat lands in that chat when another chat is open by then', async () => {
  const a = await chat('say: The chat that asks.'), b = await chat('say: The chat opened meanwhile.');
  await trees(b);
  await S(id => window.__sl.openChat(id), a); await trees(a);
  const asks = r => /You edit a document/.test(JSON.stringify(r.body));
  let go; const gate = new Promise(r => { go = r; });
  const held = async route => { if (/You edit a document/.test(route.request().postData() || '')) await gate; await route.fallback(); };
  await page.route(MODEL, held);
  app.model.script(r => asks(r) ? { text: 'Trees are tall.' } : null);
  try {
    await page.fill('#canvas [aria-label="Change request"]', 'Say it in three words');
    await page.press('#canvas [aria-label="Change request"]', 'Enter');
    await page.waitForSelector('#canvas .cv-busy');
    assert.equal(await page.inputValue('#canvas [aria-label="Change request"]'), '', 'the request is on its way');
    await S(id => window.__sl.openChat(id), b);
    assert.equal(await page.locator('#canvas .cv-busy').count(), 0, 'the canvas of the other chat is not busy');
    go();
    await page.waitForFunction(id => window.__sl.app.chats.find(c => c.id === id).canvas.versions.length === 4, a);
    assert.deepEqual((await canvasOf(a)).texts, [...TREES, 'Trees are tall.']);
    assert.equal((await canvasOf(a)).notes.at(-1), 'Say it in three words');
    assert.deepEqual((await canvasOf(b)).texts, TREES);
    assert.equal(await count(), '3/3', 'the canvas on screen is the one of the chat that is open');
  } finally { go(); app.model.script(null); await page.unroute(MODEL, held); }
});

// A change takes the place of the versions after the one it was asked on, as typing does, while that version is still
// shown when the change comes. When an earlier one is looked at meanwhile, or a version came from another device, none
// is lost: the change comes last.
test('looking at an earlier version while a change is made keeps the versions after it', async () => {
  const id = await chat('say: The chat that looks back.');
  await trees(id);
  const asks = r => /You edit a document/.test(JSON.stringify(r.body));
  // A change asked after hold() waits until go().
  let gate = Promise.resolve(), go = () => {};
  const hold = () => { gate = new Promise(r => { go = r; }); };
  const held = async route => { if (/You edit a document/.test(route.request().postData() || '')) await gate; await route.fallback(); };
  const ask = async (what, answer) => {
    app.model.script(r => asks(r) ? { text: answer } : null);
    await page.fill('#canvas [aria-label="Change request"]', what); await page.press('#canvas [aria-label="Change request"]', 'Enter');
    await page.waitForSelector('#canvas .cv-busy');
  };
  const ready = () => page.waitForFunction(() => !document.querySelector('#canvas .cv-busy'));
  await page.route(MODEL, held);
  try {
    // The change is asked on the last version; the first one is looked at before it comes.
    hold(); await ask('Say it in three words', 'Trees are tall.');
    await page.click('#canvas [aria-label="Previous version"]'); await page.click('#canvas [aria-label="Previous version"]');
    assert.equal(await count(), '1/3');
    go(); await ready();
    assert.deepEqual(await canvasOf(id), { title: 'Notes on trees', kind: 'doc', vi: 3, texts: [...TREES, 'Trees are tall.'],
      notes: [...NOTES, 'Say it in three words'], open: true });
    assert.equal(await count(), '4/4', 'the new version is the one shown');
    // A change asked on an earlier version that is still shown when it comes takes the place of the versions after it.
    await page.click('#canvas [aria-label="Previous version"]');
    hold(); await ask('Say how old they get', 'Trees are old.'); go(); await ready();
    assert.deepEqual((await canvasOf(id)).texts, [...TREES, 'Trees are old.']);
    assert.equal(await count(), '4/4');
    // Meanwhile the canvas comes anew from the server, with a version another device added after the one shown here.
    hold(); await ask('Say they are tall too', 'Trees are old and tall.');
    await S(id => {
      const sl = window.__sl, c = sl.app.chats.find(x => x.id === id), cv = JSON.parse(JSON.stringify(c.canvas));
      cv.versions.push({ text: 'Trees from the other device.', at: Date.now(), note: 'Your edit' }); c.canvas = cv; sl.saveChats();
    }, id);
    go(); await ready();
    const cv = await canvasOf(id);
    assert.deepEqual(cv.texts, [...TREES, 'Trees are old.', 'Trees from the other device.', 'Trees are old and tall.']);
    assert.equal(cv.vi, 5);
  } finally { go(); app.model.script(null); await page.unroute(MODEL, held); }
});

// Typed in the pause before it is saved (0.7 s), while the change comes: the change and the typing are both kept, and the
// canvas says no longer that Sleutel is rewriting it.
test('typing in the canvas just before a change comes keeps both, and the canvas is no longer busy', async () => {
  const id = await chat('say: The chat that types while it waits.');
  await trees(id);
  let go = () => {}; const gate = new Promise(r => { go = r; });
  const held = async route => { if (/You edit a document/.test(route.request().postData() || '')) await gate; await route.fallback(); };
  await page.route(MODEL, held);
  app.model.script(r => /You edit a document/.test(JSON.stringify(r.body)) ? { text: 'Trees are tall.' } : null);
  try {
    await editMode();
    await page.fill('#canvas [aria-label="Change request"]', 'Say it in three words');
    await page.press('#canvas [aria-label="Change request"]', 'Enter');
    await page.waitForSelector('#canvas .cv-busy');
    // The busy line lies over the text; the keyboard goes back into it from the change request.
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Control+End'); await page.keyboard.type(' Typed meanwhile.');
    go();
    await page.waitForFunction(id => window.__sl.app.chats.find(c => c.id === id).canvas.versions.length === 5, id);
    assert.equal(await page.locator('#canvas .cv-busy').count(), 0);
    const cv = await canvasOf(id);
    assert.deepEqual([...cv.texts].sort(), [...TREES, 'Trees are tall.', TREES[2] + ' Typed meanwhile.'].sort());
    assert.equal(await count(), '5/5');
    assert.equal(await page.inputValue('#cvText'), cv.texts[4]);
  } finally { go(); app.model.script(null); await page.unroute(MODEL, held); }
});

// An edit typed on another device can come, as the last version, in the pause before what is typed here is saved: it is
// kept, and the edit typed here comes after it.
test("typing in the canvas while another device's edit comes keeps both edits", async () => {
  const id = await chat('say: The chat typed in on two devices.');
  await trees(id);
  await editMode(); await page.keyboard.type(' Typed here.');
  await S(id => {
    const sl = window.__sl, i = sl.app.chats.findIndex(x => x.id === id), x = JSON.parse(JSON.stringify(sl.app.chats[i]));
    x.canvas.versions.push({ text: x.canvas.versions[2].text + ' Typed there.', at: Date.now(), note: 'Your edit' }); x.canvas.vi = 3;
    sl.app.chats[i] = x; sl.renderAll();
  }, id);
  await sleep(900);                                                  // past the pause after which typing is saved
  assert.deepEqual((await canvasOf(id)).texts, [...TREES, TREES[2] + ' Typed there.', TREES[2] + ' Typed here.']);
  assert.equal(await count(), '5/5');
  assert.equal(await page.inputValue('#cvText'), TREES[2] + ' Typed here.');
  // Typing on goes into the edit typed here.
  await page.keyboard.type(' More.');
  await sleep(900);
  assert.deepEqual((await canvasOf(id)).texts, [...TREES, TREES[2] + ' Typed there.', TREES[2] + ' Typed here. More.']);
});

// The canvas can be replaced on another device in the pause before what is typed here is saved: the canvas shows its new
// title, and what was typed is kept, as the version shown, with the cursor where it was.
test('a canvas replaced on another device while typing here shows its new title and keeps what was typed', async () => {
  const id = await chat('say: The chat whose canvas is replaced elsewhere.');
  await trees(id);
  await editMode(); await page.keyboard.type(' Typed here.');
  await S(id => {
    const sl = window.__sl, i = sl.app.chats.findIndex(x => x.id === id), x = JSON.parse(JSON.stringify(sl.app.chats[i]));
    x.canvas = { title: 'Notes on rivers', kind: 'doc', lang: '', file: '', open: true, vi: 0,
      versions: [{ text: 'Rivers run.', at: Date.now(), note: 'Start' }] };
    sl.app.chats[i] = x; sl.renderAll();
  }, id);
  assert.equal(await page.textContent('#canvas .cv-title'), 'Notes on rivers');
  assert.deepEqual((await canvasOf(id)).texts, ['Rivers run.', TREES[2] + ' Typed here.']);
  assert.equal(await count(), '2/2');
  const end = (TREES[2] + ' Typed here.').length;
  const box = () => page.evaluate(() => { const t = document.getElementById('cvText'); return [t.value, document.activeElement === t, t.selectionStart]; });
  assert.deepEqual(await box(), [TREES[2] + ' Typed here.', true, end]);
});

test('narrow code headers keep their labels on one line', async () => {
  const blocks = 'say: The files.\n\n```python\nprint("a rather long line of code")\n```\n\n```docx\n# A letter about trees\n\nDear reader.\n```\n\n'
    + '```js src/a-folder-with-a-long-name/trees-and-their-leaves.js\nconsole.log(1)\n```\n\nThat is all.';
  // The tools of each block in the thread: whether each fits on one line, whether its words are in sight, and its name.
  const heads = (p = page) => p.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant:last-child .code > .code-head')].map(h => ({
    name: (n => ({ text: n.textContent, whole: n.scrollWidth <= n.clientWidth + 1 }))(h.querySelector('.code-name')),
    tools: [...h.querySelectorAll('.code-tools button')].map(b => {
      const s = b.querySelector('span'), r = s.getBoundingClientRect(), lines = s.getClientRects().length;
      return `${s.textContent}${r.width > 2 ? '' : ' (icon)'}${lines > 1 || b.scrollHeight > b.clientHeight + 1 ? ' (broken)' : ''}`;
    }),
  })));
  // The tips of the tools that show only their icon, in the order of the blocks.
  const tips = (p = page) => p.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant:last-child .code > .code-head .code-tools button')]
    .filter(b => b.querySelector('span').getBoundingClientRect().width <= 2).map(b => b.title));
  // A phone: the secondary tools are icons, the main Download keeps its words, nothing breaks inside a word.
  phone = await open(app, { viewport: PHONE });
  await chat(blocks, phone);
  // Changed on purpose by IMPROVE5 (note 24): a block of code has Wrap lines after Download, an icon where the others are.
  assert.deepEqual(await heads(phone.page), [
    { name: { text: 'python', whole: true }, tools: ['Run (icon)', 'Copy (icon)', 'Download (icon)', 'Wrap lines (icon)', 'Canvas (icon)'] },
    { name: { text: 'document.docx', whole: true }, tools: ['Copy (icon)', 'Download Word file', 'Canvas (icon)'] },
    { name: { text: 'src/a-folder-with-a-long-name/trees-and-their-leaves.js', whole: true }, tools: ['Copy (icon)', 'Download (icon)', 'Wrap lines (icon)', 'Canvas (icon)'] },
  ]);
  // The icons keep their names for screen readers, and each has a tip for those who point at it.
  const names = await phone.page.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant:last-child .code > .code-head .code-copy')]
    .slice(0, 5).map(b => b.innerText.trim() || b.textContent));
  assert.deepEqual(names, ['Run', 'Copy', 'Download', 'Wrap lines', 'Canvas']);
  const CANVAS = 'Open in the canvas to edit with Sleutel', WRAP = 'Wrap long lines in the code blocks on this device';
  const TIPS = ['Run this Python code in your browser', 'Copy the code', 'Download file-1.py', WRAP, CANVAS, 'Copy the text', CANVAS,
    'Copy the code', 'Download trees-and-their-leaves.js', WRAP, CANVAS];
  assert.deepEqual(await tips(phone.page), TIPS);
  // The Canvas button is an icon on a phone, with its name.
  await S(() => {
    const sl = window.__sl, c = sl.current();
    c.canvas = { title: 'Notes', kind: 'doc', lang: '', file: '', open: false, vi: 0, versions: [{ text: 'x', at: Date.now(), note: 'Start' }] };
    sl.saveChats(); sl.renderAll();
  }, null, phone);
  assert.deepEqual(await phone.page.evaluate(() => {
    const b = document.getElementById('canvasBtn');
    return { name: b.textContent, wide: b.querySelector('span').getBoundingClientRect().width > 2, shown: b.getBoundingClientRect().width > 0 };
  }), { name: 'Canvas', wide: false, shown: true });
  // A computer: the same blocks with their words; next to the open canvas, the thread is narrow and shows icons.
  await chat(blocks);
  const wide = await heads();
  assert.deepEqual(wide.map(h => h.tools), [['Run', 'Copy', 'Download', 'Wrap lines', 'Canvas'], ['Copy', 'Download Word file', 'Canvas'], ['Copy', 'Download', 'Wrap lines', 'Canvas']]);
  await run('/canvas');
  await page.waitForSelector('#canvas:not([hidden])');
  assert.ok(await page.evaluate(() => document.getElementById('thread').getBoundingClientRect().width < 520));
  assert.deepEqual((await heads()).map(h => h.tools), [
    ['Run (icon)', 'Copy (icon)', 'Download (icon)', 'Wrap lines (icon)', 'Canvas (icon)'],
    ['Copy (icon)', 'Download Word file', 'Canvas (icon)'],
    ['Copy (icon)', 'Download (icon)', 'Wrap lines (icon)', 'Canvas (icon)'],
  ]);
  assert.ok((await heads()).every(h => h.name.whole));
  assert.deepEqual(await tips(), TIPS);
  // The row under the reply wraps there: each of its buttons, Retry too, and the line about the model are in sight.
  assert.deepEqual(await page.evaluate(() => {
    const th = document.getElementById('thread').getBoundingClientRect();
    return [...document.querySelectorAll('#thread .msg-assistant:last-child .msg-actions > *')]
      .filter(b => b.getBoundingClientRect().right > th.right + 1).map(b => b.getAttribute('aria-label') || b.textContent);
  }), []);
  assert.equal(await page.locator('#thread .msg-assistant:last-child .msg-actions').getByRole('button', { name: 'Retry' }).count(), 1);
  await page.click('#canvas [aria-label="Close the canvas"]');
});

test('the canvas on a phone has its title on a line of its own and its tools as icons', async () => {
  const p = phone.page;
  await S(() => {
    const sl = window.__sl; sl.current().canvas.title = 'A canvas with a rather long title about trees'; sl.saveChats(); sl.renderAll();
  }, null, phone);
  await p.click('#canvasBtn');
  await p.waitForSelector('#canvas:not([hidden])');
  const head = await p.evaluate(() => {
    const t = document.querySelector('#canvas .cv-title').getBoundingClientRect(), bs = [...document.querySelectorAll('#canvas .cv-head button')];
    const icon = b => !b.querySelector('span') || b.querySelector('span').getBoundingClientRect().width <= 2;
    return { below: bs.every(b => b.getBoundingClientRect().top >= t.bottom - 1), icons: bs.every(icon),
      names: bs.map(b => b.getAttribute('aria-label')), tips: bs.map(b => b.title) };
  });
  // The canvas opens the way it was last shown on this page: as the edit box, so its switch reads Preview. Each icon has
  // its name as its tip.
  const names = ['Previous version', 'Next version', 'Preview', 'Copy', 'Download', 'Close the canvas'];
  assert.deepEqual(head, { below: true, icons: true, names, tips: names });
  await p.click('#canvas [aria-label="Close the canvas"]');
});

// The change request under the canvas: its placeholder fits in its field on a 360 px phone (how to change only a part is
// said in the note under it), and the note reads the new sentence.
test('on a narrow phone the placeholder of the change request fits in its field, and the note says how to change a part', async () => {
  const touch = await open(app, { viewport: { width: 360, height: 640 }, context: { hasTouch: true, isMobile: true } }), p = touch.page;
  try {
    const id = await chat('say: A short answer for a phone.', touch);
    await trees(id, true, touch);
    await p.waitForSelector('#canvas .cv-foot textarea');
    const fit = await p.evaluate(() => {
      const t = document.querySelector('#canvas .cv-foot textarea'), cs = getComputedStyle(t), c = document.createElement('canvas').getContext('2d');
      c.font = `${cs.fontSize} ${cs.fontFamily}`;
      return { placeholder: t.placeholder, need: Math.ceil(c.measureText(t.placeholder).width), room: Math.floor(t.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) };
    });
    assert.ok(fit.need <= fit.room, `the placeholder needs ${fit.need}px in a field of ${fit.room}px: ${fit.placeholder}`);
    assert.equal(fit.placeholder, 'Ask Sleutel to change this…');
    assert.equal(await p.textContent('#canvas .cv-note'), 'Changes are saved as versions. Select text to change only that part. The chat knows what is in the canvas.');
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
});

// The field of the change request and the box in which a question is edited show where the focus is, as the other
// fields do: their edge (or the edge of the box around them) changes when they get it.
test('the change request of the canvas and the edit box of a question show when they have the focus', async () => {
  const id = await chat('say: Words to edit.');
  await trees(id, true);
  const look = sel => page.evaluate(s => { const t = document.querySelector(s); const f = e => { const c = getComputedStyle(e); return [c.outlineStyle, c.outlineWidth, c.boxShadow, c.borderTopColor].join('|'); };
    return [f(t), f(t.parentElement)].join(' / '); }, sel);
  const ask = '#canvas .cv-foot textarea';
  await page.waitForSelector(ask);
  const askBefore = await look(ask);
  await page.keyboard.press('Shift'); await page.focus(ask);
  assert.equal(await page.evaluate(s => document.activeElement === document.querySelector(s), ask), true);
  const askAfter = await look(ask);
  await page.click('#canvas [aria-label="Close the canvas"]');
  await page.hover('#thread .msg-user');
  await page.locator('#thread .msg-user').last().getByRole('button', { name: 'Edit message' }).click();
  const box = '#thread .edit-box textarea';
  await page.waitForSelector(box);
  await page.evaluate(s => document.querySelector(s).blur(), box);
  const boxBefore = await look(box);
  await page.keyboard.press('Shift'); await page.focus(box);
  const boxAfter = await look(box);
  await page.locator('#thread .edit-box').getByRole('button', { name: 'Cancel' }).click();
  assert.deepEqual({ ask: askAfter !== askBefore, box: boxAfter !== boxBefore }, { ask: true, box: true }, JSON.stringify({ askBefore, askAfter, boxBefore, boxAfter }));
});

// A long change request: its field grows with what is typed, up to 30% of the height of the screen, so that it can be read
// back, with the send button and the note under it in view; empty it is one row as before. A word too long for the row
// (an address) wraps in the field and never pushes the send button off the screen. On a phone and on a computer.
test('the field of the change request grows with a long request, up to a third of the screen, and the send button stays in view', async () => {
  const LONG = 'Please rewrite every paragraph so that it reads more plainly, keep the headings, and add a short summary at the top. '.repeat(8);
  for (const [name, view] of [['phone', { viewport: { width: 320, height: 640 }, context: { hasTouch: true, isMobile: true } }], ['computer', { viewport: { width: 1280, height: 800 } }]]) {
    const u = await open(app, view), p = u.page;
    try {
      const id = await chat('say: A short answer.', u);
      await trees(id, true, u);
      const ask = '#canvas .cv-foot textarea';
      await p.waitForSelector(ask);
      const look = () => p.evaluate(s => {
        const t = document.querySelector(s), r = t.getBoundingClientRect(), send = document.querySelector('#canvas .cv-foot .send').getBoundingClientRect(), note = document.getElementById('cvNote').getBoundingClientRect();
        return { h: Math.round(r.height), w: Math.round(r.width), scrolls: t.scrollHeight > t.clientHeight + 1, max: Math.round(innerHeight * 0.3),
          sendInView: send.top >= 0 && send.bottom <= innerHeight && send.left >= 0 && send.right <= innerWidth, noteInView: note.bottom <= innerHeight + 1 };
      }, ask);
      const empty = await look();
      assert.ok(empty.h >= 40 && empty.h <= 42 && !empty.scrolls, `${name}, empty: ${JSON.stringify(empty)}`);
      await p.fill(ask, LONG);
      const long = await look();
      assert.ok(long.h > 120 && long.h <= long.max + 1, `${name}, long: ${JSON.stringify(long)}`);
      assert.deepEqual([long.w, long.sendInView, long.noteInView], [empty.w, true, true], `${name}, long: ${JSON.stringify(long)}`);
      await p.fill(ask, 'Link to https://example.test/' + 'a-very-long-path-without-a-break-'.repeat(12) + 'end');
      const word = await look();
      assert.deepEqual([word.w, word.sendInView], [empty.w, true], `${name}, one long word: ${JSON.stringify(word)}`);
      await p.fill(ask, '');
      assert.equal((await look()).h, empty.h, `${name}: empty again, one row again`);
      assert.deepEqual(u.errors.filter(e => !/Failed to load resource/.test(e)), []);
    } finally { await u.close(); }
  }
});

// In forced colours (Windows High Contrast) a shadow is not drawn and the browser paints the edges itself, so the field of
// the change request and the edit box of a question show the focus with an outline of the system's Highlight colour,
// as the find bar does.
test('in forced colours the change request of the canvas and the edit box of a question show when they have the focus', async () => {
  const outline = sel => page.evaluate(s => { const c = getComputedStyle(document.querySelector(s)); return `${c.outlineStyle} ${c.outlineWidth}`; }, sel);
  await page.emulateMedia({ forcedColors: 'active' });
  try {
    const id = await chat('say: Words to edit in forced colours.');
    await trees(id, true);
    const ask = '#canvas .cv-foot textarea';
    await page.waitForSelector(ask);
    const askBefore = await outline(ask);
    await page.keyboard.press('Shift'); await page.focus(ask);
    const askAfter = await outline(ask);
    await page.click('#canvas [aria-label="Close the canvas"]');
    await page.hover('#thread .msg-user');
    await page.locator('#thread .msg-user').last().getByRole('button', { name: 'Edit message' }).click();
    const box = '#thread .edit-box textarea';
    await page.waitForSelector(box);
    await page.evaluate(s => document.querySelector(s).blur(), box);
    const boxBefore = await outline('#thread .edit-box');
    await page.keyboard.press('Shift'); await page.focus(box);
    const boxAfter = await outline('#thread .edit-box');
    await page.locator('#thread .edit-box').getByRole('button', { name: 'Cancel' }).click();
    // Without the focus no outline is drawn (its width does not count then).
    const style = o => o.split(' ')[0];
    assert.deepEqual({ askBefore: style(askBefore), askAfter, boxBefore: style(boxBefore), boxAfter }, { askBefore: 'none', askAfter: 'solid 2px', boxBefore: 'none', boxAfter: 'solid 2px' });
  } finally { await page.emulateMedia({ forcedColors: 'none' }); }
});

// The text of the canvas shows when it has the focus of the keyboard, as the other fields do: a ring of the accent
// colour inside its edge; in forced colours, where a shadow is not drawn, an outline of the system's Highlight colour.
// Before, nothing of it changed, so a person who came there with Tab could not see where the keys would type.
test('the canvas text shows where the focus is', async () => {
  const look = () => page.evaluate(() => { const c = getComputedStyle(document.getElementById('cvText')); return `${c.boxShadow} | ${c.outlineStyle} ${c.outlineWidth}`; });
  const seen = {};
  try {
    for (const [name, forcedColors] of [['normal', 'none'], ['forced colours', 'active']]) {
      await page.emulateMedia({ forcedColors });
      const id = await chat('say: Words for the canvas focus ' + name + '.');
      await trees(id, true);
      if (!(await page.locator('#cvText').count())) await page.click('#canvas [aria-label="Edit"]');
      await page.waitForSelector('#cvText');
      await page.evaluate(() => document.getElementById('cvText').blur());
      const before = await look();
      await page.keyboard.press('Shift'); await page.focus('#cvText');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'cvText');
      const after = await look();
      seen[name] = { before, after, changed: before !== after };
      await page.click('#canvas [aria-label="Close the canvas"]');
    }
  } finally { await page.emulateMedia({ forcedColors: 'none' }); }
  assert.deepEqual(Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.changed])), { normal: true, 'forced colours': true }, JSON.stringify(seen));
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
  if (phone) assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
