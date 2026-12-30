'use strict';
// Asking a model service (lib/models.js): the three request formats, which service speaks which, and the keys,
// with a made-up fetch that remembers what it was sent and answers what the test tells it to.
const test = require('node:test');
const assert = require('node:assert/strict');
const createModels = require('../../lib/models');
const { FORMATS, formatOf } = createModels;

const BASES = { anthropic: 'https://anthropic.test/v1', openai: 'https://openai.test/v1', deepseek: 'https://deepseek.test' };
// answer: what the service sends back as JSON, or a function that gives { ok, status, json }.
function setup(answer = {}, { siteKeys = { anthropic: 'site-key' }, bases = BASES } = {}) {
  const sent = [];
  const fetch = async (url, options) => {
    sent.push({ url, method: options.method, headers: options.headers, body: JSON.parse(options.body), signal: options.signal });
    return typeof answer === 'function' ? answer(url, options) : { ok: true, status: 200, json: async () => answer };
  };
  return { sent, models: createModels({ fetch, bases, siteKeys }) };
}
const q = { base: 'https://x.test/v1', key: 'k-1', model: 'm-1', system: 'Be brief.', prompt: 'What is new?', web: false };

test('every format takes the same question and gives an address, headers and a body', () => {
  for (const [name, format] of Object.entries(FORMATS)) for (const web of [false, true]) {
    const r = format.request({ ...q, web });
    assert.deepEqual(Object.keys(r), ['url', 'headers', 'body'], name);
    assert.ok(r.url.startsWith('https://x.test/v1/'), name);
    assert.equal(r.headers['content-type'], 'application/json', name);
    assert.equal(r.body.model, 'm-1', name);
    assert.ok(JSON.stringify(r.headers).includes('k-1'), name);
  }
});

test('every format reads an answer into text, usage and sources, also an empty answer', () => {
  for (const [name, format] of Object.entries(FORMATS)) {
    assert.deepEqual(format.answer({}), { text: '', usage: { in: 0, out: 0 }, sources: [] }, name);
  }
});

test('messages: the request as Anthropic wants it, with web search only when asked', () => {
  assert.deepEqual(FORMATS.messages.request(q), { url: 'https://x.test/v1/messages', headers: { 'content-type': 'application/json', 'x-api-key': 'k-1', 'anthropic-version': '2023-06-01' },
    body: { model: 'm-1', max_tokens: 8000, system: 'Be brief.', messages: [{ role: 'user', content: 'What is new?' }] } });
  assert.deepEqual(FORMATS.messages.request({ ...q, web: true }).body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }]);
  assert.equal(FORMATS.messages.request({ ...q, system: '' }).body.system, undefined);
});

test('messages: the text parts are joined, sources come from the citations, each address once', () => {
  const j = { content: [{ type: 'text', text: 'One. ', citations: [{ url: 'https://a.example', title: 'A' }, { url: 'https://b.example' }] }, { type: 'tool_use', name: 'web_search' },
    { type: 'text', text: 'Two.', citations: [{ url: 'https://a.example', title: 'A again' }, { title: 'no address' }] }], usage: { input_tokens: 12, output_tokens: 34 } };
  assert.deepEqual(FORMATS.messages.answer(j), { text: 'One. Two.', usage: { in: 12, out: 34 }, sources: [{ url: 'https://a.example', title: 'A' }, { url: 'https://b.example', title: 'https://b.example' }] });
});

test('responses: the request as OpenAI wants it for a search on the web', () => {
  assert.deepEqual(FORMATS.responses.request(q), { url: 'https://x.test/v1/responses', headers: { 'content-type': 'application/json', authorization: 'Bearer k-1' },
    body: { model: 'm-1', instructions: 'Be brief.', input: 'What is new?', tools: [{ type: 'web_search' }] } });
  assert.equal(FORMATS.responses.request({ ...q, system: '' }).body.instructions, undefined);
});

test('responses: only the text of messages counts, sources come from the notes on it', () => {
  const j = { output: [{ type: 'web_search_call' }, { type: 'message', content: [{ type: 'output_text', text: 'Found: ', annotations: [{ url: 'https://a.example', title: 'A' }, { url: 'https://a.example' }] },
    { type: 'refusal', text: 'no' }, { type: 'output_text', text: 'this.', annotations: [{ url: 'https://c.example' }] }] }, { type: 'message' }], usage: { input_tokens: 5, output_tokens: 6 } };
  assert.deepEqual(FORMATS.responses.answer(j), { text: 'Found: this.', usage: { in: 5, out: 6 }, sources: [{ url: 'https://a.example', title: 'A' }, { url: 'https://c.example', title: 'https://c.example' }] });
});

test('chat: the request that nearly every service understands, with the system text as a first message', () => {
  assert.deepEqual(FORMATS.chat.request(q), { url: 'https://x.test/v1/chat/completions', headers: { 'content-type': 'application/json', authorization: 'Bearer k-1' },
    body: { model: 'm-1', messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'What is new?' }] } });
  assert.deepEqual(FORMATS.chat.request({ ...q, system: '', web: true }).body, { model: 'm-1', messages: [{ role: 'user', content: 'What is new?' }] });      // no web search in this format
});

test('chat: the first choice is the answer, without what the model thought out loud', () => {
  const j = { choices: [{ message: { content: '<think>Let me see.\nHm.</think>\n\nThe answer.<think>more</think> Really.' } }, { message: { content: 'second' } }], usage: { prompt_tokens: 7, completion_tokens: 8 } };
  assert.deepEqual(FORMATS.chat.answer(j), { text: 'The answer.Really.', usage: { in: 7, out: 8 }, sources: [] });
  assert.equal(FORMATS.chat.answer({ choices: [{ message: { content: null } }] }).text, '');
});

test('which service speaks which format', () => {
  assert.equal(formatOf('anthropic', false), FORMATS.messages); assert.equal(formatOf('anthropic', true), FORMATS.messages);
  assert.equal(formatOf('openai', false), FORMATS.chat); assert.equal(formatOf('openai', true), FORMATS.responses);
  assert.equal(formatOf('deepseek', false), FORMATS.chat); assert.equal(formatOf('deepseek', true), FORMATS.chat);
  assert.equal(formatOf('a-new-service', true), FORMATS.chat);
  assert.equal(formatOf('constructor', true), FORMATS.chat);       // a name every object has does not count as a service
});

test('ask sends the question to the address of the service, in its format, with the key of the user', async () => {
  const { sent, models } = setup({ content: [{ type: 'text', text: 'Hello.' }], usage: { input_tokens: 1, output_tokens: 2 } });
  const r = await models.ask({ anthropic: 'user-key' }, 'anthropic', 'claude-x', 'Sys', 'Hi', true);
  assert.deepEqual(r, { text: 'Hello.', usage: { in: 1, out: 2 }, sources: [] });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://anthropic.test/v1/messages'); assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].headers['x-api-key'], 'user-key');
  assert.deepEqual(sent[0].body, { model: 'claude-x', max_tokens: 8000, system: 'Sys', messages: [{ role: 'user', content: 'Hi' }], tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }] });
  assert.ok(sent[0].signal instanceof AbortSignal);
});

test('ask: OpenAI gets the responses format with web search and chat completions without', async () => {
  const { sent, models } = setup({});
  await models.ask({ openai: 'k' }, 'openai', 'gpt-x', '', 'Hi', true);
  await models.ask({ openai: 'k' }, 'openai', 'gpt-x', '', 'Hi', false);
  await models.ask({ deepseek: 'k' }, 'deepseek', 'deep-x', '', 'Hi', true);
  assert.deepEqual(sent.map(s => s.url), ['https://openai.test/v1/responses', 'https://openai.test/v1/chat/completions', 'https://deepseek.test/chat/completions']);
});

test('ask: the key of the site is used when the user saved none, and only for the service it is for', async () => {
  const { sent, models } = setup({});
  await models.ask({}, 'anthropic', 'm', '', 'Hi', false);
  await models.ask(null, 'anthropic', 'm', '', 'Hi', false);
  await models.ask({ anthropic: '' }, 'anthropic', 'm', '', 'Hi', false);
  assert.deepEqual(sent.map(s => s.headers['x-api-key']), ['site-key', 'site-key', 'site-key']);
  await assert.rejects(models.ask({}, 'openai', 'm', '', 'Hi', false), { message: 'No openai API key saved in Sleutel.' });
  await assert.rejects(models.ask({ anthropic: 'k' }, 'deepseek', 'm', '', 'Hi', false), { message: 'No deepseek API key saved in Sleutel.' });
  assert.equal(sent.length, 3);
});

test('ask: an answer that the key of the site paid for says so; one that the user paid for does not', async () => {
  const { models } = setup({ content: [{ type: 'text', text: 'Hello' }], usage: { input_tokens: 3, output_tokens: 4 } });
  assert.deepEqual(await models.ask({}, 'anthropic', 'm', '', 'Hi', false), { text: 'Hello', usage: { in: 3, out: 4 }, sources: [], site: true });
  assert.deepEqual(await models.ask({ anthropic: 'my-own-key' }, 'anthropic', 'm', '', 'Hi', false), { text: 'Hello', usage: { in: 3, out: 4 }, sources: [] });
});

test('ask: without any key nothing is sent', async () => {
  const { sent, models } = setup({}, { siteKeys: { anthropic: undefined } });
  await assert.rejects(models.ask({}, 'anthropic', 'm', '', 'Hi', false), { message: 'No anthropic API key saved in Sleutel.' });
  assert.equal(sent.length, 0);
});

test('ask: a service without an address cannot be asked, whatever key there is', async () => {
  const { sent, models } = setup({});
  await assert.rejects(models.ask({ mistral: 'k' }, 'mistral', 'm', '', 'Hi', false), { message: 'This service cannot run scheduled tasks.' });
  await assert.rejects(models.ask({}, 'mistral', 'm', '', 'Hi', false), { message: 'No mistral API key saved in Sleutel.' });      // the key is looked at first
  assert.equal(sent.length, 0);
});

test('ask: a service that says no gives its own reason, or a sentence with the number of the error when it gave none', async () => {
  const no = (status, j) => () => ({ ok: false, status, json: async () => { if (j === undefined) throw new Error('not json'); return j; } });
  const refused = (status, j) => assert.rejects(setup(no(status, j)).models.ask({ openai: 'k' }, 'openai', 'm', '', 'Hi', false), e => { said.push(e.message); return e.constructor === Error; }), said = [];
  await refused(401, { error: { message: 'Invalid API key.' } });
  await refused(404, { error: 'model "m" not found' });                 // the reason as a text: what programs that speak for a model send
  await refused(529, { error: {} });
  await refused(502);                                                   // no JSON at all: the page of a gateway
  await refused(500, null);                                             // JSON that is no object
  await refused(500, { error: { message: { code: 7 } } });              // a reason that is no text
  await refused(503, ['busy']);
  const none = n => `The openai service answered with error ${n} and gave no reason.`;
  // A 404 is a model the service does not know (or a wrong address): the task's editor is where it is put right, and
  // the service's own words go to the log (the test after the next ones).
  assert.deepEqual(said, ['Invalid API key.', 'The openai service does not know the model “m”. Pick another model in the task\'s editor.', none(529), none(502), none(500), none(500), none(503)]);
});

test('ask: an answer that cannot be read is a failure in words for the user, not an empty answer and not the words of this program', async () => {
  const unreadable = { message: 'The openai service gave an answer that could not be read.' };
  const garbled = json => setup(() => ({ ok: true, status: 200, json })).models.ask({ openai: 'k' }, 'openai', 'm', '', 'Hi', false);
  await assert.rejects(garbled(async () => { throw new Error('not json'); }), unreadable);                                 // it used to count as an empty answer: "done", with nothing to show
  for (const j of [null, 'Bad gateway', 5, ['a']]) await assert.rejects(garbled(async () => j), unreadable);              // null used to say "Cannot read properties of null (reading 'choices')"
  await assert.rejects(garbled(async () => ({ choices: [{ message: { content: [{ type: 'text', text: 'In parts.' }] } }] })), unreadable);      // an object, with a part of the wrong kind
  await assert.rejects(setup({ content: 'Just a text.' }).models.ask({ anthropic: 'k' }, 'anthropic', 'm', '', 'Hi', false), { message: 'The anthropic service gave an answer that could not be read.' });
  await assert.rejects(setup({ output: 'Just a text.' }).models.ask({ openai: 'k' }, 'openai', 'm', '', 'Hi', true), unreadable);
  // an answer that is an object with nothing in it is what it was: a model that said nothing
  assert.deepEqual(await garbled(async () => ({})), { text: '', usage: { in: 0, out: 0 }, sources: [] });
});

test('ask: why an answer could not be read is written down in the log, for whoever runs the server; the user gets the sentence', async () => {
  const logged = [], fetch = j => async () => ({ ok: true, status: 200, json: async () => j });
  const ask = (j, service = 'openai') => createModels({ fetch: fetch(j), bases: BASES, siteKeys: {}, log: (...a) => logged.push(a.join(' ')) }).ask({ [service]: 'k' }, service, 'm', '', 'Hi', false);
  await assert.rejects(ask({ choices: [{ message: { content: [{ type: 'text', text: 'In parts.' }] } }] }), { message: 'The openai service gave an answer that could not be read.' });
  await assert.rejects(ask('Bad gateway', 'anthropic'), { message: 'The anthropic service gave an answer that could not be read.' });
  assert.equal(logged.length, 2); assert.match(logged[0], /openai.*replace is not a function/); assert.match(logged[1], /anthropic.*no JSON object/);
  await ask({ choices: [{ message: { content: 'Fine.' } }] }); assert.equal(logged.length, 2);      // an answer that can be read is no failure
});

test('ask: a service that cannot be reached says so in words for the user, not in those of the network', async () => {
  const { models } = setup(() => { throw new TypeError('fetch failed'); });
  await assert.rejects(models.ask({ openai: 'k' }, 'openai', 'm', '', 'Hi', false), { message: 'The openai service could not be reached.' });
});

test('ask: a service that takes too long is cut off, and says so in words for the user', async () => {
  const sent = [];
  const fetch = (url, options) => new Promise((resolve, reject) => { sent.push(url); options.signal.addEventListener('abort', () => reject(new Error('This operation was aborted'))); });
  const models = createModels({ fetch, bases: BASES, siteKeys: {}, timeoutMs: 20 });
  await assert.rejects(models.ask({ openai: 'k' }, 'openai', 'm', '', 'Hi', false), { message: 'The model took too long to answer.' });
  assert.equal(sent.length, 1);
});

test('ask: an answer that is cut off while it comes in is a failure, not an empty answer', async () => {
  // The service answered in time, and the time was up while the answer itself was still being read.
  const fetch = async (url, options) => ({ ok: true, status: 200, json: () => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('This operation was aborted')))) });
  const models = createModels({ fetch, bases: BASES, siteKeys: {}, timeoutMs: 20 });
  await assert.rejects(models.ask({ openai: 'k' }, 'openai', 'm', '', 'Hi', false), { message: 'The model took too long to answer.' });
});

test('the services a task may use are the ones that have an address', () => {
  assert.deepEqual(setup().models.services, ['anthropic', 'openai', 'deepseek']);
  assert.deepEqual(setup({}, { bases: { ...BASES, mistral: 'https://mistral.test/v1' } }).models.services, ['anthropic', 'openai', 'deepseek', 'mistral']);
});

test('a new service that speaks chat completions needs only an address', async () => {
  const { sent, models } = setup({ choices: [{ message: { content: 'Bonjour.' } }] }, { bases: { ...BASES, mistral: 'https://mistral.test/v1' } });
  assert.equal((await models.ask({ mistral: 'k' }, 'mistral', 'm', '', 'Hi', true)).text, 'Bonjour.');
  assert.equal(sent[0].url, 'https://mistral.test/v1/chat/completions');
});

test('ask: a service that does not know the model says so, with its name', async () => {
  const logged = [], gone = j => async () => ({ ok: false, status: 404, json: async () => j });
  const ask = (j, model = 'gpt-gone') => createModels({ fetch: gone(j), bases: BASES, siteKeys: {}, log: (...a) => logged.push(a.join(' ')) }).ask({ openai: 'k' }, 'openai', model, '', 'Hi', false);
  await assert.rejects(ask({ error: { message: 'The model `gpt-gone` does not exist or you do not have access to it.' } }),
    e => { assert.equal(e.message, 'The openai service does not know the model “gpt-gone”. Pick another model in the task\'s editor.'); assert.equal(e.status, 404); return true; });
  assert.equal(logged.length, 1); assert.match(logged[0], /openai.*gpt-gone.*does not exist or you do not have access to it/);      // for whoever runs the server: a wrong address also answers 404
  await assert.rejects(ask(null, 'gpt-other'), { message: 'The openai service does not know the model “gpt-other”. Pick another model in the task\'s editor.', status: 404 });
  assert.equal(logged.length, 2); assert.match(logged[1], /openai.*gpt-other/);
});

test('ask: a failure carries what a task needs to know of it: the number of the error, a time-out, or a service that could not be reached', async () => {
  const facts = e => ({ status: e.status, timedOut: e.timedOut, unreachable: e.unreachable }), none = { status: undefined, timedOut: undefined, unreachable: undefined };
  const failed = (asked, want) => assert.rejects(asked, e => { assert.deepEqual(facts(e), want, e.message); return true; });
  const ask = models => models.ask({ openai: 'k' }, 'openai', 'm', '', 'Hi', false);
  const no = status => () => ({ ok: false, status, json: async () => ({ error: { message: 'No.' } }) });
  for (const status of [400, 401, 403, 404, 429, 500, 503, 529]) await failed(ask(setup(no(status)).models), { ...none, status });
  const hang = (url, options) => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('This operation was aborted'))));
  await failed(ask(createModels({ fetch: hang, bases: BASES, siteKeys: {}, timeoutMs: 20 })), { ...none, timedOut: true });
  const slowBody = async (url, options) => ({ ok: true, status: 200, json: () => hang(url, options) });      // in time, and the time was up while the answer came in
  await failed(ask(createModels({ fetch: slowBody, bases: BASES, siteKeys: {}, timeoutMs: 20 })), { ...none, timedOut: true });
  await failed(ask(setup(() => { throw new TypeError('fetch failed'); }).models), { ...none, unreachable: true });
  // What asking again would not change: an answer that cannot be read, no key, a service without an address.
  await failed(ask(setup(() => ({ ok: true, status: 200, json: async () => 'Bad gateway' })).models), none);
  await failed(setup().models.ask({}, 'openai', 'm', '', 'Hi', false), none);
  await failed(ask(setup({}, { bases: { anthropic: BASES.anthropic } }).models), none);
});

test('an answer of Claude that searched the web says how many searches', async () => {
  const content = [{ type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'news' } }, { type: 'text', text: 'Found.' }];
  assert.deepEqual(FORMATS.messages.answer({ content, usage: { input_tokens: 10, output_tokens: 5, server_tool_use: { web_search_requests: 3 } } }).usage, { in: 10, out: 5, searches: 3 });
  // None, or what is no count: the usage stays as it was, so that what reads it sees nothing new.
  for (const tool of [{ web_search_requests: 0 }, {}, { web_search_requests: '2' }, { web_search_requests: -1 }, null]) {
    assert.deepEqual(FORMATS.messages.answer({ content, usage: { input_tokens: 10, output_tokens: 5, server_tool_use: tool } }).usage, { in: 10, out: 5 }, JSON.stringify(tool));
  }
  const { models } = setup({ content, usage: { input_tokens: 7, output_tokens: 2, server_tool_use: { web_search_requests: 1 } } });
  assert.deepEqual((await models.ask({}, 'anthropic', 'claude-sonnet-5', '', 'search: news', true)).usage, { in: 7, out: 2, searches: 1 });
});
