'use strict';
// The request formats (web/app/chat/formats/), checked without a browser: that the three can stand in for each
// other, what each one sends, and what each makes of the events of a stream.
//   node --test test/unit/*.test.js
// The pretend models of test/mock/server.js write the same answer in each of the three formats; the contract
// tests let every format read "its" version and compare what comes out.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');
const mock = require('../mock/server');
const { A, C, R } = require('../mock/events');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const load = file => import(pathToFileURL(path.join(APP, file)));
const loadAll = async () => ({ ...(await load('chat/formats/index.js')), ...(await load('core/providers.js')), ...(await load('chat/stream.js')) });
// The same values, and the keys in the same order: a request body is compared the way a service would read it.
const same = (got, want) => { assert.deepStrictEqual(got, want); assert.equal(JSON.stringify(got), JSON.stringify(want)); };

const user = (...content) => ({ role: 'user', content: content.map(c => typeof c === 'string' ? { type: 'text', text: c } : c) });
const said = text => ({ role: 'assistant', content: [{ type: 'text', text }] });
const IMAGE = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' }, fileName: 'dot.png' };
const PDF = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'BBBB' }, fileName: 'paper.pdf' };
const NOTES = { type: 'text', text: '<file name="notes.txt">\nfirst line\n</file>', fileName: 'notes.txt' };
const TALK = [user(IMAGE, PDF, NOTES, 'Read these.'), said('<think>Hm.</think>Done.'), said('   '), user('And now?')];
const RUN = { name: 'run_command', description: 'Runs a command.', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } };
const CONNECTORS = [{ name: 'github', url: 'https://mcp.test/mcp', token: 'secret' }, { name: 'notes', url: 'https://notes.test/mcp', token: '' }];
const BASE = 'https://service.test/v1', HEADERS = { 'content-type': 'application/json' };

// A reply in the making: the wire of a format, and everything it reports. A call of a tool the page runs is a step
// of the page's own making: here { t: 'call' }, with the input once the wire has told it.
function began(format, provider, over = {}) {
  const seen = { text: '', steps: [], sources: [], usage: null, stop: null, repaints: 0 };
  const reply = { text: t => { seen.text += t; }, step: st => { seen.steps.push(st); return st; }, repaint: () => { seen.repaints++; }, source: c => { seen.sources.push(c.url); },
    call: () => reply.step({ t: 'call' }), show: (st, input) => { st.input = input; },
    usage: (i, o) => { seen.usage = { in: i, out: o }; }, stop: reason => { seen.stop = reason; } };
  const wire = format.start({ provider, base: BASE, headers: HEADERS, model: 'model-1', messages: [user('Hello')], mask: x => x, system: '', searches: 0, connectors: [], tools: [], maxTokens: 8192, reply, ...over });
  return { wire, seen, first: () => wire.body(wire.variants('medium')[0]) };
}
const feed = (wire, ...events) => events.flat(Infinity).forEach(ev => wire.read(ev));
const steps = seen => seen.steps.map(({ done, ...st }) => st);         // not every format closes a step itself; the page does at the end
// A stream that hands its bytes over a few at a time, so that frames and even characters are cut in two.
const chunks = (text, size = 7) => { const bytes = new TextEncoder().encode(text); let at = 0; return new ReadableStream({ pull(c) { if (at >= bytes.length) c.close(); else c.enqueue(bytes.slice(at, at += size)); } }); };
// What a pretend model streams for an answer, as the events a format gets to read.
async function streamed(kind, answer, readEvents) {
  let out = ''; const events = [];
  await mock.FORMATS[kind].stream({ write: s => { out += s; }, end() {}, destroyed: false }, { model: 'model-1' }, answer, { n: 0 });
  await readEvents(chunks(out), ev => events.push(ev));
  return events;
}
const whole = (kind, body, answer) => { let out = ''; mock.FORMATS[kind].whole({ writeHead() {}, end: s => { out = s; } }, body, answer); return JSON.parse(out); };
const speaker = (PROVIDERS, id) => PROVIDERS[{ anthropic: 'anthropic', responses: 'openai', chat: 'deepseek' }[id]];

/* ---- the three as one ---- */
test('a format needs no page: it loads in Node, and imports only its neighbours and the reader of a message', async () => {
  for (const file of ['chat/formats/index.js', 'chat/formats/anthropic.js', 'chat/formats/responses.js', 'chat/formats/completions.js', 'chat/formats/shared.js', 'chat/stream.js', 'core/message.js', 'core/providers.js']) {
    const src = fs.readFileSync(path.join(APP, file), 'utf8');
    const code = src.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n').replace(/'[^'\n]*'|"[^"\n]*"/g, "''");      // without the comments and the texts
    assert.doesNotMatch(code, /\b(document|window|localStorage|sessionStorage|navigator)\b/, file);
    for (const m of src.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)) assert.match(m[1], /^\.\/[a-z]+\.js$|^\.\.\/\.\.\/core\/message\.js$/, `${file} imports ${m[1]}`);
    await load(file);
  }
});

test('the three formats have the same members, and so have their wires and their calls', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  assert.deepEqual(Object.keys(FORMATS), ['anthropic', 'responses', 'chat']);
  for (const [name, format] of Object.entries(FORMATS)) {
    assert.deepEqual(Object.keys(format), ['id', 'start', 'ask'], name);
    assert.equal(format.id, name);
    const { wire } = began(format, speaker(PROVIDERS, name));
    assert.deepEqual(Object.keys(wire).sort(), ['answer', 'body', 'calls', 'complete', 'headers', 'paused', 'read', 'resume', 'rewind', 'url', 'variants'], name);
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
      const tries = wire.variants(effort);
      assert.ok(tries.length >= 2 && tries.every(v => typeof v.effort === 'string' && v.fields && typeof v.fields === 'object'), `${name} ${effort}`);
      assert.equal(tries[tries.length - 1].effort, '', `${name}: the plainest form asks for no effort`);
      assert.ok(tries[0].effort, `${name}: the fullest form asks for one`);
    }
    assert.deepEqual([wire.complete(), wire.calls(), wire.paused()], [name !== 'anthropic' && name !== 'chat', [], false], `${name}, before anything was read`);
    const call = format.ask({ provider: speaker(PROVIDERS, name), base: BASE, headers: HEADERS, model: 'model-1', system: 'Name it.', text: 'What?', room: 30 });
    assert.deepEqual(Object.keys(call), ['url', 'headers', 'body', 'read'], name);
  }
});

test('which format a provider is spoken to in', async () => {
  const { FORMATS, formatFor, PROVIDERS, toolsOk } = await loadAll();
  const chosen = (p, needs) => formatFor(PROVIDERS[p], needs).id;
  assert.deepEqual(['anthropic', 'openai', 'deepseek', 'local'].map(p => chosen(p)), ['anthropic', 'chat', 'chat', 'chat']);
  assert.deepEqual(['anthropic', 'openai', 'deepseek', 'local'].map(p => chosen(p, { searches: 5, connectors: [] })), ['anthropic', 'responses', 'chat', 'chat']);
  assert.deepEqual(['anthropic', 'openai', 'deepseek', 'local'].map(p => chosen(p, { searches: 0, connectors: CONNECTORS })), ['anthropic', 'responses', 'chat', 'chat']);
  assert.deepEqual(['anthropic', 'openai', 'deepseek', 'local', 'nobody'].map(toolsOk), [true, true, false, false, false]);
  for (const p of Object.values(PROVIDERS)) { assert.ok(FORMATS[p.format], p.name); assert.ok(!p.serverTools || FORMATS[p.serverTools], p.name); }
  assert.deepEqual(PROVIDERS.anthropic.headers('k'), { 'content-type': 'application/json', 'x-api-key': 'k', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' });
  assert.deepEqual([PROVIDERS.openai.headers('k'), PROVIDERS.local.headers('')], [{ 'content-type': 'application/json', authorization: 'Bearer k' }, { 'content-type': 'application/json' }]);
});

test('whoever sends a message asks no service and no format by name, and keeps nothing a format keeps', () => {
  const code = fs.readFileSync(path.join(APP, 'chat/send.js'), 'utf8').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
  const name = "'(?:anthropic|openai|deepseek|local|responses|chat)'";
  assert.doesNotMatch(code, new RegExp(`[!=]==?\\s*${name}|${name}\\s*[!=]==?`), 'chat/send.js compares with the name of a service or a format');
  // ("extra" is left out: the word is in the pattern that recognises a refused form of a request.)
  assert.doesNotMatch(code, /\b(blocks|tcalls|fcalls|roundThink|thinkNow|carry|baseMessages|byId)\b/, 'chat/send.js keeps something that belongs to one format');
});

test('the same reply, with thinking and a tool round, is reported the same by all three formats', async () => {
  const { FORMATS, PROVIDERS, readEvents } = await loadAll();
  const round1 = { think: 'Let me see…', text: 'I will look. ', tools: [{ name: 'run_command', input: { command: 'echo ⟦NAME-1⟧', timeout_seconds: 60 } }], usage: { in: 11, out: 7 } };
  const round2 = { text: 'It said héllo.', usage: { in: 20, out: 4 } };
  const told = {};
  for (const [name, format] of Object.entries(FORMATS)) {
    const { wire, seen, first } = began(format, speaker(PROVIDERS, name), { tools: [RUN], system: 'Be brief.' });
    // The pretend model understands the request: what was said, and which tools it may use.
    const asked = mock.FORMATS[name].read(first());
    assert.deepEqual([asked.said, asked.results, asked.tools], ['Hello', [], ['run_command']], name);
    feed(wire, await streamed(name, round1, readEvents));
    const calls = wire.calls();
    assert.equal(calls[0].st, seen.steps[1], `${name}: a call carries the step that shows it`);
    assert.deepEqual(wire.calls(), calls, `${name}: asked again, the calls are the same`);
    assert.equal(wire.calls()[0].st, calls[0].st);
    const after1 = { text: seen.text, steps: steps(seen), usage: seen.usage, complete: wire.complete(), paused: wire.paused(), calls: calls.map(({ name: n, input }) => ({ name: n, input })) };
    wire.answer(calls, ['exit code: 0\nhéllo'], seen.text);
    assert.deepEqual(mock.FORMATS[name].read(first()).results, ['exit code: 0\nhéllo'], `${name}: the next request carries the result`);
    feed(wire, await streamed(name, round2, readEvents));
    told[name] = { ...after1, text2: seen.text, steps2: steps(seen), calls2: wire.calls(), complete2: wire.complete() };
  }
  assert.deepEqual(told.anthropic, {
    text: 'I will look. ', steps: [{ t: 'think', text: 'Let me see…' }, { t: 'call', input: round1.tools[0].input }], usage: { in: 11, out: 7 }, complete: true, paused: false,
    calls: [{ name: 'run_command', input: { command: 'echo ⟦NAME-1⟧', timeout_seconds: 60 } }],
    text2: 'I will look. It said héllo.', steps2: [{ t: 'think', text: 'Let me see…' }, { t: 'call', input: round1.tools[0].input }], calls2: [], complete2: true });
  assert.deepEqual(told.responses, told.anthropic);
  assert.deepEqual(told.chat, told.anthropic);
});

test('the same web search is reported the same by the two formats that search', async () => {
  const { FORMATS, PROVIDERS, readEvents } = await loadAll();
  const answer = { search: { query: 'tall trees', results: [{ url: 'https://example.com/one', title: 'First source' }, { url: 'https://example.org/two', title: 'Second source' }] }, text: 'Found it.' };
  const told = {};
  for (const name of ['anthropic', 'responses']) {
    const { wire, seen, first } = began(FORMATS[name], speaker(PROVIDERS, name), { searches: 5 });
    assert.equal(mock.FORMATS[name].read(first()).web, true, name);
    feed(wire, await streamed(name, answer, readEvents));
    told[name] = { text: seen.text, steps: seen.steps, sources: seen.sources };
  }
  assert.deepEqual(told.anthropic, { text: 'Found it.', sources: ['https://example.com/one', 'https://example.org/two'],
    steps: [{ t: 'search', query: 'tall trees', results: [{ url: 'https://example.com/one', title: 'First source' }, { url: 'https://example.org/two', title: 'Second source' }], done: true }] });
  assert.deepEqual(told.responses, told.anthropic);
});

test('the same question gets the same answer through all three formats', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  for (const [name, format] of Object.entries(FORMATS)) {
    const call = format.ask({ provider: speaker(PROVIDERS, name), base: BASE, headers: HEADERS, model: 'model-1', system: 'Name it.', text: 'What is this about?', room: 30 });
    assert.equal(call.headers, HEADERS);
    assert.equal(mock.FORMATS[name].read(call.body).said, 'What is this about?', name);
    assert.deepEqual(call.read(whole(name, call.body, { text: 'A title', usage: { in: 3, out: 2 } })), { text: 'A title', usage: { in: 3, out: 2 } }, name);
    assert.deepEqual(call.read({}), { text: '', usage: { in: 0, out: 0 } }, `${name}: an answer with nothing in it`);
    // A temperature goes to every service when it is given, and only then.
    assert.equal(format.ask({ provider: speaker(PROVIDERS, name), base: BASE, headers: HEADERS, model: 'model-1', system: 'Name it.', text: 'What?', limit: 50, temperature: 0.5 }).body.temperature, 0.5, name);
    assert.equal('temperature' in call.body, false, name);
    // A conversation instead of one text goes through the mask, the instructions do not.
    const masked = format.ask({ provider: speaker(PROVIDERS, name), base: BASE, headers: HEADERS, model: 'model-1', system: 'About Jan.', messages: [user('Hello Jan')], room: 30,
      mask: part => JSON.parse(JSON.stringify(part).replace('Jan', '⟦NAME-1⟧')) });
    assert.equal(mock.FORMATS[name].read(masked.body).said, 'Hello ⟦NAME-1⟧', name);
    assert.match(JSON.stringify(masked.body), /About Jan\./, name);
  }
});

/* ---- what each one sends ---- */
test('anthropic: the body of a request, in every form', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire } = began(FORMATS.anthropic, PROVIDERS.anthropic, { messages: TALK, system: 'Be brief.', searches: 5, connectors: CONNECTORS, tools: [RUN] });
  assert.equal(wire.url, BASE + '/messages');
  assert.deepEqual(wire.headers, { 'content-type': 'application/json', 'anthropic-beta': 'mcp-client-2025-11-20' });
  const tries = wire.variants('max');
  assert.deepEqual(tries.map(v => v.effort), ['max', 'high', 'high', '']);
  const adaptive = { type: 'adaptive', display: 'summarized' };
  assert.deepEqual(tries.map(v => v.fields), [{ thinking: adaptive, output_config: { effort: 'max' }, max_tokens: 56192 }, { thinking: adaptive, output_config: { effort: 'high' }, max_tokens: 24192 },
    { output_config: { effort: 'high' }, max_tokens: 8192 }, { max_tokens: 8192 }]);
  same(wire.body(tries[0]), { model: 'model-1', stream: true, system: 'Be brief.',
    tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }, { type: 'mcp_toolset', mcp_server_name: 'github' }, { type: 'mcp_toolset', mcp_server_name: 'notes' },
      { name: 'run_command', description: 'Runs a command.', input_schema: RUN.parameters }],
    mcp_servers: [{ type: 'url', url: 'https://mcp.test/mcp', name: 'github', authorization_token: 'secret' }, { type: 'url', url: 'https://notes.test/mcp', name: 'notes' }],
    thinking: adaptive, output_config: { effort: 'max' }, max_tokens: 56192,
    // A reply goes back as it was written, thinking and all; a reply without words is left out.
    messages: [{ role: 'user', content: [{ type: 'image', source: IMAGE.source }, { type: 'document', source: PDF.source }, { type: 'text', text: NOTES.text }, { type: 'text', text: 'Read these.' }] },
      { role: 'assistant', content: [{ type: 'text', text: '<think>Hm.</think>Done.' }] }, { role: 'user', content: [{ type: 'text', text: 'And now?' }] }] });
  // Nothing switched on: no system, no tools, the headers as they came. The room for the answer follows the setting and the effort.
  const plain = began(FORMATS.anthropic, PROVIDERS.anthropic, { maxTokens: 100 });
  assert.equal(plain.wire.headers, HEADERS);
  same(plain.first(), { model: 'model-1', stream: true, thinking: adaptive, output_config: { effort: 'medium' }, max_tokens: 6256, messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }] });
  assert.deepEqual(plain.wire.variants('low').map(v => [v.effort, v.fields.max_tokens]), [['low', 2256], ['low', 256], ['', 256]]);
  assert.deepEqual(began(FORMATS.anthropic, PROVIDERS.anthropic, { maxTokens: 60000 }).wire.variants('xhigh').map(v => v.fields.max_tokens), [64000, 64000, 60000, 60000]);
});

test('chat completions: the body of a request, in every form, and what a provider changes in it', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire } = began(FORMATS.chat, PROVIDERS.openai, { messages: TALK, system: 'Be brief.', tools: [RUN], searches: 5, connectors: CONNECTORS });
  assert.equal(wire.url, BASE + '/chat/completions'); assert.equal(wire.headers, HEADERS);
  const tries = wire.variants('max');
  assert.deepEqual(tries, [{ effort: 'xhigh', fields: { reasoning_effort: 'xhigh' } }, { effort: 'high', fields: { reasoning_effort: 'high' } }, { effort: '', fields: {} }]);
  assert.deepEqual(wire.variants('low'), [{ effort: 'low', fields: { reasoning_effort: 'low' } }, { effort: '', fields: {} }]);
  same(wire.body(tries[0]), { model: 'model-1', stream: true, stream_options: { include_usage: true },
    messages: [{ role: 'system', content: 'Be brief.' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }, { type: 'file', file: { filename: 'paper.pdf', file_data: 'data:application/pdf;base64,BBBB' } }, { type: 'text', text: NOTES.text }, { type: 'text', text: 'Read these.' }] },
      { role: 'assistant', content: 'Done.' }, { role: 'user', content: 'And now?' }],
    tools: [{ type: 'function', function: RUN }], reasoning_effort: 'xhigh' });
  same(began(FORMATS.chat, PROVIDERS.deepseek).wire.body(tries[2]), { model: 'model-1', stream: true, stream_options: { include_usage: true }, messages: [{ role: 'user', content: 'Hello' }] });
  // A local model cannot read a PDF: it is told so in words.
  const local = began(FORMATS.chat, PROVIDERS.local, { messages: [user(PDF), user(PDF, 'What is it?')] }).first().messages;
  assert.deepEqual(local, [{ role: 'user', content: '[The user attached the PDF "paper.pdf", but this local model cannot read PDF files here.]' },
    { role: 'user', content: [{ type: 'text', text: '[The user attached the PDF "paper.pdf", but this local model cannot read PDF files here.]' }, { type: 'text', text: 'What is it?' }] }]);
});

test('responses: the body of a request, in every form', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire } = began(FORMATS.responses, PROVIDERS.openai, { messages: TALK, system: 'Be brief.', searches: 5, connectors: CONNECTORS, tools: [RUN] });
  assert.equal(wire.url, BASE + '/responses'); assert.equal(wire.headers, HEADERS);
  const tries = wire.variants('max');
  assert.deepEqual(tries.map(v => v.effort), ['xhigh', 'xhigh', 'high', '']);
  assert.deepEqual(tries.map(v => v.fields), [{ reasoning: { effort: 'xhigh', summary: 'auto' } }, { reasoning: { effort: 'xhigh' } }, { reasoning: { effort: 'high' } }, {}]);
  same(wire.body(tries[0]), { model: 'model-1', stream: true, store: false,
    input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,AAAA' }, { type: 'input_file', filename: 'paper.pdf', file_data: 'data:application/pdf;base64,BBBB' }, { type: 'input_text', text: NOTES.text }, { type: 'input_text', text: 'Read these.' }] },
      { role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] }, { role: 'user', content: [{ type: 'input_text', text: 'And now?' }] }],
    tools: [{ type: 'web_search' }, { type: 'mcp', server_label: 'github', server_url: 'https://mcp.test/mcp', require_approval: 'never', authorization: 'secret' },
      { type: 'mcp', server_label: 'notes', server_url: 'https://notes.test/mcp', require_approval: 'never' }, { type: 'function', name: 'run_command', description: 'Runs a command.', parameters: RUN.parameters }],
    instructions: 'Be brief.', reasoning: { effort: 'xhigh', summary: 'auto' } });
  same(began(FORMATS.responses, PROVIDERS.openai, { searches: 5 }).wire.body(tries[3]), { model: 'model-1', stream: true, store: false, input: [{ role: 'user', content: [{ type: 'input_text', text: 'Hello' }] }], tools: [{ type: 'web_search' }] });
});

test('the conversation goes through the mask once, when the reply starts; what a tool round adds does not', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  for (const [name, format] of Object.entries(FORMATS)) {
    let masked = 0;
    const { wire, seen, first } = began(format, speaker(PROVIDERS, name), { tools: [RUN], system: 'About Jan.', messages: [user('Hello Jan')], mask: part => { masked++; return JSON.parse(JSON.stringify(part).replace(/Jan/g, '⟦NAME-1⟧')); } });
    assert.equal(mock.FORMATS[name].read(first()).said, 'Hello ⟦NAME-1⟧', name);
    feed(wire, name === 'anthropic' ? [A.start(), A.block(0, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }, A.json('{"command":"echo Jan"}')), A.end('tool_use', 3)]
      : name === 'chat' ? [C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', '{"command":"echo Jan"}')] }), C.d({}, 'tool_calls')]
        : [R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '{"command":"echo Jan"}' }), R.completed(1, 1)]);
    wire.answer(wire.calls(), ['Jan was here'], seen.text);
    const next = JSON.stringify(first());
    assert.match(next, /About Jan\./, `${name}: the instructions are the business of whoever wrote them`);
    assert.match(next, /Jan was here/, name); assert.match(next, /Hello ⟦NAME-1⟧/, name);
    assert.equal(masked, 1, name);
  }
});

/* ---- what each one makes of a stream ---- */
test('anthropic: text, thinking, web searches with results and citations, tools of the service, tokens', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire, seen } = began(FORMATS.anthropic, PROVIDERS.anthropic, { searches: 5, connectors: CONNECTORS });
  feed(wire, A.start({ input_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 20, output_tokens: 1 }), { type: 'ping' });
  assert.deepEqual(seen.usage, { in: 127, out: 0 });
  feed(wire, A.block(0, { type: 'thinking', thinking: 'First, ' }, A.think('the plan.'), A.sign('sig-1')),
    A.block(1, { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} }, A.json('{"que'), A.json('ry":"tall trees"}')),
    A.block(2, { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://a.test/trees', title: 'Trees' }, { type: 'web_search_result', url: 'https://b.test/', title: '' }, { type: 'other' }] }),
    A.block(3, { type: 'server_tool_use', id: 'srvtoolu_2', name: 'web_search', input: {} }, A.json('{"query":"more"}')),
    A.block(4, { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_2', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } }),
    A.block(5, { type: 'server_tool_use', id: 'srvtoolu_3', name: 'web_fetch', input: {} }, A.json('{"url":"https://a.test/"}')),
    A.block(6, { type: 'mcp_tool_use', id: 'mcptoolu_1', name: 'list_issues', server_name: 'github', input: {} }, A.json('{"repo":"a/b"}')),
    A.block(7, { type: 'mcp_tool_result', tool_use_id: 'mcptoolu_1', is_error: false, content: [{ type: 'text', text: '3 issues' }, { type: 'text', text: 'none urgent' }] }),
    A.block(8, { type: 'mcp_tool_use', id: 'mcptoolu_2', name: 'gone', input: {} }), A.block(9, { type: 'mcp_tool_result', tool_use_id: 'mcptoolu_2', is_error: true, content: 'No such tool' }),
    A.block(10, { type: 'text', text: 'Tall ' }, A.text('trees '), A.text('are tall.'), A.cite('https://a.test/trees', 'Trees'), A.cite('https://a.test/trees', 'Trees')),
    A.end('end_turn', 12));
  assert.equal(seen.text, 'Tall trees are tall.');
  assert.deepEqual(seen.steps, [{ t: 'think', text: 'First, the plan.', done: true },
    { t: 'search', query: 'tall trees', results: [{ title: 'Trees', url: 'https://a.test/trees' }, { title: 'https://b.test/', url: 'https://b.test/' }], done: true },
    { t: 'search', query: 'more', results: [], error: 'max_uses_exceeded', done: true },
    { t: 'tool', server: '', name: 'web_fetch', input: '{\n  "url": "https://a.test/"\n}' },
    { t: 'tool', server: 'github', name: 'list_issues', input: '{\n  "repo": "a/b"\n}', output: '3 issues\nnone urgent', error: '', done: true },
    { t: 'tool', server: '', name: 'gone', input: '{}', output: 'No such tool', error: 'error', done: true }]);
  assert.deepEqual(seen.sources, ['https://a.test/trees', 'https://a.test/trees']);      // every citation is reported; the page keeps each page once
  assert.deepEqual([seen.usage, seen.stop, wire.complete(), wire.calls(), wire.paused()], [{ in: 127, out: 12 }, 'end_turn', true, [], false]);
});

test('anthropic: a tool call in pieces, its result in the next body, tokens that add up over the rounds', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire, seen, first } = began(FORMATS.anthropic, PROVIDERS.anthropic, { tools: [RUN] });
  feed(wire, A.start({ input_tokens: 10 }), A.block(0, { type: 'thinking', thinking: '' }, A.think('Look first.'), A.sign('sig-1')), A.block(1, { type: 'text', text: '' }, A.text('Let me look.')), A.block(2, { type: 'text', text: '' }),
    A.block(3, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }, A.json('{"comm'), A.json('and":"echo a",'), A.json('"timeout_seconds":5}')),
    A.block(4, { type: 'tool_use', id: 'toolu_2', name: 'run_command', input: {} }, A.json('{"command":"echo')), A.end('tool_use', 9));
  const calls = wire.calls();
  assert.deepEqual(calls.map(({ st, ...c }) => c), [{ id: 'toolu_1', name: 'run_command', input: { command: 'echo a', timeout_seconds: 5 } }, { id: 'toolu_2', name: 'run_command', input: {} }]);   // input that is no JSON: no input
  assert.deepEqual(seen.steps.slice(1), [{ t: 'call', input: { command: 'echo a', timeout_seconds: 5 } }, { t: 'call', input: {} }]);      // told as each block ends
  assert.deepEqual([calls[0].st, calls[1].st], seen.steps.slice(1));
  wire.answer(calls, ['one', 'two'], seen.text);
  // What the model wrote goes back as it came (the thinking with its signature, no empty text), then the results.
  same(first().messages.slice(1), [
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'Look first.', signature: 'sig-1' }, { type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: { command: 'echo a', timeout_seconds: 5 } },
      { type: 'tool_use', id: 'toolu_2', name: 'run_command', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'one' }, { type: 'tool_result', tool_use_id: 'toolu_2', content: 'two' }] }]);
  assert.deepEqual([wire.complete(), wire.calls()], [false, []]);
  feed(wire, A.start({ input_tokens: 30 }), A.block(0, { type: 'tool_use', id: 'toolu_3', name: 'run_command', input: {} }, A.json('{"command":"echo never"}')), A.end('end_turn', 4));
  assert.deepEqual([seen.usage, seen.stop, wire.calls()], [{ in: 40, out: 13 }, 'end_turn', []]);      // a call without the stop reason for it is not run
});

test('anthropic: every stop reason; a turn that pauses is taken up again with the work so far', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  for (const reason of ['end_turn', 'max_tokens', 'stop_sequence', 'refusal', 'tool_use', 'pause_turn']) {
    const { wire, seen } = began(FORMATS.anthropic, PROVIDERS.anthropic);
    feed(wire, A.said('Text.', reason));
    assert.deepEqual([seen.stop, wire.complete(), wire.paused()], [reason, true, reason === 'pause_turn'], reason);
  }
  const { wire, seen, first } = began(FORMATS.anthropic, PROVIDERS.anthropic, { searches: 5 });
  const result = { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://a.test/', title: 'A', encrypted_content: 'enc' }] };
  feed(wire, A.start({ input_tokens: 10 }), A.block(0, { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} }, A.json('{"query":"rivers"}')), A.block(1, result), A.block(2, { type: 'text', text: '' }), A.end('pause_turn', 5));
  assert.equal(wire.paused(), true);
  wire.resume();
  const carried = [{ type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'rivers' } }, result];
  same(first().messages, [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }, { role: 'assistant', content: carried }]);
  assert.deepEqual([wire.paused(), wire.complete()], [false, false]);
  feed(wire, A.start({ input_tokens: 20 }), A.block(0, { type: 'text', text: '' }, A.text('Part one. ')), A.end('pause_turn', 7));
  wire.resume();
  same(first().messages[1], { role: 'assistant', content: [...carried, { type: 'text', text: 'Part one. ' }] });
  feed(wire, A.start({ input_tokens: 30 }), A.block(0, { type: 'text', text: '' }, A.text('Part two.')), A.end('end_turn', 3));
  assert.deepEqual([seen.text, seen.usage, seen.stop, wire.paused()], ['Part one. Part two.', { in: 60, out: 15 }, 'end_turn', false]);
});

test('anthropic: an error event is thrown; a round that broke off is forgotten', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire, seen, first } = began(FORMATS.anthropic, PROVIDERS.anthropic, { tools: [RUN] });
  assert.throws(() => feed(wire, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }), e => e.message === 'Overloaded' && e.status === 529);
  assert.throws(() => feed(wire, { type: 'error', error: { type: 'api_error', message: 'Broken.' } }), e => e.message === 'Broken.' && e.status === undefined);
  assert.throws(() => feed(wire, { type: 'error' }), /^Error: The reply was interrupted\.$/);
  feed(wire, A.start({ input_tokens: 10 }), A.block(0, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }, A.json('{"command":"echo a"}')), { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 50 } });
  wire.rewind();
  assert.deepEqual([wire.complete(), wire.calls(), first().messages.length], [false, [], 1]);
  feed(wire, A.said('Whole.', 'end_turn', 5));
  assert.deepEqual([seen.usage, seen.stop], [{ in: 20, out: 5 }, 'end_turn']);          // the input of the lost round stays counted, its output does not
});

test('chat completions: text, thinking under both names, tokens, every finish reason, an error', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire, seen } = began(FORMATS.chat, PROVIDERS.deepseek);
  feed(wire, C.d({ role: 'assistant', content: '' }), C.d({ reasoning_content: 'Let me ' }), C.d({ reasoning: 'think.' }), C.d({ content: 'Hi' }), C.d({ reasoning_content: 'One more.' }), C.d({ content: ' there.' }));
  assert.deepEqual([seen.text, seen.steps, wire.complete()], ['Hi there.', [{ t: 'think', text: 'Let me think.', done: true }, { t: 'think', text: 'One more.', done: true }], false]);
  feed(wire, C.d({}, 'stop'), C.usage(9, 4), { choices: [] });
  assert.deepEqual([seen.usage, seen.stop, wire.complete(), wire.calls(), wire.paused()], [{ in: 9, out: 4 }, 'stop', true, [], false]);
  for (const [finish, reason] of [['stop', 'stop'], ['length', 'max_tokens'], ['content_filter', 'refusal'], ['tool_calls', 'tool_calls']]) {
    const one = began(FORMATS.chat, PROVIDERS.openai); feed(one.wire, C.d({ content: 'x' }, finish));
    assert.deepEqual([one.seen.stop, one.wire.complete()], [reason, true], finish);
  }
  assert.throws(() => feed(wire, { error: { message: 'Too busy.' } }), /^Error: Too busy\.$/);
  assert.throws(() => feed(wire, { error: {} }), /^Error: The reply was interrupted\.$/);
  // A local server does not always say why it stopped: there a stream that just ends is a whole reply.
  assert.deepEqual([began(FORMATS.chat, PROVIDERS.openai).wire.complete(), began(FORMATS.chat, PROVIDERS.local).wire.complete()], [false, true]);
});

test('chat completions: a tool call in pieces, the next body, reasoning handed back where it is wanted', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const round = [C.d({ reasoning_content: 'Need to look.' }), C.d({ content: 'Checking.' }), C.d({ tool_calls: [C.call(0, 'call_1', 'run_', '')] }), C.d({ tool_calls: [C.call(0, '', 'command', '{"comm')] }),
    C.d({ tool_calls: [C.call(0, '', null, 'and":"echo a"}'), C.call(2, 'call_2', 'run_command', 'no json')] })];
  const told = {};
  for (const p of ['deepseek', 'local', 'openai']) {
    const { wire, seen, first } = began(FORMATS.chat, PROVIDERS[p], { tools: [RUN] });
    feed(wire, round);
    assert.equal(wire.complete(), true, 'tool calls need no finish reason');
    assert.deepEqual(seen.steps.slice(1), [{ t: 'call' }, { t: 'call' }], 'the input is told once the calls are asked for');
    const calls = wire.calls();
    assert.deepEqual(calls.map(({ st, ...c }) => c), [{ id: 'call_1', name: 'run_command', input: { command: 'echo a' } }, { id: 'call_2', name: 'run_command', input: {} }]);
    assert.deepEqual(seen.steps.slice(1), [{ t: 'call', input: { command: 'echo a' } }, { t: 'call', input: {} }]);
    wire.answer(calls, ['one', 'two'], 'Checking.');
    told[p] = first().messages.slice(1);
    // The second round: a call without a number, and no text.
    feed(wire, C.d({ reasoning_content: ' And again.' }), C.d({ tool_calls: [C.call(null, 'call_3', 'run_command', '{"command":"echo b"}')] }), C.usage(40, 2));
    const more = wire.calls(); wire.answer(more, ['three'], '');
    const last = first().messages.slice(-2);
    same(last[0], { role: 'assistant', content: null, tool_calls: [{ id: 'call_3', type: 'function', function: { name: 'run_command', arguments: '{"command":"echo b"}' } }], ...(p === 'deepseek' ? { reasoning_content: ' And again.' } : {}) });
    same(last[1], { role: 'tool', tool_call_id: 'call_3', content: 'three' });
    assert.deepEqual([seen.steps.filter(st => st.t === 'think').map(st => st.text), wire.calls(), wire.complete(), seen.usage], [['Need to look.', ' And again.'], [], p === 'local', { in: 40, out: 2 }]);
  }
  // Thinking that no text closed goes on in the same step after a round of tools.
  const open = began(FORMATS.chat, PROVIDERS.local, { tools: [RUN] });
  feed(open.wire, C.d({ reasoning_content: 'Need to look.' }), C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', '{}')] }));
  open.wire.answer(open.wire.calls(), ['x'], '');
  feed(open.wire, C.d({ reasoning_content: 'And now?' }), C.d({ content: 'Done.' }));
  assert.deepEqual(open.seen.steps.filter(st => st.t === 'think'), [{ t: 'think', text: 'Need to look.And now?', done: true }]);
  const calls = [{ id: 'call_1', type: 'function', function: { name: 'run_command', arguments: '{"command":"echo a"}' } }, { id: 'call_2', type: 'function', function: { name: 'run_command', arguments: 'no json' } }];
  const results = [{ role: 'tool', tool_call_id: 'call_1', content: 'one' }, { role: 'tool', tool_call_id: 'call_2', content: 'two' }];
  same(told.deepseek, [{ role: 'assistant', content: 'Checking.', tool_calls: calls, reasoning_content: 'Need to look.' }, ...results]);
  same(told.local, [{ role: 'assistant', content: 'Checking.', tool_calls: calls }, ...results]);
  same(told.openai, told.local);
});

test('chat completions: a round that broke off is forgotten', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire, seen, first } = began(FORMATS.chat, PROVIDERS.deepseek, { tools: [RUN] });
  feed(wire, C.d({ reasoning_content: 'Lost thought.' }), C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', '{}')] }), C.d({}, 'tool_calls'));
  wire.rewind();
  assert.deepEqual([wire.complete(), wire.calls()], [false, []]);
  feed(wire, C.d({ reasoning_content: 'New thought.' }), C.d({ tool_calls: [C.call(0, 'call_2', 'run_command', '{}')] }));
  assert.equal(seen.steps[seen.steps.length - 2].text, 'New thought.', 'thinking starts a step of its own again');
  wire.answer(wire.calls(), ['x'], '');
  assert.equal(first().messages[1].reasoning_content, 'New thought.');
});

test('responses: text, a refusal, reasoning in parts, searches, a tool of a connector, citations, tokens', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire, seen } = began(FORMATS.responses, PROVIDERS.openai, { searches: 5, connectors: CONNECTORS });
  feed(wire, { type: 'response.created', response: { id: 'resp_1' } }, R.think('rs_1', 0, 'Plan'), R.think('rs_1', 0, ' A.'), R.think('rs_1', 1, 'Plan B.'),
    R.added({ type: 'web_search_call', id: 'ws_1' }), R.done({ type: 'web_search_call', id: 'ws_1', action: { type: 'search', query: 'tall trees', sources: [{ url: 'https://a.test/trees', title: 'Trees' }, { url: 'https://b.test/' }, { title: 'No address' }] } }),
    R.added({ type: 'web_search_call', id: 'ws_2' }), R.done({ type: 'web_search_call', id: 'ws_2', action: { type: 'search', queries: ['oak', 'pine'] } }),
    R.added({ type: 'web_search_call', id: 'ws_3' }), R.done({ type: 'web_search_call', id: 'ws_3', action: { type: 'open_page', url: 'https://a.test/trees' } }),
    R.done({ type: 'web_search_call', id: 'ws_nobody', action: {} }), R.added({ type: 'web_search_call', id: 'ws_4' }),
    R.added({ type: 'mcp_call', id: 'mcp_1', server_label: 'github', name: 'list_issues' }), R.done({ type: 'mcp_call', id: 'mcp_1', arguments: '{"repo":"a/b"}', output: '3 issues', error: null }),
    R.added({ type: 'mcp_call', id: 'mcp_2' }), R.done({ type: 'mcp_call', id: 'mcp_2', arguments: 'no json', output: null, error: { message: 'No such tool' } }),
    R.text('Trees are '), R.text('tall.'), { type: 'response.refusal.delta', delta: ' (No more.)' },
    R.cite({ type: 'url_citation', url: 'https://a.test/trees', title: 'Trees' }), R.cite({ type: 'file_citation', file_id: 'f1' }), R.completed(30, 8));
  assert.equal(seen.text, 'Trees are tall. (No more.)');
  assert.deepEqual(seen.steps, [{ t: 'think', text: 'Plan A.' }, { t: 'think', text: 'Plan B.' },
    { t: 'search', query: 'tall trees', results: [{ url: 'https://a.test/trees', title: 'Trees' }, { url: 'https://b.test/', title: 'https://b.test/' }], done: true },
    { t: 'search', query: 'oak, pine', results: [], done: true }, { t: 'search', query: 'https://a.test/trees', results: [], done: true }, { t: 'search', query: '', results: [] },
    { t: 'tool', server: 'github', name: 'list_issues', input: '{\n  "repo": "a/b"\n}', output: '3 issues', error: '', done: true },
    { t: 'tool', server: '', name: '', input: 'no json', output: '', error: 'error', done: true }]);
  assert.deepEqual([seen.sources, seen.usage, seen.stop, wire.complete(), wire.calls(), wire.paused()], [['https://a.test/trees'], { in: 30, out: 8 }, null, true, [], false]);
});

test('responses: function calls and the next input; how a reply stops; what fails', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire, seen, first } = began(FORMATS.responses, PROVIDERS.openai, { searches: 5, tools: [RUN] });
  feed(wire, R.text('Looking.'), R.added({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '' }), { type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: '{"command":' },
    R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '{"command":"echo a"}' }), R.done({ type: 'function_call', id: 'fc_2', call_id: 'call_2', name: 'run_command' }), R.completed(15, 5));
  assert.deepEqual(seen.steps, [{ t: 'call' }]);
  const calls = wire.calls();
  assert.deepEqual(calls.map(({ st, ...c }) => c), [{ id: 'call_1', name: 'run_command', input: { command: 'echo a' } }, { id: 'call_2', name: 'run_command', input: {} }]);
  assert.deepEqual(seen.steps, [{ t: 'call', input: { command: 'echo a' } }, { t: 'call' }]);      // a call that was not announced gets its step now, untold
  assert.deepEqual([calls[0].st, calls[1].st], seen.steps);
  assert.deepEqual(wire.calls().map(c => c.st), [calls[0].st, calls[1].st], 'asked again, it is the same step and not one more');
  assert.equal(seen.steps.length, 2);
  wire.answer(calls, ['one', 'two'], 'Looking.');
  same(first().input.slice(1), [{ role: 'assistant', content: 'Looking.' }, { type: 'function_call', call_id: 'call_1', name: 'run_command', arguments: '{"command":"echo a"}' },
    { type: 'function_call', call_id: 'call_2', name: 'run_command', arguments: '{}' }, { type: 'function_call_output', call_id: 'call_1', output: 'one' }, { type: 'function_call_output', call_id: 'call_2', output: 'two' }]);
  assert.deepEqual(wire.calls(), []);
  feed(wire, R.done({ type: 'function_call', id: 'fc_3', call_id: 'call_3', name: 'run_command', arguments: '{}' })); wire.rewind();
  assert.deepEqual(wire.calls(), [], 'a round that broke off is forgotten');
  for (const [details, reason] of [[{ reason: 'max_output_tokens' }, 'max_tokens'], [{ reason: 'content_filter' }, 'refusal'], [undefined, 'refusal']]) {
    const one = began(FORMATS.responses, PROVIDERS.openai);
    feed(one.wire, R.text('Cut'), { type: 'response.incomplete', response: { incomplete_details: details, usage: { input_tokens: 5, output_tokens: 9 } } });
    assert.deepEqual([one.seen.stop, one.seen.usage, one.wire.complete()], [reason, { in: 5, out: 9 }, true]);
  }
  assert.throws(() => feed(wire, { type: 'response.failed', response: { error: { message: 'The model broke.' } } }), /^Error: The model broke\.$/);
  assert.throws(() => feed(wire, { type: 'response.failed' }), /^Error: The reply failed\.$/);
  assert.throws(() => feed(wire, { type: 'error', message: 'A bad request.' }), /^Error: A bad request\.$/);
  assert.throws(() => feed(wire, { type: 'error', error: { message: 'Inside.' } }), /^Error: Inside\.$/);
  assert.throws(() => feed(wire, { type: 'error' }), /^Error: The reply was interrupted\.$/);
  assert.equal(began(FORMATS.responses, PROVIDERS.openai).wire.complete(), true, 'a stream that just ends is a whole reply here');
});

test('a step that grows or ends is painted again: the events after which each format asks for that', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  // The page paints new text and a new step by itself. What it cannot see is a step it already shows that changes:
  // thinking that grows, a search or a tool that gets its results, a block or an item that ends.
  const counted = (name, p, events, over) => {
    const { wire, seen } = began(FORMATS[name], PROVIDERS[p], over);
    return events.map(ev => { const before = seen.repaints; feed(wire, ev); return seen.repaints - before; });
  };
  const all = { searches: 5, connectors: CONNECTORS, tools: [RUN] }, stop = index => ({ type: 'content_block_stop', index });
  assert.deepEqual(counted('anthropic', 'anthropic', [A.start(), A.open(0, { type: 'thinking', thinking: '' }), A.delta(0, A.think('Hm.')), A.delta(0, A.think(' Yes.')), A.delta(0, A.sign('sig')), stop(0),
    A.open(1, { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} }), A.delta(1, A.json('{"query":"x"}')), stop(1),
    A.open(2, { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [] }), stop(2),
    A.open(3, { type: 'mcp_tool_use', id: 'mcptoolu_1', name: 'list', server_name: 'github', input: {} }), stop(3), A.open(4, { type: 'mcp_tool_result', tool_use_id: 'mcptoolu_1', content: [] }), stop(4),
    A.open(5, { type: 'text', text: '' }), A.delta(5, A.text('Hi.')), A.delta(5, A.cite('https://a.test/', 'A')), stop(5),
    A.open(6, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }), A.delta(6, A.json('{"command":"ls"}')), stop(6), A.end('tool_use', 3)], all),
  [0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 0, 1, 1, 1, 0, 0, 0, 1, 0, 0, 1, 0]);
  assert.deepEqual(counted('responses', 'openai', [R.think('rs_1', 0, 'Plan'), R.think('rs_1', 0, ' A.'), R.think('rs_1', 1, 'Plan B.'),
    R.added({ type: 'web_search_call', id: 'ws_1' }), R.done({ type: 'web_search_call', id: 'ws_1', action: { query: 'x' } }), R.done({ type: 'web_search_call', id: 'ws_nobody', action: {} }),
    R.added({ type: 'mcp_call', id: 'mcp_1', server_label: 'github', name: 'list' }), R.done({ type: 'mcp_call', id: 'mcp_1', arguments: '{}', output: 'x' }),
    R.added({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '' }), { type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: '{}' },
    R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '{}' }), R.text('Hi.'), R.cite({ type: 'url_citation', url: 'https://a.test/' }), R.completed(1, 1)], all),
  [1, 1, 1, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0]);
  // Chat completions: every piece of thinking, and every piece of a tool call (two calls in one chunk: two).
  assert.deepEqual(counted('chat', 'deepseek', [C.d({ role: 'assistant', content: '' }), C.d({ reasoning_content: 'Hm' }), C.d({ reasoning: 'm.' }), C.d({ content: 'Hi.' }),
    C.d({ tool_calls: [C.call(0, 'call_1', 'run_', '')] }), C.d({ tool_calls: [C.call(0, '', 'command', '{}'), C.call(1, 'call_2', 'run_command', '{}')] }), C.d({}, 'tool_calls'), C.usage(1, 1)], { tools: [RUN] }),
  [0, 1, 1, 0, 1, 2, 0, 0]);
});

/* ---- one question, one answer ---- */
test('a question: the body each kind of caller sends, per format', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const q = (p, more) => ({ provider: PROVIDERS[p], base: BASE, headers: HEADERS, model: 'model-1', system: 'Do it.', ...more });
  const system = { role: 'system', content: 'Do it.' }, hello = { role: 'user', content: 'Hello' };
  // The name of a chat: a quick call. Only Anthropic is told how long the answer may be, only DeepSeek is told not to think.
  const quick = { text: 'Hello', room: 30, quick: true };
  same(FORMATS.anthropic.ask(q('anthropic', quick)).body, { model: 'model-1', max_tokens: 30, system: 'Do it.', messages: [hello] });
  same(FORMATS.chat.ask(q('openai', quick)).body, { model: 'model-1', messages: [system, hello] });
  same(FORMATS.chat.ask(q('local', quick)).body, { model: 'model-1', messages: [system, hello] });
  same(FORMATS.chat.ask(q('deepseek', quick)).body, { model: 'model-1', messages: [system, hello], thinking: { type: 'disabled' }, max_tokens: 40 });
  // An agent of a discussion, a work plan, a second model to compare with: the conversation, and room for an answer.
  const agent = { messages: TALK, room: 3000 };
  same(FORMATS.anthropic.ask(q('anthropic', agent)).body, { model: 'model-1', max_tokens: 3000, system: 'Do it.', messages: began(FORMATS.anthropic, PROVIDERS.anthropic, { messages: TALK }).first().messages });
  same(FORMATS.chat.ask(q('deepseek', agent)).body, { model: 'model-1', stream: false, messages: [system, ...began(FORMATS.chat, PROVIDERS.deepseek, { messages: TALK }).first().messages] });
  // The router, the shortening and the search for names ask the local model: a cap on the answer, and no chance.
  same(FORMATS.chat.ask(q('local', { text: 'Hello', limit: 1500, temperature: 0 })).body, { model: 'model-1', stream: false, temperature: 0, max_tokens: 1500, messages: [system, hello] });
  same(FORMATS.anthropic.ask(q('anthropic', { text: 'Hello', limit: 1500, room: 30, temperature: 0 })).body, { model: 'model-1', max_tokens: 1500, temperature: 0, system: 'Do it.', messages: [hello] });
  same(FORMATS.responses.ask(q('openai', { text: 'Hello', limit: 1500, temperature: 0 })).body, { model: 'model-1', store: false, input: [{ role: 'user', content: [{ type: 'input_text', text: 'Hello' }] }], instructions: 'Do it.', temperature: 0, max_output_tokens: 1500 });
  assert.deepEqual([FORMATS.anthropic, FORMATS.chat, FORMATS.responses].map(f => f.ask(q('openai', quick)).url), [BASE + '/messages', BASE + '/chat/completions', BASE + '/responses']);
  // What a provider says makes a question quick goes along in every format, and only with a quick question.
  const brisk = { ...PROVIDERS.openai, quick: { brisk: true } };
  for (const format of Object.values(FORMATS)) {
    const body = more => format.ask({ ...q('openai', more), provider: brisk }).body;
    assert.deepEqual([body(quick).brisk, 'brisk' in body({ text: 'Hello', room: 30 })], [true, false], format.id);
  }
});

test('a question: each format reads an answer in its own shape; the page reads one in the shape of either, as it always has', async () => {
  const { FORMATS, PROVIDERS, wholeAnswer } = await loadAll();
  const read = (name, p, answer) => FORMATS[name].ask({ provider: PROVIDERS[p], base: BASE, headers: HEADERS, model: 'model-1', system: 'Do it.', text: 'Hello', room: 30 }).read(answer);
  // Anthropic's shape, with a block that has text but no type; the shape of chat completions; tokens under the names of the other.
  const blocks = { content: [{ type: 'thinking', thinking: 'Hm.' }, { type: 'text', text: 'A ' }, { text: 'typeless ' }, { type: 'text', text: 'title' }], usage: { input_tokens: 1, cache_read_input_tokens: 2, cache_creation_input_tokens: 4, output_tokens: 8 } };
  const choices = { choices: [{ message: { content: '<think>Hm.</think>A title' } }], content: [{ type: 'text', text: 'not this' }], usage: { prompt_tokens: 3, completion_tokens: 2 } };
  const mixed = { content: [{ type: 'text', text: 'Mixed.' }], usage: { input_tokens: 0, prompt_tokens: 5, output_tokens: 0, completion_tokens: 6 } };
  const parts = { choices: [{ message: { content: [{ type: 'text', text: 'In parts.' }] } }] };
  // A format (the helpers that ask the local model read so): only its own shape counts, with its own names for the
  // tokens. The thinking some models write into the text is taken out.
  assert.deepEqual(read('chat', 'local', choices), { text: 'A title', usage: { in: 3, out: 2 } });
  assert.deepEqual(read('chat', 'local', blocks), { text: '', usage: { in: 0, out: 0 } });
  assert.deepEqual(read('chat', 'local', mixed), { text: '', usage: { in: 5, out: 6 } });
  assert.deepEqual(read('anthropic', 'anthropic', blocks), { text: 'A title', usage: { in: 7, out: 8 } });
  assert.deepEqual(read('anthropic', 'anthropic', choices), { text: 'not this', usage: { in: 0, out: 0 } });
  const output = { output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text: 'A ' }, { type: 'refusal', refusal: 'x' }, { type: 'output_text', text: 'title' }] }], usage: { input_tokens: 4, output_tokens: 2 } };
  assert.deepEqual(read('responses', 'openai', output), { text: 'A title', usage: { in: 4, out: 2 } });
  // An agent, a work plan, a second model, whatever format asked: the first choice, or else the blocks typed as text.
  assert.deepEqual(wholeAnswer(blocks), { text: 'A title', usage: { in: 7, out: 8 } });
  assert.deepEqual(wholeAnswer(choices), { text: 'A title', usage: { in: 3, out: 2 } });
  assert.deepEqual(wholeAnswer(mixed), { text: 'Mixed.', usage: { in: 5, out: 6 } });
  assert.deepEqual(wholeAnswer({}), { text: '', usage: { in: 0, out: 0 } });
  // The name of a chat (quick): every block with text counts, typed or not, and text in parts becomes words.
  assert.deepEqual(wholeAnswer(blocks, true), { text: 'A typeless title', usage: { in: 7, out: 8 } });
  assert.deepEqual(wholeAnswer(choices, true), { text: 'A title', usage: { in: 3, out: 2 } });
  assert.deepEqual(wholeAnswer(parts, true), { text: '[object Object]', usage: { in: 0, out: 0 } });
});

test('a question: an answer whose text cannot be read is thrown, with the tokens it cost', async () => {
  const { FORMATS, PROVIDERS, wholeAnswer } = await loadAll();
  const read = (name, p, answer) => FORMATS[name].ask({ provider: PROVIDERS[p], base: BASE, headers: HEADERS, model: 'model-1', system: 'Do it.', text: 'Hello', room: 30 }).read(answer);
  // What reading threw: the kind of error, and the tokens it carries. The page counts those (an agent's answer was
  // paid for, read or not); then the error goes on as it always has.
  const thrown = fn => { try { fn(); } catch (e) { return [e.name, e.usage]; } return 'read'; };
  // A server or a gateway may send a text that is no list of blocks, a list with a hole in it, or text in parts.
  const plain = { content: 'Plain words.', usage: { input_tokens: 12, output_tokens: 6 } };
  const holed = { content: [null, { type: 'text', text: 'x' }], usage: { prompt_tokens: 5, completion_tokens: 3 } };
  const object = { content: { type: 'text', text: 'An object.' }, usage: { input_tokens: 2, cache_read_input_tokens: 1, output_tokens: 1 } };
  const parts = { choices: [{ message: { content: [{ type: 'text', text: 'In parts.' }] } }], usage: { prompt_tokens: 9, completion_tokens: 1 } };
  const spent = [['TypeError', { in: 12, out: 6 }], ['TypeError', { in: 5, out: 3 }], ['TypeError', { in: 3, out: 1 }], ['TypeError', { in: 9, out: 1 }]];
  assert.deepEqual([plain, holed, object, parts].map(j => thrown(() => wholeAnswer(j))), spent);
  assert.deepEqual([plain, holed, object, parts].map(j => thrown(() => wholeAnswer(j, true))), [...spent.slice(0, 3), 'read']);
  // A format that reads its own shape does the same.
  assert.deepEqual(thrown(() => read('anthropic', 'anthropic', plain)), ['TypeError', { in: 12, out: 6 }]);
  assert.deepEqual(thrown(() => read('anthropic', 'anthropic', holed)), ['TypeError', { in: 0, out: 0 }]);
  assert.deepEqual(thrown(() => read('chat', 'local', parts)), ['TypeError', { in: 9, out: 1 }]);
  assert.deepEqual(thrown(() => read('responses', 'openai', { output: 'Plain words.', usage: { input_tokens: 4, output_tokens: 2 } })), ['TypeError', { in: 4, out: 2 }]);
  // An answer that is no object at all has no tokens to tell.
  assert.deepEqual(thrown(() => wholeAnswer(null)), ['TypeError', undefined]);
});

/* ---- the stream itself ---- */
test('reading a stream: frames cut anywhere, other line ends, and everything that is not an event', async () => {
  const { readEvents } = await loadAll();
  const text = 'event: one\r\ndata: {"n":1,"text":"héllo ⟦NAME-1⟧"}\r\n\r\n: a comment\n\ndata: this is no JSON\n\ndata:\n\nevent: two\ndata: {"n":2,\ndata:   "more":true}\n\ndata: [DONE]\n\ndata:{"n":3}';
  for (const size of [1, 2, 3, 7, 64, 1000]) {
    const got = []; await readEvents(chunks(text, size), ev => got.push(ev));
    assert.deepEqual(got, [{ n: 1, text: 'héllo ⟦NAME-1⟧' }, { n: 2, more: true }, { n: 3 }], `in pieces of ${size}`);
  }
  const none = []; await readEvents(chunks('', 4), ev => none.push(ev)); await readEvents(chunks('\n\n  \n', 4), ev => none.push(ev));
  assert.deepEqual(none, []);
  // What the reader of an event throws ends the reading.
  const seen = [];
  await assert.rejects(readEvents(chunks('data: {"n":1}\n\ndata: {"n":2}\n\ndata: {"n":3}\n\n', 5), ev => { seen.push(ev.n); if (ev.n === 2) throw new Error('stop here'); }), /stop here/);
  assert.deepEqual(seen, [1, 2]);
});
