'use strict';
// A reply survives what goes wrong on its way: a busy service, a connection that drops and a stream that goes silent
// cost one round of it, never the whole reply, and no command runs twice because a round was asked for again. Here
// every answer is written out event by event (as in replies.test.js), and the commands of the computer are answered
// here too and counted, so this file needs no sandbox runner. The waits are made short through window.__sl.PATIENCE.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const { A, R } = require('../mock/events');      // the events of the streams, in short

let app, ui, page;
const waiting = [];          // the answers still to give, in order: a list of events, { status, headers, json } or { hold: true }
const asked = [];            // the bodies of the requests that got them
const ran = [];              // the commands the page sent to the computer, in order
const held = [];             // the requests that were never answered, let go after their test

const ANTHROPIC = ['anthropic', 'claude-sonnet-5'], OPENAI = ['openai', 'gpt-6-sol'];
const CALM = { webSearch: false, research: false, connectors: [], planMode: false, saveTokens: false, saveExtreme: false, autoTitle: false, effort: 'medium', effortOk: {},
  sandbox: { on: false, approve: 'never' }, council: { on: false }, compare: { on: false, models: [] }, mask: { on: false, words: [], detect: true } };
const COMPUTER = { sandbox: { on: true } };
const CONNECTORS = [{ id: 'c1', name: 'github', url: 'https://mcp.example.com/mcp', token: '', on: true }];
const BUSY = 'The service is busy, trying again', DROPPED = 'The connection dropped, trying again';
const set = changes => ui.sl(ch => {
  const sl = window.__sl, S = sl.S;
  for (const [k, v] of Object.entries(ch)) { if (['sandbox', 'council', 'compare', 'mask'].includes(k) && S[k]) Object.assign(S[k], v); else S[k] = v; }
  sl.saveSettings(); sl.renderModes();
}, changes);
const messages = () => ui.sl(() => { const c = window.__sl.current(); return c ? c.messages.length : 0; });
const ended = (n, ms = 30000) => page.waitForFunction(had => {
  const c = window.__sl.current(), m = c && c.messages[c.messages.length - 1];
  return !!m && c.messages.length >= had + 2 && m.role === 'assistant' && !m.pending && document.getElementById('send').getAttribute('aria-label') === 'Send message';
}, n, { timeout: ms, polling: 50 });
// The reply being written or just written, as the chat keeps it.
const lastReply = () => ui.sl(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1];
  return { text: (m.content || []).filter(b => b.type === 'text').map(b => b.text).join(''), error: m.error || '', stopped: !!m.stopped, pending: !!m.pending,
    steps: (m.steps || []).map(st => ({ t: st.t, label: st.label || '', reason: st.reason || '', done: !!st.done, stopped: !!st.stopped, ...(st.t === 'cmd' ? { command: st.command } : {}) })) }; });
const streamed = () => app.model.requests.filter(r => r.stream).length;
async function go(model, settings, text = 'Go.') {
  await ui.use(...model); await set(settings || {}); await page.click('#newChat');
  const n = await messages(); await ui.say(text); return n;
}

before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  // Short waits: a silence of 1.5 s, and 0.3 s before a busy service is asked again.
  await ui.sl(() => { const P = window.__sl.PATIENCE; if (P) { P.silent.anthropic = 1500; P.busy = [300, 300, 300]; } });
  await page.route(/\/(messages|chat\/completions|responses)$/, async route => {
    const req = route.request();
    if (req.method() !== 'POST' || !waiting.length) return route.fallback();
    const answer = waiting.shift(); asked.push(req.postDataJSON());
    if (answer.hold) { held.push(route); return; }
    const headers = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'retry-after' };
    if (answer.status) return route.fulfill({ status: answer.status, headers: { ...headers, 'content-type': 'application/json', ...(answer.headers || {}) }, body: JSON.stringify(answer.json) });
    await route.fulfill({ status: 200, headers: { ...headers, 'content-type': 'text/event-stream' }, body: answer.flat(Infinity).map(e => typeof e === 'string' ? e : `data: ${JSON.stringify(e)}\n\n`).join('') });
  });
  await page.route('**/api/sandbox/run', async route => {
    const b = route.request().postDataJSON(); ran.push(b.command);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ exit: 0, stdout: `ran: ${b.command}\n`, stderr: '', ms: 12, gen: 'g1', up: 'u1' }) });
  });
});
after(async () => {
  if (ui) await ui.sl(() => { const P = window.__sl.PATIENCE; if (P) { P.silent.anthropic = 90e3; P.busy = [2000, 6000, 15000]; } }).catch(() => {});
  if (ui) await ui.close(); if (app) await app.stop(); await done();
});
// Each test starts with no reply at work: a reply that a test left waiting (on a base without the watchdog) is stopped.
beforeEach(async () => {
  await ui.sl(() => { const s = window.__sl.app.streaming; if (s) s.controller.abort(); });
  await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 10000 });
  for (const r of held.splice(0)) await r.abort().catch(() => {});
  waiting.length = 0; asked.length = 0; ran.length = 0; app.model.script(null); await set(CALM);
});

test('a busy service in a command session asks again only that round; the command runs once', async () => {
  waiting.push(
    [A.start(), A.block(0, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }, A.json('{"command":"echo once"}')), A.end('tool_use', 3)],
    { status: 529, headers: { 'retry-after': '0' }, json: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } },
    A.said('Done.'));
  await ended(await go(ANTHROPIC, COMPUTER));
  assert.deepEqual(ran, ['echo once'], 'the command ran once');
  assert.equal(asked.length, 3);
  assert.deepEqual(asked[2], asked[1], 'the busy round went again as it was: with the result of the command, which did not run again');
  assert.equal(asked[1].messages[asked[1].messages.length - 1].content[0].type, 'tool_result');
  const r = await lastReply();
  assert.deepEqual([r.text, r.error, r.stopped], ['Done.', '', false]);
  const busy = r.steps.filter(st => st.label === BUSY);
  assert.deepEqual(busy, [{ t: 'route', label: BUSY, reason: 'Anthropic answered 529; waiting 0 s, attempt 2 of 4', done: true, stopped: false }]);
  assert.deepEqual(r.steps.filter(st => st.t === 'cmd').map(st => st.command), ['echo once']);
});

test('the wait says what it waits for, and Stop ends it at once', async () => {
  waiting.push({ status: 429, headers: { 'retry-after': '30' }, json: { type: 'error', error: { type: 'rate_limit_error', message: 'Slow down.' } } });
  const had = streamed();
  await go(ANTHROPIC);
  // The step says who answered what and how long the wait is; the send button stays Stop.
  await page.waitForFunction(busy => { const c = window.__sl.current(), m = c && c.messages[c.messages.length - 1];
    return !!m && m.pending && (m.steps || []).some(st => st.label === busy && !st.done); }, BUSY, { timeout: 2000, polling: 50 });
  const r = await lastReply(), st = r.steps.find(x => x.label === BUSY);
  assert.equal(st.reason, 'Anthropic answered 429; waiting 30 s, attempt 2 of 4');
  await page.waitForFunction(() => /The service is busy, trying again/.test(document.getElementById('thread').innerText) && /Anthropic answered 429; waiting 30 s, attempt 2 of 4/.test(document.getElementById('thread').innerText), null, { timeout: 2000 });
  assert.equal(await page.getAttribute('#send', 'aria-label'), 'Stop reply');
  const t0 = Date.now();
  await page.click('#send');
  await ui.reply(/You stopped this reply\./, 1000);
  assert.ok(Date.now() - t0 < 1000, 'Stop ended the wait at once');
  const after = await lastReply();
  assert.deepEqual([after.stopped, after.error, after.pending], [true, '', false]);
  assert.deepEqual(after.steps.filter(x => x.label === BUSY).map(x => [x.done, x.stopped]), [[true, true]], 'the wait says it was stopped');
  await sleep(2000);
  assert.deepEqual([asked.length, streamed() - had], [1, 0], 'no request went after Stop');
});

test('three drops in three rounds do not end the reply', async () => {
  const tool = (index, id, json, stop) => [A.start(), A.block(index, { type: 'tool_use', id, name: 'run_command', input: {} }, A.json(json)), ...(stop ? [A.end('tool_use', 3)] : [])];
  waiting.push(
    [A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Lost one'))],          // round 1, cut
    tool(0, 'toolu_1', '{"command":"echo one"}', true),                                           // round 1, whole
    tool(0, 'toolu_2', '{"command":"echo t', false),                                              // round 2, cut inside the call
    tool(0, 'toolu_3', '{"command":"echo two"}', true),                                           // round 2, whole
    [A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Lost three'))],         // round 3, cut
    A.said('All done.'));                                                                         // round 3, whole
  await ended(await go(ANTHROPIC, COMPUTER), 60000);
  assert.equal(waiting.length, 0);
  assert.deepEqual(ran, ['echo one', 'echo two'], 'each command ran once');
  const r = await lastReply();
  assert.deepEqual([r.text, r.error], ['All done.', '']);
  assert.deepEqual(r.steps.filter(st => st.label === DROPPED).map(st => st.reason.replace(/after \d+ s/, 'after «n» s')), Array(3).fill('after «n» s, attempt 2 of 3'));
  // What a lost round had written is gone; the request of a round asked again is the one that was lost.
  assert.deepEqual(asked[1], asked[0]); assert.deepEqual(asked[3], asked[2]); assert.deepEqual(asked[5], asked[4]);
});

test('a Responses stream cut before response.completed is asked again', async () => {
  waiting.push([R.text('Lost')], [R.text('Whole.'), R.completed(3, 2)]);
  await ended(await go(OPENAI, { webSearch: true }));
  assert.equal(waiting.length, 0, 'the stream that just ended was asked for again');
  const r = await lastReply();
  assert.deepEqual([r.text, r.error], ['Whole.', '']);
  assert.deepEqual(r.steps.filter(st => st.t === 'route').map(st => st.label), [DROPPED]);
  assert.deepEqual(asked[1], asked[0]);
});

test('a service that sends nothing is asked again', async () => {
  // A request that is never answered at all.
  waiting.push({ hold: true }, A.said('Here.'));
  await ended(await go(ANTHROPIC), 20000);
  let r = await lastReply();
  assert.deepEqual([r.text, r.error], ['Here.', '']);
  assert.deepEqual(r.steps.filter(st => st.t === 'route').map(st => [st.label, st.reason]), [['No answer for 2 s, trying again', 'attempt 2 of 3']]);
  assert.equal(asked.length, 2);
  // A stream that stops halfway and stays open: what it wrote is taken back, and the round is asked again.
  let n = 0; const had = streamed();
  app.model.script(q => q.stream ? (n++ ? { text: 'Here.' } : { text: 'Half way', hang: true }) : null);
  await ended(await go(ANTHROPIC), 20000);
  r = await lastReply();
  assert.deepEqual([r.text, r.error, streamed() - had], ['Here.', '', 2]);
  assert.deepEqual(r.steps.filter(st => st.t === 'route').map(st => [st.label, st.reason]), [['No answer for 2 s, trying again', 'attempt 2 of 3']]);
});

test('a round that ran a tool of a connector is not asked again', async () => {
  const used = [A.start(), A.block(0, { type: 'mcp_tool_use', id: 'mcptoolu_1', name: 'create_issue', server_name: 'github', input: {} }, A.json('{"title":"Bug"}')),
    A.block(1, { type: 'mcp_tool_result', tool_use_id: 'mcptoolu_1', is_error: false, content: [{ type: 'text', text: 'Issue #7 made' }] }),
    A.block(2, { type: 'text', text: '' }, A.text('Part'))];
  // Busy halfway: the connector may have done its work already, so the error stands, with what was written.
  waiting.push([...used, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }], A.said('Should not come.'));
  await ended(await go(ANTHROPIC, { connectors: CONNECTORS }));
  assert.deepEqual([asked.length, waiting.length], [1, 1], 'one request');
  let r = await lastReply();
  assert.equal(r.text, 'Part');
  assert.equal(r.error, "Anthropic's servers are busy right now. Wait a moment, then choose Retry.");
  assert.deepEqual(r.steps.filter(st => st.t === 'route').map(st => st.label), []);
  // The same with a stream that just ends after the tool.
  waiting.length = 0; asked.length = 0;
  waiting.push(used, A.said('Should not come.'));
  await ended(await go(ANTHROPIC, { connectors: CONNECTORS }));
  assert.deepEqual([asked.length, waiting.length], [1, 1], 'one request');
  r = await lastReply();
  assert.equal(r.text, 'Part');
  assert.match(r.error, /^The connection to Anthropic dropped while the reply was being written \(after \d+ s\)\. Sleutel did not ask again, because a tool that Anthropic runs itself had already been used in it\./);
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
