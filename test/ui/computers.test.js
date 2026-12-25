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

test('the page logged no errors', { skip }, () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
