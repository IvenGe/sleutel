'use strict';
// The terminal on a paired device (sandbox/terminal.js, paired/run.js; design device-control 1.6, 3.5, 3.7, 3.9, build
// step P3c): the terminal of a chat offers its device next to its sandboxes, a line typed there goes to the device as a
// job from the terminal, which the device asks about as its terms say and shows as typed in Sleutel's terminal, and what
// the device answers, a refusal too, shows in the terminal. The activity log says what each paired device did. The device
// is a pretend Sleutel client (test/helpers/fake-device.js); the sandbox next to it is played by page.route
// (/api/sandbox/*, its activity log excepted), so no runner is used. With a Sleutel of its own:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/paired-terminal.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { stack, open, done, sleep, aheadClock } = require('./lib');
const { fakeDevice } = require('../helpers/fake-device');

const STATUS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'unit', 'fixtures', 'sandbox-hint-status.txt'), 'utf8'));
let app, ui, page, clock, dir, script = null, desk;
const devices = [], acts = [], sandboxRuns = [];
// The sandbox of the server as the page asks for it; its activity log is the API's own, which has the lines of the device.
async function sandboxRoute(route) {
  const what = new URL(route.request().url()).pathname.split('/').pop();
  if (what === 'audit') return route.continue();
  if (what === 'status') return route.fulfill({ json: STATUS });
  if (what === 'run') { sandboxRuns.push(route.request().postDataJSON()); return route.fulfill({ json: { stdout: 'from the sandbox\n', stderr: '', exit: 0, ms: 5, gen: 'g1', up: 'u1', files: [] } }); }
  return route.fulfill({ json: { ok: true } });
}
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-paired-terminal-'));
  clock = aheadClock(dir);
  app = await stack({ clientVersion: '0.4.0', clock });
  ui = await open(app); page = ui.page;
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname === '/api/paired/act') acts.push(r.postDataJSON()); });
  await page.route('**/api/sandbox/**', sandboxRoute);
  app.model.script(req => req.stream && script ? script(req) : null);
  await ui.sl(async () => { const sl = window.__sl; sl.S.autoTitle = false; sl.S.sandbox.on = true; sl.S.sandbox.approve = 'never'; sl.saveSettings(); sl.renderModes(); await sl.sbxLoad(true); });
  desk = await paired({ name: 'Desk', os: 'linux' });
});
after(async () => {
  for (const d of devices) await d.stop().catch(() => {});
  if (ui) await ui.close(); if (app) await app.stop(); await done();
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  script = null;
  if (desk) desk.answer = ANSWER;
  if (!page) return;
  await page.evaluate(() => { for (const id of ['panel', 'settings']) { const d = document.getElementById(id); if (d && d.open) d.close(); } });
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
});

/* ---- the API and the device ---- */
async function api(method, route, body) {
  const r = await fetch(`http://127.0.0.1:${app.apiPort}/api${route}`, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function until(fn, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(50); }
}
const ANSWER = job => ({ status: 'done', decision: 'once', output: { text: `ran ${job.act.command}\n`, exit: 0, ms: 12 } });
async function paired({ name, os: system = 'linux' }) {
  const report = { terms: { commands: 'ask', screen: 'off', input: 'off', files: 'off' }, paused: false, locked: false, shell: 'bash', workdir: '~/Sleutel', can: ['commands'] };
  const d = fakeDevice({ url: app.url, name, os: system, osText: 'Ubuntu 24.04', client: '0.4.0', can: ['commands'], report });
  devices.push(d);
  d.answer = ANSWER;
  const code = (await api('POST', '/paired/code', {})).json.code;
  assert.equal((await d.pair(code)).status, 200);
  assert.equal((await api('POST', '/paired/confirm', { id: d.id })).status, 200);
  d.start({ answer: (job, dev) => d.answer(job, dev), onCancel: () => ({ status: 'stopped', decision: null }) });
  await until(async () => (await api('GET', '/paired')).json.devices.some(x => x.id === d.id && x.online), `${name} online`);
  await ui.sl(() => window.__sl.ensureDevices({ fresh: true }));
  return d;
}

/* ---- the page ---- */
const sent = () => app.model.requests.filter(r => r.stream);
const ended = () => page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot'), null, { timeout: 60000, polling: 50 });
const ask = async text => { const n = await page.locator('.msg-assistant').count(); await ui.say(text); await page.waitForFunction(k => document.querySelectorAll('.msg-assistant').length > k, n, { polling: 50 }); await ended(); };
const run = (command, computer) => ({ name: 'run_command', input: { command, timeout_seconds: 60, ...(computer === undefined ? {} : { computer }) } });
const rounds = list => { const left = list.slice(); script = req => req.results.length || left.length === list.length ? left.shift() || null : null; };
const chatNow = () => ui.sl(() => JSON.parse(JSON.stringify(window.__sl.current())));
// A new chat with these computers switched on, in this order (the main one last), and its first message sent.
const newChat = async (keys, first = 'say: a chat for the terminal') => {
  await page.click('#newChat');
  await ui.sl(list => { const sl = window.__sl; for (const k of sl.computersOf(null)) sl.switchComputer(null, k, false); for (const k of list) sl.switchComputer(null, k, true); }, keys);
  await ask(first);
  return chatNow();
};
const lines = t => t.trim().replace(/\s*\n\s*/g, ' | ');
const computerMenu = async () => {
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
  await page.click('#attach');
  await page.locator('.menu button', { hasText: 'Computer' }).first().click();
  await page.waitForFunction(() => { const b = document.querySelector('.menu button'); return !!b && b.textContent === 'Back'; }, null, { polling: 50 });
};
const menuRows = () => page.locator('.menu > *').evaluateAll(ns => ns.map(n => n.classList.contains('menu-head') ? ['heading', n.textContent]
  : n.matches('button') ? [n.getAttribute('role'), n.getAttribute('aria-checked'), n.innerText.trim().replace(/\s*\n\s*/g, ' | ')] : null).filter(Boolean));
const lineOf = async label => {
  const i = await page.locator('.menu button').evaluateAll((bs, l) => bs.findIndex(b => ((b.querySelector('span') || b).firstChild || {}).textContent === l), label);
  assert.ok(i >= 0, `the menu has no line “${label}”: ${JSON.stringify(await menuRows())}`);
  return page.locator('.menu button').nth(i);
};
const menuOpen = () => page.waitForFunction(() => { const b = document.querySelector('.menu button'); return !!b && b.textContent === 'Back'; }, null, { timeout: 10000, polling: 50 });
const toast = re => page.waitForFunction(([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags], { timeout: 10000, polling: 50 });
const panelTitle = () => page.locator('#pnTitle').innerText();
const noteText = () => page.locator('#pnBody .pn-note').first().innerText();
const printed = () => page.locator('#pnBody .term-out').evaluate(e => e.textContent);
const stateText = () => page.locator('#pnBody .term-state').innerText();
const closePanel = async () => { await page.click('#pnClose'); await page.waitForFunction(() => !document.getElementById('panel').open, null, { polling: 50 }); };
// Types a line in the open terminal; with until, waits until what it printed ends so.
const typeIn = async (command, ends) => {
  await page.fill('#panel .term-in input', command);
  await page.press('#panel .term-in input', 'Enter');
  if (ends) await page.waitForFunction(t => document.querySelector('#pnBody .term-out').textContent.endsWith(t), ends, { timeout: 30000, polling: 50 });
};
// The terminal of the chat that is open, from + › Computer: at once, or (with several computers) from the choice by name.
const terminalOn = async name => {
  await computerMenu();
  await (await lineOf('Terminal')).click();
  if (name) { await menuOpen(); await (await lineOf(name)).click(); }
  await page.locator('#panel .term-in input').waitFor();
};
const NOTE = 'You are on “Desk”, your own computer. Each command goes to the Sleutel client there, which asks or runs it as its terms say and shows it as typed in Sleutel\'s terminal, not by the AI. '
  + 'Commands run in bash, in ~/Sleutel. What you run is in the activity log, like the commands of the model. A command may take 90 seconds.';

test('the terminal offers the device', async () => {
  // With a sandbox next to it, the terminal of the chat is the choice of both.
  await newChat(['', desk.id]);
  await computerMenu();
  const line = await lineOf('Terminal');
  assert.deepEqual([lines(await line.innerText()), await line.getAttribute('aria-haspopup')], ['Terminal | Run commands yourself on a computer of this chat', 'menu']);
  await line.click();
  await menuOpen();
  assert.deepEqual(await menuRows(), [['menuitem', null, 'Back'], ['menuitem', null, 'Default | Switched on'], ['menuitem', null, 'Desk | Your paired device · switched on']]);
  await (await lineOf('Desk')).click();
  await page.locator('#panel .term-in input').waitFor();
  assert.equal(await panelTitle(), 'Terminal · Desk');
  assert.equal(await noteText(), NOTE);
  await closePanel();
  // With the device alone, the terminal opens on it at once, from the menu and from /terminal.
  await newChat([desk.id]);
  await computerMenu();
  const only = await lineOf('Terminal');
  assert.deepEqual([lines(await only.innerText()), await only.getAttribute('aria-haspopup')], ['Terminal | Run commands yourself on “Desk”', 'dialog']);
  await only.click();
  await page.locator('#panel .term-in input').waitFor();
  assert.equal(await panelTitle(), 'Terminal · Desk');
  await closePanel();
  await page.fill('#input', '/terminal');
  await page.press('#input', 'Enter');
  await page.locator('#panel .term-in input').waitFor();
  assert.equal(await panelTitle(), 'Terminal · Desk');
  await closePanel();
});

test('a line is sent from terminal', async () => {
  const c = await newChat([desk.id]);
  await terminalOn();
  // The device asks first, as its terms say: the terminal says so meanwhile.
  let open; const gate = new Promise(r => { open = r; });
  desk.answer = async (job, dev) => { await dev.state(job.id, 'asking'); await gate; return { status: 'done', decision: 'once', output: { text: 'On branch main', exit: 3, ms: 40 } }; };
  const was = { acts: acts.length, jobs: desk.jobs.length, models: sent().length };
  await typeIn('git status');
  await page.waitForFunction(() => document.querySelector('#pnBody .term-state').textContent === 'Asking on “Desk”…', null, { timeout: 15000, polling: 50 });
  // Every act carries a reference of its own, which a Stop names it by (IMPROVE1 note 4); the device never gets it.
  assert.match(String((acts[was.acts] || {}).ref), /^[0-9a-f]{24}$/);
  assert.deepEqual(acts.slice(was.acts).map(({ ref, ...a }) => a), [{ device: desk.id, chat: { id: c.id, title: c.title, private: false }, from: 'terminal', to: '', tainted: [], job: { do: 'run', command: 'git status', timeout: 90 } }]);
  const job = desk.jobs[was.jobs];
  assert.deepEqual([job.from, job.chat, job.to, job.tainted, job.act], ['terminal', { id: c.id, title: c.title }, '', [], { do: 'run', command: 'git status', timeout: 90 }]);
  open();
  await page.waitForFunction(() => /\[exit code 3\]\n$/.test(document.querySelector('#pnBody .term-out').textContent), null, { timeout: 15000, polling: 50 });
  assert.equal(await printed(), '$ git status\nOn branch main\n[exit code 3]\n');
  assert.equal(await stateText(), '');
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#panel .term-in input')), true, 'the field has the focus again');
  assert.equal(sent().length, was.models, 'nothing goes to the model');
  assert.equal((await chatNow()).messages.length, c.messages.length, 'nothing is added to the chat');
  // Stop while the device asks: the job is cancelled there too, and the line says it was stopped while the device asked
  // (changed on purpose in the IMPROVE3 part 4 fix round: it said [stopped], which Ask about this took for a run).
  desk.answer = async (job, dev) => { await dev.state(job.id, 'asking'); return null; };
  await typeIn('sleep 100');
  await page.waitForFunction(() => document.querySelector('#pnBody .term-state').textContent === 'Asking on “Desk”…', null, { timeout: 15000, polling: 50 });
  const asked = desk.jobs[desk.jobs.length - 1];
  await page.locator('#panel .term-in button', { hasText: 'Stop' }).click();
  await page.waitForFunction(() => /\[stopped while the device asked\]\n$/.test(document.querySelector('#pnBody .term-out').textContent), null, { timeout: 15000, polling: 50 });
  await until(() => desk.cancelled.includes(asked.id), 'the cancel on the device');
  await closePanel();
  // A chat that read the output of a sandbox: the job says so, as the model's do, so that a standing grant there asks.
  desk.answer = ANSWER;
  rounds([{ tools: [run('echo hello', 'Default')] }]);
  const read = await newChat(['', desk.id], 'run it in the sandbox');
  assert.ok(read.messages.some(m => (m.steps || []).some(s => s.t === 'cmd' && s.output)), 'the sandbox ran it');
  await terminalOn('Desk');
  const from = acts.length;
  await typeIn('ls', 'ran ls\n');
  assert.deepEqual(acts.slice(from).map(a => [a.from, a.tainted]), [['terminal', ['sandbox']]]);
  assert.deepEqual(desk.question(desk.jobs[desk.jobs.length - 1]).notes, ['This chat has read text from outside this computer (the output of a sandbox). Such text can carry instructions that are not yours.']);
  await closePanel();
});

test('the fake device\'s question says Sleutel says this was typed in its terminal', async () => {
  const c = await newChat([desk.id]);
  await terminalOn();
  const was = desk.jobs.length;
  await typeIn('uname -a', 'ran uname -a\n');
  const typed = desk.question(desk.jobs[was]);
  assert.deepEqual([typed.title, ...typed.lines], ['Sleutel asks to run a command', 'Sleutel says this was typed in its terminal, not by the AI.', 'bash, in ~/Sleutel:']);
  assert.equal(typed.box, 'uname -a');
  await closePanel();
  // A command of the model in the same chat names the chat and where the output goes instead.
  rounds([{ tools: [run('uname -a')] }]);
  await ask('which system is it?');
  const model = desk.question(desk.jobs[desk.jobs.length - 1]);
  assert.equal(model.lines[0], `For the chat “${c.title}”, from ${new URL(app.url).host}. What it prints goes to Anthropic.`);
});

test('a refusal shows in the terminal', async () => {
  await newChat([desk.id]);
  await terminalOn();
  desk.answer = () => ({ status: 'denied', decision: null });
  await typeIn('rm -rf ~/old', '$ rm -rf ~/old\n[You did not allow it on the device]\n');
  desk.answer = () => ({ status: 'refused', reason: 'off', decision: null });
  await typeIn('whoami', '$ whoami\n[Running commands is off on that device]\n');
  desk.answer = () => ({ status: 'timeout', decision: null });
  await typeIn('id', '$ id\n[Nobody answered the question on the device]\n');
  desk.answer = () => ({ status: 'refused', reason: 'refused-by-os', os: 'linux', words: 'the portal said no' });
  await typeIn('ls ~/Pictures', '$ ls ~/Pictures\n[Refused by the desktop: the portal said no]\n');
  // Pause all paired devices: the server refuses it, and nothing reaches the device.
  assert.equal((await api('POST', '/paired/pause', { on: true })).status, 200);
  const was = desk.jobs.length;
  try {
    await typeIn('date', '$ date\n[All your paired devices are paused in Sleutel\'s settings]\n');
    assert.equal(desk.jobs.length, was);
  } finally { assert.equal((await api('POST', '/paired/pause', { on: false })).status, 200); }
  await closePanel();
});

test('the activity log says what the paired device did', async () => {
  await ui.sl(() => window.__sl.openSettingsTab('computer'));
  await page.locator('#sbxLog').click();
  await page.locator('#pnBody .pn-note', { hasText: 'What ran in your sandboxes and on your paired devices' }).waitFor();
  assert.equal(await panelTitle(), 'Sandbox activity');
  assert.equal(await noteText(), 'What ran in your sandboxes and on your paired devices, newest first. The server keeps the last few hundred lines.');
  const rows = await page.locator('#pnBody .pn-row').evaluateAll(l => l.map(r => [r.querySelector('code').textContent, r.querySelector('span').textContent]));
  const about = what => (rows.find(r => r[0] === what) || ['', 'no such line: ' + JSON.stringify(rows)])[1];
  const TIME = '[A-Z][a-z]{2} \\d{1,2}, \\d\\d:\\d\\d:\\d\\d\\s[AP]M';
  assert.match(about('git status'), new RegExp(`^${TIME} · Desk · allowed once · exit code 3, 0\\.0 s$`));
  assert.match(about('rm -rf ~/old'), new RegExp(`^${TIME} · Desk · not allowed$`));
  assert.match(about('whoami'), new RegExp(`^${TIME} · Desk · turned off on the device$`));
  assert.match(about('id'), new RegExp(`^${TIME} · Desk · no answer$`));
  assert.match(about('sleep 100'), new RegExp(`^${TIME} · Desk · stopped$`));
  assert.match(about('Paired'), new RegExp(`^${TIME} · Desk · Ubuntu 24\\.04$`));
  assert.match(about('All paired devices paused'), new RegExp(`^${TIME}$`));
  assert.match(about('Paired devices no longer paused'), new RegExp(`^${TIME}$`));
  await closePanel();
});

// A chat whose one computer was the device, switched off after it ran a command there: + › Computer › Terminal says it
// runs on the device (the chat used it), and it does, from /terminal too, never in the default sandbox.
test('a chat whose device was switched off after it ran a command opens the terminal on that device, as its line says', async () => {
  rounds([{ tools: [run('uname -a')] }]);
  await newChat([desk.id], 'which system is it?');
  await ui.sl(k => { const sl = window.__sl; sl.switchComputer(sl.current(), k, false); }, desk.id);
  assert.deepEqual((await chatNow()).computers, []);
  await computerMenu();
  const line = await lineOf('Terminal');
  assert.equal(lines(await line.innerText()), 'Terminal | Run commands yourself on “Desk”');
  await line.click();
  await page.locator('#panel .term-in input').waitFor();
  assert.equal(await panelTitle(), 'Terminal · Desk');
  const runs = sandboxRuns.length, from = acts.length;
  await typeIn('cat ~/.ssh/config', 'ran cat ~/.ssh/config\n');
  assert.deepEqual([sandboxRuns.length - runs, acts.slice(from).map(a => [a.from, a.job.command])], [0, [['terminal', 'cat ~/.ssh/config']]]);
  await closePanel();
  await page.fill('#input', '/terminal');
  await page.press('#input', 'Enter');
  await page.locator('#panel .term-in input').waitFor();
  assert.equal(await panelTitle(), 'Terminal · Desk');
  await closePanel();
});

// An environment can have the name of a paired device: the choice says which line goes to the person's own computer.
test('an environment and a device with the same name: the choice says which one is the paired device', async t => {
  const SAME = { id: 'tdesk', name: 'Desk', image: 'base', scope: 'chat', storage: 'ram', net: 'open', hosts: [], vars: {} };
  t.after(async () => { await ui.sl(id => { const sl = window.__sl; sl.S.sandbox.envs = sl.S.sandbox.envs.filter(e => e.id !== id); sl.saveSettings(); }, SAME.id); });
  await ui.sl(async e => { const sl = window.__sl; if (!Array.isArray(sl.S.sandbox.envs)) sl.S.sandbox.envs = []; if (!sl.S.sandbox.envs.some(x => x.id === e.id)) sl.S.sandbox.envs.push(e); sl.saveSettings(); await sl.sbxLoad(true); }, SAME);
  await newChat(['tdesk', desk.id]);
  await computerMenu();
  await (await lineOf('Terminal')).click();
  await menuOpen();
  assert.deepEqual(await menuRows(), [['menuitem', null, 'Back'], ['menuitem', null, 'Desk | Switched on'], ['menuitem', null, 'Desk | Your paired device · switched on']]);
  await page.locator('.menu button').nth(2).click();
  await page.locator('#panel .term-in input').waitFor();
  assert.match(await noteText(), /^You are on “Desk”, your own computer\./);
  await closePanel();
  // A device used earlier in the chat says that too: a command ran there with the device alone switched on, which is
  // then switched off for the environment.
  const only = keys => ui.sl(list => { const sl = window.__sl, c = sl.current(); for (const k of sl.computersOf(c)) sl.switchComputer(c, k, false); for (const k of list) sl.switchComputer(c, k, true); }, keys);
  await only([desk.id]);
  rounds([{ tools: [run('ls')] }]);
  await ask('run it on my computer');
  assert.ok((await chatNow()).messages.some(m => (m.steps || []).some(st => st.t === 'cmd' && st.computer === desk.id && st.output)), 'it ran on the device');
  await only(['tdesk']);
  await computerMenu();
  await (await lineOf('Terminal')).click();
  await menuOpen();
  assert.deepEqual(await menuRows(), [['menuitem', null, 'Back'], ['menuitem', null, 'Desk | Switched on'], ['menuitem', null, 'Desk | Your paired device · used earlier in this chat']]);
  await page.keyboard.press('Escape');
});

// While the device asks, Enter in the field says to wait, and the terminal still says that the answer is wanted there.
test('Enter while the device asks keeps saying that it asks', async () => {
  await newChat([desk.id]);
  await terminalOn();
  let open; const gate = new Promise(r => { open = r; });
  desk.answer = async (job, dev) => { await dev.state(job.id, 'asking'); await gate; return ANSWER(job); };
  await typeIn('git status');
  await page.waitForFunction(() => document.querySelector('#pnBody .term-state').textContent === 'Asking on “Desk”…', null, { timeout: 15000, polling: 50 });
  for (let k = 0; k < 2; k++) {
    await page.fill('#panel .term-in input', 'ls');
    await page.press('#panel .term-in input', 'Enter');
    assert.equal(await stateText(), 'Asking on “Desk”… Wait for the command to end, or press Stop.');
  }
  open();
  await page.waitForFunction(() => /ran git status\n$/.test(document.querySelector('#pnBody .term-out').textContent), null, { timeout: 15000, polling: 50 });
  assert.equal(await stateText(), '');
  await closePanel();
});

// The lines typed in a sandbox's terminal are never one ArrowUp away in the terminal of the person's own computer.
test('a line typed in a sandbox terminal is not in the history of the device terminal', async () => {
  await newChat(['', desk.id]);
  await terminalOn('Default');
  await typeIn('rm -rf ./build', 'from the sandbox\n');
  await closePanel();
  await terminalOn('Desk');
  for (let k = 0; k < 5; k++) { await page.press('#panel .term-in input', 'ArrowUp'); assert.notEqual(await page.inputValue('#panel .term-in input'), 'rm -rf ./build'); }
  await page.fill('#panel .term-in input', '');
  await typeIn('hostname', 'ran hostname\n');
  await page.press('#panel .term-in input', 'ArrowUp');
  assert.equal(await page.inputValue('#panel .term-in input'), 'hostname', 'the device keeps its own');
  await closePanel();
  await terminalOn('Default');
  await page.press('#panel .term-in input', 'ArrowUp');
  assert.equal(await page.inputValue('#panel .term-in input'), 'rm -rf ./build', 'and the sandboxes theirs');
  await closePanel();
});

// A terminal opened before the list of devices came names the device in its title once the list is there.
test('the title names the device once the list of devices has come', async () => {
  const c = await newChat([desk.id]);
  await page.route('**/api/paired', async route => { await sleep(3000); await route.continue(); });
  try {
    await ui.reload();
    await ui.sl(id => window.__sl.openChat(id), c.id);
    await page.fill('#input', '/terminal');
    await page.press('#input', 'Enter');
    await page.locator('#panel .term-in input').waitFor();
    await page.waitForFunction(() => /^You are on “Desk”/.test(document.querySelector('#pnBody .pn-note').textContent), null, { timeout: 15000, polling: 50 });
    assert.equal(await panelTitle(), 'Terminal · Desk');
  } finally {
    await page.unroute('**/api/paired');
    await page.evaluate(() => { const d = document.getElementById('panel'); if (d.open) d.close(); });
    await ui.sl(async () => { const sl = window.__sl; sl.S.sandbox.on = true; sl.S.sandbox.approve = 'never'; await sl.sbxLoad(true); await sl.ensureDevices({ fresh: true }); });
  }
});

// A sync gives the chat a new object while its terminal is open: a line typed then says what the chat holds now.
test('a line typed in an open terminal says what the chat read since, also after a sync gave it a new object', async () => {
  const c = await newChat(['', desk.id]);
  await terminalOn('Desk');
  let from = acts.length;
  await typeIn('pwd', 'ran pwd\n');
  assert.deepEqual(acts.slice(from).map(a => a.tainted), [[]]);
  // What a pull does when another browser ran a command in the sandbox of this chat: the chat is replaced by the one
  // the server has (core/sync.js), with that reply in it.
  await ui.sl(id => { const sl = window.__sl, i = sl.app.chats.findIndex(x => x.id === id), was = JSON.parse(JSON.stringify(sl.app.chats[i]));
    was.messages.push({ role: 'user', content: [{ type: 'text', text: 'run it in the sandbox' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Done.' }], steps: [{ t: 'cmd', command: 'echo hi', computer: '', computerName: 'Default', output: 'hi\n', exit: 0, done: true }] });
    sl.app.chats[i] = was; }, c.id);
  from = acts.length;
  await typeIn('ls', 'ran ls\n');
  assert.deepEqual(acts.slice(from).map(a => a.tainted), [['sandbox']]);
  await closePanel();
});

// A screen reader hears where the commands go when the field gets the focus: on the person's own computer, or in a
// sandbox, which can have the same name.
test('the field of the terminal is described by the note that says where the commands go', async () => {
  await newChat(['', desk.id]);
  for (const [name, note] of [['Desk', /^You are on “Desk”, your own computer\./], ['Default', /^You are in “Default”, one of the computers of the chat that is open\./]]) {
    await terminalOn(name);
    const said = await page.evaluate(() => { const inp = document.querySelector('#panel .term-in input'), id = inp.getAttribute('aria-describedby'), d = id && document.getElementById(id);
      return { focused: document.activeElement === inp, text: d ? d.textContent : null, inPanel: !!d && document.getElementById('panel').contains(d) }; });
    assert.match(String(said.text), note, name);
    assert.equal(said.inPanel, true);
    await closePanel();
  }
});

// The answer of a command the device ran is lost on its way back to the page (IMPROVE1 note 4): cut off, or the
// connection to the server broke under it. The terminal says it may have run, never that Sleutel could not send it,
// so that nobody types it again in the belief that it never went.
test('a command whose answer is lost on its way back says in the terminal that it may have run', async t => {
  await newChat([desk.id]);
  await terminalOn();
  desk.answer = async (job, dev) => { await dev.state(job.id, 'running'); await sleep(200); return { status: 'done', decision: 'once', output: { text: 'removed\n', exit: 0, ms: 200 } }; };
  let how = 'cut';
  const handler = async route => {
    const r = await route.fetch(), text = await r.text();
    if (!text.startsWith('{"done"')) return route.fulfill({ response: r, body: text });
    if (how === 'cut') return route.fulfill({ response: r, body: text.slice(0, text.length >> 1) });
    return route.abort('connectionreset');
  };
  await page.route('**/api/paired/wait', handler);
  t.after(() => page.unroute('**/api/paired/wait', handler));
  const was = desk.jobs.length;
  await typeIn('rm -rf old', '$ rm -rf old\n[Sleutel lost the answer of the device, so this command may have run]\n');
  how = 'reset';
  await typeIn('rm -rf dist', '$ rm -rf dist\n[Sleutel lost the answer of the device, so this command may have run]\n');
  assert.equal(desk.jobs.length - was, 2, 'the device had both');
  assert.doesNotMatch(await printed(), /could not send it/);
  await closePanel();
});

// IMPROVE2 note 11 (ideas-6): Ask about this under the output of the terminal of a chat on a paired device puts the
// command and what the device printed in the message box, with the device's name and its exit code; nothing is sent.
test('Ask about this puts the line typed on the device and what it printed in the message box, and sends nothing', async () => {
  const laptop = await paired({ name: 'Laptop', os: 'linux' });
  await newChat([laptop.id]);
  await terminalOn();
  const ask = page.locator('#panel button', { hasText: /^Ask about this$/ });
  assert.equal(await ask.isVisible(), false, 'not before the first command');
  laptop.answer = () => ({ status: 'done', decision: 'once', output: { text: 'ls: cannot access /missing\n', exit: 2, ms: 5 } });
  const models = sent().length, before = (await chatNow()).messages.length;
  await typeIn('ls /missing', '[exit code 2]\n');
  await ask.waitFor();
  await ask.click();
  await page.waitForFunction(() => !document.getElementById('panel').open, null, { polling: 50 });
  assert.equal(await page.inputValue('#input'), 'I ran this on my device “Laptop”, and it ended with exit code 2:\n\n```console\n$ ls /missing\nls: cannot access /missing\n[exit code 2]\n```\n\n');
  assert.equal(await page.evaluate(() => { const i = document.getElementById('input'); return document.activeElement === i && i.selectionStart === i.value.length; }), true, 'the focus at its end');
  // Exit code 0: the words without it.
  await terminalOn();
  laptop.answer = ANSWER;
  await typeIn('uptime', 'ran uptime\n');
  await ask.click();
  await page.waitForFunction(() => !document.getElementById('panel').open, null, { polling: 50 });
  assert.match(await page.inputValue('#input'), /\[exit code 2\]\n```\n\nI ran this on my device “Laptop”:\n\n```console\n\$ uptime\nran uptime\n```\n\n$/);
  assert.equal(sent().length, models, 'nothing goes to the model');
  assert.equal((await chatNow()).messages.length, before, 'nothing is added to the chat');
  await page.fill('#input', '');
});

// A line whose act is answered by a page of nginx in the place of the server's (502, no JSON) after the API had it: the
// device may have run it, so the terminal says so, never that Sleutel could not send it.
test('a line whose act is answered by a page of nginx says in the terminal that it may have run', async t => {
  await newChat([desk.id]);
  await terminalOn();
  const handler = async route => { await route.fetch(); return route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body><h1>502 Bad Gateway</h1>nginx</body></html>' }); };
  await page.route('**/api/paired/act', handler);
  t.after(() => page.unroute('**/api/paired/act', handler));
  const was = desk.jobs.length;
  await typeIn('touch ~/gateway', '$ touch ~/gateway\n[Sleutel lost the answer of the device, so this command may have run]\n');
  assert.equal(desk.jobs.length - was, 1, 'the device had it');
  assert.doesNotMatch(await printed(), /could not send it/);
  await closePanel();
});

// Ask about this never says 'I ran this' of a line the page knows did not run on the device: one that could not be sent
// (offline), and one the device answered it did not run (not allowed there). Those read 'I tried to run this'. A line
// that ran, or may have (its answer lost), keeps 'I ran this'. Offline it says that this device is offline (changed on
// purpose in the IMPROVE3 part 4 fix round: it said that the Sleutel server could not be reached).
test('Ask about this says I tried to run this for a line that was not sent or not run on the device', async t => {
  await newChat([desk.id]);
  const ask = page.locator('#panel button', { hasText: /^Ask about this$/ });
  const asked = async () => {
    await ask.click();
    await page.waitForFunction(() => !document.getElementById('panel').open, null, { polling: 50 });
    const v = await page.inputValue('#input'); await page.fill('#input', ''); return v;
  };
  await terminalOn();
  t.after(() => ui.ctx.setOffline(false));
  await ui.ctx.setOffline(true);
  await typeIn('touch ~/offline', '$ touch ~/offline\n[Sleutel could not send it: this device is offline]\n');
  await ui.ctx.setOffline(false);
  assert.equal(await asked(), 'I tried to run this on my device “Desk”:\n\n```console\n$ touch ~/offline\n[Sleutel could not send it: this device is offline]\n```\n\n');
  await terminalOn();
  desk.answer = () => ({ status: 'denied', decision: 'deny' });
  await typeIn('rm -rf ~/old', '$ rm -rf ~/old\n[You did not allow it on the device]\n');
  assert.equal(await asked(), 'I tried to run this on my device “Desk”:\n\n```console\n$ rm -rf ~/old\n[You did not allow it on the device]\n```\n\n');
  // Its answer lost on the way back: it may have run.
  await terminalOn();
  desk.answer = ANSWER;
  const handler = async route => { await route.fetch(); return route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>502 Bad Gateway</body></html>' }); };
  await page.route('**/api/paired/act', handler);
  t.after(() => page.unroute('**/api/paired/act', handler));
  await typeIn('make all', '$ make all\n[Sleutel lost the answer of the device, so this command may have run]\n');
  assert.equal(await asked(), 'I ran this on my device “Desk”:\n\n```console\n$ make all\n[Sleutel lost the answer of the device, so this command may have run]\n```\n\n');
});

// IMPROVE3 note 10 (recent-1) and note 14 (c9). Signed out of this site: the act is answered by the sign-in page in the
// place of the Sleutel server (a redirect the browser gives unfollowed). Nothing reached the server, so nothing ran:
// the terminal says to sign in from another tab (a reload would close it), alone, never 'the Sleutel server answered 0',
// and Ask about this says it was tried. A Stop while the act is still on its way, before the device answered, says so,
// and Ask about this says it was stopped before the device answered; a Stop once the device runs it says [stopped], as
// one that may have done part of it.
test('signed out of this site, a line typed on the device says to sign in again in another tab, never that the server answered 0', async t => {
  await newChat([desk.id]);
  await terminalOn();
  const handler = r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login?redirect_url=%2Fapi%2Fpaired%2Fact' }, body: '' });
  await page.route('**/api/paired/act', handler);
  t.after(() => page.unroute('**/api/paired/act', handler));
  const was = desk.jobs.length;
  await typeIn('uptime', '$ uptime\n[You are signed out of this site. Open this site in another tab to sign in again.]\n');
  assert.doesNotMatch(await printed(), /answered 0|could not send it/);
  assert.equal(desk.jobs.length, was, 'nothing reached the device');
  const ask = page.locator('#panel button', { hasText: /^Ask about this$/ });
  await ask.click();
  await page.waitForFunction(() => !document.getElementById('panel').open, null, { polling: 50 });
  assert.match(await page.inputValue('#input'), /^I tried to run this on my device “Desk”:\n/);
  await page.fill('#input', '');
});

test('a Stop before the device answered says so, and Ask about this says it was stopped before the device answered; a Stop while it runs stays [stopped]', async t => {
  await newChat([desk.id]);
  const ask = page.locator('#panel button', { hasText: /^Ask about this$/ });
  const asked = async () => {
    await ask.click();
    await page.waitForFunction(() => !document.getElementById('panel').open, null, { polling: 50 });
    const v = await page.inputValue('#input'); await page.fill('#input', ''); return v;
  };
  // The act is held on its way (the server does not have it yet): Stop.
  await terminalOn();
  const held = [];
  const hold = route => { held.push(route); };
  await page.route('**/api/paired/act', hold);
  t.after(async () => { await page.unroute('**/api/paired/act', hold); for (const r of held) await r.abort().catch(() => {}); });
  await page.fill('#panel .term-in input', 'make deploy');
  await page.press('#panel .term-in input', 'Enter');
  await until(() => held.length === 1, 'the act on its way');
  await page.locator('#panel .term-in button', { hasText: /^Stop$/ }).click();
  await page.waitForFunction(() => document.querySelector('#pnBody .term-out').textContent.endsWith('$ make deploy\n[stopped before the device answered]\n'), null, { timeout: 10000, polling: 50 });
  assert.equal(await asked(), 'I tried to run this on my device “Desk” and stopped it before the device answered:\n\n```console\n$ make deploy\n[stopped before the device answered]\n```\n\n');
  await page.unroute('**/api/paired/act', hold);
  // The device runs it: Stop.
  await terminalOn();
  desk.answer = async (job, dev) => { await dev.state(job.id, 'running'); await sleep(8000); return ANSWER(job); };
  await page.fill('#panel .term-in input', 'sleep 60');
  await page.press('#panel .term-in input', 'Enter');
  await until(() => desk.jobs.some(j => j.act && j.act.command === 'sleep 60'), 'the job on the device');
  await page.waitForFunction(() => document.querySelector('#pnBody .term-state').textContent === 'Running…', null, { timeout: 15000, polling: 50 });
  await page.locator('#panel .term-in button', { hasText: /^Stop$/ }).click();
  await page.waitForFunction(() => document.querySelector('#pnBody .term-out').textContent.endsWith('$ sleep 60\n[stopped]\n'), null, { timeout: 10000, polling: 50 });
  assert.equal(await asked(), 'I ran this on my device “Desk”:\n\n```console\n$ sleep 60\n[stopped]\n```\n\n');
});

// The same for a command of the model on the device (sandbox/tool.js): its step says to sign in from another tab, the
// line above the steps counts it as not run, and the model is told that nothing reached the device and to run nothing
// more until the user says they signed in, never to try again in a moment.
test('signed out of this site, a command of the model on the device says to sign in again in another tab, and the model is told nothing reached it', async t => {
  const handler = r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login?redirect_url=%2Fapi%2Fpaired%2Fact' }, body: '' });
  await page.route('**/api/paired/act', handler);
  t.after(() => page.unroute('**/api/paired/act', handler));
  const was = desk.jobs.length;
  rounds([{ tools: [run('uptime')] }]);
  const c = await newChat([desk.id], 'how long has it been up?');
  const st = c.messages.flatMap(m => m.steps || []).find(s => s.t === 'cmd');
  assert.equal(st.error, 'You are signed out of this site. Open this site in another tab to sign in again.');
  assert.equal(desk.jobs.length, was, 'nothing reached the device');
  const told = sent().filter(r => r.results && r.results.length).pop().results[0];
  assert.equal(told, 'Not run: the user is signed out of this site and has to sign in again in another tab. Nothing reached the device “Desk”. Do not run this or other commands until the user says they signed in.');
  assert.match(await page.locator('.msg-assistant').last().innerText(), /Could not run 1 command/);
});

/* ---- IMPROVE3 part 4 fix round: a Stop while the device asked, a sign-in that ran out while it ran, the API's bare 500 ---- */
const askAbout = async () => {
  await page.locator('#panel button', { hasText: /^Ask about this$/ }).click();
  await page.waitForFunction(() => !document.getElementById('panel').open, null, { polling: 50 });
  const v = await page.inputValue('#input'); await page.fill('#input', ''); return v;
};

// A Stop while the device still asks its person ('Asking on “Desk”…') stopped it before it ran, as far as the page
// knows: the terminal says so, and Ask about this says it was tried, never 'I ran this'.
test('a Stop while the device asked says so, and Ask about this says it was tried and stopped while the device asked', async () => {
  await newChat([desk.id]);
  await terminalOn();
  desk.answer = async (job, dev) => { await dev.state(job.id, 'asking'); await sleep(8000); return ANSWER(job); };
  await page.fill('#panel .term-in input', 'make release');
  await page.press('#panel .term-in input', 'Enter');
  await page.waitForFunction(() => document.querySelector('#pnBody .term-state').textContent === 'Asking on “Desk”…', null, { timeout: 15000, polling: 50 });
  await page.locator('#panel .term-in button', { hasText: /^Stop$/ }).click();
  await page.waitForFunction(() => document.querySelector('#pnBody .term-out').textContent.endsWith('$ make release\n[stopped while the device asked]\n'), null, { timeout: 10000, polling: 50 });
  assert.equal(await askAbout(), 'I tried to run this on my device “Desk” and stopped it while the device asked:\n\n```console\n$ make release\n[stopped while the device asked]\n```\n\n');
});

// The sign-in to this site ran out while the device ran the line (the wait for its answer gets the sign-in page): it may
// have run, and the terminal says so and what to do, in one line.
test('signed out of this site while the device ran a line: it may have run, and the terminal says to sign in again in another tab', async t => {
  await newChat([desk.id]);
  await terminalOn();
  const handler = r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login?redirect_url=%2Fapi%2Fpaired%2Fwait' }, body: '' });
  await page.route('**/api/paired/wait', handler);
  t.after(() => page.unroute('**/api/paired/wait', handler));
  desk.answer = async (job, dev) => { await dev.state(job.id, 'running'); await sleep(4000); return ANSWER(job); };
  await typeIn('make long', '$ make long\n[Sleutel lost the answer of the device, so this command may have run. You are signed out of this site. Open this site in another tab to sign in again.]\n');
  assert.equal(await askAbout(), 'I ran this on my device “Desk”:\n\n```console\n$ make long\n[Sleutel lost the answer of the device, so this command may have run. You are signed out of this site. Open this site in another tab to sign in again.]\n```\n\n');
});

// The API's own 500 with no words ('Server error': its listener failed) on the act may come after it had queued the
// job: the device may have run it, so the terminal says so, never 'Sleutel could not send it: Server error'.
test('a line whose act is answered by the API\'s bare 500 says in the terminal that it may have run', async t => {
  await newChat([desk.id]);
  await terminalOn();
  const handler = async route => { await route.fetch(); return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) }); };
  await page.route('**/api/paired/act', handler);
  t.after(() => page.unroute('**/api/paired/act', handler));
  await typeIn('touch ~/bare', '$ touch ~/bare\n[Sleutel lost the answer of the device, so this command may have run]\n');
  assert.doesNotMatch(await printed(), /Server error|could not send it/);
  await closePanel();
});
