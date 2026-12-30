'use strict';
// A stand-in for everything the page talks to besides the Sleutel API, for the tests and for trying things by hand:
//   - it serves the page from this repository (index.html and web/),
//   - it passes /api/ and /share/ on to a Sleutel API that runs next to it,
//   - it plays the model providers, each in its own request format:
//       /anthropic/v1   Anthropic's Messages API (the page uses this address out of the box), with its count of the tokens
//                       of a request (POST /messages/count_tokens) and the context window of each model in its list
//                       (max_input_tokens)
//       /openai/v1      OpenAI: chat completions and the Responses API
//       /deepseek       DeepSeek: chat completions
//       /local/v1       a local model server (Ollama, LM Studio): chat completions
//       /gemini/v1beta/openai   Gemini at its OpenAI-compatible address (the tests send generativelanguage.googleapis.com here):
//                       a key with "bad" in it is refused as Google refuses one, with 400
//       /openrouter/api/v1      OpenRouter (the tests send openrouter.ai here): its list of models needs no key, /key
//                       answers 401 for a key with "bad" in it
//       /api.anthropic.com/v1   Anthropic at its own address, where a key of one's own goes (the tests send
//                       https://api.anthropic.com/ here), and where the API sends Claude in a test that wants that
//   - handMade(false) makes it a server without the hand-made nginx block for /anthropic/, as the vhost of install.sh:
//     a GET there gives the page itself, anything else 405 Not Allowed (handMade(true), the default, plays the block)
//   - clientVersion('0.4.0') makes it a server whose checkout names that release of the Sleutel client (clients/VERSION,
//     which the API answers at GET /api/client/version): the API's answer, with its time, and this version in it; and
//     its page names it too (web/app/paired/release.js, from the same checkout), from the next time it is loaded.
//     clientVersion(null), the default, passes the API's own answer on and serves the page as it is (none, as the
//     repository says)
//
// What the pretend model answers follows from the last thing the user said:
//   run: <command>             asks for that command with the run_command tool (when the request offers that tool)
//   run2: <a> ;; <b>           asks for two commands in one round
//   say: <text>                answers with exactly that text
//   slow: <text>               the same, a few words at a time, so that a test can stop it halfway
//   think: <text>              thinks first ("Thinking it over."), then answers with that text
//   search: <query>            searches the web (when the request offers web search) and answers with two sources
//   fail: <status> <message>   answers with that HTTP error
//   answer: <json>             answers with that answer, as script(fn) returns one (below): a tool call's input goes to
//                              the page as it is given, a field such as computer included
//   anything else              a short fixed answer
// After a tool result it answers "Result: <start of the result>". A request that is not streamed (the name of a
// chat, a summary, a scheduled task) gets "Test chat" unless it says one of the things above. A question for the names
// in a text (the privacy mask asks the local model that) finds none: [].
//
// A test can take over with script(fn): fn gets every request ({ provider, format, path, body, stream, headers, said,
// results, tools, web }; format is 'anthropic', 'chat' or 'responses')
// and may return an answer: { text, slow, think, search: { query, results: [{ url, title }] }, tools: [{ name, input, toolset }],
// error: { status, message, type, code }, usage: { in, out }, hang, pace, tooLong, refuseToolset, refuseClearing }. A tool
// with toolset is a call of a member of Claude's computer toolset: its block carries toolset_name (the member is the
// name, as claude-api shared/tool-use-concepts.md says). refuseToolset answers a request that offers the toolset
// (computer_toolset_20260801) with the API's 400 for a tool type a model does not take, and the rest of the answer to
// one that does not; refuseClearing does the same for a request that asks to clear old tool results (context_management),
// as the API does without its beta header. An error's type and code go in the
// body as each kind of service writes them (Anthropic: error.type; the others: error.type and error.code). tooLong
// refuses the request as longer than the model's context window, in the words and the form of its kind (Anthropic: 400
// invalid_request_error "prompt is too long: <n> tokens > <window> maximum"; OpenAI and the chat-completions kinds: 400
// with error.code context_length_exceeded); a number gives the tokens it says the request held. A count of tokens
// (format 'count', not streamed) is answered with { count } when the test gives one, else with a rough count of its own
// (a token for every four characters of its instructions, messages and tools); an error fails it as a message would.
// hang: true streams what the answer has so far (its text) and
// then keeps the stream open without another word, as a service that went silent. pace: ms streams the text in pieces of
// 48 characters, ms apart, as a long reply comes in. An error that says the service is
// busy (429, 503, 529) comes with "retry-after: 0", which the page may read from another site too, so that the page
// asks again at once. Without a return value the rules above apply. Every request to a model is kept in requests.
//
// By hand:  node api/server.js  (with DEV_EMAIL set)  and  API_PORT=8787 PORT=8080 node test/mock/server.js
const http = require('http'), fs = require('fs'), path = require('path');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
const MODELS = {
  anthropic: [{ id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', type: 'model', max_input_tokens: 1000000 }, { id: 'claude-sonnet-5', display_name: 'Claude Sonnet 5', type: 'model', max_input_tokens: 1000000 }],
  openai: [{ id: 'gpt-6-sol', object: 'model', created: 2 }, { id: 'gpt-6-luna', object: 'model', created: 1 }, { id: 'local-test-model', object: 'model' }],
  deepseek: [{ id: 'deepseek-flash', object: 'model' }, { id: 'deepseek-v4-pro', object: 'model' }],
  local: [{ id: 'local-test-model', object: 'model' }],
  // As Google lists them: with "models/" in front, and models that write no chat among them.
  gemini: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.1-pro-preview', 'gemini-3.1-flash-image', 'text-embedding-005', 'gemma-3-27b-it']
    .map(id => ({ id: 'models/' + id, object: 'model', owned_by: 'google' })),
  openrouter: [{ id: 'moonshotai/kimi-k3.1-pro', name: 'MoonshotAI: Kimi K3.1 Pro', pricing: { prompt: '0.000000253', completion: '0.0000088' } },
    { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek: DeepSeek V4 Pro', pricing: { prompt: '0.00000055', completion: '0.0000022' } },
    { id: 'google/gemini-3.8-flash', name: 'Google: Gemini 3.8 Flash', pricing: { prompt: '0.000000825', completion: '0.000004125' } }],
};
const keyIn = req => String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
const FOUND = [{ url: 'https://example.com/one', title: 'First source' }, { url: 'https://example.org/two', title: 'Second source' }];
const textOf = c => typeof c === 'string' ? c : (Array.isArray(c) ? c : []).filter(b => b && (b.type === 'text' || b.type === 'input_text' || b.type === 'output_text')).map(b => b.text).join('\n');
// What the person said last: the last text of their message, without the note for this message that Sleutel adds after
// it (web/app/chat/formats/shared.js, whose lead this file cannot import: formats.test.js holds the two the same).
const TURN_LEAD = 'Notes from Sleutel for this message (the user did not write these):';
const lastText = c => typeof c === 'string' ? (c.includes('\n\n' + TURN_LEAD) ? c.slice(0, c.indexOf('\n\n' + TURN_LEAD)) : c)
  : ((Array.isArray(c) ? c : []).filter(b => b && (b.type === 'text' || b.type === 'input_text') && !String(b.text || '').startsWith(TURN_LEAD)).pop() || {}).text || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pieces = (text, slow) => slow ? text.match(/\S+\s*/g) || [text] : text.match(/[\s\S]{1,48}/g) || [''];
const json = (res, code, obj, more = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...more }); res.end(JSON.stringify(obj)); };
// A busy service says when to ask again; the tests are told at once.
const busy = e => [429, 503, 529].includes(e.status) ? { 'retry-after': '0', 'access-control-expose-headers': 'retry-after' } : {};
const readBody = req => new Promise((resolve, reject) => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch (e) { reject(e); } }); req.on('error', reject); });

// What to answer to a request: see the top of this file.
const systemOf = b => typeof b.system === 'string' ? b.system : Array.isArray(b.system) ? b.system.map(x => (x && x.text) || '').join('')
  : textOf(([].concat(b.messages || []).concat(Array.isArray(b.input) ? b.input : []).find(m => m && m.role === 'system') || {}).content) || b.instructions || '';
function decide(req, state) {
  const own = state.script && state.script(req);
  if (own) return own;
  if (/^List the personal names/.test(systemOf(req.body || {}))) return { text: '[]' };
  if (req.results.length) return { text: 'Result: ' + req.results.join('\n=====\n').slice(0, 1500) };
  const m = /^\s*(run2?|say|slow|think|search|fail|answer):\s*([\s\S]*)$/.exec(req.said);
  if (!m) return { text: req.stream ? 'Say "run: <command>" and I will run it.' : 'Test chat' };
  const [, what, rest] = m;
  if (what === 'answer') return JSON.parse(rest);
  if (what === 'say' || what === 'slow') return { text: rest, slow: what === 'slow' };
  if (what === 'think') return { think: 'Thinking it over.', text: rest };
  if (what === 'search') return req.web ? { search: { query: rest.trim(), results: FOUND }, text: `Found it: the answer about ${rest.trim()}.` } : { text: 'I have no web search in this chat.' };
  if (what === 'fail') { const f = /^(\d{3})\s*([\s\S]*)$/.exec(rest) || [0, '500', rest]; return { error: { status: +f[1], message: f[2] || 'The pretend model was told to fail.' } }; }
  if (!req.tools.includes('run_command')) return { text: 'I have no run_command tool in this chat.' };
  const commands = what === 'run2' ? rest.split(';;').map(s => s.trim()).filter(Boolean) : [rest.trim()];
  return { tools: commands.map(command => ({ name: 'run_command', input: { command, timeout_seconds: 60 } })) };
}
const usageOf = a => ({ in: 10, out: 5, ...(a.usage || {}) });
// The context window of a model as the list of its service gives it (only Anthropic's does), else that of a common
// model; and the rough count of the tokens of a request: a token for every four characters.
const windowOf = (provider, model) => ((MODELS[provider] || []).find(m => m.id === model) || {}).max_input_tokens || 128000;
const countOf = b => Math.ceil(JSON.stringify([b.system || b.instructions || '', b.messages || b.input || [], b.tools || []]).length / 4);
const tooLongTokens = (a, b, most) => typeof a.tooLong === 'number' ? a.tooLong : Math.max(most + 1, countOf(b));

// The three request formats. Each one reads a request (read), and writes an answer as a stream of events (stream),
// as one JSON document (whole), or as an error (fail).
const FORMATS = {
  /* ---- Anthropic: POST /messages ---- */
  anthropic: {
    read(body) {
      const msgs = body.messages || [], last = msgs[msgs.length - 1] || {}, blocks = Array.isArray(last.content) ? last.content : [];
      return { said: lastText(last.content), results: blocks.filter(b => b.type === 'tool_result').map(b => textOf(b.content)),
        tools: (body.tools || []).map(t => t.name).filter(Boolean), web: (body.tools || []).some(t => /^web_search/.test(t.type || '')),
        toolset: (body.tools || []).some(t => t && t.type === 'computer_toolset_20260801') };
    },
    fail: (res, e) => json(res, e.status, { type: 'error', error: { type: e.type || (e.status === 429 ? 'rate_limit_error' : e.status === 529 ? 'overloaded_error' : 'api_error'), message: e.message } }, busy(e)),
    tooLong: (res, n, most) => json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: `prompt is too long: ${n} tokens > ${most} maximum` } }),
    whole(res, body, a) {
      const u = usageOf(a), cites = a.search ? { citations: a.search.results.map(r => ({ type: 'web_search_result_location', url: r.url, title: r.title, cited_text: r.title })) } : {};
      json(res, 200, { id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: String(a.text || ''), ...cites }], stop_reason: 'end_turn', usage: { input_tokens: u.in, output_tokens: u.out } });
    },
    async stream(res, body, a, state) {
      const u = usageOf(a), ev = e => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      let i = 0;
      const block = (content_block, deltas = []) => { ev({ type: 'content_block_start', index: i, content_block }); deltas.forEach(delta => ev({ type: 'content_block_delta', index: i, delta })); ev({ type: 'content_block_stop', index: i }); i++; };
      ev({ type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [], usage: { input_tokens: u.in, output_tokens: 0 } } });
      if (a.think) block({ type: 'thinking', thinking: '' }, [{ type: 'thinking_delta', thinking: a.think }, { type: 'signature_delta', signature: 'sig-test' }]);
      if (a.search) {
        const id = 'srvtoolu_' + (++state.n);
        block({ type: 'server_tool_use', id, name: 'web_search', input: {} }, [{ type: 'input_json_delta', partial_json: JSON.stringify({ query: a.search.query }) }]);
        block({ type: 'web_search_tool_result', tool_use_id: id, content: a.search.results.map(r => ({ type: 'web_search_result', url: r.url, title: r.title, encrypted_content: 'x' })) });
      }
      if (a.text != null || !a.tools) {
        ev({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } });
        for (const p of pieces(String(a.text || ''), a.slow)) { if (res.destroyed) return; ev({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: p } }); if (a.slow) await sleep(120); else if (a.pace) await sleep(a.pace); }
        if (a.hang) return;
        if (a.search) a.search.results.forEach(r => ev({ type: 'content_block_delta', index: i, delta: { type: 'citations_delta', citation: { type: 'web_search_result_location', url: r.url, title: r.title, cited_text: r.title } } }));
        ev({ type: 'content_block_stop', index: i }); i++;
      }
      (a.tools || []).forEach(t => block({ type: 'tool_use', id: 'toolu_' + (++state.n), name: t.name, input: {}, ...(t.toolset ? { toolset_name: t.toolset } : {}) }, [{ type: 'input_json_delta', partial_json: JSON.stringify(t.input) }]));
      ev({ type: 'message_delta', delta: { stop_reason: a.tools ? 'tool_use' : 'end_turn' }, usage: { output_tokens: u.out } });
      ev({ type: 'message_stop' }); res.end();
    },
  },

  /* ---- OpenAI-style chat completions: POST /chat/completions (OpenAI, DeepSeek, local models) ---- */
  chat: {
    read(body) {
      const msgs = body.messages || [], results = [];
      for (let i = msgs.length - 1; i >= 0 && msgs[i].role === 'tool'; i--) results.unshift(textOf(msgs[i].content));
      const lastUser = [...msgs].reverse().find(m => m.role === 'user') || {};
      return { said: lastText(lastUser.content), results, tools: (body.tools || []).map(t => t.function && t.function.name).filter(Boolean), web: false };
    },
    fail: (res, e) => json(res, e.status, { error: { message: e.message, type: e.type || 'api_error', code: e.code === undefined ? null : e.code } }, busy(e)),
    tooLong: (res, n, most) => json(res, 400, { error: { message: `This model's maximum context length is ${most} tokens. However, your messages resulted in ${n} tokens. Please reduce the length of the messages.`,
      type: 'invalid_request_error', param: 'messages', code: 'context_length_exceeded' } }),
    whole(res, body, a) {
      const u = usageOf(a);
      json(res, 200, { id: 'chatcmpl-test', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: String(a.text || '') }, finish_reason: 'stop' }], usage: { prompt_tokens: u.in, completion_tokens: u.out, total_tokens: u.in + u.out } });
    },
    async stream(res, body, a, state) {
      const u = usageOf(a), frame = o => res.write(`data: ${JSON.stringify({ id: 'chatcmpl-test', object: 'chat.completion.chunk', model: body.model, ...o })}\n\n`);
      const chunk = (delta, finish) => frame({ choices: [{ index: 0, delta, finish_reason: finish || null }] });
      chunk({ role: 'assistant', content: '' });
      if (a.think) chunk({ reasoning_content: a.think });
      if (a.text != null || !a.tools) for (const p of pieces(String(a.text || ''), a.slow)) { if (res.destroyed) return; chunk({ content: p }); if (a.slow) await sleep(120); else if (a.pace) await sleep(a.pace); }
      if (a.hang) return;
      (a.tools || []).forEach((t, i) => chunk({ tool_calls: [{ index: i, id: 'call_' + (++state.n), type: 'function', function: { name: t.name, arguments: JSON.stringify(t.input) } }] }));
      chunk({}, a.tools ? 'tool_calls' : 'stop');
      frame({ choices: [], usage: { prompt_tokens: u.in, completion_tokens: u.out, total_tokens: u.in + u.out } });
      res.write('data: [DONE]\n\n'); res.end();
    },
  },

  /* ---- OpenAI Responses API: POST /responses ---- */
  responses: {
    read(body) {
      const input = typeof body.input === 'string' ? [{ role: 'user', content: body.input }] : body.input || [], results = [];
      for (let i = input.length - 1; i >= 0 && input[i].type === 'function_call_output'; i--) results.unshift(String(input[i].output || ''));
      const lastUser = [...input].reverse().find(m => m.role === 'user') || {};
      return { said: lastText(lastUser.content), results, tools: (body.tools || []).filter(t => t.type === 'function').map(t => t.name), web: (body.tools || []).some(t => t.type === 'web_search') };
    },
    fail: (res, e) => json(res, e.status, { error: { message: e.message, type: e.type || 'api_error', code: e.code === undefined ? null : e.code } }, busy(e)),
    tooLong: res => json(res, 400, { error: { message: 'Your input exceeds the context window of this model. Please adjust your input and try again.', type: 'invalid_request_error', param: 'input', code: 'context_length_exceeded' } }),
    whole(res, body, a) {
      const u = usageOf(a), annotations = a.search ? a.search.results.map(r => ({ type: 'url_citation', url: r.url, title: r.title })) : [];
      json(res, 200, { id: 'resp_test', object: 'response', status: 'completed', model: body.model, output: [{ type: 'message', id: 'msg_test', role: 'assistant', content: [{ type: 'output_text', text: String(a.text || ''), annotations }] }], usage: { input_tokens: u.in, output_tokens: u.out } });
    },
    async stream(res, body, a, state) {
      const u = usageOf(a), ev = e => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      ev({ type: 'response.created', response: { id: 'resp_test', status: 'in_progress', model: body.model } });
      if (a.think) {
        const id = 'rs_' + (++state.n);
        ev({ type: 'response.output_item.added', item: { type: 'reasoning', id, summary: [] } });
        ev({ type: 'response.reasoning_summary_text.delta', item_id: id, summary_index: 0, delta: a.think });
        ev({ type: 'response.output_item.done', item: { type: 'reasoning', id, summary: [{ type: 'summary_text', text: a.think }] } });
      }
      if (a.search) {
        const id = 'ws_' + (++state.n);
        ev({ type: 'response.output_item.added', item: { type: 'web_search_call', id, status: 'in_progress' } });
        ev({ type: 'response.output_item.done', item: { type: 'web_search_call', id, status: 'completed', action: { type: 'search', query: a.search.query, sources: a.search.results } } });
      }
      if (a.text != null || !a.tools) {
        const id = 'msg_' + (++state.n);
        ev({ type: 'response.output_item.added', item: { type: 'message', id, role: 'assistant', content: [] } });
        for (const p of pieces(String(a.text || ''), a.slow)) { if (res.destroyed) return; ev({ type: 'response.output_text.delta', item_id: id, delta: p }); if (a.slow) await sleep(120); else if (a.pace) await sleep(a.pace); }
        if (a.hang) return;
        if (a.search) a.search.results.forEach(r => ev({ type: 'response.output_text.annotation.added', item_id: id, annotation: { type: 'url_citation', url: r.url, title: r.title } }));
        ev({ type: 'response.output_item.done', item: { type: 'message', id, role: 'assistant', content: [{ type: 'output_text', text: String(a.text || '') }] } });
      }
      (a.tools || []).forEach(t => {
        const n = ++state.n, item = { type: 'function_call', id: 'fc_' + n, call_id: 'call_' + n, name: t.name };
        ev({ type: 'response.output_item.added', item: { ...item, arguments: '' } });
        ev({ type: 'response.output_item.done', item: { ...item, arguments: JSON.stringify(t.input) } });
      });
      ev({ type: 'response.completed', response: { id: 'resp_test', status: 'completed', model: body.model, usage: { input_tokens: u.in, output_tokens: u.out } } });
      res.end();
    },
  },
};

// Which provider and which format a path belongs to: /openai/v1/responses -> ['openai', 'responses'], and Anthropic's
// count of tokens /anthropic/v1/messages/count_tokens -> ['anthropic', 'count'].
function route(pathname) {
  if (/^\/anthropic\/v1\/messages\/count_tokens$/.test(pathname)) return { provider: 'anthropic', what: 'count' };
  const m = /^\/(anthropic|openai|deepseek|local)(?:\/v1)?\/(models|messages|chat\/completions|responses)$/.exec(pathname)
    || /^\/(gemini)\/v1beta\/openai\/(models|chat\/completions)$/.exec(pathname) || /^\/(openrouter)\/api\/v1\/(models|chat\/completions|key)$/.exec(pathname);
  if (!m) return null;
  return { provider: m[1], what: m[2] === 'models' || m[2] === 'key' ? m[2] : m[2] === 'messages' ? 'anthropic' : m[2] === 'responses' ? 'responses' : 'chat' };
}

async function model(req, res, to, state, log) {
  const bad = /bad/.test(keyIn(req));
  if (to.what === 'key') return bad || !keyIn(req) ? json(res, 401, { error: { message: 'User not found.', code: 401 } }) : json(res, 200, { data: { label: 'sk-or-v1-…', usage: 0, limit: null } });
  if (to.provider === 'gemini' && (bad || !keyIn(req))) return json(res, 400, [{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }]);
  if (to.what === 'models') return json(res, 200, { object: 'list', data: MODELS[to.provider] });
  if (req.method !== 'POST') return json(res, 405, { error: { message: 'POST only' } });
  if (to.what === 'count') return count(req, res, to, state);
  const body = await readBody(req), format = FORMATS[to.what];
  if (log && body.stream) fs.writeFileSync(log, JSON.stringify(body, null, 1));
  const seen = { provider: to.provider, format: to.what, path: req.url, body, stream: !!body.stream, headers: req.headers, ...format.read(body) };
  state.requests.push(seen);
  let a = decide(seen, state);
  // A model that does not take the toolset, or a request without the beta header of the clearing, in the API's words
  // (claude-api shared/error-codes.md:134, :200: "'<model>' does not support tool types: <type>.").
  if (a.refuseToolset && seen.toolset) return format.fail(res, { status: 400, type: 'invalid_request_error', message: `'${body.model}' does not support tool types: computer_toolset_20260801.` });
  if (a.refuseClearing && body.context_management) return format.fail(res, { status: 400, type: 'invalid_request_error', message: 'context_management: Extra inputs are not permitted' });
  if (a.refuseToolset || a.refuseClearing) { const { refuseToolset, refuseClearing, ...rest } = a; a = Object.keys(rest).length ? rest : decide({ ...seen }, { ...state, script: null }); }
  if (a.error) return format.fail(res, a.error);
  if (a.tooLong) { const most = windowOf(to.provider, body.model); return format.tooLong(res, tooLongTokens(a, body, most), most); }
  if (!body.stream) return format.whole(res, body, a);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  await format.stream(res, body, a, state);
}

// Anthropic's count of the tokens of a request: { input_tokens }. It is kept in requests (format 'count') and goes by
// the test's script as any request does: { count } is the number it answers, { error } fails it.
async function count(req, res, to, state) {
  const body = await readBody(req);
  const seen = { provider: to.provider, format: 'count', path: req.url, body, stream: false, headers: req.headers, ...FORMATS.anthropic.read(body) };
  state.requests.push(seen);
  const own = (state.script && state.script(seen)) || {};
  if (own.error) return FORMATS.anthropic.fail(res, own.error);
  json(res, 200, { input_tokens: typeof own.count === 'number' ? own.count : countOf(body) });
}

// nginx with the vhost of install.sh, for an address that is no file: the page for a GET (try_files), 405 for the rest.
const NOT_ALLOWED = '<html>\r\n<head><title>405 Not Allowed</title></head>\r\n<body>\r\n<center><h1>405 Not Allowed</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n';
function vhost(req, res, repo) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'content-type': 'text/html' }); return res.end(NOT_ALLOWED); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  fs.createReadStream(path.join(repo, 'index.html')).pipe(res);
}

// The API's answer to GET /api/client/version, with the version of the Sleutel client a test names in it: the time in
// it stays the API's own, which a test may have moved (api-proc.js makeClock).
function ownVersion(res, apiPort, version) {
  return new Promise(resolve => {
    http.get({ host: '127.0.0.1', port: apiPort, path: '/api/client/version' }, r => {
      const parts = []; r.on('data', d => parts.push(d));
      r.on('end', () => { let j = {}; try { j = JSON.parse(Buffer.concat(parts).toString()); } catch {} json(res, 200, { ...j, version }); resolve(); });
    }).on('error', () => { json(res, 502, { error: 'The Sleutel API is not running.' }); resolve(); });
  });
}

// The page's own copy of the release (web/app/paired/release.js), as a checkout that names this version has it.
function ownRelease(res, repo, version) {
  const f = path.join(repo, 'web', 'app', 'paired', 'release.js');
  if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version) || !fs.existsSync(f)) return false;
  res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' });
  res.end(fs.readFileSync(f, 'utf8').replace(/^export const RELEASE = '[^']*';$/m, `export const RELEASE = '${version}';`));
  return true;
}

// Starts the server. repo: the folder the page comes from. apiPort: where the Sleutel API listens. log: a file that
// gets the last streamed model request (for looking at by hand). clientVersion: see clientVersion() at the top.
function start({ port = 0, host = '127.0.0.1', repo = path.join(__dirname, '..', '..'), apiPort = 8787, log = '', clientVersion = null } = {}) {
  const state = { requests: [], script: null, n: 0 };
  state.handMade = true; state.clientVersion = clientVersion;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); return res.end(); }
      if (state.clientVersion && req.method === 'GET' && url.pathname === '/api/client/version') return await ownVersion(res, apiPort, state.clientVersion);
      if (state.clientVersion && req.method === 'GET' && url.pathname === '/app/paired/release.js' && ownRelease(res, repo, state.clientVersion)) return;
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/share/')) {
        const up = http.request({ host: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
        up.on('error', () => { if (!res.headersSent) json(res, 502, { error: 'The Sleutel API is not running.' }); });
        res.on('close', () => { if (!res.writableEnded) up.destroy(); });      // like nginx: a request the browser gave up on is closed upstream too
        return req.pipe(up);
      }
      const own = /^\/api\.anthropic\.com(\/v1\/(?:models|messages(?:\/count_tokens)?))$/.exec(url.pathname);
      if (own) return await model(req, res, route('/anthropic' + own[1]), state, log);
      if (!state.handMade && url.pathname.startsWith('/anthropic/')) return vhost(req, res, repo);
      const to = route(url.pathname);
      if (to) return await model(req, res, to, state, log);
      const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
      for (const base of [repo, path.join(repo, 'web')]) {
        const f = path.join(base, rel);
        if (f.startsWith(base + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) { res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); return fs.createReadStream(f).pipe(res); }
      }
      res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found');
    } catch (e) { if (!res.headersSent) json(res, 400, { error: { message: String(e.message || e) } }); else res.end(); }
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, host, () => {
      const p = server.address().port;
      resolve({ port: p, url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${p}/`, requests: state.requests, script: fn => { state.script = fn || null; }, handMade: on => { state.handMade = !!on; },
        clientVersion: v => { state.clientVersion = v || null; },
        close: () => new Promise(done => { server.closeAllConnections(); server.close(() => done()); }) });
    });
  });
}

module.exports = { start, FORMATS, TURN_LEAD };
if (require.main === module) {
  start({ port: +(process.env.PORT || 8080), host: process.env.HOST || '127.0.0.1', repo: process.env.REPO || undefined, apiPort: +(process.env.API_PORT || 8787), log: process.env.MODEL_LOG || '' })
    .then(s => console.log(`Sleutel test page on ${s.url} (API on port ${process.env.API_PORT || 8787})`), e => { console.error(e.message); process.exit(1); });
}
