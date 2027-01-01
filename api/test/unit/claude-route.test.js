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
const { fakeClock, fakeTimers, fakeFiles } = require('./fakes');
const crypto = require('crypto');
const { createLedger, createMeter } = require('../../lib/ledger');
const { costOf, TOP } = require('../../lib/prices');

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
// modules: what makes the calls to Anthropic (default node's http and https). meter, seen: what counts the answers and
// hears how Anthropic answered (default none). s.who: who is signed in (empty: nobody). s.logs: what the API wrote in its log.
// s.sockets: the connections callers made to it, in order.
async function site(options = {}) {
  const { upstream, maxBody = 1000, allowed = () => true, listings = () => true, connectMs, silentMs, modules = { http, https }, meter, seen } = options, key = 'key' in options ? options.key : KEY;
  const s = { who: 'ann@example.com', logs: [] }, router = createRouter(), log = (...a) => s.logs.push(a.map(String).join(' '));
  for (const route of createClaudeRoute({ ...modules, key, upstream, maxBody, allowed, listings, log, connectMs, silentMs, meter, seen }).routes) router.add(...route);
  const handle = createApp({ whoIs: async () => { if (!s.who) throw new Error('no token'); return s.who; }, openAccount: email => ({ dir: '/users/' + email }),
    readBody: createBodyReader(maxBody), findRoute: router.find, publicPages: [] });
  const server = http.createServer(listener(handle, log));
  s.sockets = []; server.on('connection', socket => s.sockets.push(socket));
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

/* ---------------- what each answer costs the site's key (lib/ledger.js) ---------------- */
// A ledger and a meter on records in memory and a clock that moves only when told. ledger.month(ANN) is what Ann spent.
// spy: every call the road made to the meter, by name.
const ANN = '/users/ann@example.com';
function counting() {
  const clock = fakeClock(), files = fakeFiles(), timers = fakeTimers(clock);
  const ledger = createLedger({ files, now: clock.now, later: timers.later, cancel: timers.cancel, log: () => {} }), real = createMeter({ ledger, now: clock.now });
  const spy = [];
  const meter = { begin(ctx, opts) { spy.push(['begin', ctx.email, ctx.account.dir, opts.length]); const m = real.begin(ctx, opts); return {
    sent: n => { spy.push(['sent', n]); m.sent(n); }, answer: (status, type) => { spy.push(['answer', status]); m.answer(status, type); },
    piece: p => m.piece(p), end: (...a) => { spy.push(['end']); m.end(...a); } }; } };
  return { clock, ledger, meter, spy, n: () => ledger.month(ANN).n };
}
const sseOf = events => events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const USED = { input_tokens: 1000, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300, output_tokens: 1 };
const START = { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [], usage: USED } };
const SAID = t => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } });
const DONE = [{ type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 420 } }, { type: 'message_stop' }];
const STREAM = '{"stream":true,"model":"claude-sonnet-5-6"}';
const row = (model, u) => ({ in: u.in || 0, out: u.out || 0, cr: u.cr || 0, cw: u.cw || 0, n: 1, cost: costOf(model, u) });

test('a streamed answer adds its usage to the ledger of the person who asked', LIMIT, async () => {
  const up = await anthropic(async (req, res) => {
    await whole(req); res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    for (const part of [sseOf([START]), sseOf([{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, SAID('Hello')]), sseOf([SAID(' there.'), ...DONE])]) { res.write(part); await sleep(5); }
    res.end();
  });
  const c = counting(), s = await site({ upstream: up.url, meter: c.meter });
  const r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: STREAM });
  assert.equal(r.status, 200); assert.equal(r.whole, true);
  await until(() => c.n() === 1, 'the answer in the ledger');
  const u = { in: 1000, cr: 2000, cw: 300, out: 420 };
  assert.deepEqual(c.ledger.month(ANN), { cost: costOf('claude-sonnet-5-6', u), n: 1, by: { 'claude-sonnet-5-6': row('claude-sonnet-5-6', u) } });
  assert.deepEqual(c.spy[0], ['begin', 'ann@example.com', ANN, STREAM.length]);
  assert.equal(c.ledger.month('/users/bob@example.com').n, 0);
});

test('a whole answer too', LIMIT, async () => {
  const answer = { id: 'msg_2', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn', usage: { input_tokens: 700, output_tokens: 90, server_tool_use: { web_search_requests: 2 } } };
  const up = await anthropic(async (req, res) => { await whole(req); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(answer)); });
  const c = counting(), s = await site({ upstream: up.url, meter: c.meter });
  const r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE });
  assert.deepEqual(r.json, answer);
  await until(() => c.n() === 1, 'the answer in the ledger');
  assert.equal(c.ledger.month(ANN).cost, costOf('claude-opus-5-5', { in: 700, out: 90, searches: 2 }));
});

test('an answer the caller hung up on counts what came', LIMIT, async () => {
  const up = await anthropic(async (req, res) => { await whole(req); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(sseOf([START, SAID('x'.repeat(30))])); });      // and then a long thought
  const c = counting(), s = await site({ upstream: up.url, meter: c.meter });
  const { req, res } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: STREAM });
  let got = ''; await new Promise(r => res.on('data', d => { got += d; if (got.includes('x'.repeat(30))) r(); }));
  c.clock.tick(1000);                                    // a second of thinking that shows nothing
  req.destroy();
  await until(() => up.seen[0].closed, 'the call to Anthropic to be closed');
  await until(() => c.n() === 1, 'what came in the ledger');
  assert.deepEqual(c.ledger.month(ANN).by['claude-sonnet-5-6'], row('claude-sonnet-5-6', { in: 1000, cr: 2000, cw: 300, out: 50 }));      // a token for every 20 ms, more than ten for 30 characters
});

test('an answer that broke off at Anthropic counts what came', LIMIT, async () => {
  const up = await anthropic(async (req, res) => { await whole(req); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(sseOf([START, SAID('y'.repeat(60))]), () => setTimeout(() => res.socket.destroy(), 50)); });
  const c = counting(), s = await site({ upstream: up.url, meter: c.meter });
  const { res } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: STREAM });
  assert.equal((await rest(res)).whole, false);
  await until(() => c.n() === 1, 'what came in the ledger');
  assert.deepEqual(c.ledger.month(ANN).by['claude-sonnet-5-6'], row('claude-sonnet-5-6', { in: 1000, cr: 2000, cw: 300, out: 20 }));
});

test('a caller who hangs up after its whole message is followed until the answer begins: a whole answer is read to its end and counted, a stream is stopped then', LIMIT, async () => {
  const go = [], wait = n => new Promise(r => { go[n] = r; });
  const answer = { id: 'msg_3', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'z'.repeat(5000) }], stop_reason: 'end_turn', usage: { input_tokens: 4000, output_tokens: 1500 } };
  let calls = 0;
  const up = await anthropic(async (req, res, call) => {
    const n = calls++, later = wait(n); await whole(req); await later;
    call.answeredOpen = !call.closed;
    if (n === 0) { res.writeHead(200, { 'content-type': 'application/json' }); const text = JSON.stringify(answer); res.write(text.slice(0, 3000)); await sleep(20); res.end(text.slice(3000)); }
    else { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(sseOf([START])); }
  });
  const c = counting(), s = await site({ upstream: up.url, meter: c.meter });
  for (const n of [0, 1]) {
    const { req } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE });
    req.on('error', () => {});
    req.end(n ? STREAM : '{"model":"claude-haiku-5-5"}');
    await until(() => up.seen[n] && up.seen[n].ended, 'the whole message at Anthropic');
    req.destroy();
    const socket = s.sockets[n];                         // the road has seen the caller go once the API's end of the connection closed
    if (!socket.destroyed) await new Promise(r => socket.once('close', r));
    await sleep(20);
    assert.equal(up.seen[n].closed, false, 'the call goes on while Anthropic makes the answer');
    if (n) c.clock.tick(3000);                           // three seconds of the answer being made
    go[n]();
    await until(() => c.n() === n + 1, 'the answer in the ledger');
    await until(() => up.seen[n].closed, 'the call to Anthropic to be over');
    assert.equal(up.seen[n].answeredOpen, true);
  }
  assert.deepEqual(c.ledger.month(ANN).by['claude-haiku-5-5'], row('claude-haiku-5-5', { in: 4000, out: 1500 }));
  // The stream was stopped when it began: what it cost is its message at a token for three bytes, and its time, at the most of the table.
  assert.deepEqual(c.ledger.month(ANN).by['?'], { in: Math.ceil(STREAM.length / 3), out: 150, cr: 0, cw: 0, n: 1, cost: Math.ceil(STREAM.length / 3) * TOP.input + 150 * TOP.output });
});

test('a caller who hangs up before its whole message went on stops the call at once and counts nothing', LIMIT, async () => {
  const up = await anthropic((req, res) => { req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); }); });
  const c = counting(), s = await site({ upstream: up.url, meter: c.meter });
  const { req } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE });
  req.on('error', () => {});
  req.write('{"messages":');
  await until(() => up.seen.length === 1 && up.seen[0].body, 'the start of the message at Anthropic');
  req.destroy();
  await until(() => up.seen[0].closed, 'the call to Anthropic to be closed');
  await until(() => c.spy.some(([what]) => what === 'end'), 'the meter to be told');
  assert.deepEqual(c.spy.map(([what]) => what), ['begin', 'end']);
  assert.equal(up.seen[0].ended, false); assert.equal(c.n(), 0);
});

test('a message that went whole and broke off before any usage counts its bytes and its time at TOP', LIMIT, async () => {
  let go; const later = new Promise(r => (go = r));
  const up = await anthropic(async req => { await whole(req); await later; req.socket.destroy(); });
  const c = counting();
  let s = await site({ upstream: up.url, meter: c.meter });
  const body = JSON.stringify({ model: 'claude-fable-5-2', messages: [{ role: 'user', content: 'q'.repeat(250) }] });
  const answered = ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body });
  await until(() => up.seen[0] && up.seen[0].ended, 'the whole message at Anthropic');
  c.clock.tick(2000); go();
  assert.equal((await answered).status, 502);
  await until(() => c.n() === 1, 'the message in the ledger');
  const bytes = Buffer.byteLength(body), first = { in: Math.ceil(bytes / 3), out: 100, cr: 0, cw: 0, n: 1, cost: Math.ceil(bytes / 3) * TOP.input + 100 * TOP.output };
  assert.deepEqual(c.ledger.month(ANN).by['?'], first);
  // Anthropic silent for longer than the road waits: a 504, and the same count.
  const mute = await anthropic(() => {});
  s = await site({ upstream: mute.url, meter: c.meter, silentMs: 300 });
  const silent = ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body });
  await until(() => mute.seen[0] && mute.seen[0].ended, 'the whole message at the silent stand-in');
  c.clock.tick(1000);
  assert.equal((await silent).status, 504);
  await until(() => c.n() === 2, 'the second message in the ledger');
  assert.deepEqual(c.ledger.month(ANN).by['?'].out, 100 + 50);
});

test('the stream reaches the caller byte for byte and piece by piece while it is metered', LIMIT, async () => {
  let go; const later = new Promise(r => (go = r));
  const parts = [sseOf([START])];
  for (let i = 0; i < 200; i++) parts.push(sseOf([SAID(`Piece ${i}: ünïcödé € 🙂 ` + 'w'.repeat(i % 37))]));
  parts.push(sseOf(DONE));
  const sent = Buffer.from(parts.join(''));
  const up = await anthropic(async (req, res) => {
    await whole(req); res.writeHead(200, { 'content-type': 'text/event-stream' });
    // Pieces cut anywhere, also inside the bytes of a character.
    let at = 0; res.write(sent.subarray(0, 40)); at = 40; await later;
    while (at < sent.length) { const n = 1 + ((at * 7919) % 900); res.write(sent.subarray(at, at + n)); at += n; if (at % 5 === 0) await sleep(1); }
    res.end();
  });
  const c = counting(), s = await site({ upstream: up.url, meter: c.meter });
  const { res } = await open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: STREAM });
  const got = [];
  await new Promise(r => res.once('data', d => { got.push(d); r(); }));      // here while Anthropic has not written the rest yet
  assert.equal(up.seen[0].closed, false);
  res.on('data', d => got.push(d)); go();
  await new Promise(r => res.on('end', r));
  const hash = b => crypto.createHash('sha256').update(b).digest('hex');
  assert.equal(hash(Buffer.concat(got)), hash(sent));
  await until(() => c.n() === 1, 'the answer in the ledger');
  assert.equal(c.ledger.month(ANN).by['claude-sonnet-5-6'].out, 420);
});

test('a meter that throws changes nothing for the caller', LIMIT, async () => {
  const text = sseOf([START, SAID('Still here.'), ...DONE]);
  const up = await anthropic(async (req, res) => { await whole(req); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(text.slice(0, 50)); await sleep(5); res.end(text.slice(50)); });
  const asked = [], fail = what => () => { asked.push(what); throw new Error('the meter broke: ' + what); };
  for (const meter of [{ begin: fail('begin') }, { begin: () => { asked.push('begin'); return { sent: fail('sent'), answer: fail('answer'), piece: fail('piece'), end: fail('end') }; } }]) {
    asked.length = 0;
    const s = await site({ upstream: up.url, meter });
    const r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: STREAM });
    assert.deepEqual([r.status, r.body, r.whole], [200, text, true]);
    assert.ok(asked.includes('begin'), 'the meter was asked');
    if (asked.length > 1) assert.deepEqual([...new Set(asked)], ['begin', 'sent', 'answer', 'piece', 'end']);
  }
});

test('a count of tokens and the list of models are not metered', LIMIT, async () => {
  const up = await anthropic((req, res) => req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":1234,"data":[]}'); }));
  const begun = [], meter = { begin: () => { begun.push(1); return { sent() {}, answer() {}, piece() {}, end() {} }; } };
  const s = await site({ upstream: up.url, meter });
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages/count_tokens', { headers: PAGE, body: '{"model":"claude-opus-5-5"}' })).status, 200);
  assert.equal((await ask(s, 'GET', '/api/anthropic/v1/models')).status, 200);
  assert.equal(begun.length, 0);
});

test('an error answer counts nothing', LIMIT, async () => {
  const statuses = [400, 401, 403, 404, 413, 429, 500, 529];
  let n = 0;
  const up = await anthropic(async (req, res) => { await whole(req); res.writeHead(statuses[n++], { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: 'x', message: 'No.' }, model: 'claude-opus-5-5', usage: { input_tokens: 9000, output_tokens: 900 } })); });
  const c = counting(), s = await site({ upstream: up.url, meter: c.meter });
  for (const status of statuses) assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, status);
  await sleep(20);
  assert.deepEqual(c.ledger.month(ANN), { cost: 0, n: 0, by: {} });
});

test('seen hears of a 2xx, of a 401 and 5xx, and of no connection, never of a 400', LIMIT, async () => {
  const statuses = [200, 401, 400, 404, 413, 503, 529, 403, 429, 201];
  let n = 0;
  const up = await anthropic(async (req, res) => { await whole(req); res.writeHead(statuses[n++], { 'content-type': 'application/json' }); res.end('{}'); });
  const heard = [], seen = e => heard.push(e);
  let s = await site({ upstream: up.url, seen });
  for (const status of statuses) assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, status);
  assert.deepEqual(heard, [{ ok: true }, { status: 401 }, { status: 503 }, { status: 529 }, { status: 403 }, { status: 429 }, { ok: true }]);
  // What the road refuses itself never reached Anthropic, and is not heard of.
  heard.length = 0;
  s = await site({ upstream: up.url, seen, allowed: () => false });
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 429);
  assert.deepEqual(heard, []);
  // No connection: nobody listens, a connection that is never taken, and an answer that does not come.
  const nobody = net.createServer(); await listen(nobody); const closedPort = nobody.address().port; await new Promise(r => nobody.close(r));
  s = await site({ upstream: `http://127.0.0.1:${closedPort}/v1`, seen });
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 502);
  const tls = net.createServer(socket => { socket.on('error', () => {}); socket.resume(); }); await listen(tls);
  s = await site({ upstream: `https://127.0.0.1:${tls.address().port}/v1`, seen, connectMs: 200 });
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 504);
  const mute = await anthropic(() => {});
  s = await site({ upstream: mute.url, seen, silentMs: 200 });
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE })).status, 504);
  assert.deepEqual(heard, [{ reason: 'unreachable' }, { reason: 'connect' }, { reason: 'silent' }]);
  // Never a body, a header or the key.
  assert.ok(!JSON.stringify(heard).includes(KEY));
});

/* ---------------- the monthly limit of the site's key (lib/ledger.js createMeter with limitOf) ---------------- */
// A ledger and a meter with a limit for everyone (in micro-dollars). spend(dollars) adds an answer that cost that much.
function limitedTo(limit) {
  const clock = fakeClock(), files = fakeFiles(), timers = fakeTimers(clock);
  const ledger = createLedger({ files, now: clock.now, later: timers.later, cancel: timers.cancel, log: () => {} });
  const meter = createMeter({ ledger, limitOf: () => limit, now: clock.now });
  return { clock, ledger, meter, spend: dollars => ledger.add(ANN, { model: 'x', usage: { in: Math.round(dollars * 1e5) } }) };      // a model the table does not know: $10 a million
}

test('over the limit the message gets 429 and Anthropic is asked nothing; the count of tokens and the list of models still answer', LIMIT, async () => {
  const up = await anthropic((req, res) => req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":12,"data":[]}'); }));
  const c = limitedTo(20e6), s = await site({ upstream: up.url, meter: c.meter });
  c.spend(20);
  const r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: STREAM });
  const next = new Date(Date.UTC(2026, 1, 1)), wait = String((next - c.clock.now()) / 1000);
  assert.equal(r.status, 429);
  assert.deepEqual(own(r.headers), { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'retry-after': wait });
  assert.deepEqual(r.json, { type: 'error', error: { type: 'monthly_limit_error', message: "You reached this month's spending limit for Claude on this site: $20.00 of $20.00. It starts again at 00:00 UTC on 1 February. To go on before then, add an Anthropic API key of your own in Settings." } });
  assert.equal(up.seen.length, 0, 'nothing reached Anthropic');
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages/count_tokens', { headers: PAGE, body: '{"model":"claude-opus-5-5"}' })).status, 200);
  assert.equal((await ask(s, 'GET', '/api/anthropic/v1/models')).status, 200);
  assert.deepEqual(up.seen.map(x => x.url), ['/v1/messages/count_tokens', '/v1/models']);
  assert.equal(c.ledger.month(ANN).n, 1, 'a refusal counts nothing');
  clean(s);
});

test('a stream the meter says stop to is cut off for the caller and at Anthropic, and what came is counted', LIMIT, async () => {
  const START5 = { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], usage: { input_tokens: 1000, output_tokens: 1 } } };
  const go = [], next = [];
  const up = await anthropic(async (req, res, call) => {
    const n = up.seen.indexOf(call); await whole(req);
    res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(sseOf([START5]));
    await new Promise(r => { go[n] = r; });
    if (!call.closed) res.write(sseOf([SAID('A thought at last.')]));
    await new Promise(r => { next[n] = r; });
    if (!call.closed) res.end(sseOf(DONE));
  });
  const c = limitedTo(20e6), s = await site({ upstream: up.url, meter: c.meter });
  c.spend(19);
  // What each caller got so far, and how its answer ended.
  const follow = res => { const f = { text: '' }; res.on('data', d => { f.text += d; }); res.on('error', () => {}); f.done = new Promise(r => res.on('close', () => r({ text: f.text, whole: res.complete }))); return f; };
  const [a, b] = await Promise.all([0, 1].map(() => open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: STREAM })));
  const fa = follow(a.res), fb = follow(b.res);
  await until(() => go[0] && go[1] && fa.text.includes('message_start') && fb.text.includes('message_start'), 'both streams to begin');
  c.clock.tick(1e6);                                     // a thousand seconds that showed nothing: $1 at Opus 5.5 for each, one dollar left
  go[0]();
  const cut = await fa.done;
  assert.equal(cut.whole, false, 'the first stream past the limit is cut off for the caller');
  assert.match(cut.text, /A thought at last\./, 'the piece that passed the limit reached the caller first');
  await until(() => up.seen[0].closed, 'the call to Anthropic to be closed');
  await until(() => c.ledger.month(ANN).n === 2, 'what came to be counted');
  assert.deepEqual(c.ledger.month(ANN).by['claude-opus-5-5'], row('claude-opus-5-5', { in: 1000, out: 50000 }));
  // The last one in flight goes on to its end, past the limit.
  go[1](); await until(() => next[1], 'the second stream to go on'); next[1]();
  const went = await fb.done;
  assert.equal(went.whole, true); assert.match(went.text, /message_stop/);
  await until(() => c.ledger.month(ANN).n === 3, 'the second answer to be counted');
  assert.equal(up.seen[1].closed, true);
  // And the next message is refused.
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: STREAM })).json.error.type, 'monthly_limit_error');
  assert.equal(up.seen.length, 2);
  assert.ok(!s.logs.some(l => /could not be reached/.test(l)), 'a stop is no failure of Anthropic: ' + s.logs.join('\n'));
  clean(s);
});

test('Compare with a photo near the limit: the second message waits for the first, then goes, and its guess never cuts the first off', LIMIT, async () => {
  // Anthropic takes a moment before it says what a message uses (seconds for a photo): until then a photo of 2.4 MB holds
  // $8 at the most of the table, over the whole limit of $5, while it uses 2,000 tokens of Sonnet 5.6.
  const START2 = { ...START, message: { ...START.message, usage: { input_tokens: 2000, output_tokens: 1 } } };
  const gate = [], step = (n, what) => new Promise(r => { (gate[n] = gate[n] || {})[what] = r; });
  const up = await anthropic(async (req, res, call) => {
    const n = up.seen.indexOf(call); await whole(req);
    await step(n, 'start'); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(sseOf([START2]));
    await step(n, 'more'); if (!call.closed) res.write(sseOf([SAID('A thought along the way.')]));
    await step(n, 'end'); if (!call.closed) res.end(sseOf(DONE));
  });
  const c = limitedTo(5e6), s = await site({ upstream: up.url, meter: c.meter, maxBody: 5e6 });
  const photo = '{"model":"claude-sonnet-5-6","stream":true,"image":"' + 'A'.repeat(2.4e6) + '"}';
  const follow = res => { const f = { text: '' }; res.on('data', d => { f.text += d; }); res.on('error', () => {}); f.done = new Promise(r => res.on('close', () => r({ text: f.text, whole: res.complete }))); return f; };
  const aP = open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: photo });
  await until(() => gate[0] && gate[0].start, 'the first message to reach Anthropic');
  const b1 = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: photo });      // Compare sends both at once
  assert.deepEqual([b1.status, b1.json.error.type, b1.headers['retry-after']], [429, 'rate_limit_error', '10'], 'it waits, as for busy');
  assert.equal(up.seen.length, 1);
  gate[0].start();
  const fa = follow((await aP).res);
  await until(() => fa.text.includes('message_start'), 'the first answer to say what it uses');
  const bP = open(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: photo });          // the page asks again ten seconds later
  bP.catch(() => {});                                    // a test that fails before it waits for the second answer leaves it unread
  await until(() => gate[1] && gate[1].start, 'the second message to reach Anthropic');
  gate[0].more(); await until(() => gate[0].end, 'the first answer to go on');
  await until(() => fa.text.includes('A thought along the way.'), 'the piece to reach the caller');
  gate[0].end();
  const first = await fa.done;
  assert.equal(first.whole, true, 'the first answer comes whole: ' + first.text.slice(-200));
  gate[1].start(); const fb = follow((await bP).res);
  await until(() => gate[1].more, 'the second answer to begin'); gate[1].more();
  await until(() => gate[1].end, 'the second answer to go on'); gate[1].end();
  assert.equal((await fb.done).whole, true);
  await until(() => c.ledger.month(ANN).n === 2, 'both answers to be counted');
  assert.deepEqual(c.ledger.month(ANN).by['claude-sonnet-5-6'].in, 4000);
  clean(s);
});

/* ---------------- what Anthropic is asked with, and answers cut off part way ---------------- */
test('of the caller\'s betas only the one the page uses goes on to Anthropic: others bill attempts the usage of the answer leaves out', LIMIT, async () => {
  const up = await anthropic(async (req, res) => { await whole(req); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":12}'); });
  const s = await site({ upstream: up.url });
  const asked = [
    ['/api/anthropic/v1/messages', 'compact-2026-01-12, mcp-client-2025-11-20,server-side-fallback-2026-07-01'],
    ['/api/anthropic/v1/messages', 'compact-2026-01-12'],
    ['/api/anthropic/v1/messages', 'advisor-tool-2026-03-01,server-side-fallback-2026-07-01'],
    ['/api/anthropic/v1/messages/count_tokens', 'mcp-client-2025-11-20, compact-2026-01-12'],
    ['/api/anthropic/v1/messages', 'mcp-client-2025-11-20'],
    ['/api/anthropic/v1/messages', 'mcp-client-2025-11-20,context-management-2025-06-27'],
    ['/api/anthropic/v1/messages', 'compact-2026-01-12,context-management-2025-06-27'],
  ];
  for (const [path, beta] of asked) assert.equal((await ask(s, 'POST', path, { headers: { ...PAGE, 'anthropic-beta': beta }, body: '{"model":"claude-opus-5-5"}' })).status, 200);
  assert.deepEqual(up.seen.map(x => x.headers['anthropic-beta']), ['mcp-client-2025-11-20', undefined, undefined, 'mcp-client-2025-11-20', 'mcp-client-2025-11-20',
    'mcp-client-2025-11-20,context-management-2025-06-27', 'context-management-2025-06-27']);
  assert.ok(up.seen.every(x => x.headers['x-api-key'] === KEY && x.ended), 'each still went, whole, with the key of the site');
});

test('a whole answer that breaks off part way is counted at the most of the table, never by a usage in its content; whole, by its own', LIMIT, async () => {
  // A tool's input is JSON the model writes, also keys named usage when the caller asks for them.
  const input = {}; for (let i = 0; i < 60; i++) { input['a' + i] = { usage: { input_tokens: 0, output_tokens: 0 } }; input['p' + i] = 'x'.repeat(4000); }
  const text = JSON.stringify({ model: 'claude-opus-5-5', id: 'msg_9', type: 'message', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'report', input }], stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 30000, output_tokens: 12000 } });
  let calls = 0;
  const up = await anthropic(async (req, res) => {
    const n = calls++; await whole(req); res.writeHead(200, { 'content-type': 'application/json' });
    if (n === 0) res.write(text.slice(0, Math.floor(text.length * 0.6)), () => setTimeout(() => res.socket.destroy(), 50));
    else res.end(text);
  });
  const c = counting(), s = await site({ upstream: up.url, meter: c.meter });
  const body = '{"model":"claude-opus-5-5","max_tokens":128000}';
  const cut = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body });
  assert.equal(cut.whole, false);
  await until(() => c.n() === 1, 'the cut-off answer in the ledger');
  const came = Buffer.byteLength(cut.body), floor = { in: Math.ceil(Buffer.byteLength(body) / 3), out: Math.ceil(came / 3) };
  assert.ok(came > 20 * 1024, 'more than the small answers that are read whole');
  assert.deepEqual(c.ledger.month(ANN).by['?'], { ...floor, cr: 0, cw: 0, n: 1, cost: floor.in * TOP.input + floor.out * TOP.output });
  assert.equal(c.ledger.month(ANN).by['claude-opus-5-5'], undefined, 'the usage in its content is not taken for its own');
  const done = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body });
  assert.deepEqual([done.whole, done.body === text], [true, true]);
  await until(() => c.n() === 2, 'the whole answer in the ledger');
  assert.deepEqual(c.ledger.month(ANN).by['claude-opus-5-5'], row('claude-opus-5-5', { in: 30000, out: 12000 }));
});

// A file of limits that is set and could not be read since the start (lib/ledger.js createLimits) gives everyone the limit
// 0, and the meter says so: the message gets 503 with the server's own words and is asked again in 30 seconds, not 429
// with the words of a month's limit reached at $0.00 and a wait until the next 1st. Anthropic is asked nothing; the count
// of tokens and the list of models still answer. Once the file can be read, the message goes.
test('while the file of limits could not be read since the start, a message gets 503 with words that say so, and nothing reaches Anthropic', LIMIT, async () => {
  const { createLimits } = require('../../lib/ledger');
  const up = await anthropic((req, res) => req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":12,"data":[]}'); }));
  const clock = fakeClock(), files = fakeFiles(), timers = fakeTimers(clock), file = { refuse: true };
  const ledger = createLedger({ files, now: clock.now, later: timers.later, cancel: timers.cancel, log: () => {} });
  const limits = createLimits({ file: '/owner/limits', siteLimit: 20e6, now: clock.now, statFile: () => ({ mtimeMs: 1, size: 30, ino: 7 }),
    readFile: () => { if (file.refuse) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); return 'ann@example.com = 5'; } });
  const s = await site({ upstream: up.url, meter: createMeter({ ledger, limitOf: limits.limitOf, now: clock.now }) });
  const r = await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: STREAM });
  assert.equal(r.status, 503);
  assert.deepEqual(own(r.headers), { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'retry-after': '30' });
  assert.deepEqual(r.json, { type: 'error', error: { type: 'api_error', message: 'The server could not read the spending limits of Claude on this site just now. Try again in a moment.' } });
  assert.equal(up.seen.length, 0, 'nothing reached Anthropic');
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages/count_tokens', { headers: PAGE, body: '{"model":"claude-opus-5-5"}' })).status, 200);
  assert.equal((await ask(s, 'GET', '/api/anthropic/v1/models')).status, 200);
  assert.equal(ledger.month(ANN).n, 0, 'a refusal counts nothing');
  file.refuse = false; clock.tick(5000);
  assert.equal((await ask(s, 'POST', '/api/anthropic/v1/messages', { headers: PAGE, body: STREAM })).status, 200);
  assert.deepEqual(up.seen.map(x => x.url), ['/v1/messages/count_tokens', '/v1/models', '/v1/messages']);
  clean(s);
});
