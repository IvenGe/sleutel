'use strict';
// Who is calling (lib/auth.js): the check of a Cloudflare Access token, with a key pair made here, a made-up
// Cloudflare that hands out the public key, and a clock that only moves when the test says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const createAuth = require('../../lib/auth');
const { fakeClock, call } = require('./fakes');

const TEAM = 'https://team.example.com', AUD = 'aud-of-this-app';
const pair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const team = pair(), stranger = pair();
const jwk = (keys, kid) => ({ ...keys.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' });
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');

// A token as Cloudflare makes it. claims: what is different from a good token. head: the same for the first part.
function token(clock, claims = {}, { keys = team, head = {} } = {}) {
  const time = Math.floor(clock.now() / 1000);
  const h = b64({ alg: 'RS256', kid: 'key-1', typ: 'JWT', ...head });
  const p = b64({ iss: TEAM, aud: [AUD], email: 'Ann@Example.com', iat: time, nbf: time, exp: time + 3600, ...claims });
  return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(h + '.' + p), keys.privateKey).toString('base64url')}`;
}
// A Cloudflare that gives the keys in `keys` (a list that the test may change) and counts how often it is asked.
// down: a function that answers in its place (it gets what fetch got). hold(): no answer until what it gives is called.
function cloudflare(keys = [jwk(team, 'key-1')]) {
  const cf = { keys, asked: [], options: [], down: null, held: null };
  cf.fetch = async (url, options) => {
    cf.asked.push(url); cf.options.push(options);
    if (cf.held) await cf.held;
    if (cf.down) return cf.down(url, options);
    return { ok: true, status: 200, json: async () => ({ keys: cf.keys }) };
  };
  cf.hold = () => { let go; cf.held = new Promise(r => (go = r)); return () => { cf.held = null; go(); }; };
  return cf;
}
function setup({ allowed = [], devEmail = '', keys, askMs } = {}) {
  const clock = fakeClock(), cf = cloudflare(keys), logged = [];
  const auth = createAuth({ team: TEAM, auds: [AUD, 'another-aud'], allowed, devEmail, fetch: cf.fetch, now: clock.now, log: (...a) => logged.push(a.join(' ')), ...(askMs ? { askMs } : {}) });
  return { clock, cf, auth, logged, who: t => auth.whoIs(t === undefined ? {} : { 'cf-access-jwt-assertion': t }) };
}
const refused = (promise, why) => assert.rejects(promise, e => { assert.equal(e.message, why); return true; });

test('a good token gives the e-mail address in it, in lower case', async () => {
  const { clock, cf, who } = setup();
  assert.equal(await who(token(clock)), 'ann@example.com');
  assert.deepEqual(cf.asked, [TEAM + '/cdn-cgi/access/certs']);
});

test('no token, or something that is not a token, is refused', async () => {
  const { who, cf } = setup();
  await refused(who(undefined), 'no token');
  await refused(who(''), 'no token');
  await refused(who('abc.def'), 'no token');
  await refused(who('a.b.c.d'), 'no token');
  await assert.rejects(who('!!!.???.###'));        // three parts that are not JSON
  assert.equal(cf.asked.length, 0);                // Cloudflare is not asked for keys for any of these
});

test('a token that is not signed with RS256 is refused before any key is looked at', async () => {
  const { clock, who, cf } = setup();
  await refused(who(token(clock, {}, { head: { alg: 'none' } })), 'alg');
  await refused(who(token(clock, {}, { head: { alg: 'HS256' } })), 'alg');
  assert.equal(cf.asked.length, 0);
});

test('a token signed by someone else, or changed after signing, is refused', async () => {
  const { clock, who } = setup();
  await refused(who(token(clock, {}, { keys: stranger })), 'signature');
  const [h, , s] = token(clock).split('.'), other = b64({ iss: TEAM, aud: [AUD], email: 'eve@example.com', exp: Math.floor(clock.now() / 1000) + 3600 });
  await refused(who(`${h}.${other}.${s}`), 'signature');
});

test('a token is refused after it expired and before it starts, with half a minute of slack', async () => {
  const { clock, who } = setup(), time = Math.floor(clock.now() / 1000);
  assert.equal(await who(token(clock, { exp: time - 30 })), 'ann@example.com');
  await refused(who(token(clock, { exp: time - 31 })), 'expired');
  assert.equal(await who(token(clock, { nbf: time + 30 })), 'ann@example.com');
  await refused(who(token(clock, { nbf: time + 31 })), 'not yet valid');
  const t = token(clock);                          // good for an hour
  clock.tick(3630e3); assert.equal(await who(t), 'ann@example.com');
  clock.tick(1000); await refused(who(t), 'expired');
});

test('a token of another team or for another application is refused', async () => {
  const { clock, who } = setup();
  await refused(who(token(clock, { iss: 'https://other.example.com' })), 'issuer');
  await refused(who(token(clock, { iss: TEAM + '/' })), 'issuer');
  await refused(who(token(clock, { aud: ['something-else'] })), 'audience');
  await refused(who(token(clock, { aud: undefined })), 'audience');
  assert.equal(await who(token(clock, { aud: 'another-aud' })), 'ann@example.com');           // one tag, not in a list
  assert.equal(await who(token(clock, { aud: ['x', AUD] })), 'ann@example.com');              // one of several fits
});

test('a token without an e-mail address is refused', async () => {
  const { clock, who } = setup();
  await refused(who(token(clock, { email: undefined })), 'no e-mail in token');
  await refused(who(token(clock, { email: '' })), 'no e-mail in token');
});

test('with a list of allowed addresses, only those come in', async () => {
  const { clock, who } = setup({ allowed: ['ann@example.com'] });
  assert.equal(await who(token(clock)), 'ann@example.com');
  await refused(who(token(clock, { email: 'bob@example.com' })), 'not allowed');
});

test('the keys are asked for once and kept for an hour', async () => {
  const { clock, cf, who } = setup();
  await who(token(clock)); await who(token(clock));
  clock.tick(3599e3); await who(token(clock));
  assert.equal(cf.asked.length, 1);
  clock.tick(1000); await who(token(clock));
  assert.equal(cf.asked.length, 2);
});

test('a token signed with a key that is not known yet makes it ask for the keys once more', async () => {
  const { clock, cf, who } = setup(), next = pair();
  await who(token(clock));
  clock.tick(60e3);
  cf.keys = [jwk(team, 'key-1'), jwk(next, 'key-2')];              // the team got a new key
  assert.equal(await who(token(clock, {}, { keys: next, head: { kid: 'key-2' } })), 'ann@example.com');
  assert.equal(cf.asked.length, 2);
  assert.equal(await who(token(clock)), 'ann@example.com');        // the key from before still counts
});

test('tokens that name keys nobody knows make it ask Cloudflare at most once a minute', async () => {
  const { clock, cf, who } = setup();
  await who(token(clock)); assert.equal(cf.asked.length, 1);
  for (let k = 0; k < 25; k++) await refused(who(token(clock, {}, { head: { kid: 'made-up-' + k } })), 'unknown key');
  assert.equal(cf.asked.length, 1);                                // the keys were fetched a moment ago: a made-up name changes nothing
  clock.tick(60e3);
  for (let k = 0; k < 25; k++) await refused(who(token(clock, {}, { head: { kid: 'made-up-' + k } })), 'unknown key');
  assert.equal(cf.asked.length, 2);                                // one look, not twenty-five
  clock.tick(59e3); await refused(who(token(clock, {}, { head: { kid: 'key-9' } })), 'unknown key'); assert.equal(cf.asked.length, 2);
  clock.tick(1000); await refused(who(token(clock, {}, { head: { kid: 'key-9' } })), 'unknown key'); assert.equal(cf.asked.length, 3);
  assert.equal(await who(token(clock)), 'ann@example.com');        // and the people with a real token never noticed
});

test('requests that come in while the keys are being fetched wait for that one request', async () => {
  const { clock, cf, who } = setup(), next = pair();
  await who(token(clock)); clock.tick(60e3);
  cf.keys = [jwk(team, 'key-1'), jwk(next, 'key-2')];
  const go = cf.hold(), fresh = () => who(token(clock, {}, { keys: next, head: { kid: 'key-2' } }));
  const waiting = [fresh(), fresh(), fresh(), who(token(clock))];
  await new Promise(r => setImmediate(r)); go();
  assert.deepEqual(await Promise.all(waiting), Array(4).fill('ann@example.com'));      // nobody was turned away because the new key was still on its way
  assert.equal(cf.asked.length, 2);
});

test('a key that cannot be read is skipped, the others still count', async () => {
  const { clock, who } = setup({ keys: [{ kty: 'RSA', kid: 'broken', n: '!', e: '!' }, jwk(team, 'key-1')] });
  assert.equal(await who(token(clock)), 'ann@example.com');
});

test('when Cloudflare cannot be asked for its keys and the server never had them, nobody comes in', async () => {
  const { clock, cf, who, logged } = setup();
  cf.down = () => ({ ok: false, status: 500, json: async () => ({}) });
  await refused(who(token(clock)), 'certs 500');
  cf.down = () => { throw new Error('fetch failed'); };
  await refused(who(token(clock)), 'fetch failed');
  cf.down = () => ({ ok: true, status: 200, json: async () => ({ keys: [] }) });
  await refused(who(token(clock)), 'certs without a usable key');
  cf.down = null;
  assert.equal(await who(token(clock)), 'ann@example.com');        // it is asked again at the next request: no minute of waiting when there is nothing to go on with
  assert.equal(cf.asked.length, 4); assert.deepEqual(logged, []);
});

test('when Cloudflare cannot be asked for its keys, the keys the server still has stay in use, and it asks again a minute later', async () => {
  const { clock, cf, who, logged } = setup();
  await who(token(clock));
  clock.tick(3660e3);                                              // over an hour later: time to fetch the keys again
  for (const down of [() => ({ ok: false, status: 503, json: async () => ({}) }), () => { throw new Error('fetch failed'); }, () => ({ ok: true, status: 200, json: async () => ({ keys: [] }) }), () => ({ ok: true, status: 200, json: async () => { throw new Error('no JSON'); } })]) {
    cf.down = down; const n = cf.asked.length;
    assert.equal(await who(token(clock)), 'ann@example.com');      // nobody is signed out because one download failed
    assert.equal(cf.asked.length, n + 1);
    clock.tick(59e3); assert.equal(await who(token(clock)), 'ann@example.com'); assert.equal(cf.asked.length, n + 1);      // not at every request
    clock.tick(1000);
  }
  assert.deepEqual(logged, ['certs 503', 'fetch failed', 'certs without a usable key', 'no JSON'].map(why => 'the keys of Cloudflare Access could not be fetched, the ones from before stay in use: ' + why));
  const next = pair(); cf.down = null; cf.keys = [jwk(next, 'key-2')];          // Cloudflare is back, with another key
  assert.equal(await who(token(clock, {}, { keys: next, head: { kid: 'key-2' } })), 'ann@example.com');
  await refused(who(token(clock)), 'unknown key');                 // the old key is gone from the list of the team, so it no longer counts
});

test('Cloudflare gets a few seconds to answer; a request for the keys that hangs does not keep everybody waiting', async () => {
  const { clock, cf, who } = setup({ askMs: 20 });
  const hang = (url, options) => new Promise((_, no) => options.signal.addEventListener('abort', () => no(options.signal.reason)));
  const awake = setInterval(() => {}, 5);      // the timer of such a limit does not keep a process going by itself; a server that listens does
  try {
    cf.down = hang;
    await assert.rejects(who(token(clock)), e => e.name === 'TimeoutError');      // never had the keys: nobody comes in, but the request ends
    cf.down = null; await who(token(clock)); clock.tick(3660e3); cf.down = hang;
    assert.equal(await who(token(clock)), 'ann@example.com');        // with keys in memory the wait ends and they stay in use
    assert.ok(cf.options.every(o => o.signal instanceof AbortSignal));
  } finally { clearInterval(awake); }
});

test('a clock that was set back does not stop the server from asking for the keys', async () => {
  const { clock, cf, who } = setup(), next = pair();
  await who(token(clock));
  clock.set(clock.now() - 86400e3);
  cf.keys = [jwk(team, 'key-1'), jwk(next, 'key-2')];
  assert.equal(await who(token(clock, {}, { keys: next, head: { kid: 'key-2' } })), 'ann@example.com');
  assert.equal(cf.asked.length, 2);
});

test('mayEnter says whether an address could still come in: on the list when there is one, and only the test address with DEV_EMAIL', () => {
  assert.equal(setup().auth.mayEnter('anyone@example.com'), true);                // no list: Cloudflare decides alone
  const listed = setup({ allowed: ['ann@example.com'] }).auth;
  assert.equal(listed.mayEnter('ann@example.com'), true); assert.equal(listed.mayEnter('former@example.com'), false);
  const dev = setup({ devEmail: 'dev@example.com', allowed: ['ann@example.com'] }).auth;
  assert.equal(dev.mayEnter('dev@example.com'), true); assert.equal(dev.mayEnter('ann@example.com'), false);
});

test('with DEV_EMAIL everyone is that address and nothing is checked', async () => {
  const { cf, who } = setup({ devEmail: 'dev@example.com', allowed: ['someone-else@example.com'] });
  assert.equal(await who(undefined), 'dev@example.com');
  assert.equal(await who('not.a.token'), 'dev@example.com');
  assert.equal(cf.asked.length, 0);
});

test('auth brings no route of its own: GET /me, which tells the caller who they are, is answered by the part of sync, which knows the lock, the limits and the trash besides (storage.js, SYNC-DESIGN 3.3)', async () => {
  const { auth } = setup();
  assert.deepEqual(auth.routes, []);
  assert.deepEqual(await call(auth, 'GET', '/me', { email: 'ann@example.com' }), { found: false });
});
