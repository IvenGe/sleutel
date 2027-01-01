'use strict';
// IMPROVE4 ideas-4: a project can name the computer its chats use (features/projects.js editProject, 'Computer for chats
// in this project'; saved as the project's envId). A chat of the project that has no computers of its own runs its
// commands there, as the screen of a new chat shown in the project does (sandbox/envs.js forNew); a chat that switched
// computers keeps them; a chat outside the project follows the environment for new chats; an environment that is gone
// counts as Same as other chats. Only with a Sleutel server. Seen failing at 0cd4726: the editor of a project had only
// its name and its instructions (PROBE5 of the review of 0cd4726).
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/project-computer.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

const skip = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
let app, ui, page, script = null;
const runs = [];      // the bodies of the commands the page sent to the sandbox of the server
const BUILD = { id: 'ebuild', name: 'Build', image: 'base', scope: 'chat', storage: 'ram', net: 'none', hosts: [], vars: {}, notes: '', approve: '', setup: '', start: '' };
const PROJECT = 'pbuilds';

before(async () => {
  if (skip) return;
  app = await stack(); ui = await open(app); page = ui.page;
  page.on('request', r => { if (/\/api\/sandbox\/run\b/.test(r.url())) runs.push(r.postDataJSON()); });
  app.model.script(req => req.stream && script ? script(req) : null);
  await ui.sl(async e => {
    const sl = window.__sl; sl.S.autoTitle = false; sl.S.sandbox.on = true; sl.seedEnvs();
    if (!sl.S.sandbox.envs.some(x => x.id === e.id)) sl.S.sandbox.envs.push(e);
    sl.projects.push({ id: 'pbuilds', name: 'Builds', instructions: '' });
    sl.saveProjects(); sl.saveSettings(); sl.renderModes(); sl.renderAll(); await sl.sbxLoad(true);
  }, BUILD);
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
beforeEach(async () => {
  script = null;
  if (page) await page.evaluate(() => { for (const id of ['editor', 'panel', 'settings']) { const d = document.getElementById(id); if (d && d.open) d.close(); } });
  if (page && await page.locator('.menu').count()) await page.keyboard.press('Escape');
});

const run = command => ({ name: 'run_command', input: { command, timeout_seconds: 60 } });
// The model runs one command in the first round of the reply, and then answers from its result.
const once = command => { let left = 1; script = req => (left-- > 0 && !req.results.length ? { tools: [run(command)] } : null); };
const ended = () => page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot, #thread .waiting'), null, { timeout: 120000, polling: 50 });
const askRun = async command => { const from = runs.length; once(command); await ui.say('run this: ' + command); await ended(); return runs.slice(from); };
const pillText = () => page.locator('#modes .pill .pill-text').evaluateAll(ts => ts.map(t => t.textContent).filter(t => /^Computer/.test(t)));
const envOf = b => (b.env && b.env.id) || 'default';
const projectRow = () => page.locator(`#chatList [data-key="project:${PROJECT}"]`);
// The editor of the project, from the ⋯ of its row.
async function editor() {
  await projectRow().hover();
  await page.click(`#chatList [data-key="project-more:${PROJECT}"]`);
  await page.locator('.menu button', { hasText: /^Edit name and instructions/ }).click();
  await page.waitForSelector('#editor[open]');
}
const picked = () => page.$eval('#ed-computer', s => s.options[s.selectedIndex].textContent);
const shown = () => ui.sl(p => window.__sl.app.filterProject === p, PROJECT);
const show = async on => { if ((await shown()) !== on) await projectRow().click(); };
// The lines of + › Computer, opened from the + menu, and closed again (Esc once for the submenu, once for the + menu).
async function computerLines() {
  await page.click('#attach');
  await page.locator('.menu button', { hasText: /^Computer/ }).first().click();
  await page.waitForSelector('.menu .menu-head');
  const lines = await page.$$eval('.menu button', bs => bs.map(b => b.innerText.split('\n')[0].trim()));
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  return lines;
}
const envIdOf = () => ui.sl(id => { const p = window.__sl.projects.find(x => x.id === id); return p && 'envId' in p ? p.envId : undefined; }, PROJECT);

test('the editor of a project names the computer its chats use', { skip }, async () => {
  await editor();
  const field = await page.evaluate(() => {
    const s = document.getElementById('ed-computer'), w = s.closest('.field');
    return { label: w.querySelector('label').textContent, help: (w.querySelector('.help') || {}).textContent, options: [...s.options].map(o => o.textContent) };
  });
  const envs = await ui.sl(() => window.__sl.sbxEnvs().map(e => e.name));
  assert.deepEqual(field, { label: 'Computer for chats in this project', options: ['Same as other chats', 'Default', ...envs],
    help: 'Chats in this project run their commands on this computer, unless another is switched on for the chat in +\u00a0›\u00a0Computer. It is used while the computer is on. A chat that already ran commands keeps the computer it used.' });
  assert.ok(envs.includes('Build'), envs.join(', '));
  assert.equal(await picked(), 'Same as other chats');
  await page.selectOption('#ed-computer', { label: 'Build' });
  await page.click('#edSave');
  await page.waitForFunction(() => !document.getElementById('editor').open);
  assert.equal(await envIdOf(), 'ebuild');
  // the choice is kept, and shown again
  await ui.reload();
  assert.equal(await envIdOf(), 'ebuild');
  await editor();
  assert.equal(await picked(), 'Build');
  await page.click('#edCancel');
});

test('a new chat shown in the project runs its commands on that computer; one outside it on the one for new chats', { skip }, async () => {
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.env = ''; sl.saveSettings(); sl.renderModes(); });
  await page.click('#newChat');
  await projectRow().click();                                  // the project is shown: a new chat goes into it
  assert.deepEqual(await pillText(), ['Computer: Build']);
  const inside = await askRun('echo inside');
  assert.equal(inside.length, 1);
  assert.equal(envOf(inside[0]), 'ebuild');
  const c = await ui.sl(() => { const c = window.__sl.current(); return { project: c.projectId, envId: c.envId, computers: c.computers }; });
  assert.deepEqual(c, { project: PROJECT, envId: 'ebuild', computers: undefined }, 'the first command pinned the computer it was offered');
  assert.deepEqual(await pillText(), ['Computer: Build']);
  // outside the project: the environment for new chats (Default here)
  await projectRow().click();                                  // all chats again
  await page.click('#newChat');
  assert.deepEqual(await pillText(), ['Computer']);
  const outside = await askRun('echo outside');
  assert.equal(envOf(outside[0]), 'default');
});

test('a chat of the project that switched another computer on keeps it', { skip }, async () => {
  await page.click('#newChat');
  await projectRow().click();
  await ui.sl(() => { const sl = window.__sl; for (const k of sl.computersOf(null)) sl.switchComputer(null, k, false); sl.switchComputer(null, '', true); });
  assert.deepEqual(await pillText(), ['Computer']);
  const mine = await askRun('echo mine');
  assert.equal(envOf(mine[0]), 'default', 'the computer switched on, not the project\'s');
  assert.equal(await ui.sl(() => window.__sl.current().projectId), PROJECT);
  const again = await askRun('echo again');
  assert.equal(envOf(again[0]), 'default');
  await projectRow().click();
});

test('a chat moved into the project follows it from its next command, when it has no computers of its own', { skip }, async () => {
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.env = ''; sl.saveSettings(); });
  await page.click('#newChat');
  await ui.say('say: a chat without commands'); await ended();
  const id = await ui.sl(() => window.__sl.current().id);
  assert.deepEqual(await pillText(), ['Computer']);
  await ui.sl(([id, p]) => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.projectId = p; sl.saveChats(); sl.renderAll(); }, [id, PROJECT]);
  assert.deepEqual(await pillText(), ['Computer: Build']);
  const moved = await askRun('echo moved');
  assert.equal(envOf(moved[0]), 'ebuild');
});

// The fix round of IMPROVE4 step 3. A private chat follows no project: its sandboxes go with it when it is left, and the
// computer of a project can be a shared workspace, which keeps what its commands wrote there. So a private chat started
// while the project is shown runs its commands on the computer for new chats, as it did before projects had computers.
// Seen failing on pkg-improve4-3 at 2e4f3e0: the private start screen showed Computer: Build, and the command ran there.
test('a private chat started while the project is shown runs its commands on the computer for new chats', { skip }, async () => {
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.env = ''; sl.saveSettings(); sl.renderModes(); });
  await page.click('#newChat');
  await show(true);
  assert.deepEqual(await pillText(), ['Computer: Build']);
  await page.click('#privBtn');
  assert.deepEqual(await pillText(), ['Computer'], 'the private start screen follows no project');
  const r = await askRun('echo private');
  assert.equal(r.length, 1);
  assert.equal(envOf(r[0]), 'default');
  const c = await ui.sl(() => { const c = window.__sl.current(); return { private: !!c.private, envId: c.envId }; });
  assert.deepEqual(c, { private: true, envId: '' });
  assert.deepEqual(await pillText(), ['Computer']);
  await page.click('#newChat'); await show(false);
});

// The computers switched on for the next chat are switched on the computer it follows then: that of the project shown.
// Once the next chat follows another computer (the project is no longer shown, or Private is on), they go, so that the
// computer of a project never goes along to a chat outside it. Switches that the change does not touch stay, and so do
// they when the computer for new chats changes. Seen
// failing on pkg-improve4-3 at 2e4f3e0: the chat outside the project got Build and Default as computers of its own.
test('computers switched on for the next chat while the project is shown stay with the project', { skip }, async () => {
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.env = ''; sl.saveSettings(); sl.renderModes(); });
  await page.click('#newChat');
  await show(true);
  await ui.sl(() => window.__sl.switchComputer(null, '', true));
  assert.deepEqual(await pillText(), ['Computer: Build', 'Computer: Default']);
  await show(false);
  assert.deepEqual(await pillText(), ['Computer'], 'outside the project: the computer for new chats alone');
  const r = await askRun('echo outside the project');
  assert.equal(envOf(r[0]), 'default');
  const c = await ui.sl(() => { const c = window.__sl.current(); return { project: c.projectId || null, computers: c.computers }; });
  assert.deepEqual(c, { project: null, computers: undefined }, 'no computers of its own');
  // Private on, after switches made in the project: they go too.
  await page.click('#newChat'); await show(true);
  await ui.sl(() => window.__sl.switchComputer(null, '', true));
  await page.click('#privBtn');
  assert.deepEqual(await pillText(), ['Computer']);
  await page.click('#privBtn');
  // A switch made outside any project stays when a project that names no computer is shown.
  await show(false);
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'pnotes', name: 'Notes', instructions: '' }); sl.saveProjects(); sl.renderAll(); });
  await ui.sl(() => window.__sl.switchComputer(null, 'ebuild', true));
  assert.deepEqual(await pillText(), ['Computer: Default', 'Computer: Build']);
  await page.click('#chatList [data-key="project:pnotes"]');
  assert.deepEqual(await pillText(), ['Computer: Default', 'Computer: Build'], 'kept: the next chat follows Default either way');
  await page.click('#chatList [data-key="project:pnotes"]');
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.env = 'ebuild'; sl.saveSettings(); sl.renderModes(); });
  assert.deepEqual(await pillText(), ['Computer: Default', 'Computer: Build'], 'kept when the computer for new chats changes, as before');
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.env = ''; sl.saveSettings(); sl.renderModes(); });
  await ui.sl(() => { const sl = window.__sl; sl.switchComputer(null, 'ebuild', false); sl.app.projects = sl.app.projects.filter(p => p.id !== 'pnotes'); sl.saveProjects(); sl.renderAll(); });
});

// Start new chats on X, in + › Computer, makes a chat's only computer the one for new chats. A chat of the project that
// was switched to Default alone, while new chats start on Default already, is offered no such line: it would change
// nothing. Seen failing on pkg-improve4-3 at 2e4f3e0: the line was offered, and its toast said New chats use Default.
test('+ › Computer offers Start new chats on a computer only when new chats do not start there yet', { skip }, async () => {
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.env = ''; sl.saveSettings(); sl.renderModes(); });
  await page.click('#newChat'); await show(true);
  await ui.say('say: hello in the project'); await ended();
  assert.equal(await ui.sl(() => window.__sl.current().projectId), PROJECT);
  await ui.sl(() => { const sl = window.__sl, c = sl.current(); for (const k of sl.computersOf(c)) sl.switchComputer(c, k, false); sl.switchComputer(c, '', true); });
  assert.deepEqual(await pillText(), ['Computer']);
  assert.deepEqual((await computerLines()).filter(l => /^Start new chats on/.test(l)), []);
  // A chat outside the project switched to Build alone still has the line.
  await page.click('#newChat'); await show(false);
  await ui.say('say: hello outside'); await ended();
  await ui.sl(() => { const sl = window.__sl, c = sl.current(); for (const k of sl.computersOf(c)) sl.switchComputer(c, k, false); sl.switchComputer(c, 'ebuild', true); });
  assert.deepEqual((await computerLines()).filter(l => /^Start new chats on/.test(l)), ['Start new chats on “Build”']);
  await page.click('#newChat');
});

test('once the environment is gone, the project counts as Same as other chats', { skip }, async () => {
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.envs = sl.S.sandbox.envs.filter(e => e.id !== 'ebuild'); sl.saveSettings(); sl.renderModes(); sl.renderAll(); });
  await page.click('#newChat');
  await projectRow().click();
  assert.deepEqual(await pillText(), ['Computer'], 'the environment for new chats');
  const gone = await askRun('echo after');
  assert.equal(envOf(gone[0]), 'default');
  await projectRow().click();
  await editor();
  assert.equal(await picked(), 'Same as other chats');
  // Default is a choice of its own: kept as '', and Same as other chats takes the choice away.
  await page.selectOption('#ed-computer', { label: 'Default' });
  await page.click('#edSave'); await page.waitForFunction(() => !document.getElementById('editor').open);
  assert.equal(await envIdOf(), '');
  await editor();
  assert.equal(await picked(), 'Default');
  await page.selectOption('#ed-computer', { label: 'Same as other chats' });
  await page.click('#edSave'); await page.waitForFunction(() => !document.getElementById('editor').open);
  assert.equal(await envIdOf(), undefined);
});

test('without a Sleutel server the editor of a project has no computer', { skip }, async () => {
  const u = await open(app), p = u.page;
  try {
    await u.ctx.addInitScript(() => { try { localStorage.removeItem('sleutel.account'); } catch {} });
    await u.ctx.route(/\/api\/me(\?|$)/, r => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"Not found"}' }));
    await p.reload();
    await p.waitForFunction(() => window.__sl && window.__sl.sync && !window.__sl.sync.on(), null, { timeout: 30000 });
    await p.click('[aria-label="New project"]');
    await p.waitForSelector('#editor[open]');
    assert.deepEqual(await p.$$eval('#edBody label', ls => ls.map(l => l.textContent)), ['Project name', 'Instructions for chats in this project']);
    assert.equal(await p.locator('#ed-computer').count(), 0);
    await p.click('#edCancel');
  } finally { await u.close(); }
});

// The nits of the recheck of IMPROVE4 step 3. While the computer is off its pills are not drawn, and they were what asked
// whether the computers switched on for the next chat still go with it (sandbox/envs.js nextComputers): Private, All
// chats and a project deleted on another device then left them there, and the chat took the project's computer, a
// shared workspace here, as one of its own. The list asks now as well, which every such change draws again
// (features/projects.js projectsPart). Seen failing on pkg-improve4-3 at ee1a020: the private chat, the chat of All
// chats and the one after the deletion were saved with Team and Default as their computers, and showed them once the
// computer was on again.
const TEAM = { id: 'eteam', name: 'Team', image: 'base', scope: 'shared', storage: 'disk', net: 'none', hosts: [], vars: {}, notes: '', approve: '', setup: '', start: '' };
// The computer on or off, as the / command and the switch in Settings › Computer do it.
const computer = on => ui.sl(on => { const sl = window.__sl; if (sl.S.sandbox.on !== on) sl.toggleSandbox(); }, on);
const savedChat = () => ui.sl(() => { const c = window.__sl.current(); return { private: !!c.private, project: c.projectId || null, computers: c.computers }; });
// A project whose computer is Team; new chats start on Default. The start screen shows the project, with Default
// switched on beside Team for the next chat, and then the computer is turned off.
async function teamDraftThenOff(id) {
  await computer(true);
  await ui.sl(([e, id]) => {
    const sl = window.__sl; sl.S.sandbox.env = '';
    if (!sl.S.sandbox.envs.some(x => x.id === e.id)) sl.S.sandbox.envs.push(e);
    if (!sl.projects.some(p => p.id === id)) sl.projects.push({ id, name: 'Team work', instructions: '', envId: e.id });
    sl.saveProjects(); sl.saveSettings(); sl.renderModes(); sl.renderAll();
  }, [TEAM, id]);
  await page.click('#newChat');
  if (!(await ui.sl(id => window.__sl.app.filterProject === id, id))) await page.click(`#chatList [data-key="project:${id}"]`);
  await ui.sl(() => window.__sl.switchComputer(null, '', true));
  assert.deepEqual(await pillText(), ['Computer: Team', 'Computer: Default']);
  await computer(false);
  assert.deepEqual(await pillText(), [], 'no computer pills while the computer is off');
}

test('a private chat started while the computer is off never takes the project\'s computer', { skip }, async () => {
  await teamDraftThenOff('pteam');
  await page.click('#privBtn');
  await ui.say('say: hello in private'); await ended();
  const c = await savedChat();
  assert.deepEqual({ private: c.private, computers: c.computers }, { private: true, computers: undefined }, 'no computers of its own');
  await computer(true);
  assert.deepEqual(await pillText(), ['Computer'], 'the computer for new chats');
  await page.click('#newChat');
});

test('a chat started from All chats while the computer is off never takes the project\'s computer', { skip }, async () => {
  await teamDraftThenOff('pteam');
  await page.click('#chatList [data-key="all-chats"]');
  assert.equal(await ui.sl(() => window.__sl.app.filterProject), null);
  await ui.say('say: hello outside the project'); await ended();
  assert.deepEqual(await savedChat(), { private: false, project: null, computers: undefined }, 'outside the project, no computers of its own');
  await computer(true);
  assert.deepEqual(await pillText(), ['Computer'], 'the computer for new chats');
  await page.click('#newChat');
});

test('a chat started after its project was deleted on another device never takes that project\'s computer', { skip }, async () => {
  await teamDraftThenOff('pgone');
  // What a sync that brings the deletion does: the projects without it (kept so, as the server has them now), and the
  // screen painted again.
  await ui.sl(() => { const sl = window.__sl; sl.app.projects = sl.app.projects.filter(p => p.id !== 'pgone'); sl.saveProjects(); sl.renderAll(); });
  assert.equal(await page.locator('#chatList [data-key="project:pgone"]').count(), 0);
  await ui.say('say: hello after the deletion'); await ended();
  assert.deepEqual(await savedChat(), { private: false, project: null, computers: undefined }, 'outside any project, no computers of its own');
  await computer(true);
  assert.deepEqual(await pillText(), ['Computer'], 'the computer for new chats');
  await page.click('#newChat');
});

// A project whose computer is Default ('') while new chats start on Default as well: the next chat follows Default either
// way, so the computers switched on for it stay when the project is shown, and when it is left. Seen failing on
// pkg-improve4-3 at ee1a020: both times the pills fell back to Computer, the switches gone.
test('a project on Default keeps the computers switched on for the next chat, shown and left', { skip }, async () => {
  await computer(true);
  await ui.sl(e => {
    const sl = window.__sl; sl.S.sandbox.env = '';
    if (!sl.S.sandbox.envs.some(x => x.id === e.id)) sl.S.sandbox.envs.push(e);
    sl.projects.push({ id: 'pdefault', name: 'On Default', instructions: '', envId: '' });
    sl.saveProjects(); sl.saveSettings(); sl.renderModes(); sl.renderAll();
  }, TEAM);
  const row = () => page.click('#chatList [data-key="project:pdefault"]');
  await page.click('#newChat');
  assert.equal(await ui.sl(() => window.__sl.app.filterProject), null);
  await ui.sl(() => window.__sl.switchComputer(null, 'eteam', true));
  assert.deepEqual(await pillText(), ['Computer: Default', 'Computer: Team']);
  await row();                                                 // shown
  assert.deepEqual(await pillText(), ['Computer: Default', 'Computer: Team'], 'kept when the project is shown');
  await row();                                                 // left
  assert.deepEqual(await pillText(), ['Computer: Default', 'Computer: Team'], 'kept when the project is left');
  await ui.say('say: hello with both'); await ended();
  assert.deepEqual((await savedChat()).computers, ['', 'eteam'], 'the chat took them');
  // Switched on while the project is shown, they stay when it is left.
  await page.click('#newChat'); await row();
  assert.deepEqual(await pillText(), ['Computer']);
  await ui.sl(() => window.__sl.switchComputer(null, 'eteam', true));
  assert.deepEqual(await pillText(), ['Computer: Default', 'Computer: Team']);
  await row();
  assert.deepEqual(await pillText(), ['Computer: Default', 'Computer: Team'], 'kept when the project is left');
  await ui.sl(() => window.__sl.switchComputer(null, 'eteam', false));
});

test('the page logged no errors', { skip }, () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
