'use strict';
// The sandbox computer, from the page down to a real container. These tests need a sandbox runner:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:8788 SLEUTEL_RUNNER_TOKEN=... node --test test/ui/sandbox.test.js
// Without those two settings they are skipped.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

const skip = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
let app, ui;
before(async () => { if (skip) return; app = await stack(); ui = await open(app); });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

test('the computer is switched on from the + menu and runs a command', { skip }, async () => {
  await ui.page.click('#attach'); await ui.page.waitForSelector('.menu');
  await ui.page.click('.menu button:has-text("Computer")'); await ui.page.waitForSelector('.menu-head');
  await ui.page.click('.menu button:has-text("Default")');
  assert.match(await ui.page.locator('#modes').innerText(), /Computer/);
  await ui.say('run: echo hello-from-the-test > /workspace/out/hi.txt; echo written; id -u');
  const text = await ui.reply(/Result:/, 180000);
  assert.match(text, /written/);
  assert.doesNotMatch(text, /Result:[\s\S]*\b0\b\s*$/, 'commands do not run as root');
});

test('a file the command made can be downloaded', { skip }, async () => {
  const [dl] = await Promise.all([ui.page.waitForEvent('download', { timeout: 20000 }), ui.page.click('.sbx-files button')]);
  assert.equal(dl.suggestedFilename(), 'hi.txt');
  assert.equal(require('fs').readFileSync(await dl.path(), 'utf8'), 'hello-from-the-test\n');
});

test('the page logged no errors', { skip }, () => { assert.deepEqual(ui.errors, []); });

/* ---- the terminal of a chat (after the test of the page's errors: these requests fail on purpose) ---- */
const NGINX = '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>';
const TERM_IN = '#panel .term-in input';
// The terminal of the open chat, in its sandbox of the default environment.
async function chatTerminal() {
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.on = true; sl.S.sandbox.env = ''; sl.saveSettings(); sl.openTerminal(null, sl.current()); });
  await ui.page.waitForSelector(TERM_IN);
}
// Types a command, waits until it ended (Run is back), and gives what the terminal printed after its '$ ' line.
async function typeIn(command) {
  const head = `$ ${command}\n`;
  await ui.page.fill(TERM_IN, command); await ui.page.press(TERM_IN, 'Enter');
  await ui.page.waitForFunction(h => { const t = document.querySelector('#pnBody .term-out').textContent, b = document.querySelector('#panel .term-in button');
    return t.includes(h) && b.textContent === 'Run' && !document.querySelector('#panel .term-state').textContent; }, head, { timeout: 120000, polling: 100 });
  return ui.page.evaluate(h => { const t = document.querySelector('#pnBody .term-out').textContent; return t.slice(t.lastIndexOf(h) + h.length); }, head);
}
const closePanel = () => ui.page.evaluate(() => { const d = document.getElementById('panel'); if (d.open) d.close(); });

// IMPROVE2 note 10 (errors-4): what the terminal says when the Sleutel server cannot be reached, never the browser's
// 'Failed to fetch' or 'HTTP 502': an answer lost to a broken connection or to a page of nginx may have run.
test('the terminal says the answer of the sandbox was lost, or that the Sleutel server could not be reached', { skip }, async () => {
  const page = ui.page;
  await chatTerminal();
  try {
    // The request reaches the sandbox, which runs the command; the browser hears only that the connection was reset.
    await page.route('**/api/sandbox/run', async r => { await r.fetch(); await r.abort('connectionreset'); });
    assert.equal(await typeIn('touch /workspace/one'), '[Sleutel lost the answer of the sandbox (the connection to the Sleutel server broke), so this command may have run]\n');
    await page.unroute('**/api/sandbox/run');
    await page.route('**/api/sandbox/run', r => r.fulfill({ status: 502, contentType: 'text/html', body: NGINX }));
    assert.equal(await typeIn('touch /workspace/two'), '[Sleutel lost the answer of the sandbox (the Sleutel server answered 502 instead), so this command may have run]\n');
    await page.unroute('**/api/sandbox/run');
    // Offline when it went: nothing left the device.
    await ui.ctx.setOffline(true);
    assert.equal(await typeIn('touch /workspace/three'), '[the Sleutel server could not be reached]\n');
    await ui.ctx.setOffline(false);
    assert.doesNotMatch(await page.textContent('#pnBody .term-out'), /Failed to fetch|HTTP \d+/);
    // And with the server there again, it runs.
    assert.equal(await typeIn('echo back'), 'back\n');
  } finally { await ui.ctx.setOffline(false); await page.unroute('**/api/sandbox/run').catch(() => {}); await closePanel(); }
});
