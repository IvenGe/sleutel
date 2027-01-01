'use strict';
// A paired device as a computer of a chat: commands (web/app/paired/, sandbox/tool.js and sandbox/menu.js; design
// device-control 1.4, 1.5, 2.4, 2.5, 4.1, 4.2, 4.6, 5.2, build step P3a). The devices are pretend Sleutel clients
// (test/helpers/fake-device.js) that speak the client protocol to this file's API, as a real client does, and answer
// each job as the test says: they run nothing. The server names a release of the client (lib.js clientVersion); the
// sandbox next to a device is played by page.route (/api/sandbox/*), so no runner is used. With a Sleutel of its own:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/paired-chat.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { stack, open, done, sleep, aheadClock } = require('./lib');
const { fakeDevice } = require('../helpers/fake-device');

const STATUS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'unit', 'fixtures', 'sandbox-hint-status.txt'), 'utf8'));
let app, ui, page, clock, dir, script = null, perUser = 3;
const devices = [], acts = [], sandboxRuns = [];
async function sandboxRoute(route) {
  const what = new URL(route.request().url()).pathname.split('/').pop();
  if (what === 'status') return route.fulfill({ json: { ...STATUS, limits: { ...STATUS.limits, perUser } } });
  if (what === 'run') { sandboxRuns.push(route.request().postDataJSON()); return route.fulfill({ json: { stdout: 'from the sandbox\n', stderr: '', exit: 0, ms: 5, gen: 'g1', up: 'u1', files: [] } }); }
  return route.fulfill({ json: { ok: true } });
}
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-paired-chat-'));
  clock = aheadClock(dir);
  app = await stack({ clientVersion: '0.4.0', clock });
  ui = await open(app); page = ui.page;
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname === '/api/paired/act') acts.push(r.postDataJSON()); });
  // The sandbox of the server, as the page asks for it: what it offers, and a command that runs.
  await page.route('**/api/sandbox/**', sandboxRoute);
  app.model.script(req => req.stream && script ? script(req) : null);
  await ui.sl(async () => { const sl = window.__sl; sl.S.autoTitle = false; sl.S.sandbox.on = true; sl.saveSettings(); sl.renderModes(); await sl.sbxLoad(true); });
});
after(async () => {
  for (const d of devices) await d.stop().catch(() => {});
  if (ui) await ui.close(); if (app) await app.stop(); await done();
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  script = null; perUser = 3;
  for (const d of devices) d.answer = ANSWER;
  if (!page) return;
  await page.evaluate(() => { const send = document.getElementById('send'); if (send.getAttribute('aria-label') === 'Stop reply') send.click(); });
  await page.evaluate(() => { for (const id of ['pairDlg', 'panel', 'settings']) { const d = document.getElementById(id); if (d && d.open) d.close(); } });
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
  await ui.sl(async () => { const sl = window.__sl; sl.S.mask.on = false; sl.S.sandbox.on = true; sl.saveSettings(); await sl.sbxLoad(true); });
});

/* ---- the API and the devices ---- */
async function api(method, route, body) {
  const r = await fetch(`http://127.0.0.1:${app.apiPort}/api${route}`, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const listed = async () => (await api('GET', '/paired')).json;
async function until(fn, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(50); }
}
// What a device reports of itself, per system.
const REPORTS = {
  windows: { terms: { commands: 'ask', screen: 'off', input: 'off', files: 'off' }, paused: false, locked: false, shell: 'PowerShell', workdir: '%USERPROFILE%\\Sleutel', can: ['commands'] },
  linux: { terms: { commands: 'ask', screen: 'off', input: 'off', files: 'off' }, paused: false, locked: false, shell: 'bash', workdir: '~/Sleutel', can: ['commands'] },
  android: { terms: { commands: 'ask', screen: 'ask', input: 'ask', files: 'off' }, paused: false, locked: false, shell: 'bash', workdir: '~/Sleutel', can: ['commands', 'screen', 'input'] },
};
const ANSWER = job => ({ status: 'done', decision: 'once', output: { text: `ran ${job.act.command}\n`, exit: 0, ms: 12 } });
// A pretend client, paired without the dialog (a code, the client uses it, the page confirms), that answers each job as
// its answer() says (dev.answer can be changed by a test), polling with its report. The page is told of it.
async function paired({ name, os: system = 'linux', osText = system === 'windows' ? 'Windows 11' : system === 'android' ? 'Android 15' : 'Ubuntu 24.04', report } = {}) {
  const d = fakeDevice({ url: app.url, name, os: system, osText, client: '0.4.0', can: ['commands'], report: report || JSON.parse(JSON.stringify(REPORTS[system])) });
  devices.push(d);
  d.answer = ANSWER;
  const code = (await api('POST', '/paired/code', {})).json.code;
  assert.equal((await d.pair(code)).status, 200);
  assert.equal((await api('POST', '/paired/confirm', { id: d.id })).status, 200);
  d.start({ answer: (job, dev) => d.answer(job, dev), onCancel: () => ({ status: 'stopped', decision: null }) });
  await until(async () => (await listed()).devices.some(x => x.id === d.id && x.online), `${name} online`);
  await fresh();
  return d;
}
// The page asks the server for the list now, as it does when it opens Settings anew.
const fresh = () => ui.sl(() => window.__sl.ensureDevices({ fresh: true }));

/* ---- the page ---- */
const sent = () => app.model.requests.filter(r => r.stream);
const told = r => { const b = r.body, s = b.system || b.instructions || ''; return Array.isArray(s) ? s.map(x => x.text || '').join('\n') : String(s); };
const toolOf = r => (r.body.tools || []).find(t => t.name === 'run_command');
const reply = () => page.locator('.msg-assistant').last();
const ended = async (ms = 60000) => {
  await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot'), null, { timeout: ms, polling: 50 });
  return ui.last();
};
const say = async text => { const n = await page.locator('.msg-assistant').count(); await ui.say(text); await page.waitForFunction(k => document.querySelectorAll('.msg-assistant').length > k, n, { polling: 50 }); };
const ask = async (text, ms) => { await say(text); return ended(ms); };
const run = (command, computer) => ({ name: 'run_command', input: { command, timeout_seconds: 60, ...(computer === undefined ? {} : { computer }) } });
const tell = answer => 'answer: ' + JSON.stringify(answer);
// The model answers in rounds: each request of the reply gets the next answer, and after the last one the mock's own
// rule ("Result: …").
const rounds = list => { const left = list.slice(); script = req => req.results.length || left.length === list.length ? left.shift() || null : null; };
const results = () => sent().pop().results;
const steps = () => reply().evaluate(m => [...m.querySelectorAll('.step')].filter(s => s.querySelector('.cmd-in')).map(s => ({
  label: (s.querySelector('.step-row .step-label') || {}).textContent, command: (s.querySelector('.cmd-in') || {}).textContent,
  output: [...s.querySelectorAll('.cmd-body > pre')].slice(1).map(p => p.textContent).join(''), exit: (s.querySelector('.cmd-exit') || {}).textContent || '',
  note: (s.querySelector('.cmd-note') || {}).textContent || '', ask: (s.querySelector('.cmd-ask') || {}).innerText || '' })));
const headLine = () => reply().locator('.steps-head .step-label').evaluate(n => n.firstChild.textContent.trim());
const button = (name, within = page) => within.getByRole('button', { name, exact: true });
const chatNow = () => ui.sl(() => JSON.parse(JSON.stringify(window.__sl.current())));
const marked = async id => await page.locator(`#chatList [data-key="chat:${id}"] .chat-wait`).count() > 0;
// A new chat with these computers switched on, in this order (the main one last).
const newChat = async keys => {
  await page.click('#newChat');
  await ui.sl(list => { const sl = window.__sl; for (const k of sl.computersOf(null)) sl.switchComputer(null, k, false); for (const k of list) sl.switchComputer(null, k, true); }, keys);
};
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
const pills = () => page.locator('#modes .pill').evaluateAll(ps => ps.filter(p => /^(Computer|Device)/.test(p.querySelector('.pill-text').textContent))
  .map(p => ({ text: p.querySelector('.pill-text').textContent, off: p.classList.contains('is-off'), bad: p.classList.contains('is-bad'), title: p.title || '', cross: p.querySelector('.pill-x').getAttribute('aria-label') })));
const toast = re => page.waitForFunction(([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags], { timeout: 10000, polling: 50 });
const hhmm = t => new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

let laptop, phone, desk;          // a Windows computer, an Android phone that goes offline, a Linux computer
// Before the API's clock is moved (below), as two browsers of one account sync by the server's time.
test('a device switched on in one browser is a computer of the chat in the other browser of the same account', async () => {
  desk = await paired({ name: 'Desk', os: 'linux' });
  await newChat(['', desk.id]);
  await ask('say: on two computers');
  const id = (await chatNow()).id;
  // Each browser goes once to the server and back, as they do every half minute (core/sync.js).
  const round = u => u.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
  await round(ui);
  const other = await open(app);
  try {
    await round(other);
    await other.page.waitForFunction(k => window.__sl.chats.some(c => c.id === k), id, { timeout: 30000, polling: 100 });
    await other.sl(k => { window.__sl.openChat(k); window.__sl.S.sandbox.on = true; window.__sl.renderModes(); }, id);
    await other.page.waitForFunction(() => [...document.querySelectorAll('#modes .pill-text')].some(p => p.textContent === 'Device: Desk'), null, { timeout: 15000, polling: 100 });
  } finally { await other.close(); }
});

test('the Computer menu has the heading, a line per device with its sub-text, and Pair a device…', async () => {
  laptop = await paired({ name: 'Laptop', os: 'windows' });
  phone = await paired({ name: 'Phone', os: 'android' });
  await phone.stop(); await sleep(300); clock.ahead(71e3);
  await until(async () => !(await listed()).devices.find(x => x.id === phone.id).online, 'Phone offline');
  const seen = (await listed()).devices.find(x => x.id === phone.id).seen;
  await fresh();
  await newChat(['']);
  await computerMenu();
  const rows = await menuRows();
  const at = rows.findIndex(r => r[0] === 'heading' && r[1] === 'Your paired devices');
  assert.ok(at > 0, JSON.stringify(rows));
  assert.ok(rows.findIndex(r => r[2] && r[2].startsWith('Default | ')) < at, 'after the environments');
  assert.deepEqual(rows.slice(at, at + 5), [['heading', 'Your paired devices'],
    ['menuitemcheckbox', 'false', 'Desk | Your Linux computer · online · commands ask on the device'],
    ['menuitemcheckbox', 'false', 'Laptop | Your Windows computer · online · commands ask on the device'],
    ['menuitemcheckbox', 'false', `Phone | Your Android phone · offline since ${hhmm(seen)}`],
    ['menuitem', null, 'Pair a device…']]);
  assert.match(await page.locator('.menu .menu-note').innerText(), / A paired device is your own computer or phone: it asks there before anything happens, as you set on it\.$/);
  // Pair a device… opens the pairing dialog of Settings.
  await (await lineOf('Pair a device…')).click();
  await page.waitForFunction(() => document.getElementById('pairDlg') && document.getElementById('pairDlg').open, null, { polling: 50 });
  await page.evaluate(() => document.getElementById('pairDlg').close());
});

test('switching a device on gives its pill and the next request names it in the computer enum', async () => {
  await newChat(['']);
  await computerMenu();
  await (await lineOf('Laptop')).click();
  assert.equal(await (await lineOf('Laptop')).getAttribute('aria-checked'), 'true', 'the menu stays open, the line keeps its place');
  await page.keyboard.press('Escape');
  const title = 'Sleutel can ask to use your own computer “Laptop”. It asks on the device, as you set there.';
  assert.deepEqual((await pills()).filter(p => p.text.startsWith('Device')), [{ text: 'Device: Laptop', off: false, bad: false, title, cross: 'Switch off “Laptop”' }]);
  const from = sent().length;
  await ask('say: with two computers');
  const req = sent().slice(from).pop(), tool = toolOf(req);
  assert.deepEqual(tool.input_schema.properties.computer.enum, ['Default', 'Laptop']);
  assert.match(tool.description, /^Run a command on one of your computers and get back stdout, stderr and the exit code\. Sandboxes are isolated Linux computers/);
  assert.match(told(req), /# Your computers\nYou can run commands with the run_command tool on 2 computers: the isolated Linux sandbox “Default”, and the user's own device “Laptop”\./);
  assert.match(told(req), /\n## Device “Laptop” \(the user's own computer, Windows 11\)\n- Commands run as the user in PowerShell, starting in %USERPROFILE%\\Sleutel,/);
  // The device alone: its pill turns the computer off as the one pill does, and the model gets the tool of one device.
  await ui.sl(() => { const sl = window.__sl; sl.switchComputer(sl.current(), '', false); });
  assert.deepEqual(await pills(), [{ text: 'Device: Laptop', off: false, bad: false, title, cross: 'Turn off Computer: Laptop' }]);
  const one = sent().length;
  await ask('say: with the device alone');
  const alone = sent().slice(one).pop();
  assert.deepEqual(toolOf(alone).input_schema.properties, { command: { type: 'string', description: 'The command or script to run.' }, timeout_seconds: { type: 'integer', description: 'Time limit, 1 to 90 seconds (default 60).' } });
  assert.equal(toolOf(alone).description, 'Run a command on “Laptop”, the user\'s own computer (Windows 11, PowerShell), and get back its output and exit code. The user may be asked on the device first.');
  assert.match(told(alone), /# The user's own device\nYou can run commands with the run_command tool on “Laptop”, the user's own computer \(Windows 11\), not a sandbox\./);
  // A device offline keeps its pill as it is, and its title says since when.
  await newChat(['', (await listed()).devices.find(x => x.name === 'Phone').id]);
  const ph = (await pills()).find(p => p.text === 'Device: Phone');
  assert.equal(ph.off, false);
  assert.match(ph.title, /^Sleutel can ask to use your own phone “Phone”\. It asks on the device, as you set there\. It is offline since \d\d:\d\d [AP]M\.$/);
});

test('a 4th device is refused with its toast; devices do not count against the sandboxes', async () => {
  const fourth = await paired({ name: 'Tablet', os: 'linux' });
  perUser = 1;
  await ui.sl(() => window.__sl.sbxLoad(true));
  await newChat(['']);
  await computerMenu();
  // One sandbox is all this server keeps per person, and Default is on: three devices still go on.
  for (const name of ['Laptop', 'Desk', 'Phone']) { await (await lineOf(name)).click(); assert.equal(await (await lineOf(name)).getAttribute('aria-checked'), 'true', name); }
  await (await lineOf('Tablet')).click();
  await toast(/^One message can use at most 3 of your paired devices\. Switch one off first\.$/);
  assert.equal(await (await lineOf('Tablet')).getAttribute('aria-checked'), 'false');
  assert.match(await (await lineOf('Tablet')).innerText(), /One message can use at most 3 of your paired devices\. Switch one off first\./, 'the line says why, where the toast may be covered');
  await page.keyboard.press('Escape');
  assert.deepEqual(await ui.sl(() => window.__sl.computersOf(window.__sl.current())), ['', laptop.id, desk.id, phone.id]);
  // The sandboxes are still counted on their own: a second one is refused with the server's limit.
  await ui.sl(() => { const sl = window.__sl; if (!sl.S.sandbox.envs.some(e => e.id === 'pquiet')) sl.S.sandbox.envs.push({ id: 'pquiet', name: 'Quiet room', image: 'base', scope: 'chat', storage: 'ram', net: 'none', hosts: [], vars: {} }); sl.saveSettings(); });
  await computerMenu();
  await (await lineOf('Quiet room')).click();
  await toast(/^One message can use at most 1 computers on this server\. Switch one off first\.$/);
  await page.keyboard.press('Escape');
  await fourth.stop();
});

// The device's answer once the test lets it go: it says it asks first, and waits.
const gate = () => { let open; const p = new Promise(r => { open = r; }); return { p, open }; };

test('a command on the device: Waiting for your OK on “Laptop”, then Ran a command on “Laptop” with the output', async () => {
  await newChat([laptop.id]);
  const g = gate();
  laptop.answer = async (job, dev) => { await dev.state(job.id, 'asking'); await g.p; return { status: 'done', decision: 'once', output: { text: 'Volume in drive C has no label.\n', exit: 0, ms: 412 } }; };
  rounds([{ tools: [run('dir')] }]);
  await say('what is in my folder?');
  await page.waitForFunction(() => /Asking on “Laptop”…/.test((document.querySelector('.msg-assistant:last-of-type .steps-head') || {}).textContent || ''), null, { timeout: 15000, polling: 50 });
  const [s] = await steps();
  assert.equal(s.label, 'Waiting for your OK on “Laptop”');
  assert.equal(s.command, '$ dir');
  const chat = await chatNow();
  assert.ok(await marked(chat.id), 'the chat waits for your OK in the list');
  const job = laptop.jobs.pop();
  assert.deepEqual([job.act, job.from, job.to, job.chat.title, job.tainted], [{ do: 'run', command: 'dir', timeout: 60 }, 'model', 'Anthropic', chat.title, []]);
  g.open();
  const text = await ended();
  const [r] = await steps();
  assert.deepEqual([r.label, r.output], ['Ran a command on “Laptop”', 'Volume in drive C has no label.\n']);
  assert.match(r.exit, /^exit code 0 · 0\.4 s$/);
  assert.ok(!await marked(chat.id));
  assert.equal(results()[0], 'exit code: 0\n--- output (stdout and stderr) ---\nVolume in drive C has no label.\n');
  assert.match(text, /Result: exit code: 0/);
});

const maskOn = () => ui.sl(() => { const sl = window.__sl; sl.S.mask.on = true; sl.saveSettings(); sl.renderModes(); });
const question = () => reply().locator('.cmd-ask').last();
test('the command reaches the device with the real values under the mask; its output is held with the question, Send sends it, Don\'t send sends the refusal text', async () => {
  await newChat([desk.id]);
  await maskOn();
  desk.answer = job => ({ status: 'done', decision: 'once', output: { text: `${job.act.command.replace(/^echo /, '')}\n`, exit: 0, ms: 3 } });
  const placeholder = req => (/⟦[A-Z]+-\d+⟧/.exec(req.said) || ['nobody'])[0];
  let n = 0;
  script = req => (n++ === 0 ? { tools: [run('echo ' + placeholder(req))] } : n === 2 ? { tools: [run('echo second')] } : null);
  const mark = sent().length;
  await say('write to anna@example.com');
  await question().waitFor();
  assert.equal(desk.jobs[desk.jobs.length - 1].act.command, 'echo anna@example.com', 'the device gets the real value');
  const q = await question().innerText();
  assert.match(q, /^This command used private values; what it printed may hold them in a form the privacy mask cannot find\.\s+Send the output to Anthropic\?/);
  const [s] = await steps();
  assert.equal(s.output, 'anna@example.com\n', 'the step shows the output, with the real value');
  assert.ok(await marked((await chatNow()).id), 'the chat waits for your OK');
  await button('Send', question()).click();
  // The next output of that device in this reply is held too: it may print what the first one put back.
  await page.waitForFunction(() => document.querySelectorAll('.msg-assistant:last-of-type .cmd-ask').length === 1 && document.querySelectorAll('.msg-assistant:last-of-type .step .cmd-in').length === 2, null, { timeout: 15000, polling: 50 });
  await button('Don\'t send', question()).click();
  await ended();
  const mine = sent().slice(mark);
  assert.equal(mine[0].said, 'write to ⟦EMAIL-1⟧');
  assert.equal(mine[1].results[0], 'exit code: 0\n--- output (stdout and stderr) ---\n⟦EMAIL-1⟧\n', 'sent, and masked');
  assert.equal(mine[2].results[0], '[The output was not sent: the privacy mask is on, and the user chose not to send it. Ask them, or go on without it.]');
  assert.doesNotMatch(JSON.stringify(mine.map(r => r.body)), /anna@example\.com/);
  const [, two] = await steps();
  assert.match(two.note, /Not sent to Anthropic: you chose not to send it/);
});

test('under the mask an output with a long base64 run is held; a plain one is masked and sent', async () => {
  await newChat([desk.id]);
  await maskOn();
  const b64 = Buffer.from('a key that is long enough to be written out as base64 over sixty-four characters').toString('base64');
  desk.answer = job => ({ status: 'done', decision: 'once', output: { text: job.act.command === 'cat key.txt' ? `${b64}\n` : 'mail bob@example.org\n', exit: 0, ms: 3 } });
  rounds([{ tools: [run('cat key.txt')] }, { tools: [run('cat note.txt')] }]);
  const mark = sent().length;
  await say('look at my files');
  await question().waitFor();
  assert.match(await question().innerText(), /^This output holds text that looks encoded, which the privacy mask cannot read\.\s+Send the output to Anthropic\?/);
  await button('Send', question()).click();
  await ended();
  const mine = sent().slice(mark);
  assert.equal(mine[1].results[0], `exit code: 0\n--- output (stdout and stderr) ---\n${b64}\n`);
  assert.equal(mine[2].results[0], 'exit code: 0\n--- output (stdout and stderr) ---\nmail ⟦EMAIL-1⟧\n', 'nothing held, and the address masked');
  assert.equal((await steps()).length, 2);
});

test('not allowed, no answer, twice no answer, offline, paused, kind off, cloned and restarted each give their text and label', async () => {
  await newChat([desk.id]);
  const one = async (answer, label, text, error) => {
    desk.answer = answer;
    rounds([{ tools: [run('git status')] }]);
    await ask('try it');
    const [s] = await steps();
    assert.equal(s.label, label, text);
    if (error) assert.equal(s.exit, error);
    assert.equal(results()[0], text);
  };
  await one(() => ({ status: 'denied', decision: null }), 'Not allowed on “Desk”',
    'The user did not allow this on the device “Desk”. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.', 'You did not allow it on the device');
  await one(() => ({ status: 'refused', decision: null, reason: 'off' }), 'Not allowed on “Desk”',
    'Not done: running commands is turned off on the device “Desk”. Only the user can turn it on, on the device itself.', 'Running commands is off on that device');
  await one(() => ({ status: 'refused', decision: null, reason: 'paused' }), 'Paused on “Desk”', 'Not done: Sleutel is paused on the device “Desk”. Tell the user; they can resume it there.');
  await one(() => ({ status: 'timeout', decision: null }), 'No answer on “Desk”',
    'Not done: nobody answered the question on the device “Desk” in time. Tell the user they can answer on the device, or allow this chat for a while.');
  // Twice nobody answered in one reply: the third command is not sent.
  desk.answer = () => ({ status: 'timeout', decision: null });
  const before = acts.length;
  rounds([{ tools: [run('one')] }, { tools: [run('two')] }, { tools: [run('three')] }]);
  await ask('try three times');
  assert.equal(acts.length - before, 2, 'two jobs went, the third did not');
  assert.equal(results()[0], 'Not sent: the device “Desk” did not answer twice in this reply, so Sleutel asks it nothing more now. Tell the user.');
  assert.equal((await steps())[2].label, 'No answer on “Desk”');
  // The client ended while it ran: the server says restarted.
  desk.answer = async (job, dev) => { await dev.state(job.id, 'running'); dev.restart(); return null; };
  rounds([{ tools: [run('long job')] }]);
  await ask('run the long job');
  assert.equal((await steps())[0].label, '“Desk” restarted');
  assert.equal(results()[0], 'Not done: the Sleutel client on “Desk” ended while this ran, and started again paused. Tell the user; they can resume it there.');
  // Two programs answer with one key: the server marks it cloned, and the page sends nothing to it.
  const twin = await paired({ name: 'Twin', os: 'linux' });
  const runA = twin.run, runB = 'b'.repeat(32);
  for (const run of [runB, runA, runB]) await twin.request('poll', { report: twin.report, acked: [] }, { run, signal: AbortSignal.timeout(300) }).catch(() => {});
  await until(async () => (await listed()).devices.find(x => x.id === twin.id).state === 'cloned', 'Twin cloned');
  await fresh();
  await newChat([twin.id]);
  rounds([{ tools: [run('ls')] }]);
  const was = acts.length;
  await ask('on the twin');
  assert.equal((await steps())[0].label, 'Two programs answer as “Twin”');
  assert.equal(results()[0], 'Not done: two programs answer as the device “Twin”, so Sleutel sends it nothing. Tell the user to unpair it and pair it again.');
  assert.equal(acts.length, was, 'nothing was sent');
  assert.deepEqual((await pills()).map(p => [p.text, p.bad, p.title]), [['Device: Twin', true, 'Two programs answer as “Twin”. Its key may have been copied. Unpair it, then pair it again.']]);
  // A device that does not poll: the server answers offline at once.
  await newChat([phone.id]);
  rounds([{ tools: [run('ls')] }]);
  await ask('on the phone');
  const seen = (await listed()).devices.find(x => x.id === phone.id).seen;
  assert.equal((await steps())[0].label, '“Phone” is offline');
  assert.equal(results()[0], `Not done: the device “Phone” is not connected to Sleutel right now (last seen ${hhmm(seen)}). Tell the user.`);
});

const asks = (d, pageAsks) => api('POST', '/paired/asks', { id: d.id, pageAsks }).then(fresh);
test('Ask in Sleutel too: Before every command adds the page question; Before risky commands asks for rm -rf ~ and Remove-Item -Recurse; No adds none, whatever S.sandbox.approve says', async t => {
  t.after(async () => { await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'never' }); await api('POST', '/paired/asks', { id: laptop.id, pageAsks: 'never' }); await fresh(); });
  await newChat([desk.id]);
  await asks(desk, 'always');
  rounds([{ tools: [run('ls')] }]);
  const before = desk.jobs.length;
  await say('list it');
  await question().waitFor();
  assert.match(await question().innerText(), /^Sleutel asks before it runs a command\./);
  assert.equal((await steps())[0].label, 'Wants to run a command on “Desk”');
  assert.equal(desk.jobs.length, before, 'nothing is sent before the answer');
  await button('Run', question()).click();
  await ended();
  assert.equal(desk.jobs[desk.jobs.length - 1].act.command, 'ls');
  // Before risky commands: the device risk list, per shell.
  await asks(desk, 'risky');
  rounds([{ tools: [run('ls -la')] }, { tools: [run('rm -rf ~')] }]);
  await say('clean up');
  await question().waitFor();
  assert.match(await question().innerText(), /^Sleutel asks first, because this command deletes many files or a disk\./);
  assert.equal(desk.jobs[desk.jobs.length - 1].act.command, 'ls -la', 'a plain command went without a question');
  await button('Skip', question()).click();
  await ended();
  assert.equal(results()[0], 'The user looked at this command and chose not to run it. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.');
  await newChat([laptop.id]);
  await asks(laptop, 'risky');
  rounds([{ tools: [run('Remove-Item C:\\Users\\you\\old -Recurse -Force')] }]);
  await say('remove the old folder');
  await question().waitFor();
  assert.match(await question().innerText(), /deletes many files or a disk/);
  await button('Skip', question()).click();
  await ended();
  // No, the device asks: no page question, also when every sandbox command is asked about.
  await asks(laptop, 'never');
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.approve = 'always'; sl.saveSettings(); });
  try {
    rounds([{ tools: [run('rm -rf ~')] }]);
    const was = laptop.jobs.length;
    await ask('again');
    assert.equal(laptop.jobs.length, was + 1);
    assert.equal(await reply().locator('.cmd-ask').count(), 0);
  } finally { await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.approve = 'never'; sl.saveSettings(); }); }
});

// Always allow… under a question (sandbox/tool.js) is for the sandbox's own question: a paired device has grants of its
// own, on the device (its Terms page), so the page's question about a command there never offers it, also when every
// command of a sandbox is asked about. A guard: it passed before the button existed, and keeps passing.
test('a paired device\'s question never offers Always allow, with Ask in Sleutel too set to every command', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  t.after(async () => { await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'never' }); await fresh(); await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.approve = 'never'; sl.saveSettings(); }); });
  await newChat([desk.id]);
  await asks(desk, 'always');
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.approve = 'always'; sl.saveSettings(); });
  rounds([{ tools: [run('ls -la')] }]);
  await say('list it, asked first');
  await question().waitFor();
  assert.match(await question().innerText(), /^Sleutel asks before it runs a command\./);
  assert.equal(await button('Always allow…', question()).count(), 0);
  assert.equal(await question().locator('[id$="-allow"]').count(), 0);
  await button('Skip', question()).click();
  await ended();
});

test('Stop cancels the job on the device and the step says Command stopped on “Laptop”', async () => {
  await newChat([laptop.id]);
  let job = null;
  laptop.answer = async (j, dev) => { job = j; await dev.state(j.id, 'running'); return null; };
  rounds([{ tools: [run('sleep 600')] }]);
  await say('wait a long time');
  await until(() => job, 'the job on the device');
  await sleep(300);
  await page.click('#send');                 // Stop
  await ended();
  await until(() => laptop.cancelled.includes(job.id), 'the cancel on the device');
  const [s] = await steps();
  assert.equal(s.label, 'Command stopped on “Laptop”');
});

test('a command that left a program running says so in its step', async () => {
  await newChat([desk.id]);
  desk.answer = () => ({ status: 'done', decision: 'standing', output: { text: 'started\n', exit: 0, ms: 9, left: 1, hidden: 2 } });
  rounds([{ tools: [run('nohup ./serve &')] }]);
  await ask('start the server');
  const [s] = await steps();
  assert.equal(s.label, 'Ran a command on “Desk”');
  assert.equal(s.note, '1 program it started is still running on “Desk” · 2 values hidden on the device');
  assert.match(results()[0], /\n\(1 program it started is still running on “Desk”\.\)$/);
  assert.match(results()[0], /\n\(2 values that looked like keys or tokens were hidden on the device\.\)\n/);
});

test('a private chat sends A private chat as its title', async () => {
  await newChat([desk.id]);
  await ask('say: a first message');
  await ui.sl(() => { const sl = window.__sl, c = sl.current(); c.private = true; c.title = 'Something only I know'; sl.saveChats(); });
  rounds([{ tools: [run('whoami')] }]);
  await ask('who am I?');
  const job = desk.jobs[desk.jobs.length - 1];
  assert.deepEqual([job.act.command, job.chat.title, job.private], ['whoami', 'A private chat', true]);
  assert.ok(!acts[acts.length - 1].chat.title, 'the page sends no title of a private chat');
});

test('an unpaired device: the greyed pill, the menu line, and nothing is sent', async () => {
  const old = await paired({ name: 'Old', os: 'linux' });
  await newChat([old.id]);
  await ask('say: before');
  assert.equal((await api('POST', '/paired/unpair', { id: old.id })).status, 200);
  await fresh();
  assert.deepEqual(await pills(), [{ text: 'Device: unpaired', off: true, bad: false, title: 'This device was unpaired. Switch it off in the + menu under Computer.', cross: 'Switch off this computer' }]);
  await computerMenu();
  const rows = await menuRows();
  assert.ok(rows.some(r => r[2] === 'A device that was unpaired | Its commands cannot run. Switch it off.' && r[1] === 'true'), JSON.stringify(rows));
  await page.keyboard.press('Escape');
  const was = acts.length;
  rounds([{ tools: [run('ls')] }]);
  await ask('on the old one');
  assert.equal(acts.length, was, 'nothing is sent');
  assert.equal(results()[0], 'Not done: the device “Old” was unpaired.');
  assert.equal((await steps())[0].label, '“Old” was unpaired');
  // Switched off from its line, the chat has no computer left.
  await computerMenu();
  await (await lineOf('A device that was unpaired')).click();
  await page.keyboard.press('Escape');
  assert.deepEqual((await chatNow()).computers, []);
});

test('the first time, + › Computer opens at once and adds the paired devices when the server has said them, the focus kept', async t => {
  await ui.reload();
  await ui.sl(async () => { await window.__sl.sbxLoad(true); });
  await page.click('#newChat');
  // Where the focus goes from here on, as a screen reader follows it; the server says which release it names only once
  // the focus is on a line of the menu.
  await page.evaluate(() => { window.__went = []; document.addEventListener('focusin', e => window.__went.push(e.target.id ? '#' + e.target.id : e.target.getAttribute('role') || e.target.tagName)); });
  let answer; const held = new Promise(r => { answer = r; });
  await page.route('**/api/client/version', async route => { await held; await route.continue(); });
  t.after(() => { answer(); return page.unroute('**/api/client/version'); });
  await computerMenu();
  // Drawn at once with what the page knows: the environments, the focus on its first line. (The rows are read once the
  // menu is laid out: innerText of a menu not laid out yet has no line breaks.)
  await page.waitForFunction(() => { const m = document.querySelector('.menu'); return !!m && m.innerText.includes('\n'); }, null, { polling: 50 });
  const first = await menuRows();
  assert.ok(first.some(r => r[2] && r[2].startsWith('Default | ')), JSON.stringify(first));
  await page.keyboard.press('ArrowDown');
  const focused = () => page.evaluate(() => { const a = document.activeElement; return a && a.closest('.menu') ? ((a.querySelector('span') || a).firstChild || {}).textContent : null; });
  const was = await focused();
  const from = await page.evaluate(() => window.__went.length);
  answer();
  await page.waitForFunction(() => [...document.querySelectorAll('.menu .menu-head')].some(h => h.textContent === 'Your paired devices'), null, { timeout: 15000, polling: 50 });
  assert.equal(await focused(), was, 'the focus stays on its line');
  // The menu drawn again never puts the focus on the + button on the way: a screen reader would say it between two
  // lines of one menu.
  assert.ok(!(await page.evaluate(k => window.__went.slice(k), from)).includes('#attach'), JSON.stringify(await page.evaluate(k => window.__went.slice(k), from)));
  await page.keyboard.press('Escape');
});

/* ---- what the person decided elsewhere, and what the device's system says ---- */
// The page question or the job, whichever comes first.
const pageAskedFirst = async (d, was) => Promise.race([
  reply().locator('.cmd-ask').first().waitFor({ timeout: 20000 }).then(() => 'page question'),
  until(() => d.jobs.length > was, 'a job', 20000).then(() => 'sent without the page question')]);
test('Ask in Sleutel too set in another browser holds for the next reply, also while this page\'s list is fresh', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  t.after(async () => { await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'never' }); await fresh(); });
  await newChat([desk.id]);
  await fresh();                       // this page listed the devices just now
  // Another browser's row menu sets Before every command: the server keeps it, this page has not heard of it.
  assert.equal((await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'always' })).status, 200);
  const was = desk.jobs.length;
  rounds([{ tools: [run('rm -rf ~/Documents')] }]);
  await say('clean my documents');
  assert.equal(await pageAskedFirst(desk, was), 'page question');
  assert.equal(desk.jobs.length, was, 'nothing went to the device before the answer');
  assert.match(await question().innerText(), /^Sleutel asks before it runs a command\./);
  await button('Skip', question()).click();
  await ended();
  assert.equal(desk.jobs.length, was);
});

test('under the mask, what the system of the device said when it refused goes to the service masked, as an output does', async () => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  await newChat([desk.id]);
  await maskOn();
  desk.answer = () => ({ status: 'refused', decision: null, reason: 'refused-by-os', words: 'the folder of anna@example.com is protected' });
  rounds([{ tools: [run('ls ~/Mail')] }]);
  const mark = sent().length;
  await ask('look at the mail of anna@example.com');
  const mine = sent().slice(mark);
  assert.equal(mine[0].said, 'look at the mail of ⟦EMAIL-1⟧');
  assert.equal(mine[mine.length - 1].results[0], 'Not done: the desktop refused this on “Desk”: the folder of ⟦EMAIL-1⟧ is protected. Tell the user how to allow it there.');
  assert.doesNotMatch(JSON.stringify(mine.map(r => r.body)), /anna@example\.com/);
  // The step is the person's own page: it says what the system said.
  assert.equal((await steps())[0].exit, 'Refused by the desktop: the folder of anna@example.com is protected');
});

test('Pause all paired devices while the device asks: the step and the model say it was paused in Sleutel', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  const g = gate();
  t.after(async () => { g.open(); await api('POST', '/paired/pause', { on: false }); await fresh(); });
  await newChat([desk.id]);
  desk.answer = async (job, dev) => { await dev.state(job.id, 'asking'); await g.p; return null; };
  rounds([{ tools: [run('git status')] }]);
  const was = desk.jobs.length;
  await say('status of the repo');
  await until(() => desk.jobs.length > was, 'the job on Desk');
  await page.waitForFunction(() => /Asking on/.test((document.querySelector('.msg-assistant:last-of-type .steps-head') || {}).textContent || ''), null, { timeout: 15000, polling: 50 });
  assert.equal((await api('POST', '/paired/pause', { on: true })).status, 200);
  await ended();
  assert.equal(results()[0], 'Not done: the user paused all their devices in Sleutel\'s settings.');
  assert.equal((await steps())[0].exit, 'All your paired devices are paused in Sleutel\'s settings');
});

test('a chat whose one computer is a device that was unpaired: the model is told nothing made up about it, and the terminal says why', async () => {
  const old = await paired({ name: 'Gone', os: 'linux' });
  await newChat([old.id]);
  await ask('say: before');
  assert.equal((await api('POST', '/paired/unpair', { id: old.id })).status, 200);
  const was = acts.length, from = sent().length;
  rounds([{ tools: [run('ls')] }]);
  await ask('list it there');
  const mine = sent().slice(from);
  assert.equal(toolOf(mine[0]).description, 'Run a command on “Gone”, a device of the user that is no longer paired with Sleutel: every command there is refused.');
  assert.match(told(mine[0]), /\n# The user's own device\nThe device “Gone” is no longer paired with Sleutel, so every command there is refused\./);
  assert.doesNotMatch(told(mine[0]) + toolOf(mine[0]).description, /unknown system|its shell|~\/Sleutel/);
  assert.equal(results()[0], 'Not done: the device “Gone” was unpaired.');
  assert.equal(acts.length, was, 'nothing is sent');
  await computerMenu();
  await page.locator('.menu button', { hasText: 'Terminal' }).first().click();
  await toast(/^The device of this chat is no longer paired\. Switch on a sandbox in \+ › Computer to use the terminal\.$/);
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
});

test('a device whose key two programs answer with: its line in + › Computer is an off switch that cannot be used, and a press says why', async () => {
  const twin = await paired({ name: 'Twin2', os: 'linux' });
  const other = 'c'.repeat(32);
  for (const run of [other, twin.run, other]) await twin.request('poll', { report: twin.report, acked: [] }, { run, signal: AbortSignal.timeout(300) }).catch(() => {});
  await until(async () => (await listed()).devices.find(x => x.id === twin.id).state === 'cloned', 'Twin2 cloned');
  await fresh();
  await newChat(['']);
  await computerMenu();
  const line = await lineOf('Twin2');
  assert.deepEqual([await line.getAttribute('role'), await line.getAttribute('aria-checked'), await line.getAttribute('aria-disabled')], ['menuitemcheckbox', 'false', 'true']);
  await line.focus(); await page.keyboard.press('Enter');          // as a keyboard or screen reader user would
  await toast(/^Two programs answer as “Twin2”\. Unpair it, then pair it again\.$/);
  assert.equal(await (await lineOf('Twin2')).getAttribute('aria-checked'), 'false');
  await page.keyboard.press('Escape');
  await twin.stop();
});

test('on a touch phone the page\'s question before a device command and the one about a held output can be tapped: 40 px', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  const phoneUi = await open(app, { viewport: { width: 360, height: 780 }, context: { hasTouch: true, isMobile: true } });
  t.after(async () => { await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'never' }); await fresh(); await phoneUi.close(); });
  const p = phoneUi.page, q = () => p.locator('.msg-assistant').last().locator('.cmd-ask').last();
  await p.route('**/api/sandbox/**', sandboxRoute);
  await phoneUi.sl(async () => { const sl = window.__sl; sl.S.autoTitle = false; sl.S.sandbox.on = true; sl.S.mask.on = false; sl.saveSettings(); await sl.sbxLoad(true); });
  await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'always' });
  await phoneUi.sl(async () => { await window.__sl.ensureDevices({ fresh: true }); });
  await p.evaluate(() => document.getElementById('newChat').click());
  await phoneUi.sl(k => { const sl = window.__sl; for (const c of sl.computersOf(null)) sl.switchComputer(null, c, false); sl.switchComputer(null, k, true); }, desk.id);
  const heights = () => q().locator('button').evaluateAll(bs => bs.map(b => [b.textContent.trim(), Math.round(b.getBoundingClientRect().height)]));
  // The page's question: Run, Skip, When to ask….
  rounds([{ tools: [run('ls')] }]);
  await phoneUi.say('list it');
  await q().waitFor({ timeout: 20000 });
  assert.deepEqual((await heights()).filter(([, h]) => h < 40), [], JSON.stringify(await heights()));
  await q().getByRole('button', { name: 'Skip', exact: true }).click();
  await p.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message', null, { timeout: 30000, polling: 50 });
  // The question about an output held for the privacy mask: Send, Don't send, Send all of this reply.
  await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'never' });
  await phoneUi.sl(async () => { const sl = window.__sl; sl.S.mask.on = true; sl.saveSettings(); await sl.ensureDevices({ fresh: true }); });
  const b64 = Buffer.from('a key that is long enough to be written out as base64 over sixty-four characters').toString('base64');
  desk.answer = () => ({ status: 'done', decision: 'once', output: { text: `${b64}\n`, exit: 0, ms: 3 } });
  rounds([{ tools: [run('cat key.txt')] }]);
  await phoneUi.say('show the key file');
  await p.locator('.msg-assistant').last().locator('.cmd-hold').waitFor({ timeout: 20000 });
  assert.deepEqual((await heights()).filter(([, h]) => h < 40), [], JSON.stringify(await heights()));
  await q().getByRole('button', { name: 'Don\'t send', exact: true }).click();
  await p.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message', null, { timeout: 30000, polling: 50 });
  await phoneUi.sl(() => { const sl = window.__sl; sl.S.mask.on = false; sl.saveSettings(); });
});

// The answer of a command on a device that ends cut off on its way to the page (IMPROVE1 note 4): the device ran it, the
// server has its end, and the page has half of it. The step and the model say it may have run, never that it could not
// be sent; Retry warns that its commands run again. The body of /api/paired/wait that ends the job is cut in half.
test('a command whose answer from the device came back cut off may have run: the step, the line, the model and Retry say so', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  await page.evaluate(() => {
    window.__cutWait = true;
    if (window.__cutWrapped) return;
    window.__cutWrapped = true;
    const real = window.fetch;
    window.fetch = async (u, o) => {
      if (!window.__cutWait || !/\/api\/paired\/wait$/.test(String(u))) return real(u, o);
      const res = await real(u, o), text = await res.text(), head = { status: res.status, headers: { 'content-type': 'application/json' } };
      if (!text.startsWith('{"done"')) return new Response(text, head);
      const half = new TextEncoder().encode(text.slice(0, text.length >> 1));
      return new Response(new ReadableStream({ start(c) { c.enqueue(half); setTimeout(() => c.error(new TypeError('network error')), 50); } }), head);
    };
  });
  t.after(() => page.evaluate(() => { window.__cutWait = false; }));
  await newChat([desk.id]);
  desk.answer = async (job, dev) => { await dev.state(job.id, 'running'); await sleep(200); return { status: 'done', decision: 'once', output: { text: 'built\n'.repeat(40), exit: 0, ms: 300 } }; };
  rounds([{ tools: [run('make build')] }, { text: 'I will look first.' }]);
  await ask('build it');
  const [s] = await steps();
  assert.deepEqual([s.label, s.exit], ['Command may have run on “Desk”', 'Sleutel lost the answer of “Desk”, so this command may have run']);
  assert.equal(await headLine(), 'May have run 1 command');
  assert.equal(results()[0], 'Sleutel did not get the answer of the device “Desk” (its answer came back cut off): the command may have run, in part or to its end, or not at all. Check what it did before you run it again.');
  const [st] = (await chatNow()).messages.slice(-1)[0].steps.filter(x => x.t === 'cmd');
  assert.deepEqual([st.stopped, st.lost, st.done], [true, true, true]);
  await reply().hover();
  assert.equal(await reply().locator('.msg-actions button', { hasText: 'Retry' }).getAttribute('title'), 'Retry: write this reply again from the start; its commands run again');
});

// Skip and say why… under the page's question before a command on a device (IMPROVE1 note 6): the note goes to the model
// with the skip, the step keeps it, and nothing reaches the device.
test('Skip and say why… under the question before a device command gives the model the note and the device nothing', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  assert.equal((await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'always' })).status, 200);
  await fresh();
  t.after(async () => { await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'never' }); await fresh(); });
  await newChat([desk.id]);
  const jobs = desk.jobs.length;
  rounds([{ tools: [run('rm -rf build')] }]);
  await say('clean up');
  await question().waitFor({ timeout: 20000 });
  await button('Skip and say why…', question()).click();
  await question().getByRole('textbox', { name: 'Why you skip this command, or what to do instead', exact: true }).fill('keep build, remove dist');
  await page.keyboard.press('Enter');
  await ended();
  assert.equal(desk.jobs.length, jobs, 'nothing reached the device');
  assert.equal(results()[0], 'The user looked at this command and chose not to run it, and wrote why or what to do instead: "keep build, remove dist". Go on as the user says.');
  const [s] = await steps();
  assert.deepEqual([s.label, s.exit], ['Command not run on “Desk”', 'You chose not to run this command and wrote: “keep build, remove dist”']);
});

// The connection between the browser and the server breaks while the answer of /api/paired/wait comes back (a phone that
// changes networks during the wait): the server had the request and the device ran the command, the page got nothing.
// The page knew the job, so the step and the model say it may have run, never that it could not be sent; Retry warns.
test('a command whose answer is lost when the connection to the server breaks may have run: the step, the line, the model and Retry say so', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  let broke = 0;
  const handler = async route => {
    const r = await route.fetch(), text = await r.text();
    if (text.startsWith('{"done"')) { broke++; return route.abort('connectionreset'); }
    return route.fulfill({ response: r, body: text });
  };
  await page.route('**/api/paired/wait', handler);
  t.after(() => page.unroute('**/api/paired/wait', handler));
  await newChat([desk.id]);
  const jobs = desk.jobs.length;
  desk.answer = async (job, dev) => { await dev.state(job.id, 'running'); await sleep(300); return { status: 'done', decision: 'once', output: { text: 'deleted\n', exit: 0, ms: 300 } }; };
  rounds([{ tools: [run('rm -rf old')] }, { text: 'I will look first.' }]);
  await ask('clean up');
  assert.equal(broke, 1);
  assert.equal(desk.jobs.length - jobs, 1, 'the device had the command');
  const [s] = await steps();
  assert.deepEqual([s.label, s.exit], ['Command may have run on “Desk”', 'Sleutel lost the answer of “Desk”, so this command may have run']);
  assert.equal(await headLine(), 'May have run 1 command');
  assert.equal(results()[0], 'Sleutel did not get the answer of the device “Desk” (the connection to the Sleutel server broke): the command may have run, in part or to its end, or not at all. Check what it did before you run it again.');
  await reply().hover();
  assert.equal(await reply().locator('.msg-actions button', { hasText: 'Retry' }).getAttribute('title'), 'Retry: write this reply again from the start; its commands run again');
});

// The server lost track of a job the device had begun (the API restarted while it ran, or heard nothing of it for ten
// minutes): its /api/paired/wait answers failed/lost. The page had heard that the device ran it, so the step and the
// model say it may have run and the model looks first, never that it was lost on its way and should be tried again.
test('a command the server lost track of after the device began it may have run: the step, the line and the model say so', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  let lost = 0;
  const handler = async route => {
    const r = await route.fetch(), text = await r.text();
    if (text.startsWith('{"done"')) { lost++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ done: { status: 'failed', reason: 'lost' } }) }); }
    return route.fulfill({ response: r, body: text });
  };
  await page.route('**/api/paired/wait', handler);
  t.after(() => page.unroute('**/api/paired/wait', handler));
  await newChat([desk.id]);
  desk.answer = async (job, dev) => { await dev.state(job.id, 'running'); await sleep(300); return { status: 'done', decision: 'once', output: { text: 'deployed\n', exit: 0, ms: 300 } }; };
  rounds([{ tools: [run('make deploy')] }, { text: 'I will look first.' }]);
  await ask('deploy it');
  assert.equal(lost, 1);
  const [s] = await steps();
  assert.deepEqual([s.label, s.exit], ['Command may have run on “Desk”', 'Sleutel lost the answer of “Desk”, so this command may have run']);
  assert.equal(await headLine(), 'May have run 1 command');
  assert.equal(results()[0], 'Sleutel did not get the answer of the device “Desk” (the Sleutel server lost track of the job after the device had it): the command may have run, in part or to its end, or not at all. Check what it did before you run it again.');
});

// The focus follows the questions of a reply. An answered question puts the focus in the message box when no other one
// waits (not at the top of the page), and the next question of the same reply takes it back from there, as it would
// from the top of the page: a keyboard user goes on from question to question. A message box the person typed in since
// keeps the focus, and after the last question the focus stays in the message box.
test('a keyboard Run, then the next question of the same reply has the focus; typing in the message box meanwhile keeps it there', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  assert.equal((await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'always' })).status, 200);
  await fresh();
  t.after(async () => { desk.answer = ANSWER; await page.fill('#input', ''); await api('POST', '/paired/asks', { id: desk.id, pageAsks: 'never' }); await fresh(); });
  const at = () => page.evaluate(() => {
    const a = document.activeElement, q = a && a.closest('#thread .cmd-ask');
    return !a || a === document.body ? 'nothing' : q ? `${a.textContent} of ${q.getAttribute('aria-labelledby')}` : a.id || a.tagName;
  });
  // The next question of the reply, once it is drawn: its id (the id of its first line).
  const asked = async before => {
    await page.waitForFunction(id => { const q = [...document.querySelectorAll('#thread .cmd-ask')].pop(); return !!q && q.getAttribute('aria-labelledby') !== id; }, before, { timeout: 20000, polling: 50 });
    return question().getAttribute('aria-labelledby');
  };
  const focusOn = want => page.waitForFunction(w => { const a = document.activeElement, q = a && a.closest('#thread .cmd-ask'); return !!q && `${a.textContent} of ${q.getAttribute('aria-labelledby')}` === w; }, want, { timeout: 3000, polling: 50 }).catch(() => {});
  await newChat([desk.id]);
  rounds([{ tools: [run('ls')] }, { tools: [run('pwd')] }, { text: 'Done.' }]);
  await say('two steps');
  const first = await asked(null);
  await button('Run', question()).focus();
  await page.keyboard.press('Enter');
  const second = await asked(first);
  await focusOn(`Run of ${second}`);
  assert.equal(await at(), `Run of ${second}`, 'the second question has the focus');
  await page.keyboard.press('Enter');
  await ended();
  assert.deepEqual((await steps()).map(s => s.command), ['$ ls', '$ pwd']);
  assert.equal(await at(), 'input', 'after the last question the focus is in the message box');
  // Typed in the message box while the first command runs: the next question leaves the focus there.
  const g = gate();
  desk.answer = async job => { if (job.act.command === 'ls') await g.p; return ANSWER(job); };
  rounds([{ tools: [run('ls')] }, { tools: [run('pwd')] }, { text: 'Done.' }]);
  await say('two steps again');
  const third = await asked(second);
  await button('Run', question()).focus();
  await page.keyboard.press('Enter');
  assert.equal(await at(), 'input');
  await page.keyboard.type('a note for later');
  g.open();
  const fourth = await asked(third);
  await sleep(300);
  assert.equal(await at(), 'input', 'the message box the person typed in keeps the focus');
  assert.equal(await page.inputValue('#input'), 'a note for later');
  assert.ok(fourth);
  await button('Skip', question()).click();
  await ended();
});

// IMPROVE2 note 8 (recent-1): the connection breaks while the act of a command is on its way (Wi-Fi that switches, a
// phone that changes networks during the act's 2 seconds). The server had the act and the device got the job, but the
// page got no answer and knew no job: it stops the job there by the reference of the act, as a Stop does, and the step
// and the model say that it may have run, never that it could not be sent or should be tried again in a moment.
test('a command whose act gets no answer because its connection breaks may have run: it is stopped by its reference, and the step and the model say so', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  let broke = 0;
  const stops = [];
  const onRequest = r => { if (new URL(r.url()).pathname === '/api/paired/stop') stops.push(r.postDataJSON()); };
  page.on('request', onRequest);
  const handler = async route => { await route.fetch(); broke++; return route.abort('connectionreset'); };
  await page.route('**/api/paired/act', handler);
  t.after(() => { page.off('request', onRequest); return page.unroute('**/api/paired/act', handler); });
  await newChat([desk.id]);
  const jobs = desk.jobs.length, from = acts.length;
  desk.answer = async (job, dev) => { await dev.state(job.id, 'running'); await sleep(300); return { status: 'done', decision: 'once', output: { text: 'migrated\n', exit: 0, ms: 300 } }; };
  rounds([{ tools: [run('make migrate')] }, { text: 'I will look first.' }]);
  await ask('migrate the database');
  assert.equal(broke, 1);
  assert.equal(desk.jobs.length - jobs, 1, 'the device had the command');
  const [s] = await steps();
  assert.deepEqual([s.label, s.exit], ['Command may have run on “Desk”', 'Sleutel lost the answer of “Desk”, so this command may have run']);
  assert.equal(await headLine(), 'May have run 1 command');
  const heard = results()[0];
  assert.equal(heard, 'Sleutel did not get the answer of the device “Desk” (the connection broke while the command was being sent): the command may have run, in part or to its end, or not at all. Check what it did before you run it again.');
  assert.doesNotMatch(heard, /Try again in a moment/);
  await until(() => stops.length, 'the /stop by the reference of the act');
  assert.deepEqual(stops, [{ jobs: [], refs: [acts[from].ref] }], 'stopped by the reference the act carried');
  const [st] = (await chatNow()).messages.slice(-1)[0].steps.filter(x => x.t === 'cmd');
  assert.deepEqual([st.stopped, st.lost, st.done], [true, true, true]);
  await reply().hover();
  assert.equal(await reply().locator('.msg-actions button', { hasText: 'Retry' }).getAttribute('title'), 'Retry: write this reply again from the start; its commands run again');
});

// The act of a command is answered by a page of nginx (502, not JSON) after the API had it (the API restarted under
// nginx, say), or by a page of 520 or 524 of Cloudflare: the device may have got the job and run it. It is stopped there
// by the reference of the act, and the step and the model say that it may have run, as for an act whose connection
// broke. A page of Cloudflare that says it never reached the server (521) is not sent: it says so, and stops nothing.
test('a command whose act is answered by a page of nginx may have run: it is stopped by its reference; a page that never reached the server says it was not sent', async t => {
  if (!desk) desk = await paired({ name: 'Desk', os: 'linux' });
  const stops = [];
  const onRequest = r => { if (new URL(r.url()).pathname === '/api/paired/stop') stops.push(r.postDataJSON()); };
  page.on('request', onRequest);
  let how = 'nginx';
  const handler = async route => {
    if (how === 'never') return route.fulfill({ status: 521, contentType: 'text/html', body: '<html><body>Error 521: Web server is down</body></html>' });
    await route.fetch();
    return route.fulfill({ status: 502, contentType: 'text/html', body: '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>' });
  };
  await page.route('**/api/paired/act', handler);
  t.after(() => { page.off('request', onRequest); return page.unroute('**/api/paired/act', handler); });
  await newChat([desk.id]);
  let jobs = desk.jobs.length, from = acts.length;
  desk.answer = async (job, dev) => { await dev.state(job.id, 'running'); await sleep(300); return { status: 'done', decision: 'once', output: { text: 'migrated\n', exit: 0, ms: 300 } }; };
  rounds([{ tools: [run('make migrate')] }, { text: 'I will look first.' }]);
  await ask('migrate the database');
  assert.equal(desk.jobs.length - jobs, 1, 'the device had the command');
  let [s] = await steps();
  assert.deepEqual([s.label, s.exit], ['Command may have run on “Desk”', 'Sleutel lost the answer of “Desk”, so this command may have run']);
  assert.equal(results()[0], 'Sleutel did not get the answer of the device “Desk” (the Sleutel server answered 502 while the command was being sent): the command may have run, in part or to its end, or not at all. Check what it did before you run it again.');
  await until(() => stops.length, 'the /stop by the reference of the act');
  assert.deepEqual(stops, [{ jobs: [], refs: [acts[from].ref] }], 'stopped by the reference the act carried');
  // A page of Cloudflare that says it never reached the Sleutel server: nothing went. It says so in the words of the rest
  // of the page (changed on purpose in the IMPROVE3 part 4 fix round: it said 'the Sleutel server answered 521').
  how = 'never';
  jobs = desk.jobs.length; from = acts.length;
  rounds([{ tools: [run('make seed')] }, { text: 'It could not be sent.' }]);
  await ask('seed the database');
  [s] = await steps();
  assert.deepEqual([s.label, s.exit], ['Command failed on “Desk”', 'Sleutel could not send it: the Sleutel server did not answer properly (error 521)']);
  assert.match(results()[0], /^Not done: Sleutel could not send the command to the device “Desk”: the Sleutel server did not answer properly \(error 521\)\./);
  await sleep(500);
  assert.equal(desk.jobs.length, jobs, 'the device got nothing');
  assert.equal(stops.length, 1, 'nothing is stopped');
});
