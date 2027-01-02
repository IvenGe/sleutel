'use strict';
// Loose ends of the conversation on screen: a reply whose code is fenced with a word such as constructor, a message
// that cannot be drawn, text dragged into the message box, Copy that says Copied, the boxes in which questions are
// edited while news comes in from the server, Stop of a discussion as a button of its own beside the line above its
// steps, and the chats of the test hook after unlocking. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sweep.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
// The tab says it is in the background: the page then asks the server for news only when a test says so.
const background = () => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); };
before(async () => {
  app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await ui.ctx.addInitScript(background); await ui.sl(background);
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

async function until(what, fn, ms = 20000) {
  for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(60); }
}
// Adds a chat with these messages ([role, text] pairs) through the test hook, and opens it. Gives its id.
const addChat = (title, msgs, u = ui) => u.sl(([title, msgs]) => {
  const id = 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at = Date.now();
  window.__sl.chats.push({ id, title, pinned: false, createdAt: at, updatedAt: at, titled: true,
    messages: msgs.map(([role, text]) => role === 'user' ? { role, content: [{ type: 'text', text }] } : { role, content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }) });
  window.__sl.saveChats(); window.__sl.openChat(id); return id;
}, [title, msgs]);
// The messages of the thread as drawn: [role, drawn as its plain text because it could not be drawn].
const drawn = () => page.evaluate(() => [...document.getElementById('thread').children]
  .map(m => [m.classList.contains('msg-user') ? 'user' : m.classList.contains('msg-assistant') ? 'assistant' : m.className, m.classList.contains('is-raw')]));
const answer = (p = page) => p.locator('#thread .msg-assistant').last();
// What a screen reader gets for the last element of the page that fits a CSS selector: its role and its name, from the
// accessibility tree of the browser.
async function heard(selector, p = page) {
  const cdp = await p.context().newCDPSession(p);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
    const [n] = (await cdp.send('Accessibility.getPartialAXTree', { nodeId: nodeIds[nodeIds.length - 1], fetchRelatives: false })).nodes;
    return { role: n.role ? n.role.value : '', name: n.name ? n.name.value : '' };
  } finally { await cdp.detach().catch(() => {}); }
}

/* ---- the server, as another device of the same person reaches it: as a device of Release 1 (test/ui/sync-probe.js) ---- */
const phone = () => probe.asDevice(app, 'phone');
const onServer = id => probe.chatOnServer(app, id);
// A mark on the first reply on screen; it is gone once the thread was drawn again.
const mark = () => page.evaluate(() => { document.querySelector('#thread .msg-assistant').dataset.mark = 'before'; });
const marked = () => page.evaluate(() => !!document.querySelector('#thread .msg-assistant[data-mark]'));
// A pull, and the wait until the open chat is a new object: the copy from the server took its place.
async function pullNews() {
  await page.evaluate(() => { window.__old = window.__sl.current(); return window.__sl.sync.pull(); });
  await until('the copy from the server', () => page.evaluate(() => window.__sl.current() !== window.__old));
}
// The box in which a question is edited: what it holds and its place among the messages of the thread, or null.
const editBox = () => page.evaluate(() => {
  const th = document.getElementById('thread'), box = th.querySelector(':scope > .edit-box'), ta = box && box.querySelector('textarea');
  return ta ? { text: ta.value, at: [...th.children].indexOf(box) } : null;
});
// Every open box: what it holds, its place among the messages, and whether it has the focus. Read in one go, as the
// thread can be drawn anew between two reads.
const boxes = () => page.evaluate(() => {
  const th = document.getElementById('thread');
  return [...th.querySelectorAll(':scope > .edit-box textarea')].map(t => [t.value, [...th.children].indexOf(t.closest('.edit-box')), document.activeElement === t]);
});
const editFirstQuestion = async () => {
  await page.locator('#thread .msg-user').first().getByRole('button', { name: 'Edit message' }).click();
  await page.waitForSelector('#thread > .edit-box textarea');
};

/* ---- a discussion of pretend agents, held back in the browser ---- */
const sysOf = b => typeof b.system === 'string' ? b.system : ((b.messages || []).find(m => m.role === 'system') || {}).content || b.instructions || '';
const agentOf = b => (/You are "([^"]+)", one of/.exec(sysOf(b)) || [])[1] || '';
// Every agent says who it is; the chat model writes the final answer.
const panel = r => agentOf(r.body) ? { text: `${agentOf(r.body)} thinks so.` } : r.stream ? { text: 'The final answer.' } : null;
const MODEL = url => /\/(messages|chat\/completions|responses)$/.test(url.pathname);
// Keeps every request to a model whose body fits pick in tab p, until release() lets them go on or drop() throws them
// away (a reply that was stopped).
async function hold(p, pick) {
  const waiting = []; let opened = false;
  const handler = route => { let b = null; try { b = route.request().postDataJSON(); } catch {} if (opened || !b || !pick(b)) return route.fallback(); waiting.push(route); };
  await p.route(MODEL, handler);
  const end = how => async () => { opened = true; for (const r of waiting.splice(0)) await r[how]().catch(() => {}); await p.unroute(MODEL, handler).catch(() => {}); };
  return { count: () => waiting.length, release: end('fallback'), drop: end('abort') };
}
// Multi-agent on or off for the next messages of tab u, with Claude Sonnet 5 as the chat model.
async function discussion(u, on) {
  await u.use('anthropic', 'claude-sonnet-5');
  await u.sl(on => { const S = window.__sl.S; S.autoTitle = false; S.council = { ...(S.council || {}), on, rounds: 1 }; window.__sl.saveSettings(); window.__sl.renderModes(); }, on);
}
const agents = b => /You are "(Analyst|Critic|Pragmatist)"/.test(sysOf(b));

/* ================= a message that cannot be drawn ================= */

// A block of code fenced with a word that every object knows (```constructor) once stopped the whole thread from being
// drawn, and the title above it with it.
test('a reply with code fenced as constructor, __proto__ or toString is drawn, with every other message and the title', async () => {
  const odd = ['constructor', '__proto__', 'toString', 'hasOwnProperty'], msgs = [['user', 'Show me some odd fences.']];
  odd.forEach(w => { msgs.push(['assistant', `Here it is:\n\n\`\`\`${w}\nlet a = 1;\n\`\`\`\n\nThat was ${w}.`]); msgs.push(['user', `And after ${w}?`]); });
  msgs.push(['assistant', 'The last reply.']);
  await addChat('Odd fences', msgs);
  assert.equal(await page.textContent('#topTitle'), 'Odd fences');
  assert.equal(await page.title(), 'Odd fences – Sleutel');
  assert.deepEqual(await drawn(), msgs.map(([role]) => [role, false]));
  // each block is code in a box of its own, named after its language, and none of them is taken for a document
  assert.deepEqual(await page.locator('#thread .code-name').allTextContents(), odd.map(w => w.toLowerCase()));
  assert.equal(await page.locator('#thread .doc-card').count(), 0);
  assert.match(await answer().innerText(), /The last reply\./);
});

test('a message that cannot be drawn shows its text in its place, and the other messages are drawn as always', async () => {
  const id = await addChat('One odd reply', [['user', 'First question.'], ['assistant', 'First answer.'], ['user', 'Second question.'], ['assistant', 'Second answer.']]);
  // Steps that are no list: a version of Sleutel to come could save such a thing. (A command that is not text, the
  // case this used before, is drawn since commands are shown through commandAsShown, ui/steps.js.)
  await ui.sl(id => { const c = window.__sl.chats.find(x => x.id === id); c.messages[1].steps = 'not a list of steps'; window.__sl.renderAll(); }, id);
  assert.deepEqual(await drawn(), [['user', false], ['assistant', true], ['user', false], ['assistant', false]]);
  assert.equal(await page.locator('#thread > .msg.is-raw').innerText(), 'First answer.');
  assert.match(await answer().innerText(), /Second answer\./);
  assert.equal(await page.textContent('#topTitle'), 'One odd reply');
  assert.ok(ui.errors.some(e => /A message could not be drawn/.test(e)), 'what went wrong is in the console');
  // the question after it can still be edited: the thread is whole
  assert.equal(await page.locator('#thread > .msg-user').nth(1).getByRole('button', { name: 'Edit message' }).count(), 1);
});

/* ================= dragging into the message box ================= */

// A real drag, as the browser makes it, of these items ([mimeType, data] pairs) onto the middle of what the locator finds,
// or onto the point { x, y }.
async function dragOnto(where, items) {
  const r = where.boundingBox ? await where.boundingBox() : null, x = r ? r.x + r.width / 2 : where.x, y = r ? r.y + r.height / 2 : where.y;
  const data = { items: items.map(([mimeType, data]) => ({ mimeType, data })), dragOperationsMask: 1 };
  const cdp = await ui.ctx.newCDPSession(page);
  try {
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x, y, data });
  } finally { await cdp.detach().catch(() => {}); }
}
// Whether the page stopped the browser's own dragover and drop, seen after Sleutel's own listeners: from now on.
const watchDrops = () => page.evaluate(() => {
  window.dropped = []; window.over = [];
  if (window.watching) return; window.watching = true;
  window.addEventListener('dragover', e => window.over.push(e.defaultPrevented));
  window.addEventListener('drop', e => window.dropped.push(e.defaultPrevented));
});
const drops = () => page.evaluate(() => ({ over: [...new Set(window.over)], dropped: window.dropped }));

test('text dragged into the message box goes in, and a file dropped on it is still attached', async () => {
  await page.click('#newChat');
  await page.fill('#input', 'Hello ');
  await watchDrops();
  // a real drag of text onto the end of the message box
  const r = await page.locator('#input').boundingBox();
  await dragOnto({ x: r.x + r.width - 30, y: r.y + r.height / 2 }, [['text/plain', 'world']]);
  await until('the text in the box', async () => /world/.test(await page.inputValue('#input')), 5000);
  assert.deepEqual(await drops(), { over: [false], dropped: [false] });
  // a file still becomes an attachment, and the browser does not open it in place of Sleutel
  await page.evaluate(() => {
    const dt = new DataTransfer(); dt.items.add(new File(['Tulips and roses.'], 'flowers.txt', { type: 'text/plain' }));
    const box = document.getElementById('composer');
    for (const type of ['dragenter', 'dragover', 'drop']) box.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await page.locator('#chips .chip', { hasText: 'flowers.txt' }).waitFor();
  assert.deepEqual(await page.evaluate(() => [window.over.slice(-1)[0], window.dropped]), [true, [false, true]]);
  await page.click('#chips [aria-label="Remove flowers.txt"]');
  await page.fill('#input', '');
});

// A link dropped where nothing takes it would be opened by the browser in place of Sleutel, and a reply that is being
// written would go with it: beside a field the page keeps every drop. Text still goes into any field it is dropped on.
test('a link dragged onto a reply or the list of chats does nothing, so Sleutel stays, and text goes into any field', async () => {
  await page.click('#newChat');
  await ui.say('say: A reply to drop things on.'); await ui.reply(/A reply to drop things on/);
  const url = page.url(), link = [['text/uri-list', 'https://example.com/'], ['text/plain', 'https://example.com/']];
  for (const where of [answer().locator('.prose'), page.locator('#chatList .chat-item').first()]) {
    await watchDrops();
    await dragOnto(where, link);
    assert.deepEqual(await drops(), { over: [true], dropped: [true] });
  }
  await sleep(300);
  assert.equal(page.url(), url);
  assert.match(await answer().innerText(), /A reply to drop things on/);
  // text into the search field of the sidebar
  await watchDrops();
  await dragOnto(page.locator('#search'), [['text/plain', 'tulips']]);
  await until('the text in the field', async () => (await page.inputValue('#search')) === 'tulips', 5000);
  assert.deepEqual(await drops(), { over: [false], dropped: [false] });
  await page.fill('#search', '');
});

/* ================= Copy says Copied ================= */

test('Copy under a reply is called Copied while it shows the check mark, also after two clicks, and Copy reply again after', async () => {
  await page.click('#newChat');
  await ui.say('say: Copy me.'); await ui.reply(/Copy me/);
  // Changed on purpose by IMPROVE5 (note 23): Copy reply puts text/plain and text/html on the clipboard at once
  // (navigator.clipboard.write); what is kept here is its text/plain, the reply as written, as before.
  await page.evaluate(() => { navigator.clipboard.writeText = async t => { window.copied = t; }; navigator.clipboard.write = async items => { window.copied = await (await items[0].getType('text/plain')).text(); }; });
  const copy = await answer().getByRole('button', { name: 'Copy reply' }).elementHandle();
  await copy.click(); await copy.click();
  assert.equal(await page.evaluate(() => window.copied), 'Copy me.');
  assert.equal(await copy.getAttribute('aria-label'), 'Copied');
  assert.deepEqual(await heard('#thread .msg-assistant .msg-actions button[aria-label="Copied"]'), { role: 'button', name: 'Copied' });
  await page.waitForFunction(b => b.getAttribute('aria-label') === 'Copy reply', copy, { timeout: 5000 });
  await sleep(1800);                                                   // the timer of the second click has run out as well
  assert.equal(await copy.getAttribute('aria-label'), 'Copy reply');
  assert.equal(await copy.getAttribute('title'), 'Copy reply');
});

/* ================= the boxes in which questions are edited ================= */

// Two questions can be edited at once: both boxes stay, each in its place, with what was typed in it and the focus in
// the one it was in, when the server has a newer copy of the chat. While a question is being edited the chat is busy
// (SYNC-DESIGN 5.7): the copy waits until both boxes are done, and nothing is drawn again before that.
test('two open edit boxes both stay when the server sends the chat back', async () => {
  await page.click('#newChat');
  await ui.say('say: Elms are rare.'); await ui.reply(/Elms are rare/);
  await ui.say('say: Firs are green.'); await ui.reply(/Firs are green/);
  const elms = await ui.sl(() => window.__sl.app.currentId);
  // The first question on screen is the second one, once the first has its box.
  await page.locator('#thread > .msg-user').first().getByRole('button', { name: 'Edit message' }).click();
  await page.locator('#thread > .edit-box textarea').first().fill('say: Elms are scarce.');
  await page.locator('#thread > .msg-user').first().getByRole('button', { name: 'Edit message' }).click();
  await page.locator('#thread > .edit-box textarea').nth(1).fill('say: Firs are dark green.');
  const typed = [['say: Elms are scarce.', 0, false], ['say: Firs are dark green.', 2, true]];
  assert.deepEqual(await boxes(), typed);
  // a newer copy from another device, with a new name
  await until('the chat on the server', async () => { const c = await onServer(elms); return !!c && c.messages.length === 4; });
  const theirs = await onServer(elms);
  await phone().put({ ...theirs, title: 'Elms and firs', updatedAt: Date.now() + 1000 });
  await mark(); await page.evaluate(() => window.__sl.sync.pull());
  assert.notEqual(await page.textContent('#topTitle'), 'Elms and firs', 'the copy of the other device waits while the boxes are open');
  assert.equal(await marked(), true, 'nothing was drawn again');
  assert.deepEqual(await boxes(), typed, 'both boxes are kept, with what was typed');
});

test('Cancel in one of two open edit boxes leaves the other one where it is', async () => {
  const typed = [['say: Elms are scarce.', 0, false], ['say: Firs are dark green.', 2, true]];
  assert.deepEqual(await boxes(), typed);
  await page.locator('#thread > .edit-box').first().getByRole('button', { name: 'Cancel' }).click();
  assert.deepEqual((await boxes()).map(b => b.slice(0, 2)), [['say: Firs are dark green.', 2]]);
  await page.locator('#thread > .edit-box').getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await editBox(), null);
  // both boxes are done: the copy that waited comes, with the other device's name
  await until('the name of the other device', async () => { await page.evaluate(() => window.__sl.sync.pull()); return (await page.textContent('#topTitle')) === 'Elms and firs'; });
});

// The box stands for the question it was opened on. Another version of an earlier question brings other questions after
// it: the box goes then, also when a question stands in its place, and what was typed is not sent as an edit of that
// question. Another device's copy that shows another version waits while the box is open (SYNC-DESIGN 5.7), and comes
// once the box is done.
test('an edit box goes when an earlier question shows another version', async () => {
  await page.click('#newChat');
  await ui.say('say: Oaks are tall.'); await ui.reply(/Oaks are tall/);
  await ui.say('say: Birches are white.'); await ui.reply(/Birches are white/);
  await editFirstQuestion(); await page.fill('#thread > .edit-box textarea', 'say: Oaks are old.');
  await page.press('#thread > .edit-box textarea', 'Enter'); await ui.reply(/Oaks are old/);
  await ui.say('say: Beeches are smooth.'); await ui.reply(/Beeches are smooth/);
  const oaks = await ui.sl(() => window.__sl.app.currentId);
  const first = page.locator('#thread > .msg-user').first();
  const questions = () => ui.sl(i => window.__sl.app.chats.find(c => c.id === i).messages.filter(m => m.role === 'user')
    .map(m => m.content.map(b => b.text).join('') + (m.versions ? ` (${m.vi + 1}/${m.versions.length})` : '')), oaks);
  const editSecond = async () => {
    await page.locator('#thread > .msg-user').nth(1).getByRole('button', { name: 'Edit message' }).click();
    await page.fill('#thread > .edit-box textarea', 'say: Beeches are grey.');
    assert.equal((await editBox()).at, 2);
  };
  // this device shows the first version of the first question
  await editSecond();
  await first.hover(); await first.getByRole('button', { name: 'Previous version' }).click();
  assert.equal(await editBox(), null, 'the box went with its question');
  assert.match(await page.locator('#thread > .msg-user').nth(1).textContent(), /Birches are white/);
  assert.deepEqual(await questions(), ['say: Oaks are tall. (1/2)', 'say: Birches are white.']);
  // another device shows the first version, while the box is open on the second question of the second one
  await first.hover(); await first.getByRole('button', { name: 'Next version' }).click();
  await editSecond();
  await until('the chat on the server', async () => { const c = await onServer(oaks); return !!c && c.messages[0].vi === 1; });
  const theirs = await page.evaluate(async c => { const { stepVersion } = await import('/app/chat/versions.js'); stepVersion(c, 0, -1); return c; }, await onServer(oaks));
  await phone().put({ ...theirs, updatedAt: Date.now() + 1000 });
  await mark(); await page.evaluate(() => window.__sl.sync.pull());
  assert.equal(await marked(), true, 'nothing was drawn again while the box is open');
  assert.equal((await editBox()).text, 'say: Beeches are grey.', 'the box stays, with what was typed');
  assert.deepEqual(await questions(), ['say: Oaks are old. (2/2)', 'say: Beeches are smooth.']);
  await page.press('#thread > .edit-box textarea', 'Escape');
  await until('the version of the other device', async () => { await page.evaluate(() => window.__sl.sync.pull()); return (await questions())[0] === 'say: Oaks are tall. (1/2)'; });
  assert.equal(await editBox(), null);
  assert.match(await page.locator('#thread > .msg-user').nth(1).textContent(), /Birches are white/);
  assert.deepEqual(await questions(), ['say: Oaks are tall. (1/2)', 'say: Birches are white.']);
});

/* ================= Stop of a discussion ================= */

// Where the focus is: a word for the line above the steps of the last reply and for its Stop, else the class and words.
const focused = () => page.evaluate(() => {
  const a = document.activeElement, msg = [...document.querySelectorAll('#thread .msg-assistant')].pop();
  if (msg && a === msg.querySelector('summary.steps-head')) return 'the line';
  if (msg && a === msg.querySelector('.steps-wrap > .step-stop')) return 'Stop';
  return (a.className || a.tagName) + ': ' + (a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 40);
});
test('the line above a live discussion is named by its words alone, Enter on it only folds the steps, and Stop is next to it for Tab, open or folded', async () => {
  await discussion(ui, true);
  app.model.script(panel);
  // The Analyst answers, so that its row holds what it said and can be opened: in the open box it is a stop for Tab.
  const gate = await hold(page, b => /You are "(Critic|Pragmatist)"/.test(sysOf(b)));
  try {
    await page.click('#newChat');
    await ui.say('Should we paint the shed?');
    await until('the Critic and the Pragmatist', () => gate.count() === 2);
    await until('what the Analyst said', async () => (await answer().locator('details.step > summary.step-row').count()) === 1);
    const box = answer().locator('details.steps'), line = box.locator('summary.steps-head'), stop = answer().locator('.steps-wrap > .step-stop');
    // the line holds the words and the clock; Stop stands beside it, not in it
    assert.equal(await line.locator('button').count(), 0);
    assert.equal(await stop.count(), 1);
    const words = await line.locator('.step-label').evaluate(l => l.firstChild.textContent);
    assert.match(words, /Critic and Pragmatist are still answering…$/);
    assert.equal((await heard('#thread .msg-assistant summary.steps-head')).name, words);
    assert.deepEqual(await heard('#thread .msg-assistant .steps-wrap > .step-stop'), { role: 'button', name: 'Stop' });
    // Stop is drawn at the right end of the line, inside it, and the words keep clear of it
    const [s, h, w] = await page.evaluate(() => ['.steps-wrap > .step-stop', 'summary.steps-head', 'summary.steps-head .step-label']
      .map(q => { const r = [...document.querySelectorAll('#thread .msg-assistant ' + q)].pop().getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom }; }));
    assert.ok(s.y >= h.y - 0.5 && s.b <= h.b + 0.5 && s.r <= h.r && s.r >= h.r - 20 && w.r <= s.x, JSON.stringify({ s, h, w }));
    // With the steps open, as they are while the agents are at work, Stop is one key from the line, before the rows of
    // the agents: Shift+Tab from the line, and Tab from Stop back to the line.
    await line.focus();
    assert.equal(await box.evaluate(d => d.open), true);
    await page.keyboard.press('Shift+Tab');
    assert.equal(await focused(), 'Stop');
    await page.keyboard.press('Tab');
    assert.equal(await focused(), 'the line');
    await page.keyboard.press('Tab');
    assert.match(await focused(), /step-row/, 'then the row of the Analyst');
    // Enter on the line folds the steps, and the discussion goes on
    await line.focus();
    await page.keyboard.press('Enter');
    await until('the steps folded', async () => !(await box.evaluate(d => d.open)), 5000);
    await sleep(300);
    assert.equal(await page.getAttribute('#send', 'aria-label'), 'Stop reply');
    assert.equal(gate.count(), 2);
    // folded, Stop is as near; Enter there stops the discussion, and the focus then goes to the message box
    await page.keyboard.press('Shift+Tab');
    assert.equal(await focused(), 'Stop');
    await page.keyboard.press('Enter');
    await ui.reply(/You stopped this reply/);
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input', null, { timeout: 5000 });
    assert.equal(await stop.count(), 0);
  } finally { await gate.drop(); app.model.script(null); }
});

test('on a touch screen Stop beside the line of a discussion is a 40px target inside that line, and a tap on it stops the discussion', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  await phone.ctx.addInitScript(background); await phone.sl(background);
  app.model.script(panel);
  const gate = await hold(p, agents);
  try {
    await discussion(phone, true);
    await phone.say('Should we paint the fence?');
    await until('the three agents', () => gate.count() === 3);
    const [s, h, w] = await p.evaluate(() => ['.steps-wrap > .step-stop', 'summary.steps-head', 'summary.steps-head .step-label']
      .map(q => { const r = [...document.querySelectorAll('#thread .msg-assistant ' + q)].pop().getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height }; }));
    assert.ok(s.w >= 40 && s.h >= 40, `Stop is ${s.w}x${s.h}`);
    assert.ok(s.y >= h.y - 0.5 && s.b <= h.b + 0.5 && s.r <= h.r && w.r <= s.x, `Stop stays in its line: ${JSON.stringify({ s, h, w })}`);
    // The words take two rows on a phone: the live dot, the first row of words, Stop and the arrow stand in one row.
    const mid = await p.evaluate(() => ['.steps-wrap > .step-stop', 'summary.steps-head > .live-dot', 'summary.steps-head > .chev']
      .map(q => [...document.querySelectorAll('#thread .msg-assistant ' + q)].pop().getBoundingClientRect()).map(r => r.y + r.height / 2));
    const row = await p.evaluate(() => {
      const l = [...document.querySelectorAll('#thread .msg-assistant summary.steps-head .step-label')].pop(), rg = document.createRange();
      rg.selectNodeContents(l.firstChild); const r = rg.getClientRects()[0];
      return [r.y + r.height / 2, l.getBoundingClientRect().height];
    });
    assert.ok(h.h > 50 && row[1] > 30, `the words take two rows: ${JSON.stringify({ h, row })}`);
    assert.ok(mid.every(y => Math.abs(y - row[0]) <= 2), `Stop, dot and arrow ${mid.map(Math.round)} on the first row of words, at ${Math.round(row[0])}`);
    await answer(p).locator('.steps-wrap > .step-stop').tap();
    await phone.reply(/You stopped this reply/, 10000);
    assert.equal(await p.getAttribute('#send', 'aria-label'), 'Send message');
    assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await gate.drop(); app.model.script(null); await discussion(phone, false); await phone.close(); }
});

/* ================= touch targets ================= */
// The buttons people tap: those under a message, New chat, New project, the ⋯ and the name of a chat in the list, the
// tools of a block of code and of a document (its Download), and those of the canvas, each as [name, width, height]
// when it is shown.
const targets = (sel, p) => p.evaluate(sel => [...document.querySelectorAll(sel)].filter(b => b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden')
  .map(b => { const r = b.getBoundingClientRect(); return [b.getAttribute('aria-label') || b.textContent.trim().slice(0, 24), Math.round(r.width), Math.round(r.height)]; }), sel);
async function tapTargets(u, w) {
  const p = u.page;
  const id = await addChat('Touch targets', [['user', 'Show code'], ['assistant', 'Here:\n\n```js\nconsole.log(1)\n```\n\n```docx\n# A letter\n\nDear reader.\n```\n\nDone.']], u);
  await p.waitForSelector('#thread .msg-assistant .code-head button');
  const got = { acts: await targets('#thread .msg-actions .act', p), code: await targets('#thread .code-head button', p) };
  if (w < 820) { await p.click('#openSide'); await p.waitForFunction(() => !document.getElementById('app').classList.contains('side-closed')); await sleep(300); }
  got.rows = [...await targets('#chatList .chat-more', p), ...await targets('#chatList .chat-link', p)];
  got.side = await targets('#newChat, .list-head-row .icon-btn', p);
  if (w < 820) { await p.click('#backdrop', { position: { x: w - 10, y: 400 } }); await p.waitForFunction(() => document.getElementById('app').classList.contains('side-closed')); }
  await u.sl(id => { const sl = window.__sl, c = sl.chats.find(x => x.id === id);
    c.canvas = { title: 'Doc', kind: 'doc', lang: '', file: '', open: true, vi: 1, versions: [{ text: 'Text', at: Date.now(), note: 'Start' }, { text: 'Text and more', at: Date.now(), note: 'More' }] };
    sl.saveChats(); sl.renderAll(); }, id);
  await p.waitForSelector('#canvas .cv-foot button');
  got.canvas = await targets('#canvas .cv-head button, #canvas .cv-foot button', p);
  await p.click('#canvas [aria-label="Close the canvas"]');
  return got;
}
// On a phone (a finger, no mouse) each of them is at least 40 by 40 px (New chat is as wide as the sidebar); with a mouse
// they keep their sizes. (Before the
// test of the test hook below, which turns encryption on: a new page of the account would ask to unlock then.)
test('on a touch phone the buttons under a message, of a chat in the list, of code and of the canvas are at least 40px, and with a mouse they keep their sizes', async () => {
  // With a mouse: the heights of today (the row under a message 28, a block of code 26 and the Download of a document
  // 28, a chat 34 and its ⋯ 28, New project 26 and New chat 36, the canvas's versions 28 and its other tools 26, its send
  // button 34).
  const mouse = await tapTargets(ui, 1280), heights = l => [...new Set(l.map(([, , h]) => h))].sort((a, b) => a - b);
  assert.deepEqual({ acts: heights(mouse.acts), code: heights(mouse.code), rows: heights(mouse.rows), side: heights(mouse.side), canvas: heights(mouse.canvas) },
    { acts: [28], code: [26, 28], rows: [28, 34], side: [26, 36], canvas: [26, 28, 34] });
  assert.deepEqual(mouse.side.map(([n]) => (/^New (chat|project)/.exec(n) || [n])[0]).sort(), ['New chat', 'New project']);
  assert.ok(mouse.code.some(([n]) => n === 'Download Word file'), JSON.stringify(mouse.code));
  assert.ok(mouse.rows.filter(([n]) => n === 'Options for Touch targets').every(([, w, h]) => w === 28 && h === 28), JSON.stringify(mouse.rows));
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } });
  try {
    assert.equal(await phone.page.evaluate(() => matchMedia('(pointer:coarse)').matches), true);
    const got = await tapTargets(phone, 390);
    for (const k of Object.keys(got)) assert.ok(got[k].length, `no ${k} shown`);
    const small = Object.fromEntries(Object.entries(got).map(([k, l]) => [k, l.filter(([, w, h]) => w < 40 || h < 40)]));
    assert.deepEqual(small, { acts: [], code: [], rows: [], side: [], canvas: [] });
    assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await phone.close(); }
});

/* ================= the test hook ================= */

// window.__sl.chats is read anew each time: unlocking puts a new list of chats in place of the one there was.
test('the chats of the test hook are the chats of the page, also after locking and unlocking', async () => {
  const PASS = 'correct horse battery staple';
  await discussion(ui, false);
  await page.click('#newChat');
  const titles = () => ui.sl(() => window.__sl.chats.map(c => c.title).sort());
  const was = await titles();
  assert.ok(was.includes('Odd fences') && was.includes('One odd reply'), was.join(', '));
  // encryption on, then Lock now, then the passphrase
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
  await page.waitForSelector('#unlock[open]');
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
  await until('the chats back', async () => (await titles()).length === was.length);
  assert.deepEqual(await titles(), was);
  assert.equal(await ui.sl(() => window.__sl.chats === window.__sl.app.chats), true);
  // a chat made now is in the list of the hook too
  await ui.say('say: Answer after unlocking.'); await ui.reply(/Answer after unlocking/);
  assert.equal(await ui.sl(() => window.__sl.chats.some(c => c.id === window.__sl.app.currentId)), true);
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource|A message could not be drawn/.test(e)), []);
});
