'use strict';
// Several computers in one chat: the computers switched on for the next message are offered to the model together,
// one run_command tool names them, and the commands of one round run on them at the same time. With one computer the
// request, the texts and the steps stay what they were.
// These tests need a sandbox runner:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:8788 SLEUTEL_RUNNER_TOKEN=... node --test test/ui/computers.test.js
// Until the Computer menu has its switches, the computers of a chat are switched on through window.__sl.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done } = require('./lib');

const skip = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
// What the page told the model with one computer before a chat could have several (test/unit/sandbox-hint.test.js).
const fixture = name => fs.readFileSync(path.join(__dirname, '..', 'unit', 'fixtures', `sandbox-hint-${name}.txt`), 'utf8');
let app, ui, page, script = null;
const calls = [];      // what the page asked of the sandbox on the server: { what: 'run', body }

before(async () => {
  if (skip) return;
  app = await stack(); ui = await open(app, { context: { locale: 'en-US' } }); page = ui.page;
  page.on('request', r => { const m = /\/api\/sandbox\/(\w+)/.exec(r.url()); if (m) calls.push({ what: m[1], body: r.postDataJSON() }); });
  app.model.script(req => req.stream && script ? script(req) : null);
  await ui.sl(async () => { const sl = window.__sl; sl.S.autoTitle = false; sl.S.sandbox.on = true; sl.seedEnvs(); sl.saveSettings(); sl.renderModes(); await sl.sbxLoad(true); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// A test that failed halfway must not take the rest with it: stop a reply that still runs, close what is open.
beforeEach(async () => {
  script = null;
  if (page) await page.evaluate(() => { const send = document.getElementById('send'); if (send.getAttribute('aria-label') === 'Stop reply') send.click(); });
});

const sent = () => app.model.requests.filter(r => r.stream);       // the requests for a reply, oldest first
// What a request tells the model about its sandbox, wherever the format keeps the instructions.
const told = r => {
  const b = r.body, s = b.system || b.instructions || (b.messages && b.messages[0].role === 'system' ? b.messages[0].content : '');
  const t = Array.isArray(s) ? s.map(x => x.text || '').join('\n') : String(s), i = t.indexOf('# Your sandbox computer');
  return i < 0 ? '' : t.slice(i);
};
// Waits until the reply has ended, however it ended; gives its text.
const ended = async (ms = 120000) => {
  await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot, #thread .waiting'), null, { timeout: ms, polling: 50 });
  return ui.last();
};
const say = async text => { const n = await page.locator('.msg-assistant').count(); await ui.say(text); await page.waitForFunction(k => document.querySelectorAll('.msg-assistant').length > k, n, { polling: 50 }); };
const ask = async (text, ms) => { await say(text); return ended(ms); };
const addEnvs = list => ui.sl(l => { const sl = window.__sl; sl.seedEnvs(); for (const e of l) if (!sl.S.sandbox.envs.some(x => x.id === e.id)) sl.S.sandbox.envs.push(e); sl.saveSettings(); }, list);
const forNew = id => ui.sl(v => { const sl = window.__sl; sl.S.sandbox.env = v; sl.saveSettings(); sl.renderModes(); }, id);

test('with one computer the request is what it was', { skip }, async () => {
  await addEnvs(JSON.parse(fixture('envs')));
  for (const [name, id] of [['default', ''], ['quiet', 'equiet'], ['artex', 'artex']]) {
    await forNew(id);
    await page.click('#newChat');
    const from = sent().length;
    await ask(`say: recorded ${name}`);
    const req = sent().slice(from).pop();
    assert.equal(told(req), fixture(name), `what the model is told in ${name}`);
    assert.equal(JSON.stringify(req.body.tools), fixture('tool'), `the tool in ${name}`);
    assert.equal(await ui.sl(() => window.__sl.sandboxHint(window.__sl.current())), fixture(name));
  }
  await forNew('');
});

// The environments of these tests. Quiet room has no network; Front desk and Back office ask before every command.
const QUIET = { id: 'cquiet', name: 'Quiet room', image: 'base', scope: 'chat', storage: 'ram', net: 'none', hosts: [], vars: {}, notes: '', approve: '', setup: '', start: '' };
const FRONT = { ...QUIET, id: 'cfront', name: 'Front desk', approve: 'always' }, BACK = { ...QUIET, id: 'cback', name: 'Back office', approve: 'always' };
const GONE = { ...QUIET, id: 'cgone', name: 'Short-lived room' }, STILL = { ...QUIET, id: 'cstill', name: 'Still room' };
const runs = () => calls.filter(c => c.what === 'run').map(c => c.body);     // the bodies of the commands sent to the server
const results = () => sent().pop().results;                         // what the model got back from the last round of commands
const run = (command, computer) => ({ name: 'run_command', input: { command, timeout_seconds: 60, ...(computer === undefined ? {} : { computer }) } });
const tell = answer => 'answer: ' + JSON.stringify(answer);
// The model answers in rounds: each request of the reply gets the next answer, and after the last one the mock's own
// rule ("Result: …").
const rounds = list => { const left = list.slice(); script = req => req.results.length || left.length === list.length ? left.shift() || null : null; };
const chat = () => ui.sl(() => JSON.parse(JSON.stringify(window.__sl.current())));
const lastReply = async () => { const c = await chat(); return c.messages[c.messages.length - 1]; };
// A new chat with these computers switched on, in this order (the main one last), as the screen of a new chat keeps them.
const fresh = async keys => {
  await page.click('#newChat');
  await ui.sl(list => { const sl = window.__sl; for (const k of sl.computersOf(null)) sl.switchComputer(null, k, false); for (const k of list) sl.switchComputer(null, k, true); }, keys);
};
const switchTo = keys => ui.sl(list => { const sl = window.__sl, c = sl.current(); for (const k of sl.computersOf(c)) sl.switchComputer(c, k, false); for (const k of list) sl.switchComputer(c, k, true); }, keys);
const reply = () => page.locator('.msg-assistant').last();
const steps = () => reply().evaluate(m => [...m.querySelectorAll('.step')].filter(s => s.querySelector('.cmd-in')).map(s => ({
  label: (s.querySelector('.step-row .step-label') || {}).textContent, command: (s.querySelector('.cmd-in') || {}).textContent, exit: (s.querySelector('.cmd-exit') || {}).textContent || '' })));
const questions = () => reply().locator('.cmd-ask');
const button = (name, within = page) => within.getByRole('button', { name, exact: true });
const toolOf = r => (r.body.tools || []).find(t => t.name === 'run_command');
const marked = async id => await page.locator(`#chatList [data-key="chat:${id}"] .chat-wait`).count() > 0;
// Waits until the model has had k requests for replies in all.
const asked = async k => { for (let i = 0; i < 600 && sent().length < k; i++) await new Promise(r => setTimeout(r, 50)); };

test('one message runs on two computers in one round, at the same time', { skip }, async () => {
  await addEnvs([QUIET, FRONT, BACK, GONE, STILL]);
  await fresh(['', 'cquiet']);
  // Making sandboxes is one at a time for the server: both computers are made first.
  await ask(tell({ tools: [run('true', 'Default'), run('true', 'Quiet room')] }));
  const offered = toolOf(sent().pop());
  assert.deepEqual(offered.input_schema.properties.computer.enum, ['Default', 'Quiet room']);
  const time = w => `s=$(date +%s%N); sleep 2; e=$(date +%s%N); echo ${w} $s $e`;
  const from = runs().length;
  await ask(tell({ tools: [run(time('A'), 'Default'), run(time('B'), 'Quiet room')] }));
  const bodies = runs().slice(from);
  assert.equal(bodies.length, 2);
  const a = bodies.find(b => /echo A/.test(b.command)), b = bodies.find(b => /echo B/.test(b.command));
  assert.equal(a.env, undefined, 'the first runs on Default');
  assert.equal(b.env.id, 'cquiet', 'the second on Quiet room');
  const [ra, rb] = results();
  assert.match(ra, /--- stdout ---\nA \d+ \d+\n/, 'the results come in the order of the calls');
  assert.match(rb, /--- stdout ---\nB \d+ \d+\n/);
  const [sa, ea] = /A (\d+) (\d+)/.exec(ra).slice(1).map(BigInt), [sb, eb] = /B (\d+) (\d+)/.exec(rb).slice(1).map(BigInt);
  assert.ok(sb < ea && sa < eb, `the two ran at the same time: A ${sa}-${ea}, B ${sb}-${eb}`);
  const m = await lastReply();
  assert.deepEqual(m.computers, ['', 'cquiet']);
  assert.ok(m.computerOut[''].box && m.computerOut.cquiet.box && m.computerOut[''].box !== m.computerOut.cquiet.box, 'two different sandboxes');
  assert.deepEqual(m.steps.filter(x => x.t === 'cmd').map(x => [x.computer, x.computerName]), [['', 'Default'], ['cquiet', 'Quiet room']]);
});

test('a command without a computer runs on the main one of the offer, even when the default for new chats changes during the reply', { skip }, async () => {
  await forNew('cquiet');
  await page.click('#newChat');
  // The text before the command comes slowly; meanwhile Default becomes the environment for new chats.
  script = req => req.results.length ? null : { slow: true, text: 'one two three four five six seven eight', tools: [run('echo pinned')] };
  const from = runs().length, n = sent().length;
  await say('pin me');
  await asked(n + 1);
  await forNew('');
  await ended();
  const body = runs().slice(from).pop();
  assert.equal(body.env && body.env.id, 'cquiet', 'where the reply was offered, not the new default');
  const c = await chat();
  assert.deepEqual([c.computers, c.envId], [['cquiet'], 'cquiet']);
});

test('a computer that is not offered is refused and nothing runs', { skip }, async () => {
  await fresh(['', 'cquiet']);
  const from = runs().length;
  await ask(tell({ tools: [run('echo nowhere', 'Front desk')] }));
  assert.equal(runs().length, from, 'nothing ran');
  assert.deepEqual(results(), ['The command was not run: there is no computer called “Front desk” for this message. Use one of: “Default”, “Quiet room”.']);
  const [s] = await steps();
  assert.deepEqual([s.label, s.exit], ['Command failed', 'No computer called “Front desk” for this message']);
});

test('with the main computer\'s environment deleted, the others are offered and a command without a computer runs on the last one left', { skip }, async () => {
  await fresh(['', 'cquiet', 'cgone']);
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.envs = sl.S.sandbox.envs.filter(e => e.id !== 'cgone'); sl.saveSettings(); sl.renderModes(); });
  const from = runs().length, n = sent().length;
  await ask(tell({ tools: [run('echo where')] }));
  assert.deepEqual(toolOf(sent()[n]).input_schema.properties.computer.enum, ['Default', 'Quiet room']);
  assert.equal(runs().slice(from).pop().env.id, 'cquiet');
  assert.deepEqual((await lastReply()).computers, ['', 'cquiet']);
});

test('Retry runs on the computers switched on now', { skip }, async () => {
  await fresh(['', 'cquiet']);
  await ask(tell({ tools: [run('echo again')] }));
  assert.equal(runs().pop().env.id, 'cquiet');
  await switchTo(['']);
  const n = sent().length;
  await reply().hover(); await button('Retry', reply()).click();
  await asked(n + 1);
  await ended();
  assert.equal(JSON.stringify(sent()[n].body.tools), fixture('tool'), 'one computer: the tool of before');
  assert.equal(runs().pop().env, undefined, 'on Default');
});

test('Edit and Send uses the computers switched on now', { skip }, async () => {
  await fresh(['']);
  await ask(tell({ tools: [run('echo first')] }));
  assert.equal(runs().pop().env, undefined);
  await switchTo(['', 'cquiet']);
  const q = page.locator('.msg-user').last(), n = sent().length;
  await q.hover(); await q.getByRole('button', { name: 'Edit message' }).click();
  await page.locator('.edit-box textarea').fill(tell({ tools: [run('echo edited', 'Quiet room')] }));
  await button('Send', page.locator('.edit-box')).click();
  await asked(n + 1);
  await ended();
  assert.deepEqual(toolOf(sent()[n]).input_schema.properties.computer.enum, ['Default', 'Quiet room']);
  assert.equal(runs().pop().env.id, 'cquiet');
});

test('two questions can wait at once; Run all on one does not approve the other; the chat stays marked until both are answered', { skip }, async () => {
  await fresh(['cfront', 'cback']);
  rounds([{ tools: [run('echo f1', 'Front desk'), run('echo b1', 'Back office')] }, { tools: [run('echo f2', 'Front desk'), run('echo b2', 'Back office')] }]);
  await say('two at once');
  const id = (await chat()).id;
  await page.waitForFunction(() => [...document.querySelectorAll('.msg-assistant')].pop().querySelectorAll('.cmd-ask').length === 2, null, { timeout: 60000, polling: 50 });
  assert.ok(await marked(id), 'marked while both wait');
  const front = questions().filter({ has: page.locator('.sbx-context', { hasText: 'Front desk' }) });
  const all = button('Run all on “Front desk”', front);
  assert.equal(await all.getAttribute('title'), 'Runs the further commands of this reply on “Front desk” without asking');
  await all.click();
  await page.waitForFunction(() => [...document.querySelectorAll('.msg-assistant')].pop().querySelectorAll('.cmd-ask').length === 1, null, { polling: 50 });
  assert.ok(await marked(id), 'still marked while the other one waits');
  await button('Run', questions()).click();
  // The second round: Front desk runs at once, Back office asks again.
  await page.waitForFunction(() => [...[...document.querySelectorAll('.msg-assistant')].pop().querySelectorAll('.step')].some(s => /\$ echo b2/.test((s.querySelector('.cmd-in') || {}).textContent || '') && s.querySelector('.cmd-ask')), null, { timeout: 60000, polling: 50 });
  assert.equal(await questions().count(), 1, 'only Back office asks in the second round');
  await button('Run', questions()).click();
  await ended();
  assert.equal(await marked(id), false);
  assert.deepEqual(runs().slice(-4).map(r => r.command).sort(), ['echo b1', 'echo b2', 'echo f1', 'echo f2']);
});

test('a command on a computer that reaches more asks first after another computer\'s output, also with approval never; Run ends it for that computer in this reply', { skip }, async () => {
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.approve = 'never'; sl.saveSettings(); });
  await fresh(['cquiet', '']);
  rounds([{ tools: [run('echo private', 'Quiet room')] }, { tools: [run('echo out', 'Default')] }, { tools: [run('echo again', 'Default')] }]);
  await say('read then send');
  await questions().waitFor({ timeout: 60000 });
  assert.equal(await questions().locator('span').first().innerText(), 'Sleutel asks first, because this command runs on “Default” (open internet) after this reply read the output of “Quiet room” (no network), so it could send that output out.');
  assert.equal(await questions().count(), 1);
  const n = runs().length;
  await button('Run', questions()).click();
  await ended();
  assert.deepEqual(runs().slice(n).map(r => r.command), ['echo out', 'echo again'], 'the third round did not ask again');
  assert.deepEqual((await steps()).map(s => s.label), ['Ran a command on “Quiet room”', 'Ran a command on “Default”', 'Ran a command on “Default”']);
});

test('two calls in one round on two computers do not ask for reach, as neither saw the other\'s output', { skip }, async () => {
  await fresh(['cquiet', '']);
  const n = runs().length;
  await ask(tell({ tools: [run('echo here', 'Quiet room'), run('echo there', 'Default')] }));
  assert.deepEqual(runs().slice(n).map(r => r.command).sort(), ['echo here', 'echo there']);
  assert.deepEqual((await steps()).map(s => s.label), ['Ran a command on “Quiet room”', 'Ran a command on “Default”']);
});

test('Stop ends the commands on both computers and each step says so', { skip }, async () => {
  await fresh(['', 'cquiet']);
  const from = runs().length;
  await say(tell({ tools: [run('sleep 30', 'Default'), run('sleep 30', 'Quiet room')] }));
  for (let i = 0; i < 600 && runs().slice(from).filter(r => r.command === 'sleep 30').length < 2; i++) await new Promise(r => setTimeout(r, 50));
  await page.waitForFunction(() => { const l = [...[...document.querySelectorAll('.msg-assistant')].pop().querySelectorAll('.step .step-label')].map(x => x.textContent);
    return l.includes('Running a command on “Default”') && l.includes('Running a command on “Quiet room”'); }, null, { timeout: 60000, polling: 50 });
  await page.click('#send');
  await ended();
  const labels = (await steps()).map(s => s.label);
  assert.equal(labels.length, 2);
  assert.match(labels[0], /^Command (stopped|not run) on “Default”$/);
  assert.match(labels[1], /^Command (stopped|not run) on “Quiet room”$/);
  let busy = true;
  for (let i = 0; i < 50 && busy; i++) { busy = await ui.sl(async () => ((await window.__sl.sbxLoad(true)).sandboxes || []).some(b => b.busy)); if (busy) await new Promise(r => setTimeout(r, 100)); }
  assert.equal(busy, false, 'no sandbox still runs a command after 5 s');
});

test('attachments reach each computer once', { skip }, async () => {
  // Two computers without network, so that the second round does not ask before it reads (that question has a test above).
  await fresh(['cstill', 'cquiet']);
  await page.setInputFiles('#file', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('a note for both\n') }]);
  await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 1);
  const from = runs().length;
  const both = { tools: [run('cat /workspace/data/notes.txt', 'Still room'), run('cat /workspace/data/notes.txt', 'Quiet room')] };
  rounds([both, both]);
  await ask('read the note twice');
  const bodies = runs().slice(from), on = id => bodies.filter(b => (b.env ? b.env.id : '') === id);
  for (const id of ['cstill', 'cquiet']) assert.deepEqual(on(id).map(b => b.files.map(f => f.name)), [['notes.txt'], []], `the file went once to ${id}`);
  assert.ok(results().every(r => r.includes('a note for both')));
});

test('under the mask the names of the computers go out masked and the named computer is found', { skip }, async () => {
  await addEnvs([{ ...QUIET, id: 'clab', name: 'Ondrel lab', notes: 'Ondrel keeps the data here.' }]);
  await ui.sl(() => { const sl = window.__sl; sl.S.mask.on = true; sl.S.mask.words = ['Ondrel']; sl.saveSettings(); sl.renderModes(); });
  try {
    await fresh(['', 'clab']);
    const from = runs().length;
    // The model names the computer as it was offered: by the masked name of the enum.
    script = req => {
      if (req.results.length) return null;
      const t = (req.body.tools || []).find(x => x.name === 'run_command'), names = t ? t.input_schema.properties.computer.enum : [];
      return { tools: [run('echo found', names.find(x => x !== 'Default'))] };
    };
    const n = sent().length;
    await ask('which lab');
    const req = sent()[n], tool = toolOf(req);
    const names = tool.input_schema.properties.computer.enum;
    assert.equal(names[0], 'Default');
    assert.match(names[1], /^⟦[A-Z]+-\d+⟧ lab$/);
    assert.doesNotMatch(JSON.stringify(req.body.system) + JSON.stringify(tool), /Ondrel/);
    assert.ok(told(req).includes(`\n## Computer “${names[1]}”\n`), 'the text names it as the tool does');
    assert.equal(runs().slice(from).pop().env.id, 'clab');
    assert.deepEqual((await steps()).map(s => s.label), ['Ran a command on “Ondrel lab”']);
  } finally { await ui.sl(() => { const sl = window.__sl; sl.S.mask.on = false; sl.S.mask.words = []; sl.saveSettings(); sl.renderModes(); }); }
});

test('an answer with a box but no file list leaves sandboxBox and sandboxFiles as they were', { skip }, async () => {
  await fresh(['', 'cquiet']);
  // The answers for Quiet room come without their file list, as one that ended before the command ran can.
  await page.route('**/api/sandbox/run', async route => {
    const res = await route.fetch(), j = await res.json();
    if (route.request().postDataJSON().env) delete j.files;
    await route.fulfill({ response: res, json: j });
  });
  try {
    rounds([{ tools: [run('echo kept > /workspace/out/kept.txt', 'Default')] }, { tools: [run('echo other > /workspace/out/other.txt', 'Quiet room')] }]);
    await ask('files from both');
    const m = await lastReply();
    assert.ok(m.computerOut[''].box && m.computerOut.cquiet.box && m.computerOut[''].box !== m.computerOut.cquiet.box);
    assert.equal(m.sandboxBox, m.computerOut[''].box, 'the box of the list, not of the last answer');
    assert.deepEqual(m.sandboxFiles.map(f => f.path), ['kept.txt']);
    assert.deepEqual(m.computerOut.cquiet.files, []);
  } finally { await page.unroute('**/api/sandbox/run'); }
});

test('the page logged no errors', { skip }, () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
