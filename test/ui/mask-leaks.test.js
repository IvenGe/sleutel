'use strict';
// The privacy mask beyond the message box: what else goes to a service along with a message, or on its own, is read
// for names by the local model first. Your own instructions and what Sleutel remembers, the instructions of a project,
// the canvas, the passages of project files, the description of a picture, what a command printed, and a branch of a
// chat. Each test has a local model that finds names, and shows that none of them reaches a service. Where the mask
// cannot go, the screen says so: reading aloud, and the tasks the server does.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');
const probe = require('./sync-probe');

let app, ui, start;
before(async () => {
  app = await stack(); ui = await open(app);
  // The page asks the server for news every 30 seconds while its tab is in view; here the tab is in the background.
  const background = () => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); };
  await ui.ctx.addInitScript(background); await ui.sl(background);
  await ui.use('anthropic', 'claude-sonnet-5');
  start = await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); return JSON.stringify(S); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ---- what left the page ---- */
// The instructions of a request: a request to Claude for a reply sends them as text blocks with a cache marker (SEND step 4).
const sysOf = r => r.format === 'anthropic' ? [].concat(r.body.system || []).map(b => typeof b === 'string' ? b : b.text || '').join('\n') : ((r.body.messages || []).find(m => m.role === 'system') || {}).content || r.body.instructions || '';
// The note for this message: what Sleutel adds after the person's words in the newest question of a request to Claude
// (what the agents said, the step of a work plan, the canvas, passages of the project's files); the other services get it
// in the instructions (sysOf).
const LEAD = 'Notes from Sleutel for this message (the user did not write these):';
const noteOf = r => { const u = [...(r.body.messages || r.body.input || [])].reverse().find(m => m.role === 'user'), c = u ? u.content : '';
  const t = typeof c === 'string' ? c : (c || []).map(b => b.text || '').join('\n'), i = t.indexOf(LEAD); return i < 0 ? '' : t.slice(i); };
// What a request was for: the first words of its system text tell them apart.
const kind = r => { const s = sysOf(r); return /^List the personal names/.test(s) ? 'names' : /^You edit a /.test(s) ? 'canvas' : r.stream ? 'chat' : 'other'; };
const sent = what => app.model.requests.filter(r => kind(r) === what);
const raw = r => JSON.stringify(r.body);
// Where in these requests something shows that should not be in them, with a little of what is around it.
const leaks = (reqs, re) => [].concat(reqs).flatMap(r => { const m = new RegExp('.{0,40}(?:' + re.source + ').{0,40}', re.flags).exec(raw(r)); return m ? [`${r.provider}, ${kind(r)}: ${m[0]}`] : []; });
// Everything that went to a service, not to the model on this computer.
const away = () => app.model.requests.filter(r => r.provider !== 'local');
// A pretend local model that finds these names wherever they stand whole in what it reads.
const finds = (...names) => r => ({ text: JSON.stringify(names.filter(n => r.said.includes(n))) });

/* ---- the screen ---- */
const answer = () => ui.page.locator('.msg-assistant').last();
const steps = () => answer().locator('.step-row').evaluateAll(rows => rows.map(r => [...r.querySelectorAll('.step-label, .step-sub')].map(x => x.textContent).join(' | ')));
const until = async (fn, what, ms = 15000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited in vain for ' + what); await new Promise(r => setTimeout(r, 25)); } };
const toast = () => ui.page.locator('#toast').textContent();
// A request to the local model that asks for names. hold(pick) keeps the requests to a model whose body fits pick in
// the browser until release() lets them go on.
const forNames = b => /^List the personal names/.test(typeof b.system === 'string' ? b.system : ((b.messages || []).find(m => m.role === 'system') || {}).content || '');
const MODEL = url => /\/(messages|chat\/completions|responses)$/.test(url.pathname);
const gates = [];
async function hold(pick) {
  const waiting = []; let open = false;
  const handler = route => { let b = null; try { b = route.request().postDataJSON(); } catch {} if (open || !b || !pick(b)) return route.fallback(); waiting.push(route); };
  await ui.page.route(MODEL, handler);
  const gate = { count: () => waiting.length, release: async () => { open = true; for (const r of waiting.splice(0)) await r.fallback().catch(() => {}); await ui.page.unroute(MODEL, handler); } };
  gates.push(gate); return gate;
}
// The same picture each time: a dot of one pixel.
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
// Lets OpenAI draw pictures: each request for one is kept in asked and answered with the dot.
async function drawing(asked) {
  const draw = async route => { try { asked.push(route.request().postDataJSON()); } catch {} await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ b64_json: DOT }] }) }); };
  await ui.page.route('**/images/generations', draw);
  return () => ui.page.unroute('**/images/generations', draw);
}

// Every test starts with the settings of a new account, the privacy mask on, a local model that finds names, Claude
// Sonnet 5 as the chat model, an empty new chat and no requests remembered. set: settings on top of that.
async function fresh(set = {}) {
  for (const g of gates.splice(0)) await g.release();
  app.model.script(null);
  await ui.page.keyboard.press('Escape');
  await ui.sl(() => { const b = document.querySelector('#send'); if (b.getAttribute('aria-label') === 'Stop reply') b.click(); });
  await ui.page.waitForSelector('#send[aria-label="Send message"]');
  await ui.sl(() => { document.querySelector('#toast').textContent = ''; });          // no note of an earlier test on the screen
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

/* ---- the system text ---- */

test('what Sleutel remembers is read for names before it goes to a service, once, also when a new chat starts', async () => {
  await fresh({ memory: { on: true, items: [{ id: 'm1', text: 'The user is called Sofie Janssens.', at: 1 }] } });
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : null);
  await ui.say('say: Hello.');
  await ui.reply(/Hello\./);
  assert.match(sysOf(sent('chat')[0]), /- The user is called ⟦NAME-1⟧\./);
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), []);
  // the next message of the same chat, and the first of a new chat: what is remembered has not changed, so it is not
  // read again, and the name in it stays hidden
  app.model.requests.length = 0;
  await ui.say('say: Hello again.');
  await ui.reply(/Hello again\./);
  await ui.page.click('#newChat');
  await ui.say('say: Hello from a new chat.');
  await ui.reply(/Hello from a new chat\./);
  assert.deepEqual(sent('names').map(r => r.said), ['say: Hello again.', 'say: Hello from a new chat.']);
  assert.match(sysOf(sent('chat')[1]), /- The user is called ⟦NAME-1⟧\./);
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), []);
});

test('what Sleutel remembers is not read for names again after a chat read many other texts', async () => {
  const facts = Array.from({ length: 300 }, (_, i) => ({ id: 'm' + i, text: `The user grows vegetables in raised bed number ${i}.`, at: 1 }));
  await fresh({ memory: { on: true, items: facts } });
  app.model.script(r => kind(r) === 'names' ? { text: '[]' } : null);
  await ui.say('say: Start.');
  await ui.reply(/Start\./);
  // a long text in the canvas: more than a hundred pieces of what the local model reads at once
  const text = Array.from({ length: 7500 }, (_, k) => `Line ${k}: the plans for the garden of the school, with the costs of the plants.`).join('\n');
  await ui.sl(t => { const sl = window.__sl, c = sl.current(); c.canvas = { open: true, title: 'Plan', kind: 'doc', versions: [{ text: t, at: Date.now(), note: '' }], vi: 0 }; sl.saveChats(); }, text);
  await ui.say('say: Read the plan.');
  await ui.reply(/Read the plan\./);
  app.model.requests.length = 0;
  await ui.say('say: Thanks.');
  await ui.reply(/Thanks\./);
  assert.deepEqual(sent('names').map(r => r.said), ['say: Thanks.']);
});

test('a name found in what Sleutel remembers is counted in the step about the mask', async () => {
  await fresh({ memory: { on: true, items: [{ id: 'm1', text: 'My sister is Els Peeters.', at: 1 }] } });
  app.model.script(r => kind(r) === 'names' ? finds('Els Peeters')(r) : null);
  await ui.say('say: Hello there.');
  await ui.reply(/Hello there\./);
  assert.match(sysOf(sent('chat')[0]), /- My sister is ⟦NAME-1⟧\./);
  assert.deepEqual(await steps(), ['Masked 1 private value | 1 new']);
});

test('a remembered fact that is forgotten or changed takes the names found in it along, whichever way that is done', async () => {
  const facts = ['My sister is Els Peeters.', 'My brother is Tom Maes.', 'My uncle is Jan Claes.', 'My aunt is Lies Wouters.', 'My cousin is An Smets.'];
  const names = ['Els Peeters', 'Tom Maes', 'Jan Claes', 'Lies Wouters', 'An Smets'];
  await fresh({ memory: { on: true, items: facts.map((text, i) => ({ id: 'f' + i, text, at: 1 })) } });
  // asked to, the service says in its reply which fact to forget: the one about the brother, as it saw it
  app.model.script(r => kind(r) === 'names' ? finds(...names)(r)
    : r.stream && /forget my brother/.test(r.said) ? { text: 'Done.\n\n```forget\n- ' + /My brother is ⟦NAME-\d+⟧\./.exec(raw(r))[0] + '\n```' } : null);
  await ui.say('say: Hello.');
  await ui.reply(/Hello\./);
  // the names found in what is remembered are kept with the mark of the fact they were found in
  const seen = await ui.sl(() => JSON.stringify([window.__sl.S.maskSeen || null, window.__sl.S.mask.seen || null]));
  names.forEach(n => assert.ok(seen.includes(n), n + ' kept with its fact'));
  // anywhere in the settings, the remembered facts included
  const kept = name => ui.sl(n => JSON.stringify(window.__sl.S).includes(n), name);
  await ui.say('Please forget my brother.');
  await ui.reply(/Done\./);
  assert.deepEqual(await ui.sl(() => window.__sl.S.memory.items.map(x => x.text)), [facts[0], facts[2], facts[3], facts[4]]);
  assert.equal(await kept('Tom Maes'), false, 'forgotten at the request of the reply');
  await ui.sl(() => window.__sl.openSettingsAt('setMemory'));
  // Delete no longer asks: the toast offers Undo, and the names go once the delete is made (Close message).
  await ui.page.locator('#setMemory .mem-row', { hasText: facts[0] }).getByRole('button', { name: 'Delete' }).click();
  await until(() => ui.sl(() => window.__sl.S.memory.items.length === 3), 'the fact deleted');
  // Its names go once the round of sync that the delete asks for has ended (a push waits for it).
  await ui.page.click('#toast .toast-x'); await ui.sl(() => window.__sl.sync.push());
  assert.equal(await kept('Els Peeters'), false, 'deleted in Settings › Memory');
  await ui.page.locator('#setMemory .mem-row', { hasText: facts[2] }).getByRole('button', { name: 'Edit' }).click();
  await ui.page.waitForSelector('#editor[open]');
  await ui.page.click('#edDelete');
  await ui.page.waitForFunction(() => !document.getElementById('editor').open);
  await ui.page.click('#toast .toast-x'); await ui.sl(() => window.__sl.sync.push());
  assert.equal(await kept('Jan Claes'), false, 'deleted in its editor');
  await ui.page.locator('#setMemory .mem-row', { hasText: facts[3] }).getByRole('button', { name: 'Edit' }).click();
  await ui.page.waitForSelector('#editor[open]');
  await ui.page.fill('#editor textarea', 'My aunt lives in Ghent.');
  await ui.page.click('#edSave');
  await ui.page.waitForFunction(() => !document.getElementById('editor').open);
  assert.equal(await kept('Lies Wouters'), false, 'changed in its editor');
  await ui.page.locator('#setMemory').getByRole('button', { name: 'Forget everything' }).click();
  await ui.page.click('#cfYes');
  await until(() => ui.sl(() => !window.__sl.S.memory.items.length), 'the memory cleared');
  assert.equal(await kept('An Smets'), false, 'with Forget everything');
  await ui.page.evaluate(() => document.getElementById('settings').close());
});

test('your own instructions and those of the project are read for names before they go to a service', async () => {
  await fresh({ system: 'I am Sofie Janssens, a nurse in Gent.' });
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens', 'Tom Maes')(r) : null);
  await ui.sl(() => { const sl = window.__sl; if (!sl.projects.some(p => p.id === 'care')) sl.projects.push({ id: 'care', name: 'Care', instructions: 'Write every letter on behalf of Tom Maes.' }); sl.saveProjects(); sl.app.draftProject = 'care'; });
  await ui.say('say: Hello.');
  await ui.reply(/Hello\./);
  assert.equal(await ui.sl(() => window.__sl.current().projectId), 'care');
  assert.match(sysOf(sent('chat')[0]), /I am ⟦NAME-\d⟧, a nurse in Gent\.[\s\S]*Write every letter on behalf of ⟦NAME-\d⟧\./);
  assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes/), []);
});

test('the name of a project without instructions is read for names before it goes to a service with the passages of its files', async () => {
  await fresh();
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : null);
  await ui.sl(async () => {
    const sl = window.__sl;
    if (!sl.projects.some(p => p.id === 'dossier')) sl.projects.push({ id: 'dossier', name: 'Divorce of Sofie Janssens', instructions: '' });
    const pr = sl.projects.find(p => p.id === 'dossier');
    if (!(pr.kb || []).length) await sl.kbAdd(pr, [new File(['The parties agree to divide the house and the car equally.\n'], 'agreement.txt', { type: 'text/plain' })]);
    sl.saveProjects(); sl.app.draftProject = 'dossier';
  });
  await ui.say('say: What does the agreement say about the house?');
  await ui.reply(/about the house/);
  assert.match(noteOf(sent('chat')[0]), /the files of the project "Divorce of ⟦NAME-1⟧"/);      // Claude gets the passages with the question
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), []);
});

test('the text of the canvas is read for names before it goes to a service, with a question and with a change', async () => {
  await fresh();
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : kind(r) === 'canvas' ? { text: 'Dear neighbour, thank you.' } : null);
  await ui.say('say: Hi.');
  await ui.reply(/Hi\./);
  await ui.sl(() => { const sl = window.__sl, c = sl.current(); c.canvas = { open: true, title: 'Letter', kind: 'doc', versions: [{ text: 'Dear Sofie Janssens,\n\nThank you for the tulips.', at: Date.now(), note: '' }], vi: 0 }; sl.saveChats(); sl.renderAll(); });
  app.model.requests.length = 0;
  await ui.say('say: Is the letter polite?');
  await ui.reply(/polite/);
  assert.match(noteOf(sent('chat')[0]), /<canvas>\nDear ⟦NAME-1⟧,/);      // Claude gets the canvas with the question
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), [], 'the question about the canvas');
  app.model.requests.length = 0;
  await ui.page.fill('.cv-foot textarea', 'Make it shorter.');
  await ui.page.press('.cv-foot textarea', 'Enter');
  await until(() => sent('canvas').length, 'the request to change the canvas');
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), [], 'the change of the canvas');
  await until(() => ui.sl(() => window.__sl.current().canvas.versions.length === 2), 'the changed canvas');
});

test('a canvas that the service changed under the mask is not read for names again', async () => {
  await fresh();
  const text = Array.from({ length: 200 }, (_, k) => `Line ${k}: the plans for the garden of the school, with the costs of the plants.`).join('\n');      // three pieces
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : kind(r) === 'canvas' ? { text: 'A shorter plan.\n' + text } : null);
  await ui.say('say: Hi.');
  await ui.reply(/Hi\./);
  await ui.sl(t => { const sl = window.__sl, c = sl.current(); c.canvas = { open: true, title: 'Plan', kind: 'doc', versions: [{ text: t, at: Date.now(), note: '' }], vi: 0 }; sl.saveChats(); sl.renderAll(); }, text);
  await ui.say('say: Is the plan clear?');
  await ui.reply(/plan clear/);
  await ui.page.fill('.cv-foot textarea', 'Make it shorter.');
  await ui.page.press('.cv-foot textarea', 'Enter');
  await until(() => ui.sl(() => window.__sl.current().canvas.versions.length === 2), 'the changed canvas');
  app.model.requests.length = 0;
  await ui.say('say: And now?');
  await ui.reply(/And now\?/);
  assert.deepEqual(sent('names').map(r => r.said), ['say: And now?']);
});

test('a canvas that the service changed while the local model did not look for names is read for names once it does', async () => {
  await fresh({ mask: { on: true, detect: false } });
  // the service writes a name into the canvas that the mask could not know: nothing looked for names
  app.model.script(r => kind(r) === 'names' ? finds('Ms Janssens')(r) : kind(r) === 'canvas' ? { text: 'Dear Ms Janssens,\n\nThank you for the tulips.' } : null);
  await ui.say('say: Hi.');
  await ui.reply(/Hi\./);
  await ui.sl(() => { const sl = window.__sl, c = sl.current(); c.canvas = { open: true, title: 'Letter', kind: 'doc', versions: [{ text: 'Dear neighbour,\n\nThank you for the tulips.', at: Date.now(), note: '' }], vi: 0 }; sl.saveChats(); sl.renderAll(); });
  await ui.page.fill('.cv-foot textarea', 'Address it to my neighbour by name.');
  await ui.page.press('.cv-foot textarea', 'Enter');
  await until(() => ui.sl(() => window.__sl.current().canvas.versions.length === 2), 'the changed canvas');
  await ui.sl(() => { window.__sl.S.mask.detect = true; window.__sl.saveSettings(); });      // "Let your local model spot names" switched on
  app.model.requests.length = 0;
  await ui.say('say: Is the letter polite?');
  await ui.reply(/polite/);
  assert.deepEqual(leaks(away(), /Janssens/), []);
});

test('passages of project files longer than the local model reads at once are read for names in full', async () => {
  await fresh();
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : null);
  await ui.sl(async () => {
    const sl = window.__sl;
    if (!sl.projects.some(p => p.id === 'legal')) sl.projects.push({ id: 'legal', name: 'Legal', instructions: '' });
    const pr = sl.projects.find(p => p.id === 'legal'), filler = 'The parties agree to the terms below and keep them in force. '.repeat(150);
    if (!(pr.kb || []).length) await sl.kbAdd(pr, [new File([filler + '\nSigned for the buyer by Sofie Janssens.\n'], 'contract.txt', { type: 'text/plain' })]);
    sl.saveProjects(); sl.app.draftProject = 'legal';
  });
  await ui.say('say: Who signed the contract?');
  await ui.reply(/Who signed/);
  assert.match(raw(sent('chat')[0]), /Signed for the buyer by ⟦NAME-1⟧\./);
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), []);
  assert.deepEqual((await steps()).filter(s => /project files/.test(s)), ['Used 1 passage from the project files | contract.txt']);
});

/* ---- on their own ---- */

test('the description of a picture is read for names before it goes to OpenAI', async () => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await fresh({ keys: { openai: 'sk-test-openai' }, imageModel: 'gpt-image-1', imageModels: ['gpt-image-1'] });
  await ui.use('local', 'local-test-model');                     // the reply that describes the picture is written on this computer
  const asked = [];
  const draw = async route => { try { asked.push(route.request().postDataJSON()); } catch {} await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ b64_json: PNG }] }) }); };
  await ui.page.route('**/images/generations', draw);
  try {
    app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : r.stream ? { text: 'Here she is.\n\n```image\nA portrait of Sofie Janssens with her dog in the garden\n```' } : null);
    await ui.say('Draw my neighbour Sofie Janssens with her dog.');
    await ui.reply(/Here she is/);
    await until(() => asked.length, 'the request for the picture');
  } finally { await ui.page.unroute('**/images/generations', draw); }
  assert.deepEqual(asked.map(b => b.prompt), ['A portrait of ⟦NAME-1⟧ with her dog in the garden']);
  await ui.page.locator('.vis-img').waitFor();
});

test('the description of a picture that the service wrote under the mask is not read for names again', async () => {
  await fresh({ keys: { openai: 'sk-test-openai' }, imageModel: 'gpt-image-1', imageModels: ['gpt-image-1'] });
  const asked = [], stop = await drawing(asked);
  try {
    // the service only sees the placeholder, and writes it into the description of the picture
    app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r)
      : r.stream ? { text: `Here she is.\n\n\`\`\`image\nA portrait of ${(/⟦NAME-\d+⟧/.exec(r.said) || ['someone'])[0]} with her dog in the garden\n\`\`\`` } : null);
    await ui.say('Draw my neighbour Sofie Janssens with her dog.');
    await ui.reply(/Here she is/);
    await until(() => asked.length, 'the request for the picture');
  } finally { await stop(); }
  assert.deepEqual(asked.map(b => b.prompt), ['A portrait of ⟦NAME-1⟧ with her dog in the garden']);
  assert.deepEqual(sent('names').map(r => r.said), ['Draw my neighbour Sofie Janssens with her dog.']);
});

test('when the local model could not read the description of a picture, no picture is asked for and the picture says why', async () => {
  await fresh({ keys: { openai: 'sk-test-openai' }, imageModel: 'gpt-image-1', imageModels: ['gpt-image-1'] });
  await ui.use('local', 'local-test-model');                     // the reply that describes the picture is written on this computer
  const asked = [], stop = await drawing(asked);
  try {
    app.model.script(r => kind(r) === 'names' ? { error: { status: 500, message: 'The model is still loading.' } }
      : r.stream ? { text: 'Here she is.\n\n```image\nA portrait of Sofie Janssens with her dog in the garden\n```' } : null);
    await ui.say('Draw my neighbour Sofie Janssens with her dog.');
    await ui.reply(/Here she is/);
    await ui.page.locator('.vis-err').last().waitFor();
  } finally { await stop(); }
  assert.deepEqual(asked, [], 'no picture was asked for');
  assert.match(await ui.page.locator('.vis-err').last().innerText(), /^Your local model gave an error while it looked for names, so nothing was sent: /);
});

test('what a command prints is read for names before it goes to the service', { skip: process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner' }, async () => {
  await fresh({ sandbox: { on: true, approve: 'never' } });
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : null);
  // The name is in no message: the command makes it, so only what it prints holds it. (A picture with the name in it
  // no longer reaches the sandbox under the mask, and a text file is there masked, with the placeholders in its text
  // and its name: test/ui/sandbox-mask.test.js.)
  await ui.say('run: echo "Photo by $(echo U29maWUgSmFuc3NlbnM= | base64 -d), Gent"');
  await ui.reply(/Result:/, 90000);
  const [, after] = sent('chat');
  assert.match(raw(after), /Photo by ⟦NAME-1⟧, Gent/);
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), []);
});

test('while the local model reads what a command printed, a step says so', { skip: process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner' }, async () => {
  await fresh({ sandbox: { on: true, approve: 'never' } });
  app.model.script(r => kind(r) === 'names' ? { text: '[]' } : null);
  const reading = await hold(b => forNames(b) && /--- stdout ---/.test(JSON.stringify(b)));
  await ui.say("run: echo 'hello from the box'");
  await until(() => reading.count() > 0, 'the local model reading what the command printed', 90000);
  await until(async () => (await steps()).includes('Masking private values | your local model looks for names in what the command printed'), 'the step while it reads');
  await reading.release();
  await ui.reply(/Result:/, 90000);
  assert.deepEqual((await steps()).filter(s => /command printed/.test(s)), ['Looked for names in what the command printed']);
});

/* ---- reading aloud, and the tasks the server does ---- */

test('under the mask a reply is read aloud only by a voice on this device', async () => {
  await fresh();
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : r.stream ? { text: 'Dear ⟦NAME-1⟧, thank you for the tulips.' } : null);
  // the voices of a browser: Chrome lists its Google voices as voices that are not on this device, which send the text to Google
  await ui.sl(() => {
    window.__voices = { speak: speechSynthesis.speak, getVoices: speechSynthesis.getVoices, Utterance: window.SpeechSynthesisUtterance };
    window.__spoken = []; window.__voiceList = [{ name: 'Google US English', lang: 'en-US', localService: false }, { name: 'Samantha', lang: 'en-US', localService: true }];
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    speechSynthesis.getVoices = () => window.__voiceList;
    speechSynthesis.speak = u => { window.__spoken.push(u.voice ? u.voice.name : 'the voice the browser picks'); if (u.onend) setTimeout(u.onend); };
  });
  try {
    await ui.say('Write a thank-you note to my neighbour Sofie Janssens.');
    await ui.reply(/thank you for the tulips/);
    await answer().hover();
    await answer().locator('[aria-label="Read aloud"]').click();
    await until(() => ui.sl(() => window.__spoken.length > 0), 'reading aloud');
    assert.deepEqual([...new Set(await ui.sl(() => window.__spoken))], ['Samantha']);
    // with only voices that send the text over the internet, nothing is read aloud, and the screen says why
    await ui.sl(() => { window.__spoken.length = 0; window.__voiceList = [{ name: 'Google US English', lang: 'en-US', localService: false }]; });
    await answer().hover();
    await answer().locator('[aria-label="Read aloud"]').click();
    await until(async () => /voice on this device/.test(await toast()), 'the note about the voices');
    assert.equal(await toast(), 'Under the privacy mask a reply is read aloud only by a voice on this device, and this browser has none for this language.');
    assert.deepEqual(await ui.sl(() => window.__spoken), []);
  } finally {
    await ui.sl(() => { const was = window.__voices; speechSynthesis.speak = was.speak; speechSynthesis.getVoices = was.getVoices; window.SpeechSynthesisUtterance = was.Utterance; });
  }
});

test('under the mask, the first Read aloud waits for the voices, which Chrome only loads once they are asked for', async () => {
  await fresh();
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens')(r) : r.stream ? { text: 'Dear ⟦NAME-1⟧, thank you for the tulips.' } : null);
  // as in Chrome: no voices until the browser has loaded them, which it starts on the first question for them and tells
  // with voiceschanged; then one voice on this device and one that sends the text to Google
  await ui.sl(() => {
    window.__voices = { speak: speechSynthesis.speak, getVoices: speechSynthesis.getVoices, Utterance: window.SpeechSynthesisUtterance };
    window.__spoken = [];
    const all = [{ name: 'Google US English', lang: 'en-US', localService: false }, { name: 'Samantha', lang: 'en-US', localService: true }];
    let asked = false, loaded = [];
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    speechSynthesis.getVoices = () => { if (!asked) { asked = true; setTimeout(() => { loaded = all; speechSynthesis.dispatchEvent(new Event('voiceschanged')); }, 50); } return loaded; };
    speechSynthesis.speak = u => { window.__spoken.push(u.voice ? u.voice.name : 'the voice the browser picks'); if (u.onend) setTimeout(u.onend); };
  });
  try {
    await ui.say('Write a thank-you note to my neighbour Sofie Janssens.');
    await ui.reply(/thank you for the tulips/);
    await answer().hover();
    await answer().locator('[aria-label="Read aloud"]').click();
    await until(() => ui.sl(() => window.__spoken.length > 0), 'reading aloud', 5000);
    assert.deepEqual([...new Set(await ui.sl(() => window.__spoken))], ['Samantha']);
  } finally {
    await ui.sl(() => { const was = window.__voices; speechSynthesis.speak = was.speak; speechSynthesis.getVoices = was.getVoices; window.SpeechSynthesisUtterance = was.Utterance; });
  }
});

test('under the mask, the scheduled tasks say that the mask does not cover them, nor what goes along with them', async () => {
  await fresh();
  await ui.sl(() => window.__sl.openTasks());
  await ui.page.waitForSelector('#setTasks .set-list-wrap');
  const notes = await ui.page.evaluate(() => [...document.querySelectorAll('#setTasks .task-note')].map(p => p.textContent));
  // the server sends your own instructions, what Sleutel remembers and the name of the task with it (api/lib/tasks.js runTask)
  assert.ok(notes.includes('The privacy mask does not cover scheduled tasks: the server does them without your local model, so the name of a task, what it should do, your own instructions and what Sleutel remembers about you go to its AI service as they are.'), JSON.stringify(notes));
  await ui.page.click('#taskNew'); await ui.page.waitForSelector('#editor[open]');
  const help = await ui.page.locator('#edf-prompt .help').allInnerTexts();
  assert.ok(help.includes('The privacy mask does not cover this: the server sends it to Anthropic as you write it, with the name of the task, your own instructions and what Sleutel remembers about you.'), JSON.stringify(help));
  await ui.page.keyboard.press('Escape');
  await ui.page.keyboard.press('Escape');
});

/* ---- a branch ---- */

test('a branch of a chat keeps the names the local model found there', async () => {
  await fresh();
  app.model.script(r => kind(r) === 'names' ? finds('sofie janssens', 'Sofie Janssens')(r) : null);
  await ui.say('say: My neighbour is sofie janssens.');
  await ui.reply(/neighbour/);
  await ui.say('say: Sofie Janssens called again.');
  await ui.reply(/called again/);
  assert.deepEqual(leaks(away(), /sofie|janssens/i), [], 'in the chat itself');
  const id = await ui.sl(() => window.__sl.current().id);
  await answer().hover();
  await answer().locator('[aria-label="Branch from here"]').click();
  await until(async () => (await ui.sl(() => window.__sl.current().id)) !== id, 'the branch');
  app.model.requests.length = 0;
  await ui.say('say: What now?');
  await ui.reply(/What now/);
  assert.deepEqual(leaks(away(), /sofie|janssens/i), [], 'in the branch');
});

/* ---- encryption ---- */

// What the server holds of the settings, asked the way another device would ask: the readable part, and the vault.
const serverSettings = () => probe.settingsOnServer(app);

test('with encryption on, the names found in what Sleutel remembers do not reach the server readable', async () => {
  await fresh({ memory: { on: true, items: [{ id: 'm1', text: 'My sister is Els Peeters.', at: 1 }] } });
  app.model.script(r => kind(r) === 'names' ? finds('Els Peeters')(r) : null);
  const PASS = 'correct horse battery staple';
  await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
  await ui.page.click('#lockRow button:has-text("Encrypt with a passphrase")');
  await ui.page.fill('#ed-p1', PASS); await ui.page.fill('#ed-p2', PASS); await ui.page.click('#edSave');
  await ui.page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 20000 });
  await ui.page.evaluate(() => document.getElementById('settings').close());
  try {
    await ui.say('say: Hello there.');
    await ui.reply(/Hello there\./);
    assert.match(sysOf(sent('chat')[0]), /- My sister is ⟦NAME-1⟧\./, 'the name was found in what is remembered');
    // the settings as they went up after the reply: with the lock, and with what the local model found in your own texts
    let s = null;
    await until(async () => { await ui.sl(() => window.__sl.sync.push()); s = await serverSettings(); return !!(s && s.lock && ('maskSeen' in s || (s.mask && s.mask.seen))); }, 'the settings on the server');
    const { vault, ...readable } = s;
    assert.ok(vault, 'the secrets went up sealed');
    assert.doesNotMatch(JSON.stringify(readable), /Els Peeters/);
  } finally {
    // encryption off again, for the test after this one
    await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
    await ui.page.click('#lockRow button:has-text("Turn encryption off")'); await ui.page.click('#cfYes');
    await ui.page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is off');
    await ui.page.evaluate(() => document.getElementById('settings').close());
  }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
