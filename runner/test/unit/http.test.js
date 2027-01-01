'use strict';
// The HTTP side of the runner (lib/http.js): the token, the checks every request passes and their order, and how
// an answer or an error travels back. A real server on this machine, with routes that only do what a test says.
// The last tests put the real table of routes and the real queue behind it, with fake parts behind those.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const net = require('net');
const createHttp = require('../../lib/http');
const createRoutes = require('../../lib/routes');
const createQueue = require('../../lib/queue');
const { fail } = require('../../lib/util');
const { settle, fakeLog, aSpec, fakeClock, endlessSleep } = require('./fakes');

const TOKEN = 'the-shared-secret', ANN = 'aaaaaaaa1111';
// Starts a server with these routes for one test. Gives { ask, log }.
// ask(path, body, how): one request; how: { method, token (null: none), raw (the body as text) }. Answers
// { status, type, body (the JSON, or the bytes when it is not JSON or when there is no body, as after HEAD) }.
async function serve(t, routes, more = {}) {
  const log = fakeLog(), server = http.createServer(createHttp({ TOKEN, routes, log, ...more }));
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done); }));
  const port = server.address().port;
  const ask = (path, body, { method = 'POST', token = TOKEN, raw } = {}) => new Promise((resolve, reject) => {
    const data = raw != null ? raw : body === undefined ? '' : JSON.stringify(body);
    const req = http.request({ port, host: '127.0.0.1', method, path, headers: { ...(token == null ? {} : { 'x-runner-token': token }), 'content-length': Buffer.byteLength(data) } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => { const buf = Buffer.concat(chunks), type = res.headers['content-type']; resolve({ status: res.statusCode, type, length: res.headers['content-length'], body: type === 'application/json' && buf.length ? JSON.parse(buf) : buf }); });
    });
    req.on('error', reject); req.end(data);
  });
  return { ask, log, port };
}
const short = r => [r.status, r.body];

test('/health is answered at once, without a token, whatever the method', async t => {
  const { ask } = await serve(t, new Map());
  for (const method of ['GET', 'POST', 'HEAD', 'DELETE']) {
    const r = await ask('/health', undefined, { method, token: null });
    assert.deepEqual([r.status, r.type], [200, 'application/json'], method);
    if (method === 'HEAD') assert.equal(r.body.length, 0, 'HEAD gets the headers only'); else assert.deepEqual(r.body, { ok: true });
  }
});

test('everything else needs the token of the API', async t => {
  let reached = 0;
  const { ask } = await serve(t, new Map([['/status', async (b, answer) => { reached++; answer.json(200, {}); }]]));
  for (const token of [null, '', 'wrong', TOKEN + 'x', TOKEN.slice(1), TOKEN.toUpperCase(), 'x'.repeat(TOKEN.length)])
    assert.deepEqual(short(await ask('/status', { owner: ANN }, { token })), [401, { error: 'no' }], String(token));
  assert.deepEqual(short(await ask('/health/x', undefined, { token: null })), [401, { error: 'no' }], 'only /health itself is open');
  assert.deepEqual(short(await ask('/nothing-here', { owner: ANN }, { token: null })), [401, { error: 'no' }], 'a stranger does not learn which paths there are');
  assert.equal(reached, 0);
  assert.equal((await ask('/status', { owner: ANN })).status, 200);
});

// The lengths used to be compared in letters and the tokens then in bytes, so such a token was an error on the
// server (a 500 and a line in the log) instead of a plain "no".
test('a wrong token of the right length with an accented letter in it is a plain no', async t => {
  let reached = 0;
  const { log, port } = await serve(t, new Map([['/status', async (b, answer) => { reached++; answer.json(200, {}); }]]));
  // Written to the connection byte by byte: the last letter of the token is one byte here, as an old program would send an é.
  const answer = await new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.end(Buffer.concat([Buffer.from('POST /status HTTP/1.1\r\nHost: runner\r\nConnection: close\r\nContent-Length: 0\r\nx-runner-token: ' + TOKEN.slice(1)), Buffer.from([0xe9]), Buffer.from('\r\n\r\n')])));
    const chunks = []; s.on('data', c => chunks.push(c)); s.on('end', () => resolve(Buffer.concat(chunks).toString())); s.on('error', reject);
  });
  assert.match(answer, /^HTTP\/1\.1 401 /);
  assert.match(answer, /\r\n\{"error":"no"\}\r\n/);
  assert.deepEqual([reached, log.lines], [0, []]);
});

test('the checks come in a fixed order: token, method, body, owner, path', async t => {
  const { ask } = await serve(t, new Map([['/status', async (b, answer) => answer.json(200, { for: b.owner })]]));
  assert.deepEqual(short(await ask('/nothing', undefined, { method: 'GET', token: 'wrong', raw: '{not json' })), [401, { error: 'no' }]);
  assert.deepEqual(short(await ask('/nothing', undefined, { method: 'GET', raw: '{not json' })), [405, { error: 'POST only' }]);
  assert.deepEqual(short(await ask('/nothing', undefined, { raw: '{not json' })), [400, { error: 'bad json' }]);
  assert.deepEqual(short(await ask('/nothing', { owner: 'nobody' })), [400, { error: 'owner' }]);
  assert.deepEqual(short(await ask('/nothing', { owner: ANN })), [404, { error: 'not found' }]);
  assert.deepEqual(short(await ask('/status', { owner: ANN })), [200, { for: ANN }]);
});

test('every request is for one user, who must be named', async t => {
  const { ask } = await serve(t, new Map([['/status', async (b, answer) => answer.json(200, {})]]));
  for (const owner of [undefined, '', 'ann', 'AAAAAAAA1111', 'aaaaaaa', 'a'.repeat(65), 'aaaaaaaa1111; rm -rf /', 1234567, { id: 'aaaaaaaa1111' }, ['aaaaaaaa1111', 'x']])
    assert.deepEqual(short(await ask('/status', { owner })), [400, { error: 'owner' }], String(owner));
  assert.deepEqual(short(await ask('/status', undefined)), [400, { error: 'owner' }], 'no body at all is an empty request');
  for (const owner of ['aaaaaaaa', 'a'.repeat(64), '0123456789abcdef']) assert.equal((await ask('/status', { owner })).status, 200, owner);
  // The name is text. A number of eight digits or a list with one good name in it used to pass, because the check
  // read the value written out; later comparisons with the owner of a sandbox then never matched.
  for (const owner of [12345678, ['aaaaaaaa1111']]) assert.deepEqual(short(await ask('/status', { owner })), [400, { error: 'owner' }], JSON.stringify(owner));
});

test('a route gets what was sent, and what it answers goes back with its status', async t => {
  const got = [];
  const { ask } = await serve(t, new Map([['/echo', async (b, answer) => { got.push(b); answer.json(b.status, { you: b.say }); }]]));
  assert.deepEqual(short(await ask('/echo', { owner: ANN, status: 200, say: 'héllo ✓' })), [200, { you: 'héllo ✓' }]);
  assert.deepEqual(short(await ask('/echo', { owner: ANN, status: 400, say: 'no' })), [400, { you: 'no' }]);
  assert.deepEqual(got[0], { owner: ANN, status: 200, say: 'héllo ✓' });
});

test('only the exact path is a route', async t => {
  const { ask } = await serve(t, new Map([['/status', async (b, answer) => answer.json(200, {})]]));
  for (const path of ['/status/', '/status?x=1', '/STATUS', '//status', '/']) assert.deepEqual(short(await ask(path, { owner: ANN })), [404, { error: 'not found' }], path);
});

test('a file goes back piece by piece, with its length said first', async t => {
  const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 10, 13]);
  const { ask } = await serve(t, new Map([['/file', async (b, answer) => { const out = answer.download(8); out.write(bytes.subarray(0, 3)); await settle(); out.end(bytes.subarray(3)); }]]));
  const r = await ask('/file', { owner: ANN });
  assert.deepEqual([r.status, r.type, r.length], [200, 'application/octet-stream', '8']);
  assert.deepEqual(r.body, bytes);
});

test('a file that cannot be sent to the end is broken off, also when the route fails on the way', async t => {
  const { port, log } = await serve(t, new Map([['/file', async (b, answer) => { answer.download(8).write('half'); await settle(); throw new Error('the sandbox went away'); }]]));
  const got = await new Promise(resolve => {
    const body = JSON.stringify({ owner: ANN });
    const req = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/file', headers: { 'x-runner-token': TOKEN, 'content-length': body.length } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(['complete', res.statusCode, Buffer.concat(chunks).toString()]));
      res.on('error', () => resolve(['broken off', res.statusCode, Buffer.concat(chunks).toString()]));
    });
    req.on('error', e => resolve(['no answer', e.message])); req.end(body);
  });
  assert.deepEqual(got, ['broken off', 200, 'half'], 'the receiver sees that it did not get the whole file');
  assert.deepEqual(log.lines, ['the sandbox went away']);
});

test('a JSON body that is not an object is refused like one that is not JSON', async t => {
  const { ask, log } = await serve(t, new Map([['/status', async (b, answer) => answer.json(200, {})]]));
  for (const raw of ['null', '[]', '42', '"aaaaaaaa1111"', 'true']) assert.deepEqual(short(await ask('/status', undefined, { raw })), [400, { error: 'bad json' }], raw);
  assert.deepEqual(log.lines, [], 'and that is nothing for the log');
});

test('when a part refuses, its status and its words are the answer, and nothing is logged', async t => {
  const { ask, log } = await serve(t, new Map([
    ['/a', async () => { throw fail(404, 'not found'); }], ['/b', async () => { throw fail(507, 'The disk of the server is nearly full.'); }], ['/c', async () => { throw fail(499, 'The request was cancelled.'); }]]));
  assert.deepEqual(short(await ask('/a', { owner: ANN })), [404, { error: 'not found' }]);
  assert.deepEqual(short(await ask('/b', { owner: ANN })), [507, { error: 'The disk of the server is nearly full.' }]);
  assert.deepEqual(short(await ask('/c', { owner: ANN })), [499, { error: 'The request was cancelled.' }]);
  assert.deepEqual(log.lines, []);
});

test('anything else that goes wrong is written to the log and answered with a 500 that says so in a few words', async t => {
  const { ask, log } = await serve(t, new Map([
    ['/a', async () => { throw new Error('docker POST /containers/create: 500 no space left'); }],
    ['/b', async () => { throw Object.assign(new Error('connect ENOENT /var/run/docker.sock'), { code: 'ENOENT' }); }],
    ['/c', async () => { throw Object.assign(new Error('odd'), { code: 200 }); }],
    ['/d', async () => { throw new Error('x'.repeat(500)); }]]));
  assert.deepEqual(short(await ask('/a', { owner: ANN })), [500, { error: 'The sandbox could not run this: docker POST /containers/create: 500 no space left' }]);
  assert.deepEqual(short(await ask('/b', { owner: ANN })), [500, { error: 'The sandbox could not run this: connect ENOENT /var/run/docker.sock' }]);
  assert.deepEqual(short(await ask('/c', { owner: ANN })), [500, { error: 'The sandbox could not run this: odd' }], 'a code that is not an HTTP error is not sent as one');
  assert.deepEqual(short(await ask('/d', { owner: ANN })), [500, { error: 'The sandbox could not run this: ' + 'x'.repeat(200) }]);
  assert.deepEqual(log.lines, ['docker POST /containers/create: 500 no space left', 'connect ENOENT /var/run/docker.sock', 'odd', 'x'.repeat(500)]);
});

test('a route hears it when the one who asked goes away before the answer, and not after a normal answer', async t => {
  const left = [], waiting = [];
  const { ask, port } = await serve(t, new Map([
    ['/slow', async (b, answer) => { answer.onLeave(() => left.push('slow')); await new Promise(go => waiting.push(go)); answer.json(200, {}); }],
    ['/quick', async (b, answer) => { answer.onLeave(() => left.push('quick')); answer.json(200, {}); }]]));
  assert.equal((await ask('/quick', { owner: ANN })).status, 200);
  const body = JSON.stringify({ owner: ANN });
  const req = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/slow', headers: { 'x-runner-token': TOKEN, 'content-length': body.length } });
  req.on('error', () => {}); req.end(body);
  while (!waiting.length) await settle();                           // the route has the request and is at work
  req.destroy();
  while (!left.length) await settle();
  assert.deepEqual(left, ['slow']);
  waiting[0](); await settle();                                     // its answer has nowhere to go, and that is fine
});

/* ---------------- large bodies ---------------- */

// Sends a body of so many bytes, or says it will (length), and gives { status, body } or the error of the connection.
function sendBig(port, path, { bytes, length = bytes.length, chunked = false }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', method: 'POST', path, headers: { 'x-runner-token': TOKEN, ...(chunked ? {} : { 'content-length': length }) } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks)) }));
    });
    req.on('error', reject);
    if (chunked) { for (let i = 0; i < bytes.length; i += 1048576) req.write(bytes.subarray(i, i + 1048576)); req.end(); } else req.end(bytes);
  });
}
// A body with this much text in it, about the size of one with files: { owner, n, pad }.
const bodyOf = (n, size) => Buffer.from(JSON.stringify({ owner: ANN, n, pad: 'x'.repeat(size) }));
const TOO_LARGE = 'The files sent along with this command are too large together. At most 20 MB can go along with one command.';

test('a body that says it is over 32 MB is refused with a 413 before it is read', { timeout: 10000 }, async t => {
  let reached = 0;
  const { port, log } = await serve(t, new Map([['/run', async (b, answer) => { reached++; answer.json(200, {}); }]]));
  // Only a little of it is sent: the answer comes without waiting for the rest.
  const r = await new Promise((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/run', headers: { 'x-runner-token': TOKEN, 'content-length': 61e6 } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => { resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks)) }); req.destroy(); });
    });
    req.on('error', reject); req.write(Buffer.alloc(65536, 'x'));
  });
  assert.deepEqual(short(r), [413, { error: TOO_LARGE }]);
  assert.deepEqual([reached, log.lines], [0, []]);
});

test('a body that does not say its length is counted as it comes, and refused with a 413 when it passes 32 MB', { timeout: 20000 }, async t => {
  let reached = 0;
  const { port, log } = await serve(t, new Map([['/run', async (b, answer) => { reached++; answer.json(200, { n: b.n }); }]]));
  assert.deepEqual(short(await sendBig(port, '/run', { bytes: bodyOf(1, 33 * 1048576), chunked: true })), [413, { error: TOO_LARGE }]);
  assert.deepEqual(short(await sendBig(port, '/run', { bytes: bodyOf(2, 31 * 1048576), chunked: true })), [200, { n: 2 }], 'just under it is fine');
  assert.deepEqual([reached, log.lines], [1, []]);
});

test('large bodies are taken in one at a time: the next one waits until the route is done with the files of the one before', { timeout: 20000 }, async t => {
  const reached = [], go = {};
  const { port, ask } = await serve(t, new Map([
    ['/run', async (b, answer) => { reached.push(b.n); await new Promise(done => { go[b.n] = done; }); answer.bodyDone(); await new Promise(done => { go[b.n] = done; }); answer.json(200, { n: b.n }); }],
    ['/status', async (b, answer) => answer.json(200, {})]]));
  const one = sendBig(port, '/run', { bytes: bodyOf(1, 2e6) }), two = sendBig(port, '/run', { bytes: bodyOf(2, 2e6) });
  while (!reached.length) await settle();
  await new Promise(done => setTimeout(done, 300));
  assert.deepEqual(reached, [1], 'the second one is not read while the first holds its files');
  assert.equal((await ask('/status', { owner: ANN })).status, 200, 'a small request does not wait');
  go[1]();                                                          // the first is done with its files, and still runs
  while (reached.length < 2) await settle();
  assert.deepEqual(reached, [1, 2]);
  go[1](); go[2](); await settle(); go[2]();
  assert.deepEqual([short(await one), short(await two)], [[200, { n: 1 }], [200, { n: 2 }]]);
});

test('the files of large bodies come as their bytes, and each body gets its own, also when they share memory one after the other', { timeout: 20000 }, async t => {
  const seen = [];
  const { port } = await serve(t, new Map([['/run', async (b, answer) => {
    seen.push([b.n, Buffer.isBuffer(b.files[0].b64), Buffer.from(b.files[0].b64)]);
    await settle(); answer.bodyDone(); answer.json(200, { n: b.n });
  }]]));
  const files = [1, 2, 3].map(() => crypto.randomBytes(1.5e6));
  const asked = files.map((f, n) => sendBig(port, '/run', { bytes: Buffer.from(JSON.stringify({ owner: ANN, n, files: [{ name: 'f', b64: f.toString('base64') }] })), chunked: n === 2 }));
  assert.deepEqual((await Promise.all(asked)).map(short), [[200, { n: 0 }], [200, { n: 1 }], [200, { n: 2 }]]);
  assert.deepEqual(seen.sort((a, b) => a[0] - b[0]), files.map((f, n) => [n, true, f]));
});

test('a large body that waits too long for its turn gets a 503, and the turn is not lost', { timeout: 20000 }, async t => {
  const reached = [], go = {};
  const { port } = await serve(t, new Map([['/run', async (b, answer) => { reached.push(b.n); await new Promise(done => { go[b.n] = done; }); answer.json(200, { n: b.n }); }]]), { LARGE_WAIT: 400 });
  const one = sendBig(port, '/run', { bytes: bodyOf(1, 2e6) });
  while (!reached.length) await settle();
  assert.deepEqual(short(await sendBig(port, '/run', { bytes: bodyOf(2, 2e6) })), [503, { error: 'The server is busy taking in files for other commands. Try again in a minute.' }]);
  go[1](); assert.deepEqual(short(await one), [200, { n: 1 }]);
  const three = sendBig(port, '/run', { bytes: bodyOf(3, 2e6) });
  while (reached.length < 2) await settle();
  go[3](); assert.deepEqual(short(await three), [200, { n: 3 }], 'when the first has ended, the next one is read at once');
  assert.deepEqual(reached, [1, 3]);
});

/* ---------------- with the real routes and the real queue ---------------- */

// The parts behind the routes: each says who it is. A command runs until the test calls its end(). A command that
// waits for its turn here always gets it in time.
function layer(t) {
  const asked = [], runs = [], queue = createQueue({ sleep: endlessSleep() });
  const routes = createRoutes({
    status: async b => ({ ok: true, for: b.owner }), stop: async () => ({ ok: true, removed: 1 }), bootLog: async () => ({ state: 'ok', log: 'done' }),
    readFile: async (b, download) => { if (b.path !== 'a.txt') throw fail(404, 'not found'); download(8).end('contents'); },
    normSpec: async env => { if (env && env.net === 'everything') throw fail(400, 'The network setting of this environment is not valid.'); return aSpec(env || {}); },
    run: (b, spec, ctl) => new Promise(end => { asked.push(b.command); runs.push({ ctl, end }); }), queued: queue.queued, clock: fakeClock() });
  return serve(t, routes).then(s => ({ ...s, asked, runs }));
}

test('the whole layer: bad input is refused with a 400 before a part is asked', async t => {
  const { ask, asked } = await layer(t), b = { owner: ANN, session: 'chat-1', command: 'ls' };
  assert.deepEqual(short(await ask('/run', { ...b, session: '..' })), [400, { error: 'session' }]);
  assert.deepEqual(short(await ask('/run', { ...b, command: '' })), [400, { error: 'command' }]);
  assert.deepEqual(short(await ask('/run', { ...b, env: { net: 'everything' } })), [400, { error: 'The network setting of this environment is not valid.' }]);
  assert.deepEqual(short(await ask('/stop', { owner: ANN, box: 'sbx-nope' })), [400, { error: 'box' }]);
  assert.deepEqual(short(await ask('/stop', { owner: ANN, env: 'a b' })), [400, { error: 'env' }]);
  assert.deepEqual(short(await ask('/file', { owner: ANN, box: 'sbx-0123456789abcdef0123', path: 'b.txt' })), [404, { error: 'not found' }]);
  assert.deepEqual(asked, []);
});

test('the whole layer: every route answers', async t => {
  const { ask, runs } = await layer(t);
  assert.deepEqual(short(await ask('/status', { owner: ANN })), [200, { ok: true, for: ANN }]);
  assert.deepEqual(short(await ask('/stop', { owner: ANN })), [200, { ok: true, removed: 1 }]);
  assert.deepEqual(short(await ask('/log', { owner: ANN, box: 'sbx-0123456789abcdef0123' })), [200, { state: 'ok', log: 'done' }]);
  const file = await ask('/file', { owner: ANN, box: 'sbx-0123456789abcdef0123', path: 'a.txt' });
  assert.deepEqual([file.status, file.type, file.body.toString()], [200, 'application/octet-stream', 'contents']);
  const run = ask('/run', { owner: ANN, session: 'chat-1', command: 'ls' });
  while (!runs.length) await settle();
  runs[0].end({ exit: 0, stdout: 'a.txt\n' });
  assert.deepEqual(short(await run), [200, { exit: 0, stdout: 'a.txt\n' }]);
});

test('the whole layer: two commands for one sandbox that arrive together run one after the other', async t => {
  const { ask, asked, runs } = await layer(t), b = { owner: ANN, session: 'chat-1' };
  const first = ask('/run', { ...b, command: 'first' });
  while (!runs.length) await settle();
  const second = ask('/run', { ...b, command: 'second' }), other = ask('/run', { ...b, session: 'chat-2', command: 'other chat' });
  while (runs.length < 2) await settle();
  await settle(10);
  assert.deepEqual(asked, ['first', 'other chat'], 'the second command of chat-1 waits, the other chat does not');
  runs[0].end({ n: 1 }); assert.deepEqual(short(await first), [200, { n: 1 }]);
  while (runs.length < 3) await settle();
  assert.deepEqual(asked, ['first', 'other chat', 'second']);
  runs[1].end({ n: 2 }); runs[2].end({ n: 3 });
  assert.deepEqual([short(await other), short(await second)], [[200, { n: 2 }], [200, { n: 3 }]]);
});

test('the whole layer: a caller who hangs up stops the command', async t => {
  const { port, runs } = await layer(t), body = JSON.stringify({ owner: ANN, session: 'chat-1', command: 'sleep 600' });
  const req = http.request({ port, host: '127.0.0.1', method: 'POST', path: '/run', headers: { 'x-runner-token': TOKEN, 'content-length': body.length } });
  req.on('error', () => {}); req.end(body);
  while (!runs.length) await settle();
  let stopped = 0; runs[0].ctl.stop = () => { stopped++; };
  req.destroy();
  while (!runs[0].ctl.gone) await settle();
  assert.equal(stopped, 1);
  runs[0].end({});
});

// IMPROVE4 (server-2): large bodies are read one at a time into one shared buffer, so the turn can only be given back
// once nothing reads that buffer. A command with files for a sandbox that has work used to keep the turn while it waited
// in its sandbox's line (up to 20 s), so a command with files for a free sandbox of someone else waited behind it and
// got a 503 after LARGE_WAIT. Now such a command's files are copied out of the shared buffer and the turn is given back
// before it waits; the copies take at most copyMost bytes at once (40 MB, here 5 MB), and a command with no room lets its
// files go, gives the turn back too, and waits without them until its sandbox is free; only then is it told to ask again
// (the page sends it again, files included), so the page does not send its files again and again meanwhile. The real
// routes and the real queue (busy included); the run is a stand-in that keeps run.js's order: the sandbox (a moment), then
// the files (read as bytes, then let go: filesIn), then the command, which for the command 'hold' runs until the test
// ends it.
test('the whole layer: a command with files for a free sandbox does not wait for the commands with files of busy sandboxes', { timeout: 30000 }, async t => {
  const queue = createQueue({ sleep: endlessSleep() }), holds = [], ran = [], queuedFor = [];
  const routes = createRoutes({
    status: async () => ({}), stop: async () => ({}), readFile: async () => {}, bootLog: async () => ({}), clock: fakeClock(),
    normSpec: async env => aSpec(env || {}), busy: queue.busy, copyMost: 5e6,
    queued: (key, fn, how) => { queuedFor.push(key); return queue.queued(key, fn, how); },
    run: async (b, spec, ctl) => {
      await new Promise(done => setTimeout(done, 20));                                   // ensure
      const files = (b.files || []).map(f => Buffer.from(f.b64));                        // putFiles
      b.files = null; ctl.filesIn();
      ran.push([b.session, b.command, files]);
      if (b.command === 'hold') await new Promise(done => holds.push(done));
      return { exit: 0, session: b.session, command: b.command };
    },
  });
  const { port } = await serve(t, routes, { LARGE_WAIT: 3000 });
  const post = b => { const t0 = Date.now(), r = sendBig(port, '/run', { bytes: Buffer.from(JSON.stringify(b)) }); r.then(x => { x.ms = Date.now() - t0; }, () => {}); return r; };
  const state = r => { const s = {}; r.then(x => Object.assign(s, x), () => {}); return s; };
  const waitFor = async (fn, ms = 5000) => { for (const end = Date.now() + ms; !fn() && Date.now() < end;) await new Promise(r => setTimeout(r, 10)); return fn(); };
  const bytes = () => crypto.randomBytes(2e6), withFiles = (session, data) => ({ owner: ANN, session, command: 'cat /workspace/data/f', files: [{ name: 'f', b64: data.toString('base64') }] });
  // Three chats whose sandbox runs a long command (no files: small bodies).
  const busy = ['chat-a1', 'chat-a2', 'chat-a3'].map(session => post({ owner: ANN, session, command: 'hold' }));
  assert.ok(await waitFor(() => holds.length === 3), 'the three long commands run');
  // A command with files for each of them: the first two wait in their lines with copies of their files (4 MB of 5),
  // the third has no room and waits without them.
  const a1 = bytes(), a2 = bytes(), a3 = bytes();
  const one = post(withFiles('chat-a1', a1));
  assert.ok(await waitFor(() => queuedFor.length === 4), 'the first waits in its line');
  const two = post(withFiles('chat-a2', a2)), twoState = state(two);
  assert.ok(await waitFor(() => queuedFor.length === 5 || twoState.status), 'the second is read and waits in its line');
  assert.equal(twoState.status, undefined, `the second command got ${twoState.status} ${JSON.stringify(twoState.body)} instead of waiting for its sandbox`);
  const three = post(withFiles('chat-a3', a3)), threeState = state(three);
  assert.ok(await waitFor(() => queuedFor.length === 6 || threeState.status), 'the third is read and waits for its sandbox');
  // Someone else's command with files, for a sandbox that has no work, runs at once: none of the three holds the turn.
  const b1 = bytes(), his = await post({ owner: 'bbbbbbbb2222', session: 'chat-b1', command: 'cat /workspace/data/f', files: [{ name: 'f', b64: b1.toString('base64') }] });
  assert.equal(his.status, 200, `the command for a free sandbox got ${his.status}: ${JSON.stringify(his.body)}`);
  assert.ok(his.ms < 2000, `the command for a free sandbox waited ${his.ms} ms`);
  assert.ok(ran.find(r => r[0] === 'chat-b1')[2][0].equals(b1), 'its file came byte for byte');
  assert.equal(threeState.status, undefined, `the third was answered ${threeState.status} ${JSON.stringify(threeState.body)} while its sandbox still had work: the page would send its files again at once`);
  // A command without files for a busy sandbox waits as before.
  const plain = post({ owner: ANN, session: 'chat-a1', command: 'ls' });
  await new Promise(r => setTimeout(r, 200));
  assert.equal(ran.some(r => r[1] === 'ls'), false, 'the command without files waits for its sandbox');
  // The long commands end: the two that waited run with their own files, byte for byte as sent, though two more large
  // bodies were read into the shared buffer meanwhile; the third is told to ask again now that its sandbox is free; then
  // the command without files.
  holds.forEach(done => done());
  assert.deepEqual([(await one).status, (await two).status, (await plain).status], [200, 200, 200]);
  const told = await three;
  assert.deepEqual([told.status, told.body.step, told.body.gen], [200, 'queue', 'none'], 'the third is told to ask again once its sandbox is free');
  await Promise.all(busy);
  assert.ok(ran.find(r => r[0] === 'chat-a1' && r[1] !== 'hold' && r[1] !== 'ls')[2][0].equals(a1), 'the first waiting command ran with its own file');
  assert.ok(ran.find(r => r[0] === 'chat-a2' && r[1] !== 'hold')[2][0].equals(a2), 'the second waiting command ran with its own file');
  assert.equal(ran.some(r => r[0] === 'chat-a3' && r[1] !== 'hold'), false, 'the one that was told to ask again did not run');
  assert.deepEqual(ran.filter(r => r[0] === 'chat-a1').map(r => r[1]), ['hold', 'cat /workspace/data/f', 'ls']);
  // Asked again, as the page does, it runs at once with its file.
  const again = await post(withFiles('chat-a3', a3));
  assert.equal(again.status, 200);
  assert.ok(ran.find(r => r[0] === 'chat-a3' && r[1] !== 'hold')[2][0].equals(a3), 'sent again, it runs with its file');
});
