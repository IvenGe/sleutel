'use strict';
// Claude through the site (lib/claude-route.js), with a stand-in for api.anthropic.com: a server on this machine that
// plays Anthropic and writes down what reached it. Calls go through the real order of the API (lib/app.js): sign-in,
// the guard against other websites, then this part. Nothing here reaches the real service.
const test = require('node:test');
const { after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http'), https = require('https'), net = require('net');
const { EventEmitter } = require('events');
const createClaudeRoute = require('../../lib/claude-route');
const createApp = require('../../lib/app');
const createLimiter = require('../../lib/limiter');
const { createBodyReader, createRouter, listener } = require('../../lib/http');
const { fakeClock } = require('./fakes');

const KEY = 'site-key-for-tests', SECRET = 'a-text-that-is-only-in-the-body';
const PAGE = { 'content-type': 'application/json', 'x-sleutel': '1', 'anthropic-version': '2023-06-01' };      // what the page sends with a message
const sleep = ms => new Promise(r => setTimeout(r, ms));
const LIMIT = { timeout: 20000 };                 // a part that holds a stream back makes a test fail, not hang
const until = async (fn, what, ms = 5000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(10); } };
const servers = [];
const listen = server => new Promise(r => { servers.push(server); server.listen(0, '127.0.0.1', r); });
after(() => { for (const s of servers) { if (s.closeAllConnections) s.closeAllConnections(); s.close(); } });

// The stand-in for Anthropic. answer(req, res, call) answers. Every call is written down: method, address, headers,
// body, whether all of the body came (ended) and whether the connection was closed (closed).
async function anthropic(answer = (req, res) => req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"data":[]}'); })) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const call = { method: req.method, url: req.url, headers: req.headers, body: '', ended: false, closed: false };
    seen.push(call);
    req.on('data', d => { call.body += d; }); req.on('end', () => { call.ended = true; });
    res.on('close', () => { call.closed = true; });
    answer(req, res, call);
  });
  await listen(server);
  return { url: `http://127.0.0.1:${server.address().port}/v1`, seen };
}
const whole = req => new Promise(r => (req.readableEnded ? r() : req.on('end', r)));

// The API with only this part in it. key: the key of the site (default KEY; given as undefined, there is none).
// modules: what makes the calls to Anthropic (default node's http and https). s.who: who is signed in (empty:
// nobody). s.logs: what the API wrote in its log.
async function site(options = {}) {
  const { upstream, maxBody = 1000, allowed = () => true, listings = () => true, connectMs, silentMs, modules = { http, https } } = options, key = 'key' in options ? options.key : KEY;
  const s = { who: 'ann@example.com', logs: [] }, router = createRouter(), log = (...a) => s.logs.push(a.map(String).join(' '));
  for (const route of createClaudeRoute({ ...modules, key, upstream, maxBody, allowed, listings, log, connectMs, silentMs }).routes) router.add(...route);
  const handle = createApp({ whoIs: async () => { if (!s.who) throw new Error('no token'); return s.who; }, openAccount: email => ({ dir: '/users/' + email }),
    readBody: createBodyReader(maxBody), findRoute: router.find, publicPages: [] });
  const server = http.createServer(listener(handle, log));
  await listen(server);
  s.port = server.address().port;
  return s;
}
// Neither the body nor the key of the site may ever be in the log.
const clean = s => { const all = s.logs.join('\n'); assert.ok(!all.includes(SECRET), 'the body is in the log'); assert.ok(!all.includes(KEY), 'the key is in the log'); };

// Opens a call to the site and gives the request and the answer as soon as the answer has begun (its body unread).
// The path is sent as it is written. body: sent whole, with its length as a browser sends it; without it the
// request stays open for the test to write to, in pieces.
function open(s, method, path, { headers = {}, body } = {}) {
  if (body !== undefined && !Object.keys(headers).some(h => /^(content-length|transfer-encoding)$/i.test(h))) headers = { ...headers, 'content-length': Buffer.byteLength(body) };
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: s.port, method, path, headers }, res => resolve({ req, res }));
    req.on('error', reject);
    if (body !== undefined) req.end(body); else if (method === 'GET') req.end();
    else resolve({ req, answered: new Promise(r => req.on('response', res => r(res))) });
  });
}
const piece = res => new Promise((resolve, reject) => { res.once('data', d => resolve(String(d))); res.once('error', reject); });
// The rest of an answer, and whether it came whole (or was cut off).
const rest = res => new Promise(resolve => { let text = ''; res.on('data', d => { text += d; }); res.on('error', () => {}); res.on('close', () => resolve({ text, whole: res.complete })); });
async function ask(s, method, path, options = {}) {
  const { res } = await open(s, method, path, { ...options, body: options.body !== undefined ? options.body : method === 'GET' ? undefined : '{}' });
  const got = await rest(res);
  let json; try { json = JSON.parse(got.text); } catch {}
  return { status: res.statusCode, headers: res.headers, body: got.text, json, whole: got.whole };
}
// The headers of an answer, without those Node adds to every answer by itself.
const own = headers => Object.fromEntries(Object.entries(headers).filter(([k]) => !['date', 'connection', 'keep-alive', 'transfer-encoding', 'content-length'].includes(k)));

test('the address of Anthropic is its own, unless another is given', LIMIT, async () => {
  assert.equal(createClaudeRoute.UPSTREAM, 'https://api.anthropic.com/v1');
  // The real service is never called: the part is handed a stand-in for https that writes the call down and fails it.
  const asked = [], caught = { request(url) { asked.push(String(url)); const r = new EventEmitter(); Object.assign(r, { setTimeout() {}, end() { setImmediate(() => r.emit('error', Object.assign(new Error('caught'), { code: 'ECONNREFUSED' }))); }, destroy() {} }); return r; } };
  const s = await site({ modules: { http, https: caught } });
  const r = await ask(s, 'GET', '/api/anthropic/v1/models?limit=100');
  assert.equal(r.status, 502);
  assert.deepEqual(asked, ['https://api.anthropic.com/v1/models?limit=100']);
});

test('without a key of the site everything here is "not included", and nothing reaches Anthropic', LIMIT, async () => {
  const up = await anthropic();
  for (const key of [undefined, null, '']) {
    const s = await site({ key, upstream: up.url });
    for (const [method, path] of [['GET', '/api/anthropic/v1/models?limit=100'], ['POST', '/api/anthropic/v1/messages'], ['POST', '/api/anthropic/v1/messages/count_tokens'], ['GET', '/api/anthropic/v1/files'], ['GET', '/api/anthropic'], ['DELETE', '/api/anthropic/v1/messages']]) {
      const r = await ask(s, method, path, { headers: PAGE });
      assert.equal(r.status, 404, `${key} ${method} ${path}`); assert.deepEqual(r.json, { error: 'not included' });
    }
  }
  assert.equal(up.seen.length, 0);
});

test('only a person who is signed in gets through, and a change needs the guard against other websites', LIMIT, async () => {
  const up = await anthropic(), s = await site({ upstream: up.url });
  s.who = '';
  assert.equal((await ask(s, 'GET', '/api/anthropic/v1/models')).status, 401);
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 401);
  s.who = 'ann@example.com';
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: { 'content-type': 'application/json' } })).status, 403);      // what another website could send
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: { 'x-sleutel': '1', 'content-type': 'text/plain' } })).status, 403);
  assert.equal(up.seen.length, 0);
});

test('a message goes to Anthropic with the key of the site and the body as it was; of the caller\'s headers only three go with it', LIMIT, async () => {
  const up = await anthropic((req, res) => req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"id":"msg_1"}'); }));
  const s = await site({ upstream: up.url });
  const body = JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 10, messages: [{ role: 'user', content: SECRET }] });
  const r = await ask(s, 'POST', '/api/anthropic/v1/messages', { body, headers: { ...PAGE, 'anthropic-beta': 'mcp-client-2025-11-20', 'content-length': Buffer.byteLength(body),
    cookie: 'CF_Authorization=the-sign-in-cookie', 'cf-access-jwt-assertion': 'the-access-token', 'x-api-key': 'included', authorization: 'Bearer of-the-caller',
    'anthropic-dangerous-direct-browser-access': 'true', origin: 'https://sleutel.example.com', referer: 'https://sleutel.example.com/', 'user-agent': 'a browser',
    'x-forwarded-for': '203.0.113.9', 'cf-connecting-ip': '203.0.113.9', accept: 'text/event-stream', 'accept-encoding': 'gzip, br' } });
  assert.equal(r.status, 200); assert.equal(r.body, '{"id":"msg_1"}');
  assert.equal(up.seen.length, 1);
  const [got] = up.seen;
  assert.deepEqual([got.method, got.url, got.body], ['POST', '/v1/messages', body]);
  assert.deepEqual(Object.keys(got.headers).sort(), ['accept-encoding', 'anthropic-beta', 'anthropic-version', 'connection', 'content-length', 'content-type', 'host', 'x-api-key']);
  assert.deepEqual([got.headers['x-api-key'], got.headers['anthropic-version'], got.headers['anthropic-beta'], got.headers['content-type'], got.headers['accept-encoding']],
    [KEY, '2023-06-01', 'mcp-client-2025-11-20', 'application/json', 'identity']);
  clean(s);
});

test('the list of models goes with what it may be asked with, and nothing else of Anthropic can be reached', LIMIT, async () => {
  const up = await anthropic(), s = await site({ upstream: up.url });
  const r = await ask(s, 'GET', '/api/anthropic/v1/models?limit=100&beta=true&before_id=b&x-api-key=mine&after_id=a', { headers: { 'x-api-key': 'included', 'anthropic-version': '2023-06-01' } });
  assert.equal(r.status, 200); assert.deepEqual(r.json, { data: [] });
  assert.equal(up.seen[0].url, '/v1/models?limit=100&after_id=a&before_id=b');
  assert.equal(up.seen[0].headers['x-api-key'], KEY);
  await ask(s, 'GET', '/api/anthropic/v1/models');
  assert.equal(up.seen[1].url, '/v1/models');
  for (const [method, path] of [['GET', '/api/anthropic/v1/models/claude-haiku-5-5'], ['GET', '/api/anthropic/v1/messages/count_tokens'], ['POST', '/api/anthropic/v1/messages/count_tokens/'],
    ['POST', '/api/anthropic/v1/messages/count_tokens/../batches'], ['POST', '/api/anthropic/v1/messages/batches'],
    ['GET', '/api/anthropic/v1/messages'], ['POST', '/api/anthropic/v1/models'], ['GET', '/api/anthropic/v1/files'], ['POST', '/api/anthropic/v1/complete'], ['POST', '/api/anthropic/v2/messages'],
    ['PUT', '/api/anthropic/v1/messages'], ['DELETE', '/api/anthropic/v1/messages'], ['PATCH', '/api/anthropic/v1/messages'], ['POST', '/api/anthropic/v1/messages/../files'],
    ['POST', '/api/anthropic/v1/messages%2F..%2Ffiles'], ['GET', '/api/anthropic/v1/models/../files'], ['POST', '/api/anthropic//v1/messages'], ['POST', '/api/anthropic/v1/messages/']]) {
    const r = await ask(s, method, path, { headers: PAGE });
    assert.equal(r.status, 404, `${method} ${path}`);
  }
  assert.equal(up.seen.length, 2);
});

// A request the service refused may have been longer than the model takes: the page asks how many tokens it held
// (web/app/chat/send.js), with the same body. That count goes on as a message does: for someone signed in, past the
// guard, no larger than the API takes, and counted among the messages of the minute (a count is free at Anthropic, but
// made with the key of the site all the same).
test('a count of the tokens of a request goes to Anthropic as a message does, with the same checks and the same cap', LIMIT, async () => {
  const COUNT = '/api/anthropic/v1/messages/count_tokens';
  const up = await anthropic((req, res) => req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json', 'request-id': 'req_c1', 'set-cookie': 'a=b' }); res.end('{"input_tokens":1234}'); }));
  const clock = fakeClock(), s = await site({ upstream: up.url, maxBody: 1000, allowed: createLimiter({ max: 2, now: clock.now }) });
  const body = JSON.stringify({ model: 'claude-sonnet-5', system: [{ type: 'text', text: 'Be brief.' }], messages: [{ role: 'user', content: SECRET }] });
  let r = await ask(s, 'POST', COUNT, { body, headers: { ...PAGE, 'anthropic-beta': 'mcp-client-2025-11-20', cookie: 'CF_Authorization=the-sign-in-cookie', 'x-api-key': 'included', authorization: 'Bearer of-the-caller' } });
  assert.equal(r.status, 200); assert.deepEqual(r.json, { input_tokens: 1234 });
  assert.deepEqual(own(r.headers), { 'cache-control': 'no-store', 'content-type': 'application/json', 'request-id': 'req_c1', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff' });
  assert.equal(up.seen.length, 1);
  const [got] = up.seen;
  assert.deepEqual([got.method, got.url, got.body], ['POST', '/v1/messages/count_tokens', body]);
  assert.deepEqual(Object.keys(got.headers).sort(), ['accept-encoding', 'anthropic-beta', 'anthropic-version', 'connection', 'content-length', 'content-type', 'host', 'x-api-key']);
  assert.equal(got.headers['x-api-key'], KEY);
  // Only for someone who is signed in, and past the guard against other websites.
  s.who = '';
  assert.equal((await ask(s, 'POST', COUNT, { headers: PAGE, body })).status, 401);
  s.who = 'ann@example.com';
  assert.equal((await ask(s, 'POST', COUNT, { headers: { 'content-type': 'application/json' }, body })).status, 403);
  // No larger than the API takes.
  const big = JSON.stringify({ text: 'x'.repeat(1200) });
  r = await ask(s, 'POST', COUNT, { headers: PAGE, body: big });
  assert.equal(r.status, 413); assert.deepEqual(r.json, { type: 'error', error: { type: 'request_too_large', message: 'This request is larger than this site lets through.' } });
  assert.equal(up.seen.length, 1);
  // Counted among the messages of the minute: one count and one message, and the next count waits.
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 200);
  r = await ask(s, 'POST', COUNT, { headers: PAGE, body });
  assert.equal(r.status, 429); assert.equal(r.headers['retry-after'], '60'); assert.equal(r.json.error.type, 'rate_limit_error');
  assert.equal(up.seen.length, 2);
  clock.tick(60001);
  assert.equal((await ask(s, 'POST', COUNT, { headers: PAGE, body })).status, 200);
  assert.deepEqual(up.seen.map(c => c.url), ['/v1/messages/count_tokens', '/v1/messages', '/v1/messages/count_tokens']);
  clean(s);
});

test('the answer comes back as it comes, piece by piece, and nginx is told not to hold it back', LIMIT, async () => {
  let go; const later = new Promise(r => (go = r));
  const up = await anthropic(async (req, res) => {
    await whole(req);
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    res.write('event: message_start\ndata: {}\n\n');
    await later;
    res.end('event: message_stop\ndata: {}\n\n');
  });
  const s = await site({ upstream: up.url });
  const { res } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: '{"stream":true}' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(own(res.headers), { 'cache-control': 'no-store', 'content-type': 'text/event-stream; charset=utf-8', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff' });
  assert.equal(await piece(res), 'event: message_start\ndata: {}\n\n');        // here while Anthropic has not written the rest yet
  go();
  assert.deepEqual(await rest(res), { text: 'event: message_stop\ndata: {}\n\n', whole: true });
});

test('an answer that breaks off at Anthropic breaks off for the caller too, so that half an answer is not taken for a whole one', LIMIT, async () => {
  const up = await anthropic(async (req, res) => { await whole(req); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: message_start\ndata: {}\n\n', () => setTimeout(() => res.socket.destroy(), 50)); });
  const s = await site({ upstream: up.url });
  const { res } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: '{"stream":true}' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(await rest(res), { text: 'event: message_start\ndata: {}\n\n', whole: false });
});

test('an error of Anthropic is passed on with its status and body, and with only the headers a caller needs', LIMIT, async () => {
  const failures = [[529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }], [401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }],
    [400, { type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens: too large' } }], [429, { type: 'error', error: { type: 'rate_limit_error', message: 'Slow down' } }]];
  let n = 0;
  const up = await anthropic(async (req, res) => {
    await whole(req);
    const [status, body] = failures[n++];
    res.writeHead(status, { 'content-type': 'application/json', 'retry-after': '7', 'request-id': 'req_011', 'set-cookie': 'session=of-anthropic', 'x-should-not-pass': 'no',
      'anthropic-ratelimit-tokens-remaining': '5', 'cf-ray': 'abc-AMS', server: 'cloudflare', 'x-api-key': KEY });
    res.end(JSON.stringify(body));
  });
  const s = await site({ upstream: up.url });
  for (const [status, body] of failures) {
    const r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE });
    assert.equal(r.status, status); assert.deepEqual(r.json, body);
    assert.deepEqual(own(r.headers), { 'cache-control': 'no-store', 'content-type': 'application/json', 'request-id': 'req_011', 'retry-after': '7', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff' });
  }
});

test('a body is passed on as it comes in; one over the limit of the API is refused, and Anthropic is not left with half of it', LIMIT, async () => {
  let first; const arrived = new Promise(r => (first = r));
  const up = await anthropic((req, res) => { req.once('data', () => first()); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); }); });
  const s = await site({ upstream: up.url, maxBody: 1000 });
  // Without a length (in pieces): the start is at Anthropic before the caller has sent the rest.
  let { req, answered } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE });
  req.write('{"messages":[{"role":"user","content":"');
  await arrived;
  req.end(SECRET + '"}]}');
  assert.equal((await answered).statusCode, 200);
  await until(() => up.seen[0].ended, 'the whole body at Anthropic');
  assert.equal(up.seen[0].body, '{"messages":[{"role":"user","content":"' + SECRET + '"}]}');
  // A length over the limit: refused before anything goes out.
  const big = JSON.stringify({ text: 'x'.repeat(1200) });
  let r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: { ...PAGE, 'content-length': Buffer.byteLength(big) }, body: big });
  assert.equal(r.status, 413); assert.deepEqual(r.json, { type: 'error', error: { type: 'request_too_large', message: 'This request is larger than this site lets through.' } });
  assert.equal(up.seen.length, 1);
  // In pieces that grow over the limit: the call to Anthropic is broken off, and the caller is told why.
  ({ req, answered } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE }));
  req.write('x'.repeat(600));
  await until(() => up.seen.length === 2 && up.seen[1].body.length === 600, 'the first piece at Anthropic');
  req.end('y'.repeat(600));
  const res = await answered;
  assert.equal(res.statusCode, 413);
  await until(() => up.seen[1].closed, 'the call to Anthropic to be closed');
  assert.equal(up.seen[1].ended, false); assert.equal(up.seen[1].body, 'x'.repeat(600));
  clean(s);
});

test('a caller that hangs up ends the call to Anthropic, while the body is still coming and while the answer is', LIMIT, async () => {
  const up = await anthropic(async (req, res) => { await whole(req); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: ping\ndata: {}\n\n'); });      // and then a long thought
  const s = await site({ upstream: up.url });
  let { req, res } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: '{"stream":true}' });
  await piece(res);
  req.destroy();
  await until(() => up.seen[0].closed, 'the call to Anthropic to be closed');
  ({ req } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE }));
  req.write('{"messages":');
  await until(() => up.seen.length === 2 && up.seen[1].body, 'the start of the body at Anthropic');
  req.destroy();
  await until(() => up.seen[1].closed, 'the second call to Anthropic to be closed');
  assert.equal(up.seen[1].ended, false);
});

test('Anthropic that cannot be reached, does not take the connection in time, or goes silent', LIMIT, async () => {
  // Nobody listens on this port.
  const nobody = net.createServer(); await listen(nobody); const closedPort = nobody.address().port; await new Promise(r => nobody.close(r));
  let s = await site({ upstream: `http://127.0.0.1:${closedPort}/v1` });
  let r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: JSON.stringify({ content: SECRET }) });
  assert.equal(r.status, 502); assert.deepEqual(r.json, { type: 'error', error: { type: 'api_error', message: 'Anthropic could not be reached from this site. Try again.' } });
  assert.match(s.logs.join('\n'), /ECONNREFUSED/); clean(s);
  // A server that takes the connection and never answers the start of the secure connection.
  const mute = []; const tls = net.createServer(socket => { const c = { closed: false }; mute.push(c); socket.on('close', () => { c.closed = true; }); socket.on('error', () => {}); socket.resume(); }); await listen(tls);
  s = await site({ upstream: `https://127.0.0.1:${tls.address().port}/v1`, connectMs: 300 });
  let t0 = Date.now();
  r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: JSON.stringify({ content: SECRET }) });
  assert.equal(r.status, 504); assert.deepEqual(r.json, { type: 'error', error: { type: 'api_error', message: 'Anthropic did not answer in time. Try again.' } });
  assert.ok(Date.now() - t0 >= 280 && Date.now() - t0 < 4000, `after ${Date.now() - t0} ms`);
  await until(() => mute.length && mute.every(c => c.closed), 'the connection to be closed');
  clean(s);
  // Silent before the answer begins, and silent half-way.
  let calls = 0;
  const up = await anthropic(async (req, res) => { await whole(req); if (++calls === 2) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: message_start\ndata: {}\n\n'); } });
  s = await site({ upstream: up.url, silentMs: 300 });
  t0 = Date.now();
  r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE });
  assert.equal(r.status, 504); assert.ok(Date.now() - t0 >= 280, `after ${Date.now() - t0} ms`);
  const { res } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: '{"stream":true}' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(await rest(res), { text: 'event: message_start\ndata: {}\n\n', whole: false });      // cut off, so that it is not taken for a whole answer
  await until(() => up.seen.every(c => c.closed), 'the calls to Anthropic to be closed');
  clean(s);
});

test('each person has a number of messages a minute; the next one is refused without reaching Anthropic', LIMIT, async () => {
  const up = await anthropic(), clock = fakeClock();
  const s = await site({ upstream: up.url, allowed: createLimiter({ max: 2, now: clock.now }), listings: createLimiter({ max: 30, now: clock.now }) });
  // The page asks for the list of models twice on every load: that does not use up the messages.
  for (let i = 0; i < 6; i++) assert.equal((await ask(s, 'GET', '/api/anthropic/v1/models')).status, 200);
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 200);
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 200);
  const r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE });
  assert.equal(r.status, 429); assert.equal(r.headers['retry-after'], '60');
  assert.deepEqual(r.json, { type: 'error', error: { type: 'rate_limit_error', message: 'Too many requests to Claude through this site in a minute. Wait a moment, then try again.' } });
  assert.equal((await ask(s, 'GET', '/api/anthropic/v1/models')).status, 200, 'and the messages do not use up the lists');
  s.who = 'bob@example.com';
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 200);      // someone else is not held back
  s.who = 'ann@example.com'; clock.tick(60001);
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 200);      // a minute later it goes again
  assert.equal(up.seen.filter(c => c.method === 'POST').length, 4);
});

test('the list of models has a limit of its own, so that it cannot be asked for without end with the key of the site', LIMIT, async () => {
  const up = await anthropic(), clock = fakeClock();
  const s = await site({ upstream: up.url, allowed: createLimiter({ max: 2, now: clock.now }), listings: createLimiter({ max: 3, now: clock.now }) });
  for (let i = 0; i < 3; i++) assert.equal((await ask(s, 'GET', '/api/anthropic/v1/models')).status, 200);
  const r = await ask(s, 'GET', '/api/anthropic/v1/models');
  assert.equal(r.status, 429); assert.equal(r.json.error.type, 'rate_limit_error');
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 200, 'the messages are counted apart');
  assert.equal(up.seen.length, 4);
});
