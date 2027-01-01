'use strict';
// The pretend client of test/helpers/fake-device.js against a real API (api/server.js on a data folder of this test,
// DEV_EMAIL): it pairs with a code from the page, answers a job as its script says, and goes offline when it stops
// polling. The browser tests of paired devices (P2, P3) lean on it; this test keeps it honest.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { startApi, call, makeClock } = require('../helpers/api-proc');
const { fakeDevice } = require('../helpers/fake-device');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 10000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(30); }
}

test('a fake device pairs, answers a job as its script says, and goes offline when it stops', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-fake-device-'));
  const clock = makeClock(dir);
  clock.set(Date.now());
  const app = await startApi({ dir: path.join(dir, 'data'), clock });
  const dev = fakeDevice({ url: app.url, name: 'Laptop', osText: 'Ubuntu 24.04' });
  t.after(async () => { await dev.stop(); await app.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

  const code = (await call(app, 'POST', '/api/paired/code', {})).json;
  const paired = await dev.pair(code.code);
  assert.equal(paired.status, 200, JSON.stringify(paired.body));
  assert.match(dev.id, /^pd-[0-9a-z]{16}$/);
  const pending = (await call(app, 'POST', '/api/paired/pending', { code: code.code })).json.device;
  assert.deepEqual([pending.id, pending.name, pending.osText, pending.check], [dev.id, 'Laptop', 'Ubuntu 24.04', dev.check], 'the page sees the device and its check code');
  assert.equal((await call(app, 'POST', '/api/paired/confirm', { id: dev.id })).status, 200);

  dev.start({ answer: async (job, d) => {
    await d.state(job.id, 'asking');
    return job.act.command === 'git push' ? { status: 'denied' } : { status: 'done', decision: 'once', output: { text: 'ran: ' + job.act.command, exit: 0, ms: 4 } };
  } });
  await until(async () => (await call(app, 'GET', '/api/paired')).json.devices.find(d => d.id === dev.id && d.online), 'the device online');

  const act = async command => {
    const r = await call(app, 'POST', '/api/paired/act', { device: dev.id, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'model', to: 'Anthropic', tainted: ['web'], job: { do: 'run', command } });
    let { done, job, state } = r.json;
    while (!done) { const w = await call(app, 'POST', '/api/paired/wait', { job, state }); done = w.json.done; state = w.json.state || state; }
    return done;
  };
  assert.deepEqual(await act('git status'), { status: 'done', decision: 'once', output: { text: 'ran: git status', exit: 0, ms: 4 } });
  assert.deepEqual((await act('git push')).status, 'denied');
  const job = dev.jobs.find(j => j.act.command === 'git status');
  assert.deepEqual([job.chat.title, job.from, job.to, job.tainted], ['Plan the trip', 'model', 'Anthropic', ['web']], 'the device got the job as the page sent it');
  assert.ok(dev.results.every(r => r.status === 200), 'every answer was taken');

  // It stops polling; 70 seconds later it is offline, and a job for it ends so at once.
  await dev.stop();
  await sleep(500); // the server hears its open poll close
  clock.set(Date.now() + 71e3);
  const list = (await call(app, 'GET', '/api/paired')).json.devices.find(d => d.id === dev.id);
  assert.equal(list.online, false);
  const offline = await act('ls');
  assert.equal(offline.status, 'offline', JSON.stringify(offline));
  assert.equal(dev.jobs.filter(j => j.act.command === 'ls').length, 0, 'nothing was sent to it');
});

// Files (P11): the fake device answers files jobs from a made-up tree of its own, as PROTOCOL.md (Files) says, through the
// real relay; a file it wrote in Sleutel out comes back through a download, which it asks about as one, and the file
// reaches the page once.
test('a fake device lists, reads and writes in its made-up folders, refuses a dot folder, and its file downloads through the relay', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-fake-device-files-'));
  const clock = makeClock(dir);
  clock.set(Date.now());
  const app = await startApi({ dir: path.join(dir, 'data'), clock });
  const report = { terms: { commands: 'off', screen: 'off', input: 'off', files: 'ask' }, paused: false, locked: false, shell: 'bash', workdir: '~/Sleutel', can: ['commands', 'files'], folders: ['Documents'] };
  const dev = fakeDevice({ url: app.url, name: 'Laptop', can: ['commands', 'files'], report });
  dev.tree = { Documents: { 'notes.md': 'made-up notes\n', Projects: { 'plan.md': 'a plan' } } };
  t.after(async () => { await dev.stop(); await app.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const code = (await call(app, 'POST', '/api/paired/code', {})).json;
  assert.equal((await dev.pair(code.code)).status, 200);
  assert.equal((await call(app, 'POST', '/api/paired/confirm', { id: dev.id })).status, 200);
  dev.start({ answer: (job, d) => d.files(job, { decide: () => ({ result: 'ask' }), answer: 'once' }) });
  const seen = await until(async () => (await call(app, 'GET', '/api/paired')).json.devices.find(d => d.id === dev.id && d.online && d.report.folders), 'the device online with its folders');
  assert.deepEqual([seen.report.terms.files, seen.report.folders], ['ask', ['Documents']], 'the page hears the names of its folders');
  const chat = { id: 'chat-1', title: 'Plan the trip' };
  const settle = async r => { let { done, job, state } = r.json; while (!done) { const w = await call(app, 'POST', '/api/paired/wait', { job, state }); done = w.json.done; state = w.json.state || state; } return { done, job }; };
  const act = async job => settle(await call(app, 'POST', '/api/paired/act', { device: dev.id, chat, from: 'model', to: 'Anthropic', tainted: [], job }));

  const { done } = await act({ do: 'files', items: [{ op: 'list', folder: 'Documents', path: '' }, { op: 'read', folder: 'Documents', path: 'notes.md' },
    { op: 'write', folder: 'Documents', path: 'Sleutel out/report.md', text: '# Report\n' }, { op: 'write', folder: 'Documents', path: '.ssh/authorized_keys', text: 'x' }] });
  assert.equal(done.status, 'done');
  assert.deepEqual(done.files[0].entries.map(e => [e.name, e.kind]), [['Projects', 'folder'], ['notes.md', 'file']]);
  assert.deepEqual([done.files[1].text, done.files[1].left], ['made-up notes\n', 0]);
  assert.deepEqual([done.files[2].status, done.files[2].size, done.files[2].replaced], ['done', 9, false]);
  assert.deepEqual([done.files[3].status, done.files[3].reason], ['refused', 'never-written']);
  assert.match(done.files[3].words, /^Names that start with a dot are settings/);
  assert.deepEqual(dev.questions.slice(-1)[0].files, ['Sleutel wants to list the folder Documents.', 'Sleutel wants to read “notes.md” in Documents.',
    'Sleutel wants to write “report.md” (9 bytes) in Documents › Sleutel out.'], 'one question for the three it took, in its own words; the dot folder was refused before');

  const dl = await settle(await call(app, 'POST', '/api/paired/download', { device: dev.id, chat, to: 'Anthropic', folder: 'Documents', path: 'Sleutel out/report.md' }));
  const jobId = dev.jobs.slice(-1)[0].id;
  assert.deepEqual(dl.done, { status: 'done', decision: 'once', file: { name: 'report.md', size: 9, type: 'text/markdown; charset=utf-8', job: jobId } });
  assert.equal(dev.questions.slice(-1)[0].files[0], 'Sleutel wants to send “report.md” (9 bytes) in Documents › Sleutel out to your browser.');
  const got = await call(app, 'POST', '/api/paired/fetch', { job: jobId });
  assert.deepEqual([got.status, got.text, got.headers['content-disposition'], got.headers['x-content-type-options']], [200, '# Report\n', 'attachment; filename="report.md"; filename*=UTF-8\'\'report.md', 'nosniff']);
  assert.equal((await call(app, 'POST', '/api/paired/fetch', { job: jobId })).status, 404, 'once');
});
