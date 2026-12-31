'use strict';
// Reading a web page for the user: the browser cannot fetch pages of other sites, so the server does it. Follows
// redirects, unpacks compressed answers, stops at a size limit and at a time limit, and gives text as text and
// anything else as base64. Also the route POST /fetch. Not here: which addresses count as private (addresses.js).
// The page is whatever a stranger's server sends: nothing it does may hang this request or end the process.
const net = require('net');
const zlib = require('zlib');

// A failure of this reader itself: its message is written for the user. code: 400 for an address that is not read
// at all, else the name the network has for what went wrong.
const fail = (message, code) => Object.assign(new Error(message), { code, forUser: true });
// The failures of the network and of the other side, in words for the user: their own messages are for engineers
// ("connect ECONNREFUSED 93.184.216.34:80"). What is not named here could simply not be read.
const NETWORK = { EPRIVATE: 'That address is not on the public internet.', ENOTFOUND: 'That website does not exist.', EAI_AGAIN: 'The address of that website could not be looked up. Try again in a moment.',
  ECONNREFUSED: 'That website refused the connection.', ECONNRESET: 'That website broke off the connection.', EPIPE: 'That website broke off the connection.',
  EHOSTUNREACH: 'That website cannot be reached from here.', ENETUNREACH: 'That website cannot be reached from here.', ETIMEDOUT: 'That website took too long to answer.' };
function inWords(e) {
  const code = String((e && e.code) || '');
  if (e && e.forUser && e.message) return e.message;
  if (Object.hasOwn(NETWORK, code)) return NETWORK[code];
  if (/CERT|SSL|TLS|SIGNATURE|EPROTO/.test(code)) return 'No secure connection could be made with that website, so the page was not read.';      // a certificate that is not in order, mostly
  if (code.startsWith('HPE_')) return 'That website answered with something that is not a web page.';
  return 'The page could not be read.';
}

// http, https: what makes the request (node's modules). privateIp(ip): is this address private?
// lookup: finds the address of a name and refuses private ones. allowed(email): may this person read one more page?
// timeoutMs: how long a site may stay silent. totalMs: how long reading one page may take in all, redirects included.
// maxAtOnce: how many pages the whole server reads at once. A read holds its page (up to maxBytes, and a file its base64
// as well) in the memory of the one process that serves everyone: four reads of 8 MB PDFs take about 92 MB. One person
// reads at most one page fewer at once (at least one), so that nobody can take every place and leave the links of the
// others unread.
module.exports = function createPageReader({ http, https, privateIp, lookup, allowed, maxBytes = 8 * 1024 * 1024, timeoutMs = 15000, totalMs = 30000, maxAtOnce = 4 }) {
  const MB = 1024 * 1024, maxEach = Math.max(1, maxAtOnce - 1);
  let reading = 0;      // the reads under way, on the whole server
  const readingFor = new Map();      // email -> the reads under way for that person
  // One request; a redirect is given back, not followed. late: a signal that fires when the reading as a whole took too long.
  function getOnce(u, late) {
    return new Promise((resolve, reject) => {
      const mod = u.protocol === 'https:' ? https : http, host = u.hostname.replace(/^\[|\]$/g, '');
      if (net.isIP(host) && privateIp(host)) return reject(fail('That address is not on the public internet.', 'EPRIVATE'));
      if (late.aborted) return reject(fail('The page took too long to load.', 'ETIMEDOUT'));
      let body = null;      // what the page is read from, once the site has answered
      // Gives up on this request: the caller hears why, and nothing more is read.
      const stop = e => { reject(e); req.destroy(); if (body) body.destroy(); };
      const req = mod.request(u, { method: 'GET', lookup, timeout: timeoutMs, headers: {
        'user-agent': 'Mozilla/5.0 (compatible; Sleutel/1.0; +https://sleutel.schreiffaut.be)', accept: 'text/html,application/xhtml+xml,application/pdf,text/plain,application/json;q=0.9,*/*;q=0.5',
        'accept-language': 'en;q=0.9,nl;q=0.8,fr;q=0.7', 'accept-encoding': 'gzip, deflate, br' } }, res => {
        // This runs when the site answers, outside every promise: a failure in here that nobody caught would end the process.
        try { answer(res); } catch (e) { stop(e); }
      });
      function answer(res) {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          let to; try { to = new URL(res.headers.location, u); } catch { throw fail('That page sends you on to something that is not a web address.', 400); }
          resolve({ redirect: to });
          return req.destroy();      // what else that answer holds is not read: it may be without end
        }
        const enc = (res.headers['content-encoding'] || '').toLowerCase();
        const unzip = enc === 'gzip' ? zlib.createGunzip() : enc === 'deflate' ? zlib.createInflate() : enc === 'br' ? zlib.createBrotliDecompress() : null;
        const chunks = []; let size = 0, cut = false, done = false;
        const finish = () => { if (done) return; done = true; resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), body: Buffer.concat(chunks), cut }); };
        body = unzip || res;
        body.on('data', c => { size += c.length; if (size > maxBytes) { cut = true; chunks.push(c.slice(0, Math.max(0, c.length - (size - maxBytes)))); finish(); req.destroy(); body.destroy(); } else chunks.push(c); });
        body.on('end', finish);
        // A page that stops before its end is an error, never half a page. After the size limit it is this reader
        // that broke off, so what follows from that is no error.
        const broke = e => { if (cut) finish(); else stop(fail('The page broke off before it was complete.', e.code || 'ECONNRESET')); };
        res.on('error', broke);
        if (unzip) {
          // Every failure of the unpacking has to end here, also one that comes after the site's answer has ended:
          // a failure of a stream that nobody listens to ends the process. Z_BUF_ERROR: the packed page stops short.
          unzip.on('error', e => {
            if (e.code !== 'Z_BUF_ERROR') return cut ? finish() : stop(fail('The page could not be unpacked.', e.code));
            if (unzip.bytesWritten) broke(e); else finish();      // nothing was sent at all: an empty page, as a browser takes it
          });
          res.pipe(unzip);
        }
      }
      late.addEventListener('abort', () => stop(fail('The page took too long to load.', 'ETIMEDOUT')), { once: true });
      req.on('timeout', () => stop(fail('The page took too long to answer.', 'ETIMEDOUT')));
      req.on('error', reject); req.end();
    });
  }
  // raw: the address as the user gave it. Gives { url, status, type, cut } with text or base64; fails with code 400
  // for an address that is not read at all, and with the network's own error otherwise. gone: a signal that fires when
  // nobody waits for the page any more (the browser left): the reading ends then, as at its time limit.
  async function fetchPage(raw, gone) {
    let u; try { u = new URL(raw); } catch { throw fail('That is not a web address.', 400); }
    // The silence limit of a request starts again with every byte, so a site that sends a little now and then
    // could keep a request busy without end: the whole reading gets one limit as well.
    const late = new AbortController(), timer = setTimeout(() => late.abort(), totalMs);
    if (gone) { if (gone.aborted) late.abort(); else gone.addEventListener('abort', () => late.abort(), { once: true }); }
    try {
      for (let hop = 0; hop < 6; hop++) {
        if (!/^https?:$/.test(u.protocol)) throw fail('Only http and https pages can be read.', 400);
        if (u.username || u.password) throw fail('Addresses with a password are not read.', 400);
        const r = await getOnce(u, late.signal);
        if (r.redirect) { u = r.redirect; continue; }
        const binary = !/^(text\/|application\/(json|xml|xhtml\+xml|rss\+xml|atom\+xml|javascript|ld\+json))/i.test(r.type) || /pdf/i.test(r.type);
        // A file cut at the size limit is no file a reader can open (a PDF without its end): it is refused, not handed on
        // cut. A page of text cut there is read, and says it was cut.
        if (binary && r.cut) throw fail(`That file is larger than ${Math.max(1, Math.round(maxBytes / MB))} MB, so it was not read.`, 413);
        return { url: u.href, status: r.status, type: r.type.split(';')[0].trim(), cut: r.cut, ...(binary ? { base64: r.body.toString('base64') } : { text: decodeBody(r.body, r.type) }) };
      }
      throw fail('Too many redirects.', 400);
    } finally { clearTimeout(timer); }
  }
  function decodeBody(buf, type) {
    let cs = (/charset=([\w-]+)/i.exec(type) || [])[1];
    if (!cs) cs = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(buf.slice(0, 4096).toString('latin1')) || [])[1] || 'utf-8';
    try { return new TextDecoder(cs.toLowerCase()).decode(buf); } catch { return buf.toString('utf8'); }
  }

  const routes = [
    // While maxAtOnce pages are being read, or maxEach for this person, a read is refused at once: before the person's own
    // limit is asked, so that it is not one of their 60 a minute. A browser that leaves (the chat stopped, the tab closed)
    // ends its read. The counts go down whatever ended the read (an answer, an error, its time, the browser leaving).
    ['POST', '/fetch', async ({ email, body, reply, res }) => {
      const b = await body(), who = String(email || '');
      if (reading >= maxAtOnce) return reply(429, { error: 'Many pages are being read on this server right now. Try again in a moment.' });
      if ((readingFor.get(who) || 0) >= maxEach) return reply(429, { error: `Sleutel is already reading ${maxEach} page${maxEach === 1 ? '' : 's'} for you. Try again once ${maxEach === 1 ? 'it is' : 'one of them is'} read.` });
      if (!allowed(email)) return reply(429, { error: 'Too many pages read in a minute. Wait a moment.' });
      const left = new AbortController(), leave = () => { if (!res.writableEnded) left.abort(); };
      if (res && typeof res.on === 'function') res.on('close', leave);
      reading++; readingFor.set(who, (readingFor.get(who) || 0) + 1);
      try { return reply(200, await fetchPage(String(b.url || ''), left.signal)); }
      catch (e) { return reply(e.code === 400 ? 400 : e.code === 413 ? 413 : 502, { error: inWords(e) }); }
      finally {
        reading--;
        const n = readingFor.get(who) - 1; if (n > 0) readingFor.set(who, n); else readingFor.delete(who);
        if (res && typeof res.off === 'function') res.off('close', leave);
      }
    }],
  ];
  return { fetchPage, routes };
};
