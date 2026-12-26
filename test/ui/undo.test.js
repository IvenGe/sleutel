'use strict';
// Delete with Undo (ui/toast.js undoable): a skill, a prompt, a connector and a remembered fact go the moment Delete or
// Remove is pressed, without a question, and the toast offers Undo, which puts the item back in its place. Nothing of
// such a delete reaches the server before its Undo is over (core/sync.js holdDoc), and what it takes along (the names
// the privacy mask found in the text) goes only then. Its end: 8 seconds, longer while the pointer rests on the toast,
// until it is closed with Popups 'Stay until closed' (at most 2 minutes); Close, another toast, a question, a reload,
// and Lock now end it at once, and the delete is made. Ctrl+Z outside a text field is its Undo.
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
before(async () => {
  app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));     // nothing on this computer is asked
  ui.ctx.on('request', r => { if (r.method() === 'PUT' && new URL(r.url()).pathname === '/api/settings') puts.push(r.postData() || ''); });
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
  assert.equal(await seenUnder(BETA), null, 'the names found in the deleted skill go with the delete');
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
  assert.equal(await seenUnder(ELS), null);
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
  assert.equal(await seenUnder(BETA), null, 'the delete was made');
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

/* ================= the lock (last: encryption stays on) ================= */

test('Lock now while a delete can be undone makes the delete first: once unlocked the skill is gone, and so are the names found in it', async () => {
  await settle({ skills: SKILLS });
  // Encryption on, through Settings › Security.
  await settingsPage('security');
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await page.click('#edSave');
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
