'use strict';
// The parts one reply is made of, pinned (see pinned.js; the recording is send-steps.pinned.json). First the system
// text, put together from everything that adds to it: the person's own instructions, what Sleutel remembers, a project
// with its instructions and files, the skills, an open canvas, a discussion of agents, a step of a work plan, the
// privacy mask and the sandbox computer. Then the steps around the request, in their order: a link that is read, the
// router of Save tokens and a shortened conversation, a second model to compare with, a reply that is tried again,
// what is remembered, a reply read aloud and the name of the chat. Pinned are the requests and the replies as the
// chat keeps them; what the person is told (a notice, the Settings dialog) is checked as well. The commands of the
// sandbox computer are answered here, so these tests need no sandbox runner.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const { pinned, request, steady } = require('./pinned');

const pin = pinned('send-steps');
let app, ui, page;
const ran = [];              // the commands the page sent to the sandbox

// The settings a scene starts from: everything that adds to a request or a reply is off.
const CALM = { webSearch: false, research: false, connectors: [], planMode: false, planReview: false, saveTokens: false, saveExtreme: false, saveWeb: true, allowed: null,
  autoTitle: false, effort: 'medium', effortOk: {}, localKey: '', system: '', fileHint: true, readLinks: true, skills: [], memory: { on: false, items: [] },
  voice: { autoRead: false, lang: 'en-US', rate: 1, engine: 'auto' }, spend: { days: {}, budget: 0 },
  sandbox: { on: false, approve: 'never' }, council: { on: false, rounds: 1, mix: false }, compare: { on: false, models: [] }, mask: { on: false, words: [], detect: false } };
// Changes settings in the page. The settings of a feature (an object) are merged, everything else is replaced.
const set = changes => ui.sl(ch => {
  const sl = window.__sl, S = sl.S;
  for (const [k, v] of Object.entries(ch)) { if (['sandbox', 'council', 'compare', 'mask'].includes(k) && S[k]) Object.assign(S[k], v); else S[k] = v; }
  sl.saveSettings(); sl.renderModes();
}, changes);
const use = (provider, model) => ui.use(provider, model);
const fresh = () => page.click('#newChat');
const messages = () => ui.sl(() => { const c = window.__sl.current(); return c ? c.messages.length : 0; });
const idle = () => ui.sl(() => document.getElementById('send').getAttribute('aria-label') === 'Send message');
// Waits until the reply to the message that was sent when the chat had n messages has ended, however it ended.
const ended = (n, ms = 60000) => page.waitForFunction(had => {
  const c = window.__sl.current(), m = c && c.messages[c.messages.length - 1];
  return !!m && c.messages.length >= had + 2 && m.role === 'assistant' && !m.pending && document.getElementById('send').getAttribute('aria-label') === 'Send message';
}, n, { timeout: ms, polling: 50 });
async function ask(text) { const n = await messages(); await ui.say(text); await ended(n); }
const arrived = async (from, count) => { for (let i = 0; i < 150 && app.model.requests.length - from < count; i++) await sleep(100); };
// Runs fn and gives the requests the models got meanwhile: count of them, no more and no less. Requests that go out
// side by side (the agents of a discussion, a second model) arrive in any order: parallel sorts them. swaps: see steady().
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
// What a single question asks: its instructions, wherever the format keeps them.
const told = req => String(req.body.system || (req.body.messages && req.body.messages[0] && req.body.messages[0].role === 'system' ? req.body.messages[0].content : ''));
// The replies of the open chat as the chat keeps them.
const replies = () => ui.sl(() => window.__sl.current().messages.filter(m => m.role === 'assistant'));
const sandboxHint = async () => [[await ui.sl(() => window.__sl.sandboxHint(window.__sl.current())), '«what the model is told about its sandbox»']];
// What the person was told at the bottom of the screen since the scene started.
const notices = () => ui.sl(() => window.__notices.slice());
const agents = () => ['Analyst', 'Critic', 'Pragmatist'].map(name => [`### ${name}, round 1`, '### «an agent», round 1']);

before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await page.route('**/api/sandbox/run', async route => {
    const b = route.request().postDataJSON(); ran.push(b.command);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ exit: 0, stdout: `ran: ${b.command}\n`, stderr: '', ms: 12, gen: 'g1', up: 'u1' }) });
  });
  // A page that a link in a message points at, as the server reads it.
  await page.route('**/api/fetch', async route => {
    const { url } = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ url, status: 200, type: 'text/html', text: '<html><head><title>Rivers of Belgium</title></head><body><article><p>The Scheldt is 350 km long.</p></article></body></html>' }) });
  });
});
after(async () => { pin.done(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });
beforeEach(async () => {
  app.model.script(null); ran.length = 0;
  await page.evaluate(() => { const b = document.getElementById('send'); if (b.getAttribute('aria-label') === 'Stop reply') b.click(); });
  await use('anthropic', 'claude-sonnet-5');
  await set(CALM);
  await ui.sl(() => {
    window.__sl.setFilter(null);
    // Every notice is kept, also one that the next notice replaces at once.
    const t = document.getElementById('toast'); window.__notices = [];
    if (!window.__noticed) { window.__noticed = true; new MutationObserver(() => window.__notices.push(t.textContent)).observe(t, { childList: true, characterData: true, subtree: true }); }
  });
});

test('the system text from every part that adds to it: own instructions, memory, a project with a file, skills, a canvas, three agents', async () => {
  await set({ system: 'Answer in English.', memory: { on: true, items: [{ id: 'm1', text: 'The user lives in Ghent.', at: 1 }] },
    skills: [{ id: 'plain', name: 'Plain language', on: true, instructions: 'Use short sentences.' }, { id: 'off', name: 'Switched off', on: false, instructions: 'Never sent.' },
      { id: 'empty', name: 'Empty', on: true, instructions: '   ' }, { id: 'coach', name: 'Study coach', on: true, instructions: '  Ask one question at a time.  ' }] });
  await ui.sl(async () => {
    const sl = window.__sl;
    if (!sl.projects.some(p => p.id === 'p-garden')) {
      sl.projects.push({ id: 'p-garden', name: 'Garden', instructions: ' Use metric units. ' }); sl.saveProjects();
      await sl.kbAdd(sl.projects.find(p => p.id === 'p-garden'), [new File(['Tomatoes need six hours of sun a day.\n'], 'tomatoes.txt', { type: 'text/plain' })]);
    }
    sl.setFilter('p-garden');
  });
  await fresh();
  app.model.script(req => req.stream && /^remember/.test(req.said) ? { text: 'Noted.\n\n```memory\n- The user grows tomatoes.\n```' } : null);
  pin.check('every part: a project with a file, memory and skills, and a fact to remember', await sent(1, () => ask('remember: I grow tomatoes.')));
  // The canvas is opened in this chat, and three agents discuss the next message first.
  await ui.sl(() => { const sl = window.__sl, c = sl.current(); c.canvas = { title: 'Plan', kind: 'doc', lang: '', file: '', open: true, vi: 0, versions: [{ text: 'Plant in May.', at: 1, note: 'Start' }] }; sl.saveChats(); sl.renderAll(); });
  await set({ council: { on: true, rounds: 1 } });
  pin.check('every part: the agents, then the reply with the canvas, the files and the memory hint', await sent(4, () => ask('say: When should I plant them?'), { parallel: true, swaps: agents }));
  pin.check('every part: the replies as kept', steady(await replies(), agents()));
  assert.deepEqual(await ui.sl(() => window.__sl.S.memory.items.map(x => x.text)), ['The user lives in Ghent.', 'The user grows tomatoes.']);
});

test('a work plan: its steps get the plan note, no memory hint and no second model; a step tried again gets the note too', async () => {
  await set({ planMode: true, memory: { on: true, items: [{ id: 'm1', text: 'The user likes lists.', at: 1 }] }, compare: { on: true, models: ['anthropic::claude-haiku-5-5'] } });
  await fresh();
  app.model.script(req => !req.stream && /You plan work/.test(told(req)) ? { text: '{"title":"Two lists","steps":[{"title":"The first list","detail":"Ten fruits."},{"title":"The second list"}]}' } : null);
  pin.check('a work plan: the question for the plan, and two steps', await sent(3, async () => {
    await ui.say('Make two lists.');
    await page.waitForFunction(() => { const c = window.__sl.current(); return !!c && !!c.plan && c.plan.state === 'done' && document.getElementById('send').getAttribute('aria-label') === 'Send message'; }, null, { timeout: 60000, polling: 50 });
  }));
  pin.check('a work plan: the last step tried again', await sent(1, async () => {
    await page.locator('.msg-assistant').last().locator('button', { hasText: 'Retry' }).click();
    await page.waitForFunction(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return !!m.versions && !m.pending && document.getElementById('send').getAttribute('aria-label') === 'Send message'; }, null, { timeout: 60000, polling: 50 });
  }));
  pin.check('a work plan: the chat as kept', await ui.sl(() => {
    const c = window.__sl.current();
    return { messages: c.messages, plan: { title: c.plan.title, state: c.plan.state, steps: c.plan.steps.map(s => [s.title, s.detail, s.status]) } };
  }));
});

test('the privacy mask: the system text and the messages masked, the sandbox hint not; the second model masks for itself', async () => {
  await set({ system: 'Jan Peeters runs Linux.', memory: { on: true, items: [{ id: 'm1', text: 'Jan Peeters likes Linux.', at: 1 }] },
    mask: { on: true, detect: false, words: ['Linux', 'Jan Peeters'] }, sandbox: { on: true }, compare: { on: true, models: ['anthropic::claude-haiku-5-5', 'deepseek::deepseek-v4-pro'] } });
  await ui.sl(() => window.__sl.sbxLoad(true));
  await fresh();
  const both = async () => [...await sandboxHint()];
  const second = () => page.waitForFunction(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return !!m.compare && m.compare.every(x => !x.busy); }, null, { timeout: 15000 });
  pin.check('the mask: the reply and the second model', await sent(2, async () => { await ask('say: Does Linux suit Jan Peeters?'); await second(); }, { parallel: true, swaps: both }));
  pin.check('the mask: a command with a private value, and the second model', await sent(3, async () => { await ask('run: echo Linux'); await second(); }, { parallel: true, swaps: both }));
  assert.deepEqual(ran, ['echo Linux']);
  pin.check('the mask: the replies as kept', await replies());
});

test('extreme saving: a lean system text, with the hints the question asks for', async () => {
  await use('local', 'local-test-model'); await use('anthropic', 'claude-sonnet-5');
  await set({ system: 'Be kind.', saveTokens: true, saveExtreme: true });
  await fresh();
  app.model.script(req => {
    if (req.stream) return null;
    if (/^You are the router/.test(told(req))) return { text: '{"model":"claude-sonnet-5","web":false,"reason":"a long text"}' };
    if (/^You shorten a chat conversation/.test(told(req))) return { text: 'The user listed sixty rivers.' };
    return null;
  });
  const long = Array.from({ length: 60 }, (_, i) => `River ${i} runs to the sea and is ${i * 7} km long.`).join(' ');
  pin.check('extreme saving: a question that asks for no hint', await sent(2, () => ask('say: ' + long)));
  pin.check('extreme saving: a question that asks for code, a file and a picture', await sent(3, () => ask('say: Make a python chart of those rivers as a pdf file.')));
  pin.check('extreme saving: the replies as kept', await replies());
});

test('saving tokens: the local model answers, then the cloud model is asked instead', async () => {
  await use('local', 'local-test-model'); await use('anthropic', 'claude-sonnet-5');
  await set({ saveTokens: true });
  await fresh();
  app.model.script(req => !req.stream && /^You are the router/.test(told(req)) ? { text: '{"model":"local-test-model","web":false,"reason":"a greeting"}' } : null);
  pin.check('the cloud model instead: the local model answers', await sent(2, () => ask('say: Hello.')));
  pin.check('the cloud model instead: asked again without the router', await sent(1, async () => {
    await page.locator('.msg-assistant').last().locator('button', { hasText: 'instead' }).click();
    await page.waitForFunction(() => { const c = window.__sl.current(), m = c.messages[c.messages.length - 1]; return !!m.versions && !m.pending && document.getElementById('send').getAttribute('aria-label') === 'Send message'; }, null, { timeout: 60000, polling: 50 });
  }));
  pin.check('the cloud model instead: the reply as kept', await replies());
});

test('a link in a message is read before the router chooses', async () => {
  await use('local', 'local-test-model'); await use('anthropic', 'claude-sonnet-5');
  await set({ saveTokens: true });
  await fresh();
  app.model.script(req => !req.stream && /^You are the router/.test(told(req)) ? { text: '{"model":"claude-haiku-5-5","web":false,"reason":"a page to read"}' } : null);
  pin.check('a link: the router, then the reply with the page', await sent(2, () => ask('say: What does https://rivers.example.com/scheldt say?')));
  pin.check('a link: the reply as kept', await replies());
});

test('web search and connectors with a service that has neither: the person is told, the request has no tools', async () => {
  await use('deepseek', 'deepseek-flash');
  await set({ webSearch: true, connectors: [{ id: 'c1', name: 'github', url: 'https://mcp.example.com/mcp', token: '', on: true }] });
  await fresh();
  pin.check('no web search: the request', await sent(1, () => ask('say: Without them then.')));
  assert.deepEqual(await notices(), ['Web search and connectors work with Claude and OpenAI models. This reply is written without them.']);
});

test('sending with no service ready opens Settings; with no local model the person is told', async () => {
  await fresh();
  const none = await sent(0, async () => {
    await ui.sl(() => { const S = window.__sl.S; S.provider = 'openai'; delete S.keys.openai; S.model = 'gpt-6-sol'; });
    await ui.say('Hello?');
    assert.equal(await ui.sl(() => document.getElementById('settings').open), true);
    await ui.sl(() => document.getElementById('settings').close());
    await ui.sl(u => { const S = window.__sl.S; S.provider = 'local'; S.localUrl = u; S.model = ''; }, app.url + 'local/v1');
    await page.click('#send');
  });
  assert.deepEqual(none, []);
  assert.equal(await page.inputValue('#input'), 'Hello?');
  assert.equal(await messages(), 0);
  assert.deepEqual(await notices(), ['No model found on your local server. Load one there, then check the connection in Settings.']);
  await page.fill('#input', '');
});

test('after a reply: it is read aloud, its cost is counted, and the chat gets its name', async () => {
  await set({ autoTitle: true, voice: { autoRead: true, lang: 'en-US', rate: 1, engine: 'auto' } });
  await ui.sl(() => { window.__spoken = []; speechSynthesis.speak = u => window.__spoken.push(u.text); speechSynthesis.cancel = () => {}; });
  await fresh();
  pin.check('after a reply: the reply and the name of the chat', await sent(2, () => ask('say: Hello there. How are you?')));
  await page.waitForFunction(() => window.__sl.current().title === 'Test chat', null, { timeout: 5000 });
  pin.check('after a reply: what was read aloud, counted and named', {
    spoken: await ui.sl(() => window.__spoken), title: await ui.sl(() => window.__sl.current().title),
    spend: await ui.sl(() => Object.values(window.__sl.S.spend.days).reduce((all, day) => ({ ...all, ...day }), {})), replies: await replies() });
  assert.equal(await idle(), true);
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
