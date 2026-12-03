'use strict';
// Reading a web page for the user (lib/fetchpage.js), with a made-up web: a stand-in for node's http and https
// modules that answers from a list of pages and remembers what it was asked.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { EventEmitter } = require('events');
const { Readable } = require('stream');
const createPageReader = require('../../lib/fetchpage');
const { privateIp } = require('../../lib/addresses');
const { call } = require('./fakes');

// pages: address -> { status, headers, body or chunks }, an Error (the connection fails), or 'silent' (no answer).
function fakeWeb(pages) {
  const asked = [];
  const mod = name => ({ request(u, options, cb) {
    const req = new EventEmitter();
    req.destroy = err => { req.destroyed = true; if (err) setImmediate(() => req.emit('error', err)); };
    req.end = () => setImmediate(() => {
      asked.push({ url: u.href, via: name, options });
      const page = pages[u.href];
      if (!page) return req.emit('error', Object.assign(new Error('getaddrinfo ENOTFOUND ' + u.hostname), { code: 'ENOTFOUND' }));
      if (page instanceof Error) return req.emit('error', page);
      if (page === 'silent') return req.emit('timeout');
      const res = Readable.from(page.chunks || [Buffer.from(page.body === undefined ? '' : page.body)], { objectMode: false });
      res.statusCode = page.status || 200; res.headers = page.headers || {};
      cb(res);
    });
    return req;
  } });
  return { asked, http: mod('http'), https: mod('https') };
}
function setup(pages, more = {}) {
  const web = fakeWeb(pages), lookup = () => {}, limit = { ok: true, asked: [] };
  const reader = createPageReader({ http: web.http, https: web.https, privateIp, lookup, allowed: email => { limit.asked.push(email); return limit.ok; }, ...more });
  return { web, lookup, limit, reader };
}
const html = (body, type = 'text/html; charset=utf-8') => ({ headers: { 'content-type': type }, body });
const fails = (promise, code, message) => assert.rejects(promise, e => { assert.equal(e.code, code); if (message) assert.equal(e.message, message); return true; });

test('a page of text comes back as text, with where it was found and what it is', async () => {
  const { reader, web } = setup({ 'http://example.com/a?b=1': html('<h1>Hello</h1>') });
  assert.deepEqual(await reader.fetchPage('http://example.com/a?b=1'), { url: 'http://example.com/a?b=1', status: 200, type: 'text/html', cut: false, text: '<h1>Hello</h1>' });
  assert.equal(web.asked.length, 1);
});

test('the request is a plain GET that looks like a browser, uses the safe lookup and gives up after a while', async () => {
  const { reader, web, lookup } = setup({ 'https://example.com/': html('x') }, { timeoutMs: 1234 });
  await reader.fetchPage('https://example.com/');
  const { via, options } = web.asked[0];
  assert.equal(via, 'https'); assert.equal(options.method, 'GET'); assert.equal(options.lookup, lookup); assert.equal(options.timeout, 1234);
  assert.deepEqual(options.headers, { 'user-agent': 'Mozilla/5.0 (compatible; Sleutel/1.0; +https://sleutel.schreiffaut.be)', accept: 'text/html,application/xhtml+xml,application/pdf,text/plain,application/json;q=0.9,*/*;q=0.5',
    'accept-language': 'en;q=0.9,nl;q=0.8,fr;q=0.7', 'accept-encoding': 'gzip, deflate, br' });
});

test('http pages go through http, https pages through https', async () => {
  const { reader, web } = setup({ 'http://example.com/': html('a'), 'https://example.com/': html('b') });
  await reader.fetchPage('http://example.com/'); await reader.fetchPage('https://example.com/');
  assert.deepEqual(web.asked.map(a => a.via), ['http', 'https']);
});

test('the status of the page is passed on, also when it is an error page', async () => {
  const { reader } = setup({ 'http://example.com/gone': { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not here.' } });
  assert.deepEqual(await reader.fetchPage('http://example.com/gone'), { url: 'http://example.com/gone', status: 404, type: 'text/plain', cut: false, text: 'Not here.' });
});

test('what is not text comes back as base64: pictures, PDF files, and anything that does not say what it is', async () => {
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
  const { reader } = setup({ 'http://example.com/p.png': { headers: { 'content-type': 'image/png' }, chunks: [bytes] }, 'http://example.com/d.pdf': { headers: { 'content-type': 'application/pdf' }, chunks: [bytes] },
    'http://example.com/odd': { headers: { 'content-type': 'text/x-pdf-notes' }, body: 'x' }, 'http://example.com/nothing': { chunks: [bytes] } });
  assert.deepEqual(await reader.fetchPage('http://example.com/p.png'), { url: 'http://example.com/p.png', status: 200, type: 'image/png', cut: false, base64: bytes.toString('base64') });
  assert.equal((await reader.fetchPage('http://example.com/d.pdf')).base64, bytes.toString('base64'));
  assert.equal((await reader.fetchPage('http://example.com/odd')).base64, 'eA==');      // "pdf" anywhere in the type counts as a PDF
  assert.deepEqual(await reader.fetchPage('http://example.com/nothing'), { url: 'http://example.com/nothing', status: 200, type: '', cut: false, base64: bytes.toString('base64') });
});

test('JSON, XML, feeds and scripts count as text', async () => {
  for (const type of ['application/json', 'application/xml', 'application/xhtml+xml', 'application/rss+xml', 'application/atom+xml', 'application/javascript', 'application/ld+json', 'TEXT/CSV']) {
    const { reader } = setup({ 'http://example.com/': { headers: { 'content-type': type }, body: 'abc' } });
    assert.equal((await reader.fetchPage('http://example.com/')).text, 'abc', type);
  }
});

test('redirects are followed, also relative ones, and the answer says where the page was found in the end', async () => {
  const { reader, web } = setup({ 'http://example.com/': { status: 301, headers: { location: 'https://www.example.com/start' } }, 'https://www.example.com/start': { status: 302, headers: { location: '/home?x=1' } },
    'https://www.example.com/home?x=1': html('Home') });
  const r = await reader.fetchPage('http://example.com/');
  assert.equal(r.url, 'https://www.example.com/home?x=1'); assert.equal(r.text, 'Home');
  assert.deepEqual(web.asked.map(a => a.url), ['http://example.com/', 'https://www.example.com/start', 'https://www.example.com/home?x=1']);
});

test('a redirect without an address to go to is given as the page it is', async () => {
  const { reader } = setup({ 'http://example.com/': { status: 302, headers: { 'content-type': 'text/plain' }, body: 'Moved, but where?' } });
  assert.deepEqual(await reader.fetchPage('http://example.com/'), { url: 'http://example.com/', status: 302, type: 'text/plain', cut: false, text: 'Moved, but where?' });
});

test('after six pages that all point elsewhere, it stops', async () => {
  const pages = {}; for (let k = 0; k < 10; k++) pages[`http://example.com/${k}`] = { status: 302, headers: { location: `/${k + 1}` } };
  const { reader, web } = setup(pages);
  await fails(reader.fetchPage('http://example.com/0'), 400, 'Too many redirects.');
  assert.equal(web.asked.length, 6);
});

test('every address on the way is checked again: a redirect cannot lead to something that is not read', async () => {
  const { reader, web } = setup({ 'http://example.com/a': { status: 302, headers: { location: 'ftp://example.com/file' } }, 'http://example.com/b': { status: 302, headers: { location: 'http://user:pw@example.com/' } },
    'http://example.com/c': { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } }, 'http://example.com/d': { status: 302, headers: { location: 'http://[::1]:8787/api/health' } } });
  await fails(reader.fetchPage('http://example.com/a'), 400, 'Only http and https pages can be read.');
  await fails(reader.fetchPage('http://example.com/b'), 400, 'Addresses with a password are not read.');
  await fails(reader.fetchPage('http://example.com/c'), 'EPRIVATE', 'That address is not on the public internet.');
  await fails(reader.fetchPage('http://example.com/d'), 'EPRIVATE');
  assert.deepEqual(web.asked.map(a => a.url), ['http://example.com/a', 'http://example.com/b', 'http://example.com/c', 'http://example.com/d']);      // the second address was never asked for
});

test('what is not a web address, not http(s), or has a password in it is refused without asking for anything', async () => {
  const { reader, web } = setup({});
  await fails(reader.fetchPage('not an address'), 400, 'That is not a web address.');
  await fails(reader.fetchPage(''), 400, 'That is not a web address.');
  await fails(reader.fetchPage('file:///etc/passwd'), 400, 'Only http and https pages can be read.');
  await fails(reader.fetchPage('javascript:alert(1)'), 400, 'Only http and https pages can be read.');
  await fails(reader.fetchPage('https://ann:secret@example.com/'), 400, 'Addresses with a password are not read.');
  await fails(reader.fetchPage('https://ann@example.com/'), 400, 'Addresses with a password are not read.');
  assert.equal(web.asked.length, 0);
});

test('an address that is a private number is refused without asking for anything', async () => {
  const { reader, web } = setup({ 'http://93.184.216.34/': html('public') });
  for (const url of ['http://127.0.0.1/', 'http://127.0.0.1:8787/api/health', 'http://10.1.2.3/', 'http://192.168.1.1/', 'http://169.254.169.254/', 'http://[::1]/', 'http://[fd00::1]/', 'http://[::ffff:127.0.0.1]/', 'http://0.0.0.0/',
    'http://2130706433/', 'http://0x7f.1/'])
    await fails(reader.fetchPage(url), 'EPRIVATE', 'That address is not on the public internet.');
  assert.equal(web.asked.length, 0);
  assert.equal((await reader.fetchPage('http://93.184.216.34/')).text, 'public');
});

test('whether a number is private is asked of what was passed in', async () => {
  const seen = [], { reader, web } = setup({ 'http://127.0.0.1/': html('local') }, { privateIp: ip => { seen.push(ip); return false; } });
  assert.equal((await reader.fetchPage('http://127.0.0.1/')).text, 'local');
  assert.equal((await reader.fetchPage('http://example.com/').catch(e => e.code)), 'ENOTFOUND');      // a name is left to the lookup
  assert.deepEqual(seen, ['127.0.0.1']); assert.equal(web.asked.length, 2);
});

test('a page that was packed for the trip is unpacked', async () => {
  const text = 'Packed text. '.repeat(50);
  const { reader } = setup({ 'http://example.com/gzip': { headers: { 'content-type': 'text/plain', 'content-encoding': 'gzip' }, chunks: [zlib.gzipSync(text)] },
    'http://example.com/deflate': { headers: { 'content-type': 'text/plain', 'content-encoding': 'deflate' }, chunks: [zlib.deflateSync(text)] },
    'http://example.com/br': { headers: { 'content-type': 'text/plain', 'content-encoding': 'BR' }, chunks: [zlib.brotliCompressSync(text)] },
    'http://example.com/unknown': { headers: { 'content-type': 'text/plain', 'content-encoding': 'zstd' }, body: 'left as it is' } });
  for (const kind of ['gzip', 'deflate', 'br']) assert.equal((await reader.fetchPage('http://example.com/' + kind)).text, text, kind);
  assert.equal((await reader.fetchPage('http://example.com/unknown')).text, 'left as it is');
});

test('a page that says it is packed but is not gives the failure of the unpacking', async () => {
  const { reader } = setup({ 'http://example.com/': { headers: { 'content-type': 'text/plain', 'content-encoding': 'gzip' }, body: 'this is not gzip' } });
  await assert.rejects(reader.fetchPage('http://example.com/'), e => e.code === 'Z_DATA_ERROR');
});

test('a page that is larger than the limit is cut there and says so', async () => {
  const { reader } = setup({ 'http://example.com/big': { headers: { 'content-type': 'text/plain' }, chunks: [Buffer.from('12345678'), Buffer.from('abcdefgh'), Buffer.from('never read')] },
    'http://example.com/fits': { headers: { 'content-type': 'text/plain' }, chunks: [Buffer.from('12345'), Buffer.from('67890')] } }, { maxBytes: 10 });
  assert.deepEqual(await reader.fetchPage('http://example.com/big'), { url: 'http://example.com/big', status: 200, type: 'text/plain', cut: true, text: '12345678ab' });
  assert.deepEqual(await reader.fetchPage('http://example.com/fits'), { url: 'http://example.com/fits', status: 200, type: 'text/plain', cut: false, text: '1234567890' });
});

test('the limit counts the page as it is after unpacking', async () => {
  const { reader } = setup({ 'http://example.com/': { headers: { 'content-type': 'text/plain', 'content-encoding': 'gzip' }, chunks: [zlib.gzipSync('x'.repeat(5000))] } }, { maxBytes: 100 });
  const r = await reader.fetchPage('http://example.com/');
  assert.equal(r.cut, true); assert.equal(r.text, 'x'.repeat(100));
});

test('text is read in the character set the page names: in its header, else in its first lines, else UTF-8', async () => {
  const latin = Buffer.from('café à la carte', 'latin1');
  const { reader } = setup({ 'http://example.com/header': { headers: { 'content-type': 'text/html; charset=ISO-8859-1' }, chunks: [latin] },
    'http://example.com/meta': { headers: { 'content-type': 'text/html' }, chunks: [Buffer.concat([Buffer.from('<html><head><meta charset="windows-1252"></head>'), latin])] },
    'http://example.com/utf8': { headers: { 'content-type': 'text/html' }, body: 'café €' },
    'http://example.com/unknown': { headers: { 'content-type': 'text/html; charset=klingon' }, body: 'café' } });
  assert.equal((await reader.fetchPage('http://example.com/header')).text, 'café à la carte');
  assert.equal((await reader.fetchPage('http://example.com/meta')).text, '<html><head><meta charset="windows-1252"></head>café à la carte');
  assert.equal((await reader.fetchPage('http://example.com/utf8')).text, 'café €');
  assert.equal((await reader.fetchPage('http://example.com/unknown')).text, 'café');      // a character set nobody knows: read as UTF-8
});

test('a site that does not answer in time, or cannot be reached, gives the failure', async () => {
  const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
  const { reader } = setup({ 'http://slow.example/': 'silent', 'http://down.example/': refused });
  await fails(reader.fetchPage('http://slow.example/'), 'ETIMEDOUT', 'The page took too long to answer.');
  await assert.rejects(reader.fetchPage('http://down.example/'), e => e === refused);
  await fails(reader.fetchPage('http://nowhere.example/'), 'ENOTFOUND');
});

test('POST /fetch gives the page', async () => {
  const { reader, limit } = setup({ 'http://example.com/': html('Hello') });
  const r = await call(reader, 'POST', '/fetch', { email: 'ann@example.com', body: { url: 'http://example.com/' } });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { url: 'http://example.com/', status: 200, type: 'text/html', cut: false, text: 'Hello' });
  assert.deepEqual(limit.asked, ['ann@example.com']);
});

test('POST /fetch: the body is read first, then the limit is asked, then the page is fetched', async () => {
  const { reader, limit, web } = setup({ 'http://example.com/': html('Hello') });
  await assert.rejects(call(reader, 'POST', '/fetch', { body: Object.assign(new Error('bad json'), { code: 400 }) }), { message: 'bad json' });
  assert.deepEqual(limit.asked, []);                               // a request that cannot be read does not count
  limit.ok = false;
  const r = await call(reader, 'POST', '/fetch', { body: { url: 'http://example.com/' } });
  assert.equal(r.status, 429); assert.deepEqual(r.body, { error: 'Too many pages read in a minute. Wait a moment.' });
  assert.equal(r.bodyReads, 1); assert.equal(web.asked.length, 0);
});

test('POST /fetch says in plain words why a page could not be read', async () => {
  const odd = Object.assign(new Error(''), { code: 'EODD' });
  const { reader } = setup({ 'http://down.example/': Object.assign(new Error('connect ECONNREFUSED 93.184.216.34:80'), { code: 'ECONNREFUSED' }), 'http://odd.example/': odd, 'http://slow.example/': 'silent' });
  const ask = async url => { const r = await call(reader, 'POST', '/fetch', { body: { url } }); return [r.status, r.body.error]; };
  assert.deepEqual(await ask('nonsense'), [400, 'That is not a web address.']);
  assert.deepEqual(await ask(undefined), [400, 'That is not a web address.']);
  assert.deepEqual(await ask('ftp://example.com/'), [400, 'Only http and https pages can be read.']);
  assert.deepEqual(await ask('http://127.0.0.1/'), [502, 'That address is not on the public internet.']);
  assert.deepEqual(await ask('http://nowhere.example/'), [502, 'That website does not exist.']);
  assert.deepEqual(await ask('http://down.example/'), [502, 'connect ECONNREFUSED 93.184.216.34:80']);
  assert.deepEqual(await ask('http://slow.example/'), [502, 'The page took too long to answer.']);
  assert.deepEqual(await ask('http://odd.example/'), [502, 'The page could not be read.']);
});
