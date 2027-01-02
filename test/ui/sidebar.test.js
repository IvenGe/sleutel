'use strict';
// The sidebar and the organisation of chats: new chats and their names, the order of the list, pinning, deleting,
// archiving, labels, search, projects, private chats, the mark for a new result, the menus of a chat and of a
// project, the sidebar on a wide and on a narrow screen, and the versions and branches of a conversation.
//
// Every test makes the chats it needs, with names of its own, and starts from the plain start screen (see plain),
// so that a test that fails does not take the tests after it along.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, other, phone, count = 0;
// What the pretend model calls a chat. Without an entry here it takes the word after "Answer for" in the first
// message: "say: Answer for Tulips" gives a chat called Tulips. A test can put another name, or an error, here
// for one first message.
const called = {};
function script(req) {
  if (req.stream) return req.said === 'count' ? { text: `Reply number ${++count}` } : undefined;      // a reply that is new every time
  const first = (/^User message:\n([^\n]*)/.exec(req.said) || [])[1];
  if (first === undefined) return;
  if (first in called) return typeof called[first] === 'string' ? { text: called[first] } : called[first];
  const m = /^(?:say|slow): Answer for ([^\n,]+)/.exec(first);
  return m ? { text: m[1] } : undefined;
}

before(async () => { app = await stack(); app.model.script(script); ui = await tab(); });
after(async () => { for (const u of [phone, other, ui]) if (u) await u.close(); if (app) await app.stop(); await done(); });
beforeEach(() => plain());

/* ================= what the tests share ================= */

// A tab of these tests. A page that is in view asks the server for news every 30 seconds and then draws itself
// again; a test that has a dialog open at that moment fails for a reason of its own (the last tests of this file
// are about that). So these tabs say that they are in the background, where the page asks nothing by itself, and
// the test decides when changes go to the server (sent, stored) and when news comes back (news).
const background = () => {
  Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
};
// Every toast the page shows, in order, also the same words twice: each one puts its words into #toast anew. toast()
// below takes only one shown after the toast it took last, so that a step which does the same thing twice (Delete,
// then Delete) waits for its own toast, not for the one still showing from the step before. A toast with buttons (Undo
// and Close message after a delete) has its words in .toast-text; those are what is kept.
const watchToasts = () => {
  const start = () => {
    const t = document.getElementById('toast'); if (!t || window.__toasts) return;
    window.__toasts = []; window.__toastsTaken = 0;
    new MutationObserver(rs => { if (rs.some(r => r.type === 'childList')) window.__toasts.push((t.querySelector('.toast-text') || t).textContent); }).observe(t, { childList: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
};
async function tab(options) {
  const u = await open(app, options);
  await u.ctx.addInitScript(background); await u.page.evaluate(background);
  await u.ctx.addInitScript(watchToasts); await u.page.evaluate(watchToasts);
  return u;
}
// A second device of the same person.
async function second() { if (!other) other = await tab(); return other; }

// Waits until see() gives something true, and gives that; says what it waited for when it never comes.
async function until(see, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(40); }
}
// The same for something on the page.
const seen = (u, what, fn, arg, ms = 15000) => u.page.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); });

// What the server has of this account: the chats, the ids of deleted chats, the projects and the settings, read as a
// device of Release 1 reads them (test/ui/sync-probe.js).
async function server() {
  const j = await probe.serverCopy(app);
  return { chats: j.chats.map(c => c.data), deleted: j.deleted.map(([id]) => id), projects: j.projects ? j.projects.data : [], settings: j.settings ? j.settings.data : {} };
}
// Sends the changes of the page to the server now, as a page does that goes to the background (otherwise it waits
// a second and a half), and waits until the server has what check looks for. Gives what the server has.
async function sent(check, what, u = ui) {
  await u.sl(() => { document.dispatchEvent(new Event('visibilitychange')); });
  return until(async () => { const s = await server(); return check(s) && s; }, `the server to have ${what}`);
}
// Fetches the news from the server now, as a page does when the network is back, and waits until the page has
// taken it in: the browser keeps where its last fetch ended (since), which is then at least where a pull from 0 ends
// now (the account's revision; today's server: its clock).
async function news(u = ui) {
  const now = await probe.cursorOf(app);
  await u.sl(() => { window.dispatchEvent(new Event('online')); });
  await seen(u, 'the news from the server', t => { const k = Object.keys(localStorage).find(k => /\.sync\.v1$/.test(k)); return !!k && (JSON.parse(localStorage.getItem(k)).since || 0) >= t; }, now);
}
// Both: the page and the server have the same again, and the page is at rest. Gives what the server has.
async function stored(check, what, u = ui) { const s = await sent(check, what, u); await news(u); return s; }
const api = (method, route, body) => fetch(app.url + 'api' + route, { method, headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify(body) });

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words = n => Array.from({ length: n }, (_, i) => 'word' + i).join(' ');
const asked = () => app.model.requests.filter(r => r.stream);                                                    // the conversations that went to the model
const namings = re => app.model.requests.filter(r => !r.stream && /^User message:/.test(r.said) && re.test(r.said));   // the requests for the name of a chat
const told = r => typeof r.body.system === 'string' ? r.body.system : (r.body.system || []).map(b => b.text).join('\n\n');   // what the model was told besides the conversation
const lines = r => r.body.messages.map(m => typeof m.content === 'string' ? m.content : m.content.map(b => b.text || '').join(''));

// The list is drawn and no draw waits: a search draws it 150 ms after the last key (ui/sidebar.js searchSoon), and
// #chatList says aria-busy="true" until then.
const listDrawn = (u = ui) => u.page.waitForSelector('#chatList[aria-busy="false"]', { state: 'attached' });
// Types this in the search box (fills it) and waits until the list shows what it finds.
async function search(text, u = ui) { await u.page.fill('#search', text); await listDrawn(u); }
// The sidebar as a person reads it: the names under each heading (Projects, Pinned, Chats, ...), from the top, once the
// list is drawn. The rows of the projects stand in a box of their own, which their heading folds (IMPROVE4 gui-7); All
// projects (n) under them is no project.
const sidebar = async (u = ui) => { await listDrawn(u); return u.page.evaluate(() => {
  const out = {}; let names = null;
  const nameOf = l => [...l.childNodes].filter(n => !(n.classList && (n.classList.contains('chat-tags') || n.classList.contains('chat-snip')))).map(n => n.textContent).join('');
  for (const e of document.querySelectorAll('#chatList > *, #chatList > .proj-rows > *')) {
    if (e.matches('.list-head-row, .list-head')) names = out[e.textContent.trim()] = [];
    else if (e.matches('.chat-item:not(.proj-more)') && names) names.push(e.querySelector('.chat-link') ? nameOf(e.querySelector('.chat-link')) : '(being renamed)');
  }
  return out;
}); };
// Changed on purpose (IMPROVE2, ideas-3): the general list has no heading Chats any more; its chats stand under the
// day they were last used on (ui/find.js groupChats). general gives them from the top, under whichever date headings:
// the chats a test makes are under Today, and under Yesterday too when the test runs over midnight.
const DATED = /^(Today|Yesterday|Previous (7|30) days|[A-Z][a-z]+ \d{4}|Older)$/;
const general = s => Object.entries(s).filter(([head]) => DATED.test(head)).flatMap(([, names]) => names);
// The names of all chats in the list, and everything in the list as text (names, labels, headings, buttons).
const listed = async (u = ui) => Object.entries(await sidebar(u)).filter(([head]) => head !== 'Projects').flatMap(([, names]) => names);
const whole = (u = ui) => u.page.evaluate(() => [...document.querySelectorAll('#chatList > :not(.proj-rows), #chatList > .proj-rows > *')].map(e => e.innerText.replace(/\s+/g, ' ').trim()));
const row = (name, u = ui) => u.page.locator('#chatList .chat-item').filter({ has: u.page.locator(`.chat-more[aria-label="Options for ${name}"]`) });
const link = (name, u = ui) => row(name, u).locator('.chat-link');
const chip = (text, u = ui) => u.page.locator('#chatList .label-chip').filter({ hasText: new RegExp('^' + esc(text) + '$') });
const top = (u = ui) => u.page.textContent('#topTitle');
const thread = (u = ui) => u.page.innerText('#thread');
const home = async (u = ui) => /\bis-home\b/.test(await u.page.getAttribute('#main', 'class'));
const pills = (u = ui) => u.page.locator('#modes .pill .pill-text').allInnerTexts();
const focused = (u = ui) => u.page.evaluate(() => { const e = document.activeElement; return e.closest('.menu') ? e.querySelector('span').firstChild.textContent : e.id || e.getAttribute('aria-label'); });

// The entries of the menu that is open: the label of every button, without what stands to the right of it.
const entries = (u = ui) => u.page.locator('.menu button').evaluateAll(bs => bs.map(b => b.querySelector('span').firstChild.textContent.trim()));
async function choose(label, u = ui) {
  const all = await entries(u), i = all.indexOf(label);
  assert.ok(i >= 0, `the menu has no "${label}", it has: ${all.join(', ') || 'nothing'}`);
  await u.page.locator('.menu button').nth(i).click();
}
// Opens the menu of a chat or a project in the sidebar (the ⋯ that shows when the row is pointed at), and
// chooses an entry when one is given.
async function menu(name, entry, u = ui) {
  const r = row(name, u);
  await r.hover(); await r.locator('.chat-more').click(); await u.page.waitForSelector('.menu');
  if (entry) await choose(entry, u);
}
const toast = (re, u = ui) => seen(u, `the message ${re}`, ([s, f]) => {
  const at = window.__toasts.findIndex((words, i) => i >= window.__toastsTaken && new RegExp(s, f).test(words));
  if (at < 0) return false;
  window.__toastsTaken = at + 1; return true;
}, [re.source, re.flags]);
// The buttons of the toast after a delete: Undo puts back what was deleted, Close message makes the delete.
const undo = (u = ui) => u.page.click('#toast .toast-undo');
const closeToast = (u = ui) => u.page.click('#toast .toast-x');
// The question the page asks before it throws something away: title, text and the button that goes ahead.
async function question(u = ui) {
  await u.page.waitForSelector('#confirm[open]');
  return u.page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
}
// The reply has ended: the last message is an answer with its buttons under it, which come when it is complete.
const ended = (u = ui) => seen(u, 'the end of the reply', () => { const m = document.querySelector('#thread > :last-child'); return !!m && m.matches('.msg-assistant') && !!m.querySelector('.msg-actions'); }, null, 30000);
// The chat that is open has this name (the name comes from the model, after the first reply has ended).
const titled = (name, u = ui) => seen(u, `the chat to be called "${name}"`, n => { const t = document.getElementById('topTitle').textContent; return t === n || t.endsWith(' / ' + n); }, name);
// Types a message and sends it with Enter, which leaves the cursor in the message box.
async function say(text, u = ui) { await u.page.fill('#input', text); await u.page.press('#input', 'Enter'); }
// The start screen as New chat leaves it: no chat open, the next chat not a private one and not in a project that
// was chosen for that chat alone.
const fresh = (u = ui) => u.page.evaluate(() => {
  const $ = id => document.getElementById(id), q = sel => document.querySelector(sel);
  return $('main').classList.contains('is-home') && $('privBtn').getAttribute('aria-pressed') === 'false' && (!q('#modes .pill') || !!q('#chatList .chat-link[title="Show all chats"]'));
});
// A new chat with one message and its reply, called name. In a project when that project is chosen in the sidebar.
async function chat(name, u = ui) { if (!(await fresh(u))) await u.page.click('#newChat'); await say(`say: Answer for ${name}`, u); await titled(name, u); }
// One more message in the chat that is open, and its whole reply.
async function ask(text, u = ui) { await say(text, u); await ended(u); return u.last(); }
// Labels for a chat, through its menu; an empty text takes them away.
async function label(name, text, u = ui) { await menu(name, 'Labels', u); await u.page.fill('#ed-labels', text); await u.page.click('#edSave'); }
// Types a / command in the message box and chooses it with Enter, also right after the cursor came back to the box.
async function command(name, u = ui) {
  await u.page.fill('#input', '/' + name);
  assert.deepEqual(await u.page.locator('#slash [role=option] b').allInnerTexts(), ['/' + name]);
  await u.page.press('#input', 'Enter');
}
// A copy of the chat that is open, made with "Branch from here" under its last reply.
async function copy(u = ui) { const reply = u.page.locator('.msg-assistant').last(); await reply.hover(); await reply.locator('[aria-label="Branch from here"]').click(); }
// A project, made with the + next to "Projects", unless it is there already.
async function project(name, instructions = '', u = ui) {
  if ((await sidebar(u)).Projects.includes(name)) return;
  await u.page.click('[aria-label="New project"]');
  await u.page.fill('#ed-name', name); await u.page.fill('#ed-instructions', instructions); await u.page.click('#edSave');
  await row(name, u).waitFor();
}
// Keeps the answer to the page's request for a name back until release() is called, as a slow service would.
async function holdName(u = ui) {
  let go; const wait = new Promise(r => { go = r; });
  const held = async route => { if (!/"stream":true/.test(route.request().postData() || '')) await wait; await route.continue().catch(() => {}); };
  await u.page.route('**/anthropic/v1/messages', held);
  return { release: async () => { go(); await u.page.unroute('**/anthropic/v1/messages', held); } };
}
// The sidebar slides: it is open when all of it is in view, closed when all of it is out of view.
const side = (state, u = ui) => seen(u, `the sidebar to be ${state}`, s => { const r = document.getElementById('side').getBoundingClientRect(); return s === 'open' ? r.left >= -0.5 : r.right <= 0.5; }, state);
const dimmed = (u = ui) => u.page.evaluate(() => getComputedStyle(document.getElementById('backdrop')).display !== 'none');

// The start of every test: nothing open, the start screen, the whole list (no search, no label or project chosen,
// archived chats folded away), no reply being written.
async function plain(u = ui) {
  const s = await u.page.evaluate(() => {
    const $ = id => document.getElementById(id), q = sel => document.querySelector(sel);
    return { open: !!q('dialog[open], .menu'), rename: !!q('.chat-rename'), closed: $('app').classList.contains('side-closed'),
      start: $('main').classList.contains('is-home') && !$('topTitle').textContent && $('privBtn').getAttribute('aria-pressed') === 'false' && !q('#modes .pill') && !$('input').value && $('send').getAttribute('aria-label') === 'Send message',
      search: $('search').value, label: !!q('#chatList .label-chip.is-on'), project: !!q('#chatList .chat-link[title="Show all chats"]'), archive: (q('#chatList .archive-toggle') || {}).textContent === 'Hide archived chats' };
  });
  if (s.open) await u.page.keyboard.press('Escape');
  if (s.rename) await u.page.press('.chat-rename', 'Escape');
  if (s.closed) { await u.page.click('#openSide'); await side('open', u); }
  if (!s.start) {
    await u.page.click('#newChat'); await u.page.fill('#input', '');
    if (await u.page.getAttribute('#send', 'aria-label') === 'Stop reply') { await u.page.click('#send'); await seen(u, 'the reply of an earlier test to stop', () => document.getElementById('send').getAttribute('aria-label') === 'Send message'); }
  }
  if (s.search) await search('', u);
  if (s.label) await u.page.click('#chatList .label-chip.is-on');
  if (s.project) await u.page.click('#chatList .chat-link[title="Show all chats"]');
  if (s.archive) await u.page.click('#chatList .archive-toggle');
}

/* ================= a new chat, and from one chat to another ================= */

test('an account without chats says from the first moment that chats are kept on the other devices as well', async () => {
  assert.equal(await ui.page.locator('#chatList .list-empty').last().innerText(), 'No chats yet. Conversations you start are kept here and on your other devices.');
});

test('an account without chats says what the list is for', async () => {
  await ui.page.click('#newChat');                                  // draws the list again: see the test before this one
  assert.deepEqual(await sidebar(), { Projects: [] });
  assert.deepEqual(await ui.page.locator('#chatList .list-empty').allInnerTexts(), ['Group chats that share instructions.', 'No chats yet. Conversations you start are kept here and on your other devices.']);
  assert.ok(await home()); assert.equal(await top(), ''); assert.equal(await ui.page.title(), 'Sleutel');
});

test('a new chat is in the list under the start of its first message until the model has named it', async () => {
  const first = 'say: Answer for Apples, the first chat of them all, and with a first message too long for a name', cut = first.slice(0, 48), name = await holdName();
  try {
    await say(first); await ended();
    assert.equal(general(await sidebar())[0], cut);
    assert.match(await row(cut).getAttribute('class'), /\bis-active\b/);
    assert.equal(await top(), cut); assert.equal(await ui.page.title(), cut + ' – Sleutel');
  } finally { await name.release(); }
  await titled('Apples');
  const names = await listed();
  assert.equal(names[0], 'Apples'); assert.ok(!names.includes(cut));
  assert.equal(await ui.page.title(), 'Apples – Sleutel');
});

test('choosing a chat in the list shows that conversation', async () => {
  await chat('Pears'); await chat('Plums');
  await link('Pears').click();
  assert.match(await thread(), /Answer for Pears/); assert.doesNotMatch(await thread(), /Plums/);
  assert.equal(await top(), 'Pears');
  assert.deepEqual(await ui.page.locator('#chatList .chat-item.is-active').allInnerTexts(), ['Pears']);
  assert.equal(await focused(), 'input');
});

test('New chat goes back to the start screen and leaves the chats in the list', async () => {
  await chat('Quinces');
  await ui.page.click('#newChat');
  assert.ok(await home()); assert.equal(await ui.page.locator('#thread > *').count(), 0);
  assert.equal(await top(), ''); assert.equal(await ui.page.title(), 'Sleutel');
  assert.equal(await ui.page.locator('#chatList .chat-item.is-active').count(), 0);
  assert.ok((await listed()).includes('Quinces'));
  await link('Quinces').click(); assert.ok(!(await home()));
  await ui.page.keyboard.press('Control+Shift+O');                  // the same from the keyboard
  assert.ok(await home()); assert.equal(await top(), '');
});

test('a reply is written to its end while another chat is open', async () => {
  await chat('Damsons');
  await ui.page.click('#newChat'); await say('slow: Answer for Sloes, one two three');
  await seen(ui, 'the first words of the reply', () => /Answer/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''));
  await link('Damsons').click();
  assert.match(await thread(), /Answer for Damsons/); assert.doesNotMatch(await thread(), /Sloes/);
  await link('Sloes').waitFor();                                    // it has its name: the reply has ended
  assert.equal(await top(), 'Damsons');
  await link('Sloes').click();
  assert.match(await ui.last(), /Answer for Sloes, one two three/);
});

/* ================= the name of a chat ================= */

test('the model is asked for a name once: the small model gets the first message and the start of the reply', async () => {
  const was = await ui.sl(() => window.__sl.S.model);
  await ui.use('anthropic', 'claude-sonnet-5');
  try {
    await chat('Tulips');
    const name = namings(/Tulips/);
    assert.equal(name.length, 1); assert.equal(name[0].provider, 'anthropic');
    assert.deepEqual(name[0].body, { model: 'claude-haiku-5-5', max_tokens: 30,
      system: 'You name conversations. Reply with a title of 2 to 6 words in the same language as the user message. No quotes, no final punctuation, nothing else.',
      messages: [{ role: 'user', content: 'User message:\nsay: Answer for Tulips\n\nStart of the reply:\nAnswer for Tulips\n\nTitle:' }] });
    assert.equal(asked().pop().body.model, 'claude-sonnet-5');
    await ask('say: More about tulips'); await ask('say: And still more');   // by now a second request for a name would have been seen
    assert.equal(namings(/Tulips/i).length, 1);
    assert.equal(await top(), 'Tulips');
  } finally { await ui.use('anthropic', was); }
});

test('a name from the model loses its quotes and its full stop, and is cut at 70 characters', async () => {
  const long = 'A name that goes on and on, much longer than a title in a list should ever be allowed to be';
  called['say: Hello, name me'] = '“Greeting the model.”'; called['say: Hello, name me at length'] = long;
  await say('say: Hello, name me'); await titled('Greeting the model');
  await ui.page.click('#newChat'); await say('say: Hello, name me at length'); await titled(long.slice(0, 70));
});

test('a chat keeps the start of its first message when the model has no name for it', async () => {
  called['say: Hello, nameless one'] = { error: { status: 500, message: 'No name today.' } };
  await say('say: Hello, nameless one'); await ended();
  await ask('say: Once more');                                      // by now the answer to the request for a name has come and gone
  assert.equal(await top(), 'say: Hello, nameless one');
  assert.equal(namings(/nameless/).length, 1);
});

test('with "Name chats automatically" off, a chat keeps the start of its first message and the model is not asked', async () => {
  await ui.page.click('#openSettings'); await ui.page.click('#tab-general');
  await ui.page.uncheck('#fTitles');                                // saved the moment it changes; Done only closes
  await ui.page.waitForFunction(() => window.__sl.S.autoTitle === false);
  await ui.page.click('#setSave'); await ui.page.waitForFunction(() => !document.getElementById('settings').open);
  try {
    const first = 'say: Answer for Nobody, because names are switched off now';
    await say(first); await ended(); await ask('say: Once more');
    assert.equal(await top(), first.slice(0, 48));
    assert.ok((await listed()).includes(first.slice(0, 48)));
    assert.equal(namings(/Nobody/).length, 0);
  } finally { await ui.sl(() => { window.__sl.S.autoTitle = true; window.__sl.saveSettings(); }); }
});

test('a chat is renamed from its menu: the old name is selected, Enter keeps the new one', async () => {
  await chat('Cherries');
  await menu('Cherries', 'Rename');
  const box = ui.page.locator('#chatList input.chat-rename');
  assert.equal(await box.inputValue(), 'Cherries'); assert.equal(await box.getAttribute('aria-label'), 'Chat name');
  await seen(ui, 'the old name to be selected, ready to be typed over', () => { const i = document.querySelector('.chat-rename'); return document.activeElement === i && i.selectionStart === 0 && i.selectionEnd === i.value.length; });
  await ui.page.keyboard.type('Morello cherries'); await ui.page.keyboard.press('Enter');
  const names = await listed();
  assert.ok(names.includes('Morello cherries') && !names.includes('Cherries'), names.join(', '));
  assert.equal(await top(), 'Morello cherries'); assert.equal(await ui.page.title(), 'Morello cherries – Sleutel');
  await stored(s => s.chats.some(c => c.title === 'Morello cherries'), 'the new name');
});

test('Escape and an empty name leave the name as it was; a click elsewhere keeps the new one', async () => {
  await chat('Lychees');
  await menu('Lychees', 'Rename'); await ui.page.fill('.chat-rename', 'Something else'); await ui.page.press('.chat-rename', 'Escape');
  assert.equal(await ui.page.locator('.chat-rename').count(), 0); assert.ok((await listed()).includes('Lychees'));
  await menu('Lychees', 'Rename'); await ui.page.fill('.chat-rename', '   '); await ui.page.press('.chat-rename', 'Enter');
  assert.equal(await ui.page.locator('.chat-rename').count(), 0); assert.ok((await listed()).includes('Lychees'));
  await menu('Lychees', 'Rename'); await ui.page.fill('.chat-rename', 'Rambutans'); await ui.page.click('#input');
  assert.ok((await listed()).includes('Rambutans')); assert.equal(await top(), 'Rambutans');
});

test('a chat that was renamed by hand is not renamed by the model later', async () => {
  const first = 'fail: 500 No answer for Mangoes yet';
  await say(first); await ended();                               // no reply, so nothing to name the chat after yet
  await menu(first, 'Rename'); await ui.page.fill('.chat-rename', 'My mangoes'); await ui.page.press('.chat-rename', 'Enter');
  await ask('say: Answer for Mangoes'); await ask('say: Once more');
  assert.equal(await top(), 'My mangoes');
  assert.equal(namings(/Mangoes/).length, 0);
});

test('a chat whose first reply failed gets its name after the first reply that worked', async () => {
  called['fail: 500 No answer for Papayas yet'] = 'Papayas at last';
  await say('fail: 500 No answer for Papayas yet'); await ended();
  await say('say: Answer for Papayas'); await titled('Papayas at last');
});

test('a name given by hand while the model was still thinking of one is kept', async () => {
  const first = 'say: Answer for Peaches', name = await holdName();
  try {
    await say(first); await ended();
    await menu(first, 'Rename'); await ui.page.fill('.chat-rename', 'My peaches'); await ui.page.press('.chat-rename', 'Enter');
  } finally { await name.release(); }
  await ask('say: Once more');                                      // by now the name from the model has come
  assert.equal(await top(), 'My peaches');
});

test('a name that comes with a second line loses its quotes and its full stop as well', async () => {
  const first = 'say: Hello, name me in two lines';
  called[first] = '"Garden plans."\nThis name is about a garden.';
  await say(first); await seen(ui, 'a name from the model', f => document.getElementById('topTitle').textContent !== f, first);
  assert.equal(await top(), 'Garden plans');
});

/* ================= the order of the list, and pinning ================= */

test('the chat that was used last is on top; looking at a chat or renaming it does not move it', async () => {
  const order = async () => general(await sidebar()).filter(n => /^(Alder|Birch|Cedar|Birch tree)$/.test(n));
  for (const n of ['Alder', 'Birch', 'Cedar']) await chat(n);
  assert.deepEqual(await order(), ['Cedar', 'Birch', 'Alder']);
  await link('Alder').click();
  assert.deepEqual(await order(), ['Cedar', 'Birch', 'Alder']);
  await ask('say: More about alders');
  assert.deepEqual(await order(), ['Alder', 'Cedar', 'Birch']);
  await menu('Birch', 'Rename'); await ui.page.fill('.chat-rename', 'Birch tree'); await ui.page.press('.chat-rename', 'Enter');
  assert.deepEqual(await order(), ['Alder', 'Cedar', 'Birch tree']);
});

test('a pinned chat stays on top under Pinned, whatever is used after it', async () => {
  const mine = l => (l || []).filter(n => ['Daisy', 'Erica', 'Fern'].includes(n));
  for (const n of ['Daisy', 'Erica', 'Fern']) await chat(n);
  await menu('Daisy', 'Pin');
  let s = await sidebar();
  assert.deepEqual(mine(s.Pinned), ['Daisy']); assert.deepEqual(mine(general(s)), ['Fern', 'Erica']);
  assert.deepEqual(Object.keys(s), ['Projects', 'Pinned', 'Today']);               // changed on purpose: Today, not Chats
  await link('Erica').click(); await ask('say: More about erica');
  s = await sidebar();
  assert.deepEqual(mine(s.Pinned), ['Daisy']); assert.deepEqual(mine(general(s)), ['Erica', 'Fern']);
  await menu('Fern', 'Pin');
  assert.deepEqual(mine((await sidebar()).Pinned), ['Fern', 'Daisy']);          // among the pinned chats too: the one used last first
  await stored(on => ['Daisy', 'Fern'].every(n => on.chats.some(c => c.title === n && c.pinned)), 'the two pins');
  await menu('Daisy'); assert.equal((await entries())[0], 'Unpin'); await choose('Unpin');
  s = await sidebar();
  assert.deepEqual(mine(s.Pinned), ['Fern']); assert.deepEqual(mine(general(s)), ['Erica', 'Daisy']);
  await menu('Fern', 'Unpin');
});

/* ================= deleting a chat ================= */

// Changed on purpose (UX-FEATURES): Delete no longer asks first. The chat goes at once and the toast offers Undo, in place
// of the question's Cancel (and Ctrl+Z in place of its Escape); the toast never takes the focus, so that Enter by accident
// does nothing there either. Undo keeps the chat, open again.
test('deleting a chat goes at once with Undo; Undo and Ctrl+Z keep the chat', async () => {
  await chat('Grapes');
  await menu('Grapes', 'Delete'); await toast(/^Chat deleted$/);
  assert.equal(await ui.page.locator('#confirm[open]').count(), 0, 'no question');
  assert.ok(!(await listed()).includes('Grapes'));
  assert.equal(await ui.page.evaluate(() => document.getElementById('toast').contains(document.activeElement)), false);
  await undo();
  assert.ok((await listed()).includes('Grapes')); assert.match(await thread(), /Answer for Grapes/);
  await menu('Grapes', 'Delete'); await toast(/^Chat deleted$/);
  await ui.page.keyboard.press('Control+z');
  assert.ok((await listed()).includes('Grapes')); assert.match(await thread(), /Answer for Grapes/);
});

test('a deleted chat is gone from the list and from the server, and the start screen is back', async () => {
  await chat('Guavas');
  const id = await ui.sl(() => window.__sl.current().id);
  await stored(s => s.chats.some(c => c.id === id), 'the chat');
  await menu('Guavas', 'Delete'); await toast(/^Chat deleted$/); await closeToast();            // Close makes the delete (it asked before)
  assert.ok(!(await listed()).includes('Guavas'));
  assert.ok(await home()); assert.equal(await ui.page.locator('#thread > *').count(), 0);
  assert.equal(await top(), ''); assert.equal(await ui.page.title(), 'Sleutel');
  const s = await stored(on => on.deleted.includes(id), 'the deletion');
  assert.ok(!s.chats.some(c => c.id === id));
});

test('deleting a chat that is not open leaves the open chat as it is', async () => {
  await chat('Hazel'); await chat('Holly');
  await menu('Hazel', 'Delete'); await toast(/^Chat deleted$/); await closeToast();             // no question: the toast with Undo
  assert.ok(!(await listed()).includes('Hazel'));
  assert.equal(await top(), 'Holly'); assert.match(await thread(), /Answer for Holly/);
  assert.deepEqual(await ui.page.locator('#chatList .chat-item.is-active').allInnerTexts(), ['Holly']);
});

test('a chat that is deleted while its reply is being written does not come back', async () => {
  const first = 'slow: Answer for Icebergs ' + words(40);
  await say(first);
  await seen(ui, 'the first words of the reply', () => /Answer for Icebergs/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''));
  await menu(first.slice(0, 48), 'Delete'); await toast(/^Chat deleted$/); await closeToast();  // no question: Close makes the delete
  assert.ok(await home());
  await chat('Jasmine');                                            // time enough for what was left of the reply to arrive
  assert.ok(!(await listed()).some(n => /Icebergs/.test(n)));
  const s = await stored(on => on.chats.some(c => c.title === 'Jasmine'), 'the chat after it');
  assert.ok(!s.chats.some(c => /Icebergs/.test(c.title)));
});

test('after a chat was deleted while its reply was being written, the send button sends again', async () => {
  const first = 'slow: Answer for Kelp ' + words(40);
  await say(first);
  await seen(ui, 'the first words of the reply', () => /Answer for Kelp/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''));
  await menu(first.slice(0, 48), 'Delete'); await toast(/^Chat deleted$/); await closeToast();  // no question: Close makes the delete
  await seen(ui, 'the send button to be a send button again', () => document.getElementById('send').getAttribute('aria-label') === 'Send message', null, 500);
});

test('a chat deleted on one device disappears from the other, also when it was open there', async () => {
  await chat('Lotus');
  const id = await ui.sl(() => window.__sl.current().id), o = await second();
  await stored(s => s.chats.some(c => c.id === id), 'the chat');
  await news(o); await link('Lotus', o).click();
  assert.match(await thread(o), /Answer for Lotus/);
  await menu('Lotus', 'Delete'); await toast(/^Chat deleted$/); await closeToast();           // no question: Close makes the delete
  await stored(s => s.deleted.includes(id), 'the deletion');
  await news(o);
  assert.ok(!(await listed(o)).includes('Lotus')); assert.ok(await home(o));
});

/* ================= the archive ================= */

test('an archived chat leaves the list and the screen, and is kept under Archived chats', async () => {
  await chat('Moss');
  await menu('Moss', 'Pin'); await menu('Moss', 'Archive');
  await toast(/^Chat archived\. Find it under Archived chats or by searching\.$/);
  assert.ok(!(await listed()).includes('Moss')); assert.ok(await home());
  const toggle = ui.page.locator('#chatList .archive-toggle');
  assert.match(await toggle.innerText(), /^Archived chats \(\d+\)$/);
  await toggle.click();
  assert.equal(await toggle.innerText(), 'Hide archived chats');
  assert.ok((await sidebar()).Archived.includes('Moss'));
  await stored(s => s.chats.some(c => c.title === 'Moss' && c.archived && !c.pinned), 'the archived chat, no longer pinned');
  await link('Moss').click();
  assert.match(await thread(), /Answer for Moss/);
  // Move to project after Labels since IMPROVE3 (note 20), on purpose.
  await menu('Moss'); assert.deepEqual((await entries()).slice(0, 5), ['Pin', 'Rename', 'Labels', 'Move to project', 'Move out of archive']);
  await choose('Move out of archive'); await toast(/^Chat back in the list$/);
  const s = await sidebar();
  assert.ok(general(s).includes('Moss')); assert.ok(!(s.Archived || []).includes('Moss')); assert.ok(!(s.Pinned || []).includes('Moss'));
});

test('an archived chat is still found by searching, and marked as archived', async () => {
  await chat('Nettle'); await chat('Nightshade'); await menu('Nettle', 'Archive');
  assert.equal(await top(), 'Nightshade');                          // the chat that is open stays open
  await search('nettle');
  assert.deepEqual((await sidebar())['1 result'], ['Nettle']);
  assert.equal(await link('Nettle').getAttribute('title'), 'Nettle (archived)');
});

/* ================= labels ================= */

test('labels are given from the menu, tidied, and shown with the chat and above the list', async () => {
  await chat('Olives');
  await menu('Olives', 'Labels');
  assert.equal(await ui.page.innerText('#edTitle'), 'Labels'); assert.equal(await ui.page.innerText('#edSave'), 'Save labels');
  assert.equal(await ui.page.innerText('#edBody label'), 'Labels for “Olives”');
  await ui.page.fill('#ed-labels', 'Food, #Green Things; food ,, '); await ui.page.click('#edSave');
  assert.equal(await link('Olives').locator('.chat-tags').innerText(), '#food #green-things');
  const chips = await ui.page.locator('#chatList .label-chip').allInnerTexts();
  assert.ok(chips.includes('#food') && chips.includes('#green-things'), chips.join(' '));
  assert.deepEqual(chips, [...chips].sort((a, b) => a.localeCompare(b)));
  await menu('Olives');
  // Labels opens a dialog, so it has no arrow; the labels of the chat are its second line.
  const line = ui.page.locator('.menu button').nth(2);
  assert.deepEqual(await line.evaluate(b => [b.querySelector('span').firstChild.textContent, b.querySelector('.menu-sub').textContent, b.getAttribute('aria-haspopup'), !!b.querySelector('.right')]),
    ['Labels', 'food, green-things', 'dialog', false]);
  await choose('Labels');
  assert.equal(await ui.page.inputValue('#ed-labels'), 'food, green-things');
  await ui.page.fill('#ed-labels', Array.from({ length: 14 }, (_, i) => 'l' + i).join(',')); await ui.page.click('#edSave');   // no more than twelve
  assert.equal(await link('Olives').locator('.chat-tags').innerText(), Array.from({ length: 12 }, (_, i) => '#l' + i).join(' '));
  await stored(s => s.chats.some(c => c.title === 'Olives' && (c.labels || []).length === 12), 'the labels');
  await label('Olives', '');
  await menu('Olives');
  assert.equal(await ui.page.locator('.menu button').nth(2).locator('.menu-sub').count(), 0, 'a chat without labels has no second line under Labels');
  await ui.page.keyboard.press('Escape');
});

test('choosing a label above the list shows only the chats with that label', async () => {
  await chat('Peas'); await label('Peas', 'veg, pod'); await chat('Parsnips'); await label('Parsnips', 'veg'); await chat('Pebbles');
  await chip('#veg').click();
  let s = await sidebar();
  assert.deepEqual(s['#veg'], ['Parsnips', 'Peas']); assert.deepEqual(general(s), []);
  assert.match(await chip('#veg').getAttribute('class'), /\bis-on\b/);
  await chip('#pod').click();                                       // another label takes its place
  s = await sidebar();
  assert.deepEqual(s['#pod'], ['Peas']); assert.equal(s['#veg'], undefined);
  await chip('#pod').click();                                       // the same label once more: all chats again
  s = await sidebar();
  assert.ok(['Peas', 'Parsnips', 'Pebbles'].every(n => general(s).includes(n)), general(s).join(', '));
});

test('a label that no chat has any more leaves the row above the list, and the whole list is back', async () => {
  await chat('Radish'); await label('Radish', 'rare');
  await chip('#rare').click();
  assert.deepEqual((await sidebar())['#rare'], ['Radish']);
  await label('Radish', '');
  assert.equal(await chip('#rare').count(), 0); assert.equal(await link('Radish').locator('.chat-tags').count(), 0);
  assert.ok(general(await sidebar()).includes('Radish'));
  await stored(s => s.chats.some(c => c.title === 'Radish' && !('labels' in c)), 'the chat without labels');
});

/* ================= search ================= */

test('search finds chats by a word in their name and marks it; an empty box brings the list back', async () => {
  await chat('Saffron threads'); await chat('Sage');
  await search('saff');
  const s = await sidebar();
  assert.deepEqual(s['1 result'], ['Saffron threads']); assert.deepEqual(general(s), []);
  assert.deepEqual(await link('Saffron threads').locator('.chat-title mark').allInnerTexts(), ['Saff']);
  await search('');
  const names = await listed();
  assert.ok(names.includes('Saffron threads') && names.includes('Sage'), names.join(', '));
});

test('search finds chats by words in their messages and shows the place, whatever the capitals and accents', async () => {
  await say('say: Answer for Recipes, the crème brûlée needs a blowtorch'); await titled('Recipes');
  await search('blowtorch');
  assert.deepEqual((await sidebar())['1 result'], ['Recipes']);
  const place = link('Recipes').locator('.chat-snip');
  assert.match(await place.innerText(), /^….* the crème brûlée needs a blowtorch$/);
  assert.deepEqual(await place.locator('mark').allInnerTexts(), ['blowtorch']);
  await search('CREME Brulee');
  assert.deepEqual((await sidebar())['1 result'], ['Recipes']);
  assert.deepEqual(await place.locator('mark').allInnerTexts(), ['crème', 'brûlée']);
});

test('every word of a search has to be there, in the name or in a message', async () => {
  await say('say: Answer for Timetable, the ferry leaves at noon'); await titled('Timetable');
  await search('timetable ferry');
  assert.deepEqual((await sidebar())['1 result'], ['Timetable']);
  await search('timetable helicopter');
  assert.deepEqual(Object.keys(await sidebar()), ['Projects']);
  assert.equal(await ui.page.locator('#chatList .list-empty').last().innerText(), 'No chats match “timetable helicopter”.');
});

test('chats with the word in their name come before chats that only mention it', async () => {
  await chat('Umbrella stand');
  await ui.page.click('#newChat'); await say('say: Answer for Weather, take an umbrella'); await titled('Weather');
  await ask('say: And again: an umbrella, an umbrella');            // used last, and the word is there more often
  await search('umbrella');
  assert.deepEqual((await sidebar())['2 results'], ['Umbrella stand', 'Weather']);
});

test('names and messages are shown as text in the results, never as HTML', async () => {
  await say('say: Answer for Markup, with <b>bold</b> and <u>lines</u> inside'); await titled('Markup');
  await menu('Markup', 'Rename'); await ui.page.fill('.chat-rename', '<i>Markup</i> & more'); await ui.page.press('.chat-rename', 'Enter');
  assert.ok((await listed()).includes('<i>Markup</i> & more')); assert.equal(await top(), '<i>Markup</i> & more');
  await search('markup inside');
  const found = ui.page.locator('#chatList .chat-item .chat-link').last();
  assert.equal(await found.locator('.chat-title').innerText(), '<i>Markup</i> & more');
  assert.match(await found.locator('.chat-snip').innerText(), /with <b>bold<\/b> and <u>lines<\/u> inside/);
  assert.equal(await found.locator('i, b, u').count(), 0);
});

test('search marks the word that was found, also in Korean and when an accent is a character of its own', async () => {
  await say('say: Answer for Seoul, 서울 여행 계획 for next year'); await titled('Seoul');
  await ui.page.click('#newChat'); await say('say: Answer for Cafe, we met Ame\u0301lie at the station'); await titled('Cafe');
  await search('여행');
  assert.deepEqual(await link('Seoul').locator('.chat-snip mark').allInnerTexts(), ['여행']);
  await search('amelie');
  assert.deepEqual(await link('Cafe').locator('.chat-snip mark').allInnerTexts(), ['Ame\u0301lie']);
});

test('#label in the search box finds the chats with that label, also by its first letters', async () => {
  await chat('Vines'); await label('Vines', 'climber'); await chat('Violets');
  await search('#clim');
  assert.deepEqual((await sidebar())['1 result'], ['Vines']);
  await search('#climber vines');
  assert.deepEqual((await sidebar())['1 result'], ['Vines']);
  await search('#climber violets');
  assert.equal(await ui.page.locator('#chatList .list-empty').last().innerText(), 'No chats match “#climber violets”.');
});

/* ================= projects ================= */

test('a project needs a name; a new project is in the list above the chats', async () => {
  await ui.page.click('[aria-label="New project"]');
  assert.equal(await ui.page.innerText('#edTitle'), 'New project'); assert.equal(await ui.page.innerText('#edSave'), 'Create project');
  assert.ok(await ui.page.isHidden('#edDelete'));
  await ui.page.click('#edSave');
  assert.equal(await ui.page.innerText('#edBody [role=alert]'), 'Give the project a name.');
  assert.equal(await ui.page.locator('#editor[open]').count(), 1);
  await ui.page.fill('#ed-name', 'Orchard'); await ui.page.fill('#ed-instructions', 'Always answer as a fruit grower.'); await ui.page.click('#edSave');
  await toast(/^Project saved$/);
  assert.ok((await sidebar()).Projects.includes('Orchard'));
  assert.ok(!(await ui.page.locator('#chatList .list-empty').allInnerTexts()).includes('Group chats that share instructions.'));
  const s = await stored(on => on.projects.some(p => p.name === 'Orchard'), 'the project');
  assert.equal(s.projects.find(p => p.name === 'Orchard').instructions, 'Always answer as a fruit grower.');
});

test('choosing a project shows only its chats, and a new chat goes into it', async () => {
  await project('Garden', 'Always answer as a gardener.'); await chat('Outsider');
  await link('Garden').click();
  assert.match(await row('Garden').getAttribute('class'), /\bis-active\b/);
  assert.equal(await link('Garden').getAttribute('title'), 'Show all chats');
  assert.deepEqual(Object.keys(await sidebar()), ['Projects']);
  assert.equal(await ui.page.locator('#chatList .list-empty').last().innerText(), 'No chats in Garden yet. Choose New chat to start one.');
  assert.ok(await home());                                          // the chat that was open is not in this project
  assert.deepEqual(await pills(), ['Garden']);
  await chat('Roses');
  assert.deepEqual((await sidebar())['Chats in Garden'], ['Roses']);
  assert.equal(await top(), 'Garden / Roses');
  await search('answer');                                           // the search looks in this project only, and says so
  assert.deepEqual((await sidebar())['1 result in Garden'], ['Roses']);
  await search('');
  await link('Garden').click();                                     // the project once more: all chats again
  const names = await listed();
  assert.ok(names.includes('Roses') && names.includes('Outsider'), names.join(', '));
  assert.equal(await link('Garden').getAttribute('title'), 'Show chats in Garden');
  await stored(s => { const p = s.projects.find(x => x.name === 'Garden'), c = s.chats.find(x => x.title === 'Roses'); return p && c && c.projectId === p.id; }, 'the chat in its project');
  await link('Garden').click();                                     // a chat of the project stays open when its project is chosen
  assert.equal(await top(), 'Garden / Roses');
});

test('the instructions of a project go to the model with every message, after the general instructions', async () => {
  await project('Greenhouse', 'Always answer as a gardener.');
  await ui.page.click('#openSettings'); await ui.page.click('#tab-personal');
  await ui.page.fill('#fSystem', 'Answer briefly.'); await ui.page.click('#setSave');      // Done saves what was typed and closes
  await ui.page.waitForFunction(() => window.__sl.S.system === 'Answer briefly.' && !document.getElementById('settings').open);
  try {
    await link('Greenhouse').click(); await chat('Tomatoes');
    const inside = told(asked().pop());
    assert.ok(inside.startsWith('Answer briefly.\n\n'), inside.slice(0, 200));
    assert.ok(inside.includes('\n\n# Project: Greenhouse\nAlways answer as a gardener.\n\n'), inside.slice(0, 400));
    await ask('say: And cucumbers?');
    assert.ok(told(asked().pop()).includes('\n\n# Project: Greenhouse\nAlways answer as a gardener.\n\n'));
    await link('Greenhouse').click(); await chat('Elsewhere');
    const outside = told(asked().pop());
    assert.ok(outside.startsWith('Answer briefly.')); assert.doesNotMatch(outside, /# Project:|gardener/);
  } finally { await ui.sl(() => { window.__sl.S.system = ''; window.__sl.saveSettings(); }); }
});

// Changed on purpose (IMPROVE4 gui-6): with a chat open the line of + reads Move to project, its last line New project…,
// the toast Moved to, and the cross of the pill is named Remove from.
test('a chat is put into a project from the + menu, and taken out again', async () => {
  await project('Shed'); await chat('Spades');
  await ui.page.click('#attach');
  const heads = await ui.page.locator('.menu .menu-head').allInnerTexts(), all = await entries();
  assert.equal(heads[0], 'Project'); assert.equal(all[all.indexOf('Move to project') - 1], 'Prompts and commands');   // Project is the group after the first one
  await choose('Move to project');
  const list = await entries();
  assert.equal(list[0], 'Back'); assert.equal(list[list.length - 1], 'New project…');
  assert.ok(list.includes('Shed') && !list.includes('Remove from project'), list.join(', '));
  assert.equal(await ui.page.innerText('.menu .menu-note'), 'Chats in a project share the project’s instructions.');
  await choose('Shed'); await toast(/^Moved to Shed$/);
  assert.equal(await top(), 'Shed / Spades'); assert.deepEqual(await pills(), ['Shed']);
  await stored(s => { const p = s.projects.find(x => x.name === 'Shed'), c = s.chats.find(x => x.title === 'Spades'); return p && c && c.projectId === p.id; }, 'the chat in the project');
  await ui.page.click('#attach'); await choose('Move to project');
  assert.equal(await ui.page.locator('.menu button').nth((await entries()).indexOf('Shed')).locator('.check').count(), 1);   // the project of this chat is ticked
  await choose('Remove from project'); await toast(/^Removed from Shed$/);
  assert.equal(await top(), 'Spades'); assert.deepEqual(await pills(), []);
  await ui.page.click('#attach'); await choose('Move to project'); await choose('Shed');
  await ui.page.click('#modes [aria-label="Remove from Shed"]');    // the cross next to the name of the project does the same
  assert.equal(await top(), 'Spades'); assert.deepEqual(await pills(), []);
  await stored(s => s.chats.some(c => c.title === 'Spades' && !c.projectId), 'the chat outside the project');
});

test('the project of the next chat can be chosen before its first message', async () => {
  await project('Pond');
  await ui.page.click('#attach'); await choose('Add to project'); await choose('Pond');
  await toast(/^Your next chat goes to Pond$/);
  assert.deepEqual(await pills(), ['Pond']);
  await say('say: Answer for Frogs'); await titled('Frogs');
  assert.equal(await top(), 'Pond / Frogs');
  await ui.page.click('#newChat'); await ui.page.click('#attach'); await choose('Add to project'); await choose('Pond');
  await ui.page.click('#newChat');                                  // New chat forgets a project that was chosen and not used
  assert.deepEqual(await pills(), []);
});

test('a new project can be made from the + menu, and the open chat goes into it at once', async () => {
  await chat('Herbs');
  await ui.page.click('#attach'); await choose('Move to project'); await choose('New project…');
  await ui.page.fill('#ed-name', 'Kitchen'); await ui.page.click('#edSave');
  await toast(/^Moved to Kitchen$/);
  assert.equal(await top(), 'Kitchen / Herbs'); assert.ok((await sidebar()).Projects.includes('Kitchen'));
});

test('the name and the instructions of a project can be changed', async () => {
  await project('Lawn', 'Talk about grass.'); await link('Lawn').click(); await chat('Mowing');
  await menu('Lawn', 'Edit name and instructions');
  assert.equal(await ui.page.innerText('#edTitle'), 'Edit project'); assert.equal(await ui.page.innerText('#edSave'), 'Save project');
  assert.ok(await ui.page.isVisible('#edDelete'));
  assert.equal(await ui.page.inputValue('#ed-name'), 'Lawn'); assert.equal(await ui.page.inputValue('#ed-instructions'), 'Talk about grass.');
  await ui.page.fill('#ed-name', 'Meadow'); await ui.page.fill('#ed-instructions', 'Talk about wild flowers.'); await ui.page.click('#edSave');
  await toast(/^Project saved$/);
  const s = await sidebar();
  assert.ok(s.Projects.includes('Meadow') && !s.Projects.includes('Lawn'), s.Projects.join(', '));
  assert.deepEqual(s['Chats in Meadow'], ['Mowing']);
  assert.equal(await top(), 'Meadow / Mowing');
  await ask('say: And now?');
  assert.ok(told(asked().pop()).includes('# Project: Meadow\nTalk about wild flowers.'));
});

// Changed on purpose (UX-FEATURES): Delete project no longer asks first; Undo in the toast keeps the project, as the
// question's Cancel did, and Close makes the delete.
test('deleting a project goes at once with Undo; its chats stay, in the general list', async () => {
  await project('Compost', 'Talk about worms.'); await link('Compost').click(); await chat('Peelings');
  await menu('Compost', 'Delete project'); await toast(/^Project deleted$/);
  assert.equal(await ui.page.locator('#confirm[open]').count(), 0, 'no question');
  await undo();
  assert.ok((await sidebar()).Projects.includes('Compost'));
  await menu('Compost', 'Delete project'); await toast(/^Project deleted$/); await closeToast();
  const s = await sidebar();
  assert.ok(!s.Projects.includes('Compost')); assert.ok(general(s).includes('Peelings'));   // the general list again (under Today)
  assert.equal(await top(), 'Peelings'); assert.deepEqual(await pills(), []);
  await ask('say: And now?');
  assert.doesNotMatch(told(asked().pop()), /# Project:|worms/);
  await stored(on => !on.projects.some(p => p.name === 'Compost') && on.chats.some(c => c.title === 'Peelings' && !c.projectId), 'the chat without its project');
});

test('a project can be deleted from the dialog that edits it as well', async () => {
  await project('Rockery');
  // No question (UX-FEATURES): the toast with Undo, and Close makes the delete.
  await menu('Rockery', 'Edit name and instructions'); await ui.page.click('#edDelete');
  await toast(/^Project deleted$/); await closeToast();
  assert.ok(!(await sidebar()).Projects.includes('Rockery'));
});

test('the menu of a project: its name and instructions, its files, deleting it', async () => {
  await project('Vineyard');
  await menu('Vineyard');
  assert.deepEqual(await entries(), ['Edit name and instructions', 'Project files', 'Delete project']);
  await choose('Project files');
  assert.equal(await ui.page.innerText('.menu .menu-head'), 'No files in Vineyard yet');
  assert.deepEqual(await entries(), ['Add files']);
});

/* ================= private chats ================= */

test('Private makes the next chat a private one, and can be turned off again', async () => {
  const b = ui.page.locator('#privBtn');
  assert.equal((await b.innerText()).trim(), 'Private'); assert.equal(await b.getAttribute('aria-pressed'), 'false');
  assert.equal(await b.getAttribute('title'), 'Start a chat that is not saved or synced');
  assert.ok(await ui.page.isHidden('#homeSub'));
  await b.click();
  assert.equal((await b.innerText()).trim(), 'Private on'); assert.equal(await b.getAttribute('aria-pressed'), 'true');
  assert.equal(await b.getAttribute('title'), 'Turn off: the next chat is saved as usual');
  assert.equal(await ui.page.innerText('#greetText'), 'Private chat');
  assert.equal(await ui.page.innerText('#homeSub'), 'This chat is not saved in your history and is not synced to your other devices. It is gone as soon as you leave it.');
  await b.click();
  assert.notEqual(await ui.page.innerText('#greetText'), 'Private chat'); assert.ok(await ui.page.isHidden('#homeSub'));
  await b.click(); await ui.page.click('#newChat');                 // New chat turns it off as well
  assert.equal(await b.getAttribute('aria-pressed'), 'false');
  await chat('Public');
  assert.ok(await b.isHidden());                                    // only where a chat starts
  assert.ok((await listed()).includes('Public'));
});

test('a private chat is not in the list, not in the storage of the browser and not on the server', async () => {
  await chat('Witness');
  await ui.page.click('#newChat'); await ui.page.click('#privBtn'); await say('say: Answer for Hush'); await titled('Hush');
  assert.match(await ui.page.getAttribute('#main', 'class'), /\bis-private\b/);
  assert.equal((await ui.page.innerText('#privTag')).trim(), 'Private, not saved');
  assert.ok(await ui.page.isHidden('#privBtn'));
  assert.ok(!(await listed()).some(n => /Hush/.test(n)));
  await menu('Witness', 'Pin');                                     // a change that does go to the server; it does not end the private chat
  assert.equal(await top(), 'Hush');
  const s = await stored(on => on.chats.some(c => c.title === 'Witness' && c.pinned), 'the pin');
  assert.doesNotMatch(JSON.stringify(s.chats), /Hush/);
  assert.equal(await ui.sl(() => Object.keys(localStorage).some(k => /Hush/.test(localStorage.getItem(k)))), false);
  await menu('Witness', 'Unpin');
});

test('a private chat is gone as soon as another chat is opened', async () => {
  await chat('Bystander');
  await ui.page.click('#newChat'); await ui.page.click('#privBtn'); await say('say: Answer for Vanishing'); await titled('Vanishing');
  await link('Bystander').click();
  assert.doesNotMatch(await ui.page.getAttribute('#main', 'class'), /is-private/); assert.ok(await ui.page.isHidden('#privTag'));
  assert.match(await thread(), /Answer for Bystander/);
  await search('vanishing');
  assert.equal(await ui.page.locator('#chatList .list-empty').last().innerText(), 'No chats match “vanishing”.');
});

test('a private chat is not told what Sleutel remembers, and nothing in it is remembered', async () => {
  const remembered = () => ui.sl(() => window.__sl.S.memory.items.map(x => x.text));
  try {
    await say('say: Answer for Diary, noted.\n```memory\n- The user grows tulips\n```'); await titled('Diary');
    assert.match(told(asked().pop()), /Memory: when the user tells you a lasting fact/);
    assert.deepEqual(await remembered(), ['The user grows tulips']);
    await ui.page.click('#newChat'); await ui.page.click('#privBtn');
    await say('say: Answer for Confession, noted.\n```memory\n- The user keeps bees\n```'); await titled('Confession');
    assert.doesNotMatch(told(asked().pop()), /Memory: when the user tells you|What you remember about the user|tulips/);
    assert.deepEqual(await remembered(), ['The user grows tulips']);
    await chat('Afterwards');
    assert.match(told(asked().pop()), /# What you remember about the user\n[^\n]*\n- The user grows tulips\n/);
  } finally { await ui.sl(() => { window.__sl.S.memory.items = []; window.__sl.saveSettings(); }); }
});

test('a private chat is not in the file of exported chats', async () => {
  await chat('Onlooker');
  await ui.page.click('#newChat'); await ui.page.click('#privBtn'); await say('say: Answer for Undertone'); await titled('Undertone');
  await ui.page.click('#openSettings'); await ui.page.click('#tab-data');
  const got = ui.page.waitForEvent('download'); got.catch(() => {});
  await ui.page.click('#exportBtn'); await toast(/^Chats exported$/);
  const file = JSON.parse(fs.readFileSync(await (await got).path(), 'utf8'));
  assert.ok(file.chats.some(c => c.title === 'Onlooker')); assert.doesNotMatch(JSON.stringify(file), /Undertone/);
  await ui.page.keyboard.press('Escape');
  assert.equal(await top(), 'Undertone');                           // Settings did not end the private chat
});

test('/private starts a private chat from the message box; a private chat cannot be shared', async () => {
  await command('private');
  assert.equal(await ui.page.getAttribute('#privBtn', 'aria-pressed'), 'true');
  assert.equal(await ui.page.innerText('#greetText'), 'Private chat'); assert.equal(await ui.page.inputValue('#input'), '');
  await say('say: Answer for Aside'); await titled('Aside');
  assert.match(await ui.page.getAttribute('#main', 'class'), /\bis-private\b/);
  await command('share'); await toast(/^Open a saved chat first$/);
});

test('?private in the address opens the page ready for a private chat', async () => {
  const o = await second();
  await o.page.goto(app.url + '?private'); await o.ready();
  await seen(o, 'the start of a private chat', () => document.getElementById('greetText').textContent === 'Private chat');
  assert.equal(await o.page.getAttribute('#privBtn', 'aria-pressed'), 'true');
  assert.equal(await o.page.evaluate(() => location.search), '');   // loading the page again does not start another one
  await o.page.click('#newChat');
});

test('a branch of a private chat is private as well', async () => {
  await ui.page.click('#privBtn'); await say('say: Answer for Whisper'); await titled('Whisper');
  const reply = ui.page.locator('.msg-assistant').first();
  await reply.hover(); await reply.locator('[aria-label="Branch from here"]').click();
  assert.equal(await top(), 'Branch of Whisper');
  assert.match(await ui.page.getAttribute('#main', 'class'), /\bis-private\b/); assert.ok(await ui.page.isVisible('#privTag'));
  assert.ok(!(await listed()).some(n => /Whisper/.test(n)));
});

test('the tab of the browser does not show the name of a private chat', async () => {
  await ui.page.click('#privBtn'); await say('say: Answer for Secret'); await titled('Secret');
  assert.equal(await ui.page.title(), 'Private chat – Sleutel');
});

test('after a private chat was left while its reply was being written, the send button sends again', async () => {
  await ui.page.click('#privBtn'); await say('slow: Answer for Murmur ' + words(40));
  await seen(ui, 'the first words of the reply', () => /Answer for Murmur/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''));
  await ui.page.click('#newChat');
  await seen(ui, 'the send button to be a send button again', () => document.getElementById('send').getAttribute('aria-label') === 'Send message', null, 500);
});

/* ================= the mark for a new result ================= */

test('a result that came in on the server is marked as new, on every device, until the chat is opened', async () => {
  // A scheduled task is what writes into a chat while nobody looks; here it is told to run now.
  await api('PUT', '/tasks', { tasks: [{ id: 'news-1', title: 'Morning news', prompt: 'say: The news of today', time: '08:00', repeat: 'daily', provider: 'anthropic', model: 'claude-haiku-5-5', web: false, enabled: false }] });
  await api('POST', '/tasks/news-1/run', {});
  await until(async () => (await server()).chats.some(c => c.title === 'Morning news' && c.unread), 'the result of the task');
  const o = await second();
  await news(); await news(o);
  assert.match(await link('Morning news').getAttribute('class'), /\bis-unread\b/);
  assert.equal(await link('Morning news').getAttribute('title'), 'Morning news (new result)');
  assert.match(await link('Morning news', o).getAttribute('class'), /\bis-unread\b/);
  await link('Morning news').click();
  assert.match(await thread(), /The news of today/);
  assert.doesNotMatch(await link('Morning news').getAttribute('class'), /is-unread/);
  assert.equal(await link('Morning news').getAttribute('title'), 'Morning news');
  await stored(s => s.chats.some(c => c.title === 'Morning news' && !c.unread), 'that the result was read');
  await news(o);
  assert.doesNotMatch(await link('Morning news', o).getAttribute('class'), /is-unread/);
});

/* ================= the menu of a chat ================= */

test('the menu of a chat: its entries, the keyboard, and how it closes', async () => {
  await chat('Walnuts');
  const r = row('Walnuts'), more = r.locator('.chat-more'), m = ui.page.locator('.menu');
  const seen = () => more.evaluate(b => getComputedStyle(b).opacity);
  assert.equal(await seen(), '0');                                  // the ⋯ shows when the chat is pointed at
  await r.hover(); assert.equal(await seen(), '1'); await more.click();
  // Move to project after Labels, and for the open chat Questions in this chat after Find in chat, since IMPROVE3 (notes
  // 20 and 21), on purpose.
  assert.equal(await m.getAttribute('role'), 'menu'); assert.equal(await m.locator('button[role=menuitem]').count(), 12);
  assert.deepEqual(await entries(), ['Pin', 'Rename', 'Labels', 'Move to project', 'Archive', 'Find in chat', 'Questions in this chat', 'Share link', 'Download as Word', 'Download as PDF', 'Download as Markdown', 'Delete']);
  assert.match(await r.getAttribute('class'), /\bis-menu\b/);
  assert.equal(await focused(), 'Pin');
  await ui.page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'Rename');
  await ui.page.keyboard.press('ArrowUp'); await ui.page.keyboard.press('ArrowUp'); assert.equal(await focused(), 'Delete');
  await ui.page.keyboard.press('Escape');
  assert.equal(await m.count(), 0); assert.equal(await focused(), 'Options for Walnuts');
  assert.doesNotMatch(await r.getAttribute('class'), /is-menu/);
  await r.hover(); await more.click(); await more.click();          // the ⋯ once more closes it
  assert.equal(await m.count(), 0);
  await r.hover(); await more.click(); await ui.page.mouse.click(900, 300);   // and so does a click next to it
  assert.equal(await m.count(), 0);
  await r.hover(); await more.click();
  try {
    await ui.page.setViewportSize({ width: 1280, height: 460 }); await m.waitFor({ state: 'detached' });   // a menu does not stay behind where its button was
    await r.hover(); await more.click();                            // without room under its button, the menu opens above it
    const box = await m.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 460, JSON.stringify(box));
  } finally { await ui.page.setViewportSize({ width: 1280, height: 900 }); }
});

test('Download as Markdown gives the whole conversation as a text file', async () => {
  await chat('Xylophones');
  const got = ui.page.waitForEvent('download'); got.catch(() => {});
  await menu('Xylophones', 'Download as Markdown'); await toast(/^Chat downloaded$/);
  const file = await got;
  assert.equal(file.suggestedFilename(), 'xylophones.md');
  assert.equal(fs.readFileSync(await file.path(), 'utf8'), '# Xylophones\n\n## You\n\nsay: Answer for Xylophones\n\n## Claude Haiku 5.5\n\nAnswer for Xylophones\n');
});

test('Download as Word gives the conversation as a .docx file', async t => {
  if (!(await ui.sl(() => !!(window.JSZip && window.marked)))) return t.skip('the converter is a library from a CDN, and that could not be loaded here');
  await chat('Yuzu');
  const got = ui.page.waitForEvent('download'); got.catch(() => {});
  await menu('Yuzu', 'Download as Word'); await toast(/^yuzu\.docx downloaded$/);
  const file = await got;
  assert.equal(file.suggestedFilename(), 'yuzu.docx');
  assert.equal(fs.readFileSync(await file.path()).subarray(0, 2).toString(), 'PK');   // a docx is a zip
});

test('Download as PDF gives the conversation as a .pdf file', async t => {
  if (!(await ui.sl(() => !!(window.JSZip && window.marked)))) return t.skip('the converter is a library from a CDN, and that could not be loaded here');
  await chat('Zucchini');
  const errors = ui.errors.length, got = ui.page.waitForEvent('download', { timeout: 45000 }); got.catch(() => {});
  await menu('Zucchini', 'Download as PDF');
  // The PDF converter is fetched from a CDN the first time. Without it the page says so, as soon as the connection has given up.
  const gaveUp = ui.page.waitForFunction(() => /^The PDF converter could not load/.test((document.getElementById('toast') || {}).textContent), null, { timeout: 40000, polling: 250 });
  const made = await Promise.race([got.then(() => true), gaveUp.then(() => false, () => new Promise(() => {}))]);
  if (!made) { ui.errors.splice(errors); return t.skip('the PDF converter is a library from a CDN, and that could not be loaded here'); }
  const file = await got;
  assert.equal(file.suggestedFilename(), 'zucchini.pdf');
  assert.equal(fs.readFileSync(await file.path()).subarray(0, 5).toString(), '%PDF-');
  await toast(/^zucchini\.pdf downloaded$/);
});

test('Share link gives a public page with the chat, until sharing is stopped', async () => {
  await chat('Zinnias');
  // The page reads its list of links four seconds after it loads, and would forget a link made at that very
  // moment. (A page that was not signed in by then does not read it; the second half is for that.)
  await seen(ui, 'the page to have read its list of shared links', () => performance.getEntriesByType('resource').some(e => /\/api\/shares$/.test(e.name)) || performance.now() > 8000);
  await menu('Zinnias', 'Share link');
  // On purpose since links have a lifetime: the question is an editor that asks for how long the link works, a week
  // unless another is picked (test/ui/shares.test.js has the rest of it).
  await ui.page.waitForSelector('#editor[open]');
  assert.deepEqual(await ui.page.evaluate(() => ({ title: document.getElementById('edTitle').textContent, text: document.getElementById('edf-about').textContent,
    ttl: [...document.getElementById('ed-ttl').options].map(o => o.textContent), picked: document.getElementById('ed-ttl').selectedOptions[0].textContent, yes: document.getElementById('edSave').textContent })),
  { title: 'Share this chat?', text: 'Anyone with the link can read a copy of this chat as it is now (file names, no file contents). You can stop sharing at any time.', ttl: ['A day', 'A week', 'A month', 'Until you stop sharing'], picked: 'A week', yes: 'Create link' });
  await ui.page.click('#edSave'); await toast(/^Link copied\. Anyone with it can read this chat\.$/);
  const mine = (await (await fetch(app.url + 'api/shares')).json()).shares.find(x => x.title === 'Zinnias'), page = await fetch(app.url + 'share/' + mine.id);
  assert.equal(page.status, 200); assert.match(await page.text(), /Answer for Zinnias/);
  // Find in chat stands right after Archive since PERF-FIND, and Move to project after Labels since IMPROVE3 (note 20):
  // Stop sharing follows Share link, wherever that stands.
  await menu('Zinnias'); const lines = await entries(), at = lines.indexOf('Share link');
  assert.deepEqual(lines.slice(at, at + 2), ['Share link', 'Stop sharing']);
  await ui.page.keyboard.press('Escape');
  // Settings › Data controls lists the link, with its address; Stop sharing there asks first, as in the menu of the chat.
  await ui.page.click('#openSettings'); await ui.page.click('#tab-data');
  const link = ui.page.locator('#setShares .pn-row').filter({ hasText: 'Zinnias' });
  assert.equal(await link.locator('a').getAttribute('href'), new URL('share/' + mine.id, app.url).href);
  await link.locator('button', { hasText: /^Stop sharing$/ }).click();
  assert.deepEqual(await question(), { title: 'Stop sharing “Zinnias”?', text: 'The link stops working. The chat stays.', yes: 'Stop sharing' });
  await ui.page.click('#cfYes'); await toast(/^Sharing stopped\. The link no longer works\.$/);
  assert.equal((await fetch(app.url + 'share/' + mine.id)).status, 404);
  await seen(ui, 'the link to leave the list', () => ![...document.querySelectorAll('#setShares .pn-row')].some(r => /Zinnias/.test(r.textContent)));
  await ui.page.keyboard.press('Escape');
  await menu('Zinnias'); assert.ok(!(await entries()).includes('Stop sharing'));
});

/* ================= a narrow screen, and a wide one ================= */

// The same person on a phone, with two chats to choose from; the sidebar is out of view.
async function narrow() {
  if (!phone) {
    await chat('Ferry'); await chat('Harbour');
    await stored(s => ['Ferry', 'Harbour'].every(n => s.chats.some(c => c.title === n)), 'the chats for the phone');
    phone = await tab({ viewport: { width: 390, height: 800 } });
  }
  if (await phone.page.locator('dialog[open]').count()) await phone.page.keyboard.press('Escape');
  if (!(await phone.page.evaluate(() => document.getElementById('app').classList.contains('side-closed')))) await phone.page.click('#closeSide');
  await side('closed', phone);
  return phone;
}

test('on a narrow screen the sidebar is out of view until it is asked for, and then lies over the page', async () => {
  const p = await narrow();
  assert.ok(await p.page.isVisible('#openSide')); assert.ok(!(await dimmed(p)));
  await p.page.click('#openSide'); await side('open', p);
  assert.ok(await dimmed(p));                                       // the page behind it is dimmed
  const names = await listed(p);
  assert.ok(names.includes('Ferry') && names.includes('Harbour'), names.join(', '));
  await p.page.click('#closeSide'); await side('closed', p);
  assert.ok(!(await dimmed(p)));
});

test('on a narrow screen, choosing a chat puts the sidebar away and shows the chat', async () => {
  const p = await narrow();
  await p.page.click('#openSide'); await side('open', p);
  await link('Ferry', p).click(); await side('closed', p);
  assert.match(await thread(p), /Answer for Ferry/); assert.equal(await top(p), 'Ferry');
});

test('on a narrow screen, a tap next to the sidebar, New chat and Settings put it away as well', async () => {
  const p = await narrow();
  await p.page.click('#openSide'); await side('open', p);
  await p.page.mouse.click(380, 400); await side('closed', p);      // on the dimmed page, right of the sidebar
  await p.page.click('#openSide'); await side('open', p);
  await p.page.click('#newChat'); await side('closed', p);
  assert.ok(await home(p));
  await p.page.click('#openSide'); await side('open', p);
  await p.page.click('#openSettings'); await side('closed', p);
  assert.equal(await p.page.locator('#settings[open]').count(), 1);
});

test('a narrow screen starts with the sidebar out of view, also when it was in view before', async () => {
  const p = await narrow();
  await p.page.click('#openSide'); await side('open', p);
  await p.reload();
  await side('closed', p); assert.ok(!(await dimmed(p)));
  assert.notEqual(await focused(p), 'input');                       // and the keyboard of a phone does not come up by itself
});

test('on a touch screen the ⋯ of a chat is there without pointing at it', async () => {
  await narrow();
  const t = await tab({ viewport: { width: 390, height: 800 }, context: { hasTouch: true, isMobile: true } });
  try {
    await t.page.tap('#openSide'); await side('open', t);
    const more = row('Ferry', t).locator('.chat-more');
    assert.ok(await more.isVisible());
    await more.tap();
    assert.equal((await entries(t))[0], 'Pin');
    const box = await t.page.locator('.menu').boundingBox();        // the button is at the right edge: the menu stays on the screen
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 800, JSON.stringify(box));
  } finally { await t.close(); }
});

test('a message at the bottom of the screen goes away by itself', async () => {
  // Such a message stays a good three seconds. After the tests on the phone the last one of this tab has had that
  // time; a message is only made here when there has been none yet.
  if (!(await ui.page.textContent('#toast'))) { await chat('Thistle'); await menu('Thistle', 'Archive'); await toast(/^Chat archived/); }
  await seen(ui, 'the message to go away', () => !document.getElementById('toast').classList.contains('is-on'));
  assert.notEqual(await ui.page.textContent('#toast'), '');
});

test('on a wide screen the sidebar can be hidden and shown again; another device is not told', async () => {
  const was = await ui.sl(() => window.__sl.S.model), o = await second();
  await ui.page.click('#closeSide'); await side('closed');
  assert.ok(await ui.page.isVisible('#openSide'));
  try {
    await ui.use('anthropic', 'claude-sonnet-5');                   // a setting that does go to the other devices, sent while the sidebar is hidden
    const s = await stored(on => on.settings.model === 'claude-sonnet-5', 'the settings');
    assert.ok(!('sideClosed' in s.settings));
    await news(o);
    assert.deepEqual(await o.sl(() => [window.__sl.S.model, window.__sl.S.sideClosed]), ['claude-sonnet-5', false]);
    await side('open', o);
  } finally { await ui.use('anthropic', was); }
  await ui.page.click('#openSide'); await side('open');
  assert.ok(await ui.page.isHidden('#openSide'));
});

// Since UX-FEATURES Ctrl+K opens the palette (ui/palette.js): its last line, which ArrowUp reaches from the first, does
// what Ctrl+K did before.
test('Ctrl+B hides the sidebar; Ctrl+K, ArrowUp and Enter bring it back with the cursor in the search box', async () => {
  await ui.page.keyboard.press('Control+b'); await side('closed');
  await ui.page.keyboard.press('Control+k'); await ui.page.waitForSelector('#palette[open]');
  await ui.page.keyboard.press('ArrowUp'); await ui.page.keyboard.press('Enter');
  await side('open');
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'search');
  assert.equal(await focused(), 'search');
});

/* ================= versions and branches of a conversation ================= */

test('a message that is edited becomes a second version of the conversation; the first one can be brought back', async () => {
  await chat('Drafts'); await ask('say: The first wording');
  const mine = ui.page.locator('.msg-user').last(), ver = ui.page.locator('.msg-user .ver');
  await mine.hover(); await mine.locator('[aria-label="Edit message"]').click();
  assert.equal(await ui.page.inputValue('.edit-box textarea'), 'say: The first wording');
  await ui.page.click('.edit-box .btn:not(.btn-primary)');          // Cancel: nothing changes
  assert.equal(await ver.count(), 0); assert.match(await ui.last(), /The first wording/);
  await mine.hover(); await mine.locator('[aria-label="Edit message"]').click();
  await ui.page.fill('.edit-box textarea', 'say: The second wording'); await ui.page.click('.edit-box .btn-primary'); await ended();
  assert.match(await ui.last(), /The second wording/); assert.doesNotMatch(await thread(), /first wording/);
  assert.deepEqual(lines(asked().pop()), ['say: Answer for Drafts', 'Answer for Drafts', 'say: The second wording']);
  assert.equal(await ver.innerText(), '2/2');
  assert.ok(await ver.locator('[aria-label="Next version"]').isDisabled());
  await mine.hover(); await ver.locator('[aria-label="Previous version"]').click();
  assert.equal(await ver.innerText(), '1/2');
  assert.match(await ui.last(), /The first wording/); assert.doesNotMatch(await thread(), /second wording/);
  assert.ok(await ver.locator('[aria-label="Previous version"]').isDisabled());
  await mine.hover(); await ver.locator('[aria-label="Next version"]').click();
  assert.equal(await ver.innerText(), '2/2'); assert.match(await ui.last(), /The second wording/);
  await stored(s => { const c = s.chats.find(x => x.title === 'Drafts'); return c && c.messages[2].versions && c.messages[2].versions.length === 2; }, 'both versions');
});

test('Retry writes the reply once more as a second version; both can be read', async () => {
  await chat('Dice'); await ask('count');
  const reply = ui.page.locator('.msg-assistant').last(), number = async () => (await ui.last()).match(/Reply number \d+/)[0], one = await number();
  await reply.locator('button', { hasText: 'Retry' }).click(); await ended();
  const two = await number();
  assert.notEqual(two, one);
  assert.equal(await reply.locator('.ver').innerText(), '2/2');
  await reply.locator('[aria-label="Previous version"]').click();
  assert.equal(await reply.locator('.ver').innerText(), '1/2'); assert.equal(await number(), one);
  await reply.locator('[aria-label="Next version"]').click();
  assert.equal(await number(), two);
});

test('a reply can be branched from: a new chat with the conversation up to there', async () => {
  await chat('Trunk'); await ask('say: The second answer');
  const id = await ui.sl(() => window.__sl.current().id), reply = ui.page.locator('.msg-assistant').first();
  await reply.hover(); await reply.locator('[aria-label="Branch from here"]').click();
  await toast(/^Branched into a new chat$/);
  assert.equal(await top(), 'Branch of Trunk');
  assert.deepEqual(general(await sidebar()).slice(0, 2), ['Branch of Trunk', 'Trunk']);
  assert.equal(await ui.page.locator('#thread > *').count(), 2);
  assert.match(await thread(), /Answer for Trunk/); assert.doesNotMatch(await thread(), /second answer/);
  await link('Trunk').click();                                      // the chat it came from is as it was
  assert.equal(await ui.page.locator('#thread > *').count(), 4);
  const s = await stored(on => on.chats.some(c => c.title === 'Branch of Trunk'), 'the branch');
  assert.equal(s.chats.find(c => c.title === 'Branch of Trunk').branchOf, id);
});

test('one of your own messages can be branched from: a new chat with what came before it, and the message ready to change', async () => {
  await chat('Twigs'); await ask('say: The second answer');
  assert.equal(await ui.page.locator('.msg-user').first().locator('[aria-label="Branch from here"]').count(), 0);   // nothing comes before the first message
  const mine = ui.page.locator('.msg-user').last();
  await mine.hover(); await mine.locator('[aria-label="Branch from here"]').click();
  await toast(/^Branched\. Edit your message and send it$/);
  assert.equal(await ui.page.inputValue('#input'), 'say: The second answer');
  assert.equal(await top(), 'Branch of Twigs'); assert.equal(await ui.page.locator('#thread > *').count(), 2);
  await ask('say: Another second answer');
  assert.deepEqual(lines(asked().pop()), ['say: Answer for Twigs', 'Answer for Twigs', 'say: Another second answer']);
  await link('Twigs').last().click();                               // the older of the two, should the branch have lost its name
  assert.match(await thread(), /The second answer/); assert.doesNotMatch(await thread(), /Another second answer/);
});

test('/branch copies the whole conversation into a new chat; a branch of a branch is called a branch once', async () => {
  await chat('Stem'); await ask('say: The second answer');
  await command('branch'); await toast(/^Branched into a new chat$/);
  assert.equal(await top(), 'Branch of Stem'); assert.equal(await ui.page.locator('#thread > *').count(), 4);
  assert.equal(await ui.page.inputValue('#input'), '');
  await copy();
  assert.equal(await top(), 'Branch of Stem');
  assert.equal((await listed()).filter(n => n === 'Branch of Stem').length, 2);
});

test('a branch stays in the project and keeps the labels of the chat it came from', async () => {
  await project('Nursery'); await link('Nursery').click(); await chat('Seedlings'); await label('Seedlings', 'spring');
  await copy();
  assert.equal(await top(), 'Nursery / Branch of Seedlings');
  assert.deepEqual((await sidebar())['Chats in Nursery'], ['Branch of Seedlings', 'Seedlings']);
  assert.equal(await link('Branch of Seedlings').locator('.chat-tags').innerText(), '#spring');
});

test('while a reply is being written, its conversation cannot be edited or branched', async () => {
  await chat('Sapling'); await say('slow: More about saplings ' + words(40));
  await seen(ui, 'the first words of the reply', () => /More about saplings/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''));
  const mine = ui.page.locator('.msg-user').first(), reply = ui.page.locator('.msg-assistant').first();
  await mine.hover(); await mine.locator('[aria-label="Edit message"]').click();
  await toast(/^Wait until the reply is finished$/);
  assert.equal(await ui.page.locator('.edit-box').count(), 0);
  await reply.hover(); await reply.locator('[aria-label="Branch from here"]').click();
  assert.equal(await top(), 'Sapling'); assert.ok(!(await listed()).includes('Branch of Sapling'));
  await ui.page.click('#send');                                     // the stop button: the rest of the reply is not needed
  await seen(ui, 'the reply to stop', () => document.getElementById('send').getAttribute('aria-label') === 'Send message');
});

test('a branch is still called a branch after the conversation went on in it', async () => {
  await chat('Roots'); await copy();
  await ask('say: Going on in the branch'); await ask('say: And on');
  assert.equal(await top(), 'Branch of Roots');
});

/* ================= with the server, and with other devices ================= */

test('labels typed in a dialog that was open while news came in from the server are kept', async () => {
  await chat('Yarrow');
  await sent(s => s.chats.some(c => c.title === 'Yarrow'), 'the chat');
  await menu('Yarrow', 'Labels');
  await news();                                                     // what a page in view does by itself every half minute
  await ui.page.fill('#ed-labels', 'meadow'); await ui.page.click('#edSave');
  assert.deepEqual(await link('Yarrow').locator('.chat-tags').allInnerTexts(), ['#meadow']);
  await stored(s => s.chats.some(c => c.title === 'Yarrow' && (c.labels || []).join() === 'meadow'), 'the labels');
});

test('labels saved for a chat that another device deleted meanwhile do not bring it back', async () => {
  await chat('Zinnia');
  const id = (await sent(s => s.chats.some(c => c.title === 'Zinnia'), 'the chat')).chats.find(c => c.title === 'Zinnia').id;
  await menu('Zinnia', 'Labels');
  await probe.asDevice(app, 'phone').del(id); await news();      // another device deletes it, as a device of Release 1 sends a delete
  await ui.page.fill('#ed-labels', 'garden'); await ui.page.click('#edSave');
  await toast(/^This chat was deleted meanwhile$/);
  assert.equal(await row('Zinnia').count(), 0);
  assert.equal(await ui.sl(id => window.__sl.chats.some(c => c.id === id), id), false);
  const s = await stored(s => s.deleted.includes(id), 'the chat deleted');
  assert.equal(s.chats.some(c => c.id === id), false);
});

test('after the page is loaded again the sidebar is as it was, hidden when it was hidden, and without the private chat', async () => {
  await project('Atlas'); await chat('Pinned one'); await menu('Pinned one', 'Pin'); await chat('Labelled one'); await label('Labelled one', 'keep');
  await chat('Archived one'); await menu('Archived one', 'Archive');
  await link('Atlas').click(); await chat('Mapped one'); await link('Atlas').click();
  await ui.page.click('#newChat'); await ui.page.click('#privBtn'); await say('say: Answer for Fleeting'); await titled('Fleeting');
  await ui.page.click('#closeSide'); await side('closed');
  const was = await whole();
  assert.ok(['Projects', 'Atlas', 'Pinned', 'Pinned one', 'Mapped one'].every(x => was.includes(x)) && was.some(x => /^Labelled one\s*#keep$/.test(x)), was.join(' | '));
  assert.match(was[was.length - 1], /^Archived chats \(\d+\)$/);
  await ui.reload();
  await side('closed');
  assert.deepEqual(await whole(), was);
  assert.ok(await home()); assert.ok(await ui.page.isHidden('#privTag')); assert.equal(await focused(), 'input');
  assert.equal(await ui.sl(() => Object.keys(localStorage).some(k => /Fleeting/.test(localStorage.getItem(k)))), false);
  await ui.page.click('#openSide'); await side('open');
  await menu('Pinned one', 'Unpin');
});

test('a second device shows the same sidebar', async () => {
  await chat('Latest'); await menu('Latest', 'Pin');
  await stored(s => s.chats.some(c => c.title === 'Latest' && c.pinned), 'the last change');
  const o = await second();
  await plain(o); await news(o);
  await ui.page.click('#newChat');
  assert.deepEqual(await whole(o), await whole());
  await menu('Latest', 'Unpin');
});

// IMPROVE2 (ideas-3): the general list puts the chats under the day they were last used on, as the probe of the review
// (PROBE1) imported them: on 7e806b4 all three stood under one heading, Chats.
test('the chats stand under the day they were last used: Today, Previous 7 days and their month', async () => {
  const day = 864e5, now = Date.now(), at = n => now - n * day;
  const one = (id, title, t) => ({ id, title, updatedAt: t, createdAt: t, messages: [{ role: 'user', content: [{ type: 'text', text: title }] }] });
  const file = { app: 'sleutel', version: 2, chats: [one('age-today', 'Medlar today', at(0)), one('age-3d', 'Medlar three days ago', at(3)), one('age-60d', 'Medlar two months ago', at(60))] };
  await ui.page.setInputFiles('#importFile', { name: 'ages.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await toast(/^3 chats imported$/);
  const month = await ui.page.evaluate(t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString('en', { month: 'long', year: 'numeric' }); }, at(60));
  const s = await sidebar();
  assert.equal(s.Chats, undefined, 'no heading Chats in the general list');
  assert.deepEqual(Object.keys(s).filter(k => ['Today', 'Previous 7 days', month].includes(k)), ['Today', 'Previous 7 days', month], 'newest first');
  assert.equal(s.Today[0], 'Medlar today');
  assert.deepEqual(s['Previous 7 days'], ['Medlar three days ago']);
  assert.deepEqual(s[month], ['Medlar two months ago']);
  // The headings are no rows: the arrow keys go from the last chat of Today to the chat under the next heading.
  const lastToday = await ui.page.evaluate(() => { const h = [...document.querySelectorAll('#chatList > .list-head')].find(x => x.textContent === 'Previous 7 days'); return h.previousElementSibling.querySelector('.chat-link').dataset.key; });
  await ui.page.focus(`#chatList [data-key="${lastToday}"]`); await ui.page.keyboard.press('ArrowDown');
  assert.equal(await ui.page.evaluate(() => document.activeElement.dataset.key), 'chat:age-3d');
  // A search keeps its one group, with its count; a label its own.
  await search('Medlar');
  const found = await sidebar();
  assert.deepEqual(Object.keys(found).filter(k => k !== 'Projects'), ['3 results']);
  assert.deepEqual(found['3 results'], ['Medlar today', 'Medlar three days ago', 'Medlar two months ago']);
  await search('');
  assert.deepEqual((await sidebar())['Previous 7 days'], ['Medlar three days ago'], 'the date groups again with the box empty');
});

// The check of improve2-5 (person) read the list with a screen reader: each heading (Today, Yesterday, a month) was loose
// text between the chat buttons, and the date of a chat is said by its heading alone. The headings of the list are
// headings of the second level (the page's first is its greeting), as a search, a label and Pinned have them too.
test('the headings of the list are headings for a screen reader, the date groups and the rest', async () => {
  const day = 864e5, now = Date.now();
  const one = (id, title, t, extra = {}) => ({ id, title, updatedAt: t, createdAt: t, messages: [{ role: 'user', content: [{ type: 'text', text: title }] }], ...extra });
  const file = { app: 'sleutel', version: 2, chats: [one('head-1', 'Rowan today', now), one('head-2', 'Rowan yesterday', now - day), one('head-3', 'Rowan pinned', now - 9 * day, { pinned: true })] };
  await ui.page.setInputFiles('#importFile', { name: 'heads.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await toast(/^3 chats imported$/);
  const heads = () => ui.page.evaluate(() => [...document.querySelectorAll('#chatList > .list-head')].map(h => [h.textContent, h.getAttribute('role'), h.getAttribute('aria-level')]));
  await listDrawn();
  for (const [name, role, level] of await heads()) assert.deepEqual([name, role, level], [name, 'heading', '2'], `the heading ${name}`);
  const list = ui.page.locator('#chatList');
  for (const name of ['Pinned', 'Today']) assert.equal(await list.getByRole('heading', { name, level: 2, exact: true }).count(), 1, name);
  assert.ok((await heads()).some(([n]) => n === 'Yesterday') || (await heads()).some(([n]) => n === 'Previous 7 days'), 'the chat of a day ago has a date heading');
  await search('Rowan');
  assert.equal(await list.getByRole('heading', { name: '3 results', level: 2 }).count(), 1, 'a search');
  await search('');
});

// The same check left the page open past midnight (Playwright's clock) and saw the chats of the day before stay under
// Today until something drew the list again. The list follows the clock: once midnight has passed, with nothing done,
// the chat of a moment ago is under Yesterday.
test('once midnight has passed, the chat of a moment ago stands under Yesterday, with nothing done', async () => {
  const u = await tab();
  try {
    await u.page.clock.install();                              // the clock of the page, which this test moves on (time also runs by itself)
    await u.reload();
    await u.sl(() => { const sl = window.__sl, at = Date.now(); sl.chats.push({ id: 'night-1', title: 'Sloe before midnight', titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'Sloe' }] }] }); sl.saveChats(); sl.renderAll(); });
    const under = async name => Object.entries(await sidebar(u)).find(([, names]) => names.includes(name))?.[0];
    assert.equal(await under('Sloe before midnight'), 'Today');
    const toMidnight = await u.page.evaluate(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) - d; });
    await u.page.clock.fastForward(toMidnight + 2000);
    await seen(u, 'the list drawn again after midnight', () => [...document.querySelectorAll('#chatList > .list-head')].some(h => h.textContent === 'Yesterday'));
    assert.equal(await under('Sloe before midnight'), 'Yesterday');
    assert.deepEqual(u.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await u.close(); }
});

// The check of IMPROVE2 part 5 found the heading Projects above the projects still loose text, where the date headings
// of the chats had become headings of the second level (IMPROVE3 step 7): it is one of them now. Seen failing at 2054301.
test('the heading Projects of the list is a heading for a screen reader too', async () => {
  await project('Medlar trees');
  assert.equal(await ui.page.locator('#chatList').getByRole('heading', { name: 'Projects', level: 2, exact: true }).count(), 1);
});

// IMPROVE4 gui-7: with many projects the chats were pushed out of sight. The Projects of the list fold (kept in this
// browser only), and open they show the five used last, the project of the open chat and the one shown, then All
// projects (12), which shows the rest for this page load. On its own account, so that it has these projects alone.
// Seen failing at 0cd4726: twelve projects filled the list and the first chat stood below them; there was no fold.
test('the Projects of the list fold, and show the five used last with All projects for the rest', async () => {
  const own = await stack(); own.model.script(script);
  const u = await open(own, { viewport: { width: 1280, height: 800 } }), p = u.page;
  try {
    // Project k's chat was used at base + k minutes: Projects 8 to 12 are the five used last. Eight chats in no project
    // are newer still.
    await u.sl(() => {
      const sl = window.__sl, base = Date.now() - 86400e3;
      const msgs = t => [{ role: 'user', content: [{ type: 'text', text: 'About ' + t }] }, { role: 'assistant', content: [{ type: 'text', text: 'On ' + t }], provider: 'anthropic', model: 'claude-haiku-5-5' }];
      for (let k = 1; k <= 12; k++) {
        sl.projects.push({ id: 'fp' + k, name: 'Project ' + k, instructions: '' });
        sl.chats.push({ id: 'fc' + k, title: 'Chat of project ' + k, titled: true, pinned: false, projectId: 'fp' + k, createdAt: base + k * 60e3, updatedAt: base + k * 60e3, messages: msgs('project ' + k) });
      }
      for (let k = 1; k <= 8; k++) sl.chats.push({ id: 'fg' + k, title: 'Loose chat ' + k, titled: true, pinned: false, createdAt: base + 3600e3 + k * 60e3, updatedAt: base + 3600e3 + k * 60e3, messages: msgs('loose ' + k) });
      sl.saveProjects(); sl.saveChats(); sl.renderAll();
    });
    await p.waitForSelector('#chatList[aria-busy="false"]', { state: 'attached' });
    const rows = () => p.$$eval('#chatList .chat-link[data-key^="project:"]', ls => ls.filter(l => l.getClientRects().length).map(l => l.textContent));
    const more = () => p.$$eval('#chatList [data-key^="projects:"]', bs => bs.map(b => [b.dataset.key, b.textContent.trim(), b.getAttribute('aria-expanded')]));
    const firstChat = () => p.evaluate(() => { const l = document.querySelector('#chatList .chat-link[data-key^="chat:"]'), box = document.getElementById('chatList'); return Math.round(l.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop); });
    const at = await firstChat();
    // On the base the twelve rows put the first chat 490 px down a list 603 px high at 1280x800: in view, but only just.
    // Five rows and All projects put it higher than 320 px.
    assert.ok(at < 600 && at < 320, `the first chat stands ${at} px down the list`);
    assert.deepEqual(await rows(), ['Project 8', 'Project 9', 'Project 10', 'Project 11', 'Project 12']);
    assert.deepEqual(await more(), [['projects:fold', 'Projects', 'true'], ['projects:all', 'All projects (12)', 'false']]);
    assert.equal(await p.locator('#chatList').getByRole('heading', { name: /Projects/ }).count(), 1, 'the heading is still a heading');
    // The project of the open chat, and the project shown, are in the list though they were used longer ago.
    await u.sl(() => window.__sl.openChat('fc2'));
    assert.deepEqual(await rows(), ['Project 2', 'Project 8', 'Project 9', 'Project 10', 'Project 11', 'Project 12']);
    await u.sl(() => { const sl = window.__sl; sl.setFilter('fp3'); sl.renderAll(); });
    assert.deepEqual(await rows(), ['Project 2', 'Project 3', 'Project 8', 'Project 9', 'Project 10', 'Project 11', 'Project 12']);
    await p.click('#chatList [data-key="all-chats"]'); await p.click('#newChat');
    assert.deepEqual(await rows(), ['Project 8', 'Project 9', 'Project 10', 'Project 11', 'Project 12']);
    // All projects shows the other seven, and its place takes Fewer projects, which has the focus after an Enter.
    await p.click('#chatList [data-key="projects:all"]');
    assert.deepEqual(await rows(), Array.from({ length: 12 }, (_, i) => 'Project ' + (i + 1)));
    assert.deepEqual((await more())[1], ['projects:fewer', 'Fewer projects', 'true']);
    assert.equal(await p.evaluate(() => document.activeElement.dataset.key), 'projects:fewer');
    await p.keyboard.press('Enter');
    assert.equal(await p.evaluate(() => document.activeElement.dataset.key), 'projects:all');
    assert.equal((await rows()).length, 5);
    // The arrow keys reach the button as they reach the rows, and Enter keeps the focus on the button in its place.
    await p.focus('#chatList [data-key="project:fp12"]');
    await p.keyboard.press('ArrowDown');
    assert.equal(await p.evaluate(() => document.activeElement.dataset.key), 'projects:all');
    await p.keyboard.press('Enter');
    assert.equal(await p.evaluate(() => document.activeElement.dataset.key), 'projects:fewer');
    await p.keyboard.press('ArrowUp');
    assert.equal(await p.evaluate(() => document.activeElement.dataset.key), 'project:fp12');
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
    assert.match(await p.evaluate(() => document.activeElement.dataset.key), /^chat:/, 'and on to the chats');
    await p.click('#chatList [data-key="projects:fewer"]');
    // Folded: the rows are hidden, the button says how many there are, the + stays, and the fold stays after a reload,
    // in this browser only.
    await p.click('#chatList [data-key="projects:fold"]');
    assert.deepEqual(await more(), [['projects:fold', 'Projects (12)', 'false']]);
    assert.deepEqual(await rows(), []);
    assert.equal(await p.evaluate(() => document.activeElement.dataset.key), 'projects:fold');
    assert.equal(await p.locator('#chatList [aria-label="New project"]').isVisible(), true);
    const controls = await p.getAttribute('#chatList [data-key="projects:fold"]', 'aria-controls');
    assert.equal(await p.locator('#' + controls).isHidden(), true, 'the box it controls is hidden');
    assert.ok((await firstChat()) < 120, 'the chats stand right under the heading');
    await u.reload();
    assert.deepEqual(await more(), [['projects:fold', 'Projects (12)', 'false']]);
    assert.deepEqual(await rows(), []);
    assert.equal(await u.sl(() => JSON.stringify(window.__sl.S).includes('fold')), false, 'no setting that syncs');
    const kept = await u.sl(() => Object.keys(localStorage).filter(k => /projects\.fold/.test(k)));
    assert.equal(kept.length, 1, 'a key of this browser');
    await p.click('#chatList [data-key="projects:fold"]');
    assert.deepEqual((await more())[0], ['projects:fold', 'Projects', 'true']);
    assert.equal((await rows()).length, 5);
    // With five projects there is no such row: all of them show.
    await u.sl(() => { const sl = window.__sl; sl.app.projects = sl.app.projects.slice(0, 5); sl.saveProjects(); sl.renderAll(); });
    assert.deepEqual(await rows(), ['Project 1', 'Project 2', 'Project 3', 'Project 4', 'Project 5']);
    assert.deepEqual(await more(), [['projects:fold', 'Projects', 'true']]);
    assert.deepEqual(u.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await u.close(); await own.stop(); }
});

// The fold of the Projects, by keyboard and by touch (the fix round of IMPROVE4 step 3). (a) After All projects, or Fewer
// projects, the button that takes its place has the focus and is in view: with sixty projects Fewer projects stood far
// below the list, and All projects after Fewer far above it. (b) All projects is offered only while a project is left
// out: with six projects and the open chat in the one used longest ago all six show, and nothing more could. (c) The
// arrow keys reach the fold button: ArrowUp from the first name of the list goes to it, ArrowDown from it to that name,
// open or folded. (d) On touch the fold is as high as the heading's row, and no higher: it reached 4 px into the first
// project, which took those taps. On its own account. Seen failing on pkg-improve4-3 at 2e4f3e0 (the checks of the
// person: F1, F2, F3 and F6).
test('the fold of the Projects keeps its buttons in view, offers All projects while one is left out, and is reached by the arrows', async () => {
  const own = await stack(); own.model.script(script);
  const u = await open(own, { viewport: { width: 1366, height: 768 } }), p = u.page;
  let t = null;
  // n projects, each with one chat, project k used k minutes after the first; and a few chats in no project.
  const seed = (x, n) => x.sl(n => {
    const sl = window.__sl, base = Date.now() - 86400e3;
    const msgs = t => [{ role: 'user', content: [{ type: 'text', text: 'About ' + t }] }, { role: 'assistant', content: [{ type: 'text', text: 'On ' + t }], provider: 'anthropic', model: 'claude-haiku-5-5' }];
    sl.app.projects.length = 0; sl.app.chats.length = 0;
    for (let k = 1; k <= n; k++) {
      sl.app.projects.push({ id: 'fp' + k, name: 'Project ' + k, instructions: '' });
      sl.app.chats.push({ id: 'fc' + k, title: 'Chat of project ' + k, titled: true, pinned: false, projectId: 'fp' + k, createdAt: base + k * 60e3, updatedAt: base + k * 60e3, messages: msgs('project ' + k) });
    }
    for (let k = 1; k <= 4; k++) sl.app.chats.push({ id: 'fg' + k, title: 'Loose chat ' + k, titled: true, pinned: false, createdAt: base + 3600e3 + k * 60e3, updatedAt: base + 3600e3 + k * 60e3, messages: msgs('loose ' + k) });
    sl.saveProjects(); sl.saveChats(); sl.renderAll();
  }, n);
  // The key of the control with the focus, and whether it is in view in the box that scrolls it.
  const seen = () => p.evaluate(() => {
    const a = document.activeElement; let sc = a.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const r = a.getBoundingClientRect(), b = sc ? sc.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    return [a.dataset.key, r.top >= b.top - 1 && r.bottom <= b.bottom + 1];
  });
  const key = () => p.evaluate(() => document.activeElement.dataset.key || document.activeElement.id);
  const rows = () => p.$$eval('#chatList .chat-link[data-key^="project:"]', ls => ls.filter(l => l.getClientRects().length).map(l => l.textContent));
  const more = () => p.$$eval('#chatList [data-key^="projects:"]', bs => bs.map(b => b.textContent.trim()));
  try {
    // (a)
    await seed(u, 60);
    await p.focus('#chatList [data-key="projects:all"]');
    await p.keyboard.press('Enter');
    assert.deepEqual(await seen(), ['projects:fewer', true], 'Fewer projects, below sixty rows, is scrolled into view');
    await p.keyboard.press('Enter');
    assert.deepEqual(await seen(), ['projects:all', true], 'All projects, above the rows that went, is scrolled into view');
    await p.click('#chatList [data-key="projects:all"]');
    assert.deepEqual(await seen(), ['projects:fewer', true], 'by the mouse too');
    await p.click('#chatList [data-key="projects:fewer"]');
    assert.deepEqual(await seen(), ['projects:all', true]);
    // (b)
    await seed(u, 6);
    await u.sl(() => window.__sl.openChat('fc1'));
    assert.deepEqual(await rows(), ['Project 1', 'Project 2', 'Project 3', 'Project 4', 'Project 5', 'Project 6']);
    assert.deepEqual(await more(), ['Projects'], 'no All projects while every project shows');
    await seed(u, 7);
    await u.sl(() => window.__sl.openChat('fc1'));
    assert.deepEqual(await rows(), ['Project 1', 'Project 3', 'Project 4', 'Project 5', 'Project 6', 'Project 7']);
    assert.deepEqual(await more(), ['Projects', 'All projects (7)']);
    await u.sl(() => { const sl = window.__sl; sl.setFilter('fp2'); sl.renderAll(); });
    assert.equal((await rows()).length, 7);
    assert.deepEqual(await more(), ['Projects'], 'the project of the open chat and the one shown bring in the rest');
    await p.click('#chatList [data-key="all-chats"]'); await p.click('#newChat');
    // (c)
    await seed(u, 8);
    const first = await p.$eval('#chatList .chat-link', l => l.dataset.key);
    assert.equal(first, 'project:fp4');
    await p.focus(`#chatList [data-key="${first}"]`);
    await p.keyboard.press('ArrowUp');
    assert.equal(await key(), 'projects:fold', 'ArrowUp from the first project');
    await p.keyboard.press('ArrowDown');
    assert.equal(await key(), first, 'ArrowDown from the fold');
    await p.keyboard.press('ArrowDown');
    assert.equal(await key(), 'project:fp5', 'and on from row to row as before');
    await p.focus('#chatList [data-key="projects:fold"]'); await p.keyboard.press('Enter');
    assert.deepEqual(await more(), ['Projects (8)']);
    assert.equal(await key(), 'projects:fold');
    await p.keyboard.press('ArrowDown');
    assert.match(await key(), /^chat:/, 'folded, ArrowDown goes to the first chat');
    await p.keyboard.press('ArrowUp');
    assert.equal(await key(), 'projects:fold', 'and ArrowUp from there back to the fold');
    await p.keyboard.press('Shift+ArrowDown');
    assert.equal(await key(), 'projects:fold', 'an arrow with a modifier is left alone');
    await p.keyboard.press('Enter');
    assert.equal((await rows()).length, 5);
    assert.deepEqual(u.errors.filter(e => !/Failed to load resource/.test(e)), []);
    // (d) a phone
    t = await open(own, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
    await seed(t, 8);
    if (await t.page.evaluate(() => document.getElementById('app').classList.contains('side-closed'))) await t.page.click('#openSide');
    await t.page.waitForFunction(() => { const f = document.querySelector('#chatList .list-fold'); return f && f.getBoundingClientRect().left >= 0 && f.getBoundingClientRect().width > 0; });
    await sleep(400);                                             // the list at the side has slid in
    const box = await t.page.evaluate(() => {
      const r = e => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), h: Math.round(b.height) }; };
      const fold = document.querySelector('#chatList .list-fold'), head = fold.closest('.list-head-row'), row = document.querySelector('#chatList .proj-rows .chat-item');
      const f = r(fold), at = document.elementFromPoint(f.left + 20, f.bottom - 1);
      return { fold: f, head: r(head), row: r(row), bottomHits: at && (at.closest('[data-key]') || at).dataset.key };
    });
    assert.ok(box.fold.h >= 40, `the fold is ${box.fold.h} px high`);
    assert.ok(box.fold.top >= box.head.top && box.fold.bottom <= box.head.bottom, `the fold ${JSON.stringify(box.fold)} stays in its row ${JSON.stringify(box.head)}`);
    assert.ok(box.fold.bottom <= box.row.top, `the fold ends at ${box.fold.bottom}, the first project starts at ${box.row.top}`);
    assert.equal(box.bottomHits, 'projects:fold', 'a tap on the lowest pixel of the fold reaches it');
    assert.deepEqual(t.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { if (t) await t.close(); await u.close(); await own.stop(); }
});

// IMPROVE5 gui-3 (note 25): a project made with the + of the heading while the Projects were folded was saved, and the
// toast said so, but the list stayed folded: 'Projects (4)', and the new project was nowhere to be seen (the probe
// v-gui3 of the review of 1b71d6a). Making a project opens the fold, so that it shows; the focus stays where it went
// before (on New project). On its own account, so that it has these projects alone.
test('a project made while the Projects are folded opens the fold and shows, and the focus stays on New project', async () => {
  const own = await stack(); own.model.script(script);
  const u = await open(own, { viewport: { width: 1280, height: 800 } }), p = u.page;
  try {
    await u.sl(() => { const sl = window.__sl; for (let k = 1; k <= 3; k++) sl.projects.push({ id: 'gp' + k, name: 'Garden ' + k, instructions: '' }); sl.saveProjects(); sl.renderAll(); });
    await p.waitForSelector('#chatList [data-key="project:gp3"]');
    const fold = () => p.$eval('#chatList [data-key="projects:fold"]', b => [b.textContent.trim(), b.getAttribute('aria-expanded')]);
    const shown = () => p.$$eval('#chatList .chat-link[data-key^="project:"]', ls => ls.filter(l => l.getClientRects().length).map(l => l.textContent));
    await p.click('#chatList [data-key="projects:fold"]');
    assert.deepEqual(await fold(), ['Projects (3)', 'false']);
    assert.deepEqual(await shown(), []);
    await p.click('#chatList [data-key="new-project"]');
    await p.waitForSelector('#editor[open]');
    await p.fill('#ed-name', 'Brand new orchard');
    await p.click('#edSave');
    await p.waitForFunction(() => !document.getElementById('editor').open);
    await p.waitForSelector('#chatList[aria-busy="false"]', { state: 'attached' });
    assert.deepEqual(await fold(), ['Projects', 'true'], 'the fold is open');
    assert.deepEqual(await shown(), ['Garden 1', 'Garden 2', 'Garden 3', 'Brand new orchard'], 'the new project shows');
    assert.equal(await p.locator('#chatList .chat-link', { hasText: 'Brand new orchard' }).isVisible(), true);
    assert.equal(await p.evaluate(() => document.getElementById('toast').textContent), 'Project saved');
    assert.equal(await p.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label')), 'New project', 'the focus as before');
    assert.deepEqual(await u.sl(() => Object.keys(localStorage).filter(k => /projects\.fold/.test(k))), [], 'the fold is open in this browser, after a reload too');
    // Saving a project that was there already leaves the fold as it is.
    await p.click('#chatList [data-key="projects:fold"]');
    assert.deepEqual(await fold(), ['Projects (4)', 'false']);
    await u.sl(async () => { const { editProject } = await import('/app/features/projects.js'); editProject(window.__sl.projects[0]); });
    await p.waitForSelector('#editor[open]');
    await p.fill('#ed-name', 'Garden one');
    await p.click('#edSave');
    await p.waitForFunction(() => !document.getElementById('editor').open);
    assert.deepEqual(await fold(), ['Projects (4)', 'false'], 'an edit keeps the fold');
    assert.deepEqual(u.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await u.close(); await own.stop(); }
});

test('the page logged no errors', () => {
  for (const u of [ui, other, phone]) if (u) assert.deepEqual(u.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
