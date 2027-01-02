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
// The instructions of a request: a request to Claude for a reply sends them as text blocks with a cache marker (SEND step 4).
const sysOf = r => r.format === 'anthropic' ? [].concat(r.body.system || []).map(b => typeof b === 'string' ? b : b.text || '').join('\n') : ((r.body.messages || []).find(m => m.role === 'system') || {}).content || r.body.instructions || '';
const bodySys = b => b.system ? [].concat(b.system).map(x => typeof x === 'string' ? x : x.text || '').join('\n') : ((b.messages || []).find(m => m.role === 'system') || {}).content || b.instructions || '';
// What a request tells the model besides the conversation: the instructions, and for Claude the note for this message
// after the person's words in the newest question (what the agents said goes there, SEND step 4).
const bodyTold = b => { const u = [...(b.messages || b.input || [])].reverse().find(m => m.role === 'user'), c = u ? u.content : '';
  return bodySys(b) + '\n' + (typeof c === 'string' ? c : (c || []).map(x => x.text || '').join('\n')); };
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
// Esc, and again while a menu is open: since IMPROVE1 (note 14) Esc in a menu of the + menu goes back to the + menu first.
const shut = async () => { await ui.page.keyboard.press('Escape'); for (let i = 0; i < 3 && await ui.page.locator('.menu').count(); i++) await ui.page.keyboard.press('Escape'); };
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
  const final = await hold(b => /Now write the final answer for the user/.test(bodyTold(b)));
  await ui.say('Should we move the office?');
  await until(() => critic.count() === 1 && others.count() === 2, 'the three agents of round 1');
  // the three at work at the same time, each with its colour, its model and where it runs
  assert.match(await head(), /^Round 1 of 2 · Analyst, Critic and Pragmatist are answering… \d:\d\d$/);
  assert.deepEqual(await steps(), PANEL.map(who => `${who} | Claude Sonnet 5 · Anthropic`));
  assert.deepEqual(await states(), Array(3).fill('Answering…'));
  assert.equal(await answer().locator('.step.is-live .step-state .live-dot').count(), 3);
  assert.deepEqual(await answer().locator('.step .agent-dot').evaluateAll(l => l.map(d => d.dataset.i)), ['1', '2', '3']);
  assert.deepEqual(await rounds(), ['Round 1 · 0 of 3 answered']);
  assert.equal(await answer().locator('.steps-wrap > .step-stop').getAttribute('title'), 'Stop this reply (Esc)');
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
  // The count of round 2 is drawn with the last answer of the round; on a busy machine that can come a moment after the
  // request for the final answer went out, so wait for it rather than read it once.
  await until(async () => (await rounds()).join() === 'Round 1 · 3 of 3 answered,Round 2 · 3 of 3 answered', 'round 2 counted whole');
  assert.match(await head(), /^Writing the final answer with Claude Sonnet 5… \d:\d\d$/);
  assert.equal((await steps()).pop(), 'Final answer | Claude Sonnet 5 · Anthropic');
  assert.equal((await states()).pop(), 'Writing…');
  await final.release();
  await ui.reply(/The final answer\./);
  assert.equal(await head(), '3 agents discussed in 2 rounds');
  assert.deepEqual(await states(), [...Array(6).fill('Answered'), '']);
  assert.equal(await answer().locator('.steps-wrap > .step-stop').count(), 0);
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
  // a reason that names the service is not named again by the note: here Claude is the site's, and a 429 of Anthropic
  // to it says so (on purpose since IMPROVE1 part 3; the note names the service of a reason that does not, below)
  app.model.script(r => agentOf(r) === 'Analyst' ? { error: { status: 429, message: 'Slow down.' } } : panelists(r));
  await ui.say('And the floor?');
  await ui.reply(/The final answer\./);
  await answer().locator('summary.steps-head').click();
  await answer().locator('.step.is-bad summary').first().click();
  assert.equal(await answer().locator('.step.is-bad .step-body').first().innerText(), 'Claude on this site is over its limit at Anthropic right now. The other agents went on without it.');
});

test('Stop beside the head stops the discussion and marks the unfinished agents', async () => {
  await fresh({ set: { council: { on: true, rounds: 2 } } });
  app.model.script(panelists);
  let gate = await hold(agentIn('Critic', 1));
  await ui.say('Should we move the office?');
  await until(async () => gate.count() === 1 && (await states()).join() === 'Answered,Answering…,Answered', 'the Critic to be the last one at work');
  // a click on Stop goes no further than Stop: the line it is in folds the box on a click
  await answer().evaluate(m => { window.stepsClicks = 0; m.addEventListener('click', () => { window.stepsClicks++; }); });
  await answer().locator('.steps-wrap > .step-stop').click();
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
  await answer().locator('.steps-wrap > .step-stop').focus();
  await ui.page.keyboard.press('Enter');
  await ui.reply(/You stopped this reply/);
  await gate.drop();
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input');
});

test('Stop beside the head works when it is held down a moment, with the mouse or with Space, while the final answer is written', async () => {
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  // The final answer comes a word at a time, and the box with the steps is drawn anew with every word. A person lets
  // go of a button a moment after pressing it; by then the Stop that was pressed may have been drawn anew.
  const words = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
  app.model.script(r => agentOf(r) ? { text: `${agentOf(r)} thinks first.` } : r.stream ? { text: words, slow: true } : null);
  const writing = () => ui.page.waitForFunction(() => (((([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText) || '').match(/word\d+/g) || []).length >= 3, null, { timeout: 20000 });
  const stop = () => answer().locator('.steps-wrap > .step-stop');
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
  await answer().locator('.steps-wrap > .step-stop').click();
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
  const final = await hold(b => /Now write the final answer for the user/.test(bodyTold(b)));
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
  // How the discussion ended and (IMPROVE4 note 17) that the reply in the open chat has ended, with its start, in one
  // line: 'Reply finished after ' and the agents line. Changed on purpose by IMPROVE5 (note 21, n7): on 018f304 the line
  // of the agents was told on its own first, then again in front of 'Reply finished: …' (two lines of news for one end).
  const END = 'Reply finished after 3 agents discussed in 2 rounds: The final answer.';
  await until(async () => (await told()).pop() === END, 'the news of the end');
  const all = await told(), at = t => all.indexOf(t);
  assert.equal(all[0], 'Round 1 of 2 · Analyst, Critic and Pragmatist are answering…');
  assert.ok(at('Round 1 of 2 · Critic is still answering…') < at('Round 2 of 2 · Critic is still answering…'), JSON.stringify(all));
  assert.deepEqual(all.slice(-2), ['Writing the final answer with Claude Sonnet 5…', END]);
  assert.ok(!all.includes('3 agents discussed in 2 rounds'), 'the line of the agents is not told apart when a final reply follows');
  assert.equal(await ui.page.locator('#replyNews').textContent(), END);
  assert.deepEqual(all.filter((t, i) => t === all[i - 1]), [], 'each news is told once');
  assert.deepEqual(all.filter(t => /\d:\d\d|Stop/.test(t)), [], 'neither the clock nor Stop');
  // the thread drawn again later tells nothing more
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  await new Promise(r => setTimeout(r, 300));
  assert.equal((await told()).length, all.length);
});

test('the line above a discussion is named by its words alone, and Stop beside it is a button of its own', async () => {
  await fresh({ set: { council: { on: true, rounds: 2 } } });
  app.model.script(panelists);
  const gate = await hold(agentIn('Analyst|Critic|Pragmatist', 1));
  await ui.say('Should we move the office?');
  await until(() => gate.count() === 3, 'the three agents of round 1');
  assert.match(await head(), /^Round 1 of 2 · Analyst, Critic and Pragmatist are answering… \d:\d\d$/);
  assert.equal((await heard('summary.steps-head')).name, 'Round 1 of 2 · Analyst, Critic and Pragmatist are answering…', 'without the clock, and without Stop');
  assert.deepEqual(await heard('.steps-wrap > .step-stop'), { role: 'button', name: 'Stop' });
  await gate.release();
  await ui.reply(/The final answer\./);
  assert.equal((await heard('summary.steps-head')).name, '3 agents discussed in 2 rounds');
});

test('a Stop that has the focus when the discussion ends by itself gives the focus to the message box', async () => {
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  app.model.script(panelists);
  const final = await hold(b => /Now write the final answer for the user/.test(bodyTold(b)));
  await ui.say('Should we move the office?');
  await until(() => final.count() === 1, 'the final answer');
  await answer().locator('.steps-wrap > .step-stop').focus();
  await final.release();
  await ui.reply(/The final answer\./);
  assert.equal(await answer().locator('.steps-wrap > .step-stop').count(), 0);
  await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input', null, { timeout: 5000 });
});

test('Esc on Stop stops the discussion, as its title says, and the focus goes to the message box', async () => {
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  app.model.script(panelists);
  const gate = await hold(agentIn('Critic', 1));
  await ui.say('Should we move the office?');
  await until(async () => gate.count() === 1 && (await states()).join() === 'Answered,Answering…,Answered', 'the Critic to be the last one at work');
  const stop = answer().locator('.steps-wrap > .step-stop');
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
    const final = await hold(b => /Now write the final answer for the user/.test(bodyTold(b)), p);
    await phone.say('Should we move the office?');
    await until(() => final.count() === 1, 'the final answer');
    const line = p.locator('.msg-assistant').last().locator('summary.steps-head'), stop = p.locator('.msg-assistant').last().locator('.steps-wrap > .step-stop');
    // The steps are drawn again while the agents answer: both boxes are read once they are both on the page.
    let s, h;
    await until(async () => { s = await stop.boundingBox(); h = await line.boundingBox(); return s && h; }, 'the Stop in the line above the discussion');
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

test('an agent whose model is gone answers on the chat model and every place says so; a model a service refuses is chosen again in + › Multi-agent', async () => {
  await fresh({ local: true, set: { keys: { openai: 'sk-test-openai' }, council: { on: true, rounds: 1 } } });
  await ui.sl(() => { const a = window.__sl.S.council.agents; a[0].model = 'local::local-test-model'; a[1].model = 'openai::gpt-6-luna'; window.__sl.saveSettings(); });
  // the local server and OpenAI refuse the models chosen: the note says where to choose another, not below the message box
  app.model.script(r => r.provider === 'local' ? { error: { status: 404, message: "model 'local-test-model' not found" } }
    : agentOf(r) === 'Critic' ? { error: { status: 404, message: 'The model gpt-6-luna does not exist.' } } : panelists(r));
  await ui.say('Where should we eat?');
  await ui.reply(/The final answer\./);
  await answer().locator('summary.steps-head').click();
  for (const b of await answer().locator('.step.is-bad summary').all()) await b.click();
  const again = who => `Choose another model for ${who} in + › Multi-agent. The other agents went on without it.`;
  assert.deepEqual(await answer().locator('.step.is-bad .step-body').allInnerTexts(), [
    `Your local server does not know this model or address. model 'local-test-model' not found. ${again('Analyst')}`,
    `OpenAI had a problem: this model is not available for your key. ${again('Critic')}`]);
  // the local server now has another model (ollama rm, then pull): the Analyst answers on the chat model, and says so
  app.model.script(panelists);
  const LOCAL = app.url + 'local/v1/models';
  await ui.page.route(LOCAL, r => r.fulfill({ json: { object: 'list', data: [{ id: 'qwen-new', object: 'model' }] } }));
  try {
    await ui.sl(() => window.__sl.refreshModels());
    await plus('Multi-agent');
    assert.equal(await item('Analyst').innerText(), 'Analyst\nChat model: Claude Sonnet 5 · Anthropic');
    await shut();
    app.model.requests.length = 0;
    await ui.say('And after that?');
    await until(async () => (await ui.page.locator('.msg-assistant').count()) === 2, 'the second reply');
    await ui.reply(/The final answer\./);
    assert.deepEqual(seats(), ['Analyst: anthropic, claude-sonnet-5', 'Critic: openai, gpt-6-luna', 'Pragmatist: anthropic, claude-sonnet-5']);
  } finally { await ui.page.unroute(LOCAL); }
  // the choice is kept, and holds again once the model is back
  await ui.sl(() => window.__sl.refreshModels());
  assert.equal(await ui.sl(() => window.__sl.S.council.agents[0].model), 'local::local-test-model');
  await plus('Multi-agent');
  assert.equal(await item('Analyst').innerText(), 'Analyst\nlocal-test-model · on your computer, free');
  await shut();
});

test('Settings and the menus show the model an agent or a service of the mix answers on, also when the one chosen is gone or hidden', async () => {
  await fresh({ local: true, set: { keys: { openai: 'sk-test-openai', gemini: 'AIza-test-key' }, council: { on: true, rounds: 1, mix: true } } });
  const ids = await ui.sl(() => { const S = window.__sl.S, a = S.council.agents; a[0].model = 'local::local-test-model'; a[1].model = 'openai::gpt-6-luna';
    S.council.svcModel = { openai: 'gpt-6-luna' }; window.__sl.saveSettings(); return a.map(x => x.id); });
  // an older model of Gemini, chosen while older models are shown, stays the Pragmatist's when they are hidden again
  await ui.sl(() => { window.__sl.S.allModels = true; window.__sl.saveSettings(); });
  await plus('Multi-agent', 'Pragmatist', 'Gemini 3.6 Flash');
  await shut();
  await ui.sl(() => { window.__sl.S.allModels = false; window.__sl.saveSettings(); });
  // OpenAI no longer offers gpt-6-luna, and the local model is turned off
  const OPENAI = 'https://api.openai.com/v1/models', sol = { object: 'list', data: [{ id: 'gpt-6-sol', object: 'model', created: 2 }] };
  await ui.page.route(OPENAI, r => r.fulfill({ json: sol, headers: { 'access-control-allow-origin': '*' } }));
  try {
    await ui.sl(async () => { (await import('/app/ui/settings.js')).turnOffLocal(); await window.__sl.refreshModels(); });
    // Settings shows what is in effect: the first choice where the model chosen is gone, and the older model where it is not
    await ui.sl(() => window.__sl.openSettingsAt('setCouncil'));
    await ui.page.waitForSelector('#councilSvcModel-openai');
    const chosen = id => ui.page.evaluate(id => { const s = document.getElementById(id); return s.selectedIndex < 0 ? 'nothing' : s.value; }, id);
    const selects = [...ids.map(id => 'councilModel-' + id), 'councilSvcModel-openai'];
    assert.deepEqual(await Promise.all(selects.map(chosen)), ['', '', 'gemini::gemini-3.6-flash', '']);
    const shown = id => ui.page.evaluate(id => { const s = document.getElementById(id); return s.options[s.selectedIndex].text; }, id);
    assert.equal(await shown('councilModel-' + ids[2]), 'Gemini 3.6 Flash · Gemini');
    await ui.sl(() => document.getElementById('setClose').click());
    // and so do the menus
    const checked = label => item(label).getAttribute('aria-checked');
    await plus('Multi-agent', 'Pragmatist');
    assert.deepEqual([await checked('Same as the chat model'), await checked('Gemini 3.6 Flash')], ['false', 'true']);
    await item('Back').click(); await item('Critic').click();
    assert.equal(await checked('Same as the chat model'), 'true');
    await item('Back').click(); await item('OpenAI').click();
    assert.deepEqual([await checked('Best default'), await checked('gpt-6-sol')], ['true', 'false']);
    await shut();
  } finally { await ui.page.unroute(OPENAI); }
});

test('the local model in the mix without a model to offer says so, and leads to its connection', async () => {
  await fresh({ local: true, set: { council: { on: true, rounds: 1, mix: true, svcs: ['anthropic', 'local'] } } });
  const LOCAL = app.url + 'local/v1/models';
  await ui.page.route(LOCAL, r => r.fulfill({ json: { object: 'list', data: [] } }));
  try {
    await ui.sl(() => window.__sl.refreshModels());
    await plus('Multi-agent');
    assert.equal(await item('Local model').innerText(), 'Local model\nNo models found. Check the connection');
    assert.equal(await item('Local model').getAttribute('aria-haspopup'), 'dialog');
    await item('Local model').click();
    await ui.page.waitForFunction(() => document.activeElement && document.activeElement.id === 'fLocal');
    await ui.sl(() => document.getElementById('setClose').click());
  } finally { await ui.page.unroute(LOCAL); }
});

test('with Mix AI services on, Settings says where an agent without a model of its own answers, as + › Multi-agent does', async () => {
  await fresh({ set: { keys: { openai: 'sk-test-openai', deepseek: 'sk-test-deepseek' }, council: { on: true, rounds: 1, mix: true } } });
  await plus('Multi-agent');
  const lines = [];
  for (const who of PANEL) lines.push(await item(who).innerText());
  await shut();
  assert.deepEqual(lines, ['Analyst\nChat model: Claude Sonnet 5 · Anthropic', 'Critic\nMixed: gpt-6-sol · OpenAI',
    'Pragmatist\nMixed: deepseek-flash · DeepSeek']);
  await ui.sl(() => window.__sl.openSettingsAt('setCouncil'));
  await ui.page.waitForSelector('#councilUse-openai');
  const first = () => ui.page.evaluate(() => window.__sl.S.council.agents.map(a => document.getElementById('councilModel-' + a.id).options[0].text));
  assert.deepEqual(await first(), ['Same as the chat model', 'Mixed: gpt-6-sol · OpenAI', 'Mixed: deepseek-flash · DeepSeek']);
  // a service switched off in the mix, or the mix itself: the agents take their turns anew, and the first choices say so
  await ui.page.uncheck('#councilUse-openai');
  assert.deepEqual(await first(), ['Same as the chat model', 'Mixed: deepseek-flash · DeepSeek', 'Same as the chat model']);
  await ui.page.uncheck('#councilMix');
  assert.deepEqual(await first(), Array(3).fill('Same as the chat model'));
  await ui.sl(() => document.getElementById('setClose').click());
});

// An AI added by its address (Settings › Models & keys › Add a service), played by the pretend local model server.
const MINE = () => ({ id: 'own-myserver', name: 'My server', base: app.url + 'local/v1' });
const placeMine = list => ui.sl(async ([list, id]) => {
  const S = window.__sl.S; S.services = list; if (list.length) S.models[id] = [{ id: 'local-test-model', name: 'local-test-model' }]; else delete S.models[id];
  (await import('/app/core/settings.js')).placeServices(); window.__sl.saveSettings();
}, [list, MINE().id]);

test('a service turned off or removed during a discussion is not asked again: nothing goes to this site, nor to a service without its key', async () => {
  await fresh({ local: true, set: { keys: { openai: 'sk-test-openai' }, localKey: 'local-secret-key', council: { on: true, rounds: 2 } } });
  await placeMine([MINE()]);
  await ui.sl(id => { const a = window.__sl.S.council.agents; a[0].model = 'local::local-test-model'; a[1].model = 'openai::gpt-6-sol';
    a.push({ id: 'agent-notary', name: 'Notary', role: 'Read the small print.', model: id + '::local-test-model' }); window.__sl.saveSettings(); }, MINE().id);
  app.model.script(panelists);
  // round 1 waits for the Analyst, whose request is held; the Critic, the Pragmatist and the Notary have answered
  const one = await hold(agentIn('Analyst', 1)), later = [];
  const seen = r => {
    const u = new URL(r.url()), body = r.postData() || '';
    if (MODEL(u) && /This is round 2/.test(body)) later.push(`${(/You are \\"(\w+)/.exec(body) || [])[1]}: ${u.host}${u.pathname}`);
  };
  ui.page.on('request', seen);
  try {
    await ui.say('Which bike should I buy?');
    await until(() => one.count() === 1 && sent().length === 3, 'round 1 waiting for the Analyst');
    // meanwhile the local model is turned off, and OpenAI and the added AI are removed (what Turn off and Remove do)
    await ui.sl(async () => { const s = await import('/app/ui/settings.js'); s.turnOffLocal(); s.forgetKey('openai'); });
    await placeMine([]);
    await one.release();
    await ui.reply(/The final answer\./);
  } finally { ui.page.off('request', seen); await placeMine([]); }
  assert.deepEqual(later.map(x => x.split(':')[0]), ['Pragmatist'], `round 2 asked only the agent whose service is still set up: ${later.join(', ')}`);
  await answer().locator('summary.steps-head').click();
  for (const b of await answer().locator('.step.is-bad summary').all()) await b.click();
  assert.deepEqual(await answer().locator('.step.is-bad .step-body').allInnerTexts(), [
    'Your local model is no longer set up in Settings. The other agents went on without it.',
    'OpenAI is no longer set up in Settings. The other agents went on without it.',
    'My server had a problem: this AI service is no longer set up in Settings. The other agents went on without it.']);
});

test('the final answer of a model turned off during the discussion is not sent: not to this site, and not with its key', async () => {
  await fresh({ local: true, set: { localKey: 'local-secret-key', council: { on: true, rounds: 1 } } });
  await ui.use('local', 'local-test-model');
  app.model.script(panelists);
  // the agents answer on the chat model, which runs on this computer; it is turned off while the Analyst answers
  const one = await hold(agentIn('Analyst', 1)), here = [];
  const seen = r => { const u = new URL(r.url()); if (MODEL(u) && u.origin + '/' === app.url && !/^\/local\//.test(u.pathname)) here.push(`${u.pathname} ${r.headers().authorization || ''}`); };
  ui.page.on('request', seen);
  try {
    await ui.say('Which tent should I buy?');
    await until(() => one.count() === 1 && sent().length === 2, 'the Analyst at work');
    await ui.sl(async () => (await import('/app/ui/settings.js')).turnOffLocal());
    await one.release();
    await ui.reply();
  } finally { ui.page.off('request', seen); }
  assert.deepEqual(here, [], 'nothing was posted to this site');
  assert.equal(await answer().locator('.msg-error').innerText(), 'Your local model is no longer set up in Settings.');
});

test('the line under a reply made with agents counts their requests too, and says on your computer only when none of them left it', async () => {
  await fresh({ local: true, set: { keys: { openai: 'sk-test-openai' }, council: { on: true, rounds: 1 } } });
  app.model.script(panelists);
  const usage = () => answer().locator('.usage').innerText();
  const ask = async (text, n) => {
    await ui.say(text);
    await until(async () => (await ui.page.locator('.msg-assistant').count()) === n, 'reply ' + n);
    await ui.reply(/The final answer\./);
  };
  // every request of the pretend model counts 10 tokens in and 5 out: the final answer, and the three agents
  await ask('Where should we eat?', 1);
  assert.equal(await usage(), 'Claude Sonnet 5, medium effort, 10 tokens in, 5 out; agents: 3 requests, 30 tokens in, 15 out · under $0.001');
  // the final answer on this computer, the agents on OpenAI: the conversation left this computer
  await ui.use('local', 'local-test-model');
  await ui.sl(() => { window.__sl.S.council.agents.forEach(a => { a.model = 'openai::gpt-6-sol'; }); window.__sl.saveSettings(); });
  await ask('And where should we sleep?', 2);
  assert.equal(await usage(), 'local-test-model, medium effort, 10 tokens in, 5 out; agents: 3 requests, 30 tokens in, 15 out · under $0.001');
  // every agent on this computer as well: it did not
  await ui.sl(() => { window.__sl.S.council.agents.forEach(a => { a.model = 'local::local-test-model'; }); window.__sl.saveSettings(); });
  await ask('And what should we eat there?', 3);
  assert.equal(await usage(), 'local-test-model, on your computer, medium effort, 10 tokens in, 5 out; agents: 3 requests, 30 tokens in, 15 out');
  // a reply from before this count still reads as it did
  assert.equal(await ui.page.locator('.msg-assistant').first().locator('.usage').innerText(), 'Claude Sonnet 5, medium effort, 10 tokens in, 5 out; agents: 3 requests, 30 tokens in, 15 out · under $0.001');
});

// The final answer can fail once the agents have answered. Their requests went out and count in Usage & costs, so the
// line under the reply still says so; the final answer it could not write has no count of its own.
test('the line under a reply whose final answer failed still counts the requests of the agents', async () => {
  await fresh({ set: { keys: { openai: 'sk-test-openai' }, council: { on: true, rounds: 1 } } });
  await ui.sl(() => { window.__sl.S.council.agents.forEach(a => { a.model = 'openai::gpt-6-sol'; }); window.__sl.saveSettings(); });
  app.model.script(r => agentOf(r) ? panelists(r) : r.stream ? { error: { status: 500, message: 'The model is out.' } } : null);
  await ui.say('Where should we eat?');
  await ui.reply();
  assert.equal(await answer().locator('.msg-error').innerText(), "Anthropic's API had a problem. Choose Retry to send the message again.");
  assert.deepEqual(await answer().locator('.usage').allInnerTexts(), ['Claude Sonnet 5, agents: 3 requests, 30 tokens in, 15 out · under $0.001']);
});

// An agent only talks the question over. It gets what you wrote yourself and what Sleutel remembers for you, but not the
// hints for what this app can save, show or run, nor research mode: only the final answer writes files, pictures and code
// and searches the web, and each request of an agent is shorter without them.
test('an agent gets your own instructions, your skills and what is remembered, and none of the hints for files, pictures, code or research', async () => {
  const OWN = ['Answer in plain words.', '# Skill: Short\nKeep it short.', 'Works in a bakery'];
  const HINTS = [/This chat app saves files for the user/, /Running code: the user can run/, /This app also shows pictures live/];
  const settings = { system: 'Answer in plain words.', fileHint: true, council: { on: true, rounds: 1 }, memory: { on: true, items: [{ id: 'm1', text: 'Works in a bakery', at: 1 }] },
    skills: [{ id: 'k1', name: 'Short', instructions: 'Keep it short.', on: true }] };
  const final = () => app.model.requests.filter(r => !agentOf(r) && r.stream);
  await fresh({ set: settings });
  app.model.script(panelists);
  await ui.say('Should we open a second shop?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(sent().map(agentOf).sort(), PANEL);
  for (const r of sent()) {
    for (const t of OWN) assert.ok(sysOf(r).includes(t), `${agentOf(r)} is told: ${t}`);
    for (const h of HINTS) assert.doesNotMatch(sysOf(r), h, agentOf(r));
  }
  assert.equal(final().length, 1);
  for (const t of OWN) assert.ok(sysOf(final()[0]).includes(t), `the final answer is told: ${t}`);
  for (const h of HINTS) assert.match(sysOf(final()[0]), h);
  // research mode: the final answer is told, the agents are not
  await fresh({ set: { ...settings, research: true } });
  app.model.script(panelists);
  await ui.say('Should we open a third shop?');
  await ui.reply(/The final answer\./);
  assert.equal(sent().length, 3);
  for (const r of sent()) assert.ok(!sysOf(r).includes('Research mode is on.'), agentOf(r));
  assert.equal(final().length, 1);
  assert.ok(sysOf(final()[0]).includes('Research mode is on.'));
});

// A new agent starts on the small model of the chat model's service, so that a discussion costs less, and the help under
// its role says so. With Mix AI services on it takes its turn in the mix instead; with that small model as the chat model,
// or on a service without a small model, it has no model of its own either.
test("a new agent answers on the small model of the chat model's service, unless Mix AI services is on", async () => {
  const BASE = 'Each agent gets the whole conversation plus this role, and in later rounds also what the other agents said.';
  const help = () => ui.page.locator('#editor p.help').innerText();
  const modelOf = name => ui.sl(n => (window.__sl.S.council.agents.find(a => a.name === n) || {}).model, name);
  const add = async name => {
    await ui.page.fill('#ed-name', name); await ui.page.fill('#ed-role', `Look at it as a ${name.toLowerCase()} would.`);
    await ui.page.click('#edSave');
    assert.equal(await toast(), 'Agent saved');
  };
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  await plus('Multi-agent', 'Add an agent');
  assert.equal(await help(), `${BASE} A new agent answers on Claude Haiku 5.5, the small model of Anthropic, so that a discussion costs less: choose another model in its menu.`);
  await add('Lawyer');
  assert.equal(await modelOf('Lawyer'), 'anthropic::claude-haiku-5-5');
  await plus('Multi-agent');
  assert.equal(await item('Lawyer').innerText(), 'Lawyer\nClaude Haiku 5.5 · Anthropic');
  await shut();
  app.model.script(panelists);
  await ui.say('Can we sign this?');
  await ui.reply(/The final answer\./);
  assert.deepEqual(seats(), ['Analyst: anthropic, claude-sonnet-5', 'Critic: anthropic, claude-sonnet-5', 'Lawyer: anthropic, claude-haiku-5-5', 'Pragmatist: anthropic, claude-sonnet-5']);
  // with Mix AI services on, a new agent takes its turn in the mix
  await fresh({ set: { keys: { openai: 'sk-test-openai' }, council: { on: true, rounds: 1, mix: true } } });
  await plus('Multi-agent', 'Add an agent');
  assert.equal(await help(), BASE);
  await add('Poet');
  assert.equal(await modelOf('Poet'), '');
  // with the small model as the chat model there is nothing cheaper to start on
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  await ui.use('anthropic', 'claude-haiku-5-5');
  await plus('Multi-agent', 'Add an agent');
  assert.equal(await help(), BASE);
  await add('Editor');
  assert.equal(await modelOf('Editor'), '');
});

// Under the privacy mask Mix AI services is paused, and an agent without a model of its own answers on the chat model. An
// agent with a model of its own keeps it, also a new agent with the small model it started on once the chat model is on
// another service: its line names where it answers, and the line of the mix does not say that every agent uses the chat model.
test('under the mask the line of Mix AI services says that an agent without a model of its own uses the chat model', async () => {
  await fresh({ set: { keys: { openai: 'sk-test-openai' }, council: { on: true, rounds: 1 } } });
  await ui.sl(async () => { await window.__sl.refreshModels(); });
  await plus('Multi-agent', 'Add an agent');
  await ui.page.fill('#ed-name', 'Lawyer'); await ui.page.fill('#ed-role', 'Look at it as a lawyer would.');
  await ui.page.click('#edSave');
  assert.equal(await toast(), 'Agent saved');
  await ui.use('openai', 'gpt-6-sol');
  await ui.sl(() => { const S = window.__sl.S; S.mask.on = true; S.council.mix = true; window.__sl.saveSettings(); });
  await plus('Multi-agent');
  assert.equal(await item('Analyst').innerText(), 'Analyst\nChat model: gpt-6-sol · OpenAI');
  assert.equal(await item('Lawyer').innerText(), 'Lawyer\nClaude Haiku 5.5 · Anthropic');
  assert.equal(await item('Mix AI services').innerText(), 'Mix AI services\nPaused while Privacy mask is on: an agent without a model of its own uses your chat model');
  await shut();
});

// On OpenRouter the small model is found by its name among the models you took from its list, and that is not always a
// cheaper one: by the prices of its list Gemini 3.8 Flash reads at more than three times the price of Kimi K3.1 Pro. A new
// agent starts on the small model only when it costs less than the chat model, by the prices of Usage & costs.
test('a new agent starts on the small model only when that costs less than the chat model', async () => {
  const BASE = 'Each agent gets the whole conversation plus this role, and in later rounds also what the other agents said.';
  const help = () => ui.page.locator('#editor p.help').innerText();
  const modelOf = name => ui.sl(n => (window.__sl.S.council.agents.find(a => a.name === n) || {}).model, name);
  const add = async name => {
    await ui.page.fill('#ed-name', name); await ui.page.fill('#ed-role', `Look at it as a ${name.toLowerCase()} would.`);
    await ui.page.click('#edSave');
    assert.equal(await toast(), 'Agent saved');
  };
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  await ui.sl(() => {
    const S = window.__sl.S; S.keys.openrouter = 'sk-or-test';
    S.models.openrouter = [{ id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro', price: [0.253, 8.8] }, { id: 'google/gemini-3.8-flash', name: 'Gemini 3.8 Flash', price: [0.825, 4.125] }];
    window.__sl.saveSettings();
  });
  await ui.use('openrouter', 'moonshotai/kimi-k3.1-pro');
  await plus('Multi-agent', 'Add an agent');
  assert.equal(await help(), BASE);
  await add('Lawyer');
  assert.equal(await modelOf('Lawyer'), '');
  // with a price of your own for Gemini 3.8 Flash below that of Kimi K3.1 Pro, a new agent starts on it
  await ui.sl(() => { const S = window.__sl.S; S.prices = 'gemini-3.8-flash = 0.1 / 0.4'; window.__sl.saveSettings(); });
  await plus('Multi-agent', 'Add an agent');
  assert.equal(await help(), `${BASE} A new agent answers on Gemini 3.8 Flash, the small model of OpenRouter, so that a discussion costs less: choose another model in its menu.`);
  await add('Editor');
  assert.equal(await modelOf('Editor'), 'openrouter::google/gemini-3.8-flash');
});
