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

/* ---------------- addresses that look like others ---------------- */
// Lower case folds some characters to the letters of another address: U+212A KELVIN SIGN becomes k, so that K-sign+ate@
// would be kate@ (her account folder, which is the hash of the address, her line of the file of limits, her place on
// ALLOWED_EMAILS, and the owner's rights if she is the owner). Such an address is refused at sign-in, with words of its
// own, as is one with a character that NFKC changes (a fullwidth letter, a ligature: a mail system may read it as the
// plain one) or a capital outside A to Z (U+0130, a dotted capital I, becomes i and a dot). Every other address is read in
// lower case exactly as before. Written with escapes, so that the test says which character it is.
const LOOK_ALIKE = 'This address holds characters that look like others. Sign in with the address as it is written in plain letters.';
const LOOKS = {
  'the Kelvin sign for K': '\u212Aate@example.test',
  'the Kelvin sign in capitals': '\u212AATE@EXAMPLE.TEST',
  'a fullwidth k': '\uFF4Bate@example.test',
  'a fullwidth capital K': '\uFF2Bate@example.test',
  'a fullwidth letter in the domain': 'kate@ex\uFF41mple.test',
  'the ligature fi': '\uFB01ona@example.test',
  'a Turkish dotted capital I': '\u0130da@example.test',
  'an e with its accent as a second character, which NFKC puts together': 'rene\u0301e@example.test',
  'an accented capital, which lower case decides': 'REN\u00C9E@example.test',
};
const lookAlike = e => { assert.equal(e.message, LOOK_ALIKE); assert.equal(e.status, 403); return true; };
// The folder of an account, as accounts.js userDir names it: the start of the sha256 of the address of the sign-in.
const folder = email => crypto.createHash('sha256').update(email).digest('hex').slice(0, 32);

test('an address with a character that looks like another is refused at sign-in with words of its own (403), and never becomes the address it looks like', async () => {
  const { clock, who } = setup();
  for (const [what, email] of Object.entries(LOOKS)) await assert.rejects(who(token(clock, { email })), lookAlike, what);
  // Also where the plain address is on the list: the look-alike does not take its place there, and is told why it is refused.
  const listed = setup({ allowed: ['kate@example.test'] });
  await assert.rejects(listed.who(token(listed.clock, { email: '\u212Aate@example.test' })), lookAlike);
  assert.equal(await listed.who(token(listed.clock, { email: 'Kate@example.test' })), 'kate@example.test');
});

test('every other address is read in lower case exactly as before, so that no account moves to another folder', async () => {
  const { clock, who } = setup();
  // Plain, mixed case in A to Z, an accented lower-case letter (which NFKC keeps), a plus part; and the folders they had on 5dbb3b2.
  const kept = [['Ann@Example.com', 'ann@example.com', '71d4f55f72fa128dfb468a1a3901507c'], ['Kate@Example.Test', 'kate@example.test', 'e104af86f7f63bfa87c40c1bd4cfda5d'],
    ['ren\u00E9e@example.test', 'ren\u00E9e@example.test', '1aece6814ae5d3b587e187abf9f6d97c'], ['FIRST.Last+site@Sub.Example.test', 'first.last+site@sub.example.test', 'e561652f30ee2e7142942fc5458ef9a7']];
  for (const [email, read, dir] of kept) {
    const got = await who(token(clock, { email }));
    assert.equal(got, read, email); assert.equal(folder(got), dir, email);
  }
  // A letter of another alphabet that merely looks the same (a Cyrillic о) has no fold to a plain letter: it is another
  // address, with a folder of its own, as before.
  assert.equal(await who(token(clock, { email: '\u043Ewner@example.test' })), '\u043Ewner@example.test');
});

test('an address that looks like others could not come in, so no scheduled task runs for it', () => {
  const open = setup().auth, listed = setup({ allowed: ['kate@example.test'] }).auth;
  for (const [what, email] of Object.entries(LOOKS)) { assert.equal(open.mayEnter(email), false, what); assert.equal(listed.mayEnter(email), false, what); }
  assert.equal(open.mayEnter('ren\u00E9e@example.test'), true); assert.equal(listed.mayEnter('kate@example.test'), true);
});

test('addressOf: the address as the server keeps it, or null for one that looks like others', () => {
  const { addressOf } = createAuth;
  assert.deepEqual(['Kate@Example.Test', 'ren\u00E9e@example.test', ''].map(addressOf), ['kate@example.test', 'ren\u00E9e@example.test', '']);
  for (const [what, email] of Object.entries(LOOKS)) assert.equal(addressOf(email), null, what);
  assert.deepEqual([undefined, null, 5, {}].map(addressOf), [null, null, null, null]);
});

// What addressOf keeps is read again (ledger.js limitOf, mayEnter, the check of the owner, config.js): it must read the
// same, or the sign-in and those disagree. A capital A to Z before a combining mark that NFKC joins only to the lower-case
// letter (J and a caron: U+01F0 is a small j with a caron, and there is no capital one) passes NFKC as it is written, and
// its lower case does not; the lower case of U+0130 that an account of before kept (i and a combining dot) is a look-alike
// of i. Both are refused, as is a lone surrogate: the hash of an account folder writes each as U+FFFD, so that three
// addresses would share one folder.
test('what addressOf keeps reads the same again, and an i with a combining dot or a lone surrogate is refused', async () => {
  const { addressOf } = createAuth;
  const joined = ['J\u030C@example.test', 'H\u0331@example.test', 'T\u0308@example.test', 'W\u030A@example.test', 'Y\u030A@example.test'];
  for (const e of [...joined, 'i\u0307da@example.test', 'kate\uD800@example.test', 'kate\uDC00@example.test']) assert.equal(addressOf(e), null, JSON.stringify(e));
  for (let L = 0x41; L <= 0x5A; L++) for (let m = 0x300; m <= 0x36F; m++) {
    const e = String.fromCharCode(L, m) + '@example.test', a = addressOf(e);
    if (a !== null) assert.equal(addressOf(a), a, JSON.stringify(e));
  }
  // U+FFFD itself is a character as any other: its address keeps its folder, now its own.
  assert.equal(addressOf('kate\uFFFD@example.test'), 'kate\uFFFD@example.test');
  const { clock, who, auth } = setup();
  for (const email of [...joined, 'i\u0307da@example.test', 'kate\uD800@example.test']) await assert.rejects(who(token(clock, { email })), lookAlike, JSON.stringify(email));
  // An account made before with the lower case of U+0130 (a sign-in as \u0130da@ kept i and a combining dot) cannot come
  // in, so that its scheduled tasks no longer run on the site's key and its devices are refused.
  assert.equal(auth.mayEnter('i\u0307da@example.test'), false);
  assert.equal(auth.mayEnter('j\u030C@example.test'), false);
  assert.equal(auth.mayEnter('ida@example.test'), true);
});
