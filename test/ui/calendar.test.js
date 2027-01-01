'use strict';
// The page on the calendar of someone in Brussels, where the clocks change twice a year, while the server runs in UTC:
// the days it counts and the days in the names of the files it gives, at the moments where that calendar and the one of
// UTC part (the first hour after midnight, New Year's Day) or where a day has 23 or 25 hours (the nights the clocks
// change). The page's clock is set with page.clock, so each test runs the same on any day. With a Sleutel of its own
// (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/calendar.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app, { context: { timezoneId: 'Europe/Brussels', locale: 'en-GB' } }); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// n calendar days that end on the day last ('2027-03-30'), oldest first, as the page writes a day.
const span = (last, n) => Array.from({ length: n }, (_, k) => new Date(Date.parse(last + 'T00:00:00Z') - (n - 1 - k) * 864e5).toISOString().slice(0, 10));
const closeAll = () => ui.sl(() => { for (const id of ['editor', 'panel', 'settings', 'confirm']) { const d = document.getElementById(id); if (d && d.open) d.close(); } });

/* ================= Usage & costs ================= */

// Last 30 days: a bar for each of the 30 calendar days up to today, each day once, also when one of them had 23 or 25
// hours. Seen failing before the cure (the bars were 24 hours apart on the clock): at 00:30 on 30 March 2027 there was no
// bar for 28 March, the day the clocks went forward, and at 23:30 on 1 November 2027 there were two for 31 October.
test('Usage & costs draws each of the last 30 calendar days once, across the nights the clocks change', async () => {
  const had = await ui.sl(() => JSON.parse(JSON.stringify(window.__sl.S.spend)));
  try {
    for (const [at, today] of [['2027-03-30T00:30:00+02:00', '2027-03-30'], ['2027-11-01T23:30:00+01:00', '2027-11-01'], ['2027-03-29T14:00:00+02:00', '2027-03-29'], ['2027-10-31T12:00:00+01:00', '2027-10-31']]) {
      await page.clock.setFixedTime(new Date(at));
      // One request on each of the 45 calendar days up to today, as this device counts them.
      await ui.sl(() => {
        const S = window.__sl.S, now = new Date(), days = {}, two = n => String(n).padStart(2, '0');
        for (let k = 0; k < 45; k++) { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - k, 12); days[`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`] = { 'anthropic::claude-sonnet-5': { in: 1000, out: 100, n: 1 } }; }
        S.spend = { days, budget: 0 };
      });
      await ui.sl(() => window.__sl.openSettingsTab('usage'));
      await page.waitForSelector('#setUsage .bars i');
      await sleep(300);                                   // the second drawing, once the server's count came in
      const bars = await page.$$eval('#setUsage .bars i', is => is.map(i => [i.title.split(': ')[0], i.style.height]));
      assert.deepEqual(bars.map(([d]) => d), span(today, 30), `the days of the bars at ${at}`);
      assert.deepEqual([...new Set(bars.map(([, h]) => h))], ['100%'], `a day's use drawn once, at ${at}`);
      await closeAll();
    }
  } finally { await ui.sl(had => { window.__sl.S.spend = had; }, had); }
});

// The failures the tests made themselves are the only messages allowed: none.
test('the page logged no errors', () => {
  assert.deepEqual(ui.errors, []);
});
