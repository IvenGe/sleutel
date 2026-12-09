'use strict';
// The start of the page: every module loads, main.js wires what the page needs, and nothing logs an error, on a
// computer and on a phone. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/start.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app;
before(async () => { app = await stack(); });
after(async () => { if (app) await app.stop(); await done(); });

// What the browser logs for a request that a pretend service refuses: not an error of the page.
const LOAD = /^Failed to load resource: (net::ERR_CONNECTION_REFUSED|net::ERR_FAILED|the server responded with a status of 40[01] )/;
// The ids that ui/events.js wires when the page loads: every one is there.
const WIRED = ['openSettings', 'keyHintBtn', 'setClose', 'setSave', 'exportBtn', 'importBtn', 'importFile', 'wipeBtn', 'pnClose', 'syncNow', 'signOut'];

test('the page starts without a page error and wires everything, on a computer and on a phone', async () => {
  for (const viewport of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) {
    const ui = await open(app, { viewport }), p = ui.page, phone = viewport.width < 800;
    try {
      assert.deepEqual(await p.evaluate(ids => ids.filter(id => !document.getElementById(id)), WIRED), [], 'ids that ui/events.js wires');
      const state = () => p.evaluate(() => {
        const d = document.getElementById('settings'), a = document.activeElement, on = document.querySelector('#setTabs .set-tab.is-on');
        return { open: d.open, list: d.classList.contains('is-index'), page: on ? on.id.replace(/^tab-/, '') : null, focus: a && a.id };
      });
      const closed = () => p.waitForFunction(() => !document.getElementById('settings').open);
      // The gear: General on a computer, the list of pages on a phone (where the gear is at the foot of the sidebar).
      if (phone) { await p.click('#openSide'); await p.waitForFunction(() => document.getElementById('side').getBoundingClientRect().left >= -0.5); }
      await p.click('#openSettings'); await p.waitForSelector('#settings[open]');
      assert.deepEqual(await state(), phone ? { open: true, list: true, page: null, focus: 'tab-general' } : { open: true, list: false, page: 'general', focus: 'tab-general' });
      // X closes it.
      await p.click('#setClose'); await closed();
      // The key hint opens Models & keys at the Anthropic key (it shows while no service is ready; here it is clicked
      // as it would be then).
      await p.evaluate(() => document.getElementById('keyHintBtn').click());
      await p.waitForFunction(() => document.activeElement && document.activeElement.id === 'key-anthropic');
      assert.deepEqual(await state(), { open: true, list: false, page: 'models', focus: 'key-anthropic' });
      if (phone) assert.equal(await p.textContent('#setTitle'), 'Models & keys');
      // Done closes it.
      await p.click('#setSave'); await closed();
      // The side panel closes with its own button.
      await p.evaluate(async () => { const { openPanel } = await import('/app/ui/panel.js'); openPanel('A panel', b => { b.textContent = 'Its body'; }); });
      await p.waitForSelector('#panel[open]');
      await p.click('#pnClose');
      await p.waitForFunction(() => !document.getElementById('panel').open);
      assert.deepEqual(ui.errors.filter(e => !LOAD.test(e)), [], phone ? 'on a phone' : 'on a computer');
    } finally { await ui.close(); }
  }
});
