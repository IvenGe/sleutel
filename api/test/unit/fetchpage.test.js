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
const { call, fakeRes } = require('./fakes');

// pages: address -> { status, headers, body or chunks }, an Error (the connection fails), or 'silent' (no answer).
// A page with breaks: true loses its connection after what it sent; one with drips sends a little now and then,
// without end (true: a dot at a time; bytes: those, one at a time). asked keeps what was asked, with the request
// and the answer of the site.
function fakeWeb(pages) {
  const asked = [];
  const breaking = chunks => { const list = [...chunks]; return new Readable({ read() { if (list.length) this.push(list.shift()); else setImmediate(() => this.destroy(Object.assign(new Error('aborted'), { code: 'ECONNRESET' }))); } }); };
  const dripping = bytes => { let timer, i = 0; return new Readable({ read() { if (!timer) timer = setInterval(() => { if (bytes === true) this.push('.'); else if (i < bytes.length) this.push(bytes.subarray(i, ++i)); }, 2); }, destroy(e, done) { clearInterval(timer); done(e); } }); };
  const mod = name => ({ request(u, options, cb) {
    const req = new EventEmitter(), seen = { url: u.href, via: name, options, req };
    // Giving up a request closes its connection: what the site was still sending is not read any more.
    req.destroy = err => { req.destroyed = true; if (seen.res) seen.res.destroy(); if (err) setImmediate(() => req.emit('error', err)); };
    req.end = () => setImmediate(() => {
      asked.push(seen);
      const page = pages[u.href];
      if (!page) return req.emit('error', Object.assign(new Error('getaddrinfo ENOTFOUND ' + u.hostname), { code: 'ENOTFOUND' }));
      if (page instanceof Error) return req.emit('error', page);
      if (page === 'silent') return req.emit('timeout');
      const chunks = page.chunks || [Buffer.from(page.body === undefined ? '' : page.body)];
      const res = seen.res = page.drips ? dripping(page.drips) : page.breaks ? breaking(chunks) : Readable.from(chunks, { objectMode: false });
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
// A reading that must not keep a test waiting: after a second it fails, and says that nothing came.
const soon = promise => { let timer; return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer in a second')), 1000); })]).finally(() => clearTimeout(timer)); };
const packed = (how, text) => ({ gzip: zlib.gzipSync, deflate: zlib.deflateSync, br: zlib.brotliCompressSync })[how](text);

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

test('a page that says it is packed but is not gives the failure of the unpacking, in plain words', async () => {
  const { reader, web } = setup({ 'http://example.com/': { headers: { 'content-type': 'text/plain', 'content-encoding': 'gzip' }, body: 'this is not gzip' } });
  await fails(reader.fetchPage('http://example.com/'), 'Z_DATA_ERROR', 'The page could not be unpacked.');
  assert.equal(web.asked[0].req.destroyed, true);      // nothing more is read from that site
});

test('a packed page that stops short, although the answer of the site ended as it should, is an error and not half a page', async () => {
  const text = 'A long text that is packed. '.repeat(4000);
  for (const how of ['gzip', 'deflate', 'br']) {
    const all = packed(how, text), { reader } = setup({ 'http://example.com/': { headers: { 'content-type': 'text/plain', 'content-encoding': how }, chunks: [all.subarray(0, Math.floor(all.length / 2))] } });
    await fails(soon(reader.fetchPage('http://example.com/')), 'Z_BUF_ERROR', 'The page broke off before it was complete.');
  }
  await new Promise(done => setTimeout(done, 20));      // a failure that nobody heard would end this process here, as it would end the API
});

test('a page whose connection is lost halfway is an error at once, packed or not', async () => {
  const half = zlib.gzipSync('x'.repeat(100000)).subarray(0, 50);
  const { reader, web } = setup({ 'http://example.com/plain': { headers: { 'content-type': 'text/plain' }, chunks: [Buffer.from('half a pa')], breaks: true },
    'http://example.com/gzip': { headers: { 'content-type': 'text/plain', 'content-encoding': 'gzip' }, chunks: [half], breaks: true },
    'http://example.com/br': { headers: { 'content-type': 'text/plain', 'content-encoding': 'br' }, chunks: [zlib.brotliCompressSync('x'.repeat(100000)).subarray(0, 8)], breaks: true } });
  for (const page of ['plain', 'gzip', 'br']) await fails(soon(reader.fetchPage('http://example.com/' + page)), 'ECONNRESET', 'The page broke off before it was complete.');
  assert.ok(web.asked.every(a => a.req.destroyed));
});

test('a packed page with nothing in it is an empty page', async () => {
  const { reader } = setup({ 'http://example.com/': { status: 404, headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' }, chunks: [] } });
  assert.deepEqual(await soon(reader.fetchPage('http://example.com/')), { url: 'http://example.com/', status: 404, type: 'text/html', cut: false, text: '' });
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
  const { reader, web } = setup({ 'http://slow.example/': 'silent', 'http://down.example/': refused });
  await fails(reader.fetchPage('http://slow.example/'), 'ETIMEDOUT', 'The page took too long to answer.');
  assert.equal(web.asked[0].req.destroyed, true);
  await assert.rejects(reader.fetchPage('http://down.example/'), e => e === refused);
  await fails(reader.fetchPage('http://nowhere.example/'), 'ENOTFOUND');
});

test('a page that sends a little now and then, without end, is given up on after the time one page may take', async () => {
  const { reader, web } = setup({ 'http://drip.example/': { headers: { 'content-type': 'text/plain' }, drips: true }, 'http://drip.example/packed': { headers: { 'content-type': 'text/plain', 'content-encoding': 'gzip' }, drips: zlib.gzipSync(require('crypto').randomBytes(20000)) } }, { totalMs: 40 });
  try {
    for (const url of ['http://drip.example/', 'http://drip.example/packed']) {
      const t0 = Date.now();
      await fails(soon(reader.fetchPage(url)), 'ETIMEDOUT', 'The page took too long to load.');
      assert.ok(Date.now() - t0 >= 35, 'not before the time was up');
    }
    assert.ok(web.asked.every(a => a.req.destroyed && a.res.destroyed), 'the request is given up, and nothing more is read');
  } finally { web.asked.forEach(a => a.res && a.res.destroy()); }
});

test('the time one page may take counts for all its redirects together', async () => {
  const { reader, web } = setup({ 'http://example.com/': { status: 302, headers: { location: '/slow' } }, 'http://example.com/slow': { headers: { 'content-type': 'text/plain' }, drips: true } }, { totalMs: 40 });
  try {
    await fails(soon(reader.fetchPage('http://example.com/')), 'ETIMEDOUT', 'The page took too long to load.');
    assert.equal(web.asked.length, 2);
  } finally { web.asked.forEach(a => a.res && a.res.destroy()); }
  const quick = setup({ 'http://example.com/': html('in time') }, { totalMs: 40 });
  assert.equal((await quick.reader.fetchPage('http://example.com/')).text, 'in time');
  await new Promise(done => setTimeout(done, 60));      // the time limit of a page that was read in time does nothing afterwards
});

test('a redirect to something that is no address at all is refused, and nothing is left unheard', async () => {
  for (const location of ['http://[', 'http://', 'http://exa mple.com/', 'http://example.com:99999/', 'https://']) {
    const { reader, web } = setup({ 'http://example.com/': { status: 302, headers: { location } } });
    await fails(soon(reader.fetchPage('http://example.com/')), 400, 'That page sends you on to something that is not a web address.');
    assert.equal(web.asked.length, 1, location); assert.equal(web.asked[0].req.destroyed, true, location);
  }
});

test('of an answer that sends the reader on, nothing more is read', async () => {
  const { reader, web } = setup({ 'http://example.com/': { status: 301, headers: { location: '/there' }, drips: true }, 'http://example.com/there': html('There') });
  try {
    assert.equal((await soon(reader.fetchPage('http://example.com/'))).text, 'There');
    assert.equal(web.asked[0].req.destroyed, true);      // an answer without end would otherwise keep a connection busy for good
  } finally { web.asked.forEach(a => a.res && a.res.destroy()); }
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
  const { reader } = setup({ 'http://down.example/': Object.assign(new Error('connect ECONNREFUSED 93.184.216.34:80'), { code: 'ECONNREFUSED' }), 'http://odd.example/': odd, 'http://slow.example/': 'silent',
    'http://lost.example/': { status: 302, headers: { location: 'http://[' } }, 'http://half.example/': { headers: { 'content-type': 'text/plain' }, body: 'half', breaks: true },
    'http://junk.example/': { headers: { 'content-encoding': 'gzip' }, body: 'no gzip' } });
  const ask = async url => { const r = await call(reader, 'POST', '/fetch', { body: { url } }); return [r.status, r.body.error]; };
  assert.deepEqual(await ask('nonsense'), [400, 'That is not a web address.']);
  assert.deepEqual(await ask(undefined), [400, 'That is not a web address.']);
  assert.deepEqual(await ask('ftp://example.com/'), [400, 'Only http and https pages can be read.']);
  assert.deepEqual(await ask('http://127.0.0.1/'), [502, 'That address is not on the public internet.']);
  assert.deepEqual(await ask('http://nowhere.example/'), [502, 'That website does not exist.']);
  assert.deepEqual(await ask('http://down.example/'), [502, 'That website refused the connection.']);      // not what the network calls it: "connect ECONNREFUSED 93.184.216.34:80"
  assert.deepEqual(await ask('http://slow.example/'), [502, 'The page took too long to answer.']);
  assert.deepEqual(await ask('http://odd.example/'), [502, 'The page could not be read.']);
  assert.deepEqual(await ask('http://lost.example/'), [400, 'That page sends you on to something that is not a web address.']);
  assert.deepEqual(await ask('http://half.example/'), [502, 'The page broke off before it was complete.']);
  assert.deepEqual(await ask('http://junk.example/'), [502, 'The page could not be unpacked.']);
});

test('POST /fetch: what the network or the other side calls a failure is said in words for the user', async () => {
  const net = (message, code) => Object.assign(new Error(message), { code }), SECURE = 'No secure connection could be made with that website, so the page was not read.';
  const cases = [
    [net('getaddrinfo EAI_AGAIN example.com', 'EAI_AGAIN'), 'The address of that website could not be looked up. Try again in a moment.'],
    [net('socket hang up', 'ECONNRESET'), 'That website broke off the connection.'], [net('write EPIPE', 'EPIPE'), 'That website broke off the connection.'],
    [net('connect EHOSTUNREACH 93.184.216.34:443', 'EHOSTUNREACH'), 'That website cannot be reached from here.'], [net('connect ENETUNREACH 2606:4700::1111:443', 'ENETUNREACH'), 'That website cannot be reached from here.'],
    [net('connect ETIMEDOUT 93.184.216.34:443', 'ETIMEDOUT'), 'That website took too long to answer.'],
    [net('certificate has expired', 'CERT_HAS_EXPIRED'), SECURE], [net('self-signed certificate', 'DEPTH_ZERO_SELF_SIGNED_CERT'), SECURE],
    [net("Hostname/IP does not match certificate's altnames", 'ERR_TLS_CERT_ALTNAME_INVALID'), SECURE], [net('unable to verify the first certificate', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'), SECURE],
    [net('write EPROTO 140:error:1408F10B:SSL routines', 'ERR_SSL_WRONG_VERSION_NUMBER'), SECURE], [net('write EPROTO 140:error:14094410:SSL routines', 'EPROTO'), SECURE],
    [net('Parse Error: Expected HTTP/', 'HPE_INVALID_CONSTANT'), 'That website answered with something that is not a web page.'],
    [net('something nobody expected', 'ERR_SOMETHING_NEW'), 'The page could not be read.'], [net('no code at all'), 'The page could not be read.'], [net('a number as code', 502), 'The page could not be read.']];
  const { reader } = setup(Object.fromEntries(cases.map(([e], n) => [`http://site-${n}.example/`, e])));
  for (const [n, [e, words]] of cases.entries()) {
    const r = await call(reader, 'POST', '/fetch', { body: { url: `http://site-${n}.example/` } });
    assert.deepEqual([r.status, r.body.error], [502, words], e.message);
  }
});

// A made-up web whose sites answer only when the test says so: each request waits in held ({ u, req, answer(page) }).
function heldWeb() {
  const held = [];
  const mod = { request(u, options, cb) {
    const req = new EventEmitter(), seen = { u, req };
    req.destroy = () => { req.destroyed = true; if (seen.res) seen.res.destroy(); };
    seen.answer = (body = 'ok', type = 'text/plain') => { const res = seen.res = Readable.from([Buffer.from(body)], { objectMode: false }); res.statusCode = 200; res.headers = { 'content-type': type }; cb(res); };
    req.end = () => held.push(seen);
    return req;
  } };
  return { held, http: mod, https: mod };
}
const waitFor = async (fn, what) => { for (let n = 0; n < 200; n++) { if (fn()) return; await new Promise(r => setTimeout(r, 5)); } throw new Error('waited in vain for ' + what); };
// A page read holds up to 8 MB, and a PDF its base64 as well, in the memory of the one process that serves everyone: at
// most four are read at once on the whole server. A fifth is refused at once, before the person's 60 a minute are
// counted (it is no read of theirs), and once a read ended, whatever ended it, there is room for the next.
test('POST /fetch reads at most four pages at once; a read that ended, also by an error or a time-out, makes room', async () => {
  const web = heldWeb(), asked = [];
  const reader = createPageReader({ http: web.http, https: web.https, privateIp, lookup: () => {}, allowed: email => { asked.push(email); return true; } });
  // On purpose since one person reads at most three at once (the test below): the reads come from four people.
  const ask = n => call(reader, 'POST', '/fetch', { email: ['ann', 'bob', 'cy', 'dee'][n % 4] + '@example.com', body: { url: `http://site-${n}.example/` } });
  const BUSY = [429, { error: 'Many pages are being read on this server right now. Try again in a moment.' }];
  const reads = [1, 2, 3, 4].map(ask);
  await waitFor(() => web.held.length === 4, 'four reads under way');
  let r = await ask(5);
  assert.deepEqual([r.status, r.body], BUSY);
  assert.equal(asked.length, 4, 'a refused read is not one of the person\'s 60 a minute');
  assert.equal(web.held.length, 4, 'nothing is asked of the fifth site');
  web.held[0].answer('Hello');                                          // a read that ends with the page
  assert.deepEqual([(await reads[0]).status, (await reads[0]).body.text], [200, 'Hello']);
  reads.push(ask(6));
  await waitFor(() => web.held.length === 5, 'the sixth read taken');
  assert.deepEqual([(await ask(7)).status], [429]);
  web.held[1].req.emit('error', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));      // one that fails
  assert.deepEqual([(await reads[1]).status, (await reads[1]).body.error], [502, 'That website refused the connection.']);
  reads.push(ask(8));
  await waitFor(() => web.held.length === 6, 'the eighth read taken');
  web.held[2].req.emit('timeout');                                      // one whose site stays silent too long
  assert.deepEqual([(await reads[2]).status, (await reads[2]).body.error], [502, 'The page took too long to answer.']);
  reads.push(ask(9));
  await waitFor(() => web.held.length === 7, 'the ninth read taken');
  for (const h of web.held.slice(3)) h.answer();
  for (const x of await Promise.all(reads.slice(3))) assert.equal(x.status, 200);
  // Room again: the tenth site is asked (answered here, so that the test does not wait for the time limit of a read).
  const tenth = ask(10);
  await waitFor(() => web.held.length === 8, 'the tenth read taken');
  web.held[7].answer(); assert.equal((await tenth).status, 200);
  // An address that is not read at all (400) and a request that cannot be read leave the count as it was.
  for (let n = 0; n < 6; n++) assert.equal((await call(reader, 'POST', '/fetch', { body: { url: 'nonsense' } })).status, 400);
});

test('POST /fetch: the reads under way are counted for the whole server, and the most at once can be set', async () => {
  const web = heldWeb();
  const reader = createPageReader({ http: web.http, https: web.https, privateIp, lookup: () => {}, allowed: () => true, maxAtOnce: 2 });
  const reads = [call(reader, 'POST', '/fetch', { email: 'ann@example.com', body: { url: 'http://a.example/' } }), call(reader, 'POST', '/fetch', { email: 'bob@example.com', body: { url: 'http://b.example/' } })];
  await waitFor(() => web.held.length === 2, 'two reads under way');
  assert.equal((await call(reader, 'POST', '/fetch', { email: 'eve@example.com', body: { url: 'http://c.example/' } })).status, 429, 'another person waits too');
  web.held.forEach(h => h.answer());
  await Promise.all(reads);
  const third = call(reader, 'POST', '/fetch', { email: 'eve@example.com', body: { url: 'http://c.example/' } });
  await waitFor(() => web.held.length === 3, 'room again for the third');
  web.held[2].answer(); assert.equal((await third).status, 200);
});

// A file (a PDF, a picture, anything that is no text) cut at the size limit is no file a reader can open: it is refused,
// in words that say why, never handed on cut. A page of text cut at the limit is still read, with its cut.
test('a file larger than the size limit is refused, not handed on cut; a page of text is still cut', async () => {
  const MB = 1024 * 1024, big = Buffer.alloc(8 * MB + 1, 0x25);
  const { reader } = setup({ 'http://example.com/report.pdf': { headers: { 'content-type': 'application/pdf' }, chunks: [big] },
    'http://example.com/photo.png': { headers: { 'content-type': 'image/png' }, chunks: [big.subarray(0, 4 * MB), big.subarray(4 * MB)] },
    'http://example.com/fits.pdf': { headers: { 'content-type': 'application/pdf' }, chunks: [big.subarray(1)] },
    'http://example.com/long.txt': { headers: { 'content-type': 'text/plain' }, chunks: [big] } });
  const ask = async url => { const r = await call(reader, 'POST', '/fetch', { body: { url } }); return [r.status, r.body]; };
  assert.deepEqual(await ask('http://example.com/report.pdf'), [413, { error: 'That file is larger than 8 MB, so it was not read.' }]);
  assert.deepEqual(await ask('http://example.com/photo.png'), [413, { error: 'That file is larger than 8 MB, so it was not read.' }]);
  const fits = await ask('http://example.com/fits.pdf');
  assert.deepEqual([fits[0], fits[1].cut, Buffer.from(fits[1].base64, 'base64').length], [200, false, 8 * MB]);
  const long = await ask('http://example.com/long.txt');
  assert.deepEqual([long[0], long[1].cut, long[1].text.length], [200, true, 8 * MB]);
  await fails(reader.fetchPage('http://example.com/report.pdf'), 413, 'That file is larger than 8 MB, so it was not read.');
  const small = setup({ 'http://example.com/a.pdf': { headers: { 'content-type': 'application/pdf' }, chunks: [Buffer.alloc(3 * MB)] } }, { maxBytes: 2 * MB });
  await fails(small.reader.fetchPage('http://example.com/a.pdf'), 413, 'That file is larger than 2 MB, so it was not read.');
});

// A browser that leaves (the chat stopped, the tab closed) ends its read: the site is not read on for up to 30 seconds
// in a place that another person's link could use.
test('POST /fetch: a read whose browser left ends at once and makes room', async () => {
  const web = heldWeb();
  const reader = createPageReader({ http: web.http, https: web.https, privateIp, lookup: () => {}, allowed: () => true });
  const people = ['ann', 'bob', 'cy', 'dee'].map(n => n + '@example.com'), gone = people.map(() => fakeRes());
  const reads = people.map((email, n) => call(reader, 'POST', '/fetch', { email, res: gone[n], body: { url: `http://slow-${n}.example/` } }));
  await waitFor(() => web.held.length === 4, 'four reads under way');
  assert.equal((await call(reader, 'POST', '/fetch', { email: 'eve@example.com', body: { url: 'http://e.example/' } })).status, 429);
  gone.forEach(res => res.emit('close'));                                // the four browsers leave
  const ended = await Promise.race([Promise.all(reads), new Promise(r => setTimeout(() => r(null), 1000))]);
  assert.ok(ended, 'the reads ended when their browsers left, not when their sites answered');
  assert.ok(web.held.every(h => h.req.destroyed), 'nothing more is read of the four sites');
  const next = call(reader, 'POST', '/fetch', { email: 'eve@example.com', body: { url: 'http://e.example/' } });
  await waitFor(() => web.held.length === 5, 'room again: the next read is taken');
  web.held[4].answer('Hello');
  assert.deepEqual([(await next).status, (await next).body.text], [200, 'Hello']);
  // A read that was answered is not ended by the close that follows its answer.
  const res = fakeRes(), done = call(reader, 'POST', '/fetch', { email: 'ann@example.com', res, body: { url: 'http://f.example/' } });
  await waitFor(() => web.held.length === 6, 'one more read');
  web.held[5].answer('Fine'); const r = await done; res.end(''); res.emit('close');
  assert.deepEqual([r.status, r.body.text], [200, 'Fine']);
});

// One person can never take every place: they read at most one page fewer than the server does at once, so that the
// links of everyone else are still read. Refused so, the read is no one of their 60 a minute either.
test('POST /fetch: one person reads at most three of the four pages at once', async () => {
  const web = heldWeb(), asked = [];
  const reader = createPageReader({ http: web.http, https: web.https, privateIp, lookup: () => {}, allowed: email => { asked.push(email); return true; } });
  const ask = (email, n) => call(reader, 'POST', '/fetch', { email, body: { url: `http://site-${n}.example/` } });
  const mine = [1, 2, 3].map(n => ask('ann@example.com', n));
  await waitFor(() => web.held.length === 3, 'three reads of one person');
  const r = await ask('ann@example.com', 4);
  assert.deepEqual([r.status, r.body], [429, { error: 'Sleutel is already reading 3 pages for you. Try again once one of them is read.' }]);
  assert.equal(asked.length, 3, 'a refused read is not one of the person\'s 60 a minute');
  const other = ask('bob@example.com', 5);
  await waitFor(() => web.held.length === 4, 'another person\'s read is taken');
  web.held[0].answer();
  assert.equal((await mine[0]).status, 200);
  const again = ask('ann@example.com', 6);
  await waitFor(() => web.held.length === 5, 'a place of one\'s own once one of them was read');
  web.held.slice(1).forEach(h => h.answer());
  for (const x of await Promise.all([...mine.slice(1), other, again])) assert.equal(x.status, 200);
  const one = createPageReader({ http: web.http, https: web.https, privateIp, lookup: () => {}, allowed: () => true, maxAtOnce: 1 });
  const solo = call(one, 'POST', '/fetch', { email: 'ann@example.com', body: { url: 'http://solo.example/' } });
  await waitFor(() => web.held.length === 6, 'with one place at once, one person may still read one page');
  web.held[5].answer(); assert.equal((await solo).status, 200);
});
