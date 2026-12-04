'use strict';
// What the page sends to the models, pinned request by request (see pinned.js; the recording is
// requests.pinned.json). Every service has a request format of its own, and these are the situations that change
// a request: a second message, thinking, the effort levels, attached files, web search, connectors, the sandbox
// computer, an effort level that the model refuses, a reply that was stopped. Then the calls around a reply that
// ask one question and get one whole answer: the name of the chat, the work plan, the agents of a discussion, a
// second model to compare with, the router that saves tokens, and the local model that finds names to mask.
// The scenes with the computer need a sandbox runner (SLEUTEL_RUNNER_URL, SLEUTEL_RUNNER_TOKEN) and are skipped
// without one.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { stack, open, done, sleep } = require('./lib');
const { pinned, request, steady } = require('./pinned');

const noRunner = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
const SERVICES = [['anthropic', 'claude-sonnet-5'], ['openai', 'gpt-6-sol'], ['deepseek', 'deepseek-flash'], ['local', 'local-test-model']];
const SEARCHES = ['anthropic', 'openai'];                 // the services that search the web and call connectors themselves
const pin = pinned('requests');
let app, ui, page;

// The settings a scene starts from: everything that changes a request is off, and chats are not given a name
// (that is a request too; the scenes about it switch it on).
const CALM = { webSearch: false, research: false, connectors: [], planMode: false, saveTokens: false, saveExtreme: false, autoTitle: false, effort: 'medium', effortOk: {}, localKey: '',
  sandbox: { on: false }, council: { on: false, rounds: 2, mix: false }, compare: { on: false, models: [] }, mask: { on: false, words: [], detect: true } };
// Changes settings in the page. The settings of a feature (an object) are merged, everything else is replaced.
const set = changes => ui.sl(ch => {
  const sl = window.__sl, S = sl.S;
  for (const [k, v] of Object.entries(ch)) { if (['sandbox', 'council', 'compare', 'mask'].includes(k) && S[k]) Object.assign(S[k], v); else S[k] = v; }
  sl.saveSettings(); sl.renderModes();
}, changes);
const use = (provider, model) => ui.use(provider, model);
const fresh = () => page.click('#newChat');
const messages = () => ui.sl(() => { const c = window.__sl.current(); return c ? c.messages.length : 0; });
const lastMessage = () => ui.sl(() => { const c = window.__sl.current(); return c.messages[c.messages.length - 1]; });
// Waits until the reply to the message that was sent when the chat had n messages has ended, however it ended.
const ended = (n, ms = 120000) => page.waitForFunction(had => {
  const c = window.__sl.current(), m = c && c.messages[c.messages.length - 1];
  return !!m && c.messages.length >= had + 2 && m.role === 'assistant' && !m.pending && document.getElementById('send').getAttribute('aria-label') === 'Send message';
}, n, { timeout: ms, polling: 50 });
async function ask(text, ms) { const n = await messages(); await ui.say(text); await ended(n, ms); }
const arrived = async (from, count) => { for (let i = 0; i < 150 && app.model.requests.length - from < count; i++) await sleep(100); };
// Runs fn and gives the requests the models got meanwhile: count of them, no more and no less. Requests that go
// out side by side (the agents of a discussion) arrive in any order: parallel sorts them. swaps: see steady().
async function sent(count, fn, { swaps = () => [], parallel = false } = {}) {
  const from = app.model.requests.length;
  await fn(from);
  await arrived(from, count);
  await sleep(250);                                        // a request too many would be on its way now
  let got = steady(app.model.requests.slice(from).map(r => request(r.provider, r.path, r.headers, r.body)), await swaps());
  if (parallel) got = got.map(r => [JSON.stringify(r), r]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).map(x => x[1]);
  assert.equal(got.length, count, `${count} requests were expected, these came:\n${got.map(r => r.to + ' ' + JSON.stringify(r.body).slice(0, 160)).join('\n')}`);
  return got;
}
// What a one-shot request asks: its instructions, wherever the format keeps them.
const told = req => String(req.body.system || (req.body.messages && req.body.messages[0] && req.body.messages[0].role === 'system' ? req.body.messages[0].content : ''));
const run = command => ({ name: 'run_command', input: { command, timeout_seconds: 60 } });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const FILES = [{ name: 'dot.png', mimeType: 'image/png', buffer: PNG }, { name: 'paper.pdf', mimeType: 'application/pdf', buffer: PDF }, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('first line\nsecond line\n') }];
const attach = async files => { await page.setInputFiles('#file', files); await page.waitForFunction(n => document.querySelectorAll('#chips .chip').length === n, files.length); };
const CONNECTORS = [{ id: 'c1', name: 'github', url: 'https://mcp.example.com/mcp', token: 'secret-token', on: true }, { id: 'c2', name: 'notes', url: 'https://notes.example.com/mcp', token: '', on: true },
  { id: 'c3', name: 'unused', url: 'https://unused.example.com/mcp', token: '', on: false }];

before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { pin.done(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });
beforeEach(async () => {
  app.model.script(null);
  // A scene that failed halfway must not take the next one with it.
  await page.evaluate(() => { const b = document.getElementById('send'); if (b.getAttribute('aria-label') === 'Stop reply') b.click(); });
  await set(CALM);
});

for (const [provider, model] of SERVICES) {
  const searches = SEARCHES.includes(provider);

  test(`${provider}: a first message and the name of the chat, then a second message`, async () => {
    await use(provider, model); await set({ autoTitle: true }); await fresh();
    pin.check(`${provider}: a first message, and the name of the chat`, await sent(2, () => ask('say: Hello from the test.')));
    pin.check(`${provider}: a second message`, await sent(1, () => ask('say: And once more.')));
  });

  test(`${provider}: a reply with thinking, and the message after it`, async () => {
    await use(provider, model); await fresh();
    pin.check(`${provider}: thinking`, await sent(2, async () => { await ask('think: The answer is 42.'); await ask('say: Thanks.'); }));
    assert.equal(await ui.sl(() => window.__sl.current().messages[1].steps.filter(s => s.t === 'think').map(s => s.text).join('|')), 'Thinking it over.');
  });

  test(`${provider}: every effort level`, async () => {
    await use(provider, model);
    pin.check(`${provider}: the effort levels`, await sent(5, async () => {
      for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) { await set({ effort }); await fresh(); await ask(`say: With ${effort} effort.`); }
    }));
  });

  test(`${provider}: an image, a PDF and a text file; a PDF without a word`, async () => {
    await use(provider, model); await fresh(); await attach(FILES);
    pin.check(`${provider}: attached files, and the message after them`, await sent(2, async () => { await ask('say: Got them.'); await ask('say: And again.'); }));
    await fresh(); await attach(FILES.slice(1, 2));
    pin.check(`${provider}: a PDF without a word`, await sent(1, async () => { await page.click('#send'); await ended(0); }));
  });

  test(`${provider}: web search on, research on`, async () => {
    await use(provider, model); await set({ webSearch: true }); await fresh();
    pin.check(`${provider}: web search on`, await sent(1, () => ask(searches ? 'search: the tallest tree' : 'say: No search here.')));
    await set({ webSearch: false, research: true }); await fresh();
    pin.check(`${provider}: research on`, await sent(1, () => ask(searches ? 'search: the deepest lake' : 'say: No research here.')));
  });

  test(`${provider}: connectors on, then web search too`, async () => {
    await use(provider, model); await set({ connectors: CONNECTORS }); await fresh();
    pin.check(`${provider}: two connectors on`, await sent(1, () => ask('say: With connectors.')));
    await set({ webSearch: true });
    pin.check(`${provider}: connectors and web search`, await sent(1, () => ask('say: And with web search.')));
  });

  for (const web of searches ? [false, true] : [false]) {
    const name = provider + (web ? ' with web search' : '');
    test(`${name}: an effort level that the model refuses`, async () => {
      await use(provider, model); await set({ effort: 'xhigh', webSearch: web }); await fresh();
      let refuse = 2;
      app.model.script(req => req.stream && refuse-- > 0 ? { error: { status: 400, message: 'Unsupported value for the reasoning effort of this model.' } } : null);
      const first = await sent(3, () => ask('say: Simpler then.'));
      pin.check(`${name}: an effort level refused twice`, { requests: first, effort: (await lastMessage()).effort, remembered: await ui.sl(() => window.__sl.S.effortOk) });
      pin.check(`${name}: the next message starts with what worked`, await sent(1, () => ask('say: And now.')));
      // Refused in every form: the last error is shown, and nothing is remembered.
      await set({ effort: 'max', effortOk: {} }); await fresh(); refuse = 99;
      const all = await sent(web || provider === 'anthropic' ? 4 : 3, () => ask('say: Never.'));
      pin.check(`${name}: refused in every form`, { requests: all, error: (await lastMessage()).error, remembered: await ui.sl(() => window.__sl.S.effortOk) });
    });
  }

  test(`${provider}: a refusal that is not about the effort is not tried again`, async () => {
    await use(provider, model); await fresh();
    const answers = [{ status: 400, message: 'The messages are in the wrong order.' }, { status: 500, message: 'The effort was too much for the server.' }, { status: 422, message: 'Unknown parameter.' }];
    app.model.script(req => req.stream && answers.length ? { error: answers.shift() } : null);
    const got = await sent(4, async () => { await ask('say: One.'); await ask('say: Two.'); await ask('say: Three.'); });
    pin.check(`${provider}: only a 400 or 422 about the request itself is tried again`, got.map(r => r.body));
  });

  test(`${provider}: a reply that was stopped, and the message after it`, async () => {
    await use(provider, model); await set({ autoTitle: true }); await fresh();
    const words = Array.from({ length: 40 }, (_, i) => 'part' + i).join(' ');
    app.model.script(req => req.stream && /^stop me/.test(req.said) ? { text: words, slow: true } : null);
    // OpenAI and DeepSeek get their answer in one piece in these tests (see lib.js), so there is no halfway to
    // stop at: their reply is stopped before its first word.
    if (provider === 'openai' || provider === 'deepseek') {
      const got = await sent(3, async from => {
        await ui.say('stop me'); await arrived(from, 1);
        await page.click('#send'); await ended(0);
        const m = await lastMessage(); assert.equal(m.stopped, true); assert.equal(m.content[0].text, '');
        await ask('say: Go on.');
      });
      return pin.check(`${provider}: a reply stopped before its first word, the next message, the name of the chat`, got);
    }
    let partial = '';
    const got = await sent(3, async from => {
      await ui.say('stop me');
      await page.waitForFunction(() => /part3\b/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 15000 });
      await page.click('#send'); await ended(0);
      const m = await lastMessage(); partial = m.content[0].text;
      assert.equal(m.stopped, true); assert.ok(partial.length > 10 && partial.length < words.length);
      await arrived(from, 2);                               // the name of the chat is asked for after the stop
      await ask('say: Go on.');
    }, { swaps: () => [[partial, '«what was written when the reply was stopped»']] });
    pin.check(`${provider}: a stopped reply, the name of the chat, the next message`, got);
  });

  test(`${provider}: the computer: one command, two in one round, two rounds`, { skip: noRunner }, async () => {
    await use(provider, model); await set({ sandbox: { on: true } }); await ui.sl(() => window.__sl.sbxLoad(true)); await fresh();
    const swaps = async () => [[await ui.sl(() => window.__sl.sandboxHint(window.__sl.current())), '«what the model is told about its sandbox»']];
    pin.check(`${provider}: the computer runs a command`, await sent(2, () => ask('run: echo one', 180000), { swaps }));
    pin.check(`${provider}: two commands in one round`, await sent(2, () => ask('run2: echo two ;; echo three >&2; exit 3', 180000), { swaps }));
    const rounds = [{ think: 'I should look first.', text: 'Let me check.', tools: [run('echo first')] }, { tools: [run('echo second')] }, { text: 'Both commands ran.' }];
    app.model.script(req => req.stream && rounds.length ? rounds.shift() : null);
    pin.check(`${provider}: two rounds of commands, with thinking and text before the first`, await sent(3, () => ask('two rounds', 180000), { swaps }));
    app.model.script(null);
    const m = await lastMessage();
    assert.equal(m.content[0].text, 'Let me check.\n\nBoth commands ran.');
    assert.deepEqual(m.steps.map(s => s.t === 'cmd' ? s.command : s.t), ['think', 'echo first', 'echo second']);
    pin.check(`${provider}: the message after the commands`, await sent(1, () => ask('say: Thanks.'), { swaps }));
  });

  if (searches) test(`${provider}: the computer and web search together`, { skip: noRunner }, async () => {
    await use(provider, model); await set({ sandbox: { on: true }, webSearch: true }); await ui.sl(() => window.__sl.sbxLoad(true)); await fresh();
    const swaps = async () => [[await ui.sl(() => window.__sl.sandboxHint(window.__sl.current())), '«what the model is told about its sandbox»']];
    app.model.script(req => req.stream && /^look and run/.test(req.said) && !req.results.length ? { text: 'One moment.', tools: [run('echo both')] } : null);
    pin.check(`${provider}: a command while web search is on`, await sent(2, () => ask('look and run', 180000), { swaps }));
  });

  test(`${provider}: a work plan is asked for, and three agents discuss`, async () => {
    await use(provider, model); await set({ planMode: true }); await fresh();
    pin.check(`${provider}: the question for a work plan, then the reply`, await sent(2, () => ask('say: A small job.')));
    await set({ planMode: false, council: { on: true, rounds: 1 } }); await fresh();
    // The agents are asked side by side, and the final request lists their answers in the order they came back. All
    // three say the same here, so the order shows only in the names above the answers: those are left out.
    const agents = () => ['Analyst', 'Critic', 'Pragmatist'].map(name => [`### ${name}, round 1`, '### «an agent», round 1']);
    pin.check(`${provider}: three agents answer, then the final reply`, await sent(4, () => ask('say: What do you think?'), { parallel: true, swaps: agents }));
  });
}

test('local: a server that wants a key', async () => {
  await use('local', 'local-test-model'); await set({ localKey: 'local-secret', autoTitle: true }); await fresh();
  pin.check('local: with a key', (await sent(2, () => ask('say: Hello.'))).map(r => r.headers));
});

test('a second model answers the same question, to compare', async () => {
  await use('deepseek', 'deepseek-flash'); await use('anthropic', 'claude-sonnet-5');
  await set({ compare: { on: true, models: ['anthropic::claude-haiku-5-5', 'deepseek::deepseek-v4-pro'] } }); await fresh();
  pin.check('compare: the reply, and the same question to two other models', await sent(3, async () => {
    await ask('say: Compare this.');
    await page.waitForFunction(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return m.compare && m.compare.every(x => !x.busy); }, null, { timeout: 15000 });
  }, { parallel: true }));
  assert.deepEqual((await lastMessage()).compare.map(c => [c.prov, c.model, c.text]), [['anthropic', 'claude-haiku-5-5', 'Compare this.'], ['deepseek', 'deepseek-v4-pro', 'Compare this.']]);
});

test('saving tokens: the local model says who answers, and shortens what went before', async () => {
  await use('local', 'local-test-model'); await use('anthropic', 'claude-sonnet-5');
  await set({ saveTokens: true, saveWeb: true, allowed: null }); await fresh();
  const picks = ['{"model":"claude-haiku-5-5","web":true,"reason":"needs today\'s news"}', '{"model":"local-test-model","web":false,"reason":"a greeting"}', 'I would say the strongest one.'];
  app.model.script(req => {
    if (req.stream) return null;
    if (/^You are the router/.test(told(req))) return picks.length ? { text: picks.shift() } : { error: { status: 500, message: 'The local model fell over.' } };
    if (/^You shorten a chat conversation/.test(told(req))) return { text: 'The user asked for a long text about rivers and got one.' };
    return null;
  });
  pin.check('saving tokens: sent to a small model, with web search', await sent(2, () => ask('search: the news of today')));
  pin.check('saving tokens: answered by the local model', await sent(2, () => ask('say: Hello again.')));
  pin.check('saving tokens: an unclear answer goes to the strongest model', await sent(2, () => ask('say: Something hard.')));
  pin.check('saving tokens: a router that fails', await sent(2, () => ask('say: Something else.')));
  assert.deepEqual(await ui.sl(() => window.__sl.current().messages.filter(m => m.role === 'assistant').map(m => [m.provider, m.model, m.routed])),
    [['anthropic', 'claude-haiku-5-5', 'cloud'], ['local', 'local-test-model', 'local'], ['anthropic', 'claude-sonnet-5', 'cloud'], ['anthropic', 'claude-sonnet-5', 'cloud']]);
  // Extreme saving: the earlier conversation goes to the cloud model as notes.
  picks.push('{"model":"claude-sonnet-5","web":false,"reason":"a long text"}', '{"model":"claude-sonnet-5","web":false,"reason":"more of it"}', '{"model":"claude-sonnet-5","web":false,"reason":"and more"}');
  await set({ saveExtreme: true }); await fresh();
  const long = Array.from({ length: 60 }, (_, i) => `River ${i} runs to the sea and is ${i * 7} km long.`).join(' ');
  pin.check('extreme saving: a first message has nothing to shorten', await sent(2, () => ask('say: ' + long)));
  pin.check('extreme saving: the conversation is shortened, the last reply kept', await sent(3, () => ask('say: Which of those rivers is the longest?')));
  pin.check('extreme saving: the notes are brought up to date', await sent(3, () => ask('say: And the shortest?')));
});

for (const [provider, model] of [['anthropic', 'claude-sonnet-5'], ['openai', 'gpt-6-sol']]) {
  test(`${provider}: the privacy mask: the local model looks for names, the cloud model gets placeholders`, async () => {
    await use('local', 'local-test-model'); await use(provider, model);
    await set({ mask: { on: true, detect: true, words: ['Numonix'] }, autoTitle: true }); await fresh();
    app.model.script(req => {
      if (req.stream || !/^List the personal names/.test(told(req))) return null;
      return { text: /Candidate words/.test(req.said) ? 'Sure: ["Piet Janssens", "Brussels Office"]' : '<think>Names, let me see.</think>["Jan Peeters", "nobody else"]' };
    });
    await attach([{ name: 'team.txt', mimeType: 'text/plain', buffer: Buffer.from('Contact: Piet Janssens at the Brussels Office, phone +32 470 12 34 56.\n') }]);
    pin.check(`${provider}: the mask: names are looked for twice, then the masked message and the name of the chat`, await sent(4, () => ask('say: Jan Peeters of Numonix (jan@example.com) wrote this.')));
    assert.match((await lastMessage()).content[0].text, /^Jan Peeters of Numonix \(jan@example\.com\) wrote this\.$/);
    pin.check(`${provider}: the mask: a second message`, await sent(2, () => ask('say: Thank Jan Peeters for me.')));
  });
}

// A local model server that answers every question that does not stream with an error status and then hangs on the
// rest of that answer. With forward (the address of a pretend model) it passes everything else on to it: the list of
// models and the streamed replies.
async function saysNoThenHangs(forward) {
  const sockets = new Set(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  let questions = 0;
  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const parts = [];
    req.on('data', d => parts.push(d));
    req.on('end', () => {
      const body = Buffer.concat(parts);
      let streams = false; try { streams = !!JSON.parse(body.toString() || '{}').stream; } catch {}
      if (forward && (req.method !== 'POST' || streams)) {
        const on = http.request(forward + req.url, { method: req.method, headers: { ...req.headers, host: new URL(forward).host } }, r => { res.writeHead(r.statusCode, { ...r.headers, ...cors }); r.pipe(res); });
        on.on('error', () => res.destroy());
        return on.end(body);
      }
      if (/\/models$/.test(req.url)) { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'hanging-model' }] })); }
      questions++; res.writeHead(500, { ...cors, 'content-type': 'application/json' }); res.write('{"error": ');          // and nothing more
    });
  });
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, questions: () => questions, close() { for (const s of sockets) s.destroy(); server.close(); } };
}
const localAt = url => ui.sl(async u => { const sl = window.__sl; sl.S.localUrl = u; sl.saveSettings(); await sl.refreshModels(); }, url);

// The search for names gives up as soon as the local server says no, without reading the rest of that answer: a server
// that says no and then hangs does not hold up the reply (the search may take 45 seconds).
test('the privacy mask: a local server that says no and then hangs does not hold up the reply', async () => {
  const local = await saysNoThenHangs();
  try {
    await localAt(local.url);
    await use('anthropic', 'claude-sonnet-5'); await set({ mask: { on: true, detect: true, words: [] } }); await fresh();
    const t0 = Date.now(), got = await sent(1, () => ask('say: Piet Janssens called.', 60000));
    assert.ok(Date.now() - t0 < 15000, `the reply took ${Date.now() - t0} ms`);
    assert.equal(got[0].to, 'anthropic /anthropic/v1/messages');
    assert.equal(local.questions(), 1, 'the local model was asked for names once');
  } finally {
    local.close();
    await ui.sl(() => { window.__sl.S.localUrl = ''; window.__sl.saveSettings(); });
  }
});

// The name of a chat is given up in the same way: the chat is saved as named at once (the call has no time limit, and
// a chat not saved as named is named again at its next reply once the page was loaded anew).
test('the name of a chat: a local server that says no and then hangs', async () => {
  const local = await saysNoThenHangs(app.url + 'local');
  try {
    await use('local', 'local-test-model'); await localAt(local.url);
    await set({ autoTitle: true }); await fresh();
    await ask('say: Hello from the test.', 60000);
    await page.waitForFunction(() => {
      const id = window.__sl.current().id, key = Object.keys(localStorage).find(k => /(^|\.)chats\.v1$/.test(k));
      const kept = JSON.parse(localStorage.getItem(key) || '[]').find(c => c.id === id);
      return !!kept && kept.titled === true;
    }, null, { timeout: 5000, polling: 100 });
    assert.equal(local.questions(), 1, 'the name of the chat was asked for once');
  } finally {
    local.close();
    await ui.sl(() => { window.__sl.S.localUrl = ''; window.__sl.saveSettings(); });
  }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
