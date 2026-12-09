'use strict';
// A discussion between agents as it happens: who answers in which round, on which model and where that runs, who
// could not answer, Stop, and then the model that writes the final answer. Also the local model as an agent, the part
// of Settings (Modes › Multi-agent), and replies of older versions, whose agent steps had fewer fields.
// Pretend services only: the test stack's models answer, and a request is held back in the browser to see the page
// while it waits.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, start;
// The tab says it is in the background, so that the page does not swap its settings for the server's copy halfway.
const background = () => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); };
before(async () => {
  app = await stack(); ui = await open(app);
  await ui.ctx.addInitScript(background); await ui.sl(background);
  await ui.use('anthropic', 'claude-sonnet-5');
  start = await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); return JSON.stringify(S); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ---- what left the page ---- */
const sysOf = r => r.format === 'anthropic' ? r.body.system || '' : ((r.body.messages || []).find(m => m.role === 'system') || {}).content || r.body.instructions || '';
const bodySys = b => typeof b.system === 'string' ? b.system : ((b.messages || []).find(m => m.role === 'system') || {}).content || b.instructions || '';
const agentOf = r => (/You are "([^"]+)", one of/.exec(sysOf(r)) || [])[1] || '';
const sent = () => app.model.requests.filter(r => agentOf(r));
const seats = () => sent().map(r => `${agentOf(r)}: ${r.provider}, ${r.body.model}`).sort();
// The pretend model as a panel: every agent says who it is and in which round; the chat model writes the final answer.
const panelists = r => agentOf(r) ? { text: `${agentOf(r)} thinks ${/This is round \d of \d/.test(sysOf(r)) ? 'again' : 'first'}.` } : r.stream ? { text: 'The final answer.' } : null;
const PANEL = ['Analyst', 'Critic', 'Pragmatist'];

/* ---- the screen ---- */
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const item = label => ui.page.locator('.menu button', { hasText: new RegExp('^' + esc(label)) });
async function plus(...labels) { await ui.page.click('#attach'); for (const l of labels) await item(l).click(); }
const shut = () => ui.page.keyboard.press('Escape');
const pills = () => ui.page.locator('#modes .pill-text').allInnerTexts();
const heads = () => ui.page.locator('.menu .menu-head').allInnerTexts();
const toast = () => ui.page.locator('#toast').textContent();
const answer = () => ui.page.locator('.msg-assistant').last();
// The rows of the steps above the last answer as 'name | model · place', their states, the round headings and the
// line above them. Read as text, so that it works while the box is folded too.
const steps = () => answer().locator('.step-row').evaluateAll(rows => rows.map(r => [...r.querySelectorAll('.step-label, .step-sub')].map(x => x.textContent).join(' | ')));
const states = () => answer().locator('.step-row').evaluateAll(rows => rows.map(r => (r.querySelector('.step-state') || {}).textContent || ''));
const rounds = () => answer().locator('.step-round').allTextContents();
const head = () => answer().locator('.steps-head .step-label').textContent();
// What a screen reader gets for an element of the last answer (a CSS selector within it): its role and its name, from
// the accessibility tree of the browser.
async function heard(within, p = ui.page) {
  const cdp = await p.context().newCDPSession(p);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '.msg-assistant ' + within });
    const [n] = (await cdp.send('Accessibility.getPartialAXTree', { nodeId: nodeIds[nodeIds.length - 1], fetchRelatives: false })).nodes;
    return { role: n.role ? n.role.value : '', name: n.name ? n.name.value : '' };
  } finally { await cdp.detach().catch(() => {}); }
}
async function confirm(yes) {
  await ui.page.locator('#confirm[open]').waitFor();
  const asked = [await ui.page.locator('#cfTitle').innerText(), await ui.page.locator('#cfText').innerText(), await ui.page.locator('#cfYes').innerText()];
  await ui.page.click(yes ? '#cfYes' : '#cfNo');
  return asked;
}

/* ---- waiting, holding back ---- */
const until = async (fn, what, ms = 10000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited in vain for ' + what); await new Promise(r => setTimeout(r, 25)); } };
// hold(pick) keeps every request to a model whose body fits pick in the browser (in tab p, the first one unless said),
// until release() lets them go on; drop() throws away what the page itself gave up on (a reply that was stopped).
const MODEL = url => /\/(messages|chat\/completions|responses)$/.test(url.pathname);
const gates = [];
async function hold(pick, p = ui.page) {
  const waiting = []; let opened = false;
  const handler = route => { let b = null; try { b = route.request().postDataJSON(); } catch {} if (opened || !b || !pick(b)) return route.fallback(); waiting.push(route); };
  await p.route(MODEL, handler);
  const end = how => async () => { opened = true; for (const r of waiting.splice(0)) await r[how]().catch(() => {}); await p.unroute(MODEL, handler).catch(() => {}); };
  const gate = { count: () => waiting.length, release: end('fallback'), drop: end('abort') };
  gates.push(gate); return gate;
}
// The request of these agents (a name, or names as 'Analyst|Pragmatist') in this round.
const agentIn = (who, round) => b => { const sys = bodySys(b), later = /This is round (\d) of \d/.exec(sys); return new RegExp(`You are "(${who})"`).test(sys) && (later ? +later[1] : 1) === round; };

// The settings of a new account in tab t, with more settings over them.
const settle = (t, more) => t.sl(([was, more]) => {
  const S = window.__sl.S; Object.keys(S).forEach(k => delete S[k]); Object.assign(S, JSON.parse(was));
  for (const [k, v] of Object.entries(more)) S[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...S[k], ...v } : v;
  window.__sl.saveSettings(); window.__sl.renderModes();
}, [start, more]);
// Every test starts with nothing running, the settings of a new account with Claude Sonnet 5 as the chat model, an
// empty new chat and no requests remembered. local: a model on this computer is connected too. set: more settings.
async function fresh({ local = false, set = {} } = {}) {
  for (const g of gates.splice(0)) await g.drop();
  app.model.script(null);
  await shut();
  await ui.sl(() => { const d = document.getElementById('settings'); if (d.open) document.getElementById('setClose').click(); });
  await ui.sl(() => { const b = document.querySelector('#send'); if (b.getAttribute('aria-label') === 'Stop reply') b.click(); });
  await ui.page.waitForSelector('#send[aria-label="Send message"]');
  await settle(ui, set);
  if (local) await ui.use('local', 'local-test-model');
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.page.click('#newChat');
  app.model.requests.length = 0;
}

test('agents of one round show as answering at the same time, then answered, under a round heading', async () => {
  await fresh({ set: { council: { on: true, rounds: 2 } } });
  app.model.script(panelists);
  const critic = await hold(agentIn('Critic', 1)), others = await hold(agentIn('Analyst|Pragmatist', 1));
  const final = await hold(b => /Now write the final answer for the user/.test(bodySys(b)));
  await ui.say('Should we move the office?');
  await until(() => critic.count() === 1 && others.count() === 2, 'the three agents of round 1');
  // the three at work at the same time, each with its colour, its model and where it runs
  assert.match(await head(), /^Round 1 of 2 · Analyst, Critic and Pragmatist are answering… \d:\d\d$/);
  assert.deepEqual(await steps(), PANEL.map(who => `${who} | Claude Sonnet 5 · Anthropic`));
  assert.deepEqual(await states(), Array(3).fill('Answering…'));
  assert.equal(await answer().locator('.step.is-live .step-state .live-dot').count(), 3);
  assert.deepEqual(await answer().locator('.step .agent-dot').evaluateAll(l => l.map(d => d.dataset.i)), ['1', '2', '3']);
  assert.deepEqual(await rounds(), ['Round 1 · 0 of 3 answered']);
  assert.equal(await answer().locator('.steps-head .step-stop').getAttribute('title'), 'Stop this reply (Esc)');
  // two answer; the round waits for the third
  await others.release();
  await until(async () => (await states()).join() === 'Answered,Answering…,Answered', 'the Analyst and the Pragmatist to answer');
  assert.match(await head(), /^Round 1 of 2 · Critic is still answering… \d:\d\d$/);
  assert.deepEqual(await rounds(), ['Round 1 · 2 of 3 answered']);
  assert.equal(await answer().locator('.step.is-live').count(), 1);
  assert.deepEqual(sent().map(agentOf).sort(), ['Analyst', 'Pragmatist'], 'round 2 does not start before the whole of round 1 answered');
  // then round 2, all three at once, and the model that writes the final answer
  await critic.release();
  await until(() => final.count() === 1, 'the final answer');
  assert.deepEqual(await rounds(), ['Round 1 · 3 of 3 answered', 'Round 2 · 3 of 3 answered']);
  assert.match(await head(), /^Writing the final answer with Claude Sonnet 5… \d:\d\d$/);
  assert.equal((await steps()).pop(), 'Final answer | Claude Sonnet 5 · Anthropic');
  assert.equal((await states()).pop(), 'Writing…');
  await final.release();
  await ui.reply(/The final answer\./);
  assert.equal(await head(), '3 agents discussed in 2 rounds');
  assert.deepEqual(await states(), [...Array(6).fill('Answered'), '']);
  assert.equal(await answer().locator('.steps-head .step-stop').count(), 0);
  // a version of the app from before the row of the final answer draws a step it does not know as 'Used <name>'
  assert.equal(await ui.sl(() => window.__sl.current().messages.at(-1).steps.find(s => s.t === 'agent-final').name), 'Claude Sonnet 5 (Anthropic) for the final answer');
  // what each agent said opens under its row
  await answer().locator('summary.steps-head').click();
  await answer().locator('summary.step-row', { hasText: 'Pragmatist' }).first().click();
  assert.equal(await answer().locator('details.step[open] .step-body').innerText(), 'Pragmatist thinks first.');
});

test('a failed agent says why and the others go on', async () => {
  await fresh({ set: { council: { on: true, rounds: 2 } } });
  app.model.script(r => agentOf(r) === 'Critic' ? { error: { status: 500, message: 'The critic is out.' } } : panelists(r));
  await ui.say('Should we paint the office?');
  await ui.reply(/The final answer\./);
  assert.equal(await head(), '3 agents discussed in 2 rounds, 1 could not answer');
  assert.deepEqual(await states(), ['Answered', 'Could not answer', 'Answered', 'Answered', 'Could not answer', 'Answered', '']);
  assert.deepEqual(await rounds(), ['Round 1 · 2 of 3 answered', 'Round 2 · 2 of 3 answered']);
  // in the colour of danger, and opened it says why
  const bad = answer().locator('.step.is-bad').first();
  assert.equal(await bad.getAttribute('data-state'), 'failed');
  assert.equal(await bad.locator('.step-state').evaluate(s => { const probe = document.createElement('span'); probe.style.color = 'var(--danger)'; document.body.appendChild(probe);
    const same = getComputedStyle(s).color === getComputedStyle(probe).color; probe.remove(); return same; }), true);
  await answer().locator('summary.steps-head').click();
  await bad.locator('summary').click();
  assert.equal(await bad.locator('.step-body').innerText(), "Anthropic's API had a problem. The other agents went on without it.");
  // round 2 reads the two that answered
  const two = sent().filter(r => /This is round 2 of 2/.test(sysOf(r)));
  assert.equal(two.length, 3);
  for (const r of two) { assert.match(sysOf(r), /### Analyst\nAnalyst thinks first\./); assert.doesNotMatch(sysOf(r), /### Critic/); }
  // a reason that does not name the service is named by the note
  app.model.script(r => agentOf(r) === 'Analyst' ? { error: { status: 429, message: 'Slow down.' } } : panelists(r));
  await ui.say('And the floor?');
  await ui.reply(/The final answer\./);
  await answer().locator('summary.steps-head').click();
  await answer().locator('.step.is-bad summary').first().click();
  assert.equal(await answer().locator('.step.is-bad .step-body').first().innerText(), 'Anthropic had a problem: rate or spending limit reached. Slow down. The other agents went on without it.');
});

test('Stop in the head stops the discussion and marks the unfinished agents', async () => {
  await fresh({ set: { council: { on: true, rounds: 2 } } });
  app.model.script(panelists);
  let gate = await hold(agentIn('Critic', 1));
  await ui.say('Should we move the office?');
  await until(async () => gate.count() === 1 && (await states()).join() === 'Answered,Answering…,Answered', 'the Critic to be the last one at work');
  // a click on Stop goes no further than Stop: the line it is in folds the box on a click
  await answer().evaluate(m => { window.stepsClicks = 0; m.addEventListener('click', () => { window.stepsClicks++; }); });
  await answer().locator('.steps-head .step-stop').click();
  await ui.reply(/You stopped this reply/);
  await gate.drop();
  assert.equal(await ui.page.evaluate(() => window.stepsClicks), 0);
  assert.equal(await ui.page.getAttribute('#send', 'aria-label'), 'Send message');
  assert.equal(await head(), 'Stopped in round 1: 2 of 3 agents answered');
  assert.deepEqual(await states(), ['Answered', 'Stopped', 'Answered']);
  assert.deepEqual(app.model.requests.map(r => agentOf(r) || (r.stream ? 'the final answer' : 'something else')).sort(), ['Analyst', 'Pragmatist'], 'round 2 and the final answer never left the page');
  assert.equal(await answer().locator('.msg-actions button', { hasText: 'Retry' }).count(), 1);
  // Esc in the message box stops a discussion too, and Retry starts it again
  gate = await hold(agentIn('Critic', 1));
  await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  await until(async () => gate.count() === 1 && (await states()).join() === 'Answered,Answering…,Answered', 'the Critic again');
  await ui.page.focus('#input'); await ui.page.keyboard.press('Escape');
  await ui.reply(/You stopped this reply/);
  await gate.drop();
  assert.deepEqual(await states(), ['Answered', 'Stopped', 'Answered']);
  // Enter on Stop stops it too, and the focus then goes to the message box, not to the top of the page
  gate = await hold(agentIn('Critic', 1));
  await answer().locator('.msg-actions button', { hasText: 'Retry' }).click();
  await until(async () => gate.count() === 1 && (await states()).join() === 'Answered,Answering…,Answered', 'the Critic once more');
  await answer().locator('.steps-head .step-stop').focus();
  await ui.page.keyboard.press('Enter');
  await ui.reply(/You stopped this reply/);
  await gate.drop();
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input');
});

test('Stop in the head works when it is held down a moment, with the mouse or with Space, while the final answer is written', async () => {
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  // The final answer comes a word at a time, and the box with the steps is drawn anew with every word. A person lets
  // go of a button a moment after pressing it; by then the Stop that was pressed may have been drawn anew.
  const words = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
  app.model.script(r => agentOf(r) ? { text: `${agentOf(r)} thinks first.` } : r.stream ? { text: words, slow: true } : null);
  const writing = () => ui.page.waitForFunction(() => (((([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText) || '').match(/word\d+/g) || []).length >= 3, null, { timeout: 20000 });
  const stop = () => answer().locator('.steps-head .step-stop');
  await ui.say('Tell me a long story.');
  await writing();
  assert.match(await head(), /^Writing the final answer with Claude Sonnet 5… \d:\d\d$/);
  const at = await stop().boundingBox();
  await ui.page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await ui.page.mouse.down(); await ui.page.waitForTimeout(150); await ui.page.mouse.up();
  await ui.reply(/You stopped this reply/);
  assert.equal(await head(), '3 agents discussed');
  assert.deepEqual(await states(), ['Answered', 'Answered', 'Answered', 'Stopped']);
  assert.ok(((await answer().innerText()).match(/word\d+/g) || []).length < 100, 'the rest of the answer was not written');
  // Space, held as long
  await ui.say('Tell me another long story.');
  await writing();
  await stop().focus();
  await ui.page.keyboard.down(' '); await ui.page.waitForTimeout(150); await ui.page.keyboard.up(' ');
  await ui.reply(/You stopped this reply/);
  assert.deepEqual(await states(), ['Answered', 'Answered', 'Answered', 'Stopped']);
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input');
  assert.equal(await ui.page.locator('#input').inputValue(), '', 'Space went to the Stop, not into the message box');
  // in a narrow window too: whoever stops with a key has a keyboard, so the focus goes to the message box there as well
  await ui.page.setViewportSize({ width: 600, height: 900 });
  try {
    if (await ui.page.isVisible('#backdrop')) await ui.page.click('#backdrop');          // the side panel lies over the chat there
    await ui.say('And one more long story.');
    await writing();
    await stop().focus(); await ui.page.keyboard.press('Enter');
    await ui.reply(/You stopped this reply/);
    await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input');
  } finally {
    await ui.page.setViewportSize({ width: 1280, height: 900 });
    if (await ui.page.evaluate(() => document.getElementById('app').classList.contains('side-closed'))) await ui.page.click('#openSide');
  }
});

test('while a command of the final answer waits for an OK, the row of the final answer says it waits too', async () => {
  await fresh({ set: { council: { on: true, rounds: 1 }, sandbox: { on: true, approve: 'always' } } });
  app.model.script(r => agentOf(r) ? { text: `${agentOf(r)} thinks first.` } : null);      // the model of the final answer asks to run it
  await ui.say('run: echo hi');
  await answer().locator('.cmd-ask').waitFor();
  assert.match(await head(), /^Waiting for your OK… \d:\d\d$/);
  assert.deepEqual((await steps()).slice(-2), ['Final answer | Claude Sonnet 5 · Anthropic', 'Wants to run a command | echo hi']);
  assert.deepEqual((await states()).slice(-2), ['Waiting…', ''], 'not Writing… under Waiting for your OK…');
  await answer().locator('.steps-head .step-stop').click();
  await ui.reply(/You stopped this reply/);
  assert.deepEqual((await states()).slice(-2), ['Stopped', '']);
});

test('a screen reader is told who is answering, each round and how the discussion ended, in a status line outside the thread', async () => {
  await fresh({ set: { council: { on: true, rounds: 2 } } });
  app.model.script(panelists);
  // The line is not in the thread, which is drawn anew with every word of a reply; each text it is given is recorded.
  assert.deepEqual(await ui.sl(() => { const l = document.getElementById('replyNews'); return l && [l.getAttribute('role'), document.getElementById('thread').contains(l)]; }), ['status', false]);
  await ui.sl(() => {
    window.told = [];
    new MutationObserver(rs => rs.forEach(r => r.addedNodes.forEach(n => window.told.push(n.textContent)))).observe(document.getElementById('replyNews'), { childList: true });
  });
  const told = () => ui.page.evaluate(() => window.told.slice());
  const critic = await hold(agentIn('Critic', 1)), others = await hold(agentIn('Analyst|Pragmatist', 1)), critic2 = await hold(agentIn('Critic', 2));
  const final = await hold(b => /Now write the final answer for the user/.test(bodySys(b)));
  await ui.say('Should we move the office?');
  await until(() => critic.count() === 1 && others.count() === 2, 'the three agents of round 1');
  // the clock of the line above the steps is for the eyes only: it counts every second
  assert.equal(await answer().locator('.steps-head .is-timed').getAttribute('aria-hidden'), 'true');
  const news = (text, what) => until(async () => (await told()).includes(text), what);
  await others.release();
  await news('Round 1 of 2 · Critic is still answering…', 'the news that the Critic is the last one of round 1');
  await critic.release();
  await news('Round 2 of 2 · Critic is still answering…', 'the news that the Critic is the last one of round 2');
  await critic2.release();
  await until(() => final.count() === 1, 'the final answer');
  await final.release();
  await ui.reply(/The final answer\./);
  await until(async () => (await told()).pop() === '3 agents discussed in 2 rounds', 'the news of the end');
  const all = await told(), at = t => all.indexOf(t);
  assert.equal(all[0], 'Round 1 of 2 · Analyst, Critic and Pragmatist are answering…');
  assert.ok(at('Round 1 of 2 · Critic is still answering…') < at('Round 2 of 2 · Critic is still answering…'), JSON.stringify(all));
  assert.deepEqual(all.slice(-2), ['Writing the final answer with Claude Sonnet 5…', '3 agents discussed in 2 rounds']);
  assert.deepEqual(all.filter((t, i) => t === all[i - 1]), [], 'each news is told once');
  assert.deepEqual(all.filter(t => /\d:\d\d|Stop/.test(t)), [], 'neither the clock nor Stop');
  // the thread drawn again later tells nothing more
  await ui.sl(() => window.__sl.renderAll());
  await new Promise(r => setTimeout(r, 300));
  assert.equal((await told()).length, all.length);
});

test('the line above a discussion is named by its words alone, and Stop in it stays a button of its own', async () => {
  await fresh({ set: { council: { on: true, rounds: 2 } } });
  app.model.script(panelists);
  const gate = await hold(agentIn('Analyst|Critic|Pragmatist', 1));
  await ui.say('Should we move the office?');
  await until(() => gate.count() === 3, 'the three agents of round 1');
  assert.match(await head(), /^Round 1 of 2 · Analyst, Critic and Pragmatist are answering… \d:\d\d$/);
  assert.equal((await heard('summary.steps-head')).name, 'Round 1 of 2 · Analyst, Critic and Pragmatist are answering…', 'without the clock, and without Stop');
  assert.deepEqual(await heard('.steps-head .step-stop'), { role: 'button', name: 'Stop' });
  await gate.release();
  await ui.reply(/The final answer\./);
  assert.equal((await heard('summary.steps-head')).name, '3 agents discussed in 2 rounds');
});

test('a Stop that has the focus when the discussion ends by itself gives the focus to the message box', async () => {
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  app.model.script(panelists);
  const final = await hold(b => /Now write the final answer for the user/.test(bodySys(b)));
  await ui.say('Should we move the office?');
  await until(() => final.count() === 1, 'the final answer');
  await answer().locator('.steps-head .step-stop').focus();
  await final.release();
  await ui.reply(/The final answer\./);
  assert.equal(await answer().locator('.steps-head .step-stop').count(), 0);
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input', null, { timeout: 5000 });
});

test('Esc on Stop stops the discussion, as its title says, and the focus goes to the message box', async () => {
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  app.model.script(panelists);
  const gate = await hold(agentIn('Critic', 1));
  await ui.say('Should we move the office?');
  await until(async () => gate.count() === 1 && (await states()).join() === 'Answered,Answering…,Answered', 'the Critic to be the last one at work');
  const stop = answer().locator('.steps-head .step-stop');
  assert.equal(await stop.getAttribute('title'), 'Stop this reply (Esc)');
  await stop.focus();
  await ui.page.keyboard.press('Escape');
  await ui.reply(/You stopped this reply/, 5000);
  await gate.drop();
  assert.deepEqual(await states(), ['Answered', 'Stopped', 'Answered']);
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input', null, { timeout: 5000 });
});

test('on a touch screen Stop in the line above a discussion and the rounds of Settings › Modes are 40px touch targets', async () => {
  await fresh();
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  try {
    await phone.sl(background);
    await settle(phone, { council: { on: true, rounds: 1 } });
    await phone.use('anthropic', 'claude-sonnet-5');
    app.model.script(panelists);
    const final = await hold(b => /Now write the final answer for the user/.test(bodySys(b)), p);
    await phone.say('Should we move the office?');
    await until(() => final.count() === 1, 'the final answer');
    const line = p.locator('.msg-assistant').last().locator('summary.steps-head'), stop = line.locator('.step-stop');
    const s = await stop.boundingBox(), h = await line.boundingBox();
    assert.ok(s.width >= 40 && s.height >= 40, `Stop is ${s.width}x${s.height}`);
    assert.ok(s.y >= h.y - 0.5 && s.y + s.height <= h.y + h.height + 0.5, `Stop stays in its line: ${JSON.stringify([s, h])}`);
    // a tap on it stops the reply
    await stop.tap();
    await phone.reply(/You stopped this reply/, 10000);
    await final.drop();
    // the number of rounds, in Settings › Modes › Multi-agent
    await phone.sl(() => window.__sl.openSettingsTab('modes'));
    const rounds = await p.$$eval('#councilRounds .seg-btn', b => b.map(x => { const r = x.getBoundingClientRect(); return `${x.textContent}: ${Math.round(r.width)}x${Math.round(r.height)}`; }));
    assert.equal(rounds.length, 3);
    assert.deepEqual(rounds.filter(r => /: (\d+)x(\d+)$/.exec(r).slice(1).some(n => +n < 40)), []);
    assert.deepEqual(phone.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await phone.close(); }
});

test('a local model can be chosen for an agent, and with Mix it joins only when switched on', async () => {
  // without a local model, the agent's menu leads to connecting one
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  await plus('Multi-agent', 'Critic');
  assert.deepEqual(await heads(), ['Model', 'On your computer', 'Anthropic']);
  assert.equal(await item('Connect a local model').getAttribute('aria-haspopup'), 'dialog');
  await item('Connect a local model').click();
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'fLocal');
  await ui.sl(() => document.getElementById('setClose').click());
  await ui.page.waitForFunction(() => !document.getElementById('settings').open);

  await fresh({ local: true, set: { keys: { openai: 'sk-test-openai' }, council: { on: true, rounds: 1 } } });
  await plus('Multi-agent', 'Critic');
  assert.deepEqual(await heads(), ['Model', 'On your computer', 'Anthropic', 'OpenAI']);
  await item('local-test-model').click();
  assert.equal(await item('local-test-model').getAttribute('aria-checked'), 'true');
  await item('Back').click();
  assert.equal(await item('Critic').innerText(), 'Critic\nlocal-test-model · on your computer, free');
  // in the mix the local model is offered, not assumed
  await item('Mix AI services').click();
  assert.match(await item('Local model').innerText(), /^Local model\nNot used in the discussion/);
  assert.match(await item('Mix AI services').innerText(), /Agents take turns on Anthropic, OpenAI$/);
  await shut();
  app.model.script(panelists);
  await ui.say('Where should we meet?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(seats(), ['Analyst: anthropic, claude-sonnet-5', 'Critic: local, local-test-model', 'Pragmatist: anthropic, claude-sonnet-5']);
  assert.equal((await steps())[1], 'Critic | local-test-model · on your computer');
  // switched on, it takes its turn
  await plus('Multi-agent', 'Local model', 'Use Local model in the discussion');
  assert.equal(await item('Use Local model in the discussion').getAttribute('aria-checked'), 'true');
  await item('Back').click();
  assert.match(await item('Local model').innerText(), /Takes part, with local-test-model, free/);
  assert.match(await item('Mix AI services').innerText(), /Agents take turns on Anthropic, OpenAI, Local model$/);
  // an agent without a model of its own takes its turn in the mix, and its menu says on which model
  assert.equal(await item('Pragmatist').innerText(), 'Pragmatist\nMixed: local-test-model · on your computer, free');
  await item('Pragmatist').click();
  assert.equal(await item('Same as the chat model').innerText(), 'Same as the chat model\nWith Mix AI services on: local-test-model · on your computer, free');
  assert.equal(await item('Same as the chat model').getAttribute('aria-checked'), 'true');
  await item('Back').click();
  await shut();
  assert.deepEqual(await pills(), ['3 agents, mixed']);
  app.model.requests.length = 0;
  await ui.say('And when?');
  await until(async () => (await ui.page.locator('.msg-assistant').count()) === 2, 'the second reply');
  await ui.reply(/The final answer\./);
  assert.deepEqual(seats(), ['Analyst: anthropic, claude-sonnet-5', 'Critic: local, local-test-model', 'Pragmatist: local, local-test-model']);
  assert.deepEqual(await steps(), ['Analyst | Claude Sonnet 5 · Anthropic', 'Critic | local-test-model · on your computer', 'Pragmatist | local-test-model · on your computer', 'Final answer | Claude Sonnet 5 · Anthropic']);
});

test('an old chat with agent steps of the old shape still shows them', async () => {
  await fresh();
  await ui.sl(() => {
    const sl = window.__sl, now = Date.now();
    sl.chats.push({ id: 'old-agents', title: 'An old discussion', pinned: false, createdAt: now, updatedAt: now, messages: [
      { role: 'user', content: [{ type: 'text', text: 'Should we move?' }] },
      { role: 'assistant', provider: 'anthropic', model: 'claude-sonnet-5', content: [{ type: 'text', text: 'Yes, move.' }], steps: [
        { t: 'agent', who: 'Analyst', round: 1, label: 'Analyst, round 1', reason: 'Claude Sonnet 5 (Claude)', text: 'Move.', done: true },
        { t: 'agent', who: 'Critic', round: 1, label: 'Critic, round 1', reason: "Claude Sonnet 5 could not answer: Anthropic's API had a problem. Choose Retry to send the message again.", text: '', done: true },
        { t: 'agent', who: 'Analyst', round: 2, label: 'Analyst, round 2', reason: 'gpt-6-sol (ChatGPT)', text: 'Still move.', done: true }] }] });
    sl.saveChats(); sl.openChat('old-agents');
  });
  await ui.page.locator('.msg-assistant', { hasText: 'Yes, move.' }).waitFor();
  assert.equal(await head(), '2 agents discussed in 2 rounds');
  assert.deepEqual(await steps(), ['Analyst, round 1 | Claude Sonnet 5 (Claude)', "Critic, round 1 | Claude Sonnet 5 could not answer: Anthropic's API had a problem. Choose Retry to send the message again.",
    'Analyst, round 2 | gpt-6-sol (ChatGPT)']);
  assert.deepEqual([await rounds(), await states()], [[], ['', '', '']]);
  assert.equal(await answer().locator('.agent-dot, .step-stop').count(), 0);
  await answer().locator('summary.steps-head').click();
  await answer().locator('summary.step-row', { hasText: 'Analyst, round 2' }).click();
  assert.equal(await answer().locator('details.step[open] .step-body').innerText(), 'Still move.');
});

test('Settings › Modes › Multi-agent: the same switches, the agents with their models, and the services of the mix', async () => {
  await fresh({ set: { keys: { openai: 'sk-test-openai' } } });
  await plus('Multi-agent', 'Settings');
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'councilOn');
  const foot = () => ui.page.locator('#setFootNote').innerText();
  const box = ui.page.locator('#setCouncil');
  assert.equal(await box.locator('[data-row="councilOn"] .set-row-desc').innerText(), 'Several agents discuss, then one final answer. About 7 requests per question; agents on your computer cost nothing.');
  await ui.page.check('#councilOn');
  assert.equal(await foot(), 'Saved: Multi-agent discussion');
  assert.deepEqual(await pills(), ['3 agents']);
  await box.locator('#councilRounds button', { hasText: '3' }).click();
  assert.equal(await ui.sl(() => window.__sl.S.council.rounds), 3);
  assert.match(await box.locator('[data-row="councilOn"] .set-row-desc').innerText(), /About 10 requests per question/);
  // the agents, each with a model to choose
  assert.equal(await ui.page.locator('#ss-councilAgents').innerText(), 'Agents (3)');
  assert.deepEqual(await box.locator('.set-list .pn-main b').allInnerTexts(), PANEL);
  await ui.page.selectOption('#councilModel-' + await ui.sl(() => window.__sl.S.council.agents[1].id), 'openai::gpt-6-luna');
  assert.equal(await foot(), 'Saved: Model for Critic');
  assert.equal(await ui.sl(() => window.__sl.S.council.agents[1].model), 'openai::gpt-6-luna');
  // an agent is added and edited with the keyboard, and the focus stays where the work is
  const focused = () => ui.page.evaluate(() => { const a = document.activeElement; return a ? (a.getAttribute('aria-label') || a.textContent).trim() : ''; });
  await box.locator('.set-action', { hasText: 'Add agent' }).focus();
  await ui.page.keyboard.press('Enter');
  await ui.page.locator('#editor[open]').waitFor();
  await ui.page.keyboard.type('Lawyer'); await ui.page.keyboard.press('Tab'); await ui.page.keyboard.type('Read the small print.');
  await ui.page.keyboard.press('Control+Enter');
  await until(async () => (await ui.page.locator('#ss-councilAgents').innerText()) === 'Agents (4)', 'four agents');
  assert.equal(await toast(), 'Agent saved');
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.classList.contains('set-action'));
  await box.getByRole('button', { name: 'Options for Lawyer' }).focus();
  await ui.page.keyboard.press('Enter');
  await item('Edit name and role').focus(); await ui.page.keyboard.press('Enter');
  await ui.page.locator('#editor[open]').waitFor();
  await ui.page.fill('#ed-name', 'Notary');
  await ui.page.keyboard.press('Enter');
  await until(async () => (await box.locator('.set-list .pn-main b').allInnerTexts()).includes('Notary'), 'the new name');
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.getAttribute('aria-label') === 'Options for Notary');
  // removing one asks; like every list of Settings it has no Undo, and the focus goes to the agent that takes its place
  await box.getByRole('button', { name: 'Options for Critic' }).focus();
  await ui.page.keyboard.press('Enter');
  assert.deepEqual(await ui.page.locator('.menu button').allInnerTexts(), ['Edit name and role', 'Remove this agent']);
  await item('Remove this agent').focus(); await ui.page.keyboard.press('Enter');
  await ui.page.locator('#confirm[open]').waitFor();
  assert.deepEqual([await ui.page.locator('#cfTitle').innerText(), await ui.page.locator('#cfText').innerText(), await ui.page.locator('#cfYes').innerText()],
    ['Remove Critic?', 'It no longer takes part in discussions. Your chats stay as they are.', 'Remove agent']);
  await ui.page.focus('#cfYes'); await ui.page.keyboard.press('Enter');
  await until(async () => (await ui.page.locator('#ss-councilAgents').innerText()) === 'Agents (3)', 'three agents');
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.getAttribute('aria-label') === 'Options for Pragmatist');
  assert.equal(await toast(), 'Agent removed');
  assert.equal(await foot(), 'Changes are saved as you make them.');
  assert.equal(await ui.page.isVisible('#setUndo'), false);
  assert.deepEqual(await pills(), ['3 agents']);
  assert.deepEqual(await ui.sl(() => window.__sl.S.council.agents.map(a => a.name)), ['Analyst', 'Pragmatist', 'Notary']);
  // the last agent of the list gives the focus to the one before it
  await box.getByRole('button', { name: 'Options for Notary' }).click();
  await item('Remove this agent').click();
  await confirm(true);
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.getAttribute('aria-label') === 'Options for Pragmatist');
  assert.equal(await focused(), 'Options for Pragmatist');
  // no local model yet: a way to connect one
  assert.equal(await box.locator('[data-row]', { hasText: 'No local model' }).locator('button').innerText(), 'Connect');
  // Mix AI services, with a row per service under it
  assert.equal(await ui.page.isDisabled('#councilUse-openai'), true, 'the services follow the switch above them');
  await ui.page.check('#councilMix');
  assert.equal(await foot(), 'Saved: Mix AI services');
  await ui.page.uncheck('#councilUse-openai');
  assert.equal(await foot(), 'Saved: Use OpenAI in the discussion');
  assert.deepEqual(await ui.sl(() => window.__sl.S.council.svcs), ['anthropic', 'deepseek']);
  await ui.page.selectOption('#councilSvcModel-anthropic', 'claude-haiku-5-5');
  assert.deepEqual(await ui.sl(() => window.__sl.S.council.svcModel), { anthropic: 'claude-haiku-5-5' });
  assert.equal(await box.locator('[data-row]', { hasText: 'DeepSeek' }).locator('button').innerText(), 'Add a key to use it');
  assert.equal(await box.locator('[data-row]', { hasText: /^Local model/ }).locator('button').innerText(), 'Connect');
  await ui.sl(() => document.getElementById('setClose').click());
});
