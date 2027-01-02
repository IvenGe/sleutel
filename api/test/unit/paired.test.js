'use strict';
// Paired devices (lib/paired.js, DESIGN device-control §3): pairing, the records, how a device proves itself, the relay
// between the page and a device, run ids, the limits, the activity log and the sweep. A data folder in a temporary
// place (lib/files.js as the server has it), a clock and timers that only move when a test says so (fakes.js),
// made-up random bytes, and ECDSA keys made here at run time. No server runs and nothing goes to the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const createPaired = require('../../lib/paired');
const createAudit = require('../../lib/audit');
const createFiles = require('../../lib/files');
const createLimiter = require('../../lib/limiter');
const { fakeClock, fakeTimers, fakeRes, call } = require('./fakes');

const ORIGIN = 'https://sleutel.example.org', HOST = 'sleutel.example.org';
const MIN = 60e3, DAY = 86400e3;
const VECTORS = path.join(__dirname, '..', '..', '..', 'clients', 'protocol', 'vectors');
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
const hex = n => crypto.randomBytes(n).toString('hex');
const folderOf = email => crypto.createHash('sha256').update(email).digest('hex').slice(0, 32);
const CODE = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

function newKey(curve = 'prime256v1') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: curve });
  return { privateKey, pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
}
const sign = (key, text) => crypto.sign('sha256', Buffer.from(text), { key: key.privateKey, dsaEncoding: 'der' }).toString('base64url');

// A server: its data folder with three people in it (ann and bob may sign in), the activity log of audit.js, the limits
// of server.js, and the part. page(...) calls a page route as ann (or email); client(...) a client route as app.js does.
function server(t, { limits = {}, enter = ['ann@example.com', 'bob@example.com'] } = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-paired-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const clock = fakeClock(), timers = fakeTimers(clock), real = createFiles({ now: clock.now, pid: process.pid }), writes = [];
  // lib/files.js as the server has it, and the order in which its durable writes came (paths below the data folder)
  const files = { ...real, writeJsonDurable: (f, v) => { writes.push(path.relative(data, f)); return real.writeJsonDurable(f, v); },
    writeTextDurable: (f, t) => { writes.push(path.relative(data, f)); return real.writeTextDurable(f, t); } };
  let seq = 0;
  const random = n => crypto.createHash('sha256').update('made-up ' + (++seq)).digest().subarray(0, n);      // made up, and other bytes every time
  const allowed = new Set(enter), settings = new Map(), logged = [];
  const dirOf = email => path.join(data, 'users', folderOf(email));
  for (const email of ['ann@example.com', 'bob@example.com', 'cas@example.com']) {
    fs.mkdirSync(dirOf(email), { recursive: true });
    fs.writeFileSync(path.join(dirOf(email), 'meta.json'), JSON.stringify({ email, createdAt: '2026-01-01T00:00:00.000Z', seenAt: '2026-01-15' }));
  }
  const audit = createAudit({ settingsOf: dir => settings.get(dir) || {}, now: clock.now, log: (...a) => logged.push(a.join(' ')) });
  // The limits as server.js gives them (paired.js limitsOf), with those a test names instead.
  const limitsNow = () => ({ ...createPaired.limitsOf(createLimiter, clock.now), ...limits });
  const make = (f = files) => createPaired({ dataDir: data, files: f, mayEnter: e => allowed.has(e), record: audit.record, now: clock.now, random, later: timers.later, cancelLater: timers.cancel,
    log: (...a) => logged.push(a.join(' ')), limits: (s.limits = limitsNow()), clientVersion: 'none' });
  const s = { data, clock, timers, files, writes, allowed, settings, audit, logged, dirOf, bodyReads: 0 };
  s.paired = make();
  // The API after a restart (an update, a crash): a new part on the same data folder, clock and timers, with nothing in
  // memory. files: what it writes through (a disk that refuses a write).
  s.restart = (f = files) => (s.paired = make(f));
  s.page = async (method, route, body, { email = 'ann@example.com', res, host = HOST, proto = 'https' } = {}) => {
    const r = await call(s.paired, method, route, { email, account: { dir: dirOf(email) }, body, res, req: { headers: { host, ...(proto ? { 'x-forwarded-proto': proto } : {}) } } });
    assert.ok(r.found, 'a route ' + method + ' ' + route);
    return { status: r.status, body: r.body };
  };
  // wait: a promise the body waits for, as a body that comes in slowly (the poll's body is read after its headers).
  s.client = (method, pathname, { headers = {}, text = '', host = HOST, addr = '203.0.113.7', wait } = {}) => {
    const res = fakeRes();
    let answer; const done = new Promise(r => { answer = r; });
    const reply = (status, body) => { res.status = status; res.writableEnded = true; answer({ status, body }); };
    const req = { headers: { host, 'content-type': 'application/json', 'x-sleutel': '1', ...headers } };
    // As http.js reads a body: max (a route that takes less than every body may) refuses a longer one with 413.
    const body = async ({ raw, max } = {}) => {
      if (wait) await wait;
      s.bodyReads++; const bytes = Buffer.from(text);
      if (max !== undefined && bytes.length > max) throw Object.assign(new Error('Request body too large'), { code: 413 });
      const b = text ? JSON.parse(text) : {}; return raw ? { body: b, bytes } : b;
    };
    Promise.resolve(s.paired.clientGate.handle({ req, res, method, path: pathname.replace(/^\/api/, ''), pathname, body, reply, ua: 'sleutel-client/0.1.0 (linux)', addr }))
      .catch(e => answer({ status: 500, error: e }));
    return { done, res };
  };
  s.lines = (email = 'ann@example.com') => { try { return fs.readFileSync(path.join(dirOf(email), 'sandbox-log.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
  s.record = (email = 'ann@example.com') => JSON.parse(fs.readFileSync(path.join(dirOf(email), 'paired.json'), 'utf8'));
  s.index = () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'paired', 'index.json'), 'utf8')); } catch { return null; } };
  s.count = () => { try { return fs.readFileSync(path.join(data, 'paired', 'count'), 'utf8'); } catch { return null; } };
  // a page request that waits (act, wait): it gets to its wait, the clock moves on by ms, and its answer comes
  s.after = async (ms, promise) => { await flush(); timers.advance(ms); await flush(); return promise; };
  return s;
}

// A Sleutel client as far as the server can tell: a key made now, a run id, and requests signed as PROTOCOL.md says.
function device(s, { name = 'Laptop', system = 'windows', osText = 'Windows 11', origin = ORIGIN, key = newKey(), run = hex(16) } = {}) {
  const d = { key, origin, run, name, id: null, check: null };
  d.headers = (method, pathname, text, o = {}) => {
    const time = String((typeof o.time === 'function' ? o.time() : o.time) ?? s.clock.now()), nonce = o.nonce ?? hex(16), run = o.run ?? d.run, id = o.id ?? d.id;
    const base = createPaired.canonical.request({ origin: o.origin ?? d.origin, device: id, method, path: pathname, time, nonce, run,
      bodySha256: crypto.createHash('sha256').update(text).digest('hex') });
    return { 'x-sleutel-device': id, 'x-sleutel-time': time, 'x-sleutel-nonce': nonce, 'x-sleutel-run': run, 'x-sleutel-sig': sign(o.key ?? d.key, base) };
  };
  // A signed request; o: time, nonce, run, key, origin (what is signed), host (where it arrives), headers (laid over it).
  d.send = (route, body = {}, o = {}) => {
    const text = JSON.stringify(body), pathname = '/api/client/' + route;
    return s.client('POST', pathname, { headers: { ...d.headers('POST', pathname, text, o), ...(o.headers || {}) }, text, host: o.host, addr: o.addr, wait: o.wait });
  };
  d.ask = (route, body, o) => d.send(route, body, o).done;
  d.poll = (body = {}, o) => d.send('poll', body, o);
  d.pair = async (code, o = {}) => {
    const c = createPaired.normalCode(code);
    const body = { code, key: d.key.pub, name, os: system, osText, kind: system === 'android' ? 'phone' : 'computer', client: '0.1.0', can: ['commands'],
      proof: sign(o.proofKey ?? d.key, createPaired.canonical.pair({ origin: o.proofOrigin ?? d.origin, code: o.proofCode ?? c, key: d.key.pub })), ...o.body };
    const r = await s.client('POST', '/api/client/pair', { text: JSON.stringify(body), addr: o.addr, host: o.host }).done;
    if (r.status === 200) { d.id = r.body.id; d.check = r.body.check; }
    return r;
  };
  return d;
}

// A device paired with ann (or email), confirmed on the page.
async function pairOne(s, opts = {}) {
  const email = opts.email || 'ann@example.com';
  const code = (await s.page('POST', '/paired/code', {}, { email })).body.code;
  const d = device(s, opts);
  const r = await d.pair(code);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const c = await s.page('POST', '/paired/confirm', { id: d.id }, { email });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  return d;
}
const RUN = { do: 'run', command: 'git status', timeout: 60 };
const act = (s, d, job = RUN, more = {}, o = {}) => s.page('POST', '/paired/act', { device: d.id, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'model', to: 'Anthropic', tainted: [], job, ...more }, o);
// The device takes the jobs a poll brought: it says so in its next poll, which stays open.
async function take(d, first) {
  const got = await first.done;
  assert.equal(got.status, 200, JSON.stringify(got.body));
  const next = d.poll({ acked: got.body.jobs.map(j => j.id) });
  await flush();
  return { jobs: got.body.jobs, next };
}

/* ---------------- pairing ---------------- */

test('a pairing code belongs to the account that made it, works once and lasts 10 minutes', async t => {
  const s = server(t), t0 = s.clock.now();
  const made = await s.page('POST', '/paired/code', {});
  assert.equal(made.status, 200);
  assert.match(made.body.code, CODE, '8 characters of Crockford base32, shown with a dash');
  assert.equal(made.body.expires, t0 + 10 * MIN);
  assert.equal(made.body.link, `${ORIGIN}/#pair=${made.body.code}`);
  assert.equal((await s.page('POST', '/paired/code', {}, { host: '127.0.0.1:8787', proto: null })).body.link.startsWith('http://127.0.0.1:8787/#pair='), true, 'a server reached without Cloudflare: its own address');

  const d = device(s), other = device(s, { name: 'Phone', system: 'android', osText: 'Android 15' });
  assert.deepEqual((await s.page('POST', '/paired/pending', { code: made.body.code })).body, { waiting: true, expires: t0 + 10 * MIN });
  const r = await d.pair(made.body.code.toLowerCase());
  assert.equal(r.status, 200, 'the code is read in any case, with or without its dash');
  assert.match(r.body.id, /^pd-[0-9abcdefghjkmnpqrstvwxyz]{16}$/);
  assert.match(r.body.check, /^\d{6}$/);
  assert.deepEqual((await s.page('POST', '/paired/pending', { code: made.body.code }, { email: 'bob@example.com' })).body, { expired: true }, 'bob does not see ann\'s pairing');
  assert.equal((await s.page('POST', '/paired/confirm', { id: d.id }, { email: 'bob@example.com' })).status, 404, 'nor can he confirm it');
  assert.deepEqual((await s.page('POST', '/paired/pending', { code: made.body.code })).body, { device: { id: d.id, name: 'Laptop', os: 'windows', osText: 'Windows 11', kind: 'computer', check: d.check } });
  assert.deepEqual(await other.pair(made.body.code), { status: 401, body: { error: 'code' } }, 'a code works once');
  assert.equal((await s.page('POST', '/paired/confirm', { id: d.id })).status, 200);
  assert.deepEqual((await s.page('GET', '/paired', undefined)).body.devices.map(x => x.name), ['Laptop']);
  assert.deepEqual((await s.page('GET', '/paired', undefined, { email: 'bob@example.com' })).body.devices, []);

  const late = await s.page('POST', '/paired/code', {});
  s.clock.tick(10 * MIN - 1);
  assert.equal((await device(s).pair(late.body.code)).status, 200, 'a moment before its 10 minutes are up');
  const later = await s.page('POST', '/paired/code', {});
  s.timers.advance(10 * MIN);
  assert.deepEqual(await device(s).pair(later.body.code), { status: 401, body: { error: 'code' } }, 'after 10 minutes');
  assert.deepEqual((await s.page('POST', '/paired/pending', { code: later.body.code })).body, { expired: true });
  assert.deepEqual(await device(s).pair('K7Q4-M2XD'), { status: 401, body: { error: 'code' } }, 'a code nobody made');
});

test('pairing tries are capped for the whole server; the per-address cap only helps', async t => {
  const s = server(t);
  const tries = (n, addr) => Promise.all(Array.from({ length: n }, (_, k) => device(s).pair('0000-000' + (k % 10), { addr: typeof addr === 'function' ? addr(k) : addr })));
  const one = await tries(20, '198.51.100.1');
  assert.deepEqual([...new Set(one.map(r => r.status))], [401], 'a wrong code, 20 times from one address');
  assert.deepEqual(await device(s).pair('0000-0000', { addr: '198.51.100.1' }), { status: 429, body: { error: 'busy' } }, 'the 21st from that address in the minute');
  const many = await tries(80, k => `198.51.100.${k + 2}`);
  assert.deepEqual([...new Set(many.map(r => r.status))], [401], 'others are not held up by that one');
  const code = (await s.page('POST', '/paired/code', {})).body.code;
  assert.deepEqual(await device(s).pair(code, { addr: '192.0.2.200' }), { status: 429, body: { error: 'busy' } },
    'the 101st try of the minute is refused, from a new address and with a good code: addresses can be made up, the whole server\'s cap is the guard');
  s.clock.tick(MIN);
  assert.equal((await device(s).pair(code, { addr: '192.0.2.200' })).status, 200, 'a minute later');
});

test('pairing needs proof of the key: a signature over the origin and the code by the new key', async t => {
  const s = server(t), code = (await s.page('POST', '/paired/code', {})).body.code, d = device(s);
  assert.equal((await d.pair(code, { body: { proof: undefined } })).status, 400, 'no proof');
  assert.deepEqual(await d.pair(code, { proofKey: newKey() }), { status: 401, body: { error: 'proof' } }, 'signed by another key');
  assert.deepEqual(await d.pair(code, { proofOrigin: 'https://other.example.org' }), { status: 401, body: { error: 'proof' } }, 'over another server\'s address');
  assert.deepEqual(await d.pair(code, { host: 'other.example.org' }), { status: 401, body: { error: 'proof' } }, 'reached at another address than it signed');
  assert.deepEqual(await d.pair(code, { proofCode: 'ZZZZZZZZ' }), { status: 401, body: { error: 'proof' } }, 'over another code');
  for (const key of [newKey('secp384r1').pub, crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), 'not a key', '', 42])
    assert.equal((await d.pair(code, { body: { key } })).status, 400, 'a key that is no P-256 public key: ' + String(key).slice(0, 20));
  assert.equal((await d.pair(code)).status, 200, 'none of those used the code up');
  const local = device(s, { origin: 'http://127.0.0.1:8787' }), c2 = (await s.page('POST', '/paired/code', {})).body.code;
  assert.equal((await local.pair(c2, { host: '127.0.0.1:8787' })).status, 200, 'a server reached by plain http (on your own computer) is that address');
});

test('the check code is the first 8 bytes of sha256 of the key, modulo 1,000,000, as 6 digits', async t => {
  const s = server(t);
  const own = key => String(crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest().readBigUInt64BE(0) % 1000000n).padStart(6, '0');
  let small = null;
  for (let k = 0; k < 200 && !small; k++) { const key = newKey(); if (own(key.pub) < '100000') small = key; }
  assert.ok(small, 'a key whose number has fewer than 6 digits');
  for (const key of [newKey(), small]) {
    const d = device(s, { key }), code = (await s.page('POST', '/paired/code', {})).body.code;
    assert.equal((await d.pair(code)).body.check, own(key.pub));
    assert.equal(createPaired.checkCode(key.pub), own(key.pub));
    assert.equal((await s.page('POST', '/paired/pending', { code })).body.device.check, own(key.pub), 'the page shows the same one');
  }
  assert.match(createPaired.checkCode(small.pub), /^0\d{5}$/, 'written with its zeros in front');
});

test('a pairing waits for the page and is gone 10 minutes later without it; cancel drops it', async t => {
  const s = server(t), code = (await s.page('POST', '/paired/code', {})).body.code, d = device(s), t0 = s.clock.now();
  await d.pair(code);
  const first = d.poll(); await flush();
  s.timers.advance(50e3 - 1); await flush();
  assert.equal(first.res.status, null, 'it waits for the page');
  s.timers.advance(1);
  assert.deepEqual(await first.done, { status: 200, body: { pending: true, now: t0 + 50e3 } });
  s.timers.advance(10 * MIN - 50e3 - 10e3);
  const second = d.poll(); await flush();
  s.timers.advance(10e3);
  assert.deepEqual(await second.done, { status: 401, body: { error: 'expired' } }, '10 minutes after the code was used, also to a poll that waits');
  assert.deepEqual(await d.ask('poll'), { status: 401, body: { error: 'expired' } }, 'and it stays so');
  assert.deepEqual((await s.page('POST', '/paired/pending', { code })).body, { expired: true });
  assert.equal((await s.page('POST', '/paired/confirm', { id: d.id })).status, 404);

  const e = device(s, { name: 'Phone' }), c2 = (await s.page('POST', '/paired/code', {})).body.code;
  await e.pair(c2);
  const waiting = e.poll(); await flush();
  assert.equal((await s.page('POST', '/paired/cancel', { id: e.id }, { email: 'bob@example.com' })).status, 404, 'not bob\'s');
  assert.equal((await s.page('POST', '/paired/cancel', { id: e.id })).status, 200);
  assert.deepEqual(await waiting.done, { status: 401, body: { error: 'cancelled' } }, 'the device hears at once');
  assert.deepEqual(await e.ask('poll'), { status: 401, body: { error: 'cancelled' } });
  assert.equal((await s.page('POST', '/paired/confirm', { id: e.id })).status, 404);
  assert.equal(fs.existsSync(path.join(s.dirOf('ann@example.com'), 'paired.json')), false, 'nothing was stored');
  assert.equal(s.index(), null);

  const f = device(s, { name: 'Desk' }), c3 = (await s.page('POST', '/paired/code', {})).body.code;
  await f.pair(c3);
  const hears = f.poll(); await flush();
  await s.page('POST', '/paired/confirm', { id: f.id });
  assert.deepEqual((await hears.done).body, { paired: true, jobs: [], cancel: [], now: s.clock.now() }, 'a confirm reaches the waiting device at once');
});

test('the record keeps the public key and what the device reports, with the home folder as ~ or %USERPROFILE%, and the synced settings do not change', async t => {
  const s = server(t), ann = s.dirOf('ann@example.com');
  fs.writeFileSync(path.join(ann, 'settings.json'), '{"rev":4,"data":{"theme":"dark"}}');
  fs.writeFileSync(path.join(ann, 'index.json'), '{"rev":9,"chats":{"chat-1":9},"deleted":{}}');
  const before = n => fs.readFileSync(path.join(ann, n), 'utf8');
  const settings = before('settings.json'), index = before('index.json');
  const d = await pairOne(s);
  const report = { terms: { commands: 'ask', screen: 'off', input: 'off', files: 'off', bogus: 'allow' }, standing: { commands: s.clock.now() + DAY, files: 'soon' },
    paused: false, locked: false, screen: [1920, 1080], shell: 'PowerShell', workdir: 'C:\\Users\\Ann Smith\\Sleutel', can: ['commands', 'screen', 'climb'], extra: 'not kept' };
  const p = d.poll({ report }); await flush();
  const rec = s.record().devices[0];
  assert.equal(rec.key, d.key.pub, 'the public key, nothing else of it');
  assert.equal(rec.id, d.id); assert.equal(rec.name, 'Laptop'); assert.equal(rec.os, 'windows'); assert.equal(rec.osText, 'Windows 11'); assert.equal(rec.client, '0.1.0'); assert.equal(rec.state, 'paired');
  assert.deepEqual(rec.report, { terms: { commands: 'ask', screen: 'off', input: 'off', files: 'off' }, standing: { commands: s.clock.now() + DAY }, paused: false, locked: false,
    screen: [1920, 1080], shell: 'PowerShell', workdir: '%USERPROFILE%\\Sleutel', can: ['commands', 'screen'] });
  const listed = (await s.page('GET', '/paired', undefined)).body;
  assert.deepEqual(Object.keys(listed), ['devices', 'pausedAll']);
  assert.deepEqual(listed.devices[0].report, rec.report);
  assert.equal(listed.devices[0].online, true);
  assert.equal(JSON.stringify(listed).includes(d.key.pub), false, 'the page never gets the key');
  for (const [workdir, shown] of [['/home/ann/Sleutel', '~/Sleutel'], ['/Users/ann', '~'], ['/var/home/ann/work/x', '~/work/x'], ['/root/Sleutel', '~/Sleutel'],
    ['/data/data/com.termux/files/home/Sleutel', '~/Sleutel'], ['c:\\users\\ann\\Sleutel', '%USERPROFILE%\\Sleutel'], ['/srv/build', '/srv/build'], ['D:\\Work', 'D:\\Work']]) {
    s.clock.tick(1000);
    await d.poll({ report: { ...report, workdir } }).res;
    await flush();
    assert.equal(s.record().devices[0].report.workdir, shown, workdir);
  }
  assert.equal(before('settings.json'), settings, 'the synced settings are as they were');
  assert.equal(before('index.json'), index, 'and so is the list of chats');
  assert.deepEqual(fs.readdirSync(ann).filter(f => !/\.tmp$/.test(f)).sort(), ['index.json', 'meta.json', 'paired.json', 'sandbox-log.jsonl', 'settings.json']);
  void p;
});

/* ---------------- how a device proves itself ---------------- */

test('a client request with no signature, a bad one, another origin, a time 2 minutes off or a nonce seen before is refused and queues nothing', async t => {
  const s = server(t); s.clock.tick(2 * MIN);       // a time 2 minutes behind, and not before the API started (a request signed then is refused too)
  const d = await pairOne(s);
  const open = d.poll(); await flush();
  const asked = act(s, d);
  const { jobs, next } = await take(d, open);
  const job = jobs[0].id, result = { job, status: 'done', decision: 'once', output: { text: 'clean', exit: 0, ms: 5 } };
  const used = hex(16);
  assert.equal((await d.ask('state', { job, state: 'running' }, { nonce: used })).status, 200, 'a request as it should be');
  const refusals = [
    ['no signature', { headers: { 'x-sleutel-sig': undefined } }],
    ['no device', { headers: { 'x-sleutel-device': undefined } }],
    ['a signature by another key', { key: newKey() }],
    ['a signature that is no signature', { headers: { 'x-sleutel-sig': 'AAAA' } }],
    ['signed for another server', { origin: 'https://other.example.org' }],
    ['sent to another server than it signed for', { host: 'other.example.org' }],
    ['a time 2 minutes behind', { time: () => s.clock.now() - 120e3 }],
    ['a time 2 minutes ahead', { time: () => s.clock.now() + 120e3 }],
    ['a nonce seen before', { nonce: used }],
    ['a nonce that is no nonce', { nonce: 'abc' }],
    ['a run that is no run', { run: 'x' }],
    ['another device\'s id', { id: 'pd-0000000000000000' }],
  ];
  for (const [what, o] of refusals) assert.deepEqual(await d.ask('result', result, o), { status: 401, body: {} }, what);
  // Nothing but the cheap checks runs for what a stranger can send: the body is not even read.
  for (const [what, o] of [['no device', { headers: { 'x-sleutel-device': undefined } }], ['another device\'s id', { id: 'pd-0000000000000000' }], ['another server', { host: 'other.example.org' }],
    ['a time 2 minutes off', { time: () => s.clock.now() - 120e3 }], ['a nonce seen before', { nonce: used }]]) {
    const reads = s.bodyReads;
    assert.equal((await d.ask('result', result, o)).status, 401, what);
    assert.equal(s.bodyReads, reads, 'no body was read: ' + what);
  }
  // A body other than the one that was signed.
  const text = JSON.stringify(result), forged = JSON.stringify({ ...result, output: { text: 'forged', exit: 0 } });
  assert.deepEqual(await s.client('POST', '/api/client/result', { headers: d.headers('POST', '/api/client/result', text), text: forged }).done, { status: 401, body: {} }, 'a body that was not signed');
  assert.deepEqual(await s.client('POST', '/api/client/result', { headers: d.headers('POST', '/api/client/poll', text), text }).done, { status: 401, body: {} }, 'signed for another route');
  const still = await s.after(25e3, s.page('POST', '/paired/wait', { job, state: 'running' }));
  assert.deepEqual(still.body, { job, state: 'running' }, 'none of them ended the job');
  void asked;
  assert.equal((await d.ask('result', result, { time: s.clock.now() - 119e3 })).status, 200, 'within the 2 minutes');
  assert.equal((await s.page('POST', '/paired/wait', { job, state: 'running' })).body.done.status, 'done');
  // A poll that is refused takes no job: the next good one gets it.
  next.res.emit('close'); await flush();
  const queued = act(s, d, { do: 'run', command: 'ls' });
  await flush();
  for (const [what, o] of refusals.slice(2, 9)) assert.equal((await d.ask('poll', {}, o)).status, 401, what);
  const got = await d.ask('poll');
  assert.deepEqual(got.body.jobs.map(j => j.act.command), ['ls']);
  await s.after(2000, queued);
});

test('a revoked device gets revoked and its key is gone; after 30 days its id is unknown', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  assert.equal((await s.page('POST', '/paired/unpair', { id: d.id }, { email: 'bob@example.com' })).status, 404, 'bob cannot unpair ann\'s device');
  assert.equal((await s.page('POST', '/paired/unpair', { id: d.id })).status, 200);
  assert.deepEqual(await open.done, { status: 401, body: { error: 'revoked' } }, 'the open poll hears it at once');
  assert.deepEqual(s.record().devices, [], 'the record and its key are gone');
  assert.equal(JSON.stringify(s.index()).includes(d.key.pub), false);
  assert.equal(s.index()[d.id].revoked, s.clock.now());
  assert.deepEqual(await d.ask('poll'), { status: 401, body: { error: 'revoked' } });
  assert.deepEqual(await d.ask('poll', {}, { key: newKey() }), { status: 401, body: { error: 'revoked' } }, 'no key is left to check a signature with');
  assert.deepEqual((await s.page('GET', '/paired', undefined)).body.devices, []);
  s.clock.tick(30 * DAY - 1); s.paired.sweep();
  assert.deepEqual(await d.ask('poll'), { status: 401, body: { error: 'revoked' } }, 'a moment before 30 days');
  s.clock.tick(1); s.paired.sweep();
  assert.equal(s.index()[d.id], undefined);
  assert.deepEqual(await d.ask('poll'), { status: 401, body: {} }, 'then its id is unknown');
});

test('unpair cancels every job of the device', async t => {
  const s = server(t), d = await pairOne(s);
  const first = d.poll(); await flush(); s.timers.advance(50e3); await first.done;      // it polled: online, with no poll open now
  const one = act(s, d), two = act(s, d, { do: 'run', command: 'ls' });
  await flush();
  const { jobs } = await take(d, d.poll());
  assert.equal(jobs.length, 2);
  await d.ask('state', { job: jobs[0].id, state: 'running' });
  const [a, b] = await Promise.all([s.after(2000, one), two]);
  assert.deepEqual([a.body.state, b.body.state], ['running', 'queued']);
  const waits = jobs.map(j => s.page('POST', '/paired/wait', { job: j.id, state: j.id === jobs[0].id ? 'running' : 'queued' }));
  await flush();
  await s.page('POST', '/paired/unpair', { id: d.id });
  assert.deepEqual((await Promise.all(waits)).map(w => w.body), [{ done: { status: 'refused', reason: 'unpaired' } }, { done: { status: 'refused', reason: 'unpaired' } }]);
});

test('a device whose account may no longer enter is refused', async t => {
  const s = server(t), d = await pairOne(s);
  assert.equal((await d.ask('state', { job: 'j-x', state: 'running' })).status, 200);
  s.allowed.delete('ann@example.com');
  assert.deepEqual(await d.ask('state', { job: 'j-x', state: 'running' }), { status: 401, body: {} }, 'read on every request');
  assert.deepEqual(await d.ask('poll'), { status: 401, body: {} });
  s.allowed.add('ann@example.com');
  const code = (await s.page('POST', '/paired/code', {})).body.code;
  s.allowed.delete('ann@example.com');
  assert.deepEqual(await device(s).pair(code), { status: 401, body: { error: 'code' } }, 'nor can a code of such an account pair');
});

/* ---------------- the relay ---------------- */

test('an act names only the caller\'s own devices', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const refused = { status: 200, body: { done: { status: 'refused', reason: 'unpaired' } } };
  assert.deepEqual(await act(s, d, RUN, {}, { email: 'bob@example.com' }), refused, 'bob names ann\'s device');
  assert.deepEqual(await act(s, { id: 'pd-0000000000000000' }), refused, 'an id nobody has');
  assert.deepEqual(await act(s, { id: '../../etc' }), refused);
  await flush();
  assert.equal(open.res.status, null, 'nothing reached the device');
  assert.equal((await s.page('POST', '/paired/rename', { id: d.id, name: 'Mine' }, { email: 'bob@example.com' })).status, 404);
  assert.equal((await s.page('POST', '/paired/asks', { id: d.id, pageAsks: 'always' }, { email: 'bob@example.com' })).status, 404);
});

test('an act is answered by the device\'s result; a closed page request queues a cancel', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const asked = act(s, d);
  const { jobs, next } = await take(d, open);
  const result = { job: jobs[0].id, status: 'done', decision: 'once', output: { text: 'On branch main', exit: 0, ms: 412, timedOut: false, clipped: false, hidden: 0, left: 0 } };
  assert.deepEqual((await d.ask('result', result)).body, { ok: true, cancel: [], now: s.clock.now() });
  assert.deepEqual((await asked).body, { done: { status: 'done', decision: 'once', output: { text: 'On branch main', exit: 0, ms: 412, timedOut: false, clipped: false, hidden: 0, left: 0 } } },
    'within its 2 seconds, the act gives the result');
  assert.deepEqual((await d.ask('result', { ...result, output: { text: 'again', exit: 1 } })).body.ignored, true, 'a second result for a job is ignored');

  const res = fakeRes(), slow = act(s, d, RUN, {}, { res });
  const second = await take(d, next);
  const pending = await s.after(2000, slow);
  assert.deepEqual(pending.body, { job: second.jobs[0].id, state: 'queued' }, 'no result within 2 seconds: the job and its state');
  const wres = fakeRes(), waiting = s.page('POST', '/paired/wait', { job: second.jobs[0].id, state: 'queued' }, { res: wres });
  await flush();
  wres.emit('close'); await flush();
  assert.deepEqual((await second.next.done).body, { jobs: [], cancel: [second.jobs[0].id], now: s.clock.now() }, 'the page\'s request closed early: the device hears of the cancel at once');
  void waiting;
  // The act itself closed before it was answered.
  const third = d.poll(); await flush();
  const ares = fakeRes(), gone = act(s, d, RUN, {}, { res: ares });
  const got = await take(d, third);
  ares.emit('close'); await flush();
  assert.deepEqual((await got.next.done).body.cancel.includes(got.jobs[0].id), true);
  void gone;
  // A job that has not reached the device yet is not sent at all.
  const fres = fakeRes(), fourth = act(s, d, RUN, {}, { res: fres });
  await flush();
  fres.emit('close'); await flush();
  assert.deepEqual((await fourth).body, { done: { status: 'stopped', reason: 'stopped-in-sleutel' } });
  const fifth = d.poll(); await flush();
  s.timers.advance(50e3);
  assert.deepEqual((await fifth.done).body.jobs, []);
});

test('an act for a device that did not poll for 70 seconds ends as offline at once; a job not picked up in 2 minutes too', async t => {
  const s = server(t), d = await pairOne(s);
  const first = d.poll(); await flush();
  s.timers.advance(50e3); await first.done;
  const seen = s.clock.now();
  s.clock.tick(70e3 - 1);
  const online = act(s, d);
  await flush();
  const queued = await s.after(2000, online);
  assert.equal(queued.body.state, 'queued', 'polled 70 seconds ago less a moment: online');
  const waiting = s.page('POST', '/paired/wait', { job: queued.body.job, state: 'queued' });
  await flush();
  assert.deepEqual(await act(s, d), { status: 200, body: { done: { status: 'offline', seen } } }, 'no poll for 70 seconds: offline at once');
  for (let k = 0; k < 4; k++) s.timers.advance(25e3);
  assert.deepEqual((await waiting).body, { job: queued.body.job, state: 'queued' });
  s.timers.advance(2 * MIN - 2000 - 4 * 25e3 - 1);
  const w2 = s.page('POST', '/paired/wait', { job: queued.body.job, state: 'queued' });
  await flush();
  s.timers.advance(1); await flush();
  assert.deepEqual((await w2).body, { done: { status: 'offline', seen } }, 'not picked up within 2 minutes');
  assert.deepEqual((await s.page('GET', '/paired', undefined)).body.devices[0].online, false);
});

test('a poll ends after 50 seconds with no jobs, and at once when a job comes; a second poll of the same run ends the first', async t => {
  const s = server(t), d = await pairOne(s);
  const p = d.poll(); await flush();
  s.timers.advance(50e3 - 1); await flush();
  assert.equal(p.res.status, null);
  s.timers.advance(1);
  assert.deepEqual(await p.done, { status: 200, body: { jobs: [], cancel: [], now: s.clock.now() } });
  const q = d.poll(); await flush();
  s.clock.tick(3000);
  const asked = act(s, d);
  const got = await q.done;
  assert.equal(got.body.jobs.length, 1, 'at once');
  assert.equal(got.body.now, s.clock.now());
  const a1 = d.poll({ acked: [got.body.jobs[0].id] }); await flush();
  const a2 = d.poll(); await flush();
  assert.deepEqual(await a1.done, { status: 200, body: { jobs: [], cancel: [], now: s.clock.now() } }, 'one open poll per device and run');
  assert.equal(a2.res.status, null, 'the second one waits');
  void asked;
});

test('wait reports asking, running and the step of a batch as the device says, and the result; a state post during a batch is answered with the cancels', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const batch = { do: 'batch', space: [1456, 819], steps: [{ do: 'left_click', coordinate: [412, 300] }, { do: 'type', text: 'hello world' }, { do: 'key', text: 'Return' }] };
  const asked = act(s, d, batch);
  const { jobs, next } = await take(d, open);
  const job = jobs[0].id;
  assert.deepEqual(jobs[0].act, batch);
  assert.deepEqual((await s.after(2000, asked)).body, { job, state: 'queued' });
  const w1 = s.page('POST', '/paired/wait', { job, state: 'queued' }); await flush();
  assert.deepEqual((await d.ask('state', { job, state: 'asking' })).body, { cancel: [], now: s.clock.now() });
  assert.deepEqual((await w1).body, { job, state: 'asking' });
  const w2 = s.page('POST', '/paired/wait', { job, state: 'asking' }); await flush();
  await d.ask('state', { job, state: 'running', step: 0 });
  assert.deepEqual((await w2).body, { job, state: 'running', step: 0 });
  const w3 = s.page('POST', '/paired/wait', { job, state: 'running', step: 0 }); await flush();
  await d.ask('state', { job, state: 'running', step: 1 });
  assert.deepEqual((await w3).body, { job, state: 'running', step: 1 }, 'the step of the batch');
  const w4 = s.page('POST', '/paired/wait', { job, state: 'running', step: 1 });
  assert.deepEqual((await s.after(25e3, w4)).body, { job, state: 'running', step: 1 }, 'nothing new within 25 seconds: the same');
  assert.deepEqual((await s.page('POST', '/paired/stop', { jobs: [job, 'j-nobody'] })).body, { ok: true, stopped: 1 });
  assert.deepEqual((await d.ask('state', { job, state: 'running', step: 2 })).body, { cancel: [job], now: s.clock.now() }, 'the Stop of the page, in the answer to its state');
  assert.deepEqual((await next.done).body.cancel, [job], 'and in the open poll');
  const w5 = s.page('POST', '/paired/wait', { job, state: 'running', step: 2 }); await flush();
  await d.ask('result', { job, status: 'stopped', steps: [{ status: 'done' }, { status: 'done' }, { status: 'stopped' }] });
  assert.deepEqual((await w5).body, { done: { status: 'stopped', decision: null, steps: [{ status: 'done' }, { status: 'done' }, { status: 'stopped' }] } });
  assert.deepEqual((await s.page('POST', '/paired/wait', { job: 'j-nobody', state: 'queued' })).body, { done: { status: 'failed', reason: 'lost' } }, 'a job the server does not know');
  assert.deepEqual((await s.page('POST', '/paired/wait', { job, state: 'queued' }, { email: 'bob@example.com' })).body, { done: { status: 'failed', reason: 'lost' } }, 'nor one of someone else');
});

test('the words of a failed step of a batch reach the page, cut and on one line, as the device says why', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const asked = act(s, d, { do: 'batch', steps: [{ do: 'left_click', coordinate: [1500, 300] }] });
  const { jobs } = await take(d, open);
  const words = '1500, 300 is outside the last screenshot (1456×819).';
  await d.ask('result', { job: jobs[0].id, status: 'failed', words, steps: [{ status: 'failed', words: words + '\n' + 'x'.repeat(400) }] });
  const r = (await s.after(2000, asked)).body.done;
  assert.equal(r.words, words);
  assert.equal(r.steps[0].words, (words + ' ' + 'x'.repeat(400)).slice(0, 300));
});

test('a batch that Pause all stops keeps what its steps did: the step it stopped at says paused-all', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const batch = { do: 'batch', space: [1456, 819], steps: [{ do: 'left_click', coordinate: [412, 300] }, { do: 'type', text: 'ab' }, { do: 'wait', duration: 8 }] };
  const asked = act(s, d, batch);
  const { jobs, next } = await take(d, open);
  const job = jobs[0].id;
  await s.after(2000, asked);
  await d.ask('state', { job, state: 'running', step: 2 });
  assert.equal((await s.page('POST', '/paired/pause', { on: true })).status, 200);
  assert.deepEqual((await next.done).body.cancel, [job]);
  const w = s.page('POST', '/paired/wait', { job, state: 'running', step: 2 }); await flush();
  await d.ask('result', { job, status: 'stopped', decision: 'once', steps: [{ status: 'done' }, { status: 'done' }, { status: 'stopped' }] });
  assert.deepEqual((await w).body, { done: { status: 'refused', reason: 'paused-all',
    steps: [{ status: 'done' }, { status: 'done' }, { status: 'refused', reason: 'paused-all' }] } }, 'the click and the typing were done; the wait was not');
});

test('a new run id while a job runs ends that job as failed and tells the new run restarted', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const asked = act(s, d), other = act(s, d, { do: 'run', command: 'ls' });
  const { jobs } = await take(d, open);
  await d.ask('state', { job: jobs[0].id, state: 'running' });
  await s.after(2000, Promise.all([asked, other]));
  const w = s.page('POST', '/paired/wait', { job: jobs[0].id, state: 'running' }); await flush();
  // The second job was sent but not taken yet when the client ended.
  const later = act(s, d, { do: 'run', command: 'pwd' }); await flush();
  d.run = hex(16);
  const first = await d.ask('poll');
  assert.deepEqual((await w).body, { done: { status: 'failed', reason: 'restarted' } });
  assert.equal(first.body.restarted, jobs[0].id, 'the new run hears which job was cut off');
  assert.deepEqual(first.body.jobs.map(j => j.act.command).sort(), ['ls', 'pwd'].sort(), 'what the old run had taken ended; what it had not taken goes to the new one');
  const again = d.poll({ acked: first.body.jobs.map(j => j.id) }); await flush();
  s.timers.advance(50e3);
  assert.equal((await again.done).body.restarted, undefined, 'once');
  assert.ok(s.lines().some(l => l.do === 'restarted' && l.dev === d.id));
  await s.after(2000, later);
});

test('two run ids taking turns mark the device cloned: its jobs are refused, both runs are told cloned, the page sees it, and only unpair clears it', async t => {
  const s = server(t), d = await pairOne(s), A = d.run, B = hex(16);
  assert.equal((await d.ask('state', { job: 'j-x', state: 'running' }, { run: A })).status, 200);
  const open = d.poll({}, { run: B }); await flush();
  const asked = act(s, d);
  const got = await open.done;
  assert.equal(got.body.jobs.length, 1, 'B alone: a restart, not yet two programs');
  assert.deepEqual(await d.ask('poll', {}, { run: A }), { status: 401, body: { error: 'cloned' } }, 'A again within 10 minutes: two programs hold the key');
  assert.deepEqual((await asked).body, { done: { status: 'refused', reason: 'cloned' } }, 'its jobs end');
  assert.deepEqual(await d.ask('poll', {}, { run: B }), { status: 401, body: { error: 'cloned' } }, 'both are told');
  assert.deepEqual(await d.ask('poll', {}, { run: hex(16) }), { status: 401, body: { error: 'cloned' } }, 'and any other run');
  assert.deepEqual(await act(s, d), { status: 200, body: { done: { status: 'refused', reason: 'cloned' } } });
  assert.equal((await s.page('GET', '/paired', undefined)).body.devices[0].state, 'cloned', 'the page sees it');
  assert.equal(s.record().devices[0].state, 'cloned', 'it is written down: a restart of the API does not clear it');
  assert.ok(s.lines().some(l => l.do === 'cloned' && l.dev === d.id));
  s.clock.tick(DAY); s.paired.sweep();
  assert.deepEqual(await d.ask('poll', {}, { run: A }), { status: 401, body: { error: 'cloned' } }, 'time does not clear it');
  await s.page('POST', '/paired/unpair', { id: d.id });
  assert.deepEqual(await d.ask('poll', {}, { run: A }), { status: 401, body: { error: 'revoked' } }, 'only unpair');
  // A restart (A, then B) and no more A is no clone; nor is A coming back after 10 minutes of B alone.
  const e = await pairOne(s, { name: 'Desk' }), C = e.run;
  await e.ask('state', { job: 'j-x', state: 'running' }, { run: C });
  await e.ask('state', { job: 'j-x', state: 'running' }, { run: hex(16) });
  s.clock.tick(10 * MIN);
  assert.equal((await e.ask('state', { job: 'j-x', state: 'running' }, { run: C })).status, 200);
});

test('the job carries tainted and from as the page sent them; a private chat\'s job is titled A private chat', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const t0 = s.clock.now();
  const asked = act(s, d, { do: 'run', command: 'git status', timeout: 500 }, { from: 'terminal', to: 'Anthropic', tainted: ['sandbox', 'web', 'bogus', 'files'] });
  const { jobs, next } = await take(d, open);
  assert.deepEqual(jobs[0], { id: jobs[0].id, chat: { id: 'chat-1', title: 'Plan the trip' }, from: 'terminal', to: 'Anthropic', tainted: ['sandbox', 'web', 'files'], created: t0, expires: t0 + 2 * MIN,
    act: { do: 'run', command: 'git status', timeout: 90 } });
  assert.match(jobs[0].id, /^j-[0-9a-z]{12}$/);
  const secret = act(s, d, RUN, { chat: { id: 'chat-2', title: 'My secret plans', private: true }, tainted: [] });
  const got = await next.done;
  assert.deepEqual(got.body.jobs[0].chat, { id: 'chat-2', title: 'A private chat' });
  assert.equal(got.body.jobs[0].private, true);
  assert.equal(JSON.stringify(got.body).includes('secret plans'), false);
  assert.deepEqual(got.body.jobs[0].from, 'model', 'from the model unless it says the terminal');
  assert.deepEqual(got.body.jobs[0].tainted, []);
  for (const job of [null, { do: 'format-disk' }, { do: 'run' }, { do: 'run', command: '' }, { do: 'run', command: 'x'.repeat(100001) }, 'run', [RUN]])
    assert.equal((await act(s, d, job)).status, 400, 'an act that is no act: ' + JSON.stringify(job).slice(0, 40));
  await s.after(2000, Promise.all([asked, secret]));
});

test('limits: 60 acts a minute per device, 120 per account, 20 queued per device, 10 codes an hour', async t => {
  const s = server(t), d = await pairOne(s);
  const p = d.poll(); await flush(); s.timers.advance(50e3); await p.done;      // polled, then no poll open: jobs queue up
  const queued = [];
  for (let k = 0; k < 20; k++) queued.push(act(s, d));
  const all = await s.after(2000, Promise.all(queued));
  assert.deepEqual([...new Set(all.map(r => r.body.state))], ['queued']);
  assert.deepEqual(await act(s, d), { status: 200, body: { done: { status: 'busy' } } }, 'the 21st waiting job of a device');
  await s.page('POST', '/paired/stop', { jobs: all.map(r => r.body.job) });
  assert.equal((await s.after(2000, act(s, d))).body.state, 'queued', 'once those are stopped, there is room again');

  // Devices that never polled: every act ends at once as offline, and counts.
  const o = server(t), x = await pairOne(o), y = await pairOne(o, { name: 'Desk' }), z = await pairOne(o, { name: 'Phone' });
  for (let k = 0; k < 60; k++) assert.equal((await act(o, x)).body.done.status, 'offline');
  assert.equal((await act(o, x)).status, 429, 'the 61st act of the minute on one device');
  for (let k = 0; k < 60; k++) assert.equal((await act(o, y)).status, 200);
  assert.equal((await act(o, z)).status, 429, 'the 121st of the account within the minute');
  assert.equal((await act(o, z, RUN, {}, { email: 'bob@example.com' })).status, 200, 'bob\'s acts are his own (and name no device of his)');
  o.clock.tick(MIN);
  assert.equal((await act(o, z)).status, 200, 'a minute later');

  const c = server(t);
  for (let k = 0; k < 10; k++) { assert.equal((await c.page('POST', '/paired/code', {})).status, 200); c.clock.tick(MIN); }
  assert.equal((await c.page('POST', '/paired/code', {})).status, 429, 'the 11th code of the hour');
  assert.equal((await c.page('POST', '/paired/code', {}, { email: 'bob@example.com' })).status, 200, 'per account');
  c.clock.tick(50 * MIN);
  assert.equal((await c.page('POST', '/paired/code', {})).status, 200, 'an hour after the first');
});

test('the activity log has a line per job with the length of typed text, never the text; with encryption on, no command; for a private chat, no chat id and no command', async t => {
  const s = server(t), d = await pairOne(s), ann = s.dirOf('ann@example.com');
  assert.deepEqual(s.lines().map(l => l.do), ['pairing', 'pair']);
  assert.deepEqual(s.lines()[1], { t: s.clock.now(), what: 'paired', dev: d.id, name: 'Laptop', do: 'pair', osText: 'Windows 11' });
  let open = d.poll(); await flush();
  const run = async (job, more = {}, result = { status: 'done', decision: 'once', output: { text: 'secret output', exit: 0, ms: 412 } }) => {
    const asked = act(s, d, job, more);
    const got = await take(d, open);
    await d.ask('result', { job: got.jobs[0].id, ...result });
    await asked;
    open = got.next;
    return s.lines().pop();
  };
  const t0 = s.clock.now();
  assert.deepEqual(await run(RUN), { t: t0, what: 'paired', dev: d.id, name: 'Laptop', chat: 'chat-1', do: 'run', cmd: 'git status', status: 'done', decision: 'once', exit: 0, ms: 412 });
  const typed = await run({ do: 'batch', space: [1456, 819], steps: [{ do: 'left_click', coordinate: [1, 2] }, { do: 'type', text: 'hello world' }, { do: 'key', text: 'ctrl+s' }, { do: 'type', text: 'é!' }] },
    {}, { status: 'denied', decision: null });
  assert.deepEqual(typed, { t: t0, what: 'paired', dev: d.id, name: 'Laptop', chat: 'chat-1', do: 'batch', acts: ['left_click', 'type', 'key', 'type'], typed: 13, status: 'denied' });
  const shot = await run({ do: 'screenshot', fit: { edge: 1456 } }, {}, { status: 'done', decision: 'chat', image: { type: 'image/jpeg', data: 'A'.repeat(4096), w: 1456, h: 819 } });
  assert.deepEqual([shot.do, shot.px, shot.kb, shot.decision], ['screenshot', [1456, 819], 3, 'chat']);
  // A batch's screenshots and closer looks: how many, the size of the last, their bytes together.
  const pic = (w, h) => ({ type: 'image/png', data: 'A'.repeat(4096), w, h });
  const looks = await run({ do: 'batch', space: [1456, 819], steps: [{ do: 'screenshot' }, { do: 'zoom', region: [0, 0, 10, 10] }] }, {},
    { status: 'done', decision: 'standing', steps: [{ status: 'done', image: pic(1456, 819) }, { status: 'done', image: pic(800, 600) }] });
  assert.deepEqual([looks.acts, looks.shots, looks.px, looks.kb, looks.typed], [['screenshot', 'zoom'], 2, [800, 600], 6, undefined]);
  s.settings.set(ann, { lock: { v: 1 } });
  assert.equal((await run({ do: 'run', command: 'cat notes.txt' })).cmd, undefined, 'with encryption on, no command');
  s.settings.delete(ann);
  const hidden = await run({ do: 'run', command: 'cat diary.txt' }, { chat: { id: 'chat-9', title: 'Diary', private: true } });
  assert.equal(hidden.chat, 'private'); assert.equal(hidden.cmd, undefined);
  const text = fs.readFileSync(path.join(ann, 'sandbox-log.jsonl'), 'utf8');
  for (const never of ['hello world', 'secret output', 'cat notes.txt', 'diary', 'chat-9', 'Diary', 'ctrl+s', d.key.pub]) assert.equal(text.includes(never), false, never);
  // A job that never reached the device has its line too.
  open.res.emit('close'); await flush(); s.clock.tick(71e3);
  await act(s, d);
  assert.deepEqual([s.lines().pop().status], ['offline']);
  // The server takes the commands out when encryption is turned on, these lines among them.
  s.audit.settingsSaved({ dir: ann }, { lock: { v: 1 } });
  assert.equal(fs.readFileSync(path.join(ann, 'sandbox-log.jsonl'), 'utf8').includes('git status'), false);
});

test('pause all refuses every act', async t => {
  const s = server(t), d = await pairOne(s), e = await pairOne(s, { name: 'Phone' });
  const ep = e.poll(); await flush(); s.timers.advance(50e3); await ep.done;      // e polled: online, but no poll open
  const open = d.poll(); await flush();
  const before = act(s, d);
  const { jobs, next } = await take(d, open);
  const waiting = act(s, e); await flush();
  assert.equal((await s.page('POST', '/paired/pause', { on: true })).status, 200);
  assert.deepEqual(await act(s, d), { status: 200, body: { done: { status: 'refused', reason: 'paused-all' } } });
  assert.deepEqual(await act(s, e), { status: 200, body: { done: { status: 'refused', reason: 'paused-all' } } });
  assert.deepEqual((await next.done).body.cancel, [jobs[0].id], 'what was sent already is cancelled on the device');
  assert.deepEqual((await waiting).body, { done: { status: 'refused', reason: 'paused-all' } }, 'and what was not sent yet is not sent, as an act after it');
  assert.equal((await s.page('GET', '/paired', undefined)).body.pausedAll, true);
  assert.equal((await s.page('GET', '/paired', undefined, { email: 'bob@example.com' })).body.pausedAll, false, 'per account');
  await s.page('POST', '/paired/pause', { on: false });
  const again = d.poll(); await flush();
  const after = act(s, d);
  assert.equal((await again.done).body.jobs.length, 1, 'off again: acts go through');
  await s.after(2000, Promise.all([before, after]));
  assert.ok(s.lines().some(l => l.do === 'pause-all' && l.on === true));
});

test('rotation: signed by the old key with proof of the new one; the old key fails after', async t => {
  const s = server(t), d = await pairOne(s), fresh = newKey(), keyAt = s.record().devices[0].keyAt;
  const proof = key => sign(key, createPaired.canonical.rotate({ origin: ORIGIN, device: d.id, key: fresh.pub }));
  s.clock.tick(90 * DAY);
  assert.deepEqual(await d.ask('rotate', { key: fresh.pub, proof: proof(d.key) }), { status: 401, body: { error: 'proof' } }, 'the proof must come from the new key');
  assert.deepEqual(await d.ask('rotate', { key: fresh.pub, proof: proof(fresh) }, { key: fresh }), { status: 401, body: {} }, 'and the request from the old one');
  assert.equal((await d.ask('rotate', { key: d.key.pub, proof: sign(d.key, createPaired.canonical.rotate({ origin: ORIGIN, device: d.id, key: d.key.pub })) })).status, 400, 'the same key is no new key');
  assert.deepEqual(await d.ask('rotate', { key: fresh.pub, proof: proof(fresh) }), { status: 200, body: { ok: true, keyAt: s.clock.now() } });
  assert.equal(s.record().devices[0].key, fresh.pub); assert.notEqual(s.record().devices[0].keyAt, keyAt);
  assert.deepEqual(await d.ask('state', { job: 'j-x', state: 'running' }), { status: 401, body: {} }, 'the old key fails from now on');
  assert.equal((await d.ask('state', { job: 'j-x', state: 'running' }, { key: fresh })).status, 200, 'the new one works');
  assert.ok(s.lines().some(l => l.do === 'rotate'));
});

test('the hourly sweep unpairs devices unseen for 180 days', async t => {
  const s = server(t), d = await pairOne(s), e = await pairOne(s, { name: 'Phone' });
  assert.equal(s.count(), '2\n');
  for (let k = 0; k < 179; k++) { s.clock.tick(DAY); await d.ask('state', { job: 'j-x', state: 'running' }); s.paired.sweep(); }
  assert.deepEqual(s.record().devices.map(x => x.name), ['Laptop', 'Phone'], '179 days');
  s.clock.tick(DAY - 1); s.paired.sweep();
  assert.deepEqual(s.record().devices.map(x => x.name), ['Laptop', 'Phone']);
  s.clock.tick(1); s.paired.sweep();
  assert.deepEqual(s.record().devices.map(x => x.name), ['Laptop'], 'the one seen every day stays');
  assert.equal(s.index()[e.id].revoked, s.clock.now());
  assert.deepEqual(await e.ask('poll'), { status: 401, body: { error: 'revoked' } });
  assert.equal(s.count(), '1\n');
  assert.ok(s.lines().some(l => l.do === 'revoked' && l.dev === e.id));
});

test('the server\'s updater can tell whether a device is paired: paired/count, raised before a device can be used, lowered once it is gone, put right at the start', async t => {
  const s = server(t);
  s.paired.start();
  assert.equal(s.count(), null, 'a server that never paired a device has no folder for it: the updater reads that as none');
  const d = await pairOne(s);
  assert.equal(s.count(), '1\n');
  const order = () => s.writes.filter(w => /^paired\/(count|index\.json)$/.test(w));
  assert.deepEqual(order(), ['paired/count', 'paired/index.json'], 'one more: the count goes up before the device is in the index');
  const e = await pairOne(s, { name: 'Phone', email: 'bob@example.com' });
  assert.equal(s.count(), '2\n');
  s.writes.length = 0;
  await s.page('POST', '/paired/unpair', { id: d.id });
  assert.equal(s.count(), '1\n');
  assert.deepEqual(order(), ['paired/index.json', 'paired/count'], 'one less: the count goes down only once it is out of the index');
  await e.ask('bye');
  assert.equal(s.count(), '0\n', 'a device that unpaired itself');
  assert.deepEqual(await e.ask('poll'), { status: 401, body: { error: 'revoked' } });
  fs.writeFileSync(path.join(s.data, 'paired', 'count'), '7\n');
  s.paired.start();
  assert.equal(s.count(), '0\n', 'a count that is not the index\'s is put right when the API starts');
  fs.rmSync(path.join(s.data, 'paired', 'count'));
  s.paired.start();
  assert.equal(s.count(), '0\n');
});

test('GET /api/client/version says which client this server\'s checkout names, and the time', async t => {
  const s = server(t);
  assert.deepEqual(await s.client('GET', '/api/client/version').done, { status: 200, body: { version: 'none', now: s.clock.now() } });
  assert.deepEqual(await s.client('GET', '/api/client/nothing').done, { status: 404, body: { error: 'Not found' } });
  assert.deepEqual(await s.client('POST', '/api/client/nothing', { text: '{}' }).done, { status: 404, body: { error: 'Not found' } });
});

test('rename, Ask in Sleutel too and the list the page gets', async t => {
  const s = server(t), d = await pairOne(s);
  assert.equal((await s.page('POST', '/paired/rename', { id: d.id, name: '  Work\u202e laptop\n ' })).status, 200);
  assert.equal((await s.page('POST', '/paired/rename', { id: d.id, name: '   ' })).status, 400);
  assert.equal((await s.page('POST', '/paired/asks', { id: d.id, pageAsks: 'risky' })).status, 200);
  assert.equal((await s.page('POST', '/paired/asks', { id: d.id, pageAsks: 'sometimes' })).status, 400);
  const [listed] = (await s.page('GET', '/paired', undefined)).body.devices;
  assert.deepEqual(Object.keys(listed).sort(), ['client', 'created', 'id', 'keyAt', 'kind', 'name', 'online', 'os', 'osText', 'pageAsks', 'report', 'seen', 'state'].sort());
  assert.equal(listed.name, 'Work laptop'); assert.equal(listed.pageAsks, 'risky');
  assert.ok(s.lines().some(l => l.do === 'rename' && l.name === 'Work laptop'));
});

test('the canonical texts match the protocol vectors', () => {
  const v = JSON.parse(fs.readFileSync(path.join(VECTORS, 'canonical.json'), 'utf8'));
  assert.ok(v.request.length >= 3 && v.pair.length >= 2 && v.rotate.length >= 1 && v.check.length >= 3 && v.code.length >= 5);
  for (const c of v.request) {
    const sha = crypto.createHash('sha256').update(Buffer.from(c.body, 'utf8')).digest('hex');
    assert.equal(sha, c.bodySha256, 'the sha256 of the body as sent: ' + c.name);
    assert.equal(createPaired.canonical.request({ ...c, bodySha256: sha }), c.text, c.name);
    assert.equal(createPaired.verifyText(c.key, c.text, c.sig), true, 'its signature, made by a key thrown away after: ' + c.name);
    assert.equal(createPaired.verifyText(c.key, c.text + 'x', c.sig), false);
  }
  for (const c of v.pair) { assert.equal(createPaired.canonical.pair(c), c.text, c.name); assert.equal(createPaired.verifyText(c.key, c.text, c.sig), true, c.name); }
  for (const c of v.rotate) { assert.equal(createPaired.canonical.rotate(c), c.text, c.name); assert.equal(createPaired.verifyText(c.key, c.text, c.sig), true, c.name); }
  for (const c of v.check) assert.equal(createPaired.checkCode(c.key), c.check);
  for (const c of v.code) { assert.equal(createPaired.normalCode(c.typed), c.code, c.typed); if (c.code) assert.equal(createPaired.shownCode(c.code), c.shown); }
});

/* ---------------- what the review of the relay found (check-relay-auth, check-nothing-changes) ---------------- */

test('a copy of the key that rotates it is caught: the real client, still on the old key, hears cloned, and the copy is refused', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll({}); await flush();                  // the real client (its run A) waits for jobs
  const copy = hex(16), fresh = newKey();                  // a copy of its key runs elsewhere (run B) and makes a key of its own
  const proof = sign(fresh, createPaired.canonical.rotate({ origin: ORIGIN, device: d.id, key: fresh.pub }));
  assert.equal((await d.ask('rotate', { key: fresh.pub, proof }, { run: copy })).status, 200, 'the copy may rotate: it holds the key');
  s.timers.advance(50e3); await open.done;
  assert.deepEqual(await d.ask('poll', {}, {}), { status: 401, body: { error: 'cloned' } }, 'the real client signs with the old key from another run: two programs held the key');
  assert.equal(s.record().devices[0].state, 'cloned', 'the page sees it');
  assert.equal(JSON.stringify((await s.page('GET', '/paired', undefined)).body).includes(fresh.pub), false, 'the page never gets a key, old or new');
  assert.deepEqual(await d.ask('poll', {}, { run: copy, key: fresh }), { status: 401, body: { error: 'cloned' } }, 'the copy, with its new key, gets nothing');
  assert.deepEqual(await act(s, d), { status: 200, body: { done: { status: 'refused', reason: 'cloned' } } });
});

test('the client that rotated may still sign with the old key once (an answer to rotate that was lost): that is no copy', async t => {
  const s = server(t), d = await pairOne(s), fresh = newKey();
  const proof = sign(fresh, createPaired.canonical.rotate({ origin: ORIGIN, device: d.id, key: fresh.pub }));
  assert.equal((await d.ask('rotate', { key: fresh.pub, proof })).status, 200);
  assert.deepEqual(await d.ask('state', { job: 'j-x', state: 'running' }), { status: 401, body: {} }, 'the old key from the run that rotated: refused, nothing more');
  assert.equal(s.record().devices[0].state, 'paired');
  assert.equal((await d.ask('state', { job: 'j-x', state: 'running' }, { key: fresh })).status, 200, 'it tries the new key and goes on');
  // After a second rotation the key two back says nothing either.
  const third = newKey(), proof3 = sign(third, createPaired.canonical.rotate({ origin: ORIGIN, device: d.id, key: third.pub }));
  assert.equal((await d.ask('rotate', { key: third.pub, proof: proof3 }, { key: fresh })).status, 200);
  assert.deepEqual(await d.ask('state', { job: 'j-x', state: 'running' }, { run: hex(16) }), { status: 401, body: {} }, 'the first key from another run: unknown by now');
  assert.equal(s.record().devices[0].state, 'paired');
});

test('refusals that cost the server nothing never keep the paired devices out; failed signatures still do', async t => {
  const s = server(t), d = await pairOne(s), e = await pairOne(s, { name: 'Phone' });
  const stranger = i => ({ 'x-sleutel-device': 'pd-' + 'a'.repeat(16), 'x-sleutel-time': String(s.clock.now()), 'x-sleutel-nonce': hex(16), 'x-sleutel-run': hex(16), 'x-sleutel-sig': 'AAAAAAAAAAAA', ...(i % 2 ? { 'x-sleutel-nonce': 'no nonce' } : {}) });
  for (let i = 0; i < 400; i++) assert.equal((await s.client('POST', '/api/client/poll', { headers: stranger(i), text: '{}', addr: '198.51.100.' + (i % 250) }).done).status, 401);
  for (let i = 0; i < 100; i++) assert.equal((await d.ask('result', {}, { host: 'other.example.org', addr: '198.51.100.' + (i % 250) })).status, 401, 'sent to another server');
  for (let i = 0; i < 100; i++) assert.equal((await d.ask('result', {}, { time: s.clock.now() - 200e3, addr: '198.51.100.' + (i % 250) })).status, 401, 'a time far off');
  assert.equal((await d.ask('result', {})).status, 200, 'the paired device goes on: nothing costly ran for those 600');
  // More than 300 signatures in a minute that the server checked and that failed: the whole server says busy for a minute (design 3.5).
  for (let i = 0; i < 301; i++) assert.equal((await d.ask('result', {}, { key: newKey(), addr: '198.51.100.' + (i % 250) })).status, 401, 'a bad signature');
  assert.deepEqual(await e.ask('result', {}), { status: 429, body: { error: 'busy' } }, 'after the 301st failed signature of the minute the door is closed for everyone');
  s.clock.tick(MIN);
  assert.equal((await e.ask('result', {})).status, 200, 'a minute later');
  // Cheap refusals still count per address, as a help.
  for (let i = 0; i < 31; i++) await s.client('POST', '/api/client/poll', { headers: stranger(0), text: '{}', addr: '192.0.2.50' }).done;
  assert.deepEqual(await e.ask('result', {}, { addr: '192.0.2.50' }), { status: 429, body: { error: 'busy' } }, 'that one address waits a minute');
  assert.equal((await e.ask('result', {}, { addr: '192.0.2.51' })).status, 200, 'another does not');
});

test('the per-address helps remember at most 10,000 addresses, also for tries that the whole server\'s cap refused', async t => {
  const s = server(t);
  const headers = () => ({ 'x-sleutel-device': 'pd-' + 'a'.repeat(16), 'x-sleutel-time': String(s.clock.now()), 'x-sleutel-nonce': hex(16), 'x-sleutel-run': hex(16), 'x-sleutel-sig': 'AAAAAAAAAAAA' });
  const addr = k => `10.${(k >> 16) & 255}.${(k >> 8) & 255}.${k & 255}`;
  for (let k = 0; k < 20000; k++) assert.equal((await device(s).pair('0000-0000', { addr: addr(k) })).status, k < 100 ? 401 : 429);
  assert.ok(s.limits.pairTriesFrom.remembered() <= 10000, 'pairing tries: ' + s.limits.pairTriesFrom.remembered() + ' addresses remembered');
  for (let k = 0; k < 20000; k++) await s.client('POST', '/api/client/poll', { headers: headers(), text: '{}', addr: addr(k) }).done;
  assert.ok(s.limits.badFrom.remembered() <= 10000, 'refused requests: ' + s.limits.badFrom.remembered() + ' addresses remembered');
  s.clock.tick(MIN);
  const code = (await s.page('POST', '/paired/code', {})).body.code;
  assert.equal((await device(s).pair(code, { addr: addr(30000) })).status, 200, 'a new address a minute later pairs');
});

test('an unsigned pairing is read only while a code waits, and then only up to 16 KB', async t => {
  const s = server(t);
  const reads = s.bodyReads;
  assert.deepEqual(await device(s).pair('K7Q4-M2XD'), { status: 401, body: { error: 'code' } }, 'no code waits on this server');
  assert.equal(s.bodyReads, reads, 'so the body of someone who proved nothing was not read');
  const code = (await s.page('POST', '/paired/code', {})).body.code;
  await assert.rejects(device(s).pair(code, { body: { pad: 'x'.repeat(20000) } }).then(r => { if (r.status === 500 && r.error) throw r.error; return r; }), e => e.code === 413, 'a pairing body is a few hundred bytes');
  assert.equal((await device(s).pair(code)).status, 200, 'a real one is read');
});

test('a signed request seen before is refused after the API restarted too: a time before the start is refused', async t => {
  const s = server(t), d = await pairOne(s);
  const body = { report: { terms: { commands: 'ask' } } }, text = JSON.stringify(body), pathname = '/api/client/poll';
  const headers = d.headers('POST', pathname, text);
  const first = s.client('POST', pathname, { headers, text });
  await flush(); s.timers.advance(50e3);
  assert.equal((await first.done).status, 200);
  assert.equal((await s.client('POST', pathname, { headers, text }).done).status, 401, 'a nonce seen before');
  s.clock.tick(20e3); s.restart();                           // an update or a crash: the nonces were in memory
  assert.deepEqual(await s.client('POST', pathname, { headers, text }).done, { status: 401, body: {} }, 'signed before this API started: it may have been taken already');
  assert.equal((await d.ask('result', {})).status, 200, 'a request signed now is fine');
});

test('a pending pairing holds one poll open, as a paired device holds one per run', async t => {
  const s = server(t), code = (await s.page('POST', '/paired/code', {})).body.code, d = device(s);
  assert.equal((await d.pair(code)).status, 200);
  const polls = Array.from({ length: 30 }, () => d.poll({}));
  await flush();
  let open = 0;
  for (const p of polls) if (p.res.status === null) open++;
  assert.equal(open, 1, 'the earlier ones were answered pending');
  assert.deepEqual(await polls[0].done, { status: 200, body: { pending: true, now: s.clock.now() } });
  await s.page('POST', '/paired/confirm', { id: d.id });
  assert.equal((await polls[29].done).body.paired, true, 'the last one hears the confirm');
});

// The poll of a device that waits for the page is read in two parts: its headers, which say it waits, and then its body.
// A confirm or a cancel on the page between the two is heard by that poll at once, as by a poll that was waiting
// already, and not 50 seconds later as a poll that still waits.
test('a poll whose body comes in while the page confirms or cancels the pairing hears it at once', async t => {
  for (const how of ['confirm', 'cancel']) {
    const s = server(t), code = (await s.page('POST', '/paired/code', {})).body.code, d = device(s);
    assert.equal((await d.pair(code)).status, 200);
    let go; const wait = new Promise(r => { go = r; });
    const p = d.poll({}, { wait }); await flush();
    assert.equal((await s.page('POST', '/paired/' + how, { id: d.id })).status, 200, how);
    go(); await flush();
    assert.notEqual(p.res.status, null, `answered at once after the ${how}`);
    assert.deepEqual(await p.done, how === 'confirm' ? { status: 200, body: { paired: true, jobs: [], cancel: [], now: s.clock.now() } } : { status: 401, body: { error: 'cancelled' } }, how);
  }
});

test('a device that reports a job this server does not know, or one that ended here, is told to stop it', async t => {
  const s = server(t), d = await pairOne(s);
  const first = d.poll({}); await flush();
  const asked = act(s, d, { do: 'batch', space: [100, 100], steps: [{ do: 'type', text: 'x' }] });
  const { jobs } = await take(d, first);
  assert.deepEqual((await d.ask('state', { job: jobs[0].id, state: 'running', step: 0 })).body.cancel, [], 'a job that runs here');
  void asked;
  s.restart();                                              // the API restarts while the device runs it
  const dir = s.dirOf('ann@example.com');
  assert.deepEqual((await s.page('POST', '/paired/wait', { job: jobs[0].id, state: 'running' })).body, { done: { status: 'failed', reason: 'lost' } });
  assert.equal(fs.existsSync(dir), true);
  assert.deepEqual((await d.ask('state', { job: jobs[0].id, state: 'running', step: 1 })).body.cancel, [jobs[0].id], 'the device hears it within 10 s');
  assert.deepEqual((await d.ask('state', { job: 'no job', state: 'running' })).body.cancel, [], 'what is no job id is no news');
  // A job that ended here while the device still runs it (it was not heard for 70 seconds).
  const again = d.poll({}); await flush();
  const late = act(s, d, { do: 'run', command: 'sleep 80', timeout: 90 });
  const got = await take(d, again);
  got.next.res.emit('close'); await flush();
  s.timers.advance(70e3); await flush();
  assert.equal((await late).body.done ? (await late).body.done.status : (await s.page('POST', '/paired/wait', { job: got.jobs[0].id, state: 'queued' })).body.done.status, 'offline');
  assert.deepEqual((await d.ask('state', { job: got.jobs[0].id, state: 'running' })).body.cancel, [got.jobs[0].id]);
});

test('an unpair that cannot be written changes nothing and can be tried again; one cut off between its writes is put right by the sweep', async t => {
  const s = server(t), d = await pairOne(s), e = await pairOne(s, { name: 'Phone' });
  const refusing = name => ({ ...s.files, writeJsonDurable: (f, v) => { if (f.endsWith(name)) throw Object.assign(new Error('the disk refused'), { code: 'EIO' }); return s.files.writeJsonDurable(f, v); } });
  s.restart(refusing('paired.json'));
  await assert.rejects(s.page('POST', '/paired/unpair', { id: d.id }), /the disk refused/, 'the page hears that it failed');
  assert.equal(s.index()[d.id].revoked, undefined, 'the index still says paired');
  assert.ok(s.record().devices.some(x => x.id === d.id), 'and the record still has it: one story');
  s.restart();
  assert.equal((await s.page('POST', '/paired/unpair', { id: d.id })).status, 200, 'tried again');
  assert.equal(s.index()[d.id].revoked, s.clock.now());
  assert.ok(!s.record().devices.some(x => x.id === d.id) && !JSON.stringify(s.record()).includes(d.key.pub), 'its key is gone');
  // Cut off after the record and before the index: the device can no longer get in, and the sweep finishes the unpair.
  s.restart(refusing('index.json'));
  await assert.rejects(s.page('POST', '/paired/unpair', { id: e.id }), /the disk refused/);
  assert.ok(!JSON.stringify(s.record()).includes(e.key.pub), 'the key went first');
  s.restart();
  assert.deepEqual(await e.ask('poll'), { status: 401, body: {} });
  assert.equal(s.count(), '1\n', 'the updater still counts it until the sweep');
  s.clock.tick(3600e3); s.paired.sweep();
  assert.equal(typeof s.index()[e.id].revoked, 'number', 'the sweep finished it');
  assert.equal(s.count(), '0\n');
  assert.deepEqual((await s.page('GET', '/paired', undefined)).body.devices, []);
});

test('a Windows folder written with forward slashes loses the account name too', () => {
  for (const [p, shown] of [['C:/Users/Ann/Sleutel', '%USERPROFILE%/Sleutel'], ['c:/users/ann', '%USERPROFILE%'], ['C:\\Users\\Ann/Sleutel', '%USERPROFILE%/Sleutel'],
    ['C:\\Users\\Ann\\Sleutel', '%USERPROFILE%\\Sleutel'], ['D:/Work', 'D:/Work'], ['C:/Usersx/Ann', 'C:/Usersx/Ann']]) assert.equal(createPaired.homeless(p), shown, p);
});

// The page counts down the time a code has left (design 1.3, "9:41 left") by the server's clock, not by the clock of the
// browser, which can be minutes off: so the answer that gives a code says what time it is on the server.
test('a new pairing code comes with the server\'s time, so that the page counts its minutes by the server\'s clock', async t => {
  const s = server(t);
  s.clock.tick(123456);
  const made = await s.page('POST', '/paired/code', {});
  assert.equal(made.status, 200);
  assert.equal(made.body.now, s.clock.now());
  assert.equal(made.body.expires - made.body.now, 10 * MIN);
});

// Pause all while a device asks or runs a job: the device stops it when it hears the cancel, and the page hears why,
// as an act after Pause all does (design device-control 4.6: Not done: the user paused all their devices), not that
// it stopped on the device. A job that ended before the device heard the cancel keeps what the device said.
test('pause all while a job waits on the device: the page hears paused-all once the device stopped it', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  // A job the device asks about, and one it runs.
  const asked = act(s, d);
  const one = await take(d, open), job = one.jobs[0].id;
  await d.ask('state', { job, state: 'asking' });
  const ran = act(s, d, { do: 'run', command: 'ls' });
  const two = await take(d, one.next), other = two.jobs[0].id;
  await d.ask('state', { job: other, state: 'running' });
  await s.after(2000, Promise.all([asked, ran]));
  const w = s.page('POST', '/paired/wait', { job, state: 'asking' }); await flush();
  assert.equal((await s.page('POST', '/paired/pause', { on: true })).status, 200);
  assert.ok((await two.next.done).body.cancel.length, 'the open poll brings the device a cancel');
  assert.deepEqual((await d.ask('state', { job: other, state: 'running' })).body.cancel.sort(), [job, other].sort(), 'it hears both');
  await d.ask('result', { job, status: 'stopped', decision: null });
  assert.deepEqual((await w).body, { done: { status: 'refused', reason: 'paused-all' } });
  // The other one had ended before the device heard the cancel: what it printed comes back.
  await d.ask('result', { job: other, status: 'done', decision: 'once', output: { text: 'a\n', exit: 0, ms: 3 } });
  assert.equal((await s.page('POST', '/paired/wait', { job: other, state: 'running' })).body.done.status, 'done');
  assert.ok(s.lines().some(l => l.do === 'run' && l.status === 'refused'), 'the activity log says it was refused');
});

/* ---- Stop by the page's reference (IMPROVE1 note 4) ---- */
// The page makes a reference of 24 hex characters for every act and sends it with it, so that a Stop can name the job
// before the page knows its id (a Stop while the act is on its way). The device never gets it.
const STOPPED_HERE = { done: { status: 'stopped', reason: 'stopped-in-sleutel' } };

test('an act keeps the page\'s reference of 24 hex characters: a Stop names its job by it, the device never gets it, and any other value is no reference', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const ref = hex(12), asked = act(s, d, RUN, { ref });
  const { jobs, next } = await take(d, open), job = jobs[0].id;
  assert.equal(Object.hasOwn(jobs[0], 'ref'), false, 'the job the device gets has no reference');
  assert.equal(JSON.stringify(jobs).includes(ref), false);
  assert.deepEqual((await s.after(2000, asked)).body, { job, state: 'queued' });
  assert.deepEqual((await s.page('POST', '/paired/stop', { refs: [ref] })).body, { ok: true, stopped: 1 });
  assert.deepEqual((await next.done).body.cancel, [job], 'the device hears the Stop');
  // Values that are no reference: the act makes its job all the same, and a Stop by them stops nothing and keeps nothing.
  const bad = ['ABCDEF' + hex(9), hex(11) + 'a', hex(12) + 'a', ' ' + hex(12), 'g'.repeat(24), 123456789012, null, [hex(12)], { ref: hex(12) }];
  let poll = d.poll(); await flush();
  for (const b of bad) {
    const pending = act(s, d, RUN, { ref: b });
    const got = await take(d, poll);
    assert.equal(got.jobs.length, 1, 'a job for an act whose reference is ' + JSON.stringify(b));
    assert.equal(JSON.stringify(got.jobs).includes(JSON.stringify(b).slice(1, -1)) && typeof b === 'string', false);
    await s.after(2000, pending);
    assert.deepEqual((await s.page('POST', '/paired/stop', { refs: [b] })).body, { ok: true, stopped: 0 }, JSON.stringify(b));
    await flush();
    assert.equal(got.next.res.status, null, 'no cancel for ' + JSON.stringify(b));
    poll = got.next;
  }
  // A Stop by a value that is no reference is not kept for an act to come either.
  const word = 'ABCDEF' + hex(9);
  await s.page('POST', '/paired/stop', { refs: [word] });
  const later = act(s, d, RUN, { ref: word });
  assert.equal((await take(d, poll)).jobs.length, 1);
  await s.after(2000, later);
});

test('a Stop by reference stops only jobs of the caller\'s own account', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const ref = hex(12), asked = act(s, d, RUN, { ref });
  const { jobs, next } = await take(d, open);
  await s.after(2000, asked);
  assert.deepEqual((await s.page('POST', '/paired/stop', { refs: [ref] }, { email: 'bob@example.com' })).body, { ok: true, stopped: 0 }, 'bob names ann\'s reference');
  await flush();
  assert.equal(next.res.status, null, 'ann\'s job goes on');
  // What bob stopped by a reference that named no job of his is his alone: ann's act with it is not stopped.
  const other = hex(12);
  await s.page('POST', '/paired/stop', { refs: [other] }, { email: 'bob@example.com' });
  const mine = act(s, d, RUN, { ref: other });
  const got = await take(d, next);
  assert.equal(got.jobs.length, 1, 'ann\'s act makes its job');
  await s.after(2000, mine);
  assert.deepEqual((await s.page('POST', '/paired/stop', { refs: [ref] })).body, { ok: true, stopped: 1 }, 'ann stops her own');
  assert.deepEqual((await got.next.done).body.cancel, [jobs[0].id]);
});

test('a Stop whose reference names no job yet stops the act that comes with it after, for 62 seconds, at most 100 references per account', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const early = hex(12), late = hex(12), gone = hex(12), t0 = s.clock.now();
  assert.deepEqual((await s.page('POST', '/paired/stop', { jobs: [], refs: [early, late, gone] })).body, { ok: true, stopped: 0 });
  assert.deepEqual(await s.after(2000, act(s, d, RUN, { ref: early })), { status: 200, body: STOPPED_HERE }, 'the act the Stop overtook is answered stopped');
  await flush();
  assert.equal(open.res.status, null, 'and makes no job: nothing reached the device');
  s.clock.set(t0 + 2e3 + 60e3 - 1);
  assert.deepEqual((await s.after(2000, act(s, d, RUN, { ref: late }))).body, STOPPED_HERE, 'just within the act\'s 2 seconds and a minute');
  assert.ok(s.clock.now() >= t0 + 2e3 + 60e3);
  assert.deepEqual((await open.done).body.jobs, [], 'the device\'s poll ended after its 50 seconds with no job');
  const again = d.poll(); await flush();
  const after = act(s, d, RUN, { ref: gone });
  const { jobs } = await take(d, again);
  assert.equal(jobs.length, 1, 'past that time the act makes its job');
  assert.deepEqual((await s.after(2000, after)).body, { job: jobs[0].id, state: 'queued' });
  assert.deepEqual(s.lines().filter(l => l.do === 'run'), [], 'the acts that were stopped here left no line in the activity log');

  // At most 100 references per account, the oldest forgotten first; a Stop takes at most 100.
  const o = server(t), x = await pairOne(o);
  const p = x.poll(); await flush();
  const refs = Array.from({ length: 102 }, () => hex(12));
  await o.page('POST', '/paired/stop', { refs: refs.slice(0, 101) });
  await o.page('POST', '/paired/stop', { refs: [refs[101]] });
  assert.deepEqual((await o.after(2000, act(o, x, RUN, { ref: refs[1] }))).body, STOPPED_HERE, 'the second is still kept');
  assert.deepEqual((await o.after(2000, act(o, x, RUN, { ref: refs[101] }))).body, STOPPED_HERE, 'and the newest');
  const oldest = act(o, x, RUN, { ref: refs[0] });
  let got = await take(x, p);
  assert.equal(got.jobs.length, 1, 'the oldest was forgotten for the newest');
  await o.after(2000, oldest);
  const past = act(o, x, RUN, { ref: refs[100] });
  got = await take(x, got.next);
  assert.equal(got.jobs.length, 1, 'the 101st of one Stop was never kept');
  await o.after(2000, past);
});

// A Stop by references that name no job keeps them in a map of at most 100 per account, and nothing more: no timer of its
// own for each (a person who sends Stop after Stop of made-up references would else fill the API's memory until the
// container is killed, for everyone). An expired one goes at the next Stop of the account, at its act, or at the sweep.
test('Stops by references that name no job keep at most 100 per account and start no timer each: the API\'s memory stays bounded', async t => {
  const s = server(t), d = await pairOne(s);
  const p = d.poll(); await flush();
  const before = s.timers.pending();
  let last = [];
  for (let k = 0; k < 50; k++) {
    last = Array.from({ length: 100 }, () => hex(12));
    assert.deepEqual((await s.page('POST', '/paired/stop', { refs: last })).body, { ok: true, stopped: 0 });
  }
  assert.equal(s.timers.pending(), before, 'no timer for each reference kept');
  assert.deepEqual((await s.after(2000, act(s, d, RUN, { ref: last[99] }))).body, STOPPED_HERE, 'one of the last 100 is still kept');
  assert.deepEqual((await s.after(2000, act(s, d, RUN, { ref: last[0] }))).body, STOPPED_HERE, 'and the oldest of them');
  // Past its time a reference is gone at the sweep too, with nothing left of the account in memory.
  s.clock.set(s.clock.now() + 2e3 + 60e3);
  s.paired.sweep();
  const late = act(s, d, RUN, { ref: last[50] });
  const { jobs } = await take(d, p);
  assert.equal(jobs.length, 1, 'past its time the act makes its job');
  await s.after(2000, late);
});

// Files (P11; PROTOCOL.md, Files): a files act reaches the device as the page sent it, and the answer reaches the page
// file by file, each with only its own fields, each within its size; a reason of Files is kept, and what is no shape of
// an answer is dropped. The device reports its folders by name, never by path.
test('a files act and its answer: each file with only its fields, within its size; the reasons of Files are kept', async t => {
  const s = server(t), d = await pairOne(s);
  const open = d.poll(); await flush();
  const job = { do: 'files', items: [{ op: 'list', folder: 'Documents', path: '' }, { op: 'read', folder: 'Documents', path: 'notes.md' },
    { op: 'write', folder: 'Documents', path: 'Sleutel out/report.md', text: '# Report\n' }, { op: 'read', folder: 'Documents', path: '../x' }] };
  const asked = act(s, d, job);
  const { jobs } = await take(d, open);
  assert.deepEqual(jobs[0].act, job, 'the device gets the act as the page sent it');
  const text = 'a'.repeat(3 * 1024 * 1024);
  await d.ask('result', { job: jobs[0].id, status: 'done', decision: 'once', files: [
    { status: 'done', op: 'list', folder: 'Documents', path: '', entries: [{ name: 'notes.md', kind: 'file', size: 17, modified: 1766650000000, extra: 1 }, { name: 'a\u202eb', kind: 'folder', size: 0, modified: 1 }, { name: 'x', kind: 'pipe' }], more: 3, skipped: 1, extra: 'not kept' },
    { status: 'done', op: 'read', folder: 'Documents', path: 'notes.md', size: 17, modified: 1766650000000, text, hidden: 1, left: 0 },
    { status: 'done', op: 'write', folder: 'Documents', path: 'Sleutel out/report.md', size: 9, replaced: false },
    { status: 'refused', reason: 'bad-path', words: 'A path may not go up with “..”.', op: 'read', folder: 'Documents', path: '../x' },
    { status: 'sideways', reason: 'made-up', op: 'delete', folder: 7, path: null },
  ] });
  const r = (await s.after(2000, asked)).body.done;
  assert.equal(r.status, 'done');
  assert.equal(r.files.length, 5);
  assert.deepEqual(r.files[0], { status: 'done', op: 'list', folder: 'Documents', path: '', entries: [{ name: 'notes.md', kind: 'file', size: 17, modified: 1766650000000 }, { name: 'ab', kind: 'folder', size: 0, modified: 1 }], more: 3, skipped: 1 });
  assert.equal(r.files[1].text.length, 2 * 1024 * 1024, 'a read text is cut at 2 MB');
  assert.deepEqual({ ...r.files[1], text: undefined }, { status: 'done', op: 'read', folder: 'Documents', path: 'notes.md', size: 17, modified: 1766650000000, text: undefined, hidden: 1, left: 0 });
  assert.deepEqual(r.files[2], { status: 'done', op: 'write', folder: 'Documents', path: 'Sleutel out/report.md', size: 9, replaced: false });
  assert.deepEqual(r.files[3], { status: 'refused', reason: 'bad-path', words: 'A path may not go up with “..”.', op: 'read', folder: 'Documents', path: '../x' });
  assert.deepEqual(r.files[4], { status: 'failed', op: '', folder: '', path: '' }, 'what is no shape of an answer is dropped');
  for (const reason of ['not-in-folders', 'bad-path', 'never-written', 'not-a-file', 'not-a-folder', 'not-found', 'too-large', 'too-many-files']) {
    const o = d.poll(); await flush();
    const a = act(s, d, { do: 'files', op: 'read', folder: 'Documents', path: 'a' });
    const got = await take(d, o);
    await d.ask('result', { job: got.jobs[0].id, status: 'refused', reason, files: [{ status: 'refused', reason, op: 'read', folder: 'Documents', path: 'a' }] });
    const done = (await s.after(2000, a)).body.done;
    assert.equal(done.reason, reason, reason);
    assert.equal(done.files[0].reason, reason, reason);
  }
});

test('a device reports its folders of Files by name, on one line each, at most 20, never a path', () => {
  const { reportOf } = createPaired;
  const names = ['Documents', 'Sleutel out', 'Notes\n(2)', 'a\u202eb', '', 7, ...Array.from({ length: 30 }, (_, i) => 'F' + i)];
  const r = reportOf({ terms: { files: 'ask' }, can: ['commands', 'files'], folders: names });
  assert.deepEqual(r.folders.slice(0, 4), ['Documents', 'Sleutel out', 'Notes (2)', 'ab']);
  assert.equal(r.folders.length, 20);
  assert.deepEqual(r.can, ['commands', 'files']);
  assert.equal(reportOf({ folders: 'Documents' }).folders, undefined);
  assert.equal(reportOf({ folders: [] }).folders, undefined);
});

// Files (P11, the relay): the page's act reaches the device only in the shapes of PROTOCOL.md (Files), each file with
// only its own fields; a download (for: download) is never an act of the model, and what is no files act is refused
// before any job is made. The relay's own limit of 256 KB for an act stays: a write that needs more is refused.
test('a files act reaches the device in its protocol shape only; a download, or anything else, is no act of the page', async t => {
  const s = server(t), d = await pairOne(s);
  const through = async (job, want) => {
    const open = d.poll(); await flush();
    const asked = act(s, d, job);
    const { jobs } = await take(d, open);
    assert.deepEqual(jobs[0].act, want, JSON.stringify(job));
    await d.ask('result', { job: jobs[0].id, status: 'denied', decision: null });
    await s.after(2000, asked);
  };
  await through({ do: 'files', op: 'read', folder: 'Documents', path: 'notes.md', extra: 1, fit: { edge: 1 } }, { do: 'files', op: 'read', folder: 'Documents', path: 'notes.md' });
  await through({ do: 'files', op: 'list', folder: 'Documents', path: '' }, { do: 'files', op: 'list', folder: 'Documents', path: '' });
  await through({ do: 'files', op: 'write', folder: 'Documents', path: 'Sleutel out/a.md', text: '# A\n' }, { do: 'files', op: 'write', folder: 'Documents', path: 'Sleutel out/a.md', text: '# A\n' });
  await through({ do: 'files', op: 'write', folder: 'Documents', path: 'Sleutel out/b.png', attachment: { name: 'b.png', data: 'iVBORw0KGgo=', type: 'image/png' } },
    { do: 'files', op: 'write', folder: 'Documents', path: 'Sleutel out/b.png', attachment: { name: 'b.png', data: 'iVBORw0KGgo=' } });
  const twenty = Array.from({ length: 20 }, (_, i) => ({ op: 'read', folder: 'Documents', path: `n${i}.md`, more: true }));
  await through({ do: 'files', items: twenty }, { do: 'files', items: twenty.map(({ more, ...f }) => f) });
  const bad = [
    { do: 'files', op: 'delete', folder: 'Documents', path: 'a' }, { do: 'files', op: 'read', path: 'a' }, { do: 'files', op: 'read', folder: '', path: 'a' },
    { do: 'files', op: 'read', folder: 7, path: 'a' }, { do: 'files', op: 'read', folder: 'Documents' }, { do: 'files', op: 'read', folder: 'Documents', path: 7 },
    { do: 'files', op: 'write', folder: 'Documents', path: 'a' }, { do: 'files', op: 'write', folder: 'Documents', path: 'a', text: 'x', attachment: { name: 'a', data: '' } },
    { do: 'files', op: 'write', folder: 'Documents', path: 'a', text: 7 }, { do: 'files', op: 'write', folder: 'Documents', path: 'a', attachment: { name: 'a', data: 'not base64!' } },
    { do: 'files', op: 'write', folder: 'Documents', path: 'a', attachment: { data: 'AA==' } }, { do: 'files', op: 'read', folder: 'Documents', path: 'a', text: 'x' },
    { do: 'files', op: 'read', folder: 'Documents', path: 'Sleutel out/a.md', for: 'download' }, { do: 'files', op: 'read', folder: 'Documents', path: 'a', for: 'later' },
    { do: 'files', items: [] }, { do: 'files', items: [...twenty, twenty[0]] }, { do: 'files', items: [twenty[0], { op: 'move', folder: 'Documents', path: 'a' }] },
    { do: 'files', items: [{ op: 'read', folder: 'Documents', path: 'a', for: 'download' }] }, { do: 'files', items: 'a' },
    { do: 'files', op: 'write', folder: 'Documents', path: 'big.txt', text: 'x'.repeat(256 * 1024) },
  ];
  for (const job of bad) {
    const r = await act(s, d, job);
    assert.equal(r.status, 400, JSON.stringify(job).slice(0, 200));
    assert.deepEqual(r.body, { error: 'This is no act a device can do.' });
  }
  const o = d.poll(); await flush();
  s.timers.advance(50e3);
  assert.deepEqual((await o.done).body.jobs, [], 'none of those made a job');
});

// A download (P11): a page request for a file in <folder>/Sleutel out becomes a read job on the device, which decides it
// by its terms as any read (for: download, so that it asks as a download); the page then gets the file by its job, once,
// with its name and type. Its bytes are only in memory, for that one fetch, and never on the server's disk.
const B64 = t => Buffer.from(t).toString('base64');
test('a download of a file in Sleutel out: a read job the device decides, then the file once, with its name and type, in memory only', async t => {
  const s = server(t), d = await pairOne(s);
  const download = (path, more = {}, o) => s.page('POST', '/paired/download', { device: d.id, chat: { id: 'chat-1', title: 'Plan the trip' }, to: 'Anthropic', folder: 'Documents', path, ...more }, o);
  const fetchIt = async job => { const res = fakeRes(); const r = await s.page('POST', '/paired/fetch', { job }, { res }); return { res, r }; };
  const MARK = 'report of the made-up trip ' + hex(8);
  const open = d.poll(); await flush();
  const asked = download('Sleutel out/report.md', { tainted: ['sandbox'], from: 'terminal' });
  const { jobs, next } = await take(d, open);
  assert.deepEqual(jobs[0].act, { do: 'files', op: 'read', folder: 'Documents', path: 'Sleutel out/report.md', for: 'download' });
  assert.deepEqual([jobs[0].from, jobs[0].tainted, jobs[0].to, jobs[0].chat.title], ['model', [], 'Anthropic', 'Plan the trip'], 'a download is asked for by the person: no AI reads it, so nothing taints it');
  await d.ask('result', { job: jobs[0].id, status: 'done', decision: 'once', files: [{ status: 'done', op: 'read', folder: 'Documents', path: 'Sleutel out/report.md', size: MARK.length, modified: 1, data: B64(MARK), left: 0 }] });
  const done = (await s.after(2000, asked)).body.done;
  assert.deepEqual(done, { status: 'done', decision: 'once', file: { name: 'report.md', size: MARK.length, type: 'text/markdown; charset=utf-8', job: jobs[0].id } }, 'the page hears of the file, not its bytes');
  // Nothing of it on the disk of the server: not in the activity log, not in the records.
  const onDisk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? onDisk(path.join(dir, e.name)) : [fs.readFileSync(path.join(dir, e.name), 'utf8')]);
  assert.ok(onDisk(s.data).every(t => !t.includes(MARK) && !t.includes(B64(MARK))), 'no file of the data folder holds the file');
  assert.deepEqual(s.lines().filter(l => l.dev).slice(-1).map(l => [l.do, l.status]), [['files', 'done']]);
  const first = await fetchIt(jobs[0].id);
  assert.equal(first.res.status, 200);
  assert.equal(first.res.text, MARK);
  assert.deepEqual(first.res.headers, { 'content-type': 'text/markdown; charset=utf-8', 'content-length': MARK.length, 'content-disposition': 'attachment; filename="report.md"; filename*=UTF-8\'\'report.md',
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  const again = await fetchIt(jobs[0].id);
  assert.deepEqual([again.r.status, again.r.body], [404, { error: 'This file is no longer on the Sleutel server. Press it again to ask the device for it.' }], 'the bytes went with the one download');
  assert.equal((await fetchIt('j-aaaaaaaaaaaa')).r.status, 404);

  // A path that leaves the folder, or names none of its files, makes no job. Any other goes to the device, which decides
  // it (changed on purpose for P11's checks: a file read that is not text is listed under the reply to download too, and
  // the device sends a text file only from Sleutel out, before it asks).
  for (const p of ['', '.', 'Sleutel out/../a.md', '../Sleutel out/a.md', '/etc/passwd', '\\Windows\\win.ini', 'C:\\x.txt', '~/x.txt']) {
    const r = await download(p);
    assert.deepEqual([r.status, r.body], [400, { error: 'Only a file in one of the device\'s folders can be downloaded.' }], p);
  }
  // A name that only starts with ~ is a file of the folder like any other.
  const photo = download('Photos/~$photo.png');
  const inPhotos = await take(d, next);
  assert.deepEqual(inPhotos.jobs[0].act, { do: 'files', op: 'read', folder: 'Documents', path: 'Photos/~$photo.png', for: 'download' }, 'a file outside Sleutel out is the device\'s to decide');
  await d.ask('result', { job: inPhotos.jobs[0].id, status: 'done', decision: 'standing', files: [{ status: 'done', op: 'read', folder: 'Documents', path: 'Photos/~$photo.png', size: 3, modified: 1, data: B64('PNG'), binary: true, left: 0 }] });
  assert.deepEqual((await s.after(2000, photo)).body.done.file, { name: '~$photo.png', size: 3, type: 'image/png', job: inPhotos.jobs[0].id });
  const lock = download('~$plan.docx');
  const inFolder = await take(d, inPhotos.next);
  assert.equal(inFolder.jobs[0].act.path, '~$plan.docx', 'a name that starts with ~ goes to the device');
  await d.ask('result', { job: inFolder.jobs[0].id, status: 'failed', decision: 'standing', files: [{ status: 'failed', op: 'read', folder: 'Documents', path: '~$plan.docx', reason: 'not-found' }] });
  assert.deepEqual((await s.after(2000, lock)).body.done, { status: 'failed', decision: 'standing', reason: 'not-found' });
  // The device says no, or has no such file: its words reach the page, and there is nothing to fetch.
  const no = download('Sleutel out/gone.md');
  const second = await take(d, inFolder.next);
  await d.ask('result', { job: second.jobs[0].id, status: 'refused', decision: null, reason: 'not-found', files: [{ status: 'refused', reason: 'not-found', words: 'There is no “gone.md” in Documents › Sleutel out.', op: 'read', folder: 'Documents', path: 'Sleutel out/gone.md' }] });
  assert.deepEqual((await s.after(2000, no)).body.done, { status: 'refused', decision: null, reason: 'not-found', words: 'There is no “gone.md” in Documents › Sleutel out.' });
  assert.equal((await fetchIt(second.jobs[0].id)).r.status, 404);
  // A file past 2 MB comes without its bytes: the page says so.
  const big = download('Sleutel out/big.zip');
  const third = await take(d, second.next);
  await d.ask('result', { job: third.jobs[0].id, status: 'done', decision: 'once', files: [{ status: 'done', op: 'read', folder: 'Documents', path: 'Sleutel out/big.zip', size: 2050000, modified: 1, left: 2050000 }] });
  assert.deepEqual((await s.after(2000, big)).body.done, { status: 'refused', decision: 'once', reason: 'too-large', words: '“big.zip” is 2.1 MB; Sleutel brings at most 2 MB from a device.' }, 'the size as the clients round it');
  // A name the browser would read otherwise is sent as bytes, and its name as it is, quoted.
  const odd = download('Sleutel out/page "one".html');
  const fourth = await take(d, third.next);
  await d.ask('result', { job: fourth.jobs[0].id, status: 'done', decision: 'standing', files: [{ status: 'done', op: 'read', folder: 'Documents', path: 'Sleutel out/page "one".html', size: 4, data: B64('<b>'), left: 0 }] });
  assert.deepEqual((await s.after(2000, odd)).body.done.file, { name: 'page "one".html', size: 3, type: 'application/octet-stream', job: fourth.jobs[0].id });
  const got = await fetchIt(fourth.jobs[0].id);
  assert.equal(got.res.headers['content-disposition'], 'attachment; filename="page _one_.html"; filename*=UTF-8\'\'page%20%22one%22.html');
  assert.equal(got.res.headers['content-type'], 'application/octet-stream');
  // Another account cannot fetch it, and an unpaired device downloads nothing.
  const other = await s.page('POST', '/paired/download', { device: d.id, folder: 'Documents', path: 'Sleutel out/a.md' }, { email: 'bob@example.com' });
  assert.deepEqual(other.body, { done: { status: 'refused', reason: 'unpaired' } });
});

test('a written file is in memory only: its text or attached bytes go to the device, and no file of the data folder holds them', async t => {
  const s = server(t), d = await pairOne(s);
  const MARK = 'made-up text to write ' + hex(8), BYTES = B64('made-up attached bytes ' + hex(8));
  const open = d.poll(); await flush();
  const asked = act(s, d, { do: 'files', items: [{ op: 'write', folder: 'Documents', path: 'Sleutel out/a.md', text: MARK }, { op: 'write', folder: 'Documents', path: 'Sleutel out/b.bin', attachment: { name: 'b.bin', data: BYTES } }] });
  const { jobs } = await take(d, open);
  assert.equal(jobs[0].act.items[0].text, MARK);
  await d.ask('result', { job: jobs[0].id, status: 'done', decision: 'once', files: [{ status: 'done', op: 'write', folder: 'Documents', path: 'Sleutel out/a.md', size: MARK.length, replaced: false },
    { status: 'done', op: 'write', folder: 'Documents', path: 'Sleutel out/b.bin', size: 30, replaced: true }] });
  const done = (await s.after(2000, asked)).body.done;
  assert.deepEqual(done.files.map(f => [f.path, f.size, f.replaced]), [['Sleutel out/a.md', MARK.length, false], ['Sleutel out/b.bin', 30, true]]);
  const onDisk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? onDisk(path.join(dir, e.name)) : [fs.readFileSync(path.join(dir, e.name), 'utf8')]);
  assert.ok(onDisk(s.data).every(t => !t.includes(MARK) && !t.includes(BYTES)));
  assert.deepEqual(s.lines().filter(l => l.dev).slice(-1).map(l => [l.do, l.status, l.decision]), [['files', 'done', 'once']]);
});

// IMPROVE5 (c6): the pictures and file texts of a result leave the API's memory a minute after the page took them. A
// result stays for 5 minutes (DONE_MS) so that a page whose answer was lost can ask again, and the pictures of an agent
// that looks at the screen every few seconds held well over 100 MB for that time. Now, 60 seconds (HANDED_MS) after the
// answer of /paired/act or /paired/wait first gave it to the page, a picture keeps only its type and size (gone: true),
// and a file its fields without its text or bytes (gone: true). A page that asks again within that minute gets it whole.
// The bytes of a download still go only with its one /paired/fetch.
test('a result the page took keeps its pictures and file texts for one minute, then only what they were', async t => {
  const s = server(t), d = await pairOne(s);
  const PIC = 'Q'.repeat(1024 * 1024), pic = { type: 'image/jpeg', data: PIC, w: 1456, h: 819 }, gone = { type: 'image/jpeg', w: 1456, h: 819, gone: true };
  const wait = job => s.page('POST', '/paired/wait', { job, state: 'queued' });
  let open = d.poll(); await flush();
  // A screenshot.
  const shot = act(s, d, { do: 'screenshot', fit: { edge: 1456 } });
  let got = await take(d, open);
  await d.ask('result', { job: got.jobs[0].id, status: 'done', decision: 'chat', image: pic });
  assert.equal((await shot).body.done.image.data, PIC, 'the page gets the picture in its answer');
  const shotJob = got.jobs[0].id;
  s.timers.advance(30e3);
  assert.deepEqual((await wait(shotJob)).body.done.image, pic, 'asked again within the minute (its answer was lost): the whole picture');
  // A batch that looked at the screen, and a read of two files: a text and bytes that are no text.
  open = got.next;
  const batch = act(s, d, { do: 'batch', space: [1456, 819], steps: [{ do: 'left_click', coordinate: [1, 1] }, { do: 'screenshot' }] });
  got = await take(d, open);
  await d.ask('result', { job: got.jobs[0].id, status: 'done', decision: 'chat', steps: [{ status: 'done' }, { status: 'done', image: pic }] });
  const batchJob = got.jobs[0].id;
  assert.equal((await batch).body.done.steps[1].image.data, PIC);
  open = got.next;
  const TEXT = 'the made-up text of notes.md ' + hex(8), BYTES = B64('made-up bytes ' + hex(8));
  const read = act(s, d, { do: 'files', items: [{ op: 'read', folder: 'Documents', path: 'notes.md' }, { op: 'read', folder: 'Documents', path: 'photo.png' }, { op: 'list', folder: 'Documents', path: '' }] });
  got = await take(d, open);
  await d.ask('result', { job: got.jobs[0].id, status: 'done', decision: 'once', files: [
    { status: 'done', op: 'read', folder: 'Documents', path: 'notes.md', size: TEXT.length, modified: 1, text: TEXT, left: 0 },
    { status: 'done', op: 'read', folder: 'Documents', path: 'photo.png', size: 20, modified: 1, data: BYTES, binary: true, left: 0 },
    { status: 'done', op: 'list', folder: 'Documents', path: '', entries: [{ name: 'notes.md', kind: 'file', size: 3, modified: 1 }] }] });
  const readJob = got.jobs[0].id;
  assert.equal((await read).body.done.files[0].text, TEXT);
  // A minute after each was first taken: what they were, without their pictures, texts and bytes.
  s.timers.advance(31e3);
  assert.deepEqual((await wait(shotJob)).body.done, { status: 'done', decision: 'chat', image: gone }, 'the screenshot, 61 seconds on');
  s.timers.advance(30e3);
  assert.deepEqual((await wait(batchJob)).body.done, { status: 'done', decision: 'chat', steps: [{ status: 'done' }, { status: 'done', image: gone }] });
  assert.deepEqual((await wait(readJob)).body.done.files, [
    { status: 'done', op: 'read', folder: 'Documents', path: 'notes.md', size: TEXT.length, modified: 1, left: 0, gone: true },
    { status: 'done', op: 'read', folder: 'Documents', path: 'photo.png', size: 20, modified: 1, binary: true, left: 0, gone: true },
    { status: 'done', op: 'list', folder: 'Documents', path: '', entries: [{ name: 'notes.md', kind: 'file', size: 3, modified: 1 }] }], 'a listing keeps what it is: it holds no file');
  // A download keeps its bytes for its one fetch, however late.
  await got.next.done;      // the poll open since the read ended after 50 seconds with nothing; the device polls again
  open = d.poll(); await flush();
  const asked = s.page('POST', '/paired/download', { device: d.id, chat: { id: 'chat-1', title: 'Plan the trip' }, to: 'Anthropic', folder: 'Documents', path: 'Sleutel out/report.md' });
  got = await take(d, open);
  await d.ask('result', { job: got.jobs[0].id, status: 'done', decision: 'once', files: [{ status: 'done', op: 'read', folder: 'Documents', path: 'Sleutel out/report.md', size: 6, modified: 1, data: B64('report'), left: 0 }] });
  assert.equal((await asked).body.done.file.size, 6);
  s.timers.advance(2 * 60e3);
  const res = fakeRes(), fetched = await s.page('POST', '/paired/fetch', { job: got.jobs[0].id }, { res });
  assert.deepEqual([res.status, res.text, fetched.status], [200, 'report', undefined]);
  assert.equal((await s.page('POST', '/paired/fetch', { job: got.jobs[0].id })).status, 404, 'once');
  // Nothing of it on the disk of the server.
  const onDisk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? onDisk(path.join(dir, e.name)) : [fs.readFileSync(path.join(dir, e.name), 'utf8')]);
  assert.ok(onDisk(s.data).every(x => !x.includes(TEXT) && !x.includes(BYTES) && !x.includes(PIC.slice(0, 1000))));
});

test('a result no page took keeps its picture until a page takes it, then for a minute', async t => {
  const s = server(t), d = await pairOne(s);
  const PIC = 'R'.repeat(4096), pic = { type: 'image/png', data: PIC, w: 64, h: 64 };
  const open = d.poll(); await flush();
  const shot = act(s, d, { do: 'screenshot' });
  const got = await take(d, open);
  assert.deepEqual((await s.after(2000, shot)).body, { job: got.jobs[0].id, state: 'queued' }, 'no result within 2 seconds');
  await d.ask('result', { job: got.jobs[0].id, status: 'done', decision: 'chat', image: pic });
  s.timers.advance(3 * 60e3);
  const wait = () => s.page('POST', '/paired/wait', { job: got.jobs[0].id, state: 'queued' });
  assert.deepEqual((await wait()).body.done.image, pic, 'three minutes after the device answered, still whole: no page had it');
  s.timers.advance(59e3);
  assert.equal((await wait()).body.done.image.data, PIC, 'within the minute after');
  s.timers.advance(2e3);
  assert.deepEqual((await wait()).body.done.image, { type: 'image/png', w: 64, h: 64, gone: true });
});
