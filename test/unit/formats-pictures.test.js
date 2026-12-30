'use strict';
// A tool result that brings a picture (a screenshot of a paired device), in each request format
// (web/app/chat/formats/; design device-control §4.3 and §4.4), checked without a browser. A result is a text, as every
// result was before, or { text, images: [{ type, data, w, h, of }], error }; a result that is a text goes out as before.
//   node --test test/unit/formats-pictures.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');
const { A, C, R } = require('../mock/events');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const load = file => import(pathToFileURL(path.join(APP, file)).href);
const loadAll = async () => ({ ...(await load('chat/formats/index.js')), ...(await load('chat/formats/shared.js')), ...(await load('core/providers.js')) });
// The same values, and the keys in the same order: a request body is compared the way a service would read it.
const same = (got, want, msg) => { assert.deepStrictEqual(got, want, msg); assert.equal(JSON.stringify(got), JSON.stringify(want), msg); };

const user = (...content) => ({ role: 'user', content: content.map(c => typeof c === 'string' ? { type: 'text', text: c } : c) });
const RUN = { name: 'run_command', description: 'Runs a command.', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } };
const SCREEN = { name: 'screen', description: 'See the screen.', parameters: { type: 'object', properties: { action: { type: 'string' } }, required: ['action'] } };
const BASE = 'https://service.test/v1', HEADERS = { 'content-type': 'application/json' };
const PNG = n => ({ type: 'image/png', data: 'iVBORw0KGgo' + 'A'.repeat(n), w: 1456, h: 819, of: 'Laptop' });
const shot = (n = 1) => ({ text: 'Screenshot of “Laptop”, 1456×819.', images: [PNG(n)] });

function began(format, provider, over = {}) {
  const seen = { text: '', steps: [] };
  const reply = { text: t => { seen.text += t; }, step: st => { seen.steps.push(st); return st; }, repaint() {}, source() {}, usage() {}, stop() {} };
  const wire = format.start({ provider, base: BASE, headers: HEADERS, model: 'model-1', messages: [user('Open the settings.')], mask: x => x, unmask: t => t, system: '', searches: 0,
    connectors: [], tools: [RUN, SCREEN], maxTokens: 8192, reply, since: Infinity, ...over });
  return { wire, seen, first: () => wire.body(wire.variants('medium')[0]) };
}
const feed = (wire, ...events) => events.flat(Infinity).forEach(ev => wire.read(ev));
// A tool_use block of a member of Claude's computer toolset: its name is the action, and it says which toolset it is of.
const member = (index, id, name, json) => A.block(index, { type: 'tool_use', id, name, input: {}, toolset_name: 'computer' }, A.json(json));

test('Anthropic: an image block in the tool_result, toolset_name echoed, is_error and the exact failure text for later calls', async () => {
  const { FORMATS, PROVIDERS, TOOLSET_LATER } = await loadAll();
  assert.equal(TOOLSET_LATER, 'Not executed: an earlier computer action in this turn failed.');
  const { wire, first } = began(FORMATS.anthropic, PROVIDERS.anthropic);
  feed(wire, A.start(), member(0, 'toolu_1', 'screenshot', '{}'), member(1, 'toolu_2', 'left_click', '{"coordinate":[412,300]}'), member(2, 'toolu_3', 'type', '{"text":"hi"}'),
    A.block(3, { type: 'tool_use', id: 'toolu_4', name: 'run_command', input: {} }, A.json('{"command":"ls"}')), member(4, 'toolu_5', 'key', '{"text":"Return"}'), A.end('tool_use', 9));
  const calls = wire.calls();
  // The calls say which toolset they are of; one of a tool of the page says nothing more than it did.
  assert.deepEqual(calls.map(({ st, ...c }) => c), [
    { id: 'toolu_1', name: 'screenshot', input: {}, toolset: 'computer' }, { id: 'toolu_2', name: 'left_click', input: { coordinate: [412, 300] }, toolset: 'computer' },
    { id: 'toolu_3', name: 'type', input: { text: 'hi' }, toolset: 'computer' }, { id: 'toolu_4', name: 'run_command', input: { command: 'ls' } },
    { id: 'toolu_5', name: 'key', input: { text: 'Return' }, toolset: 'computer' }]);
  // The click failed; what the page says of the calls after it does not count: the API wants them answered with its own text.
  wire.answer(calls, [shot(), { text: 'Stopped before step 2: the app in front on “Laptop” is now “Terminal”, not “Firefox” as the user allowed. Take a new screenshot; the next actions ask again.', error: true },
    'OK', 'exit code: 0\n--- output (stdout and stderr) ---\nfile', 'OK'], '');
  const [said, back] = first().messages.slice(1);
  // What the model wrote goes back as it came, toolset_name and all.
  same(said.content.map(b => [b.name, b.toolset_name]), [['screenshot', 'computer'], ['left_click', 'computer'], ['type', 'computer'], ['run_command', undefined], ['key', 'computer']]);
  same(back, { role: 'user', content: [
    { type: 'tool_result', tool_use_id: 'toolu_1', toolset_name: 'computer', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG(1).data } }, { type: 'text', text: 'Screenshot of “Laptop”, 1456×819.' }] },
    { type: 'tool_result', tool_use_id: 'toolu_2', toolset_name: 'computer', is_error: true, content: 'Stopped before step 2: the app in front on “Laptop” is now “Terminal”, not “Firefox” as the user allowed. Take a new screenshot; the next actions ask again.' },
    { type: 'tool_result', tool_use_id: 'toolu_3', toolset_name: 'computer', is_error: true, content: 'Not executed: an earlier computer action in this turn failed.' },
    { type: 'tool_result', tool_use_id: 'toolu_4', content: 'exit code: 0\n--- output (stdout and stderr) ---\nfile' },
    { type: 'tool_result', tool_use_id: 'toolu_5', toolset_name: 'computer', is_error: true, content: 'Not executed: an earlier computer action in this turn failed.', cache_control: { type: 'ephemeral' } }] });
  // A round where every action went well: OK, no is_error, the picture of a zoom as of a screenshot.
  feed(wire, A.start(), member(0, 'toolu_6', 'zoom', '{"region":[0,0,400,300]}'), member(1, 'toolu_7', 'left_click', '{}'), A.end('tool_use', 3));
  wire.answer(wire.calls(), [{ text: 'Zoomed in on “Laptop”, 400×300.', images: [{ type: 'image/jpeg', data: '/9j/4AAQ', w: 400, h: 300 }] }, 'OK'], '');
  same(first().messages.slice(-1)[0].content, [
    { type: 'tool_result', tool_use_id: 'toolu_6', toolset_name: 'computer', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: '/9j/4AAQ' } }, { type: 'text', text: 'Zoomed in on “Laptop”, 400×300.' }] },
    { type: 'tool_result', tool_use_id: 'toolu_7', toolset_name: 'computer', content: 'OK', cache_control: { type: 'ephemeral' } }]);
  // The neutral screen tool of an older Claude: a picture and an error the same way, without a toolset to name.
  const old = began(FORMATS.anthropic, PROVIDERS.anthropic);
  feed(old.wire, A.start(), A.block(0, { type: 'tool_use', id: 'toolu_a', name: 'screen', input: {} }, A.json('{"action":"screenshot"}')),
    A.block(1, { type: 'tool_use', id: 'toolu_b', name: 'screen', input: {} }, A.json('{"action":"key","text":"a","repeat":500}')), A.end('tool_use', 3));
  old.wire.answer(old.wire.calls(), [shot(2), { text: 'Not done: a key can be repeated at most 100 times in one action.', error: true }], '');
  same(old.first().messages.slice(-1)[0].content, [
    { type: 'tool_result', tool_use_id: 'toolu_a', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG(2).data } }, { type: 'text', text: 'Screenshot of “Laptop”, 1456×819.' }] },
    { type: 'tool_result', tool_use_id: 'toolu_b', is_error: true, content: 'Not done: a key can be repeated at most 100 times in one action.', cache_control: { type: 'ephemeral' } }]);
});

test('Chat Completions: the tool message\'s text, then one user message with the round\'s pictures', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire, first } = began(FORMATS.chat, PROVIDERS.openai);
  feed(wire, C.d({ tool_calls: [C.call(0, 'call_1', 'screen', '{"action":"screenshot"}')] }), C.d({ tool_calls: [C.call(1, 'call_2', 'run_command', '{"command":"ls"}')] }),
    C.d({ tool_calls: [C.call(2, 'call_3', 'screen', '{"action":"zoom","region":[0,0,10,10]}')] }), C.d({}, 'tool_calls'));
  const calls = wire.calls();
  wire.answer(calls, [shot(), 'exit code: 0', { text: 'Zoomed in on “Laptop”, 10×10.', images: [{ type: 'image/jpeg', data: '/9j/4AAQ', w: 10, h: 10, of: 'Laptop' }] }], 'Looking.');
  const out = first().messages.slice(2);
  same(out, [
    { role: 'tool', tool_call_id: 'call_1', content: 'Screenshot of “Laptop”, 1456×819.\n(The screenshot follows in the next message.)' },
    { role: 'tool', tool_call_id: 'call_2', content: 'exit code: 0' },
    { role: 'tool', tool_call_id: 'call_3', content: 'Zoomed in on “Laptop”, 10×10.\n(The screenshot follows in the next message.)' },
    { role: 'user', content: [
      { type: 'text', text: 'Screenshot from “Laptop”, 1456×819, for the call call_1.' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + PNG(1).data } },
      { type: 'text', text: 'Screenshot from “Laptop”, 10×10, for the call call_3.' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/4AAQ' } }] }]);
  // A failed action is its text; a round without a picture adds no message.
  feed(wire, C.d({ tool_calls: [C.call(0, 'call_4', 'screen', '{"action":"left_click"}')] }), C.d({}, 'tool_calls'));
  wire.answer(wire.calls(), [{ text: 'Not done: an earlier action in this turn failed or was not allowed.', error: true }], '');
  same(first().messages.slice(-1), [{ role: 'tool', tool_call_id: 'call_4', content: 'Not done: an earlier action in this turn failed or was not allowed.' }]);
  // A picture without the device's name is still said for its call.
  const bare = began(FORMATS.chat, PROVIDERS.gemini);
  feed(bare.wire, C.d({ tool_calls: [C.call(0, 'call_9', 'screen', '{"action":"screenshot"}')] }), C.d({}, 'tool_calls'));
  bare.wire.answer(bare.wire.calls(), [{ text: 'Screenshot.', images: [{ type: 'image/png', data: 'AAAA', w: 2, h: 3 }] }], '');
  same(bare.first().messages.slice(-1)[0].content[0], { type: 'text', text: 'Screenshot, 2×3, for the call call_9.' });
});

test('Responses: the output\'s text, then a user item with input_image', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const { wire, first } = began(FORMATS.responses, PROVIDERS.openai, { searches: 1 });
  feed(wire, R.added({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'screen', arguments: '' }),
    R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'screen', arguments: '{"action":"screenshot"}' }),
    R.done({ type: 'function_call', id: 'fc_2', call_id: 'call_2', name: 'run_command', arguments: '{"command":"ls"}' }), R.completed(10, 3));
  wire.answer(wire.calls(), [shot(), 'exit code: 0'], '');
  same(first().input.slice(1), [
    { type: 'function_call', call_id: 'call_1', name: 'screen', arguments: '{"action":"screenshot"}' }, { type: 'function_call', call_id: 'call_2', name: 'run_command', arguments: '{"command":"ls"}' },
    { type: 'function_call_output', call_id: 'call_1', output: 'Screenshot of “Laptop”, 1456×819.\n(The screenshot follows in the next message.)' },
    { type: 'function_call_output', call_id: 'call_2', output: 'exit code: 0' },
    { role: 'user', content: [{ type: 'input_text', text: 'Screenshot from “Laptop”, 1456×819, for the call call_1.' }, { type: 'input_image', image_url: 'data:image/png;base64,' + PNG(1).data }] }]);
  feed(wire, R.done({ type: 'function_call', id: 'fc_3', call_id: 'call_3', name: 'screen', arguments: '{"action":"type","text":"x"}' }), R.completed(10, 3));
  wire.answer(wire.calls(), [{ text: 'Not done: the screen of “Laptop” is locked. Only the user can unlock it.', error: true }], '');
  same(first().input.slice(-1), [{ type: 'function_call_output', call_id: 'call_3', output: 'Not done: the screen of “Laptop” is locked. Only the user can unlock it.' }]);
});

test('chat formats: pictures older than the newest 3 become a text', async () => {
  const { FORMATS, PROVIDERS, SHOT_LEFT_OUT } = await loadAll();
  assert.equal(SHOT_LEFT_OUT, '[An earlier screenshot, left out.]');
  const ATTACHED = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'MINE' }, fileName: 'mine.png' };
  // Chat Completions: five rounds of one screenshot each, with a picture the person attached to the question.
  const chat = began(FORMATS.chat, PROVIDERS.openai, { messages: [user(ATTACHED, 'What is on my screen?')] });
  for (let n = 1; n <= 5; n++) {
    feed(chat.wire, C.d({ tool_calls: [C.call(0, 'call_' + n, 'screen', '{"action":"screenshot"}')] }), C.d({}, 'tool_calls'));
    chat.wire.answer(chat.wire.calls(), [shot(n)], '');
  }
  const msgs = chat.first().messages;
  same(msgs[0].content[0], { type: 'image_url', image_url: { url: 'data:image/png;base64,MINE' } }, 'what the person attached stays');
  const pictures = msgs.filter(m => m.role === 'user').slice(1).map(m => m.content[1]);
  same(pictures, [{ type: 'text', text: SHOT_LEFT_OUT }, { type: 'text', text: SHOT_LEFT_OUT },
    ...[3, 4, 5].map(n => ({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + PNG(n).data } }))]);
  // The words that say which call a picture was for stay, so the model knows what was left out.
  same(msgs.filter(m => m.role === 'user').slice(1).map(m => m.content[0].text), [1, 2, 3, 4, 5].map(n => `Screenshot from “Laptop”, 1456×819, for the call call_${n}.`));
  // Responses: the same, counted by picture, also when a round brings two.
  const resp = began(FORMATS.responses, PROVIDERS.openai, { searches: 1, messages: [user(ATTACHED, 'Look.')] });
  const rounds = [[1], [2, 3], [4], [5]];
  for (const ns of rounds) {
    feed(resp.wire, ...ns.map(n => R.done({ type: 'function_call', id: 'fc_' + n, call_id: 'call_' + n, name: 'screen', arguments: '{"action":"screenshot"}' })), R.completed(1, 1));
    resp.wire.answer(resp.wire.calls(), ns.map(n => shot(n)), '');
  }
  const input = resp.first().input;
  same(input[0].content[0], { type: 'input_image', image_url: 'data:image/png;base64,MINE' });
  const parts = input.filter(i => i.role === 'user').slice(1).flatMap(i => i.content.filter((p, k) => k % 2 === 1));
  same(parts, [{ type: 'input_text', text: SHOT_LEFT_OUT }, { type: 'input_text', text: SHOT_LEFT_OUT },
    ...[3, 4, 5].map(n => ({ type: 'input_image', image_url: 'data:image/png;base64,' + PNG(n).data }))]);
  // Anthropic keeps every picture as it was sent: a changed history breaks the check of current models; old screenshots
  // are cleared at Anthropic instead (design 4.3).
  const claude = began(FORMATS.anthropic, PROVIDERS.anthropic);
  for (let n = 1; n <= 5; n++) {
    feed(claude.wire, A.start(), member(0, 'toolu_' + n, 'screenshot', '{}'), A.end('tool_use', 1));
    claude.wire.answer(claude.wire.calls(), [shot(n)], '');
  }
  const kept = claude.first().messages.filter(m => m.role === 'user').slice(1).map(m => m.content[0].content[0].source.data);
  same(kept, [1, 2, 3, 4, 5].map(n => PNG(n).data));
});

// What step a call of the screen gets (design device-control 4.4, stepFor): a member of Claude's computer toolset, or the
// screen tool, is a step of the screen (t: 'screen'), a run_command one of a command, in each format. Chat Completions
// learns the name in pieces, so its step is one of the screen once the name is whole.
test('a call of the screen is a screen step in every format; run_command stays a command step', async () => {
  const { FORMATS, PROVIDERS, stepFor } = await loadAll();
  same(stepFor('run_command'), { t: 'cmd', command: '' });
  same(stepFor('screenshot', 'computer'), { t: 'screen', act: 'screenshot' });
  same(stepFor('screen'), { t: 'screen', act: '' });
  const a = began(FORMATS.anthropic, PROVIDERS.anthropic);
  feed(a.wire, A.start(), member(0, 'toolu_1', 'left_click', '{"coordinate":[1,2]}'), A.block(1, { type: 'tool_use', id: 'toolu_2', name: 'run_command', input: {} }, A.json('{"command":"ls"}')),
    A.block(2, { type: 'tool_use', id: 'toolu_3', name: 'screen', input: {} }, A.json('{"action":"screenshot"}')), A.end('tool_use', 9));
  same(a.seen.steps.map(s => [s.t, s.act, s.command]), [['screen', 'left_click', undefined], ['cmd', undefined, 'ls'], ['screen', '', undefined]]);
  const c = began(FORMATS.chat, PROVIDERS.openai);
  feed(c.wire, C.d({ tool_calls: [C.call(0, 'call_1', 'scr', '')] }), C.d({ tool_calls: [C.call(0, null, 'een', '{"action":"screenshot"}')] }),
    C.d({ tool_calls: [C.call(1, 'call_2', 'run_command', '{"command":"ls"}')] }), C.d({}, 'tool_calls'));
  c.wire.calls();
  same(c.seen.steps.map(s => [s.t, s.command]), [['screen', undefined], ['cmd', 'ls']]);
  const r = began(FORMATS.responses, PROVIDERS.openai, { searches: 1 });
  feed(r.wire, R.added({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'screen', arguments: '' }),
    R.done({ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'screen', arguments: '{"action":"screenshot"}' }), R.completed(10, 3));
  r.wire.calls();
  same(r.seen.steps.map(s => [s.t, s.command]), [['screen', undefined]]);
});

// Claude's computer toolset is one tools entry with a type and no name (claude-api shared/tool-use-concepts.md:425),
// which goes as it is; and a reply that offers the screen clears old tool results at Anthropic (§4.3: beta
// context-management-2025-06-27 with clear_tool_uses_20250919, tool-use-concepts.md:451), which the format sends when it
// is handed the setting (ctx.clear). Without it, and with connectors, the request is what it was.
test('Anthropic: the toolset entry goes as it is, and the clearing setting with its beta header', async () => {
  const { FORMATS, PROVIDERS } = await loadAll();
  const TOOLSET = { type: 'computer_toolset_20260801', configs: { left_mouse_down: { enabled: false }, left_mouse_up: { enabled: false }, hold_key: { enabled: false } } };
  const CLEAR = { edits: [{ type: 'clear_tool_uses_20250919', trigger: { type: 'input_tokens', value: 40000 }, keep: { type: 'tool_uses', value: 8 }, clear_at_least: { type: 'input_tokens', value: 6000 }, exclude_tools: ['run_command'] }] };
  const { wire, first } = began(FORMATS.anthropic, PROVIDERS.anthropic, { tools: [RUN, TOOLSET], clear: CLEAR });
  const body = first();
  same(body.tools, [{ name: 'run_command', description: 'Runs a command.', input_schema: RUN.parameters }, TOOLSET]);
  same(body.context_management, CLEAR);
  same(Object.keys(body), ['model', 'stream', 'tools', 'context_management', 'thinking', 'output_config', 'max_tokens', 'messages']);
  same(wire.headers, { ...HEADERS, 'anthropic-beta': 'context-management-2025-06-27' });
  // With connectors as well (a reply with a device has none, but the format does not know that): both betas.
  const both = began(FORMATS.anthropic, PROVIDERS.anthropic, { tools: [RUN], clear: CLEAR, connectors: [{ name: 'notes', url: 'https://notes.test/mcp' }] });
  same(both.wire.headers['anthropic-beta'], 'mcp-client-2025-11-20,context-management-2025-06-27');
  // Without the setting: no field and no header, as before.
  const plain = began(FORMATS.anthropic, PROVIDERS.anthropic, { tools: [RUN] });
  assert.equal('context_management' in plain.first(), false);
  same(plain.wire.headers, HEADERS);
  same(began(FORMATS.anthropic, PROVIDERS.anthropic, { tools: [RUN], connectors: [{ name: 'notes', url: 'https://notes.test/mcp' }] }).wire.headers, { ...HEADERS, 'anthropic-beta': 'mcp-client-2025-11-20' });
});
