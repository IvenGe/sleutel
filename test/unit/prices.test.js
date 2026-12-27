'use strict';
// What the replies cost (web/app/core/prices.js), checked without a browser: the price of a model, by its version
// first and its family second, the lines a person wrote, input read from and written to a cache, and what a reply and a
// chat cost by those prices. No price comes from the network: only from these lines, the person's lines and a list a
// service already gave the page.
//   node --test test/unit/prices.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'prices.js');
const load = () => import(pathToFileURL(FILE));
const near = (got, want, what) => assert.ok(Math.abs(got - want) < 1e-9, `${what}: ${got} is not ${want}`);
const r = (more = {}) => ({ role: 'assistant', content: [{ type: 'text', text: 'Done.' }], provider: 'anthropic', model: 'claude-sonnet-5', ...more });
const q = text => ({ role: 'user', content: [{ type: 'text', text }] });
const M = { in: 1e6, out: 1e6 };                     // a million tokens in and out: the price itself

test('it loads in Node, imports only the providers, and fetches nothing', async () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.deepEqual([...src.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1]), ['./providers.js']);
  assert.doesNotMatch(src.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n'), /\bfetch\(|XMLHttpRequest|https?:\/\//);
  await load();
});

test('a Claude model is priced by its version first, then by its family', async () => {
  const { priceOf } = await load();
  const p = m => priceOf('anthropic', m).slice(0, 2);
  assert.deepEqual(p('claude-opus-4-6'), [5, 25]);
  assert.deepEqual(p('claude-opus-5-5'), [4, 20]);
  assert.deepEqual(p('claude-opus-5'), [5, 25]);
  assert.deepEqual(p('claude-opus-5-20260101'), [5, 25], 'a dated id of Opus 5');
  assert.deepEqual(p('claude-fable-5-2'), [8, 40]);
  assert.deepEqual(p('claude-fable-5-1'), [10, 50]);
  assert.deepEqual(p('claude-fable-5-20260601'), [10, 50], 'a dated id of Fable 5, not Fable 5.2');
  assert.deepEqual(p('claude-mythos-5-2'), [8, 40]);
  assert.deepEqual(p('claude-mythos-5-1'), [10, 50]);
  assert.deepEqual(p('claude-opus-5-6'), [4, 20], 'Opus 5.6 at the price of Opus 5.5, as the table lists it');
  assert.deepEqual(p('claude-sonnet-5-6'), [2, 10], 'Sonnet 5.6 at the price of Sonnet 5.5, as the table lists it');
  assert.deepEqual(p('claude-sonnet-5-5'), [2, 10]);
  assert.deepEqual(p('claude-sonnet-5'), [2, 10]);
  assert.deepEqual(p('claude-sonnet-4-6'), [3, 15]);
  assert.deepEqual(p('claude-haiku-5-5'), [0.1, 0.5]);
  assert.deepEqual(p('claude-haiku-4-5'), [1, 5]);
  // What reads cached input costs: the third number of the line.
  assert.equal(priceOf('anthropic', 'claude-sonnet-5-5')[3], 0.1);
  assert.equal(priceOf('anthropic', 'claude-sonnet-5')[3], 0.2);
  assert.equal(priceOf('anthropic', 'claude-fable-5-2')[3], 0.2);
  assert.deepEqual(priceOf('anthropic', 'claude-opus-5-5'), [4, 20, 'default', 0.2]);
  assert.deepEqual(priceOf('anthropic', 'claude-opus-5-6'), [4, 20, 'default', 0.2], 'a line of its own: no estimate');
  assert.deepEqual(priceOf('anthropic', 'claude-sonnet-5-6'), [2, 10, 'default', 0.1]);
  // A version without a line of its own is priced by its family, and says it is an estimate.
  assert.deepEqual(priceOf('anthropic', 'claude-sonnet-9'), [3, 15, 'family', 0.3]);
  assert.deepEqual(p('claude-opus-5-7'), [5, 25], 'Opus 5.7 has no line: the family line of Opus, not the line of Opus 5');
  assert.equal(priceOf('anthropic', 'claude-opus-5-7')[2], 'family');
  assert.deepEqual(p('claude-sonnet-5-7'), [3, 15], 'Sonnet 5.7 has no line: the family line of Sonnet, not the line of Sonnet 5');
  // The lines of the other services stay as they were.
  assert.deepEqual(priceOf('gemini', 'gemini-3.8-flash'), [0.83, 4.13, 'default', 0.83]);
  assert.deepEqual(priceOf('openai', 'gpt-6-sol').slice(0, 3), [1.25, 10, 'default']);
  assert.deepEqual(priceOf('openai', 'gpt-6-luna').slice(0, 3), [0.25, 2, 'default']);
  assert.deepEqual(priceOf('deepseek', 'deepseek-v4-pro').slice(0, 3), [0.55, 2.2, 'default']);
});

test('the lines a person wrote win, but a copy of an old default table does not shadow a newer price', async () => {
  const { priceOf, ownLines, OLD_DEFAULT, PRICE_DEFAULT } = await load();
  assert.deepEqual(priceOf('anthropic', 'claude-opus-5-5', 'claude-opus-5-5 = 3 / 15'), [3, 15, 'yours', 0.3]);
  assert.deepEqual(priceOf('anthropic', 'claude-opus-5-5', 'opus = 5 / 25'), [4, 20, 'default', 0.2], 'a line exactly as in the old table');
  assert.deepEqual(priceOf('anthropic', 'claude-opus-5-5', OLD_DEFAULT), [4, 20, 'default', 0.2], 'the whole old table, as the Prices editor used to fill it in');
  // A line of the old table that the person changed is theirs.
  assert.deepEqual(priceOf('anthropic', 'claude-opus-5-5', OLD_DEFAULT.replace('opus = 5 / 25', 'opus = 6 / 30')), [6, 30, 'yours', 0.6]);
  // A name followed by a digit is another model: gpt-5 takes gpt-5.1, not gpt-50.
  assert.deepEqual(priceOf('openai', 'gpt-5.1', 'gpt-5 = 1 / 8').slice(0, 3), [1, 8, 'yours']);
  assert.deepEqual(priceOf('openai', 'gpt-50', 'gpt-5 = 1 / 8').slice(0, 3), [1.25, 10, 'default']);
  // A line of the person's with the default price is the default.
  assert.equal(priceOf('gemini', 'gemini-3.8-flash', 'gemini = 0.83 / 4.13')[2], 'default');
  // Only the person's own lines are kept: the default tables and the comments go.
  assert.equal(ownLines([OLD_DEFAULT, PRICE_DEFAULT, 'kimi = 0.3 / 9', '# a note'].join('\n')), 'kimi = 0.3 / 9');
  assert.equal(ownLines(`  claude-opus-5-5 =  4 / 20 / 0.2 \n${PRICE_DEFAULT}`), '', 'a default line with other spaces');
  assert.equal(ownLines(''), '');
});

// OpenRouter writes the versions of Claude with a dot (anthropic/claude-opus-5.5): such an id takes the line of its
// version, as claude-opus-5-5 does, when the list of the service gives no price for it, and not the line of Opus 5.
test('a Claude id with a dot in its version takes the line of that version', async () => {
  const { priceOf, longPrompt, roughCost } = await load();
  assert.deepEqual(priceOf('openrouter', 'anthropic/claude-opus-5.5'), [4, 20, 'default', 0.2]);
  assert.deepEqual(priceOf('openrouter', 'anthropic/claude-haiku-5.5'), [0.1, 0.5, 'default', 0.01]);
  assert.deepEqual(priceOf('openrouter', 'anthropic/claude-sonnet-5.6').slice(0, 3), [2, 10, 'default']);
  assert.deepEqual(priceOf('openrouter', 'anthropic/claude-opus-5.7').slice(0, 3), [5, 25, 'family'], 'a version without a line: its family, as an estimate');
  assert.deepEqual(priceOf('openrouter', 'anthropic/claude-opus-5').slice(0, 3), [5, 25, 'default']);
  assert.equal(longPrompt('anthropic/claude-haiku-5.5'), 1e5, 'Claude Haiku 5.5 costs more for a long prompt there too');
  assert.equal(roughCost(r({ provider: 'openrouter', model: 'anthropic/claude-haiku-5.5', usage: { in: 2e5, out: 5, top: 2e5 } })), true);
  // A line of the person's names the id as the service writes it, or as Anthropic does: both count.
  assert.deepEqual(priceOf('openrouter', 'anthropic/claude-opus-5.5', 'anthropic/claude-opus-5.5 = 3 / 15').slice(0, 3), [3, 15, 'yours']);
  assert.deepEqual(priceOf('openrouter', 'anthropic/claude-opus-5.5', 'claude-opus-5-5 = 3 / 15').slice(0, 3), [3, 15, 'yours']);
  assert.deepEqual(priceOf('anthropic', 'claude-opus-5-5', 'claude-opus-5.5 = 3 / 15').slice(0, 3), [3, 15, 'yours']);
  // The price the service lists still wins over the default lines, and the dots of other services stay as they are.
  const listed = { openrouter: [{ id: 'anthropic/claude-opus-5.5', price: [4.5, 22] }] };
  assert.deepEqual(priceOf('openrouter', 'anthropic/claude-opus-5.5', '', listed).slice(0, 3), [4.5, 22, 'listed']);
  assert.deepEqual(priceOf('openai', 'gpt-5.1', 'gpt-5 = 1 / 8').slice(0, 3), [1, 8, 'yours']);
  assert.deepEqual(priceOf('gemini', 'gemini-3.8-flash').slice(0, 3), [0.83, 4.13, 'default']);
});

test('cached input: the third number, else a tenth of the input at Anthropic and the input price elsewhere', async () => {
  const { priceOf } = await load();
  assert.equal(priceOf('anthropic', 'claude-x', 'claude-x = 3 / 15 / 0.5')[3], 0.5);
  near(priceOf('anthropic', 'claude-x', 'claude-x = 3 / 15')[3], 0.3, 'Anthropic without a third number');
  assert.equal(priceOf('openai', 'gpt-x', 'gpt-x = 2 / 8')[3], 2, 'OpenAI without a third number');
  assert.equal(priceOf('openai', 'gpt-x', 'gpt-x = 2 / 8 / 0.5')[3], 0.5);
});

test('free, no price set, a guess, and the price a service lists', async () => {
  const { priceOf, PROVIDERS } = { ...(await load()), ...(await import(pathToFileURL(path.join(path.dirname(FILE), 'providers.js')))) };
  assert.deepEqual(priceOf('local', 'local-test-model'), [0, 0, 'free', 0]);
  PROVIDERS['own-test1'] = { id: 'own-test1', name: 'Example AI', format: 'chat', own: true };
  try {
    assert.deepEqual(priceOf('own-test1', 'my-model').slice(0, 3), [0, 0, 'none']);
    assert.deepEqual(priceOf('own-test1', 'my-model', 'my-model = 1 / 2').slice(0, 3), [1, 2, 'yours']);
  } finally { delete PROVIDERS['own-test1']; }
  assert.deepEqual(priceOf('deepseek', 'mystery-1').slice(0, 3), [2, 10, 'guess']);
  const listed = { openrouter: [{ id: 'moonshotai/kimi-k3.1-pro', price: [0.253, 8.8] }] };
  assert.deepEqual(priceOf('openrouter', 'moonshotai/kimi-k3.1-pro', '', listed).slice(0, 3), [0.253, 8.8, 'listed']);
  assert.deepEqual(priceOf('openrouter', 'moonshotai/kimi-k3.1-pro', 'kimi = 0.3 / 9', listed).slice(0, 3), [0.3, 9, 'yours'], 'your lines win over the list');
});

test('what tokens cost: input read from and written to a cache counted apart', async () => {
  const { costOf, knownCost } = await load();
  near(costOf('anthropic', 'claude-sonnet-5-5', { in: 1e6, cr: 8e5, cw: 1e5, out: 1e5 }), (1e5 * 2 + 1e5 * 2 * 1.25 + 8e5 * 0.1 + 1e5 * 10) / 1e6, 'Claude');
  near(costOf('openai', 'gpt-6-sol', { in: 1e6, cr: 4e5, out: 1e5 }), (6e5 * 1.25 + 4e5 * 1.25 + 1e5 * 10) / 1e6, 'OpenAI reads its cache at the input price');
  near(costOf('openai', 'gpt-x', { in: 1e6, cr: 4e5, out: 0 }, 'gpt-x = 2 / 8 / 0.5'), (6e5 * 2 + 4e5 * 0.5) / 1e6, 'a third number of the person');
  // A day record of before, without cr and cw, is input that was not cached.
  near(costOf('anthropic', 'claude-sonnet-5', { in: 1e6, out: 1e6, n: 3 }), 12, 'no cache');
  near(costOf('anthropic', 'claude-sonnet-5', { in: 0, out: 0 }), 0, 'nothing');
  assert.equal(knownCost('deepseek', 'mystery-1', M), null, 'a guess is no price');
  near(knownCost('anthropic', 'claude-sonnet-5', M), 12, 'a known price');
  near(knownCost('local', 'local-test-model', M), 0, 'free');
});

test('what a reply cost: its own tokens and those of its agents, by model', async () => {
  const { replyCost, roughCost } = await load();
  near(replyCost(r({ usage: { in: 1e6, out: 1e5 } })), 3, 'Claude Sonnet 5');
  // Agents on two services, priced by model.
  const agents = { n: 3, in: 3e6, out: 0, away: true, by: { 'openai::gpt-6-sol': { in: 2e6, out: 0, n: 2 }, 'anthropic::claude-haiku-5-5': { in: 1e6, out: 0, n: 1 } } };
  near(replyCost(r({ usage: { in: 1e6, out: 1e5 }, agents })), 3 + 2.5 + 0.1, 'the reply and its agents');
  near(replyCost(r({ agents })), 2.6, 'only the agents: the final answer failed');
  // A reply on this computer whose agents asked a service: what the agents cost.
  near(replyCost(r({ provider: 'local', model: 'local-test-model', usage: { in: 10, out: 5 }, agents: { n: 1, in: 1e6, out: 0, by: { 'openai::gpt-6-sol': { in: 1e6, out: 0, n: 1 } } } })), 1.25, 'local with agents on OpenAI');
  // No price known: a model no line names, agents of a reply of before (no count by model), no tokens at all, all of it
  // on this computer, and a reply of a scheduled task (the server counted it, and the key of the site may have paid).
  assert.equal(replyCost(r({ provider: 'deepseek', model: 'mystery-1', usage: M })), null, 'a guess');
  assert.equal(replyCost(r({ usage: M, agents: { n: 3, in: 30, out: 15 } })), null, 'agents without a count by model');
  assert.equal(replyCost(r()), null, 'no usage');
  assert.equal(replyCost(r({ agents: { n: 0, in: 0, out: 0, by: {} } })), null, 'agents that asked nothing');
  assert.equal(replyCost(r({ provider: 'local', model: 'local-test-model', usage: M })), null, 'on this computer');
  assert.equal(replyCost(r({ provider: 'local', model: 'local-test-model', usage: M, agents: { n: 1, in: 10, out: 5, by: { 'local::local-test-model': { in: 10, out: 5, n: 1 } } } })), null, 'agents on this computer too');
  assert.equal(replyCost(r({ usage: M, task: 'task-1' })), null, 'a scheduled task');
  // Cached input in a reply.
  near(replyCost(r({ usage: { in: 1e6, cr: 9e5, out: 0 } })), (1e5 * 2 + 9e5 * 0.2) / 1e6, 'cached');
  // An estimate: a version priced by its family, or Claude Haiku 5.5 with a request over 100K tokens (dearer there).
  assert.equal(roughCost(r({ usage: M })), false);
  assert.equal(roughCost(r({ model: 'claude-opus-5-7', usage: M })), true, 'priced by its family');
  assert.equal(roughCost(r({ model: 'claude-opus-5-6', usage: M })), false, 'Opus 5.6 has a line of its own');
  assert.equal(roughCost(r({ model: 'claude-haiku-5-5', usage: { in: 3e5, out: 5 } })), false, 'three requests of 100K');
  assert.equal(roughCost(r({ model: 'claude-haiku-5-5', usage: { in: 3e5, out: 5, top: 150000 } })), true, 'one request over 100K');
  assert.equal(roughCost(r({ usage: M, agents: { n: 1, in: 1, out: 1, by: { 'anthropic::claude-sonnet-5-7': { in: 1, out: 1, n: 1 } } } })), true, 'an agent priced by its family');
});

test('what a chat cost: every version, every answer of another model, and its name', async () => {
  const { chatCost } = await load();
  const old = r({ usage: { in: 1e6, out: 1e5 } }), now = r({ usage: { in: 1e6, out: 1e5 }, titleUsage: { provider: 'anthropic', model: 'claude-haiku-5-5', in: 1e6, out: 0 } });
  const chat = { id: 'c1', messages: [q('One'), { ...now, versions: [[old], [now]], vi: 1, compare: [{ id: 'k1', prov: 'anthropic', model: 'claude-haiku-5-5', text: 'Other.', usage: { in: 1e6, out: 0 } }, { id: 'k2', prov: 'deepseek', model: 'mystery-1', text: 'A guess.', usage: M }] },
    q('Two'), r({ usage: M, task: 'task-1' }), q('Three'), r({ provider: 'deepseek', model: 'mystery-1', usage: M })] };
  // Two versions of $3.00, an answer of Claude Haiku 5.5 ($0.10) and the name ($0.10); the task's reply, the guesses left out.
  near(chatCost(chat), 6.2, 'the chat');
  // A version of an edited question, with versions of its own reply in it.
  const deep = { id: 'c2', messages: [{ ...q('One again'), versions: [[q('One'), { ...r({ usage: M }), versions: [[r({ usage: M })], [r({ usage: M })]], vi: 1 }], [q('One again'), r({ usage: M })]], vi: 1 }, r({ usage: M })] };
  near(chatCost(deep), 36, 'three replies in the hidden version, one shown');
  near(chatCost({ id: 'c3', messages: [] }), 0, 'nothing');
  // A reply of before with agents that were not counted by model: its own tokens count, its agents cannot.
  near(chatCost({ id: 'c4', messages: [q('One'), r({ usage: M, agents: { n: 3, in: 30, out: 15 } })] }), 12, 'agents of before');
  // A branch: the messages it copied were paid for in the chat it came from (chat/versions.js branchOf marks them), so
  // only what it asked itself counts, also in an earlier answer of a copied question.
  const copied = { ...r({ usage: M, titleUsage: { provider: 'anthropic', model: 'claude-haiku-5-5', in: 1e6, out: 0 } }), copied: true };
  const branch = { id: 'b1', branchOf: 'c1', messages: [{ ...q('One'), copied: true }, copied, q('Two'), r({ usage: { in: 1e6, out: 0 } })] };
  near(chatCost(branch), 2, 'only the reply asked in the branch');
  near(chatCost({ id: 'b2', messages: [{ ...q('One'), copied: true }, copied] }), 0, 'a branch that asked nothing');
  const retried = { ...r({ usage: { in: 1e6, out: 0 } }), versions: [[copied], [r({ usage: { in: 1e6, out: 0 } })]], vi: 1 };
  near(chatCost({ id: 'b3', messages: [{ ...q('One'), copied: true }, retried] }), 2, 'Retry of a copied reply: the new version counts, the copy not');
});

test('what a chat cost, and whether that is an estimate', async () => {
  const { chatTotal, chatCost } = await load();
  const exact = { id: 'c1', messages: [q('One'), r({ usage: M })] };
  assert.deepEqual(chatTotal(exact), { sum: 12, rough: false });
  assert.equal(chatCost(exact), 12);
  // A reply priced by the family of its model, an agent so priced, an answer to compare with, a hidden version, or a
  // request of Claude Haiku 5.5 over 100K tokens: the total is an estimate.
  const family = r({ model: 'claude-opus-5-7', usage: M });
  assert.equal(chatTotal({ id: 'c2', messages: [q('One'), r({ usage: M }), q('Two'), family] }).rough, true, 'a reply');
  assert.equal(chatTotal({ id: 'c3', messages: [q('One'), r({ usage: M, agents: { n: 1, in: 1, out: 1, by: { 'anthropic::claude-sonnet-5-7': { in: 1, out: 1, n: 1 } } } })] }).rough, true, 'an agent');
  assert.equal(chatTotal({ id: 'c4', messages: [q('One'), r({ usage: M, compare: [{ id: 'k', prov: 'anthropic', model: 'claude-sonnet-9', text: 'x', usage: M }] })] }).rough, true, 'an answer to compare with');
  assert.equal(chatTotal({ id: 'c5', messages: [q('One'), { ...r({ usage: M }), versions: [[family], [r({ usage: M })]], vi: 1 }] }).rough, true, 'a hidden version');
  assert.equal(chatTotal({ id: 'c6', messages: [q('One'), r({ model: 'claude-haiku-5-5', usage: { in: 2e5, out: 5, top: 2e5 } })] }).rough, true, 'a long prompt');
  // What is left out of the total does not make it an estimate: a reply of a scheduled task, a copy in a branch, a guess.
  assert.equal(chatTotal({ id: 'c7', messages: [q('One'), r({ usage: M }), q('Two'), { ...family, task: 't1' }, q('Three'), { ...family, copied: true }] }).rough, false);
  assert.deepEqual(chatTotal({ id: 'c8', messages: [] }), { sum: 0, rough: false });
});

test('which models cost more for a long prompt', async () => {
  const { longPrompt } = await load();
  assert.equal(longPrompt('claude-haiku-5-5'), 1e5);
  assert.equal(longPrompt('claude-haiku-5-5-20261101'), 1e5);
  assert.equal(longPrompt('claude-sonnet-5'), 0);
  assert.equal(longPrompt(''), 0);
});

test('how a price is written', async () => {
  const { money, priceText } = await load();
  assert.equal(priceText(0.0004), 'under $0.001');
  assert.equal(priceText(0), 'under $0.001');
  assert.equal(priceText(0.0123), '$0.012');
  assert.equal(priceText(0.0123, true), 'about $0.012');
  assert.equal(priceText(3), '$3.00');
  assert.equal(priceText(0.0004, true), 'under $0.001');
  assert.deepEqual([money(0), money(0.5), money(0.999), money(12), money(154.4)], ['$0.000', '$0.50', '$1.00', '$12.00', '$154']);
});
