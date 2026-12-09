'use strict';
// The services besides the three with a key field, checked without a browser: what core/providers.js makes of the
// models Gemini and OpenRouter list and of an address a person types, the services they add by it, and what
// features/findable.js knows about model servers, addresses on this computer and agent programs.
//   node --test test/unit/*.test.js
// test/ui/services.test.js checks the same in the page, against the pretend services of test/mock/server.js.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), { pathToFileURL } = require('url');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const load = file => import(pathToFileURL(path.join(APP, file)));

test('an address as it is typed becomes the address of a service', async () => {
  const { addressOf } = await load('core/providers.js');
  const cases = {
    'localhost:11434': 'http://localhost:11434/v1',                       // this computer and the local network: http
    'http://localhost:11434/v1/': 'http://localhost:11434/v1',
    '127.0.0.1:1234': 'http://127.0.0.1:1234/v1',
    '192.168.1.20:8080/v1': 'http://192.168.1.20:8080/v1',
    'gpu-box:8000': 'http://gpu-box:8000/v1',
    'studio.local:1234': 'http://studio.local:1234/v1',
    'api.together.xyz/v1': 'https://api.together.xyz/v1',                 // the rest: https
    'HTTPS://API.Example.com': 'https://api.example.com/v1',
    'https://openrouter.ai/api/v1': 'https://openrouter.ai/api/v1',
    'https://api.example.com/v1/chat/completions': 'https://api.example.com/v1',   // copied along from the documentation
    'https://api.example.com/v1/models': 'https://api.example.com/v1',
    '  http://10.0.0.5:5000/v1//  ': 'http://10.0.0.5:5000/v1',
  };
  for (const [typed, want] of Object.entries(cases)) {
    assert.equal(addressOf(typed), want, typed);
    assert.equal(addressOf(want), want, `${want} stays as it is`);
  }
  // A key or a password goes in its own field, and only the web is spoken to.
  for (const typed of ['', '   ', 'https://x.test/v1?key=sk-1', 'https://me:pw@x.test/v1', 'https://x.test/v1#top', 'ftp://x.test', 'file:///etc/passwd', 'javascript:alert(1)', 'http://'])
    assert.equal(addressOf(typed), '', JSON.stringify(typed));
});

test('the services a person added join the providers, and leave them again', async () => {
  const { setOwnServices, PROVIDERS, PIDS, ALL } = await load('core/providers.js');
  const builtIn = PIDS.slice(), pids = PIDS, all = ALL;
  assert.deepEqual(builtIn, ['anthropic', 'openai', 'deepseek', 'gemini', 'openrouter']);
  setOwnServices([
    { id: 'own-abc123', name: '  My server  ', base: 'http://gpu-box:8000/v1' },
    { id: 'own-def456', name: '', base: 'https://api.example.com/v1' },
    { id: 'own-abc123', name: 'The same id again', base: 'https://other.test/v1' },   // the first one counts
    { id: 'anthropic', name: 'Not an added one', base: 'https://evil.test/v1' },        // not an id of an added service
    { id: 'own-ghi789', name: 'Base as typed', base: 'https://x.test/v1/' },             // not an address as addressOf makes it
    { id: 'own-jkl012', name: 'A key in it', base: 'https://x.test/v1?key=1' },
    null, 'own-mno345',
  ]);
  assert.equal(PIDS, pids, 'the same array, so that every module that imported it sees the change');
  assert.equal(ALL, all);
  assert.deepEqual(PIDS, [...builtIn, 'own-abc123', 'own-def456']);
  assert.deepEqual(ALL, [...builtIn, 'own-abc123', 'own-def456', 'local']);
  const mine = PROVIDERS['own-abc123'];
  assert.equal(mine.name, 'My server');
  assert.equal(PROVIDERS['own-def456'].name, 'api.example.com', 'without a name it is called by its host');
  assert.deepEqual([mine.base, mine.host, mine.format, mine.own, mine.extra], ['http://gpu-box:8000/v1', 'gpu-box:8000', 'chat', true, true]);
  assert.equal(PROVIDERS.anthropic.base, 'https://api.anthropic.com/v1', 'a built-in service is never replaced');
  assert.deepEqual(mine.headers('sk-own'), { 'content-type': 'application/json', authorization: 'Bearer sk-own' });
  assert.deepEqual(mine.headers(''), { 'content-type': 'application/json' }, 'without a key, no key is sent');
  setOwnServices([{ id: 'own-def456', name: 'Renamed', base: 'https://api.example.com/v1' }]);
  assert.deepEqual(PIDS, [...builtIn, 'own-def456']);
  assert.equal(PROVIDERS['own-abc123'], undefined);
  assert.equal(PROVIDERS['own-def456'].name, 'Renamed');
  setOwnServices(undefined);
  assert.deepEqual(PIDS, builtIn);
  assert.deepEqual(ALL, [...builtIn, 'local']);
  assert.deepEqual(Object.keys(PROVIDERS).filter(p => PROVIDERS[p].own), []);
});

test('of the models Gemini lists, the ones that chat, the newest first', async () => {
  const { PROVIDERS } = await load('core/providers.js');
  const listed = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.1-pro-preview', 'gemini-3.1-flash-image', 'gemini-embedding-001',
    'text-embedding-005', 'gemma-3-27b-it', 'gemini-3.8-flash-tts', 'gemini-live-3.5-flash', 'veo-4.0-generate']
    .map(id => ({ id: 'models/' + id, object: 'model', owned_by: 'google' }));
  listed[3].display_name = 'Gemini 4 Hydrogen (fast)';
  assert.deepEqual(PROVIDERS.gemini.models(listed), [
    { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen (fast)' },
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
    { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash' },
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite' },
    { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview' },
  ]);
  // Of a family only the newest version is shown at first; previews among the older ones.
  const { generations, older } = PROVIDERS.gemini;
  assert.deepEqual(['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-4-hydrogen'].map(id => id.match(generations).slice(1, 3)), [['3.8', '-flash'], ['3.6', '-flash'], ['4', '-hydrogen']]);
  assert.deepEqual(['gemini-3.1-pro-preview', 'gemini-3.8-flash-exp', 'gemini-3.8-flash-001', 'gemini-3.8-flash'].map(id => older.test(id)), [true, true, true, false]);
});

test('of the models OpenAI lists, the ones that chat, the newest first', async () => {
  const { PROVIDERS } = await load('core/providers.js');
  const listed = [{ id: 'gpt-6-sol', created: 30 }, { id: 'gpt-image-2', created: 50 }, { id: 'text-embedding-3-large', created: 10 }, { id: 'o5-mini', created: 40 },
    { id: 'whisper-1', created: 5 }, { id: 'gpt-6-pro', created: 45 }, { id: 'gpt-6-mini-tts', created: 44 }, { id: 'chat-latest', created: 20 }, { id: 'davinci-002', created: 1 }];
  assert.deepEqual(PROVIDERS.openai.models(listed).map(m => m.id), ['o5-mini', 'gpt-6-sol', 'chat-latest']);
});

test('of OpenRouter, the models the person took, with the name and price its list gives now', async () => {
  const { PROVIDERS, fromCatalog, nameOfId } = await load('core/providers.js');
  const list = [
    { id: 'moonshotai/kimi-k3.1-pro', name: 'MoonshotAI: Kimi K3.1 Pro', pricing: { prompt: '0.000000253', completion: '0.0000088' } },
    { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek: DeepSeek V4 Pro', pricing: { prompt: '0.0000004', completion: '0.0000016' } },
    { id: 'openrouter/auto', name: 'Auto Router', pricing: { prompt: '-1', completion: '-1' } },
  ];
  const kimi = { id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', price: [0.253, 8.8] };
  assert.deepEqual(PROVIDERS.openrouter.models(list, undefined), [kimi], 'at first: Kimi K3.1 Pro');
  assert.deepEqual(PROVIDERS.openrouter.models(list, []), [kimi]);
  const had = [{ id: 'deepseek/deepseek-v4-pro', name: 'old name' }, { id: 'gone/model-1', name: 'Gone Model 1' }];
  assert.deepEqual(PROVIDERS.openrouter.models(list, had), [{ id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro', price: [0.4, 1.6] }, had[1]],
    'a model the list no longer has stays as it was');
  assert.deepEqual(fromCatalog(list[2]), { id: 'openrouter/auto', name: 'Auto Router' }, 'a price that varies is no price');
  assert.deepEqual(fromCatalog({ id: 'x/y' }), { id: 'x/y', name: 'x/y' });
  assert.equal(PROVIDERS.openrouter.catalog, true, 'its list is not asked for each time the page loads');
  assert.deepEqual(['gemini-3.5-flash-lite', 'moonshotai/kimi-k3.1-pro', 'gemini-4-neon'].map(nameOfId), ['Gemini 3.5 Flash Lite', 'Kimi K3.1 Pro', 'Gemini 4 Neon']);
});

test('the services added with one key, and the model servers Detect looks for', async () => {
  const { CARDS, LOCAL_SERVERS, modelIdsOf } = await load('features/findable.js');
  const { PROVIDERS, keyRefused } = await load('core/providers.js');
  for (const c of CARDS) {
    assert.ok(PROVIDERS[c.service] && PROVIDERS[c.service].extra, `${c.id}: a service that is set up from its row`);
    assert.match(PROVIDERS[c.service].keyUrl, /^https:\/\//, `${c.id}: Get a key`);
    assert.ok(PROVIDERS[c.service].about, `${c.id}: what it brings`);
  }
  // One name per service, the one core/providers.js gives it; what it brings is said under it.
  assert.deepEqual(CARDS.map(c => [c.id, PROVIDERS[c.service].name]), [['gemini', 'Gemini'], ['openrouter', 'OpenRouter']]);
  assert.deepEqual(CARDS.find(c => c.service === 'openrouter').model, { id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro' });
  assert.deepEqual(['gemini', 'openrouter', 'openai'].map(keyRefused), ['Google refused this key. Check that you copied all of it.',
    'OpenRouter refused this key. Check that you copied all of it.', 'OpenAI refused this key. Check that you copied all of it.']);
  const ports = LOCAL_SERVERS.map(s => s.port);
  assert.equal(new Set(ports).size, ports.length, 'one server per port');
  assert.deepEqual(LOCAL_SERVERS.filter(s => s.sure).map(s => s.name), ['Ollama', 'LM Studio', 'Jan', 'GPT4All', 'KoboldCpp']);
  assert.ok(LOCAL_SERVERS.filter(s => s.sure).every(s => s.opening), 'a server that does not let the page in says how to open it');
  assert.deepEqual(modelIdsOf({ object: 'list', data: [{ id: 'llama3.3' }, { id: 2 }, null, { id: '' }, { id: 'qwen3:8b' }] }), ['llama3.3', 'qwen3:8b']);
  assert.deepEqual([modelIdsOf(null), modelIdsOf({}), modelIdsOf({ data: 'x' }), modelIdsOf([{ id: 'a' }])], [[], [], [], []]);
});

test('an address on this computer is told apart from one on the network', async () => {
  const { onThisComputer } = await load('features/findable.js');
  const { addressOf } = await load('core/providers.js');
  const here = ['localhost:11434', 'http://localhost:1234/v1', 'LOCALHOST', 'ollama.localhost', '127.0.0.1:8080', 'http://127.1.2.3/v1',
    'http://[::1]:11434/v1', '0.0.0.0:8000', 'studio.local:1234'];
  const there = ['192.168.1.20:8080/v1', '10.0.0.5:5000', 'gpu-box:8000', 'local:1234', 'api.together.xyz/v1', 'https://openrouter.ai/api/v1',
    'http://localhost.example.com/v1', 'http://127.0.0.1.nip.io/v1', 'http://[::2]/v1', '', '   ', 'not an address at all', null, undefined];
  for (const a of here) {
    assert.equal(onThisComputer(a), true, a);
    assert.equal(onThisComputer(addressOf(a)), true, `${a}, as the address it becomes`);
  }
  for (const a of there) assert.equal(onThisComputer(a), false, String(a));
});

test('the agent programs an environment brings by its packages', async () => {
  const { harnessesIn } = await load('features/findable.js');
  const a = { id: 'a', name: 'Agents', npm: ['@anthropic-ai/claude-code@2', 'typescript', '@anthropic-ai/claude-code-router'], pip: ['Aider-Chat[playwright]>=0.80'] };
  const b = { id: 'b', name: 'Codex', npm: ['@openai/codex@latest'], apt: ['ffmpeg'] }, c = { id: 'c', name: 'Bare' };
  assert.deepEqual(harnessesIn([a, b, c, null]).map(x => [x.harness.cmd, x.env.id]), [['claude', 'a'], ['aider', 'a'], ['codex', 'b']]);
  assert.deepEqual(harnessesIn(undefined), []);
});

test('the command that names the agent programs of a sandbox, and what is made of what it prints', async () => {
  const { HARNESSES, HARNESS_PROBE, harnessesFrom } = await load('features/findable.js');
  assert.deepEqual(harnessesFrom('codex /usr/local/bin/codex\n claude /root/.npm-global/bin/claude \nnonsense /x\ngoose relative/path\ncodex /opt/other/codex\n\n')
    .map(x => [x.harness.cmd, x.at]), [['codex', '/usr/local/bin/codex'], ['claude', '/root/.npm-global/bin/claude']]);
  assert.deepEqual([harnessesFrom(''), harnessesFrom(undefined)], [[], []]);
  // The command itself, in a shell that has only two of them on its PATH, as the sandbox computer runs it.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-harness-'));
  try {
    for (const cmd of ['codex', 'aider', 'not-a-harness']) { fs.writeFileSync(path.join(dir, cmd), '#!/bin/sh\nexit 0\n'); fs.chmodSync(path.join(dir, cmd), 0o755); }
    const out = execFileSync('/bin/sh', ['-c', HARNESS_PROBE], { env: { PATH: dir }, encoding: 'utf8' });
    assert.deepEqual(harnessesFrom(out).map(x => [x.harness.cmd, x.at]), [['codex', path.join(dir, 'codex')], ['aider', path.join(dir, 'aider')]]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(new Set(HARNESSES.map(h => h.cmd)).size, HARNESSES.length);
  assert.ok(HARNESSES.every(h => /^[a-z][a-z0-9-]*$/.test(h.cmd)), 'each command is a plain word in the shell command');
});
