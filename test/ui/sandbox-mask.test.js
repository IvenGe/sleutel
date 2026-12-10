'use strict';
// The privacy mask and the sandbox computer (sandbox/tool.js, features/python.js runFiles): what the mask keeps from the
// service (pictures, PDFs without readable text, files that are not text) stays out of the sandbox too, as a command
// could print it back to the model; the model is told which files, and why. These tests need a sandbox runner:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sandbox-mask.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

const skip = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
let app, ui, page;
const runs = [];      // what the page asked the sandbox on the server to run
before(async () => {
  if (skip) return;
  app = await stack(); ui = await open(app); page = ui.page;
  page.on('request', r => { if (/\/api\/sandbox\/run$/.test(r.url())) runs.push(r.postDataJSON()); });
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = true; S.sandbox.approve = 'never'; S.autoTitle = false; window.__sl.saveSettings(); window.__sl.renderModes(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const sent = () => app.model.requests.filter(r => r.stream);
const results = () => sent().pop().results;                       // what the model got back from the last round of commands
const ok = out => `exit code: 0\n--- stdout ---\n${out}\n--- stderr ---\n`;
// Sends a message and waits until its reply has ended, however it ended.
async function ask(text) {
  const n = await page.locator('.msg-assistant').count();
  await ui.say(text);
  await page.waitForFunction(k => document.querySelectorAll('.msg-assistant').length > k, n, { polling: 50 });
  await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot, #thread .waiting'), null, { timeout: 90000, polling: 50 });
}
const notes = () => page.locator('.msg-assistant').last().locator('.cmd-note').allTextContents();
const maskIs = on => page.waitForFunction(v => !!window.__sl.S.mask.on === v, on);

test('with the mask on, a picture attached to the chat is not in the sandbox, and the result says why', { skip }, async () => {
  await page.click('#newChat');
  // The mask, from the + menu.
  await page.click('#attach');
  await page.locator('.menu button', { hasText: 'Privacy mask' }).first().click();
  await page.locator('.menu button', { hasText: 'Hide names, companies' }).click();
  await page.keyboard.press('Escape');
  await maskIs(true);
  try {
    await page.setInputFiles('#file', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('first line\n') }, { name: 'dot.png', mimeType: 'image/png', buffer: PNG }]);
    await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 2);
    await ask('run: ls /workspace/data');
    assert.deepEqual(runs.pop().files.map(f => f.name), ['notes.txt']);
    assert.deepEqual(results(), ['Note: dot.png is not in /workspace/data. It is not in the sandbox because of the privacy mask, which cannot mask pictures, PDFs without readable text or files that are not text.\n'
      + ok('notes.txt\n')]);
    assert.deepEqual(await notes(), ['Not in the sandbox because of the privacy mask: dot.png']);
    // Said once: the next command of the chat is not told again.
    await ask('run: ls /workspace/data | wc -l');
    assert.deepEqual(results(), [ok('1\n')]);
    assert.deepEqual(await notes(), []);
  } finally {
    await page.getByRole('button', { name: 'Turn off Privacy mask', exact: true }).click();
    await maskIs(false);
  }
  // With the mask off the picture goes along with the next command.
  await ask('run: ls /workspace/data');
  assert.deepEqual(runs.pop().files.map(f => f.name), ['dot.png']);
  assert.deepEqual(results(), [ok('dot.png\nnotes.txt\n')]);
});

test('the page logged no errors', { skip }, () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
