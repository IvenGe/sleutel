'use strict';
// Settings › Account for the owner of the site (OWNER_EMAIL, api/lib/owner.js and web/app/features/owner.js): the people
// who use the server, with what each spent on the site's Claude key this month, and a check of the server. The owner is
// the account of this file (stack({ owner: true })); a second account is planted in the data folder as the sign-in and
// the ledger leave one. Someone who is not the owner sees none of it, and the page never asks the owner's routes.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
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
  // No nightly copy here (whatever BACKUP_DIR the shell has): the tests of it below make their own.
  const app = await stack({ owner: true, env: { SITE_ANTHROPIC_LIMIT: '20', BACKUP_DIR: '' } }); opened.push({ close: () => app.stop() });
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

// A runner that answered, only not for every account within the five seconds of a round (many accounts, a slow Docker):
// it answers, and the row says that what runs could not all be counted, never '0 sandboxes running'. The health the
// page gets is the server's, with the runner as such a round leaves it.
test('the Sandbox computer row of a runner that could not count every account in time', async () => {
  const app = await ownerSite(), ui = await open(app); opened.push(ui);
  await ui.page.route('**/api/owner/health', async r => {
    const real = await r.fetch(), h = await real.json();
    await r.fulfill({ response: real, json: { ...h, runner: { set: true, reachable: true, images: ['base', 'dev'], running: null } } });
  });
  await account(ui);
  await ui.page.waitForSelector('#ss-ownerHealth', { state: 'visible', timeout: 20000 });
  const row = (await checks(ui)).find(c => c.name === 'Sandbox computer');
  assert.deepEqual([row.line, row.badge], ['2 images; the sandboxes that run could not all be counted in five seconds.', 'OK']);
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

// The nightly copy (api/lib/backup.js), each in a stack of its own with a folder for the copies of the test's own, outside
// the data folder, and BACKUP_HOUR=0: every moment of the day is past the hour, so the API copies at its start.
async function copySite(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-ui-copies-'));
  const app = await stack({ owner: true, env: { BACKUP_DIR: dir, BACKUP_HOUR: '0', ...env } });
  opened.push({ close: async () => { await app.stop(); fs.rmSync(dir, { recursive: true, force: true }); } });
  return { app, dir };
}
const utc = t => { const d = new Date(t); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`; };
async function nightlyRow(app) {
  const ui = await open(app); opened.push(ui);
  await account(ui);
  await ui.page.waitForSelector('#ss-ownerHealth', { state: 'visible', timeout: 20000 });
  const by = Object.fromEntries((await checks(ui)).map(c => [c.name, c]));
  assert.deepEqual(ui.errors, []);
  return by['Nightly copy'];
}

test('the Nightly copy row says when the last copy was made, and why the last one failed', async () => {
  const { app, dir } = await copySite({});
  const today = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, today, 'backup.json')); i++) await new Promise(r => setTimeout(r, 100));
  const made = JSON.parse(fs.readFileSync(path.join(dir, today, 'backup.json'), 'utf8'));
  const row = await nightlyRow(app);
  // At 00:00 UTC the next copy is in the coming night.
  assert.match(row.line, new RegExp(`^Last copy ${utc(made.at)} \\(\\d+(\\.\\d)? (GB|MB|kB)\\); 14 are kept\\. Next tonight at 00:00 UTC\\.$`));
  assert.equal(row.badge, 'OK');
  // A disk with less room than what the file store keeps free: the copy stops before it starts, and the row says so.
  const full = await copySite({ FILES_MIN_FREE_MB: String(1024 * 1024 * 1024) });
  for (let i = 0; i < 50 && !full.app.apiLog.join('').includes('nightly copy of the data stopped'); i++) await new Promise(r => setTimeout(r, 100));
  assert.match(full.app.apiLog.join(''), /the nightly copy of the data stopped \(disk\); the copies before it are kept/);
  const failed = await nightlyRow(full.app);
  assert.match(failed.line, /^The last copy stopped \d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} UTC: the disk was too full\.$/);
  assert.equal(failed.badge, 'Check');
  assert.deepEqual(fs.readdirSync(full.dir), [], 'no copy and no part of one');
  // A folder for the copies inside the data folder (a data folder of the test's own here): no copy, and the row says why.
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-ui-data-'));
  opened.push({ close: async () => fs.rmSync(data, { recursive: true, force: true }) });
  const inside = await copySite({ DATA_DIR: data, BACKUP_DIR: path.join(data, 'copies') });
  const none = await nightlyRow(inside.app);
  assert.deepEqual([none.line, none.badge], ['BACKUP_DIR is inside the data folder, so no copy is made.', 'Check']);
  assert.ok(!fs.existsSync(path.join(data, 'copies')));
});
