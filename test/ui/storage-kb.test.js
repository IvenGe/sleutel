'use strict';
// Settings › Storage › On the server: what the project files take on the Sleutel server (GET /api/kb, IMPROVE4 step 1:
// their sizes on the disk, the quota of one person and the most files), and the files no project lists, to remove once
// they were sent more than 7 days ago (IMPROVE4, c2 and c1; a day before the fix round of step 6, which made the wait as
// long as the one of the files of a deleted chat, FILES_GRACE_DAYS: a device that has not synced since may still list
// such a file, and it never sends a file up again once it is on the server). Seen failing before: the page said nothing of what the project
// files take on the server, and a file left there by adding files that did not finish stayed for good, counted against
// the quota.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
beforeEach(async () => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.evaluate(() => {
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    const d = document.getElementById('settings'); if (d.open) d.close();
    document.getElementById('toast').textContent = '';
  });
});

/* ================= what the tests share ================= */

const DAY = 86400e3, MB = 1024 * 1024, GB = 1024 * MB;
const sizeOf = n => n >= GB ? `${(n / GB).toFixed(1)} GB` : n >= MB / 10 ? `${(n / MB).toFixed(1)} MB` : `${n > 0 ? Math.max(1, Math.round(n / 1024)) : 0} KB`;   // as features/storage-page.js writes it
async function until(see, what, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
const KB_LIST = /\/api\/kb(\?.*)?$/;
// What the server says of the project files, as the page asks for it.
const serverKb = async () => (await fetch(app.url + 'api/kb', { cache: 'no-store' })).json();
// A file left on the server by an adding that did not finish: its record there, and no project that lists it.
async function leftover(id, text = 'A page of notes that no project lists. '.repeat(40)) {
  const r = await fetch(app.url + 'api/kb/' + id, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-sleutel': '1' },
    body: JSON.stringify({ data: { id, projectId: 'p-elsewhere', name: id + '.txt', size: text.length, at: Date.now(), text } }) });
  assert.equal(r.status, 200);
}
// The record of a file on the server, last written days ago (its time on the disk, which GET /api/kb gives as at).
function age(id, days) {
  const users = path.join(app.dataDir, 'users'), u = fs.readdirSync(users).map(d => path.join(users, d)).find(d => fs.existsSync(path.join(d, 'kb', id + '.json')));
  const t = (Date.now() - days * DAY) / 1000; fs.utimesSync(path.join(u, 'kb', id + '.json'), t, t);
}
// A round of sync that ends well.
const roundOk = () => ui.sl(() => new Promise(ok => { import('/app/core/events.js').then(({ on }) => { const off = on('sync-state-changed', s => { if (s === 'ok') { if (typeof off === 'function') off(); ok(); } }); window.__sl.sync.push(); }); }));
// Settings › Storage, once the server's part is drawn, and its rows: [name, second line, status line].
const SERVER = '#setStorage section:has(> .set-section-head #ss-storServer)';
// The page as drawn before is taken out first: only the part drawn now is read.
async function storage() {
  await page.evaluate(() => { document.getElementById('setStorage').textContent = ''; });
  await ui.sl(() => window.__sl.openSettingsTab('storage'));
  await page.waitForFunction(sel => { const s = document.querySelector(sel); return !!s && !/Asking the Sleutel server|Counting the project files/.test(s.textContent); }, SERVER, { timeout: 20000 });
}
const serverRows = () => page.evaluate(sel => [...document.querySelectorAll(`${sel} .set-row`)].map(r => [r.querySelector('.set-row-name').textContent,
  (r.querySelector('.set-row-desc') || {}).textContent || '', (r.querySelector('.key-status') || {}).textContent || '']), SERVER);
const rowOf = async name => (await serverRows()).find(([n]) => n === name);
async function question() {
  await page.waitForSelector('#confirm[open]');
  return page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
}
const toastIs = (text, ms = 20000) => page.waitForFunction(t => document.getElementById('toast').textContent === t, text, { timeout: ms });
const bytesOf = d => (Number.isFinite(d.bytes) ? d.bytes : d.size);
const LEFT = 'Project files no project lists';

/* ================= the tests ================= */

test('Project files shows what they take on the server, of what it keeps for one person, with a meter', async () => {
  await ui.sl(async () => {
    const sl = window.__sl; sl.projects.push({ id: 'p-thesis', name: 'Thesis', instructions: '', kb: [] }); sl.saveProjects();
    await sl.kbAdd(sl.projects.find(p => p.id === 'p-thesis'), [new File(['Chapter one. '.repeat(3000)], 'chapter-1.txt', { type: 'text/plain' }), new File(['Notes. '.repeat(500)], 'notes.txt', { type: 'text/plain' })]);
  });
  await roundOk();
  const kb = await serverKb(), total = kb.docs.reduce((n, d) => n + d.bytes, 0);
  assert.equal(kb.docs.length, 2);
  assert.equal(kb.most, 1000);
  await storage();
  assert.deepEqual((await serverRows()).map(([name]) => name), ['Attachments', 'Project files']);
  assert.deepEqual(await rowOf('Project files'), ['Project files', `${sizeOf(total)} of ${sizeOf(kb.quota)} · 2 of 1,000 files`, '']);
  assert.match((await rowOf('Project files'))[1], / of 2\.0 GB · /, 'the quota of the test server');
  const meter = await page.evaluate(sel => { const m = document.querySelector(`${sel} [role=meter][aria-label="Project files on the server"]`); return m && [+m.getAttribute('aria-valuenow'), +m.getAttribute('aria-valuemax'), m.classList.contains('is-warn')]; }, SERVER);
  assert.deepEqual(meter, [total, kb.quota, false]);
});

// The wait of a week, and the question that says a device offline since may still list the file, changed on purpose in
// the fix round of IMPROVE4 step 6 (a day before).
test('a file no project lists, sent more than 7 days ago, is offered for removal, and Remove takes it from the server', async () => {
  await leftover('leftoverold1');
  age('leftoverold1', 8);
  await leftover('leftovernew1');                                                  // sent in the last days: it stays
  await leftover('leftovermid1'); age('leftovermid1', 3);                          // so does one of three days ago
  const listed = await ui.sl(() => window.__sl.projects.find(p => p.id === 'p-thesis').kb.map(d => d.id));
  age(listed[0], 10);                                                                // listed: never offered, however old
  await roundOk();
  const kb = await serverKb(), old = kb.docs.find(d => d.id === 'leftoverold1');
  await storage();
  assert.deepEqual((await serverRows()).map(([name]) => name), ['Attachments', 'Project files', LEFT]);
  assert.deepEqual(await rowOf(LEFT), [LEFT, `${sizeOf(bytesOf(old))} · 1 file sent more than 7 days ago`, '']);
  await page.getByRole('button', { name: 'Remove project files no project lists' }).click();
  assert.deepEqual(await question(), { title: 'Remove project files no project lists?',
    text: 'No project lists this file: it was left on the Sleutel server by adding files that did not finish. Files sent in the last 7 days stay: they may belong to a project still being saved on another device. If a device has been offline since it was sent, a project there may still list it. This can\'t be undone.',
    yes: 'Remove 1 file' });
  assert.ok(await page.evaluate(() => document.getElementById('cfYes').classList.contains('btn-danger-solid')), 'a button that removes for good');
  await page.click('#cfYes');
  await toastIs('1 file removed');
  const after = (await serverKb()).docs.map(d => d.id);
  assert.ok(!after.includes('leftoverold1'), 'the old file went from the server');
  assert.ok(after.includes('leftovernew1') && after.includes('leftovermid1'), 'the ones sent in the last 7 days stay');
  for (const id of listed) assert.ok(after.includes(id), 'the files the project lists stay');
  await until(async () => !(await rowOf(LEFT)), 'the part drawn again without the row');
  assert.ok(await rowOf('Project files'), 'the rest of the part is there');
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'ss-storServer', 'the focus on the heading of the part, as after the other removals');
});

test('Project files the server cannot count say why, in the words of the Sleutel server', async () => {
  await page.route(KB_LIST, r => (r.request().method() === 'GET'
    ? r.fulfill({ status: 502, contentType: 'text/html', body: '<html><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>' }) : r.fallback()));
  await storage();
  assert.deepEqual(await rowOf('Project files'), ['Project files', 'The project files could not be counted. The Sleutel server did not answer properly (error 502). Try again in a moment.', '']);
  assert.equal(await rowOf(LEFT), undefined);
  assert.ok(await rowOf('Attachments'), 'the attachments are said as before');
});

test('a server that names no quota and no time of its files shows the sizes and the count, and offers nothing to remove', async () => {
  await leftover('leftoverold2'); age('leftoverold2', 2);
  const real = await serverKb(), docs = real.docs.map(({ id, rev, size }) => ({ id, rev, size }));      // as a server before IMPROVE4 answers
  await page.route(KB_LIST, r => (r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ docs }) }) : r.fallback()));
  await roundOk();
  await storage();
  assert.deepEqual(await rowOf('Project files'), ['Project files', `${sizeOf(docs.reduce((n, d) => n + d.size, 0))} · ${docs.length} files`, '']);
  assert.equal(await page.locator(`${SERVER} [aria-label="Project files on the server"]`).count(), 0, 'no meter without a quota');
  assert.equal(await rowOf(LEFT), undefined, 'no time, so nothing is known to be more than a day old');
});

test('project files that take 80% of what the server keeps, in bytes or in files, say Almost full', async () => {
  const real = await serverKb(), total = real.docs.reduce((n, d) => n + d.bytes, 0);
  let answer = { ...real, quota: Math.ceil(total / 0.85) };
  await page.route(KB_LIST, r => (r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) }) : r.fallback()));
  await storage();
  assert.deepEqual((await rowOf('Project files'))[2], 'Almost full. Remove files you no longer need from your projects.');
  assert.ok(await page.evaluate(sel => document.querySelector(`${sel} [aria-label="Project files on the server"]`).classList.contains('is-warn'), SERVER));
  await page.evaluate(() => document.getElementById('settings').close());
  answer = { ...real, most: real.docs.length + 1 };
  await storage();
  const row = await rowOf('Project files');
  assert.match(row[1], new RegExp(` · ${real.docs.length} of ${real.docs.length + 1} files$`));
  assert.equal(row[2], 'Almost full. Remove files you no longer need from your projects.');
});

/* ================= the fix round of IMPROVE4 step 6 ================= */

// Remove asks the server again, and removes only what is still a file no project lists, sent more than 7 days ago, and
// without a delete that waits: one sent again while the question was open (another device kept it anew, a restore under
// the same id) stays. Seen failing before (check-server-and-privacy probe-kb.out P1): '1 file removed', and the file just
// sent was gone from the server; and when nothing was left to remove, '0 files removed'.
test('a file sent again while the question of Remove is open stays on the server, and Remove says that nothing was removed', async () => {
  await leftover('racefile1'); age('racefile1', 8);
  await roundOk();
  await storage();
  assert.deepEqual(await rowOf(LEFT), [LEFT, `${sizeOf(bytesOf((await serverKb()).docs.find(d => d.id === 'racefile1')))} · 1 file sent more than 7 days ago`, '']);
  await page.getByRole('button', { name: 'Remove project files no project lists' }).click();
  await question();
  await leftover('racefile1');                                                     // sent again, while the question is open
  await page.click('#cfYes');
  await toastIs('Nothing was removed: meanwhile this file was put in a project, sent to the Sleutel server again, or taken from it.');
  assert.ok((await serverKb()).docs.some(d => d.id === 'racefile1'), 'the file sent again stays');
  await until(async () => !(await rowOf(LEFT)), 'the part drawn again, without the row: the file is new now');
});

// A delete the server does not take now (no answer, an error of the server, a sign-in that ran out) is noted in this
// browser and sent again after the next round of sync that ends well (features/kb.js kbForget): the toast says so, and
// does not ask to try again, as the row with its Remove is gone. Seen failing before (check-person a-storage2.out,
// b-rest.out): 'The files could not be removed. The Sleutel server did not answer properly (error 503). Try again in a
// moment.', with no Remove left to try again with.
const NGINX_503 = { status: 503, contentType: 'text/html', body: '<html><body><center><h1>503 Service Temporarily Unavailable</h1></center><hr><center>nginx</center></body></html>' };
test('Remove whose deletes the server does not take now says that Sleutel removes them once it can, and it does', async () => {
  for (const id of ['waitfile1', 'waitfile2', 'waitfile3']) { await leftover(id); age(id, 8); }
  await roundOk();
  await storage();
  assert.match((await rowOf(LEFT))[1], / · 3 files sent more than 7 days ago$/);
  let deletes = 0;
  const h = r => (r.request().method() === 'DELETE' && ++deletes > 1 ? r.fulfill(NGINX_503) : r.fallback());
  await page.route(/\/api\/kb\/[^/?]+$/, h);
  await page.getByRole('button', { name: 'Remove project files no project lists' }).click();
  await question(); await page.click('#cfYes');
  await toastIs('1 file removed. 2 files were not removed yet. The Sleutel server did not answer properly (error 503). Sleutel removes them from the server once it can.');
  await until(async () => !(await rowOf(LEFT)), 'the part drawn again, without the row');
  assert.equal((await serverKb()).docs.filter(d => /^waitfile/.test(d.id)).length, 2, 'two are still there for now');
  await page.unroute(/\/api\/kb\/[^/?]+$/, h);
  await roundOk();
  await until(async () => !(await serverKb()).docs.some(d => /^waitfile/.test(d.id)), 'the two gone from the server after the next round');
});

// A delete the server refuses (4xx) is not sent again: the row stays, to try again, and of several files the words say
// how many went and that the other did not, in the singular. Seen failing before (check-person a-storage2.out): 'The
// others could not be removed.' when one of them could not be.
test('a delete the server refuses says that the other file could not be removed, and the row stays to try again', async () => {
  for (const id of ['refusefile1', 'refusefile2', 'refusefile3']) { await leftover(id); age(id, 8); }
  await roundOk();
  await storage();
  let deletes = 0;
  const h = r => (r.request().method() === 'DELETE' && ++deletes === 2 ? r.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'Forbidden' }) }) : r.fallback());
  await page.route(/\/api\/kb\/[^/?]+$/, h);
  await page.getByRole('button', { name: 'Remove project files no project lists' }).click();
  await question(); await page.click('#cfYes');
  await toastIs('2 files removed. The other could not be removed. The Sleutel server refused this (error 403).');
  await page.unroute(/\/api\/kb\/[^/?]+$/, h);
  await until(async () => /· 1 file sent more than 7 days ago$/.test(((await rowOf(LEFT)) || [])[1] || ''), 'the row with the file that stayed');
  await page.getByRole('button', { name: 'Remove project files no project lists' }).click();
  await question(); await page.click('#cfYes');
  await toastIs('1 file removed');
  assert.ok(!(await serverKb()).docs.some(d => /^refusefile/.test(d.id)));
});

// The attachments do not wait for the project files: while GET /api/kb has not answered, their row says so, and it is
// drawn once it answers. Seen failing before (check-person a-storage.out): the whole part said 'Asking the Sleutel server
// what it keeps…' for the 10 seconds a stalled GET /api/kb is waited for.
test('the attachments show while the project files are still being counted', async () => {
  let letGo; const held = new Promise(r => { letGo = r; });
  const h = async r => { if (r.request().method() !== 'GET') return r.fallback(); await held; return r.fallback().catch(() => {}); };
  await page.route(KB_LIST, h);
  try {
    await page.evaluate(() => { document.getElementById('setStorage').textContent = ''; });
    await ui.sl(() => { window.__sl.openSettingsTab('storage'); });
    await page.waitForFunction(sel => [...document.querySelectorAll(`${sel} .set-row`)].some(r => r.querySelector('.set-row-name').textContent === 'Attachments' && / of /.test((r.querySelector('.set-row-desc') || {}).textContent || '')), SERVER, { timeout: 5000 });
    assert.deepEqual(await rowOf('Project files'), ['Project files', 'Counting the project files…', '']);
    letGo();
    await until(async () => / of 2\.0 GB · /.test(((await rowOf('Project files')) || [])[1] || ''), 'the project files counted');
  } finally { letGo(); await page.unroute(KB_LIST, h); }
});

// The two rows give one reason for one failure of the Sleutel server, in its words (core/server.js serverWords). Seen
// failing before (check-person p2-storage.out, a-storage.out): 'The Sleutel server could not be reached. What it keeps
// shows here once it can be.' next to 'did not answer properly (error 502)', and 'You are signed out of the Sleutel
// server. Sign in again to see what it keeps.' next to 'You are signed out of this site. Reload the page to sign in again.'
test('when the Sleutel server fails, the attachments and the project files say the same, in its words', async () => {
  for (const [answer, why] of [
    [{ status: 502, contentType: 'text/html', body: '<html><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>' }, 'The Sleutel server did not answer properly (error 502). Try again in a moment.'],
    [{ status: 401, contentType: 'application/json', body: '{}' }, 'You are signed out of this site. Reload the page to sign in again.'],
  ]) {
    const h = r => (r.request().method() === 'GET' ? r.fulfill(answer) : r.fallback());
    await page.route(/\/api\/(files|kb)$/, h);
    try {
      await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
      await storage();
      assert.deepEqual((await serverRows()).map(([name, desc]) => [name, desc]), [['Attachments', `The attachments could not be counted. ${why}`], ['Project files', `The project files could not be counted. ${why}`]]);
    } finally { await page.unroute(/\/api\/(files|kb)$/, h); }
  }
});

// Last of the file: encryption stays on after it. While the last round of sync did not end well the projects here may
// not be the server's, and while Sleutel is locked the projects cannot be read here at all: a file could look unlisted
// that a project lists, so nothing is offered then.
const PASS = 'correct horse battery staple';
test('nothing is offered while the last round of sync did not end well, nor while Sleutel is locked', async () => {
  await leftover('leftoverold3'); age('leftoverold3', 8);
  await roundOk();
  await storage();
  assert.ok(await rowOf(LEFT), 'offered after a round that ended well');
  await page.evaluate(() => document.getElementById('settings').close());
  // A round the server answers with nginx's 502: the projects here may not be the server's.
  const bad = r => r.fulfill({ status: 502, contentType: 'text/html', body: '502 Bad Gateway' });
  await page.route(/\/api\/(sync|batch)(\?.*)?$/, bad);
  await ui.sl(async () => { window.__sl.projects[0].instructions = 'A change that has to go up.'; window.__sl.saveProjects(); await window.__sl.sync.push().catch(() => {}); });
  await until(() => ui.sl(() => window.__sl.sync.state() !== 'ok'), 'a round that did not end well');
  await storage();
  assert.ok(await rowOf('Project files'), 'what the project files take is still said');
  assert.equal(await rowOf(LEFT), undefined, 'nothing offered after a round that did not end well');
  await page.evaluate(() => document.getElementById('settings').close());
  await page.unroute(/\/api\/(sync|batch)(\?.*)?$/, bad);
  await roundOk();
  // Encryption on, as test/ui/security.test.js turns it on, then Lock now.
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.locator('#lockRow button', { hasText: 'Encrypt with a passphrase' }).click();
  await page.waitForSelector('#editor[open]');
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
  await toastIs('Encryption is on');
  await roundOk();
  await storage();
  assert.ok(await rowOf(LEFT), 'offered with encryption on, while Sleutel is open');
  await page.evaluate(() => document.getElementById('settings').close());
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
  await page.waitForSelector('#unlock[open]');
  await storage();
  assert.ok(await rowOf('Project files'), 'what the project files take is still said');
  assert.equal(await rowOf(LEFT), undefined, 'nothing offered while Sleutel is locked');
});

test('the page logged no errors', () => {
  // The refusals the tests make on purpose: a Sleutel server that fails (502, 503), refuses (403), or signs out (401).
  assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: the server responded with a status of (502 \(Bad Gateway\)|503 \(Service Unavailable\)|403 \(Forbidden\)|401 \(Unauthorized\))$/.test(e)), []);
});
