'use strict';
// Who is calling. Signing in is done by Cloudflare Access, in front of the server: every request it lets through
// carries a token signed with one of the team's keys, and that token is checked here. DEV_EMAIL (for testing on
// your own computer only) skips the check. It brings no route: GET /me, which tells the page who signed in, is
// answered by the part of sync (storage.js), as it tells the account's lock, the limits and the trash besides.
const crypto = require('crypto');

// team: the address of the Cloudflare Access team; auds: the application tags a token may be for;
// allowed: the e-mail addresses that may come in (empty: everyone the team lets through).
// log(...): where it is written down that the keys could not be fetched. askMs: how long Cloudflare gets to answer.
module.exports = function createAuth({ team, auds, allowed, devEmail, fetch, now, log = () => {}, askMs = 5000 }) {
  let certs = { at: 0, keys: new Map() };   // the team's public keys, and when they were fetched
  let asked = null;                         // when Cloudflare was last asked for them, whether that worked or not
  let asking = null;                        // the request for the keys that is under way: whoever needs them meanwhile waits for it
  // Was t less than ms ago? A clock that was set back does not count as "a moment ago".
  const ago = (t, ms) => t !== null && now() >= t && now() - t < ms;
  async function download() {
    const res = await fetch(`${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(askMs) });
    if (!res.ok) throw new Error(`certs ${res.status}`);
    const j = await res.json(), keys = new Map();
    (j.keys || []).forEach(k => { try { keys.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })); } catch {} });
    if (!keys.size) throw new Error('certs without a usable key');      // an answer that would leave nobody a way in is not taken
    certs = { at: now(), keys };
  }
  // The keys to check a token with. unknown: the token names a key that is not among the ones in memory.
  async function loadCerts(unknown) {
    const have = certs.keys.size > 0;
    if (have && !unknown && ago(certs.at, 3600e3)) return certs.keys;      // kept for an hour
    // With keys in memory Cloudflare is asked at most once a minute, whatever the reason: the keys are an hour old,
    // the last try failed, or a token names a key that is not there (anyone can send tokens with made-up names).
    if (have && !asking && ago(asked, 60e3)) return certs.keys;
    if (!asking) { asked = now(); asking = download().finally(() => { asking = null; }); }
    try { await asking; }
    catch (e) {
      // One download that fails must not sign everybody out: the keys from before are still the team's keys.
      if (!certs.keys.size) throw e;
      log('the keys of Cloudflare Access could not be fetched, the ones from before stay in use:', e.message);
    }
    return certs.keys;
  }
  const b64json = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
  async function verifyJwt(token) {
    const parts = (token || '').split('.');
    if (parts.length !== 3) throw new Error('no token');
    const head = b64json(parts[0]), body = b64json(parts[1]);
    if (head.alg !== 'RS256') throw new Error('alg');
    let key = (await loadCerts(false)).get(head.kid);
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
  // Is this address on the list of the server? Without a list everyone is whom Cloudflare lets through.
  const onList = email => !allowed.length || allowed.includes(email);
  // headers: those of the request. Gives the caller's e-mail address in lower case; fails with the reason when
  // the caller is not signed in.
  async function whoIs(headers) {
    if (devEmail) return devEmail;
    const email = await verifyJwt(headers['cf-access-jwt-assertion']);
    if (!onList(email)) throw new Error('not allowed');
    return email;
  }
  // Could this address still come in, as far as the server itself can tell? For work that is done while nobody
  // is signed in (scheduled tasks). What Cloudflare would say does not show here.
  const mayEnter = email => (devEmail ? email === devEmail : onList(email));

  return { whoIs, mayEnter, routes: [] };
};
