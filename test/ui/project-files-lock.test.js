'use strict';
// Project files (web/app/features/kb.js) when the account leaves this browser from the lock screen. While Sleutel is
// locked the projects cannot be read here, so the page does not know which files they list: as the page leaves it must not
// send the delete of a note it holds, since the file may be in a project again (another device's projects brought it
// back), and nothing would send its text up again. Seen failing before: Forget this device on the lock screen sent the
// delete of every note that was made, and a file that a project lists was gone from the server.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app;
before(async () => { app = await stack(); });
after(async () => { if (app) await app.stop(); await done(); });

const PASS = 'correct horse battery staple';
async function until(see, what, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
const serverIds = async () => (await (await fetch(app.url + 'api/kb', { cache: 'no-store' })).json()).docs.map(d => d.id);

test('Forget this device on the lock screen leaves on the server a file that a project lists', async () => {
  const ui = await open(app), page = ui.page;
  try {
    const id = await page.evaluate(async () => {
      const sl = window.__sl; sl.projects.push({ id: 'p-lock', name: 'Lease', instructions: '', kb: [] }); sl.saveProjects();
      const pr = sl.projects.find(p => p.id === 'p-lock');
      await sl.kbAdd(pr, [new File(['The lease of the flat, signed in March.'], 'lease.txt', { type: 'text/plain' })]);
      await sl.sync.push(); return pr.kb[0].id;
    });
    await until(async () => (await serverIds()).includes(id), 'the file on the server');
    // Encryption on, as test/ui/security.test.js turns it on.
    await page.evaluate(() => window.__sl.openSettingsTab('security'));
    await page.locator('#lockRow button', { hasText: 'Encrypt with a passphrase' }).click();
    await page.waitForSelector('#editor[open]');
    await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
    await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
    // A note that an earlier load of the page wrote for this file, which the project lists again.
    const key = await page.evaluate(async id => {
      const { LSK } = await import('/app/core/storage.js'); const k = LSK('kbGone');
      localStorage.setItem(k, JSON.stringify([{ id, at: Date.now() - 60000, made: true, tab: 'an-earlier-load' }])); return k;
    }, id);
    await page.evaluate(() => window.__sl.sync.push().catch(() => {}));
    await sleep(1500);
    assert.ok(await page.evaluate(k => localStorage.getItem(k), key), 'the note of the earlier load stays');
    assert.ok(await page.evaluate(id => window.__sl.projects.some(p => (p.kb || []).some(d => d.id === id)), id), 'the project lists the file');
    await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
    await page.waitForSelector('#unlock[open]');
    const deletes = [];
    page.on('request', r => { if (r.method() === 'DELETE' && r.url().includes('/api/kb/')) deletes.push(r.url()); });
    await page.click('#ulWipe'); await page.waitForSelector('#confirm[open]');
    const gone = page.waitForURL(/\/cdn-cgi\/access\/logout$/).catch(() => {});
    await page.click('#cfYes'); await gone;
    await sleep(2000);
    assert.deepEqual(deletes, [], 'no delete was sent');
    assert.ok((await serverIds()).includes(id), 'the file is still on the server');
  } finally { await ui.close(); }
});
