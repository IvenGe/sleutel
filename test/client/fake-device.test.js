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
