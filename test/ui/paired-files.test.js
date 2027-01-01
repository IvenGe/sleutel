'use strict';
// The files of a paired device in a chat: the model lists, reads and writes files in the folders the person chose on
// the device, and the files it writes in <folder>/Sleutel out are listed under the reply, each downloaded through the
// server when it is pressed (web/app/paired/files.js, sandbox/tool.js, chat/formats, ui/steps.js; design device-control
// 4.6, 5.2, build step P11). The device is a pretend Sleutel client (test/helpers/fake-device.js) that answers files
// jobs from a made-up folder tree of its own (dev.tree), as clients/protocol/PROTOCOL.md (Files) says: it runs nothing
// and touches no disk. The model is the mock (test/mock/server.js). The sandbox next to a device is played by
// page.route, so no runner is used:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/paired-files.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { stack, open, done, sleep, aheadClock } = require('./lib');
const { fakeDevice } = require('../helpers/fake-device');

const STATUS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'unit', 'fixtures', 'sandbox-hint-status.txt'), 'utf8'));
const DENY = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'clients', 'protocol', 'files-deny.json'), 'utf8'));
let app, ui, page, clock, dir, script = null;
const devices = [];
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-paired-files-'));
  clock = aheadClock(dir);
  app = await stack({ clientVersion: '0.4.0', clock });
  ui = await open(app); page = ui.page;
  await page.route('**/api/sandbox/**', route => {
    const what = new URL(route.request().url()).pathname.split('/').pop();
    if (what === 'status') return route.fulfill({ json: STATUS });
    if (what === 'run') return route.fulfill({ json: { stdout: 'from the sandbox\n', stderr: '', exit: 0, ms: 5, gen: 'g1', up: 'u1', files: [] } });
    return route.fulfill({ json: { ok: true } });
  });
  app.model.script(req => req.stream && script ? script(req) : null);
  await ui.sl(async () => { const sl = window.__sl; sl.S.autoTitle = false; sl.S.sandbox.on = true; sl.saveSettings(); sl.renderModes(); await sl.sbxLoad(true); });
});
after(async () => {
  for (const d of devices) await d.stop().catch(() => {});
  if (ui) await ui.close(); if (app) await app.stop(); await done();
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  script = null;
  for (const d of devices) { d.answer = ANSWER; d.tree = tree(); }
  if (!page) return;
  await page.evaluate(() => { const send = document.getElementById('send'); if (send.getAttribute('aria-label') === 'Stop reply') send.click(); });
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
  await ui.sl(() => { const S = window.__sl.S; S.mask.on = false; S.sandbox.on = true; S.webSearch = false; S.research = false; S.connectors = []; window.__sl.saveSettings(); });
  await ui.use('anthropic', 'claude-sonnet-5');
});

/* ---- the API and the devices ---- */
async function api(method, route, body) {
  const r = await fetch(`http://127.0.0.1:${app.apiPort}/api${route}`, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function until(fn, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(50); }
}
// A computer whose Files asks, with two folders the person chose there, as the client reports it (never their paths).
const FILES = { terms: { commands: 'ask', screen: 'off', input: 'off', files: 'ask' }, paused: false, locked: false, shell: 'bash', workdir: '~/Sleutel', can: ['commands', 'files'], folders: ['Documents', 'Projects'] };
const NO_FILES = { terms: { commands: 'ask', screen: 'off', input: 'off', files: 'off' }, paused: false, locked: false, shell: 'bash', workdir: '~/Sleutel', can: ['commands', 'files'], folders: ['Documents'] };
// The made-up folders of the device, as each test starts them (a folder is an object, a file a string or a Buffer).
const BIG = 'a line of the long log\n'.repeat(100000);                 // 2.3 MB of text: more than one read brings
const tree = () => ({ Documents: { 'notes.md': '# Notes\nbuy milk\n', 'big.log': BIG, 'Sleutel out': {} }, Projects: { site: { 'index.html': '<p>hi</p>\n' } } });
// What a device answers when the test says nothing else: a command ran, and a files job is allowed without asking (a
// standing grant on the device), its files then done on its made-up tree.
const ANSWER = (job, dev) => job.act.do === 'files' ? dev.files(job, { decide: () => ({ result: 'allow', via: 'standing' }) })
  : { status: 'done', decision: 'once', output: { text: `ran ${job.act.command}\n`, exit: 0, ms: 12 } };
async function paired({ name, report = FILES }) {
  const d = fakeDevice({ url: app.url, name, os: 'linux', osText: 'Ubuntu 24.04', client: '0.4.0', can: ['commands', 'files'], report: JSON.parse(JSON.stringify(report)) });
  devices.push(d);
  d.answer = ANSWER; d.tree = tree();
  const code = (await api('POST', '/paired/code', {})).json.code;
  assert.equal((await d.pair(code)).status, 200);
  assert.equal((await api('POST', '/paired/confirm', { id: d.id })).status, 200);
  listen(d);
  await until(async () => (await api('GET', '/paired')).json.devices.some(x => x.id === d.id && x.online), `${name} online`);
  await ui.sl(() => window.__sl.ensureDevices({ fresh: true }));
  return d;
}
const listen = d => d.start({ answer: (job, dev) => d.answer(job, dev), onCancel: () => ({ status: 'stopped', decision: null }) });
// The device reports itself anew: its poll starts again at once and carries the new report (a waiting poll would only
// end with a job, or after 50 s), and the page reads the list of devices again.
async function reports(d, change) {
  change(d.report);
  await d.stop(); listen(d);
  await until(async () => { const x = (await api('GET', '/paired')).json.devices.find(v => v.id === d.id); return x && x.report && x.report.terms.files === d.report.terms.files; }, 'the new report');
  await ui.sl(() => window.__sl.ensureDevices({ fresh: true }));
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
const rounds = list => { const left = list.slice(); script = req => req.results.length || left.length === list.length ? left.shift() || null : null; };
const files = input => ({ name: 'device_files', input });
const run = (command, computer) => ({ name: 'run_command', input: { command, timeout_seconds: 60, ...(computer === undefined ? {} : { computer }) } });
const results = () => sent().pop().results;
const chatNow = () => ui.sl(() => JSON.parse(JSON.stringify(window.__sl.current())));
const fileSteps = async () => (await chatNow()).messages.slice(-1)[0].steps.filter(s => s.t === 'files');
const stepRows = () => reply().evaluate(m => [...m.querySelectorAll('.step.is-files')].map(s => ({ label: (s.querySelector('.step-row .step-label') || {}).textContent, sub: (s.querySelector('.step-row .step-sub') || {}).textContent || '' })));
const headLine = () => reply().locator('.steps-head .step-label').evaluate(n => n.firstChild.textContent.trim());
const newChat = async keys => {
  await page.click('#newChat');
  await ui.sl(list => { const sl = window.__sl; for (const k of sl.computersOf(null)) sl.switchComputer(null, k, false); for (const k of list) sl.switchComputer(null, k, true); }, keys);
};
const button = (name, within = page) => within.getByRole('button', { name, exact: true });
const question = () => reply().locator('.cmd-ask').last();
const toast = re => page.waitForFunction(([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags], { timeout: 15000, polling: 50 });
const gate = () => { let open; const p = new Promise(r => { open = r; }); return { p, open }; };
const lastJob = d => d.jobs[d.jobs.length - 1];

let laptop, desk;
test('device_files is offered only while the device reports Files not Off, in each format that offers run_command, with the folders in its text', async () => {
  laptop = await paired({ name: 'Laptop' });
  desk = await paired({ name: 'Desk', report: NO_FILES });
  for (const [service, model] of [['anthropic', 'claude-sonnet-5'], ['openai', 'gpt-6-sol'], ['deepseek', 'deepseek-flash']]) {
    await ui.use(service, model);
    await newChat([laptop.id]);
    let from = sent().length;
    await ask('say: hello');
    let req = sent().slice(from).pop();
    assert.deepEqual(names(req).filter(n => ['run_command', 'device_files'].includes(n)), ['run_command', 'device_files'], `${service}: both tools`);
    const tool = (req.body.tools || []).find(t => (t.name || (t.function && t.function.name)) === 'device_files');
    const schema = tool.input_schema || tool.parameters || (tool.function && tool.function.parameters);
    assert.deepEqual(schema.properties.action.enum, ['list', 'read', 'write']);
    assert.match(tool.description || tool.function.description, /in the folders the user chose for Sleutel there: “Documents” and “Projects”/);
    assert.ok(told(req).includes('- With the device_files tool you can list, read and write files on “Laptop”, only in the folders the user chose there: “Documents” and “Projects”. '
      + 'Put files the user should get in “Sleutel out” inside one of them (as “Sleutel out/report.md”): they appear under your reply, where the user can download them.'), `${service}: the text names the folders`);
    // Files Off on the device: the same formats get run_command only, and the text names no folders.
    await newChat([desk.id]);
    from = sent().length;
    await ask('say: hello');
    req = sent().slice(from).pop();
    assert.deepEqual(names(req).filter(n => ['run_command', 'device_files'].includes(n)), ['run_command'], `${service}: Files off`);
    assert.doesNotMatch(told(req), /device_files/);
  }
  // A device that turns Files off is no longer offered its files in the next reply; turned on again, it is.
  await ui.use('anthropic', 'claude-sonnet-5');
  await reports(laptop, r => { r.terms.files = 'off'; });
  await newChat([laptop.id]);
  let from = sent().length;
  await ask('say: hello');
  assert.ok(!names(sent().slice(from).pop()).includes('device_files'));
  await reports(laptop, r => { r.terms.files = 'ask'; });
  await newChat([laptop.id]);
  from = sent().length;
  await ask('say: hello');
  assert.ok(names(sent().slice(from).pop()).includes('device_files'));
});

test('a list and a read: the device\'s answer goes to the model in words, a read stops at 2 MB, and the steps show the files job', async () => {
  await newChat([laptop.id]);
  rounds([{ tools: [files({ action: 'list', folder: 'Documents', path: '' }), files({ action: 'read', folder: 'Documents', path: 'notes.md' })] }]);
  const jobs = laptop.jobs.length;
  await ask('what is in my documents?');
  // The two calls of one round are one job on the device, in the protocol's shape.
  assert.deepEqual(laptop.jobs.slice(jobs).map(j => j.act), [{ do: 'files', items: [{ op: 'list', folder: 'Documents', path: '' }, { op: 'read', folder: 'Documents', path: 'notes.md' }] }]);
  const [listed, read] = results();
  assert.equal(listed, 'Documents on “Laptop”: 1 folder, 2 files.\nSleutel out/\nbig.log (2.3 MB)\nnotes.md (17 bytes)');
  assert.equal(read, '“notes.md” in Documents on “Laptop” (17 bytes):\n--- file ---\n# Notes\nbuy milk\n\n--- end of file ---');
  assert.deepEqual(await stepRows(), [{ label: 'Listed Documents on “Laptop”', sub: 'Documents' }, { label: 'Read “notes.md” on “Laptop”', sub: 'Documents › notes.md' }]);
  assert.equal(await headLine(), 'Listed 1 folder and read 1 file on “Laptop”');
  // A file larger than a read brings: its first 2 MB, and the model is told how much more there is.
  rounds([{ tools: [files({ action: 'read', folder: 'Documents', path: 'big.log' })] }]);
  await ask('read the log');
  const [log] = results();
  const text = log.split('\n--- file ---\n')[1].split('\n--- end of file ---')[0];
  assert.equal(Buffer.byteLength(text), 2 * 1024 * 1024, 'the text of the read is the first 2 MB');
  assert.ok(BIG.startsWith(text));
  assert.match(log, /\n\(The file goes on for 203 KB more; this is its first part\.\)$/);
  const [st] = await fileSteps();
  assert.equal(st.note, 'Only its first part came: 203 KB more is on the device');
  assert.ok(st.output.length <= 8200, 'the step keeps only a part of what it shows');
  // A file or folder that is not there, and a folder the person did not choose, are said in words.
  rounds([{ tools: [files({ action: 'read', folder: 'Documents', path: 'gone.txt' }), files({ action: 'list', folder: 'Downloads', path: '' })] }]);
  await ask('read two more');
  assert.deepEqual(results(), ['Not done: there is no “gone.txt” in Documents on “Laptop”.', 'Not done: “Downloads” is no folder the user chose on “Laptop”. The folders there are “Documents” and “Projects”.']);
});

test('a write from text and one from a file attached to the chat; a write into a dot folder is refused in words; the files of Sleutel out are listed under the reply and download', async () => {
  await newChat([laptop.id]);
  const csv = Buffer.from('name,qty\nmilk,2\n');
  await page.setInputFiles('#file', { name: 'plan.csv', mimeType: 'text/csv', buffer: csv });
  await page.locator('#chips .chip', { hasText: 'plan.csv' }).waitFor();
  rounds([{ tools: [
    files({ action: 'write', folder: 'Documents', path: 'Sleutel out/report.md', text: '# Report\n' }),
    files({ action: 'write', folder: 'Documents', path: 'Sleutel out/plan.csv', attachment: 'plan.csv' }),
    files({ action: 'write', folder: 'Documents', path: '.ssh/config', text: 'Host *\n' })] }]);
  const jobs = laptop.jobs.length;
  await ask('write the report and the plan');
  const [job] = laptop.jobs.slice(jobs);
  assert.deepEqual(job.act.items.map(i => [i.op, i.path, i.text, i.attachment && i.attachment.name]), [['write', 'Sleutel out/report.md', '# Report\n', undefined],
    ['write', 'Sleutel out/plan.csv', undefined, 'plan.csv'], ['write', '.ssh/config', 'Host *\n', undefined]]);
  assert.equal(job.act.items[1].attachment.data, csv.toString('base64'), 'the attached file goes with its bytes');
  assert.equal(laptop.tree.Documents['Sleutel out']['report.md'], '# Report\n');
  assert.deepEqual(laptop.tree.Documents['Sleutel out']['plan.csv'], csv);
  assert.ok(!laptop.tree.Documents['.ssh'], 'nothing was written in the dot folder');
  const dot = DENY.rules.find(r => r.id === 'dot');
  const [a, b, c] = results();
  assert.equal(a, 'Wrote “report.md” (9 bytes) in Documents › Sleutel out on “Laptop”. The user can download it under your reply.');
  assert.equal(b, 'Wrote “plan.csv” (16 bytes) in Documents › Sleutel out on “Laptop”. The user can download it under your reply.');
  assert.equal(c, `Not done: Sleutel never writes “.ssh/config” on “Laptop”: ${dot.why} Write the file somewhere else in the folder, as in “Sleutel out”.`, 'the device\'s own words say why');
  assert.deepEqual((await stepRows()).map(r => r.label), ['Wrote “report.md” on “Laptop”', 'Wrote “plan.csv” on “Laptop”', 'Not done on “Laptop”']);
  assert.equal(await headLine(), 'Wrote 2 files on “Laptop”, 1 not done');
  // Under the reply: From “Laptop”: with a button per file of Sleutel out, its name and size.
  const line = reply().locator('.sbx-files', { hasText: 'From “Laptop”:' });
  assert.deepEqual(await line.locator('button').allInnerTexts(), ['report.md (9 bytes)', 'plan.csv (16 bytes)']);
  assert.deepEqual((await chatNow()).messages.slice(-1)[0].deviceFiles, { [laptop.id]: { name: 'Laptop', files: [
    { folder: 'Documents', path: 'Sleutel out/report.md', size: 9 }, { folder: 'Documents', path: 'Sleutel out/plan.csv', size: 16 }] } }, 'the reply keeps names and sizes, never the bytes');
  // A press asks the device again, as a read for the browser, and the file comes through the server with its name.
  const before = laptop.jobs.length;
  const [got] = await Promise.all([page.waitForEvent('download'), line.locator('button', { hasText: 'report.md' }).click()]);
  assert.equal(got.suggestedFilename(), 'report.md');
  assert.equal(fs.readFileSync(await got.path(), 'utf8'), '# Report\n');
  assert.deepEqual(laptop.jobs.slice(before).map(j => [j.act, j.from, j.to, j.tainted]), [[{ do: 'files', op: 'read', folder: 'Documents', path: 'Sleutel out/report.md', for: 'download' }, 'model', '', []]]);
  await toast(/^“report\.md” came from “Laptop”\.$/);
  // After a reload the listing is still there, and downloads again.
  const id = (await chatNow()).id;
  await ui.reload();
  await ui.sl(i => window.__sl.openChat(i), id);
  const again = page.locator('.msg-assistant').last().locator('.sbx-files', { hasText: 'From “Laptop”:' });
  const [second] = await Promise.all([page.waitForEvent('download'), again.locator('button', { hasText: 'plan.csv' }).click()]);
  assert.equal(second.suggestedFilename(), 'plan.csv');
  assert.deepEqual(fs.readFileSync(await second.path()), csv);
});

test('a download the device refuses, or of a file that is gone there, says why in words and gives no file', async () => {
  await newChat([laptop.id]);
  rounds([{ tools: [files({ action: 'write', folder: 'Documents', path: 'Sleutel out/summary.txt', text: 'short\n' })] }]);
  await ask('write the summary');
  const line = reply().locator('.sbx-files', { hasText: 'From “Laptop”:' });
  // The person says No on the device.
  laptop.answer = (job, dev) => job.act.for === 'download' ? dev.files(job, { decide: () => ({ result: 'ask' }), answer: 'denied' }) : ANSWER(job, dev);
  let downloads = 0; const count = () => { downloads++; }; page.on('download', count);
  await line.locator('button', { hasText: 'summary.txt' }).click();
  await toast(/^“summary\.txt” did not come from “Laptop”: you did not allow it on the device\.$/);
  assert.match(lastJob(laptop).act.path, /summary\.txt$/);
  assert.equal(laptop.questions.slice(-1)[0].files[0], 'Sleutel wants to send “summary.txt” (6 bytes) in Documents › Sleutel out to your browser.');
  // The file was removed there in the meantime. Changed on purpose for P11's checks: the Go and Kotlin clients send
  // not-found without words, as the fake device now does, so the page says it in its own words.
  laptop.answer = ANSWER;
  delete laptop.tree.Documents['Sleutel out']['summary.txt'];
  await line.locator('button', { hasText: 'summary.txt' }).click();
  await toast(/^“summary\.txt” did not come from “Laptop”: it is no longer there\.$/);
  // Files turned off there: said so.
  laptop.answer = job => (job.act.do === 'files' ? { status: 'refused', decision: null, reason: 'off' } : ANSWER(job));
  await line.locator('button', { hasText: 'summary.txt' }).click();
  await toast(/^“summary\.txt” did not come from “Laptop”: Files is off on that device\.$/);
  await sleep(300);
  page.off('download', count);
  assert.equal(downloads, 0, 'no file came');
});

test('a picture read in Documents is listed under the reply and downloads through the device; a text there is refused by the device in its words', async () => {
  await newChat([laptop.id]);
  const { png } = require('../helpers/fake-device');
  const pic = Buffer.from(png(4, 3), 'base64');
  laptop.tree.Documents['photo.png'] = pic;
  rounds([{ tools: [files({ action: 'read', folder: 'Documents', path: 'photo.png' })] }]);
  await ask('look at my photo');
  const [said] = results();
  assert.equal(said, `“photo.png” in Documents on “Laptop” is not text (image/png, ${pic.length} bytes); its bytes are not given to you. The user can download it under your reply.`);
  assert.ok(!JSON.stringify(sent().slice(-1)[0].body).includes(pic.toString('base64')), 'nothing of its bytes went to the AI');
  const line = reply().locator('.sbx-files', { hasText: 'From “Laptop”:' });
  assert.deepEqual(await line.locator('button').allInnerTexts(), [`photo.png (${pic.length} bytes)`]);
  assert.deepEqual((await chatNow()).messages.slice(-1)[0].deviceFiles, { [laptop.id]: { name: 'Laptop', files: [{ folder: 'Documents', path: 'photo.png', size: pic.length, read: true }] } });
  const before = laptop.jobs.length;
  const [got] = await Promise.all([page.waitForEvent('download'), line.locator('button', { hasText: 'photo.png' }).click()]);
  assert.equal(got.suggestedFilename(), 'photo.png');
  assert.deepEqual(fs.readFileSync(await got.path()), pic);
  assert.deepEqual(laptop.jobs.slice(before).map(j => j.act), [{ do: 'files', op: 'read', folder: 'Documents', path: 'photo.png', for: 'download' }]);
  // The server takes the download of any file in a folder; the device sends a text only from Sleutel out, and says so.
  let no = (await api('POST', '/paired/download', { device: laptop.id, chat: { id: 'c', title: '' }, to: '', folder: 'Documents', path: 'notes.md' })).json;
  while (!no.done) no = (await api('POST', '/paired/wait', { job: no.job, state: no.state })).json;
  assert.deepEqual([no.done.status, no.done.reason, no.done.words], ['refused', 'not-in-folders', 'Sleutel sends to your browser only the files in “Sleutel out” and files that are not text.']);
});

test('under the privacy mask the real value a path was put back to goes to the service masked, in the answer of a write and of a refusal', async () => {
  await newChat([laptop.id]);
  await ui.sl(() => { const sl = window.__sl; sl.S.mask.on = true; sl.saveSettings(); sl.renderModes(); });
  const address = ['anna', 'example.test'].join('@');
  let ph = '';
  script = req => {
    if (req.results.length) return null;
    ph = (/⟦[A-Z]+-\d+⟧/.exec(req.said || '') || [''])[0];
    return { tools: [files({ action: 'write', folder: 'Documents', path: `Sleutel out/${ph}.md`, text: 'hello\n' }),
      files({ action: 'read', folder: 'Documents', path: `${ph}.txt` }), files({ action: 'read', folder: `${ph}`, path: 'a.txt' })] };
  };
  const mark = sent().length, jobs = laptop.jobs.length;
  await ask(`make a note called ${address}`);
  assert.ok(ph, 'the address went to the service as a placeholder');
  const [job] = laptop.jobs.slice(jobs);
  assert.deepEqual(job.act.items.map(i => i.path), [`Sleutel out/${address}.md`, `${address}.txt`], 'the device got the real names');
  const [wrote, gone, folder] = results();
  assert.equal(wrote, `Wrote “${ph}.md” (6 bytes) in Documents › Sleutel out on “Laptop”. The user can download it under your reply.`);
  assert.match(gone, new RegExp(`^Not done: .*${ph.replace(/[[\]⟦⟧]/g, '\\$&')}\\.txt`));
  assert.match(folder, /^Not done: /);
  assert.doesNotMatch(JSON.stringify(sent().slice(mark).map(r => r.body)), /anna@example\.test/, 'the real address never went to the service');
});

test('a private chat: its files job and its download carry no title, and the server keeps no bytes', async () => {
  await newChat([laptop.id]);
  await ask('say: a first message');
  await ui.sl(() => { const sl = window.__sl, c = sl.current(); c.private = true; c.title = 'Something only I know'; sl.saveChats(); });
  rounds([{ tools: [files({ action: 'write', folder: 'Projects', path: 'Sleutel out/idea.md', text: 'an idea\n' })] }]);
  const jobs = laptop.jobs.length;
  await ask('keep my idea');
  const [job] = laptop.jobs.slice(jobs);
  assert.deepEqual([job.act.op, job.chat.title, job.private], ['write', 'A private chat', true]);
  const line = reply().locator('.sbx-files', { hasText: 'From “Laptop”:' });
  const [got] = await Promise.all([page.waitForEvent('download'), line.locator('button', { hasText: 'idea.md' }).click()]);
  assert.equal(fs.readFileSync(await got.path(), 'utf8'), 'an idea\n');
  const dl = lastJob(laptop);
  assert.deepEqual([dl.act.for, dl.chat.title, dl.private], ['download', 'A private chat', true]);
  // The server's folders hold nothing of the file: not its text, not its name.
  const all = []; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else all.push(f); } };
  walk(app.dataDir);
  assert.ok(!all.some(f => { try { const t = fs.readFileSync(f, 'utf8'); return t.includes('an idea') || t.includes('idea.md'); } catch { return false; } }), 'no file on the server\'s disk holds the file');
});

test('a chat that read a file of one device: a job on another device says tainted files, and a standing grant there asks instead of running', async () => {
  const g = gate();
  desk.answer = async (job, dev) => {
    if (!job.tainted.length) return { status: 'done', decision: 'standing', output: { text: `ran ${job.act.command}\n`, exit: 0, ms: 3 } };
    await dev.state(job.id, 'asking'); await g.p;
    return { status: 'done', decision: 'once', output: { text: `ran ${job.act.command} after asking\n`, exit: 0, ms: 3 } };
  };
  await newChat([laptop.id, desk.id]);
  // A job on the device whose file was read is not tainted by it, and nothing is asked for it.
  rounds([{ tools: [files({ action: 'read', folder: 'Documents', path: 'notes.md', computer: 'Laptop' })] }, { tools: [run('ls', 'Laptop')] }]);
  const laptopJobs = laptop.jobs.length;
  await ask('read my notes, then look there');
  assert.deepEqual(laptop.jobs.slice(laptopJobs).map(j => [j.act.do, j.act.command || j.act.path, j.tainted]), [['files', 'notes.md', []], ['run', 'ls', []]]);
  // A job on another device says files: the page asks first (the chat read from a device), then the device asks too.
  await newChat([laptop.id, desk.id]);
  rounds([{ tools: [files({ action: 'read', folder: 'Documents', path: 'notes.md', computer: 'Laptop' })] }, { tools: [run('ls', 'Desk')] }]);
  const deskJobs = desk.jobs.length;
  await say('read my notes, then look on the desk');
  await question().waitFor({ timeout: 30000 });
  assert.match(await question().locator('span').first().innerText(), /^Sleutel asks first, because this command runs on “Desk” \(your own computer\) after this chat read from your own device “Laptop”/);
  await button('Run', question()).click();
  await until(() => desk.jobs.length > deskJobs, 'the job on Desk');
  assert.deepEqual(desk.jobs.slice(deskJobs).map(j => [j.act.command, j.tainted]), [['ls', ['files']]]);
  await page.waitForFunction(() => [...document.querySelectorAll('.msg-assistant:last-of-type .step-label')].some(n => /Waiting for your OK on “Desk”/.test(n.textContent)), null, { timeout: 15000, polling: 50 });
  g.open();
  await ended();
  assert.equal(sent().pop().results[0], 'exit code: 0\n--- output (stdout and stderr) ---\nran ls after asking\n');
  // The step of the read is kept as read from that device: later replies count it (paired/run.js tainted).
  const steps = (await chatNow()).messages.slice(-1)[0].steps;
  assert.ok(steps.some(s => s.t === 'files' && s.read === true && s.computer === laptop.id));
});

test('several devices with files: the call names its device, and a name that is none of them is refused in words', async () => {
  await reports(desk, r => { r.terms.files = 'ask'; r.folders = ['Work']; });
  desk.tree = { Work: { 'todo.txt': 'call\n' } };
  desk.answer = ANSWER;
  await newChat([laptop.id, desk.id]);
  rounds([{ tools: [files({ action: 'read', folder: 'Work', path: 'todo.txt', computer: 'Desk' }), files({ action: 'list', folder: 'Documents', path: '', computer: 'Tablet' })] }]);
  const from = sent().length;
  await ask('my todo');
  const req = sent().slice(from)[0], tool = req.body.tools.find(t => t.name === 'device_files');
  assert.deepEqual(tool.input_schema.properties.computer.enum, ['Laptop', 'Desk']);
  assert.ok(told(req).includes('files on “Desk”, only in the folders the user chose there: “Work”.'));
  const [todo, none] = results();
  assert.equal(todo, '“todo.txt” in Work on “Desk” (5 bytes):\n--- file ---\ncall\n\n--- end of file ---');
  assert.equal(none, 'Not done: “Tablet” is no device whose files this reply offers. Use one of: “Laptop”, “Desk”.');
  await reports(desk, r => { r.terms.files = 'off'; r.folders = ['Documents']; });
});

test('the device asks: the step waits for the OK there, and a No there is said as not done', async () => {
  await newChat([laptop.id]);
  const g = gate();
  laptop.answer = (job, dev) => job.act.do === 'files' ? dev.files(job, { decide: () => ({ result: 'ask' }), answer: 'denied', gate: g.p }) : ANSWER(job, dev);
  rounds([{ tools: [files({ action: 'write', folder: 'Documents', path: 'Sleutel out/a.txt', text: 'a' })] }]);
  await say('write a');
  await page.waitForFunction(() => [...document.querySelectorAll('.msg-assistant:last-of-type .step-label')].some(n => /Waiting for your OK on “Laptop”/.test(n.textContent)), null, { timeout: 15000, polling: 50 });
  assert.equal(laptop.questions.slice(-1)[0].files[0], 'Sleutel wants to write “a.txt” (1 byte) in Documents › Sleutel out.');
  g.open();
  await ended();
  assert.equal(results()[0], 'The user did not allow this on the device “Laptop”. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.');
  assert.deepEqual((await stepRows()).map(r => r.label), ['Not allowed on “Laptop”']);
  assert.equal(await reply().locator('.sbx-files', { hasText: 'From “Laptop”:' }).count(), 0, 'nothing was written, so nothing is listed');
});

// The reach question counts what earlier replies read (README: "Both count what the whole chat read, earlier replies
// too"): a file read on one device in one reply, then a command on another device in the next reply. The page learns
// what earlier replies read from core/computers.js seenBefore, which counts commands and screens only; the line that
// makes it count a read of device_files is a merge line of this step (core/computers.js is not this package's).
test('a file read on one device in an earlier reply makes a command on another device ask in the page', async () => {
  desk.answer = ANSWER;
  await newChat([laptop.id, desk.id]);
  rounds([{ tools: [files({ action: 'read', folder: 'Documents', path: 'notes.md', computer: 'Laptop' })] }]);
  await ask('read my notes');
  rounds([{ tools: [run('ls', 'Desk')] }]);
  const deskJobs = desk.jobs.length;
  await say('now look on the desk');
  await question().waitFor({ timeout: 15000 });
  assert.match(await question().locator('span').first().innerText(), /^Sleutel asks first, because this command runs on “Desk” \(your own computer\) after this chat read from your own device “Laptop”/);
  await button('Run', question()).click();
  await ended();
  assert.deepEqual(desk.jobs.slice(deskJobs).map(j => [j.act.command, j.tainted]), [['ls', ['files']]], 'the job says files, not device: the chat read a file there, not an output');
});

// IMPROVE3 part 4 fix round (recent-1): the sign-in to this site ran out when a file of Sleutel out is pressed. The ask
// of the device (/api/paired/download) or the fetch of its bytes (/api/paired/fetch) answered by the sign-in page says
// to sign in again in another tab, in one sentence with one full stop, never 'the Sleutel server answered 0'.
test('a download while signed out of this site says to sign in again in another tab, with one full stop', async () => {
  await newChat([laptop.id]);
  laptop.answer = ANSWER;
  rounds([{ tools: [files({ action: 'write', folder: 'Documents', path: 'Sleutel out/late.txt', text: 'late\n' })] }]);
  await ask('write the late note');
  const line = reply().locator('.sbx-files', { hasText: 'From “Laptop”:' });
  const signIn = r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login' }, body: '' });
  for (const route of ['**/api/paired/download', '**/api/paired/fetch']) {
    await page.route(route, signIn);
    try {
      await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
      await line.locator('button', { hasText: 'late.txt' }).click();
      await toast(/^“late\.txt” did not come from “Laptop”: You are signed out of this site\. Open this site in another tab to sign in again\.$/);
    } finally { await page.unroute(route, signIn); }
  }
});
