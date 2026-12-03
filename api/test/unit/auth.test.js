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
function cloudflare(keys = [jwk(team, 'key-1')]) {
  const cf = { keys, asked: [], down: null };
  cf.fetch = async url => { cf.asked.push(url); if (cf.down) return cf.down(); return { ok: true, status: 200, json: async () => ({ keys: cf.keys }) }; };
  return cf;
}
function setup({ allowed = [], devEmail = '', keys } = {}) {
  const clock = fakeClock(), cf = cloudflare(keys);
  const auth = createAuth({ team: TEAM, auds: [AUD, 'another-aud'], allowed, devEmail, fetch: cf.fetch, now: clock.now });
  return { clock, cf, auth, who: t => auth.whoIs(t === undefined ? {} : { 'cf-access-jwt-assertion': t }) };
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
  cf.keys = [jwk(team, 'key-1'), jwk(next, 'key-2')];              // the team got a new key
  assert.equal(await who(token(clock, {}, { keys: next, head: { kid: 'key-2' } })), 'ann@example.com');
  assert.equal(cf.asked.length, 2);
  await refused(who(token(clock, {}, { head: { kid: 'key-9' } })), 'unknown key');
  assert.equal(cf.asked.length, 3);                                // known problem, kept: every unknown key asks again
});

test('a key that cannot be read is skipped, the others still count', async () => {
  const { clock, who } = setup({ keys: [{ kty: 'RSA', kid: 'broken', n: '!', e: '!' }, jwk(team, 'key-1')] });
  assert.equal(await who(token(clock)), 'ann@example.com');
});

test('when Cloudflare cannot be asked for its keys, nobody comes in', async () => {
  const { clock, cf, who } = setup();
  cf.down = () => ({ ok: false, status: 500, json: async () => ({}) });
  await refused(who(token(clock)), 'certs 500');
  cf.down = () => { throw new Error('fetch failed'); };
  await refused(who(token(clock)), 'fetch failed');
  cf.down = null;
  assert.equal(await who(token(clock)), 'ann@example.com');
});

test('with DEV_EMAIL everyone is that address and nothing is checked', async () => {
  const { cf, who } = setup({ devEmail: 'dev@example.com', allowed: ['someone-else@example.com'] });
  assert.equal(await who(undefined), 'dev@example.com');
  assert.equal(await who('not.a.token'), 'dev@example.com');
  assert.equal(cf.asked.length, 0);
});

test('GET /me tells the caller who they are', async () => {
  const { auth } = setup();
  const r = await call(auth, 'GET', '/me', { email: 'ann@example.com' });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { email: 'ann@example.com' });
  assert.equal(r.bodyReads, 0);
});
