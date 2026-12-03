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
