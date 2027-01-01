'use strict';
// The Docker client (lib/docker.js), the one part every other test replaces by a fake: what it sends over the
// socket and how it reads what comes back. It talks to a pretend Docker here: a small server on a socket of its
// own, in a folder that is gone after the test. Never the Docker of this machine.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const createDocker = require('../../lib/docker');

// The path of a socket can be about a hundred characters at most, and the temp folder of a machine can be deeper
// than that. So this file works from inside one folder of its own and gives every socket a short name.
const BACK = process.cwd(), DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-docker-'));
process.chdir(DIR);
test.after(() => { process.chdir(BACK); fs.rmSync(DIR, { recursive: true, force: true }); });
let sockets = 0;

// One piece of output as Docker sends it when there is no terminal: which stream (1 out, 2 err), its length, the text.
const frame = (stream, text) => { const b = Buffer.from(text), h = Buffer.alloc(8); h[0] = stream; h.writeUInt32BE(b.length, 4); return Buffer.concat([h, b]); };

// Starts the pretend Docker. answers: 'METHOD /path' (without the version in front, and without what follows a
// question mark) -> [status, what to send] or a function of the request that gives that. programs: exec id ->
// what a program does when it is started: { refuse: [status, text] } or { frames: [...], hold: keep the output
// open afterwards, never: write nothing and do not end }.
// Gives { docker, exec, requests: every request as { method, url, headers, body }, started: exec id -> what the
// program got: { body, stdin } }.
async function pretend(t, { version = { ApiVersion: '1.45' }, answers = {}, programs = {}, DOCKER_MS } = {}) {
  const sock = `docker-${++sockets}.sock`, requests = [], started = {}, open = new Set();
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      const text = Buffer.concat(chunks).toString(), seen = { method: req.method, url: req.url, headers: req.headers, body: text ? JSON.parse(text) : undefined };
      requests.push(seen);
      const key = `${req.method} ${req.url.replace(/^\/v[\d.]+/, '').replace(/\?.*/, '')}`;
      let a = req.url === '/version' ? (Array.isArray(version) ? version.shift() : [200, version]) : answers[key];
      if (typeof a === 'function') a = await a(seen);
      if (!a) a = [404, { message: `the pretend Docker was not told what to answer to ${key}` }];
      const out = Buffer.isBuffer(a[1]) || typeof a[1] === 'string' ? a[1] : JSON.stringify(a[1]);
      res.writeHead(a[0], { 'content-type': 'application/json' }); res.end(out);
    });
  });
  // Starting a program takes the connection over: after the answer it carries what goes in and what comes out.
  server.on('upgrade', (req, socket, head) => {
    open.add(socket); socket.on('close', () => open.delete(socket)); socket.on('error', () => {});
    const id = /\/exec\/([^/]+)\/start$/.exec(req.url)[1], program = programs[id] || { frames: [] }, n = +req.headers['content-length'], got = [head];
    requests.push({ method: req.method, url: req.url, headers: req.headers });
    if (program.refuse) return socket.end(`HTTP/1.1 ${program.refuse[0]} Refused\r\nContent-Type: application/json\r\n\r\n${program.refuse[1]}`);
    socket.write('HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n');
    socket.on('data', d => got.push(d));
    socket.on('end', () => {                                           // the client has sent all that goes in
      const all = Buffer.concat(got); started[id] = { body: JSON.parse(all.subarray(0, n).toString()), stdin: all.subarray(n).toString() };
      if (program.never) return;
      for (const f of program.frames || []) socket.write(f);
      if (!program.hold) socket.end();
    });
  });
  await new Promise(done => server.listen(sock, done));
  t.after(() => new Promise(done => { for (const s of open) s.destroy(); server.closeAllConnections(); server.close(done); }));
  return { ...createDocker({ SOCK: sock, ...(DOCKER_MS ? { DOCKER_MS } : {}) }), requests, started, sock };
}
const asked = r => r.requests.map(q => `${q.method} ${q.url}`);

/* ---------------- one request ---------------- */

test('the client asks once which version of its language Docker speaks, and puts it in front of every path', async t => {
  const r = await pretend(t, { answers: { 'GET /containers/json': [200, [{ Id: 'abc' }]], 'GET /info': [200, { MemTotal: 1 }] } });
  assert.deepEqual(await r.docker('GET', '/containers/json?all=1&filters=%7B%22label%22%3A%5B%22a%3Db%22%5D%7D'), [{ Id: 'abc' }]);
  assert.deepEqual(await r.docker('GET', '/info'), { MemTotal: 1 });
  assert.deepEqual(asked(r), ['GET /version', 'GET /v1.45/containers/json?all=1&filters=%7B%22label%22%3A%5B%22a%3Db%22%5D%7D', 'GET /v1.45/info']);
  assert.equal(r.requests[1].headers.host, 'docker');
});

test('a Docker that does not say which version it speaks, or says it oddly, is spoken to in 1.41', async t => {
  for (const version of [{}, { ApiVersion: 'latest' }, { ApiVersion: '1.45.2' }, { ApiVersion: 145 }]) {
    const r = await pretend(t, { version, answers: { 'GET /info': [200, {}] } });
    await r.docker('GET', '/info');
    assert.equal(asked(r)[1], 'GET /v1.41/info', JSON.stringify(version));
  }
});

test('when the version cannot be asked, the request fails, and the next request asks again', async t => {
  const r = await pretend(t, { version: [[500, { message: 'Docker is starting' }], [200, { ApiVersion: '1.44' }]], answers: { 'GET /info': [200, { ok: 1 }] } });
  await assert.rejects(r.docker('GET', '/info'), { status: 500, message: 'docker GET /version: 500 {"message":"Docker is starting"}' });
  assert.deepEqual(await r.docker('GET', '/info'), { ok: 1 });
  assert.deepEqual(asked(r), ['GET /version', 'GET /version', 'GET /v1.44/info']);
});

test('what is sent along goes as JSON with its length; a request without anything says nothing about a body', async t => {
  const r = await pretend(t, { answers: { 'POST /containers/create': [201, { Id: 'new' }], 'POST /containers/abc/start': [204, ''] } });
  assert.deepEqual(await r.docker('POST', '/containers/create?name=sbx-1', { Image: 'sleutel-sandbox', Labels: { 'sleutel.owner': 'ann' }, Cmd: ['sleep', 'ünïcode ✓'] }), { Id: 'new' });
  assert.deepEqual(await r.docker('POST', '/containers/abc/start'), {}, 'an answer without a body is an empty object');
  const [, create, start] = r.requests, sent = JSON.stringify({ Image: 'sleutel-sandbox', Labels: { 'sleutel.owner': 'ann' }, Cmd: ['sleep', 'ünïcode ✓'] });
  assert.deepEqual([create.body, create.headers['content-type'], create.headers['content-length']], [JSON.parse(sent), 'application/json', String(Buffer.byteLength(sent))]);
  assert.deepEqual(['content-type' in start.headers, start.body], [false, undefined]);
  const empty = await pretend(t, { answers: { 'POST /volumes/create': [201, {}] } });
  await empty.docker('POST', '/volumes/create', {});
  assert.deepEqual(empty.requests[1].body, {}, 'an empty object is something to send');
});

test('an answer that is not JSON is an empty object, unless the bytes themselves are asked for', async t => {
  const logs = Buffer.concat([frame(1, 'Reading package lists\n'), frame(2, 'E: not found\n')]);
  const r = await pretend(t, { answers: { 'GET /containers/abc/logs': [200, logs], 'POST /containers/abc/wait': [200, 'OK'] } });
  assert.deepEqual(await r.docker('POST', '/containers/abc/wait'), {});
  const bytes = await r.docker('GET', '/containers/abc/logs?stdout=1&stderr=1', undefined, true);
  assert.deepEqual(bytes, logs);
  assert.equal(createDocker.unframe(bytes), 'Reading package lists\nE: not found\n');
});

test('when Docker refuses, the error says what was asked and what Docker said, and carries its status', async t => {
  const r = await pretend(t, { answers: { 'GET /containers/sbx-1/json': [404, { message: 'No such container: sbx-1' }], 'POST /containers/create': [500, 'x'.repeat(1000)],
    'DELETE /volumes/v1': [409, { message: 'volume is in use' }] } });
  await assert.rejects(r.docker('GET', '/containers/sbx-1/json'), { status: 404, message: 'docker GET /v1.45/containers/sbx-1/json: 404 {"message":"No such container: sbx-1"}' });
  await assert.rejects(r.docker('POST', '/containers/create?name=sbx-1&secret=1', {}), { status: 500, message: 'docker POST /v1.45/containers/create: 500 ' + 'x'.repeat(300) }, 'no query and at most 300 characters of the answer');
  await assert.rejects(r.docker('DELETE', '/volumes/v1'), { status: 409 });
  await assert.rejects(r.docker('DELETE', '/volumes/v1', undefined, true), { status: 409 }, 'also when the bytes were asked for');
});

test('a thing that is not there can count as nothing; every other refusal stays an error', async t => {
  const r = await pretend(t, { answers: { 'GET /containers/sbx-1/json': [404, {}], 'GET /containers/sbx-2/json': [500, {}] } });
  assert.equal(await r.docker('GET', '/containers/sbx-1/json').catch(createDocker.gone), null);
  await assert.rejects(r.docker('GET', '/containers/sbx-2/json').catch(createDocker.gone), { status: 500 });
  assert.throws(() => createDocker.gone(new Error('connect ENOENT')), /ENOENT/);
});

test('without a Docker on the socket, a request fails with what the system says', async () => {
  const { docker, exec } = createDocker({ SOCK: 'nothing-here.sock' });
  await assert.rejects(docker('GET', '/info'), { code: 'ENOENT' });
  await assert.rejects(exec('abc', { Cmd: ['ls'] }), { code: 'ENOENT' });
});

test('a log without a terminal is pieces with a header of eight bytes; the text is what is left without the headers', () => {
  const { unframe } = createDocker;
  assert.equal(unframe(Buffer.concat([frame(1, 'one\n'), frame(2, 'twö\n'), frame(1, '')])), 'one\ntwö\n');
  assert.equal(unframe(Buffer.alloc(0)), '');
  assert.equal(unframe(Buffer.concat([frame(1, 'whole'), Buffer.from([1, 0, 0])])), 'whole', 'half a header at the end is not text');
  assert.equal(unframe(frame(1, 'cut off').subarray(0, 11)), 'cut', 'a piece that was cut short gives what there is');
});

/* ---------------- running a program ---------------- */

const WHAT = { Cmd: ['sh', '-c', 'echo hi'], User: '1000:1000', WorkingDir: '/workspace', Env: ['HOME=/home/sandbox'] };
const made = id => ({ 'POST /containers/sbx-1/exec': [201, { Id: id }] });

test('a program: made, started on a connection of its own, its two kinds of output kept apart, and its exit code asked afterwards', async t => {
  const r = await pretend(t, { answers: { ...made('e1'), 'GET /exec/e1/json': [200, { Running: false, ExitCode: 3, Pid: 77 }] },
    programs: { e1: { frames: [frame(1, 'out 1\n'), frame(2, 'err 1\n'), frame(1, 'out 2\n')] } } });
  const got = await r.exec('sbx-1', WHAT);
  assert.deepEqual({ ...got, stdout: got.stdout.toString(), stderr: got.stderr.toString() }, { stdout: 'out 1\nout 2\n', stderr: 'err 1\n', cut: false, late: false, exit: 3 });
  assert.deepEqual(asked(r), ['GET /version', 'POST /v1.45/containers/sbx-1/exec', 'POST /v1.45/exec/e1/start', 'GET /v1.45/exec/e1/json']);
  assert.deepEqual(r.requests[1].body, { AttachStdin: false, AttachStdout: true, AttachStderr: true, Tty: false, ...WHAT });
  assert.deepEqual([r.requests[2].headers.upgrade, r.requests[2].headers.host], ['tcp', 'docker']);
  assert.deepEqual(r.started.e1, { body: { Detach: false, Tty: false }, stdin: '' });
});

test('what goes into a program is sent after the start, and then the program is told that nothing more comes', async t => {
  const r = await pretend(t, { answers: { ...made('e2'), 'GET /exec/e2/json': [200, { ExitCode: 0 }] }, programs: { e2: { frames: [frame(1, 'ok')] } } });
  const got = await r.exec('sbx-1', { Cmd: ['cat'] }, { stdin: Buffer.from('a;b\n1;2\n') });
  assert.equal(got.stdout.toString(), 'ok');
  assert.equal(r.requests[1].body.AttachStdin, true);
  assert.equal(r.started.e2.stdin, 'a;b\n1;2\n');
});

test('of each kind of output only so much is kept, and the answer says that some was dropped', async t => {
  const r = await pretend(t, { answers: { ...made('e3'), 'GET /exec/e3/json': [200, { ExitCode: 0 }], ...{ 'POST /containers/sbx-2/exec': [201, { Id: 'e4' }], 'GET /exec/e4/json': [200, { ExitCode: 0 }] } },
    programs: { e3: { frames: [frame(1, '12345'), frame(2, 'abc'), frame(1, '67890'), frame(1, 'more'), frame(2, 'defgh')] }, e4: { frames: [frame(1, '1234'), frame(2, 'ab')] } } });
  const half = await pretend(t, { answers: { ...made('e3b'), 'GET /exec/e3b/json': [200, { ExitCode: 0 }] }, programs: { e3b: { frames: [frame(1, '12345'), frame(1, '67890')] } } });
  const last = await half.exec('sbx-1', WHAT, { limit: 8 });
  assert.deepEqual([last.stdout.toString(), last.cut], ['12345678', true], 'also when it is the last piece that did not fit');
  const got = await r.exec('sbx-1', WHAT, { limit: 8 });
  assert.deepEqual([got.stdout.toString(), got.stderr.toString(), got.cut], ['12345678', 'abcdefgh', true]);
  const fits = await r.exec('sbx-2', WHAT, { limit: 4 });
  assert.deepEqual([fits.stdout.toString(), fits.stderr.toString(), fits.cut], ['1234', 'ab', false], 'exactly as much as may be kept is not cut');
});

test('a program that is only started is not waited for, and nothing of it is read', async t => {
  const r = await pretend(t, { answers: { ...made('e5'), 'POST /exec/e5/start': [200, ''] } });
  const got = await r.exec('sbx-1', WHAT, { detach: true, stdin: Buffer.from('ignored') });
  assert.deepEqual(got, { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exit: 0 });
  assert.deepEqual(asked(r), ['GET /version', 'POST /v1.45/containers/sbx-1/exec', 'POST /v1.45/exec/e5/start']);
  assert.deepEqual([r.requests[1].body, r.requests[2].body], [{ AttachStdin: false, AttachStdout: false, AttachStderr: false, Tty: false, ...WHAT }, { Detach: true, Tty: false }]);
});

test('a program that Docker will not make or start is an error', async t => {
  const r = await pretend(t, { answers: { 'POST /containers/sbx-1/exec': [409, { message: 'Container sbx-1 is not running' }], 'POST /containers/sbx-2/exec': [201, { Id: 'e6' }] },
    programs: { e6: { refuse: [500, '{"message":"cannot start"}'] } } });
  await assert.rejects(r.exec('sbx-1', WHAT), { status: 409 });
  await assert.rejects(r.exec('sbx-2', WHAT), e => { assert.match(e.message, /^exec start failed 500 HTTP\/1\.1 500 Refused/); assert.equal(e.status, undefined); return true; });
});

test('a program that takes longer than it may is left; the answer says so, with what it wrote until then', async t => {
  const r = await pretend(t, { answers: { ...made('e7'), 'GET /exec/e7/json': [200, { Running: true, ExitCode: null, Pid: 5 }] }, programs: { e7: { frames: [frame(1, 'started\n')], hold: true } } });
  const got = await r.exec('sbx-1', WHAT, { timeoutMs: 400 });
  assert.deepEqual([got.stdout.toString(), got.late, got.exit], ['started\n', true, null]);
  const silent = await pretend(t, { answers: { ...made('e8'), 'GET /exec/e8/json': [500, {}] }, programs: { e8: { never: true } } });
  // Since IMPROVE3 making the program waits for Docker no longer than the program may take, so the limit leaves the
  // pretend Docker the time it needs to answer on a busy machine.
  assert.deepEqual(await silent.exec('sbx-1', WHAT, { timeoutMs: 300 }), { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), cut: false, late: true, exit: undefined }, 'when its exit code cannot be asked either, there is none');
});

// A file on its way to the one who asked goes through the runner piece by piece, so it never needs its size in memory.
test('the output of a program can go straight into a stream, at the pace of that stream, without being kept', async t => {
  const big = Buffer.alloc(300000, 'x'), parts = [frame(1, 'head\n'), frame(2, 'warning\n'), frame(1, big), frame(1, 'tail\n')];
  const r = await pretend(t, { answers: { ...made('s1'), 'GET /exec/s1/json': [200, { Running: false, ExitCode: 0, Pid: 3 }] }, programs: { s1: { frames: parts } } });
  const sink = new PassThrough({ highWaterMark: 1024 }), got = [];
  // A slow reader: the program has long ended when it starts, and what the program wrote must still all come.
  const reading = (async () => { await new Promise(done => setTimeout(done, 1500)); for await (const c of sink) got.push(c); })();
  const answer = await r.exec('sbx-1', WHAT, { stdout: sink });
  sink.end(); await reading;
  assert.equal(Buffer.concat(got).toString(), 'head\n' + big.toString() + 'tail\n');
  assert.deepEqual({ ...answer, stdout: answer.stdout.toString(), stderr: answer.stderr.toString() }, { stdout: '', stderr: 'warning\n', cut: false, late: false, exit: 0, sent: 300010 });
});

test('when the stream that takes the output goes away, the output is not read any longer', async t => {
  const r = await pretend(t, { answers: { ...made('s2'), 'GET /exec/s2/json': [200, { Running: true, ExitCode: null, Pid: 4 }] }, programs: { s2: { frames: [frame(1, 'first')], hold: true } } });
  const sink = new PassThrough(); sink.once('data', () => sink.destroy());
  const t0 = Date.now(), answer = await r.exec('sbx-1', WHAT, { stdout: sink, timeoutMs: 20000 });
  assert.deepEqual([answer.sent, answer.late], [5, false]);
  assert.ok(Date.now() - t0 < 5000, 'at once, not after the twenty seconds it was given');
});

test('a program that ended while something it started keeps its output open is not waited for any longer', async t => {
  const r = await pretend(t, { answers: { ...made('e9'), 'GET /exec/e9/json': [200, { Running: false, ExitCode: 0, Pid: 9 }] }, programs: { e9: { frames: [frame(1, 'server started\n')], hold: true } } });
  const t0 = Date.now(), got = await r.exec('sbx-1', WHAT, { timeoutMs: 20000 });
  assert.deepEqual([got.stdout.toString(), got.late, got.exit], ['server started\n', false, 0]);
  assert.ok(Date.now() - t0 < 5000, 'about a second, not the twenty it was given');
});

/* ---------------- a Docker that takes a request and never answers ---------------- */

// A Docker that is busy or stuck takes a request and sends nothing back. A call that gets no byte for DOCKER_MS (a
// minute, DOCKER_TIMEOUT_S) ends with an error of status 504, so that no command, and no place of a chat in the line of
// its sandbox, is held for good. A slow call (the /commit of an image, /system/df) is given a time of its own.
const hang = () => new Promise(() => {});
const pause = ms => new Promise(done => setTimeout(done, ms));
const timed = async p => { const t0 = Date.now(); const e = await p.then(() => null, x => x); return { e, ms: Date.now() - t0 }; };

test('a request that Docker takes and never answers ends after DOCKER_MS with status 504', async t => {
  const r = await pretend(t, { DOCKER_MS: 2000, answers: { 'GET /info': hang } });
  const { e, ms } = await timed(r.docker('GET', '/info'));
  assert.deepEqual([e && e.status, e && e.message], [504, 'Docker did not answer within 2 seconds']);
  assert.ok(ms >= 1900 && ms < 3500, `after about two seconds, not after ${ms} ms`);
});

test('an answer that comes in time is read as before, also one that takes longer than DOCKER_MS in all but keeps coming', async t => {
  const r = await pretend(t, { DOCKER_MS: 1000, answers: { 'GET /info': async () => { await pause(600); return [200, { MemTotal: 7 }]; } } });
  assert.deepEqual(await r.docker('GET', '/info'), { MemTotal: 7 });
  // An answer that comes in pieces, the last one two seconds after the request: no piece is a second late.
  const sock = `docker-${++sockets}.sock`;
  const server = http.createServer(async (req, res) => {
    if (req.url === '/version') return res.end(JSON.stringify({ ApiVersion: '1.45' }));
    res.writeHead(200, { 'content-type': 'application/json' });
    for (const piece of ['[{"Id":', '"a"},', '{"Id":', '"b"}]']) { res.write(piece); await pause(500); }
    res.end();
  });
  await new Promise(done => server.listen(sock, done));
  t.after(() => new Promise(done => { server.closeAllConnections(); server.close(done); }));
  const slow = createDocker({ SOCK: sock, DOCKER_MS: 1000 });
  assert.deepEqual(await slow.docker('GET', '/containers/json'), [{ Id: 'a' }, { Id: 'b' }]);
});

test('a slow call can be given a time of its own', async t => {
  const r = await pretend(t, { DOCKER_MS: 1000, answers: { 'POST /commit': async () => { await pause(1500); return [201, { Id: 'sha256:made' }]; } } });
  assert.deepEqual(await r.docker('POST', '/commit?container=sbx-build-1&repo=x&tag=y', {}, false, { ms: 3000 }), { Id: 'sha256:made' });
  const { e } = await timed(r.docker('POST', '/commit?container=sbx-build-1&repo=x&tag=y', {}));
  assert.deepEqual([e && e.status, e && e.message], [504, 'Docker did not answer within 1 second'], 'without it, the time of every call');
});

test('a command with a time limit of a second never waits longer for a Docker that takes the request and never answers', async t => {
  const r = await pretend(t, { answers: { 'POST /containers/sbx-1/exec': hang } });       // DOCKER_MS is its minute
  const { e, ms } = await timed(r.exec('sbx-1', { Cmd: ['true'] }, { timeoutMs: 1000 }));
  assert.equal(e && e.status, 504);
  assert.ok(ms < 3000, `within three seconds, not after ${ms} ms`);
});

test('when Docker does not answer what became of a program that ran, its output is kept and it has no exit code', async t => {
  const r = await pretend(t, { answers: { ...made('h1'), 'GET /exec/h1/json': hang }, programs: { h1: { frames: [frame(1, 'done\n')] } } });
  const t0 = Date.now(), got = await r.exec('sbx-1', WHAT, { timeoutMs: 1000 });
  assert.deepEqual([got.stdout.toString(), got.late, got.exit], ['done\n', false, undefined]);
  assert.ok(Date.now() - t0 < 3000, 'within the time of the command');
});

// The whole way of a command (run.js in its line, queue.js) with this client: Docker never made the program, so it did
// not run, and the answer says so; the next command of the same chat gets its turn.
test('a run whose command Docker never made answers that it did not run, and the next command of its chat gets its turn', async t => {
  const createRun = require('../../lib/run'), createQueue = require('../../lib/queue'), createExec = require('../../lib/exec');
  const createNets = require('../../lib/nets'), createNotes = require('../../lib/notes'), { boxName } = require('../../lib/sandbox');
  const { fakeEgress, aSpec } = require('./fakes');
  const NOT_RUN = 'The sandbox computer did not answer in time (Docker is busy or stuck), so the command did not run. Try again in a moment.';
  const OWNER = 'aaaaaaaa1111', spec = aSpec(), name = boxName(OWNER, spec, 'chat-1');
  const r = await pretend(t, { DOCKER_MS: 1000, answers: { [`POST /containers/${name}/exec`]: hang, [`GET /containers/${name}/json`]: hang } });
  const { exec } = createExec({ dockerExec: r.exec }), notes = createNotes(), did = [];
  let ensure = async () => ({ name, gen: 'g1', up: 'u1' }), report = async () => null;
  const run = createRun({ exec, ensure: (...a) => ensure(...a), builtReady: async () => null, bootState: async () => ({ state: 'ok' }), waitBoot: async () => ({ state: 'ok' }),
    putFiles: async () => '', outFiles: async () => ({ files: [] }), diskReport: w => report(w), diskWhy: () => '', crowded: async () => { did.push('crowded'); return false; },
    sweep: async () => { did.push('sweep'); }, nets: createNets({ ALLOW_OPEN: true, NET: 'sleutel_sandbox', egress: fakeEgress() }), userEnv: () => [],
    disks: notes.disks, started: notes.started, lastUse: notes.lastUse, replaced: notes.replaced, clock: Date.now, randomHex: n => 'ab'.repeat(n) });
  const { queued } = createQueue({ sleep: pause });
  const b = { owner: OWNER, session: 'chat-1', command: 'echo hi', timeout: 30 };
  const t0 = Date.now();
  const first = queued(name, () => run({ ...b }, spec));
  const next = queued(name, async () => 'its turn came', { waitMs: 5000, late: () => 'Another command is still running in this sandbox.' });
  await assert.rejects(first, e => { assert.deepEqual([e.code, e.message], [504, NOT_RUN]); return true; });
  assert.equal(await next, 'its turn came');
  assert.ok(Date.now() - t0 < 4000, 'within a few seconds');
  assert.deepEqual(did, [], 'a sandbox that does not answer is not asked whether it is out of processes');
  // The same when its sandbox could not be made or started in time.
  ensure = () => r.docker('GET', `/containers/${name}/json`);
  await assert.rejects(run({ ...b }, spec), e => { assert.deepEqual([e.code, e.message], [504, NOT_RUN]); return true; });
  // Once the command ran, a Docker that stops answering is no proof that it did not: that error goes on as it was.
  ensure = async () => ({ name, gen: 'g1', up: 'u1' });
  const ran = await pretend(t, { DOCKER_MS: 1000, answers: { ...made('r1'), 'GET /exec/r1/json': [200, { ExitCode: 0 }] }, programs: { r1: { frames: [frame(1, 'hi\n')] } } });
  const late = Object.assign(new Error('Docker did not answer within 1 second'), { status: 504, code: 504 });
  notes.disks.set('sbx-1', { quota: 100, used: 1 }); report = async () => { throw late; };
  const run2 = createRun({ exec: createExec({ dockerExec: ran.exec }).exec, ensure: async () => ({ name: 'sbx-1', gen: 'g1', up: 'u1' }), builtReady: async () => null,
    bootState: async () => ({ state: 'ok' }), waitBoot: async () => ({ state: 'ok' }), putFiles: async () => '', outFiles: async () => ({ files: [] }), diskReport: w => report(w),
    diskWhy: () => '', crowded: async () => false, sweep: async () => {}, nets: createNets({ ALLOW_OPEN: true, NET: 'sleutel_sandbox', egress: fakeEgress() }), userEnv: () => [],
    disks: notes.disks, started: notes.started, lastUse: notes.lastUse, replaced: notes.replaced, clock: Date.now, randomHex: n => 'ab'.repeat(n) });
  await assert.rejects(run2({ ...b }, spec), e => { assert.equal(e, late); return true; });
});

/* ---------------- a Docker that breaks off, a run that asks once, a stop that is kept ---------------- */

// A pretend Docker on a bare socket, for answers that no http server sends: how(method, path, socket) writes what it
// likes (or nothing). /version is answered. Gives { sock, seen: 'METHOD /path' of every request after /version }.
async function bare(t, how) {
  const net = require('net'), sock = `docker-${++sockets}.sock`, seen = [], open = new Set();
  const server = net.createServer(s => {
    open.add(s); s.on('close', () => open.delete(s)); s.on('error', () => {});
    let buf = '';
    s.on('data', d => {
      buf += d; if (buf.indexOf('\r\n\r\n') < 0) return;
      const [, method, p] = /^(\S+) (\S+)/.exec(buf); buf = '';
      const ok = b => s.write(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(b)}\r\n\r\n${b}`);
      if (p === '/version') return ok('{"ApiVersion":"1.45"}');
      seen.push(`${method} ${p.replace(/^\/v[\d.]+/, '')}`);
      how(method, p.replace(/^\/v[\d.]+/, ''), s, ok);
    });
  });
  await new Promise(done => server.listen(sock, done));
  t.after(() => new Promise(done => { for (const s of open) s.destroy(); server.close(done); }));
  return { sock, seen };
}

// Docker restarts or crashes while it writes an answer: the connection closes after the head and part of the body.
// Nothing more comes on that socket, so the time limit cannot end the call: the break itself must, or the call (and a
// clean-up pass that waits for it, which every later pass joins) would wait for good.
test('an answer that Docker breaks off halfway ends the call at once, also one sent in chunks', async t => {
  const { sock } = await bare(t, (m, p, s) => {
    if (p.startsWith('/containers/cut/')) s.write('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 100\r\n\r\n{"half":');
    else s.write('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ntransfer-encoding: chunked\r\n\r\n5\r\n{"a":\r\n');
    setTimeout(() => s.destroy(), 50);
  });
  const { docker } = createDocker({ SOCK: sock, DOCKER_MS: 5000 });
  for (const what of ['/containers/cut/json', '/containers/chunked/json']) {
    const { e, ms } = await timed(Promise.race([docker('GET', what), pause(3000).then(() => 'still waiting')]));
    assert.ok(e, `${what}: the call ends with an error, not with ${e}`);
    assert.equal(e.status, 502, what);
    assert.ok(ms < 2000, `${what}: at once, not after ${ms} ms`);
  }
});

test('a clean-up pass whose list Docker broke off ends, and the next pass removes the idle sandbox', async t => {
  const createInventory = require('../../lib/inventory'), createCleanup = require('../../lib/cleanup');
  const idle = 'sbx-' + 'a'.repeat(20);
  let lists = 0;
  const { sock } = await bare(t, (m, p, s, ok) => {
    if (p.startsWith('/containers/json') && ++lists === 1) { s.write('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 500\r\n\r\n[{"Names":'); setTimeout(() => s.destroy(), 50); return; }
    if (p.startsWith('/containers/json')) return ok(JSON.stringify([{ Names: ['/' + idle], Labels: { 'sleutel.scope': 'chat' }, State: 'exited' }]));
    if (p.startsWith('/volumes')) return ok('{"Volumes":[]}');
    ok('{}');
  });
  const { docker, exec } = createDocker({ SOCK: sock, DOCKER_MS: 5000 });
  const { list, volumes } = createInventory({ docker });
  const removed = [], now = Date.UTC(2027, 0, 1, 12);
  const reap = createCleanup({ docker, exec, list, volumes, removeBox: async n => { removed.push(n); }, forget: () => {}, armDisk: async () => {}, tidySoftware: async () => {},
    egress: { names: () => [] }, busy: { has: () => false }, lastUse: new Map([[idle, now - 7200e3]]), idleMin: new Map(), disks: new Map(), usage: new Map(),
    making: new Set(), replaced: new Map(), IDLE_MIN: 30, JOB_MAX_MIN: 60, clock: () => now });
  const first = await Promise.race([reap().then(() => 'ended', () => 'failed'), pause(3000).then(() => 'still waiting')]);
  assert.equal(first, 'failed', 'the pass whose list broke off');
  await reap();
  assert.deepEqual(removed, [idle], 'the next pass did its work');
});

// A Docker that takes every request and never answers, at the first call of a run (boxes.js ensure asks for the
// sandbox's container). Its time-out carries 504 as the code of the error too, the way the runner's own refusals do:
// ensure then does not ask Docker a second time whether the container stopped under its hands, and the runner answers
// that the command did not run after one DOCKER_MS (a minute), before the API gives up at 110 seconds and the page says
// the command may have run.
test('a run whose sandbox Docker never answers asks Docker once and answers within about DOCKER_MS that it did not run', async t => {
  const createBoxes = require('../../lib/boxes'), createRun = require('../../lib/run'), createNotes = require('../../lib/notes');
  const { aSpec } = require('./fakes');
  const NOT_RUN = 'The sandbox computer did not answer in time (Docker is busy or stuck), so the command did not run. Try again in a moment.';
  const { sock, seen } = await bare(t, () => {});                   // nothing but /version is ever answered
  const DOCKER_MS = 1000, { docker, exec } = createDocker({ SOCK: sock, DOCKER_MS });
  const notes = createNotes(), spec = aSpec();
  const { ensure } = createBoxes({ docker, exec, list: async () => [], volumes: async () => [], memLimits: async () => ({ one: 1024, total: 8192 }),
    nets: new Map([[spec.net, { use: async () => {} }]]), stores: new Map([[spec.storage, { arm: async () => {}, make: async () => true, gen: async () => 'g' }]]),
    boxConfig: () => ({}), boot: async () => '', egress: { remove: () => {} }, busy: { has: () => false }, ...notes, MAX_PER_USER: 3, MEM: 1024, clock: Date.now });
  const run = createRun({ exec, ensure, builtReady: async () => null, bootState: async () => ({ state: 'ok' }), waitBoot: async () => ({ state: 'ok' }), putFiles: async () => '',
    outFiles: async () => ({ files: [] }), diskReport: async () => null, diskWhy: () => '', crowded: async () => false, sweep: async () => {}, nets: new Map([[spec.net, { refused: () => [] }]]),
    userEnv: () => [], disks: notes.disks, started: notes.started, lastUse: notes.lastUse, replaced: notes.replaced, clock: Date.now, randomHex: n => 'ab'.repeat(n) });
  const { e, ms } = await timed(run({ owner: 'aaaaaaaa1111', session: 'chat-1', command: 'echo hi', timeout: 30 }, spec));
  assert.deepEqual([e && e.code, e && e.message], [504, NOT_RUN]);
  assert.ok(ms < 1.6 * DOCKER_MS, `after one DOCKER_MS, not after ${ms} ms`);
  assert.equal(seen.filter(q => /^GET \/containers\/[^/]+\/json$/.test(q)).length, 1, 'Docker is asked about the container once');
});

// A stop (Delete environment with wipe, the sandboxes of a deleted chat) while Docker does not answer. The page keeps a
// stop that got no answer, a 502 or a 504, and sends it again when it can (web/app/sandbox/tool.js sendStop); a 500 it
// takes for a refusal and drops. So the runner answers such a stop 504, as the time-out of Docker says.
async function stopWith(t, how) {
  const createBoxes = require('../../lib/boxes'), createInventory = require('../../lib/inventory'), createRoutes = require('../../lib/routes');
  const createHttp = require('../../lib/http'), createNotes = require('../../lib/notes');
  const { sock } = await bare(t, how);
  const { docker, exec } = createDocker({ SOCK: sock, DOCKER_MS: 1000 });
  const { list, volumes } = createInventory({ docker }), notes = createNotes();
  const { stop } = createBoxes({ docker, exec, list, volumes, memLimits: async () => ({}), nets: new Map(), stores: new Map(), boxConfig: () => ({}), boot: async () => '',
    egress: { remove: () => {} }, busy: { has: () => false }, ...notes, MAX_PER_USER: 3, MEM: 1024, clock: Date.now });
  const routes = createRoutes({ status: async () => ({}), stop, readFile: async () => {}, bootLog: async () => ({}), normSpec: x => x, run: async () => ({}), queued: async (n, f) => f(), clock: Date.now });
  const web = http.createServer(createHttp({ TOKEN: 'runner-token-of-the-test', routes, log: () => {} }));
  await new Promise(done => web.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => { web.closeAllConnections(); web.close(done); }));
  const res = await fetch(`http://127.0.0.1:${web.address().port}/stop`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-runner-token': 'runner-token-of-the-test' },
    body: JSON.stringify({ owner: 'aaaaaaaa1111', env: 'e-test', wipe: true }), signal: AbortSignal.timeout(8000) });
  return { status: res.status, body: await res.json() };
}
test('a stop while Docker does not answer its lists is answered 504, so the page keeps it and sends it again', async t => {
  const r = await stopWith(t, () => {});
  assert.equal(r.status, 504);
  assert.equal(typeof r.body.error, 'string');
});
// Words for people: the page shows a refusal of 500 and more as the runner words it (Settings › Computer, Stop all).
test('a stop while Docker does not answer says so in words for people', { todo: 'runner/lib/http.js words a time-out of Docker (Lines for the merge, item 2)' }, async t => {
  const r = await stopWith(t, () => {});
  assert.deepEqual(r, { status: 504, body: { error: 'The sandbox computer did not answer in time (Docker is busy or stuck). Try again in a moment.' } });
});
const SHARED = 'sbx-aaaaaaaa1111-etest-000000';
test('a stop whose removals Docker does not answer is answered 504 too, not as done', { todo: 'boxes.js removeBox passes on a time-out of Docker (Lines for the merge, item 1)' }, async t => {
  const r = await stopWith(t, (m, p, s, ok) => {
    if (m === 'GET' && p.startsWith('/containers/json')) return ok(JSON.stringify([{ Names: ['/' + SHARED], Labels: { 'sleutel.env': 'e-test', 'sleutel.scope': 'shared', 'sleutel.owner': 'aaaaaaaa1111' } }]));
    if (m === 'GET' && p.startsWith('/volumes')) return ok(JSON.stringify({ Volumes: [{ Name: SHARED + '-ws', Labels: { 'sleutel.env': 'e-test', 'sleutel.scope': 'shared' } }] }));
  });                                                                 // a DELETE is never answered
  assert.equal(r.status, 504);
});

// The images of the server are kept for 30 seconds (images.js). A Docker that did not answer is not a server without its
// sandbox image: that would refuse every command for those 30 seconds with 'Run install.sh again', also once Docker is back.
test('a Docker that does not answer is not taken for a server without its sandbox image', { todo: 'runner/lib/images.js passes on a time-out of Docker (Lines for the merge, item 3)' }, async t => {
  const createImages = require('../../lib/images');
  const { sock } = await bare(t, () => {});
  const { docker } = createDocker({ SOCK: sock, DOCKER_MS: 1000 });
  const images = createImages({ docker, IMAGE: 'sleutel-sandbox', clock: Date.now });
  const { e, ms } = await timed(images());
  assert.deepEqual([e && e.status, e && e.code], [504, 504], 'the time-out, not a map in which the base image is missing');
  assert.ok(ms < 1600, `after one DOCKER_MS, not after ${ms} ms`);
});

// The time-out of Docker carries 504 as its code, as the runner's own refusals do, but it is no refusal of the runner's: an
// installation of extra software that it ends is written to the log of the server, and its log says that the software
// could not be installed, as for any other failure of Docker.
test('an installation that Docker did not answer in time is logged and said as a failed installation', { todo: 'runner/lib/software.js tells a time-out of Docker from its own refusals (Lines for the merge, item 5)' }, async () => {
  const createSoftware = require('../../lib/software');
  const { fakeClock, fakeDocker, fakeLog, settle, aSpec } = require('./fakes');
  const clock = fakeClock(), fake = fakeDocker({ clock }), log = fakeLog();
  fake.answer('POST', '/containers/create', Object.assign(new Error('Docker did not answer within 60 seconds'), { status: 504, code: 504 }));
  const software = createSoftware({ docker: fake, images: async () => new Map([['image-0', { key: 'image-0', print: 'p-base' }]]), memLimits: async () => ({ one: 4096, total: 9600 }), freeMb: () => 50000,
    NET: 'sleutel_sandbox', MAX_CPUS: 2, MAX_BUILT: 12, BUILD_MAX_MIN: 20, BUILT_KEEP_DAYS: 30, MIN_FREE: 5120, clock, sleep: async ms => clock.tick(ms), log, randomHex: n => 'ab'.repeat(n) });
  const hash = '1'.repeat(24), spec = aSpec({ id: 'tools', ref: `sleutel-sandbox-built:${hash}`, build: { apt: ['ffmpeg'], pip: [], npm: [], baseId: 'sha256:base', basePrint: 'p-base', hash } });
  const st = await software.builtReady(spec); await settle();
  assert.deepEqual([st.state, st.log], ['failed', '== The software could not be installed: Docker did not answer within 60 seconds']);
  assert.deepEqual(log.lines, ['build Docker did not answer within 60 seconds']);
});

// A limit that does not fit a timer of Node (2^31 - 1 ms, about 24.8 days: a huge DOCKER_TIMEOUT_S or BUILD_MAX_MIN)
// would print a warning at every call and be cut to a millisecond; the longest a call waits is that of a timer.
test('a time of its own longer than a timer holds waits for the answer without a warning', async t => {
  const warned = [], see = w => warned.push(w.name);
  process.on('warning', see); t.after(() => process.off('warning', see));
  const r = await pretend(t, { answers: { 'POST /commit': async () => { await pause(300); return [201, { Id: 'sha256:made' }]; } } });
  assert.deepEqual(await r.docker('POST', '/commit?container=sbx-build-1&repo=x&tag=y', {}, false, { ms: 99999 * 60000 }), { Id: 'sha256:made' });
  await pause(50);
  assert.deepEqual(warned, []);
});
