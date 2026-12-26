'use strict';
// Settings › Data controls › Backup › Download everything: one .zip with the chats and their attached files, the
// projects and the text of their files, the settings and the scheduled tasks (web/app/features/backup.js; its rules are
// web/app/core/backup-file.js, tested in test/unit/backup-file.test.js). Each download is read here as a restore reads
// it: in the page, with JSZip. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/backup.test.js
//
// The tests build on each other in this order: the first puts in the chats, the project, the task and the settings the
// others find again, and the last one turns encryption on and leaves it on.
//
// Seen failing before features/backup.js (on 07f9675): every test waited in vain for #backupBtn, as Data controls had
// no Backup section.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), fs = require('fs'), http = require('http'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
const asked = [];                                     // every request of the page: [method, path]
// The files of a chat go from the server only with the chat (FILES_GRACE_DAYS as it comes); a server with little room
// on its disk still takes the files of these tests (FILES_MIN_FREE_MB=0).
before(async () => {
  app = await stack({ env: { FILES_MIN_FREE_MB: '0' } }); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  page.on('request', r => { const u = new URL(r.url()); asked.push([r.method(), u.pathname]); });
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const seen = (what, fn, arg, ms = 20000) => page.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); });
const toast = re => seen(`the message ${re}`, ([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test((t.querySelector('.toast-text') || t).textContent); }, [re.source, re.flags], 120000);
const until = async (what, check, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(150); } };
// A picture the browser can draw (random pixels, stored without compression), of about w * h * 3 bytes.
function png(w, h) {
  const raw = crypto.randomBytes((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, crc]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}
const PHOTO = png(600, 580), DOT = png(4, 4);
const NOTES = 'Roses need sun. Tulips need a cold winter. Ünïcödé stays as it is.';
// What the seed holds that a backup never may: a key, the key of the local model, the access token of a connector.
const SECRETS = ['KEY-SEED-9Z', 'LOCALKEY-SEED-3X', 'TOKEN-SEED-7Q'];
const FIXED = ['manifest.json', 'README.txt', 'chats.json', 'projects.json', 'settings.json', 'tasks.json'];
const PATH = /^(files|projects)\/[a-z0-9][a-z0-9-]{0,79}\/[1-9][0-9]{0,4}-[a-z0-9][a-z0-9._-]{0,99}$/;
const text = t => [{ type: 'text', text: t }];
const reply = t => ({ role: 'assistant', content: text(t), provider: 'anthropic', model: 'claude-haiku-5-5' });
const add = (...chats) => ui.sl(list => { const sl = window.__sl; sl.app.chats.unshift(...list); sl.saveChats(); sl.renderAll(); }, chats);
// A call of the API as another client of the account makes it (server-files-move.test.js). The length of the body is
// given: Node sends the body of a DELETE without it otherwise, which the server cannot read.
const direct = (method, route, body) => new Promise((ok, no) => {
  const data = method === 'GET' ? '' : JSON.stringify(body || {});
  const r = http.request({ host: '127.0.0.1', port: app.apiPort, path: '/api' + route, method, headers: { 'content-type': 'application/json', 'x-sleutel': '1', 'content-length': Buffer.byteLength(data) } }, res => {
    let b = ''; res.on('data', d => { b += d; }); res.on('end', () => { try { ok({ status: res.statusCode, json: JSON.parse(b) }); } catch { ok({ status: res.statusCode, json: null }); } });
  });
  r.on('error', no); r.end(data || undefined);
});
const round = () => ui.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });

// Download everything as a person does it: the button, the dialog and its Download. Gives the lines of the dialog, the
// name of the file and its entries ({ name: Buffer }), read in the page as a restore reads them (JSZip of the page).
async function backup() {
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await page.click('#backupBtn');
  await page.waitForSelector('#editor[open]');
  assert.equal(await page.textContent('#edTitle'), 'Download everything');
  assert.equal(await page.textContent('#edSave'), 'Download');
  const notes = await page.$$eval('#edBody .pn-note', ns => ns.map(n => n.textContent));
  const got = page.waitForEvent('download', { timeout: 180000 });
  await page.click('#edSave');
  await seen('the dialog to close once the backup starts', () => !document.getElementById('editor').open);
  const file = await got, buf = fs.readFileSync(await file.path());
  const read = await page.evaluate(async b64 => {
    const z = await window.JSZip.loadAsync(b64, { base64: true }), out = {};
    for (const [name, f] of Object.entries(z.files)) out[name] = f.dir ? null : await f.async('base64');
    return out;
  }, buf.toString('base64'));
  const entries = Object.fromEntries(Object.entries(read).map(([k, v]) => [k, v === null ? null : Buffer.from(v, 'base64')]));
  return { notes, name: file.suggestedFilename(), entries, json: name => JSON.parse(entries[name].toString('utf8')) };
}
const blockWith = (chat, name) => chat.messages.flatMap(m => m.content).find(b => b.fileName === name);

let picChat = '', picFid = '';

test('Download everything gives one zip with chats, Markdown, files, projects with their files, settings and scheduled tasks', async () => {
  // A chat whose picture goes to the server (over 256 kB), as it does when it is attached.
  await page.click('#newChat');
  const n = await page.locator('#chips .chip').count();
  await page.setInputFiles('#file', { name: 'photo.png', mimeType: 'image/png', buffer: PHOTO });
  await page.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n + 1, { timeout: 60000 });
  await ui.say('say: Got the photo.'); await ui.reply(/Got the photo/);
  picChat = await ui.sl(() => window.__sl.current().id);
  const ref = await until('the photo on the server', () => ui.sl(id => { const c = window.__sl.chats.find(x => x.id === id), b = c && c.messages[0].content[0]; return b && b.stored ? b.stored : null; }, picChat));
  picFid = ref.fid;
  await ui.sl(id => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.title = 'Server photo'; sl.saveChats(); }, picChat);
  // A chat with a small picture, kept in the chat itself.
  await add({ id: 'c-dot', title: 'Small picture', pinned: false, createdAt: Date.now(), updatedAt: Date.now(),
    messages: [{ role: 'user', content: [{ type: 'image', fileName: 'dot.png', source: { type: 'base64', media_type: 'image/png', data: DOT.toString('base64') } }, { type: 'text', text: 'A dot' }] }, reply('A dot indeed.')] });
  // A project with a file, a scheduled task, a memory fact, a connector with its token, an API key.
  await ui.sl(async notes => {
    const sl = window.__sl;
    sl.projects.push({ id: 'p-garden', name: 'Garden', kb: [] }); sl.saveProjects();
    await sl.kbAdd(sl.projects.find(p => p.id === 'p-garden'), [new File([notes], 'garden notes.txt', { type: 'text/plain' })]);
    const S = sl.S;
    S.memory.items.push({ id: 'm-fern', text: 'Likes ferns', at: Date.now() });
    S.connectors.push({ id: 'k-cal', name: 'Calendar', url: 'https://mcp.example.com/mcp', token: 'TOKEN-SEED-7Q', on: false });
    S.keys.openai = 'sk-test-KEY-SEED-9Z'; S.localKey = 'LOCALKEY-SEED-3X'; S.name = 'Ada';
    sl.saveSettings();
  }, NOTES);
  const task = { id: 'task-news', title: 'Morning news', prompt: 'say: the news', time: '08:00', repeat: 'daily', days: [], tz: 'Europe/Brussels', provider: 'anthropic', model: 'claude-haiku-5-5', web: true, enabled: true };
  assert.equal((await direct('PUT', '/tasks', { tasks: [task] })).status, 200);
  // A private chat, open: it is never in a backup.
  await ui.sl(() => { const sl = window.__sl; sl.app.chats.unshift({ id: 'c-secret', title: 'Secret plans', private: true, pinned: false, createdAt: Date.now(), updatedAt: Date.now(),
    messages: [{ role: 'user', content: [{ type: 'text', text: 'The secret plans' }] }] }); sl.app.currentId = 'c-secret'; sl.renderAll(); });
  await round();

  // The rows, under their own heading, between Kept aside and Your chats (Restore from backup: test/ui/restore.test.js).
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#setBackup .set-row')].map(r => [r.querySelector('.set-row-name').textContent, r.querySelector('.set-row-desc').textContent])),
    [['Download everything', 'One .zip with your chats, their attached files, your projects and their files, your settings and your scheduled tasks. Private chats are left out.'],
      ['Restore from backup', 'Adds what a backup holds and Sleutel does not have yet. It shows what it will do first.']]);
  assert.deepEqual(await page.evaluate(() => { const b = document.getElementById('backupBtn'); return [b.textContent, b.getAttribute('aria-label')]; }), ['Download', 'Download everything']);
  assert.deepEqual(await page.evaluate(() => { const b = document.getElementById('restoreBtn'), f = document.getElementById('restoreFile');
    return [b.textContent, b.getAttribute('aria-label'), f.type, f.accept, f.hidden, b.closest('.set-row-ctl') === f.parentElement]; }), ['Restore…', 'Restore from backup', 'file', '.zip,application/zip', true, true]);

  const z = await backup();
  await toast(/^Backup downloaded$/);
  assert.deepEqual(z.notes, ['One .zip with your chats, their attached files, your projects and their files, your settings and your scheduled tasks. Private chats are left out.',
    'The backup is readable: keep it somewhere safe.']);
  assert.match(z.name, /^sleutel-backup-\d{4}-\d{2}-\d{2}\.zip$/);
  // Every entry has a name the page made: the fixed ones, a Markdown file per chat, the files by PATH. No folders.
  const names = Object.keys(z.entries);
  for (const name of names) assert.ok(FIXED.includes(name) || /^chats\/[a-z0-9][a-z0-9-]{0,79}\.md$/.test(name) || (PATH.test(name) && !name.includes('..')), `an entry named ${name}`);
  for (const name of FIXED) assert.ok(names.includes(name), `${name} is in the zip`);
  const m = z.json('manifest.json');
  assert.deepEqual([m.app, m.kind, m.version, m.sealed], ['sleutel', 'backup', 1, false]);
  assert.match(m.account, /^[0-9a-f]{16}$/);
  assert.ok(Math.abs(m.madeAt - Date.now()) < 300000);
  assert.deepEqual(Object.keys(m.parts).sort(), ['chats.json', 'projects.json', 'settings.json', 'tasks.json']);
  for (const [name, p] of Object.entries(m.parts)) assert.deepEqual(p, { size: z.entries[name].length, sha: sha(z.entries[name]) }, name);
  assert.deepEqual(m.missing, []);
  assert.match(z.entries['README.txt'].toString('utf8'), /^A backup of Sleutel, made on .+\.\nchats\.json: your chats; /);

  // The chats as Export makes them, without the private one, which is in no entry at all.
  const cj = z.json('chats.json');
  assert.deepEqual([cj.app, cj.kind, cj.version, cj.projects], ['sleutel', 'backup-chats', 2, []]);
  const here = await ui.sl(() => window.__sl.chats.filter(c => !c.private).map(c => c.id).sort());
  assert.deepEqual(cj.chats.map(c => c.id).sort(), here);
  for (const [name, b] of Object.entries(z.entries)) if (b) assert.ok(!b.toString('utf8').includes('Secret plans') && !b.toString('utf8').includes('c-secret'), `${name} holds nothing of the private chat`);
  assert.deepEqual(m.counts, { chats: here.length, attachments: 2, projects: 1, projectFiles: 1, tasks: 1 });
  // The picture of the chat and the photo from the server are in the zip with the bytes they were attached with.
  const dot = blockWith(cj.chats.find(c => c.id === 'c-dot'), 'dot.png'), photo = blockWith(cj.chats.find(c => c.id === picChat), 'photo.png');
  for (const [b, bytes] of [[dot, DOT], [photo, PHOTO]]) {
    assert.equal(b.type, 'text');
    assert.match(b.text, /^<file [^>]*>\[This is a binary file\. It is in the Sleutel backup it came from, as files\//);
    assert.ok(!b.stored && !b.source, 'neither a reference nor the bytes in chats.json');
    assert.deepEqual([b.inBackup.kind, b.inBackup.media_type, b.inBackup.size, b.inBackup.sha], ['image', 'image/png', bytes.length, sha(bytes)]);
    assert.ok(PATH.test(b.inBackup.path));
    assert.deepEqual(z.entries[b.inBackup.path], bytes);
  }
  // Each chat as Markdown, which names its files.
  const md = names.filter(x => x.startsWith('chats/')).map(x => z.entries[x].toString('utf8'));
  assert.equal(md.length, here.length);
  assert.ok(md.some(t => t.startsWith('# Server photo\n') && t.includes('_Attached: photo.png_')), md.join('\n---\n'));
  assert.ok(md.some(t => t.startsWith('# Small picture\n') && t.includes('_Attached: dot.png_')));
  // The project, and the text of its file.
  const pj = z.json('projects.json');
  assert.deepEqual(pj.projects.filter(p => p.id === 'p-garden').map(p => [p.name, p.kb.map(d => d.name)]), [['Garden', ['garden notes.txt']]]);
  assert.equal(pj.files.length, 1);
  const pf = pj.files[0];
  assert.deepEqual([pf.projectId, pf.name, pf.size], ['p-garden', 'garden notes.txt', NOTES.length]);
  assert.match(pf.path, /^projects\/garden-p-garden\/1-garden-notes\.txt$/);
  assert.equal(z.entries[pf.path].toString('utf8'), NOTES);
  assert.equal(pf.sha, sha(z.entries[pf.path]));
  // The scheduled task as the server keeps it, without what the server writes of its runs.
  const tj = z.json('tasks.json');
  assert.deepEqual(tj.tasks.map(t => [t.id, t.title, t.prompt, t.enabled]), [['task-news', 'Morning news', 'say: the news', true]]);
  for (const t of tj.tasks) for (const k of ['lastRun', 'lastResult', 'nextRun']) assert.ok(!(k in t), k);
  // The settings, with the memory and the connector, and no key, token or password anywhere.
  const sj = z.json('settings.json');
  assert.equal(sj.name, 'Ada');
  assert.ok(sj.memory.some(f => f.text === 'Likes ferns'));
  assert.deepEqual(sj.connectors.filter(k => k.id === 'k-cal').map(k => [k.name, k.url, 'token' in k]), [['Calendar', 'https://mcp.example.com/mcp', false]]);
  for (const [name, b] of Object.entries(z.entries)) if (b) for (const s of SECRETS) assert.ok(!b.toString('utf8').includes(s), `${name} holds ${s}`);
});

test('a file the server no longer has is listed as missing, and the toast names it', async () => {
  const gone = await direct('DELETE', `/files/${picChat}/${picFid}`);
  assert.equal(gone.status, 200, `DELETE /files/${picChat}/${picFid}: ${JSON.stringify(gone.json)}`);
  await ui.reload();                                // the page keeps no copy of the photo in its memory after this
  const z = await backup();
  await toast(/^Backup downloaded\. 1 file could not be fetched from the Sleutel server, so the backup names it as missing: photo\.png\.$/);
  const m = z.json('manifest.json');
  assert.deepEqual(m.missing, [{ chat: 'Server photo', file: 'photo.png', size: PHOTO.length, why: 'not-fetched' }]);
  const b = blockWith(z.json('chats.json').chats.find(c => c.id === picChat), 'photo.png');
  assert.ok(b.stored && !b.inBackup, 'the block stays the reference it is');
  assert.equal(m.counts.attachments, 1);
  assert.ok(!Object.keys(z.entries).some(x => x.startsWith('files/server-photo-')), 'no file of that chat in the zip');
});

test('a file over the limit stays out without being fetched, and the dialog says so before the download', async () => {
  // Three files of 190 MB on the server, as far as the chat says (the server has none of them): more than a backup holds.
  const MB190 = 190 * 1048576, fid = n => ('big' + n).padEnd(22, 'q');
  const ref = n => ({ type: 'text', fileName: `big-${n}.png`, text: `<file name="big-${n}.png" type="image/png" size="190.0 MB">[This is a binary file. It is kept on the Sleutel server; reload the page to use it.]</file>`,
    stored: { v: 1, chat: 'c-big', fid: fid(n), kind: 'image', media_type: 'image/png', size: MB190, part: 8 * 1048576, key: 'k'.repeat(43), sha: 'a'.repeat(64) } });
  await add({ id: 'c-big', title: 'Big files', pinned: false, createdAt: Date.now(), updatedAt: Date.now(), messages: [{ role: 'user', content: [ref(1), ref(2), ref(3), { type: 'text', text: 'Three big pictures' }] }, reply('Noted.')] });
  const from = asked.length, z = await backup();
  assert.match(z.notes[1], /^Your attached files take 5\d\d MB\. A backup holds at most 500 MB of them: the largest \(190 MB\) stays out, and the backup names it\.$/, z.notes.join('\n'));
  await toast(/^Backup downloaded\. /);
  const missing = z.json('manifest.json').missing.filter(x => x.chat === 'Big files');
  assert.deepEqual(missing.map(x => x.why).sort(), ['not-fetched', 'not-fetched', 'over-limit']);
  assert.ok(missing.every(x => x.size === MB190 && /^big-\d\.png$/.test(x.file)));
  const out = missing.find(x => x.why === 'over-limit').file, outFid = fid(out.slice(4, 5));
  const gets = asked.slice(from).filter(([meth, p]) => meth === 'GET' && p.startsWith('/api/files/c-big/')).map(([, p]) => p.split('/').pop());
  assert.ok(!gets.includes(outFid), `the file that stays out is not fetched: ${gets.join(' ')}`);
  for (const x of missing.filter(y => y.why === 'not-fetched')) assert.ok(gets.includes(fid(x.file.slice(4, 5))), `${x.file} was asked for`);
  // In chats.json the three stay the references they are.
  const big = z.json('chats.json').chats.find(c => c.id === 'c-big');
  assert.deepEqual(big.messages[0].content.slice(0, 3).map(b => !!b.stored && !b.inBackup), [true, true, true]);
});

test('a chat kept shortened in this browser goes in whole', async () => {
  // Two pictures as features/visuals.js keeps them, about 2.7 MB each: more than the storage of this browser keeps
  // (sync-storage.test.js pictures-fill-storage), so after a reload the copy here is the shortened one.
  await add({ id: 'c-pics', title: 'Made pictures', pinned: false, createdAt: Date.now(), updatedAt: Date.now(),
    messages: [{ role: 'user', content: text('Draw two') }, { ...reply('Here they are.'), images: { ia: { data: 'A'.repeat(2.7e6), mime: 'image/png' }, ib: { data: 'B'.repeat(2.7e6), mime: 'image/png' } } }] });
  await until('the pictures on the server', async () => { await round(); const c = await probe.chatOnServer(app, 'c-pics'); return !!(c && c.messages[1].images && c.messages[1].images.ia.data); }, 60000);
  await round(); await ui.sl(() => window.__sl.sync.pull()); await sleep(1000);
  await ui.reload();
  assert.deepEqual(await ui.sl(() => { const c = window.__sl.chats.find(x => x.id === 'c-pics'); return [!!c._slim, !!c.messages[1].images.ia.data]; }), [true, false], 'the copy here is the shortened one');
  const z = await backup();
  await toast(/^Backup downloaded/);
  const c = z.json('chats.json').chats.find(x => x.id === 'c-pics');
  assert.deepEqual(Object.values(c.messages[1].images).map(p => p.data.length), [2.7e6, 2.7e6], 'its pictures are in the backup');
  assert.ok(!('_slim' in c));
  assert.deepEqual(z.json('manifest.json').missing.filter(x => x.chat === 'Made pictures'), []);
  // The storage of this browser gets its room back for the test after this one.
  await ui.sl(async () => { const sl = window.__sl; sl.sync.deleted(['c-pics']); sl.saveChats(); sl.renderAll(); await sl.sync.push(); });
});

test('Sleutel locked while the backup is made: the backup stops, and nothing is downloaded', async () => {
  const PASS = 'correct horse battery';
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.locator('#lockRow button', { hasText: 'Encrypt with a passphrase' }).click();
  await page.waitForSelector('#editor[open]');
  await ui.sl(() => { document.getElementById('toast').textContent = ''; });
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
  // The chat the test before deleted is in the server's trash, readable: the page asks first whether that goes.
  await page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on');
  if (await page.evaluate(() => document.getElementById('confirm').open)) await page.click('#cfYes');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  // The files of Big files are held at the door, and Sleutel is locked while the backup waits for them.
  const held = [], door = /\/api\/files\/c-big\//, downloads = [], took = d => downloads.push(d);
  await page.route(door, r => { held.push(r); });
  page.on('download', took);
  try {
    await ui.sl(() => window.__sl.openSettingsTab('data'));
    await page.click('#backupBtn');
    await page.waitForSelector('#editor[open]');
    await page.evaluate(() => { window.__backupBtn = document.getElementById('backupBtn'); });     // for the test after this one
    await page.click('#edSave');
    await until('the backup to ask for a file', async () => held.length > 0);
    await ui.sl(() => window.__sl.openSettingsTab('security'));
    await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
    await page.waitForSelector('#unlock[open]');
    await page.unroute(door);
    for (const r of held.splice(0)) await r.continue().catch(() => {});
    await toast(/^Sleutel was locked, so the backup was not made\.$/);
    await sleep(1500);
    assert.equal(downloads.length, 0, 'nothing is downloaded');
  } finally {
    page.off('download', took);
    await page.unroute(door).catch(() => {});
    for (const r of held.splice(0)) await r.continue().catch(() => {});
  }
});

test('while Sleutel is locked, Download says to unlock first and downloads nothing', async () => {
  // Locked, the unlock dialog stands over the page and Settings is emptied: the button as it was drawn before the lock.
  assert.equal(await page.evaluate(() => document.getElementById('unlock').open && !window.__sl.app.vaultKey), true);
  const downloads = [], took = d => downloads.push(d);
  page.on('download', took);
  try {
    const from = asked.length;
    await ui.sl(() => { document.getElementById('toast').textContent = ''; window.__backupBtn.click(); });
    await toast(/^Unlock Sleutel first: a backup needs your chats open\.$/);
    await sleep(1500);
    assert.equal(downloads.length, 0, 'nothing is downloaded');
    assert.equal(await page.evaluate(() => document.getElementById('editor').open), false, 'no dialog opens');
    assert.deepEqual(asked.slice(from).filter(([, p]) => /^\/api\/(files|tasks|kb)\b/.test(p)), [], 'nothing is fetched for a backup');
  } finally { page.off('download', took); }
});
