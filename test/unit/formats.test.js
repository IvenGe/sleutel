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

// A reply in the making: the wire of a format, and everything it reports.
function began(format, provider, over = {}) {
  const seen = { text: '', steps: [], sources: [], usage: null, stop: null, repaints: 0 };
  const reply = { text: t => { seen.text += t; }, step: st => { seen.steps.push(st); return st; }, repaint: () => { seen.repaints++; }, source: c => { seen.sources.push(c.url); },
    usage: (i, o) => { seen.usage = { in: i, out: o }; }, stop: reason => { seen.stop = reason; } };
  const wire = format.start({ provider, base: BASE, headers: HEADERS, model: 'model-1', messages: [user('Hello')], mask: x => x, unmask: t => t, system: '', searches: 0, connectors: [], tools: [], maxTokens: 8192, reply, ...over });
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
    assert.deepEqual(Object.keys(format), ['id', 'start', 'ask', 'noteApart'], name);
    assert.equal(format.id, name);
    const { wire } = began(format, speaker(PROVIDERS, name));
    assert.deepEqual(Object.keys(wire).sort(), ['answer', 'body', 'calls', 'complete', 'headers', 'paused', 'read', 'resume', 'rewind', 'url', 'variants'], name);
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
      const tries = wire.variants(effort);
      assert.ok(tries.length >= 2 && tries.every(v => typeof v.effort === 'string' && v.fields && typeof v.fields === 'object'), `${name} ${effort}`);
      assert.equal(tries[tries.length - 1].effort, '', `${name}: the plainest form asks for no effort`);
      assert.ok(tries[0].effort, `${name}: the fullest form asks for one`);
    }
    // Nothing read is no whole round: a stream that ends before it says so is asked for again (chat/send.js).
    assert.deepEqual([wire.complete(), wire.calls(), wire.paused()], [false, [], false], `${name}, before anything was read`);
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
    const { wire, seen, first } = began(format, speaker(PROVIDERS, name), { tools: [RUN], system: 'Be brief.', unmask: t => t.replace('⟦NAME-1⟧', 'Jan') });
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
    text: 'I will look. ', steps: [{ t: 'think', text: 'Let me see…' }, { t: 'cmd', command: 'echo Jan' }], usage: { in: 11, out: 7 }, complete: true, paused: false,
    calls: [{ name: 'run_command', input: { command: 'echo ⟦NAME-1⟧', timeout_seconds: 60 } }],
    text2: 'I will look. It said héllo.', steps2: [{ t: 'think', text: 'Let me see…' }, { t: 'cmd', command: 'echo Jan' }], calls2: [], complete2: true });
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
  // Changed on purpose with SEND (step 4, prompt caching): the instructions go as a text block with a cache marker.
  same(wire.body(tries[0]), { model: 'model-1', stream: true, system: [{ type: 'text', text: 'Be brief.', cache_control: { type: 'ephemeral' } }],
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
  // A local model cannot read a PDF: it is told so in words. Changed on purpose with SEND (step 2, turns that alternate):
  // two questions in a row (the reply between them came to nothing) go as one user turn, each part as it was, in order.
  const local = began(FORMATS.chat, PROVIDERS.local, { messages: [user(PDF), user(PDF, 'What is it?')] }).first().messages;
  const noPdf = '[The user attached the PDF "paper.pdf", but this local model cannot read PDF files here.]';
  assert.deepEqual(local, [{ role: 'user', content: [{ type: 'text', text: noPdf }, { type: 'text', text: noPdf }, { type: 'text', text: 'What is it?' }] }]);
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

// Prompt caching for Claude (SEND step 4). The beginning of a request that stays the same is read from the service's
// cache up to where it is marked: the instructions (with the tools before them) always, and the conversation up to the
// newest message within a reply that runs more rounds, or when the chat's previous request is less than the life of a
// cache entry ago (ctx.since). The marks are put on copies; nothing else gets one, and a question asks with none.
const marks = body => { const n = []; JSON.stringify(body, (k, v) => { if (k === 'cache_control') n.push(v); return v; }); return n; };
const markedBlocks = body => (body.messages || []).flatMap((m, i) => (Array.isArray(m.content) ? m.content : []).map((b, k) => [i, k, b]).filter(([, , b]) => b.cache_control));
test('anthropic: the system and the last block carry a cache marker', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { CACHE_LIFE } = await load('chat/formats/anthropic.js');
  const { TURN_LEAD } = await load('chat/formats/shared.js');
  const EPH = { type: 'ephemeral' };
  assert.equal(CACHE_LIFE, 5 * 60 * 1000);
  const talk = [user('One'), said('Yes.'), user(IMAGE, 'Two')];
  const at = (over = {}) => began(FORMATS.anthropic, PROVIDERS.anthropic, { messages: talk, system: 'Be brief.', ...over });
  // The instructions go as one text block with its marker, always; the conversation of a chat that was quiet (or of a
  // first message) has none.
  for (const since of [undefined, Infinity, CACHE_LIFE, CACHE_LIFE + 1]) {
    const body = at(since === undefined ? {} : { since }).first();
    same(body.system, [{ type: 'text', text: 'Be brief.', cache_control: EPH }]);
    assert.deepEqual(markedBlocks(body), [], String(since));
  }
  // A chat that sent a request a moment ago: the last block of the newest question has one too, and no other block.
  const warm = at({ since: 1000 }), body = warm.first();
  same(body.messages, [{ role: 'user', content: [{ type: 'text', text: 'One' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Yes.' }] },
    { role: 'user', content: [{ type: 'image', source: IMAGE.source }, { type: 'text', text: 'Two', cache_control: EPH }] }]);
  assert.equal(marks(body).length, 2);
  // With the note for this message: the marker on the block before it, and the note last, so that the next turn (whose
  // question no longer carries this note) starts with all that was marked.
  const turn = TURN_LEAD + '\n\nDo only step 2 now.';
  const noted = at({ since: 1000, turn }).first();
  same(noted.messages[2].content, [{ type: 'image', source: IMAGE.source }, { type: 'text', text: 'Two', cache_control: EPH }, { type: 'text', text: turn }]);
  assert.equal(marks(noted).length, 2);
  // A round of tools: the marker goes on the last result, and the question loses it; the body sent before keeps its own.
  const tools = at({ since: 1000, turn, tools: [RUN] });
  const one = tools.first();
  feed(tools.wire, A.start(), A.block(0, { type: 'thinking', thinking: '' }, A.think('Hm.'), A.sign('sig-1')), A.block(1, { type: 'text', text: '' }),
    A.block(2, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }, A.json('{"command":"echo a"}')),
    A.block(3, { type: 'tool_use', id: 'toolu_2', name: 'run_command', input: {} }, A.json('{"command":"echo b"}')), A.end('tool_use', 9));
  tools.wire.answer(tools.wire.calls(), ['a', 'b'], tools.seen.text);
  const two = tools.first();
  same(two.messages[2].content, [{ type: 'image', source: IMAGE.source }, { type: 'text', text: 'Two' }, { type: 'text', text: turn }]);
  same(two.messages[4], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a' }, { type: 'tool_result', tool_use_id: 'toolu_2', content: 'b', cache_control: EPH }] });
  assert.deepEqual(markedBlocks(two).map(([i, k]) => [i, k]), [[4, 1]]);
  assert.deepEqual(markedBlocks(one).map(([i, k]) => [i, k]), [[2, 1]], 'the body of the first round is as it was sent');
  // A later round marks the newest message also in a chat that was quiet before: the next round reads it.
  const quiet = at({ tools: [RUN] });
  assert.deepEqual(markedBlocks(quiet.first()), []);
  feed(quiet.wire, A.start(), A.block(0, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }, A.json('{"command":"echo a"}')), A.end('tool_use', 3));
  quiet.wire.answer(quiet.wire.calls(), ['a'], '');
  assert.deepEqual(markedBlocks(quiet.first()).map(([i, k, b]) => [i, k, b.type]), [[4, 0, 'tool_result']]);
  // A turn that paused: the work so far goes as the model's turn, and the marker on the user message before it.
  const paused = began(FORMATS.anthropic, PROVIDERS.anthropic, { searches: 5, system: 'Be brief.' });
  feed(paused.wire, A.start(), A.block(0, { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} }, A.json('{"query":"rivers"}')), A.block(1, { type: 'text', text: '' }, A.text('Part one. ')), A.end('pause_turn', 5));
  paused.wire.resume();
  const carried = paused.first();
  same(carried.messages, [{ role: 'user', content: [{ type: 'text', text: 'Hello', cache_control: EPH }] },
    { role: 'assistant', content: [{ type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'rivers' } }, { type: 'text', text: 'Part one. ' }] }]);
  // Files only (a PDF without a word): the marker on the document.
  same(began(FORMATS.anthropic, PROVIDERS.anthropic, { messages: [user(PDF)], since: 0 }).first().messages, [{ role: 'user', content: [{ type: 'document', source: PDF.source, cache_control: EPH }] }]);
  // No system: no marker for it, and no system at all.
  assert.equal('system' in began(FORMATS.anthropic, PROVIDERS.anthropic, { since: 0 }).first(), false);
  // Never on thinking, a call or an empty text, and never more than two (the service takes four).
  for (const b of [body, noted, one, two, carried]) {
    assert.ok(marks(b).length <= 2);
    for (const m of b.messages) for (const x of m.content) if (x.cache_control) { assert.notEqual(m.role, 'assistant'); assert.ok(!['thinking', 'tool_use', 'server_tool_use'].includes(x.type) && !(x.type === 'text' && !x.text)); }
  }
  // A question asks with none, and the other formats send none.
  const question = FORMATS.anthropic.ask({ provider: PROVIDERS.anthropic, base: BASE, headers: HEADERS, model: 'model-1', system: 'Do it.', messages: talk, room: 30 });
  assert.deepEqual(marks(question.body), []);
  assert.equal(question.body.system, 'Do it.');
  for (const name of ['responses', 'chat']) assert.deepEqual(marks(began(FORMATS[name], speaker(PROVIDERS, name), { messages: talk, system: 'Be brief.', since: 0, turn, tools: [RUN] }).first()), [], name);
});

// The note for this message (what the agents said, the step of a work plan, the canvas, passages of the project's
// files) changes with every message. A format gets it as ctx.turn and puts it after the person's words in the newest
// question, so that the instructions stay the same from turn to turn; an earlier question never carries one.
// chat/send.js gives it so to the formats with noteApart (Anthropic) and puts it in the instructions for the others.
test('every format puts the note for this message after the person\'s words', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { TURN_LEAD } = await load('chat/formats/shared.js');
  const turn = TURN_LEAD + '\n\nThe agents said: yes.';
  assert.deepEqual(Object.values(FORMATS).map(f => [f.id, f.noteApart]), [['anthropic', true], ['responses', false], ['chat', false]]);
  const at = (name, messages) => { let got = null; const b = began(FORMATS[name], speaker(PROVIDERS, name), { messages, turn, mask: part => { got = JSON.parse(JSON.stringify(part)); return part; } }); return { body: b.first(), got }; };
  const plain = [user('One'), said('Yes.'), user('Two')], withFile = [user('One'), said('Yes.'), user(IMAGE, 'Two')];
  const a = at('anthropic', plain), r = at('responses', plain), c = at('chat', plain), cf = at('chat', withFile);
  same(a.body.messages, [{ role: 'user', content: [{ type: 'text', text: 'One' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Yes.' }] },
    { role: 'user', content: [{ type: 'text', text: 'Two' }, { type: 'text', text: turn }] }]);
  same(r.body.input, [{ role: 'user', content: [{ type: 'input_text', text: 'One' }] }, { role: 'assistant', content: [{ type: 'output_text', text: 'Yes.' }] },
    { role: 'user', content: [{ type: 'input_text', text: 'Two' }, { type: 'input_text', text: turn }] }]);
  same(c.body.messages, [{ role: 'user', content: 'One' }, { role: 'assistant', content: 'Yes.' }, { role: 'user', content: 'Two\n\n' + turn }]);
  same(cf.body.messages[2], { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }, { type: 'text', text: 'Two' }, { type: 'text', text: turn }] });
  // The note goes through the mask with the conversation, so what the model received (the mask panel) shows it as sent.
  for (const x of [a, r, c, cf]) assert.match(JSON.stringify(x.got), /The agents said: yes\./);
  // The pretend models read what the person said, not the note.
  for (const [name, x] of [['anthropic', a], ['responses', r], ['chat', c], ['chat', cf]]) assert.equal(mock.FORMATS[name].read(x.body).said, 'Two', name);
  // Without a note nothing changes; the messages of the chat are never changed.
  const talk = JSON.parse(JSON.stringify(plain));
  for (const name of ['anthropic', 'responses', 'chat']) {
    const b = began(FORMATS[name], speaker(PROVIDERS, name), { messages: talk, turn });
    assert.deepEqual(talk, plain, name);
    assert.equal(JSON.stringify(began(FORMATS[name], speaker(PROVIDERS, name), { messages: talk, turn: '' }).first()), JSON.stringify(began(FORMATS[name], speaker(PROVIDERS, name), { messages: talk }).first()), name);
    // The note is on the newest question alone.
    assert.equal(JSON.stringify(b.first()).split('The agents said: yes.').length - 1, 1, name);
  }
});

test('the mock knows the lead of the note for this message', async () => {
  const { TURN_LEAD } = await load('chat/formats/shared.js');
  assert.equal(mock.TURN_LEAD, TURN_LEAD);
  assert.equal(TURN_LEAD, 'Notes from Sleutel for this message (the user did not write these):');
});

// A reply that was stopped or failed before its first word is left out of what is sent; the two questions around it
// would then stand next to each other, which a service may refuse or misread: they go as one turn of the person, the
// last question last (the pretend models read what was said from the last text). Two replies in a row (a question
// without any words between them) go as one turn of the model likewise. Nothing is written in place of what is missing.
test('two messages of one role in a row go as one turn', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const body = (name, messages, provider = speaker(PROVIDERS, name)) => began(FORMATS[name], provider, { messages }).first();
  const questions = [user('One'), said(''), user('Two')];
  same(body('anthropic', questions).messages, [{ role: 'user', content: [{ type: 'text', text: 'One' }, { type: 'text', text: 'Two' }] }]);
  same(body('chat', questions).messages, [{ role: 'user', content: [{ type: 'text', text: 'One' }, { type: 'text', text: 'Two' }] }]);
  same(body('responses', questions).input, [{ role: 'user', content: [{ type: 'input_text', text: 'One' }, { type: 'input_text', text: 'Two' }] }]);
  for (const name of ['anthropic', 'chat', 'responses']) assert.equal(mock.FORMATS[name].read(body(name, questions)).said, 'Two', name);
  // With a file in the first question: the parts stay as they were, in their order.
  same(body('chat', [user(IMAGE, 'Look.'), said(''), user('And?')]).messages,
    [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }, { type: 'text', text: 'Look.' }, { type: 'text', text: 'And?' }] }]);
  same(body('anthropic', [user(IMAGE, 'Look.'), said('  '), user('And?')]).messages,
    [{ role: 'user', content: [{ type: 'image', source: IMAGE.source }, { type: 'text', text: 'Look.' }, { type: 'text', text: 'And?' }] }]);
  // Three in a row, as after two replies that came to nothing.
  same(body('responses', [user('A'), said(''), user('B'), said(''), user('C')]).input,
    [{ role: 'user', content: [{ type: 'input_text', text: 'A' }, { type: 'input_text', text: 'B' }, { type: 'input_text', text: 'C' }] }]);
  // Two replies with a question between them that has no words: one turn of the model.
  const replies = [user('Q'), said('First.'), user(''), said('Second.'), user('Next')];
  same(body('anthropic', replies).messages, [{ role: 'user', content: [{ type: 'text', text: 'Q' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'First.' }, { type: 'text', text: 'Second.' }] }, { role: 'user', content: [{ type: 'text', text: 'Next' }] }]);
  same(body('chat', replies).messages, [{ role: 'user', content: 'Q' }, { role: 'assistant', content: 'First.\n\nSecond.' }, { role: 'user', content: 'Next' }]);
  same(body('responses', replies).input, [{ role: 'user', content: [{ type: 'input_text', text: 'Q' }] },
    { role: 'assistant', content: [{ type: 'output_text', text: 'First.' }, { type: 'output_text', text: 'Second.' }] }, { role: 'user', content: [{ type: 'input_text', text: 'Next' }] }]);
  // What alternates already is sent as before, and the messages of the chat are not changed.
  const talk = JSON.parse(JSON.stringify(questions));
  body('chat', talk); body('anthropic', talk); body('responses', talk);
  assert.deepEqual(talk, questions);
  same(body('chat', [user('Hi'), said('Hello.'), user('Bye')]).messages, [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello.' }, { role: 'user', content: 'Bye' }]);
  // ask() of an agent or of Compare gets the same turns.
  const q = name => FORMATS[name].ask({ provider: speaker(PROVIDERS, name), base: BASE, headers: HEADERS, model: 'model-1', system: 'Do it.', messages: questions, room: 100 }).body;
  same(q('anthropic').messages, body('anthropic', questions).messages);
  same(q('chat').messages.slice(1), body('chat', questions).messages);
  same(q('responses').input, body('responses', questions).input);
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
  assert.deepEqual(seen.steps.slice(1), [{ t: 'cmd', command: 'echo a' }, { t: 'cmd', command: '' }]);
  assert.deepEqual([calls[0].st, calls[1].st], seen.steps.slice(1));
  wire.answer(calls, ['one', 'two'], seen.text);
  // What the model wrote goes back as it came (the thinking with its signature, no empty text), then the results.
  same(first().messages.slice(1), [
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'Look first.', signature: 'sig-1' }, { type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: { command: 'echo a', timeout_seconds: 5 } },
      { type: 'tool_use', id: 'toolu_2', name: 'run_command', input: {} }] },
    // Changed on purpose with SEND (step 4): the last result carries the cache marker, so that the next round reads all before it.
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'one' }, { type: 'tool_result', tool_use_id: 'toolu_2', content: 'two', cache_control: { type: 'ephemeral' } }] }]);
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
  // Changed on purpose with SEND (step 4): the question before the carried turn carries the cache marker.
  same(first().messages, [{ role: 'user', content: [{ type: 'text', text: 'Hello', cache_control: { type: 'ephemeral' } }] }, { role: 'assistant', content: carried }]);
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
  // A rate limit in the middle of a stream is a busy service as its HTTP answer is: 429.
  assert.throws(() => feed(wire, { type: 'error', error: { type: 'rate_limit_error', message: 'Slow down.' } }), e => e.message === 'Slow down.' && e.status === 429);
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
    // call_2's arguments are no JSON and no finish reason came: the stream may have been cut inside them. Only the local
    // server, which leaves the reason out, has a whole round here.
    assert.equal(wire.complete(), p === 'local', 'tool calls whose arguments are cut need a finish reason');
    assert.deepEqual(seen.steps.slice(1), [{ t: 'cmd', command: '' }, { t: 'cmd', command: '' }], 'the command shows once the calls are asked for');
    const calls = wire.calls();
    assert.deepEqual(calls.map(({ st, ...c }) => c), [{ id: 'call_1', name: 'run_command', input: { command: 'echo a' } }, { id: 'call_2', name: 'run_command', input: {} }]);
    assert.deepEqual(seen.steps.slice(1), [{ t: 'cmd', command: 'echo a' }, { t: 'cmd', command: '' }]);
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
  // A round of tools closes the thinking of the round before: the next round thinks in a step of its own.
  const open = began(FORMATS.chat, PROVIDERS.local, { tools: [RUN] });
  feed(open.wire, C.d({ reasoning_content: 'Need to look.' }), C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', '{}')] }));
  open.wire.answer(open.wire.calls(), ['x'], '');
  feed(open.wire, C.d({ reasoning_content: 'And now?' }), C.d({ content: 'Done.' }));
  assert.deepEqual(open.seen.steps.filter(st => st.t === 'think'), [{ t: 'think', text: 'Need to look.', done: true }, { t: 'think', text: 'And now?', done: true }]);
  const calls = [{ id: 'call_1', type: 'function', function: { name: 'run_command', arguments: '{"command":"echo a"}' } }, { id: 'call_2', type: 'function', function: { name: 'run_command', arguments: 'no json' } }];
  const results = [{ role: 'tool', tool_call_id: 'call_1', content: 'one' }, { role: 'tool', tool_call_id: 'call_2', content: 'two' }];
  same(told.deepseek, [{ role: 'assistant', content: 'Checking.', tool_calls: calls, reasoning_content: 'Need to look.' }, ...results]);
  same(told.local, [{ role: 'assistant', content: 'Checking.', tool_calls: calls }, ...results]);
  same(told.openai, told.local);
});

// A stream that ends without a finish reason after tool calls is whole only when every call's arguments are whole JSON:
// cut inside them (or right before them), it is a stream that broke off, which is asked for again, never a command
// run without its input.
test('chat completions: tool calls without a finish reason count only with whole arguments', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const two = (a, b, finish) => { const { wire } = began(FORMATS.chat, PROVIDERS.openai, { tools: [RUN] });
    feed(wire, C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', a)] }), C.d({ tool_calls: [C.call(1, 'call_2', 'run_command', b)] }), ...(finish ? [C.d({}, finish)] : []));
    return wire.complete(); };
  assert.equal(two('{"command":"echo a"}', '{"command":"echo b"}'), true, 'all arguments parse');
  assert.equal(two('{}', '{"command":"ls"}'), true);
  assert.equal(two('{"command":"echo a"}', '{"command":"ec'), false, 'the second is cut');
  assert.equal(two('{"command":"echo a"}', ''), false, 'the second has no arguments yet');
  assert.equal(two('', ''), false);
  assert.equal(two('{"command":"echo a"}', '{"command":"ec', 'tool_calls'), true, 'with a finish reason the round is whole, whatever its arguments');
  assert.equal(two('', '', 'tool_calls'), true);
  // The local server still has a whole round whenever its stream ends.
  const { wire } = began(FORMATS.chat, PROVIDERS.local, { tools: [RUN] });
  feed(wire, C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', '{"comm')] }));
  assert.equal(wire.complete(), true);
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

// Each round of tools is a request of its own, and each is paid for: the line under the reply counts them all.
test('chat completions: the tokens of every round of tools add up, those of a round that broke off do not', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  for (const p of ['deepseek', 'local', 'openai']) {
    const { wire, seen } = began(FORMATS.chat, PROVIDERS[p], { tools: [RUN] });
    feed(wire, C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', '{"command":"echo a"}')] }), C.d({}, 'tool_calls'), C.usage(11, 7));
    assert.deepEqual(seen.usage, { in: 11, out: 7 }, p);
    wire.answer(wire.calls(), ['one'], '');
    feed(wire, C.d({ tool_calls: [C.call(0, 'call_2', 'run_command', '{}')] }), C.usage(500, 500));
    wire.rewind();
    feed(wire, C.d({ content: 'Done.' }), C.d({}, 'stop'), C.usage(20, 4));
    assert.deepEqual([seen.text, seen.usage], ['Done.', { in: 31, out: 11 }], p);
  }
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
  assert.deepEqual(seen.steps, [{ t: 'cmd', command: '' }]);
  const calls = wire.calls();
  assert.deepEqual(calls.map(({ st, ...c }) => c), [{ id: 'call_1', name: 'run_command', input: { command: 'echo a' } }, { id: 'call_2', name: 'run_command', input: {} }]);
  assert.deepEqual(seen.steps, [{ t: 'cmd', command: 'echo a' }, { t: 'cmd', command: '' }]);      // a call that was not announced gets its step now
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
  assert.equal(began(FORMATS.responses, PROVIDERS.openai).wire.complete(), false, 'a stream that just ends is no whole reply');
});

// A round is whole once response.completed (or response.incomplete) came; a stream that just ends broke off.
test('responses: a round is whole only once the response says it is done', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire } = began(FORMATS.responses, PROVIDERS.openai, { tools: [RUN] });
  feed(wire, R.text('Looking.'));
  assert.equal(wire.complete(), false, 'text without response.completed');
  feed(wire, R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '{"command":"echo a"}' }), R.completed(15, 5));
  assert.equal(wire.complete(), true);
  wire.answer(wire.calls(), ['one'], 'Looking.');
  assert.equal(wire.complete(), false, 'the next round has not ended yet');
  feed(wire, R.text('Half'), R.completed(3, 1));
  assert.equal(wire.complete(), true);
  wire.rewind();
  assert.equal(wire.complete(), false, 'a round asked again has not ended yet');
  const cut = began(FORMATS.responses, PROVIDERS.openai);
  feed(cut.wire, R.text('Cut'), { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } });
  assert.equal(cut.wire.complete(), true, 'a reply the service cut off is whole: it says why it ended');
});

test('responses: the tokens of every round of tools add up, those of a round that broke off do not', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire, seen } = began(FORMATS.responses, PROVIDERS.openai, { tools: [RUN] });
  feed(wire, R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '{"command":"echo a"}' }), R.completed(11, 7));
  assert.deepEqual(seen.usage, { in: 11, out: 7 });
  wire.answer(wire.calls(), ['one'], '');
  feed(wire, R.done({ type: 'function_call', id: 'fc_2', call_id: 'call_2', name: 'run_command', arguments: '{}' }), R.completed(500, 500));
  wire.rewind();
  feed(wire, R.text('Done.'), R.completed(20, 4));
  assert.deepEqual([seen.text, seen.usage], ['Done.', { in: 31, out: 11 }]);
});

// What was read from a cache (cr) and written to it (cw, Anthropic only) is reported apart, next to the whole input (in),
// added up over the rounds as in is, and only when there is any: reply.usage(in, out, kinds).
test('every format reports input read from and written to the cache', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const kinds = (format, provider) => {
    const seen = { usage: null };
    const reply = { text() {}, step: st => st, repaint() {}, source() {}, stop() {}, usage: (i, o, k) => { seen.usage = { in: i, out: o, ...(k || {}) }; } };
    const wire = format.start({ provider, base: BASE, headers: HEADERS, model: 'model-1', messages: [user('Hello')], mask: x => x, unmask: t => t, system: '', searches: 0, connectors: [], tools: [RUN], maxTokens: 8192, reply });
    return { wire, seen };
  };
  // Anthropic: the input of every request that began, with what it read from and wrote to the cache, over two rounds.
  {
    const { wire, seen } = kinds(FORMATS.anthropic, PROVIDERS.anthropic);
    feed(wire, A.start({ input_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 20, output_tokens: 1 }));
    assert.deepEqual(seen.usage, { in: 127, out: 0, cr: 100, cw: 20 });
    feed(wire, A.block(0, { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: {} }, A.json('{"command":"echo a"}')), A.end('tool_use', 9));
    wire.answer(wire.calls(), ['one'], '');
    feed(wire, A.start({ input_tokens: 3, cache_read_input_tokens: 140, cache_creation_input_tokens: 0, output_tokens: 1 }), A.said('Done.').slice(1));
    assert.deepEqual(seen.usage, { in: 270, out: 14, cr: 240, cw: 20 });
    // Without a cache: no kinds.
    const plain = kinds(FORMATS.anthropic, PROVIDERS.anthropic);
    feed(plain.wire, A.said('Hi.'));
    assert.deepEqual(plain.seen.usage, { in: 10, out: 5 });
  }
  // Responses: input_tokens_details.cached_tokens, per round, added up; a round that broke off counts nothing.
  {
    const { wire, seen } = kinds(FORMATS.responses, PROVIDERS.openai);
    const done = (i, o, cached) => ({ type: 'response.completed', response: { status: 'completed', usage: { input_tokens: i, output_tokens: o, input_tokens_details: { cached_tokens: cached } } } });
    feed(wire, R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'run_command', arguments: '{"command":"echo a"}' }), done(100, 7, 60));
    assert.deepEqual(seen.usage, { in: 100, out: 7, cr: 60 });
    wire.answer(wire.calls(), ['one'], '');
    feed(wire, done(900, 900, 800)); wire.rewind();
    feed(wire, R.text('Done.'), done(120, 4, 100));
    assert.deepEqual(seen.usage, { in: 220, out: 11, cr: 160 });
    const plain = kinds(FORMATS.responses, PROVIDERS.openai);
    feed(plain.wire, R.text('Hi.'), done(10, 2, 0));
    assert.deepEqual(plain.seen.usage, { in: 10, out: 2 });
  }
  // Chat completions: prompt_tokens_details.cached_tokens (OpenAI) or prompt_cache_hit_tokens (DeepSeek), added up.
  for (const [p, cached] of [['openai', n => ({ prompt_tokens_details: { cached_tokens: n } })], ['deepseek', n => ({ prompt_cache_hit_tokens: n, prompt_cache_miss_tokens: 1 })]]) {
    const { wire, seen } = kinds(FORMATS.chat, PROVIDERS[p]);
    const use = (i, o, n) => ({ choices: [], usage: { prompt_tokens: i, completion_tokens: o, ...cached(n) } });
    feed(wire, C.d({ tool_calls: [C.call(0, 'call_1', 'run_command', '{"command":"echo a"}')] }), C.d({}, 'tool_calls'), use(50, 7, 40));
    assert.deepEqual(seen.usage, { in: 50, out: 7, cr: 40 }, p);
    wire.answer(wire.calls(), ['one'], '');
    feed(wire, C.d({ content: 'Done.' }), C.d({}, 'stop'), use(60, 3, 45));
    assert.deepEqual(seen.usage, { in: 110, out: 10, cr: 85 }, p);
    const plain = kinds(FORMATS.chat, PROVIDERS[p]);
    feed(plain.wire, C.d({ content: 'Hi.' }), C.d({}, 'stop'), C.usage(9, 4));
    assert.deepEqual(plain.seen.usage, { in: 9, out: 4 }, p);
  }
  // One question, one answer: the same kinds.
  const q = (p, more) => ({ provider: PROVIDERS[p], base: BASE, headers: HEADERS, model: 'model-1', system: 'Do it.', text: 'Hello', room: 30, ...more });
  assert.deepEqual(FORMATS.anthropic.ask(q('anthropic')).read({ content: [], usage: { input_tokens: 1, cache_read_input_tokens: 2, cache_creation_input_tokens: 4, output_tokens: 8 } }).usage, { in: 7, out: 8, cr: 2, cw: 4 });
  assert.deepEqual(FORMATS.anthropic.ask(q('anthropic')).read({ content: [], usage: { input_tokens: 1, output_tokens: 8 } }).usage, { in: 1, out: 8 });
  assert.deepEqual(FORMATS.responses.ask(q('openai')).read({ output: [], usage: { input_tokens: 30, output_tokens: 2, input_tokens_details: { cached_tokens: 20 } } }).usage, { in: 30, out: 2, cr: 20 });
  assert.deepEqual(FORMATS.chat.ask(q('openai')).read({ choices: [], usage: { prompt_tokens: 30, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 10 } } }).usage, { in: 30, out: 2, cr: 10 });
  assert.deepEqual(FORMATS.chat.ask(q('deepseek')).read({ choices: [], usage: { prompt_tokens: 30, completion_tokens: 2, prompt_cache_hit_tokens: 25 } }).usage, { in: 30, out: 2, cr: 25 });
  assert.deepEqual(FORMATS.chat.ask(q('local')).read({ choices: [], usage: { prompt_tokens: 30, completion_tokens: 2 } }).usage, { in: 30, out: 2 });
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
  same(FORMATS.anthropic.ask(q('anthropic', { text: 'Hello', limit: 1500, room: 30 })).body, { model: 'model-1', max_tokens: 1500, system: 'Do it.', messages: [hello] });
  same(FORMATS.responses.ask(q('openai', { text: 'Hello', limit: 1500, temperature: 0 })).body, { model: 'model-1', store: false, input: [{ role: 'user', content: [{ type: 'input_text', text: 'Hello' }] }], instructions: 'Do it.', temperature: 0, max_output_tokens: 1500 });
  assert.deepEqual([FORMATS.anthropic, FORMATS.chat, FORMATS.responses].map(f => f.ask(q('openai', quick)).url), [BASE + '/messages', BASE + '/chat/completions', BASE + '/responses']);
  // What an answer says: text blocks only, and the tokens in the words of the format.
  assert.deepEqual(FORMATS.anthropic.ask(q('anthropic', quick)).read({ content: [{ type: 'thinking', thinking: 'Hm.' }, { type: 'text', text: 'A ' }, { type: 'text', text: 'title' }], usage: { input_tokens: 1, cache_read_input_tokens: 2, cache_creation_input_tokens: 4, output_tokens: 8 } }),
    { text: 'A title', usage: { in: 7, out: 8, cr: 2, cw: 4 } });
  assert.deepEqual(FORMATS.chat.ask(q('local', quick)).read({ choices: [{ message: { content: '<think>Hm.</think>A title' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), { text: '<think>Hm.</think>A title', usage: { in: 3, out: 2 } });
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

/* ---- why an answer stopped, and one question streamed (chat/api.js ask and askStream) ---- */
// A made-up key, put together here so that no key-shaped text stands in the code.
const ANT = ['sk', 'ant', 'made-up'].join('-');
// chat/api.js in Node, with made-up keys and a fetch of the test's own: what it was asked, and the answer it gives.
async function withApi(fn) {
  const api = await load('chat/api.js'), { S } = await load('core/settings.js'), { PATIENCE } = await load('chat/stream.js');
  const keys = { ...S.keys }, localUrl = S.localUrl, silent = { ...PATIENCE.silent }, realFetch = globalThis.fetch;
  Object.assign(S.keys, { anthropic: ANT, openai: 'sk-made-up-openai', deepseek: 'sk-made-up-deepseek' });
  try { await fn(api, PATIENCE, S); }
  finally { globalThis.fetch = realFetch; S.keys = keys; S.localUrl = localUrl; Object.assign(PATIENCE.silent, silent); }
}
// A fetch that answers with an event stream: its frames one by one, gap ms apart, then the end (or none: hang keeps it
// open without another word, as a service that went silent). An abort of the request ends the stream as a browser
// does, with an AbortError. never: the request gets no answer at all, until it is aborted. asked: what went.
function serve(frames, { gap = 0, hang = false, never = false } = {}, asked = []) {
  const text = frames.flat(Infinity).map(e => typeof e === 'string' ? e : `data: ${JSON.stringify(e)}\n\n`);
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
    asked.push({ url, body: JSON.parse(init.body), headers: init.headers });
    const aborted = () => new DOMException('This operation was aborted', 'AbortError');
    if (never) { init.signal.addEventListener('abort', () => reject(aborted())); return; }
    let ctl = null, over = false;
    init.signal.addEventListener('abort', () => { if (!over) { over = true; try { ctl.error(aborted()); } catch {} } });
    const body = new ReadableStream({ async start(c) {
      ctl = c;
      for (const f of text) { if (over) return; c.enqueue(new TextEncoder().encode(f)); if (gap) await new Promise(r => setTimeout(r, gap)); }
      if (!hang && !over) { over = true; c.close(); }
    } });
    resolve(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
  });
  return asked;
}

test('ask() says when an answer stopped at the length limit or was refused, and nothing more for a whole answer', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const read = (name, p, j) => FORMATS[name].ask({ provider: PROVIDERS[p], base: BASE, headers: HEADERS, model: 'model-1', system: 'Do it.', text: 'Hello', room: 30 }).read(j);
  // Claude: the stop reason as Anthropic gives it, when the answer did not end whole.
  const claude = stop_reason => read('anthropic', 'anthropic', { content: [{ type: 'text', text: 'Half' }], stop_reason, usage: { input_tokens: 3, output_tokens: 30 } });
  assert.deepEqual(claude('max_tokens'), { text: 'Half', usage: { in: 3, out: 30 }, stop: 'max_tokens' });
  assert.deepEqual(claude('refusal'), { text: 'Half', usage: { in: 3, out: 30 }, stop: 'refusal' });
  for (const why of ['end_turn', 'stop_sequence', 'tool_use', 'pause_turn', null, undefined]) assert.deepEqual(claude(why), { text: 'Half', usage: { in: 3, out: 30 } }, `anthropic ${why}`);
  // Chat completions: length is the length limit, content_filter a refusal.
  const chat = (p, finish_reason) => read('chat', p, { choices: [{ message: { content: 'Half' }, finish_reason }], usage: { prompt_tokens: 3, completion_tokens: 30 } });
  for (const p of ['openai', 'deepseek', 'local']) {
    assert.deepEqual(chat(p, 'length'), { text: 'Half', usage: { in: 3, out: 30 }, stop: 'max_tokens' }, p);
    assert.deepEqual(chat(p, 'content_filter'), { text: 'Half', usage: { in: 3, out: 30 }, stop: 'refusal' }, p);
    for (const why of ['stop', 'tool_calls', null, undefined]) assert.deepEqual(chat(p, why), { text: 'Half', usage: { in: 3, out: 30 } }, `${p} ${why}`);
  }
  // Responses: an incomplete response, by its reason.
  const resp = (status, reason) => read('responses', 'openai', { status, ...(reason !== undefined ? { incomplete_details: reason === null ? null : { reason } } : {}),
    output: [{ type: 'message', content: [{ type: 'output_text', text: 'Half' }] }], usage: { input_tokens: 3, output_tokens: 30 } });
  assert.deepEqual(resp('incomplete', 'max_output_tokens'), { text: 'Half', usage: { in: 3, out: 30 }, stop: 'max_tokens' });
  for (const reason of ['content_filter', null, undefined]) assert.deepEqual(resp('incomplete', reason), { text: 'Half', usage: { in: 3, out: 30 }, stop: 'refusal' }, `incomplete ${reason}`);
  for (const status of ['completed', undefined]) assert.deepEqual(resp(status), { text: 'Half', usage: { in: 3, out: 30 } }, `responses ${status}`);
  // What the pretend models answer whole has no stop key, in all three.
  for (const [name, p] of [['anthropic', 'anthropic'], ['chat', 'deepseek'], ['responses', 'openai']]) {
    const call = FORMATS[name].ask({ provider: PROVIDERS[p], base: BASE, headers: HEADERS, model: 'model-1', system: 'Name it.', text: 'What?', room: 30 });
    assert.deepEqual(call.read(whole(name, call.body, { text: 'A title', usage: { in: 3, out: 2 } })), { text: 'A title', usage: { in: 3, out: 2 } }, name);
  }
  // chat/api.js ask passes it on, and adds nothing for a whole answer.
  await withApi(async api => {
    const answer = j => { globalThis.fetch = async () => new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }); };
    const q = { model: 'claude-x', system: 'Do it.', text: 'Hello', room: 30 };
    answer({ content: [{ type: 'text', text: '<think>Hm.</think>Half' }], stop_reason: 'max_tokens', usage: { input_tokens: 3, output_tokens: 30 } });
    assert.deepEqual(await api.ask('anthropic', q), { text: 'Half', usage: { in: 3, out: 30 }, stop: 'max_tokens' });
    answer({ content: [{ type: 'text', text: 'Whole.' }], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 2 } });
    assert.deepEqual(await api.ask('anthropic', q), { text: 'Whole.', usage: { in: 3, out: 2 } });
    answer({ choices: [{ message: { content: 'Half' }, finish_reason: 'length' }], usage: { prompt_tokens: 3, completion_tokens: 30 } });
    assert.deepEqual(await api.ask('openai', { ...q, model: 'gpt-x' }), { text: 'Half', usage: { in: 3, out: 30 }, stop: 'max_tokens' });
  });
});

test('a streamed question gives its text as it comes, its tokens and why it stopped, and what came when it breaks off', async () => {
  await withApi(async (api, PATIENCE, S) => {
    const hello = [user('Hello Jan')], mask = part => JSON.parse(JSON.stringify(part).replace('Jan', '⟦NAME-1⟧'));
    const q = (model, more) => ({ model, system: 'Do it.', messages: hello, mask, room: 16000, ...more });
    // Claude, cut off at the length limit: the text as it grew, its tokens, and why it stopped.
    let seen = [], asked = serve([A.start(), A.block(0, { type: 'text', text: '' }, A.text('Ha'), A.text('lf')), A.end('max_tokens', 5)]);
    assert.deepEqual(await api.askStream('anthropic', q('claude-x'), t => seen.push(t)), { text: 'Half', usage: { in: 10, out: 5 }, stop: 'max_tokens' });
    assert.deepEqual(seen, ['Ha', 'Half']);
    // It went streamed, in the plainest form: room for the answer and no thinking, no effort, no tools; the mask ran on the messages.
    const b = asked[0].body;
    assert.equal(asked[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(asked[0].headers['x-api-key'], ANT);
    assert.deepEqual([b.model, b.stream, b.max_tokens, 'thinking' in b, 'output_config' in b, 'tools' in b], ['claude-x', true, 16000, false, false, false]);
    assert.equal(mock.FORMATS.anthropic.read(b).said, 'Hello ⟦NAME-1⟧');
    assert.match(JSON.stringify(b.system), /Do it\./);
    serve(A.said('Half', 'max_tokens'));
    assert.deepEqual(await api.askStream('anthropic', q('claude-x')), { text: 'Half', usage: { in: 10, out: 5 }, stop: 'max_tokens' });
    serve(A.said('No.', 'refusal'));
    assert.equal((await api.askStream('anthropic', q('claude-x'))).stop, 'refusal');
    serve(A.said('Whole.'));
    assert.deepEqual(await api.askStream('anthropic', q('claude-x')), { text: 'Whole.', usage: { in: 10, out: 5 }, stop: '' });
    // OpenAI and DeepSeek speak chat completions: length is the length limit; no effort is asked.
    for (const [p, model] of [['openai', 'gpt-x'], ['deepseek', 'deepseek-x']]) {
      seen = []; asked = serve([C.d({ content: 'Ha' }), C.d({ content: 'lf' }), C.d({}, 'length'), C.usage(9, 4), C.DONE]);
      assert.deepEqual(await api.askStream(p, q(model), t => seen.push(t)), { text: 'Half', usage: { in: 9, out: 4 }, stop: 'max_tokens' }, p);
      assert.deepEqual(seen, ['Ha', 'Half'], p);
      const c = asked[0].body;
      assert.deepEqual([c.model, c.stream, 'reasoning_effort' in c, 'tools' in c, c.messages[0]], [model, true, false, false, { role: 'system', content: 'Do it.' }], p);
      assert.equal(mock.FORMATS.chat.read(c).said, 'Hello ⟦NAME-1⟧', p);
      serve([C.d({ content: 'Whole.' }), C.d({}, 'stop'), C.usage(9, 4), C.DONE]);
      assert.deepEqual(await api.askStream(p, q(model)), { text: 'Whole.', usage: { in: 9, out: 4 }, stop: '' }, p);
    }
    // The thinking a model writes into its text is left out of what it gives, as ask() leaves it out.
    seen = []; serve([C.d({ content: '<think>Hm.</think>' }), C.d({ content: 'Half' }), C.d({}, 'length'), C.DONE]);
    assert.equal((await api.askStream('deepseek', q('deepseek-x'), t => seen.push(t))).text, 'Half');
    assert.deepEqual(seen, ['', 'Half']);
    // A stream that ends before the answer did is a connection that broke off: with the text and the tokens so far.
    const broken = e => [e.name, e.message, e.text, e.usage];
    serve([A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Half'))]);
    await assert.rejects(api.askStream('anthropic', q('claude-x')), e => assert.deepEqual(broken(e), ['TypeError', 'The stream ended before the answer was finished.', 'Half', { in: 10, out: 0 }]) || true);
    serve([C.d({ content: 'Half' }), C.usage(9, 4)]);
    await assert.rejects(api.askStream('openai', q('gpt-x')), e => assert.deepEqual(broken(e), ['TypeError', 'The stream ended before the answer was finished.', 'Half', { in: 9, out: 4 }]) || true);
    // An error event of the service after some text is thrown as the format throws it, with what came.
    serve([A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Half')), { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]);
    await assert.rejects(api.askStream('anthropic', q('claude-x')), e => assert.deepEqual([e.message, e.status, e.text], ['Overloaded', 529, 'Half']) || true);
    // An error answer is the error apiError makes, before anything came.
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'Bad key.' } }), { status: 401, headers: { 'content-type': 'application/json' } });
    await assert.rejects(api.askStream('anthropic', q('claude-x')), e => assert.deepEqual([e.message, e.status, e.provider, e.text], ['Bad key.', 401, 'anthropic', '']) || true);
    // Stop (the signal of q) after the first piece: an AbortError, with the text so far.
    const stop = new AbortController();
    serve([A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Half'))], { hang: true });
    await assert.rejects(api.askStream('anthropic', q('claude-x', { signal: stop.signal }), () => stop.abort()),
      e => assert.deepEqual([e.name, e.text, e.usage], ['AbortError', 'Half', { in: 10, out: 0 }]) || true);
    // A stream that sends a piece and then nothing is ended by the watchdog, after the silence of its format.
    PATIENCE.silent.anthropic = 300; PATIENCE.silent.chat = 60000;
    let t0 = Date.now();
    serve([A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Half'))], { hang: true });
    await assert.rejects(api.askStream('anthropic', q('claude-x')), e => assert.deepEqual([e.name, e.message, e.text, 'silent' in e], ['TypeError', 'No answer for 0.3 s', 'Half', false]) || true);
    assert.ok(Date.now() - t0 >= 280 && Date.now() - t0 < 5000, `the watchdog waited ${Date.now() - t0} ms`);
    // Also when the request gets no answer at all: the watch starts before it goes.
    serve([], { never: true });
    await assert.rejects(api.askStream('anthropic', q('claude-x')), e => assert.deepEqual([e.name, e.message], ['TypeError', 'No answer for 0.3 s']) || true);
    // Each piece that comes starts the silence anew: a slow stream that never pauses that long ends whole.
    serve([A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Ha')), A.delta(0, A.text('lf')), { type: 'content_block_stop', index: 0 }, A.end('end_turn', 5)], { gap: 120 });
    assert.deepEqual(await api.askStream('anthropic', q('claude-x')), { text: 'Half', usage: { in: 10, out: 5 }, stop: '' });
    // A model on this device has the silence of its own.
    S.localUrl = 'http://127.0.0.1:9/v1'; PATIENCE.silent.local = 300;
    t0 = Date.now(); serve([C.d({ content: 'Half' })], { hang: true });
    await assert.rejects(api.askStream('local', q('local-x')), e => assert.deepEqual([e.name, e.message, e.text], ['TypeError', 'No answer for 0.3 s', 'Half']) || true);
    assert.ok(Date.now() - t0 < 5000);
  });
});

test('an answer that ran into the context window, or that the service ended for want of room, did not end whole either', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const read = (name, p, j) => FORMATS[name].ask({ provider: PROVIDERS[p], base: BASE, headers: HEADERS, model: 'model-1', system: 'Do it.', text: 'Hello', room: 30 }).read(j);
  // Claude's window reached is a cut at the length limit; DeepSeek out of room on its side ended it before it was done.
  assert.deepEqual(read('anthropic', 'anthropic', { content: [{ type: 'text', text: 'Half' }], stop_reason: 'model_context_window_exceeded', usage: { input_tokens: 3, output_tokens: 30 } }),
    { text: 'Half', usage: { in: 3, out: 30 }, stop: 'max_tokens' });
  assert.deepEqual(read('chat', 'deepseek', { choices: [{ message: { content: 'Half' }, finish_reason: 'insufficient_system_resource' }], usage: { prompt_tokens: 3, completion_tokens: 30 } }),
    { text: 'Half', usage: { in: 3, out: 30 }, stop: 'refusal' });
  await withApi(async api => {
    const q = { model: 'claude-x', system: 'Do it.', messages: [user('Hello')], room: 16000 };
    serve(A.said('Half', 'model_context_window_exceeded'));
    assert.deepEqual(await api.askStream('anthropic', q), { text: 'Half', usage: { in: 10, out: 5 }, stop: 'max_tokens' });
    serve([C.d({ content: 'Half' }), C.d({}, 'insufficient_system_resource'), C.usage(9, 4), C.DONE]);
    assert.deepEqual(await api.askStream('deepseek', { ...q, model: 'deepseek-x' }), { text: 'Half', usage: { in: 9, out: 4 }, stop: 'refusal' });
  });
});

test('a streamed answer of a service that leaves the finish reason out is whole only once its last frame came', async () => {
  await withApi(async (api, PATIENCE, S) => {
    S.localUrl = 'http://127.0.0.1:9/v1';
    const q = { model: 'local-x', system: 'Do it.', messages: [user('Hello')], room: 16000 };
    // The stream of a model on this device stops halfway: no finish reason, no [DONE]. A connection that broke off.
    serve([C.d({ role: 'assistant', content: '' }), C.d({ content: 'Half' })]);
    await assert.rejects(api.askStream('local', q), e => assert.deepEqual([e.name, e.message, e.text], ['TypeError', 'The stream ended before the answer was finished.', 'Half']) || true);
    // With its closing frame it is whole, with a finish reason or without one, also when the frame comes in two pieces.
    serve([C.d({ content: 'Whole.' }), C.DONE]);
    assert.deepEqual(await api.askStream('local', q), { text: 'Whole.', usage: { in: 0, out: 0 }, stop: '' });
    serve([C.d({ content: 'Whole.' }), C.d({}, 'stop')]);
    assert.equal((await api.askStream('local', q)).text, 'Whole.');
    serve([C.d({ content: 'Whole.' }), 'data: [DO', 'NE]\n\n']);
    assert.equal((await api.askStream('local', q)).text, 'Whole.');
    // A service that names its reason needs no closing frame, as before.
    serve([C.d({ content: 'Half' }), C.d({}, 'length')]);
    assert.equal((await api.askStream('openai', { ...q, model: 'gpt-x' })).stop, 'max_tokens');
  });
});

test('a streamed question that broke off once the service answered says so, unlike one that never reached it', async () => {
  await withApi(async (api, PATIENCE) => {
    const q = { model: 'claude-x', system: 'Do it.', messages: [user('Hello')], room: 16000 };
    const how = e => [e.name, e.text, !!e.came];
    // The answer began and the stream ended before any text: came.
    serve([A.start()]);
    await assert.rejects(api.askStream('anthropic', q), e => assert.deepEqual(how(e), ['TypeError', '', true]) || true);
    // The answer began and then nothing came for the time of the watchdog: came as well.
    PATIENCE.silent.anthropic = 300;
    serve([A.start()], { hang: true });
    await assert.rejects(api.askStream('anthropic', q), e => assert.deepEqual([...how(e), e.message], ['TypeError', '', true, 'No answer for 0.3 s']) || true);
    // No answer at all, a request that could not go, an error answer and Stop: not came.
    serve([], { never: true });
    await assert.rejects(api.askStream('anthropic', q), e => assert.deepEqual(how(e), ['TypeError', '', false]) || true);
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(api.askStream('anthropic', q), e => assert.deepEqual(how(e), ['TypeError', '', false]) || true);
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'Busy.' } }), { status: 529, headers: { 'content-type': 'application/json' } });
    await assert.rejects(api.askStream('anthropic', q), e => assert.deepEqual([e.status, !!e.came], [529, false]) || true);
    const stop = new AbortController();
    serve([A.start(), A.open(0, { type: 'text', text: '' }), A.delta(0, A.text('Half'))], { hang: true });
    await assert.rejects(api.askStream('anthropic', { ...q, signal: stop.signal }, () => stop.abort()), e => assert.deepEqual([e.name, e.text], ['AbortError', 'Half']) || true);
  });
});
