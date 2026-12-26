'use strict';
// A refusal of a service because the request is longer than the model's context window (web/app/chat/too-long.js),
// checked without a browser: which refusals may be one, read from what each kind of service gives in a form meant for
// programs (never from the words of its message), and how much smaller the next request is made from a count.
//   node --test test/unit/too-long.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'chat', 'too-long.js');
const load = () => import(pathToFileURL(FILE));
// An error body as Anthropic writes one, and as OpenAI and the services in its format write one.
const claude = (type, message) => ({ type: 'error', error: { type, message } });
const openai = (code, message, type = 'invalid_request_error', param = null) => ({ error: { message, type, param, code } });

test('Claude: a 400 invalid_request_error may be a request too long for the model, and a count decides', async () => {
  const { tooLongOf } = await load();
  // The words of the refusal as Anthropic writes them, and other words: the page never reads them for a length.
  assert.equal(tooLongOf('anthropic', 400, claude('invalid_request_error', 'prompt is too long: 1052447 tokens > 1000000 maximum')), 'count');
  assert.equal(tooLongOf('anthropic', 400, claude('invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')), 'count');
  assert.equal(tooLongOf('anthropic', 400, claude('invalid_request_error', '')), 'count');
  // A 400 the road of the simpler forms of a request takes (its words name a parameter): not this.
  for (const message of ['output_config.effort: Extra inputs are not permitted', 'thinking.type: Input should be \'enabled\' or \'disabled\'',
    'max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens for claude-haiku-4-5', 'adaptive thinking is not supported on this model',
    'Unrecognized request argument supplied: output_config', 'reasoning effort is unknown for this model', 'invalid summary setting'])
    assert.equal(tooLongOf('anthropic', 400, claude('invalid_request_error', message)), '', message);
  // Any other kind of error or status.
  assert.equal(tooLongOf('anthropic', 413, claude('request_too_large', 'Request exceeds the maximum allowed number of bytes.')), '');
  assert.equal(tooLongOf('anthropic', 429, claude('rate_limit_error', 'Number of request tokens has exceeded your per-minute rate limit')), '');
  assert.equal(tooLongOf('anthropic', 529, claude('overloaded_error', 'Overloaded')), '');
  assert.equal(tooLongOf('anthropic', 401, claude('authentication_error', 'invalid x-api-key')), '');
  assert.equal(tooLongOf('anthropic', 400, claude('api_error', 'prompt is too long: 1052447 tokens > 1000000 maximum')), '');
  assert.equal(tooLongOf('anthropic', 500, claude('api_error', 'Internal server error')), '');
  // The code another kind of service gives is not Claude's form.
  assert.equal(tooLongOf('anthropic', 400, { error: { message: 'This model\'s maximum context length is 128000 tokens.', code: 'context_length_exceeded' } }), '');
  // No body, or one that is no error.
  for (const body of [null, undefined, '', 'not json', [], {}, { error: 'prompt is too long' }, { error: null }]) assert.equal(tooLongOf('anthropic', 400, body), '', JSON.stringify(body));
});

test('OpenAI and the chat-completions kinds: only error.code context_length_exceeded', async () => {
  const { tooLongOf } = await load();
  for (const kind of ['chat', 'responses']) {
    assert.equal(tooLongOf(kind, 400, openai('context_length_exceeded', 'This model\'s maximum context length is 128000 tokens. However, your messages resulted in 150000 tokens.', 'invalid_request_error', 'messages')), 'half', kind);
    assert.equal(tooLongOf(kind, 400, openai('context_length_exceeded', 'Your input exceeds the context window of this model.', 'invalid_request_error', 'input')), 'half', kind);
    // The words alone say nothing: without the code nothing changes (DeepSeek writes the same words with another code).
    assert.equal(tooLongOf(kind, 400, openai('invalid_request_error', 'This model\'s maximum context length is 65536 tokens. However, you requested 70000 tokens.')), '', kind);
    assert.equal(tooLongOf(kind, 400, openai(null, 'This model\'s maximum context length is 65536 tokens.')), '', kind);
    // A 400 for a parameter, and the other statuses.
    assert.equal(tooLongOf(kind, 400, openai('unsupported_parameter', 'Unsupported parameter: \'reasoning_effort\' is not supported with this model.', 'invalid_request_error', 'reasoning_effort')), '', kind);
    assert.equal(tooLongOf(kind, 413, openai('context_length_exceeded', 'Request too large')), '', kind);
    assert.equal(tooLongOf(kind, 429, openai('rate_limit_exceeded', 'Rate limit reached for requests')), '', kind);
    assert.equal(tooLongOf(kind, 429, openai('insufficient_quota', 'You exceeded your current quota')), '', kind);
    assert.equal(tooLongOf(kind, 401, openai('invalid_api_key', 'Incorrect API key provided')), '', kind);
    assert.equal(tooLongOf(kind, 503, openai(null, 'The server is overloaded')), '', kind);
    // Claude's form is not theirs.
    assert.equal(tooLongOf(kind, 400, claude('invalid_request_error', 'prompt is too long: 1052447 tokens > 1000000 maximum')), '', kind);
    // Gemini at its OpenAI address answers some errors as a list of one, with a number for a code.
    assert.equal(tooLongOf(kind, 400, [{ error: { code: 400, message: 'The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).', status: 'INVALID_ARGUMENT' } }]), '', kind);
    assert.equal(tooLongOf(kind, 400, [openai('context_length_exceeded', 'too long')]), 'half', kind);
    for (const body of [null, undefined, 'context_length_exceeded', {}, { error: { code: 'context_length_exceeded ' } }]) assert.equal(tooLongOf(kind, 400, body), '', `${kind} ${JSON.stringify(body)}`);
  }
  // A kind that is none of the three.
  assert.equal(tooLongOf('other', 400, openai('context_length_exceeded', 'too long')), '');
});

test('the new size from a count: what went, times the window over the count, with a tenth to spare', async () => {
  const { smallerFor } = await load();
  assert.equal(smallerFor(100000, 1500000, 1000000), 60000);
  assert.equal(smallerFor(250000, 200001, 200000), 224998);
  assert.equal(smallerFor(31000, 2000000, 1000000), 13950);
  // Within the window (or exactly at it): the refusal was about something else, and nothing is made smaller.
  assert.equal(smallerFor(100000, 900000, 1000000), 0);
  assert.equal(smallerFor(100000, 1000000, 1000000), 0);
  // What is not known: no window, no count, nothing that went.
  for (const [size, tokens, most] of [[100000, 1500000, 0], [100000, 1500000, undefined], [100000, null, 1000000], [100000, undefined, 1000000], [0, 1500000, 1000000],
    [100000, NaN, 1000000], [100000, '1500000', 1000000], [100000, 1500000, '1000000'], [-5, 1500000, 1000000]])
    assert.equal(smallerFor(size, tokens, most), 0, JSON.stringify([size, tokens, most]));
});

test('count_tokens is asked with the model, the instructions, the messages and the tools of the refused body, and nothing else', async () => {
  const { countBody } = await load();
  const system = [{ type: 'text', text: 'Be brief.', cache_control: { type: 'ephemeral' } }];
  const messages = [{ role: 'user', content: [{ type: 'text', text: 'Hello', cache_control: { type: 'ephemeral' } }] }];
  const tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }, { type: 'mcp_toolset', mcp_server_name: 'github' }, { name: 'run_command', description: 'Run', input_schema: { type: 'object' } }];
  const mcp = [{ type: 'url', url: 'https://mcp.example.com/mcp', name: 'github' }];
  const refused = { model: 'claude-sonnet-5', stream: true, max_tokens: 14192, thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'medium' }, system, messages, tools, mcp_servers: mcp };
  const got = countBody(refused);
  assert.deepEqual(got, { model: 'claude-sonnet-5', system, messages, tools, mcp_servers: mcp });
  assert.equal(got.messages, messages, 'the messages as they went, masked as they went');
  // The servers of the connectors go along only with the toolset that names them: without it count_tokens does not know it.
  assert.deepEqual(countBody({ model: 'claude-haiku-5-5', stream: true, max_tokens: 8192, messages }), { model: 'claude-haiku-5-5', messages });
  assert.deepEqual(countBody({ model: 'm', messages, system: [], tools: [] }), { model: 'm', messages });
});

test('the road of the simpler forms of a request keeps its words', async () => {
  const { VARIANT } = await load();
  assert.equal(String(VARIANT), '/effort|think|reason|output_config|max_tokens|param|support|unknown|unrecognized|extra|invalid|summary/i');
});

test('it loads in Node and imports nothing', () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /^\s*import\b/m);
  assert.doesNotMatch(src, /\b(document|window|localStorage)\.|\bfetch\(/);
});
