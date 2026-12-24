'use strict';
// The file store of the API (SERVER-FILES, step 1), seen from outside: real API processes on data folders of their
// own (test/helpers/api-proc.js), signed in as one person, sending files in raw parts and reading them back, and
// what is kept on disk and for how long. The clock of an API is set by the test (makeClock) to see files go.
//   node --test api/test/files.test.js
// Every API here runs with FILES_MIN_FREE_MB=0: the disk of a test machine may have less than 2 GB free.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), crypto = require('crypto');
const { startApi, call, makeClock, peakDuring, canMeasure, BLANK } = require('../../test/helpers/api-proc');
const { OLD, available, startOld } = require('../../test/helpers/old-server');
const folder = require('../../test/helpers/data-folder');

const MB = 1024 * 1024, K = 65536, DAY = 86400e3, HOUR = 3600e3;
const ENV = { FILES_MIN_FREE_MB: '0' };
const FID = 'Fid0000000000000000001', FID2 = 'Fid0000000000000000002';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 10000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(10); }
}
const chat = id => ({ id, title: 'Chat ' + id, pinned: false, createdAt: 1764000000000, updatedAt: 1764000000000, messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }] });

function tmpDir(t, name) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-files-' + name + '-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
async function apiFor(t, { dir = tmpDir(t, 'data'), env = {}, clock } = {}) {
  const api = await startApi({ dir, env: { ...ENV, ...env }, clock });
  t.after(() => api.stop());
  return api;
}
const filesOf = (api, ...p) => path.join(api.user, 'files', ...p);
// Since SYNC step 1 the server's own delete of a chat (POST /batch del) moves it to the trash, which keeps its files while
// the chat can come back. This takes its trash entry away by hand, as the clean-up of the trash (TRASH_DAYS) or Delete for
// good (POST /api/v2/trash/drop) will: from then on the chat counts as deleted at its tombstone, and the grace decides.
const dropTrash = (api, chatId) => { for (const n of fs.readdirSync(path.join(api.user, 'trash'))) if (n.startsWith(chatId + '@')) fs.rmSync(path.join(api.user, 'trash', n)); };

// The requests of the page. A batch of sync is sent labelled, as the page of Release 1 sends it (pv=1 and its tab): since
// SYNC step 1 an unlabelled one (today's page) becomes a proposal and changes no chat (SYNC-DESIGN 3.5). Like that page,
// it names as the base of each chat it puts or deletes the revision the API last gave it (3.3: a put or a delete on
// another base is a conflict and changes nothing); a base the test gives goes first.
const held = new WeakMap();      // api -> (chat id -> the revision of its last put or delete)
async function batch(api, body) {
  const revs = held.get(api) || new Map(), base = {};
  held.set(api, revs);
  for (const id of [...(body.put || []).map(c => c.id), ...(body.del || [])]) if (revs.has(id)) base[id] = revs.get(id);
  const r = await call(api, 'POST', '/api/batch?pv=1&tab=tab-files', { ...body, base: { ...base, ...body.base } });
  if (r.status === 200) for (const [id, rev] of Object.entries(r.json.revs || {})) revs.set(id, rev);
  return r;
}
const create = (api, chatId, fid, size, part) => call(api, 'PUT', `/api/files/${chatId}/${fid}`, { size, part });
async function sendPart(api, chatId, fid, n, buf, headers = {}) {
  const res = await fetch(`${api.url}/api/files/${chatId}/${fid}/${n}`, { method: 'PUT', body: buf, signal: AbortSignal.timeout(60000),
    headers: { 'content-type': 'application/octet-stream', 'x-sleutel': '1', 'x-sha256': sha(buf), ...headers } });
  const text = await res.text(); let json; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const slice = (data, part, n) => data.subarray(n * part, Math.min(data.length, (n + 1) * part));
// A whole file: create (or resume), the parts that are missing (at most `at once` together), done.
async function upload(api, chatId, fid, data, part, { atOnce = 1 } = {}) {
  const c = await create(api, chatId, fid, data.length, part);
  assert.ok(c.status === 201 || c.status === 200, c.text);
  const todo = [];
  for (let n = 0; n < c.json.parts; n++) if (!c.json.have.includes(n)) todo.push(n);
  while (todo.length) {
    const batch = todo.splice(0, atOnce);
    for (const r of await Promise.all(batch.map(n => sendPart(api, chatId, fid, n, slice(data, part, n))))) assert.equal(r.status, 200, r.text);
  }
  const d = await call(api, 'POST', `/api/files/${chatId}/${fid}/done`, {});
  assert.equal(d.status, 200, d.text);
  return d.json;
}
async function download(api, chatId, fid, range) {
  const res = await fetch(`${api.url}/api/files/${chatId}/${fid}`, { headers: range ? { range } : {}, signal: AbortSignal.timeout(60000) });
  return { status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) };
}
const listed = async (api, chatId) => (await call(api, 'GET', '/api/files' + (chatId ? '?chat=' + chatId : ''))).json;
const entry = async (api, chatId, fid) => (await listed(api, chatId)).files.find(f => f.fid === fid);
// Every path under a folder, with what each file holds (its sha) and its mode.
function tree(root) {
  const out = {};
  const walk = rel => {
    const p = path.join(root, rel), st = fs.statSync(p);
    out[rel || '.'] = { dir: st.isDirectory(), mode: st.mode & 0o777, sha: st.isDirectory() ? '' : sha(fs.readFileSync(p)) };
    if (st.isDirectory()) for (const name of fs.readdirSync(p).sort()) walk(rel ? path.join(rel, name) : name);
  };
  if (fs.existsSync(root)) walk('');
  return out;
}

test('a 20 MiB file goes up in 1 MiB and in 8 MiB parts and comes back whole and by ranges, byte for byte', async t => {
  const api = await apiFor(t), data = crypto.randomBytes(20 * MB);
  for (const [fid, part] of [[FID, MB], [FID2, 8 * MB]]) {
    const d = await upload(api, 'chat-big', fid, data, part, { atOnce: 4 });
    assert.equal(d.parts, Math.ceil(20 * MB / part)); assert.ok(d.done > 0);
    const all = await download(api, 'chat-big', fid);
    assert.equal(all.status, 200); assert.ok(all.body.equals(data), 'the whole file');
    for (const [range, start, end] of [['bytes=0-0', 0, 0], [`bytes=${MB - 1}-${MB}`, MB - 1, MB], [`bytes=${8 * MB - 5}-${8 * MB + 5}`, 8 * MB - 5, 8 * MB + 5],
      ['bytes=-1000', 20 * MB - 1000, 20 * MB - 1], [`bytes=${20 * MB - 10}-`, 20 * MB - 10, 20 * MB - 1], [`bytes=${3 * MB + 17}-${19 * MB}`, 3 * MB + 17, 19 * MB]]) {
      const r = await download(api, 'chat-big', fid, range);
      assert.equal(r.status, 206, range); assert.equal(r.headers['content-range'], `bytes ${start}-${end}/${data.length}`);
      assert.ok(r.body.equals(data.subarray(start, end + 1)), `${fid} ${range}`);
    }
  }
  const l = await listed(api);
  assert.equal(l.used, 40 * MB); assert.equal(l.count, 2);
  assert.deepEqual(l.files.map(f => [f.fid, f.part, f.parts, f.state]), [[FID, MB, 20, 'waiting'], [FID2, 8 * MB, 3, 'waiting']]);
  assert.deepEqual(fs.readdirSync(filesOf(api, 'chat-big', FID2)).sort(), ['meta.json', 'p0', 'p1', 'p2'], 'the parts stay parts: never joined');
});

test('a part whose connection is cut keeps nothing, the server stays up, and the upload resumes', async t => {
  const api = await apiFor(t), data = crypto.randomBytes(3 * MB + 5), up = filesOf(api, 'chat-cut', FID + '.up');
  assert.equal((await create(api, 'chat-cut', FID, data.length, MB)).status, 201);
  assert.equal((await sendPart(api, 'chat-cut', FID, 0, slice(data, MB, 0))).status, 200);
  await new Promise(resolve => {
    const sock = net.connect(api.port, '127.0.0.1'), buf = slice(data, MB, 1);
    sock.on('error', () => {});
    sock.write(`PUT /api/files/chat-cut/${FID}/1 HTTP/1.1\r\nHost: sleutel\r\nContent-Type: application/octet-stream\r\nX-Sleutel: 1\r\nX-Sha256: ${sha(buf)}\r\nContent-Length: ${buf.length}\r\n\r\n`);
    sock.write(buf.subarray(0, buf.length >> 1), () => setTimeout(() => { sock.destroy(); resolve(); }, 100));
  });
  await until(() => !fs.readdirSync(up).some(n => n.endsWith('.tmp')), 'the temporary part to go');
  assert.deepEqual(fs.readdirSync(up).sort(), ['meta.json', 'p0']);
  assert.equal((await call(api, 'GET', '/api/health')).status, 200);
  const again = await create(api, 'chat-cut', FID, data.length, MB);
  assert.equal(again.status, 200); assert.deepEqual(again.json.have, [0]);
  assert.equal((await entry(api, 'chat-cut', FID)).have, 1);
  await upload(api, 'chat-cut', FID, data, MB);
  assert.ok((await download(api, 'chat-cut', FID)).body.equals(data));
});

test('a download is an attachment that nothing caches, sniffs or runs, and says it takes ranges', async t => {
  const api = await apiFor(t), data = Buffer.from('<html><script>alert(1)</script></html>');
  await upload(api, 'chat-head', FID, data, K);
  const r = await download(api, 'chat-head', FID);
  assert.equal(r.status, 200); assert.ok(r.body.equals(data));
  for (const [h, v] of Object.entries({ 'content-type': 'application/octet-stream', 'content-length': String(data.length), 'accept-ranges': 'bytes', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'content-disposition': 'attachment', 'content-security-policy': "default-src 'none'; sandbox" })) assert.equal(r.headers[h], v, h);
  const past = await download(api, 'chat-head', FID, `bytes=${data.length}-`);
  assert.equal(past.status, 416); assert.equal(past.headers['content-range'], `bytes */${data.length}`); assert.deepEqual(JSON.parse(past.body), { error: 'range', size: data.length });
  assert.equal((await download(api, 'chat-head', FID, 'bytes=0-1,3-4')).status, 200, 'several ranges: the whole file');
  const up = await create(api, 'chat-head', FID2, 2 * K, K);
  assert.equal(up.status, 201);
  const busy = await download(api, 'chat-head', FID2);
  assert.equal(busy.status, 409); assert.deepEqual(JSON.parse(busy.body), { error: 'uploading', left: 2 });
});

test('the guard: a part sent as JSON, or a JSON route sent as octet-stream, is refused', async t => {
  const api = await apiFor(t), buf = Buffer.alloc(100, 1);
  await create(api, 'chat-guard', FID, 100, K);
  const asJson = await sendPart(api, 'chat-guard', FID, 0, buf, { 'content-type': 'application/json' });
  assert.equal(asJson.status, 403); assert.deepEqual(asJson.json, { error: 'Missing X-Sleutel header' });
  const noHeader = await sendPart(api, 'chat-guard', FID, 0, buf, { 'x-sleutel': '' });
  assert.equal(noHeader.status, 403);
  for (const [method, route] of [['PUT', `/api/files/chat-guard/${FID2}`], ['POST', `/api/files/chat-guard/${FID}/done`], ['DELETE', `/api/files/chat-guard/${FID}`], ['DELETE', '/api/files/chat-guard'], ['POST', '/api/batch']]) {
    const r = await call(api, method, route, JSON.stringify({ size: 1, part: K }), { plain: true, headers: { 'content-type': 'application/octet-stream', 'x-sleutel': '1' } });
    assert.equal(r.status, 403, method + ' ' + route); assert.deepEqual(r.json, { error: 'Missing X-Sleutel header' });
  }
  assert.equal(fs.existsSync(filesOf(api, 'chat-guard', FID2 + '.up')), false);
  assert.deepEqual(fs.readdirSync(filesOf(api, 'chat-guard', FID + '.up')), ['meta.json']);
});

test('memory: a 64 MiB upload, four parts at once, is streamed to disk', async t => {
  const api = await apiFor(t);
  if (!canMeasure(api.pid)) return t.skip('the memory of a process cannot be read here (/proc)');
  // A fresh process grows by up to some 30 MiB at its first large upload whatever it does with the bytes (the heap
  // finds its size, and the buffers the sockets read into are freed only at the next collection); after that, an
  // upload that streams grows by a few MiB, and one of 256 MiB no more. So a small upload goes first. Measured on
  // 19 December 2026: this store grew by 23 MiB here, and the same store holding each part in memory before writing
  // it by 45 to 48 MiB (78 to 83 MiB without the first upload): the bound tells the two apart.
  await upload(api, 'chat-memory', FID2, crypto.randomBytes(16 * MB), 8 * MB, { atOnce: 2 });
  const data = crypto.randomBytes(64 * MB);
  const m = await peakDuring(api, () => upload(api, 'chat-memory', FID, data, 8 * MB, { atOnce: 4 }));
  assert.ok(m.grew < 32 * MB, `the API grew by ${Math.round(m.grew / MB)} MiB`);
  t.diagnostic(`the API grew by ${(m.grew / MB).toFixed(1)} MiB during a 64 MiB upload`);
  const back = await peakDuring(api, () => download(api, 'chat-memory', FID));
  assert.ok(back.result.body.equals(data));
  assert.ok(back.grew < 32 * MB, `the API grew by ${Math.round(back.grew / MB)} MiB while it sent the file`);
  t.diagnostic(`the API grew by ${(back.grew / MB).toFixed(1)} MiB during its download`);
});

test('the server\'s own delete (POST /batch del) with FILES_GRACE_DAYS=0: the trash keeps the file, and once the trash entry is gone the file goes at once', async t => {
  const api = await apiFor(t, { env: { FILES_GRACE_DAYS: '0' } });
  assert.equal((await batch(api, { put: [chat('chat-del')] })).status, 200);
  await upload(api, 'chat-del', FID, Buffer.alloc(1000, 7), K);
  assert.equal((await entry(api, 'chat-del', FID)).state, 'live');
  assert.equal((await batch(api, { del: ['chat-del'] })).status, 200);
  await sleep(200);      // the settle after the delete has run
  assert.deepEqual(await entry(api, 'chat-del', FID).then(e => [e.state, e.due]), ['trash', null], 'a chat in the trash can come back, with its files');
  assert.equal((await download(api, 'chat-del', FID)).status, 200);
  dropTrash(api, 'chat-del'); await api.restart();      // the sweep at the start settles it
  await until(async () => (await download(api, 'chat-del', FID)).status === 404, 'the file to go');
  assert.equal(fs.existsSync(filesOf(api, 'chat-del')), false);
  const log = api.log.join('');
  assert.ok(log.includes('chat-del'), 'the removal is logged, by folder hash and chat id');
  assert.equal(log.split(api.email).length, log.split('DEV MODE').length, 'the e-mail address only in the DEV MODE line of each start');
});

// Loaded into an API (NODE_OPTIONS) to stop it the way kill -9 or a power cut does, in the middle of the first removal
// of a stored file: its meta.json goes first (the order readdir gives on ext4), then half its parts, then the process.
const STOP_IN_REMOVAL = `'use strict';
const fs = require('fs'), path = require('path'), rmSync = fs.rmSync;
fs.rmSync = function (p, o) {
  const f = String(p);
  if (o && o.recursive && f.includes(path.sep + 'files' + path.sep) && fs.existsSync(path.join(f, 'meta.json'))) {
    fs.unlinkSync(path.join(f, 'meta.json'));
    const names = fs.readdirSync(f);
    for (const n of names.slice(0, names.length >> 1)) fs.unlinkSync(path.join(f, n));
    process.kill(process.pid, 'SIGKILL');
  }
  return rmSync.apply(this, arguments);
};
`;

test('an API stopped (kill -9) in the middle of a removal leaves nothing that the next start does not remove', async t => {
  const dir = tmpDir(t, 'kill'), stop = path.join(tmpDir(t, 'preload'), 'stop-in-removal.js');
  fs.writeFileSync(stop, STOP_IN_REMOVAL);
  const api = await apiFor(t, { dir, env: { FILES_GRACE_DAYS: '0', NODE_OPTIONS: `--require ${stop}` } });
  await batch(api, { put: [chat('chat-kill')] });
  await upload(api, 'chat-kill', FID, crypto.randomBytes(40 * K + 1), K);
  // The person deletes the chat, as the page does: the delete (since SYNC step 1 it goes to the trash, which keeps the
  // files), then the removal of its files.
  assert.equal((await batch(api, { del: ['chat-kill'] })).status, 200);
  await call(api, 'DELETE', '/api/files/chat-kill', {}).catch(() => {});      // the answer may be lost: the process stops in the middle
  await api.gone;
  assert.equal(api.child.signalCode, 'SIGKILL', 'the API stopped in the middle of the removal');
  const left = fs.readdirSync(filesOf(api, 'chat-kill'));
  assert.equal(left.length, 1, String(left));
  assert.equal(fs.existsSync(path.join(filesOf(api, 'chat-kill', left[0]), 'meta.json')), false, 'what is left has lost its meta.json');
  const again = await apiFor(t, { dir });
  await until(() => !fs.existsSync(filesOf(again, 'chat-kill')), 'files/chat-kill to go at the start');
  assert.deepEqual(fs.readdirSync(path.join(again.user, 'files')), []);
  const l = await listed(again);
  assert.equal(l.used, 0); assert.equal(l.count, 0);
});

test('with the default grace a deleted chat\'s files stay 7 days, and are gone after a restart with the clock 8 days on', async t => {
  const clock = makeClock(tmpDir(t, 'clock')), api = await apiFor(t, { clock });
  await batch(api, { put: [chat('chat-grace')] });
  await upload(api, 'chat-grace', FID, Buffer.alloc(1000, 7), K);
  const d = (await batch(api, { del: ['chat-grace'] })).json.revs['chat-grace'];
  assert.equal((await entry(api, 'chat-grace', FID)).state, 'trash', 'first the chat is in the trash');
  dropTrash(api, 'chat-grace');
  const e = await entry(api, 'chat-grace', FID);
  assert.equal(e.state, 'deleted'); assert.equal(e.due, d + 7 * DAY, 'the grace counts from the delete');
  assert.equal((await download(api, 'chat-grace', FID)).status, 200);
  clock.set(d + 7 * DAY - 60000); await api.restart();
  assert.equal((await download(api, 'chat-grace', FID)).status, 200, 'a minute before the grace is over');
  clock.set(d + 8 * DAY); await api.restart();
  assert.equal((await download(api, 'chat-grace', FID)).status, 404);
  assert.equal(fs.existsSync(filesOf(api, 'chat-grace')), false);
});

test('a branch keeps its files: a copy for the new chat shares the parts on the disk and outlives the chat it came from', async t => {
  const clock = makeClock(tmpDir(t, 'clock')), api = await apiFor(t, { clock }), data = crypto.randomBytes(5 * K + 3);
  await batch(api, { put: [chat('chat-source')] });
  await upload(api, 'chat-source', FID, data, K);
  const c = await call(api, 'PUT', `/api/files/chat-branch/${FID2}`, { from: { chat: 'chat-source', fid: FID } });
  assert.equal(c.status, 201, c.text); assert.deepEqual(c.json.have, [0, 1, 2, 3, 4, 5]);
  await batch(api, { put: [chat('chat-branch')] });
  for (let n = 0; n < 6; n++) {
    const copy = fs.statSync(filesOf(api, 'chat-branch', FID2, 'p' + n));
    assert.equal(copy.ino, fs.statSync(filesOf(api, 'chat-source', FID, 'p' + n)).ino, `p${n} is shared, not written again`); assert.equal(copy.mode & 0o777, 0o600);
  }
  const l = await listed(api);
  assert.equal(l.used, 2 * data.length, 'the quota counts the copy'); assert.equal(l.count, 2);
  const d = (await batch(api, { del: ['chat-source'] })).json.revs['chat-source'];
  dropTrash(api, 'chat-source');
  clock.set(d + 8 * DAY); await api.restart();
  assert.equal((await download(api, 'chat-source', FID)).status, 404, 'the file of the deleted chat is gone');
  const b = await download(api, 'chat-branch', FID2);
  assert.equal(b.status, 200); assert.ok(b.body.equals(data), 'the branch has its file, byte for byte');
  assert.equal(fs.statSync(filesOf(api, 'chat-branch', FID2, 'p0')).nlink, 1);
  assert.equal((await entry(api, 'chat-branch', FID2)).state, 'live');
});

test('a chat put again within the grace keeps its files', async t => {
  const clock = makeClock(tmpDir(t, 'clock')), api = await apiFor(t, { clock });
  await batch(api, { put: [chat('chat-back')] });
  await upload(api, 'chat-back', FID, Buffer.alloc(1000, 7), K);
  const d = (await batch(api, { del: ['chat-back'] })).json.revs['chat-back'];
  assert.ok((await batch(api, { put: [chat('chat-back')], base: { 'chat-back': d } })).json.revs['chat-back'] > d, 'put on the revision of its delete: a device that kept it on purpose (it had changed it since)');
  assert.equal((await entry(api, 'chat-back', FID)).state, 'live');
  clock.set(d + 30 * DAY); await api.restart();
  assert.equal((await download(api, 'chat-back', FID)).status, 200);
});

test('a chat never pushed keeps its files 6 days and loses them at 8', async t => {
  const clock = makeClock(tmpDir(t, 'clock')), api = await apiFor(t, { clock });
  await upload(api, 'chat-never', FID, Buffer.alloc(1000, 7), K);
  const e = await entry(api, 'chat-never', FID);
  assert.equal(e.state, 'waiting'); assert.equal(e.due, e.at + 7 * DAY);
  clock.set(e.at + 6 * DAY); await api.restart();
  assert.equal((await download(api, 'chat-never', FID)).status, 200);
  clock.set(e.at + 8 * DAY); await api.restart();
  assert.equal((await download(api, 'chat-never', FID)).status, 404);
});

test('a chat in the trash and a chat with a waiting proposal keep their files after 30 days', async t => {
  const dir = tmpDir(t, 'release1'), clock = makeClock(tmpDir(t, 'clock'));
  folder.release1(dir, { chats: [{ rev: 100, data: chat('chat-live') }], deleted: { 'chat-trashed': 300, 'chat-proposed': 310 },
    trash: [{ id: 'chat-trashed', rev: 200, data: chat('chat-trashed') }], legacy: [{ pid: '0001-p0-proposal', kind: 'chat', id: 'chat-proposed', data: chat('chat-proposed') }] });
  const api = await apiFor(t, { dir, clock });
  for (const id of ['chat-live', 'chat-trashed', 'chat-proposed']) await upload(api, id, FID, Buffer.alloc(500, 3), K);
  const states = async () => Object.fromEntries((await listed(api)).files.map(f => [f.chat, [f.state, f.due]]));
  assert.deepEqual(await states(), { 'chat-live': ['live', null], 'chat-proposed': ['proposal', null], 'chat-trashed': ['trash', null] });
  clock.set(Date.now() + 30 * DAY); await api.restart();
  for (const id of ['chat-live', 'chat-trashed', 'chat-proposed']) assert.equal((await download(api, id, FID)).status, 200, id);
  assert.deepEqual(await states(), { 'chat-live': ['live', null], 'chat-proposed': ['proposal', null], 'chat-trashed': ['trash', null] });
});

test('an upload with a part missing is gone after 25 hours; leftover parts are gone after a restart', async t => {
  const clock = makeClock(tmpDir(t, 'clock')), api = await apiFor(t, { clock });
  assert.equal((await create(api, 'chat-half', FID, 2 * K, K)).status, 201);
  assert.equal((await sendPart(api, 'chat-half', FID, 0, Buffer.alloc(K, 1))).status, 200);
  assert.equal((await create(api, 'chat-left', FID, 2 * K, K)).status, 201);
  assert.equal((await sendPart(api, 'chat-left', FID, 0, Buffer.alloc(K, 1))).status, 200);
  const at = (await entry(api, 'chat-half', FID)).at, left = filesOf(api, 'chat-left', FID + '.up');
  await api.stop();
  for (const name of [`p1.${api.pid + 100000}.${at}.tmp`, `meta.json.1.${at}.tmp`, `p0.1.${at}.tmp`]) fs.writeFileSync(path.join(left, name), 'half a part', { mode: 0o600 });
  await api.start();
  assert.deepEqual(fs.readdirSync(left).sort(), ['meta.json', 'p0'], 'the leftovers went, the part that was whole stays');
  assert.deepEqual((await create(api, 'chat-left', FID, 2 * K, K)).json.have, [0]);
  clock.set(at + 23 * HOUR); await api.restart();
  assert.equal(fs.existsSync(filesOf(api, 'chat-half', FID + '.up')), true);
  clock.set(at + 25 * HOUR); await api.restart();
  assert.equal(fs.existsSync(filesOf(api, 'chat-half')), false);
  assert.equal(await entry(api, 'chat-half', FID), undefined);
  assert.equal(fs.existsSync(left), false, 'resumed just after the restart, so unfinished for 24 hours as well');
});

test('with FILES_QUOTA_MB=0 the store is off: every /files route is 404, and nothing is written', async t => {
  const api = await apiFor(t, { env: { FILES_QUOTA_MB: '0' } });
  for (const [method, route, body] of [['GET', '/api/files'], ['GET', '/api/files?chat=chat-off'], ['PUT', `/api/files/chat-off/${FID}`, { size: 1, part: K }], ['PUT', `/api/files/chat-off/${FID}/0`, {}],
    ['POST', `/api/files/chat-off/${FID}/done`, {}], ['GET', `/api/files/chat-off/${FID}`], ['DELETE', `/api/files/chat-off/${FID}`, {}], ['DELETE', '/api/files/chat-off', {}]]) {
    const r = await call(api, method, route, body);
    assert.equal(r.status, 404, method + ' ' + route); assert.deepEqual(r.json, { error: 'Not found' });
  }
  // No route takes bytes then, so a part sent as the page sends it meets the guard first (the page asks GET /files first).
  assert.equal((await sendPart(api, 'chat-off', FID, 0, Buffer.alloc(10))).status, 403);
  assert.equal(fs.existsSync(path.join(api.user, 'files')), false);
});

test('on disk: folders 0700, files 0600, and nothing outside users/<hash>/files', async t => {
  const api = await apiFor(t), data = crypto.randomBytes(3 * K + 1);
  await batch(api, { put: [chat('chat-disk')] });
  await listed(api);
  const before = Object.keys(tree(api.dir)).filter(p => !p.startsWith(path.join('users', path.basename(api.user), 'files')));
  await upload(api, 'chat-disk', FID, data, K);
  await create(api, 'chat-disk', FID2, 2 * K, K); await sendPart(api, 'chat-disk', FID2, 1, Buffer.alloc(K, 2));
  await upload(api, 'chat-other', FID, data, K);
  await download(api, 'chat-disk', FID, 'bytes=5-70000');
  const inside = tree(path.join(api.user, 'files'));
  assert.ok(Object.keys(inside).length > 10);
  for (const [p, f] of Object.entries(inside)) assert.equal(f.mode, f.dir ? 0o700 : 0o600, p);
  assert.deepEqual(Object.keys(tree(api.dir)).filter(p => !p.startsWith(path.join('users', path.basename(api.user), 'files'))), before);
  assert.deepEqual((await call(api, 'DELETE', `/api/files/chat-disk/${FID}`, {})).json, { removed: true });
  assert.deepEqual((await call(api, 'DELETE', '/api/files/chat-disk', {})).json, { removed: 1, busy: 0 });
  assert.deepEqual((await call(api, 'DELETE', '/api/files/chat-other', {})).json, { removed: 1, busy: 0 });
  assert.deepEqual(fs.readdirSync(path.join(api.user, 'files')), [], 'the chat folders went with their last file');
  assert.equal((await listed(api)).used, 0);
});

for (const ref of ['main', 'solid']) {
  test(`rollback: the API of ${ref} (${OLD[ref]}) serves a folder that holds files/ and leaves it as it is`, { skip: available(OLD[ref]) || false }, async t => {
    const dir = tmpDir(t, 'rollback'), data = crypto.randomBytes(2 * K + 3);
    let api = await apiFor(t, { dir });
    await batch(api, { put: [chat('chat-roll'), chat('chat-stays')] });
    await upload(api, 'chat-roll', FID, data, K);
    await create(api, 'chat-stays', FID, 2 * K, K); await sendPart(api, 'chat-stays', FID, 0, Buffer.alloc(K, 5));
    await api.stop();
    const before = tree(path.join(api.user, 'files'));
    const old = await startOld({ ref: OLD[ref], dir, env: { ...ENV } }); t.after(() => old.stop());
    const sync = await call(old, 'GET', '/api/sync?since=0');
    assert.equal(sync.status, 200);
    assert.deepEqual(sync.json.chats.map(c => c.data.id).sort(), ['chat-roll', 'chat-stays']);
    assert.equal((await call(old, 'POST', '/api/batch', { put: [chat('chat-during')], del: ['chat-roll'] })).status, 200);
    assert.equal((await call(old, 'GET', `/api/files/chat-roll/${FID}`)).status, 404, 'the old API does not know the route');
    await old.stop();
    assert.deepEqual(tree(path.join(api.user, 'files')), before, 'files/ is as it was');
    api = await apiFor(t, { dir });
    const e = await entry(api, 'chat-roll', FID);
    assert.equal(e.state, 'deleted', 'back on this API, the files follow what the old one did to their chat');
    assert.ok(e.due > Date.now() + 6 * DAY);
    assert.ok((await download(api, 'chat-roll', FID)).body.equals(data));
    assert.equal((await entry(api, 'chat-stays', FID)).have, 1);
  });
}

test('the blank settings of the test helpers include the five FILES_ names', () => {
  for (const name of ['FILES_MAX_MB', 'FILES_PART_MB', 'FILES_QUOTA_MB', 'FILES_MIN_FREE_MB', 'FILES_GRACE_DAYS']) assert.equal(BLANK[name], '', name);
});
