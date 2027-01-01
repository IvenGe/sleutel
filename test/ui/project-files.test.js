'use strict';
// Project files (web/app/features/kb.js): what adding and removing one says, and that the server gets what was asked of
// it also when it could not be reached at the time.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// A test that failed halfway leaves no menu, question or held request behind for the next one.
beforeEach(async () => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.evaluate(async () => {
    (await import('/app/ui/menu.js')).closeMenu();
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    document.getElementById('toast').textContent = '';
  });
});

/* ================= what the tests share ================= */

const KB = /\/api\/kb\/[^/?]+$/;
async function until(see, what, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
// What the toast says now, and a wait for it to say what re matches.
const toastText = () => page.evaluate(() => { const t = document.getElementById('toast'); return (t.querySelector('.toast-text') || t).textContent; });
const toastIs = (re, ms = 20000) => page.waitForFunction(([s, f]) => { const t = document.getElementById('toast'); return new RegExp(s, f).test((t.querySelector('.toast-text') || t).textContent); }, [re.source, re.flags], { timeout: ms });
// Every text the toast showed from now on (adding files shows 'Reading <name>…' first), in order.
const watchToasts = () => page.evaluate(() => {
  window.__toasts = [];
  if (window.__toastsSeen) return;
  window.__toastsSeen = true;
  const t = document.getElementById('toast');
  new MutationObserver(() => { const s = (t.querySelector('.toast-text') || t).textContent; if (s && window.__toasts[window.__toasts.length - 1] !== s) window.__toasts.push(s); }).observe(t, { childList: true, subtree: true, characterData: true });
});
const toastsSeen = () => page.evaluate(() => window.__toasts || []);
// A project of its own for a test (name as given), and files added to it as Add files adds them: { name, text } each.
// Gives the ids of the files the project lists then, by name.
const add = (pid, name, list) => ui.sl(async ([pid, name, list]) => {
  const sl = window.__sl;
  if (!sl.projects.some(p => p.id === pid)) { sl.projects.push({ id: pid, name, instructions: '', kb: [] }); sl.saveProjects(); }
  const pr = sl.projects.find(p => p.id === pid);
  await sl.kbAdd(pr, list.map(f => new File([typeof f.text === 'string' ? f.text : f.text.part.repeat(f.text.times)], f.name, { type: 'text/plain' })));
  return Object.fromEntries(pr.kb.map(d => [d.name, d.id]));
}, [pid, name, list]);
// The project files the server keeps, by id, and what it answers for one.
const serverIds = async () => (await (await fetch(app.url + 'api/kb', { cache: 'no-store' })).json()).docs.map(d => d.id);
const serverHas = async id => (await fetch(app.url + 'api/kb/' + id)).status;
// The menu of the files of a project, as + › Project files opens it (features/kb.js openKnowledge): its lines (name and
// second line), its note, and a way to take one of them out.
async function filesMenu(pid) {
  await ui.sl(async pid => { const kb = await import('/app/features/kb.js'); await kb.openKnowledge(window.__sl.projects.find(p => p.id === pid)); }, pid);
  await page.locator('.menu', { hasText: 'Add files' }).waitFor({ timeout: 5000 });
  return page.evaluate(() => ({
    lines: [...document.querySelectorAll('.menu button')].map(b => { const s = b.querySelector(':scope > span'), sub = s && s.querySelector('.menu-sub'); return [s ? s.firstChild.textContent.trim() : '', sub ? sub.textContent : '']; })
      .filter(([name]) => name !== 'Add files' && name !== 'Back'),
    note: (document.querySelector('.menu .menu-note') || {}).textContent }));
}
async function remove(pid, name) {
  await filesMenu(pid);
  await page.locator('.menu button', { hasText: new RegExp('^' + name.replace(/\./g, '\\.')) }).first().click();
  await page.waitForSelector('#confirm[open]');
  await page.click('#cfYes');
}
const pushed = () => ui.sl(async () => { await window.__sl.sync.push(); });
// A round of sync that ends well: the page pushes, then waits until sync says it is in order.
async function roundOk() {
  await ui.sl(() => new Promise(done => { import('/app/core/events.js').then(({ on }) => { const off = on('sync-state-changed', s => { if (s === 'ok') { if (typeof off === 'function') off(); done(); } }); window.__sl.sync.push(); }); }));
}

/* ================= the tests ================= */

// Room on the server (IMPROVE2): a server that keeps no more project files for this person (507 quota) says so; the file
// stays on this device, marked to go up later, as for a full disk (507 disk). Since IMPROVE4 (errors-5) the words are the
// Sleutel server's sentences, and the quota, where trying again does not help, says what to do instead: changed on purpose.
test('a project file the server has no room for in what it keeps for one person says so, and stays on this device', async () => {
  await page.route(KB, r => (r.request().method() === 'PUT' ? r.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'quota' }) }) : r.fallback()));
  await add('p-quota', 'Archive', [{ name: 'big.txt', text: 'The minutes of a long meeting about the roof.' }]);
  await toastIs(/big\.txt/);
  assert.equal(await toastText(), '“big.txt” was added to Archive, but only on this device: it could not be sent to the server. Your project files have reached what the server keeps for one person. Settings › Storage shows what they take; remove files you no longer need from your projects.');
  await page.unroute(KB);
  await page.route(KB, r => (r.request().method() === 'PUT' ? r.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'disk' }) }) : r.fallback()));
  await add('p-quota', 'Archive', [{ name: 'full.txt', text: 'Another page of the minutes.' }]);
  await toastIs(/full\.txt/);
  assert.equal(await toastText(), '“full.txt” was added to Archive, but only on this device: it could not be sent to the server. The Sleutel server has no room left. Whoever runs the server can free some space on its disk. Sleutel tries again later.');
  await page.unroute(KB);
  assert.deepEqual((await filesMenu('p-quota')).lines.map(([, sub]) => /only on this device/.test(sub)), [true, true]);
  await page.keyboard.press('Escape');
});

// A file removed from a project (+ › Project files › the file › Remove) while the server could not be reached: the page
// says so, keeps a note of it in this browser (LSK('kbGone'), as for the files of a deleted project), and sends the delete
// again after a round of sync that ended well, also after a reload, until the server has it. Seen failing before
// IMPROVE2: the toast said 'File removed', the delete was never asked again, and the text stayed on the server.
const notes = () => page.evaluate(() => Object.keys(localStorage).filter(k => /(^|\.)kbGone$/.test(k)).flatMap(k => JSON.parse(localStorage.getItem(k) || '[]')).map(n => n.id));
test('a project file removed while the server cannot be reached says so, and is removed there once it can be', async () => {
  const id = (await add('legal', 'Legal', [{ name: 'lease.txt', text: 'The rent of the flat at Example Street 1 is 900 a month.' }]))['lease.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  let deletes = 0;
  await page.route(KB, r => { if (r.request().method() === 'DELETE') { deletes++; return r.abort('internetdisconnected'); } return r.fallback(); });
  await remove('legal', 'lease.txt');
  await toastIs(/lease\.txt|File removed/);
  assert.equal(await toastText(), '“lease.txt” was removed here. Sleutel removes it from the server too once it can reach it.');
  assert.equal(deletes, 1);
  assert.deepEqual(await notes(), [id], 'noted in this browser');
  assert.equal((await filesMenu('legal')).lines.length, 0, 'the project no longer lists it'); await page.keyboard.press('Escape');
  assert.ok((await serverIds()).includes(id), 'still on the server for now');
  await page.unroute(KB);
  await roundOk();
  await until(async () => !(await serverIds()).includes(id), 'the file gone from the server');
  assert.equal(await serverHas(id), 404);
  await until(async () => (await notes()).length === 0, 'the note gone once the server has the delete');
});

test('the same with a reload before the server can be reached again', async () => {
  const id = (await add('legal', 'Legal', [{ name: 'deed.txt', text: 'The deed of the house at Example Street 1.' }]))['deed.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  await page.route(KB, r => (r.request().method() === 'DELETE' ? r.abort('internetdisconnected') : r.fallback()));
  await remove('legal', 'deed.txt');
  await toastIs(/deed\.txt|File removed/);
  assert.equal(await toastText(), '“deed.txt” was removed here. Sleutel removes it from the server too once it can reach it.');
  await ui.reload();
  await roundOk();                                                       // the delete is asked again, and cannot go yet
  assert.deepEqual(await notes(), [id], 'the note stays while the server has not answered');
  assert.ok((await serverIds()).includes(id));
  await page.unroute(KB);
  await roundOk();
  await until(async () => !(await serverIds()).includes(id), 'the file gone from the server');
  assert.equal(await serverHas(id), 404);
  await until(async () => (await notes()).length === 0, 'the note gone');
});

test('a project file removed while the server can be reached is removed there at once, and the page says File removed', async () => {
  const id = (await add('legal', 'Legal', [{ name: 'will.txt', text: 'The last will, a draft.' }]))['will.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  await remove('legal', 'will.txt');
  await toastIs(/^File removed$/);
  assert.equal(await serverHas(id), 404);
  assert.ok(!(await serverIds()).includes(id));
  assert.deepEqual(await notes(), []);
});

// A file longer than 3,000,000 characters is cut there: the search and the server keep that much. Adding it says so, with
// how much of it can be searched, and its line in + › Project files says it is at the most Sleutel searches in one file.
// Seen failing before IMPROVE2: adding it said only '1 file added to Archive'.
const MOST = 3e6, LINE = 'Minutes of the meeting. ';      // 24 characters
const long = n => ({ part: LINE, times: n / LINE.length });
test('a project file longer than 3,000,000 characters says how much of it can be searched', async () => {
  await watchToasts();
  await add('p-archive', 'Archive', [{ name: 'minutes.txt', text: long(3.3e6) }]);
  await until(async () => (await toastsSeen()).some(t => /^“minutes\.txt” was added/.test(t)), 'the toast of the file added');
  assert.equal((await toastsSeen()).pop(), '“minutes.txt” was added to Archive, but only its first 3,000,000 characters (91%) can be searched. Split the file to use the rest.');
  await add('p-archive', 'Archive', [{ name: 'short.txt', text: 'x'.repeat(2000) }]);
  const menu = await filesMenu('p-archive');
  assert.deepEqual(menu.lines, [['minutes.txt', '3.0M characters, the most Sleutel searches in one file · tap to remove'], ['short.txt', '2k characters · tap to remove']]);
  assert.equal(menu.note, 'For every question in this project, Sleutel searches these files and sends the matching passages along, so even large documents can be used, up to 3,000,000 characters each.');
  await page.keyboard.press('Escape');
  // The project keeps the entry in its shape of before: the length that can be searched.
  assert.deepEqual(await ui.sl(() => window.__sl.projects.find(p => p.id === 'p-archive').kb.map(d => [d.name, d.size, Object.keys(d).sort().join()])),
    [['minutes.txt', MOST, 'at,id,name,size'], ['short.txt', 2000, 'at,id,name,size']]);
});

test('files added together, of which one or more are cut, say so after the words of adding them', async () => {
  await watchToasts();
  await add('p-two', 'Archive', [{ name: 'agenda.txt', text: 'x'.repeat(2000) }, { name: 'notes.txt', text: long(3.3e6) }]);
  await until(async () => (await toastsSeen()).some(t => /^2 files added/.test(t)), 'the toast of the files added');
  assert.equal((await toastsSeen()).pop(), '2 files added to Archive. Only the first 3,000,000 characters of “notes.txt” (91%) can be searched; split the file to use the rest.');
  await watchToasts();
  await add('p-three', 'Archive', [{ name: 'part-1.txt', text: long(3.12e6) }, { name: 'part-2.txt', text: long(3.12e6) }, { name: 'index.txt', text: 'x'.repeat(500) }]);
  await until(async () => (await toastsSeen()).some(t => /^3 files added/.test(t)), 'the toast of the files added');
  assert.equal((await toastsSeen()).pop(), '3 files added to Archive. Only the first 3,000,000 characters of 2 of them can be searched; split those files to use the rest.');
  // A file of exactly 3,000,000 characters is not cut, and its line says it is at the most Sleutel searches.
  await watchToasts();
  await add('p-exact', 'Archive', [{ name: 'exact.txt', text: long(MOST) }]);
  await until(async () => (await toastsSeen()).some(t => /^1 file added/.test(t)), 'the toast of the file added');
  assert.equal((await toastsSeen()).pop(), '1 file added to Archive');
  assert.deepEqual((await filesMenu('p-exact')).lines, [['exact.txt', '3.0M characters, the most Sleutel searches in one file · tap to remove']]);
  await page.keyboard.press('Escape');
});

test('a cut file that is only on this device says both', async () => {
  await watchToasts();
  await page.route(KB, r => (r.request().method() === 'PUT' ? r.abort('internetdisconnected') : r.fallback()));
  await add('p-here', 'Archive', [{ name: 'ledger.txt', text: long(3.3e6) }]);
  await until(async () => (await toastsSeen()).some(t => /^“ledger\.txt” was added/.test(t)), 'the toast of the file added');
  await page.unroute(KB);
  // The words of the Sleutel server (IMPROVE4, errors-5), changed on purpose.
  assert.equal((await toastsSeen()).pop(), '“ledger.txt” was added to Archive, but only on this device: it could not be sent to the server. The Sleutel server could not be reached. Sleutel tries again later. Only the first 3,000,000 characters of “ledger.txt” (91%) can be searched; split the file to use the rest.');
  assert.deepEqual((await filesMenu('p-here')).lines, [['ledger.txt', '3.0M characters, the most Sleutel searches in one file · only on this device · tap to remove']]);
  await page.keyboard.press('Escape');
});

// The answer of a delete the server holds does not keep the page quiet: after a few seconds it says that the file was
// removed here and goes from the server once it can, and the delete goes on meanwhile. Seen failing before: nothing was
// said until the server answered (behind the nginx of install.sh up to 5 minutes).
test('a remove whose delete the server holds says so after a few seconds, and the file still goes from the server', async () => {
  const id = (await add('legal', 'Legal', [{ name: 'memo.txt', text: 'A memo about the boundary of the garden.' }]))['memo.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  await page.route(KB, async r => { if (r.request().method() !== 'DELETE') return r.fallback(); await sleep(8000); return r.fallback().catch(() => {}); });
  const t0 = Date.now();
  await remove('legal', 'memo.txt');
  await toastIs(/memo\.txt|File removed/, 6500);
  assert.ok(Date.now() - t0 < 7000, 'said before the server answered');
  assert.equal(await toastText(), '“memo.txt” was removed here. Sleutel removes it from the server too once it can reach it.');
  await until(async () => !(await serverIds()).includes(id), 'the file gone from the server once the delete was answered');
  await until(async () => (await notes()).length === 0, 'the note gone');
  await page.unroute(KB);
});

// A file removed while an upload of it is under way (sent again after a refusal, or kept anew after a change of the lock,
// features/kb.js kbKeep): its delete goes after that upload, so that the server does not end up with the file. Seen
// failing before: the small delete was answered first, then the upload landed and the text stayed on the server for good.
test('a project file removed while an upload of it is under way is gone from the server once both are answered', async () => {
  const id = (await add('legal', 'Legal', [{ name: 'claim.txt', text: 'The claim against the builder of the roof.' }]))['claim.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  let held = 0, through = 0;
  await page.route('**/api/kb/' + id, async r => {
    if (r.request().method() !== 'PUT') return r.fallback();
    held++; await sleep(3000); through++;
    return r.fallback().catch(() => {});
  });
  // The file is kept anew and sent up, as after a change of the lock.
  await ui.sl(async id => {
    const kb = await import('/app/features/kb.js'), pr = window.__sl.projects.find(p => p.id === 'legal'), d = pr.kb.find(x => x.id === id);
    kb.kbKeep(Promise.resolve([{ id, projectId: pr.id, name: d.name, size: d.size, at: d.at, text: 'The claim against the builder of the roof.', unsynced: true }]));
  }, id);
  await until(async () => held === 1, 'the upload under way');
  await remove('legal', 'claim.txt');
  await toastIs(/claim\.txt|File removed/);
  await until(async () => through === 1, 'the upload through');
  await until(async () => !(await serverIds()).includes(id), 'the file gone from the server after its upload');
  await sleep(1000);
  assert.ok(!(await serverIds()).includes(id), 'and it stays gone');
  await until(async () => (await notes()).length === 0, 'the note gone');
  await page.unroute('**/api/kb/' + id);
});

// Two tabs of one browser share the notes. A tab whose round ends first, with the projects as the server still has them
// (they list the file), must not take the note of the tab that removed it: only that tab, which knows that its own
// projects no longer list the file, sends the delete. Seen failing before: tab B dropped the note as if another device had
// brought the file back, and the file stayed on the server for good.
test('a file removed in one tab while the server cannot be reached is removed there also when another tab syncs first', async () => {
  const other = await ui.ctx.newPage();
  try {
    await other.goto(app.url);
    await other.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.sync.fresh(), null, { timeout: 30000 });
    const id = (await add('p-tabs', 'Tabs', [{ name: 'b1.txt', text: 'The text of the file seen in two tabs.' }]))['b1.txt'];
    await until(async () => (await serverIds()).includes(id), 'the file on the server');
    await until(async () => { await pushed(); await other.evaluate(async () => { await window.__sl.sync.pull(); }); return other.evaluate(id => window.__sl.projects.some(p => (p.kb || []).some(d => d.id === id)), id); }, 'the other tab lists it');
    const bad = r => r.fulfill({ status: 502, contentType: 'text/html', body: '502 Bad Gateway' });
    await page.route('**/api/**', bad); await other.route('**/api/**', bad);
    await remove('p-tabs', 'b1.txt');
    await toastIs(/b1\.txt|File removed/);
    assert.deepEqual(await notes(), [id]);
    // The server comes back, and the other tab happens to end a round first.
    await other.unroute('**/api/**');
    await other.evaluate(() => new Promise(ok => { import('/app/core/events.js').then(({ on }) => { const off = on('sync-state-changed', s => { if (s === 'ok') { if (typeof off === 'function') off(); ok(); } }); window.__sl.sync.pull(); }); }));
    await sleep(500);
    assert.deepEqual(await notes(), [id], 'the note stays after the round of the other tab');
    await page.unroute('**/api/**');
    await roundOk();
    await until(async () => !(await serverIds()).includes(id), 'the file gone from the server');
    await until(async () => (await notes()).length === 0, 'the note gone');
  } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); await other.close(); }
});

// A delete under way is the only one sent for its file: a round of sync that ends while the server has not answered it
// yet (the sweep sees the note that stays until then) waits for that delete instead of asking for another. Seen failing
// before: each such round queued the delete once more, and one that the server got after a restore of the file under the
// same id took the restored file from the server again (test/ui/restore.test.js, a project deleted with its Undo still
// showing, then restored).
test('a round of sync that ends while a delete is under way sends no second delete of the file', async () => {
  const id = (await add('p-once', 'Once', [{ name: 'once.txt', text: 'A file removed once, and asked for once.' }]))['once.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  const deletes = [];
  let letGo;
  const held = new Promise(r => { letGo = r; });
  await page.route(KB, async r => { if (r.request().method() === 'DELETE') { deletes.push(r.request().url()); await held; } await r.continue(); });
  try {
    await remove('p-once', 'once.txt');
    await until(async () => deletes.length === 1, 'the delete sent');
    await roundOk(); await roundOk();
  } finally { letGo(); }
  await until(async () => !(await serverIds()).includes(id), 'the file gone from the server');
  await until(async () => (await notes()).length === 0, 'the note gone');
  await roundOk(); await sleep(500);
  assert.deepEqual(deletes.map(u => u.replace(/^.*\/api\//, '/api/')), ['/api/kb/' + id], 'one delete of the file');
  await page.unroute(KB);
});

// Sign out forgets the account in this browser, the notes with it (core/account.js forget, which tells the page it is
// leaving): a delete that was still to go is sent then, on a request that outlives the page. Seen failing before: the note
// went with the account's keys, and the file stayed on the server. Last of the file: the page is left as Sign out leaves it.
test('when the page leaves as Sign out forgets the account, a delete still to go is sent', async () => {
  const id = (await add('p-leave', 'Leave', [{ name: 'letter.txt', text: 'A private letter about the lease.' }]))['letter.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  // No round of sync ends now (it would send the delete by the sweep): only what the page sends as it leaves can.
  await page.route(/\/api\/(?!kb\/)/, r => r.abort('internetdisconnected'));
  await ui.sl(async id => {
    const kb = await import('/app/features/kb.js'), { emit } = await import('/app/core/events.js');
    window.__sl.projects.find(p => p.id === 'p-leave').kb = [];
    kb.kbNote([id], true);               // removed, and its delete not sent yet
    emit('leaving');
  }, id);
  await until(async () => !(await serverIds()).includes(id), 'the file gone from the server', 10000);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await ui.reload();
});

// A note that an earlier load of the page (or another tab) wrote, for a file that a project lists again (the projects of
// another device brought it back): only the page that wrote a note drops it for a listed file (above), so this one stays
// while the file is listed. Sign out must not send its delete: the file is in a project, and nothing would send its text
// up again. Seen failing before: the page sent the delete of every note that was made as it left, and the file that the
// project lists was gone from the server. Last of the file too: the page is left as Sign out leaves it.
test('when the page leaves as Sign out forgets the account, a file that a project lists again stays on the server', async () => {
  const id = (await add('p-back', 'Back', [{ name: 'lease.txt', text: 'The lease of the flat, signed in March.' }]))['lease.txt'];
  await until(async () => (await serverIds()).includes(id), 'the file on the server');
  await ui.sl(async id => {
    const { LSK } = await import('/app/core/storage.js');
    localStorage.setItem(LSK('kbGone'), JSON.stringify([{ id, at: Date.now() - 60000, made: true, tab: 'an-earlier-load' }]));
  }, id);
  await roundOk();
  await sleep(500);
  assert.deepEqual(await notes(), [id], 'the note of the earlier load stays after a round that ended well');
  assert.ok(await ui.sl(id => window.__sl.projects.some(p => (p.kb || []).some(d => d.id === id)), id), 'the project lists the file');
  const deletes = [];
  const seen = r => { if (r.method() === 'DELETE' && r.url().endsWith('/api/kb/' + id)) deletes.push(r.url()); };
  page.on('request', seen);
  try {
    await ui.sl(async () => { const { emit } = await import('/app/core/events.js'); emit('leaving'); });
    await sleep(1500);
    assert.deepEqual(deletes, [], 'no delete of the listed file was sent');
    assert.ok((await serverIds()).includes(id), 'the file is still on the server');
  } finally { page.off('request', seen); }
  await ui.reload();
});

/* ================= IMPROVE4: each file listed at once, and what a failure says ================= */

// Each file that goes up is listed by its project as soon as the server has it (IMPROVE4, c1): the project is saved after
// each file, not once after the last. Seen failing before: files added together went up one at a time and the project
// was saved only after the last, so a page that went (a reload) while a later one was on its way left the files sent
// before it on the server, listed by no project, for good (review-a8a7 kb-orphan.out: 'the page lists [] ; the server
// keeps [...]').
const listedHere = () => ui.sl(() => window.__sl.projects.flatMap(p => (p.kb || []).map(d => d.id)));
test('files added together are each listed by their project once the server has them, also when the page goes before the last is sent', async () => {
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'p-each', name: 'Roof', instructions: '', kb: [] }); sl.saveProjects(); });
  await roundOk();
  const before = await serverIds();
  let puts = 0;
  // The first file reaches the server; the second is held, as on a slow line, until the page goes.
  await page.route(KB, r => { if (r.request().method() !== 'PUT') return r.fallback(); puts++; if (puts === 1) return r.fallback(); });
  ui.sl(() => { const sl = window.__sl, pr = sl.projects.find(p => p.id === 'p-each');
    return sl.kbAdd(pr, [new File(['The minutes of the meeting about the roof.'], 'minutes.txt', { type: 'text/plain' }), new File(['The offer of the roofer.'], 'offer.txt', { type: 'text/plain' })]); }).catch(() => {});
  await until(async () => puts === 2, 'the second upload under way');
  const sent = (await serverIds()).filter(id => !before.includes(id));
  assert.equal(sent.length, 1, 'the first file is on the server');
  await page.reload();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await ui.ready();
  await roundOk(); await roundOk();
  const listed = await listedHere(), now = (await serverIds()).filter(id => !before.includes(id));
  assert.deepEqual(now.filter(id => !listed.includes(id)), [], 'no file on the server that no project lists');
  assert.deepEqual(now, sent);
  assert.deepEqual((await filesMenu('p-each')).lines.map(([name]) => name), ['minutes.txt'], 'the first file shows in Project files');
  await page.keyboard.press('Escape');
});

// A project deleted on another device while a file is read and sent: the file is listed by no project here, so it is
// not added, and it goes from the server again. Seen failing before: the page put it in the project it no longer had and
// said '1 file added to Exam', and the file stayed on the server, listed by no project. The toast names the project and
// no longer says where it was deleted, which the page cannot know (it may have been this device: the fix round of
// IMPROVE4 step 6), changed on purpose.
test('a file added while its project is deleted on another device is not added, says so, and goes from the server', async () => {
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'p-went', name: 'Exam', instructions: '', kb: [] }); sl.saveProjects(); });
  await roundOk();
  const other = await open(app);
  try {
    await until(async () => { await other.sl(() => window.__sl.sync.pull()); return other.sl(() => window.__sl.projects.some(p => p.id === 'p-went')); }, 'the project on the other device');
    let letGo, id = null;
    const held = new Promise(r => { letGo = r; });
    await page.route(KB, async r => { if (r.request().method() !== 'PUT') return r.fallback(); id = r.request().url().split('/').pop(); await held; return r.fallback().catch(() => {}); });
    await watchToasts();
    const adding = ui.sl(() => { const sl = window.__sl, pr = sl.projects.find(p => p.id === 'p-went');
      return sl.kbAdd(pr, [new File(['The questions of last year.'], 'report.txt', { type: 'text/plain' })]); });
    await until(async () => id, 'the upload under way');
    // Deleted on the other device, and pulled here while the file is on its way.
    await other.sl(async () => { const sl = window.__sl; sl.projects.splice(sl.projects.findIndex(p => p.id === 'p-went'), 1); sl.saveProjects(); await sl.sync.push(); });
    await until(async () => { await ui.sl(() => window.__sl.sync.pull()); return !(await ui.sl(() => window.__sl.projects.some(p => p.id === 'p-went'))); }, 'the delete pulled here');
    letGo();
    await adding;
    await page.unroute(KB);
    await toastIs(/report\.txt was not added|added to Exam/);
    assert.equal(await toastText(), 'report.txt was not added: the project Exam was deleted.');
    assert.ok(!(await listedHere()).includes(id), 'no project lists it');
    await until(async () => !(await serverIds()).includes(id), 'the file gone from the server');
    await until(async () => !(await notes()).includes(id), 'its note gone once the server has the delete');
  } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); await other.close(); }
});

// A restore from a backup (features/kb.js kbRestore) saves the project after each file, as adding does: one that a reload
// cuts short keeps every file it sent listed. Seen failing before: the project was saved after the last file only.
test('a restore of project files that a reload cuts short keeps each file it sent listed by its project', async () => {
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'p-back2', name: 'Restored', instructions: '', kb: [] }); sl.saveProjects(); });
  await roundOk();
  const before = await serverIds();
  let puts = 0;
  await page.route(KB, r => { if (r.request().method() !== 'PUT') return r.fallback(); puts++; if (puts === 1) return r.fallback(); });
  ui.sl(async () => {
    const kb = await import('/app/features/kb.js'), pr = window.__sl.projects.find(p => p.id === 'p-back2'), at = Date.now();
    return kb.kbRestore(pr, [{ id: 'restoredfile1', name: 'one.txt', at, text: 'The first file of the backup.' }, { id: 'restoredfile2', name: 'two.txt', at, text: 'The second file of the backup.' }]);
  }).catch(() => {});
  await until(async () => puts === 2, 'the second upload under way');
  await page.reload();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await ui.ready();
  await roundOk(); await roundOk();
  const listed = await listedHere(), now = (await serverIds()).filter(id => !before.includes(id));
  assert.deepEqual(now, ['restoredfile1']);
  assert.deepEqual(now.filter(id => !listed.includes(id)), [], 'no file on the server that no project lists');
});

// What adding a file says when it cannot be read, or has no text (IMPROVE4, errors-5): a damaged file (or one protected
// with a password) says so; a PDF without text is a scan; any other file without text says only that. Seen failing
// before: a Word file that is not whole said it had no text, as a scan does, and a PDF of pages without text was added.
async function emptyDocx() {
  return page.evaluate(async () => {
    const z = new window.JSZip();
    z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
    z.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body></w:body></w:document>');
    const b = await z.generateAsync({ type: 'uint8array' }); let s = ''; for (const c of b) s += String.fromCharCode(c); return btoa(s);
  });
}
const EMPTY_PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
const addBytes = (pid, name, list) => ui.sl(async ([pid, name, list]) => {
  const sl = window.__sl;
  if (!sl.projects.some(p => p.id === pid)) { sl.projects.push({ id: pid, name, instructions: '', kb: [] }); sl.saveProjects(); }
  await sl.kbAdd(sl.projects.find(p => p.id === pid), list.map(f => new File([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name, { type: f.type })));
}, [pid, name, list]);
const b64 = s => Buffer.from(s, 'binary').toString('base64');
// The last toast adding showed once it is done reading (the one after 'Reading <name>…').
const finalToast = () => until(async () => { const t = (await toastsSeen()).pop(); return t && !/^Reading /.test(t) ? t : null; }, 'the toast after reading');
test('a damaged file says it could not be read; a file without text says so, and a PDF without text that it is a scan', async () => {
  await page.waitForFunction(() => !!window.JSZip, null, { timeout: 20000 });
  await watchToasts();
  await addBytes('p-words', 'Words', [{ name: 'letter.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', b64: b64('PK\u0003\u0004 not a whole zip') }]);
  assert.equal(await finalToast(), 'letter.docx could not be read: the file is damaged or protected with a password.');
  await watchToasts();
  await addBytes('p-words', 'Words', [{ name: 'x.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', b64: await emptyDocx() }]);
  assert.equal(await finalToast(), 'x.docx: no text found in it.');
  await watchToasts();
  await addBytes('p-words', 'Words', [{ name: 'scan.pdf', type: 'application/pdf', b64: b64(EMPTY_PDF) }]);
  assert.equal(await finalToast(), 'scan.pdf: no text found in it (a scan without text cannot be searched).');
  assert.deepEqual(await ui.sl(() => window.__sl.projects.find(p => p.id === 'p-words').kb.map(d => d.name)), [], 'none of them was added');
});

// What a refusal of the server says (IMPROVE4, errors-5 and errors-4): a file too large for the server, or over what it
// keeps for one person, says what to do and not that trying again helps; a page of nginx in the server's place is said in
// the words of the Sleutel server (core/server.js serverWords), and Sleutel tries again. Seen failing before: 'it is too
// large for the server' and the quota were followed by 'Sleutel tries again later', and nginx's 502 was 'the server
// refused it, error 502'.
test('a file the server refuses says why in the words of the Sleutel server, and that trying again helps only where it can', async () => {
  for (const [name, answer, words] of [
    ['too-big.txt', { status: 413, contentType: 'application/json', body: JSON.stringify({ error: 'too large' }) },
      '“too-big.txt” was added to Refused, but only on this device: it could not be sent to the server. It is too large for the server. Split the file, or take a smaller one.'],
    ['over.txt', { status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'quota' }) },
      '“over.txt” was added to Refused, but only on this device: it could not be sent to the server. Your project files have reached what the server keeps for one person. Settings › Storage shows what they take; remove files you no longer need from your projects.'],
    ['proxy.txt', { status: 502, contentType: 'text/html', body: '<html><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>' },
      '“proxy.txt” was added to Refused, but only on this device: it could not be sent to the server. The Sleutel server did not answer properly (error 502). Sleutel tries again later.'],
  ]) {
    const r = route => (route.request().method() === 'PUT' ? route.fulfill(answer) : route.fallback());
    await page.route(KB, r);
    await watchToasts();
    await add('p-refused', 'Refused', [{ name, text: 'Some notes for the project.' }]);
    await page.unroute(KB, r);
    assert.equal(await finalToast(), words, name);
  }
  // Two files, of which one only is on this device: the why of that one, as before.
  let n = 0;
  const one = route => (route.request().method() === 'PUT' && ++n === 2 ? route.fulfill({ status: 413, contentType: 'application/json', body: '{"error":"too large"}' }) : route.fallback());
  await page.route(KB, one);
  await watchToasts();
  await add('p-refused', 'Refused', [{ name: 'a.txt', text: 'The first page.' }, { name: 'b.txt', text: 'The second page.' }]);
  await page.unroute(KB, one);
  assert.equal(await finalToast(), '2 files added to Refused. “b.txt” is only on this device: it could not be sent to the server. It is too large for the server. Split the file, or take a smaller one.');
});

/* ================= IMPROVE4 step 6, the fix round: what adding files says ================= */

// Files added together, of which some cannot be added (damaged, or without text): the last toast says which were left
// out and why, after the words of the files added. Seen failing before (check-person e-many.out): each such toast was
// replaced by the next 'Reading …' toast, or by '1 file added to …', before it showed, so the file left out was never
// said, on screen nor to a screen reader.
const textFile = (name, s) => ({ name, type: 'text/plain', b64: Buffer.from(s).toString('base64') });
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
test('files added together, of which some cannot be read or have no text, name those left out in the last toast', async () => {
  await page.waitForFunction(() => !!window.JSZip, null, { timeout: 20000 });
  const damaged = { name: 'letter.docx', type: DOCX, b64: b64('PK\u0003\u0004 not a whole zip') };
  await watchToasts();
  await addBytes('p-some', 'Some', [damaged, textFile('notes.txt', 'The notes of the meeting.')]);
  assert.equal(await finalToast(), '1 file added to Some. letter.docx could not be read: the file is damaged or protected with a password.');
  await watchToasts();
  await addBytes('p-some', 'Some', [textFile('agenda.txt', 'The agenda of the next meeting.'), textFile('empty.txt', '   ')]);
  assert.equal(await finalToast(), '1 file added to Some. empty.txt: no text found in it.');
  // None of them can be added: the words of the first two, and how many more were left out.
  await watchToasts();
  await addBytes('p-some', 'Some', [damaged, textFile('empty.txt', ' '), textFile('blank.txt', ''), textFile('void.txt', '\n')]);
  assert.equal(await finalToast(), 'letter.docx could not be read: the file is damaged or protected with a password. empty.txt: no text found in it. 2 more files were not added.');
  assert.deepEqual(await ui.sl(() => window.__sl.projects.find(p => p.id === 'p-some').kb.map(d => d.name)), ['notes.txt', 'agenda.txt']);
});

// A PDF whose reading takes longer than this device allows (features/mask.js: 120 s, a long PDF on a slow phone) says so.
// Seen failing before (check-person b-pdf.out): it was said to be damaged or protected with a password.
test('a PDF that takes longer to read than this device allows says so, and not that it is damaged', async () => {
  await page.evaluate(() => {
    // The 120 s of the reader are 0.3 s here, and the reading never ends, as a very long PDF on a slow phone.
    const st = window.setTimeout;
    window.setTimeout = (f, ms, ...a) => st(f, ms === 120000 ? 300 : ms, ...a);
    let real = window.pdfjsLib;
    Object.defineProperty(window, 'pdfjsLib', { configurable: true, get: () => real && new Proxy(real, { get: (o, k) => (k === 'getDocument' ? () => ({ promise: new Promise(() => {}) }) : o[k]) }), set: v => { real = v; } });
    window.__slowBack = () => { window.setTimeout = st; delete window.pdfjsLib; window.pdfjsLib = real; };
  });
  try {
    await watchToasts();
    await addBytes('p-slow', 'Papers', [{ name: 'thesis.pdf', type: 'application/pdf', b64: b64(EMPTY_PDF + '%a copy of its own\n') }]);
    assert.equal(await finalToast(), 'thesis.pdf took too long to read on this device, so it was not added. Split the file, or add it on a faster device.');
  } finally { await page.evaluate(() => window.__slowBack && window.__slowBack()); }
  assert.deepEqual(await ui.sl(() => window.__sl.projects.find(p => p.id === 'p-slow').kb), []);
});

// A project deleted on this device (Delete project, in the list at the side) while a file is on its way: the file is not
// added, and the toast does not say that another device deleted it. Seen failing before (check-person b-a_project_deleted_
// on_this_device.out): 'offer.txt was not added: the project was deleted on another device.'
test('a file added while its project is deleted on this device is not added, and says that the project was deleted', async () => {
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'p-here-gone', name: 'Roof', instructions: '', kb: [] }); sl.saveProjects(); sl.app.filterProject = 'p-here-gone'; sl.renderAll(); });
  await roundOk();
  let letGo, id = null;
  const held = new Promise(r => { letGo = r; });
  await page.route(KB, async r => { if (r.request().method() !== 'PUT') return r.fallback(); id = r.request().url().split('/').pop(); await held; return r.fallback().catch(() => {}); });
  try {
    const adding = ui.sl(() => window.__sl.kbAdd(window.__sl.projects.find(p => p.id === 'p-here-gone'), [new File(['The offer of the roofer.'], 'offer.txt', { type: 'text/plain' })]));
    await until(async () => id, 'the upload under way');
    await page.locator('#chatList [aria-label="Options for Roof"]').click();
    await page.locator('.menu button', { hasText: 'Delete project' }).click();
    await toastIs(/^Project deleted/);
    letGo(); await adding;
  } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); }
  assert.equal(await toastText(), 'offer.txt was not added: the project Roof was deleted.');
  assert.ok(!(await listedHere()).includes(id), 'no project lists it');
  await until(async () => !(await serverIds()).includes(id), 'the file gone from the server');
  await ui.sl(() => { window.__sl.app.filterProject = null; window.__sl.renderAll(); });
});

// The same with files after the one on its way: they are not read, and the toast counts them with it. Seen failing before
// (recheck-1 of the fix round, r-own.out R1, for the lock): the toast named only the file on its way.
test('files added together while their project is deleted on this device say that the one on its way and those after it were not added', async () => {
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'p-here-gone-more', name: 'Garden', instructions: '', kb: [] }); sl.saveProjects(); sl.app.filterProject = 'p-here-gone-more'; sl.renderAll(); });
  await roundOk();
  let letGo, id = null;
  const held = new Promise(r => { letGo = r; });
  await page.route(KB, async r => { if (r.request().method() !== 'PUT') return r.fallback(); id = r.request().url().split('/').pop(); await held; return r.fallback().catch(() => {}); });
  try {
    const adding = ui.sl(() => window.__sl.kbAdd(window.__sl.projects.find(p => p.id === 'p-here-gone-more'), ['plan', 'plants', 'invoice'].map(n => new File([`The ${n} of the garden.`], `${n}.txt`, { type: 'text/plain' }))));
    await until(async () => id, 'the upload under way');
    await page.locator('#chatList [aria-label="Options for Garden"]').click();
    await page.locator('.menu button', { hasText: 'Delete project' }).click();
    await toastIs(/^Project deleted/);
    letGo(); await adding;
  } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); }
  assert.equal(await toastText(), 'plan.txt and 2 more files were not added: the project Garden was deleted.');
  assert.ok(!(await listedHere()).includes(id), 'no project lists it');
  await until(async () => !(await serverIds()).includes(id), 'the file gone from the server');
  await ui.sl(() => { window.__sl.app.filterProject = null; window.__sl.renderAll(); });
});

// Lock now (or the lock when idle) while a file is on its way: the projects leave the page at the lock (ui/lock.js), so
// the file is not added, and the toast says that Sleutel was locked, not that the project was deleted; the project is
// there again at the unlock. Seen failing before (check-person d-lock.out): 'chapter-1.txt was not added: the project was
// deleted on another device.', while the project came back at the unlock. Last of the file with the next test: encryption
// stays on after them.
const PASS = 'correct horse battery staple';
// Encryption on, as Security › Encryption turns it on (once: a test after the first finds it on), Lock now, and the unlock.
async function encrypted() {
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  if (!(await page.locator('#lockRow button', { hasText: 'Lock now' }).count())) {
    await page.locator('#lockRow button', { hasText: 'Encrypt with a passphrase' }).click();
    await page.waitForSelector('#editor[open]');
    await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
    await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
    await toastIs(/^Encryption is on$/);
  }
  await page.evaluate(() => document.getElementById('settings').close());
}
async function lockNow() {
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
  await page.waitForSelector('#unlock[open]');
}
async function unlock() {
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 30000 });
}
test('a file added while Sleutel is locked is not added, says that Sleutel was locked, and its project stays', async () => {
  await encrypted();
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'p-lock', name: 'Thesis', instructions: '', kb: [] }); sl.saveProjects(); });
  await roundOk();
  // The files of the projects before go up sealed once encryption is on (features/kb.js kbKeep), maybe still now: only
  // the upload of the new file is held.
  const known = new Set(await listedHere());
  let letGo, id = null;
  const held = new Promise(r => { letGo = r; });
  await page.route(KB, async r => {
    const rid = r.request().url().split('/').pop();
    if (r.request().method() !== 'PUT' || known.has(rid)) return r.fallback();
    id = rid; await held; return r.fallback().catch(() => {});
  });
  try {
    const adding = ui.sl(() => window.__sl.kbAdd(window.__sl.projects.find(p => p.id === 'p-lock'), [new File(['Chapter one of the thesis. '.repeat(50)], 'chapter-1.txt', { type: 'text/plain' })]));
    await until(async () => id, 'the upload under way');
    await lockNow();
    letGo(); await adding;
  } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); }
  assert.equal(await toastText(), 'chapter-1.txt was not added: Sleutel was locked while it was being added. Unlock Sleutel and add it again.');
  await unlock();
  assert.deepEqual(await ui.sl(() => { const p = window.__sl.projects.find(x => x.id === 'p-lock'); return p && p.kb.map(d => d.name); }), [], 'the project is there, without the file');
  await roundOk();
  await until(async () => !(await serverIds()).includes(id), 'the file not on the server');
});

// Files added together while Sleutel locks: the toast says how many were added before the lock, that the file on its way
// and those after it were not (they are not read), and the words of a file left out before it. Seen failing before
// (recheck-1 of the fix round, r-own.out R1): 'chapter-two.txt was not added: Sleutel was locked while it was being added.
// Unlock Sleutel and add it again.', while chapter-three.txt was not added either and chapter-one.txt was.
test('files added together while Sleutel locks say which were added, and that the one on its way and those after it were not', async () => {
  await encrypted();
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'p-lock-more', name: 'Essay', instructions: '', kb: [] }); sl.saveProjects(); });
  await roundOk();
  // Only the upload of the second new file is held (the files of the projects before may still go up sealed).
  const known = new Set(await listedHere());
  const ids = [];
  let letGo;
  const held = new Promise(r => { letGo = r; });
  await page.route(KB, async r => {
    const rid = r.request().url().split('/').pop();
    if (r.request().method() !== 'PUT' || known.has(rid)) return r.fallback();
    if (!ids.includes(rid)) ids.push(rid);
    if (ids.indexOf(rid) === 1) await held;
    return r.fallback().catch(() => {});
  });
  try {
    const text = n => `Chapter ${n} of the essay. `.repeat(40);
    const adding = ui.sl(list => window.__sl.kbAdd(window.__sl.projects.find(p => p.id === 'p-lock-more'), list.map(f => new File([f.text], f.name, { type: 'text/plain' }))),
      [{ name: 'chapter-one.txt', text: text('one') }, { name: 'empty.txt', text: '  ' }, { name: 'chapter-two.txt', text: text('two') }, { name: 'chapter-three.txt', text: text('three') }]);
    await until(async () => ids.length > 1, 'the second upload under way');
    await lockNow();
    letGo(); await adding;
  } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); }
  assert.equal(await toastText(), '1 file added to Essay. chapter-two.txt and 1 more file were not added: Sleutel was locked while they were being added. Unlock Sleutel and add them again. empty.txt: no text found in it.');
  await unlock();
  assert.deepEqual(await ui.sl(() => { const p = window.__sl.projects.find(x => x.id === 'p-lock-more'); return p && p.kb.map(d => d.name); }), ['chapter-one.txt'], 'the project lists the file added before the lock');
  await roundOk();
  await until(async () => !(await serverIds()).includes(ids[1]), 'the file on its way not on the server');
});

test('the page logged no errors', () => {
  // The refusals the tests make on purpose: no connection, a full server, a file too large for it, and a Sleutel server that
  // fails (502).
  assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: (net::ERR_INTERNET_DISCONNECTED|the server responded with a status of (507 \(Insufficient Storage\)|502 \(Bad Gateway\)|413 \(Payload Too Large\)))$/.test(e)), []);
});
