'use strict';
// The screen of a paired device in a chat: the model looks at it and uses its mouse and keyboard (web/app/paired/,
// sandbox/tool.js, chat/formats, ui/steps.js; design device-control 1.7, 2.3, 4.3-4.6, 5.3, build step P5). The device is
// a pretend Sleutel client (test/helpers/fake-device.js) that speaks the client protocol to this file's API and answers
// screenshot and batch jobs as clients/protocol/vectors/batch.json says, with real pictures: it runs nothing. The model
// is the mock (test/mock/server.js), which knows Claude's computer toolset (toolset_name) and refuses it, or the clearing
// of old results, when a test asks. The sandbox next to a device is played by page.route, so no runner is used:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/paired-screen.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { stack, open, done, sleep, aheadClock } = require('./lib');
const { fakeDevice, png, noisyPng, jpeg } = require('../helpers/fake-device');

const STATUS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'unit', 'fixtures', 'sandbox-hint-status.txt'), 'utf8'));
let app, ui, page, clock, dir, script = null;
// What the local model of the privacy mask answers when a test says so (its request asks for the personal names).
let maskAnswer = null;
const systemOf = b => typeof b.system === 'string' ? b.system : Array.isArray(b.system) ? b.system.map(x => x.text || '').join('\n') : ((b.messages || []).find(m => m.role === 'system') || {}).content || '';
const forMask = b => !!b && /^List the personal names/.test(systemOf(b));
const devices = [];
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-paired-screen-'));
  clock = aheadClock(dir);
  app = await stack({ clientVersion: '0.4.0', clock });
  ui = await open(app); page = ui.page;
  await page.route('**/api/sandbox/**', route => {
    const what = new URL(route.request().url()).pathname.split('/').pop();
    if (what === 'status') return route.fulfill({ json: STATUS });
    if (what === 'run') return route.fulfill({ json: { stdout: 'from the sandbox\n', stderr: '', exit: 0, ms: 5, gen: 'g1', up: 'u1', files: [] } });
    return route.fulfill({ json: { ok: true } });
  });
  // Claude's list of models, with older ones that take only the screen tool (Sonnet 4.6) and one the toolset rule counts
  // in on a guess (Opus 4.8), so that the page can pick them as a person would.
  await page.route('**/anthropic/v1/models*', route => route.fulfill({ json: { data: ['claude-haiku-5-5', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-opus-4-8']
    .map(id => ({ id, display_name: id, type: 'model', max_input_tokens: 1000000 })) } }));
  app.model.script(req => maskAnswer && forMask(req.body) ? maskAnswer(req) : req.stream && script ? script(req) : null);
  await ui.sl(async () => { const sl = window.__sl; sl.S.autoTitle = false; sl.S.sandbox.on = true; sl.saveSettings(); sl.renderModes(); await sl.sbxLoad(true); });
});
after(async () => {
  for (const d of devices) await d.stop().catch(() => {});
  if (ui) await ui.close(); if (app) await app.stop(); await done();
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  script = null; maskAnswer = null;
  for (const d of devices) d.answer = ANSWER;
  if (!page) return;
  await page.evaluate(() => { const send = document.getElementById('send'); if (send.getAttribute('aria-label') === 'Stop reply') send.click(); });
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
  await ui.sl(() => { const S = window.__sl.S; S.mask.on = false; S.sandbox.on = true; S.toolsetOk = {}; window.__sl.saveSettings(); });
});

/* ---- the API and the devices ---- */
async function api(method, route, body) {
  const r = await fetch(`http://127.0.0.1:${app.apiPort}/api${route}`, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function until(fn, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(50); }
}
// A computer that lets Sleutel ask for its screen and its mouse and keyboard, as the client reports it.
const SEEING = { terms: { commands: 'ask', screen: 'ask', input: 'ask', files: 'off' }, paused: false, locked: false, shell: 'bash', workdir: '~/Sleutel', can: ['commands', 'screen', 'input'], screen: [1920, 1080] };
// What a device answers when the test says nothing else: a command ran, and every screen job is allowed (a standing
// grant, so nothing is asked) with screenshots of 1456×819 (as the client fits them, design 4.4).
const ANSWER = (job, dev) => job.act.do === 'run' ? { status: 'done', decision: 'once', output: { text: `ran ${job.act.command}\n`, exit: 0, ms: 12 } }
  : dev.screen(job, { decide: () => ({ result: 'allow', via: 'standing' }) });
async function paired({ name, report = SEEING } = {}) {
  const d = fakeDevice({ url: app.url, name, os: 'linux', osText: 'Ubuntu 24.04', client: '0.4.0', can: ['commands', 'screen', 'input'], report: JSON.parse(JSON.stringify(report)) });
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

/* ---- the page and the model ---- */
const sent = () => app.model.requests.filter(r => r.stream);
const told = r => { const b = r.body, s = b.system || b.instructions || (b.messages && b.messages[0] && b.messages[0].role === 'system' ? b.messages[0].content : ''); return Array.isArray(s) ? s.map(x => x.text || '').join('\n') : String(s); };
const names = r => (r.body.tools || []).map(t => t.name || (t.function && t.function.name) || t.type);
const reply = () => page.locator('.msg-assistant').last();
const ended = async (ms = 60000) => {
  await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot'), null, { timeout: ms, polling: 50 });
  return ui.last();
};
const say = async text => { const n = await page.locator('.msg-assistant').count(); await ui.say(text); await page.waitForFunction(k => document.querySelectorAll('.msg-assistant').length > k, n, { polling: 50 }); };
const ask = async (text, ms) => { await say(text); return ended(ms); };
// The model answers in rounds: each request of the reply gets the next answer, then the mock's own rule.
const rounds = list => { const left = list.slice(); script = req => req.results.length || left.length === list.length ? left.shift() || null : null; };
const member = (name, input = {}) => ({ name, input, toolset: 'computer' });
const screen = (action, more = {}) => ({ name: 'screen', input: { action, ...more } });
const chatNow = () => ui.sl(() => JSON.parse(JSON.stringify(window.__sl.current())));
const lastSteps = async () => (await chatNow()).messages.slice(-1)[0].steps.filter(s => s.t === 'screen');
// The tool results of a request to Claude, as blocks.
const resultsOf = r => r.body.messages.slice(-1)[0].content.filter(b => b.type === 'tool_result');
const newChat = async keys => {
  await page.click('#newChat');
  await ui.sl(list => { const sl = window.__sl; for (const k of sl.computersOf(null)) sl.switchComputer(null, k, false); for (const k of list) sl.switchComputer(null, k, true); }, keys);
};
const button = (name, within = page) => within.getByRole('button', { name, exact: true });
const marked = async id => await page.locator(`#chatList [data-key="chat:${id}"] .chat-wait`).count() > 0;
const headLine = () => reply().locator('.steps-head .step-label').evaluate(n => n.firstChild.textContent.trim());
const stepRows = () => reply().evaluate(m => [...m.querySelectorAll('.step')].filter(s => s.classList.contains('is-screen'))
  .map(s => ({ label: (s.querySelector('.step-row .step-label') || {}).textContent, sub: (s.querySelector('.step-row .step-sub') || {}).textContent || '' })));
const TOOLSET = { type: 'computer_toolset_20260801', configs: { left_mouse_down: { enabled: false }, left_mouse_up: { enabled: false }, hold_key: { enabled: false } } };
const LATER = 'Not executed: an earlier computer action in this turn failed.';
const SHOT = png(1456, 819);

let laptop, desk;
test('Claude gets the toolset entry with the three members off, and no screen tool', async () => {
  laptop = await paired({ name: 'Laptop' });
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  const from = sent().length;
  await ask('say: hello');
  const req = sent().slice(from).pop();
  assert.deepEqual((req.body.tools || []).filter(t => t.type), [TOOLSET]);
  assert.deepEqual(names(req), ['run_command', 'computer_toolset_20260801'], 'no tool called screen beside it');
  assert.ok(told(req).includes('\n- You can see the screen of “Laptop” and use its mouse and keyboard with the computer tools (screenshot, clicks, typing). Screenshots are at most 1456×819 pixels; give coordinates in the pixels of the last screenshot.'), told(req));
  // The toolset needs no beta header (claude-api shared/tool-use-concepts.md:425); the one header is the clearing's.
  assert.equal(req.headers['anthropic-beta'], 'context-management-2025-06-27');
});

test('an older Claude model gets the screen tool and no toolset', async () => {
  await ui.use('anthropic', 'claude-sonnet-4-6');
  await newChat([laptop.id]);
  const from = sent().length;
  await ask('say: hello');
  const req = sent().slice(from).pop();
  assert.equal(req.body.model, 'claude-sonnet-4-6');
  assert.deepEqual(names(req), ['run_command', 'screen']);
  const tool = req.body.tools.find(t => t.name === 'screen');
  assert.equal(tool.description, 'See the screen of “Laptop” (the user\'s own computer) and use its mouse and keyboard. Coordinates are pixels of the last screenshot, origin top left. Actions you ask for in one turn run in order; the user may be asked on the device first.');
  assert.deepEqual(tool.input_schema.properties.action.enum, ['screenshot', 'zoom', 'cursor_position', 'left_click', 'right_click', 'middle_click', 'double_click', 'triple_click', 'left_click_drag', 'mouse_move', 'scroll', 'type', 'key', 'wait']);
  assert.ok(told(req).includes('and use its mouse and keyboard with the screen tool. Screenshots'), told(req));
});

test('a toolset refused with 400 is sent again with the screen tool and remembered in this browser for that model', async () => {
  await ui.use('anthropic', 'claude-opus-4-8');
  await newChat([laptop.id]);
  script = req => ({ refuseToolset: true, text: 'Fine.' });
  const from = sent().length;
  const text = await ask('look at my screen');
  const mine = sent().slice(from);
  assert.equal(mine.length, 2, 'the refused request and the one sent again');
  assert.deepEqual(names(mine[0]), ['run_command', 'computer_toolset_20260801']);
  assert.deepEqual(names(mine[1]), ['run_command', 'screen']);
  assert.ok(told(mine[1]).includes('with the screen tool'), 'the instructions say the tool it has now');
  assert.match(text, /Fine\./);
  assert.deepEqual(await ui.sl(() => window.__sl.S.toolsetOk), { 'claude-opus-4-8': false });
  // The next reply asks with the screen tool at once, also after a reload: this browser remembers it.
  const id = (await chatNow()).id;
  await ui.reload();
  await ui.sl(k => window.__sl.openChat(k), id);
  await ui.use('anthropic', 'claude-opus-4-8');
  assert.deepEqual(await ui.sl(() => window.__sl.S.toolsetOk), { 'claude-opus-4-8': false });
  const next = sent().length;
  await ask('and again');
  assert.deepEqual(sent().slice(next).map(names), [['run_command', 'screen']]);
  // Another model that takes the toolset still gets it (and takes it: the mock refuses nothing now).
  script = null;
  await ui.use('anthropic', 'claude-sonnet-5');
  const other = sent().length;
  await ask('say: once more');
  assert.deepEqual(sent().slice(other).map(names), [['run_command', 'computer_toolset_20260801']]);
});

test('OpenAI gets the screen tool; DeepSeek gets neither', async () => {
  await ui.use('openai', 'gpt-6-sol');
  await newChat([laptop.id]);
  let from = sent().length;
  await ask('say: hello');
  const gpt = sent().slice(from).pop();
  assert.equal(gpt.format, 'chat');
  assert.deepEqual(names(gpt), ['run_command', 'screen']);
  assert.match(gpt.body.tools[1].function.description, /^See the screen of “Laptop” \(the user's own computer\)/);
  await ui.use('deepseek', 'deepseek-flash');
  from = sent().length;
  await ask('say: hello');
  const ds = sent().slice(from).pop();
  assert.deepEqual(names(ds), ['run_command']);
  assert.ok(told(ds).includes('\n- Only commands: the model of this chat cannot see pictures, so the screen is not used.\n'), told(ds));
  assert.doesNotMatch(told(ds), /You can see the screen/);
  // The Computer menu says it on the device's line.
  await page.click('#attach');
  await page.locator('.menu button', { hasText: 'Computer' }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('.menu button')].some(b => /^Laptop/.test(b.innerText)), null, { polling: 50 });
  const line = await page.locator('.menu button').filter({ hasText: /^Laptop/ }).first().innerText();
  assert.match(line, /Your Linux computer · online · commands, screen and mouse ask on the device · screen not used: this model cannot see pictures$/);
  await page.keyboard.press('Escape');
});

test('a screenshot: the step shows the picture, and after a reload says it was not kept; nothing of it is in the stored chat', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  rounds([{ tools: [member('screenshot')] }, { text: 'I see your desktop.' }]);
  const from = sent().length, jobs = laptop.jobs.length;
  await ask('what is on my screen?');
  const [job] = laptop.jobs.slice(jobs);
  assert.deepEqual([job.act, job.from, job.to], [{ do: 'screenshot' }, 'model', 'Anthropic']);
  // The model got the picture inside the result, with its words, as a call of the toolset.
  const [result] = resultsOf(sent().slice(from)[1]);
  assert.deepEqual(result, { type: 'tool_result', tool_use_id: result.tool_use_id, toolset_name: 'computer',
    content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: SHOT } }, { type: 'text', text: 'Screenshot of “Laptop”, 1456×819.' }], cache_control: { type: 'ephemeral' } });
  // The step shows it while the page is open, and says it is not kept.
  assert.deepEqual(await stepRows(), [{ label: 'Looked at the screen of “Laptop”', sub: '' }]);
  // The step holds the picture in the page's memory as a short blob: address (drawing the steps anew never copies a long
  // data: text), whose bytes are the screenshot's; its box has the picture's size before it is decoded.
  const img = reply().locator('.step.is-screen img');
  const shown = await img.getAttribute('src');
  assert.match(shown, /^blob:/);
  assert.equal(await page.evaluate(async u => { const b = new Uint8Array(await (await fetch(u)).arrayBuffer()); let t = ''; for (const c of b) t += String.fromCharCode(c); return btoa(t); }, shown), SHOT);
  assert.deepEqual([await img.getAttribute('width'), await img.getAttribute('height')], ['1456', '819']);
  assert.equal(await reply().locator('.step.is-screen .screen-note').textContent(), 'Not kept: this picture is not saved in the chat.');
  // Nothing of the picture is in the chat as kept, here or on the server.
  const chat = await chatNow();
  assert.ok(!JSON.stringify(chat).includes(SHOT.slice(0, 200)), 'the stored chat holds no picture');
  const [st] = chat.messages.slice(-1)[0].steps;
  assert.deepEqual([st.t, st.act, st.computer, st.computerName, st.px, st.done], ['screen', 'screenshot', laptop.id, 'Laptop', [1456, 819], true]);
  await ui.sl(async () => { await window.__sl.sync.push(); });
  const onServer = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else onServer.push(fs.readFileSync(f, 'latin1')); } };
  walk(app.dataDir);
  assert.ok(onServer.some(t => t.includes('Looked at the screen of')), 'the chat went to the server');
  assert.ok(!onServer.some(t => t.includes(SHOT.slice(0, 200))), 'and no picture with it');
  // After a reload the step says that the picture was not kept.
  await ui.reload();
  await ui.sl(id => window.__sl.openChat(id), chat.id);
  await page.waitForFunction(() => document.querySelectorAll('.msg-assistant .step.is-screen').length > 0, null, { polling: 50 });
  assert.deepEqual(await stepRows(), [{ label: 'Looked at the screen of “Laptop” (1456×819); the picture was not kept.', sub: '' }]);
  assert.equal(await reply().locator('.step.is-screen img').count(), 0);
});

test('under the mask: Send, Don\'t send and Send all screenshots of this reply', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  await ui.sl(() => { const sl = window.__sl; sl.S.mask.on = true; sl.saveSettings(); sl.renderModes(); });
  rounds([{ tools: [member('screenshot')] }, { tools: [member('screenshot')] }, { tools: [member('screenshot'), member('screenshot')] }, { text: 'Done looking.' }]);
  const from = sent().length;
  await say('look three times');
  const held = () => reply().locator('.screen-hold').last();
  const question = async () => {
    await held().waitFor({ timeout: 15000 });
    return held().innerText();
  };
  assert.match(await question(), /^Send this screenshot to Anthropic\? The privacy mask cannot hide what is in a picture\./);
  const chat = await chatNow();
  assert.ok(await marked(chat.id), 'the chat waits for your OK in the list');
  assert.equal(await held().locator('..').locator('img').count(), 1, 'the question shows the picture it is about');
  await button('Send', held()).click();
  await question();
  await button('Don\'t send', held()).click();
  await question();
  await button('Send all screenshots of this reply', held()).click();
  await ended();
  const mine = sent().slice(from);
  assert.equal(mine.length, 4);
  // Sent: the picture. Not sent: the words that say why, which are no error. Send all: both of the next round, unasked.
  assert.deepEqual(resultsOf(mine[1])[0].content.map(b => b.type), ['image', 'text']);
  const kept = resultsOf(mine[2])[0];
  assert.equal(kept.content, '[The screenshot was not sent: the privacy mask is on, and the user chose not to send pictures of their screen. Ask them, or work with commands.]');
  assert.equal(kept.is_error, undefined);
  assert.deepEqual(resultsOf(mine[3]).map(r => r.content.map(b => b.type)), [['image', 'text'], ['image', 'text']]);
  assert.equal(await reply().locator('.screen-hold').count(), 0);
  assert.ok(!await marked(chat.id));
  const notes = await reply().locator('.step.is-screen .cmd-note').allTextContents();
  assert.deepEqual(notes, ['Not sent to Anthropic: you chose not to send it']);
});

test('one question on the device per batch; a No ends the batch with the exact texts', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  let open; const gate = new Promise(r => { open = r; });
  // The click is allowed without asking; the typing asks, and the one question covers the typing, the key and the screenshot.
  laptop.answer = (job, dev) => dev.screen(job, { decide: (s, i) => (i === 0 ? { result: 'allow', via: 'standing' } : { result: 'ask' }), answer: 'no', gate });
  rounds([{ tools: [member('left_click', { coordinate: [412, 300] }), member('type', { text: 'hello world' }), member('key', { text: 'Return' }), member('screenshot')] }, { text: 'You said no.' }]);
  const from = sent().length, jobs = laptop.jobs.length, questions = laptop.questions.length;
  // The newest line of a batch in the server's activity log (it lists the newest first).
  const lastBatch = async () => JSON.stringify(((await api('GET', '/sandbox/audit')).json.entries || []).find(e => e.what === 'paired' && e.do === 'batch') || null);
  const lineBefore = await lastBatch();
  await say('type hello');
  await page.waitForFunction(() => /Asking on “Laptop”…/.test((document.querySelector('.msg-assistant:last-of-type .steps-head') || {}).textContent || ''), null, { timeout: 15000, polling: 50 });
  assert.ok(await marked((await chatNow()).id), 'the chat waits for your OK in the list');
  open();
  await ended();
  const mine = laptop.jobs.slice(jobs);
  assert.equal(mine.length, 1, 'one job for the four actions');
  // Each step names its action in do, as the server's activity log reads it (api/lib/audit.js): the log of Settings ›
  // Computer says what was done in the person's name, and how many characters were typed, never which.
  assert.deepEqual(mine[0].act, { do: 'batch', steps: [{ do: 'left_click', coordinate: [412, 300] }, { do: 'type', text: 'hello world' }, { do: 'key', text: 'Return' }, { do: 'screenshot' }] });
  const logged = JSON.parse(await until(async () => { const now = await lastBatch(); return now !== lineBefore && now; }, 'the line of the batch in the log'));
  assert.deepEqual([logged.acts, logged.typed, logged.status], [['left_click', 'type', 'key', 'screenshot'], 11, 'denied']);
  assert.ok(!JSON.stringify(logged).includes('hello world'), 'what was typed is not in the log');
  assert.deepEqual(laptop.questions.slice(questions), [{ job: mine[0].id, steps: [1, 2, 3] }], 'one question on the device');
  const results = resultsOf(sent().slice(from)[1]);
  assert.deepEqual(results.map(r => [r.content, !!r.is_error, r.toolset_name]), [['OK', false, 'computer'],
    ['The user did not allow this on the device “Laptop”. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.', true, 'computer'],
    [LATER, true, 'computer'], [LATER, true, 'computer']]);
  assert.deepEqual(await stepRows(), [{ label: 'Clicked on “Laptop”', sub: 'at 412, 300' }, { label: 'Not allowed on “Laptop”', sub: '11 characters' },
    { label: 'Not done on “Laptop”', sub: 'Return' }, { label: 'Not done on “Laptop”', sub: '' }]);
  // The typed text is in the job, never in what the chat keeps.
  assert.ok(!JSON.stringify(await chatNow()).includes('hello world'));
  // The neutral tool says it in its own words.
  await ui.use('anthropic', 'claude-sonnet-4-6');
  laptop.answer = (job, dev) => dev.screen(job, { decide: (s, i) => (i === 0 ? { result: 'allow', via: 'standing' } : { result: 'ask' }), answer: 'no' });
  rounds([{ tools: [screen('left_click', { coordinate: [1, 2] }), screen('type', { text: 'abc' }), screen('key', { text: 'Return' })] }, { text: 'No then.' }]);
  const again = sent().length;
  await ask('type abc');
  assert.deepEqual(sent().slice(again)[1].results, ['Done.', 'The user did not allow this on the device “Laptop”. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.',
    'Not done: an earlier action in this turn was not allowed.']);
});

test('a changed app stops the batch with its text, and the model is told to take a new screenshot', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  laptop.answer = (job, dev) => dev.screen(job, { decide: (s, i) => (i === 1 ? { result: 'refuse', reason: 'changed' } : { result: 'ask' }), answer: 'once', texts: { 1: 'Terminal' } });
  rounds([{ tools: [member('type', { text: 'ls' }), member('key', { text: 'Return' }), member('screenshot')] }, { text: 'The screen changed.' }]);
  const from = sent().length;
  await ask('list the files');
  const req = sent().slice(from)[1];
  assert.deepEqual(resultsOf(req).map(r => [r.content, !!r.is_error]), [['OK', false],
    ['Stopped before step 2: the app in front on “Laptop” is now “Terminal”, not the one the user allowed. Take a new screenshot; the next actions ask again.', true], [LATER, true]]);
  assert.deepEqual((await stepRows()).map(r => r.label), ['Typed on “Laptop”', 'The screen changed on “Laptop”', 'Not done on “Laptop”']);
  assert.ok(told(req).includes('When the device says the screen changed, take a new screenshot before you go on.'));
});

test('one screen per reply: the other device is commands only, in the text and the menu', async () => {
  desk = await paired({ name: 'Desk' });
  await ui.use('anthropic', 'claude-sonnet-5');
  // Desk first, Laptop last: Laptop is the main computer, and its screen is the one offered.
  await newChat(['', desk.id, laptop.id]);
  rounds([{ tools: [member('screenshot')] }, { text: 'Seen.' }]);
  const from = sent().length, onDesk = desk.jobs.length, onLaptop = laptop.jobs.length;
  await ask('look');
  const req = sent().slice(from)[0], hint = told(req);
  assert.deepEqual((req.body.tools || []).filter(t => t.type), [TOOLSET], 'one toolset entry, for one screen');
  const section = name => hint.slice(hint.indexOf(`## Device “${name}”`)).split('\n## ')[0];
  assert.match(section('Laptop'), /\n- You can see the screen of “Laptop” and use its mouse and keyboard with the computer tools/);
  assert.match(section('Desk'), /\n- Only commands: the screen of this device is not used in this reply\./);
  assert.doesNotMatch(section('Desk'), /You can see the screen/);
  assert.deepEqual([desk.jobs.length - onDesk, laptop.jobs.length - onLaptop], [0, 1], 'the screenshot was taken on Laptop');
  // The menu says it on Desk's line, and nothing of it on Laptop's.
  await page.click('#attach');
  await page.locator('.menu button', { hasText: 'Computer' }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('.menu button')].some(b => /^Desk/.test(b.innerText)), null, { polling: 50 });
  const lineOf = async n => (await page.locator('.menu button').filter({ hasText: new RegExp('^' + n) }).first().innerText()).replace(/\s*\n\s*/g, ' | ');
  assert.equal(await lineOf('Desk'), 'Desk | Your Linux computer · online · commands, screen and mouse ask on the device · only commands: the screen of “Laptop” is used');
  assert.equal(await lineOf('Laptop'), 'Laptop | Your Linux computer · online · commands, screen and mouse ask on the device');
  await page.keyboard.press('Escape');
});

test('the Anthropic request carries the beta header context-management-2025-06-27 and the clearing setting of §4.3, with run_command excluded; a refusal of it falls back to the cap', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  let from = sent().length;
  await ask('say: hello');
  const req = sent().slice(from).pop();
  assert.equal(req.headers['anthropic-beta'], 'context-management-2025-06-27');
  assert.deepEqual(req.body.context_management, { edits: [{ type: 'clear_tool_uses_20250919', trigger: { type: 'input_tokens', value: 40000 }, keep: { type: 'tool_uses', value: 8 },
    clear_at_least: { type: 'input_tokens', value: 6000 }, exclude_tools: ['run_command'] }] });
  // Refused (as a route that leaves the beta header out would make it): sent again without it, and at most 25 screenshots.
  laptop.answer = (job, dev) => dev.screen(job, { decide: () => ({ result: 'allow', via: 'standing' }), size: [64, 36] });
  const five = Array.from({ length: 5 }, () => member('screenshot'));
  const answers = [...Array.from({ length: 5 }, () => ({ tools: five })), { tools: [member('screenshot')] }, { text: 'Enough.' }];
  script = req => req.body.context_management ? { refuseClearing: true } : (req.results.length || answers.length === 7 ? answers.shift() || null : null);
  from = sent().length;
  await ask('look a lot', 120000);
  const mine = sent().slice(from);
  assert.ok(mine[0].body.context_management, 'the first request had it');
  assert.ok(mine.slice(1).every(r => !r.body.context_management && !r.headers['anthropic-beta']), 'every request after the refusal goes without it');
  assert.deepEqual(mine[mine.length - 1].results, ['Not done: this reply has taken 25 screenshots, the most one reply may take. Finish with what you have, or ask the user to go on in a new message.']);
  // The page remembers the refusal for that model while it is open: the next reply asks without it at once, and no
  // reply pays for a refused request again (each would count against a limit per minute of the site's Claude key).
  script = req => req.body.context_management ? { refuseClearing: true } : null;
  from = sent().length;
  await ask('say: hello again');
  assert.deepEqual(sent().slice(from).map(r => [!!r.body.context_management, r.headers['anthropic-beta'] || null]), [[false, null]]);
  // Only in memory: a page loaded anew asks with it again (the road to Claude may pass it by then).
  script = null;
  const id = (await chatNow()).id;
  await ui.reload();
  await ui.sl(k => window.__sl.openChat(k), id);
  await ui.use('anthropic', 'claude-sonnet-5');
  from = sent().length;
  await ask('say: and once more');
  assert.deepEqual(sent().slice(from).map(r => [!!r.body.context_management, r.headers['anthropic-beta'] || null]), [[true, 'context-management-2025-06-27']]);
});

test('a reply may take at most 50 screenshots, then the cap\'s text', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  laptop.answer = (job, dev) => dev.screen(job, { decide: () => ({ result: 'allow', via: 'standing' }), size: [64, 36] });
  const ten = Array.from({ length: 10 }, () => member('screenshot'));
  rounds([...Array.from({ length: 5 }, () => ({ tools: ten })), { tools: [member('screenshot'), member('left_click', { coordinate: [1, 1] })] }, { text: 'Enough.' }]);
  const from = sent().length, jobs = laptop.jobs.length;
  await ask('look fifty times', 120000);
  const mine = sent().slice(from);
  assert.equal(mine.length, 7);
  const shots = laptop.jobs.slice(jobs).flatMap(j => j.act.do === 'screenshot' ? [j] : j.act.steps.filter(s => s.do === 'screenshot'));
  assert.equal(shots.length, 50, 'the device took 50');
  assert.deepEqual(resultsOf(mine[6]).map(r => [r.content, !!r.is_error]), [
    ['Not done: this reply has taken 50 screenshots, the most one reply may take. Finish with what you have, or ask the user to go on in a new message.', true], [LATER, true]]);
  assert.equal(laptop.jobs.length - jobs, 5, 'the click after the refused screenshot was not sent either');
});

test('a reply with a screen may take 80 rounds', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  // A held button is refused in the page (paired/actions.js), so these rounds cost no job on the device.
  script = () => ({ tools: [member('left_mouse_down')] });
  const from = sent().length, jobs = laptop.jobs.length;
  await ask('keep going', 180000);
  const mine = sent().slice(from);
  assert.equal(mine.length, 82);
  assert.deepEqual(mine[80].results, ['Not done: Sleutel does not hold a button or a key between actions. Use left_click_drag to drag, and keys joined with + (ctrl+s) for a combination.']);
  assert.deepEqual(mine[81].results, ['Not run: the limit of 80 rounds of commands and screen actions for one reply was reached. Give your answer now with what you have.']);
  assert.equal(laptop.jobs.length, jobs);
});

test('the screen step\'s head is not marked as a discussion', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  let open; const gate = new Promise(r => { open = r; });
  laptop.answer = (job, dev) => dev.screen(job, { decide: () => ({ result: 'ask' }), answer: 'once', gate });
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] })] }, { text: 'Clicked.' }]);
  await say('click');
  await page.waitForFunction(() => /Asking on “Laptop”…/.test((document.querySelector('.msg-assistant:last-of-type .steps-head') || {}).textContent || ''), null, { timeout: 15000, polling: 50 });
  const head = reply().locator('.steps-head');
  assert.equal(await head.evaluate(h => h.classList.contains('is-discussion')), false, 'while the device asks');
  assert.equal(await reply().locator('.step-stop').count(), 0, 'no Stop of a discussion beside the line');
  open();
  await ended();
  assert.equal(await head.evaluate(h => h.classList.contains('is-discussion') || h.hasAttribute('aria-label')), false, 'once it is done');
  assert.equal(await headLine(), 'Used the screen of “Laptop” once');
});

// The page's own questions come on top of the device's (design 2.5, 2.6): Ask in Sleutel too set to Before every command
// and action asks once for the actions of a turn, before the device sees them; Skip sends nothing; Run all covers the
// device for the rest of the reply. The reach question asks for an action after the chat read a sandbox's output, in
// every mode.
test('the page asks on top: Before every command and action asks once for the actions of a turn, Skip sends nothing, Run all covers the reply; the reach question asks after a sandbox\'s output', async t => {
  const asks = async v => { assert.equal((await api('POST', '/paired/asks', { id: laptop.id, pageAsks: v })).status, 200); await ui.sl(() => window.__sl.ensureDevices({ fresh: true })); };
  t.after(() => asks('never'));
  await asks('always');
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  const question = () => reply().locator('.cmd-ask');
  rounds([{ tools: [member('left_click', { coordinate: [10, 20] }), member('type', { text: 'hi' })] }, { text: 'Not then.' }]);
  let from = sent().length, jobs = laptop.jobs.length;
  await say('click and type');
  await question().waitFor({ timeout: 15000 });
  assert.equal(await question().count(), 1, 'one question for the two actions');
  assert.equal(await question().locator('span').first().innerText(), 'Sleutel asks before it uses the screen of “Laptop”.');
  // Each action as the device will do it, what is typed in full: the person approves what goes to their computer.
  assert.deepEqual(await question().locator('ol li').allInnerTexts(), ['Click at 10, 20', 'Type 2 characters: hi']);
  // Each step of the batch says so while the question waits: nothing of it went to the device yet.
  assert.deepEqual(await reply().locator('.step.is-screen .step-row .step-label').allInnerTexts(), ['Wants to use the screen of “Laptop”', 'Wants to use the screen of “Laptop”']);
  assert.equal(laptop.jobs.length, jobs, 'nothing is sent before the answer');
  assert.ok(await marked((await chatNow()).id), 'the chat waits for your OK in the list');
  await button('Skip', question()).click();
  await ended();
  assert.equal(laptop.jobs.length, jobs, 'Skip sends nothing to the device');
  assert.deepEqual(resultsOf(sent().slice(from)[1]).map(r => [r.content, !!r.is_error]), [
    ['The user looked at these actions on “Laptop” and chose not to do them. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.', true],
    [LATER, true]]);
  // Every action of the batch says it was skipped, and so does the line above the steps (IMPROVE1 note 5).
  assert.deepEqual(await stepRows(), [{ label: 'Skipped on “Laptop”', sub: 'at 10, 20' }, { label: 'Skipped on “Laptop”', sub: '2 characters' }]);
  assert.deepEqual(await reply().locator('.step.is-screen .cmd-exit').allTextContents(), ['You chose not to do these actions', 'You chose not to do these actions']);
  assert.equal(await headLine(), 'Skipped 2 actions on the screen of “Laptop”');
  // Run all in this reply: the next turn's actions go without a question.
  rounds([{ tools: [member('left_click', { coordinate: [10, 20] })] }, { tools: [member('screenshot')] }, { text: 'Done.' }]);
  jobs = laptop.jobs.length;
  await say('click, then look');
  await question().waitFor({ timeout: 15000 });
  await button('Run all in this reply', question()).click();
  await ended();
  assert.equal(laptop.jobs.length, jobs + 2);
  assert.equal(await question().count(), 0);
  // No, the device asks: the reach question still asks for an action after the chat read the sandbox's output.
  await asks('never');
  await newChat(['', laptop.id]);
  rounds([{ tools: [{ name: 'run_command', input: { command: 'cat notes.txt', timeout_seconds: 60, computer: 'Default' } }] }, { tools: [member('screenshot')] }, { text: 'Seen.' }]);
  jobs = laptop.jobs.length; from = sent().length;
  await say('read the notes, then look');
  await question().waitFor({ timeout: 30000 });
  assert.equal(await question().locator('span').first().innerText(), 'Sleutel asks first, because this action runs on “Laptop” (your own computer) after this chat read the output of “Default” (open internet), so what came from there could act on your computer.');
  assert.equal(laptop.jobs.length, jobs);
  await button('Run', question()).click();
  await ended();
  assert.equal(laptop.jobs.length, jobs + 1);
  assert.deepEqual(laptop.jobs.slice(-1)[0].tainted, ['sandbox']);
});

// What leaves the device and what is kept of it (design 5.1): the first use of a device in this browser says it once,
// in the words of the pairing dialog, and a flag of this browser (S.pairedTold, a 'device' row of the sync rules) keeps
// it from saying it again.
test('the first use of a device in this browser says once what is kept of it', async () => {
  await ui.sl(() => { const sl = window.__sl; sl.S.pairedTold = {}; sl.saveSettings(); });
  const shown = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') ? t.textContent : ''; });
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  rounds([{ tools: [member('screenshot')] }, { text: 'Seen.' }]);
  await say('look');
  await page.waitForFunction(() => /screenshots are not kept/.test(document.getElementById('toast').textContent), null, { timeout: 15000, polling: 50 });
  assert.equal(await shown(), 'What commands print is kept in the chat, like any reply; screenshots are not kept. Turn on encryption (Settings › Security) to keep chats unreadable on the server.');
  await ended();
  assert.deepEqual(Object.keys(await ui.sl(() => window.__sl.S.pairedTold)), [laptop.id]);
  // Once: the next use of that device says nothing, also in another chat.
  await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
  await newChat([laptop.id]);
  rounds([{ tools: [{ name: 'run_command', input: { command: 'ls', timeout_seconds: 60 } }] }, { text: 'Listed.' }]);
  await ask('list it');
  assert.equal(await shown(), '');
});

/* ---- what the checkers of P5 found (fix round 3a) ---- */
const labelsNow = () => reply().evaluate(m => [...m.querySelectorAll('.step.is-screen .step-row .step-label')].map(x => x.textContent));
// Drawn again from scratch: window.__sl.renderAll() keeps a message that did not change (ui/thread.js, PERF-FIND), and
// these steps must read as the chat keeps them.
const drawnAnew = () => ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());
const asksOn = async (dev, v) => { assert.equal((await api('POST', '/paired/asks', { id: dev.id, pageAsks: v })).status, 200); await ui.sl(() => window.__sl.ensureDevices({ fresh: true })); };
// A device that allows every screen job, and answers each screenshot and closer look with the picture given.
const withPicture = pic => async (job, dev) => {
  if (job.act.do === 'run') return ANSWER(job, dev);
  const r = await dev.screen(job, { decide: () => ({ result: 'allow', via: 'standing' }) });
  if (r.image) r.image = pic;
  for (const st of r.steps || []) if (st.image) st.image = pic;
  return r;
};
const imagesIn = r => r.body.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).flatMap(b => b.type === 'tool_result' && Array.isArray(b.content) ? b.content : []).filter(b => b.type === 'image');
const RETRY_AGAIN = 'Retry: write this reply again from the start; its commands run again';

// Design 1.10: a step stopped there says so, as the chat keeps it (after a reload and in another browser too).
test('Stop while the device asks: the steps say Stopped on “Laptop”, also drawn anew from what the chat keeps', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  let open; const gate = new Promise(r => { open = r; });
  laptop.answer = (job, dev) => dev.screen(job, { decide: () => ({ result: 'ask' }), answer: 'once', gate });
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] }), member('type', { text: 'abc' })] }, { text: 'Done.' }]);
  const jobs = laptop.jobs.length;
  await say('click and type');
  await page.waitForFunction(() => /Asking on “Laptop”…/.test((document.querySelector('.msg-assistant:last-of-type .steps-head') || {}).textContent || ''), null, { timeout: 15000, polling: 50 });
  await page.click('#send');
  await ended();
  const [job] = laptop.jobs.slice(jobs);
  await until(() => laptop.cancelled.includes(job.id), 'the cancel on the device');
  open();
  assert.equal(laptop.jobs.length - jobs, 1);
  assert.deepEqual(await labelsNow(), ['Stopped on “Laptop”', 'Stopped on “Laptop”']);
  // The line above the steps, read first, says what the rows say: the device had them and may have done a part.
  assert.equal(await headLine(), 'Stopped on the screen of “Laptop”');
  assert.deepEqual((await lastSteps()).map(st => [st.stopped, st.done]), [[true, true], [true, true]]);
  await drawnAnew();
  assert.deepEqual(await labelsNow(), ['Stopped on “Laptop”', 'Stopped on “Laptop”']);
  assert.equal(await headLine(), 'Stopped on the screen of “Laptop”');
});

test('Stop while the page asks, or while a screenshot waits for Send: what the device did says so, the rest Not done', async t => {
  t.after(() => asksOn(laptop, 'never'));
  await asksOn(laptop, 'always');
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] }), member('type', { text: 'abc' })] }, { text: 'Done.' }]);
  const jobs = laptop.jobs.length;
  await say('click and type');
  await reply().locator('.screen-ask').waitFor({ timeout: 15000 });
  await page.click('#send');
  await ended();
  assert.equal(laptop.jobs.length, jobs, 'nothing went to the device');
  await drawnAnew();
  assert.deepEqual(await labelsNow(), ['Not done on “Laptop”', 'Not done on “Laptop”']);
  // The line above the steps reads the same rule as the rows: nothing was done there, and Retry runs nothing again.
  assert.equal(await headLine(), 'Could not use the screen of “Laptop”');
  await reply().hover();
  assert.equal(await reply().locator('.msg-actions button', { hasText: 'Retry' }).getAttribute('title'), null);
  // Under the mask the device has done the whole batch when the page asks to send its screenshot: after a Stop there the
  // click after the screenshot says it was done, and the screenshot that it was not sent.
  await asksOn(laptop, 'never');
  await ui.sl(() => { const sl = window.__sl; sl.S.mask.on = true; sl.saveSettings(); sl.renderModes(); });
  rounds([{ tools: [member('screenshot'), member('left_click', { coordinate: [6, 6] })] }, { text: 'Done.' }]);
  await say('look and click');
  await reply().locator('.screen-hold').waitFor({ timeout: 15000 });
  await page.click('#send');
  await ended();
  await drawnAnew();
  assert.deepEqual(await stepRows(), [{ label: 'Looked at the screen of “Laptop”', sub: '' }, { label: 'Clicked on “Laptop”', sub: 'at 6, 6' }]);
  assert.deepEqual(await reply().locator('.step.is-screen .cmd-note').allTextContents(), ['Not sent to Anthropic: the reply was stopped first']);
});

// Design 2.5: the page's question on top of the device's. Run all under a command covers the commands of that device,
// as its title says; the actions ask again, and Run all under them covers commands and actions, as its title says.
test('Run all on a command question covers commands only: the page asks again before clicks and typing, whose Run all covers both', async t => {
  t.after(() => asksOn(laptop, 'never'));
  await asksOn(laptop, 'always');
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat(['', laptop.id]);                     // two computers: Run all names the device, with a title
  rounds([{ tools: [{ name: 'run_command', input: { command: 'ls', timeout_seconds: 60, computer: 'Laptop' } }] },
    { tools: [member('left_click', { coordinate: [10, 20] }), member('type', { text: 'rm -rf ~' })] },
    { tools: [{ name: 'run_command', input: { command: 'pwd', timeout_seconds: 60, computer: 'Laptop' } }] }, { text: 'Done.' }]);
  const jobs = laptop.jobs.length;
  await say('list, click and type, then pwd');
  const asked = reply().locator('.cmd-ask:not(.screen-ask)');
  await asked.waitFor({ timeout: 15000 });
  const runAll = button('Run all on “Laptop”', asked);
  assert.equal(await runAll.getAttribute('title'), 'Runs the further commands of this reply on “Laptop” without asking');
  await runAll.click();
  const acts = reply().locator('.screen-ask');
  await acts.waitFor({ timeout: 15000 });
  assert.deepEqual(laptop.jobs.slice(jobs).map(j => j.act.do), ['run'], 'the actions wait for their own answer');
  assert.deepEqual(await acts.locator('ol li').allInnerTexts(), ['Click at 10, 20', 'Type 8 characters: rm -rf ~']);
  const both = button('Run all on “Laptop”', acts);
  assert.equal(await both.getAttribute('title'), 'Runs the further commands and actions of this reply on “Laptop” without asking');
  await both.click();
  await ended();
  assert.deepEqual(laptop.jobs.slice(jobs).map(j => j.act.do), ['run', 'batch', 'run'], 'pwd ran without a question');
});

// Design 7.7: a call goes to the computer it names, by exact name, never by a guess. A call of the screen that names
// another computer, or none of the reply, does nothing; the model is told which screen the reply has.
test('a call of the screen that names another computer does nothing, and the model is told which screen the reply has', async () => {
  await ui.use('openai', 'gpt-6-sol');
  await newChat([desk.id, laptop.id]);
  rounds([{ tools: [screen('left_click', { coordinate: [5, 5], computer: 'Desk' }), screen('type', { text: 'x' })] },
    { tools: [screen('left_click', { coordinate: [5, 5], computer: 'Nowhere' })] }, { tools: [screen('left_click', { coordinate: [5, 5], computer: 'Laptop' })] }, { text: 'Clicked.' }]);
  const onDesk = desk.jobs.length, onLaptop = laptop.jobs.length, from = sent().length;
  await ask('click on Desk');
  const mine = sent().slice(from);
  assert.deepEqual(mine.slice(1).map(r => r.results), [
    ['Not done: in this reply only the screen of “Laptop” is used; “Desk” runs commands only (run_command). Nothing was done.', 'Not done: an earlier action in this turn failed or was not allowed.'],
    ['Not done: there is no computer called “Nowhere” for this message; the screen tool uses the screen of “Laptop”. Nothing was done.'], ['Done.']]);
  assert.deepEqual([desk.jobs.length - onDesk, laptop.jobs.length - onLaptop], [0, 1], 'only the call that named Laptop reached it');
  assert.deepEqual((await lastSteps()).map(st => [st.computerName, st.error || '']), [['Laptop', 'The call named “Desk”: only the screen of “Laptop” is used in this reply'],
    ['Laptop', 'An earlier action of this turn did not go through'], ['Laptop', 'The call named “Nowhere”, which is no computer of this message'], ['Laptop', '']]);
});

// The device runs a whole batch before the page reads its results: a screenshot Claude would refuse is not sent, without
// an error, so that the click and the typing after it are not told to the model as not executed (they were).
test('a screenshot too large for Claude is not sent, and the actions after it keep what they came to', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  laptop.answer = (job, dev) => dev.screen(job, { decide: () => ({ result: 'allow', via: 'standing' }), size: [1920, 1080] });
  rounds([{ tools: [member('screenshot'), member('left_click', { coordinate: [10, 10] }), member('type', { text: 'hello' })] }, { text: 'Typed.' }]);
  let from = sent().length;
  await ask('look, click and type');
  const TOO = 'Not sent: the screenshot from “Laptop” is 1920×1080, larger than this model takes. Tell the user that the Sleutel client sent a screenshot that is too large. The other actions of this turn went as their results say.';
  assert.deepEqual(resultsOf(sent().slice(from)[1]).map(r => [r.content, !!r.is_error, r.toolset_name]), [[TOO, false, 'computer'], ['OK', false, 'computer'], ['OK', false, 'computer']]);
  assert.deepEqual((await stepRows()).map(r => r.label), ['No picture from “Laptop”', 'Clicked on “Laptop”', 'Typed on “Laptop”']);
  assert.deepEqual(await reply().locator('.step.is-screen .cmd-note').allTextContents(), ['Not sent: the screenshot was larger than this model takes']);
  // The screen tool of an older Claude model: the same.
  await ui.use('anthropic', 'claude-sonnet-4-6');
  rounds([{ tools: [screen('screenshot'), screen('left_click', { coordinate: [10, 10] })] }, { text: 'Clicked.' }]);
  from = sent().length;
  await ask('look and click');
  assert.deepEqual(sent().slice(from)[1].results, [TOO, 'Done.']);
});

test('a screenshot whose picture is not the size the device gave is not sent; the click after it went', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  const WRONG = png(1920, 1080, [10, 200, 30]);
  laptop.answer = withPicture({ type: 'image/png', data: WRONG, w: 1456, h: 819 });
  rounds([{ tools: [member('screenshot'), member('left_click', { coordinate: [10, 10] })] }, { text: 'Clicked.' }]);
  const from = sent().length;
  await ask('look and click');
  const req = sent().slice(from)[1];
  assert.deepEqual(resultsOf(req).map(r => [r.content, !!r.is_error]), [['Not sent: the screenshot from “Laptop” says it is 1456×819, but its picture is 1920×1080. Tell the user that the Sleutel client sent a screenshot whose size is wrong. The other actions of this turn went as their results say.', false], ['OK', false]]);
  assert.deepEqual(imagesIn(req), []);
});

// Large screenshots: the step holds its picture as a blob: address, not as a long data: text that every drawing of the
// steps copies; a PNG over 400 KB goes to the service as a JPEG of the same pixels, so coordinates stay the same.
test('a large PNG screenshot goes to the model as a smaller JPEG of the same size, and the step holds it as a blob', async () => {
  const BIG = noisyPng(1456, 819, 3);
  assert.ok(BIG.length * 3 / 4 > 400e3, 'a PNG over 400 KB');
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  laptop.answer = withPicture({ type: 'image/png', data: BIG, w: 1456, h: 819 });
  rounds([{ tools: [member('screenshot')] }, { text: 'Seen.' }]);
  const from = sent().length;
  await ask('look');
  const [result] = resultsOf(sent().slice(from)[1]), [pic, words] = result.content;
  assert.equal(pic.source.media_type, 'image/jpeg');
  assert.ok(pic.source.data.length < BIG.length, `${pic.source.data.length} < ${BIG.length}`);
  const bytes = Buffer.from(pic.source.data, 'base64');
  assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8');
  const frame = (() => { for (let i = 2; i < bytes.length;) { const m = bytes[i + 1]; if (m >= 0xc0 && m <= 0xc3) return [bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5)]; i += 2 + bytes.readUInt16BE(i + 2); } return null; })();
  assert.deepEqual(frame, [1456, 819], 'the same pixels');
  assert.equal(words.text, 'Screenshot of “Laptop”, 1456×819.');
  assert.match(await reply().locator('.step.is-screen img').getAttribute('src'), /^blob:/);
});

// What one reply sends of pictures stays under the size a request may have (claude-api shared/error-codes.md: 413
// request_too_large): every round sends the rounds before it again, so the screenshots of a reply count together.
test('the screenshots of one reply send at most 20 MB: past it the model is told, and no request carries more', async () => {
  const PIC = jpeg(1456, 819, 2.4e6);                // 3.2 MB as base64: six fit, the seventh does not
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  laptop.answer = withPicture({ type: 'image/jpeg', data: PIC, w: 1456, h: 819 });
  rounds([...Array.from({ length: 8 }, () => ({ tools: [member('screenshot')] })), { text: 'Enough.' }]);
  const from = sent().length, jobs = laptop.jobs.length;
  await ask('look eight times', 120000);
  const mine = sent().slice(from);
  assert.equal(mine.length, 9);
  assert.equal(laptop.jobs.length - jobs, 7, 'the eighth screenshot was not asked of the device');
  const sizes = mine.map(r => imagesIn(r).reduce((n, b) => n + b.source.data.length, 0));
  assert.deepEqual(sizes.map(n => Math.round(n / PIC.length)), [0, 1, 2, 3, 4, 5, 6, 6, 6]);
  assert.ok(Math.max(...sizes) <= 20e6);
  assert.deepEqual(resultsOf(mine[7]).map(r => [r.content, !!r.is_error]), [['Not sent: this screenshot from “Laptop” would take the screenshots of this reply past 20 MB, the most one reply sends. Finish with what you have, or ask the user to go on in a new message.', false]]);
  assert.deepEqual(resultsOf(mine[8]).map(r => [r.content, !!r.is_error]), [['Not done: the screenshots of this reply have reached 20 MB, the most one reply sends. Finish with what you have, or ask the user to go on in a new message.', true]]);
});

// Under the mask every screenshot waits for Send under its picture: the picture's box has its size before the picture
// is decoded, so that the reply kept at its end has the question in view, not under the composer.
test('under the mask the question under a new screenshot is in view at once', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  rounds([{ text: 'Some words first. ' + 'filler '.repeat(300) }]);
  await ask('words');
  await ui.sl(() => { const sl = window.__sl; sl.S.mask.on = true; sl.saveSettings(); sl.renderModes(); });
  // Bytes this page has not shown before, so that the browser decodes them anew.
  laptop.answer = withPicture({ type: 'image/png', data: png(1456, 819, [Math.floor(Math.random() * 250), 140, 90]), w: 1456, h: 819 });
  rounds([{ tools: [member('screenshot')] }, { text: 'Seen.' }]);
  await say('look');
  const held = reply().locator('.screen-hold');
  await held.waitFor({ timeout: 15000 });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const place = await page.evaluate(() => {
    const s = document.getElementById('scroll'), b = document.querySelector('#thread .screen-hold button'), c = document.getElementById('composer'), img = b.closest('details').querySelector('img');
    const r = b.getBoundingClientRect(), sr = s.getBoundingClientRect(), cr = c.getBoundingClientRect();
    return { inView: r.top >= sr.top && r.bottom <= Math.min(sr.bottom, cr.top), jump: !document.getElementById('jumpDown').hidden, size: [img.getAttribute('width'), img.getAttribute('height')] };
  });
  assert.deepEqual(place, { inView: true, jump: false, size: ['1456', '819'] });
  await button('Send', held).click();
  await ended();
});

test('a closer look keeps its size on its step: after a reload it says the picture was not kept', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  rounds([{ tools: [member('zoom', { region: [0, 0, 100, 100] })] }, { text: 'Seen closer.' }]);
  await ask('look closer');
  const id = (await chatNow()).id;
  assert.deepEqual((await lastSteps()).map(st => st.px), [[1456, 819]]);
  await ui.reload();
  await ui.sl(k => window.__sl.openChat(k), id);
  await page.waitForFunction(() => document.querySelectorAll('.msg-assistant .step.is-screen').length > 0, null, { polling: 50 });
  assert.deepEqual(await stepRows(), [{ label: 'Zoomed in on the screen of “Laptop” (1456×819); the picture was not kept.', sub: 'on 0, 0 to 100, 100' }]);
});

// Owner decision g: Retry under a reply that did something on a computer says it does it again. A click, typing and
// keys on a paired device are done again by a retry, under a standing grant without a question.
test('Retry under a reply that clicked and typed on a device says that they run again', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] }), member('type', { text: 'hello' })] }, { text: 'Typed.' }]);
  await ask('click and type');
  await reply().hover();
  const retry = reply().locator('.msg-actions button', { hasText: 'Retry' });
  assert.deepEqual([await retry.getAttribute('title'), await retry.getAttribute('aria-label')], [RETRY_AGAIN, RETRY_AGAIN]);
  // A reply that only looked did nothing on the device: the plain Retry.
  rounds([{ tools: [member('screenshot')] }, { text: 'Seen.' }]);
  await newChat([laptop.id]);
  await ask('look');
  await reply().hover();
  assert.equal(await reply().locator('.msg-actions button', { hasText: 'Retry' }).getAttribute('title'), null);
});

// Under the privacy mask the device's own words on a step (here the app it stopped in) are read by the local model before
// the steps of the batch are ended. When the mask holds them (the local model fails), the reply ends there, and each step
// still keeps what it came to: the device had the batch and stopped it in its 60 seconds, so the click says Stopped, the
// line says so, and Retry warns that it runs again.
test('under the mask, when the local model fails on the device\'s words, each step of the batch keeps what it came to', async () => {
  await ui.use('local', 'local-test-model'); await ui.use('anthropic', 'claude-sonnet-5');
  await ui.sl(() => { const sl = window.__sl; sl.S.mask.on = true; sl.saveSettings(); sl.renderModes(); });
  await newChat([laptop.id]);
  maskAnswer = req => JSON.stringify(req.body).includes('ran longer than 60 seconds') ? { error: { status: 500, message: 'The model is still loading.' } } : { text: '[]' };
  laptop.answer = () => ({ status: 'stopped', decision: null, reason: 'batch-time', steps: [{ status: 'stopped', reason: 'batch-time', text: 'Firefox' }] });
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] }), member('type', { text: 'abc' })] }, { text: 'Done.' }]);
  const jobs = laptop.jobs.length;
  await ask('click and type');
  assert.equal(laptop.jobs.length - jobs, 1, 'the device had the batch');
  await drawnAnew();
  assert.deepEqual(await labelsNow(), ['Stopped on “Laptop”', 'Not done on “Laptop”']);
  assert.match(await headLine(), /stopped on the screen of “Laptop”, 1 action not done$/i);
  await reply().hover();
  assert.equal(await reply().locator('.msg-actions button', { hasText: 'Retry' }).getAttribute('title'), RETRY_AGAIN);
});

// The device says in its own words why it could not do a step (api/lib/paired.js resultFrom passes them on): the step
// shows them under its label as text, never as markup, also when drawn anew, and the model gets them after the name.
test('a step the device could not do shows the device\'s own words, as text', async () => {
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  const words = '<img src=x onerror="window.__wordsRan = 1"> 1600, 300 is outside the last screenshot (1456×819).';
  laptop.answer = () => ({ status: 'failed', decision: null, steps: [{ status: 'done' }, { status: 'failed', words }] });
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] }), member('left_click', { coordinate: [1600, 300] }), member('screenshot')] }, { text: 'Outside.' }]);
  const from = sent().length;
  await ask('click twice');
  assert.deepEqual(resultsOf(sent().slice(from)[1]).map(r => [r.content, !!r.is_error]), [['OK', false], [`Not done on “Laptop”: ${words}`, true], [LATER, true]]);
  const lines = () => reply().evaluate(m => ({ lines: [...m.querySelectorAll('.step.is-screen')].map(s => (s.querySelector('.cmd-exit') || {}).textContent || ''), imgs: m.querySelectorAll('.steps img').length }));
  for (const when of ['live', 'drawn anew']) {
    if (when === 'drawn anew') await drawnAnew();
    assert.deepEqual(await labelsNow(), ['Clicked on “Laptop”', 'Not done on “Laptop”', 'Not done on “Laptop”'], when);
    assert.deepEqual(await lines(), { lines: ['', words, 'Not done: an earlier action of this turn did not go through'], imgs: 0 }, when);
  }
  assert.equal(await page.evaluate(() => window.__wordsRan), undefined, 'the words ran nothing');
});

// The answer of /api/paired/wait that ends a job, cut in half on its way to the page (IMPROVE1 note 4): how 'cut' breaks
// its body off, how 'stop' holds it until the request's own Stop ends it, as a browser does with an answer that is still
// coming in (a batch's answer holds its screenshots, which take a while). Every other request goes as it is; null ends it.
// The answer the server sent is whole: the device did the job, and the server has its end.
const cutWait = how => page.evaluate(h => {
  window.__cutWait = h; window.__waitHalf = 0;
  if (window.__cutWrapped) return;
  window.__cutWrapped = true;
  const real = window.fetch;
  window.fetch = async (u, o) => {
    const cut = window.__cutWait;
    if (!cut || !/\/api\/paired\/wait$/.test(String(u))) return real(u, o);
    const res = await real(u, o), text = await res.text(), head = { status: res.status, headers: { 'content-type': 'application/json' } };
    if (!text.startsWith('{"done"')) return new Response(text, head);
    const signal = o && o.signal, half = new TextEncoder().encode(text.slice(0, text.length >> 1));
    window.__waitHalf++;
    return new Response(new ReadableStream({ start(c) {
      c.enqueue(half);
      if (cut === 'cut') setTimeout(() => c.error(new TypeError('network error')), 50);
      else if (signal) signal.addEventListener('abort', () => c.error(new DOMException('The operation was aborted.', 'AbortError')), { once: true });
    } }), head);
  };
}, how);
// A device that says it runs the batch, then answers it a moment later: the page waits for its answer with /wait.
const runningThen = (job, dev) => dev.state(job.id, 'running').then(() => sleep(200)).then(() => dev.screen(job, { decide: () => ({ result: 'allow', via: 'standing' }) }));

test('a Stop while the answer of a batch comes in says the steps were stopped on the device, and Retry warns that they run again', async t => {
  t.after(() => cutWait(null));
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  laptop.answer = runningThen;
  await cutWait('stop');
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] }), member('type', { text: 'abc' })] }, { text: 'Done.' }]);
  const jobs = laptop.jobs.length;
  await say('click and type');
  await page.waitForFunction(() => window.__waitHalf === 1, null, { timeout: 15000, polling: 50 });
  await sleep(100);
  await page.click('#send');                 // Stop, while the rest of the answer is on its way
  await ended();
  assert.equal(laptop.jobs.length - jobs, 1, 'the device had the batch');
  assert.deepEqual(await labelsNow(), ['Stopped on “Laptop”', 'Stopped on “Laptop”']);
  assert.equal(await headLine(), 'Stopped on the screen of “Laptop”');
  assert.deepEqual((await lastSteps()).map(st => [st.stopped, !!st.lost]), [[true, false], [true, false]]);
  await reply().hover();
  assert.equal(await reply().locator('.msg-actions button', { hasText: 'Retry' }).getAttribute('title'), RETRY_AGAIN);
});

test('a batch whose answer is cut off on its way may have been done: each step says the answer was lost, the line says so, and the model is told to look first', async t => {
  t.after(() => cutWait(null));
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  laptop.answer = runningThen;
  await cutWait('cut');
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] }), member('type', { text: 'abc' })] }, { text: 'I will look first.' }]);
  const from = sent().length;
  await ask('click and type');
  assert.deepEqual(await stepRows(), [{ label: 'Answer lost from “Laptop”', sub: 'at 5, 5' }, { label: 'Answer lost from “Laptop”', sub: '3 characters' }]);
  assert.deepEqual(await reply().locator('.step.is-screen .cmd-exit').allTextContents(),
    ['Sleutel lost the answer of the device, so these actions may have been done', 'Sleutel lost the answer of the device, so these actions may have been done']);
  assert.equal(await headLine(), 'May have used the screen of “Laptop”');
  assert.deepEqual(resultsOf(sent().slice(from)[1]).map(r => [r.content, !!r.is_error]), [
    ['Sleutel did not get the answer of the device “Laptop” (its answer came back cut off): these actions may have been done, in part or all, or not at all. Take a screenshot to see where things are before you do anything again.', true],
    [LATER, true]]);
  assert.deepEqual((await lastSteps()).map(st => [st.stopped, st.lost]), [[true, true], [true, true]]);
  await drawnAnew();
  assert.deepEqual(await labelsNow(), ['Answer lost from “Laptop”', 'Answer lost from “Laptop”'], 'as the chat keeps it');
  assert.equal(await headLine(), 'May have used the screen of “Laptop”');
  await reply().hover();
  assert.equal(await reply().locator('.msg-actions button', { hasText: 'Retry' }).getAttribute('title'), RETRY_AGAIN);
});


// The connection between the browser and the server breaks while the answer of a batch comes back on /api/paired/wait
// (a phone that changes networks): the device did the actions, the page got nothing. It knew the job, so every step says
// the answer was lost and the actions may have been done, and the model is told to look first.
test('a batch whose answer is lost when the connection to the server breaks may have been done: the rows, the line and the model say so', async t => {
  let broke = 0;
  const handler = async route => {
    const r = await route.fetch(), text = await r.text();
    if (text.startsWith('{"done"')) { broke++; return route.abort('connectionreset'); }
    return route.fulfill({ response: r, body: text });
  };
  await page.route('**/api/paired/wait', handler);
  t.after(() => page.unroute('**/api/paired/wait', handler));
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  laptop.answer = runningThen;
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] }), member('type', { text: 'abc' })] }, { text: 'I will look first.' }]);
  const from = sent().length, jobs = laptop.jobs.length;
  await ask('click and type');
  assert.equal(broke, 1);
  assert.equal(laptop.jobs.length - jobs, 1, 'the device had the batch');
  assert.deepEqual(await stepRows(), [{ label: 'Answer lost from “Laptop”', sub: 'at 5, 5' }, { label: 'Answer lost from “Laptop”', sub: '3 characters' }]);
  assert.equal(await headLine(), 'May have used the screen of “Laptop”');
  assert.deepEqual(resultsOf(sent().slice(from)[1]).map(r => [r.content, !!r.is_error])[0], [
    'Sleutel did not get the answer of the device “Laptop” (the connection to the Sleutel server broke): these actions may have been done, in part or all, or not at all. Take a screenshot to see where things are before you do anything again.', true]);
  await reply().hover();
  assert.equal(await reply().locator('.msg-actions button', { hasText: 'Retry' }).getAttribute('title'), RETRY_AGAIN);
});

// IMPROVE2 note 8 (recent-1): the connection breaks while the act of a batch is on its way. The server and the device
// had it, the page got no answer and knew no job: it is stopped there by the reference of the act, and every step says
// the answer was lost and the actions may have been done; the model is told so and to look first, never to try again.
test('a batch whose act gets no answer because its connection breaks may have been done: it is stopped by its reference, and the rows and the model say so', async t => {
  let broke = 0;
  const stops = [], refs = [];
  const onRequest = r => { const p = new URL(r.url()).pathname; if (p === '/api/paired/stop') stops.push(r.postDataJSON()); if (p === '/api/paired/act') refs.push(r.postDataJSON().ref); };
  page.on('request', onRequest);
  const handler = async route => { await route.fetch(); broke++; return route.abort('connectionreset'); };
  await page.route('**/api/paired/act', handler);
  t.after(() => { page.off('request', onRequest); return page.unroute('**/api/paired/act', handler); });
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  laptop.answer = runningThen;
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] }), member('type', { text: 'abc' })] }, { text: 'I will look first.' }]);
  const from = sent().length, jobs = laptop.jobs.length;
  await ask('click and type');
  assert.equal(broke, 1);
  assert.equal(laptop.jobs.length - jobs, 1, 'the device had the batch');
  assert.deepEqual(await stepRows(), [{ label: 'Answer lost from “Laptop”', sub: 'at 5, 5' }, { label: 'Answer lost from “Laptop”', sub: '3 characters' }]);
  assert.equal(await headLine(), 'May have used the screen of “Laptop”');
  const [heard] = resultsOf(sent().slice(from)[1]).map(r => [r.content, !!r.is_error]);
  assert.deepEqual(heard, ['Sleutel did not get the answer of the device “Laptop” (the connection broke while the command was being sent): these actions may have been done, in part or all, or not at all. Take a screenshot to see where things are before you do anything again.', true]);
  assert.doesNotMatch(heard[0], /Try again in a moment/);
  await until(() => stops.length, 'the /stop by the reference of the act');
  assert.deepEqual(stops, [{ jobs: [], refs: [refs[0]] }], 'stopped by the reference the act carried');
  assert.deepEqual((await lastSteps()).map(st => [st.stopped, st.lost]), [[true, true], [true, true]]);
});

// The device's own words are hidden of saved secrets in the line under the step as well as in what the model gets
// (as a command's refused-by-os words are): an app's name can hold a token, and the chat keeps the line. Saved secrets
// are only kept with encryption on (core/passwords.js canKeep): this test, the last of the file, turns it on.
test('the device\'s own words under a step have saved secrets hidden, as what the model gets', async () => {
  const TOKEN = ['zq', 'device', 'words', 'token', '4417'].join('-'), PASS = 'correct horse battery staple';
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 30000 });
  await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  await page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 10000 });
  await ui.sl(async v => { const P = await import('/app/core/passwords.js'); if (!P.putItems([{ kind: 'secret', name: 'DEVICE_TOKEN', pass: v, env: '*' }])) throw new Error('not kept'); }, TOKEN);
  await ui.use('anthropic', 'claude-sonnet-5');
  await newChat([laptop.id]);
  const words = `The window “deploy ${TOKEN}” took the keyboard.`, hidden = 'The window “deploy [secret DEVICE_TOKEN]” took the keyboard.';
  laptop.answer = () => ({ status: 'failed', decision: null, steps: [{ status: 'failed', words }] });
  rounds([{ tools: [member('left_click', { coordinate: [5, 5] })] }, { text: 'It did not go.' }]);
  const from = sent().length;
  await ask('click once');
  assert.deepEqual(resultsOf(sent().slice(from)[1]).map(r => [r.content, !!r.is_error]), [[`Not done on “Laptop”: ${hidden}`, true]]);
  const lines = () => reply().evaluate(m => [...m.querySelectorAll('.step.is-screen')].map(s => (s.querySelector('.cmd-exit') || {}).textContent || ''));
  for (const when of ['live', 'drawn anew']) {
    if (when === 'drawn anew') await drawnAnew();
    assert.deepEqual(await lines(), [hidden], when);
  }
  assert.equal(JSON.stringify(await chatNow()).includes(TOKEN), false, 'the chat keeps no saved secret');
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
