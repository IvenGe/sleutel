'use strict';
// Settings › Account for the owner of the site (OWNER_EMAIL, api/lib/owner.js and web/app/features/owner.js): the people
// who use the server, with what each spent on the site's Claude key this month, and a check of the server. The owner is
// the account of this file (stack({ owner: true })); a second account is planted in the data folder as the sign-in and
// the ledger leave one. Someone who is not the owner sees none of it, and the page never asks the owner's routes.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stack, open, done } = require('./lib');

const opened = [];
after(async () => { for (const x of opened.reverse()) await x.close().catch(() => {}); await done(); });
const FRIEND = 'friend@example.test';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const short = d => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
// An account as the sign-in makes it (users/<the first 32 hex of the sha256 of its address>/meta.json), seen on 28
// December 2026, with a ledger of this month on the site's key ($3.20 in 7 answers).
function plant(app, email, cost) {
  const dir = path.join(app.dataDir, 'users', crypto.createHash('sha256').update(email).digest('hex').slice(0, 32));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ email, createdAt: '2026-11-02T09:30:00.000Z', seenAt: '2026-12-28' }));
  fs.writeFileSync(path.join(dir, 'site-ledger.json'), JSON.stringify({ v: 1, months: { [new Date().toISOString().slice(0, 7)]: { cost, n: 7, by: {} } } }));
}
let owner = null;
async function ownerSite() {
  if (owner) return owner;
  const app = await stack({ owner: true, env: { SITE_ANTHROPIC_LIMIT: '20' } }); opened.push({ close: () => app.stop() });
  plant(app, FRIEND, 3.2e6);
  return (owner = app);
}
// The Account page of Settings, open, with its boxes filled.
async function account(ui) {
  await ui.sl(() => window.__sl.openSettingsTab('account'));
  await ui.page.waitForFunction(() => document.getElementById('settings').open && document.querySelector('#tab-account.is-on'), null, { timeout: 20000 });
}
const people = ui => ui.page.evaluate(() => [...document.querySelectorAll('#setOwner [role=table] .pn-row')].map(r => ({
  name: r.querySelector('.pn-main b').textContent, detail: (r.querySelector('.pn-main span') || {}).textContent || '', col: r.querySelector('.pn-col').textContent })));
const checks = ui => ui.page.evaluate(() => [...document.querySelectorAll('#setOwner section[aria-labelledby="ss-ownerHealth"] .set-row')].map(r => ({
  name: r.querySelector('.set-row-name').textContent, line: (r.querySelector('.set-row-desc') || {}).textContent || '', badge: (r.querySelector('.badge') || {}).textContent || '' })));

test('the owner sees People and Server check in Settings › Account', async () => {
  const app = await ownerSite(), ui = await open(app); opened.push(ui);
  await account(ui);
  await ui.page.waitForSelector('#ss-ownerPeople', { state: 'visible', timeout: 20000 });
  const month = MONTHS[new Date().getUTCMonth()];
  assert.equal(await ui.page.locator('#setOwner section[aria-labelledby="ss-ownerPeople"] .set-section-desc').innerText(),
    `What each person used of Claude on this site in ${month} (UTC), and what they keep on the server.`);
  const rows = await people(ui);
  assert.deepEqual(rows.map(r => [r.name, r.col]), [[FRIEND, '$3.20 of $20.00'], [`${app.email} (you)`, '$0.00 of $20.00']], 'the one who spent most first');
  assert.match(rows[0].detail, /^Last here 28 Dec 2026 · (\d+ kB on the server|size being counted)$/);
  assert.match(rows[1].detail, new RegExp(`^Last here ${short(new Date())} · (\\d+ kB on the server|size being counted)`));
  // A screen reader reads the list as a table named by its heading, with a header row and a row per person.
  const table = ui.page.getByRole('table', { name: /^People/ });
  assert.equal(await table.count(), 1);
  assert.equal(await table.getByRole('row').count(), 3);
  assert.deepEqual((await checks(ui)).map(c => c.name), ['Claude on this site', 'Sandbox computer', 'Free disk', 'Data', 'Nightly copy', 'Versions']);
  const by = Object.fromEntries((await checks(ui)).map(c => [c.name, c]));
  assert.match(by['Claude on this site'].line, /^(Works; last answer .+\.|No answer from Claude through this server since the API started\.) Limit \$20\.00 a month per person\.$/);
  assert.match(by['Sandbox computer'].line, /^(\d+ images?; \d+ sandbox(es)? running\.|The runner does not answer\.|Not installed on this server\.)$/);
  assert.match(by['Free disk'].line, /^\d+(\.\d)? (GB|MB|kB) free of \d+(\.\d)? (GB|MB|kB)\.$/);
  assert.match(by.Data.line, /^(\d+(\.\d)? (GB|MB|kB) in the data folder|Being counted)\.$/);
  assert.equal(by['Nightly copy'].line, 'Not set up on this server.');
  assert.match(by.Versions.line, /^API running since \d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}; no Sleutel client\.$/);
  for (const c of Object.values(by)) assert.ok(['OK', 'Check'].includes(c.badge), JSON.stringify(c));
  // Each check reads as its name, its line and its badge, in that order.
  const said = await ui.page.locator('#setOwner .set-row').filter({ hasText: 'Nightly copy' }).innerText();
  assert.match(said.replace(/\s+/g, ' '), /^Nightly copy Not set up on this server\. (OK|Check)$/);
  assert.deepEqual(ui.errors, []);
});

test('the same rows fit a phone', async () => {
  const app = await ownerSite(), ui = await open(app, { viewport: { width: 390, height: 844 } }); opened.push(ui);
  await account(ui);
  await ui.page.waitForSelector('#ss-ownerHealth', { state: 'visible', timeout: 20000 });
  const wide = await ui.page.evaluate(() => {
    const box = document.getElementById('settings').getBoundingClientRect(), out = [];
    for (const n of document.querySelectorAll('#setOwner, #setOwner *')) {
      const r = n.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (r.left < box.left - 0.5 || r.right > box.right + 0.5) out.push(`${n.tagName}.${n.className} ${Math.round(r.left)}-${Math.round(r.right)}`);
    }
    const body = document.getElementById('setBody');
    if (body.scrollWidth > body.clientWidth + 1) out.push(`the page scrolls sideways: ${body.scrollWidth} > ${body.clientWidth}`);
    return out;
  });
  assert.deepEqual(wide, [], 'nothing is wider than the dialog');
  // Readable: the words of a row are of a size to read, and what was spent stands under the name, not over it.
  const row = await ui.page.evaluate(() => {
    const r = document.querySelector('#setOwner [role=table] .pn-row'), name = r.querySelector('.pn-main b'), col = r.querySelector('.pn-col');
    const size = n => parseFloat(getComputedStyle(n).fontSize);
    return { name: name.textContent, col: col.textContent, sizes: [size(name), size(col)], under: col.getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 1 };
  });
  assert.deepEqual([row.name, row.col, row.under], [FRIEND, '$3.20 of $20.00', true]);
  assert.ok(row.sizes.every(s => s >= 12), JSON.stringify(row.sizes));
  assert.deepEqual(ui.errors, []);
});

test('Check again draws the check anew and the focus stays on it', async () => {
  const app = await ownerSite(), ui = await open(app); opened.push(ui);
  const asked = [];
  ui.page.on('request', r => { if (new URL(r.url()).pathname === '/api/owner/health') asked.push(r.url()); });
  await account(ui);
  await ui.page.waitForSelector('#ownerAgain', { state: 'visible', timeout: 20000 });
  assert.equal(await ui.page.locator('#ownerAgain').innerText(), 'Check again');
  const before = asked.length;
  await ui.page.evaluate(() => { window.__oldCheck = document.getElementById('ss-ownerHealth'); document.getElementById('ownerAgain').focus(); });
  await ui.page.keyboard.press('Enter');
  await ui.page.waitForFunction(() => document.getElementById('ss-ownerHealth') && document.getElementById('ss-ownerHealth') !== window.__oldCheck && document.activeElement
    && document.activeElement.id === 'ownerAgain', null, { timeout: 20000 });
  assert.equal(asked.length, before + 1, 'the server is asked again');
  assert.equal((await checks(ui)).length, 6, 'all six checks, drawn anew');
  await ui.page.waitForTimeout(300);
  assert.equal(await ui.page.evaluate(() => document.activeElement && document.activeElement.id), 'ownerAgain', 'and the focus stays there');
  assert.deepEqual(ui.errors, []);
});

test('someone who is not the owner sees no such rows, and the page never asks the owner routes', async () => {
  const app = await stack({ env: { SITE_ANTHROPIC_LIMIT: '20' } }); opened.push({ close: () => app.stop() });
  plant(app, FRIEND, 3.2e6);
  const ui = await open(app); opened.push(ui);
  const asked = [];
  ui.page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/owner/')) asked.push(r.url()); });
  await account(ui);
  await ui.page.waitForSelector('#acctField', { state: 'visible', timeout: 20000 });
  await ui.page.waitForTimeout(1000);
  assert.equal(await ui.page.locator('#ss-ownerPeople, #ss-ownerHealth').filter({ visible: true }).count(), 0);
  assert.equal(await ui.page.getByText(FRIEND).count(), 0, 'nothing of the other account');
  assert.deepEqual(asked, []);
  assert.deepEqual(ui.errors, []);
});
