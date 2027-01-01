'use strict';
// The page on the calendar of someone in Brussels, where the clocks change twice a year, while the server runs in UTC:
// the days it counts and the days in the names of the files it gives, at the moments where that calendar and the one of
// UTC part (the first hour after midnight, New Year's Day) or where a day has 23 or 25 hours (the nights the clocks
// change). The page's clock is set with page.clock, so each test runs the same on any day. With a Sleutel of its own
// (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/calendar.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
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

/* ================= the names of the files ================= */

// At 00:30 on New Year's Day in Brussels it is still 31 December in UTC. The files the page gives are named after the
// day of the device, as the passwords export (features/vault-formats.js exportName) and the README of the backup name it.
// Seen failing before the cure: sleutel-chats-2026-12-31.json and sleutel-backup-2026-12-31.zip, with a README that
// says 'made on 1 January 2027'.
test('just after midnight on New Year\'s Day, the files are named after the new day, as their contents say', async () => {
  await page.clock.setFixedTime(new Date('2027-01-01T00:30:00+01:00'));
  assert.equal(await ui.sl(async () => (await import('/app/features/vault-formats.js')).exportName('csv')), 'sleutel-passwords-2027-01-01.csv');
  // Export chats.
  const [chats] = await Promise.all([page.waitForEvent('download'), ui.sl(async () => (await import('/app/ui/backup.js')).exportChats())]);
  assert.equal(chats.suggestedFilename(), 'sleutel-chats-2027-01-01.json');
  // Download everything, and the day its README names.
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await page.click('#backupBtn'); await page.waitForSelector('#editor[open]');
  const got = page.waitForEvent('download', { timeout: 180000 });
  await page.click('#edSave');
  const zip = await got;
  assert.equal(zip.suggestedFilename(), 'sleutel-backup-2027-01-01.zip');
  const readme = await page.evaluate(async b64 => (await window.JSZip.loadAsync(b64, { base64: true })).file('README.txt').async('string'), fs.readFileSync(await zip.path()).toString('base64'));
  assert.ok(readme.includes('A backup of Sleutel, made on 1 January 2027.'), readme);
  await closeAll();
  // What this browser kept of another address, downloaded from the question about it (ui/syncstate.js).
  const other = 'other@example.test';
  await ui.sl(other => {
    const at = Date.now();
    localStorage.setItem(`sleutel.u.${other}.chats.v1`, JSON.stringify([{ id: 'kept-of-other-1', title: 'Kept of another address', pinned: false, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'not on the server' }] }] }]));
  }, other);
  await ui.sl(async other => (await import('/app/core/events.js')).emit('accounts-kept', [{ acct: other, n: 1, readable: true }]), other);
  await page.waitForFunction(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Changes of another account');
  const [kept] = await Promise.all([page.waitForEvent('download'), page.click('#cfAlt')]);
  assert.equal(kept.suggestedFilename(), 'sleutel-chats-other-example.test-2027-01-01.json');
  await page.waitForFunction(() => document.getElementById('confirm').open);
  await page.click('#cfNo');
  await ui.sl(other => localStorage.removeItem(`sleutel.u.${other}.chats.v1`), other);
});

/* ================= the sync line ================= */

// The engine keeps that an older page was used with the account for a day (core/sync.js): seen at 16:00 yesterday and
// read at 15:00 today, a bare '16:00' reads as later today. A time of another day says its day. The state the line is
// drawn from is the engine's, with the moment of that older page put in it. Seen failing before the cure: 'at 16:00.'
test('the sync line gives the day of a time that was not today', async () => {
  await page.clock.setFixedTime(new Date('2027-01-10T15:00:00+01:00'));          // Sunday 15:00 in Brussels
  await ui.sl(() => window.__sl.openSettingsTab('account'));
  await page.waitForSelector('#syncState');
  const detail = whenSeen => ui.sl(async seen => {
    const { SYNC } = await import('/app/core/sync.js'), { paintSyncState } = await import('/app/ui/syncstate.js'), own = SYNC.status;
    SYNC.status = () => ({ ...own(), oldSeen: seen });
    try { paintSyncState(); return document.getElementById('syncDetail').textContent; } finally { SYNC.status = own; paintSyncState(); }
  }, whenSeen);
  assert.match(await detail(Date.parse('2027-01-09T16:00:00+01:00')), /An older version of the page was used with this account at Sat 16:00\./);
  assert.match(await detail(Date.parse('2027-01-10T09:30:00+01:00')), /An older version of the page was used with this account at 09:30\./);      // today: the time alone
  await closeAll();
});

/* ================= the day a model is told ================= */

// With Save tokens on, a model on this computer decides who answers, and is told which day it is (chat/router.js): the
// day of the device, as the person means 'today'. Seen failing before the cure: 'Today is 2026-12-31.' at 00:30 on New
// Year's Day in Brussels.
test('the local model that routes a question is told the day of the device', async () => {
  await page.clock.setFixedTime(new Date('2027-01-01T00:30:00+01:00'));
  const was = await ui.sl(() => JSON.stringify(window.__sl.S));
  try {
    await ui.use('local', 'local-test-model');
    await ui.use('anthropic', 'claude-sonnet-5');
    await ui.sl(() => { const S = window.__sl.S; S.saveTokens = true; S.autoTitle = false; window.__sl.saveSettings(); });
    await page.click('#newChat');
    const sys = r => ((r.body.messages || []).find(m => m.role === 'system') || {}).content || '', router = r => /^You are the router/.test(sys(r));
    app.model.script(r => router(r) ? { text: JSON.stringify({ model: 'local-test-model', web: false, reason: 'a simple fact' }) } : r.provider === 'local' && r.stream ? { text: 'Local says: it is New Year.' } : null);
    app.model.requests.length = 0;
    await ui.say('What day is it today?');
    await ui.reply(/Local says: it is New Year\./);
    const asked = app.model.requests.filter(router);
    assert.equal(asked.length, 1);
    assert.match(asked[0].said, /^Today is 2027-01-01\.\n\n/);
  } finally {
    app.model.script(null);
    await ui.sl(was => { const sl = window.__sl; Object.keys(sl.S).forEach(k => delete sl.S[k]); Object.assign(sl.S, JSON.parse(was)); sl.saveSettings(); }, was);
  }
});

// The failures the tests made themselves are the only messages allowed: none.
test('the page logged no errors', () => {
  assert.deepEqual(ui.errors, []);
});
