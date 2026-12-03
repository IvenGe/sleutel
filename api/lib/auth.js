'use strict';
// Who is calling. Signing in is done by Cloudflare Access, in front of the server: every request it lets through
// carries a token signed with one of the team's keys, and that token is checked here. DEV_EMAIL (for testing on
// your own computer only) skips the check. Also the route GET /me.
const crypto = require('crypto');

// team: the address of the Cloudflare Access team; auds: the application tags a token may be for;
// allowed: the e-mail addresses that may come in (empty: everyone the team lets through).
module.exports = function createAuth({ team, auds, allowed, devEmail, fetch, now }) {
  let certs = { at: 0, keys: new Map() };   // the team's public keys, and when they were fetched
  async function loadCerts(force) {
    if (!force && now() - certs.at < 3600e3 && certs.keys.size) return certs.keys;
    const res = await fetch(`${team}/cdn-cgi/access/certs`);
    if (!res.ok) throw new Error(`certs ${res.status}`);
    const j = await res.json(), keys = new Map();
    (j.keys || []).forEach(k => { try { keys.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })); } catch {} });
    certs = { at: now(), keys };
    return keys;
  }
  const b64json = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
  async function verifyJwt(token) {
    const parts = (token || '').split('.');
    if (parts.length !== 3) throw new Error('no token');
    const head = b64json(parts[0]), body = b64json(parts[1]);
    if (head.alg !== 'RS256') throw new Error('alg');
    let key = (await loadCerts()).get(head.kid);
    if (!key) key = (await loadCerts(true)).get(head.kid);      // the team may have a new key since the last look
    if (!key) throw new Error('unknown key');
    const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, Buffer.from(parts[2], 'base64url'));
    if (!ok) throw new Error('signature');
    const time = Math.floor(now() / 1000);
    if (body.exp && time > body.exp + 30) throw new Error('expired');
    if (body.nbf && time + 30 < body.nbf) throw new Error('not yet valid');
    if (body.iss !== team) throw new Error('issuer');
    const aud = Array.isArray(body.aud) ? body.aud : [body.aud];
    if (!aud.some(a => auds.includes(a))) throw new Error('audience');
    if (!body.email) throw new Error('no e-mail in token');
    return String(body.email).toLowerCase();
  }
  // headers: those of the request. Gives the caller's e-mail address in lower case; fails with the reason when
  // the caller is not signed in.
  async function whoIs(headers) {
    if (devEmail) return devEmail;
    const email = await verifyJwt(headers['cf-access-jwt-assertion']);
    if (allowed.length && !allowed.includes(email)) throw new Error('not allowed');
    return email;
  }

  return { whoIs, routes: [['GET', '/me', ({ email, reply }) => reply(200, { email })]] };
};
