'use strict';
// Tests for the egress proxy. Run with: node --test runner/test/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { parseRule, matcher, privateIp, publicLookup, createProxy, target, REGISTRIES } = require('../egress');

const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
// After the test: stops the proxy it started, waits until it has ended, and only then removes its folder. A proxy that
// still runs writes into the folder while it is removed (ENOTEMPTY under load), and one left running keeps this file from
// ending.
function cleanUp(t, p, dir) {
  t.after(async () => {
    if (p.exitCode === null && p.signalCode === null) {
      const ended = new Promise(r => p.once('exit', r));
      p.kill(); await Promise.race([ended, new Promise(r => setTimeout(r, 5000))]);
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
}
// Sends raw bytes to the proxy and returns everything that comes back until the other side closes (or `until` matches).
function raw(port, text, until) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1'); let buf = '';
    s.on('connect', () => s.write(text));
    s.on('data', d => { buf += d; if (until && until.test(buf)) { s.destroy(); resolve(buf); } });
    s.on('close', () => resolve(buf)); s.on('error', reject);
    setTimeout(() => { s.destroy(); resolve(buf); }, 4000).unref();
  });
}
// Every name resolves to this machine, so the tests need no internet. The real lookup is tested on its own below.
const local = (host, opts, cb) => { if (typeof opts === 'function') { cb = opts; opts = {}; } return opts && opts.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4); };

test('host rules', () => {
  assert.deepStrictEqual(parseRule(' GitHub.com '), { host: 'github.com', sub: false, port: 0, text: 'github.com' });
  assert.deepStrictEqual(parseRule('*.Example.org.'), { host: 'example.org', sub: true, port: 0, text: '*.example.org' });
  assert.strictEqual(parseRule('https://api.example.com/v1/x').text, 'api.example.com');
  assert.strictEqual(parseRule('example.com:8443').port, 8443);
  for (const bad of ['', 'localhost', '10.0.0.1', '1.2.3.4:80', '*', '*.com', 'a..b.com', 'exa mple.com', 'example.com:0', 'example.com:99999', '-a.example.com', '[::1]', 'http://'])
    assert.strictEqual(parseRule(bad), null, bad);
  assert.ok(REGISTRIES.every(parseRule), 'every built-in registry host is a valid rule');
});

test('matching', () => {
  const allow = matcher(['github.com', '*.example.org', 'odd.example.net:8443']);
  assert.ok(allow('github.com', 443)); assert.ok(allow('GitHub.com.', 80));
  assert.ok(!allow('github.com', 22), 'only 443 and 80 without an explicit port');
  assert.ok(!allow('api.github.com', 443), 'no subdomains unless asked');
  assert.ok(!allow('evilgithub.com', 443)); assert.ok(!allow('github.com.evil.io', 443));
  assert.ok(allow('a.example.org', 443)); assert.ok(allow('a.b.example.org', 443));
  assert.ok(!allow('example.org', 443), 'the wildcard is for subdomains only');
  assert.ok(!allow('badexample.org', 443));
  assert.ok(allow('odd.example.net', 8443)); assert.ok(!allow('odd.example.net', 443));
  assert.ok(!allow('127.0.0.1', 443)); assert.ok(!allow('::1', 443)); assert.ok(!allow('', 443));
  assert.ok(!matcher([])('github.com', 443), 'an empty list allows nothing');
});

test('private addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1'])
    assert.ok(privateIp(ip), ip);
  for (const ip of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])
    assert.ok(!privateIp(ip), ip);
});

// The proxy refuses what the API refuses (api/lib/addresses.js, of which runner/lib/addresses.js is a copy), and lets
// through what the API lets through: IPv6 forms of this machine and of private networks (::7f00:1, a 6to4 address that
// holds one, the old site-local fec0::/10), the ranges set apart for protocols and documentation, and 192.0.x.x, of which
// only 192.0.0.x and 192.0.2.x are set apart. Public addresses are put together from their parts here.
test('the proxy and the API agree on which addresses are private', () => {
  const api = require('../../api/lib/addresses').privateIp;
  const v4 = (...p) => p.join('.'), pub4 = v4(1, 1, 1, 1), pub6 = ['2606', '4700', '', '1111'].join(':');
  const list = ['::1', '::7f00:1', '0:0:0:0:0:ffff:7f00:1', '::ffff:7f00:1', 'fec0::1', '2002:7f00:1::1', '2002:a00:1::1', '2001::1', '3fff::1', '::', '100::1', '64:ff9b::a00:1',
    '2001:db8::1', '10.0.0.1', '192.0.2.1', pub4, pub6, v4(192, 0, 7, 9), v4(192, 0, 0, 8), '::ffff:10.1.2.3', 'no address', '300.1.1.1'];
  const differ = list.filter(ip => privateIp(ip) !== api(ip)).map(ip => `${ip}: proxy ${privateIp(ip)}, API ${api(ip)}`);
  assert.deepStrictEqual(differ, []);
  assert.strictEqual(privateIp(v4(192, 0, 7, 9)), false, 'ordinary internet for both');
  for (const ip of ['192.0.2.1', '::ffff:10.1.2.3', '::7f00:1', 'fec0::1', '2002:7f00:1::1']) assert.strictEqual(privateIp(ip), true, ip);
});

test('the real lookup refuses names that point at this machine', async () => {
  const err = await new Promise(r => publicLookup('localhost', {}, e => r(e)));
  assert.strictEqual(err && err.code, 'EPRIVATE');
});

test('CONNECT targets', () => {
  assert.deepStrictEqual(target('Example.com:443'), { host: 'example.com', port: 443 });
  assert.deepStrictEqual(target('[::1]:8080'), { host: '::1', port: 8080 });
  for (const bad of ['example.com', 'example.com:', ':443', 'a b:443', 'example.com:70000', 'http://example.com:80/', ''])
    assert.strictEqual(target(bad), null, bad);
});

test('tunnels only to allowed hosts', async t => {
  const echo = net.createServer(s => { s.on('data', d => s.write('echo:' + d)); s.on('error', () => {}); });
  const echoPort = await listen(echo);
  const blocked = [];
  const proxy = createProxy({ allow: matcher([`ok.test:${echoPort}`]), lookup: local, onBlocked: (h, p) => blocked.push(`${h}:${p}`) });
  const port = await listen(proxy);
  t.after(() => { echo.close(); proxy.close(); proxy.closeAllConnections(); });

  const ok = await raw(port, `CONNECT ok.test:${echoPort} HTTP/1.1\r\nHost: ok.test:${echoPort}\r\n\r\nhello`, /echo:hello/);
  assert.match(ok, /^HTTP\/1\.1 200 /); assert.match(ok, /echo:hello/);

  const no = await raw(port, `CONNECT evil.test:${echoPort} HTTP/1.1\r\nHost: evil.test\r\n\r\n`);
  assert.match(no, /^HTTP\/1\.1 403 /); assert.match(no, /x-sleutel-egress: blocked/); assert.match(no, /evil\.test/);
  assert.deepStrictEqual(blocked, [`evil.test:${echoPort}`]);

  assert.match(await raw(port, `CONNECT 127.0.0.1:${echoPort} HTTP/1.1\r\n\r\n`), /^HTTP\/1\.1 403 /, 'an address instead of a name is refused');
  assert.match(await raw(port, `CONNECT ok.test:1 HTTP/1.1\r\n\r\n`), /^HTTP\/1\.1 403 /, 'another port of an allowed host is refused');
  assert.match(await raw(port, 'CONNECT nonsense HTTP/1.1\r\n\r\n'), /^HTTP\/1\.1 400 /);
});

test('a name that resolves to a private address is refused even when it is on the list', async t => {
  const proxy = createProxy({ allow: () => true });          // the real lookup
  const port = await listen(proxy);
  t.after(() => { proxy.close(); proxy.closeAllConnections(); });
  const r = await raw(port, 'CONNECT localhost:443 HTTP/1.1\r\n\r\n');
  assert.match(r, /^HTTP\/1\.1 403 /); assert.match(r, /not on the public internet/);
});

test('plain http goes through for allowed hosts only', async t => {
  const seen = [];
  const web = http.createServer((req, res) => { seen.push({ url: req.url, host: req.headers.host, via: req.headers['proxy-connection'] }); let n = 0; req.on('data', d => { n += d.length; }); req.on('end', () => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(`hello ${req.method} ${n}`); }); });
  const webPort = await listen(web);
  const proxy = createProxy({ allow: matcher([`ok.test:${webPort}`]), lookup: local });
  const port = await listen(proxy);
  t.after(() => { web.close(); proxy.close(); proxy.closeAllConnections(); });
  const get = (url, opts = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method: opts.method || 'GET', headers: { host: new URL(url).host, 'proxy-connection': 'keep-alive', ...(opts.headers || {}) } }, res => { let b = ''; res.on('data', d => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, body: b, headers: res.headers })); });
    req.on('error', reject); req.end(opts.body);
  });
  const ok = await get(`http://ok.test:${webPort}/a/b?c=1`);
  assert.strictEqual(ok.status, 200); assert.strictEqual(ok.body, 'hello GET 0');
  assert.deepStrictEqual(seen[0], { url: '/a/b?c=1', host: `ok.test:${webPort}`, via: undefined });
  const post = await get(`http://ok.test:${webPort}/up`, { method: 'POST', body: 'x'.repeat(5000) });
  assert.strictEqual(post.body, 'hello POST 5000');
  const no = await get(`http://evil.test:${webPort}/`);
  assert.strictEqual(no.status, 403); assert.strictEqual(no.headers['x-sleutel-egress'], 'blocked');
  assert.strictEqual((await get(`http://127.0.0.1:${webPort}/`)).status, 403);
  assert.strictEqual(seen.length, 2, 'refused requests never reach the web server');
});

test('a host that answers with a status Node cannot pass on gets the sandbox a 502, and the proxy goes on', async t => {
  const web = net.createServer(sock => sock.once('data', d => sock.end(String(d).includes('/odd') ? 'HTTP/1.1 099 Weird\r\ncontent-length: 2\r\n\r\nhi' : 'HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok')));
  const webPort = await listen(web);
  const proxy = createProxy({ allow: matcher([`ok.test:${webPort}`]), lookup: local });
  const port = await listen(proxy);
  t.after(() => { web.close(); proxy.close(); proxy.closeAllConnections(); });
  const odd = await raw(port, `GET http://ok.test:${webPort}/odd HTTP/1.1\r\nHost: ok.test:${webPort}\r\n\r\n`);
  assert.match(odd, /^HTTP\/1\.1 502 /); assert.match(odd, /x-sleutel-egress: error/);
  assert.match(odd, /\r\nThe host answered with something that is not valid HTTP\.\n/);
  const fine = await raw(port, `GET http://ok.test:${webPort}/ HTTP/1.1\r\nHost: ok.test:${webPort}\r\nConnection: close\r\n\r\n`);
  assert.match(fine, /^HTTP\/1\.1 200 [\s\S]*\r\n\r\nok$/, 'the next request goes through as before');
});

// The runner waits for this after it changed the list of a sandbox, so that the next command already gets the new list.
test('the proxy says which list of hosts it has taken over, when it opens up for a sandbox and when the list changes', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-egress-')), box = path.join(dir, 'sbx-0123456789abcdef');
  const policy = text => { fs.writeFileSync(path.join(box, 'policy.tmp'), text); fs.renameSync(path.join(box, 'policy.tmp'), path.join(box, 'policy.json')); };
  const read = () => { try { return fs.readFileSync(path.join(box, 'applied'), 'utf8'); } catch { return null; } };
  const applied = async want => { for (let i = 0; i < 60 && read() !== want; i++) await new Promise(r => setTimeout(r, 50)); return read(); };
  fs.mkdirSync(box); policy('{"hosts":["example.com"]}');
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'egress.js')], { env: { PATH: process.env.PATH, EGRESS_DIR: dir } });
  cleanUp(t, p, dir);
  assert.strictEqual(await applied('{"hosts":["example.com"]}'), '{"hosts":["example.com"]}');
  assert.ok(fs.existsSync(path.join(box, 'proxy.sock')), 'its socket is open by then');
  policy('{"hosts":["example.com","example.org"]}');
  assert.strictEqual(await applied('{"hosts":["example.com","example.org"]}'), '{"hosts":["example.com","example.org"]}');
});

test('an error that nothing caught does not end the proxy process', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-egress-'));
  // Loaded before egress.js: once it runs, something throws where nobody catches it.
  fs.writeFileSync(path.join(dir, 'throw.js'), "setTimeout(() => { throw new Error('a stray error'); }, 300);");
  const p = spawn(process.execPath, ['-r', path.join(dir, 'throw.js'), path.join(__dirname, '..', 'egress.js')], { env: { PATH: process.env.PATH, EGRESS_DIR: dir } });
  cleanUp(t, p, dir);
  let err = ''; p.stderr.on('data', d => { err += d; });
  const ended = await new Promise(resolve => { p.on('exit', code => resolve(`it ended with ${code}`)); setTimeout(() => resolve('still running'), 1500); });
  assert.strictEqual(ended, 'still running');
  assert.match(err, /error: Error: a stray error/);
  assert.ok(fs.existsSync(path.join(dir, '.alive')), 'and it still says that it runs');
});
