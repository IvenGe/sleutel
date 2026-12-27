'use strict';
// The privacy mask and your own texts (your instructions, what is remembered, a project, skills, agents): the names the
// local model found in one go along when the text changes or goes, here and on the server, and they are masked in every
// chat that sends the text without being kept in any chat's own words.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');
const probe = require('./sync-probe');

let app, ui, start;
before(async () => {
  app = await stack(); ui = await open(app);
  // While its tab is in view the page asks the server for news every 30 seconds and then swaps its settings and
  // chats for the server's copies. Here the tab says it is in the background, so that no test depends on where those
  // 30 seconds fall. Saving to the server goes on as usual.
  const background = () => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); };
  await ui.ctx.addInitScript(background); await ui.sl(background);
  await ui.use('anthropic', 'claude-sonnet-5');
  // No request for a name of the chat after the first answer.
  start = await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); return JSON.stringify(S); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ---- what left the page (as at the top of mask-plan-agents.test.js) ---- */
// The instructions of a request: a request to Claude for a reply sends them as text blocks with a cache marker (SEND step 4).
const sysOf = r => r.format === 'anthropic' ? [].concat(r.body.system || []).map(b => typeof b === 'string' ? b : b.text || '').join('\n') : ((r.body.messages || []).find(m => m.role === 'system') || {}).content || r.body.instructions || '';
// What a request was for. Nothing in a request says so; the first words of its system text tell them apart.
const kind = r => { const s = sysOf(r); return /^You name conversations/.test(s) ? 'title' : /^You are the router/.test(s) ? 'router' : /^You shorten a chat/.test(s) ? 'summary' : /^List the personal names/.test(s) ? 'names'
  : /You plan work for a chat assistant/.test(s) ? 'plan' : /You are "[^"]+", one of \d+ AI agents/.test(s) ? 'agent' : r.stream ? 'chat' : 'second'; };
const sent = what => app.model.requests.filter(r => kind(r) === what);
const raw = r => JSON.stringify(r.body);
const away = () => app.model.requests.filter(r => r.provider !== 'local');
// Where in these requests something shows that should not be in them, with a little of what is around it.
const leaks = (reqs, re) => [].concat(reqs).flatMap(r => { const m = new RegExp('.{0,40}(?:' + re.source + ').{0,40}', re.flags).exec(raw(r)); return m ? [`${r.provider}, ${kind(r)}: ${m[0]}`] : []; });
// A local model that finds these names wherever they stand whole in what it reads.
const finds = (...names) => r => kind(r) !== 'names' ? null : { text: JSON.stringify(names.filter(n => r.said.includes(n))) };

/* ---- the screen ---- */
const answer = () => ui.page.locator('.msg-assistant').last();
const steps = () => answer().locator('.step-row').evaluateAll(rows => rows.map(r => [...r.querySelectorAll('.step-label, .step-sub')].map(x => x.textContent).join(' | ')));
// The words of the toast: those of .toast-text when it has buttons too (the Undo of a delete).
const toast = text => ui.page.waitForFunction(t => { const b = document.getElementById('toast'); return (b.querySelector('.toast-text') || b).textContent === t; }, text, { timeout: 10000 });
// A delete is made once its Undo is over: Close message ends it at once, and what it takes along goes once the round of
// sync that this asks for has ended (another device may have brought the item back meanwhile): a push waits for it.
const madeNow = async () => { await ui.page.click('#toast .toast-x'); await ui.sl(() => window.__sl.sync.push()); };
const noToast = () => ui.sl(() => { document.getElementById('toast').textContent = ''; });
// The ⋯ of a row in Settings and one of its lines.
async function fromMenu(name, line) {
  await ui.page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
  await ui.page.getByRole('menuitem', { name: line, exact: true }).click();
}
// The ⋯ of a project in the list at the side and one of its lines.
async function sideMenu(name, line) {
  const row = ui.page.locator('#chatList .chat-item', { has: ui.page.locator('.chat-link', { hasText: name }) }).first();
  await row.hover(); await row.locator('.chat-more').click(); await ui.page.waitForSelector('.menu');
  await ui.page.locator('.menu button', { hasText: line }).click();
}
const closeSettings = async () => { if (await ui.sl(() => document.getElementById('settings').open)) { await ui.page.click('#setClose'); await ui.page.waitForFunction(() => !document.getElementById('settings').open); } };

/* ---- what is kept: here, in the open chat, on the server ---- */
const until = async (fn, what, ms = 10000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited in vain for ' + what); await new Promise(r => setTimeout(r, 25)); } };
// The names the privacy mask keeps with your own texts (S.maskSeen), sorted.
const seen = () => ui.sl(() => [...new Set(Object.values(window.__sl.S.maskSeen || {}).flat())].sort());
const here = () => ui.sl(() => JSON.stringify(window.__sl.S));
const words = () => ui.sl(() => window.__sl.current().maskWords || []);
const server = () => probe.serverCopy(app);      // read as a device of Release 1 reads it (test/ui/sync-probe.js)
// Whether the settings as the server keeps them hold this, once the page has sent them (encryption is off here).
async function onServer(re, want) {
  await ui.sl(() => window.__sl.sync.push());
  await until(async () => re.test(JSON.stringify(((await server()).settings || {}).data || {})) === want, `the settings on the server ${want ? 'to hold' : 'not to hold'} ${re}`);
}

// Every test starts from the same place: nothing running, the settings of a new account with Claude Sonnet 5 as the
// chat model, the privacy mask on, a local model connected, an empty new chat, and no requests remembered.
// set: settings on top of that.
async function fresh({ set = {} } = {}) {
  app.model.script(null);
  await ui.page.keyboard.press('Escape');
  await closeSettings();
  await ui.sl(() => { const b = document.querySelector('#send'); if (b.getAttribute('aria-label') === 'Stop reply') b.click(); });
  await ui.page.waitForSelector('#send[aria-label="Send message"]');
  await ui.sl(([was, more]) => {
    const S = window.__sl.S; Object.keys(S).forEach(k => delete S[k]); Object.assign(S, JSON.parse(was));
    for (const [k, v] of Object.entries(more)) S[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...S[k], ...v } : v;
    window.__sl.saveSettings();
  }, [start, { mask: { on: true }, ...set }]);
  await ui.use('local', 'local-test-model');
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.page.click('#newChat');
  app.model.requests.length = 0;
}
// One turn: the message goes and the answer ends. Gives the first step, the texts the local model was asked about
// that fit about, and the requests to the service.
async function turn(q, about = /$^/) {
  app.model.requests.length = 0;
  await ui.say(q);
  await ui.reply();
  return { step: (await steps())[0], asked: sent('names').filter(r => about.test(r.said)).length, chat: sent('chat') };
}

/* ================= a text of your own that changes or goes ================= */

test('deleting a project takes the names found in it along, here and on the server', async () => {
  await fresh();
  app.model.script(finds('Jan Vermeulen'));
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'pv', name: 'Divorce file', instructions: 'Write every letter on behalf of Jan Vermeulen.' }); sl.saveProjects(); sl.app.draftProject = 'pv'; sl.renderAll(); });
  const one = await turn('say: Hello there.', /Jan Vermeulen/);
  assert.deepEqual([one.step, one.asked], ['Masked 1 private value | 1 new', 1]);
  assert.deepEqual(leaks(away(), /Vermeulen/), []);
  assert.deepEqual(await seen(), ['Jan Vermeulen'], 'the local model found the name in the project');
  await onServer(/Jan Vermeulen/, true);
  // deleted the way a person does: ⋯ of the project in the list at the side › Delete project; since UX-FEATURES there is
  // no question, and the names go once the delete is made: Close of its toast
  await noToast(); await sideMenu('Divorce file', 'Delete project'); await toast('Project deleted');
  assert.deepEqual(await seen(), ['Jan Vermeulen'], 'kept while the delete can be undone');
  await madeNow();
  assert.equal(await ui.sl(() => window.__sl.projects.some(p => p.id === 'pv')), false);
  assert.deepEqual(await seen(), []);
  assert.doesNotMatch(await here(), /Jan Vermeulen/, 'the name found in a deleted project stays in the settings');
  await onServer(/Jan Vermeulen/, false);
});

test('changing the instructions of a project takes the names found in the old ones along', async () => {
  await fresh();
  app.model.script(finds('Jan Vermeulen', 'Mia Claes'));
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'pc', name: 'Lease file', instructions: 'Write every letter on behalf of Jan Vermeulen.' }); sl.saveProjects(); sl.app.draftProject = 'pc'; sl.renderAll(); });
  await turn('say: Hello there.');
  assert.deepEqual(await seen(), ['Jan Vermeulen']);
  // ⋯ of the project › Edit name and instructions › Save project
  await sideMenu('Lease file', 'Edit name and instructions');
  await ui.page.fill('#ed-instructions', 'Write every letter on behalf of Mia Claes.');
  await noToast(); await ui.page.click('#edSave'); await toast('Project saved');
  assert.deepEqual(await seen(), [], 'the names found in the old instructions stay');
  assert.doesNotMatch(await here(), /Jan Vermeulen/);
  // the new instructions are read for names on the next turn, and only they are kept
  const next = await turn('say: Thanks.', /Mia Claes/);
  assert.equal(next.asked, 1);
  assert.equal(next.step, 'Masked 2 private values | 1 new');
  assert.deepEqual(leaks(away(), /Vermeulen|Claes/), []);
  assert.deepEqual(await seen(), ['Mia Claes']);
  // a new name for the project changes its text as well
  await sideMenu('Lease file', 'Edit name and instructions');
  await ui.page.fill('#ed-name', 'Rent file');
  await noToast(); await ui.page.click('#edSave'); await toast('Project saved');
  assert.deepEqual(await seen(), []);
  await onServer(/Mia Claes|Jan Vermeulen/, false);
});

test('changing your own instructions in Settings takes the names found in the old ones along', async () => {
  await fresh({ set: { system: 'I am Sofie Janssens, a nurse in Gent.' } });
  app.model.script(finds('Sofie Janssens'));
  const one = await turn('say: Hello there.', /Sofie Janssens/);
  assert.deepEqual([one.step, one.asked], ['Masked 1 private value | 1 new', 1]);
  assert.deepEqual(await seen(), ['Sofie Janssens']);
  // changed the way a person does: Settings › Personalization › Instructions for every chat › Done
  await ui.sl(() => window.__sl.openSettingsTab('personal'));
  await ui.page.fill('#fSystem', 'I am a nurse.'); await ui.page.click('#setSave');
  await ui.page.waitForFunction(() => window.__sl.S.system === 'I am a nurse.' && !document.getElementById('settings').open);
  assert.deepEqual(await seen(), []);
  assert.doesNotMatch(await here(), /Sofie Janssens/, 'the name found in the old instructions stays in the settings');
  await onServer(/Sofie Janssens/, false);
  // the new instructions are read, and hold no name
  const next = await turn('say: Thanks.', /a nurse/);
  assert.equal(next.asked, 1);
  assert.deepEqual(await seen(), []);
});

test('deleting or changing a skill takes the names found in it along', async () => {
  await fresh({ set: { skills: [{ id: 'k1', name: 'Letters', on: true, instructions: 'Sign every letter as Jan Vermeulen.' }, { id: 'k2', name: 'Minutes', on: true, instructions: 'Send the minutes to Mia Claes.' }] } });
  app.model.script(finds('Jan Vermeulen', 'Mia Claes'));
  const one = await turn('say: Hello there.');
  assert.equal(one.step, 'Masked 2 private values | 2 new');
  assert.deepEqual(leaks(away(), /Vermeulen|Claes/), []);
  assert.deepEqual(await seen(), ['Jan Vermeulen', 'Mia Claes']);
  await onServer(/Jan Vermeulen/, true);
  // Settings › Tools › Skills: ⋯ › Edit › Save skill
  await ui.sl(() => window.__sl.openSettingsTab('tools'));
  await ui.page.waitForSelector('#setSkills .pn-row');
  await fromMenu('Letters', 'Edit'); await ui.page.waitForSelector('#editor[open]');
  await ui.page.fill('#ed-instructions', 'Sign every letter with my first name.');
  await noToast(); await ui.page.click('#edSave'); await toast('Skill saved');
  assert.deepEqual(await seen(), ['Mia Claes'], 'the names found in the skill as it was stay');
  // ⋯ › Delete: no question any more, the toast offers Undo; the names go once the delete is made (Close message).
  await noToast(); await fromMenu('Minutes', 'Delete'); await toast('Skill deleted');
  await madeNow();
  assert.deepEqual(await seen(), [], 'the names found in a deleted skill stay');
  await closeSettings();
  assert.doesNotMatch(await here(), /Jan Vermeulen|Mia Claes/);
  await onServer(/Jan Vermeulen|Mia Claes/, false);
});

test('removing an agent or changing its role takes the names found in it along', async () => {
  await fresh({ set: { council: { on: true, rounds: 1, agents: [
    { id: 'a1', name: 'Notary', role: 'Think as the notary Jan Vermeulen would.', model: '' },
    { id: 'a2', name: 'Neighbour', role: 'Think as Mia Claes next door would.', model: '' },
    { id: 'a3', name: 'Critic', role: 'Look for errors and weak assumptions.', model: '' }] } } });
  app.model.script(finds('Jan Vermeulen', 'Mia Claes'));
  await ui.say('say: Hello there.'); await ui.reply();
  assert.deepEqual(leaks(away(), /Vermeulen|Claes/), []);
  assert.deepEqual(await seen(), ['Jan Vermeulen', 'Mia Claes']);
  // Settings › Modes › Multi-agent: ⋯ of an agent › Edit name and role › Save agent
  await ui.sl(() => window.__sl.openSettingsAt('setCouncil'));
  await ui.page.waitForSelector('#setCouncil .set-list');
  await fromMenu('Notary', 'Edit name and role'); await ui.page.waitForSelector('#editor[open]');
  await ui.page.fill('#ed-role', 'Think as a careful notary would.');
  await noToast(); await ui.page.click('#edSave'); await toast('Agent saved');
  assert.deepEqual(await seen(), ['Mia Claes'], 'the names found in the role as it was stay');
  // ⋯ of an agent › Remove this agent › Remove agent
  await fromMenu('Neighbour', 'Remove this agent'); await ui.page.waitForSelector('#confirm[open]');
  await noToast(); await ui.page.click('#cfYes'); await toast('Agent removed');
  assert.deepEqual(await seen(), [], 'the names found in a removed agent stay');
  assert.deepEqual(await ui.sl(() => window.__sl.S.council.agents.map(a => a.name)), ['Notary', 'Critic']);
  await closeSettings();
  assert.doesNotMatch(await here(), /Jan Vermeulen|Mia Claes/);
});

test('a project deleted while the local model reads it leaves no names in the settings, here or on the server', async () => {
  await fresh();
  app.model.script(finds('Jan Vermeulen'));
  // the local model's answer about the project is held back until the project is gone
  const LOCAL_DONE = url => /\/local\/v1\/chat\/completions$/.test(url.pathname);
  let hold = true; const held = [];
  const holdIt = route => { if (hold && /Jan Vermeulen/.test(route.request().postData() || '')) held.push(route); else route.fallback(); };
  await ui.page.route(LOCAL_DONE, holdIt);
  try {
    await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'pd', name: 'Divorce file', instructions: 'Write every letter on behalf of Jan Vermeulen.' }); sl.saveProjects(); sl.app.draftProject = 'pd'; sl.renderAll(); });
    await ui.say('say: Hello there.');
    await until(() => held.length > 0, 'the local model to read the project', 20000);
    // No question since UX-FEATURES: the delete is made with Close of its toast, while the local model still reads.
    await noToast(); await sideMenu('Divorce file', 'Delete project'); await toast('Project deleted'); await madeNow();
    hold = false; held.forEach(r => r.fallback());
    await ui.reply();
    assert.deepEqual(leaks(away(), /Vermeulen/), []);
    assert.deepEqual(await seen(), [], 'the reading wrote the names of the deleted project back');
    assert.doesNotMatch(await here(), /Jan Vermeulen/);
    await onServer(/Jan Vermeulen/, false);
  } finally { await ui.page.unroute(LOCAL_DONE, holdIt).catch(() => {}); }
});

/* ================= your own texts and the words of a chat ================= */

test("a name found in what is remembered is masked in every chat but kept in no chat's words", async () => {
  await fresh({ set: { memory: { on: true, items: [{ id: 'm1', text: 'My sister is Els Peeters.', at: 1 }] } } });
  app.model.script(finds('Els Peeters'));
  const one = await turn('say: Hello there.', /Els Peeters/);
  assert.deepEqual([one.step, one.asked], ['Masked 1 private value | 1 new', 1]);
  assert.match(sysOf(one.chat[0]), /My sister is ⟦NAME-1⟧\./);
  assert.deepEqual(leaks(away(), /Els|Peeters/), []);
  assert.deepEqual(await words(), [], 'the name found in what is remembered is kept in the words of the chat');
  // another chat has the name without asking, and keeps it in none of its words either
  await ui.page.click('#newChat');
  const two = await turn('say: Good morning.', /Els Peeters/);
  assert.deepEqual([two.step, two.asked], ['Masked 1 private value | 1 new', 0]);
  assert.match(sysOf(two.chat[0]), /My sister is ⟦NAME-1⟧\./);
  assert.deepEqual(leaks(away(), /Els|Peeters/), []);
  assert.deepEqual(await words(), []);
  // the fact is forgotten (Settings › Personalization › Memory › Delete, no question any more: Close message makes the
  // delete at once), and the next turn has nothing of it
  await ui.sl(() => window.__sl.openSettingsTab('personal'));
  await noToast(); await ui.page.click('#memDelete-m1'); await toast('Forgotten');
  await madeNow();
  await closeSettings();
  const three = await turn('say: Bye.', /Els Peeters/);
  assert.equal(three.asked, 0);
  assert.deepEqual(await words(), []);
  assert.deepEqual(await seen(), []);
  assert.doesNotMatch(sysOf(three.chat[0]), /My sister/);
});

test('what a command prints is masked with the names of your own texts too', async () => {
  await fresh({ set: { system: 'I am Tom Maes, a notary in Gent.' } });
  // the local model finds the name in your instructions, and none in what the command printed
  app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('a notary') ? '["Tom Maes"]' : '[]' });
  await turn('say: Hello there.');
  assert.deepEqual(await seen(), ['Tom Maes']);
  // the reading of what a command printed has no texts of your own (sandbox/tool.js): it leaves their names to the chat
  const got = await ui.sl(async () => {
    const { maskText, readForNames } = await import('/app/features/mask.js');
    const chat = window.__sl.current(), printed = 'Deed signed by TOM MAES, notary.';
    const note = await readForNames(chat, null, { texts: [printed], keep: false });
    return { note, out: maskText(chat, printed) };
  });
  assert.deepEqual(got, { note: '', out: 'Deed signed by ⟦NAME-1⟧, notary.' });
  assert.equal(sent('names').filter(r => /TOM MAES/.test(r.said)).length, 1, 'what the command printed was read');
});

test('an agent on a service masks the names of your own texts read before, also with name spotting off and the reply on this computer', async () => {
  await fresh({ set: { memory: { on: true, items: [{ id: 'm1', text: 'My sister is Els Peeters.', at: 1 }] } } });
  app.model.script(finds('Els Peeters'));
  await turn('say: Hello there.');
  assert.deepEqual(await seen(), ['Els Peeters']);
  // the reply on this computer, the Critic on Anthropic, and the local model does not look for names
  await ui.sl(() => { const S = window.__sl.S; S.council.on = true; S.council.rounds = 1; S.council.agents[1].model = 'anthropic::claude-haiku-5-5'; S.mask.detect = false; window.__sl.saveSettings(); window.__sl.renderModes(); });
  await ui.use('local', 'local-test-model');
  await ui.page.click('#newChat');
  app.model.requests.length = 0;
  await ui.say('say: What should I bring my sister?'); await ui.reply();
  assert.ok(sent('agent').some(r => r.provider === 'anthropic'), 'the Critic asked Anthropic');
  assert.deepEqual(leaks(away(), /Peeters/), []);
});

test('the surname of a name found in what is remembered is hidden where a message writes it alone', async () => {
  await fresh({ set: { memory: { on: true, items: [{ id: 'm1', text: 'My sister is Els Peeters.', at: 1 }] } } });
  app.model.script(finds('Els Peeters'));
  const x = await turn('say: Is Peeters coming to the party?');
  assert.match(x.chat[0].said, /^say: Is ⟦NAME-\d⟧ coming to the party\?$/);
  assert.deepEqual(leaks(away(), /Peeters/), []);
});

test('a surname that is a common word, found in a text of your own, is not hidden as a word in other chats', async () => {
  await fresh({ set: { system: 'My manager is Tom Price. Price talks with him are hard.' } });
  app.model.script(finds('Tom Price'));
  await turn('say: Hello there.');
  assert.deepEqual(await seen(), ['Tom Price']);
  await ui.page.click('#newChat');
  const x = await turn('say: What is the price of a ticket?');
  assert.equal(x.chat[0].said, 'say: What is the price of a ticket?');
});

// Settings › Security, and a button of its Encryption row.
async function security(button) {
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await ui.page.locator('#lockRow button', { hasText: button }).click();
}
const PASS = 'correct horse battery staple';
test('while Sleutel is locked the page keeps no names of your own texts for a chat, and has them back once unlocked', async () => {
  await fresh({ set: { memory: { on: true, items: [{ id: 'm1', text: 'My sister is Els Peeters.', at: 1 }] } } });
  app.model.script(finds('Els Peeters'));
  await turn('say: Hello there.');
  // what the mask does with a text in this chat, also once the chat has left the list (as it does while locked)
  await ui.sl(() => { window.__heldChat = window.__sl.current(); });
  const masks = () => ui.sl(async () => { const { maskText } = await import('/app/features/mask.js'); return maskText(window.__heldChat, 'Call ELS PEETERS.'); });
  assert.equal(await masks(), 'Call ⟦NAME-1⟧.');
  await security('Encrypt with a passphrase'); await ui.page.waitForSelector('#editor[open]');
  await noToast(); await ui.page.fill('#ed-p1', PASS); await ui.page.fill('#ed-p2', PASS); await ui.page.click('#edSave');
  // Chats deleted in the tests before are kept readable in the server's trash: turning encryption on asks first (ui/lock.js).
  await ui.page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 10000 });
  if (await ui.page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await ui.page.click('#cfYes');
  await toast('Encryption is on');
  await closeSettings();
  const unlock = async () => {
    await ui.page.fill('#ulPass', PASS); await ui.page.click('#ulGo');
    await ui.page.waitForFunction(() => !document.getElementById('unlock').open && !!window.__sl.app.vaultKey, null, { timeout: 15000 });
  };
  try {
    await security('Lock now'); await ui.page.waitForSelector('#unlock[open]');
    assert.equal(await masks(), 'Call ELS PEETERS.', 'the name found in what is remembered stays in the page while it is locked');
    await unlock();
    // the chat is open again, and its next turn masks the name without asking
    const next = await turn('say: Thanks.', /Els Peeters/);
    assert.deepEqual([next.step, next.asked], ['Masked 1 private value', 0]);
    assert.deepEqual(leaks(away(), /Els|Peeters/), []);
  } finally {
    if (await ui.sl(() => document.getElementById('unlock').open)) await unlock();
    await closeSettings();
    await security('Turn encryption off'); await ui.page.waitForSelector('#confirm[open]'); await ui.page.click('#cfYes');
    await ui.page.waitForFunction(() => !window.__sl.S.lock);
    await closeSettings();
  }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
