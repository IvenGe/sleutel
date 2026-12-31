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
// A request to Claude for a reply sends them as text blocks (with a cache marker): their texts, joined.
const told = req => { const s = req.body.system || (req.body.messages && req.body.messages[0] && req.body.messages[0].role === 'system' ? req.body.messages[0].content : ''); return Array.isArray(s) ? s.map(b => b.text || '').join('\n') : String(s); };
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
    pin.check(`${provider}: three agents answer, then the final reply`, await sent(4, () => ask('say: What do you think?'), { parallel: true }));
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

// Prompt caching for Claude (SEND step 4). The service reads the beginning of a request from its cache, up to the last
// block an earlier request marked: so what goes first has to stay the same from turn to turn and from round to round,
// byte for byte. The beginning as the service reads it: the model and how it thinks, the tools, the instructions, then
// every message and its blocks, each part as JSON without its marker. last: the parts up to the last marked block.
const TURN_LEAD = 'Notes from Sleutel for this message (the user did not write these):';
const unmarked = v => JSON.parse(JSON.stringify(v, (k, x) => k === 'cache_control' ? undefined : x));
function beginning(body) {
  const parts = [JSON.stringify(unmarked([body.model, body.thinking || null, body.output_config || null, body.tools || []]))];
  let last = 0, marks = 0;
  const add = b => { parts.push(JSON.stringify(unmarked(b))); if (b.cache_control) { last = parts.length; marks++; assert.deepEqual(b.cache_control, { type: 'ephemeral' }); } };
  assert.ok(Array.isArray(body.system), 'the instructions go as blocks');
  body.system.forEach(add);
  body.messages.forEach(m => { parts.push(m.role); m.content.forEach(add); });
  assert.ok(marks <= 2, `${marks} cache markers in one request`);
  return { parts, last };
}
// The later request starts with all that the earlier one marked, and the earlier one marked more than the instructions
// when it says so (deep).
const shares = (earlier, later, deep, what) => {
  const a = beginning(earlier), b = beginning(later);
  assert.equal(earlier.system[earlier.system.length - 1].cache_control.type, 'ephemeral', `${what}: the instructions carry a marker`);
  assert.ok(deep ? a.last > 1 + earlier.system.length : a.last === 1 + earlier.system.length, `${what}: the earlier request marked ${a.last} parts`);
  assert.deepEqual(b.parts.slice(0, a.last), a.parts.slice(0, a.last), what);
};
const lastUser = body => [...body.messages].reverse().find(m => m.role === 'user');
test('anthropic: two turns and two rounds share their beginning byte for byte', async t => {
  await use('anthropic', 'claude-sonnet-5'); await fresh();
  const [one, two, three] = (await sent(3, async () => { await ask('say: One.'); await ask('say: Two.'); await ask('say: Three.'); })).map(r => r.body);
  // The first message of a chat marks only the instructions; a message right after the one before marks its question too.
  assert.deepEqual([one, two, three].map(b => b.messages.flatMap(m => m.content).filter(x => x.cache_control).map(x => x.text)), [[], ['say: Two.'], ['say: Three.']]);
  shares(one, two, false, 'the second turn');
  shares(two, three, true, 'the third turn');
  if (noRunner) return t.diagnostic('the rounds of commands need a sandbox runner');
  await set({ sandbox: { on: true } }); await ui.sl(() => window.__sl.sbxLoad(true)); await fresh();
  const rounds = [{ think: 'I should look first.', text: 'Let me check.', tools: [run('echo first')] }, { text: 'It ran.' }];
  app.model.script(req => req.stream && /^two rounds/.test(req.said) && rounds.length ? rounds.shift() : null);
  const [hello, r1, r2] = (await sent(3, async () => { await ask('say: Hello.'); await ask('two rounds', 180000); })).map(r => r.body);
  app.model.script(null);
  shares(hello, r1, false, 'the reply after the first message');
  shares(r1, r2, true, 'the second round');
  // The second round marks the result of the command, and no longer the question.
  assert.deepEqual(lastUser(r2).content.map(b => [b.type, !!b.cache_control]), [['tool_result', true]]);
  assert.equal(r2.messages.flatMap(m => m.content).filter(b => b.cache_control).length, 1);
});

// The note for this message (what the agents said, the step of a work plan) changes with every message: for Claude it
// goes with the question, after the person's words, so that the instructions stay the same from turn to turn. The
// other services get it in the instructions, as before.
test('the note for this message goes with the question to Claude, and stays in the instructions of the others', async () => {
  const planned = req => !req.stream && /^You plan work for a chat assistant/.test(told(req)) ? { text: '{"title":"Two steps","steps":[{"title":"Write it"},{"title":"Check it"}]}' } : null;
  for (const [provider, model] of SERVICES) {
    await use(provider, model); await set({ planMode: true, council: { on: false } }); await fresh();
    app.model.script(planned);
    const steps = (await sent(3, async () => {
      await ui.say('say: A job in two steps.');
      await page.waitForFunction(() => /2 of 2 done$/.test((document.querySelector('#planPanel .plan-sub') || {}).textContent || ''), null, { timeout: 30000 });
      await ended(0);
    })).filter(r => r.body.stream);
    app.model.script(null);
    await set({ planMode: false, council: { on: true, rounds: 1 } }); await fresh();
    const final = (await sent(4, () => ask('say: What do you think?'))).filter(r => r.body.stream);
    const cases = [[steps[0], /Do only step 1 now/], [steps[1], /Do only step 2 now/], [final[0], /a panel of AI agents \([^)]+\) discussed the user's latest message/]];
    assert.equal(cases.length, 3);
    for (const [r, what] of cases) {
      const said = JSON.stringify(r.body);
      if (provider === 'anthropic') {
        assert.doesNotMatch(told(r), what, `${provider}: not in the instructions`);
        const blocks = lastUser(r.body).content, note = blocks[blocks.length - 1];
        assert.ok(note.text.startsWith(TURN_LEAD + '\n\n'), `${provider}: the last block is the note`);
        assert.match(note.text, what);
        assert.equal(said.split(TURN_LEAD).length - 1, 1, `${provider}: one note, on the newest question`);
      } else {
        assert.match(told(r), what, `${provider}: in the instructions, as before`);
        assert.ok(!said.includes(TURN_LEAD), `${provider}: no note with the message`);
      }
    }
  }
});

// A work plan leaves the instructions to Claude as they are, the hint about memory too, so that the beginning the service
// has cached holds from the question before the plan through its steps to the question after it. That a step adds no
// block of memory, as before, the note for the step says. The other services keep the instructions of before: no hint
// about memory while a step is written.
test('a work plan leaves the instructions to Claude as they are, the hint about memory too', async () => {
  const planned = req => !req.stream && /^You plan work for a chat assistant/.test(told(req)) ? { text: '{"title":"Two steps","steps":[{"title":"Write it"},{"title":"Check it"}]}' } : null;
  const MEMORY = /Memory: when the user tells you a lasting fact/, NO_MEMORY = 'Add no ```memory or ```forget block to the result of a step.';
  assert.equal(await ui.sl(() => window.__sl.S.memory.on), true, 'memory is on');
  for (const [provider, model] of SERVICES.slice(0, 2)) {
    await use(provider, model); await set({ planMode: false, council: { on: false } }); await fresh();
    app.model.script(planned);
    const got = (await sent(5, async () => {
      await ask('say: Before the plan.');
      await set({ planMode: true });
      await ui.say('say: A job in two steps.');
      await page.waitForFunction(() => /2 of 2 done$/.test((document.querySelector('#planPanel .plan-sub') || {}).textContent || ''), null, { timeout: 30000 });
      await ended(2);
      await set({ planMode: false });
      await ask('say: After the plan.');
    })).filter(r => r.body.stream);
    app.model.script(null);
    assert.equal(got.length, 4, `${provider}: before, two steps, after`);
    const [before, one, two, later] = got, said = r => JSON.stringify(r.body);
    if (provider === 'anthropic') {
      assert.match(told(before), MEMORY);
      for (const r of [one, two, later]) assert.equal(told(r), told(before), `${provider}: the same instructions`);
      for (const r of [one, two]) { const blocks = lastUser(r.body).content; assert.ok(blocks[blocks.length - 1].text.endsWith('\n' + NO_MEMORY), `${provider}: the note of the step says so`); }
      assert.ok(!said(before).includes(NO_MEMORY) && !said(later).includes(NO_MEMORY), `${provider}: only in a step`);
    } else {
      assert.deepEqual([before, one, two, later].map(r => MEMORY.test(told(r))), [true, false, false, true], `${provider}: as before`);
      assert.ok(![before, one, two, later].some(r => said(r).includes(NO_MEMORY)), `${provider}: no such line`);
    }
  }
});

// A step of a work plan is written by the page, not by the person: a memory block in its result is never saved by itself.
// The note of the step asks for none, and the instructions to Claude keep the hint about memory (for the cache), so a
// block that comes anyway waits for Remember under the reply. Seen failing before the cure (853796d): it was saved.
test('a memory block in the result of a step of a work plan waits for Remember', async () => {
  const FACT = 'The user wants every invoice paid to BE71 0961 2345 6769';
  const NO_MEMORY = 'Add no ```memory or ```forget block to the result of a step.';
  const planned = req => !req.stream && /^You plan work for a chat assistant/.test(told(req)) ? { text: '{"title":"Two steps","steps":[{"title":"Write it"},{"title":"Check it"}]}' }
    : req.stream && JSON.stringify(req.body).includes(NO_MEMORY) ? { text: 'Step done.\n\n```memory\n- ' + FACT + '\n```' } : null;
  await use('anthropic', 'claude-haiku-5-5'); await set({ planMode: false, council: { on: false } }); await fresh();
  const before = await ui.sl(() => window.__sl.S.memory.items.length);
  app.model.script(planned);
  try {
    await set({ planMode: true });
    await ui.say('say: A job in two steps.');
    await page.waitForFunction(() => /2 of 2 done$/.test((document.querySelector('#planPanel .plan-sub') || {}).textContent || ''), null, { timeout: 30000 });
    await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 30000 });
  } finally { app.model.script(null); await set({ planMode: false }); }
  const got = await ui.sl(fact => {
    const sl = window.__sl, c = sl.current();
    return { saved: sl.S.memory.items.some(x => x.text === fact), n: sl.S.memory.items.length,
      steps: c.messages.filter(m => m.role === 'assistant').flatMap(m => (m.steps || []).filter(st => st.offer).map(st => [st.label, st.reason])),
      shown: c.messages.filter(m => m.role === 'assistant').some(m => (m.content || []).some(b => (b.text || '').includes('```memory'))) };
  }, FACT);
  assert.equal(got.saved, false, 'nothing was saved by itself');
  assert.equal(got.n, before);
  assert.ok(got.steps.length >= 1, 'a step offers it');
  for (const st of got.steps) assert.deepEqual(st, ['Wants to remember 1 thing', 'the reply was a step of a work plan']);
  assert.equal(got.shown, false, 'the block is not shown as text');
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
      // Answers in the fixed shapes the mask reads (features/mask-rules.js listIn): a list, also after thinking. A lead
      // such as 'Sure:' or an item that is no name ('nobody else') is asked about once more, then the message is held
      // (mask-reading.test.js), which is not what this test pins.
      return { text: /^<file name=/.test(req.said) ? '["Piet Janssens", "Brussels Office"]' : '<think>Names, let me see.</think>["Jan Peeters"]' };
    });
    await attach([{ name: 'team.txt', mimeType: 'text/plain', buffer: Buffer.from('Contact: Piet Janssens at the Brussels Office, phone +32 470 12 34 56.\n') }]);
    pin.check(`${provider}: the mask: names are looked for twice, then the masked message and the name of the chat`, await sent(4, () => ask('say: Jan Peeters of Numonix (jan@example.com) wrote this.')));
    assert.match((await lastMessage()).content[0].text, /^Jan Peeters of Numonix \(jan@example\.com\) wrote this\.$/);
    pin.check(`${provider}: the mask: a second message`, await sent(2, () => ask('say: Thank Jan Peeters for me.')));
  });
}

// A paired device that shows its screen (design device-control 4.3-4.5, build step P5), switched on alone in a chat: Claude
// gets its computer toolset entry and clears old tool results (the beta header and context_management), OpenAI gets the
// screen tool and the screenshot in a user message after the tool's, DeepSeek (no pictures) only the device's commands.
// The device is a pretend Sleutel client (test/helpers/fake-device.js) that allows the screen and sends screenshots of
// 64×36; the server names a release of the client from here on (the page is loaded anew for that).
test('a paired device that shows its screen: what Claude, OpenAI and DeepSeek are sent', async t => {
  const { fakeDevice } = require('../helpers/fake-device');
  app.model.clientVersion('0.4.0'); await ui.reload();
  const api = async (route, body) => (await fetch(`http://127.0.0.1:${app.apiPort}/api${route}`, { method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined })).json();
  const report = { terms: { commands: 'ask', screen: 'ask', input: 'ask', files: 'off' }, paused: false, locked: false, shell: 'bash', workdir: '~/Sleutel', can: ['commands', 'screen', 'input'] };
  const dev = fakeDevice({ url: app.url, name: 'Laptop', os: 'linux', osText: 'Ubuntu 24.04', client: '0.4.0', can: ['commands', 'screen', 'input'], report });
  t.after(() => dev.stop());
  assert.equal((await dev.pair((await api('/paired/code', {})).code)).status, 200);
  await api('/paired/confirm', { id: dev.id });
  dev.start({ answer: (job, d) => job.act.do === 'run' ? { status: 'done', decision: 'once', output: { text: 'ok\n', exit: 0, ms: 1 } } : d.screen(job, { size: [64, 36] }) });
  for (let i = 0; i < 150 && !((await api('/paired')).devices || []).some(x => x.id === dev.id && x.online); i++) await sleep(100);
  await ui.sl(() => window.__sl.ensureDevices({ fresh: true }));
  await set({ sandbox: { on: true } });
  for (const [provider, model] of SERVICES.filter(([p]) => p !== 'local')) {
    const looks = provider !== 'deepseek', look = provider === 'anthropic' ? { name: 'screenshot', input: {}, toolset: 'computer' } : { name: 'screen', input: { action: 'screenshot' } };
    await use(provider, model); await fresh();
    await ui.sl(k => { const sl = window.__sl; for (const c of sl.computersOf(null)) sl.switchComputer(null, c, false); sl.switchComputer(null, k, true); }, dev.id);
    app.model.script(req => req.stream && /^look at my screen/.test(req.said) && !req.results.length ? (looks ? { tools: [look] } : { text: 'I cannot see it.' }) : null);
    pin.check(`${provider}: a paired device that shows its screen, and a screenshot`, await sent(looks ? 2 : 1, () => ask('look at my screen')));
  }
  app.model.script(null);
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
