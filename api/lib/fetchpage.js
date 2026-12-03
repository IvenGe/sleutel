'use strict';
// Reading a web page for the user: the browser cannot fetch pages of other sites, so the server does it. Follows
// redirects, unpacks compressed answers, stops at a size limit, and gives text as text and anything else as
// base64. Also the route POST /fetch. Not here: which addresses count as private (addresses.js).
const net = require('net');
const zlib = require('zlib');

// http, https: what makes the request (node's modules). privateIp(ip): is this address private?
// lookup: finds the address of a name and refuses private ones. allowed(email): may this person read one more page?
module.exports = function createPageReader({ http, https, privateIp, lookup, allowed, maxBytes = 8 * 1024 * 1024, timeoutMs = 15000 }) {
  function getOnce(u) {
    return new Promise((resolve, reject) => {
      const mod = u.protocol === 'https:' ? https : http;
      if (net.isIP(u.hostname.replace(/^\[|\]$/g, '')) && privateIp(u.hostname.replace(/^\[|\]$/g, ''))) return reject(Object.assign(new Error('That address is not on the public internet.'), { code: 'EPRIVATE' }));
      const req = mod.request(u, { method: 'GET', lookup, timeout: timeoutMs, headers: {
        'user-agent': 'Mozilla/5.0 (compatible; Sleutel/1.0; +https://sleutel.schreiffaut.be)', accept: 'text/html,application/xhtml+xml,application/pdf,text/plain,application/json;q=0.9,*/*;q=0.5',
        'accept-language': 'en;q=0.9,nl;q=0.8,fr;q=0.7', 'accept-encoding': 'gzip, deflate, br' } }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve({ redirect: new URL(res.headers.location, u) }); }
        const enc = (res.headers['content-encoding'] || '').toLowerCase();
        const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
        const chunks = []; let size = 0, cut = false;
        stream.on('data', c => { size += c.length; if (size > maxBytes) { cut = true; chunks.push(c.slice(0, Math.max(0, c.length - (size - maxBytes)))); req.destroy(); stream.destroy(); finish(); } else chunks.push(c); });
        let done = false; const finish = () => { if (done) return; done = true; resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), body: Buffer.concat(chunks), cut }); };
        stream.on('end', finish); stream.on('error', e => { if (cut) finish(); else reject(e); });
      });
      req.on('timeout', () => req.destroy(Object.assign(new Error('The page took too long to answer.'), { code: 'ETIMEDOUT' })));
      req.on('error', reject); req.end();
    });
  }
  // raw: the address as the user gave it. Gives { url, status, type, cut } with text or base64; fails with code 400
  // for an address that is not read at all, and with the network's own error otherwise.
  async function fetchPage(raw) {
    let u; try { u = new URL(raw); } catch { throw Object.assign(new Error('That is not a web address.'), { code: 400 }); }
    for (let hop = 0; hop < 6; hop++) {
      if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Only http and https pages can be read.'), { code: 400 });
      if (u.username || u.password) throw Object.assign(new Error('Addresses with a password are not read.'), { code: 400 });
      const r = await getOnce(u);
      if (r.redirect) { u = r.redirect; continue; }
      const binary = !/^(text\/|application\/(json|xml|xhtml\+xml|rss\+xml|atom\+xml|javascript|ld\+json))/i.test(r.type) || /pdf/i.test(r.type);
      return { url: u.href, status: r.status, type: r.type.split(';')[0].trim(), cut: r.cut, ...(binary ? { base64: r.body.toString('base64') } : { text: decodeBody(r.body, r.type) }) };
    }
    throw Object.assign(new Error('Too many redirects.'), { code: 400 });
  }
  function decodeBody(buf, type) {
    let cs = (/charset=([\w-]+)/i.exec(type) || [])[1];
    if (!cs) cs = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(buf.slice(0, 4096).toString('latin1')) || [])[1] || 'utf-8';
    try { return new TextDecoder(cs.toLowerCase()).decode(buf); } catch { return buf.toString('utf8'); }
  }

  const routes = [
    ['POST', '/fetch', async ({ email, body, reply }) => {
      const b = await body();
      if (!allowed(email)) return reply(429, { error: 'Too many pages read in a minute. Wait a moment.' });
      try { return reply(200, await fetchPage(String(b.url || ''))); }
      catch (e) { return reply(e.code === 400 ? 400 : 502, { error: e.code === 'EPRIVATE' ? 'That address is not on the public internet.' : e.code === 'ENOTFOUND' ? 'That website does not exist.' : e.message || 'The page could not be read.' }); }
    }],
  ];
  return { fetchPage, routes };
};
