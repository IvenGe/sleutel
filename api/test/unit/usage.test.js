'use strict';
// Reading what one answer of Claude used (lib/usage.js), from the bytes as they pass the road to Claude: a stream of
// events or a whole JSON answer, in pieces cut anywhere. The clock is a stand-in, so that an answer cut off counts
// the time it ran exactly.
const test = require('node:test');
const assert = require('node:assert/strict');
const createUsage = require('../../lib/usage');
const { fakeClock } = require('./fakes');

const SSE = 'text/event-stream; charset=utf-8', JSON_TYPE = 'application/json';
// Events as Anthropic writes them, with the line ends given (Anthropic writes \n; a proxy may write \r\n).
const sse = (events, end = '\n') => events.map(e => `event: ${e.type}${end}data: ${JSON.stringify(e)}${end}${end}`).join('');
const START = { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null,
  usage: { input_tokens: 1200, cache_read_input_tokens: 3000, cache_creation_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 300 },
    output_tokens: 1, server_tool_use: { web_search_requests: 0 }, speed: 'fast', inference_geo: 'us' } } };
const text = t => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } });
const DELTA = { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 250, server_tool_use: { web_search_requests: 2 } } };
const NONE = { in: 0, out: 0, cr: 0, cw: 0, cw1h: 0, searches: 0, fast: false, geo: false };
// Gives the bytes to a reader in pieces that end at the given offsets.
function feed(u, bytes, cuts) {
  let at = 0;
  for (const cut of [...cuts, bytes.length]) { u.piece(bytes.subarray(at, cut)); at = cut; }
  return u;
}

test('a stream is read for its model, its input with the cache read and written, and its output once', () => {
  const clock = fakeClock();
  const bytes = Buffer.from(sse([START, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, text('Prices in €: 5 €.'),
    { type: 'content_block_stop', index: 0 }, DELTA, { type: 'message_stop' }], '\r\n'));
  const euro = bytes.indexOf('€'), crlf = bytes.indexOf('\r\n', bytes.indexOf('content_block_start'));
  // Cut inside the first line, inside the bytes of a €, between a \r and its \n, and in many small pieces after it.
  const cuts = [7, Math.floor(bytes.indexOf('cache_creation') + 3), euro + 1, euro + 2, crlf + 1];
  for (let at = crlf + 5; at < bytes.length; at += 13) cuts.push(at);
  const u = feed(createUsage(200, SSE, clock.now), bytes, cuts.sort((a, b) => a - b));
  assert.deepEqual(u.result(), { model: 'claude-opus-5-5', usage: { in: 1200, out: 250, cr: 3000, cw: 500, cw1h: 300, searches: 2, fast: true, geo: true }, whole: true, read: true });
  // The same, in one piece and with plain line ends.
  const one = createUsage(200, 'text/event-stream', clock.now); one.piece(Buffer.from(sse([START, text('x'), DELTA])));
  assert.deepEqual(one.result().usage, { in: 1200, out: 250, cr: 3000, cw: 500, cw1h: 300, searches: 2, fast: true, geo: true });
});

test('message_delta values are totals: two of them are not added up', () => {
  const clock = fakeClock(), u = createUsage(200, SSE, clock.now);
  const start = { type: 'message_start', message: { model: 'claude-sonnet-5-6', usage: { input_tokens: 10, output_tokens: 1 } } };
  u.piece(Buffer.from(sse([start, { type: 'message_delta', usage: { output_tokens: 100 } }, { type: 'message_delta', usage: { input_tokens: 1200, output_tokens: 250, server_tool_use: { web_search_requests: 3 } } },
    { type: 'message_delta', usage: { output_tokens: 240 } }])));      // a smaller value later takes nothing away
  assert.deepEqual(u.result(), { model: 'claude-sonnet-5-6', usage: { ...NONE, in: 1200, out: 250, searches: 3 }, whole: true, read: true });
});

test('a stream cut off before its end counts its input and, as output, a token for every three characters that came or one for every 20 ms since message_start, whichever is more', () => {
  const clock = fakeClock(), u = createUsage(200, SSE, clock.now);
  const start = { type: 'message_start', message: { model: 'claude-fable-5-2', usage: { input_tokens: 900, output_tokens: 2 } } };
  const thinking = { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Let me see.' } };                    // 11 characters
  const json = { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"command": "ls"}' } };          // 17 characters
  const bytes = Buffer.from(sse([start, thinking, json, text('Two €€€')]));                                                             // 7 characters
  const euro = bytes.lastIndexOf('€');
  feed(u, bytes, [euro + 1]);                                   // cut inside the last €: it counts as one character, not three broken ones
  assert.deepEqual(u.result(), { model: 'claude-fable-5-2', usage: { ...NONE, in: 900, out: 12 }, whole: false, read: true });      // ceil(35 / 3)
  // A thinking block whose words are not shown (display omitted) sends nothing for a while, and is billed all the same.
  clock.tick(30000);
  assert.equal(u.result().usage.out, 1500);
  // Never more than an answer can hold.
  clock.tick(5 * 3600e3);
  assert.equal(u.result().usage.out, 128000);
  // What message_start said already counts when it is more.
  const big = createUsage(200, SSE, clock.now); big.piece(Buffer.from(sse([{ type: 'message_start', message: { model: 'm', usage: { input_tokens: 1, output_tokens: 70 } } }])));
  assert.equal(big.result().usage.out, 70);
  // Before message_start no time counts: nothing came yet.
  const early = createUsage(200, SSE, clock.now); early.piece(Buffer.from('event: ping\ndata: {}\n\n')); clock.tick(60000);
  assert.deepEqual(early.result(), { model: null, usage: NONE, whole: false, read: false });
});

test('a line of a megabyte without an end is dropped, and the lines after it are still read', () => {
  const clock = fakeClock(), u = createUsage(200, SSE, clock.now);
  u.piece(Buffer.from('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"'));
  for (let i = 0; i < 12; i++) u.piece(Buffer.from('x'.repeat(100 * 1024)));      // 1.2 MB of one line
  u.piece(Buffer.from('"}}\n\n' + sse([START, text('abc')])));
  // The line counts for nothing: the stream is cut off here, and its output is what message_start said, not 400,000 tokens.
  assert.deepEqual(u.result(), { model: 'claude-opus-5-5', usage: { in: 1200, out: 1, cr: 3000, cw: 500, cw1h: 300, searches: 0, fast: true, geo: true }, whole: false, read: true });
  u.piece(Buffer.from(sse([DELTA])));
  assert.deepEqual(u.result(), { model: 'claude-opus-5-5', usage: { in: 1200, out: 250, cr: 3000, cw: 500, cw1h: 300, searches: 2, fast: true, geo: true }, whole: true, read: true });
  // A line that is no JSON is passed over, and so are the events that do not count.
  const odd = createUsage(200, SSE, clock.now);
  odd.piece(Buffer.from('event: message_start\ndata: {"type":"message_start", NaN}\n\n' + sse([{ type: 'ping' }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'not counted' } }, START, DELTA])));
  assert.equal(odd.result().usage.in, 1200);
});

test('a whole answer is read whole when small, and from its head and tail when large', () => {
  const clock = fakeClock();
  // A tool call whose input holds a key "usage" of its own: in the content, which comes before the usage of the answer.
  const answer = textOf => JSON.stringify({ id: 'msg_2', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [{ type: 'text', text: textOf },
    { type: 'tool_use', id: 'toolu_1', name: 'note', input: { usage: { output_tokens: 777777 } } }], stop_reason: 'tool_use',
    usage: { input_tokens: 2000, cache_read_input_tokens: 100, cache_creation_input_tokens: 0, output_tokens: 321, server_tool_use: { web_search_requests: 1 } } });
  const small = Buffer.from(answer('Short.'));
  const u = feed(createUsage(200, 'application/json; charset=utf-8', clock.now), small, [5, 40, 41]);
  assert.deepEqual(u.result(), { model: 'claude-sonnet-5-6', usage: { ...NONE, in: 2000, out: 321, cr: 100, searches: 1 }, whole: true, read: true });
  // 3 MB, whose text quotes a usage near its end and whose tool call has one: the real usage comes after the content, and wins.
  const large = Buffer.from(answer('word '.repeat(600000) + '"usage":{"output_tokens":999999} and {"usage":{"output_tokens":888888}}'));
  const cuts = []; for (let at = 65536; at < large.length; at += 65536) cuts.push(at);
  const l = feed(createUsage(200, JSON_TYPE, clock.now), large, cuts);
  assert.deepEqual(l.result(), { model: 'claude-sonnet-5-6', usage: { ...NONE, in: 2000, out: 321, cr: 100, searches: 1 }, whole: true, read: true });
  // Nothing readable in it: a token for every three bytes that came.
  const broken = createUsage(200, JSON_TYPE, clock.now); broken.piece(Buffer.from('{"id":"msg_3","content":[{"type":"text","text":"cut off he'));
  assert.deepEqual(broken.result(), { model: null, usage: { ...NONE, out: 20 }, whole: false, read: false });
  const noUsage = createUsage(200, JSON_TYPE, clock.now); noUsage.piece(Buffer.from('{"id":"msg_4","model":"claude-opus-5-5"}'));
  assert.deepEqual(noUsage.result(), { model: null, usage: { ...NONE, out: 14 }, whole: false, read: false });
});

test('an error status, another content type, null, NaN, negative and string numbers count nothing', () => {
  const clock = fakeClock(), whole = JSON.stringify({ model: 'claude-opus-5-5', usage: { input_tokens: 5000, output_tokens: 700 } });
  for (const status of [400, 401, 404, 413, 429, 500, 529, 199, 300, 0, undefined]) {
    const u = createUsage(status, JSON_TYPE, clock.now); u.piece(Buffer.from(whole));
    assert.deepEqual(u.result(), { model: null, usage: NONE, whole: false, read: false }, String(status));
  }
  for (const type of ['text/html', 'text/plain', '', undefined, 'application/jsonx', 'text/event-streamed']) {
    const u = createUsage(200, type, clock.now); u.piece(Buffer.from(whole)); u.piece(Buffer.from(sse([START, DELTA])));
    assert.deepEqual(u.result(), { model: null, usage: NONE, whole: false, read: false }, String(type));
  }
  const bad = { input_tokens: '5000', output_tokens: -3, cache_read_input_tokens: null, cache_creation_input_tokens: {}, cache_creation: { ephemeral_1h_input_tokens: [] },
    server_tool_use: { web_search_requests: 'two' }, speed: 'FAST', inference_geo: 'US' };
  const u = createUsage(200, JSON_TYPE, clock.now); u.piece(Buffer.from(JSON.stringify({ model: 42, usage: bad })));
  assert.deepEqual(u.result(), { model: null, usage: NONE, whole: true, read: true });
  const s = createUsage(200, SSE, clock.now); s.piece(Buffer.from(sse([{ type: 'message_start', message: { model: 'claude-opus-5-5', usage: bad } }, { type: 'message_delta', usage: bad }])));
  assert.deepEqual(s.result(), { model: 'claude-opus-5-5', usage: NONE, whole: true, read: true });
  // A part of a token is rounded, and a number too large to be real counts as the most there can be, so that a sum stays a number.
  const odd = createUsage(200, JSON_TYPE, clock.now); odd.piece(Buffer.from('{"model":"m","usage":{"input_tokens":2.6,"output_tokens":1e300}}'));
  assert.deepEqual(odd.result().usage, { ...NONE, in: 3, out: 1e9 });
});

test('a usage that lists several attempts (a compaction, a declined attempt and its fallback, an advisor) counts all of them, at the most of the table', () => {
  const clock = fakeClock();
  // The top-level numbers cover only the attempt that made the message; the list says what each attempt used, and an
  // attempt may be of another model than the one the answer names.
  const steps = [{ type: 'compaction', input_tokens: 900000, output_tokens: 4000, cache_read_input_tokens: 100 },
    { type: 'message', input_tokens: 20000, output_tokens: 500, cache_creation_input_tokens: 60, cache_creation: { ephemeral_1h_input_tokens: 40 }, server_tool_use: { web_search_requests: 1 } }];
  const usage = { input_tokens: 20000, output_tokens: 500, cache_creation_input_tokens: 60, iterations: steps };
  const all = { ...NONE, in: 920000, out: 4500, cr: 100, cw: 60, cw1h: 40, searches: 1 };
  const j = createUsage(200, JSON_TYPE, clock.now); j.piece(Buffer.from(JSON.stringify({ model: 'claude-opus-5-5', usage })));
  assert.deepEqual(j.result(), { model: null, usage: all, whole: true, read: true }, 'a whole answer: no model, so the most of the table');
  const big = createUsage(200, JSON_TYPE, clock.now);
  big.piece(Buffer.from(JSON.stringify({ model: 'claude-opus-5-5', content: [{ type: 'text', text: 'w'.repeat(40000) }], usage })));
  assert.deepEqual(big.result(), { model: null, usage: all, whole: true, read: true }, 'a large one, read from its tail');
  const s = createUsage(200, SSE, clock.now);
  s.piece(Buffer.from(sse([{ type: 'message_start', message: { model: 'claude-opus-5-5', usage: { input_tokens: 20000, output_tokens: 1 } } }, text('Hi.'),
    { type: 'message_delta', usage: { output_tokens: 500, iterations: steps } }])));
  assert.deepEqual(s.result(), { model: null, usage: all, whole: true, read: true }, 'a stream, whose totals come in its message_delta');
  // A list of one attempt that made the message is the answer itself: its model and its numbers.
  const one = createUsage(200, JSON_TYPE, clock.now);
  one.piece(Buffer.from(JSON.stringify({ model: 'claude-opus-5-5', usage: { input_tokens: 700, output_tokens: 90, iterations: [{ type: 'message', input_tokens: 700, output_tokens: 90 }] } })));
  assert.deepEqual(one.result(), { model: 'claude-opus-5-5', usage: { ...NONE, in: 700, out: 90 }, whole: true, read: true });
  // What is no attempt in the list counts nothing, and never less than the top-level numbers.
  const odd = createUsage(200, JSON_TYPE, clock.now);
  odd.piece(Buffer.from(JSON.stringify({ model: 'claude-opus-5-5', usage: { input_tokens: 700, output_tokens: 90, iterations: [null, 'x', { type: 'fallback_message', input_tokens: -5, output_tokens: '9' }] } })));
  assert.deepEqual(odd.result(), { model: null, usage: { ...NONE, in: 700, out: 90 }, whole: true, read: true });
  const notList = createUsage(200, JSON_TYPE, clock.now);
  notList.piece(Buffer.from(JSON.stringify({ model: 'claude-opus-5-5', usage: { input_tokens: 700, output_tokens: 90, iterations: { type: 'compaction' } } })));
  assert.deepEqual(notList.result(), { model: 'claude-opus-5-5', usage: { ...NONE, in: 700, out: 90 }, whole: true, read: true });
});
