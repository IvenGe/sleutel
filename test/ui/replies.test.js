'use strict';
// What the page makes of an answer, pinned reply by reply (see pinned.js; the recording is replies.pinned.json).
// The pretend models of the mock answer in a few fixed ways. Here every answer is written out event by event, so
// that the rarer things a service sends are covered as well: a turn that pauses, a stream that breaks off, an
// error halfway, tools of the service itself, a tool call that arrives in pieces, every way a reply can stop.
// Pinned are the conversation as each request carried it and the reply as the page keeps it (text, steps,
// sources, tokens, how it stopped). The commands of the sandbox computer are answered here too, so these tests
// need no sandbox runner.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');
const { pinned, steady } = require('./pinned');
const { A, C, R } = require('../mock/events');      // the events of the three kinds of stream, in short

const pin = pinned('replies');
let app, ui, page;
const waiting = [];          // the answers still to give, in order: a list of events, { status, headers, json } or { lost: true }
const asked = [];            // the requests that got them
const ran = [];              // the commands the page sent to the sandbox

const ANTHROPIC = ['anthropic', 'claude-sonnet-5'], OPENAI = ['openai', 'gpt-6-sol'], DEEPSEEK = ['deepseek', 'deepseek-flash'], LOCAL = ['local', 'local-test-model'];
const CALM = { webSearch: false, research: false, connectors: [], planMode: false, saveTokens: false, saveExtreme: false, autoTitle: false, effort: 'medium', effortOk: {},
  sandbox: { on: false, approve: 'never' }, council: { on: false }, compare: { on: false, models: [] }, mask: { on: false, words: [], detect: true } };
const COMPUTER = { sandbox: { on: true } };
const CONNECTORS = [{ id: 'c1', name: 'github', url: 'https://mcp.example.com/mcp', token: '', on: true }];
const set = changes => ui.sl(ch => {
  const sl = window.__sl, S = sl.S;
  for (const [k, v] of Object.entries(ch)) { if (['sandbox', 'council', 'compare', 'mask'].includes(k) && S[k]) Object.assign(S[k], v); else S[k] = v; }
  sl.saveSettings(); sl.renderModes();
}, changes);
const messages = () => ui.sl(() => { const c = window.__sl.current(); return c ? c.messages.length : 0; });
const ended = n => page.waitForFunction(had => {
  const c = window.__sl.current(), m = c && c.messages[c.messages.length - 1];
  return !!m && c.messages.length >= had + 2 && m.role === 'assistant' && !m.pending && document.getElementById('send').getAttribute('aria-label') === 'Send message';
}, n, { timeout: 60000, polling: 50 });

// A scene: the settings, what the user says (one message unless told otherwise) and the answers, one per request.
const SCENES = [
  /* ---- Anthropic Messages ---- */
  { name: 'anthropic: thinking with a signature, text in pieces, tokens read from the cache', model: ANTHROPIC, answers: [[
    A.start({ input_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 20, output_tokens: 1 }), { type: 'ping' },
    A.block(0, { type: 'thinking', thinking: 'First, ' }, A.think('the plan.'), A.sign('sig-1')),
    A.block(1, { type: 'text', text: 'Hello' }, A.text(', world'), A.text('.')),
    A.end('end_turn', 12)]] },
  { name: 'anthropic: frames with other line ends, a comment, a frame that is no JSON, data on two lines, no empty line at the end', model: ANTHROPIC, answers: [[
    'event: message_start\r\ndata: ' + JSON.stringify(A.start()) + '\r\n\r\n', ': a comment\n\n', 'data: this is no JSON\n\n', 'data:\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,\ndata:   "content_block":{"type":"text","text":"Two lines. "}}\n\n',
    A.delta(0, A.text('One line.')), { type: 'content_block_stop', index: 0 },
    'data:' + JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 6 } })]] },
  { name: 'anthropic: web searches with results, with an error and with citations; another tool of the service; tools of a connector', model: ANTHROPIC, set: { webSearch: true, connectors: CONNECTORS }, answers: [[
    A.start(),
    A.block(0, { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} }, A.json('{"que'), A.json('ry":"tall trees"}')),
    A.block(1, { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://a.example/trees', title: 'Trees', encrypted_content: 'x' },
      { type: 'web_search_result', url: 'https://b.example/', title: '' }, { type: 'something_else' }] }),
    A.block(2, { type: 'server_tool_use', id: 'srvtoolu_2', name: 'web_search', input: {} }, A.json('{"query":"more trees"}')),
    A.block(3, { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_2', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } }),
    A.block(4, { type: 'server_tool_use', id: 'srvtoolu_3', name: 'web_fetch', input: {} }, A.json('{"url":"https://a.example/trees"}')),
    A.block(5, { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_nobody', content: [] }),
    A.block(6, { type: 'mcp_tool_use', id: 'mcptoolu_1', name: 'list_issues', server_name: 'github', input: {} }, A.json('{"repo":"a/b"}')),
    A.block(7, { type: 'mcp_tool_result', tool_use_id: 'mcptoolu_1', is_error: false, content: [{ type: 'text', text: '3 issues' }, { type: 'text', text: 'none urgent' }] }),
    A.block(8, { type: 'mcp_tool_use', id: 'mcptoolu_2', name: 'gone', input: {} }),
    A.block(9, { type: 'mcp_tool_result', tool_use_id: 'mcptoolu_2', is_error: true, content: 'No such tool' }),
    A.block(10, { type: 'text', text: '' }, A.text('Tall trees are tall.'), A.cite('https://a.example/trees', 'Trees'), A.cite('https://a.example/trees', 'Trees again'), A.cite('https://c.example/', ''), A.cite('ftp://d.example/', 'Not a web page')),
    A.end('end_turn', 30)]] },
  { name: 'anthropic: a long turn that pauses twice and is taken up again', model: ANTHROPIC, set: { webSearch: true }, answers: [
    [A.start({ input_tokens: 10, output_tokens: 1 }),
      A.block(0, { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} }, A.json('{"query":"rivers"}')),
      A.block(1, { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://a.example/rivers', title: 'Rivers', encrypted_content: 'enc' }] }),
      A.block(2, { type: 'text', text: '' }), A.end('pause_turn', 5)],
    [A.start({ input_tokens: 20, output_tokens: 1 }), A.block(0, { type: 'text', text: '' }, A.text('Part one. ')), A.block(1, { type: 'thinking', thinking: '' }, A.think('Nearly there.'), A.sign('sig-2')), A.end('pause_turn', 7)],
    [A.start({ input_tokens: 30, output_tokens: 1 }), A.block(0, { type: 'text', text: '' }, A.text('Part two.')), A.end('end_turn', 3)]] },
  { name: 'anthropic: a reply cut off at the limit, a reply that was refused', model: ANTHROPIC, say: ['One.', 'Two.'], answers: [A.said('Cut', 'max_tokens', 4), A.said('No.', 'refusal', 2)] },
  // Busy servers halfway cost that round: after a wait (about 2 s) it is asked for again, and answered.
  { name: 'anthropic: an error halfway: busy servers, something else, nothing said', model: ANTHROPIC, say: ['One.', 'Two.', 'Three.'], answers: [
    [A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Half a')), { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }],
    A.said('Whole after the wait.'),
    [A.start(), { type: 'error', error: { type: 'api_error', message: 'Something broke inside.' } }],
    [A.start(), { type: 'error' }]] },
  { name: 'anthropic: an error that reads like a lost connection is tried again', model: ANTHROPIC, answers: [
    [A.start(), A.block(0, { type: 'thinking', thinking: '' }, A.think('Lost thought.')), A.open(1, { type: 'text', text: '' }), A.delta(1, A.text('Lost')), { type: 'error', error: { type: 'api_error', message: 'Upstream connection error' } }],
    A.said('Whole.')] },
  { name: 'anthropic: a request that never arrives, then the reply', model: ANTHROPIC, answers: [{ lost: true }, A.said('Here now.')] },
  { name: 'anthropic: a stream that breaks off three times', model: ANTHROPIC, answers: [
    [A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Lost once'))], [A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Lost twice'))],
    [A.start(), A.block(0, { type: 'thinking', thinking: '' }, A.think('Third time.')), A.open(1, { type: 'text', text: '' }), A.delta(1, A.text('Lost again'))]] },
  { name: 'anthropic: commands: input in pieces, input that is no JSON, a tool that does not exist, a call without the stop reason for it', model: ANTHROPIC, set: COMPUTER, answers: [
    [A.start(), A.block(0, { type: 'text', text: '' }, A.text('Let me look.')),
      A.block(1, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }, A.json('{"comm'), A.json('and":"echo a",'), A.json('"timeout_seconds":5}')), A.end('tool_use', 9)],
    [A.start(), A.block(0, { type: 'tool_use', id: 'toolu_2', name: 'run_command', input: {} }, A.json('{"command":"echo')), A.block(1, { type: 'tool_use', id: 'toolu_3', name: 'other_tool', input: {} }, A.json('{"x":1}')), A.end('tool_use', 4)],
    [A.start(), A.block(0, { type: 'tool_use', id: 'toolu_4', name: 'run_command', input: {} }, A.json('{"command":"echo never"}')), A.end('end_turn', 2)]] },

  /* ---- chat completions ---- */
  { name: 'deepseek: reasoning before and after text, the tokens in a chunk of their own', model: DEEPSEEK, answers: [[
    C.d({ role: 'assistant', content: '' }), C.d({ reasoning_content: 'Let me ' }), C.d({ reasoning_content: 'think.' }), C.d({ content: 'Hi' }), C.d({ reasoning_content: 'One more thought.' }), C.d({ content: ' there.' }),
    C.d({}, 'stop'), C.usage(9, 4), C.DONE]] },
  { name: 'local: reasoning under another name, thinking inside the text, a reply that ends without a finish reason or tokens', model: LOCAL, answers: [[
    C.d({ role: 'assistant' }), C.d({ reasoning: 'Hm.' }), C.d({ content: '<think>inner</think>Answer' })]] },
  { name: 'openai: a reply that ends without a finish reason is asked for again', model: OPENAI, answers: [[C.d({ reasoning_content: 'Lost thought.' }), C.d({ content: 'Half' }), C.usage(50, 50)], [C.d({ content: 'Whole.' }), C.d({}, 'stop'), C.usage(3, 2)]] },
  { name: 'deepseek: a reply cut off at the limit, a reply held back by a filter', model: DEEPSEEK, say: ['One.', 'Two.'], answers: [[C.d({ content: 'Cut' }, 'length'), C.usage(4, 4)], [C.d({ content: 'No.' }), C.d({}, 'content_filter')]] },
  { name: 'openai: an error halfway, with and without words', model: OPENAI, say: ['One.', 'Two.'], answers: [[C.d({ content: 'Half' }), { error: { message: 'The model is overloaded.' } }], [{ error: {} }]] },
  { name: 'deepseek: commands: a call in pieces, a gap between the numbers of two calls, arguments that are no JSON, reasoning handed back', model: DEEPSEEK, set: COMPUTER, answers: [
    [C.d({ reasoning_content: 'Need to look.' }), C.d({ content: 'Checking.' }),
      C.d({ tool_calls: [C.call(0, 'call_1', 'run_', '')] }), C.d({ tool_calls: [C.call(0, '', 'command', '{"comm')] }),
      C.d({ tool_calls: [C.call(0, '', null, 'and":"echo a"}'), C.call(2, 'call_2', 'run_command', 'no json')] }), C.d({}, 'tool_calls'), C.usage(20, 6)],
    [C.d({ tool_calls: [C.call(null, 'call_3', 'run_command', '{"command":"echo b"}')] })],
    [C.d({ content: 'Done.' }), C.d({}, 'stop'), C.usage(40, 2)]] },
  { name: 'local: commands: reasoning is not handed back', model: LOCAL, set: COMPUTER, answers: [
    [C.d({ reasoning_content: 'Need to look.' }), C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', '{"command":"echo a"}')] }), C.d({}, 'tool_calls')],
    [C.d({ reasoning_content: 'And now?' }), C.d({ content: 'Done.' })]] },

  /* ---- OpenAI Responses ---- */
  { name: 'openai responses: reasoning in two parts, searches, text with a refusal and citations', model: OPENAI, set: { webSearch: true }, answers: [[
    { type: 'response.created', response: { id: 'resp_1' } },
    R.think('rs_1', 0, 'Plan'), R.think('rs_1', 0, ' A.'), R.think('rs_1', 1, 'Plan B.'),
    R.added({ type: 'web_search_call', id: 'ws_1', status: 'in_progress' }),
    R.done({ type: 'web_search_call', id: 'ws_1', status: 'completed', action: { type: 'search', query: 'tall trees', sources: [{ url: 'https://a.example/trees', title: 'Trees' }, { url: 'https://b.example/' }, { title: 'No address' }] } }),
    R.added({ type: 'web_search_call', id: 'ws_2' }), R.done({ type: 'web_search_call', id: 'ws_2', action: { type: 'search', queries: ['oak', 'pine'] } }),
    R.added({ type: 'web_search_call', id: 'ws_3' }), R.done({ type: 'web_search_call', id: 'ws_3', action: { type: 'open_page', url: 'https://a.example/trees' } }),
    R.done({ type: 'web_search_call', id: 'ws_nobody', action: {} }),
    R.added({ type: 'message', id: 'msg_1', role: 'assistant', content: [] }), R.text('Trees are '), R.text('tall.'), { type: 'response.refusal.delta', delta: ' (No more.)' },
    R.cite({ type: 'url_citation', url: 'https://a.example/trees', title: 'Trees' }), R.cite({ type: 'url_citation', url: 'https://c.example/' }), R.cite({ type: 'file_citation', file_id: 'f1' }),
    R.completed(30, 8)]] },
  { name: 'openai responses: tools of a connector, one of which fails', model: OPENAI, set: { connectors: CONNECTORS }, answers: [[
    R.added({ type: 'mcp_list_tools', id: 'mcpl_1', server_label: 'github' }), R.done({ type: 'mcp_list_tools', id: 'mcpl_1', server_label: 'github', tools: [] }),
    R.added({ type: 'mcp_call', id: 'mcp_1', server_label: 'github', name: 'list_issues' }),
    R.done({ type: 'mcp_call', id: 'mcp_1', server_label: 'github', name: 'list_issues', arguments: '{"repo":"a/b"}', output: '3 issues', error: null }),
    R.added({ type: 'mcp_call', id: 'mcp_2' }), R.done({ type: 'mcp_call', id: 'mcp_2', arguments: 'no json', output: null, error: { message: 'No such tool' } }),
    R.text('Three issues.'), R.completed(12, 3)]] },
  { name: 'openai responses: a reply cut off at the limit, a reply held back', model: OPENAI, set: { webSearch: true }, say: ['One.', 'Two.'], answers: [
    [R.text('Cut'), { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' }, usage: { input_tokens: 5, output_tokens: 9 } } }],
    [R.text('No.'), { type: 'response.incomplete', response: { incomplete_details: { reason: 'content_filter' } } }]] },
  // A stream that just ends, without response.completed, broke off: it is asked for again.
  { name: 'openai responses: a reply that failed, an error, a stream that just ends', model: OPENAI, set: { webSearch: true }, say: ['One.', 'Two.', 'Three.'], answers: [
    [R.text('Half'), { type: 'response.failed', response: { error: { message: 'The model broke.' } } }], [{ type: 'error', message: 'A bad request.' }], [R.text('It just ends')],
    [R.text('Ends now.'), R.completed(3, 2)]] },
  { name: 'openai responses: commands, with text before them; a call that was not announced and has no arguments', model: OPENAI, set: { ...COMPUTER, webSearch: true }, answers: [
    [R.text('Looking.'), R.added({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '' }),
      { type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: '{"command":' },
      R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '{"command":"echo a"}' }),
      R.done({ type: 'function_call', id: 'fc_2', call_id: 'call_2', name: 'run_command' }), R.completed(15, 5)],
    [R.text('Done.'), R.completed(25, 2)]] },
];

before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  // The next request to a model gets the next answer that waits; without one it goes to the pretend models.
  await page.route(/\/(messages|chat\/completions|responses)$/, async route => {
    const req = route.request();
    if (req.method() !== 'POST' || !waiting.length) return route.fallback();
    const answer = waiting.shift(); asked.push(req.postDataJSON());
    if (answer.lost) return route.abort('connectionreset');
    const headers = { 'access-control-allow-origin': '*' };
    if (answer.status) return route.fulfill({ status: answer.status, headers: { ...headers, 'content-type': 'application/json', ...(answer.headers || {}) }, body: JSON.stringify(answer.json) });
    await route.fulfill({ status: 200, headers: { ...headers, 'content-type': 'text/event-stream' }, body: answer.flat(Infinity).map(e => typeof e === 'string' ? e : `data: ${JSON.stringify(e)}\n\n`).join('') });
  });
  await page.route('**/api/sandbox/run', async route => {
    const b = route.request().postDataJSON(); ran.push({ command: b.command, timeout: b.timeout });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ exit: 0, stdout: `ran: ${b.command}\n`, stderr: '', ms: 12, gen: 'g1', up: 'u1' }) });
  });
});
after(async () => { pin.done(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });
beforeEach(async () => { waiting.length = 0; asked.length = 0; ran.length = 0; await set(CALM); });

for (const scene of SCENES) test(scene.name, async () => {
  await ui.use(...scene.model); await set(scene.set || {}); await page.click('#newChat');
  waiting.push(...scene.answers);
  for (const text of scene.say || ['Go.']) { const n = await messages(); await ui.say(text); await ended(n); }
  assert.equal(waiting.length, 0, 'the page did not ask for every answer');
  const replies = await ui.sl(() => window.__sl.current().messages.filter(m => m.role === 'assistant'));
  // The instructions are pinned by requests.test.js, and so are the cache markers of a request to Claude (SEND step 4);
  // how long a lost connection took differs from run to run.
  const unmarked = v => JSON.parse(JSON.stringify(v, (k, x) => k === 'cache_control' ? undefined : x));
  const seen = steady({ asked: asked.map(b => unmarked((b.messages || b.input).filter(m => m.role !== 'system'))), ...(ran.length ? { ran } : {}), replies });
  pin.check(scene.name, JSON.parse(JSON.stringify(seen).replace(/after \d+ s\b/g, 'after «n» s')));
});

// IMPROVE5 note 17 (gui-2): the arrows between the versions of a reply ('< 2/2 >', after Retry) are 40 px on touch, as
// every other button under a message; with a mouse they keep their size. Seen failing on the base (the probe
// gui/g5-phone-bits of the review of 1b71d6a): 26x28 px on a phone of 390x844.
test('the arrows between the versions of a reply are 40 px on a touch phone, and as before with a mouse', async () => {
  const sizes = async u => {
    await u.use(...ANTHROPIC);
    await u.sl(() => window.__sl.newChat());            // the list of chats is folded away on a phone
    await u.say('say: one');
    await u.reply(/one/);
    await u.page.locator('#thread .msg-assistant').last().getByRole('button', { name: 'Retry' }).click();
    await u.page.waitForSelector('#thread .ver button');
    await u.reply(/one/);
    return u.page.$$eval('#thread .ver button', bs => bs.map(b => { const r = b.getBoundingClientRect(); return [b.getAttribute('aria-label'), Math.round(r.width), Math.round(r.height)]; }));
  };
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
  try {
    const got = await sizes(phone);
    assert.deepEqual(got.map(g => g[0]), ['Previous version', 'Next version']);
    for (const [name, w, h] of got) assert.ok(w >= 40 && h >= 40, `${name} is ${w}x${h} px on a phone`);
    assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await phone.close(); }
  const desk = await open(app, { viewport: { width: 1280, height: 800 } });
  try {
    assert.deepEqual((await sizes(desk)).map(g => g.slice(1)), [[26, 28], [26, 28]], 'with a mouse the arrows keep their size');
  } finally { await desk.close(); }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
