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
  // In one go, so that no sync with the server comes in between.
  const r = await page.evaluate(() => {
    const sl = window.__sl, S = sl.S, set = Storage.prototype.setItem, key = Object.keys(localStorage).find(n => n.endsWith('settings.v1'));
    const name = () => JSON.parse(localStorage.getItem(key)).name, was = S.name, out = {};
    Storage.prototype.setItem = function (k, v) { if (/settings\.v1$/.test(k)) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); };
    try { S.name = 'Ada while full'; out.full = sl.saveSettings(); out.oldNameStays = name() === was; } finally { Storage.prototype.setItem = set; }
    out.room = sl.saveSettings(); out.roomName = name();
    // The vault of a later package keeps its passwords in the settings; without encryption they never reach storage.
    S.passwords = [{ id: 'p1', name: 'Made-up site', password: 'not-a-real-one' }]; sl.saveSettings();
    out.storedPasswords = 'passwords' in JSON.parse(localStorage.getItem(key)); out.heldPasswords = S.passwords.length;
    delete S.passwords; S.name = was; sl.saveSettings();
    return out;
  });
  assert.deepEqual(r, { full: false, oldNameStays: true, room: true, roomName: 'Ada while full', storedPasswords: false, heldPasswords: 1 });
});

// The element that has the focus, by its id or, without one, its name.
const focused = () => page.evaluate(() => { const a = document.activeElement; return a ? a.id || a.getAttribute('aria-label') || a.tagName : null; });

test('closing Settings gives the focus back to what opened it, or to the message box when that is gone', async () => {
  await page.click('#openSettings'); await page.waitForSelector('#settings[open]');
  await page.click('#setClose'); await page.waitForFunction(() => !document.querySelector('#settings').open);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'openSettings');
  // Opened from a line of the + menu, which is gone once Settings is open: the message box gets the focus.
  await page.click('#attach'); await page.waitForSelector('.menu');
  await page.locator('.menu button', { hasText: 'Settings' }).click(); await page.waitForSelector('#settings[open]');
  await page.click('#setClose'); await page.waitForFunction(() => !document.querySelector('#settings').open);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input');
  assert.equal(await focused(), 'input');
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: (net::ERR_CONNECTION_REFUSED|net::ERR_FAILED|the server responded with a status of 40[01] )/.test(e)), []); });
