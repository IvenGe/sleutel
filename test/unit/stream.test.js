'use strict';
// How a reply waits and keeps watch while it is written (web/app/chat/stream.js), checked without a browser: which
// errors of a service mean it is busy, how long to wait before asking again, a wait that Stop ends at once, and the
// watchdog that notices a stream that went silent.
//   node --test test/unit/stream.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'chat', 'stream.js')));
const err = (status, message = '') => Object.assign(new Error(message), status ? { status } : {});

test('busy: 429, 503 and 529 are worth a wait; other errors, and a limit of the account, are not', async () => {
  const { busyOf } = await load();
  assert.deepEqual([429, 503, 529].map(s => busyOf(err(s, 'Overloaded'))), [true, true, true]);
  assert.deepEqual([500, 502, 504, 400, 401, 413].map(s => busyOf(err(s, 'Something'))), [false, false, false, false, false, false]);
  assert.equal(busyOf(err(0, 'Failed to fetch')), false, 'an error without a status');
  assert.equal(busyOf(Object.assign(new TypeError('network error'))), false);
  // OpenAI answers a used-up account with 429 too: no wait cures that.
  assert.equal(busyOf(err(429, 'You exceeded your current quota, please check your plan and billing details.')), false);
  for (const m of ['Your credit balance is too low.', 'Monthly spend limit reached.', 'Billing hard limit has been reached.']) assert.equal(busyOf(err(429, m)), false, m);
  assert.equal(busyOf(err(429, 'Rate limit reached for requests per minute.')), true);
  assert.equal(busyOf(null), false);
});

test('busy: the wait the service asks for, else 2, 6 and 15 s; never more than three waits, nor one over a minute', async () => {
  const { busyWait, PATIENCE } = await load();
  const after = s => Object.assign(err(429, 'Slow down.'), { retryAfter: s });
  assert.deepEqual([busyWait(after(0), 0), busyWait(after(7), 0), busyWait(after(7), 2), busyWait(after(60), 1), busyWait(after(61), 0)], [0, 7000, 7000, 60000, null]);
  assert.deepEqual([0, 1, 2, 3].map(k => busyWait(err(529), k)), [2000, 6000, 15000, null]);
  assert.equal(busyWait(after(5), 3), null, 'a fourth wait does not come, also when the service names one');
  assert.equal(busyWait(after(1.5), 0), 1500);
  assert.deepEqual([PATIENCE.busy, PATIENCE.most, PATIENCE.late, PATIENCE.pauses], [[2000, 6000, 15000], 60, 5000, 6]);
  assert.deepEqual(PATIENCE.silent, { anthropic: 90e3, responses: 300e3, chat: 300e3, local: 600e3 });
  // A test of the page sets shorter waits: they are read each time.
  const was = PATIENCE.busy; PATIENCE.busy = [300, 300, 300];
  try { assert.deepEqual([0, 1, 2, 3].map(k => busyWait(err(503), k)), [300, 300, 300, null]); } finally { PATIENCE.busy = was; }
});

test('a pause ends after its time, and at once when the reply is stopped', async () => {
  const { pause } = await load();
  let t = Date.now(); await pause(60, new AbortController().signal);
  assert.ok(Date.now() - t >= 55, 'it waited');
  await pause(0);
  const ctl = new AbortController(); t = Date.now();
  setTimeout(() => ctl.abort(), 30);
  await assert.rejects(pause(5000, ctl.signal), e => e.name === 'AbortError');
  assert.ok(Date.now() - t < 1000, 'Stop ended the wait at once');
  t = Date.now();
  await assert.rejects(pause(5000, ctl.signal), e => e.name === 'AbortError');
  assert.ok(Date.now() - t < 100, 'a reply stopped before the wait does not wait at all');
});

// A clock for the watchdog that the test moves: tick() lets each timer fire at its own time, jump() lets them fire
// only at the end, as in a tab that was frozen meanwhile.
function fakeClock() {
  let t = 0, timers = [];
  const due = upTo => timers.filter(x => x.at <= upTo).sort((a, b) => a.at - b.at)[0];
  return {
    now: () => t,
    set: (f, ms) => { const x = { f, at: t + ms }; timers.push(x); return x; },
    clear: x => { timers = timers.filter(y => y !== x); },
    tick(to) { for (let x; (x = due(to));) { timers = timers.filter(y => y !== x); t = x.at; x.f(); } t = to; },
    jump(to) { t = to; for (let x; (x = due(to));) { timers = timers.filter(y => y !== x); x.f(); } },
    get armed() { return timers.length; },
  };
}

test('the watchdog: silence for its time ends the attempt once; every piece of the stream moves it on', async () => {
  const { silence } = await load();
  const clock = fakeClock(); let fired = 0;
  silence(1000, () => fired++, clock);
  clock.tick(999); assert.equal(fired, 0);
  clock.tick(1000); assert.equal(fired, 1);
  clock.tick(9000); assert.equal(fired, 1, 'once');
  assert.equal(clock.armed, 0, 'nothing left to fire');
  // A piece of the stream just before the time: the watchdog then waits for its time from that piece on.
  const c2 = fakeClock(); let f2 = 0;
  const dog = silence(1000, () => f2++, c2);
  c2.tick(999); dog.poke();
  c2.tick(1998); assert.equal(f2, 0);
  c2.tick(1999); assert.equal(f2, 1);
  // Many pieces keep one timer, which only reads the time of the last.
  const c3 = fakeClock(); let f3 = 0;
  const d3 = silence(1000, () => f3++, c3);
  for (let at = 100; at <= 5000; at += 100) { c3.tick(at); d3.poke(); }
  assert.equal(c3.armed, 1);
  c3.tick(5999); assert.equal(f3, 0);
  c3.tick(6000); assert.equal(f3, 1);
  // Stopped (the attempt ended), it fires no more.
  const c4 = fakeClock(); let f4 = 0;
  const d4 = silence(1000, () => f4++, c4);
  c4.tick(500); d4.stop(); c4.tick(10000);
  assert.deepEqual([f4, c4.armed], [0, 0]);
  d4.poke(); d4.stop(); c4.tick(20000); assert.equal(f4, 0, 'a poke after the end arms nothing');
});

test('the watchdog: a tab that was frozen gets 5 s more once before the silence counts', async () => {
  const { silence } = await load();
  const clock = fakeClock(); let fired = 0;
  silence(1000, () => fired++, clock);
  clock.jump(7000);                         // the timer was due at 1000 and came 6 s late
  assert.equal(fired, 0, 'late: it waits 5 s more first');
  clock.tick(11999); assert.equal(fired, 0);
  clock.tick(12000); assert.equal(fired, 1);
  // Only once: late again after those 5 s, the silence counts.
  const c2 = fakeClock(); let f2 = 0;
  silence(1000, () => f2++, c2);
  c2.jump(7000); assert.equal(f2, 0);
  c2.jump(20000); assert.equal(f2, 1);
  // A piece of the stream that comes in those 5 s counts as always: the silence is measured from it.
  const c3 = fakeClock(); let f3 = 0;
  const d3 = silence(1000, () => f3++, c3);
  c3.jump(7000); c3.tick(11500); d3.poke();
  c3.tick(12499); assert.equal(f3, 0);
  c3.tick(12500); assert.equal(f3, 1);
  // A timer that is a little late (under 5 s) counts at once.
  const c4 = fakeClock(); let f4 = 0;
  silence(1000, () => f4++, c4);
  c4.jump(5900); assert.equal(f4, 1);
});

test('the watchdog runs on the real clock too', async () => {
  const { silence } = await load();
  let fired = 0;
  const dog = silence(60, () => fired++);
  await new Promise(r => setTimeout(r, 10)); assert.equal(fired, 0);
  await new Promise(r => setTimeout(r, 250)); assert.equal(fired, 1);
  dog.stop();
});

test('reading a stream pokes the watchdog once for every piece that comes', async () => {
  const { readEvents } = await load();
  const text = 'data: {"n":1}\n\ndata: {"n":2}\n\ndata: {"n":3}\n\n', bytes = new TextEncoder().encode(text);
  for (const size of [1, 5, 1000]) {
    let at = 0, pieces = 0, pokes = 0; const got = [];
    const body = new ReadableStream({ pull(c) { if (at >= bytes.length) c.close(); else { pieces++; c.enqueue(bytes.slice(at, at += size)); } } });
    await readEvents(body, ev => got.push(ev.n), () => pokes++);
    assert.deepEqual([got, pokes], [[1, 2, 3], pieces], `pieces of ${size}`);
  }
  // Without a watchdog it reads as before.
  const got = []; await readEvents(new Response('data: {"n":9}\n\n').body, ev => got.push(ev.n));
  assert.deepEqual(got, [9]);
});

// What a reply that waits needs of chat/api.js: the wait a busy service asked for, and the words of a silent service.
const loadApi = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'chat', 'api.js')));
test('an error answer keeps the wait the service asked for, when its header can be read', async () => {
  const { apiError } = await loadApi();
  const answer = (headers, status = 429) => new Response(JSON.stringify({ error: { message: 'Slow down.' } }), { status, headers: { 'content-type': 'application/json', ...headers } });
  const got = async h => { const e = await apiError(answer(h), 'anthropic'); return [e.message, e.status, 'retryAfter' in e ? e.retryAfter : 'none']; };
  assert.deepEqual(await got({ 'retry-after': '7' }), ['Slow down.', 429, 7]);
  assert.deepEqual(await got({ 'retry-after': '0' }), ['Slow down.', 429, 0]);
  assert.deepEqual(await got({ 'retry-after': ' 1.5 ' }), ['Slow down.', 429, 1.5]);
  const [, , soon] = await got({ 'retry-after': new Date(Date.now() + 30000).toUTCString() });
  assert.ok(soon >= 28 && soon <= 31, `an HTTP date is the seconds from now (${soon})`);
  assert.deepEqual(await got({ 'retry-after': new Date(Date.now() - 60000).toUTCString() }), ['Slow down.', 429, 0], 'a date gone by: no wait, never below 0');
  assert.deepEqual(await got({ 'retry-after': '2026' }), ['Slow down.', 429, 2026], 'seconds, however many (busyWait then waits for none of them)');
  for (const bad of ['soon', '-5', '1e3', '']) assert.deepEqual(await got({ 'retry-after': bad }), ['Slow down.', 429, 'none'], `"${bad}"`);
  assert.deepEqual(await got({}), ['Slow down.', 429, 'none'], 'no header, or one the page may not read');
  // A response whose headers cannot be read at all is an error all the same.
  const e = await apiError({ status: 503, json: async () => ({}), headers: { get() { throw new Error('no'); } } }, 'openai');
  assert.deepEqual([e.message, e.status, 'retryAfter' in e], ['Request failed (503)', 503, false]);
});

test('a service that sent nothing, also after asking again, is said in plain words', async () => {
  const { explain } = await loadApi();
  const silent = s => Object.assign(new Error(`No answer for ${s} s`), { name: 'TypeError', silent: s });
  assert.equal(explain(silent(90), 'anthropic'), 'Anthropic sent nothing for 90 s, also after trying again twice. Choose Retry, or pick a lower effort under the message box.');
  // The silence comes before what a lost connection says, and before what a local model that cannot be reached says.
  assert.equal(explain(Object.assign(silent(600), { dropped: 600 }), 'local'), 'Local model sent nothing for 600 s, also after trying again twice. Choose Retry, or pick a lower effort under the message box.');
  assert.match(explain(Object.assign(new TypeError('network error'), { dropped: 12 }), 'openai'), /^The connection to OpenAI dropped while the reply was being written \(after 12 s\), also after trying again twice\. /);
  // Not asked again after a tool of the service had been used: said so.
  assert.equal(explain(Object.assign(silent(90), { toolRan: true }), 'anthropic'), 'Anthropic sent nothing for 90 s. Sleutel did not ask again, because a tool that Anthropic runs itself had already been used in it. Choose Retry, or pick a lower effort under the message box.');
  assert.match(explain(Object.assign(new TypeError('The stream ended before the reply was finished.'), { dropped: 3, toolRan: true }), 'anthropic'),
    /^The connection to Anthropic dropped while the reply was being written \(after 3 s\)\. Sleutel did not ask again, because a tool that Anthropic runs itself had already been used in it\. This mostly happens/);
  // After the last wait a busy service says what it says today.
  assert.equal(explain(Object.assign(new Error('Overloaded'), { status: 529 }), 'anthropic'), "Anthropic's servers are busy right now. Wait a moment, then choose Retry.");
  assert.equal(explain(Object.assign(new Error('Slow down.'), { status: 429, retryAfter: 30 }), 'openai'), 'OpenAI is over a rate or spending limit of your key. Wait a minute, then choose Retry. If it keeps happening, check the limits of your OpenAI account. Slow down.');
});

// The monthly limit of the site's key (api/lib/ledger.js): the API answers 429 of type monthly_limit_error with a
// sentence that says it all. The page keeps the type, says the sentence as it is, offers a key of one's own, and does not
// wait for it as for a busy service ('spending' in it, and a retry-after of days).
const LIMITED = "You reached this month's spending limit for Claude on this site: $20.00 of $20.00. It starts again at 00:00 UTC on 1 January. To go on before then, add an Anthropic API key of your own in Settings.";
test('a 429 of the monthly limit of the site keeps its type, says its sentence as it is and offers a key of one\'s own', async () => {
  const { apiError, explain, errorKindOf } = await loadApi(), { busyOf, busyWait } = await load();
  const answer = (status, type, message, headers = {}) => new Response(JSON.stringify({ type: 'error', error: { type, message } }), { status, headers: { 'content-type': 'application/json', ...headers } });
  const e = await apiError(answer(429, 'monthly_limit_error', LIMITED, { 'retry-after': '172800' }), 'anthropic');
  assert.deepEqual([e.message, e.status, e.type, e.retryAfter], [LIMITED, 429, 'monthly_limit_error', 172800]);
  assert.equal(explain(e, 'anthropic'), LIMITED);
  assert.equal(errorKindOf(explain(e, 'anthropic')), 'limit');
  assert.equal(busyOf(e), false); assert.equal(busyWait(e, 0), null);
  // Every other 429 is waited out as before. The busy one of the site's road is the site's own sentence (on purpose
  // since IMPROVE1 part 3): it says it with Retry, without 'Rate or spending limit reached', which Anthropic never said.
  const busy = await apiError(answer(429, 'rate_limit_error', 'Too many answers from Claude at once through this site. Wait for one to finish, then try again.', { 'retry-after': '10' }), 'anthropic');
  assert.deepEqual([busy.type, busyOf(busy), busyWait(busy, 0)], ['rate_limit_error', true, 10000]);
  assert.equal(explain(busy, 'anthropic'), 'Too many answers from Claude at once through this site. Wait for one to finish, then choose Retry.');
  assert.equal(explain(Object.assign(new Error('Slow down.'), { status: 429 }), 'openai'), 'OpenAI is over a rate or spending limit of your key. Wait a minute, then choose Retry. If it keeps happening, check the limits of your OpenAI account. Slow down.');
  assert.equal(errorKindOf('OpenAI is over a rate or spending limit of your key. Wait a minute, then choose Retry. If it keeps happening, check the limits of your OpenAI account. Slow down.'), '');
  // A type that is no short word is not kept.
  for (const type of [7, 'x'.repeat(65), null]) assert.equal('type' in await apiError(answer(429, type, 'No.'), 'anthropic'), false, String(type));
});

// Claude through the site's road, for someone without a key of their own: an answer that Anthropic gave to the key of
// the site (an error of Anthropic's, with its type) says it was the site's key, and what the person can do: a key of
// their own, or another model. The site's own refusals keep their words: they name the site already. With a key of
// one's own every text stays as it was. Node has no key of its own here and the road of the site is the first one.
const answerOf = (status, type, message, headers = {}) => new Response(JSON.stringify({ type: 'error', error: { type, message } }), { status, headers: { 'content-type': 'application/json', ...headers } });
test('an answer of Anthropic to the key of this site says it was the site\'s key, and what to do now', async () => {
  const { apiError, explain, errorKindOf } = await loadApi(), { S } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'settings.js')));
  const said = async (status, type, message) => { const e = await apiError(answerOf(status, type, message), 'anthropic'); const t = explain(e, 'anthropic'); return [t, errorKindOf(t)]; };
  const REFUSED = 'Anthropic refused the Claude key of this site. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.';
  const OVER = 'Claude on this site is over its limit at Anthropic right now. Wait a moment, then choose Retry, or add an Anthropic key of your own in Settings.';
  const MODEL = 'This model is not offered through this site. Pick another model below the message box.';
  assert.deepEqual(await said(401, 'authentication_error', 'invalid x-api-key'), [REFUSED, 'limit']);
  assert.deepEqual(await said(403, 'permission_error', 'Your credit balance is too low'), [REFUSED, 'limit']);
  assert.deepEqual(await said(429, 'rate_limit_error', 'This request would exceed the rate limit for your organization of 50 requests per minute.'), [OVER, 'limit']);
  assert.deepEqual(await said(404, 'not_found_error', 'model: claude-old-1'), [MODEL, 'model']);
  // The site's own words stay its own: its monthly limit, its 503, and its other 429s (eight answers at once, answers in
  // flight that may use up the month's limit), which name the site and end with Retry.
  assert.deepEqual(await said(429, 'monthly_limit_error', LIMITED), [LIMITED, 'limit']);
  assert.equal((await said(503, 'api_error', 'The server could not read what you used of Claude this month just now. Try again in a moment.'))[0], 'The server could not read what you used of Claude this month just now. Try again in a moment.');
  assert.deepEqual(await said(429, 'rate_limit_error', 'Too many answers from Claude at once through this site. Wait for one to finish, then try again.'),
    ['Too many answers from Claude at once through this site. Wait for one to finish, then choose Retry.', '']);
  // An answer of the site itself, not of Anthropic (no type: a sign-in that ran out, a guard of the API), says what it said.
  const own = s => explain(Object.assign(new Error(`Request failed (${s})`), { status: s, provider: 'anthropic' }), 'anthropic');
  // Changed on purpose by the fix round of IMPROVE5 step 3 (note 13): a 403 without words of the service said 'This key is
  // not allowed to do that. Request failed (403)'; 'Request failed (403)' stands in for no words and is not said.
  assert.deepEqual([own(401), own(403), own(404)], ['The Anthropic key was rejected. Check the key in Settings.', 'This key is not allowed to do that.',
    'This model is not available for your key. Pick another model below the message box.']);
  // With a key of one's own the words are those of a key of one's own, as before.
  S.keys.anthropic = 'own-' + 'test-key';
  try {
    assert.deepEqual(await said(401, 'authentication_error', 'invalid x-api-key'), ['The Anthropic key was rejected. Check the key in Settings.', 'key']);
    assert.deepEqual(await said(403, 'permission_error', 'Not allowed.'), ['This key is not allowed to do that. Not allowed.', 'key']);
    assert.deepEqual(await said(429, 'rate_limit_error', 'Slow down.'), ['Anthropic is over a rate or spending limit of your key. Wait a minute, then choose Retry. If it keeps happening, check the limits of your Anthropic account. Slow down.', '']);
    assert.deepEqual(await said(404, 'not_found_error', 'model: claude-old-1'), ['This model is not available for your key. Pick another model below the message box.', 'model']);
  } finally { delete S.keys.anthropic; }
  // Another service is never the site's.
  const other = await apiError(answerOf(401, 'invalid_request_error', 'Incorrect API key provided.'), 'openai');
  assert.equal(explain(other, 'openai'), 'The OpenAI key was rejected. Check the key in Settings.');
});

// The site's own limit of messages to Claude a minute (api/lib/claude-route.js): after its waits the error names the
// site, with Retry alone; its wait names the site too (chat/send.js), as siteSays tells.
test('the site\'s limit of messages a minute says it is the site\'s, with Retry alone', async () => {
  const { apiError, explain, errorKindOf, siteSays } = await loadApi(), { busyOf } = await load();
  const e = await apiError(answerOf(429, 'rate_limit_error', 'Too many requests to Claude through this site in a minute. Wait a moment, then try again.', { 'retry-after': '60' }), 'anthropic');
  assert.deepEqual([siteSays(e, 'anthropic'), busyOf(e), e.retryAfter], [true, true, 60]);
  assert.equal(explain(e, 'anthropic'), 'Too many messages to Claude through this site in a minute. Wait a moment, then choose Retry.');
  assert.equal(errorKindOf(explain(e, 'anthropic')), '');
  // Anthropic's own 429 is not the site's; the site's other 429s are its own too (below), but not its minute.
  assert.equal(siteSays(await apiError(answerOf(429, 'rate_limit_error', 'Slow down.'), 'anthropic'), 'anthropic'), false);
  assert.equal(explain(await apiError(answerOf(429, 'rate_limit_error', 'Too many answers from Claude at once through this site. Wait for one to finish, then try again.'), 'anthropic'), 'anthropic'),
    'Too many answers from Claude at once through this site. Wait for one to finish, then choose Retry.');
  assert.equal(siteSays(Object.assign(new Error('Too many requests to Claude through this site in a minute. Wait a moment, then try again.'), { status: 429 }), 'openai'), false);
});

// A message held by the privacy mask (features/mask.js heldError) offers the setting it names: the wait, or the local
// model that reads. Every other text of the local model keeps Check the local model.
test('the two held messages of the privacy mask each offer the setting they name', async () => {
  const { errorKindOf } = await loadApi();
  const lead = 'so nothing was sent: the privacy mask sends nothing your local model has not read. ';
  assert.equal(errorKindOf(`Your local model did not finish looking for names within 3 minutes, ${lead}Choose Retry, or let it wait longer in Settings › Modes › Privacy mask.`), 'maskWait');
  assert.equal(errorKindOf(`Your local model gave no usable answer when it looked for names, ${lead}Choose Retry, or choose another local model in Settings › Modes › Save tokens.`), 'maskModel');
  for (const t of [`Your local model could not be reached to look for names, ${lead}Check that it runs, then choose Retry.`, `Your local model is not loaded, so it could not look for names, ${lead}Check that it runs, then choose Retry.`,
    `Your local model gave an error while it looked for names, ${lead}Check that it runs, then choose Retry.`, 'Your local server does not know this model or address.', 'Could not connect to your local model at http://localhost:9/v1.'])
    assert.equal(errorKindOf(t), 'local', t);
});

// A request that never got an answer: a device that is offline says so; one that is online but could not reach the
// site's road to Claude says to check the connection, without the guess about requests straight from a browser page,
// which goes for a service called at its own address only.
test('a request that never got an answer says the device is offline when it is, and names the site on its road', async () => {
  const { explain } = await loadApi(), { S } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'settings.js')));
  const lost = () => new TypeError('Failed to fetch');
  assert.equal(explain(lost(), 'anthropic'), 'Could not reach this site. Check your internet connection, then choose Retry.');
  assert.equal(explain(lost(), 'openai'), 'Could not reach api.openai.com. Check your internet connection, then choose Retry. If the connection is fine, OpenAI may be refusing requests that come straight from a browser page.');
  S.keys.anthropic = 'own-' + 'test-key';
  try { assert.match(explain(lost(), 'anthropic'), /^Could not reach api\.anthropic\.com\. Check your internet connection, then choose Retry\. If the connection is fine, Anthropic may be refusing/); }
  finally { delete S.keys.anthropic; }
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  try {
    for (const p of ['anthropic', 'openai', 'gemini']) assert.equal(explain(lost(), p), 'This device is offline. Choose Retry once it is back online.', p);
    // A silence and a connection that dropped while the reply was written keep their words; so does the local model.
    assert.match(explain(Object.assign(new TypeError('No answer for 90 s'), { silent: 90 }), 'anthropic'), /^Anthropic sent nothing for 90 s/);
    assert.match(explain(lost(), 'local'), /^Could not connect to your local model/);
  } finally { delete navigator.onLine; }
});

// The page of this site is at ORIGIN here: an answer from that origin came by the site's road, one from another address
// came from the service itself. A Response made in a test has no address of its own, so it is given one.
const ORIGIN = 'https://sleutel.example.test';
const at = (url, res) => Object.defineProperty(res, 'url', { value: url });
async function onPage(run) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { value: { origin: ORIGIN }, configurable: true });
  try { return await run(); } finally { if (had) Object.defineProperty(globalThis, 'location', had); else delete globalThis.location; }
}

// A key of one's own typed in Settings › Models & keys is checked before it is saved, so the road of Claude still looks
// like the site's while Anthropic answers it (ui/settings.js keyProblem). What Anthropic says to that key, at its own
// address, speaks of that key, as before IMPROVE1; the same answer by the site's road speaks of the site's key.
test('an answer of Anthropic at its own address speaks of the key that went there, also before it is saved', async () => {
  const { apiError, explain, errorKindOf } = await loadApi();
  await onPage(async () => {
    const own = async (status, type, message) => { const e = await apiError(at('https://api.anthropic.com/v1/models?limit=100', answerOf(status, type, message)), 'anthropic'); const t = explain(e, 'anthropic'); return [t, errorKindOf(t)]; };
    const site = async (status, type, message) => { const e = await apiError(at(ORIGIN + '/api/anthropic/v1/models?limit=100', answerOf(status, type, message)), 'anthropic'); return explain(e, 'anthropic'); };
    assert.deepEqual(await own(403, 'permission_error', 'Your API key does not have permission to use the specified resource.'),
      ['This key is not allowed to do that. Your API key does not have permission to use the specified resource.', 'key']);
    assert.deepEqual(await own(429, 'rate_limit_error', 'Number of requests has exceeded your rate limit.'), ['Anthropic is over a rate or spending limit of your key. Wait a minute, then choose Retry. If it keeps happening, check the limits of your Anthropic account. Number of requests has exceeded your rate limit.', '']);
    assert.deepEqual(await own(404, 'not_found_error', 'Not found'), ['This model is not available for your key. Pick another model below the message box.', 'model']);
    assert.deepEqual(await own(402, 'billing_error', 'Your credit balance is too low to access the Anthropic API.'), ['Your Anthropic account has no credit left. Add credit at Anthropic, then choose Retry.', '']);
    assert.equal(await site(403, 'permission_error', 'No.'), 'Anthropic refused the Claude key of this site. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.');
    assert.equal(await site(404, 'not_found_error', 'Not found'), 'This model is not offered through this site. Pick another model below the message box.');
  });
});

// The site's key out of credit at Anthropic: a 402 billing_error, or (older accounts) a 400 whose words are about the
// credit balance. Someone without a key of their own has no Anthropic account to add credit to: the reply says it is the
// site's key, and offers a key of their own. With a key of one's own the words stay as they were.
test('the site\'s key out of credit says so and offers a key of one\'s own; a key of one\'s own keeps its words', async () => {
  const { apiError, explain, errorKindOf } = await loadApi(), { S } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'settings.js')));
  const said = async (status, type, message) => { const e = await apiError(answerOf(status, type, message), 'anthropic'); const t = explain(e, 'anthropic'); return [t, errorKindOf(t)]; };
  const NO_CREDIT = 'Claude on this site has no credit left at Anthropic. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.';
  const LOW = 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.';
  assert.deepEqual(await said(402, 'billing_error', 'Your credit balance is too low to access the Anthropic API.'), [NO_CREDIT, 'limit']);
  assert.deepEqual(await said(400, 'invalid_request_error', LOW), [NO_CREDIT, 'limit']);
  // Another 400 of Anthropic keeps its words. Changed on purpose by IMPROVE5 (note 13, errors-3): they were the whole note;
  // they now follow who refused the message, with what to change.
  assert.deepEqual(await said(400, 'invalid_request_error', 'messages: at least one message is required'),
    ['Anthropic refused this message (error 400): messages: at least one message is required. Change the message or remove an attachment, then choose Retry.', '']);
  S.keys.anthropic = 'own-' + 'test-key';
  try {
    assert.deepEqual(await said(402, 'billing_error', 'Your credit balance is too low to access the Anthropic API.'), ['Your Anthropic account has no credit left. Add credit at Anthropic, then choose Retry.', '']);
    // Changed on purpose by IMPROVE5 (note 13, errors-3): a 400 about the credit balance of one's own key said Anthropic's
    // words alone; it is said as the 402 of one's own key, never as a message to change.
    assert.deepEqual(await said(400, 'invalid_request_error', LOW), ['Your Anthropic account has no credit left. Add credit at Anthropic, then choose Retry.', '']);
  } finally { delete S.keys.anthropic; }
});

// The site's own holds of answers from Claude (api/lib/ledger.js): eight answers at once, and answers still running that
// may use up the month's limit. Both are the site's, not a busy Anthropic, which was never asked: siteSays tells them,
// so that the wait names the site (chat/send.js), and the error after the waits is the site's sentence with Retry.
test('the site\'s holds of answers at once are the site\'s, waited out and said with Retry', async () => {
  const { apiError, explain, errorKindOf, siteSays } = await loadApi(), { busyOf } = await load();
  const BUSY = 'Too many answers from Claude at once through this site. Wait for one to finish, then try again.';
  const HELD = "Your other answers from Claude through this site are still running and may use up the rest of this month's limit. Wait for one to finish, then try again.";
  for (const m of [BUSY, HELD]) {
    const e = await apiError(answerOf(429, 'rate_limit_error', m, { 'retry-after': '10' }), 'anthropic');
    assert.deepEqual([siteSays(e, 'anthropic'), busyOf(e), e.retryAfter], [true, true, 10], m);
    const t = explain(e, 'anthropic');
    assert.equal(t, m.replace(/ then try again\.$/, ' then choose Retry.'));
    assert.equal(errorKindOf(t), '');
    assert.equal(siteSays(e, 'openai'), false);
  }
});

// An answer that is no answer of the API at all: a page of nginx in front of it (502 while the API restarts during an
// update, 504 when it does not answer in time, 503), which is HTML, not JSON. On the site's road it is this site that
// did not answer properly, not Anthropic, which may never have been asked. An answer in JSON, and one from another
// address, say what they said.
test('a page of this site instead of an answer on the site\'s road is the site\'s, not Anthropic\'s', async () => {
  const { apiError, explain, errorKindOf } = await loadApi(), { busyOf } = await load();
  const html = status => new Response(`<html><head><title>${status}</title></head><body><center><h1>${status}</h1></center><hr><center>nginx</center></body></html>`, { status, headers: { 'content-type': 'text/html' } });
  await onPage(async () => {
    for (const status of [502, 503, 504]) {
      const e = await apiError(at(ORIGIN + '/api/anthropic/v1/messages', html(status)), 'anthropic');
      assert.equal(e.page, true, String(status));
      const t = explain(e, 'anthropic');
      assert.equal(t, `This site did not answer properly just now (error ${status}). Wait a moment, then choose Retry.`);
      assert.equal(errorKindOf(t), '');
    }
    assert.equal(busyOf(await apiError(at(ORIGIN + '/anthropic/v1/messages', html(503)), 'anthropic')), true, 'a 503 page is still waited out');
    // JSON from the site's road (Anthropic's own 5xx, passed on), a page from another address, a 500 page: as before.
    const json = await apiError(at(ORIGIN + '/api/anthropic/v1/messages', answerOf(502, 'api_error', 'Anthropic could not be reached from this site. Try again.')), 'anthropic');
    assert.deepEqual(['page' in json, explain(json, 'anthropic')], [false, "Anthropic's API had a problem. Choose Retry to send the message again."]);
    const away = await apiError(at('https://api.openai.com/v1/chat/completions', html(502)), 'openai');
    assert.deepEqual(['page' in away, explain(away, 'openai')], [false, "OpenAI's API had a problem. Choose Retry to send the message again."]);
    const five = await apiError(at(ORIGIN + '/api/anthropic/v1/messages', html(500)), 'anthropic');
    assert.deepEqual(['page' in five, explain(five, 'anthropic')], [false, "Anthropic's API had a problem. Choose Retry to send the message again."]);
  });
  // Without a page (no location: not in a browser) nothing is the site's page.
  assert.equal('page' in await apiError(at(ORIGIN + '/api/anthropic/v1/messages', html(502)), 'anthropic'), false);
});

// A sign-in to this site that ran out, for someone who reaches Claude by the site's road (IMPROVE2 errors-1): the API's
// own 401 (api/lib/app.js: its body names no error type), or the sign-in page of Cloudflare Access, which answers with
// a redirect that a request with redirect: 'manual' sees as opaqueredirect. Both say the person is signed out, with
// Reload; what Anthropic says to a key always names its type and keeps its words, and so does an answer from another
// address than this page's. Under an earlier reply the note leaves out Retry, as every note does there.
const SIGNED_OUT = 'You are signed out of this site. Reload the page to sign in again, then choose Retry.';
test('a sign-in to this site that ran out says so, with Reload; a refusal of a key keeps its words', async () => {
  const { apiError, explain, errorKindOf, withoutRetry } = await loadApi();
  const API_401 = () => new Response(JSON.stringify({ error: 'Not signed in through Cloudflare Access', detail: 'no header' }), { status: 401, headers: { 'content-type': 'application/json' } });
  // What fetch gives for a redirect that it did not follow: no status, no headers, no body.
  const redirect = url => ({ type: 'opaqueredirect', status: 0, ok: false, url, headers: new Headers(), json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } });
  await onPage(async () => {
    for (const e of [await apiError(at(ORIGIN + '/anthropic/v1/messages', API_401()), 'anthropic'), await apiError(redirect(ORIGIN + '/api/anthropic/v1/messages'), 'anthropic')]) {
      assert.equal(e.auth, true);
      const t = explain(e, 'anthropic');
      assert.equal(t, SIGNED_OUT);
      assert.equal(errorKindOf(t), 'reload');
      assert.equal(withoutRetry(t), 'You are signed out of this site. Reload the page to sign in again.');
    }
    // Anthropic's refusal of the site's key names its type: the site's words, as before.
    const site = await apiError(at(ORIGIN + '/api/anthropic/v1/messages', answerOf(401, 'authentication_error', 'invalid x-api-key')), 'anthropic');
    assert.equal('auth' in site, false);
    assert.equal(explain(site, 'anthropic'), 'Anthropic refused the Claude key of this site. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.');
    // A 401 from another address is the service's, with or without a type: the key that went there was refused.
    for (const res of [answerOf(401, 'authentication_error', 'invalid x-api-key'), new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } })]) {
      const away = await apiError(at('https://api.openai.com/v1/chat/completions', res), 'openai');
      assert.equal('auth' in away, false);
      assert.equal(explain(away, 'openai'), 'The OpenAI key was rejected. Check the key in Settings.');
    }
  });
  // An error that says so by itself, as one of chat/send.js or of another page would.
  assert.equal(explain(Object.assign(new Error('Request failed (0)'), { status: 0, auth: true, provider: 'anthropic' })), SIGNED_OUT);
  assert.equal(errorKindOf('You are signed out of this site. Reload the page to sign in again.'), 'reload', 'also the words under an earlier reply');
  // The local model says its own words first.
  assert.match(explain(Object.assign(new TypeError('Failed to fetch'), { auth: true }), 'local'), /^Could not connect to your local model/);
});

// One's own key over its rate or spending limit at the service (IMPROVE2 errors-8): what to do, then the service's own
// words when it gave some. The site's own 429s and those Anthropic gave the site's key say what they said.
test('a key of one\'s own over its rate limit says what to do, with the service\'s words', async () => {
  const { apiError, explain, errorKindOf } = await loadApi();
  const OVER = p => `${p} is over a rate or spending limit of your key. Wait a minute, then choose Retry. If it keeps happening, check the limits of your ${p} account.`;
  const t = explain({ status: 429, message: 'Rate limit reached for gpt-6-sol on requests per min.' }, 'openai');
  assert.equal(t, OVER('OpenAI') + ' Rate limit reached for gpt-6-sol on requests per min.');
  assert.equal(errorKindOf(t), '');
  assert.equal(explain(Object.assign(new Error('Slow down.'), { status: 429, retryAfter: 30 }), 'deepseek'), OVER('DeepSeek') + ' Slow down.');
  // An answer without words of the service's own ends with what to do.
  assert.equal(explain(await apiError(new Response('{}', { status: 429, headers: { 'content-type': 'application/json' } }), 'openai'), 'openai'), OVER('OpenAI'));
  // The site's lines stay: its monthly limit, its minute, its holds and Anthropic's 429 to the site's key.
  assert.equal(explain(await apiError(answerOf(429, 'monthly_limit_error', LIMITED), 'anthropic'), 'anthropic'), LIMITED);
  assert.equal(explain(await apiError(answerOf(429, 'rate_limit_error', 'Too many requests to Claude through this site in a minute. Wait a moment, then try again.'), 'anthropic'), 'anthropic'),
    'Too many messages to Claude through this site in a minute. Wait a moment, then choose Retry.');
  assert.equal(explain(await apiError(answerOf(429, 'rate_limit_error', 'Too many answers from Claude at once through this site. Wait for one to finish, then try again.'), 'anthropic'), 'anthropic'),
    'Too many answers from Claude at once through this site. Wait for one to finish, then choose Retry.');
  assert.equal(explain(await apiError(answerOf(429, 'rate_limit_error', 'This request would exceed the rate limit for your organization.'), 'anthropic'), 'anthropic'),
    'Claude on this site is over its limit at Anthropic right now. Wait a moment, then choose Retry, or add an Anthropic key of your own in Settings.');
});

// Only the site's road to Claude meets the sign-in of this site (review of IMPROVE2 part 3). An AI added by its address,
// or a service whose address was moved, can stand behind the same nginx as the page: its refusal of a key (vLLM and
// LiteLLM answer 401 with no type) is that key's, never a sign-in that ran out. A 429 on the site's road that is none of
// the site's named limits (a page of Cloudflare's or nginx's rate limiting in front of the server) is the site's: the
// person has no key there that could be over a limit, and Anthropic may never have been asked.
test('a refused key at this page\'s address is not a sign-in to the site; a 429 of the site\'s road is the site\'s', async () => {
  const { apiError, explain, errorKindOf, withoutRetry } = await loadApi(), { busyOf } = await load();
  const { setOwnServices } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'providers.js')));
  const { S } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'settings.js')));
  const OVER = p => `${p} is over a rate or spending limit of your key. Wait a minute, then choose Retry. If it keeps happening, check the limits of your ${p} account.`;
  const SITE = 'This site is refusing requests to Claude for a moment (error 429). Wait a minute, then choose Retry.';
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const page429 = () => new Response('<html><head><title>429 Too Many Requests</title></head><body><h1>429 Too Many Requests</h1></body></html>', { status: 429, headers: { 'content-type': 'text/html' } });
  setOwnServices([{ id: 'own-myai1', name: 'My vLLM', base: ORIGIN + '/myai/v1' }]);
  try {
    await onPage(async () => {
      for (const [p, url, name] of [['own-myai1', ORIGIN + '/myai/v1/chat/completions', 'My vLLM'], ['openai', ORIGIN + '/openai/v1/chat/completions', 'OpenAI']]) {
        const e = await apiError(at(url, json(401, { error: 'Unauthorized' })), p);
        assert.equal('auth' in e, false, p);
        const t = explain(e, p);
        assert.equal(t, `The ${name} key was rejected. Check the key in Settings.`);
        assert.equal(errorKindOf(t), 'key');
      }
      // The site's road keeps its sign-in.
      assert.equal((await apiError(at(ORIGIN + '/api/anthropic/v1/messages', json(401, { error: 'Not signed in through Cloudflare Access' })), 'anthropic')).auth, true);
      // A page of 429 in front of the site: the site's, waited out as a busy service is, then said as the site's.
      const e = await apiError(at(ORIGIN + '/api/anthropic/v1/messages', page429()), 'anthropic');
      assert.deepEqual([e.page, busyOf(e)], [true, true]);
      const t = explain(e, 'anthropic');
      assert.equal(t, SITE);
      assert.equal(errorKindOf(t), '');
      assert.equal(withoutRetry(t), 'This site is refusing requests to Claude for a moment (error 429). Wait a minute.');
      assert.doesNotMatch(t, /your key|your Anthropic account/);
      // An answer in JSON of the site's own address that names none of its limits: the site's too, with its words.
      const own = await apiError(at(ORIGIN + '/api/anthropic/v1/messages', json(429, { error: { message: 'Slow down.' } })), 'anthropic');
      assert.equal(explain(own, 'anthropic'), SITE + ' Slow down.');
      // A key typed in Settings, checked at Anthropic's own address while the road still looks like the site's: its key.
      const typed = await apiError(at('https://api.anthropic.com/v1/models?limit=100', answerOf(429, 'rate_limit_error', 'Number of requests has exceeded your rate limit.')), 'anthropic');
      assert.equal(explain(typed, 'anthropic'), OVER('Anthropic') + ' Number of requests has exceeded your rate limit.');
      // A page of 429 of a service at its own address is that service's, as before.
      const away = await apiError(at('https://api.openai.com/v1/chat/completions', page429()), 'openai');
      assert.deepEqual(['page' in away, explain(away, 'openai')], [false, OVER('OpenAI')]);
    });
    // With a key of one's own, Claude is called at Anthropic's own address: its 429 is that key's.
    S.keys.anthropic = ['sk', 'ant', 'own-key-for-tests'].join('-');
    assert.equal(explain(Object.assign(new Error('Slow down.'), { status: 429 }), 'anthropic'), OVER('Anthropic') + ' Slow down.');
  } finally { setOwnServices([]); delete S.keys.anthropic; }
});

// Where no Reload is offered (a compared answer, an agent's note), a sign-in to this site that ran out is renewed in
// another tab, which keeps the page and a private chat; every other error reads as withoutRetry(explain()).
test('a sign-in that ran out, where no Reload is offered, says to sign in from another tab', async () => {
  const { explain, withoutRetry, signedOutWhy } = await loadApi();
  assert.equal(typeof signedOutWhy, 'function');
  const out = Object.assign(new Error('Not signed in through Cloudflare Access'), { status: 401, auth: true });
  assert.equal(signedOutWhy(out, 'anthropic'), 'You are signed out of this site. Open this site in another tab to sign in again.');
  const busy = Object.assign(new Error('Overloaded'), { status: 529 });
  assert.equal(signedOutWhy(busy, 'anthropic'), withoutRetry(explain(busy, 'anthropic')));
  assert.equal(signedOutWhy(busy, 'anthropic'), "Anthropic's servers are busy right now.");
});

// IMPROVE5 step 3, the fix round of note (13) (the checkers' errors-3 findings): a 400 where the person sent no message
// (a key checked in Settings, a picture of a reply whose description Sleutel wrote, a canvas rewrite, a recording) says
// which service refused it, in its words, with nothing about changing a message or removing an attachment; a 400 about
// the account (its billing or quota, or the place it is used from: Gemini's location refusal, OpenAI's billing hard
// limit) says to check the account, under a reply and everywhere else, never to change the message. The 400s said before
// them stay as they are everywhere: a key, a model that is gone, the credit balance. A 403 ends the service's words with
// a full stop, and 'Request failed (403)', which stands in for no words, is not said. Seen failing before the cure:
// explain() took no third argument and said '<service> refused this message (error 400): … Change the message or
// remove an attachment, then choose Retry.' for all of them, and the 403 ran the service's words into what followed.
test('a 400 outside a message says who refused it without advice about a message; a 400 about the account says to check the account', async () => {
  const { apiError, explain, errorKindOf, withoutRetry } = await loadApi();
  const e400 = (message, p) => Object.assign(new Error(message), { status: 400, provider: p });
  const SAFETY = 'Your request was rejected as a result of our safety system.';
  const MAX = 'max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens for this model';
  assert.equal(explain(e400(SAFETY, 'openai'), 'openai', 'picture'), `OpenAI refused it (error 400): ${SAFETY}`);
  assert.equal(explain(e400(MAX, 'anthropic'), 'anthropic', 'canvas'), `Anthropic refused it (error 400): ${MAX}.`);
  assert.equal(explain(e400('Invalid file format. Supported formats: flac, mp3, webm', 'openai'), 'openai', 'recording'),
    'OpenAI refused it (error 400): Invalid file format. Supported formats: flac, mp3, webm.');
  assert.equal(explain(e400('Request failed (400)', 'openai'), 'openai', 'key'), 'OpenAI refused it (error 400).');
  for (const what of ['key', 'picture', 'canvas', 'recording']) {
    assert.doesNotMatch(explain(e400(SAFETY, 'openai'), 'openai', what), /message|attachment|connector/, what);
    // The 400s said before it keep their words: a key, a model that is gone, the credit balance.
    assert.equal(explain(e400('Incorrect API key provided.', 'openai'), 'openai', what), 'The OpenAI key was rejected. Check the key in Settings.', what);
    assert.equal(explain(e400('The model `gpt-4-32k` does not exist or you do not have access to it.', 'openai'), 'openai', what),
      'This model is not available for your key. Pick another model below the message box.', what);
    assert.equal(withoutRetry(explain(e400('Your credit balance is too low to access the Anthropic API.', 'anthropic'), 'anthropic', what)),
      'Your Anthropic account has no credit left. Add credit at Anthropic.', what);
  }
  // A message keeps the words of note (13), and so does a connector.
  assert.equal(explain(e400(SAFETY, 'openai'), 'openai'), `OpenAI refused this message (error 400): ${SAFETY} Change the message or remove an attachment, then choose Retry.`);
  assert.equal(explain(e400('Connection error while communicating with MCP server', 'anthropic'), 'anthropic', 'message'),
    'Anthropic could not reach a connector. Check its address in Settings › Tools › Connectors, or turn it off, then choose Retry. (Connection error while communicating with MCP server)');
  // About the account: under a reply Retry is all there is (errorKindOf ''); elsewhere the same words without Retry.
  const LOCATION = 'User location is not supported for the API use.';
  const gemini = await apiError(new Response(JSON.stringify([{ error: { code: 400, message: LOCATION, status: 'FAILED_PRECONDITION' } }]), { status: 400, headers: { 'content-type': 'application/json' } }), 'gemini');
  const geminiSays = `Gemini refused this for your account (error 400): ${LOCATION} Check your Gemini account, then choose Retry.`;
  assert.deepEqual([explain(gemini, 'gemini'), errorKindOf(explain(gemini, 'gemini'))], [geminiSays, '']);
  assert.equal(withoutRetry(explain(gemini, 'gemini', 'key')), `Gemini refused this for your account (error 400): ${LOCATION} Check your Gemini account.`);
  const billing = await apiError(new Response(JSON.stringify({ error: { message: 'Billing hard limit has been reached', type: 'invalid_request_error', param: null, code: 'billing_hard_limit_reached' } }), { status: 400, headers: { 'content-type': 'application/json' } }), 'openai');
  assert.deepEqual([explain(billing, 'openai'), errorKindOf(explain(billing, 'openai'))],
    ['OpenAI refused this for your account (error 400): Billing hard limit has been reached. Check your OpenAI account, then choose Retry.', '']);
  assert.equal(withoutRetry(explain(billing, 'openai', 'picture')), 'OpenAI refused this for your account (error 400): Billing hard limit has been reached. Check your OpenAI account.');
  for (const m of ['This model is not available in your country.', 'The API is not supported in your region.', 'You exceeded your current quota for this request.'])
    assert.match(explain(e400(m, 'openai'), 'openai'), /^OpenAI refused this for your account \(error 400\): .+ Check your OpenAI account, then choose Retry\.$/, m);
  // A 400 about the message that names none of those stays one about the message.
  assert.match(explain(e400('messages.0.content.1.image.source.base64: image exceeds 5 MB maximum', 'anthropic'), 'anthropic'), /^Anthropic refused this message \(error 400\)/);
  // A 403 with the service's words ends them with a full stop; one without words says none.
  const e403 = (message, code) => Object.assign(new Error(message), { status: 403, provider: 'openai' }, code ? { code } : {});
  assert.equal(explain(e403('Project `proj_test` does not have access to model `gpt-4o-transcribe`', 'model_not_found'), 'openai'),
    'This key is not allowed to do that. Project `proj_test` does not have access to model `gpt-4o-transcribe`.');
  assert.equal(explain(e403('Not allowed.'), 'openai'), 'This key is not allowed to do that. Not allowed.');
  assert.equal(explain(e403('Request failed (403)'), 'openai'), 'This key is not allowed to do that.');
  assert.equal(errorKindOf(explain(e403('Request failed (403)'), 'openai')), 'key');
});
