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
// Stop meanwhile ends the reply at once, with the step marked stopped (the reply did not try again).
for (const [what, answer, label] of [
  ['a stream that ended early', [A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Half'))], DROPPED],
  ['a silence', { hold: true }, 'No answer for 2 s, trying again'],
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
  assert.deepEqual([r.stopped, r.error, r.text, r.pending], [true, '', '', false]);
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
const told = q => { const b = q.body || {}; return typeof b.system === 'string' ? b.system : ((b.messages || []).find(m => m.role === 'system') || {}).content || b.instructions || ''; };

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
  assert.deepEqual(msgs.slice(1), [{ role: 'assistant', content: [{ type: 'text', text: partial }] }, { role: 'user', content: [{ type: 'text', text: CONTINUE }] }]);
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

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
