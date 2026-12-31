'use strict';
// Files of the sandbox as the page fetches them (POST /api/sandbox/file), through an API in a process of its own
// (test/helpers/api-proc.js) and a pretend runner here that sends what each test tells it to. A file can be 50 MB
// (runner/lib/files.js) and several can be fetched at once, so the API passes it on as it comes, piece by piece: it
// never holds it whole, the first bytes reach the page before the runner has sent its last, and a file the runner
// breaks off is broken off for the page too, never ended as if it were whole. No Docker, no runner of the server.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startApi, canMeasure, peakDuring } = require('../../test/helpers/api-proc');

const MB = 1024 * 1024;
let runner, api, sends = null;      // sends(req, res): how the runner answers a request for a file
before(async () => {
  runner = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url === '/file' && sends) return sends(req, res);
      res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true,"features":[]}');
    });
  });
  await new Promise(r => runner.listen(0, '127.0.0.1', r));
  api = await startApi({ env: { DEV_EMAIL: 'owner@example.test', RUNNER_URL: 'http://127.0.0.1:' + runner.address().port, RUNNER_TOKEN: 'pretend-runner-' + process.pid } });
});
after(async () => { if (api) await api.stop(); if (runner) { runner.closeAllConnections(); await new Promise(r => runner.close(r)); } });

const fetchFile = (ms = 30000) => fetch(api.url + '/api/sandbox/file', { method: 'POST', signal: AbortSignal.timeout(ms), headers: { 'content-type': 'application/json', 'x-sleutel': '1' },
  body: JSON.stringify({ box: 'sbx-0123456789abcdef0123', path: 'out/big.bin' }) });
// Sends size bytes in pieces of a MB, waiting for the API to take each, as the runner does (it streams from the sandbox).
const fileOf = size => (req, res) => {
  const piece = Buffer.alloc(MB, 0x61); let n = 0;
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': size });
  const more = () => { while (n < size / MB) { n++; if (!res.write(piece)) return res.once('drain', more); } res.end(); };
  more();
};
const readAll = async r => { let got = 0; for await (const c of r.body) got += c.length; return got; };

test('four downloads of 48 MB at once grow the API by less than 100 MB', async t => {
  if (!canMeasure(api.pid)) return t.skip('this machine does not let a test read the memory of a process');
  sends = fileOf(48 * MB);
  try {
    const one = async () => { const r = await fetchFile(); assert.equal(r.status, 200); return readAll(r); };
    const m = await peakDuring(api, () => Promise.all([one(), one(), one(), one()]));
    assert.deepEqual(m.result, [48 * MB, 48 * MB, 48 * MB, 48 * MB]);
    assert.ok(m.grew < 100 * MB, `the API grew by ${Math.round(m.grew / MB)} MB for four downloads of 48 MB`);      // 450 MB when it held each whole
  } finally { sends = null; }
});

test('the first bytes of a file reach the page before the runner has sent its last', async () => {
  let go; const held = new Promise(r => (go = r));
  sends = async (req, res) => { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': 2 * MB }); res.write(Buffer.alloc(MB, 1)); await held; res.end(Buffer.alloc(MB, 2)); };
  try {
    // An API that read the whole file first never answers while the runner holds its last MB back.
    const r = await fetchFile(5000).catch(e => { throw new Error(`no answer within 5 seconds while the runner held its last MB back (${e.name})`); });
    assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('content-length'), r.headers.get('content-disposition')], [200, 'application/octet-stream', String(2 * MB), 'attachment']);
    const reader = r.body.getReader(), first = await reader.read();
    assert.ok(first.value && first.value.length > 0 && first.value[0] === 1, 'a piece of the first MB came');
    go();
    let got = first.value.length; for (let x = await reader.read(); !x.done; x = await reader.read()) got += x.value.length;
    assert.equal(got, 2 * MB);
  } finally { go(); sends = null; }
});

test('a file the runner breaks off in the middle ends the download with an error, never as a whole file of fewer bytes', async () => {
  sends = (req, res) => { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': 8 * MB }); res.write(Buffer.alloc(MB, 1), () => setTimeout(() => req.socket.destroy(), 50)); };
  try {
    const r = await fetchFile();
    // The API began the answer before the runner broke off (it passes the file on as it comes): reading it fails. An API
    // that read it whole first (05d7843) answered 502 instead, which is no file either.
    if (r.status !== 200) assert.equal(r.status, 502);
    else { let got = 0; await assert.rejects((async () => { for await (const c of r.body) got += c.length; })()); assert.ok(got < 8 * MB, got); }
  } finally { sends = null; }
});

test('a file the runner does not have comes back as the runner said it', async () => {
  sends = (req, res) => { res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'not found' })); };
  try {
    const r = await fetchFile();
    assert.deepEqual([r.status, r.headers.get('content-type'), await r.json()], [404, 'application/json', { error: 'not found' }]);
  } finally { sends = null; }
  // and the API still serves the next one
  sends = fileOf(MB);
  try { const r = await fetchFile(); assert.equal(r.status, 200); assert.equal(await readAll(r), MB); } finally { sends = null; }
});
