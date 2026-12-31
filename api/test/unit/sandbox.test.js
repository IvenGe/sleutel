'use strict';
// The sandbox, seen from the API (lib/sandbox.js): what is passed on to the runner for each kind of request,
// what is refused, what is logged, and what the caller gets back, with a made-up runner.
const test = require('node:test');
const assert = require('node:assert/strict');
const createSandbox = require('../../lib/sandbox');
const { fakeRes, call } = require('./fakes');

const account = { dir: '/data/users/0123abcd' };
const settled = () => new Promise(r => setImmediate(r));
// answer: what the runner gives: { status, type, body }, or an Error (it cannot be reached). status: what it gives to
// /status in particular, in the same form; left out, /status gets answer too.
// An answer can also come in pieces: chunks (texts, or an Error where the runner breaks off), and length, its
// content-length, and encoding, its content-encoding (fetch hands on such a body decoded, so the chunks are as decoded). The body is read either whole (arrayBuffer, counted in s.wholeReads) or piece by piece (body), and a
// request the caller gave up on breaks off there, as a real one does.
function setup({ answer = { status: 200, type: 'application/json', body: '{"exit":0}' }, status = null, runnerUrl = 'http://runner:8790', runnerToken = 'secret' } = {}) {
  const sent = [], recorded = [], limit = { ok: true, asked: [] }, s = { answer, status, hold: null, wholeReads: 0 };
  const fetch = async (url, options) => {
    sent.push({ url, method: options.method, headers: options.headers, body: JSON.parse(options.body), raw: options.body });
    if (s.hold) await new Promise((resolve, reject) => { s.hold.then(resolve); options.signal.addEventListener('abort', () => reject(new Error('This operation was aborted'))); });
    const a = s.status && url.endsWith('/status') ? s.status : s.answer;
    if (a instanceof Error) throw a;
    const chunks = a.chunks || [a.body];
    const head = { 'content-type': a.type, 'content-length': a.length, 'content-encoding': a.encoding };
    return { status: a.status, headers: { get: name => head[name] || null },
      arrayBuffer: async () => { s.wholeReads++; const broke = chunks.find(c => c instanceof Error); if (broke) throw broke; return new TextEncoder().encode(chunks.join('')).buffer; },
      body: (async function* () {
        for (const c of chunks) {
          await null;
          if (options.signal.aborted) throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
          if (c instanceof Error) throw c;
          yield new TextEncoder().encode(c);
        }
      })() };
  };
  const sandbox = createSandbox({ runnerUrl, runnerToken, fetch, allowed: email => { limit.asked.push(email); return limit.ok; }, record: (...a) => recorded.push(a) });
  const hold = () => { let go; s.hold = new Promise(r => (go = r)); return () => { s.hold = null; go(); }; };
  const post = (what, body, more = {}) => call(sandbox, 'POST', '/sandbox/' + what, { account, email: 'ann@example.com', body, res: streamRes(), ...more });
  return { sent, recorded, limit, s, sandbox, hold, post };
}
// An answer that can be written in pieces, as a download is: write() keeps each piece and says the caller's buffer is
// full while full is set, as a caller that reads slowly makes it; drain() empties it, as such a caller does in the end.
function streamRes() {
  const res = fakeRes(), pieces = [];
  return Object.assign(res, {
    pieces, full: false,
    write(c) { pieces.push(Buffer.from(c)); return !res.full; },
    end(b) { if (b !== undefined) pieces.push(Buffer.from(b)); res.text = Buffer.concat(pieces).toString(); res.writableEnded = true; },
    drain() { res.full = false; res.emit('drain'); },
  });
}
// What /status answers on a runner that stops the sandboxes of one chat, and on one of before that, which does not.
const STOP_CHAT = { status: 200, type: 'application/json', body: JSON.stringify({ ok: true, features: ['workdir', 'usage', 'stop', 'stop-chat', 'packages'] }) };
const OLDER = { status: 200, type: 'application/json', body: JSON.stringify({ ok: true, features: ['workdir', 'usage', 'stop', 'packages'] }) };
const STATUS_ASKED = ['status', { owner: '0123abcd', detail: false, chats: true, plain: true }];
const CANNOT = { error: 'The sandbox of this server cannot stop the sandboxes of one chat. Run install.sh on the server again.' };
const what = sent => sent.map(x => [x.url.split('/').pop(), x.body]);

test('a command goes to the runner with the name of its owner, and the answer of the runner goes back as it is', async () => {
  const { post, sent } = setup({ answer: { status: 200, type: 'application/json; charset=utf-8', body: '{"exit":0,"out":"hi"}' } });
  const r = await post('run', { session: 'chat-1', command: 'echo hi' });
  assert.deepEqual(sent, [{ url: 'http://runner:8790/run', method: 'POST', headers: { 'content-type': 'application/json', 'x-runner-token': 'secret' },
    body: { owner: '0123abcd', session: 'chat-1', command: 'echo hi', timeout: 60, internet: false, files: [], has: 0 }, raw: sent[0].raw }]);
  assert.equal(r.res.status, 200);
  assert.deepEqual(r.res.headers, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  assert.equal(r.res.text, '{"exit":0,"out":"hi"}');
  assert.equal(r.status, undefined);                              // not answered as JSON of the API's own
});

test('a failure of the runner is passed on as it is, and an answer without a type counts as JSON', async () => {
  const { post } = setup({ answer: { status: 409, body: '{"error":"The sandbox is busy."}' } });
  const r = await post('run', { session: 'chat-1', command: 'ls' });
  assert.equal(r.res.status, 409); assert.equal(r.res.headers['content-type'], 'application/json'); assert.equal(r.res.text, '{"error":"The sandbox is busy."}');
});

// The page learns from the runner where extra software is in the line of installations (place), that the line
// refused one (429), and why the sandbox of the chat was replaced (replaced): the API adds and drops nothing.
test('the place in the line of installations, its refusals, and why a sandbox was replaced reach the page as the runner said them', async () => {
  for (const answer of [
    { status: 200, body: '{"env":"tools","step":"image","setup":"running","place":3,"log":"Waiting until the software of other environments is installed. This one is number 3 in line."}' },
    { status: 429, body: '{"error":"The server is busy installing; try again in a few minutes."}' },
    { status: 429, body: '{"error":"The server is already installing extra packages for 2 of your environments. Try again when one of them is done."}' },
    { status: 200, body: '{"box":"sbx-1","env":"tools","gen":"g1","up":"u1","stdout":"hi\\n","stderr":"","exit":0,"timedOut":false,"cut":false,"ms":5,"files":[],"replaced":{"reason":"room","jobs":["web","build"]}}' },
    { status: 200, body: '{"box":"sbx-1","env":"tools","gen":"g1","up":"u1","setup":"failed","code":2,"log":"pip: no such package","replaced":{"reason":"settings","jobs":[]}}' },
  ]) {
    const { post } = setup({ answer: { type: 'application/json', ...answer } });
    const r = await post('run', { session: 'chat-1', command: 'ls', env: { id: 'tools' } });
    assert.equal(r.res.status, answer.status); assert.equal(r.res.text, answer.body);
  }
});

test('run: every field is cut to size before it goes on', async () => {
  const { post, sent } = setup();
  await post('run', { session: 'chat-1', command: 12345, timeout: 9999, internet: 'yes', files: Array.from({ length: 50 }, (x, n) => ({ n })), env: { id: 'python', image: 'x' }, gen: 'g'.repeat(100), has: 5000, owner: 'someone-else', box: 'ignored' });
  await post('run', { session: 'chat-1', timeout: -5, files: 'no list', env: ['no', 'object'], gen: 7, has: -3 });
  await post('run', { session: 'chat-1', timeout: 'abc', env: 'python', has: 'abc' });
  const [a, b, c] = sent.map(x => x.body);
  assert.deepEqual([a.owner, a.command, a.timeout, a.internet, a.files.length, a.env, a.gen.length, a.has, 'box' in a], ['0123abcd', '12345', 90, true, 30, { id: 'python', image: 'x' }, 40, 1000, false]);
  assert.deepEqual(b, { owner: '0123abcd', session: 'chat-1', command: '', timeout: 1, internet: false, files: [], has: 0 });
  assert.deepEqual(c, { owner: '0123abcd', session: 'chat-1', command: '', timeout: 60, internet: false, files: [], has: 0 });
});

test('run is refused without a usable chat id, above the limit, and with too large an environment: in that order', async () => {
  const { post, sent, limit } = setup(), large = { id: 'x', setup: 's'.repeat(70000) };
  for (const session of [undefined, 'abc', '../x/y', 'x'.repeat(65)]) {
    const r = await post('run', { session, command: 'ls', env: large });
    assert.equal(r.status, 400); assert.deepEqual(r.body, { error: 'session' });
  }
  assert.deepEqual(limit.asked, []);                               // a request without a chat does not count for the limit
  let r = await post('run', { session: 'chat-1', command: 'ls', env: large });
  assert.equal(r.status, 400); assert.deepEqual(r.body, { error: 'The description of this environment is too large.' });
  assert.deepEqual(limit.asked, ['ann@example.com']);              // but this one did
  limit.ok = false;
  r = await post('run', { session: 'chat-1', command: 'ls', env: large });
  assert.equal(r.status, 429); assert.deepEqual(r.body, { error: 'Too many commands in a minute. Wait a moment.' });
  assert.equal(sent.length, 0);
});

test('a chat id that is no text is no chat id: a number or a list never reaches the runner', async () => {
  const { post, sent } = setup();
  for (const session of [12345, ['chat-1'], { id: 'chat-1' }, true]) {
    const r = await post('run', { session, command: 'ls' });
    assert.equal(r.status, 400, JSON.stringify(session)); assert.deepEqual(r.body, { error: 'session' });
  }
  assert.equal(sent.length, 0);
  await post('file', { session: 12345, box: 'box-1', path: 'a.txt' });
  assert.equal(sent[0].body.session, undefined);
});

test('only commands count for the limit', async () => {
  const { post, limit, sent } = setup({ status: STOP_CHAT });
  limit.ok = false;
  for (const what of ['file', 'log', 'stop', 'status']) assert.equal((await post(what, { session: 'chat-1' })).res.status, 200, what);
  assert.deepEqual(limit.asked, []); assert.equal(sent.length, 5);       // the stop of a chat asks the runner's /status first
});

test('file, log, stop and status: what each passes on', async () => {
  const { post, sent } = setup();
  await post('file', { box: 'box-1', session: 'chat-1', path: '/work/out.csv', command: 'dropped' });
  await post('log', { box: 'b'.repeat(100), session: 'chat-1' });
  await post('stop', { box: 'box-1', env: 'e'.repeat(100), wipe: 1 });
  await post('stop', { box: 5, env: { id: 'x' } });
  // A runner that does not say it stops by chat: the stop of a chat goes no further than the question (see below).
  const byChat = await post('stop', { session: 'chat-1', env: 'alpha', wipe: true, box: 7 });
  assert.deepEqual([byChat.status, byChat.body], [501, CANNOT]);
  await post('status', { detail: 'yes', box: 'box-1' });
  await post('status', { chats: false });
  assert.deepEqual(what(sent), [
    ['file', { owner: '0123abcd', box: 'box-1', session: 'chat-1', path: '/work/out.csv' }],
    ['log', { owner: '0123abcd', box: 'b'.repeat(64) }],
    ['stop', { owner: '0123abcd', box: 'box-1', env: 'e'.repeat(64), wipe: true }],
    ['stop', { owner: '0123abcd', wipe: false }],
    STATUS_ASKED,
    // chats: this API passes the chat of a stop on, whatever the browser says; the runner offers stop by chat only then.
    ['status', { owner: '0123abcd', detail: true, chats: true, plain: true }],
    ['status', { owner: '0123abcd', detail: false, chats: true, plain: true }]]);
});

test('a stop with a session that is not a chat id is refused and reaches no runner', async () => {
  const { post, sent, recorded, limit } = setup();
  for (const session of ['x', '../a', 5, '', {}, 12345, ['chat-1'], { id: 'chat-1' }, true, 'chat 1', 'x'.repeat(65)]) {
    for (const more of [{}, { box: 'box-1' }, { env: 'alpha', wipe: true }]) {
      const r = await post('stop', { session, ...more });
      assert.equal(r.status, 400, JSON.stringify({ session, ...more })); assert.deepEqual(r.body, { error: 'This is not the id of a chat.' });
    }
  }
  assert.equal(sent.length, 0, 'nothing was sent: a stop meant for one chat never becomes a stop of everything');
  assert.deepEqual(recorded, [], 'and nothing was logged'); assert.deepEqual(limit.asked, []);
});

test('a stop for a chat passes the chat on', async () => {
  const { post, sent, recorded } = setup({ status: STOP_CHAT });
  await post('stop', { session: 'chat-1' });
  await post('stop', { session: 'chat_0001-x', env: 'alpha', wipe: 'yes' });
  await post('stop', { session: null, box: 'box-1' });              // no chat: as a stop is today
  // Each stop of a chat first asks the runner whether it stops by chat; a stop without one asks nothing.
  assert.deepEqual(what(sent), [
    STATUS_ASKED, ['stop', { owner: '0123abcd', session: 'chat-1', wipe: false }],
    STATUS_ASKED, ['stop', { owner: '0123abcd', env: 'alpha', session: 'chat_0001-x', wipe: true }],
    ['stop', { owner: '0123abcd', box: 'box-1', wipe: false }]]);
  const stops = sent.filter(x => x.url.endsWith('/stop'));
  assert.deepEqual(recorded.map(x => [x[1], JSON.parse(JSON.stringify(x[2]))]), stops.map(x => ['stop', x.body]), 'the log gets what the runner got, the stops only');
  assert.equal('session' in recorded[2][2], false, 'a stop without a chat has no session at all, not one that is empty');
});

// An older runner reads a stop with a chat as a stop of everything of the user, shared workspaces too (it does not know
// the field). So such a stop goes on only to a runner whose /status says it stops by chat, asked each time: a runner
// can be put back to an older version while the API runs.
test('a stop with a chat goes on only to a runner whose /status lists stop-chat; to any other it is refused, and nothing is stopped or logged', async () => {
  for (const status of [OLDER, { status: 200, type: 'application/json', body: '{"ok":true}' }, { status: 200, type: 'application/json', body: '{"features":"stop-chat"}' },
    { status: 200, type: 'application/json', body: 'stop-chat' }]) {
    const { post, sent, recorded } = setup({ status });
    for (const body of [{ session: 'chat-1' }, { session: 'chat-1', env: 'alpha', wipe: true }, { session: 'chat-1', box: 'box-1' }]) {
      const r = await post('stop', body);
      assert.deepEqual([r.status, r.body, r.res.status], [501, CANNOT, null], status.body);
    }
    assert.deepEqual(what(sent), [STATUS_ASKED, STATUS_ASKED, STATUS_ASKED], 'only the question went to the runner');
    assert.deepEqual(recorded, []);
  }
});

test('a stop with a chat whose question to the runner fails is a 502, and nothing is stopped or logged', async () => {
  const late = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  for (const status of [new TypeError('fetch failed'), late, { status: 500, type: 'application/json', body: '{"error":"no"}' }, { status: 401, type: 'application/json', body: '{"error":"token"}' }]) {
    const { post, sent, recorded } = setup({ status });
    const r = await post('stop', { session: 'chat-1', wipe: true });
    assert.deepEqual([r.status, r.body], [502, { error: 'The sandbox service is not reachable.' }], String(status.body || status.message));
    assert.deepEqual(what(sent), [STATUS_ASKED]); assert.deepEqual(recorded, []);
  }
});

test('a stop without a chat asks the runner nothing first', async () => {
  const { post, sent } = setup({ status: OLDER });
  for (const body of [{}, { box: 'box-1', wipe: true }, { env: 'alpha', wipe: true }, { session: null }]) assert.equal((await post('stop', body)).res.status, 200);
  assert.deepEqual(sent.map(x => x.url.split('/').pop()), ['stop', 'stop', 'stop', 'stop']);
});

test('when the caller gives up on a stop of a chat while the runner is asked, no stop goes and nothing is logged', async () => {
  const { post, sent, recorded, hold } = setup({ status: STOP_CHAT }); hold();
  const res = fakeRes(), going = post('stop', { session: 'chat-1', wipe: true }, { res });
  await settled(); res.emit('close');
  const r = await going;
  assert.deepEqual([r.status, res.status], [undefined, null]);
  assert.deepEqual(what(sent), [STATUS_ASKED]); assert.deepEqual(recorded, []);
});

// A command a kept prefix let through runs as a plain run on the runner (no login profile, the image's own PATH): only
// true counts, and the field goes along only then. The status says to the runner that this API passes it on (plain:
// true), as an older API would drop it and the runner would then run such a command as any other.
const PLAIN = { status: 200, type: 'application/json', body: JSON.stringify({ ok: true, features: ['workdir', 'usage', 'stop', 'stop-chat', 'plain-run', 'packages'] }) };
test('run passes plain on only when the page says true', async () => {
  const { post, sent } = setup({ status: PLAIN });
  for (const p of [true, 'yes', 1, false, 'true', null]) await post('run', { session: 'chat-1', command: 'ls', plain: p });
  const runs = sent.filter(x => x.url.endsWith('/run'));
  assert.deepEqual(runs.map(x => x.body.plain), [true, undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual(runs.map(x => Object.hasOwn(x.body, 'plain')), [true, false, false, false, false, false], 'the others have no such field at all');
  assert.deepEqual(what(sent).filter(([w]) => w === 'status'), [STATUS_ASKED], 'only the plain run asked first');
});

// An older runner ignores plain and runs such a command in a login shell, where what an earlier command planted runs in
// its place, while the page asked nobody. So a plain run goes on only to a runner whose /status lists plain-run, asked
// each time, as for a stop by chat: the runner can be put back to an older version while the API runs. Seen failing
// before the cure (12bbe0d): the run went to the older runner.
test('a plain run goes on only to a runner whose /status lists plain-run; to any other it is refused, and nothing runs or is logged', async () => {
  for (const status of [OLDER, STOP_CHAT, { status: 200, type: 'application/json', body: '{"features":"plain-run"}' }]) {
    const { post, sent, recorded } = setup({ status });
    const r = await post('run', { session: 'chat-1', command: 'ls', plain: true });
    assert.deepEqual([r.status, r.body, r.res.status], [501, { error: 'The sandbox of this server cannot run a command without the login profile. Run install.sh on the server again.' }, null], status.body);
    assert.deepEqual(what(sent), [STATUS_ASKED], 'only the question went to the runner');
    assert.deepEqual(recorded, []);
  }
});

// A private chat's runs are logged without its command and its chat (audit.js): the runner ignores the field.
test('run passes private on only when the page says true', async () => {
  const { post, sent, recorded } = setup();
  for (const p of [true, 'yes', 1, false, 'true', null]) await post('run', { session: 'chat-1', command: 'ls', private: p });
  assert.deepEqual(sent.map(x => x.body.private), [true, undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual(recorded.map(x => Object.hasOwn(x[2], 'private')), [true, false, false, false, false, false], 'the others have no such field at all');
  assert.equal(recorded[0][2].private, true);
});

test('a file comes back as something to save, not to show', async () => {
  const { post } = setup({ answer: { status: 200, type: 'text/html', body: '<script>alert(1)</script>' }, status: STOP_CHAT });
  const r = await post('file', { box: 'box-1', path: '/work/page.html' });
  assert.deepEqual(r.res.headers, { 'content-type': 'text/html', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'attachment' });
  for (const what of ['run', 'log', 'stop', 'status']) assert.equal('content-disposition' in (await post(what, { session: 'chat-1' })).res.headers, false, what);
});

// A file of the sandbox can be 50 MB (runner/lib/files.js), and several can be fetched at once: the API passes it on piece by
// piece as the runner sends it, and never holds it whole. A caller that reads slowly holds the runner back, as its buffer is
// full until it drains.
const FILE_HEAD = { 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' };
test('a file is passed on piece by piece as the runner sends it, with its type and length, and waits for a caller that reads slowly', async () => {
  const { post, s } = setup({ answer: { status: 200, type: 'image/png', length: '9', chunks: ['abc', 'def', 'ghi'] } });
  const res = streamRes(); res.full = true;
  const going = post('file', { box: 'box-1', path: '/work/a.png' }, { res });
  await settled();
  assert.deepEqual([res.status, res.headers], [200, { 'content-type': 'image/png', 'content-length': '9', ...FILE_HEAD }]);
  assert.deepEqual([res.pieces.map(String), res.writableEnded], [['abc'], false], 'the first piece went, the next waits for the caller');
  res.drain(); await going;
  assert.deepEqual([res.pieces.map(String), res.writableEnded, res.destroyed, s.wholeReads], [['abc', 'def', 'ghi'], true, false, 0]);
});

test('a file the runner gives no type is something to save of no known type, and one without a length goes without', async () => {
  const { post } = setup({ answer: { status: 200, chunks: ['%PDF', '-1.7'] } });
  const r = await post('file', { box: 'box-1', path: '/work/a.pdf' });
  assert.deepEqual([r.res.status, r.res.headers, r.res.text], [200, { 'content-type': 'application/octet-stream', ...FILE_HEAD }, '%PDF-1.7']);
});

// A runner (or a proxy before it) that compresses the file: fetch hands the body on decoded, longer than the length the
// runner gave, so that length would not be true of what goes to the caller, and the caller would take the answer as
// broken. The file goes without a length then, whole.
test('a file the runner sends compressed goes on decoded and whole, without the length of the compressed body', async () => {
  for (const encoding of ['gzip', 'br', 'deflate']) {
    const { post } = setup({ answer: { status: 200, type: 'application/octet-stream', length: '4', encoding, chunks: ['a whole file, ', 'decoded'] } });
    const r = await post('file', { box: 'box-1', path: '/work/big.bin' });
    assert.deepEqual([r.res.status, r.res.headers, r.res.text, r.res.writableEnded], [200, { 'content-type': 'application/octet-stream', ...FILE_HEAD }, 'a whole file, decoded', true], encoding);
  }
});

test('a file the runner breaks off in the middle breaks off the answer too, never ending it as a whole file', async () => {
  const { post, recorded } = setup({ answer: { status: 200, type: 'application/octet-stream', length: '12', chunks: ['abc', 'def', new TypeError('terminated')] } });
  const r = await post('file', { box: 'box-1', path: '/work/big.bin' });
  assert.deepEqual([r.res.status, r.res.pieces.map(String), r.res.destroyed, r.res.writableEnded], [200, ['abc', 'def'], true, false]);
  assert.equal(r.status, undefined, 'no answer of its own after the file began'); assert.deepEqual(recorded, []);
});

test('a caller who leaves in the middle of a file stops the runner, and nothing more is written', async () => {
  const { post } = setup({ answer: { status: 200, type: 'application/octet-stream', length: '9', chunks: ['abc', 'def', 'ghi'] } });
  const res = streamRes(); res.full = true;
  const going = post('file', { box: 'box-1', path: '/work/big.bin' }, { res });
  await settled(); res.emit('close'); await going;
  assert.deepEqual([res.pieces.map(String), res.writableEnded], [['abc'], false]);
});

test('a file the runner refuses is read whole and passed on as it is', async () => {
  for (const answer of [{ status: 404, type: 'application/json', body: '{"error":"not found"}' }, { status: 413, body: '{"error":"This file is 60 MB, more than the 50 MB that can be fetched from the sandbox."}' }]) {
    const { post, s } = setup({ answer: { ...answer, length: String(answer.body.length) } });
    const r = await post('file', { box: 'box-1', path: '/work/x' });
    assert.deepEqual([r.res.status, r.res.headers, r.res.text, s.wholeReads], [answer.status, { 'content-type': 'application/json', ...FILE_HEAD }, answer.body, 1]);
  }
});

test('commands and stops are written in the log of the user, with what was sent and what came back', async () => {
  const { post, recorded } = setup({ answer: { status: 200, type: 'application/json', body: '{"exit":3}' } });
  await post('run', { session: 'chat-1', command: 'false' });
  await post('stop', { box: 'box-1' });
  await post('file', { box: 'box-1', path: '/x' }); await post('log', { box: 'box-1' }); await post('status', {});
  assert.equal(recorded.length, 2);
  assert.deepEqual(recorded[0].slice(0, 4), ['/data/users/0123abcd', 'run', { owner: '0123abcd', session: 'chat-1', command: 'false', timeout: 60, internet: false, files: [], env: undefined, gen: undefined, has: 0 }, 200]);
  assert.equal(recorded[0][4].toString(), '{"exit":3}');
  assert.deepEqual(recorded[1].slice(0, 4), ['/data/users/0123abcd', 'stop', { owner: '0123abcd', box: 'box-1', env: undefined, wipe: false }, 200]);
});

test('without a runner the sandbox says it is not installed, before anything is read', async () => {
  for (const off of [{ runnerUrl: '' }, { runnerToken: '' }]) {
    const { post, sent, limit } = setup(off);
    const r = await post('run', Object.assign(new Error('bad json'), { code: 400 }));
    assert.equal(r.status, 503); assert.deepEqual(r.body, { error: 'The sandbox is not installed on the server. Run install.sh again.' });
    assert.equal(r.bodyReads, 0); assert.equal(sent.length, 0); assert.deepEqual(limit.asked, []);
  }
});

// What Node's fetch throws: a request that never reached the runner names why in the code of its cause (the connection
// was refused, there is no such host, no route to it, it could not be made in time); one the runner took and then
// dropped says only that the other side closed (UND_ERR_SOCKET), as does an answer that broke off while it was read.
const failed = (code, message = 'fetch failed') => Object.assign(new TypeError(message), { cause: Object.assign(new Error(code), { code }) });
const NEVER = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];
const UNREACHABLE = { error: 'The sandbox service is not reachable.' };
// On purpose since IMPROVE1: a failure that shows it never reached the runner, not any failure, is this 502.
test('a runner that cannot be reached is a 502, and nothing is logged', async () => {
  for (const code of NEVER) for (const e of [failed(code), Object.assign(new Error('connect ' + code), { code })]) {
    const { post, recorded } = setup({ answer: e });
    const r = await post('run', { session: 'chat-1', command: 'ls' });
    assert.deepEqual([r.status, r.body, recorded], [502, UNREACHABLE, []], code);
  }
  // A runner address on a port that fetch refuses to use (its list of bad ports: 6000, 5060, 6665 to 6669 and more):
  // fetch fails before any connection is made, with a cause that says so and has no code. Nothing was ever sent.
  for (const e of [Object.assign(new TypeError('fetch failed'), { cause: new Error('bad port') })]) {
    const { post, recorded } = setup({ answer: e });
    const r = await post('run', { session: 'chat-1', command: 'ls' });
    assert.deepEqual([r.status, r.body, recorded], [502, UNREACHABLE, []], 'bad port');
  }
});

// The runner took the command and its connection broke before the answer came (the runner restarted in the middle of a
// command, say): the command may have run, at least in part. As for a time-out, the log keeps a line and the page hears
// lost, so that it says the command may have run, not that it could not run (web/app/sandbox/tool.js).
const LOST = { error: 'The sandbox stopped answering while it ran the command, so the command may have run in part.', lost: true };
test('a command whose runner connection breaks after it took the command, or while it answers, may have run: a 502 with lost, and a line in the log', async () => {
  for (const answer of [failed('UND_ERR_SOCKET'), new TypeError('fetch failed'), { status: 200, type: 'application/json', chunks: ['{"exit":0,"std', failed('UND_ERR_SOCKET', 'terminated')] }]) {
    const { post, recorded } = setup({ answer });
    const r = await post('run', { session: 'chat-1', command: 'echo once >> log.txt' });
    assert.deepEqual([r.status, r.body], [502, LOST]);
    assert.equal(recorded.length, 1);
    assert.deepEqual(recorded[0].slice(0, 2), ['/data/users/0123abcd', 'run']); assert.equal(recorded[0][2].command, 'echo once >> log.txt'); assert.equal(recorded[0][3], 502);
    assert.equal(recorded[0][4].toString(), '{"error":"no answer from the sandbox; it may have run in part"}');
  }
});

test('any other request the runner drops keeps the 502 of a runner that cannot be reached, and nothing is logged', async () => {
  for (const what of ['stop', 'status', 'log', 'file']) {
    const { post, recorded } = setup({ answer: failed('UND_ERR_SOCKET') });
    const r = await post(what, { box: 'box-1' });
    assert.deepEqual([r.status, r.body, recorded], [502, UNREACHABLE, []], what);
  }
});

// The runner took the command and did not answer in time: it may have run, at least in part. The log says so, and so
// does the answer, with lost: the page then marks the command as one that may have run (sandbox/tool.js), not as one
// that could not run. Other requests that time out are a 502, as a runner that cannot be reached.
test('a command the runner does not answer in time is a 504 that says it may have run, and it is logged', async () => {
  const late = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  const { post, recorded } = setup({ answer: late });
  const r = await post('run', { session: 'chat-1', command: 'sleep 200' });
  assert.equal(r.status, 504); assert.deepEqual(r.body, { error: 'The sandbox did not answer within 110 seconds, so the command may have run in part.', lost: true });
  assert.equal(recorded.length, 1);
  assert.deepEqual(recorded[0].slice(0, 2), ['/data/users/0123abcd', 'run']); assert.equal(recorded[0][2].command, 'sleep 200'); assert.equal(recorded[0][3], 504);
  assert.equal(recorded[0][4].toString(), '{"error":"no answer within 110 seconds; it may have run in part"}');
  const status = setup({ answer: late });
  const st = await status.post('status', {}); assert.deepEqual(status.recorded, [], 'what is not logged anyway is not logged now either');
  assert.deepEqual([st.status, st.body], [502, { error: 'The sandbox service is not reachable.' }]);
  const stop = setup({ answer: late }), sr = await stop.post('stop', { box: 'box-1' });
  assert.deepEqual([sr.status, sr.body], [502, { error: 'The sandbox service is not reachable.' }], 'a stop that is not answered is no command that may have run');
});

test('when the caller gives up on a command, the runner is told, and the log says it was cancelled', async () => {
  const { post, recorded, hold, sent } = setup(); hold();
  const res = fakeRes(), going = post('run', { session: 'chat-1', command: 'sleep 60' }, { res });
  await settled(); assert.equal(sent.length, 1);
  res.emit('close');                                               // the browser closed the connection
  const r = await going;
  assert.equal(r.status, undefined); assert.equal(res.status, null);      // nobody is left to answer
  assert.equal(recorded.length, 1);
  assert.deepEqual(recorded[0].slice(0, 2), ['/data/users/0123abcd', 'run']); assert.equal(recorded[0][3], 499);
  assert.equal(recorded[0][4].toString(), '{"error":"cancelled before it ended"}');
});

test('a caller who gives up on anything else is not logged', async () => {
  for (const what of ['stop', 'file', 'log', 'status']) {
    const { post, recorded, hold } = setup(); hold();
    const res = fakeRes(), going = post(what, { box: 'box-1' }, { res });
    await settled(); res.emit('close'); await going;
    assert.deepEqual(recorded, [], what); assert.equal(res.status, null);
  }
});

test('a connection that closes after the answer went out changes nothing', async () => {
  const { post, recorded } = setup();
  const r = await post('run', { session: 'chat-1', command: 'ls' });
  r.res.emit('close');
  assert.equal(recorded.length, 1); assert.equal(recorded[0][3], 200);
});

test('the routes are the kinds of request, nothing else', async () => {
  const { post, sandbox } = setup();
  for (const what of ['run', 'file', 'log', 'stop', 'status']) assert.equal((await post(what, { session: 'chat-1' })).found, true, what);
  for (const what of ['audit', 'constructor', 'run/', 'RUN', 'exec', '']) assert.equal((await post(what, {})).found, false, what);
  assert.equal((await call(sandbox, 'GET', '/sandbox/status', { account })).found, false);
});
