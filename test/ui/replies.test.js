'use strict';
// What the page makes of an answer, pinned reply by reply (see pinned.js; the recording is replies.pinned.json).
// The pretend models of the mock answer in a few fixed ways. Here every answer is written out event by event, so
// that the rarer things a service sends are covered as well: a turn that pauses, a stream that breaks off, an
// error halfway, tools of the service itself, a tool call that arrives in pieces, every way a reply can stop.
// Pinned are the conversation as each request carried it and the reply as the page keeps it (text, steps,
// sources, tokens, how it stopped). The commands of the sandbox computer are answered here too, so these tests
// need no sandbox runner. The single questions around a reply (the name of the chat, the agents of a discussion,
// the search for names) get their whole answers from the same list, in any shape a service might send.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const { pinned, steady } = require('./pinned');
const { A, C, R } = require('../mock/events');      // the events of the three kinds of stream, in short

const pin = pinned('replies');
let app, ui, page;
const waiting = [];          // the answers still to give, in order: a list of events, { status, json } or { lost: true }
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
const until = async (ok, ms = 10000) => { for (const end = Date.now() + ms; !ok() && Date.now() < end;) await sleep(50); };
const whole = json => ({ status: 200, json });                       // one whole answer, as JSON
// The name of the chat is asked for after the reply has ended: wait until it was answered and the page took it.
const titled = async scene => {
  await until(() => !waiting.length);
  await page.waitForFunction(t => window.__sl.current().title !== t, (scene.say || ['Go.'])[0].slice(0, 48), { timeout: 3000, polling: 50 }).catch(() => {});
  return { title: await ui.sl(() => window.__sl.current().title) };
};
// What the replies cost, per service and model (a scene that pins it starts from nothing).
const spent = async () => ({ spend: await ui.sl(() => Object.values(window.__sl.S.spend.days).reduce((all, day) => ({ ...all, ...day }), {})) });
const attach = async files => { await page.setInputFiles('#file', files); await page.waitForFunction(n => document.querySelectorAll('#chips .chip').length === n, files.length); };
const AGENTS = { council: { on: true, rounds: 1, mix: false }, spend: { days: {}, budget: 0 } };
const MASKED = { mask: { on: true, detect: false, words: ['Jan Peeters'] } };      // the name is masked without asking a local model
const run = (n, command) => [A.start(), A.block(0, { type: 'tool_use', id: `toolu_${n}`, name: 'run_command', input: {} }, A.json(JSON.stringify({ command }))), A.end('tool_use', 1)];

// A scene: the settings, what the user says (one message unless told otherwise) and the answers, one per request.
// Optional: before() runs in the new chat before the first message; also(scene) adds what else is pinned; digest(seen)
// keeps the part of a long scene that matters.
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
  { name: 'anthropic: an error halfway: busy servers, something else, nothing said', model: ANTHROPIC, say: ['One.', 'Two.', 'Three.'], answers: [
    [A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Half a')), { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }],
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
  { name: 'openai responses: a reply that failed, an error, a stream that just ends', model: OPENAI, set: { webSearch: true }, say: ['One.', 'Two.', 'Three.'], answers: [
    [R.text('Half'), { type: 'response.failed', response: { error: { message: 'The model broke.' } } }], [{ type: 'error', message: 'A bad request.' }], [R.text('It just ends')]] },
  { name: 'openai responses: commands, with text before them; a call that was not announced and has no arguments', model: OPENAI, set: { ...COMPUTER, webSearch: true }, answers: [
    [R.text('Looking.'), R.added({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '' }),
      { type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: '{"command":' },
      R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '{"command":"echo a"}' }),
      R.done({ type: 'function_call', id: 'fc_2', call_id: 'call_2', name: 'run_command' }), R.completed(15, 5)],
    [R.text('Done.'), R.completed(25, 2)]] },

  /* ---- the rarer turns of a reply ---- */
  { name: 'anthropic: a turn that pauses seven times: the seventh pause ends the reply', model: ANTHROPIC, set: { webSearch: true }, answers: Array.from({ length: 7 }, (_, i) =>
    [A.start({ input_tokens: 10 + i, output_tokens: 1 }), A.block(0, { type: 'text', text: '' }, A.text(`Part ${i}. `)), A.end('pause_turn', 2 + i)]) },
  { name: 'anthropic: a stream that breaks off after a command was asked for: that round is forgotten', model: ANTHROPIC, set: COMPUTER, answers: [
    [A.start({ input_tokens: 10 }), A.block(0, { type: 'thinking', thinking: '' }, A.think('Lost thought.'), A.sign('sig-lost')), A.block(1, { type: 'text', text: '' }, A.text('Lost words.')),
      A.block(2, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }, A.json('{"command":"echo lost"}')), { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } },
      { type: 'error', error: { type: 'api_error', message: 'Upstream connection error' } }],
    [A.start({ input_tokens: 12 }), A.block(0, { type: 'tool_use', id: 'toolu_2', name: 'run_command', input: {} }, A.json('{"command":"echo kept"}')), A.end('tool_use', 3)],
    A.said('Whole.', 'end_turn', 4)] },
  { name: 'deepseek: a stream that breaks off after a command was asked for: that round is forgotten', model: DEEPSEEK, set: COMPUTER, answers: [
    [C.d({ reasoning_content: 'Lost thought.' }), C.d({ content: 'Lost words.' }), C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', '{"command":"echo lost"}')] }), { error: { message: 'Upstream connection error' } }],
    [C.d({ reasoning_content: 'New thought.' }), C.d({ tool_calls: [C.call(0, 'call_2', 'run_command', '{"command":"echo kept"}')] }), C.d({}, 'tool_calls'), C.usage(12, 3)],
    [C.d({ content: 'Whole.' }), C.d({}, 'stop'), C.usage(20, 4)]] },
  { name: 'anthropic: more rounds of commands than one reply may have', model: ANTHROPIC, set: COMPUTER, answers: Array.from({ length: 32 }, (_, i) => run(i + 1, `echo ${i + 1}`)),
    digest: ({ asked, ran, replies }) => ({ requests: asked.length, last: asked[asked.length - 1].slice(-2), ran: ran.map(r => r.command), replies: replies.map(m => ({ ...m, steps: m.steps.slice(-3), stepCount: m.steps.length })) }) },
  { name: 'local: errors of a local server, in its own words', model: LOCAL, say: ['One.', 'Two.', 'Three.'], answers: [
    { status: 500, json: { error: { message: 'The model crashed.' } } }, { status: 404, json: { error: { message: 'No such model.' } } }, { status: 400, json: {} }] },
  // A command with a private value in it is shown, and run, with the value put back; so is a call of a tool that does
  // not exist, and one that is not run.
  { name: 'anthropic: the privacy mask: commands with a private value, one of a tool that does not exist, one that is not run', model: ANTHROPIC, set: { ...COMPUTER, ...MASKED },
    say: ['Ask Jan Peeters.'], answers: [
      [A.start(), A.block(0, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }, A.json('{"command":"echo ⟦NAME-1⟧"}')),
        A.block(1, { type: 'tool_use', id: 'toolu_2', name: 'other_tool', input: {} }, A.json('{"command":"cat ⟦NAME-1⟧"}')), A.end('tool_use', 4)],
      [A.start(), A.block(0, { type: 'text', text: '' }, A.text('Done for ⟦NAME-1⟧.')),
        A.block(1, { type: 'tool_use', id: 'toolu_3', name: 'run_command', input: {} }, A.json('{"command":"echo ⟦NAME-1⟧ never"}')), A.end('end_turn', 2)]] },
  { name: 'deepseek: the privacy mask: commands with a private value, one of a tool that does not exist', model: DEEPSEEK, set: { ...COMPUTER, ...MASKED }, say: ['Ask Jan Peeters.'], answers: [
    [C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', '{"command":"echo ⟦NAME-1⟧"}'), C.call(1, 'call_2', 'other_tool', '{"command":"cat ⟦NAME-1⟧"}')] }), C.d({}, 'tool_calls')],
    [C.d({ content: 'Done for ⟦NAME-1⟧.' }), C.d({}, 'stop')]] },
  { name: 'openai responses: the privacy mask: commands with a private value, one of a tool that does not exist and was not announced', model: OPENAI,
    set: { ...COMPUTER, ...MASKED, webSearch: true }, say: ['Ask Jan Peeters.'], answers: [
      [R.added({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '' }),
        R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '{"command":"echo ⟦NAME-1⟧"}' }),
        R.done({ type: 'function_call', id: 'fc_2', call_id: 'call_2', name: 'other_tool', arguments: '{"command":"cat ⟦NAME-1⟧"}' }), R.completed(15, 5)],
      [R.text('Done for ⟦NAME-1⟧.'), R.completed(25, 2)]] },

  /* ---- single questions with one whole answer ---- */
  { name: 'local: the name of a chat, with thinking written into it, in quotes and on two lines', model: LOCAL, set: { autoTitle: true }, also: titled, answers: [
    [C.d({ content: 'Fine.' }), C.d({}, 'stop')], whole({ choices: [{ message: { content: '<think>What to call it?</think>"A Fine Title."\nand more' } }] })] },
  { name: 'anthropic: the name of a chat in the shape of chat completions', model: ANTHROPIC, set: { autoTitle: true }, also: titled, answers: [
    A.said('Fine.'), whole({ choices: [{ message: { content: 'Title In Choices' } }] })] },
  { name: 'deepseek: the name of a chat in the shape of Anthropic, with a block that has no type', model: DEEPSEEK, set: { autoTitle: true }, also: titled, answers: [
    [C.d({ content: 'Fine.' }), C.d({}, 'stop'), C.usage(3, 1)], whole({ content: [{ type: 'thinking', thinking: 'Hm.' }, { text: 'Typeless ' }, { type: 'text', text: 'Title' }] })] },
  { name: 'openai: the name of a chat that the service refuses', model: OPENAI, set: { autoTitle: true }, also: titled, answers: [
    [C.d({ content: 'Fine.' }), C.d({}, 'stop')], { status: 500, json: { error: { message: 'No titles today.' } } }] },
  { name: 'deepseek: three agents answer in the shape of Anthropic, with its names for the tokens', model: DEEPSEEK, set: AGENTS, also: spent, answers: [
    ...Array.from({ length: 3 }, () => whole({ content: [{ type: 'text', text: 'An answer in blocks.' }], usage: { input_tokens: 11, output_tokens: 7 } })), [C.d({ content: 'Final.' }), C.d({}, 'stop'), C.usage(30, 3)]] },
  { name: 'anthropic: three agents answer in the shape of chat completions, with thinking in it and its names for the tokens', model: ANTHROPIC, set: AGENTS, also: spent, answers: [
    ...Array.from({ length: 3 }, () => whole({ choices: [{ message: { content: '<think>Hm.</think>An answer in choices.' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } })), A.said('Final.')] },
  { name: 'anthropic: three agents answer with their text in parts: their tokens count, then they are passed over', model: ANTHROPIC, set: AGENTS, also: spent, answers: [
    ...Array.from({ length: 3 }, () => whole({ choices: [{ message: { content: [{ type: 'text', text: 'In parts.' }] } }], usage: { prompt_tokens: 5, completion_tokens: 3 } })), A.said('Final.')] },
  // Text that is no list of blocks: a plain string, a list with a hole in it, one block on its own.
  { name: 'anthropic: three agents answer with a text that is no list of blocks: their tokens count, then they are passed over', model: ANTHROPIC, set: AGENTS, also: spent, answers: [
    whole({ content: 'Plain words.', usage: { input_tokens: 12, output_tokens: 6 } }), whole({ content: [null, { type: 'text', text: 'x' }], usage: { input_tokens: 5, output_tokens: 3 } }),
    whole({ content: { type: 'text', text: 'One block.' }, usage: { input_tokens: 2, cache_read_input_tokens: 1, output_tokens: 1 } }), A.said('Final.')] },
  { name: 'deepseek: three agents answer with a text that is no list of blocks: their tokens count, then they are passed over', model: DEEPSEEK, set: AGENTS, also: spent, answers: [
    whole({ content: 'Plain words.', usage: { prompt_tokens: 12, completion_tokens: 6 } }), whole({ content: [null, { type: 'text', text: 'x' }], usage: { prompt_tokens: 5, completion_tokens: 3 } }),
    whole({ content: { type: 'text', text: 'One block.' }, usage: { input_tokens: 2, output_tokens: 1 } }), [C.d({ content: 'Final.' }), C.d({}, 'stop'), C.usage(30, 3)]] },
  { name: 'anthropic: the privacy mask: the local server refuses to look for names, in the message and in a file', model: ANTHROPIC, set: { mask: { on: true, detect: true, words: [] } },
    before: async () => { await ui.use(...LOCAL); await ui.use(...ANTHROPIC); await attach([{ name: 'team.txt', mimeType: 'text/plain', buffer: Buffer.from('Contact: Piet Janssens at the Brussels Office, phone +32 470 12 34 56.\n') }]); },
    say: ['Piet Janssens called.'], answers: [{ status: 500, json: { error: { message: 'The local model fell over.' } } }, { status: 503, json: { error: { message: 'Still down.' } } }, A.said('Noted.')] },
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
    if (answer.status) return route.fulfill({ status: answer.status, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(answer.json) });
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
  if (scene.before) await scene.before();
  waiting.push(...scene.answers);
  for (const text of scene.say || ['Go.']) { const n = await messages(); await ui.say(text); await ended(n); }
  const more = scene.also ? await scene.also(scene) : {};
  assert.equal(waiting.length, 0, 'the page did not ask for every answer');
  const replies = await ui.sl(() => window.__sl.current().messages.filter(m => m.role === 'assistant'));
  // The instructions are pinned by requests.test.js; how long a lost connection took differs from run to run.
  const all = { asked: asked.map(b => (b.messages || b.input).filter(m => m.role !== 'system')), ...(ran.length ? { ran } : {}), replies, ...more };
  const seen = steady(scene.digest ? scene.digest(all) : all);
  pin.check(scene.name, JSON.parse(JSON.stringify(seen).replace(/after \d+ s\b/g, 'after «n» s')));
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
