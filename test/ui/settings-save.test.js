'use strict';
// Settings saves every change the moment it is made (ui/settings-save.js), and the foot of the dialog says what was
// saved, with Undo; a key that was typed is saved by checking it. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/settings-save.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// The settings as this browser stores them.
const stored = () => page.evaluate(() => { const k = Object.keys(localStorage).find(n => n.endsWith('settings.v1')); return k ? JSON.parse(localStorage.getItem(k)) : null; });

test('when browser storage is full the settings are not kept and saving says so; without encryption passwords are never stored', async () => {
  const kept = await page.evaluate(() => {
    const sl = window.__sl, set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (/settings\.v1$/.test(k)) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); };
    try { sl.S.name = 'Ada while full'; return sl.saveSettings(); } finally { Storage.prototype.setItem = set; }
  });
  assert.equal(kept, false);
  assert.notEqual((await stored()).name, 'Ada while full');
  assert.equal(await page.evaluate(() => window.__sl.saveSettings()), true);
  assert.equal((await stored()).name, 'Ada while full');
  // The vault of a later package keeps its passwords in the settings; without encryption they never reach storage.
  await page.evaluate(() => { const S = window.__sl.S; S.passwords = [{ id: 'p1', name: 'Made-up site', password: 'not-a-real-one' }]; window.__sl.saveSettings(); });
  const s = await stored();
  assert.equal('passwords' in s, false); assert.equal(s.name, 'Ada while full');
  assert.equal(await page.evaluate(() => window.__sl.S.passwords.length), 1);      // what the page holds is left alone
  await page.evaluate(() => { const S = window.__sl.S; delete S.passwords; S.name = ''; window.__sl.saveSettings(); });
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: (net::ERR_CONNECTION_REFUSED|net::ERR_FAILED|the server responded with a status of 40[01] )/.test(e)), []); });
