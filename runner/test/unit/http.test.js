'use strict';
// The HTTP side of the runner (lib/http.js): the token, the checks every request passes and their order, and how
// an answer or an error travels back. A real server on this machine, with routes that only do what a test says.
// The last tests put the real table of routes and the real queue behind it, with fake parts behind those.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');
const createHttp = require('../../lib/http');
const createRoutes = require('../../lib/routes');
const createQueue = require('../../lib/queue');
const { fail } = require('../../lib/util');
const { settle, fakeLog, aSpec } = require('./fakes');

const TOKEN = 'the-shared-secret', ANN = 'aaaaaaaa1111';
// Starts a server with these routes for one test. Gives { ask, log }.
// ask(path, body, how): one request; how: { method, token (null: none), raw (the body as text) }. Answers
// { status, type, body (the JSON, or the bytes when it is not JSON or when there is no body, as after HEAD) }.
async function serve(t, routes) {
  const log = fakeLog(), server = http.createServer(createHttp({ TOKEN, routes, log }));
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

// Kept from the runner as it was: the lengths are compared in letters and the tokens then in bytes, so a wrong
// token of the right length with a letter outside ASCII in it is an error on the server instead of a plain "no".
// It still does not get in.
test('a wrong token of the right length with an accented letter in it is refused with a 500 and a line in the log', async t => {
  let reached = 0;
  const { log, port } = await serve(t, new Map([['/status', async (b, answer) => { reached++; answer.json(200, {}); }]]));
  // Written to the connection byte by byte: the last letter of the token is one byte here, as an old program would send an é.
  const answer = await new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.end(Buffer.concat([Buffer.from('POST /status HTTP/1.1\r\nHost: runner\r\nConnection: close\r\nContent-Length: 0\r\nx-runner-token: ' + TOKEN.slice(1)), Buffer.from([0xe9]), Buffer.from('\r\n\r\n')])));
    const chunks = []; s.on('data', c => chunks.push(c)); s.on('end', () => resolve(Buffer.concat(chunks).toString())); s.on('error', reject);
  });
  assert.match(answer, /^HTTP\/1\.1 500 /);
  assert.match(answer, /\r\n\{"error":"The sandbox could not run this: [^"]+"\}\r\n/);
  assert.deepEqual([reached, log.lines.length], [0, 1]);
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
  // A quirk kept from the runner as it was: the check looks at what the value reads as when written out, so a
  // number of eight digits and a list with one good name in it pass too. The API always sends the name as text.
  for (const owner of [12345678, ['aaaaaaaa1111']]) assert.equal((await ask('/status', { owner })).status, 200, JSON.stringify(owner));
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

test('a file goes back as bytes, with its length', async t => {
  const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 10, 13]);
  const { ask } = await serve(t, new Map([['/file', async (b, answer) => answer.bytes(bytes)]]));
  const r = await ask('/file', { owner: ANN });
  assert.deepEqual([r.status, r.type, r.length], [200, 'application/octet-stream', '8']);
  assert.deepEqual(r.body, bytes);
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

/* ---------------- with the real routes and the real queue ---------------- */

// The parts behind the routes: each says who it is. A command runs until the test calls its end().
function layer(t) {
  const asked = [], runs = [], queue = createQueue();
  const routes = createRoutes({
    status: async b => ({ ok: true, for: b.owner }), stop: async () => ({ ok: true, removed: 1 }), bootLog: async () => ({ state: 'ok', log: 'done' }),
    readFile: async b => { if (b.path !== 'a.txt') throw fail(404, 'not found'); return Buffer.from('contents'); },
    normSpec: async env => { if (env && env.net === 'everything') throw fail(400, 'The network setting of this environment is not valid.'); return aSpec(env || {}); },
    run: (b, spec, ctl) => new Promise(end => { asked.push(b.command); runs.push({ ctl, end }); }), queued: queue.queued });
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
