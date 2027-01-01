'use strict';
// Delete with Undo (ui/toast.js undoable): a skill, a prompt, a connector, a remembered fact, a chat and a project go the
// moment Delete or Remove is pressed, without a question, and the toast offers Undo, which puts the item back in its
// place. Nothing of such a delete reaches the server before its Undo is over (core/sync.js holdDoc, holdDelete and the
// chats held for it), and what it takes along (the names the privacy mask found in the text, a chat's shared links and
// files, a project's files) goes only then, also when the page went meanwhile. Its end: 8 seconds, longer while the
// pointer rests on the toast, until it is closed with Popups 'Stay until closed' (at most 2 minutes); Close, another
// toast, a question, a reload, and Lock now end it at once, and the delete is made. Ctrl+Z outside a text field is its
// Undo.
// With a Sleutel of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test test/ui/undo.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

const PASS = 'a made-up passphrase for undo';
let app, ui, page;
// Every save of the settings that leaves the page for the server (core/sync.js sendDoc), with what it sent.
const puts = [];
// The body of every POST /api/batch the page sends (encryption is off until the last test), and the saves of the projects
// and the deletes of project files.
const batches = [], asks = [];
before(async () => {
  app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));     // nothing on this computer is asked
  ui.ctx.on('request', r => { if (r.method() === 'PUT' && new URL(r.url()).pathname === '/api/settings') puts.push(r.postData() || ''); });
  // What goes up of chats (every batch, read as it left), of the projects and of their files.
  ui.ctx.on('request', r => {
    const u = new URL(r.url());
    if (r.method() === 'POST' && u.pathname === '/api/batch') { try { batches.push(r.postDataJSON() || {}); } catch { batches.push({}); } }
    if ((r.method() === 'PUT' && u.pathname === '/api/projects') || (r.method() === 'DELETE' && u.pathname.startsWith('/api/kb/'))) asks.push(`${r.method()} ${u.pathname}`);
  });
  // The page gets a clock that the tests move on where they wait for the Undo to end (time also runs by itself).
  await page.clock.install();
  await ui.reload();
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// A test that failed halfway leaves nothing open, and no Undo waiting, for the next one.
beforeEach(async () => {
  await page.evaluate(async () => {
    const t = await import('/app/ui/toast.js'); if (t.endUndo) t.endUndo();
    (await import('/app/ui/menu.js')).closeMenu();
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    for (const id of ['editor', 'panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); }
  });
});

/* ================= what the tests share ================= */

const S = (fn, arg) => ui.sl(fn, arg);
async function until(see, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
// The mark the privacy mask keeps the names of one of your own texts under (features/mask.js textMark): a name put
// there by hand stands for a name the local model found in that text.
const markOf = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 + t.charCodeAt(i)) | 0; return t.length.toString(36) + '.' + (h >>> 0).toString(36); };
const seenUnder = mark => S(m => (window.__sl.S.maskSeen || {})[m] || null, mark);
// The settings as they are now, set by hand and sent; the test goes on once the server holds them.
async function settle(set) {
  await S(set => { const sl = window.__sl; Object.assign(sl.S, JSON.parse(set)); sl.saveSettings(); sl.renderModes(); }, JSON.stringify(set));
  await inStep();
}
// A round, and the settings on the server are those of the page.
async function inStep() {
  await S(() => window.__sl.sync.push());
  await until(async () => { await S(() => window.__sl.sync.push()); const here = await S(() => JSON.stringify([window.__sl.S.skills, window.__sl.S.prompts, window.__sl.S.connectors, window.__sl.S.memory.items]));
    const s = await probe.settingsOnServer(app); return !!s && JSON.stringify([s.skills, s.prompts, s.connectors, (s.memory || {}).items]) === here; }, 'the settings on the server');
}
const onServer = async list => { const s = await probe.settingsOnServer(app); return list === 'memory' ? ((s.memory || {}).items || []).map(x => x.id) : (s[list] || []).map(x => x.id); };
const idsHere = list => S(l => (l === 'memory' ? window.__sl.S.memory.items : window.__sl.S[l]).map(x => x.id), list);
// What the toast shows: whether it is on, its role, its words, its buttons and the title of Undo.
const toastNow = () => page.evaluate(() => {
  const t = document.getElementById('toast'), u = t.querySelector('.toast-undo');
  return { on: t.classList.contains('is-on'), role: t.getAttribute('role'), text: (t.querySelector('.toast-text') || t).textContent,
    buttons: [...t.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || b.textContent), undo: u ? u.title : null };
});
const withUndo = text => ({ on: true, role: 'status', text, buttons: ['Undo', 'Close message'], undo: 'Undo (Ctrl+Z)' });
const asked = () => page.evaluate(() => document.getElementById('confirm').open);
const undo = () => page.click('#toast .toast-undo');
const closeIt = () => page.click('#toast .toast-x');
// What has the focus: its name for a screen reader where it has one of its own, else its id.
const focused = () => page.evaluate(() => { const a = document.activeElement; return a && a !== document.body ? a.getAttribute('aria-label') || a.id || a.textContent : null; });
async function focusIs(name, why) {
  await page.waitForFunction(n => { const a = document.activeElement; return !!a && (a.getAttribute('aria-label') || a.id) === n; }, name, { timeout: 5000 }).catch(() => {});
  assert.equal(await focused(), name, why);
}
async function settingsPage(id, ready) {
  await S(t => window.__sl.openSettingsTab(t), id);
  await page.waitForSelector('#settings[open]'); if (ready) await page.waitForSelector(ready);
}
const closeSettings = async () => { if (await page.evaluate(() => document.getElementById('settings').open)) { await page.click('#setClose'); await page.waitForFunction(() => !document.getElementById('settings').open); } };
async function fromMenu(name, line) {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: line, exact: true }).click();
}
const names = box => page.$$eval(`#${box} .pn-row`, rs => rs.filter(r => r.getClientRects().length).map(r => r.querySelector('.pn-main b').textContent));
// The page has its list of shared links (features/shares.js asks for it four seconds after a load): until then the Delete
// of a chat also says that any shared links stop working too (IMPROVE4 note 16), so a test of the words of a Delete right
// after a reload waits for it.
async function sharesKnown() {
  await page.evaluate(async () => { window.__shares = await import('/app/features/shares.js'); });
  await page.waitForFunction(() => window.__shares.linksNote('') === '', null, { timeout: 20000 });
}
// A delete, then no question: the toast with the label and its two buttons.
async function deletedWith(label, act) {
  await page.evaluate(() => { const t = document.getElementById('toast'); t.textContent = ''; t.classList.remove('is-on'); });
  await act();
  await sleep(150);
  assert.equal(await asked(), false, 'no question opens');
  await page.waitForFunction(l => { const t = document.querySelector('#toast .toast-text'); return !!t && t.textContent === l; }, label, { timeout: 5000 });
  assert.deepEqual(await toastNow(), withUndo(label));
}
// No save of the settings goes to the server for a round: one is asked for, and waited for.
async function noSaveGoes(why) {
  await S(() => window.__sl.sync.push()); await sleep(300); await S(() => window.__sl.sync.push());
  assert.deepEqual(puts, [], why);
}

const SKILLS = [{ id: 'alpha', name: 'Alpha', on: false, instructions: 'Say A.' }, { id: 'beta', name: 'Beta', on: true, instructions: 'Sign as Jan Vermeulen.' },
  { id: 'gamma', name: 'Gamma', on: false, instructions: 'Say G.' }];
const BETA = markOf('Beta\nSign as Jan Vermeulen.');

/* ================= a skill ================= */

test('a skill deleted in Settings › Tools goes at once, without a question, and Undo puts it back where it was', async () => {
  await settle({ skills: SKILLS, maskSeen: { [BETA]: ['Jan Vermeulen'] } });
  await settingsPage('tools', '#setSkills .pn-row');
  puts.length = 0;
  // The ⋯ of the row › Delete: the row goes, the toast offers Undo; the focus is on the row that took its place.
  await deletedWith('Skill deleted', () => fromMenu('Beta', 'Delete'));
  assert.deepEqual(await idsHere('skills'), ['alpha', 'gamma']);
  assert.deepEqual(await names('setSkills'), ['Alpha', 'Gamma']);
  await focusIs('Options for Gamma', 'the focus is on the row that took its place, not in the toast');
  assert.deepEqual(await seenUnder(BETA), ['Jan Vermeulen'], 'the names found in the skill stay while it can be undone');
  await noSaveGoes('nothing of the delete goes to the server while it can be undone');
  assert.deepEqual(await onServer('skills'), ['alpha', 'beta', 'gamma']);
  // Undo: back at its place with its id, its row drawn again with the focus on its ⋯.
  await undo();
  assert.deepEqual(await idsHere('skills'), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(await S(() => window.__sl.S.skills[1]), SKILLS[1]);
  await page.waitForFunction(() => [...document.querySelectorAll('#setSkills .pn-main b')].some(b => b.textContent === 'Beta'));
  assert.deepEqual(await names('setSkills'), ['Alpha', 'Beta', 'Gamma']);
  await focusIs('Options for Beta', 'the focus is back on the ⋯ of the skill');
  assert.equal((await toastNow()).on, false, 'the toast went with the Undo');
  await noSaveGoes('the settings are those of the server again: nothing goes');
  assert.deepEqual(await seenUnder(BETA), ['Jan Vermeulen']);

  // Delete in its editor: the editor closes, and Undo puts the skill back as it was.
  await fromMenu('Beta', 'Edit'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-name', 'Beta two');
  await deletedWith('Skill deleted', () => page.click('#edDelete'));
  await page.waitForFunction(() => !document.getElementById('editor').open);
  assert.deepEqual(await idsHere('skills'), ['alpha', 'gamma']);
  await undo();
  assert.deepEqual(await S(() => window.__sl.S.skills.map(k => k.name)), ['Alpha', 'Beta', 'Gamma'], 'what was typed in the editor is not saved');
  await focusIs('Options for Beta', 'the focus is on the ⋯ of the skill');
  await noSaveGoes('nothing went for the delete and its Undo');

  // Close makes the delete go: only then do the names found in it go, and the server loses it.
  await deletedWith('Skill deleted', () => fromMenu('Beta', 'Delete'));
  assert.deepEqual(await seenUnder(BETA), ['Jan Vermeulen']);
  await closeIt();
  assert.equal((await toastNow()).on, false);
  // They go once the round that the delete asks for shows that it stays gone (another device may bring it back).
  await until(async () => (await seenUnder(BETA)) === null, 'the names found in the deleted skill to go with the delete');
  await until(async () => { await S(() => window.__sl.sync.push()); return !(await onServer('skills')).includes('beta'); }, 'the delete on the server');
  assert.deepEqual(await onServer('skills'), ['alpha', 'gamma']);
});

/* ================= a prompt and a connector ================= */

test('a prompt and a connector go at once with Undo, which puts them back in their place; Close makes the delete', async () => {
  const prompts = await S(() => window.__sl.S.prompts.map(p => ({ ...p })));
  await settle({ connectors: [{ id: 'tickets', name: 'tickets', url: 'https://tickets.example.com/mcp', token: 'tok-made-up-111', on: true }, { id: 'wiki', name: 'wiki', url: 'https://wiki.example.com/mcp', on: false }] });
  try {
    await settingsPage('prompts', '#setPrompts .pn-row');
    puts.length = 0;
    const ids = await idsHere('prompts'), email = ids[prompts.findIndex(p => p.name === 'email')];
    await deletedWith('Prompt deleted', () => fromMenu('/email', 'Delete'));
    assert.deepEqual(await idsHere('prompts'), ids.filter(i => i !== email));
    await undo();
    assert.deepEqual(await idsHere('prompts'), ids);
    await focusIs('Options for /email', 'the focus is back on the ⋯ of the prompt');
    // From its editor, and closed: the server loses it.
    await fromMenu('/email', 'Edit'); await page.waitForSelector('#editor[open]');
    await deletedWith('Prompt deleted', () => page.click('#edDelete'));
    await noSaveGoes('nothing of the delete went while it could be undone');
    await closeIt();
    await until(async () => { await S(() => window.__sl.sync.push()); return !(await onServer('prompts')).includes(email); }, 'the delete of the prompt on the server');

    await settingsPage('tools', '#setConnectors .pn-row');
    puts.length = 0;
    await deletedWith('Connector removed', () => fromMenu('tickets', 'Remove'));
    assert.deepEqual(await idsHere('connectors'), ['wiki']);
    await undo();
    assert.deepEqual(await S(() => window.__sl.S.connectors.map(c => [c.id, c.token || ''])), [['tickets', 'tok-made-up-111'], ['wiki', '']], 'it comes back with its token');
    await focusIs('Options for tickets', 'the focus is back on the ⋯ of the connector');
    await noSaveGoes('nothing went for the removal and its Undo');
    await fromMenu('tickets', 'Edit'); await page.waitForSelector('#editor[open]');
    await deletedWith('Connector removed', () => page.click('#edDelete'));
    await closeIt();
    await until(async () => { await S(() => window.__sl.sync.push()); return !(await onServer('connectors')).includes('tickets'); }, 'the removal on the server');
  } finally { await closeSettings(); await settle({ prompts, connectors: [] }); }
});

/* ================= a remembered fact ================= */

test('a remembered fact deleted in its row or its editor goes at once, with Undo; its names go only with the delete', async () => {
  const facts = ['The user keeps bees.', 'My sister is Els Peeters.', 'The user grows tulips.'], ELS = markOf(facts[1]);
  await settle({ memory: { on: true, items: facts.map((text, i) => ({ id: 'm' + i, text, at: 1000 + i })) }, maskSeen: { [ELS]: ['Els Peeters'] } });
  await settingsPage('personal', '#setMemory .mem-row');
  puts.length = 0;
  await deletedWith('Forgotten', () => page.click('#memDelete-m1'));
  assert.deepEqual(await idsHere('memory'), ['m0', 'm2']);
  await page.waitForFunction(() => !document.getElementById('memDelete-m1'));
  assert.deepEqual(await seenUnder(ELS), ['Els Peeters']);
  await undo();
  assert.deepEqual(await idsHere('memory'), ['m0', 'm1', 'm2']);
  await focusIs('Delete My sister is Els Peeters.', 'the focus is back on the Delete of the fact');
  await noSaveGoes('nothing went for the delete and its Undo');
  // From its editor: it closes; Undo, and the focus is on the Edit that opened it.
  await page.click('#memEdit-m1'); await page.waitForSelector('#editor[open]');
  await deletedWith('Forgotten', () => page.click('#edDelete'));
  await page.waitForFunction(() => !document.getElementById('editor').open);
  assert.deepEqual(await idsHere('memory'), ['m0', 'm2']);
  await undo();
  assert.deepEqual(await idsHere('memory'), ['m0', 'm1', 'm2']);
  await focusIs('Edit My sister is Els Peeters.', 'the focus is on the Edit of the fact');
  // Closed: the server loses it, and the names found in it go.
  await deletedWith('Forgotten', () => page.click('#memDelete-m1'));
  await noSaveGoes('nothing went while it could be undone');
  await closeIt();
  // They go once the round that the delete asks for shows that it stays gone (another device may bring it back).
  await until(async () => (await seenUnder(ELS)) === null, 'the names found in the fact to go with it');
  await until(async () => { await S(() => window.__sl.sync.push()); return !(await onServer('memory')).includes('m1'); }, 'the delete of the fact on the server');
  await closeSettings();
});

/* ================= what goes to the server meanwhile ================= */

test('a change made while a delete can be undone goes up at once, with the deleted skill still in its place', async () => {
  await settle({ skills: SKILLS, name: '' });
  await settingsPage('tools', '#setSkills .pn-row');
  await deletedWith('Skill deleted', () => fromMenu('Alpha', 'Delete'));
  await S(() => { window.__sl.S.name = 'Undo Tester'; window.__sl.saveSettings(); });
  await until(async () => { await S(() => window.__sl.sync.push()); return (await probe.settingsOnServer(app)).name === 'Undo Tester'; }, 'the other change on the server');
  assert.deepEqual(await onServer('skills'), ['alpha', 'beta', 'gamma'], 'the skill is still on the server');
  assert.deepEqual(await idsHere('skills'), ['beta', 'gamma'], 'and still deleted here');
  await closeIt();
  await until(async () => { await S(() => window.__sl.sync.push()); return !(await onServer('skills')).includes('alpha'); }, 'the delete on the server');
  assert.equal((await probe.settingsOnServer(app)).name, 'Undo Tester');
  await closeSettings();
});

test('a reload while a delete can be undone keeps it deleted, and the next load makes it on the server', async () => {
  await settle({ skills: SKILLS, maskSeen: { [BETA]: ['Jan Vermeulen'] } });
  await settingsPage('tools', '#setSkills .pn-row');
  puts.length = 0;
  await deletedWith('Skill deleted', () => fromMenu('Beta', 'Delete'));
  await ui.reload();
  assert.deepEqual(await idsHere('skills'), ['alpha', 'gamma']);
  assert.equal(await seenUnder(BETA), null, 'the names found in it went with it');
  await until(async () => { await S(() => window.__sl.sync.push()); return !(await onServer('skills')).includes('beta'); }, 'the delete on the server');
});

/* ================= the keys ================= */

test('Ctrl+Z undoes a delete while Undo shows, but not in the message box', async () => {
  await settle({ skills: SKILLS });
  await settingsPage('tools', '#setSkills .pn-row');
  await deletedWith('Skill deleted', () => fromMenu('Beta', 'Delete'));
  await focusIs('Options for Gamma');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await idsHere('skills'), ['alpha', 'beta', 'gamma'], 'undone with Settings open');
  await focusIs('Options for Beta');
  await closeSettings();
  // With Settings closed: + › Skills › Edit a skill › Beta › Delete.
  await page.click('#attach');
  await page.locator('.menu button', { hasText: /^Skills/ }).first().click();
  await page.locator('.menu button', { hasText: /^Edit a skill/ }).first().click();
  await page.locator('.menu button', { hasText: /^Beta/ }).first().click();
  await page.waitForSelector('#editor[open]');
  await deletedWith('Skill deleted', () => page.click('#edDelete'));
  await page.waitForFunction(() => !document.getElementById('editor').open);
  await page.focus('#input');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await idsHere('skills'), ['alpha', 'gamma'], 'in the message box Ctrl+Z is the box’s own');
  assert.equal((await toastNow()).on, true);
  await page.focus('#newChat');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await idsHere('skills'), ['alpha', 'beta', 'gamma']);
  assert.equal((await toastNow()).on, false);
});

/* ================= what ends the Undo ================= */

test('another toast or a question ends the Undo, and the delete is made', async () => {
  await settle({ skills: SKILLS, maskSeen: { [BETA]: ['Jan Vermeulen'] } });
  await settingsPage('tools', '#setSkills .pn-row');
  await deletedWith('Skill deleted', () => fromMenu('Beta', 'Delete'));
  await page.evaluate(async () => (await import('/app/ui/toast.js')).toast('Copied'));
  assert.deepEqual(await toastNow(), { on: true, role: 'status', text: 'Copied', buttons: [], undo: null });
  // The delete was made: the names found in the skill go once the round it asks for has ended.
  await until(async () => (await seenUnder(BETA)) === null, 'the delete to be made');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await idsHere('skills'), ['alpha', 'gamma'], 'nothing left to undo');
  await until(async () => { await S(() => window.__sl.sync.push()); return !(await onServer('skills')).includes('beta'); }, 'the delete on the server');
  // A question that opens (here one that ui/toast.js asks itself, as Sign out does) ends it as well.
  await deletedWith('Skill deleted', () => fromMenu('Gamma', 'Delete'));
  await page.evaluate(() => { import('/app/ui/toast.js').then(m => m.confirmDialog('Sign out?', 'A line.', 'Sign out')); });
  await page.waitForSelector('#confirm[open]');
  assert.equal((await toastNow()).on, false);
  await page.click('#cfNo');
  await page.waitForFunction(() => !document.getElementById('confirm').open);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await idsHere('skills'), ['alpha']);
  await until(async () => { await S(() => window.__sl.sync.push()); return !(await onServer('skills')).includes('gamma'); }, 'the second delete on the server');
  await closeSettings();
});

test('Undo lasts 8 s, longer while the pointer rests on it, until Close with Popups “Stay until closed”, and at most 2 minutes', async () => {
  await settle({ skills: SKILLS });
  const look = await S(() => JSON.stringify(window.__sl.S.look || null));
  try {
    await settingsPage('tools', '#setSkills .pn-row');
    await deletedWith('Skill deleted', () => fromMenu('Alpha', 'Delete'));
    await page.clock.fastForward(7000);
    assert.equal((await toastNow()).on, true, 'still there after 7 s');
    await page.clock.fastForward(1500);
    assert.equal((await toastNow()).on, false, 'gone after 8 s');
    await page.keyboard.press('Control+z');
    assert.deepEqual(await idsHere('skills'), ['beta', 'gamma'], 'the delete was made');
    // The pointer on the toast holds it; once it leaves there are 3 s at least.
    await deletedWith('Skill deleted', () => fromMenu('Beta', 'Delete'));
    await page.clock.fastForward(6500);
    await page.hover('#toast .toast-text');
    await page.clock.fastForward(20000);
    assert.equal((await toastNow()).on, true, 'held while the pointer rests on it');
    await page.mouse.move(5, 5);
    await page.clock.fastForward(2500);
    assert.equal((await toastNow()).on, true, 'still there 2.5 s after the pointer left');
    await page.clock.fastForward(1000);
    assert.equal((await toastNow()).on, false, 'gone 3 s after the pointer left');
    assert.deepEqual(await idsHere('skills'), ['gamma']);
    // Stay until closed: still there after 9 s, and after 2 minutes the delete is made and Undo goes; the toast stays.
    await S(() => { const S = window.__sl.S; S.look = { ...(S.look || {}), popups: 'stay' }; window.__sl.saveSettings(); });
    await deletedWith('Skill deleted', () => fromMenu('Gamma', 'Delete'));
    await page.clock.fastForward(9000);
    assert.deepEqual(await toastNow(), withUndo('Skill deleted'), 'still there after 9 s');
    await page.clock.fastForward(112000);
    assert.deepEqual(await toastNow(), { on: true, role: 'status', text: 'Skill deleted', buttons: ['Close message'], undo: null }, 'after 2 minutes the delete is made');
    await page.keyboard.press('Control+z');
    assert.deepEqual(await idsHere('skills'), []);
    await closeIt();
    assert.equal((await toastNow()).on, false);
  } finally { await S(l => { window.__sl.S.look = JSON.parse(l) || undefined; window.__sl.saveSettings(); }, look); await closeSettings(); }
});

/* ================= a chat and a project ================= */

// Chats of these tests ([id, title]), made in the page at the top of the list, in this order (the list shows the chats as
// they are kept), each a moment older than the one before it; the test goes on once the server has them.
async function chatsHere(list) {
  await S(l => {
    const sl = window.__sl, now = Date.now();
    l.map((x, i) => [...x, i]).reverse().forEach(([id, title, i]) => { if (!sl.app.chats.some(c => c.id === id)) sl.app.chats.unshift({ id, title, titled: true, pinned: false, createdAt: now - i * 1000, updatedAt: now - i * 1000,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'About ' + title }] }, { role: 'assistant', content: [{ type: 'text', text: 'All about ' + title }], provider: 'anthropic', model: 'claude-sonnet-5' }] }); });
    sl.saveChats(); sl.renderAll();
  }, list);
  await until(async () => { await S(() => window.__sl.sync.push()); for (const [id] of list) if (!(await probe.chatOnServer(app, id))) return false; return true; }, 'the chats on the server');
}
const named = (id, batch) => Array.isArray(batch.del) && batch.del.includes(id);
const delsOf = id => batches.filter(b => named(id, b)).length;
// A round, and a second one a moment later: no delete of the chat has left the page.
async function noDeleteGoes(id, why) {
  await S(() => window.__sl.sync.push()); await sleep(300); await S(() => window.__sl.sync.push());
  assert.equal(delsOf(id), 0, why);
}
const deletedOnServer = async id => (await probe.serverCopy(app)).deleted.some(([x]) => x === id);
// The ⋯ of a row in the list at the side (a chat or a project), and a line of its menu.
async function rowMenu(name, line, p = page) {
  const row = p.locator('#chatList .chat-item').filter({ has: p.locator(`.chat-more[aria-label="Options for ${name}"]`) });
  await row.hover(); await row.locator('.chat-more').click();
  await p.getByRole('menuitem', { name: line, exact: true }).click();
}
// The rows of the chats in the list at the side, from the top, and the control of the list that has the focus.
const rows = () => page.evaluate(() => [...document.querySelectorAll('#chatList .chat-link[data-key^="chat:"]')].map(l => l.dataset.key));
const keyFocused = () => page.evaluate(() => { const a = document.activeElement; return a && a !== document.body ? a.dataset.key || a.id || null : null; });
async function keyIs(key, why) {
  await page.waitForFunction(k => { const a = document.activeElement; return !!a && (a.dataset.key || a.id) === k; }, key, { timeout: 5000 }).catch(() => {});
  assert.equal(await keyFocused(), key, why);
}
const isHome = () => page.evaluate(() => document.getElementById('main').classList.contains('is-home'));
const openId = () => S(() => window.__sl.app.currentId);
const holds = id => S(i => window.__sl.app.chats.some(c => c.id === i), id);

test('a chat deleted from its menu goes at once, without a question; Undo puts it back where it was, open again, and nothing of it reaches the server before Close', async () => {
  await chatsHere([['ux-apricot', 'Apricot'], ['ux-bilberry', 'Bilberry'], ['ux-cherry', 'Cherry']]);
  await S(() => window.__sl.openChat('ux-bilberry'));
  const before = await rows();
  batches.length = 0;
  // The ⋯ of its row › Delete: it leaves the list, the start screen is back, and the toast offers Undo.
  await deletedWith('Chat deleted', () => rowMenu('Bilberry', 'Delete'));
  assert.deepEqual(await rows(), before.filter(k => k !== 'chat:ux-bilberry'));
  assert.equal(await openId(), null); assert.equal(await isHome(), true);
  await keyIs('chat-more:ux-cherry', 'the focus is on the row that took its place');
  await noDeleteGoes('ux-bilberry', 'nothing of the delete goes to the server while it can be undone');
  assert.ok(await probe.chatOnServer(app, 'ux-bilberry'), 'the server still has it');
  // Undo: back in its place, open again.
  await undo();
  await page.waitForFunction(() => document.querySelector('#chatList [data-key="chat:ux-bilberry"]'));
  assert.deepEqual(await rows(), before);
  assert.equal(await openId(), 'ux-bilberry');
  assert.equal(await page.textContent('#topTitle'), 'Bilberry');
  await keyIs('chat-more:ux-bilberry', 'the focus is back on its row');
  await noDeleteGoes('ux-bilberry', 'nor after Undo');

  // From the title above the conversation: the focus goes to the message box, as before.
  await deletedWith('Chat deleted', async () => { await page.click('#topTitleBtn'); await page.click('.menu button:has-text("Delete")'); });
  assert.equal(await holds('ux-bilberry'), false);
  await keyIs('input', 'the focus is in the message box');
  await noDeleteGoes('ux-bilberry', 'nothing goes before Close');
  // Close makes the delete: the server takes it, once.
  await closeIt();
  await until(async () => { await S(() => window.__sl.sync.push()); return deletedOnServer('ux-bilberry'); }, 'the delete on the server');
  assert.equal(await probe.chatOnServer(app, 'ux-bilberry'), null);
  await S(() => window.__sl.sync.push()); await sleep(300);
  assert.equal(delsOf('ux-bilberry'), 1, 'exactly one batch named it');
  assert.equal(await holds('ux-bilberry'), false);
});

test('a shared chat says so when it is deleted, and its links stay listed until the delete is made', async () => {
  await chatsHere([['ux-damson', 'Damson']]);
  const link = await S(async () => (await window.__sl.sync.api('POST', '/share', { chat: { id: 'ux-damson', title: 'Damson', messages: [{ role: 'user', text: 'About Damson' }] } })).id);
  const opens = async () => (await fetch(app.url + 'share/' + link)).status === 200;
  await settingsPage('data', '#setShares .pn-row');
  assert.ok((await names('setShares')).includes('Damson'));
  await closeSettings();
  await deletedWith('Chat deleted. Its shared link stops working too.', () => rowMenu('Damson', 'Delete'));
  // While it can be undone the link still works, and Shared links still lists it.
  await settingsPage('data', '#setShares .pn-row');
  assert.ok((await names('setShares')).includes('Damson'), 'listed while the delete can be undone');
  assert.equal(await opens(), true);
  await undo();
  assert.equal(await holds('ux-damson'), true);
  await settingsPage('data', '#setShares .pn-row');
  assert.ok((await names('setShares')).includes('Damson'), 'listed after Undo');
  assert.ok(await S(() => window.__sl.shares.some(x => x.chatId === 'ux-damson')));
  await closeSettings();
  // Closed: the link leaves the list at once, and stops working once the server has the delete.
  await deletedWith('Chat deleted. Its shared link stops working too.', () => rowMenu('Damson', 'Delete'));
  await closeIt();
  assert.equal(await S(() => window.__sl.shares.some(x => x.chatId === 'ux-damson')), false, 'the link left the list with the delete');
  await settingsPage('data');
  await page.waitForFunction(() => document.getElementById('setShares') && ![...document.querySelectorAll('#setShares .pn-main b')].some(b => b.textContent === 'Damson'));
  await until(async () => { await S(() => window.__sl.sync.push()); return !(await opens()); }, 'the link to stop working');
  await closeSettings();
});

test('a reload while a chat delete can be undone leaves the chat deleted, here and on the server', async () => {
  await chatsHere([['ux-elder', 'Elder']]);
  await deletedWith('Chat deleted', () => rowMenu('Elder', 'Delete'));
  await ui.reload();
  assert.equal(await holds('ux-elder'), false, 'not back after the reload');
  assert.ok(!(await rows()).includes('chat:ux-elder'));
  await until(async () => { await S(() => window.__sl.sync.push()); return deletedOnServer('ux-elder'); }, 'the delete on the server');
  assert.equal(await holds('ux-elder'), false);
});

test('Undo after another device changed the chat meanwhile keeps that change; after another device deleted it too, it says so and the chat stays away', async () => {
  await sharesKnown();                                      // the test before reloaded the page
  const B = await open(app);
  try {
    await chatsHere([['ux-fig', 'Fig'], ['ux-gooseberry', 'Gooseberry']]);
    await until(async () => { await B.sl(() => window.__sl.sync.pull()); return B.sl(() => ['ux-fig', 'ux-gooseberry'].every(id => window.__sl.app.chats.some(c => c.id === id))); }, 'the chats on the other device');
    batches.length = 0;
    // B renames Fig while A's delete of it can be undone; A pulls meanwhile (its copy is deleted here: it takes nothing).
    await deletedWith('Chat deleted', () => rowMenu('Fig', 'Delete'));
    await B.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'ux-fig'); c.title = 'Fig, renamed on the phone'; c.updatedAt = Date.now(); sl.saveChats(); });
    await until(async () => { await B.sl(() => window.__sl.sync.push()); return ((await probe.chatOnServer(app, 'ux-fig')) || {}).title === 'Fig, renamed on the phone'; }, 'the rename on the server');
    await S(() => window.__sl.sync.pull());
    await undo();
    await until(async () => { await S(() => window.__sl.sync.pull()); return S(() => (window.__sl.app.chats.find(c => c.id === 'ux-fig') || {}).title === 'Fig, renamed on the phone'); }, 'the rename of the other device here');
    assert.equal(delsOf('ux-fig'), 0, 'no delete of it went up');
    assert.ok(await probe.chatOnServer(app, 'ux-fig'));

    // B deletes Gooseberry too while A's delete of it can be undone: A's Undo says so, and it stays deleted.
    await deletedWith('Chat deleted', () => rowMenu('Gooseberry', 'Delete'));
    await rowMenu('Gooseberry', 'Delete', B.page);
    await B.page.click('#toast .toast-x');
    await until(async () => { await B.sl(() => window.__sl.sync.push()); return deletedOnServer('ux-gooseberry'); }, 'the delete of the other device on the server');
    await S(() => window.__sl.sync.pull());
    await undo();
    await page.waitForFunction(() => /deleted on another device/.test(document.getElementById('toast').textContent));
    assert.equal((await toastNow()).text, 'It was deleted on another device as well. It is in Settings › Data controls › Deleted chats.');
    assert.equal(await holds('ux-gooseberry'), false);
    await S(() => window.__sl.sync.pull()); await S(() => window.__sl.sync.push());
    assert.equal(await holds('ux-gooseberry'), false, 'it does not come back');
    assert.equal(delsOf('ux-gooseberry'), 0, 'this device sent no delete of it');
  } finally { await B.close(); }
});

test('Undo while offline after another device changed the chat still brings that change here, also when the page is reloaded before it was fetched', async () => {
  await chatsHere([['ux-hazel', 'Hazel']]);
  const phone = probe.asDevice(app, 'phone');
  batches.length = 0;
  await deletedWith('Chat deleted', () => rowMenu('Hazel', 'Delete'));
  await phone.editChat('ux-hazel', c => { c.title = 'Hazel, renamed on the phone'; c.updatedAt = Date.now() + 5; });
  // The pull passes over that copy (the chat is deleted here), and its cursor goes past it.
  await S(() => window.__sl.sync.pull());
  await ui.ctx.setOffline(true);
  try {
    await undo();
    await page.waitForFunction(() => document.querySelector('#chatList [data-key="chat:ux-hazel"]'));
  } finally { await ui.ctx.setOffline(false); }
  // The page goes before the fetch that Undo asked for could be made; the next load makes it.
  await ui.reload();
  await until(async () => { await S(() => window.__sl.sync.pull()); return S(() => (window.__sl.app.chats.find(c => c.id === 'ux-hazel') || {}).title === 'Hazel, renamed on the phone'); }, 'the rename of the other device here');
  assert.equal(delsOf('ux-hazel'), 0, 'no delete of it went up');
  assert.equal(((await probe.chatOnServer(app, 'ux-hazel')) || {}).title, 'Hazel, renamed on the phone');
});

test('the chat whose reply is being written: Delete stops the reply, Undo brings the chat back with what came, and Send sends again', async () => {
  await sharesKnown();                                      // the test before reloaded the page
  await page.click('#newChat');
  await ui.say('slow: Answer for Hawthorn ' + Array.from({ length: 40 }, (_, i) => 'word' + i).join(' '));
  await page.waitForFunction(() => /Answer for Hawthorn/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''));
  const id = await openId();
  await deletedWith('Chat deleted', async () => { await page.click('#topTitleBtn'); await page.click('.menu button:has-text("Delete")'); });
  await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message', null, { timeout: 5000 });
  assert.equal(await isHome(), true);
  assert.equal(await holds(id), false);
  await undo();
  assert.equal(await openId(), id);
  const kept = await S(i => { const c = window.__sl.app.chats.find(x => x.id === i), m = c.messages[c.messages.length - 1]; return { stopped: !!m.stopped, pending: !!m.pending, text: m.content.map(b => b.text || '').join('') }; }, id);
  assert.equal(kept.stopped, true, 'the reply was stopped'); assert.equal(kept.pending, false);
  assert.match(kept.text, /^Answer for Hawthorn/);
  assert.match(await page.innerText('#thread'), /Answer for Hawthorn/);
  await ui.say('say: Still here after the Undo.');
  assert.match(await ui.reply(/Still here after the Undo/), /Still here after the Undo/);
  assert.equal(await openId(), id);
});

test('Delete or Backspace on a row of the list deletes the chat at once, with Undo; the focus goes to the row that took its place', async () => {
  await chatsHere([['ux-walnut-1', 'Walnut one'], ['ux-walnut-2', 'Walnut two'], ['ux-walnut-3', 'Walnut three']]);
  await page.fill('#search', 'Walnut');
  await page.waitForFunction(() => document.querySelectorAll('#chatList .chat-link[data-key^="chat:"]').length === 3);
  const [a, b, c] = await rows();
  // In the middle: the focus goes to the row below, which took its place; Ctrl+Z brings it back, with the focus on it.
  await page.focus(`#chatList [data-key="${b}"]`);
  await deletedWith('Chat deleted', () => page.keyboard.press('Delete'));
  assert.deepEqual(await rows(), [a, c]);
  await keyIs(c, 'the row that took its place');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await rows(), [a, b, c]);
  await keyIs(b, 'back on the row of the chat');
  // The last one, on its ⋯ with Backspace (the delete key of a Mac): the row before.
  await page.focus(`#chatList [data-key="${c.replace('chat:', 'chat-more:')}"]`);
  await deletedWith('Chat deleted', () => page.keyboard.press('Backspace'));
  await keyIs(b.replace('chat:', 'chat-more:'), 'the ⋯ of the row before');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await rows(), [a, b, c]);
  // The only one the list shows: New chat.
  await page.fill('#search', 'Walnut one');
  await page.waitForFunction(() => document.querySelectorAll('#chatList .chat-link[data-key^="chat:"]').length === 1);
  await page.focus('#chatList [data-key="chat:ux-walnut-1"]');
  await deletedWith('Chat deleted', () => page.keyboard.press('Delete'));
  await keyIs('newChat', 'no row is left: New chat');
  await closeIt();
  await page.fill('#search', '');
  await until(async () => { await S(() => window.__sl.sync.push()); return deletedOnServer('ux-walnut-1'); }, 'the delete on the server');
  assert.equal(await holds('ux-walnut-2'), true); assert.equal(await holds('ux-walnut-3'), true);
});

test('Undo pressed in Settings, for a chat deleted from its row before, gives the focus back to where it came from in Settings', async () => {
  await chatsHere([['ux-sorrel', 'Sorrel soup']]);
  await page.fill('#search', 'Sorrel');
  await page.waitForFunction(() => document.querySelectorAll('#chatList .chat-link[data-key^="chat:"]').length === 1);
  await page.focus('#chatList [data-key="chat:ux-sorrel"]');
  await deletedWith('Chat deleted', () => page.keyboard.press('Delete'));
  try {
    // Settings opens over the row, which is out of reach behind it; Tab in Settings comes to the toast that stands in it.
    await settingsPage('look', '#tab-look');
    await page.focus('#tab-look');
    await page.focus('#toast .toast-undo');
    await page.keyboard.press('Enter');
    await until(() => S(() => window.__sl.app.chats.some(c => c.id === 'ux-sorrel')), 'the chat back');
    await keyIs('tab-look', 'the focus is where it came to the toast from');
  } finally { await closeSettings(); await page.fill('#search', ''); }
});

test('a project deleted from its menu or its editor goes at once with Undo; its chats and files stay as they are until the delete is made', async () => {
  const TEXT = 'Garden plans\nWrite every letter for Piet Janssens.', PIET = markOf(TEXT);
  await S(() => { const sl = window.__sl; sl.projects.push({ id: 'ux-garden', name: 'Garden plans', instructions: 'Write every letter for Piet Janssens.' }, { id: 'ux-kitchen', name: 'Kitchen' }); sl.saveProjects(); sl.renderAll(); });
  await S(async () => { const pr = window.__sl.projects.find(p => p.id === 'ux-garden'); await window.__sl.kbAdd(pr, [new File(['Where the roses go, and the beans.'], 'beds.txt', { type: 'text/plain' })]); });
  const kb = await S(() => window.__sl.projects.find(p => p.id === 'ux-garden').kb.map(d => d.id));
  assert.equal(kb.length, 1);
  await chatsHere([['ux-bed-1', 'Rose bed'], ['ux-bed-2', 'Bean bed']]);
  await S(m => { const sl = window.__sl; for (const c of sl.app.chats) if (c.id === 'ux-bed-1' || c.id === 'ux-bed-2') c.projectId = 'ux-garden'; sl.S.maskSeen = { ...(sl.S.maskSeen || {}), [m]: ['Piet Janssens'] }; sl.saveChats(); sl.saveSettings(); sl.renderAll(); }, PIET);
  await until(async () => { await S(() => window.__sl.sync.push()); const s = await probe.serverCopy(app);
    return ((s.projects || {}).data || []).some(p => p.id === 'ux-garden') && ['ux-bed-1', 'ux-bed-2'].every(id => (s.chats.find(c => c.id === id) || {}).data?.projectId === 'ux-garden'); }, 'the project and its chats on the server');
  const projects = () => S(() => window.__sl.projects.map(p => p.id));
  const inIt = () => S(() => window.__sl.app.chats.filter(c => c.projectId === 'ux-garden').map(c => c.id).sort());
  const order = await projects();
  batches.length = 0; asks.length = 0;
  const putsOf = ids => batches.filter(b => (b.put || []).some(c => ids.includes(c.id))).length;
  // The ⋯ of the project › Delete project: it goes at once, its chats move to the general list.
  await deletedWith('Project deleted', () => rowMenu('Garden plans', 'Delete project'));
  assert.deepEqual(await projects(), order.filter(id => id !== 'ux-garden'));
  assert.deepEqual(await inIt(), []);
  await keyIs('project-more:ux-kitchen', 'the focus is on the project that took its place');
  await S(() => window.__sl.sync.push()); await sleep(300); await S(() => window.__sl.sync.push());
  assert.deepEqual(asks, [], 'no save of the projects and no delete of its files while it can be undone');
  assert.equal(putsOf(['ux-bed-1', 'ux-bed-2']), 0, 'its chats do not go up without it');
  assert.deepEqual(await seenUnder(PIET), ['Piet Janssens'], 'the names found in it stay');
  // Undo: the project back in its place, with its chats in it; nothing went.
  await undo();
  assert.deepEqual(await projects(), order);
  assert.deepEqual(await inIt(), ['ux-bed-1', 'ux-bed-2']);
  await keyIs('project-more:ux-garden', 'the focus is back on its ⋯');
  await S(() => window.__sl.sync.push()); await sleep(300); await S(() => window.__sl.sync.push());
  assert.deepEqual(asks, []); assert.equal(putsOf(['ux-bed-1', 'ux-bed-2']), 0);
  // From its editor: the editor closes; Close makes the delete, and only then do its files and its names go.
  await rowMenu('Garden plans', 'Edit name and instructions'); await page.waitForSelector('#editor[open]');
  await deletedWith('Project deleted', () => page.click('#edDelete'));
  await page.waitForFunction(() => !document.getElementById('editor').open);
  assert.deepEqual(asks, []);
  await closeIt();
  // They go once the round that the delete asks for shows that it stays gone (another device may bring it back).
  await until(async () => (await seenUnder(PIET)) === null, 'the names found in it to go with the delete');
  await until(async () => { await S(() => window.__sl.sync.push()); const s = await probe.serverCopy(app);
    return !((s.projects || {}).data || []).some(p => p.id === 'ux-garden') && ['ux-bed-1', 'ux-bed-2'].every(id => !(s.chats.find(c => c.id === id) || {}).data?.projectId); }, 'the delete of the project on the server');
  await until(() => asks.includes('DELETE /api/kb/' + kb[0]), 'the delete of its file');
  assert.deepEqual(await inIt(), []);
});

// Whether the server has a project file, and the ids of the projects it has.
const kbOnServer = async id => (await fetch(`http://127.0.0.1:${app.apiPort}/api/kb/${id}`)).status === 200;
const projectsOnServer = async () => (((await probe.serverCopy(app)).projects || {}).data || []).map(p => p.id);
// A project with one file, made in the page (sl: a page's ui.sl); the test goes on once the server has both.
async function projectWithFile(sl, id, name, push) {
  await sl(([id, name]) => { const sl = window.__sl; sl.projects.push({ id, name, instructions: 'Plans for ' + name }); sl.saveProjects(); sl.renderAll(); }, [id, name]);
  await sl(async id => { const pr = window.__sl.projects.find(p => p.id === id); await window.__sl.kbAdd(pr, [new File(['Where the trees go, for ' + id], 'trees.txt', { type: 'text/plain' })]); }, id);
  const [kb] = await sl(id => window.__sl.projects.find(p => p.id === id).kb.map(d => d.id), id);
  await until(async () => { await push(); return (await kbOnServer(kb)) && (await projectsOnServer()).includes(id); }, 'the project and its file on the server');
  return kb;
}

test('a reload while a project delete can be undone leaves it deleted, and its files go from the server once the page is back', async () => {
  const kb = await projectWithFile(S, 'ux-orchard', 'Orchard', () => S(() => window.__sl.sync.push()));
  await deletedWith('Project deleted', () => rowMenu('Orchard', 'Delete project'));
  // The page goes: the delete is made as it goes (pagehide), but what it asks of the server then can be lost with the
  // page (a reload often drops it); here it is lost for sure: this page's fetch keeps the delete of a file to itself.
  await page.evaluate(() => { const f = window.fetch; window.fetch = (u, o) => (o && o.method === 'DELETE' && /\/api\/kb\//.test(String(u)) ? new Promise(() => {}) : f(u, o)); });
  await ui.reload();
  assert.equal(await S(() => window.__sl.projects.some(p => p.id === 'ux-orchard')), false, 'not back after the reload');
  await until(async () => { await S(() => window.__sl.sync.push()); return !(await projectsOnServer()).includes('ux-orchard'); }, 'the delete of the project on the server');
  await until(async () => !(await kbOnServer(kb)), 'the delete of its file on the server');
});

test('a tab that stopped at once while a project delete could be undone: its files go from the server once that Undo is long over, not before', async () => {
  // A browser of its own, so that the tabs share their storage and nothing of the other tests.
  const B = await open(app);
  let tab = null;
  try {
    const kb = await projectWithFile(B.sl, 'ux-meadow', 'Meadow', () => B.sl(() => window.__sl.sync.push()));
    await rowMenu('Meadow', 'Delete project', B.page);
    await B.page.waitForSelector('#toast .toast-undo');
    // The tab stops without a word (a crash): no pagehide, so the delete is not made there.
    const cdp = await B.ctx.newCDPSession(B.page);
    await Promise.race([cdp.send('Page.crash').catch(() => {}), sleep(2000)]);
    await Promise.race([B.page.close().catch(() => {}), sleep(3000)]);
    // A new tab of that browser, with a clock this test moves on.
    await B.ctx.clock.install();
    tab = await B.ctx.newPage();
    await tab.goto(app.url);
    await tab.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 30000 });
    const T = fn => tab.evaluate(fn);
    assert.equal(await T(() => window.__sl.projects.some(p => p.id === 'ux-meadow')), false, 'the delete stands');
    await until(async () => { await T(() => window.__sl.sync.push()); return !(await projectsOnServer()).includes('ux-meadow'); }, 'the delete of the project on the server');
    await T(() => window.__sl.sync.pull()); await sleep(500);
    assert.equal(await kbOnServer(kb), true, 'kept while its Undo could still be showing in another tab of this browser');
    await tab.clock.fastForward('03:30');
    await T(() => window.__sl.sync.pull());
    await until(async () => !(await kbOnServer(kb)), 'the delete of its file on the server');
  } finally { if (tab) await tab.close().catch(() => {}); await B.close(); }
});

test('another tab of the same browser that starts while a project delete can be undone leaves its files, and Undo keeps them', async () => {
  const B = await open(app);
  let tab = null;
  try {
    const kb = await projectWithFile(B.sl, 'ux-copse', 'Copse', () => B.sl(() => window.__sl.sync.push()));
    await rowMenu('Copse', 'Delete project', B.page);
    await B.page.waitForSelector('#toast .toast-undo');
    // A second tab (a second window, or one opened behind this one) starts and syncs while Undo shows in the first.
    tab = await B.ctx.newPage();
    await tab.goto(app.url);
    await tab.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 30000 });
    await tab.evaluate(() => window.__sl.sync.pull()); await sleep(500);
    const keptHere = () => tab.evaluate(async id => ((await (await import('/app/features/kb.js')).kbHeld()) || []).includes(id), kb);
    assert.equal(await kbOnServer(kb), true, 'the other tab leaves the file on the server while Undo shows');
    assert.equal(await keptHere(), true, 'and in this browser');
    await B.page.click('#toast .toast-undo');
    assert.equal(await B.sl(() => window.__sl.projects.some(p => p.id === 'ux-copse')), true, 'the project is back');
    await B.sl(() => window.__sl.sync.push()); await tab.evaluate(() => window.__sl.sync.pull()); await sleep(500);
    assert.equal(await kbOnServer(kb), true, 'its file is still on the server after Undo');
    assert.equal(await keptHere(), true, 'and in this browser');
  } finally { if (tab) await tab.close().catch(() => {}); await B.close(); }
});

// Another device changes the project while its delete here can be undone: the merge of the projects brings it back here
// (an edit outweighs a delete that the server never got), so the delete, once made, does not stand. What it would take
// along then stays: the files the project lists (here and on the server), its chats in it, the names found in its text.
test('a project that another device changed while its delete could be undone comes back whole: its files, its chats and the names found in it stay', async () => {
  const kb = await projectWithFile(S, 'ux-hedge', 'Hedge', () => S(() => window.__sl.sync.push()));
  const HEDGE = markOf('Hedge\nPlans for Hedge');
  await chatsHere([['ux-hedge-1', 'Holly row']]);
  await S(m => { const sl = window.__sl; sl.app.chats.find(c => c.id === 'ux-hedge-1').projectId = 'ux-hedge'; sl.S.maskSeen = { ...(sl.S.maskSeen || {}), [m]: ['Piet Janssens'] }; sl.saveChats(); sl.saveSettings(); sl.renderAll(); }, HEDGE);
  await until(async () => { await S(() => window.__sl.sync.push()); return ((await probe.serverCopy(app)).chats.find(c => c.id === 'ux-hedge-1') || {}).data?.projectId === 'ux-hedge'; }, 'the chat in the project on the server');
  asks.length = 0;
  await deletedWith('Project deleted', () => rowMenu('Hedge', 'Delete project'));
  await page.hover('#toast');               // its Undo lasts while the pointer rests on it
  // The phone renames it on the server; this page pulls, and the project is back here.
  const now = await S(() => Date.now()), data = structuredClone(((await probe.serverCopy(app)).projects || {}).data || []);
  data.forEach(p => { if (p.id === 'ux-hedge') { p.name = 'Hedge, renamed on the phone'; p.updatedAt = now + 5; } });
  await probe.asDevice(app, 'phone').projects(data);
  await until(async () => { await S(() => window.__sl.sync.pull()); return S(() => window.__sl.projects.some(p => p.id === 'ux-hedge')); }, 'the project back here');
  await closeIt();
  for (let i = 0; i < 3; i++) { await S(() => window.__sl.sync.push()); await S(() => window.__sl.sync.pull()); await sleep(300); }
  const server = await probe.serverCopy(app);
  assert.deepEqual({
    here: await S(() => { const p = window.__sl.projects.find(x => x.id === 'ux-hedge'); return p ? [p.name, (p.kb || []).map(d => d.id)] : null; }),
    onServer: (((server.projects || {}).data || []).find(p => p.id === 'ux-hedge') || {}).name || null,
    fileOnServer: await kbOnServer(kb),
    fileHere: await S(async id => ((await (await import('/app/features/kb.js')).kbHeld()) || []).includes(id), kb),
    asked: asks.filter(a => a.startsWith('DELETE ')),
    chatHere: await S(() => (window.__sl.app.chats.find(c => c.id === 'ux-hedge-1') || {}).projectId || null),
    chatOnServer: ((server.chats.find(c => c.id === 'ux-hedge-1') || {}).data || {}).projectId || null,
    names: await seenUnder(HEDGE),
  }, {
    here: ['Hedge, renamed on the phone', [kb]], onServer: 'Hedge, renamed on the phone', fileOnServer: true, fileHere: true, asked: [],
    chatHere: 'ux-hedge', chatOnServer: 'ux-hedge', names: ['Piet Janssens'],
  });
});

// The same in the usual order: this page has not pulled the other device's change when the delete is made (it pulls every
// half minute, and the Undo lasts 8 s). The round the delete asks for meets the newer copy on the server and merges it,
// and the edit outweighs the delete: the project comes back, so the delete takes nothing along, not before that round
// either.
test('a project changed on another device while its delete could be undone comes back whole also when this page had not pulled that change yet', async () => {
  const kb = await projectWithFile(S, 'ux-ditch', 'Ditch', () => S(() => window.__sl.sync.push()));
  const DITCH = markOf('Ditch\nPlans for Ditch');
  await chatsHere([['ux-ditch-1', 'Reed row']]);
  await S(m => { const sl = window.__sl; sl.app.chats.find(c => c.id === 'ux-ditch-1').projectId = 'ux-ditch'; sl.S.maskSeen = { ...(sl.S.maskSeen || {}), [m]: ['Piet Janssens'] }; sl.saveChats(); sl.saveSettings(); sl.renderAll(); }, DITCH);
  await until(async () => { await S(() => window.__sl.sync.push()); return ((await probe.serverCopy(app)).chats.find(c => c.id === 'ux-ditch-1') || {}).data?.projectId === 'ux-ditch'; }, 'the chat in the project on the server');
  asks.length = 0;
  await deletedWith('Project deleted', () => rowMenu('Ditch', 'Delete project'));
  await page.hover('#toast');
  const now = await S(() => Date.now()), data = structuredClone(((await probe.serverCopy(app)).projects || {}).data || []);
  data.forEach(p => { if (p.id === 'ux-ditch') { p.name = 'Ditch, renamed on the phone'; p.updatedAt = now + 5; } });
  await probe.asDevice(app, 'phone').projects(data);
  assert.equal(await S(() => window.__sl.projects.some(p => p.id === 'ux-ditch')), false, 'this page has not pulled the change');
  await closeIt();
  for (let i = 0; i < 3; i++) { await S(() => window.__sl.sync.push()); await S(() => window.__sl.sync.pull()); await sleep(300); }
  const server = await probe.serverCopy(app);
  assert.deepEqual({
    here: await S(() => { const p = window.__sl.projects.find(x => x.id === 'ux-ditch'); return p ? [p.name, (p.kb || []).map(d => d.id)] : null; }),
    onServer: (((server.projects || {}).data || []).find(p => p.id === 'ux-ditch') || {}).name || null,
    fileOnServer: await kbOnServer(kb),
    fileHere: await S(async id => ((await (await import('/app/features/kb.js')).kbHeld()) || []).includes(id), kb),
    asked: asks.filter(a => a.startsWith('DELETE ')),
    chatHere: await S(() => (window.__sl.app.chats.find(c => c.id === 'ux-ditch-1') || {}).projectId || null),
    chatOnServer: ((server.chats.find(c => c.id === 'ux-ditch-1') || {}).data || {}).projectId || null,
    names: await seenUnder(DITCH),
  }, {
    here: ['Ditch, renamed on the phone', [kb]], onServer: 'Ditch, renamed on the phone', fileOnServer: true, fileHere: true, asked: [],
    chatHere: 'ux-ditch', chatOnServer: 'ux-ditch', names: ['Piet Janssens'],
  });
});

// A skill and a remembered fact work the same way: one that another device changed while its delete here could be
// undone comes back by the merge of the settings, so the names found in it stay with it.
const ELS_X = markOf('My sister is Els Peeters.');
async function changedMeanwhile(set, mark) {
  await settle({ ...set, maskSeen: { [mark]: ['Someone Named'] } });
  await until(async () => { const s = await probe.settingsOnServer(app); return !!(s && s.maskSeen && s.maskSeen[mark]); }, 'the names on the server');
}
const rounds = async () => { for (let i = 0; i < 3; i++) { await S(() => window.__sl.sync.push()); await S(() => window.__sl.sync.pull()); await sleep(300); } };
test('a skill changed on another device while its delete could be undone comes back with the names found in it', async () => {
  await changedMeanwhile({ skills: SKILLS }, BETA);
  await settingsPage('tools', '#setSkills .pn-row');
  await deletedWith('Skill deleted', () => fromMenu('Beta', 'Delete'));
  await page.hover('#toast');
  // The phone switches it off meanwhile: its text stays as it was.
  await probe.asDevice(app, 'phone').editSettings(d => { d.skills.find(k => k.id === 'beta').on = false; });
  await closeIt();
  await rounds();
  assert.deepEqual({ here: await idsHere('skills'), onServer: await onServer('skills'), names: await seenUnder(BETA) },
    { here: ['alpha', 'beta', 'gamma'], onServer: ['alpha', 'beta', 'gamma'], names: ['Someone Named'] });
  await closeSettings();
});
test('a remembered fact changed on another device while its delete could be undone comes back with the names found in it', async () => {
  await changedMeanwhile({ memory: { on: true, items: [{ id: 'mx', text: 'My sister is Els Peeters.', at: 1000 }] } }, ELS_X);
  await settingsPage('personal', '#setMemory .mem-row');
  await deletedWith('Forgotten', () => page.click('#memDelete-mx'));
  await page.hover('#toast');
  // The phone changes it meanwhile (when it was noted); its text stays as it was.
  await probe.asDevice(app, 'phone').editSettings(d => { d.memory.items.find(x => x.id === 'mx').at = 2000; });
  await closeIt();
  await rounds();
  assert.deepEqual({ here: await idsHere('memory'), onServer: await onServer('memory'), names: await seenUnder(ELS_X) },
    { here: ['mx'], onServer: ['mx'], names: ['Someone Named'] });
  await closeSettings();
});

test('on a phone Undo and Close are at least 40 px high', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } });
  try {
    await phone.sl(async () => { (await import('/app/ui/toast.js')).undoable('Skill deleted', () => {}, () => {}, () => {}); });
    const sizes = await phone.page.evaluate(() => [...document.querySelectorAll('#toast button')].map(b => [b.getAttribute('aria-label') || b.textContent, Math.round(b.getBoundingClientRect().height), Math.round(b.getBoundingClientRect().width)]));
    assert.deepEqual(sizes.map(s => s[0]), ['Undo', 'Close message']);
    for (const [name, h, w] of sizes) assert.ok(h >= 40 && w >= 40, `${name} is ${w}x${h}`);
    assert.equal(await phone.page.evaluate(() => document.getElementById('toast').getAttribute('role')), 'status');
    await phone.sl(async () => (await import('/app/ui/toast.js')).endUndo());
  } finally { await phone.close(); }
});

test('on a phone the toast that offers Undo lets a tap through to the button of the chat menu under it; Undo and Close take theirs', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } });
  try {
    // A chat is open, so that the top bar shows its title, the button of its menu.
    await phone.sl(() => { const sl = window.__sl, now = Date.now(); sl.app.chats.unshift({ id: 'ux-phone-top', title: 'Rhubarb', titled: true, pinned: false, createdAt: now, updatedAt: now,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'About rhubarb' }] }] }); sl.saveChats(); sl.openChat('ux-phone-top'); });
    await phone.page.waitForFunction(() => document.getElementById('topTitleBtn').getClientRects().length > 0);
    await phone.sl(async () => { (await import('/app/ui/toast.js')).undoable('Skill deleted', () => {}, () => {}, () => {}); });
    await phone.page.waitForFunction(() => document.getElementById('toast').getAnimations().length === 0);
    const hit = await phone.page.evaluate(() => {
      const at = n => { const r = n.getBoundingClientRect(); const x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return x && (x.closest('#toast button') ? 'toast ' + x.closest('button').textContent.trim() || 'toast button' : x.closest('#toast') ? 'toast' : x.closest('#topTitleBtn') ? 'topTitleBtn' : x.id || x.tagName); };
      const t = document.getElementById('toast').getBoundingClientRect(), b = document.getElementById('topTitleBtn').getBoundingClientRect();
      return { overlaps: t.bottom > b.top && t.top < b.bottom && t.right > b.left && t.left < b.right, title: at(document.getElementById('topTitleBtn')),
        undo: at(document.querySelector('#toast .toast-undo')), close: !!document.elementFromPoint(...(r => [r.left + r.width / 2, r.top + r.height / 2])(document.querySelector('#toast .toast-x').getBoundingClientRect())).closest('.toast-x') };
    });
    assert.deepEqual(hit, { overlaps: true, title: 'topTitleBtn', undo: 'toast Undo', close: true });
    await phone.sl(async () => { (await import('/app/ui/toast.js')).endUndo(); const sl = window.__sl; sl.app.chats = sl.app.chats.filter(c => c.id !== 'ux-phone-top'); sl.saveChats(); });
  } finally { await phone.close(); }
});

// The toast with Try again (ui/toast.js toastAction) stays up to two minutes: on a computer it stands under the top bar,
// as on a phone, and no longer over the buttons under the last reply (IMPROVE3 note 17, gui-2 of the review of a8a7e0b:
// all seven of them were under it). Resting on it still holds it, and Try again still runs its step, once. On a phone it
// stands where it stood. In pages of their own, without the clock of this file, before Lock now turns encryption on.
test('the toast with Try again stands under the top bar, clear of the buttons under the last reply', async () => {
  const MSG = 'Your recording could not be turned into text. The connection dropped. Choose Try again while this message shows: the recording is kept until then.';
  const offer = p => p.evaluate(async m => { window.__tried = 0; (await import('/app/ui/toast.js')).toastAction(m, 'Try again', () => { window.__tried++; }); }, MSG);
  const placed = p => p.evaluate(() => { const t = document.getElementById('toast'), r = t.getBoundingClientRect(), bar = document.querySelector('#main > .topbar').getBoundingClientRect();
    return { on: t.classList.contains('is-on'), top: Math.round(r.top), below: Math.round(r.top - bar.bottom), left: Math.round(r.left), right: Math.round(r.right) }; });
  const desk = await open(app, { viewport: { width: 1280, height: 800 } }), p = desk.page;
  try {
    await desk.use('anthropic', 'claude-haiku-5-5');
    for (let i = 0; i < 3; i++) { await desk.say('say: line ' + i + ' ' + 'word '.repeat(40)); await desk.reply(); }
    await p.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTop = s.scrollHeight; });
    await offer(p);
    await p.waitForFunction(() => document.getElementById('toast').getAnimations().length === 0);
    await p.hover('#thread .msg-assistant:last-child .prose');
    const hits = await p.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant:last-child .msg-actions button')].map(b => {
      const r = b.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return [b.getAttribute('aria-label') || b.textContent.trim(), at === b || b.contains(at) ? 'reachable' : at && at.closest('#toast') ? 'under the toast' : String(at && (at.id || at.className))];
    }));
    assert.ok(hits.length >= 5, `${hits.length} buttons under the reply`);
    assert.deepEqual(hits.filter(([, h]) => h !== 'reachable'), [], 'every button under the last reply can be clicked');
    const t = await placed(p);
    assert.ok(t.on && t.below >= 0 && t.below <= 70, `the toast stands just under the top bar: ${JSON.stringify(t)}`);
    // Resting on it holds it: the pointer is on the toast, which takes it; Try again runs its step once and closes it.
    await p.hover('#toast .toast-text');
    assert.equal(await p.evaluate(() => { const t = document.getElementById('toast'); return t.matches(':hover') && t.classList.contains('is-on'); }), true);
    await p.click('#toast .toast-act');
    assert.deepEqual(await p.evaluate(() => [window.__tried, document.getElementById('toast').classList.contains('is-on')]), [1, false]);
    assert.deepEqual(desk.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await desk.close(); }
  // On a phone it stands where it stood: under the top bar (58 px from the top, the safe area of a test phone is 0).
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } }), q = phone.page;
  try {
    await phone.say('say: A short reply.'); await phone.reply();
    await offer(q);
    await q.waitForFunction(() => document.getElementById('toast').getAnimations().length === 0);
    const t = await placed(q);
    assert.deepEqual([t.on, t.top, t.below], [true, 58, 6]);
  } finally { await phone.close(); }
});

// Up there stand other things as well: the voice bar while a reply is read aloud (its Stop), and the Find bar under the
// title (Ctrl+F). The toast with Try again stands just under them, so that Stop and the field of Find can still be
// reached, also when the voice bar or the Find bar comes while the toast shows (and it goes back up when Find closes).
// In a page of its own, with a speech synthesis that keeps reading until it is stopped.
test('the toast with Try again stands under the voice bar and the Find bar, so that their Stop and field can be reached', async () => {
  const MSG = 'Your recording could not be turned into text. The OpenAI service did not answer in time. Choose Try again while this message shows: the recording is kept until then.';
  const desk = await open(app, { viewport: { width: 1280, height: 800 } }), p = desk.page;
  try {
    await desk.ctx.addInitScript(() => {
      const fake = { speaking: false, pending: false, paused: false, speak() { this.speaking = true; }, cancel() { this.speaking = false; }, pause() {}, resume() {},
        getVoices() { return []; }, addEventListener() {}, removeEventListener() {} };
      Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true });
    });
    await desk.reload();
    await desk.use('anthropic', 'claude-haiku-5-5');
    await desk.say('say: A reply to read aloud. ' + 'word '.repeat(30)); await desk.reply();
    const offer = () => p.evaluate(async m => (await import('/app/ui/toast.js')).toastAction(m, 'Try again', () => {}), MSG);
    const still = () => p.waitForFunction(() => document.getElementById('toast').getAnimations().length === 0);
    // Which of them a click on its middle reaches, and where the toast stands.
    const reach = () => p.evaluate(() => {
      const out = {};
      for (const [name, sel] of [['Stop', '#voiceBar button'], ['Find', '.find-bar .find-field']]) {
        const e = document.querySelector(sel); if (!e || !e.getClientRects().length) { out[name] = 'absent'; continue; }
        const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + Math.min(r.width / 2, 30), r.top + r.height / 2);
        out[name] = at === e || e.contains(at) ? 'reached' : at && at.closest('#toast') ? 'under the toast' : String(at && (at.id || at.className));
      }
      const t = document.getElementById('toast').getBoundingClientRect(), v = document.getElementById('voiceBar'), f = document.querySelector('.find-bar:not([hidden])');
      out.under = [v, f].filter(Boolean).every(e => t.top >= e.getBoundingClientRect().bottom);
      return out;
    });
    const readAloud = async () => {
      await p.locator('.msg-assistant').last().hover();
      await p.locator('.msg-assistant').last().locator('button[aria-label="Read aloud"]').click();
      await p.waitForSelector('#voiceBar button');
    };
    // The voice bar and the Find bar first, then the toast.
    await readAloud();
    await p.click('#input'); await p.keyboard.press('Control+f');
    await p.waitForSelector('.find-bar:not([hidden]) .find-field');
    await offer(); await still();
    assert.deepEqual(await reach(), { Stop: 'reached', Find: 'reached', under: true });
    // The toast first, then the voice bar: the toast steps down under it.
    await p.click('#voiceBar button'); await p.waitForFunction(() => !document.getElementById('voiceBar'));
    await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('.find-bar:not([hidden])'));
    await offer(); await still();
    await readAloud(); await sleep(300);
    assert.deepEqual(await reach(), { Stop: 'reached', Find: 'absent', under: true });
    await p.click('#voiceBar button'); await p.waitForFunction(() => !document.getElementById('voiceBar'));
    // The toast first, then Find: the toast steps down under the Find bar, and back up once Find is closed.
    await offer(); await still();
    const top = () => p.evaluate(() => Math.round(document.getElementById('toast').getBoundingClientRect().top));
    const alone = await top();
    await p.click('#input'); await p.keyboard.press('Control+f');
    await p.waitForSelector('.find-bar:not([hidden]) .find-field'); await still();
    assert.deepEqual(await reach(), { Stop: 'absent', Find: 'reached', under: true });
    await p.keyboard.type('word');
    assert.equal(await p.inputValue('.find-bar .find-field'), 'word', 'what is typed in Find goes there');
    await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('.find-bar:not([hidden])')); await still();
    assert.equal(await top(), alone, 'with Find closed the toast stands where it stood before');
    assert.deepEqual(desk.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await desk.close(); }
});

/* ================= the lock (last: encryption stays on) ================= */

test('Lock now while a delete can be undone makes the delete first: once unlocked the skill is gone, and so are the names found in it', async () => {
  await settle({ skills: SKILLS });
  // Encryption on, through Settings › Security.
  await settingsPage('security');
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await page.click('#edSave');
  // The chats deleted by the tests above are in the server's trash, not encrypted: turning encryption on asks first.
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on' || (document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?'), null, { timeout: 20000 });
  if (await asked()) await page.click('#cfYes');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 20000 });
  await closeSettings();
  await S(m => { window.__sl.S.maskSeen = { [m]: ['Jan Vermeulen'] }; window.__sl.saveSettings(); }, BETA);
  await S(() => window.__sl.sync.push());
  await settingsPage('tools', '#setSkills .pn-row');
  await deletedWith('Skill deleted', () => fromMenu('Beta', 'Delete'));
  await settingsPage('security', '#lockNow');
  await page.click('#lockNow');
  await page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 10000 });
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 15000 });
  assert.deepEqual(await idsHere('skills'), ['alpha', 'gamma']);
  assert.equal(await seenUnder(BETA), null, 'the names found in the deleted skill were forgotten before the lock sealed them');
  await until(async () => { await S(() => window.__sl.sync.push()); return !(await onServer('skills')).includes('beta'); }, 'the delete on the server');
});

/* ================= a toast with a step of its own ================= */

// A toast that offers one step (ui/toast.js toastAction, IMPROVE2: Try again after a dictation that could not be turned
// into text): its words, the button and Close message, in the look and with the rules of the Undo toast. It stays until it
// is closed, replaced or used, two minutes at most; that time stops while the pointer rests on it or the focus is in it,
// and leaves 3 s at least once they go. The button runs its step once and closes the toast. It never takes the focus.
test('a toast with a step of its own stays while it is used, runs its step once, and never takes the focus', async () => {
  const TEXT = 'Your recording could not be turned into text. Choose Try again while this message shows: the recording is kept until then.';
  const show = () => page.evaluate(async t => { window.__ran = 0; (await import('/app/ui/toast.js')).toastAction(t, 'Try again', () => { window.__ran++; }); }, TEXT);
  const ran = () => page.evaluate(() => window.__ran);
  const shown = { on: true, role: 'status', text: TEXT, buttons: ['Try again', 'Close message'], undo: '' };
  await page.focus('#input');
  await show();
  assert.deepEqual(await toastNow(), shown);
  assert.equal(await focused(), 'input', 'the toast did not take the focus');
  // Two minutes, then it goes; its step never ran.
  await page.clock.fastForward(119000);
  assert.equal((await toastNow()).on, true, 'still there after 1 min 59 s');
  await page.clock.fastForward(2000);
  assert.equal((await toastNow()).on, false, 'gone after 2 minutes');
  assert.equal(await ran(), 0);
  // The pointer on it holds it; once it leaves, the time left runs on.
  await show();
  await page.clock.fastForward(100000);
  await page.hover('#toast .toast-text');
  await page.clock.fastForward(60000);
  assert.equal((await toastNow()).on, true, 'held while the pointer rests on it');
  await page.mouse.move(5, 5);
  await page.clock.fastForward(19000);
  assert.equal((await toastNow()).on, true, 'the 20 s that were left are not over yet');
  await page.clock.fastForward(1500);
  assert.equal((await toastNow()).on, false, 'gone once they are');
  // The focus in it holds it too.
  await show();
  await page.focus('#toast .toast-x');
  await page.clock.fastForward(150000);
  assert.equal((await toastNow()).on, true, 'held while the focus is in it');
  await page.focus('#input');
  await page.clock.fastForward(119000);
  assert.equal((await toastNow()).on, true);
  await page.clock.fastForward(2000);
  assert.equal((await toastNow()).on, false);
  // Close message closes it, and its step does not run.
  await show();
  await closeIt();
  assert.equal((await toastNow()).on, false);
  assert.equal(await ran(), 0);
  assert.equal(await focused(), 'input', 'the focus is back where it was');
  // The button runs the step once and closes the toast.
  await show();
  await page.click('#toast .toast-act');
  assert.deepEqual([(await toastNow()).on, await ran()], [false, 1]);
  // Once used, the toast keeps no button of its step: it cannot run twice.
  assert.equal(await page.evaluate(() => !!document.querySelector('#toast .toast-act')), false);
  assert.equal(await ran(), 1, 'once');
  // A toast after it takes its place, and the step of the one before is gone with it.
  await show();
  await page.evaluate(async () => { const b = document.querySelector('#toast .toast-act'); (await import('/app/ui/toast.js')).toast('Something else'); b.click(); });
  assert.deepEqual(await toastNow(), { on: true, role: 'status', text: 'Something else', buttons: [], undo: null });
  assert.equal(await ran(), 0);
});

// What a toast with a step of its own offered goes with it (review of IMPROVE2 part 3): gone runs once when the toast
// ends without its step (its time is over, Close message, another toast in its place), never when the step is used, and
// the toast that is left keeps no button of the step, nor what the step would have used.
test('a toast with a step of its own says when it went unused, and keeps no step once it is gone', async () => {
  const show = () => page.evaluate(async () => { window.__ran = 0; window.__gone = 0;
    (await import('/app/ui/toast.js')).toastAction('Something could not be done. Choose Try again while this message shows.', 'Try again', () => { window.__ran++; }, () => { window.__gone++; }); });
  const counts = () => page.evaluate(() => ({ ran: window.__ran, gone: window.__gone, step: !!document.querySelector('#toast .toast-act') }));
  await page.mouse.move(5, 5);
  await page.focus('#input');
  // Its time is over.
  await show();
  await page.clock.fastForward(121000);
  assert.equal((await toastNow()).on, false);
  assert.deepEqual(await counts(), { ran: 0, gone: 1, step: false });
  // Close message.
  await show();
  await closeIt();
  assert.deepEqual(await counts(), { ran: 0, gone: 1, step: false });
  // Another toast takes its place.
  await show();
  await page.evaluate(async () => (await import('/app/ui/toast.js')).toast('Something else'));
  assert.deepEqual(await counts(), { ran: 0, gone: 1, step: false });
  // Its step is used: it ran, and the toast did not go unused.
  await show();
  await page.click('#toast .toast-act');
  assert.deepEqual(await counts(), { ran: 1, gone: 0, step: false });
  await page.clock.fastForward(121000);
  assert.equal((await counts()).gone, 0, 'not later either');
});
