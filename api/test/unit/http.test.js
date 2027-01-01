'use strict';
// The few things needed to speak HTTP (lib/http.js): a JSON answer, reading a JSON body with a size limit, the
// table of routes, and what happens when a handler fails. Requests and answers are stand-ins: no server runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { send, createBodyReader, createRouter, listener } = require('../../lib/http');
const { fakeRes } = require('./fakes');

// A request of which the test sends the body piece by piece.
function fakeReq() { const req = new EventEmitter(); req.destroyed = false; req.destroy = () => { req.destroyed = true; }; return req; }

test('send answers in JSON, with headers that keep it out of caches and from being taken for something else', () => {
  const res = fakeRes();
  send(res, 201, { ok: true, n: [1, 2] });
  assert.equal(res.status, 201);
  assert.deepEqual(res.headers, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  assert.equal(res.text, '{"ok":true,"n":[1,2]}');
});

test('the body of a request is read as JSON, also when it comes in pieces', async () => {
  const req = fakeReq(), got = createBodyReader(1000)(req);
  req.emit('data', Buffer.from('{"a":1,"te')); req.emit('data', Buffer.from('xt":"hé"}')); req.emit('end');
  assert.deepEqual(await got, { a: 1, text: 'hé' });
});

test('a character that is split over two pieces is put together again', async () => {
  const req = fakeReq(), got = createBodyReader(1000)(req), all = Buffer.from('{"t":"€"}');
  req.emit('data', all.subarray(0, 7)); req.emit('data', all.subarray(7)); req.emit('end');
  assert.deepEqual(await got, { t: '€' });
});

test('no body at all counts as an empty object', async () => {
  const req = fakeReq(), got = createBodyReader(1000)(req);
  req.emit('end');
  assert.deepEqual(await got, {});
});

test('a body that is not JSON fails with the status to answer with: 400', async () => {
  for (const text of ['{"a":', 'hello', ' ']) {
    const req = fakeReq(), got = createBodyReader(1000)(req);
    req.emit('data', Buffer.from(text)); req.emit('end');
    await assert.rejects(got, e => { assert.equal(e.message, 'bad json'); assert.equal(e.code, 400); return true; });
  }
});

test('a body over the limit fails with 413 once it has come in whole, and is not kept; one of exactly the limit is fine', async () => {
  const big = fakeReq(), tooBig = createBodyReader(10)(big); let settled = false; tooBig.catch(() => {}).then(() => { settled = true; });
  big.emit('data', Buffer.from('{"a":"1')); big.emit('data', Buffer.from('2345"}')); big.emit('data', Buffer.from(' '.repeat(1000)));
  await new Promise(r => setImmediate(r));
  assert.equal(settled, false); assert.equal(big.destroyed, false);      // the caller is still sending: it would not hear an answer yet, and a cut connection says nothing
  big.emit('end');
  await assert.rejects(tooBig, e => { assert.equal(e.message, 'too large'); assert.equal(e.code, 413); return true; });
  assert.equal(big.destroyed, false);
  const fits = fakeReq(), ok = createBodyReader(10)(fits);
  fits.emit('data', Buffer.from('{"a":"12"}')); fits.emit('end');
  assert.deepEqual(await ok, { a: '12' });
});

test('a route may take less than the limit of every body: max refuses a longer one with 413, and never raises the limit', async () => {
  const small = fakeReq(); small.headers = { 'content-length': '40' };
  const got = createBodyReader(1000)(small, null, { max: 20 });
  small.emit('data', Buffer.from('{"a":"' + 'x'.repeat(30) + '"}')); small.emit('end');
  await assert.rejects(got, e => { assert.equal(e.code, 413); return true; });
  const fits = fakeReq(), ok = createBodyReader(1000)(fits, null, { max: 20 });
  fits.emit('data', Buffer.from('{"a":"12"}')); fits.emit('end');
  assert.deepEqual(await ok, { a: '12' });
  const over = fakeReq(), more = createBodyReader(10)(over, null, { max: 1000 });
  over.emit('data', Buffer.from('{"a":"123456789"}')); over.emit('end');
  await assert.rejects(more, e => e.code === 413, 'the limit of every body still holds');
});

test('a body that is JSON but no object fails with 400: no route has to deal with null, a list, a text or a number', async () => {
  for (const text of ['null', '[]', '[{"a":1}]', '"text"', '12', 'true', 'false', '0']) {
    const req = fakeReq(), got = createBodyReader(1000)(req);
    req.emit('data', Buffer.from(text)); req.emit('end');
    await assert.rejects(got, e => { assert.equal(e.message, 'The body has to be a JSON object.', text); assert.equal(e.code, 400); return true; });
  }
});

test('a request that breaks off while its body is read fails with the failure of the connection', async () => {
  const req = fakeReq(), got = createBodyReader(1000)(req), broke = Object.assign(new Error('aborted'), { code: 'ECONNRESET' });
  req.emit('data', Buffer.from('{"a"')); req.emit('error', broke);
  await assert.rejects(got, e => e === broke);
});

test('the router finds a route by method and exact path', () => {
  const router = createRouter(), a = () => 'a', b = () => 'b';
  router.add('GET', '/tasks', a); router.add('PUT', '/tasks', b);
  assert.equal(router.find('GET', '/tasks').handler, a);
  assert.equal(router.find('PUT', '/tasks').handler, b);
  assert.deepEqual(router.find('GET', '/tasks').match, ['/tasks']);
  assert.equal(router.find('POST', '/tasks'), null);
  assert.equal(router.find('GET', '/tasks/'), null);
  assert.equal(router.find('GET', '/task'), null);
  assert.equal(router.find('get', '/tasks'), null);
});

test('a route with a pattern gives the handler what the pattern matched', () => {
  const router = createRouter(), h = () => {};
  router.add('DELETE', /^\/kb\/([A-Za-z0-9_-]{4,64})$/, h);
  const found = router.find('DELETE', '/kb/doc-1234');
  assert.equal(found.handler, h); assert.equal(found.match[1], 'doc-1234');
  assert.equal(router.find('DELETE', '/kb/abc'), null);
  assert.equal(router.find('GET', '/kb/doc-1234'), null);
});

test('when two routes fit, the one that was added first wins', () => {
  const router = createRouter(), first = () => {}, second = () => {};
  router.add('GET', /^\/x/, first); router.add('GET', '/x', second);
  assert.equal(router.find('GET', '/x').handler, first);
});

test('a route can be added with options; find gives what it gave before', () => {
  const router = createRouter(), h = () => {};
  router.add('PUT', /^\/files\/x\/(\d+)$/, h, { bytes: true });
  router.add(...['PUT', '/plain', h]);
  assert.deepEqual(Object.keys(router.find('PUT', '/files/x/3')), ['handler', 'match']);
  assert.equal(router.find('PUT', '/files/x/3').handler, h); assert.equal(router.find('PUT', '/files/x/3').match[1], '3');
});

test('takesBytes: true only where the route that fits was added with {bytes: true}', () => {
  const router = createRouter(), h = () => {};
  router.add('PUT', /^\/files\/x\/(\d+)$/, h, { bytes: true });
  router.add('PUT', '/files/x', h);
  router.add('POST', '/files/x/1', h, {});
  router.add('GET', /^\/files\/x\/(\d+)$/, h, { bytes: false });
  router.add('PUT', /^\/early\//, h); router.add('PUT', '/early/1', h, { bytes: true });
  const { takesBytes } = router;      // handed on alone, as server.js gives it to createApp
  assert.equal(takesBytes('PUT', '/files/x/1'), true);
  assert.equal(takesBytes('PUT', '/files/x'), false);
  assert.equal(takesBytes('POST', '/files/x/1'), false, 'the method counts');
  assert.equal(takesBytes('GET', '/files/x/1'), false);
  assert.equal(takesBytes('PUT', '/nothing'), false, 'no route: no bytes');
  assert.equal(takesBytes('PUT', '/early/1'), false, 'the route that fits first decides, as find does');
  assert.equal(takesBytes('put', '/files/x/1'), false);
});

test('a handler that fails is logged and the caller gets a 500 that says nothing more', async () => {
  const logged = [], res = fakeRes(), boom = new Error('secret detail');
  listener(async () => { throw boom; }, e => logged.push(e))({}, res);
  await new Promise(r => setImmediate(r));
  assert.deepEqual(logged, [boom]);
  assert.equal(res.status, 500); assert.equal(res.text, '{"error":"Server error"}');
});

test('a failure that carries a status in its code is answered with that status and its message', async () => {
  const logged = [], res = fakeRes();
  listener(async () => { throw Object.assign(new Error('too large'), { code: 413 }); }, e => logged.push(e))({}, res);
  await new Promise(r => setImmediate(r));
  assert.equal(res.status, 413); assert.equal(res.text, '{"error":"too large"}'); assert.equal(logged.length, 1);
});

// On purpose since IMPROVE3: a full disk (ENOSPC, EDQUOT) is a 507 of its own, below; every other code that is no status
// stays a 500.
test('a failure whose code is no status (a caller who hung up, an address that cannot be read) is a 500 like any other', async () => {
  for (const code of ['ECONNRESET', 'EIO', 'ERR_INVALID_URL', '404', 200, 302, 399, 600, 404.5, true]) {
    const logged = [], res = fakeRes();
    listener(async () => { throw Object.assign(new Error('secret detail'), { code }); }, e => logged.push(e))({}, res);
    await new Promise(r => setImmediate(r));
    assert.equal(res.status, 500, String(code)); assert.equal(res.text, '{"error":"Server error"}'); assert.equal(logged.length, 1);
  }
  for (const code of [400, 404, 413, 599]) {
    const res = fakeRes();
    listener(async () => { throw Object.assign(new Error('said in full'), { code }); }, () => {})({}, res);
    await new Promise(r => setImmediate(r));
    assert.equal(res.status, code); assert.equal(res.text, '{"error":"said in full"}');
  }
});

test('a failure after the answer has begun closes the connection: there is no second answer', async () => {
  const logged = [], res = fakeRes(), boom = new Error('half a page');
  listener(async (req, r) => { r.writeHead(200, {}); throw boom; }, e => logged.push(e))({}, res);
  await new Promise(r => setImmediate(r));
  assert.deepEqual(logged, [boom]); assert.equal(res.status, 200); assert.equal(res.destroyed, true); assert.equal(res.writableEnded, false);
});

test('whatever goes wrong ends at the listener: a handler that fails at once, a failure that is nothing, a log that fails', async () => {
  const atOnce = fakeRes(), nothing = fakeRes(), noLog = fakeRes(), logged = [];
  listener(() => { throw new Error('not even a promise'); }, e => logged.push(e.message))({}, atOnce);
  listener(async () => { throw undefined; }, e => logged.push(e))({}, nothing);
  listener(async () => { throw new Error('boom'); }, () => { throw new Error('the log is broken too'); })({}, noLog);
  await new Promise(r => setImmediate(r));
  assert.deepEqual([atOnce.status, nothing.status, noLog.status], [500, 500, 500]); assert.deepEqual(logged, ['not even a promise', undefined]);
});

test('a handler that does not fail is left alone', async () => {
  const logged = [], res = fakeRes();
  listener(async (req, r) => { send(r, 200, { fine: true }); }, e => logged.push(e))({}, res);
  await new Promise(r => setImmediate(r));
  assert.equal(res.status, 200); assert.deepEqual(logged, []);
});

// A request whose reading can be paused and resumed, as a stream of node's http server can.
function pausable() { const req = fakeReq(); req.paused = false; req.pause = () => { req.paused = true; }; req.resume = () => { req.paused = false; }; return req; }

test('the bodies of all requests share one budget: a piece that takes them past it pauses its request while another goes on, and the paused ones go on, oldest first, once that one is answered (limits)', async () => {
  const read = createBodyReader(10, { budget: 10, later: () => {} }), [a, b, c] = [pausable(), pausable(), pausable()], [ra, rb, rc] = [fakeRes(), fakeRes(), fakeRes()];
  const pa = read(a, ra), pb = read(b, rb), pc = read(c, rc);
  a.emit('data', Buffer.from('{"a":"12'));                       // 8 bytes held
  b.emit('data', Buffer.from('{"b":'));                          // 13: past the budget while a goes on
  assert.equal(b.paused, true);
  c.emit('data', Buffer.from('{"c"'));
  assert.equal(c.paused, true); assert.equal(a.paused, false);
  a.emit('data', Buffer.from('"}')); a.emit('end');
  assert.deepEqual(await pa, { a: '12' });
  assert.equal(b.paused, true, 'a body counts until its answer is finished');
  ra.emit('finish');
  assert.equal(b.paused, false, 'the oldest goes on'); assert.equal(c.paused, true);
  b.emit('data', Buffer.from('1}')); b.emit('end'); assert.deepEqual(await pb, { b: 1 });
  rb.emit('close');                                              // its caller left, or its answer is finished: the same
  assert.equal(c.paused, false);
  c.emit('data', Buffer.from(':2}')); c.emit('end'); assert.deepEqual(await pc, { c: 2 });
  rc.emit('finish'); rc.emit('close');
  assert.equal(read.held(), 0, 'nothing held once all are answered');
});

test('the body budget never stops everything: a request alone never waits, nor does the only one that is not paused; a body over the limit counts only up to the limit (limits)', async () => {
  const read = createBodyReader(10, { budget: 10, later: () => {} });
  const alone = pausable(), r = fakeRes(), p = read(alone, r);
  alone.emit('data', Buffer.from('{"t":"x"}'));
  assert.equal(alone.paused, false); alone.emit('end'); await p; r.emit('finish');
  // two that each take more than half: the second pauses, the first never does, though both are past the budget
  const [x, y] = [pausable(), pausable()], [rx, ry] = [fakeRes(), fakeRes()], px = read(x, rx), py = read(y, ry);
  x.emit('data', Buffer.from('{"x":"12')); y.emit('data', Buffer.from('{"y":"12'));
  assert.equal(y.paused, true);
  x.emit('data', Buffer.from('"}')); assert.equal(x.paused, false, 'the only one going goes on');
  x.emit('end'); await px; rx.emit('finish');
  assert.equal(y.paused, false);
  y.emit('data', Buffer.from('"}')); y.emit('end'); await py; ry.emit('finish');
  // a body over the limit holds what came before the limit, and lets it go when its 413 is answered
  const big = pausable(), rbig = fakeRes(), pbig = read(big, rbig); pbig.catch(() => {});
  big.emit('data', Buffer.from('x'.repeat(25)));
  assert.equal(read.held(), 10);
  big.emit('end'); await assert.rejects(pbig, e => e.code === 413); rbig.emit('finish');
  assert.equal(read.held(), 0);
  // without an answer to wait for (a caller of its own), a body counts until the turn after it was read
  const turns = [], own = createBodyReader(10, { later: f => turns.push(f) }), q = pausable(), pq = own(q);
  q.emit('data', Buffer.from('{}')); q.emit('end'); await pq;
  assert.equal(own.held(), 2); turns.forEach(f => f()); assert.equal(own.held(), 0);
});

test('a large body (a quarter of the limit or more) has what it left collected once it is let go, before a paused one goes on; a small one does not, and a collector that fails changes nothing (limits)', async () => {
  const seen = [], read = createBodyReader(40, { budget: 40, later: () => {}, collect: () => seen.push('collect') });
  const [a, b] = [pausable(), pausable()], [ra, rb] = [fakeRes(), fakeRes()];
  b.resume = () => { seen.push('b goes on'); b.paused = false; };
  const pa = read(a, ra), pb = read(b, rb);
  a.emit('data', Buffer.from('{"a":"' + 'x'.repeat(30) + '"}'));      // 38 of 40: a large body
  b.emit('data', Buffer.from('{"b":'));                                // past the budget while a goes on
  assert.equal(b.paused, true);
  a.emit('end'); await pa;
  assert.deepEqual(seen, [], 'nothing is collected while the body is still held');
  ra.emit('finish');
  assert.deepEqual(seen, ['collect', 'b goes on'], 'what the large body left is gone before the next one comes in');
  b.emit('data', Buffer.from('1}')); b.emit('end'); await pb; rb.emit('finish');
  assert.deepEqual(seen, ['collect', 'b goes on'], 'a small body (6 bytes) is not collected after');
  ra.emit('close'); assert.equal(seen.length, 2, 'once per body');
  const quiet = createBodyReader(40, { later: () => {}, collect: () => { throw new Error('no collector'); } }), q = pausable(), rq = fakeRes(), pq = quiet(q, rq);
  q.emit('data', Buffer.from('{"q":"' + 'x'.repeat(20) + '"}')); q.emit('end');
  assert.deepEqual(await pq, { q: 'x'.repeat(20) }); rq.emit('finish'); assert.equal(quiet.held(), 0);
  const turns = [], own = createBodyReader(40, { later: f => turns.push(f), collect: () => seen.push('own') }), o = pausable(), po = own(o);
  o.emit('data', Buffer.from('{"o":"' + 'x'.repeat(10) + '"}')); o.emit('end'); await po;      // 18 bytes: a quarter is 10
  turns.forEach(f => f()); assert.equal(seen.at(-1), 'own', 'also without an answer to wait for: the turn after it was read');
});

test('a body of a known length is gathered into one buffer as it comes; one that brings more than it named still reads whole (limits)', async () => {
  const req = fakeReq(); req.headers = { 'content-length': '9' };
  const got = createBodyReader(1000)(req);
  req.emit('data', Buffer.from('{"t":')); req.emit('data', Buffer.from('"é"}')); req.emit('end');
  assert.deepEqual(await got, { t: 'é' });
  const more = fakeReq(); more.headers = { 'content-length': '3' };
  const got2 = createBodyReader(1000)(more);
  more.emit('data', Buffer.from('{"a"')); more.emit('data', Buffer.from(':1}')); more.emit('end');
  assert.deepEqual(await got2, { a: 1 });
});

test('a body can be read with its bytes as they came, for a route that checks a signature over them (paired devices)', async () => {
  const req = fakeReq(), got = createBodyReader(1000)(req, null, { raw: true }), sent = Buffer.from('{ "a" : 1,\n "t":"\\u00e9 é" }');
  req.emit('data', sent.subarray(0, 5)); req.emit('data', sent.subarray(5)); req.emit('end');
  const { body, bytes } = await got;
  assert.deepEqual(body, { a: 1, t: 'é é' });
  assert.ok(Buffer.isBuffer(bytes)); assert.ok(bytes.equals(sent), 'the bytes as sent, not the JSON written again');
  const none = fakeReq(), empty = createBodyReader(1000)(none, null, { raw: true });
  none.emit('end');
  const e = await empty;
  assert.deepEqual(e.body, {}); assert.equal(e.bytes.length, 0);
  const named = fakeReq(); named.headers = { 'content-length': String(sent.length) };
  const whole = createBodyReader(1000)(named, null, { raw: true });
  named.emit('data', sent); named.emit('end');
  assert.ok((await whole).bytes.equals(sent), 'also when the length was named');
  const plain = fakeReq(), p = createBodyReader(1000)(plain);
  plain.emit('data', sent); plain.emit('end');
  assert.deepEqual(await p, { a: 1, t: 'é é' }, 'without the option, the body alone as before');
});

// A write the disk refuses for want of room (ENOSPC, or EDQUOT for a quota of the file system) is answered 507
// { error: 'disk' }, as the server answers when it refuses a write itself for room: the page then says that the server
// has no room left, not that something went wrong. It is logged as every failure is.
test('a failure of a full disk (ENOSPC, EDQUOT) is answered 507 disk; a status in the code is answered as before', async () => {
  for (const code of ['ENOSPC', 'EDQUOT']) {
    const logged = [], res = fakeRes();
    listener(async () => { throw Object.assign(new Error(code + ': no space left on device, write'), { code }); }, e => logged.push(e))({}, res);
    await new Promise(r => setImmediate(r));
    assert.equal(res.status, 507, code); assert.equal(res.text, '{"error":"disk"}'); assert.equal(logged.length, 1);
  }
  const res = fakeRes();
  listener(async () => { throw Object.assign(new Error('Conflict'), { code: 409 }); }, () => {})({}, res);
  await new Promise(r => setImmediate(r));
  assert.deepEqual([res.status, res.text], [409, '{"error":"Conflict"}']);
  const other = fakeRes();
  listener(async () => { throw new Error('anything else'); }, () => {})({}, other);
  await new Promise(r => setImmediate(r));
  assert.deepEqual([other.status, other.text], [500, '{"error":"Server error"}']);
});
