'use strict';
// Settings › Computer: the switch and when to ask, the environments, the sandboxes that run now (sandbox/settings.js)
// and the agent programs on the sandbox computer (sandbox/agents.js); its part of Settings › Tools; Scheduled tasks and
// Shared links have pages of their own. The sandbox computer is played with page.route: what the server says runs, and
// what a command gives. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/computer-page.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
// The sandbox computer as the server describes it: what it offers, its limits, and the sandboxes of this person.
const OFFERS = { ok: true, images: [{ key: 'base', title: 'Base' }, { key: 'dev', title: 'Development' }], nets: ['none', 'limited', 'open'], storage: ['memory', 'disk'],
  features: ['workdir', 'usage', 'stop', 'packages'], defaults: { memMb: 768, cpus: 1, pids: 256, diskMb: 2048, idleMin: 30 },
  limits: { memMb: 768, cpus: 1, pids: 512, diskMb: 2048, userDiskMb: 4096, workspaces: 3, idleMin: 240, perUser: 3, commandSec: 600, jobMin: 60, setupMin: 30, packages: 40, buildMin: 30 } };
const RUNNING = more => ({ scope: 'chat', env: 'default', state: 'running', net: 'open', memMb: 768, usedMemMb: 12, busy: false, lastUse: Date.now(), setup: 'none', ...more });
// What /api/sandbox/status answers from now on: an object, or a status code for a server that fails.
async function playStatus(answer) {
  await page.unroute('**/api/sandbox/status');
  await page.route('**/api/sandbox/status', r => r.fulfill(typeof answer === 'number' ? { status: answer, contentType: 'application/json', body: '{"error":"no answer"}' }
    : { status: 200, contentType: 'application/json', body: JSON.stringify(answer) }));
}
before(async () => {
  app = await stack(); ui = await open(app, { context: { locale: 'en-US' } }); page = ui.page;
  // Chats keep their first words as their name, so that a test can find them.
  await ui.sl(() => { window.__sl.S.autoTitle = false; window.__sl.saveSettings(); });
  await playStatus({ ...OFFERS, sandboxes: [] });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// A test that failed halfway leaves nothing open for the next one.
beforeEach(async () => {
  if (page) await page.evaluate(() => {
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    for (const id of ['editor', 'panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); }
  });
});

const S = (fn, arg) => ui.sl(fn, arg);
const closeSettings = () => page.evaluate(() => { const d = document.querySelector('#settings'); if (d.open) d.close(); });
const lines = t => t.trim().replace(/\s*\n\s*/g, ' | ');
const button = (name, within = page) => within.getByRole('button', { name, exact: true });
const toast = re => page.waitForFunction(([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags], { timeout: 10000, polling: 50 });
const focusName = () => page.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? 'nothing' : a.getAttribute('aria-label') || a.id || a.textContent; });
const question = () => page.locator('#cfTitle, #cfText, #cfYes').allInnerTexts();
// Settings › Computer, once Running now has heard from the server (aria-busy: it is asking).
async function computer() {
  await S(() => window.__sl.openSettingsTab('computer'));
  await page.waitForFunction(() => { const s = document.querySelector('#setSandbox section[aria-labelledby="ss-sbxRunning"]'); return !!s && !s.querySelector('.sbx-running[aria-busy]') && !/Loading…/.test(s.innerText); }, null, { timeout: 20000, polling: 50 });
}
const running = () => page.locator('#setSandbox section[aria-labelledby="ss-sbxRunning"]');
const rowOf = key => page.locator(`#setSandbox .pn-row[data-key="${key}"]`);
// The ⋯ of a row in Settings › Computer: its lines (the menu is closed again), or one of them chosen.
async function optionsOf(name) {
  await button('Options for ' + name, page.locator('#setSandbox')).click();
  const got = await page.locator('.menu [role=menuitem]').allInnerTexts();
  await page.keyboard.press('Escape');
  return got;
}
async function option(name, line) { await button('Options for ' + name, page.locator('#setSandbox')).click(); await page.getByRole('menuitem', { name: line, exact: true }).click(); }

test('Agent programs: what an environment brings and what Look for agent programs finds on the sandbox computer, each with a terminal', async () => {
  await S(() => { const s = window.__sl.S.sandbox; s.on = true; s.envs = [...(s.envs || []), { id: 'agents', name: 'Agents', image: 'base', npm: ['@anthropic-ai/claude-code@2'] }]; window.__sl.saveSettings(); });
  // The sandbox computer is played here: it answers the look for agent programs with one.
  await page.route('**/api/sandbox/run', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ stdout: 'codex /usr/local/bin/codex\n', stderr: '', exit: 0 }) }));
  const row = cmd => page.locator(`#setAgents [data-harness="${cmd}"]`);
  try {
    await S(() => window.__sl.openSettingsTab('computer')); await page.waitForSelector('#setAgents [data-harness]');
    assert.equal(await page.textContent('#ss-setAgents'), 'Agent programs (1)');
    assert.deepEqual(await page.$$eval('#setAgents [data-harness]', c => c.map(x => x.dataset.harness)), ['claude']);
    assert.equal(lines(await row('claude').innerText()), 'Claude Code | in environment “Agents” · try: claude -p "Say hello" in the terminal | Open terminal');
    // The key goes in as a sandbox secret, and the button opens that section.
    assert.equal(await page.locator('#setAgents .sbx-note').innerText(), 'It needs a key of its own: add it as a sandbox secret in Settings › Passwords & keys. Sandbox secrets');
    // An environment of one's own is edited from the row of its program.
    await button('Options for Claude Code', row('claude')).click();
    assert.deepEqual(await page.locator('.menu [role=menuitem]').allInnerTexts(), ['Edit environment']);
    await page.keyboard.press('Escape');
    await page.click('#agentsDetect');
    await page.waitForFunction(() => /^Found/.test(document.querySelector('#agentsFound').textContent));
    assert.equal(await page.textContent('#agentsFound'), 'Found 2 agent programs on the sandbox computer.');
    assert.equal(await page.textContent('#ss-setAgents'), 'Agent programs (2)');
    assert.deepEqual(await page.$$eval('#setAgents [data-harness]', c => c.map(x => x.dataset.harness)), ['codex', 'claude']);
    assert.equal(lines(await row('codex').innerText()), 'Codex CLI | in environment “Default” · try: codex exec "Say hello" in the terminal · found at /usr/local/bin/codex | Open terminal');
    assert.equal(await row('codex').locator('.row-menu').count(), 0, 'the default environment has nothing to edit');
    await button('Open terminal', row('codex')).click();
    await page.waitForSelector('#panel[open]');
    assert.match(await page.locator('#panel').textContent(), /Terminal · Default/);
    await page.evaluate(() => document.querySelector('#panel').close());
  } finally {
    await page.unroute('**/api/sandbox/run');
    await S(() => { const s = window.__sl.S.sandbox; s.on = false; s.envs = s.envs.filter(e => e.id !== 'agents'); window.__sl.saveSettings(); });
    await closeSettings();
  }
});

test('Agent programs lists a program once after the settings came back from the server, under the name its environment has now, and drops it with it', async () => {
  const found = list => S(async list => { const f = (await import('/app/features/services.js')).found, had = f.harnesses; f.harnesses = list; return had; }, list);
  const had = await found([]);
  await S(() => { const s = window.__sl.S.sandbox; s.on = true;
    s.envs = [...(s.envs || []), { id: 'nodetools', name: 'Node tools', image: 'base', npm: ['@anthropic-ai/claude-code@2'] }];
    s.env = 'nodetools'; window.__sl.saveSettings(); });
  // The sandbox computer finds Claude Code in that environment, which brings it.
  await page.route('**/api/sandbox/run', route => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ stdout: 'claude /usr/local/bin/claude\n', stderr: '', exit: 0 }) }));
  const rows = () => page.$$eval('#setAgents [data-harness]', rs => rs.map(r => r.innerText.trim().replace(/\s*\n\s*/g, ' | ')));
  const again = () => S(() => window.__sl.refreshPart('setAgents'));
  const ONE = 'Claude Code | in environment “Node tools” · try: claude -p "Say hello" in the terminal · found at /usr/local/bin/claude | Open terminal';
  try {
    await S(() => window.__sl.openSettingsTab('computer')); await page.waitForSelector('#setAgents [data-harness]');
    await page.click('#agentsDetect');
    await page.waitForFunction(() => /^Found/.test(document.querySelector('#agentsFound').textContent));
    assert.deepEqual(await rows(), [ONE]);
    // The settings go to the server and come back as new objects, as they do a few seconds after a change: here another
    // device changes a harmless field of the environment and the page pulls, as the server of Release 1 brings no echo
    // of what this page sent itself (test/ui/sync-probe.js anew). One program.
    assert.equal(await probe.anew(app, ui, { list: 'sandbox.envs', id: 'nodetools' }), true, 'the environment came back as a new object');
    await again();
    assert.deepEqual([await rows(), await page.textContent('#ss-setAgents')], [[ONE], 'Agent programs (1)']);
    // Renamed, as on another device: the row says its name now. Deleted: its program goes with it.
    await S(() => { const s = window.__sl.S.sandbox; s.envs = s.envs.map(e => e.id === 'nodetools' ? { ...e, name: 'Node tools 2' } : e); window.__sl.saveSettings(); });
    await again();
    assert.deepEqual(await rows(), [ONE.replace('Node tools', 'Node tools 2')]);
    await S(() => { const s = window.__sl.S.sandbox; s.envs = s.envs.filter(e => e.id !== 'nodetools'); s.env = ''; window.__sl.saveSettings(); });
    await again();
    assert.deepEqual(await rows(), []);
  } finally {
    await page.unroute('**/api/sandbox/run');
    await S(() => { const s = window.__sl.S.sandbox; s.on = false; s.env = ''; s.envs = s.envs.filter(e => e.id !== 'nodetools'); window.__sl.saveSettings(); });
    await found(had); await closeSettings();
  }
});

test('Agent programs says what to do next as soon as the computer is switched on or off above it, and the switch keeps the focus', async () => {
  const computerIs = on => S(on => { const sl = window.__sl; sl.S.sandbox.on = on; sl.saveSettings(); sl.renderModes(); }, on);
  const empty = () => page.locator('#setAgents .list-empty').innerText();
  const OFF = 'Agent programs run on the sandbox computer. Turn the computer on above, then choose Look for agent programs.';
  // With the computer on it asks to look, or, after a look that found nothing (an earlier test may have looked), says how
  // to add one.
  const ON = ['Choose Look for agent programs to see which ones the sandbox computer has.',
    'No agent programs found. Add one to an environment as an npm package, then choose Look for agent programs.'];
  // What an earlier look found is put aside, so that the list is empty and its line says what to do.
  const found = list => S(async list => {
    const f = (await import('/app/features/services.js')).found, had = f.harnesses; f.harnesses = list; return had;
  }, list);
  const had = await found([]);
  await computerIs(false);
  try {
    await computer();
    assert.equal(await empty(), OFF);
    await page.click('#sbxOn');
    assert.equal(await S(() => window.__sl.S.sandbox.on), true);
    const on = await empty();
    assert.ok(ON.includes(on), `with the computer on: ${on}`);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'sbxOn');
    await page.click('#setUndo');
    assert.equal(await S(() => window.__sl.S.sandbox.on), false);
    assert.equal(await empty(), OFF);
  } finally { await computerIs(false); await found(had); await closeSettings(); }
});

// The note comes from detectHarnesses in features/services.js, and names this button.
test('Look for agent programs while the sandbox computer is still being set up says to look again in a minute', async () => {
  await S(() => { const sl = window.__sl; sl.S.sandbox.on = true; sl.saveSettings(); sl.renderModes(); });
  await page.route('**/api/sandbox/run', route => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ stdout: '', stderr: '', exit: 0, setup: 'running' }) }));
  try {
    await computer();
    await page.click('#agentsDetect');
    await page.waitForFunction(() => /^Found/.test(document.querySelector('#agentsFound').textContent));
    assert.equal(await page.textContent('#agentsFound'),
      'Found no agent program on the sandbox computer. The sandbox computer is still being set up. Look for agent programs again in a minute.');
  } finally {
    await page.unroute('**/api/sandbox/run');
    await S(() => { const sl = window.__sl; sl.S.sandbox.on = false; sl.saveSettings(); sl.renderModes(); });
    await closeSettings();
  }
});

test('Computer and Scheduled tasks are two pages, and Shared links is on Data controls', async () => {
  // The page that is shown: the group it stands under in the rail, its title, and per section in sight its heading
  // (without the count after it) and the boxes and blocks in it.
  const shown = () => page.evaluate(() => {
    const sec = document.querySelector('#settings .set-sec:not([hidden])');
    let group = document.getElementById('tab-' + sec.dataset.tab).previousElementSibling;
    while (group && !group.matches('.set-group')) group = group.previousElementSibling;
    const title = t => [...t.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
    return [group.textContent, sec.querySelector('h3').textContent, ...[...sec.querySelectorAll(':scope > .set-section, :scope > .set-plain')].filter(s => !s.hidden).map(s => {
      const t = s.querySelector(':scope > .set-section-head .set-section-title');
      return (t ? title(t) + ': ' : '') + [...s.querySelectorAll(':scope > .set-box, :scope > [data-part]')].map(n => n.id || n.dataset.part).join(', ');
    })];
  });
  try {
    await page.click('#openSettings'); await page.waitForSelector('#settings[open]');
    await page.click('#tab-computer'); await page.waitForSelector('#setSandbox > *');
    assert.deepEqual(await shown(), ['Automation', 'Computer', 'setSandbox', 'Agent programs: setAgents']);
    // The box of the sandbox draws three sections of its own.
    assert.deepEqual(await page.$$eval('#setSandbox > section .set-section-title', h => h.map(x => x.id)), ['ss-sbxComputer', 'ss-sbxEnvs', 'ss-sbxRunning']);
    await page.click('#tab-tasks');
    assert.deepEqual(await shown(), ['Automation', 'Scheduled tasks', 'Tasks: setTasks']);
    await page.click('#tab-data');
    // With sync on, Data controls also has what a sync kept aside (ui/asides.js) and the deleted chats the server keeps
    // (features/trash.js), as test/ui/menus.test.js pins in full.
    assert.deepEqual(await shown(), ['Data & privacy', 'Data controls', 'Shared links: setShares', 'Archived chats: setArchived', 'Kept aside: setAsides', 'Backup: setBackup', 'Your chats: exportBtn', 'Deleted chats: setTrash']);
  } finally { await closeSettings(); }
});

test('Use for new chats only sets where new chats start: the open chat stays in its environment, and the computer stays off', async () => {
  await S(() => { const sl = window.__sl; sl.seedEnvs(); Object.assign(sl.S.sandbox, { on: false, env: '', internet: true }); sl.saveSettings(); sl.renderModes(); });
  await ui.say('a chat that stays where it is'); await ui.reply();
  const where = () => S(() => { const sl = window.__sl, e = sl.envOfChat(sl.current()); return { forNew: sl.S.sandbox.env, on: !!sl.S.sandbox.on, chat: e ? e.name : 'Default' }; });
  const dflt = rowOf('default'), artex = rowOf('env:artex');
  try {
    await computer();
    assert.equal(lines(await dflt.innerText()), 'Default | A fresh sandbox for every chat, in memory · open internet | Default for new chats');
    assert.equal(lines(await artex.innerText()), 'ARTEX | Development image · limited network · one workspace for all chats, kept on disk | Use for new chats');
    await button('Use for new chats', artex).click();
    await toast(/^New chats use “ARTEX”\. This chat keeps its own computers: change them in \+ › Computer\.$/);
    assert.deepEqual(await where(), { forNew: 'artex', on: false, chat: 'Default' });
    assert.equal(lines(await artex.innerText()), 'ARTEX | Development image · limited network · one workspace for all chats, kept on disk | Default for new chats');
    assert.equal(lines(await dflt.innerText()), 'Default | A fresh sandbox for every chat, in memory · open internet | Use for new chats');
    // The button went with the change, so the focus is on the options of its row; the foot offers Undo.
    assert.equal(await focusName(), 'Options for ARTEX');
    assert.equal(await page.locator('#setFootNote').innerText(), 'Saved: Environment for new chats');
    await page.click('#setUndo');
    assert.deepEqual(await where(), { forNew: '', on: false, chat: 'Default' });
    assert.match(lines(await dflt.innerText()), /\| Default for new chats$/);
    assert.equal(await focusName(), 'Options for ARTEX');
    // Once more: a new chat starts in ARTEX, and the chat of before is still in Default.
    await button('Use for new chats', artex).click();
    await closeSettings();
    await page.click('#newChat');
    assert.deepEqual(await where(), { forNew: 'artex', on: false, chat: 'ARTEX' });
    await page.locator('#chatList .chat-item', { hasText: 'a chat that stays where it is' }).click();
    assert.deepEqual(await where(), { forNew: 'artex', on: false, chat: 'Default' });
  } finally {
    await closeSettings();
    await S(() => { const sl = window.__sl; sl.S.sandbox.env = ''; sl.saveSettings(); sl.renderModes(); });
  }
});

test('an environment row has its other actions under Options for its name, and + New has the ways to add one', async () => {
  await S(() => { const sl = window.__sl; sl.seedEnvs(); sl.S.sandbox.internet = true; sl.saveSettings(); });
  try {
    await computer();
    assert.deepEqual(await optionsOf('Default'), ['Terminal', 'Turn internet off', 'Commands that run without asking']);
    assert.deepEqual(await optionsOf('ARTEX'), ['Terminal', 'Edit']);
    // The internet of the default environment is saved at once, with Undo; the focus stays on the options of the row.
    await option('Default', 'Turn internet off');
    await rowOf('default').filter({ hasText: 'in memory · no network' }).waitFor();
    assert.equal(await focusName(), 'Options for Default');
    assert.deepEqual(await optionsOf('Default'), ['Terminal', 'Turn internet on', 'Commands that run without asking']);
    assert.equal(await page.locator('#setFootNote').innerText(), 'Saved: Internet in the default environment');
    await page.click('#setUndo');
    await rowOf('default').filter({ hasText: 'in memory · open internet' }).waitFor();
    assert.equal(await focusName(), 'Options for Default');
    // + New is a menu with the ways to add an environment.
    const add = page.locator('#sbxNewEnv');
    assert.deepEqual([await add.getAttribute('aria-label'), await add.getAttribute('aria-haspopup'), await add.innerText()], ['New environment', 'menu', 'New']);
    await add.click();
    assert.deepEqual(await page.locator('.menu [role=menuitem]').allInnerTexts(), ['New environment', 'From a Git repository', 'Import']);
    await page.keyboard.press('Escape');
    // Edit opens the editor; when it closes, the focus is on the options of the row again.
    await option('ARTEX', 'Edit');
    await page.waitForFunction(() => document.getElementById('editor').open && document.getElementById('edTitle').textContent === 'Edit environment');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('editor').open);
    await page.waitForFunction(() => document.activeElement && document.activeElement.getAttribute('aria-label') === 'Options for ARTEX', null, { timeout: 5000 });
    // ARTEX, once deleted, is added again from + New.
    await S(() => { const sl = window.__sl; sl.S.sandbox.envs = sl.S.sandbox.envs.filter(e => e.id !== 'artex'); sl.saveSettings(); return sl.refreshPart('setSandbox'); });
    assert.equal(await rowOf('env:artex').count(), 0);
    await add.click();
    assert.deepEqual(await page.locator('.menu [role=menuitem]').allInnerTexts(), ['New environment', 'From a Git repository', 'Import', 'Add ARTEX again']);
    await page.getByRole('menuitem', { name: 'Add ARTEX again', exact: true }).click();
    await toast(/^The ARTEX environment is back$/);
    await rowOf('env:artex').waitFor();
    assert.equal(await focusName(), 'New environment');
  } finally { await closeSettings(); }
});

test('Running now names each sandbox after its chat, the terminal or its workspace, and Stop, Remove and Stop all ask first', async () => {
  await S(() => { const sl = window.__sl; sl.seedEnvs();
    sl.S.sandbox.envs = [...sl.S.sandbox.envs.filter(e => e.id !== 'equiet'), { id: 'equiet', name: 'Quiet room', image: 'base', scope: 'shared', storage: 'disk', diskMb: 512, net: 'none' }]; sl.saveSettings(); });
  // A chat whose reply ran in sbx-chat, and a sandbox the terminal ran in without a chat.
  await ui.say('a chat with a sandbox'); await ui.reply();
  const chat = await S(() => { const c = window.__sl.current(); c.messages[c.messages.length - 1].sandboxBox = 'sbx-chat'; return { id: c.id, title: c.title }; });
  await S(async () => (await import('/app/sandbox/terminal.js')).termBoxes.add('sbx-term'));
  await page.click('#newChat');
  // Besides: the workspace of Quiet room, a sandbox this page knows nothing of, and the kept files of a deleted environment.
  await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-chat' }), RUNNING({ box: 'sbx-term', net: 'none' }), RUNNING({ box: 'sbx-quiet', env: 'equiet', scope: 'shared', net: 'none', diskMb: 512, usedMb: 3 }),
    RUNNING({ box: 'sbx-other' }), { box: 'sbx-gone', env: 'egone', scope: 'chat', state: 'stored', diskMb: 1024 }] });
  const stops = [];
  await page.route('**/api/sandbox/stop', r => { stops.push(r.request().postDataJSON()); r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
  try {
    await computer();
    assert.equal(await page.textContent('#ss-sbxRunning'), 'Running now (5)');
    assert.equal(await running().locator('.set-section-desc').innerText(), 'At most 3 at a time. A new one replaces the one unused longest: a chat\'s sandbox goes with its files; a shared workspace keeps its files.');
    const rows = (await running().locator('.pn-row').allInnerTexts()).map(lines), time = '\\d\\d:\\d\\d\\s[AP]M';
    const want = [`Default · sandbox of “${chat.title}” \\| running · memory: 12 of 768 MB · open internet · last used ${time} \\| Open chat`,
      `Default · terminal sandbox \\| running · memory: 12 of 768 MB · no network · last used ${time}`,
      `Quiet room · shared workspace \\| running · memory: 12 of 768 MB · disk: 3 of 512 MB · no network · last used ${time} \\| Stop`,
      `Default · sandbox of one chat \\| running · memory: 12 of 768 MB · open internet · last used ${time}`,
      'An environment that was deleted · sandbox of one chat \\| not running, files kept · disk: 1024 MB'];
    assert.equal(rows.length, want.length, JSON.stringify(rows));
    rows.forEach((r, i) => assert.match(r, new RegExp('^' + want[i].replace(/[()]/g, '\\$&') + '$'), r));
    assert.deepEqual(await optionsOf(`Default · sandbox of “${chat.title}”`), ['Setup log', 'Remove']);
    assert.deepEqual(await optionsOf('Quiet room · shared workspace'), ['Setup log', 'Reset']);
    assert.deepEqual(await optionsOf('An environment that was deleted · sandbox of one chat'), ['Remove']);
    // What the server offers is folded away under the list, with the buttons for all sandboxes above it.
    assert.deepEqual(await running().locator('.pn-foot button').allInnerTexts(), ['Stop all', 'Activity log']);
    const fold = running().locator('details.set-more');
    assert.equal(await fold.evaluate(d => d.open), false);
    await fold.locator('summary', { hasText: 'About this server' }).click();
    assert.equal(await fold.locator('p').innerText(), 'Limits of this server: 3 sandboxes at a time; per sandbox at most 768 MB memory, 1 processors and 2048 MB disk; 3 stored workspaces of 4096 MB together. Images: Base, Development.');
    // Remove of the sandbox of the terminal says what happens to it; Cancel leaves it.
    await option('Default · terminal sandbox', 'Remove');
    assert.deepEqual(await question(), ['Remove this sandbox?', 'Its files go. The terminal gets a new sandbox at its next command.', 'Remove sandbox']);
    await page.click('#cfNo');
    // Remove of the sandbox of a chat: the chat stays.
    await option(`Default · sandbox of “${chat.title}”`, 'Remove');
    assert.deepEqual(await question(), ['Remove this sandbox?', 'Its files go. The chat stays and gets a new sandbox at its next command.', 'Remove sandbox']);
    await page.click('#cfYes');
    await toast(/^The sandbox was removed\.$/);
    // The list is drawn again; the button that was used went with it, so the focus is on Refresh. The fold that was
    // opened stays open.
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'sbxRefresh', null, { timeout: 5000 });
    assert.equal(await fold.evaluate(d => d.open), true);
    // Stop of a workspace keeps its files.
    await button('Stop', running().locator('.pn-row[data-key="sbx-quiet"]')).click();
    assert.deepEqual(await question(), ['Stop this workspace?', 'What runs in it stops. Its files are kept; the next command starts it again.', 'Stop workspace']);
    await page.click('#cfYes');
    await toast(/^Stopped\. Its files are kept; the next command starts it again\.$/);
    // Stop all.
    await button('Stop all', running()).click();
    assert.deepEqual(await question(), ['Stop all sandboxes?', 'Every running sandbox stops. A chat\'s sandbox goes with its files; a shared workspace keeps its files.', 'Stop all']);
    await page.click('#cfYes');
    await toast(/^All your sandboxes were stopped\. Shared workspaces keep their files\.$/);
    assert.deepEqual(stops, [{ box: 'sbx-chat', wipe: true }, { box: 'sbx-quiet' }, {}]);
    // Open chat closes Settings and opens that chat, with the focus in its message box, not on the account button that
    // opened Settings.
    await closeSettings(); await page.click('#openSettings'); await computer();
    await button('Open chat', running()).click();
    await page.waitForFunction(() => !document.getElementById('settings').open);
    assert.equal(await S(() => window.__sl.current().id), chat.id);
    await sleep(100);                                 // the browser says a moment later that Settings closed
    assert.equal(await page.evaluate(() => document.activeElement.id), 'input');
  } finally {
    await page.unroute('**/api/sandbox/stop');
    await playStatus({ ...OFFERS, sandboxes: [] });
    await closeSettings();
  }
});

// A chat can go while Running now names its sandbox (deleted on another device, say). Its Open chat then opens nothing
// that is gone: it says so, Settings stays, and the list is asked for again, where the sandbox no longer has a chat.
test('Open chat of a sandbox whose chat went meanwhile says so, and Running now asks the server again', async () => {
  await ui.say('a chat that goes'); await ui.reply();
  const chat = await S(() => { const c = window.__sl.current(); c.messages[c.messages.length - 1].sandboxBox = 'sbx-goes'; return { id: c.id, title: c.title }; });
  await page.click('#newChat');
  await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-goes' })] });
  try {
    await computer();
    assert.match(lines(await rowOf('sbx-goes').innerText()), new RegExp(`^Default · sandbox of “${chat.title}” \\| .+ \\| Open chat$`));
    // The chat goes without a word to Settings, as when the news of another device takes it out (core/sync.js).
    await S(id => { const sl = window.__sl; sl.app.chats.splice(sl.app.chats.findIndex(c => c.id === id), 1); sl.saveChats(); sl.renderAll(); }, chat.id);
    assert.equal(await button('Open chat', rowOf('sbx-goes')).count(), 1);
    await button('Open chat', rowOf('sbx-goes')).click();
    await toast(/^This chat was deleted\.$/);
    assert.deepEqual([await page.evaluate(() => document.getElementById('settings').open), await S(() => window.__sl.app.currentId)], [true, null]);
    // The button that was used goes with the list asked for again, so the focus is on Refresh.
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'sbxRefresh', null, { timeout: 5000 });
    assert.match(lines(await rowOf('sbx-goes').innerText()), /^Default · sandbox of one chat \| running · /);
    assert.equal(await button('Open chat', running()).count(), 0);
  } finally {
    await playStatus({ ...OFFERS, sandboxes: [] });
    await closeSettings();
  }
});

test('Running now says when it is loading, when the server cannot be reached, when nothing runs, and what an older server lacks', async () => {
  let release = () => {};
  try {
    await computer();
    const empty = () => running().locator('.list-empty').innerText();
    assert.equal(await empty(), 'No sandboxes right now. One is made when a command runs.');
    assert.equal(await page.textContent('#ss-sbxRunning'), 'Running now');
    assert.deepEqual(await running().locator('.pn-foot button').allInnerTexts(), ['Activity log'], 'with nothing running there is nothing to stop');
    // While the server is asked.
    const held = new Promise(r => { release = r; });
    await page.unroute('**/api/sandbox/status');
    await page.route('**/api/sandbox/status', async r => { await held; await r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no answer"}' }); });
    await button('Refresh', page.locator('#setSandbox')).click();
    assert.equal(await empty(), 'Loading…');
    release();
    await page.waitForFunction(() => /could not be reached/.test(document.querySelector('#setSandbox section[aria-labelledby="ss-sbxRunning"]').innerText));
    assert.equal(await empty(), 'The sandbox computer could not be reached.');
    assert.equal(await running().locator('.set-section-desc').count(), 0);
    // An environment this server cannot run: the fold about the server opens by itself and says why.
    await playStatus({ ...OFFERS, images: [{ key: 'base', title: 'Base' }], sandboxes: [] });
    await button('Refresh', page.locator('#setSandbox')).click();
    await running().locator('details.set-more[open]').waitFor();
    assert.match(await running().locator('details.set-more').innerText(), /^About this server\s+“ARTEX” cannot run on this server as it is set up: it needs an image, a network mode, disk storage or extra packages that this server does not offer\. Run install\.sh on the server again, or edit the environment\./);
    // An older server: no list, but a note and a way to remove what it runs.
    await playStatus({ ok: true, sandboxes: [RUNNING({ box: 'sbx-old' })] });
    await button('Refresh', page.locator('#setSandbox')).click();
    await page.waitForFunction(() => /older sandbox/.test(document.querySelector('#setSandbox section[aria-labelledby="ss-sbxRunning"]').innerText));
    assert.equal(await running().locator('.pn-row').count(), 0);
    assert.equal(await running().locator('details.set-more').evaluate(d => d.open), true);
    assert.equal(await running().locator('details.set-more p').innerText(), 'This server runs an older sandbox that only knows the default environment. Run install.sh on the server again to use environments.');
    assert.equal(await button('Remove my sandboxes', running()).count(), 1);
  } finally {
    release();
    await playStatus({ ...OFFERS, sandboxes: [] });
    await closeSettings();
  }
});

test('Running now keeps its list while the page is drawn again with Settings open, and says it is loading when Settings opens anew', async () => {
  let release = () => {};
  // From now on the server answers once release() is called.
  const hold = async answer => {
    const held = new Promise(r => { release = r; });
    await page.unroute('**/api/sandbox/status');
    await page.route('**/api/sandbox/status', async r => { await held; await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) }); });
  };
  try {
    await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-one' })] });
    await computer();
    assert.equal(await page.textContent('#ss-sbxRunning'), 'Running now (1)');
    // Drawn again (after a sync, say): the list stays as it is until the server has answered.
    await hold({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-one' }), RUNNING({ box: 'sbx-two' })] });
    await S(() => window.__sl.refreshPart('setSandbox'));
    assert.equal(await running().locator('.sbx-running').getAttribute('aria-busy'), 'true');
    assert.equal(await page.textContent('#ss-sbxRunning'), 'Running now (1)');
    assert.deepEqual(await running().locator('.pn-row').evaluateAll(r => r.map(x => x.dataset.key)), ['sbx-one']);
    release();
    await rowOf('sbx-two').waitFor();
    assert.equal(await page.textContent('#ss-sbxRunning'), 'Running now (2)');
    assert.equal(await running().locator('.sbx-running').getAttribute('aria-busy'), null);
    // Settings closed and opened again: it says it is loading until the server has answered.
    await closeSettings();
    await hold({ ...OFFERS, sandboxes: [] });
    await S(() => window.__sl.openSettingsTab('computer'));
    assert.equal(await running().locator('.list-empty').innerText(), 'Loading…');
    assert.equal(await running().locator('.pn-row').count(), 0);
    release();
    await computer();
    assert.equal(await running().locator('.list-empty').innerText(), 'No sandboxes right now. One is made when a command runs.');
  } finally {
    release();
    await playStatus({ ...OFFERS, sandboxes: [] });
    await closeSettings();
  }
});

test('a log whose answer comes late stays closed when it was closed, and leaves the terminal opened in its place alone', async () => {
  // The server answers the log once release() is called; answered: that answer is in the page.
  let release = () => {}, answered = Promise.resolve();
  const hold = async (path, answer) => {
    const held = new Promise(r => { release = r; });
    await page.unroute(path);
    await page.route(path, async r => { await held; await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) }); });
    answered = page.waitForResponse(r => r.url().includes(path.replace('**', '')));
  };
  const panel = () => page.evaluate(() => ({ open: document.getElementById('panel').open, title: document.getElementById('pnTitle').textContent }));
  const input = '#panel .term-in input';
  try {
    await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-one' })] });
    await computer();
    // Activity log, closed before the server answered.
    await hold('**/api/sandbox/audit', { entries: [], text: true });
    await button('Activity log', running()).click();
    assert.deepEqual(await panel(), { open: true, title: 'Sandbox activity' });
    assert.equal(await page.locator('#pnBody .pn-note').innerText(), 'Loading…');
    await page.keyboard.press('Escape');
    release(); await answered; await sleep(300);
    assert.deepEqual(await panel(), { open: false, title: 'Sandbox activity' });
    // The setup log of a sandbox, the same.
    await hold('**/api/sandbox/log', { log: 'set up\n', state: 'done' });
    await option('Default · sandbox of one chat', 'Setup log');
    assert.deepEqual(await panel(), { open: true, title: 'Setup log' });
    await page.keyboard.press('Escape');
    release(); await answered; await sleep(300);
    assert.equal((await panel()).open, false);
    // Activity log closed, and the terminal in its place before the answer: the terminal keeps what was typed and the focus.
    await hold('**/api/sandbox/audit', { entries: [], text: true });
    await button('Activity log', running()).click();
    await page.keyboard.press('Escape');
    await option('Default', 'Terminal');
    await page.fill(input, 'echo typed before the log answered');
    release(); await answered; await sleep(300);
    assert.deepEqual(await panel(), { open: true, title: 'Terminal · Default' });
    assert.equal(await page.inputValue(input), 'echo typed before the log answered');
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#panel .term-in input')), true);
    await page.click('#pnClose');
    // A log that is still open when the answer comes shows it.
    await hold('**/api/sandbox/audit', { entries: [], text: true });
    await button('Activity log', running()).click();
    release(); await answered;
    await page.locator('#pnBody .pn-note', { hasText: 'Nothing yet.' }).waitFor();
    assert.deepEqual(await panel(), { open: true, title: 'Sandbox activity' });
    await page.click('#pnClose');
  } finally {
    release();
    await page.unroute('**/api/sandbox/audit'); await page.unroute('**/api/sandbox/log');
    await playStatus({ ...OFFERS, sandboxes: [] });
    await closeSettings();
  }
});

// The activity log as the server keeps it (api/lib/audit.js), newest first: a command of two lines of a chat of this page,
// one of the terminal, one of a private chat (written without the command), a stop, a job of a paired device, a command of
// a chat that was deleted, one of an environment that was deleted, and one of an environment of this page in a chat
// without a title. Played with page.route, as are the sandboxes.
const LOG_ENV = { id: 'elogroom', name: 'Log room', image: 'base', scope: 'chat', storage: 'ram', net: 'none' };
async function logOf() {
  await ui.say('a chat in the log'); await ui.reply();
  const chat = await S(() => ({ id: window.__sl.current().id, title: window.__sl.current().title }));
  await page.click('#newChat'); await ui.say('a chat without a title'); await ui.reply();
  const untitled = await S(() => { const c = window.__sl.current(); c.title = ''; window.__sl.saveChats(); return c.id; });
  await page.click('#newChat');
  await S(env => { const sl = window.__sl; sl.S.sandbox.envs = [...(sl.S.sandbox.envs || []).filter(e => e.id !== env.id), env]; sl.saveSettings(); }, LOG_ENV);
  const t = Date.now(), at = i => t - i * 60000;
  const entries = [
    { t: at(0), what: 'run', chat: chat.id, env: 'default', box: 'sbx-a', cmd: 'echo one\necho two', exit: 0, ms: 1200 },
    { t: at(1), what: 'run', chat: 'terminal', env: 'default', box: 'sbx-t', cmd: 'ls -la', exit: 0, ms: 300 },
    { t: at(2), what: 'run', chat: 'private', env: 'default', box: 'sbx-p', exit: 0, ms: 100 },
    { t: at(3), what: 'stop', box: 'sbx-a', wipe: true },
    { t: at(4), what: 'paired', dev: 'pd-desk', name: 'Desk', chat: chat.id, do: 'run', cmd: 'uname -a', status: 'done', decision: 'once', exit: 0, ms: 50 },
    { t: at(5), what: 'run', chat: 'chat-that-went', env: 'default', box: 'sbx-g', cmd: 'pwd', exit: 0, ms: 10 },
    { t: at(6), what: 'run', chat: chat.id, env: 'env-that-went', box: 'sbx-e', cmd: 'date', exit: 0, ms: 10 },
    { t: at(7), what: 'run', chat: untitled, env: LOG_ENV.id, box: 'sbx-r', cmd: 'x'.repeat(250), exit: 1, ms: 10 },
  ];
  await page.route('**/api/sandbox/audit', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries, text: true }) }));
  await computer();
  await button('Activity log', running()).click();
  await page.locator('#pnBody .pn-row').first().waitFor();
  return { chat, untitled };
}
const logRows = () => page.locator('#pnBody .pn-row:not([hidden])').evaluateAll(l => l.map(r => r.querySelector('code').textContent));
const cleanLog = async () => {
  await page.unroute('**/api/sandbox/audit');
  await S(id => { const sl = window.__sl; sl.S.sandbox.envs = (sl.S.sandbox.envs || []).filter(e => e.id !== id); sl.saveSettings(); }, LOG_ENV.id);
  await page.evaluate(() => { for (const id of ['panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); } });
};

test('a log entry shows its whole command on a click', async () => {
  try {
    await logOf();
    const row = page.locator('#pnBody .pn-row').first(), b = row.locator('button.log-cmd');
    assert.deepEqual([await b.locator('code').innerText(), await b.getAttribute('aria-expanded')], ['echo one …', 'false']);
    assert.equal(await row.locator('pre').count(), 0, 'folded: only the first line');
    await b.click();
    assert.deepEqual([await b.getAttribute('aria-expanded'), await row.locator('pre').innerText()], ['true', 'echo one\necho two']);
    assert.equal(await focusName(), 'echo one …');
    await b.click();
    assert.deepEqual([await b.getAttribute('aria-expanded'), await row.locator('pre:not([hidden])').count()], ['false', 0]);
    // Enter does the same.
    await page.keyboard.press('Enter');
    assert.deepEqual([await b.getAttribute('aria-expanded'), await row.locator('pre').innerText()], ['true', 'echo one\necho two']);
    await page.keyboard.press('Enter');
    assert.equal(await b.getAttribute('aria-expanded'), 'false');
    // A command over 200 characters has the button too; a short one of one line has none.
    const long = page.locator('#pnBody .pn-row').nth(7);
    assert.equal(await long.locator('button.log-cmd code').innerText(), 'x'.repeat(200) + ' …');
    await long.locator('button.log-cmd').click();
    assert.equal(await long.locator('pre').innerText(), 'x'.repeat(250));
    assert.equal(await page.locator('#pnBody .pn-row').nth(1).locator('button.log-cmd').count(), 0);
    // The rows say where each ran, and that a private chat's command was not kept.
    assert.deepEqual(await page.locator('#pnBody .pn-row').evaluateAll(l => l.map(r => r.querySelector('code').textContent)),
      ['echo one …', 'ls -la', '(private chat: command not kept)', 'Sandbox removed, with its files', 'uname -a', 'pwd', 'date', 'x'.repeat(200) + ' …']);
  } finally { await cleanLog(); }
});

test('the log filters by where it ran and by chat, and Open chat opens it', async () => {
  try {
    const { chat } = await logOf();
    const options = id => page.locator(`#${id} option`).allInnerTexts();
    // A choice made as a keyboard user makes it: on the select, which keeps the focus.
    const choose = async (id, label) => { await page.focus('#' + id); await page.selectOption('#' + id, { label }); };
    assert.deepEqual([await page.locator('label[for=sbxLogWhere]').innerText(), await page.locator('label[for=sbxLogChat]').innerText()], ['Where', 'Chat']);
    assert.deepEqual(await options('sbxLogWhere'), ['Everywhere', 'Default', 'Device “Desk”', 'An environment that was deleted', 'Log room']);
    assert.deepEqual(await options('sbxLogChat'), ['All chats', chat.title, 'The terminal', 'Private chats', 'A chat that was deleted', 'Untitled chat']);
    const ALL = ['echo one …', 'ls -la', '(private chat: command not kept)', 'Sandbox removed, with its files', 'uname -a', 'pwd', 'date', 'x'.repeat(200) + ' …'];
    assert.deepEqual(await logRows(), ALL);
    // The chat: its commands and its device's job. The focus stays on the select.
    await choose('sbxLogChat', chat.title);
    assert.deepEqual(await logRows(), ['echo one …', 'uname -a', 'date']);
    assert.equal(await focusName(), 'sbxLogChat');
    // Default as well: only the commands of that chat in Default.
    await choose('sbxLogWhere', 'Default');
    assert.deepEqual(await logRows(), ['echo one …']);
    assert.equal(await focusName(), 'sbxLogWhere');
    await choose('sbxLogChat', 'All chats');
    assert.deepEqual(await logRows(), ['echo one …', 'ls -la', '(private chat: command not kept)', 'pwd']);
    await choose('sbxLogWhere', 'Device “Desk”');
    assert.deepEqual(await logRows(), ['uname -a']);
    await choose('sbxLogWhere', 'An environment that was deleted');
    assert.deepEqual(await logRows(), ['date']);
    await choose('sbxLogChat', 'Private chats');
    assert.deepEqual(await logRows(), []);
    assert.equal(await page.locator('#pnBody .log-none').innerText(), 'Nothing in the log for this choice.');
    await choose('sbxLogWhere', 'Everywhere');
    await choose('sbxLogChat', 'A chat that was deleted');
    assert.deepEqual(await logRows(), ['pwd']);
    await choose('sbxLogChat', 'All chats');
    assert.deepEqual(await logRows(), ALL);
    // Open chat is there for the chats of this page only: not for the terminal, a private chat or a deleted chat.
    const openOf = () => page.locator('#pnBody .pn-row').evaluateAll(l => l.map(r => !![...r.querySelectorAll('button')].find(b => b.textContent === 'Open chat')));
    assert.deepEqual(await openOf(), [true, false, false, false, true, false, true, true]);
    await button('Open chat', page.locator('#pnBody .pn-row').first()).click();
    await page.waitForFunction(() => !document.getElementById('panel').open && !document.getElementById('settings').open);
    assert.equal(await S(() => window.__sl.current().id), chat.id);
    await sleep(100);                                 // the browser says a moment later that the dialogs closed
    assert.equal(await page.evaluate(() => document.activeElement.id), 'input');
    // A chat deleted while the log is open is not opened.
    await page.click('#newChat');
    await computer();
    await button('Activity log', running()).click();
    await page.locator('#pnBody .pn-row').first().waitFor();
    await S(id => { const sl = window.__sl; sl.app.chats.splice(sl.app.chats.findIndex(c => c.id === id), 1); sl.saveChats(); sl.renderAll(); }, chat.id);
    await button('Open chat', page.locator('#pnBody .pn-row').first()).click();
    await toast(/^This chat was deleted\.$/);
    assert.deepEqual([await page.evaluate(() => document.getElementById('panel').open), await S(() => window.__sl.app.currentId)], [true, null]);
  } finally { await cleanLog(); }
});

// Turning the internet of the default environment on or off makes its sandboxes start over without their files at their
// next command (the runner makes them again for the changed settings): while any run, Settings asks first and names how
// many. Without one there is no question, as 'an environment row has its other actions…' pins.
test('turning the internet of the default environment off asks first while its sandboxes run', async () => {
  await S(() => { const sl = window.__sl; sl.S.sandbox.internet = true; sl.saveSettings(); });
  await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-d1' }), RUNNING({ box: 'sbx-d2' }), RUNNING({ box: 'sbx-q', env: 'equiet', net: 'none' })] });
  const internet = () => S(() => !!window.__sl.S.sandbox.internet);
  try {
    await computer();
    await option('Default', 'Turn internet off');
    await page.waitForSelector('#confirm[open]');
    assert.deepEqual(await question(), ['Turn internet off?', 'The 2 sandboxes of the default environment start over at their next command, without their files.', 'Turn internet off']);
    await page.click('#cfNo');
    await page.waitForFunction(() => !document.getElementById('confirm').open);
    await sleep(100);
    assert.equal(await internet(), true, 'nothing changed');
    assert.notEqual(await page.locator('#setFootNote').innerText(), 'Saved: Internet in the default environment');
    assert.equal(await focusName(), 'Options for Default');
    // Again, and Turn internet off: saved, with Undo, as without the question.
    await option('Default', 'Turn internet off');
    await page.waitForSelector('#confirm[open]');
    await page.click('#cfYes');
    await rowOf('default').filter({ hasText: 'in memory · no network' }).waitFor();
    assert.equal(await internet(), false);
    assert.equal(await page.locator('#setFootNote').innerText(), 'Saved: Internet in the default environment');
    assert.equal(await focusName(), 'Options for Default');
    // One sandbox: the question says it in the singular, and Turn internet on asks the same way.
    await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-d1', net: 'none' })] });
    await option('Default', 'Turn internet on');
    await page.waitForSelector('#confirm[open]');
    assert.deepEqual(await question(), ['Turn internet on?', 'The sandbox of the default environment starts over at its next command, without its files.', 'Turn internet on']);
    await page.click('#cfYes');
    await rowOf('default').filter({ hasText: 'in memory · open internet' }).waitFor();
    assert.equal(await internet(), true);
  } finally {
    await playStatus({ ...OFFERS, sandboxes: [] });
    await S(() => { const sl = window.__sl; sl.S.sandbox.internet = true; sl.saveSettings(); });
    await closeSettings();
  }
});

// The server is asked how many sandboxes of the default environment run before the internet changes: it gets 2.5 s, as
// a reply gives it, and then what it said last counts, so that the line never hangs. Settings closed meanwhile: the
// person went on, and nothing changes behind their back when the answer comes, nor does a question pop up over the chat.
test('turning the internet off waits a moment at most for the server, and changes nothing once Settings was closed meanwhile', async () => {
  await S(() => { const sl = window.__sl; sl.S.sandbox.internet = true; sl.saveSettings(); });
  await playStatus({ ...OFFERS, sandboxes: [] });
  const internet = () => S(() => !!window.__sl.S.sandbox.internet);
  let release = () => {};
  const hold = async body => {
    await page.unroute('**/api/sandbox/status');
    const gate = new Promise(r => (release = r));
    await page.route('**/api/sandbox/status', async r => { await gate; await r.fulfill({ status: body ? 200 : 502, contentType: 'application/json', body: body ? JSON.stringify(body) : '{"error":"The sandbox service is not reachable."}' }); });
  };
  try {
    await computer();
    await hold(null);
    const t0 = Date.now();
    await option('Default', 'Turn internet off');
    await page.waitForFunction(() => document.getElementById('setFootNote').textContent === 'Saved: Internet in the default environment', null, { timeout: 6000, polling: 50 });
    assert.ok(Date.now() - t0 < 5000, 'saved within a moment');
    assert.equal(await internet(), false);
    release();
    await closeSettings();
    await playStatus({ ...OFFERS, sandboxes: [] });
    await S(() => { const sl = window.__sl; sl.S.sandbox.internet = true; sl.saveSettings(); });
    await computer();
    await hold({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-d1' })] });
    await option('Default', 'Turn internet off');
    await sleep(200);
    await closeSettings();
    release();
    await sleep(3000);
    assert.deepEqual([await internet(), await page.evaluate(() => document.getElementById('confirm').open)], [true, false]);
  } finally {
    release();
    await playStatus({ ...OFFERS, sandboxes: [] });
    await S(() => { const sl = window.__sl; sl.S.sandbox.internet = true; sl.saveSettings(); });
    await closeSettings();
  }
});

// The activity log as the tests below play it, and the panel it opens in.
const playLog = async entries => { await page.unroute('**/api/sandbox/audit'); await page.route('**/api/sandbox/audit', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries, text: true }) })); };
const openLog = async () => { await computer(); await button('Activity log', running()).click(); await page.locator('#pnBody .pn-row').first().waitFor(); };
const putEnvs = list => S(l => { const sl = window.__sl; sl.S.sandbox.envs = [...(sl.S.sandbox.envs || []).filter(e => !l.some(x => x.id === e.id)), ...l]; sl.saveSettings(); }, list);
const dropEnvs = ids => S(ids => { const sl = window.__sl; sl.S.sandbox.envs = (sl.S.sandbox.envs || []).filter(e => !ids.includes(e.id)); sl.saveSettings(); }, ids);

// A select is as wide as its longest option: on a phone the choices of the log shrink to the panel instead.
test('on a phone the choices of the activity log stay within the panel', async () => {
  const LONG_ENV = { id: 'elonglog', name: 'An environment with a long name for the phone', image: 'base', scope: 'chat', storage: 'ram', net: 'none' }, was = page.viewportSize();
  await putEnvs([LONG_ENV]);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await playLog([{ t: Date.now(), what: 'run', chat: 'terminal', env: LONG_ENV.id, box: 'sbx-a', cmd: 'ls', exit: 0, ms: 5 },
      { t: Date.now() - 1000, what: 'paired', dev: 'pd-1', name: 'A device with a long name as well, for the phone', do: 'run', cmd: 'uname -a', status: 'done', decision: 'once', exit: 0, ms: 50 }]);
    await openLog();
    const out = await page.evaluate(() => {
      const box = document.getElementById('panel').getBoundingClientRect(), body = document.getElementById('pnBody');
      const sticks = ['sbxLogWhere', 'sbxLogChat'].filter(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.right > box.right + 1 || r.left < box.left - 1; });
      return { sticks, sideways: body.scrollWidth > body.clientWidth };
    });
    assert.deepEqual(out, { sticks: [], sideways: false });
  } finally {
    await page.setViewportSize(was);
    await page.evaluate(() => { for (const id of ['panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); } });
    // The list of chats closes on a phone: it is opened again for the tests after this one.
    if (await page.locator('#openSide').isVisible()) await page.click('#openSide');
    await page.unroute('**/api/sandbox/audit');
    await dropEnvs([LONG_ENV.id]);
  }
});

// The lock closes every open dialog (ui/lock.js) and drops the chats it sealed: the log closed so keeps neither the title
// of a chat nor a command in the page.
test('the activity log keeps no title of a chat and no command in the page once it is closed', async () => {
  try {
    const { chat } = await logOf();
    const inPanel = () => page.evaluate(t => { const b = document.getElementById('pnBody').textContent; return { title: b.includes(t), command: b.includes('echo one') }; }, chat.title);
    assert.deepEqual(await inPanel(), { title: true, command: true });
    // The browser says a moment later that the dialog closed.
    await page.evaluate(() => new Promise(r => { const d = document.getElementById('panel'); d.addEventListener('close', () => setTimeout(r), { once: true }); d.close(); }));
    assert.deepEqual(await inPanel(), { title: false, command: false });
    // Opened again, it shows the log as before.
    await button('Activity log', running()).click();
    await page.locator('#pnBody .pn-row').first().waitFor();
    assert.deepEqual(await inPanel(), { title: true, command: true });
  } finally { await cleanLog(); }
});

// Two places or two chats of the same name, as the default environment and one of this page called Default, are told
// apart in the choices by a number after the second.
test('the choices of the log tell apart two places or two chats of the same name', async () => {
  const A = { id: 'esame1', name: 'Default', image: 'base', scope: 'chat', storage: 'ram', net: 'none' }, B = { ...A, id: 'esame2' };
  await putEnvs([A, B]);
  try {
    const ids = [];
    for (let i = 0; i < 2; i++) { await page.click('#newChat'); await ui.say('a chat of the same name'); await ui.reply(); ids.push(await S(() => window.__sl.current().id)); }
    await page.click('#newChat');
    await playLog([{ t: Date.now(), what: 'run', chat: ids[0], env: 'default', box: 'b1', cmd: 'one', exit: 0 }, { t: Date.now() - 1, what: 'run', chat: ids[1], env: 'esame1', box: 'b2', cmd: 'two', exit: 0 },
      { t: Date.now() - 2, what: 'run', chat: ids[1], env: 'esame2', box: 'b3', cmd: 'three', exit: 0 }]);
    await openLog();
    assert.deepEqual(await page.locator('#sbxLogWhere option').allInnerTexts(), ['Everywhere', 'Default', 'Default (2)', 'Default (3)']);
    assert.deepEqual(await page.locator('#sbxLogChat option').allInnerTexts(), ['All chats', 'a chat of the same name', 'a chat of the same name (2)']);
    await page.selectOption('#sbxLogWhere', { label: 'Default (3)' });
    assert.deepEqual(await page.locator('#pnBody .pn-row:not([hidden]) code').allInnerTexts(), ['three']);
  } finally {
    await page.evaluate(() => { for (const id of ['panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); } });
    await page.unroute('**/api/sandbox/audit');
    await dropEnvs([A.id, B.id]);
  }
});

test('the terminal of a sandbox of its own says it counts as one of the 3, and its sandbox is listed as the terminal sandbox', async () => {
  await page.route('**/api/sandbox/run', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ box: 'sbx-own-terminal', stdout: 'hi\n', stderr: '', exit: 0 }) }));
  try {
    await computer();
    await option('Default', 'Terminal');
    await page.waitForSelector('#panel[open]');
    await page.waitForFunction(() => /It counts as one of your 3 sandboxes\./.test(document.querySelector('#pnBody .pn-note').textContent));
    assert.equal(await page.locator('#pnBody .pn-note').first().innerText(), 'You are in a sandbox of its own, for trying things out in the default environment. It counts as one of your 3 sandboxes. What you run is in the activity log, like the commands of the model. A command may take 90 seconds; start longer work with “job start NAME COMMAND”.');
    await page.fill('#panel .term-in input', 'echo hi'); await page.press('#panel .term-in input', 'Enter');
    await page.waitForFunction(() => /\nhi\n/.test(document.querySelector('#pnBody .term-out').textContent));
    await page.click('#pnClose');
    await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-own-terminal' })] });
    await button('Refresh', page.locator('#setSandbox')).click();
    await running().locator('.pn-row', { hasText: 'Default · terminal sandbox' }).waitFor();
  } finally {
    await page.unroute('**/api/sandbox/run');
    await playStatus({ ...OFFERS, sandboxes: [] });
    await closeSettings();
  }
});

test('on a phone the page does not scroll sideways, and a row of these lists takes two lines, its buttons under its name', async () => {
  await S(() => { const sl = window.__sl; sl.seedEnvs(); sl.saveSettings(); });
  await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-quiet', env: 'equiet', scope: 'shared', net: 'none', diskMb: 512, usedMb: 3 }), RUNNING({ box: 'sbx-other' })] });
  await page.setViewportSize({ width: 390, height: 844 });
  // How far the page scrolls sideways, and how much room the select of when to ask leaves at either side of the page.
  // Its longest choice is wider than a phone; font: a font size for it, as on a device whose font is wider.
  const room = font => page.evaluate(font => {
    const body = document.getElementById('setBody'), sel = document.getElementById('sbxApprove'); sel.style.fontSize = font || '';
    const b = body.getBoundingClientRect(), s = sel.getBoundingClientRect();
    const got = { scroll: body.scrollWidth - body.clientWidth, left: Math.round(s.left - b.left), right: Math.round(b.right - s.right),
      wide: Math.round(s.width) };
    sel.style.fontSize = ''; return got;
  }, font);
  try {
    await computer();
    const rows = await page.evaluate(() => [...document.querySelectorAll('#setSandbox .set-list .pn-row')].map(r => {
      const m = r.querySelector('.pn-main').getBoundingClientRect(), a = r.querySelector('.pn-acts').getBoundingClientRect(), b = r.querySelector('.pn-main b');
      return { name: b.textContent, wide: Math.round(m.width), under: a.top >= m.bottom - 1, lines: b.getBoundingClientRect().height / parseFloat(getComputedStyle(b).fontSize) };
    }));
    assert.ok(rows.length >= 4, JSON.stringify(rows));
    for (const r of rows) {
      assert.ok(r.under, `${r.name}: its buttons are under its text`);
      assert.ok(r.wide >= 300, `${r.name}: its text has the width of the row (${r.wide}px)`);
      assert.ok(r.lines < 4, `${r.name}: its name takes ${r.lines} em, not a letter per line`);
    }
    // On a phone the select takes the whole row, with its arrow in sight.
    const phone = await room();
    assert.equal(phone.scroll, 0, `the page does not scroll sideways: ${JSON.stringify(phone)}`);
    assert.ok(phone.left >= 0 && phone.right >= 0 && phone.wide >= 300, `the select fills the row and stays in the page: ${JSON.stringify(phone)}`);
    // Between a phone and a computer it keeps its own width, but never more than its row, whatever the font.
    await page.setViewportSize({ width: 600, height: 844 });
    const between = await room('24px');
    assert.equal(between.scroll, 0, `at 600px the page does not scroll sideways: ${JSON.stringify(between)}`);
    assert.ok(between.right >= 0, `at 600px the select stays in the page: ${JSON.stringify(between)}`);
  } finally {
    await playStatus({ ...OFFERS, sandboxes: [] });
    await closeSettings();
    await page.setViewportSize({ width: 1280, height: 900 });
  }
});

test('on a touch screen Use for new chats and the folds of the page are 40px high, as the other touch targets of Settings', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true, locale: 'en-US' } }), p = phone.page;
  try {
    await p.route('**/api/sandbox/status', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...OFFERS, sandboxes: [] }) }));
    // An environment that is not the one new chats start in, on this device only: its row offers Use for new chats.
    await phone.sl(() => { const s = window.__sl.S.sandbox; s.envs = [...(s.envs || []), { id: 'etouch', name: 'Touch', image: 'base' }]; });
    await phone.sl(() => window.__sl.openSettingsTab('computer'));
    await p.waitForFunction(() => { const s = document.querySelector('#setSandbox section[aria-labelledby="ss-sbxRunning"]'); return !!s && !s.querySelector('.sbx-running[aria-busy]') && !/Loading…/.test(s.innerText); }, null, { timeout: 20000, polling: 50 });
    const heights = sel => p.$$eval(sel, l => l.filter(x => x.getClientRects().length > 0).map(x => [x.textContent.trim(), Math.round(x.getBoundingClientRect().height)]));
    const use = await heights('#setSandbox .pn-row[data-key="env:etouch"] .pn-acts .btn');
    assert.deepEqual(use.map(([t]) => t), ['Use for new chats']);
    assert.deepEqual(use.filter(([, h]) => h < 40), []);
    const folds = await heights('#setSandbox .set-more > summary');
    assert.deepEqual(folds.map(([t]) => t).sort(), ['About this server', 'More about this']);
    assert.deepEqual(folds.filter(([, h]) => h < 40), []);
    await p.locator('#setSandbox .set-more > summary', { hasText: 'More about this' }).tap();
    assert.equal(await p.locator('#setSandbox .set-more', { hasText: 'More about this' }).evaluate(d => d.open), true);
  } finally { await phone.close(); }
});

test('the index of the page still leads to its sections after the page was drawn again', async () => {
  const marked = async () => [...new Set(await page.$$eval('#settings .set-index a.is-here', a => a.map(x => x.textContent)))];
  try {
    await computer();
    await S(() => window.__sl.refreshPart('setSandbox'));
    assert.deepEqual(await marked(), ['Computer']);
    await page.locator('#settings .set-index a:visible', { hasText: 'Environments' }).click();
    const off = await page.evaluate(() => document.getElementById('ss-sbxEnvs').closest('.set-section').getBoundingClientRect().top - document.getElementById('setBody').getBoundingClientRect().top);
    assert.ok(off >= 0 && off < 120, `Environments is at the top of the page (${off}px)`);
    assert.deepEqual(await marked(), ['Environments']);
  } finally { await closeSettings(); }
});

// The terminal and the logs open in a panel over Settings; when it closes, the focus is back on the button that opened
// it. Settings draws its page again while the panel is open (after a sync, say): that button is then a new one, with
// the same name, at the same place: in Environments, Running now and Agent programs. A sandbox that has stopped by then
// has no button left, and Refresh of Running now gets the focus.
test('when the terminal or a log closes, the focus is back on what opened it, also after the page was drawn again', async () => {
  // An environment that brings an agent program, so that Agent programs has a row with its own doors to the terminal.
  await S(() => {
    const sl = window.__sl, s = sl.S.sandbox; sl.seedEnvs();
    s.envs = [...s.envs.filter(e => e.id !== 'agents'), { id: 'agents', name: 'Agents', image: 'base', npm: ['@anthropic-ai/claude-code@2'] }];
    sl.saveSettings();
  });
  await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-one' })] });
  await page.route('**/api/sandbox/log', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ log: 'set up\n', state: 'done' }) }));
  const named = () => page.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? 'nothing' : (a.getAttribute('aria-label') || a.textContent) + (a.dataset.old !== undefined ? ' (drawn before)' : ''); });
  // The row of Claude Code in Agent programs, and the row that has the focus.
  const claude = () => page.locator('#setAgents [data-harness="claude"]');
  const focusedRow = () => page.evaluate(() => { const r = document.activeElement.closest('.pn-row'); return r ? r.dataset.key : null; });
  // Opens the panel with open(), draws the page under it again (once meanwhile() is done, when given), closes it with
  // Esc; gives what has the focus then.
  const back = async (open, meanwhile) => {
    await open();
    await page.waitForSelector('#panel[open]');
    if (meanwhile) await meanwhile();
    await page.evaluate(() => document.querySelectorAll('#setSandbox .pn-row button, #setSandbox .pn-foot button, #setAgents button')
      .forEach(b => { b.dataset.old = ''; }));
    await S(() => window.__sl.refreshPart('setSandbox'));
    await page.waitForFunction(() => !document.querySelector('#setSandbox button[data-old], #setAgents button[data-old], #setSandbox .sbx-running[aria-busy]'));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('panel').open && !document.getElementById('panel').contains(document.activeElement));
    await sleep(300);                                              // the focus has found its place
    return named();
  };
  // Agent programs › Options for Claude Code › Edit environment, and then Terminal in the editor.
  const viaEditor = async () => {
    await button('Options for Claude Code', claude()).click();
    await page.getByRole('menuitem', { name: 'Edit environment', exact: true }).click(); await page.waitForSelector('#editor[open]');
    await button('Terminal', page.locator('#editor')).click();
  };
  // The sandbox has stopped meanwhile: the server no longer lists it.
  const stopped = () => playStatus({ ...OFFERS, sandboxes: [] });
  const runsAgain = async () => {
    await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-one' })] });
    await S(() => window.__sl.refreshPart('setSandbox')); await rowOf('sbx-one').waitFor();
  };
  try {
    await computer(); await claude().waitFor();
    assert.equal(await back(() => option('Default', 'Terminal')), 'Options for Default');
    assert.equal(await back(() => option('ARTEX', 'Terminal')), 'Options for ARTEX');
    assert.equal(await back(() => button('Activity log', running()).click()), 'Activity log');
    assert.equal(await back(() => option('Default · sandbox of one chat', 'Setup log')), 'Options for Default · sandbox of one chat');
    assert.equal(await back(() => button('Open terminal', claude()).click()), 'Open terminal');
    assert.equal(await focusedRow(), 'claude:agents');
    assert.equal(await back(viaEditor), 'Options for Claude Code');
    assert.equal(await back(() => option('Default · sandbox of one chat', 'Setup log'), stopped), 'Refresh');
    // On a phone as well.
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await back(() => button('Open terminal', claude()).click()), 'Open terminal');
    assert.equal(await focusedRow(), 'claude:agents');
    await runsAgain();
    assert.equal(await back(() => option('Default · sandbox of one chat', 'Setup log'), stopped), 'Refresh');
    await page.setViewportSize({ width: 1280, height: 900 });
    // Nothing drawn again: the same button as before.
    await option('Default', 'Terminal'); await page.waitForSelector('#panel[open]');
    await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('panel').open);
    assert.equal(await named(), 'Options for Default');
  } finally {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.unroute('**/api/sandbox/log');
    await playStatus({ ...OFFERS, sandboxes: [] });
    await S(() => { const s = window.__sl.S.sandbox; s.envs = s.envs.filter(e => e.id !== 'agents'); window.__sl.saveSettings(); });
    await closeSettings();
  }
});

test('Tools › Computer has the same switch, says where new chats run, and Manage leads to the Computer page', async () => {
  await S(() => { const sl = window.__sl; sl.seedEnvs(); Object.assign(sl.S.sandbox, { on: false, env: '' }); sl.saveSettings(); sl.renderModes(); });
  const part = page.locator('#setComputerTool'), on = page.locator('#computerToolOn');
  try {
    await S(() => window.__sl.openSettingsTab('tools'));
    assert.equal(await page.textContent('#ss-setComputerTool'), 'Computer');
    assert.equal(lines(await part.innerText()), 'Use the computer in chats | The model can run commands in a sandbox on your server; new chats use “Default”. Same as + › Computer. | Manage');
    assert.equal(await on.isChecked(), false);
    await on.check();
    assert.equal(await S(() => window.__sl.S.sandbox.on), true);
    await page.locator('#modes .pill', { hasText: 'Computer' }).waitFor();
    assert.equal(await page.locator('#setFootNote').innerText(), 'Saved: Use the computer in chats');
    await page.click('#setUndo');
    assert.equal(await S(() => window.__sl.S.sandbox.on), false);
    assert.equal(await on.isChecked(), false);
    await button('Manage', part).click();
    await page.waitForFunction(() => document.querySelector('#setTabs .set-tab.is-on').id === 'tab-computer' && document.getElementById('setSandbox').contains(document.activeElement));
  } finally { await closeSettings(); }
});

// IMPROVE2 note 10 (errors-4): Stop, Reset workspace, Remove and Stop all speak of the Sleutel server when it cannot be
// reached or answers with a page of nginx, never with the browser's 'Failed to fetch' or 'HTTP 502'; a refusal of the
// server keeps its words; and the list is drawn again each time.
test('Stop all says the Sleutel server could not be reached, or did not answer properly, and keeps the words of a refusal', async () => {
  const NGINX = '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>';
  await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-words' })] });
  const answers = [r => r.abort('internetdisconnected'), r => r.fulfill({ status: 502, contentType: 'text/html', body: NGINX }),
    r => r.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'This sandbox belongs to another account.' }) })];
  let n = 0, asked = 0;
  const onRequest = r => { if (new URL(r.url()).pathname === '/api/sandbox/status') asked++; };
  await page.route('**/api/sandbox/stop', r => answers[n++](r));
  page.on('request', onRequest);
  const said = [];
  try {
    await computer();
    for (const want of ['The Sleutel server could not be reached. Try again in a moment.', 'The Sleutel server did not answer properly (error 502). Try again in a moment.',
      'This sandbox belongs to another account.']) {
      await page.waitForFunction(() => [...document.querySelectorAll('#setSandbox button')].some(b => b.textContent === 'Stop all'), null, { timeout: 10000 });
      await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
      const before = asked;
      await button('Stop all', running()).click();
      await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
      await toast(new RegExp('^' + want.replace(/[.()]/g, '\\$&') + '$'));
      said.push(await page.evaluate(() => document.getElementById('toast').textContent));
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'sbxRefresh', null, { timeout: 5000 });
      assert.ok(asked > before, 'the list is asked for again');
    }
    for (const t of said) assert.doesNotMatch(t, /Failed to fetch|HTTP \d+/);
  } finally {
    page.off('request', onRequest);
    await page.unroute('**/api/sandbox/stop');
    await playStatus({ ...OFFERS, sandboxes: [] });
    await closeSettings();
  }
});

// The API's own answers of 500 and more keep their words (api/lib/sandbox.js: the sandbox service that cannot be
// reached, the sandbox that is not installed, with what to do about it): the Sleutel server did answer, and properly.
// Only a page of nginx or Cloudflare in the place of its answer, of any status, is said to be no proper answer. The
// Setup log of a sandbox says the same as Stop all, never 'HTTP 502'.
test('the refusals of the API of 500 and more keep their words in Stop all and the Setup log; a page in their place is no proper answer', async () => {
  const NGINX = '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>';
  const own = (status, error) => r => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error }) });
  const ANSWERS = [
    [own(502, 'The sandbox service is not reachable.'), 'The sandbox service is not reachable.'],
    [own(503, 'The sandbox is not installed on the server. Run install.sh again.'), 'The sandbox is not installed on the server. Run install.sh again.'],
    // The API's listener answers a failure it has no words for with 500 'Server error' (api/lib/http.js): that says
    // nothing more than a page in its place, so it reads the same.
    [own(500, 'Server error'), 'The Sleutel server did not answer properly (error 500). Try again in a moment.'],
    [r => r.fulfill({ status: 502, contentType: 'text/html', body: NGINX }), 'The Sleutel server did not answer properly (error 502). Try again in a moment.'],
    [r => r.fulfill({ status: 429, contentType: 'text/html', body: '<html><body>429 Too Many Requests</body></html>' }), 'The Sleutel server did not answer properly (error 429). Try again in a moment.'],
    [r => r.abort('internetdisconnected'), 'The Sleutel server could not be reached. Try again in a moment.'],
    // The runner's answer for a sandbox that was removed since the list was drawn (its /log: 404 'not found', which the
    // API passes on): the Setup log says the sandbox is gone, not that the server refused something.
    [own(404, 'not found'), 'This sandbox is no longer there: it was stopped and removed in the meantime. Refresh shows the sandboxes that run now.', 'the Setup log only'],
  ];
  await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-own' })] });
  try {
    for (const [answer, want, logOnly] of ANSWERS) {
      if (!logOnly) {
        await page.route('**/api/sandbox/stop', answer);
        await computer();
        await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
        await button('Stop all', running()).click();
        await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
        await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on') && document.getElementById('toast').textContent, null, { timeout: 10000, polling: 50 });
        assert.equal(await page.evaluate(() => document.getElementById('toast').textContent), want, 'Stop all');
        await page.unroute('**/api/sandbox/stop');
      }
      await page.route('**/api/sandbox/log', answer);
      await computer();
      await option('Default · sandbox of one chat', 'Setup log');
      await page.waitForFunction(() => { const d = document.getElementById('panel'); return d.open && !/Loading…/.test(d.innerText); }, null, { timeout: 10000, polling: 50 });
      assert.equal(await page.locator('#pnBody').innerText(), want, 'the Setup log');
      await page.unroute('**/api/sandbox/log');
      await page.evaluate(() => { for (const id of ['panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); } });
    }
  } finally {
    await page.unroute('**/api/sandbox/stop').catch(() => {});
    await page.unroute('**/api/sandbox/log').catch(() => {});
    await playStatus({ ...OFFERS, sandboxes: [] });
    await page.evaluate(() => { const d = document.getElementById('panel'); if (d.open) d.close(); });
    await closeSettings();
  }
});

// IMPROVE3 note 10 (recent-1): a sign-in to this site that ran out answers with a redirect to the sign-in page of
// Cloudflare Access, which the page does not follow, or the API answers 401 with no type of error: Stop all and the Setup
// log say so, and that signing in again in another tab helps, never that the Sleutel server could not be reached. A
// reload would end a private chat that is open behind Settings, and its sandboxes with their files (the fix round of
// IMPROVE3 part 3 changed this on purpose from 'Reload the page to sign in again.'). The runner's own 401 (the API and
// the runner do not agree on RUNNER_TOKEN), which the API passes on, is a refusal of the server, not a sign-in.
test('signed out of this site, Stop all and the Setup log say to sign in again in another tab', async () => {
  const SIGNED_OUT = 'You are signed out of this site. Open this site in another tab to sign in again.';
  const ANSWERS = [['a redirect to the sign-in page', r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login?redirect_url=%2Fapi%2Fsandbox%2Fstop' }, body: '' }), SIGNED_OUT],
    ['the API\'s own 401', r => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Not signed in through Cloudflare Access', detail: 'no header' }) }), SIGNED_OUT],
    ['the runner\'s 401', r => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'no' }) }), 'The Sleutel server refused this (error 401).']];
  await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-signed-out' })] });
  try {
    for (const [what, answer, want] of ANSWERS) {
      await page.route('**/api/sandbox/stop', answer);
      await computer();
      await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
      await button('Stop all', running()).click();
      await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
      await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on') && document.getElementById('toast').textContent, null, { timeout: 10000, polling: 50 });
      assert.equal(await page.evaluate(() => document.getElementById('toast').textContent), want, 'Stop all, ' + what);
      await page.unroute('**/api/sandbox/stop');
      await page.route('**/api/sandbox/log', answer);
      await computer();
      await option('Default · sandbox of one chat', 'Setup log');
      await page.waitForFunction(() => { const d = document.getElementById('panel'); return d.open && !/Loading…/.test(d.innerText); }, null, { timeout: 10000, polling: 50 });
      assert.equal(await page.locator('#pnBody').innerText(), want, 'the Setup log, ' + what);
      await page.unroute('**/api/sandbox/log');
      await page.evaluate(() => { for (const id of ['panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); } });
    }
  } finally {
    await page.unroute('**/api/sandbox/stop').catch(() => {});
    await page.unroute('**/api/sandbox/log').catch(() => {});
    await playStatus({ ...OFFERS, sandboxes: [] });
    await page.evaluate(() => { const d = document.getElementById('panel'); if (d.open) d.close(); });
    await closeSettings();
  }
});

// IMPROVE3 note 11 (errors-4): the activity log that could not be loaded says why in the words of the Sleutel server
// (core/server.js serverWords): a page of nginx in its place, or a device that is offline, never that install.sh has to
// run again, which only an older server without the log needs (it answers 404). Try again opens it anew; Clear the log
// that failed says so in the same words.
test('the activity log that could not be loaded says why, with Try again, and asks for install.sh only on an older server', async () => {
  const NGINX = '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>';
  const NOTE = '#pnBody > .pn-note';
  let answer = r => r.fulfill({ status: 502, contentType: 'text/html', body: NGINX });
  await page.route('**/api/sandbox/audit', r => answer(r));
  // The line above the log once it has loaded again: another one than the line it said before (was).
  const logNote = async (was = '') => {
    await page.waitForFunction(([s, was]) => { const d = document.getElementById('panel'), n = document.querySelector(s); return d.open && !!n && n.textContent !== 'Loading…' && n.textContent !== was; },
      [NOTE, was], { timeout: 10000, polling: 50 });
    return page.locator(NOTE).first().innerText();
  };
  try {
    await computer();
    await button('Activity log', running()).click();
    assert.equal(await logNote(), 'The log could not be loaded. The Sleutel server did not answer properly (error 502). Try again in a moment.');
    assert.equal(await button('Try again', page.locator('#pnBody')).count(), 1);
    // Offline: the request never left this device (a route of the page would still answer it, so it fails as offline).
    answer = r => r.abort('internetdisconnected');
    await ui.ctx.setOffline(true);
    await button('Try again', page.locator('#pnBody')).click();
    assert.equal(await logNote('The log could not be loaded. The Sleutel server did not answer properly (error 502). Try again in a moment.'),
      'The log could not be loaded. This device is offline. Try again once it is back online.');
    // The focus on the line that says the new reason, so that a screen reader reads it (on the Try again below it, it
    // heard only the button again: changed on purpose in the fix round of IMPROVE3 part 3).
    assert.equal(await page.evaluate(() => !!document.activeElement && document.activeElement.matches('#pnBody > .pn-note')), true, 'the focus on the line of the new failure');
    await ui.ctx.setOffline(false);
    assert.doesNotMatch(await page.locator('#pnBody').innerText(), /install\.sh/);
    // An older server has no log: it answers 404, and only that asks for install.sh.
    answer = r => r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'Not found' }) });
    await button('Try again', page.locator('#pnBody')).click();
    assert.equal(await logNote('The log could not be loaded. This device is offline. Try again once it is back online.'),
      'The log could not be loaded. It needs a newer Sleutel server: run install.sh on the server again.');
    // Try again once the server answers: the log is there.
    const entries = [{ t: Date.now(), what: 'run', chat: 'terminal', env: 'default', box: 'sbx-t', cmd: 'echo again', exit: 0, ms: 20 }];
    answer = r => r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries, text: true }) })
      : r.fulfill({ status: 502, contentType: 'text/html', body: NGINX });
    await button('Try again', page.locator('#pnBody')).click();
    await page.locator('#pnBody .pn-row').first().waitFor();
    assert.equal(await page.locator('#pnBody .pn-row code').first().innerText(), 'echo again');
    await page.waitForFunction(() => document.activeElement && document.activeElement.matches('#pnBody > .pn-note'), null, { timeout: 5000 });
    // Clear the log that fails says so.
    await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
    await button('Clear the log', page.locator('#pnBody')).click();
    await toast(/^The log was not cleared\. The Sleutel server did not answer properly \(error 502\)\. Try again in a moment\.$/);
  } finally {
    await ui.ctx.setOffline(false);
    await page.unroute('**/api/sandbox/audit');
    await page.evaluate(() => { for (const id of ['panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); } });
  }
});

// IMPROVE3 note 10: Running now, which asks the server what runs, says so too when the sign-in to this site ran out or
// the Sleutel server itself could not be reached, in the words of the rest of the page; a sandbox computer that does not
// answer says so as before. A page of nginx in the API's place (a 502, 503 or 504 while the server restarts) is a Sleutel
// server that did not answer properly, never a server without a sandbox: only the API's own 503 says that, and running
// install.sh again would not help (the fix round of IMPROVE3 part 3).
test('Running now says when the sign-in to this site ran out, or the Sleutel server could not be reached', async () => {
  const NGINX = n => `<html><head><title>${n}</title></head><body><center><h1>${n}</h1></center><hr><center>nginx</center></body></html>`;
  try {
    for (const [what, answer, want] of [
      ['signed out', r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login' }, body: '' }), 'You are signed out of this site. Open this site in another tab to sign in again.'],
      ['no answer', r => r.abort('connectionrefused'), 'The Sleutel server could not be reached. Try again in a moment.'],
      ['a 503 page of nginx', r => r.fulfill({ status: 503, contentType: 'text/html', body: NGINX('503 Service Temporarily Unavailable') }), 'The Sleutel server did not answer properly (error 503). Try again in a moment.'],
      ['a 502 page of nginx', r => r.fulfill({ status: 502, contentType: 'text/html', body: NGINX('502 Bad Gateway') }), 'The Sleutel server did not answer properly (error 502). Try again in a moment.'],
      ['a 504 page of nginx', r => r.fulfill({ status: 504, contentType: 'text/html', body: NGINX('504 Gateway Time-out') }), 'The Sleutel server did not answer properly (error 504). Try again in a moment.'],
      ['the API without a sandbox', r => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'The sandbox is not installed on the server. Run install.sh again.' }) }), 'This Sleutel server has no sandbox. Whoever runs the server can add it by running install.sh again.'],
      ['the sandbox computer', r => r.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'The sandbox service is not reachable.' }) }), 'The sandbox computer could not be reached.']]) {
      await page.unroute('**/api/sandbox/status');
      await page.route('**/api/sandbox/status', answer);
      await computer();
      assert.equal(await running().locator('.list-empty').innerText(), want, what);
      await closeSettings();
    }
  } finally {
    await playStatus({ ...OFFERS, sandboxes: [] });
    await closeSettings();
  }
});

// The fix round of IMPROVE3 part 3: a private chat open behind Settings ends with a reload, without a question, and its
// sandboxes go with their files (features/private.js). Settings › Computer has no Reload of its own, as Shared links has
// none (features/shares.js): a sign-in that ran out is renewed in another tab there, in Stop all, the activity log, Clear
// the log and Running now alike, and the private chat is still open after all of them.
test('signed out while a private chat is open, Settings › Computer says to sign in in another tab, and the private chat stays', async () => {
  const SIGN_IN = r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login' }, body: '' });
  const ELSEWHERE = 'You are signed out of this site. Open this site in another tab to sign in again.';
  const entries = [{ t: Date.now(), what: 'run', chat: 'terminal', env: 'default', box: 'sbx-t', cmd: 'echo private', exit: 0, ms: 20 }];
  let log = SIGN_IN;
  const said = async () => {
    await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on') && !!document.getElementById('toast').textContent, null, { timeout: 10000, polling: 50 });
    const t = await page.evaluate(() => document.getElementById('toast').textContent);
    await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
    return t;
  };
  await playStatus({ ...OFFERS, sandboxes: [RUNNING({ box: 'sbx-private-signed-out' })] });
  // A new chat from the page itself: an earlier test on a phone's width may have left the sidebar closed.
  await S(() => window.__sl.newChat()); await page.click('#privBtn');
  await ui.say('say: private notes for the trip'); await ui.reply(/private notes for the trip/);
  const id = await S(() => { const c = window.__sl.current(); return c && c.private ? c.id : null; });
  assert.ok(id, 'a private chat is open');
  await page.route('**/api/sandbox/stop', SIGN_IN);
  await page.route('**/api/sandbox/audit', r => log(r));
  try {
    await computer();
    await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
    await button('Stop all', running()).click();
    await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
    assert.equal(await said(), ELSEWHERE, 'Stop all');
    await button('Activity log', running()).click();
    await page.waitForFunction(() => { const d = document.getElementById('panel'), n = document.querySelector('#pnBody > .pn-note'); return d.open && !!n && n.textContent !== 'Loading…'; }, null, { timeout: 10000, polling: 50 });
    assert.equal(await page.locator('#pnBody > .pn-note').first().innerText(), 'The log could not be loaded. ' + ELSEWHERE, 'the activity log');
    log = r => r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries, text: true }) }) : SIGN_IN(r);
    await button('Try again', page.locator('#pnBody')).click();
    await page.locator('#pnBody .pn-row').first().waitFor();
    await button('Clear the log', page.locator('#pnBody')).click();
    assert.equal(await said(), 'The log was not cleared. ' + ELSEWHERE, 'Clear the log');
    await page.evaluate(() => { for (const id of ['panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); } });
    await page.unroute('**/api/sandbox/status');
    await page.route('**/api/sandbox/status', SIGN_IN);
    await computer();
    assert.equal(await running().locator('.list-empty').innerText(), ELSEWHERE, 'Running now');
    assert.equal(await S(() => { const c = window.__sl.current(); return c && c.private ? c.id : null; }), id, 'the private chat is still open');
  } finally {
    await page.unroute('**/api/sandbox/stop').catch(() => {});
    await page.unroute('**/api/sandbox/audit').catch(() => {});
    await playStatus({ ...OFFERS, sandboxes: [] });
    await page.evaluate(() => { for (const id of ['panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); } });
    await S(() => window.__sl.newChat());
  }
});

// IMPROVE4 note 18 (errors-4): Look for agent programs that could not ask the sandbox computer says why in the words of
// the sandbox's places (sandbox/api.js sbxWords), with one full stop. Seen failing before the cure: '… could not be asked:
// HTTP 502.', '… asked: Server error.' and '… in another tab to sign in again..' (the probe errors/p1 of the review).
// The fix round of IMPROVE4 step 5: a 507 of the sandbox computer in a sentence of its own (the workspaces a person may
// keep, a sandbox stopped for its disk, runner/lib/disk.js and run.js) keeps that sentence, which says what to do, as the
// steps of a command and the terminal keep it. Seen failing before that cure: 'The Sleutel server has no room left, so
// this was not saved. …' for every 507 (the probe c2 of check-person).
test('Look for agent programs that could not ask the sandbox computer says why in the words of the Sleutel server', async () => {
  const WORKSPACES = 'You already have 5 workspaces stored on the server, which is the most allowed. Remove one in Settings first.';
  const ANSWERS = [
    [{ status: 507, contentType: 'application/json', body: JSON.stringify({ error: WORKSPACES }) }, WORKSPACES],
    [{ status: 502, contentType: 'text/html', body: '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>' },
      'The Sleutel server did not answer properly (error 502). Try again in a moment.'],
    [{ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) }, 'The Sleutel server did not answer properly (error 500). Try again in a moment.'],
    [{ status: 302, headers: { location: 'https://signin.example.test/cdn-cgi/access/login' }, body: '' }, 'You are signed out of this site. Open this site in another tab to sign in again.']];
  await S(() => { const sl = window.__sl; sl.S.sandbox.on = true; sl.saveSettings(); sl.renderModes(); });
  try {
    for (const [answer, want] of ANSWERS) {
      await page.route('**/api/sandbox/run', r => r.fulfill(answer));
      try {
        await computer();
        await page.click('#agentsDetect');
        await page.waitForFunction(() => { const n = document.querySelector('#agentsFound'); return !!n.textContent && !/^Looking/.test(n.textContent); });
        // Changed on purpose by the merge line of sandbox/agents.js: a look that could not ask the sandbox computer says
        // only why, and the empty list says to look again, never that nothing was found.
        assert.equal(await page.textContent('#agentsFound'), 'The sandbox computer could not be asked. ' + want, `answered ${answer.status}`);
        assert.equal(await page.locator('#setAgents .list-empty').innerText(), 'Choose Look for agent programs again once the sandbox computer answers.', `the list, answered ${answer.status}`);
      } finally { await page.unroute('**/api/sandbox/run'); await closeSettings(); }
    }
    // The next look that reaches the sandbox computer says what it found there again, with the empty list's own words.
    await page.route('**/api/sandbox/run', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ stdout: '', stderr: '', exit: 0 }) }));
    try {
      await computer();
      await page.click('#agentsDetect');
      await page.waitForFunction(() => /^Found/.test(document.querySelector('#agentsFound').textContent));
      assert.equal(await page.textContent('#agentsFound'), 'Found no agent program on the sandbox computer.', 'answered after the failures');
      assert.equal(await page.locator('#setAgents .list-empty').innerText(), 'No agent programs found. Add one to an environment as an npm package, then choose Look for agent programs.', 'the list after the failures');
    } finally { await page.unroute('**/api/sandbox/run'); await closeSettings(); }
  } finally {
    await S(() => { const sl = window.__sl; sl.S.sandbox.on = false; sl.saveSettings(); sl.renderModes(); });
    await closeSettings();
  }
});

// IMPROVE5 note (14), n9 of IMPROVE4 step 5: after a Look for agent programs that could not ask the sandbox computer,
// nothing was looked at, so the heading gives no count, as before any look: 'Agent programs'. A look that answered shows
// its count as before. Seen failing before the cure: the heading read 'Agent programs (0)' after the 502 (the probe
// count-nit of improve4-5 recheck-2 saw the same).
test('after a look for agent programs that could not ask the sandbox computer, the heading gives no count', async () => {
  const NGINX = { status: 502, contentType: 'text/html', body: '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>' };
  await S(() => { const sl = window.__sl; sl.S.sandbox.on = true; sl.saveSettings(); sl.renderModes(); });
  const lookWith = async answer => {
    await page.route('**/api/sandbox/run', r => r.fulfill(answer));
    try {
      await computer();
      await page.click('#agentsDetect');
      await page.waitForFunction(() => { const n = document.querySelector('#agentsFound'); return !!n.textContent && !/^Looking/.test(n.textContent); });
      return [await page.textContent('#ss-setAgents'), await page.textContent('#agentsFound')];
    } finally { await page.unroute('**/api/sandbox/run'); await closeSettings(); }
  };
  try {
    assert.deepEqual(await lookWith(NGINX), ['Agent programs', 'The sandbox computer could not be asked. The Sleutel server did not answer properly (error 502). Try again in a moment.']);
    // A look that answered gives its count, also right after a failed one; a failed look after it takes the count away again.
    assert.deepEqual(await lookWith({ status: 200, contentType: 'application/json', body: JSON.stringify({ stdout: '', stderr: '', exit: 0 }) }),
      ['Agent programs (0)', 'Found no agent program on the sandbox computer.']);
    assert.deepEqual((await lookWith(NGINX))[0], 'Agent programs');
  } finally {
    await S(() => { const sl = window.__sl; sl.S.sandbox.on = false; sl.saveSettings(); sl.renderModes(); });
    await closeSettings();
  }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
