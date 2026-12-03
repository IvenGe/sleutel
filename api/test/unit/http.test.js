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

test('a body over the limit fails with 413 and the request is cut off; one of exactly the limit is fine', async () => {
  const big = fakeReq(), tooBig = createBodyReader(10)(big);
  big.emit('data', Buffer.from('"123456')); assert.equal(big.destroyed, false);
  big.emit('data', Buffer.from('7890"'));
  await assert.rejects(tooBig, e => { assert.equal(e.message, 'too large'); assert.equal(e.code, 413); return true; });
  assert.equal(big.destroyed, true);
  const fits = fakeReq(), ok = createBodyReader(10)(fits);
  fits.emit('data', Buffer.from('"12345678"')); fits.emit('end');
  assert.equal(await ok, '12345678');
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

test('a handler that does not fail is left alone', async () => {
  const logged = [], res = fakeRes();
  listener(async (req, r) => { send(r, 200, { fine: true }); }, e => logged.push(e))({}, res);
  await new Promise(r => setImmediate(r));
  assert.equal(res.status, 200); assert.deepEqual(logged, []);
});
