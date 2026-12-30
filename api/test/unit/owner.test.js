'use strict';
// The owner of the site (lib/owner.js): the people who use the server and a check of it, for the address OWNER_EMAIL
// names and nobody else. Built on a data folder of its own in the temp directory, with the real accounts, files and
// ledger, a pretend runner and a clock the tests move. Addresses are made up; what looks like a key is put together here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createOwner, ownerCheck } = require('../../lib/owner');
const readConfig = require('../../lib/config');
const createFiles = require('../../lib/files');
const createAccounts = require('../../lib/accounts');
const { createLedger, createLimits } = require('../../lib/ledger');
const { fakeClock, call } = require('./fakes');

const MB = 1024 * 1024, GiB = 1024 * MB;
const NOW = Date.UTC(2026, 11, 30, 12, 0, 0), STARTED = Date.UTC(2026, 11, 30, 2, 10, 0);
const OWNER = 'owner@example.test', FRIEND = 'friend@example.test', QUIET = 'quiet@example.test';
const hash = email => crypto.createHash('sha256').update(email).digest('hex').slice(0, 32);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-owner-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
// The regular files under a folder, in bytes, as the owner's count should find them (links not followed).
const sizeOf = dir => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, d) => n + (d.isSymbolicLink() ? 0 : d.isDirectory() ? sizeOf(path.join(dir, d.name)) : d.isFile() ? fs.statSync(path.join(dir, d.name)).size : 0), 0);

// A data folder with an account per address: its meta.json, as the sign-in writes it, and a ledger of this month
// (December 2026) when spent is given (in micro-dollars, n answers), and more files by their path in the folder.
let folders = 0;
function dataFolder(people = {}) {
  const dataDir = path.join(tmp, 'data-' + ++folders);
  fs.mkdirSync(path.join(dataDir, 'users'), { recursive: true });
  for (const [email, { meta = true, spent, n = 0, more = {} }] of Object.entries(people)) {
    const dir = path.join(dataDir, 'users', hash(email));
    fs.mkdirSync(dir, { recursive: true });
    if (meta) put(path.join(dir, 'meta.json'), { email, createdAt: '2026-11-02T09:30:00.000Z', seenAt: '2026-12-28' });
    if (spent != null) put(path.join(dir, 'site-ledger.json'), { v: 1, months: { '2026-11': { cost: 99e6, n: 9, by: {} }, '2026-12': { cost: spent, n, by: { 'claude-sonnet-5': { in: 1000, out: 500, cr: 0, cw: 0, n, cost: spent } } } } });
    for (const [rel, v] of Object.entries(more)) put(path.join(dir, rel), v);
  }
  return dataDir;
}
// The parts of a site as server.js puts them together, on that folder. limits: the text of the file of limits (none
// without it). runner: the runner's status for an owner (the name of a folder), or null without RUNNER_URL.
function site(dataDir, { ownerEmail = OWNER, siteKey = true, siteLimit = 20e6, limits, runner = null, statfs, after, fsp, backupState, clock = fakeClock(NOW) } = {}) {
  const files = createFiles({ now: clock.now, pid: process.pid }), logs = [];
  const accounts = createAccounts({ dir: path.join(dataDir, 'users'), files, now: clock.now });
  const ledger = createLedger({ files, now: clock.now, later: () => 0, cancel: () => {} });
  const lim = createLimits({ file: limits == null ? '' : '/owner/limits', siteLimit, statFile: () => ({ mtimeMs: 1, size: limits.length, ino: 1 }), readFile: () => limits, now: clock.now });
  const owner = createOwner({ ownerEmail, dirs: accounts.dirs, emailOf: accounts.emailOf, metaOf: accounts.metaOf, ledger, limitOf: lim.limitOf, siteKey: !!siteKey, siteLimit,
    limitsInfo: () => ({ ...lim.info(), badLines: lim.badLines() }), runnerStatus: runner, dataDir, statfs: statfs || (async () => ({ bsize: 4096, blocks: 10e6, bavail: 3e6 })),
    minFree: 2048 * MB, started: STARTED, clientVersion: '0.4.0', ...(backupState ? { backupState } : {}), now: clock.now, log: (...a) => logs.push(a.join(' ')),
    ...(after ? { after } : {}), ...(fsp ? { fsp } : {}) });
  return { owner, logs, clock, ledger };
}
const ask = (owner, route, email = OWNER) => call(owner, 'GET', route, { email });
const people = async (owner, email) => { const r = await ask(owner, '/owner/people', email); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const health = async (owner, email) => { const r = await ask(owner, '/owner/health', email); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
// A runner's status of an owner, as runner/lib/status.js answers it (only what the owner's check reads, and more).
const status = (running, stopped = 0) => ({ ok: true, images: [{ key: 'base', title: 'Base', print: 'x' }, { key: 'dev', title: 'Dev' }],
  sandboxes: [...Array(running).fill({ state: 'running', env: 'default', box: 'b' }), ...Array(stopped).fill({ state: 'stored', env: 'default' })], limits: {}, defaults: {} });
// fs.promises, with the walks counted (a walk lists the data folder itself once) and, with gate, the first listing of
// the data folder held until gate.open().
function countedFs(dataDir, gate) {
  const out = { walks: 0, lists: 0, ...fs.promises };
  out.readdir = async (dir, opts) => {
    out.lists++;
    if (path.resolve(dir) === path.resolve(dataDir)) { out.walks++; if (gate && out.walks === 1) await gate.held; }
    return fs.promises.readdir(dir, opts);
  };
  return out;
}
const gated = () => { let open; const held = new Promise(r => (open = r)); return { held, open: () => open() }; };
// Timers that fire only when the test says: after(ms) is a promise kept until fire(ms) fires every timer of that length.
function handTimers() {
  const due = [];
  return { asked: () => due.map(t => t.ms), after: ms => new Promise(r => due.push({ ms, r })), fire: ms => { for (const t of due.filter(x => x.ms === ms)) t.r(); } };
}
const ticks = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

test('the owner routes answer 403 to everyone but the owner, and say nothing else', async () => {
  const dataDir = dataFolder({ [OWNER]: { spent: 3.2e6, n: 4 }, [FRIEND]: {} });
  const fsp = countedFs(dataDir), asked = [], runner = async o => { asked.push(o); return status(0); };
  const refused = async (owner, email) => {
    for (const route of ['/owner/people', '/owner/health']) {
      const r = await ask(owner, route, email);
      assert.deepEqual([r.status, r.body], [403, { error: 'owner only' }], `${route} for ${JSON.stringify(email)}`);
    }
  };
  // No owner set: nobody, the address the owner would have included.
  const none = site(dataDir, { ownerEmail: readConfig({ DEV_EMAIL: 'd@example.test' }).ownerEmail, fsp, runner });
  for (const email of [OWNER, FRIEND, '', undefined]) await refused(none.owner, email);
  // OWNER_EMAIL in capitals and with spaces around it still names the owner, as config.js reads it.
  const set = site(dataDir, { ownerEmail: readConfig({ DEV_EMAIL: 'd@example.test', OWNER_EMAIL: '  OWNER@Example.TEST ' }).ownerEmail, fsp, runner });
  // A caller who is not the owner: another address; the owner's with a space around it (another account folder), a plus
  // part, a trailing dot, or a Cyrillic о in place of the Latin o; a domain alone; nothing.
  for (const email of [FRIEND, ' ' + OWNER, OWNER + ' ', 'owner+site@example.test', OWNER + '.', '\u043ewner@example.test', 'example.test', '', null]) await refused(set.owner, email);
  assert.equal(fsp.walks, 0, 'a refused request counts no sizes');
  assert.deepEqual(asked, [], 'and asks the runner nothing');
  assert.equal((await ask(set.owner, '/owner/people', OWNER)).status, 200, 'the owner is let in');
  assert.equal((await ask(set.owner, '/owner/health', OWNER)).status, 200);
  // The check server.js hands to the storage (/me) is the same.
  const is = ownerCheck('owner@example.test');
  assert.deepEqual([OWNER, ' ' + OWNER, 'owner+site@example.test', '\u043ewner@example.test', null].map(is), [true, false, false, false, false]);
  assert.deepEqual([OWNER, FRIEND].map(ownerCheck(null)), [false, false]);
  assert.equal(set.owner.isOwner(OWNER), true); assert.equal(none.owner.isOwner(OWNER), false);
});

test('the people are every account with exactly these fields', async () => {
  const dataDir = dataFolder({ [OWNER]: { spent: 3.2e6, n: 12 }, [FRIEND]: { spent: 20.37e6, n: 40, more: { 'chats/chat-1.json': 'x'.repeat(5000) } },
    // a meta.json that holds more than the sign-in writes there: only the three fields of a row are taken from it
    [QUIET]: { more: { 'meta.json': { email: QUIET, createdAt: '2026-11-02T09:30:00.000Z', seenAt: '2026-12-28', device: 'the laptop at home' } } } });
  fs.mkdirSync(path.join(dataDir, 'users', 'f'.repeat(32)));      // a folder without meta.json (made by hand, or half made)
  put(path.join(dataDir, 'users', 'f'.repeat(32), 'index.json'), { chats: {} });
  const runner = async o => status(o === hash(FRIEND) ? 1 : 0, 2);
  const { owner } = site(dataDir, { limits: `${OWNER} = none\n${FRIEND} = 5\n`, runner });
  const got = await people(owner);
  assert.equal(got.month, '2026-12');
  assert.deepEqual(Object.keys(got).sort(), ['month', 'people']);
  for (const row of got.people) assert.deepEqual(Object.keys(row).sort(), ['bytes', 'createdAt', 'email', 'limit', 'requests', 'sandboxes', 'seenAt', 'spent']);
  const dirOf = e => path.join(dataDir, 'users', e ? hash(e) : 'f'.repeat(32));
  assert.deepEqual(got.people, [
    { email: FRIEND, createdAt: '2026-11-02T09:30:00.000Z', seenAt: '2026-12-28', spent: 20.37, limit: 5, requests: 40, bytes: sizeOf(dirOf(FRIEND)), sandboxes: 1 },
    { email: OWNER, createdAt: '2026-11-02T09:30:00.000Z', seenAt: '2026-12-28', spent: 3.2, limit: null, requests: 12, bytes: sizeOf(dirOf(OWNER)), sandboxes: 0 },
    { email: QUIET, createdAt: '2026-11-02T09:30:00.000Z', seenAt: '2026-12-28', spent: 0, limit: 20, requests: 0, bytes: sizeOf(dirOf(QUIET)), sandboxes: 0 },
    { email: null, createdAt: null, seenAt: null, spent: 0, limit: 20, requests: 0, bytes: sizeOf(dirOf(null)), sandboxes: 0 },
  ], 'by what was spent this month, highest first, then by address; November is not this month');
  // Without the site's key nothing is counted or limited: no limit.
  const keyless = site(dataDir, { siteKey: false, runner: null });
  assert.deepEqual((await people(keyless.owner)).people.map(p => [p.email, p.limit, p.sandboxes]), [[FRIEND, null, null], [OWNER, null, null], [QUIET, null, null], [null, null, null]]);
});

test('nothing of a key, a chat, a message or a file name is in either answer', async () => {
  const word = () => crypto.randomBytes(6).toString('hex');
  const key = ['sk', 'ant', 'api03', crypto.randomBytes(16).toString('base64url')].join('-'), title = 'Quillwort ' + word(), said = 'Marmalade ' + word(), file = 'report-' + word() + '.pdf';
  const command = 'echo ' + word(), prompt = 'Summarise ' + word();
  const secrets = { settings: { keys: { anthropic: key }, provider: 'anthropic' } };
  const more = {
    'settings.json': { rev: 1, data: secrets.settings }, 'index.json': { chats: { 'chat-1': 1 }, deleted: {} },
    'chats/chat-1.json': { rev: 1, data: { id: 'chat-1', title, messages: [{ role: 'user', content: [{ type: 'text', text: said }] }] } },
    'files/chat-1/F1/meta.json': { name: file, size: 3, type: 'application/pdf' }, 'files/chat-1/F1/0': 'pdf',
    'sandbox-log.jsonl': JSON.stringify({ t: 1, what: 'run', cmd: command }) + '\n', 'tasks.json': { tasks: [{ id: 'task-1', prompt }] },
  };
  const dataDir = dataFolder({ [OWNER]: { spent: 1e6, n: 1, more }, [FRIEND]: { spent: 2e6, n: 2, more } });
  const { owner } = site(dataDir, { runner: async () => ({ ...status(1), sandboxes: [{ state: 'running', box: 'sbx-' + command, env: title }] }) });
  owner.seen({ status: 401, body: said, headers: { 'x-api-key': key } });
  const text = JSON.stringify([await people(owner), await health(owner)]);
  for (const bad of [key, title, said, file, command, prompt, 'users/', dataDir, tmp, hash(OWNER), hash(FRIEND), 'site-ledger', 'meta.json']) assert.ok(!text.includes(bad), 'the answers hold ' + bad);
  assert.ok(!JSON.stringify(await health(owner)).includes('@'), 'the health names nobody');
});

test('sizes are counted once in ten minutes, one walk at a time, without following a link', async () => {
  const dataDir = dataFolder({ [OWNER]: { more: { 'chats/chat-1.json': 'x'.repeat(3000), 'kb/doc.json': 'y'.repeat(700) } }, [FRIEND]: {} });
  const outside = path.join(tmp, 'outside-' + folders);
  put(path.join(outside, 'big.bin'), Buffer.alloc(2 * MB)); put(path.join(outside, 'deep', 'more.bin'), Buffer.alloc(MB));
  fs.symlinkSync(path.join(outside, 'big.bin'), path.join(dataDir, 'users', hash(OWNER), 'big-link'));
  fs.symlinkSync(outside, path.join(dataDir, 'users', hash(FRIEND), 'folder-link'));
  fs.symlinkSync(outside, path.join(dataDir, 'outside-link'));
  const gate = gated(), fsp = countedFs(dataDir, gate), timers = handTimers();
  const { owner, clock } = site(dataDir, { fsp, after: timers.after });
  // While the first walk runs, both routes answer with what is known: nothing yet; a second request walks no more.
  const first = people(owner), second = health(owner);
  await ticks(); timers.fire(2000);
  const [p1, h1] = await Promise.all([first, second]);
  assert.deepEqual(p1.people.map(p => p.bytes), [null, null], 'null while it is counted');
  assert.deepEqual(h1.data, { bytes: null, counted: false });
  assert.equal(fsp.walks, 1, 'one walk at a time');
  gate.open();
  const own = sizeOf(path.join(dataDir, 'users', hash(OWNER))), friend = sizeOf(path.join(dataDir, 'users', hash(FRIEND)));
  assert.ok(own > 3700, 'the owner keeps their chat and their file');
  const byMail = async () => Object.fromEntries((await people(owner)).people.map(p => [p.email, p.bytes]));
  assert.deepEqual(await byMail(), { [OWNER]: own, [FRIEND]: friend }, 'a link is not followed: neither a file nor a folder outside');
  assert.deepEqual((await health(owner)).data, { bytes: sizeOf(dataDir), counted: true }, 'the total of the data folder, without what links lead to');
  assert.equal(fsp.walks, 1);
  clock.tick(9 * 60e3); put(path.join(dataDir, 'users', hash(FRIEND), 'chats', 'new.json'), 'z'.repeat(1000));
  assert.deepEqual(await byMail(), { [OWNER]: own, [FRIEND]: friend }, 'kept for ten minutes');
  assert.equal(fsp.walks, 1);
  clock.tick(61e3);
  assert.deepEqual(await byMail(), { [OWNER]: own, [FRIEND]: friend + 1000 }, 'counted again after ten minutes');
  assert.equal(fsp.walks, 2);
});

test('a runner that does not answer in five seconds leaves sandboxes null', async () => {
  const emails = Array.from({ length: 10 }, (_, i) => `person-${i}@example.test`);
  const dataDir = dataFolder(Object.fromEntries(emails.map((e, i) => [e, { spent: (10 - i) * 1e6, n: 1 }])));
  // One account the runner never answers for: it waits five seconds for it, at most four accounts at a time.
  let timers = handTimers(), hang = hash(emails[5]), inFlight = 0, most = 0, asked = [];
  const runner = o => { asked.push(o); inFlight++; most = Math.max(most, inFlight); if (o === hang || hang === '*') return new Promise(() => {}); return Promise.resolve(status(1)).finally(() => inFlight--); };
  let s = site(dataDir, { runner, after: ms => timers.after(ms) });
  const got = people(s.owner);
  await ticks(); timers.fire(2000); await ticks();
  assert.deepEqual(timers.asked().filter(ms => ms !== 2000), [5000], 'the runner is waited for five seconds');
  timers.fire(5000);
  const shown = new Map((await got).people.map(p => [hash(p.email), p.sandboxes]));
  assert.ok(most <= 4, 'at most four accounts are asked at a time: ' + most);
  assert.equal(shown.get(hang), null, 'the one the runner did not answer for');
  assert.deepEqual([...shown].filter(([o]) => o !== hang).map(([, n]) => n), Array(9).fill(1), 'those it answered for keep their count');
  // The health says so: the runner answers (on a server with many accounts or a slow Docker not every status fits in the
  // five seconds), and there is no sum of what runs, as not every account was counted.
  timers = handTimers();
  const h = health(s.owner); await ticks(); timers.fire(2000); await ticks(); timers.fire(5000);
  assert.deepEqual((await h).runner, { set: true, reachable: true, images: ['base', 'dev'], running: null });
  // A runner that answers for nobody: after five seconds nothing more is asked, every count is null, and the health
  // says it does not answer.
  timers = handTimers(); hang = '*'; asked = []; inFlight = 0; most = 0;
  s = site(dataDir, { runner, after: ms => timers.after(ms) });
  const none = people(s.owner); await ticks(); timers.fire(2000); await ticks(); timers.fire(5000);
  assert.deepEqual((await none).people.map(p => p.sandboxes), Array(10).fill(null));
  assert.equal(asked.length, 4, 'once the five seconds are over, no account more is asked');
  timers = handTimers();
  const silent = health(s.owner); await ticks(); timers.fire(2000); await ticks(); timers.fire(5000);
  assert.deepEqual((await silent).runner, { set: true, reachable: false, images: [], running: null });
  // A runner that answers nothing usable (an error, a page of another server) is as one that does not answer.
  for (const answer of [null, { ok: false }, 'Bad gateway', { images: 'x', sandboxes: 'y' }]) {
    const odd = site(dataDir, { runner: async () => answer });
    assert.deepEqual((await people(odd.owner)).people.map(p => p.sandboxes), Array(10).fill(null), JSON.stringify(answer));
    assert.deepEqual((await health(odd.owner)).runner, { set: true, reachable: false, images: [], running: null });
  }
  const answers = site(dataDir, { runner: async () => status(2, 1) });
  assert.deepEqual((await health(answers.owner)).runner, { set: true, reachable: true, images: ['base', 'dev'], running: 20 }, 'the running sandboxes of all people');
  const unset = site(dataDir, { runner: null });
  assert.deepEqual((await health(unset.owner)).runner, { set: false, reachable: false, images: [], running: null }, 'without RUNNER_URL');
  // What is in users/ besides the account folders (a file, a folder made by hand) is no person and is not asked of the
  // runner, which refuses such a name: it would make the runner look as if it did not answer.
  fs.writeFileSync(path.join(dataDir, 'users', 'notes.txt'), 'x'); fs.mkdirSync(path.join(dataDir, 'users', 'Old copy'));
  const named = [], tidy = site(dataDir, { runner: async o => { named.push(o); return status(1); } });
  assert.deepEqual((await health(tidy.owner)).runner, { set: true, reachable: true, images: ['base', 'dev'], running: 10 });
  assert.equal((await people(tidy.owner)).people.length, 10, 'a row per account folder only');
  assert.ok(named.length && named.every(o => /^[a-f0-9]{32}$/.test(o)), named.join(' '));
});

test('the health says what the route last heard, the disk, the data and the versions, and no e-mail', async () => {
  const dataDir = dataFolder({ [OWNER]: { spent: 1e6, n: 1 } });
  const s = site(dataDir, { limits: `${OWNER} = none\n${FRIEND} = 5\n# a comment\nfriend@example.test: $5\n`, runner: async () => status(1) });
  const h0 = await health(s.owner);
  assert.deepEqual(Object.keys(h0).sort(), ['at', 'backup', 'claude', 'data', 'disk', 'runner', 'versions']);
  assert.deepEqual(h0.claude, { key: true, limit: 20, limitsFile: { set: true, readable: true, lines: 2, bad: 1, badLines: [4] }, lastOk: null, lastError: null }, 'nothing heard yet');
  assert.equal(h0.at, NOW);
  s.owner.seen({ ok: true }); const ok = s.clock.now();
  s.clock.tick(60e3); s.owner.seen({ status: 401 }); const refused = s.clock.now();
  s.owner.seen({ status: 'teapot' }); s.owner.seen({ reason: 'gossip' }); s.owner.seen(null); s.owner.seen({ ok: 'yes' });
  assert.deepEqual([(await health(s.owner)).claude.lastOk, (await health(s.owner)).claude.lastError], [ok, { at: refused, status: 401 }], 'what makes no sense is not kept');
  s.clock.tick(60e3); s.owner.seen({ reason: 'silent', detail: 'the body' });
  assert.deepEqual((await health(s.owner)).claude.lastError, { at: s.clock.now(), reason: 'silent' }, 'only the moment and what it was');
  assert.deepEqual(h0.disk, { free: 4096 * 3e6, total: 4096 * 10e6, low: false });
  assert.deepEqual(h0.versions, { started: STARTED, client: '0.4.0' });
  assert.deepEqual(h0.backup, { set: false }, 'no nightly copy yet');
  assert.deepEqual(h0.runner, { set: true, reachable: true, images: ['base', 'dev'], running: 1 });
  assert.deepEqual((await health(s.owner)).data, { bytes: sizeOf(dataDir), counted: true });
  // A disk under what the file store keeps free plus a gigabyte is low; one that cannot be asked is said by its code only.
  const low = site(dataDir, { statfs: async () => ({ bsize: 1024, blocks: 4 * 1024 * 1024, bavail: 3 * 1024 * 1024 - 1 }) });
  assert.deepEqual((await health(low.owner)).disk, { free: 3 * GiB - 1024, total: 4 * GiB, low: true });
  const broken = site(dataDir, { statfs: async p => { throw Object.assign(new Error(`EIO: i/o error, statfs '${p}'`), { code: 'EIO' }); } });
  assert.deepEqual((await health(broken.owner)).disk, { free: null, total: null, low: null });
  assert.ok(broken.logs.some(l => /EIO/.test(l)) && !broken.logs.some(l => l.includes(dataDir)), broken.logs.join('\n'));
  // Without the site's key and a limit; with a nightly copy (step 4) its state as it is.
  const plain = site(dataDir, { siteKey: false, siteLimit: null, backupState: () => ({ set: true, keep: 14 }) });
  const h = await health(plain.owner);
  assert.deepEqual([h.claude.key, h.claude.limit, h.claude.limitsFile, h.backup], [false, null, { set: false, readable: true, lines: 0, bad: 0, badLines: [] }, { set: true, keep: 14 }]);
  assert.ok(!JSON.stringify([h0, h]).includes('@'), 'no address');
});

// The nightly copy (lib/backup.js) as the health says it: not set up, a folder for the copies inside the data folder,
// the last good copy with the next time, and the last failure; never a path or an address.
test('the health tells the nightly copy', async () => {
  const { createBackup } = require('../../lib/backup');
  const dataDir = dataFolder({ [OWNER]: { spent: 1e6, n: 1, more: { 'chats/c1.json': '{"title":"a chat"}' } } });
  const clock = fakeClock(NOW);
  let room = Infinity;
  const copies = dir => createBackup({ dataDir, dir, keep: 14, hour: 2, reserve: 2048 * MB + GiB, now: clock.now, log: () => {}, free: () => room });
  const of = async b => { await b.tick(); return (await health(site(dataDir, { clock, backupState: b.state }).owner)).backup; };
  assert.deepEqual(await of(copies('')), { set: false }, 'without BACKUP_DIR');
  const inside = await of(copies(path.join(dataDir, 'copies')));
  assert.deepEqual([inside.set, inside.why, inside.last], [true, 'inside', null]);
  const dir = dataDir + '-copies', b = copies(dir);
  const made = await of(b);
  assert.deepEqual(made, { set: true, keep: 14, hour: 2, why: null, lastError: null, next: Date.UTC(2026, 11, 31, 2),
    last: { name: '2026-12-30', ...JSON.parse(fs.readFileSync(path.join(dir, '2026-12-30', 'backup.json'), 'utf8')) } });
  assert.deepEqual([made.last.at, made.last.files, made.last.copied], [NOW, 3, 3]);
  room = 0; clock.set(Date.UTC(2026, 11, 31, 2, 1));
  const failed = await of(b);
  assert.deepEqual([failed.last.name, failed.lastError, failed.next], ['2026-12-30', { at: Date.UTC(2026, 11, 31, 2, 1), why: 'disk' }, Date.UTC(2027, 0, 1, 2)]);
  for (const h of [inside, made, failed]) assert.ok(!/[/@]/.test(JSON.stringify(h)), JSON.stringify(h));
});

// A runner that refuses some statuses at once (an error for them, or a runner that goes away halfway) is not taken for
// one that answers: only statuses cut off by the five seconds are taken for a slow runner.
test('a runner that refuses some statuses at once is not said to answer', async () => {
  const emails = Array.from({ length: 6 }, (_, i) => `person-${i}@example.test`);
  const dataDir = dataFolder(Object.fromEntries(emails.map(e => [e, { spent: 1e6, n: 1 }])));
  let i = 0;
  const half = site(dataDir, { runner: async () => (i++ % 2 ? null : status(1)) });
  const h1 = (await health(half.owner)).runner;
  assert.deepEqual([h1.reachable, h1.running], [false, null], 'half the statuses refused: ' + JSON.stringify(h1));
  let j = 0;
  const gone = site(dataDir, { runner: async () => (j++ === 0 ? status(1) : null) });
  const h2 = (await health(gone.owner)).runner;
  assert.deepEqual([h2.reachable, h2.running], [false, null], 'gone after the first status: ' + JSON.stringify(h2));
});

// An address with a character that looks like another (lib/auth.js addressOf) is not the owner's: lower case makes
// U+212A KELVIN SIGN + eeper@ keeper@, and NFKC a fullwidth or a ligature the plain letters. The sign-in refuses such an
// address, and config.js refuses such an OWNER_EMAIL; the check of the owner does not let one by either, whoever asks it.
test('an address that only looks like the owner\'s is not the owner, also where lower case would make it so', async () => {
  const keeper = 'keeper@example.test', is = ownerCheck(keeper);
  const looks = ['\u212Aeeper@example.test', '\u212AEEPER@EXAMPLE.TEST', '\uFF4Beeper@example.test', 'keeper@ex\uFF41mple.test', 'keeper@example.tes\uFF54', '\uFB01@example.test'];
  assert.deepEqual([keeper, 'Keeper@Example.Test', ...looks].map(is), [true, true, ...looks.map(() => false)]);
  assert.deepEqual([keeper, '\u212Aeeper@example.test'].map(ownerCheck('\u212Aeeper@example.test')), [false, false], 'an owner given with such characters is nobody');
  const dataDir = dataFolder({ [keeper]: { spent: 1e6, n: 1 } });
  const { owner } = site(dataDir, { ownerEmail: keeper });
  for (const email of looks) for (const route of ['/owner/people', '/owner/health']) {
    const r = await ask(owner, route, email);
    assert.deepEqual([r.status, r.body], [403, { error: 'owner only' }], `${route} for ${JSON.stringify(email)}`);
  }
  assert.equal((await ask(owner, '/owner/people', keeper)).status, 200);
});
