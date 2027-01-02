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

// Short waits: a silence of 1.5 s, and 0.3 s before a busy service is asked again. Set again after a reload.
const shorten = () => ui.sl(() => { const P = window.__sl.PATIENCE; if (P) { P.silent.anthropic = 1500; P.busy = [300, 300, 300]; } });

before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await shorten();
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

// The wait after a lost connection or a silence is a wait as the busy one is: its step is at work while it waits, and a
// Stop meanwhile ends the reply at once, with the step marked stopped (the reply did not try again). The words the try
// had written before it broke off come back with the Stop.
for (const [what, answer, label, words] of [
  ['a stream that ended early', [A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Half'))], DROPPED, 'Half'],
  ['a silence', { hold: true }, 'No answer for 2 s, trying again', ''],
]) test(`Stop during the wait after ${what} ends it at once, and its step says it was stopped`, async () => {
  waiting.push(answer, A.said('Should not come.'));
  const had = streamed();
  await go(ANTHROPIC);
  await page.waitForFunction(l => { const c = window.__sl.current(), m = c && c.messages[c.messages.length - 1];
    return !!m && m.pending && (m.steps || []).some(st => st.label === l); }, label, { timeout: 10000, polling: 20 });
  const waits = (await lastReply()).steps.filter(st => st.t === 'route').map(st => [st.label, st.done]);
  assert.deepEqual(waits, [[label, false]], 'the step is at work while the reply waits');
  const t0 = Date.now();
  await page.click('#send');
  await ui.reply(/You stopped this reply\./, 1000);
  assert.ok(Date.now() - t0 < 1000, 'Stop ended the wait at once');
  const r = await lastReply();
  assert.deepEqual([r.stopped, r.error, r.text, r.pending], [true, '', words, false]);
  assert.deepEqual(r.steps.filter(st => st.t === 'route').map(st => [st.label, st.done, st.stopped]), [[label, true, true]], 'the wait says it was stopped');
  await sleep(2000);
  assert.deepEqual([asked.length, waiting.length, streamed() - had], [1, 1, 0], 'no request went after Stop');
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

// A round whose first try broke off after many words is asked again; when the next try runs a connector (a tool that
// Anthropic runs itself) and then breaks off too, it is not asked again, and the reply ends with what that try wrote,
// as a reply that ran a connector does: its words say what the connector did, and Continue goes on from them. The
// longer words of the try that was taken back, in which no tool ran, do not come back over them.
test('a try that ran a connector and broke off keeps its own words, not the longer ones of an earlier try', async () => {
  const long = Array.from({ length: 30 }, (_, i) => `Sentence ${i} of the first try, before any tool.`).join(' ');
  const first = [A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text(long))];
  const used = [A.start(), A.block(0, { type: 'mcp_tool_use', id: 'mcptoolu_1', name: 'create_issue', server_name: 'github', input: {} }, A.json('{"title":"Bug"}')),
    A.block(1, { type: 'mcp_tool_result', tool_use_id: 'mcptoolu_1', is_error: false, content: [{ type: 'text', text: 'Issue #7 made' }] }),
    A.block(2, { type: 'text', text: '' }, A.text('I made issue #7.'))];
  // The stream of the second try just ends after the tool.
  waiting.push(first, used, A.said('Should not come.'));
  await ended(await go(ANTHROPIC, { connectors: CONNECTORS }));
  let r = await lastReply();
  assert.deepEqual([asked.length, waiting.length], [2, 1], 'asked again once, then not');
  assert.equal(r.text, 'I made issue #7.');
  assert.deepEqual(r.steps.filter(st => st.t === 'route').map(st => st.label), [DROPPED]);
  assert.ok(r.steps.some(st => st.t === 'tool'), 'the step of the connector');
  assert.match(r.error, /Sleutel did not ask again, because a tool that Anthropic runs itself had already been used in it\./);
  // The same when the service is busy after the tool.
  waiting.length = 0; asked.length = 0;
  waiting.push(first, [...used, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }], A.said('Should not come.'));
  await ended(await go(ANTHROPIC, { connectors: CONNECTORS }));
  r = await lastReply();
  assert.deepEqual([asked.length, r.text, r.error], [2, 'I made issue #7.', "Anthropic's servers are busy right now. Wait a moment, then choose Retry."]);
});

// Retry is the one way a command runs a second time: it writes the reply again from the start, as the person asks, and
// its commands run again. Under a reply that ran one, its title and its name for a screen reader say so; under a reply
// whose commands did not run (skipped) and under one without commands it is the plain Retry.
test('Retry under a reply that ran commands says that they run again, and they do', async () => {
  const WARN = 'Retry: write this reply again from the start; its commands run again';
  const tool = id => [A.start(), A.block(0, { type: 'tool_use', id, name: 'run_command', input: {} }, A.json('{"command":"echo one"}')), A.end('tool_use', 3)];
  const retryOf = async () => { const reply = shown().last(); await reply.hover(); const b = reply.locator('.msg-actions button', { hasText: 'Retry' });
    assert.equal(await b.count(), 1);
    return { b, said: { title: await b.getAttribute('title'), label: await b.getAttribute('aria-label'), text: (await b.innerText()).trim() } }; };
  waiting.push(tool('toolu_1'), A.said('Done.'));
  const n = await go(ANTHROPIC, COMPUTER);
  await ended(n);
  assert.deepEqual(ran, ['echo one']);
  const { b, said } = await retryOf();
  assert.deepEqual(said, { title: WARN, label: WARN, text: 'Retry' });
  assert.equal(await shown().last().getByRole('button', { name: WARN, exact: true }).count(), 1);
  // As it says: the new version runs the command again.
  waiting.push(tool('toolu_2'), A.said('Done again.'));
  await b.click();
  await ended(n);
  assert.deepEqual(ran, ['echo one', 'echo one']);
  assert.equal(await shown().last().locator('.ver span').innerText(), '2/2');
  assert.deepEqual((await retryOf()).said, { title: WARN, label: WARN, text: 'Retry' });
  // A command that was skipped did not run: the plain Retry.
  waiting.length = 0; ran.length = 0;
  await set({ sandbox: { on: true, approve: 'always' } });
  waiting.push(tool('toolu_3'), A.said('Skipped it.'));
  const k = await go(ANTHROPIC);
  const ask = page.locator('#thread .cmd-ask');
  await ask.waitFor({ timeout: 10000 });
  await ask.getByRole('button', { name: 'Skip', exact: true }).click();
  await ended(k);
  assert.deepEqual(ran, []);
  assert.deepEqual((await retryOf()).said, { title: null, label: null, text: 'Retry' });
  // A reply without commands: the plain Retry.
  await set({ sandbox: { on: false, approve: 'never' } });
  waiting.push(A.said('Just words.'));
  await ended(await go(ANTHROPIC));
  assert.deepEqual((await retryOf()).said, { title: null, label: null, text: 'Retry' });
});

/* ---- a reply that was cut off goes on with Continue ---- */
// Continue asks the model in a question of its own (Sleutel's words, shown dashed as a step of a plan) to go on where
// the reply stopped: the reply so far goes as the model's turn, the question after it, and the turns alternate. The
// continuation is a reply of its own, with Retry under it; the reply before it loses its Continue.
const CONTINUE = 'Continue your reply from exactly where it stopped. Do not repeat what you already wrote.';
const PAUSED = 'The service paused this reply again after Sleutel had asked it to go on 6 times.';
const parts = n => Array.from({ length: n }, (_, i) => 'part' + i).join(' ');
const shown = () => page.locator('#thread .msg-assistant');
const atPart3 = () => page.waitForFunction(() => /part3\b/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 15000 });
const told = q => { const b = q.body || {}; return typeof b.system === 'string' ? b.system : Array.isArray(b.system) ? b.system.map(x => x.text || '').join('\n') : ((b.messages || []).find(m => m.role === 'system') || {}).content || b.instructions || ''; };

test('a reply stopped halfway can be continued', async () => {
  app.model.script(q => q.stream && q.said === CONTINUE ? { text: ' and the rest of it.' } : null);
  const n = await go(ANTHROPIC, {}, 'slow: ' + parts(40));
  await atPart3();
  await page.click('#send');
  await ui.reply(/You stopped this reply\./);
  const first = shown().last(), cont = first.getByRole('button', { name: 'Continue', exact: true });
  assert.equal(await cont.count(), 1);
  assert.equal(await cont.getAttribute('title'), 'Ask the model to go on where this reply stopped');
  const partial = (await lastReply()).text, had = streamed();
  assert.ok(partial.length > 10, partial);
  await cont.click();
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'input', 'the focus goes to the message box');
  await ended(n + 2);
  // The question that went is Sleutel's, dashed as the step of a plan.
  const q = page.locator('#thread .msg-user').last();
  assert.match(await q.getAttribute('class'), /\bis-step\b/);
  assert.equal(await q.locator('.bubble').innerText(), CONTINUE);
  assert.deepEqual(await ui.sl(() => window.__sl.current().messages.map(m => [m.role, !!m.cont])), [['user', false], ['assistant', false], ['user', true], ['assistant', false]]);
  assert.equal((await lastReply()).text, ' and the rest of it.');
  // What went: the reply as far as it came as the model's turn, then the question; the turns alternate, and the
  // request ends with the person's turn.
  const sent = app.model.requests.filter(r => r.stream).slice(had);
  assert.equal(sent.length, 1);
  const msgs = sent[0].body.messages;
  assert.deepEqual(msgs.map(m => m.role), ['user', 'assistant', 'user']);
  // The question carries the cache marker: the request before it went a moment ago (SEND step 4).
  assert.deepEqual(msgs.slice(1), [{ role: 'assistant', content: [{ type: 'text', text: partial }] }, { role: 'user', content: [{ type: 'text', text: CONTINUE, cache_control: { type: 'ephemeral' } }] }]);
  // Continue and Retry stand under the last reply only; the reply before it still says it was stopped.
  assert.equal(await shown().count(), 2);
  assert.equal(await shown().first().getByRole('button', { name: 'Continue' }).count(), 0);
  assert.equal(await shown().first().getByRole('button', { name: 'Retry' }).count(), 0);
  assert.equal(await shown().first().locator('.msg-note').innerText(), 'You stopped this reply.');
  assert.equal(await shown().last().getByRole('button', { name: 'Retry' }).count(), 1);
  assert.equal(await shown().last().getByRole('button', { name: 'Continue' }).count(), 0, 'the continuation ended whole');
});

test('Continue asks no agent, no other model and no router, and neither does Retry under it', async () => {
  await ui.use('local', 'local-test-model');
  app.model.script(q => !q.stream && /^You are the router/.test(told(q)) ? { text: '{"model":"claude-sonnet-5","web":false,"reason":"a story"}' }
    : q.stream && q.said === CONTINUE ? { text: 'The rest.' } : null);
  const start = app.model.requests.length;
  const n = await go(ANTHROPIC, { saveTokens: true, allowed: null, council: { on: true, rounds: 1 }, compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } }, 'slow: ' + parts(40));
  await atPart3();
  await page.click('#send');
  await ui.reply(/You stopped this reply\./);
  await sleep(500);
  const asks = from => app.model.requests.slice(from).map(r => [r.provider, r.body.model, r.stream]);
  const before = app.model.requests.length;
  // The first reply asked the router, the agents and the other model.
  const first = asks(start);
  assert.ok(first.some(([p, , s]) => p === 'local' && !s), 'the router was asked: ' + JSON.stringify(first));
  assert.ok(first.some(([p, m, s]) => p === 'anthropic' && m === 'claude-haiku-5-5' && !s), 'the other model was asked: ' + JSON.stringify(first));
  assert.ok(first.filter(([p, m, s]) => p === 'anthropic' && m === 'claude-sonnet-5' && !s).length >= 3, 'the agents were asked: ' + JSON.stringify(first));
  await shown().last().getByRole('button', { name: 'Continue', exact: true }).click();
  await ended(n + 2);
  assert.deepEqual(asks(before), [['anthropic', 'claude-sonnet-5', true]], 'one request, to the chosen model');
  const m = () => ui.sl(() => { const c = window.__sl.current(), r = c.messages[c.messages.length - 1];
    return { text: r.content[0].text, provider: r.provider, model: r.model, routed: r.routed || '', compare: !!r.compare, agents: !!r.agents, steps: (r.steps || []).map(st => st.t) }; });
  assert.deepEqual(await m(), { text: 'The rest.', provider: 'anthropic', model: 'claude-sonnet-5', routed: '', compare: false, agents: false, steps: [] });
  // Retry under the continuation asks for the continuation again, as it was asked.
  const again = app.model.requests.length;
  const last = shown().last();
  await last.hover(); await last.getByRole('button', { name: 'Retry' }).click();
  await ended(n + 2);
  assert.deepEqual(asks(again), [['anthropic', 'claude-sonnet-5', true]]);
  assert.deepEqual(await m(), { text: 'The rest.', provider: 'anthropic', model: 'claude-sonnet-5', routed: '', compare: false, agents: false, steps: [] });
  assert.equal(await shown().last().locator('.ver span').innerText(), '2/2');
  await set({ saveTokens: false, council: { on: false }, compare: { on: false, models: [] } });
});

test('a reply with text that the page lost on a reload offers Continue', async () => {
  await go(ANTHROPIC, {}, 'slow: ' + parts(40));
  await atPart3();
  const id = await ui.sl(() => window.__sl.current().id);
  await ui.sl(() => window.__sl.saveChats());                  // anything that saves while the reply is written
  await ui.reload(); await shorten();
  await ui.sl(i => window.__sl.openChat(i), id);
  const reply = shown().last();
  await reply.locator('.msg-note').waitFor();
  assert.equal(await reply.locator('.msg-note').innerText(), 'This reply was interrupted before it ended. Choose Continue or Retry.');
  assert.match(await reply.locator('.prose').innerText(), /part3/);
  const cont = reply.getByRole('button', { name: 'Continue', exact: true });
  assert.equal(await cont.count(), 1);
  assert.equal(await cont.getAttribute('id'), `continue-${id}-1`);
  app.model.script(q => q.stream && q.said === CONTINUE ? { text: 'The rest after the reload.' } : null);
  await cont.click();
  await ended(2);
  assert.equal((await lastReply()).text, 'The rest after the reload.');
  // The interrupted reply, no longer the last, says what happened and no more.
  assert.equal(await shown().first().locator('.msg-note').innerText(), 'This reply was interrupted before it ended.');
});

test('seven pauses stop with a note and Continue', async () => {
  for (let k = 1; k <= 7; k++) waiting.push(A.said(`Part ${k}. `, 'pause_turn'));
  await ended(await go(ANTHROPIC));
  assert.equal(asked.length, 7, 'taken up again six times');
  // Each time the work so far went back as the model's turn.
  assert.deepEqual(asked.slice(1).map(b => b.messages[b.messages.length - 1].role), Array(6).fill('assistant'));
  const r = await lastReply();
  assert.deepEqual([r.text, r.error, r.stopped], ['Part 1. Part 2. Part 3. Part 4. Part 5. Part 6. Part 7. ', '', false]);
  assert.equal(await ui.sl(() => { const c = window.__sl.current(); return c.messages[c.messages.length - 1].stopReason; }), 'pause_turn');
  const reply = shown().last();
  assert.equal(await reply.locator('.msg-note').innerText(), PAUSED);
  assert.equal(await reply.getByRole('button', { name: 'Continue', exact: true }).count(), 1);
});

test('six command rounds and then a pause go on', async () => {
  const tool = k => [A.start(), A.block(0, { type: 'tool_use', id: 'toolu_' + k, name: 'run_command', input: {} }, A.json(`{"command":"echo ${k}"}`)), A.end('tool_use', 3)];
  for (let k = 1; k <= 6; k++) waiting.push(tool(k));
  waiting.push(A.said('Paused here. ', 'pause_turn'), A.said('Finished.'));
  await ended(await go(ANTHROPIC, COMPUTER), 60000);
  assert.equal(asked.length, 8);
  assert.deepEqual(ran, ['echo 1', 'echo 2', 'echo 3', 'echo 4', 'echo 5', 'echo 6']);
  const r = await lastReply();
  assert.deepEqual([r.text, r.error], ['Paused here. Finished.', '']);
  assert.equal(await ui.sl(() => { const c = window.__sl.current(); return c.messages[c.messages.length - 1].stopReason; }), 'end_turn');
  assert.equal(await shown().last().getByRole('button', { name: 'Continue' }).count(), 0);
});

// A long reply is not drawn anew with every piece: the next draw waits three times as long as the last one took (at least
// a frame), so a reply whose draws are slow is drawn now and then, and whole at its end. Here each draw of the reply takes
// at least 20 ms (the page's markdown parser is made slow), and the reply comes in 1250 pieces, 5 ms apart.
test('a long reply is drawn far fewer times than it has pieces', async () => {
  const text = 'MARK-LONG ' + Array.from({ length: 1250 }, (_, i) => `Sentence number ${i} of a long reply goes on here.`).map((s, i) => s + (i % 10 === 9 ? '\n\n' : ' ')).join('').trim();
  app.model.script(q => q.stream && /^say: long/.test(q.said) ? { think: 'Thinking it over.\nThe reply is long, so it comes in many pieces.', text, pace: 5 } : null);
  await ui.sl(() => {
    const parse = window.marked.parse; window.__parse = parse; window.__drawn = 0;
    window.marked.parse = function (t, ...rest) {
      if (String(t).includes('MARK-LONG')) { window.__drawn++; const end = performance.now() + 20; while (performance.now() < end) { /* slow */ } }
      return parse.call(this, t, ...rest);
    };
  });
  try {
    const t0 = Date.now(), n = await go(ANTHROPIC, {}, 'say: long');
    // The step of the thinking, opened while the reply is written, stays open.
    const think = shown().last().locator('details.step').first();
    await think.waitFor({ timeout: 10000 });
    await page.waitForFunction(() => /Sentence number 1\b/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 10000 });
    await think.locator('summary').click();
    await sleep(1500);
    assert.equal(await shown().last().locator('details.step').first().evaluate(d => d.open), true, 'the step stays open');
    assert.equal(await ui.sl(() => !!window.__sl.app.streaming), true, 'still being written');
    await ended(n, 60000);
    const took = Date.now() - t0, drawn = await ui.sl(() => window.__drawn);
    assert.ok(drawn <= took / 80 + 3, `drawn ${drawn} times in ${took} ms`);
    assert.ok(drawn >= 2, `drawn ${drawn} times`);
    assert.match(await shown().last().locator('.prose').innerText(), /Sentence number 1249 of a long reply goes on here\./);
    assert.equal((await lastReply()).text, text);
  } finally { await ui.sl(() => { if (window.__parse) window.marked.parse = window.__parse; }); }
});

/* ---- what it cost ---- */
// The lines of the menu of the open chat (the title above the conversation): [label, the line under it].
const menuLines = async () => {
  await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
  const lines = await page.$$eval('.menu [role^=menuitem]', bs => bs.map(b => { const s = b.querySelector('span'), sub = b.querySelector('.menu-sub'); return [s.firstChild.textContent, sub ? sub.textContent : '']; }));
  await page.keyboard.press('Escape'); await page.waitForSelector('.menu', { state: 'detached' });
  return lines;
};
const costLine = lines => lines.find(([l]) => l === 'Cost of this chat') || null;
const today = () => ui.sl(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });

// Claude Sonnet 5 costs $2 per million tokens in and $10 per million out; Claude Haiku 5.5 $0.10 in.
test('a reply says what it cost, and the chat menu what the chat cost so far', async () => {
  app.model.script(q => q.stream ? { text: 'Dear.', usage: { in: 1000000, out: 100000 } }
    : q.body.model === 'claude-haiku-5-5' ? { text: 'Other.', usage: { in: 1000000, out: 0 } } : null);
  const n = await go(ANTHROPIC, {}, 'say: Dear.');
  await ended(n);
  assert.equal(await shown().last().locator('.usage').innerText(), 'Claude Sonnet 5, medium effort, 1,000,000 tokens in, 100,000 out · $3.00');
  let lines = await menuLines();
  assert.deepEqual(costLine(lines), ['Cost of this chat', '$3.00 so far']);
  assert.equal(lines[lines.indexOf(costLine(lines)) + 1][0], 'Delete', 'right before Delete');
  // Retry keeps the first reply as a version: both count.
  const last = shown().last();
  await last.hover(); await last.getByRole('button', { name: 'Retry', exact: true }).click();
  await ended(n);
  assert.equal(await shown().last().locator('.ver span').innerText(), '2/2');
  assert.deepEqual(costLine(await menuLines()), ['Cost of this chat', '$6.00 so far']);
  // The answer of another model to compare with counts too.
  await set({ compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } });
  await ui.say('say: Again.');
  await ended(n + 2);
  await page.waitForFunction(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return !!m.compare && m.compare.every(x => !x.busy); }, null, { timeout: 15000 });
  assert.deepEqual(costLine(await menuLines()), ['Cost of this chat', '$9.10 so far']);
  // A chat whose replies cost next to nothing has no such line.
  await set({ compare: { on: false, models: [] } }); app.model.script(null);
  await ended(await go(ANTHROPIC, {}, 'say: Cheap.'));
  assert.equal(await shown().last().locator('.usage').innerText(), 'Claude Sonnet 5, medium effort, 10 tokens in, 5 out · under $0.001');
  lines = await menuLines();
  assert.equal(costLine(lines), null, JSON.stringify(lines));
});

test('cached input costs what it costs', async () => {
  waiting.push([A.start({ input_tokens: 100000, cache_read_input_tokens: 900000, output_tokens: 1 }), A.block(0, { type: 'text', text: '' }, A.text('Cached.')), A.end('end_turn', 5)]);
  await ended(await go(ANTHROPIC));
  const r = await ui.sl(() => { const c = window.__sl.current(); return c.messages[c.messages.length - 1].usage; });
  assert.deepEqual(r, { in: 1000000, out: 5, cr: 900000 });
  // 100,000 at $2, 900,000 read from the cache at $0.20 and 5 out at $10, per million: $0.38 (and not $2.00).
  assert.equal(await shown().last().locator('.usage').innerText(), 'Claude Sonnet 5, medium effort, 1,000,000 tokens in, 5 out · $0.38');
  const day = await ui.sl(d => window.__sl.S.spend.days[d]['anthropic::claude-sonnet-5'], await today());
  assert.ok(day.cr >= 900000, JSON.stringify(day));
  // Claude Haiku 5.5 costs more for a request over 100K tokens of prompt: the lower price is used, and the line says about.
  waiting.push([A.start({ input_tokens: 150000, output_tokens: 1 }), A.block(0, { type: 'text', text: '' }, A.text('Long.')), A.end('end_turn', 5)]);
  await ended(await go(['anthropic', 'claude-haiku-5-5']));
  assert.equal(await shown().last().locator('.usage').innerText(), 'Claude Haiku 5.5, medium effort, 150,000 tokens in, 5 out · about $0.015');
});

// The Prices editor shows your own lines, then the default prices; it keeps only lines of your own, so that an old copy of
// the default table (which it used to save) never stands above a newer default price.
test('the Prices editor opens with your own lines above the default prices, and keeps only yours', async () => {
  await ui.sl(() => { window.__sl.S.prices = 'kimi = 0.3 / 9\nopus = 5 / 25'; window.__sl.saveSettings(); });      // opus: a line of the old table
  try {
    await ui.sl(() => window.__sl.openCosts());
    await page.locator('#setUsage .pn-foot').getByRole('button', { name: 'Prices', exact: true }).click();
    await page.waitForSelector('#editor[open]');
    const box = page.locator('#editor textarea'), text = await box.inputValue();
    assert.match(text, /^kimi = 0\.3 \/ 9\n# Your own prices go above this line; the default prices follow\./);
    assert.match(text, /\nclaude-opus-5-5 = 4 \/ 20 \/ 0\.2\n/);
    assert.match(await page.locator('#editor').innerText(), /and the price of cached input as a third number if you like/);
    // A default line that is changed becomes one of yours.
    await box.fill(text.replace('claude-sonnet-5 = 2 / 10 / 0.2', 'claude-sonnet-5 = 1 / 5'));
    await page.locator('#editor').getByRole('button', { name: 'Save prices', exact: true }).click();
    await page.waitForFunction(() => !document.getElementById('editor').open);
    assert.equal(await ui.sl(() => window.__sl.S.prices), 'kimi = 0.3 / 9\nclaude-sonnet-5 = 1 / 5');
    await page.waitForSelector('#setUsage .pn-note');
    assert.ok((await page.$$eval('#setUsage .pn-note', ps => ps.map(p => p.textContent))).includes('Input read from a cache counts at its lower price. A request that broke off counts what its service reported before it did.'));
    // Nothing of your own left: no prices are kept at all.
    await page.locator('#setUsage .pn-foot').getByRole('button', { name: 'Prices', exact: true }).click();
    await page.waitForSelector('#editor[open]');
    await box.fill(PRICE_LINES((await box.inputValue())));
    await page.locator('#editor').getByRole('button', { name: 'Save prices', exact: true }).click();
    await page.waitForFunction(() => !document.getElementById('editor').open);
    assert.equal(await ui.sl(() => window.__sl.S.prices), undefined);
    await page.waitForSelector('#setUsage .pn-note');          // Usage & costs is drawn again after a save
  } finally {
    await ui.sl(() => { delete window.__sl.S.prices; window.__sl.saveSettings(); });
    await sleep(200);
    await page.evaluate(() => { if (document.getElementById('settings').open) document.getElementById('setClose').click(); });
    await page.waitForFunction(() => !document.getElementById('settings').open);
  }
});
// The text of the Prices editor without the person's own lines: from the line that says where the default prices begin.
const PRICE_LINES = text => text.slice(text.indexOf('# Your own prices go above this line'));

test('over the budget, Send asks first, once a day', async () => {
  const d = await today();
  await ui.sl(day => { const S = window.__sl.S; S.spend = { days: { [day]: { 'anthropic::claude-sonnet-5': { in: 1e6, out: 0, n: 1 } } }, budget: 1 }; window.__sl.saveSettings(); }, d);
  try {
    await ui.use(...ANTHROPIC); await page.click('#newChat');
    const n = await messages(), start = streamed();
    await page.fill('#input', 'say: Over.'); await page.click('#send');
    await page.waitForSelector('#confirm[open]');
    assert.equal(await page.locator('#cfTitle').innerText(), 'Over your budget');
    assert.equal(await page.locator('#cfText').innerText(), 'This month: $2.00 of your $1.00 budget. Send anyway?');
    assert.equal(await page.locator('#cfYes').innerText(), 'Send anyway');
    await page.click('#cfNo');
    await page.waitForFunction(() => !document.getElementById('confirm').open);
    assert.equal(await page.inputValue('#input'), 'say: Over.', 'the message stays in the box');
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input');
    assert.equal(streamed(), start, 'nothing went');
    assert.equal(await ui.sl(() => window.__sl.S.spend.asked), d);
    // Asked today: Send goes without a question.
    await page.click('#send');
    await ended(n);
    assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false);
    assert.equal(streamed(), start + 1);
    // A model on this computer costs nothing: it is never asked either.
    await ui.sl(() => { delete window.__sl.S.spend.asked; window.__sl.saveSettings(); });
    await ui.use('local', 'local-test-model');
    await ui.say('say: Here.'); await ended(n + 2);
    assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false);
  } finally { await ui.sl(() => { window.__sl.S.spend = { days: {}, budget: 0 }; window.__sl.saveSettings(); }); }
});

// A branch starts with copies of the messages of its chat, which were paid for there: what the branch cost so far is
// only what it asked itself. The line under a copied reply still says what that reply cost.
test('a branch has cost nothing until it asks something itself', async () => {
  app.model.script(q => q.stream ? { text: 'Dear.', usage: { in: 1000000, out: 100000 } } : null);
  const n = await go(ANTHROPIC, {}, 'say: Dear.');
  await ended(n);
  const first = await ui.sl(() => window.__sl.current().id);
  assert.deepEqual(costLine(await menuLines()), ['Cost of this chat', '$3.00 so far']);
  const last = shown().last(); await last.hover();
  await last.getByRole('button', { name: 'Branch from here' }).first().click();
  await page.waitForFunction(id => window.__sl.current() && window.__sl.current().id !== id && window.__sl.current().branchOf === id, first, { timeout: 10000 });
  const lines = await menuLines();
  assert.equal(costLine(lines), null, JSON.stringify(lines));
  assert.match(await shown().last().locator('.usage').innerText(), / · \$3\.00$/);
  // A question of its own: that reply counts, the copy not.
  app.model.script(q => q.stream ? { text: 'Cheaper.', usage: { in: 1000000, out: 0 } } : null);
  await ui.say('say: Cheaper.'); await ended(2);
  assert.deepEqual(costLine(await menuLines()), ['Cost of this chat', '$2.00 so far']);
  // The chat it came from still counts its own reply.
  await ui.sl(id => window.__sl.openChat(id), first);
  assert.deepEqual(costLine(await menuLines()), ['Cost of this chat', '$3.00 so far']);
});

// The chat is named after its first reply in a request of its own, which may still be on its way when Retry is chosen:
// what the name took stays in what the chat cost, with the first reply, now a version of it.
test('Retry while the chat is being named keeps what the name cost', async () => {
  await set({ autoTitle: true });
  app.model.script(q => q.stream ? { text: 'Dear.', usage: { in: 1000000, out: 0 } } : q.body.model === 'claude-haiku-5-5' ? { text: 'Slow title', usage: { in: 1000000, out: 0 } } : null);
  let release; const gate = new Promise(r => { release = r; });
  const naming = async route => { const b = route.request().postDataJSON() || {}; if (!b.stream && b.model === 'claude-haiku-5-5') await gate; return route.fallback(); };
  await page.route(/\/messages$/, naming);
  try {
    const n = await go(ANTHROPIC, {}, 'say: Dear.');
    await ended(n);
    const last = shown().last(); await last.hover(); await last.getByRole('button', { name: 'Retry', exact: true }).click();
    await ended(n);
    release();
    await page.waitForFunction(() => window.__sl.current().title === 'Slow title', null, { timeout: 10000 });
    // Two replies of $2.00 and the name, a million tokens of Claude Haiku 5.5 at $0.10.
    assert.deepEqual(costLine(await menuLines()), ['Cost of this chat', '$4.10 so far']);
  } finally { release(); await page.unroute(/\/messages$/, naming); }
});

// When a part of what the chat cost is an estimate (a version of Claude without a price of its own, priced by its
// family), the menu says "about", as the line under that reply does.
test('the chat menu says about when a part of the total is an estimate', async () => {
  await ui.use(...ANTHROPIC);
  await ui.sl(() => {
    const sl = window.__sl, q = text => ({ role: 'user', content: [{ type: 'text', text }] });
    const r = (model, usage) => ({ role: 'assistant', provider: 'anthropic', model, content: [{ type: 'text', text: 'Done.' }], usage });
    const chat = { id: 'rough-total', title: 'Estimate', pinned: false, createdAt: Date.now(), updatedAt: Date.now(),
      messages: [q('One'), r('claude-sonnet-5', { in: 1000000, out: 0 }), q('Two'), r('claude-sonnet-9', { in: 1000000, out: 0 })] };
    sl.app.chats = sl.app.chats.filter(c => c.id !== chat.id); sl.app.chats.push(chat); sl.saveChats(); sl.openChat(chat.id);
  });
  assert.match(await shown().last().locator('.usage').innerText(), / · about \$3\.00$/);
  assert.deepEqual(costLine(await menuLines()), ['Cost of this chat', 'about $5.00 so far']);
  await ui.sl(() => { const sl = window.__sl, c = sl.app.chats.find(x => x.id === 'rough-total'); c.messages.splice(2); sl.saveChats(); sl.renderAll(); });
  assert.deepEqual(costLine(await menuLines()), ['Cost of this chat', '$2.00 so far'], 'nothing priced as an estimate');
});

// Extreme saving: the local model writes notes on the earlier conversation, and brings them up to date as it grows. Notes
// that hold a question which was edited away are never sent: they are made anew from the conversation as it is now.
const ROUTE = { text: '{"model":"claude-sonnet-5","web":false,"reason":"a long text"}' };
const RIVERS = Array.from({ length: 60 }, (_, i) => `River ${i} runs to the sea and is ${i * 7} km long.`).join(' ');
test('Extreme saving makes its notes anew after an earlier question was edited', async () => {
  await ui.use('local', 'local-test-model');
  const asks = [];
  app.model.script(q => {
    if (q.stream) return null;
    if (/^You are the router/.test(told(q))) return ROUTE;
    if (/^You shorten a chat conversation/.test(told(q))) { asks.push(q.said); return { text: /kestrel/i.test(q.said) ? 'Notes: rivers, and the kestrel.' : 'Notes: rivers.' }; }
    return null;
  });
  const n = await go(ANTHROPIC, { saveTokens: true, saveExtreme: true, allowed: null }, 'say: ' + RIVERS);
  await ended(n);
  await ui.say('say: Tell me about the kestrel.'); await ended(n + 2);
  await ui.say('say: And the falcon?'); await ended(n + 4);
  assert.equal(asks.length, 2, 'notes made, then brought up to date');
  assert.match(asks[0], /^Conversation:\n/);
  assert.match(asks[1], /^Summary so far:\n[\s\S]*kestrel/);
  // The second question, which the notes cover, is edited and sent again.
  const q2 = page.locator('#thread .msg-user').nth(1);
  await q2.hover(); await q2.getByRole('button', { name: 'Edit message' }).click();
  await page.locator('.edit-box textarea').fill('say: Tell me about the heron.');
  const from = app.model.requests.length;
  await page.locator('.edit-box').getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForFunction(() => window.__sl.current().messages.length === 4, null, { timeout: 10000 });
  await ended(2);
  assert.equal(asks.length, 3, 'notes again');
  assert.match(asks[2], /^Conversation:\n/, 'made anew from the conversation as it is now');
  assert.doesNotMatch(asks[2], /kestrel/i);
  const sent = app.model.requests.slice(from).filter(r => r.stream);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(JSON.stringify(sent[0].body), /kestrel/i, 'nothing of the question edited away goes out');
  assert.match(JSON.stringify(sent[0].body), /heron/);
  await set({ saveTokens: false, saveExtreme: false });
});

test('notes that would not be shorter say so', async () => {
  await ui.use('local', 'local-test-model');
  app.model.script(q => q.stream ? null : /^You are the router/.test(told(q)) ? ROUTE : /^You shorten a chat conversation/.test(told(q)) ? { text: q.said + ' ' + q.said } : null);
  const n = await go(ANTHROPIC, { saveTokens: true, saveExtreme: true, allowed: null }, 'say: ' + RIVERS);
  await ended(n);
  await ui.say('say: Which is the longest?'); await ended(n + 2);
  const st = (await lastReply()).steps.find(s => /^Sent (in full|as it is)|^Shortened/.test(s.label));
  assert.deepEqual(st && [st.label, st.reason], ['Sent in full', 'the notes would not be shorter']);
  await set({ saveTokens: false, saveExtreme: false });
});

// The privacy mask counts every private value that goes out, also one found only in what the agents of a discussion
// said: the step of the mask is written again once the instructions are masked.
test('the mask counts a name found only in what the agents said', async () => {
  app.model.script(q => q.stream ? { text: 'Done.' } : /You are "Analyst"/.test(told(q)) ? { text: 'Ask Numonix about it.' } : /You are "/.test(told(q)) ? { text: 'Fine.' } : null);
  const n = await go(ANTHROPIC, { mask: { on: true, detect: false, words: ['Numonix'] }, council: { on: true, rounds: 1 } }, 'say: Who should we ask?');
  await ended(n);
  const st = (await lastReply()).steps.find(s => s.t === 'route' && /^Mask|^Nothing private|^Names not checked/.test(s.label));
  assert.ok(st, JSON.stringify((await lastReply()).steps));
  assert.equal(st.label, 'Masked 1 private value');
  assert.match(st.reason, /^1 new\b/);
  const final = app.model.requests.filter(r => r.stream).pop();
  assert.doesNotMatch(JSON.stringify(final.body), /Numonix/, 'the name went out masked');
});

/* ---- a message longer than the model takes goes again, made smaller ---- */
// A service that refuses a request for its length, as it says in a form meant for programs, gets it again made smaller,
// as after a 413: what came with earlier messages is left out first. Claude answers a 400 invalid_request_error, and
// count_tokens then says how long the request was, against the model's context window from the list of models (here
// 1,000,000 tokens); OpenAI and the chat-completions kinds say context_length_exceeded in error.code, and the request
// goes at half its size. The refusals and the counts come from the pretend models (test/mock/server.js).
const lines = (word, n) => Array.from({ length: n }, (_, i) => `${word} line ${String(i).padStart(6, '0')} of the file.`).join('\n');
async function attach(name, text) { await page.setInputFiles('#file', { name, mimeType: 'text/plain', buffer: Buffer.from(text) }); await page.locator('#chips .chip', { hasText: name }).waitFor(); }
const routeSteps = r => r.steps.filter(st => st.t === 'route').map(st => [st.label, st.reason]);
const counts = from => app.model.requests.slice(from).filter(r => r.format === 'count');
const chatsFrom = from => app.model.requests.slice(from).filter(r => r.stream);
// Changed on purpose by IMPROVE5 (note 13, errors-3): the refusal that stands was Anthropic's words alone, 'prompt is too
// long: 1500000 tokens > 1000000 maximum'; a 400 now names the service and what to change.
const TOO_LONG = 'Anthropic refused this message (error 400): prompt is too long: 1500000 tokens > 1000000 maximum. Change the message or remove an attachment, then choose Retry.';
test('a message too long for the model goes again, made smaller, and the reply comes', async () => {
  for (const [model, kind] of [[ANTHROPIC, 'anthropic'], [OPENAI, 'chat']]) {
    await ui.use(...model); await set({}); await page.click('#newChat');
    await attach('first.txt', lines('First', 3000));                                  // about 100 kB
    const n = await messages();
    await ui.say('say: Keep the first file.'); await ended(n);
    let from = app.model.requests.length, refused = 0;
    app.model.script(r => r.format === 'count' ? { count: 1500000 } : r.stream && !refused++ ? { tooLong: 1500000 } : null);
    await ui.say('say: And the second one.'); await ended(n + 2);
    const [first, second, ...more] = chatsFrom(from);
    assert.equal(more.length, 0, kind);
    assert.equal(first.format, kind);
    assert.ok(JSON.stringify(first.body).includes('First line 002999'), `${kind}: the first request held the earlier file`);
    if (kind === 'anthropic') {
      // Counted once, with what the refused request held, as it went.
      const [c, ...again] = counts(from);
      assert.equal(again.length, 0, 'one count');
      assert.deepEqual(Object.keys(c.body).sort(), ['messages', 'model', 'system', 'tools'].filter(k => k in first.body));
      assert.deepEqual([c.body.model, c.body.system, c.body.messages], [first.body.model, first.body.system, first.body.messages]);
      assert.equal(c.headers['anthropic-version'], first.headers['anthropic-version']);
    } else assert.equal(counts(from).length, 0, 'no count');
    assert.ok(JSON.stringify(second.body).length < JSON.stringify(first.body).length / 2, `${kind}: the second request is smaller`);
    assert.ok(!JSON.stringify(second.body).includes('First line 002999'), `${kind}: without the earlier file`);
    assert.match(JSON.stringify(second.body), /first\.txt \(\d+ kB\), attached to an earlier message, is left out of this request to keep it small enough to send\./);
    const r = await lastReply();
    assert.deepEqual([r.text, r.error], ['And the second one.', ''], kind);
    assert.deepEqual(routeSteps(r), [['Made smaller to send it in one request', '1 file of earlier messages left out']], kind);
    assert.equal(await shown().last().locator('.msg-error').count(), 0, kind);
    // The chat keeps the file as it was attached.
    assert.ok(await ui.sl(() => JSON.stringify(window.__sl.current().messages[0]).includes('First line 002999')), kind);
    app.model.script(null);
  }
});

test('a message that stays too long is made smaller twice in a reply, then the refusal stands', async () => {
  await ui.use(...ANTHROPIC); await set({}); await page.click('#newChat');
  await attach('first.txt', lines('First', 3000));
  const n = await messages();
  await ui.say('say: Keep the first file.'); await ended(n);
  const from = app.model.requests.length;
  app.model.script(r => r.format === 'count' ? { count: 1500000 } : r.stream ? { tooLong: 1500000 } : null);
  await attach('notes.txt', lines('Notes', 3000));
  await ui.say('say: Read my notes.'); await ended(n + 2);
  const sent = chatsFrom(from).map(r => JSON.stringify(r.body).length);
  assert.equal(sent.length, 3, 'the request, and twice made smaller');
  assert.ok(sent[1] < sent[0] && sent[2] < sent[1], `each one smaller: ${sent}`);
  assert.equal(counts(from).length, 2, 'a count for each refusal it answered');
  const r = await lastReply();
  assert.equal(r.error, TOO_LONG);
  assert.deepEqual(routeSteps(r), [['Made smaller to send it in one request', '1 file of earlier messages left out, notes.txt sent in part, its start and end']]);
  app.model.script(null);
});

test('under the privacy mask the count and the smaller request go masked, as the first one did', async () => {
  await ui.use(...ANTHROPIC); await set({ mask: { on: true, detect: false, words: ['Numonix'] } }); await page.click('#newChat');
  await attach('first.txt', lines('Numonix', 3000));
  const n = await messages();
  await ui.say('say: Keep the file of Numonix.'); await ended(n);
  const from = app.model.requests.length; let refused = 0;
  app.model.script(r => r.format === 'count' ? { count: 1500000 } : r.stream && !refused++ ? { tooLong: 1500000 } : null);
  await ui.say('say: What does Numonix make?'); await ended(n + 2);
  const [first, second] = chatsFrom(from), [c] = counts(from);
  assert.ok(first && second && c, 'a request, a count, a smaller request');
  assert.deepEqual(c.body.messages, first.body.messages, 'the count holds what the first request held, as it went');
  for (const r of [first, c, second]) assert.doesNotMatch(JSON.stringify(r.body), /Numonix/, 'masked');
  assert.match(JSON.stringify(first.body), /⟦/, 'with the placeholders of the mask');
  assert.deepEqual(routeSteps(await lastReply()).filter(([label]) => /^Made smaller/.test(label)), [['Made smaller to send it in one request', '1 file of earlier messages left out']]);
  app.model.script(null);
});

test('a 400 that is not about the length stands', async () => {
  const retryOf = async () => { const reply = shown().last(); await reply.hover(); return reply.locator('.msg-actions button', { hasText: 'Retry' }).count(); };
  // Claude: the count is within the window, so the refusal was about something else. It stands, with Retry: here Claude
  // is the site's, so a 400 about the credit balance is said as the site's key out of credit (on purpose since IMPROVE1
  // part 3; with a key of one's own its words stand as they are).
  const WORDS = 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.';
  const NO_CREDIT = 'Claude on this site has no credit left at Anthropic. Tell whoever runs this site, or add an Anthropic key of your own in Settings to go on now.';
  let from = app.model.requests.length;
  app.model.script(r => r.format === 'count' ? { count: 1200 } : r.stream ? { error: { status: 400, type: 'invalid_request_error', message: WORDS } } : null);
  await ended(await go(ANTHROPIC, {}, 'say: Hello.'));
  let r = await lastReply();
  assert.deepEqual([chatsFrom(from).length, counts(from).length], [1, 1], 'one request, one count');
  assert.equal(r.error, NO_CREDIT);
  assert.deepEqual(routeSteps(r), []);
  assert.equal(await shown().last().locator('.msg-error').innerText(), NO_CREDIT);
  assert.equal(await retryOf(), 1);
  // Claude, too long, with nothing that can be left out: counted, and its words stand.
  from = app.model.requests.length;
  app.model.script(r => r.format === 'count' ? { count: 1500000 } : r.stream ? { tooLong: 1500000 } : null);
  await ended(await go(ANTHROPIC, {}, 'say: A short question.'));
  r = await lastReply();
  assert.deepEqual([chatsFrom(from).length, counts(from).length, r.error, routeSteps(r)], [1, 1, TOO_LONG, []]);
  // A 400 whose words name a parameter goes the road of the simpler forms of a request, and nothing is counted.
  from = app.model.requests.length;
  app.model.script(r => r.format === 'count' ? { count: 1500000 } : r.stream && r.body.output_config ? { error: { status: 400, type: 'invalid_request_error', message: 'output_config: Extra inputs are not permitted' } } : null);
  await ended(await go(ANTHROPIC, { effortOk: {} }, 'say: Plain, please.'));
  r = await lastReply();
  assert.deepEqual([r.text, r.error, counts(from).length], ['Plain, please.', '', 0]);
  assert.ok(chatsFrom(from).length >= 2 && !chatsFrom(from).pop().body.output_config, 'the plainest form went');
  await set({ effortOk: {} });
  // OpenAI: a 400 without the code says nothing of the length, also when its words do. Nothing is counted or sent again.
  const SAID = "This model's maximum context length is 65536 tokens. However, you requested 70000 tokens.";
  from = app.model.requests.length;
  app.model.script(r => r.stream ? { error: { status: 400, type: 'invalid_request_error', code: 'invalid_request_error', message: SAID } } : null);
  await ended(await go(OPENAI, {}, 'say: Hello.'));
  r = await lastReply();
  // Changed on purpose by IMPROVE5 (note 13, errors-3): the error was the service's words alone (SAID); it names the
  // service and what to change.
  assert.deepEqual([chatsFrom(from).length, counts(from).length, r.error, routeSteps(r)], [1, 0, `OpenAI refused this message (error 400): ${SAID} Change the message or remove an attachment, then choose Retry.`, []]);
  assert.equal(await retryOf(), 1);
  app.model.script(null);
});

// A reply whose stream went silent after many words is asked again from the start of its round, so its words are taken
// back while it waits (back() in chat/send.js). When the reply then ends without that try ending whole (the connection is
// gone, or Stop during the wait), it keeps the furthest words it had, with the error or the note of the Stop, and
// Continue: what was read on screen is not taken away. The steps stay as they were taken back.
test('a reply that broke off and could not be asked again keeps its words and offers Continue', async () => {
  const long = Array.from({ length: 50 }, (_, i) => `Paragraph ${i} of a long answer.`).join(' ');
  const seen = () => page.waitForFunction(() => /Paragraph 49 of a long answer\./.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 15000 });
  const buttons = async () => (await shown().last().getByRole('button').allInnerTexts()).map(s => s.trim()).filter(Boolean);
  let n = 0;
  app.model.script(q => q.stream ? (n++ === 0 ? { text: long, hang: true } : { text: 'Should not come.' }) : null);
  // The connection goes before the reply is asked again: that try cannot reach the service.
  let had = await go(ANTHROPIC, {}, 'say: anything');
  await seen();
  await ui.ctx.setOffline(true);
  try {
    await ended(had, 30000);
    const r = await lastReply();
    assert.equal(r.text, long, 'the words it had');
    assert.ok(r.error.length > 0, 'and the error');
    assert.equal(r.stopped, false);
    assert.deepEqual(r.steps.filter(st => st.t === 'route').map(st => st.label), ['No answer for 2 s, trying again']);
    assert.equal(await shown().last().locator('.msg-error').innerText(), r.error);
    assert.match(await shown().last().innerText(), /Paragraph 49 of a long answer\./);
    assert.ok((await buttons()).includes('Continue'), (await buttons()).join(', '));
  } finally { await ui.ctx.setOffline(false); }
  // Stop during the wait before the next try: the words it had, the note of the Stop, and Continue.
  n = 0;
  had = await go(ANTHROPIC, {}, 'say: anything');
  await seen();
  await page.waitForFunction(() => { const c = window.__sl.current(), m = c && c.messages[c.messages.length - 1];
    return !!m && m.pending && (m.steps || []).some(st => st.label === 'No answer for 2 s, trying again' && !st.done); }, null, { timeout: 10000, polling: 20 });
  await page.click('#send');
  await ui.reply(/You stopped this reply\./, 2000);
  const r = await lastReply();
  assert.deepEqual([r.text, r.error, r.stopped], [long, '', true]);
  assert.deepEqual(r.steps.filter(st => st.t === 'route').map(st => [st.label, st.stopped]), [['No answer for 2 s, trying again', true]]);
  assert.ok((await buttons()).includes('Continue'), (await buttons()).join(', '));
  assert.equal(n, 1, 'no request went after Stop');
  app.model.script(null);
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
