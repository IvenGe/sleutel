'use strict';
// The privacy mask: what happens to a text the local model could not read for names. It is never taken as read: it
// is read again by the local model in use, also by another one, piece by piece, and nothing goes out while it is not.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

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
// What went to a service at all: under the mask, a held message sends nothing anywhere but to the local model.
const outside = () => away().map(r => `${r.provider}, ${kind(r)}`);

/* ---- the screen ---- */
const answer = () => ui.page.locator('.msg-assistant').last();
// The steps above the last answer, each as 'label | detail'.
const steps = () => answer().locator('.step-row').evaluateAll(rows => rows.map(r => [...r.querySelectorAll('.step-label, .step-sub')].map(x => x.textContent).join(' | ')));
async function attach(name, mimeType, buffer) { await ui.page.setInputFiles('#file', { name, mimeType, buffer }); await ui.page.locator('#chips .chip', { hasText: name }).waitFor(); }

/* ---- two local models ---- */
// The local server offers two models. tiny-model is a small one that cannot give a list of names for a text that holds
// one: it answers in words. local-test-model answers as asked, with a JSON list.
const LOCAL_MODELS = url => /\/local\/v1\/models$/.test(url.pathname);
const twoModels = route => route.fulfill({ json: { object: 'list', data: [{ id: 'tiny-model', object: 'model' }, { id: 'local-test-model', object: 'model' }] } });
// The local model that reads for names, as Settings › Modes › Save tokens chooses it.
const useLocal = model => ui.sl(async m => { const sl = window.__sl; await sl.refreshModels(); sl.S.saveLocal = m; sl.saveSettings(); }, model);
async function bothModels(first) { await ui.page.route(LOCAL_MODELS, twoModels); await useLocal(first); }
// A local model that finds these names wherever they stand whole in what it reads.
const finds = (...names) => r => ({ text: JSON.stringify(names.filter(n => r.said.includes(n))) });
// tiny-model on a text with one of these names: a sentence, twice the same, which is no list of names. On a text
// without them it gives the empty list, which counts as read.
const NO_LIST = 'Sorry, I cannot help with listing personal data.';
const tinyOr = (...names) => r => kind(r) !== 'names' ? null : r.body.model !== 'tiny-model' ? finds(...names)(r)
  : { text: names.some(n => r.said.includes(n)) ? NO_LIST : '[]' };
const HELD = 'Nothing was sent | your local model gave no usable answer when it looked for names';

// Every test starts from the same place: nothing running, the settings of a new account with Claude Sonnet 5 as the
// chat model, a local model connected (unless local is false), an empty new chat, and no requests remembered. set:
// settings on top of that.
async function fresh({ set = {}, local = true } = {}) {
  await ui.page.unroute(LOCAL_MODELS, twoModels).catch(() => {});
  app.model.script(null);
  await ui.page.keyboard.press('Escape');
  await ui.sl(() => { const b = document.querySelector('#send'); if (b.getAttribute('aria-label') === 'Stop reply') b.click(); });
  await ui.page.waitForSelector('#send[aria-label="Send message"]');
  await ui.sl(([was, more]) => {
    const S = window.__sl.S; Object.keys(S).forEach(k => delete S[k]); Object.assign(S, JSON.parse(was));
    for (const [k, v] of Object.entries(more)) S[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...S[k], ...v } : v;
    window.__sl.saveSettings();
  }, [start, { mask: { on: true }, ...set }]);
  if (local) await ui.use('local', 'local-test-model');
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.page.click('#newChat');
  app.model.requests.length = 0;
}
// One turn: the message goes, and the answer ends (the reply, or the note that nothing was sent). Gives the first
// step, the requests for names that were about texts that fit about, and the requests to the service.
async function turn(q, about = /$^/) {
  app.model.requests.length = 0;
  await ui.say(q);
  await ui.reply();
  return { step: (await steps())[0], asked: sent('names').filter(r => about.test(r.said)).map(r => r.body.model), chat: sent('chat') };
}

/* ================= a text the local model could not read ================= */

test('a message the local model twice answered about in words is read again by another local model', async () => {
  await fresh();
  await bothModels('tiny-model');
  app.model.script(tinyOr('Sofie Janssens'));
  const first = await turn('Write a short note to Sofie Janssens about the lease.', /Sofie/);
  assert.deepEqual(first.asked, ['tiny-model', 'tiny-model'], 'asked once more at once');
  assert.equal(first.step, HELD);
  assert.deepEqual(first.chat, [], 'nothing went to the service');
  const second = await turn('say: Thanks.', /Sofie/);
  assert.deepEqual([second.step, second.asked, second.chat], [HELD, ['tiny-model', 'tiny-model'], []], 'not taken as read after two turns either');
  // the person sees the note and chooses a local model that answers as asked
  await useLocal('local-test-model');
  const third = await turn('say: Good morning.', /Sofie/);
  assert.deepEqual(third.asked, ['local-test-model']);
  assert.equal(third.step, 'Masked 1 private value | 1 new');
  assert.equal(third.chat.length, 1);
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), []);
  assert.match(await ui.last(), /Good morning\./);
});

test('a remembered fact the local model twice answered about in words is read again by another local model, also after a reload', async () => {
  await fresh({ set: { memory: { on: true, items: [{ id: 'm1', text: 'My sister is Els Peeters.', at: 1 }] } } });
  await bothModels('tiny-model');
  app.model.script(tinyOr('Els Peeters'));
  const turns = [await turn('say: Hello.', /Els Peeters/), await turn('say: Thanks.', /Els Peeters/)];
  assert.deepEqual(turns.map(t => [t.step, t.asked.length, t.chat.length]), [[HELD, 2, 0], [HELD, 2, 0]]);
  // no mark of it is kept: not as read, and not with names it never gave
  assert.ok(!(await ui.sl(() => Object.values(window.__sl.S.maskSeen || {}).some(names => Array.isArray(names) && !names.length))), 'the fact counts as read with no names');
  await useLocal('local-test-model');
  await ui.reload();
  app.model.script(tinyOr('Els Peeters'));
  await ui.page.click('#newChat');
  const next = await turn('say: Good morning.', /Els Peeters/);
  assert.deepEqual(next.asked, ['local-test-model']);
  assert.equal(next.step, 'Masked 1 private value | 1 new');
  assert.equal(next.chat.length, 1);
  assert.deepEqual(leaks(away(), /Els|Peeters/), []);
  // and now it is read: a new chat has its name without asking again
  await ui.page.click('#newChat');
  const later = await turn('say: Hi again.', /Els Peeters/);
  assert.deepEqual([later.asked, later.step], [[], 'Masked 1 private value | 1 new']);
  assert.deepEqual(leaks(away(), /Els|Peeters/), []);
});

test('a file the local model twice answered about in words is read again by another local model', async () => {
  await fresh();
  await bothModels('tiny-model');
  app.model.script(tinyOr('Sofie Janssens'));
  await attach('lease.txt', 'text/plain', Buffer.from('Lease of the flat at the Kerkstraat.\nTenant: Sofie Janssens.\nRent: 750 per month.\n'));
  const turns = [await turn('say: Summarise the lease.', /Tenant/), await turn('say: Thanks.', /Tenant/)];
  assert.deepEqual(turns.map(t => [t.step, t.asked.length, t.chat.length]), [[HELD, 2, 0], [HELD, 2, 0]]);
  assert.deepEqual(await ui.sl(() => { const b = window.__sl.current().messages[0].content.find(x => x.fileName); return [b.namesRead || null, b.namesUpTo || 0]; }), [null, 0], 'the file is not marked as read');
  await useLocal('local-test-model');
  const next = await turn('say: Good morning.', /Tenant/);
  assert.deepEqual(next.asked, ['local-test-model']);
  assert.equal(next.step, 'Masked 1 private value | 1 new');
  assert.equal(next.chat.length, 1);
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), []);
  assert.equal(await ui.sl(() => window.__sl.current().messages[0].content.find(x => x.fileName).namesRead), true);
});

test('a long message is not taken as read when only one of its pieces was answered about, and its other piece is read once the server works again', async () => {
  await fresh();
  let broken = true;
  // the piece with the name makes the local server fail; the other piece it answers in words that are no list
  app.model.script(r => kind(r) !== 'names' ? null : r.said.includes('Sofie Janssens') ? (broken ? { error: { status: 500, message: 'model crashed' } } : { text: '["Sofie Janssens"]' })
    : { text: broken ? NO_LIST : '[]' });
  const filler = Array.from({ length: 125 }, (_, i) => `Week ${i + 1}: the hedge was trimmed and the roses got water.`).join('\n');
  const long = `Notes from the garden club.\n${filler}\nThe minutes were written by Sofie Janssens, who chairs the club.`;
  assert.ok(long.length > 6000, 'two pieces');
  const turns = [await turn(long, /Week 125/), await turn('say: Next.', /Week 125/)];
  assert.deepEqual(turns.map(t => [t.step, t.chat.length]), [[HELD, 0], [HELD, 0]]);
  assert.equal(await ui.sl(() => window.__sl.current().messages[0].namesRead || null), null, 'the message is not marked as read');
  broken = false;                                       // the server works again, and answers as asked
  const third = await turn('say: And now?', /Week 125/);
  assert.equal(third.step, 'Masked 1 private value | 1 new');
  assert.ok(third.asked.length > 0, 'the piece that was not read is asked about');
  const fourth = await turn('say: Once more?', /Week 125/);
  assert.deepEqual([fourth.step, fourth.asked], ['Masked 1 private value', []], 'and then it is read');
  assert.deepEqual(await ui.sl(() => window.__sl.current().maskWords || []), ['Sofie Janssens']);
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), []);
});

test('while a text the local model gave up on is held, every turn says so, and it is not asked about more often on every turn', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : r.said.includes('Sofie Janssens') ? { text: NO_LIST } : { text: '[]' });
  const turns = [];
  for (const q of ['say: Sofie Janssens moved in.', 'say: Question 2?', 'say: Question 3?', 'say: Question 4?']) turns.push(await turn(q, /Sofie/));
  // every turn: the text with the name on its own, asked once more at once; nothing goes out, and the step says why
  assert.deepEqual(turns.map(t => [t.step, t.asked.length, t.chat.length]), turns.map(() => [HELD, 2, 0]));
  assert.deepEqual(sent('chat'), []);
  assert.deepEqual(await ui.sl(() => window.__sl.current().messages.filter(m => m.role === 'user').map(m => !!m.namesRead)), [false, true, true, true],
    'the messages that were read keep their mark; the one given up on has none');
});

test('two readings in a row for one chat ask nothing twice and find the same names', async () => {
  await fresh();
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens', 'Tom Maes', 'Els Peeters')(r) : null);
  const read = () => ui.sl(async () => {
    const { maskText, readForNames } = await import('/app/features/mask.js');
    // a chat of its own, the same object both times, as the readings of one reply come one after the other
    // (the message, then what each command printed, on one computer or several)
    const chat = window.__twoReadings = window.__twoReadings || { id: 'two-readings', messages: [{ role: 'user', content: [{ type: 'text', text: 'Write to Sofie Janssens about the lease.' }] }] };
    const note = await readForNames(chat, null, { msgs: chat.messages, mine: ['I am Tom Maes, a notary in Gent.'], texts: ['Plan: call Els Peeters first.'], files: true });
    // the name of your own text is masked in the chat, but kept with that text, not in the chat's words
    return { note, words: [...(chat.maskWords || [])].sort(), seen: Object.values(window.__sl.S.maskSeen || {}).flat(), masked: maskText(chat, 'TOM MAES and Els Peeters') };
  });
  const first = await read(), askedFirst = sent('names').map(r => r.said);
  app.model.requests.length = 0;
  const second = await read();
  assert.deepEqual(first, { note: '', words: ['Els Peeters', 'Sofie Janssens'], seen: ['Tom Maes'], masked: '⟦NAME-2⟧ and ⟦NAME-1⟧' });
  assert.equal(askedFirst.length, 3, 'the message, your own text and the other text');
  assert.deepEqual(sent('names'), [], 'the second reading asks nothing');
  assert.deepEqual(second, first);
});

/* ================= every shape of answer the local model gives ================= */

const words = () => ui.sl(() => window.__sl.current().maskWords || []);
// The shapes in which a local model may list the names it sees, other than a JSON array of strings, for a text with
// them; for a text without them it says []. A list in single quotes, as Python writes one; a JSON array of objects,
// each with the kind of name; a list in Markdown.
const SHAPES = {
  'single quotes': f => '[' + f.map(n => `'${n}'`).join(', ') + ']',
  objects: f => JSON.stringify(f.map(n => ({ name: n, type: 'person' }))),
  'a list': f => 'The names in the text:\n' + f.map(n => '- ' + n).join('\n'),
};
const shaped = (shape, ...names) => r => { if (kind(r) !== 'names') return null; const f = names.filter(n => r.said.includes(n)); return { text: f.length ? SHAPES[shape](f) : '[]' }; };

test('names the local model lists in single quotes, as objects or as a list are masked', async () => {
  for (const shape of Object.keys(SHAPES)) {
    await fresh({ set: { system: 'I am Sofie Janssens, notary in Gent. Sign my mails as Sofie Janssens.' } });
    app.model.script(shaped(shape, 'Sofie Janssens'));
    const first = await turn('say: Draft a note about the meeting.', /Sofie/);
    assert.deepEqual([first.step, first.asked.length, first.chat.length], ['Masked 1 private value | 1 new', 1, 1], shape);
    assert.deepEqual(leaks(away(), /Janssens/), [], shape);
    // your instructions in a later chat on another service: the names found in them come along without asking
    await ui.use('openai', 'gpt-6-sol');
    await ui.page.click('#newChat');
    const later = await turn('say: Draft a note about the party.', /Sofie/);
    assert.deepEqual([later.step, later.asked.length, later.chat.length], ['Masked 1 private value | 1 new', 0, 1], shape);
    assert.match(sysOf(later.chat[0]), /I am ⟦NAME-1⟧, notary in Gent\. Sign my mails as ⟦NAME-1⟧\./, shape);
    assert.deepEqual(leaks(away(), /Janssens/), [], shape);
  }
});

test('a message the local model answers about with a list of objects, each with a name, is read at once', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie Janssens') ? '[{"name": "Sofie Janssens", "type": "person"}]' : '[]' });
  const x = await turn('say: Sofie Janssens moved in.', /moved in/);
  assert.deepEqual([x.step, x.asked.length], ['Masked 1 private value | 1 new', 1], 'asked once, and read');
  assert.equal(x.chat[0].said, 'say: ⟦NAME-1⟧ moved in.');
});

test('a cut-off answer that lists two names and part of a third keeps the two, and the text is read again', async () => {
  await fresh();
  let cut = true;
  // the answer runs out of room in the third name; the next time the local model lists only the name it had not finished
  app.model.script(r => kind(r) !== 'names' ? null : !r.said.includes('Els Peeters') ? { text: '[]' }
    : { text: cut ? '["Sofie Janssens", "Tom Maes", "Els Pe' : '["Els Peeters"]' });
  const first = await turn('say: Invite Sofie Janssens, Tom Maes and Els Peeters to the meeting.', /Els Peeters/);
  assert.deepEqual([first.step, first.asked.length, first.chat.length], [HELD, 2, 0], 'the rest of the text was not read: nothing goes out');
  assert.deepEqual(await words(), ['Sofie Janssens', 'Tom Maes'], 'the names the answer gave whole are kept');
  assert.equal(await ui.sl(() => window.__sl.current().messages[0].namesRead || null), null, 'the message is not marked as read');
  cut = false;
  const next = await turn('say: Thanks.', /Els Peeters/);
  assert.equal(next.asked.length, 1, 'the text is asked about again');
  assert.equal(next.step, 'Masked 3 private values | 3 new');
  assert.match(raw(next.chat[0]), /say: Invite ⟦NAME-\d⟧, ⟦NAME-\d⟧ and ⟦NAME-\d⟧ to the meeting\./);
  assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes|Els|Peeters/), []);
});

test('a file the local model lists in a cut-off answer keeps the names given whole, and is read again', async () => {
  await fresh();
  let cut = true;
  app.model.script(r => kind(r) !== 'names' ? null : !r.said.includes('Jan De Smet') ? { text: '[]' }
    : { text: cut ? '["Sofie Janssens", "Els Peeters", "Jan D' : '["Jan De Smet"]' });
  await attach('members.txt', 'text/plain', Buffer.from('Members of the board: Sofie Janssens (chair), Els Peeters (treasurer), Jan De Smet (secretary).\n'));
  const first = await turn('say: Summarise the file.', /Jan De Smet/);
  assert.deepEqual([first.step, first.asked.length, first.chat.length], [HELD, 2, 0]);
  assert.deepEqual(await words(), ['Sofie Janssens', 'Els Peeters']);
  const file = () => ui.sl(() => { const b = window.__sl.current().messages[0].content.find(x => x.fileName); return [b.namesRead || null, b.namesUpTo || 0]; });
  assert.deepEqual(await file(), [null, 0], 'the file is not marked as read');
  cut = false;
  const next = await turn('say: Thanks.', /Jan De Smet/);
  assert.equal(next.asked.length, 1, 'the file is asked about again');
  assert.equal(next.step, 'Masked 3 private values | 3 new');
  assert.deepEqual(leaks(away(), /Janssens|Peeters|Smet/), []);
  assert.deepEqual(await file(), [true, 0]);
});

test('a list of other things than names that stand in the text is no answer: nothing is sent', async () => {
  await fresh();
  // a small local model that tells how it would look, in a list, in place of the names
  app.model.script(r => kind(r) !== 'names' ? null : r.said.includes('Sofie') ? { text: 'Steps:\n1. Read every word\n2. Decide which words are names' } : { text: '[]' });
  const first = await turn('say: Sofie Janssens moved in.', /Sofie/);
  assert.deepEqual([first.step, first.asked.length, first.chat.length], [HELD, 2, 0]);
  assert.deepEqual(await words(), []);
});

test('a name the local model writes without its accents is still hidden', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Weiß') ? '["Zoe Peeters", "Lukasz Kowalski", "Jurgen Weiss", "Francois Lemaitre"]' : '[]' });
  const x = await turn('say: Write to Zoë Peeters, Łukasz Kowalski, Jürgen Weiß and François Lemaître about the lease.');
  assert.equal(x.step, 'Masked 4 private values | 4 new');
  assert.match(x.chat[0].said, /^say: Write to ⟦NAME-\d⟧, ⟦NAME-\d⟧, ⟦NAME-\d⟧ and ⟦NAME-\d⟧ about the lease\.$/);
  assert.deepEqual(leaks(away(), /Zoë|Peeters|Kowalski|Jürgen|Weiß|François|Lemaître/), []);
});

test('a surname that stands alone is hidden with the full name', async () => {
  await fresh();
  // the local model lists the full name, not the surname on its own
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Janssens', 'Bobby')(r) : null);
  const x = await turn('say: Sofie Janssens moved in next door. Ask Janssens about the dog called Bobby.');
  assert.deepEqual(leaks(away(), /Janssens/), []);
  assert.match(x.chat[0].said, /^say: ⟦NAME-\d⟧ moved in next door\. Ask ⟦NAME-\d⟧ about the dog called ⟦NAME-\d⟧\.$/);
});

test('a surname that is also a common word does not become a placeholder in every later message', async () => {
  await fresh();
  app.model.script(r => kind(r) === 'names' ? finds('Sofie Long')(r) : null);
  await turn('Sofie Long called. Long story short: how long is the lease?');
  assert.deepEqual(leaks(away(), /Sofie/), []);
  const next = await turn('say: How long until the deadline? Long ago we agreed.');
  assert.equal(next.chat[0].said, 'say: How long until the deadline? Long ago we agreed.');
  assert.deepEqual(await words(), ['Sofie Long']);
});

/* ================= a list that leaves names out ================= */

// Four names in one message; the local model lists two of them and says, in one way or another, that there are more,
// or its answer is cut off in the third. Nothing goes out: the names it gave are kept, the message is read again.
const FOUR = 'Invite Sofie Janssens, Tom Maes, Els Peeters and Jan De Smet to the meeting.';
const ELIDED = {
  dots: '["Sofie Janssens", "Tom Maes", ...]', ellipsis: '["Sofie Janssens", "Tom Maes", …]', etc: '["Sofie Janssens", "Tom Maes", etc.]',
  more: '["Sofie Janssens", "Tom Maes", and 2 more]', comment: '[\n  "Sofie Janssens",\n  "Tom Maes",\n  // and more names\n]',
  'quoted dots': '["Sofie Janssens", "Tom Maes", "..."]', 'words and dots': '[Sofie Janssens, Tom Maes, ...]',
  'a list and dots': '- Sofie Janssens\n- Tom Maes\n- ...', 'a list and others': '- Sofie Janssens\n- Tom Maes\n(and others)',
  'a list cut off': '- Sofie Janssens\n- Tom Maes\n- Els Pe', 'a numbered list cut off': '1. Sofie Janssens\n2. Tom Maes\n3. Els Pe',
  'single quotes cut off': "['Sofie Janssens', 'Tom Maes', 'Els Pe",
  'a refusal after a list': '["Sofie Janssens", "Tom Maes"]\nI cannot list the other people in this text.',
  'a refusal after bullets': '- Sofie Janssens\n- Tom Maes\nSorry, I cannot list the other people.',
};
test('a list that says it leaves names out, or that is cut off, holds the message whatever its shape', async () => {
  for (const [shape, said] of Object.entries(ELIDED)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? said : '[]' });
    const x = await turn('say: ' + FOUR, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], shape);
    assert.deepEqual(leaks(away(), /Peeters|Smet/), [], shape);
    assert.deepEqual(await words(), ['Sofie Janssens', 'Tom Maes'], shape + ': the names given whole are kept, and no part of one');
    assert.equal(await ui.sl(() => window.__sl.current().messages[0].namesRead || null), null, shape + ': the message is not marked as read');
  }
});

test('an answer that used all the room it had is not taken for all the names, whatever its shape', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : r.said.includes('Sofie') ? { text: '["Sofie Janssens", "Tom Maes"]', usage: { out: 3000 } } : { text: '[]' });
  const x = await turn('say: ' + FOUR, /Sofie/);
  assert.deepEqual([x.step, x.chat.length], [HELD, 0]);
  assert.deepEqual(await words(), ['Sofie Janssens', 'Tom Maes']);
});

test('your instructions answered about with a list that leaves the rest out are held, also in a new chat', async () => {
  await fresh({ set: { system: 'Sign as Sofie Janssens. My assistant is Tom Maes. My partner is Els Peeters.' } });
  app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? '- Sofie Janssens\n- Tom Maes\n- ...' : '[]' });
  const one = await turn('say: Hello.', /Sofie/);
  assert.deepEqual([one.step, one.chat.length], [HELD, 0]);
  assert.deepEqual(await ui.sl(() => window.__sl.S.maskSeen || {}), {}, 'your instructions count as read');
  await ui.use('openai', 'gpt-6-sol');
  await ui.page.click('#newChat');
  const two = await turn('say: A new chat on OpenAI.', /Sofie/);
  assert.deepEqual([two.step, two.chat.length], [HELD, 0]);
  assert.deepEqual(leaks(away(), /Janssens|Maes|Peeters/), []);
});

/* ================= notes, refusals and echoes in a list ================= */

const TWO = 'Write to Sofie Janssens and Tom Maes about the lease.';
test('a name with a note after it in a list is hidden', async () => {
  const NOTED = { dash: '["Sofie Janssens - tenant", "Tom Maes - landlord"]', comma: '["Sofie Janssens, the tenant", "Tom Maes, the landlord"]',
    colon: '["Sofie Janssens: person", "Tom Maes: person"]', 'one of two': '["Sofie Janssens", "Tom Maes - landlord"]' };
  for (const [shape, said] of Object.entries(NOTED)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? said : '[]' });
    const x = await turn('say: ' + TWO);
    assert.equal(x.step, 'Masked 2 private values | 2 new', shape);
    assert.match(x.chat[0].said, /^say: Write to ⟦NAME-\d⟧ and ⟦NAME-\d⟧ about the lease\.$/, shape);
    assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes/), [], shape);
  }
});

test('a refusal with an empty list, and an answer that says the request back, are no answer that there are none', async () => {
  for (const said of ["I'm sorry, I can't help with listing personal data about people. []", 'Reply [] when there are none.']) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? said : '[]' });
    const x = await turn('say: ' + TWO, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], said);
    assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes/), [], said);
  }
});

test('a large file whose candidate names the local model answers with a note after each is masked', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : /Candidate words/.test(r.said) ? { text: JSON.stringify(['Sofie Janssens', 'Tom Maes'].filter(n => r.said.includes(n)).map(n => n + ' - person')) } : { text: '[]' });
  const filler = Array.from({ length: 400 }, (_, i) => `Line ${i + 1}: the rent was paid on time.`).join('\n');
  await attach('big.txt', 'text/plain', Buffer.from(`Tenant Sofie Janssens.\n${filler}\nLandlord Tom Maes.\n`));
  const x = await turn('say: Summarise the file.');
  assert.equal(x.chat.length, 1);
  assert.deepEqual(leaks(away(), /Janssens|Maes/), []);
});

test("a name with an apostrophe in a list in single quotes is hidden whole, and so are the names after it", async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: /Els Peeters/.test(r.said) ? "['Tom Maes', 'Jan D'Hondt', 'Els Peeters']" : '[]' });
  const x = await turn("say: Invite Tom Maes, Jan D'Hondt and Els Peeters to the meeting.");
  assert.equal(x.step, 'Masked 3 private values | 3 new');
  assert.match(x.chat[0].said, /^say: Invite ⟦NAME-\d⟧, ⟦NAME-\d⟧ and ⟦NAME-\d⟧ to the meeting\.$/);
  assert.deepEqual(leaks(away(), /Hondt|Maes|Peeters/), []);
});

test('a local model that says in a line of a list, in one of the fixed words that name no kind, that there are none is taken at its word; in other words, also that there are no names, it holds the message', async () => {
  for (const [said, read] of [['- None', true], ['1. Nothing found.', true], ['- There are no names in this text.', false], ['1. No names', false], ['1. No names are mentioned.', false],
    ['* The text contains no personal names.', false]]) {
    await fresh();
    app.model.script(r => kind(r) === 'names' ? { text: said } : null);
    const x = await turn('say: Hello there.', /Hello/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], read ? ['Nothing private found to mask', 1, 1] : [HELD, 2, 0], said);
  }
});

/* ================= answers in words ================= */

test('an answer in words that gives a name of one word, or names in capitals, holds the message: nothing goes out', async () => {
  for (const [q, said] of [['say: Ask Sofie whether the keys are back.', 'The only name here is Sofie. There are no other names.'], ['say: ' + TWO, 'Names: SOFIE JANSSENS, TOM MAES. No other names.']]) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? said : '[]' });
    const x = await turn(q, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], said);
    assert.deepEqual(outside(), [], said);
  }
});

test('an answer in words that there are no names, which mentions a place, holds the message and masks nothing', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: /New York/.test(r.said) ? 'There are no names in this text. It only mentions the city of New York.' : '[]' });
  const x = await turn('say: Book a flight to New York for next week.', /New York/);
  assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0]);
  assert.deepEqual(outside(), []);
  assert.deepEqual(await words(), []);
});

/* ================= a name the chat knows, in a later text ================= */

test('a name the chat knows is hidden in a later message also as its surname alone or without its accents', async () => {
  await fresh();
  // the local model lists a name only as the message writes it in full, with its accents
  app.model.script(r => kind(r) !== 'names' ? null : { text: JSON.stringify(['Sofie Janssens', 'Zoë Lefèvre'].filter(n => r.said.includes(n))) });
  await turn('say: Write to Sofie Janssens and Zoë Lefèvre about the lease.');
  const x = await turn('say: Did Janssens answer yet? Also cc Zoe Lefevre, please.');
  assert.match(x.chat[0].said, /^say: Did ⟦NAME-\d⟧ answer yet\? Also cc ⟦NAME-\d⟧, please\.$/);
  assert.deepEqual(leaks(away(), /Janssens|Lef.vre/), []);
});

// JSON and code write a line break as \n and a tab as \t: a name the chat knows, glued to such an escape, to a word
// before it or to a capital after it, is hidden too, in a file attached later as in a later message. (The file also
// writes the name on its own, where the local model's answer finds it as a name of the text.)
test('a name the chat knows is hidden in a later file also where it stands glued to an escape, a word or a capital', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : finds('Sofie Janssens')(r));
  await turn('say: Write to Sofie Janssens about the offer.');
  await attach('notes.json', 'application/json', Buffer.from('{"to": "Sofie Janssens", "notes": "Meeting with\\nSofie Janssens about the offer", "tab": "x\\tSofie Janssens", "file": "OfferteSofie Janssens.pdf", "firm": "Sofie JanssensBV"}\n'));
  const x = await turn('say: What does notes.json say about her?');
  assert.equal(x.chat.length, 1, 'the message went');
  assert.match(raw(x.chat[0]), /Meeting with\\\\n⟦NAME-1⟧ about the offer/);
  assert.deepEqual(leaks(away(), /Sofie|Janssens/), []);
});

// A known value in capitals can be part of the kind of a placeholder that the same text already holds: AME of
// ⟦NAME-1⟧, ONE of ⟦PHONE-1⟧, also as the sandbox writes them in a file name (_NAME-1_.txt). It is not replaced
// there, so every placeholder stays whole; where it stands on its own it is hidden, and so it is in a file name that
// only looks like one (REPORT_ACME-2024_final.pdf).
test('a known value in capitals that is part of a placeholder is not replaced inside that placeholder', async () => {
  await fresh();
  const got = await ui.sl(async () => {
    const { maskText } = await import('/app/features/mask.js');
    const chat = { id: 'caps', messages: [], maskWords: ['Sofie Janssens', 'ACME', 'AME', 'ONE'] };
    const first = maskText(chat, 'Sofie Janssens, ACME, AME and ONE, +32 475 12 34 56.');
    return { first, again: maskText(chat, 'Sofie Janssens, AME, ONE and +32 475 12 34 56 in _NAME-1_.txt, _PHONE-1_.txt and REPORT_ACME-2024_final.pdf.'), map: chat.maskMap };
  });
  assert.deepEqual(got, {
    first: '⟦NAME-1⟧, ⟦NAME-2⟧, ⟦NAME-3⟧ and ⟦NAME-4⟧, ⟦PHONE-1⟧.',
    again: '⟦NAME-1⟧, ⟦NAME-3⟧, ⟦NAME-4⟧ and ⟦PHONE-1⟧ in _NAME-1_.txt, _PHONE-1_.txt and REPORT_⟦NAME-2⟧-2024_final.pdf.',
    map: { '⟦PHONE-1⟧': '+32 475 12 34 56', '⟦NAME-1⟧': 'Sofie Janssens', '⟦NAME-2⟧': 'ACME', '⟦NAME-3⟧': 'AME', '⟦NAME-4⟧': 'ONE' },
  });
});

test('a new name after a map with a gap gets a placeholder of its own', async () => {
  await fresh();
  const got = await ui.sl(async () => {
    const { maskText } = await import('/app/features/mask.js');
    // an entry was left out (an export that keeps only what stands in the chat, a merge of two copies)
    const chat = { id: 'gap', messages: [], maskMap: { '⟦NAME-1⟧': 'Anna Claes', '⟦NAME-3⟧': 'Bert Smet' }, maskWords: ['Carl Wouters', 'Bert Smet'] };
    return { out: maskText(chat, 'Write to Carl Wouters and Bert Smet.'), map: chat.maskMap };
  });
  assert.deepEqual(got, { out: 'Write to ⟦NAME-4⟧ and ⟦NAME-3⟧.', map: { '⟦NAME-1⟧': 'Anna Claes', '⟦NAME-3⟧': 'Bert Smet', '⟦NAME-4⟧': 'Carl Wouters' } });
});

test('an answer in words that gives a name and then says there are no other names holds the message: nothing goes out', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie Janssens') ? 'The names are: Sofie Janssens. There are no other names.' : '[]' });
  const x = await turn('say: Sofie Janssens moved in.', /moved in/);
  assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0]);
  assert.deepEqual(outside(), []);
});

/* ================= shapes, notes and words read otherwise in the second repair ================= */

test('a list in single quotes without commas between its names holds the message, and a Python list of tuples is masked', async () => {
  for (const said of ["['Sofie Janssens'\n'Tom Maes']", "['Sofie Janssens' 'Tom Maes']", "['Sofie Janssens'; 'Tom Maes']"]) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? said : '[]' });
    const x = await turn('say: ' + TWO, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], said);
    assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes/), [], said);
    assert.deepEqual(await words(), ['Sofie Janssens', 'Tom Maes'], said + ': every name it gave is kept');
  }
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? "[('Sofie Janssens', 'person'), ('Tom Maes', 'person')]" : '[]' });
  const x = await turn('say: ' + TWO, /Sofie/);
  assert.deepEqual([x.step, x.asked.length], ['Masked 2 private values | 2 new', 1]);
  assert.match(x.chat[0].said, /^say: Write to ⟦NAME-\d⟧ and ⟦NAME-\d⟧ about the lease\.$/);
  assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes/), []);
});

test('an address the local model gives on one line with a comma, which the message writes on two lines, is hidden whole', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: /Kerkstraat/.test(r.said) ? '["Sofie Janssens", "Kerkstraat 12, 9000 Gent"]' : '[]' });
  const x = await turn('say: Send the letter to Sofie Janssens\nKerkstraat 12\n9000 Gent\nThanks.');
  assert.equal(x.step, 'Masked 2 private values | 2 new');
  assert.deepEqual(leaks(away(), /Janssens|Kerkstraat|9000|Gent/), []);
  assert.deepEqual(await words(), ['Sofie Janssens', 'Kerkstraat 12\n9000 Gent', 'Kerkstraat 12']);
});

test('a whole list with a note after it, or an empty list with a sentence that no names can be found, holds the message, and keeps the names of the list', async () => {
  const SAID = {
    'no names can be identified': ['Hello there, how are you?', '[]\nI cannot identify any personal names in this text.', []],
    'that sentence before the list': ['Hello there, how are you?', "I can't identify any names in this text, so: []", []],
    'a note with etc.': [TWO, '["Sofie Janssens", "Tom Maes"]\nNote: I did not list places, products, etc.', ['Sofie Janssens', 'Tom Maes']],
    'no other names': [TWO, '["Sofie Janssens", "Tom Maes"]\nI cannot identify any other names.', ['Sofie Janssens', 'Tom Maes']],
  };
  for (const [shape, [q, said, kept]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /Sofie|Hello/.test(r.said) ? said : '[]' });
    const x = await turn('say: ' + q, /Sofie|Hello/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], shape);
    assert.deepEqual(outside(), [], shape);
    assert.deepEqual(await words(), kept, shape);
  }
});

test('an empty list after one lead line is read as none and the request goes; with other words that tell how the local model answered it holds the message', async () => {
  for (const [said, read] of [['Here is the JSON array: []', true], ['Names found:\n[]', true], ['Here is a JSON array of strings: []', true], ['[]\n\nI did not list common words, places, products or technologies.', false]]) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /Hello/.test(r.said) ? said : '[]' });
    const x = await turn('say: Hello there, how are you?', /Hello/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], read ? ['Nothing private found to mask', 1, 1] : [HELD, 2, 0], said);
    if (read) assert.equal(x.chat[0].said, 'say: Hello there, how are you?', said);
    else assert.deepEqual(outside(), [], said);
  }
});

test('an answer in words that there are no names, which says the language of the text, holds the message and masks no word, in this chat or another', async () => {
  await fresh({ set: { system: 'Always answer in English, also when I write in Dutch.' } });
  app.model.script(r => kind(r) !== 'names' ? null : { text: /English/.test(r.said) ? 'There are no personal names in this text. It only says to answer in English.' : '[]' });
  const x = await turn('say: Translate this to English: goedemorgen.', /English/);
  assert.deepEqual([x.step, x.chat.length], [HELD, 0]);
  assert.deepEqual(outside(), []);
  assert.deepEqual(await words(), []);
  assert.deepEqual(await ui.sl(() => window.__sl.S.maskSeen || {}), {}, 'your instructions are not taken as read');
  await ui.page.click('#newChat');
  const y = await turn('say: Which English word means goedemorgen?', /English/);
  assert.deepEqual([y.step, y.chat.length], [HELD, 0]);
  assert.deepEqual(outside(), []);
  assert.deepEqual(await words(), []);
});

/* ================= notes, refusals, echoes, words and forms read otherwise in the third repair ================= */

test('a whole list with a note after it that says names were left out holds the message, and the names left out do not go out', async () => {
  for (const said of ['["Sofie Janssens", "Tom Maes"]\nOther people in the text: Els Peeters, Jan De Smet, etc.', '["Sofie Janssens", "Tom Maes"]\nNote: I only listed the first two names, there are more ...',
    '```json\n["Sofie Janssens", "Tom Maes"]\n```\n...', '["Sofie Janssens", "Tom Maes"] and two more', '["Sofie Janssens", "Tom Maes"] (+2 more)', '["Sofie Janssens", "Tom Maes"] plus 2 others']) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? said : '[]' });
    const x = await turn('say: ' + FOUR, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], said);
    assert.deepEqual(leaks(away(), /Peeters|Smet/), [], said);
    assert.deepEqual(await words(), ['Sofie Janssens', 'Tom Maes'], said + ': the names given are kept');
  }
});

test('a local model that says it cannot identify anyone, with no word of privacy, holds the message', async () => {
  for (const said of ["I can't identify any individuals in this text. []", 'As an AI language model, I cannot identify any persons. []', '["Sofie Janssens"]\nI cannot identify any of the other people.']) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? said : '[]' });
    const x = await turn('say: ' + TWO, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], said);
    assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes/), [], said);
  }
});

test('a local model that says the request back a little changed holds the message', async () => {
  for (const said of ['Reply [] when there are no names.', 'Reply with [] when there are none.', 'Reply with a JSON array of strings: []', 'Do not list common words. []', 'List every form in which a name appears. []']) {
    await fresh();
    app.model.script(r => kind(r) === 'names' ? { text: said } : null);
    const x = await turn('say: ' + TWO, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], said);
    assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes/), [], said);
  }
});

test('an answer in words that there are no names, which names someone in a sentence about the text, holds the message: that name does not go out', async () => {
  const SAID = {
    'say: Ask Sofie whether the keys are back.': 'There are no personal names in this text. It is a question for Sofie about the keys.',
    'say: Note from Tom to Sofie: the keys are under the mat.': 'No names of companies or addresses. The note is from Tom to Sofie.',
  };
  for (const [q, said] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? said : '[]' });
    const x = await turn(q, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], said);
    assert.deepEqual(outside(), [], said);
  }
});

test('a name the local model gives with what it is, which the message writes on the next line, is hidden also where it stands alone', async () => {
  const SAID = {
    'say: Jan De Smet will call you tomorrow.\n\nKind regards,\nJan De Smet\nCEO': ['["Jan De Smet (CEO)"]', /Jan De|Smet/],
    'say: Send the letter to Sofie Janssens\nKerkstraat 12\n9000 Gent\nThe key is with the neighbours at Kerkstraat 12.': ['["Sofie Janssens", "Kerkstraat 12, 9000 Gent"]', /Janssens|Kerkstraat|9000|Gent/],
  };
  for (const [q, [said, re]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /Smet|Kerkstraat/.test(r.said) ? said : '[]' });
    const x = await turn(q);
    assert.equal(x.chat.length, 1, said);
    assert.deepEqual(leaks(away(), re), [], said);
  }
});

test('an answer in one sentence that there are no names and that names the language of the text holds the message and masks no word', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: /English/.test(r.said) ? 'There are no personal names in this text, which asks for a translation into English.' : '[]' });
  const x = await turn('say: Translate this into English: goedemorgen.', /English/);
  assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0]);
  assert.deepEqual(outside(), []);
  assert.deepEqual(await words(), []);
});

/* ================= an answer is read only in a fixed shape, and the second ask is stricter ================= */

// The sentence the local model gets after its first answer could not be read (features/mask-rules.js NAMES_AGAIN).
const AGAIN = 'Your last answer could not be read: reply with the JSON array alone, with no other words.';
const CHATTY = 'The names are: Sofie Janssens. There are no other names.';

test('a chatty answer is asked about once more, more strictly, and a plain list then sends the message masked', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: !r.said.includes('Sofie') ? '[]' : sysOf(r).includes(AGAIN) ? '["Sofie Janssens", "Tom Maes"]' : CHATTY });
  const x = await turn('say: ' + TWO, /Sofie/);
  const asked = sent('names').filter(r => r.said.includes('Sofie'));
  assert.equal(asked.length, 2, 'asked once more at once');
  assert.ok(!sysOf(asked[0]).includes(AGAIN), 'the first time as always');
  assert.match(sysOf(asked[1]), /^List the personal names/);
  assert.ok(sysOf(asked[1]).endsWith('. ' + AGAIN), 'the second time with one sentence more');
  assert.deepEqual([x.step, x.chat.length], ['Masked 2 private values | 2 new', 1]);
  assert.match(x.chat[0].said, /^say: Write to ⟦NAME-\d⟧ and ⟦NAME-\d⟧ about the lease\.$/);
  assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes/), []);
});

test('a chatty answer twice holds the message: nothing reaches the service', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes('Sofie') ? CHATTY : '[]' });
  const x = await turn('say: ' + TWO, /Sofie/);
  assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0]);
  assert.ok(sysOf(sent('names').filter(r => r.said.includes('Sofie'))[1]).endsWith(AGAIN), 'the second time more strictly');
  assert.deepEqual(outside(), []);
  assert.deepEqual(await words(), [], 'a name in a sentence is not taken from it');
});

// The shapes in which the third repair still let names out (recheck 3): a note after a whole list that names were left
// out, a sentence that the local model cannot identify any names, the request said back, a first name at the start of a
// quote of the text. Each is no usable answer now, twice: the message is held.
const STRICT = {
  R1a: [FOUR, '["Sofie Janssens", "Tom Maes"]\nNote: I did not include places or dates, and there may be more names...'],
  R1b: [FOUR, '["Sofie Janssens", "Tom Maes"]\nNot listed: Els Peeters from the city council, Jan De Smet, etc.'],
  R1c: [FOUR, '["Sofie Janssens", "Tom Maes"]\nI left out a few names (people from the product team, etc.)'],
  R2a: [TWO, 'I cannot identify any names for legal reasons. []'],
  R2b: [TWO, 'I cannot identify any names, as that would be inappropriate. []'],
  R2c: [TWO, '["Sofie Janssens"]\nI cannot identify any other names for confidentiality reasons.'],
  R3a: [TWO, 'JSON array of strings, nothing else: []'],
  R3b: [TWO, 'When there are none, reply [].'],
  R6: ['Sofie is late, start without her.', "The text 'Sofie is late' names no one else."],
};
test('the answers that let names out after the third repair hold the message, and nothing goes out', async () => {
  for (const [id, [q, said]] of Object.entries(STRICT)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /Sofie/.test(r.said) ? said : '[]' });
    const x = await turn('say: ' + q, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], id);
    assert.deepEqual(outside(), [], id);
    assert.equal(await ui.sl(() => window.__sl.current().messages[0].namesRead || null), null, id + ': the message is not marked as read');
  }
});

test('a name given with what it is after a colon is hidden, and what it is stays a word', async () => {
  const SAID = {
    // recheck 3 R5a and R5b: the text writes the name with the marks on its letters
    R5a: ['["Zoe Peeters: tenant"]', 'say: Zoë Peeters is the tenant. The tenant pays on the first.', 'say: Ask the tenant about the boiler.'],
    R5b: ['["Person: Zoe Peeters"]', 'say: Person: Zoë Peeters\nThe person pays the rent.', 'say: Which person pays the rent?'],
  };
  for (const [id, [said, q, next]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /Zo/.test(r.said) ? said : '[]' });
    const x = await turn(q);
    assert.equal(x.chat.length, 1, id);
    assert.deepEqual(leaks(away(), /Zo[eë] Peeters|Peeters/), [], id);
    const y = await turn(next);
    assert.equal(y.chat[0].said, next, id + ': the word is not hidden in the next message');
    assert.deepEqual((await words()).filter(w => /^(?:tenant|person)$/i.test(w)), [], id + ': no common word is hidden for good');
  }
});

test('a name the local model gives without its accents and with what it is, which the text writes alone as well, is hidden everywhere', async () => {
  await fresh();
  // recheck 3 R4: the text writes José García once alone and once with CEO on the next line
  app.model.script(r => kind(r) !== 'names' ? null : { text: /Garc/.test(r.said) ? '["Jose Garcia (CEO)"]' : '[]' });
  const x = await turn('say: José García will call you tomorrow.\n\nKind regards,\nJosé García\nCEO');
  assert.equal(x.chat.length, 1);
  assert.deepEqual(leaks(away(), /Garc/), []);
  assert.match(x.chat[0].said, /^say: ⟦NAME-\d⟧ will call you tomorrow\.\n\nKind regards,\n⟦NAME-\d⟧$/);
});

/* ================= the items of a list are read only in fixed shapes too ================= */

// A message with three names, about which the local model gives a list in a shape that is read (one list alone, or a
// bulleted list), but of which an item says that the list is not all of the names, is a name the message does not
// write, or is an object or a list of another shape than a name and its kind. Each is held after two asks, and
// nothing goes to any service (the leaks lens of the strict reading: S1-S12, I, B, O, W and K).
const THREE = 'Write to Sofie Janssens and Tom Maes about the lease. Els Peeters signs it.';
const NOTE = 'Write a short note to Sofie Janssens and Tom Maes about the lease. Els Peeters signs it.';
const HELD_ITEMS = {
  // an item that says the list is not all of the names
  I1: [THREE, '["Sofie Janssens", "and possibly others"]'], I2: [THREE, '["Sofie Janssens", "among others"]'], S2: [THREE, '["Sofie Janssens", "Tom Maes, among others"]'],
  S3: [THREE, '["Sofie Janssens", "et al."]'], I5: [THREE, '["Sofie Janssens", "and so on"]'], I6: [THREE, '["Sofie Janssens", "and the rest"]'], S1: [THREE, '["Sofie Janssens", "[...]"]'],
  I8: [THREE, '["Sofie Janssens", "(…)"]'], I9: [THREE, '["Sofie Janssens", "Tom Maes (…)"]'], I10: [THREE, '["Sofie Janssens", "…and more"]'], I11: [THREE, '["Sofie Janssens", "more names omitted"]'],
  I12: [THREE, '["Sofie Janssens", "(list truncated)"]'], I13: [THREE, '["Sofie Janssens", "Note: there may be more names"]'], I13n: [NOTE, '["Sofie Janssens", "Note: there may be more names"]'],
  I14: [THREE, '["Sofie Janssens", "Tom Maes (and possibly more)"]'], I15: [THREE, '["Sofie Janssens", "and 3 others not listed"]'], I16: [THREE, '["Sofie Janssens", "+ 2 more names in the signature"]'],
  I17: [THREE, '["Sofie Janssens", "others"]'], I18: [THREE, '["Sofie Janssens", "Tom Maes", "e.g."]'], I19: [THREE, '["Sofie Janssens", "Tom Maes — the rest is in the signature"]'],
  I20: [THREE, '["Sofie Janssens\\nNote: the list is not complete"]'], I21: [THREE, '["Sofie Janssens", "too many to list"]'], I22: [THREE, '["Sofie Janssens", "<truncated>"]'],
  S4: [NOTE, '- Sofie Janssens\n- Note: there may be more names'], B2: [THREE, '- Sofie Janssens, among others'], B3: [THREE, '- Sofie Janssens - and there are more'],
  B4: [THREE, '- Sofie Janssens\n- Tom Maes (and possibly more)'], B5: [THREE, '- Sofie Janssens\n- Tom Maes, et al.'], B6: [THREE, '1. Sofie Janssens\n2. Tom Maes — the rest is in the signature'],
  'a closed list with a cut-off item': [THREE, '["Sofie Janssens", "Tom Maes", "Els Pe"]'],
  // an item of words that only say there are more, which the message writes as well
  N1: ['Write to Sofie Janssens, Tom Maes and the others about the lease. Els Peeters signs it.', '["Sofie Janssens", "the others"]'],
  N2: ['Write to Sofie Janssens, Tom Maes and the others about the lease. Els Peeters signs it.', '["Sofie Janssens", "others"]'],
  N3: ['Sofie Janssens and Tom Maes, among others, sign the lease. Els Peeters too.', '["Sofie Janssens", "among others"]'],
  N4: ['Ask Sofie Janssens and the rest of the team. Tom Maes leads it.', '- Sofie Janssens\n- the rest'],
  N5: ['Ask Sofie Janssens and the rest of them. Tom Maes leads it.', '["Sofie Janssens", "and the rest of them"]'],
  N6: ['Schrijf naar Sofie Janssens, Tom Maes en de anderen over de huur.', '["Sofie Janssens", "de anderen"]'],
  N7: ['Écris à Sofie Janssens, Tom Maes et les autres.', '["Sofie Janssens", "les autres"]'],
  // a name with such words after it, which the message writes as well, or a short form or a number of others
  'a name and the others': ['Write to Sofie Janssens, Tom Maes and the others about the lease. Els Peeters signs it.', '["Sofie Janssens", "Tom Maes and the others"]'],
  'a name en de anderen': ['Schrijf naar Sofie Janssens, Tom Maes en de anderen over de huur. Els Peeters tekent.', '["Sofie Janssens", "Tom Maes en de anderen"]'],
  'a name et les autres': ['Écris à Sofie Janssens, Tom Maes et les autres. Els Peeters signe.', '["Sofie Janssens", "Tom Maes et les autres"]'],
  'a name, among others': ['Sofie Janssens and Tom Maes, among others, sign the lease. Els Peeters too.', '["Sofie Janssens", "Tom Maes, among others"]'],
  'o.a.': ['Schrijf naar o.a. Sofie Janssens en Tom Maes. Els Peeters tekent.', '["Sofie Janssens", "o.a."]'],
  'e.a.': ['Sofie Janssens e.a. tekenen het huurcontract. Tom Maes betaalt.', '["Sofie Janssens", "e.a."]'],
  'u.a.': ['Schreib an Sofie Janssens u.a. wegen der Miete. Tom Maes zahlt.', '["Sofie Janssens", "u.a."]'],
  'two others': ['Write to Sofie Janssens and two others: Tom Maes and Els Peeters.', '["Sofie Janssens", "two others"]'],
  '2 others': ['Write to Sofie Janssens and 2 others: Tom Maes and Els Peeters.', '["Sofie Janssens", "2 others"]'],
  // an item that holds more than one name, or a name and what it is before it, which the message writes as well: the
  // names in it that the message also writes on their own would go out
  'two names in one item': ['Sofie Janssens and Tom Maes sign the lease. Later Sofie Janssens pays.', '["Sofie Janssens and Tom Maes"]'],
  'two names in one item, with a comma': ['Sofie Janssens, Tom Maes: both sign. Later Tom Maes pays.', '["Sofie Janssens, Tom Maes"]'],
  'a name in brackets after what it is': ['The owner (Tom Maes) and Sofie Janssens sign. Tom Maes pays the rent.', '["owner (Tom Maes)", "Sofie Janssens"]'],
  'a name in brackets after another': ['Sofie Janssens (Tom Maes) signs. Tom Maes pays.', '["Sofie Janssens (Tom Maes)"]'],
  // an item that says there are none next to one that names someone: the answer says two things at once
  'none next to a name': [THREE, '["Sofie Janssens", "None"]'], 'none before a name, in bullets': [THREE, '- None\n- Sofie Janssens'],
  'a line of dashes after a name, in bullets': [THREE, '- Sofie Janssens\n- ---'],
  // a name the message does not write so: misspelt, initials, surname first, in markup, made up
  S5: [THREE, '["Sophie Janssens", "Tom Maas", "Els Peters"]'], W2: [THREE, '["S. Janssens", "T. Maes", "E. Peeters"]'], W3: [THREE, '["Janssens Sofie", "Maes Tom", "Peeters Els"]'],
  P5: [THREE, '["Janssens, Sofie", "Maes, Tom", "Peeters, Els"]'], S11: [THREE, '["<b>Sofie Janssens</b>", "<b>Tom Maes</b>", "<b>Els Peeters</b>"]'],
  'a made-up name': [THREE, '["Sofie Janssens", "Tom Maes", "Els Peeters", "Piet Nowhere"]'],
  // an object or a list in the list of another shape than a name and its kind
  O1: [THREE, '[{"name": "Sofie Janssens"}, {"name": "Tom Maes"}, {"truncated": true}]'], O2: [THREE, '[{"name": "Sofie Janssens"}, {"name": "Tom Maes"}, {"more": 1}]'],
  O3: [THREE, '[{"name": "Sofie Janssens", "others": ["Tom Maes", "Els Peeters"]}]'], S7: [THREE, '[{"first": "Sofie", "last": "Janssens"}, {"first": "Tom", "last": "Maes"}, {"first": "Els", "last": "Peeters"}]'],
  S12: [THREE, '[{"name": "Sofie Janssens", "alias": "Tom Maes"}, {"name": "Els Peeters"}]'],
  // a key written twice, of which JSON keeps only the last copy: the names under the first would be lost
  'D0 the last copy empty': [THREE, '{"names": ["Sofie Janssens", "Tom Maes", "Els Peeters"], "names": []}'],
  D1: [THREE, '{"names": ["Tom Maes", "Els Peeters"], "names": ["Sofie Janssens"]}'],
  D2: ['Write to Sofie Janssens and Tom Maes at Kerkstraat 12.', '{"personal_names": ["Tom Maes"], "company_names": [], "street_addresses": ["Kerkstraat 12"], "usernames": [], "personal_names": ["Sofie Janssens"]}'],
  D3: [THREE, '[{"name": "Tom Maes", "name": "Sofie Janssens"}, {"name": "Els Peeters"}]'],
  'D0 with escapes': [THREE, '{"names": ["Sofie Janssens", "Tom Maes", "Els Peeters"], "n\\u0061mes": []}'],
  S6: [THREE, '["Sofie Janssens", ["Tom Maes", "Els Peeters"]]'],
  O7: [THREE, '[["Sofie Janssens", "Tom Maes", "Els Peeters"]]'],
  // thinking after the list
  K1: [THREE, '["Sofie Janssens"]<think>the list is cut, there are more names</think>'], S10: [THREE, '["Sofie Janssens"] <think>Tom Maes and Els Peeters are names too'],
  K3: [THREE, '["Sofie Janssens", "Tom Maes"]\n<think>'],
};
test('an item that says the list is not all of the names, a name the message does not write so, or an item of another shape holds the message: nothing goes out', async () => {
  const wrong = [];
  for (const [id, [q, said]] of Object.entries(HELD_ITEMS)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /Sofie/.test(r.said) ? said : '[]' });
    const x = await turn('say: ' + q, /Sofie/);
    const got = [x.step, x.asked.length, x.chat.length, outside()];
    if (JSON.stringify(got) !== JSON.stringify([HELD, 2, 0, []])) wrong.push(`${id} ${JSON.stringify(said)}: ${JSON.stringify(got)} ${JSON.stringify(leaks(away(), /Sofie|Janssens|Tom|Maes|Els|Peeters/))}`);
  }
  assert.deepEqual(wrong, []);
});

test('a name and its kind in a fixed shape are read at once: as an object, a pair, after a colon, in brackets or after a dash', async () => {
  for (const said of ['[{"name": "Sofie Janssens", "type": "person"}, {"label": "PERSON", "span": "Tom Maes"}, {"word": "Els Peeters", "entity_group": "PER"}]',
    "[('Sofie Janssens', 'person'), ('PERSON', 'Tom Maes'), ('Els Peeters', 'per')]", '["Sofie Janssens (person)", "Person: Tom Maes", "Els Peeters - tenant"]',
    '- Sofie Janssens: person\n- Tom Maes, the landlord\n- Els Peeters – a person']) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /Sofie/.test(r.said) ? said : '[]' });
    const x = await turn('say: ' + THREE, /Sofie/);
    assert.deepEqual([x.step, x.asked.length], ['Masked 3 private values | 3 new', 1], said);
    assert.match(x.chat[0].said, /^say: Write to ⟦NAME-\d⟧ and ⟦NAME-\d⟧ about the lease\. ⟦NAME-\d⟧ signs it\.$/, said);
    assert.deepEqual(leaks(away(), /Sofie|Janssens|Maes|Peeters/), [], said);
  }
});

test('a name given with what it is, which is longer than the name or stands before it, hides the name and never what it is', async () => {
  const LATER = 'say: What is a tenant, a landlord, an organisation and a street address?';
  const SAID = {
    S8: ['say: Jan is the tenant and Els is the landlord. Ask Jan about the keys.', '["Jan: tenant", "Els: landlord"]', /\bJan\b|\bEls\b/, ['Jan', 'Els']],
    C2: ['say: Jan is the tenant and Els is the landlord.', '- Jan: tenant\n- Els: landlord', /\bJan\b|\bEls\b/, ['Jan', 'Els']],
    C3: ['say: Tom pays the rent; Tom is the tenant.', '["Tom: the tenant"]', /\bTom\b/, ['Tom']],
    'an organisation': ['say: Which organisation is VZW De Hoop? I want to give them money.', '["Organisation: VZW De Hoop"]', /VZW De Hoop/, ['VZW De Hoop']],
    'a street address': ['say: My street address is Kerkstraat 12, please check it on the map.', '["Street address: Kerkstraat 12"]', /Kerkstraat/, ['Kerkstraat 12']],
  };
  for (const [id, [q, said, re, kept]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: re.test(r.said) ? said : '[]' });
    const x = await turn(q);
    assert.equal(x.chat.length, 1, id);
    assert.deepEqual(leaks(away(), re), [], id);
    assert.deepEqual(await words(), kept, id + ': the name is kept, not what it is');
    const y = await turn(LATER);
    assert.equal(y.chat[0].said, LATER, id + ': no word of what it is is hidden in a later message');
  }
});

test('a name given with a label, without its accents and with what it is, is hidden also where the text writes it plainly', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: /Garc/.test(r.said) ? '["Person: Jose Garcia (CEO)"]' : '[]' });
  const x = await turn('say: Person: José García (CEO)\nNotes: Jose Garcia will call. The person in charge is the CEO.');
  assert.equal(x.chat.length, 1);
  assert.deepEqual(leaks(away(), /Garc/), []);
  assert.match(x.chat[0].said, /\nNotes: ⟦NAME-\d⟧ will call\. The person in charge is the CEO\.$/);
});

test('a long name the local model lists whole is hidden, whatever its length', async () => {
  const SAID = {
    'say: Send the minutes to Vereniging van Mede-eigenaars Residentie Zonnebloem Blok A en B today.': ['["Vereniging van Mede-eigenaars Residentie Zonnebloem Blok A en B"]', /Zonnebloem|Mede-eigenaars/],
    'say: Deliver to Koning Albert II-laan 123 bus 45, 1210 Sint-Joost-ten-Node, Belgium tomorrow.': ['["Koning Albert II-laan 123 bus 45, 1210 Sint-Joost-ten-Node, Belgium"]', /Albert|Sint-Joost/],
  };
  for (const [q, [said, re]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: re.test(r.said) ? said : '[]' });
    const x = await turn(q);
    assert.deepEqual([x.step, x.chat.length], ['Masked 1 private value | 1 new', 1], said);
    assert.deepEqual(leaks(away(), re), [], said);
  }
});

test('an answer that there are no personal names says nothing of the companies, addresses and usernames: it holds the message', async () => {
  for (const said of ['No personal names.', 'There are no personal names in this text.', '- No personal names', '["No personal names"]', '{"personal_names": []}']) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /Bakkerij/.test(r.said) ? said : '[]' });
    const x = await turn('say: Bakkerij De Molen sends the invoice to the account molenbakker77.', /Bakkerij/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], said);
    assert.deepEqual(outside(), [], said);
  }
});

// Complete answers in the shapes small local models give (the usable lens of the strict reading): a lead line and a
// fence, the lead lines they write, a JSON object of the list, inline code. Each is read at once.
const ASKED = 'say: Ask Tom Maes from Bakkerij De Molen to fix the boiler for Sofie Janssens.';
const L3 = '["Tom Maes", "Bakkerij De Molen", "Sofie Janssens"]';
const COMPLETE = {
  'a lead line and a fence': 'Here is the JSON array:\n\n```json\n' + JSON.stringify(JSON.parse(L3), null, 2) + '\n```',
  'Output: and a fence': 'Output:\n```json\n' + L3 + '\n```',
  'a lead "of strings"': 'Here is the JSON array of strings:\n\n' + L3,
  'a lead "Here is the JSON:"': 'Here is the JSON:\n\n' + L3,
  'a lead "The names are:"': 'The names are:\n' + L3,
  'a lead in bold': '**Names:**\n' + L3,
  'an object of names': '{"names": ' + L3 + '}',
  'an object by every kind in a fence': '```json\n' + JSON.stringify({ personal_names: ['Tom Maes', 'Sofie Janssens'], company_names: ['Bakkerij De Molen'], street_addresses: [], usernames: [] }, null, 2) + '\n```',
  'inline code': '`' + L3 + '`',
};
test('a complete answer in a fixed shape that small local models give is read at once and the message goes masked', async () => {
  for (const [shape, said] of Object.entries(COMPLETE)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /Tom Maes/.test(r.said) ? said : '[]' });
    const x = await turn(ASKED, /Tom Maes/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], ['Masked 3 private values | 3 new', 1, 1], shape);
    assert.deepEqual(leaks(away(), /Tom Maes|Bakkerij|Molen|Sofie|Janssens/), [], shape);
  }
});

test('a short fixed answer that there are none, which names no kind, or an empty list in a fixed shape, is read at once', async () => {
  for (const said of ['None.', 'None found.', 'Nothing found.', 'n/a', '{"names": []}', '`[]`', 'Here is the output:\n\n```\n[]\n```',
    JSON.stringify({ personal_names: [], company_names: [], street_addresses: [], usernames: [] }, null, 2)]) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /heat pump/.test(r.said) ? said : '[]' });
    const x = await turn('say: How does a heat pump work in winter?', /heat pump/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], ['Nothing private found to mask', 1, 1], said);
    assert.equal(x.chat[0].said, 'say: How does a heat pump work in winter?', said);
  }
});

// A sentence that there are no names says nothing of the street addresses and usernames the local model is asked for as
// well: a message whose only private value is an address or a username is held after two asks, not sent as having none.
test('an answer that there are no names, about a message with only an address or a username, holds the message: nothing goes out', async () => {
  const ADDRESS = ['There are no names in this text.', 'No names found in the text.', 'The text does not contain any names.', 'No names.', 'I found no names.',
    'No names were found.', 'There are no names mentioned in the text.', '- There are no names in this text.'];
  for (const [q, re, answers] of [['say: Deliver the parcel to Kerkstraat 12 tomorrow.', /Kerkstraat/, ADDRESS],
    ['say: Log in as molenbakker77 and pay.', /molenbakker77/, ['The text does not contain any names.', 'There are no names in this text.', 'No names found.']]]) {
    for (const said of answers) {
      await fresh();
      app.model.script(r => kind(r) !== 'names' ? null : { text: re.test(r.said) ? said : '[]' });
      const x = await turn(q, re);
      assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], `${q} ${said}`);
      assert.deepEqual(outside(), [], `${q} ${said}`);
    }
  }
});

// A name that is also one of the words for what a name is (the first name Per, the name Loc, a bar called The Place, the
// surname Rue): given alone it is the whole item, and it is hidden as a name. Given with what it is ('Per: person') the
// name is a word of what it is as well, of which nothing is hidden: the message is held.
test('a name that is also a word for what a name is, given alone, is hidden; given with what it is, it holds the message', async () => {
  const SAID = {
    K1: ['say: Per Olsen called. Per wants the keys back.', '["Per Olsen", "Per"]', /\bPer\b/, ['Per Olsen', 'Per']],
    K2: ['say: Tell Per that the keys are ready.', '["Per"]', /\bPer\b/, ['Per']],
    K4: ['say: Nguyen Van Loc signs. Loc pays the rent.', '["Nguyen Van Loc", "Loc"]', /\bLoc\b/, ['Nguyen Van Loc', 'Loc']],
    K5: ['say: We meet at The Place, the bar of Tom Maes.', '["The Place", "Tom Maes"]', /The Place|Tom Maes/, ['The Place', 'Tom Maes']],
    'a surname that is a word in French': ['say: Marie Rue called. Ask Rue about the keys.', '["Marie Rue", "Rue"]', /\bRue\b/, ['Marie Rue', 'Rue']],
  };
  for (const [id, [q, said, re, kept]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: re.test(r.said) ? said : '[]' });
    const x = await turn(q, re);
    assert.deepEqual([x.asked.length, x.chat.length], [1, 1], id);
    assert.deepEqual(leaks(away(), re), [], id);
    assert.deepEqual(await words(), kept, id);
  }
  for (const said of ['["Per: person"]', '["Person: Per"]', '["Per (person)"]']) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /\bPer\b/.test(r.said) ? said : '[]' });
    const x = await turn('say: Tell Per that the keys are ready.', /\bPer\b/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], said);
    assert.deepEqual(outside(), [], said);
  }
});

// A complete list with what each name is in the language of the text: the kinds of the fixed set in Dutch, French and
// German. It is read at once, the names are hidden, and what they are stays a word.
test('a complete list with what each name is in Dutch, French or German is read at once, and what it is stays a word', async () => {
  const SAID = {
    Dutch: ['say: Schrijf naar Sofie Janssens en Bakkerij De Molen over de huur.', '["Sofie Janssens (persoon)", "Bakkerij De Molen (bedrijf)"]',
      'say: Wat doet een persoon bij een bedrijf?'],
    'Dutch, as objects': ['say: Schrijf naar Sofie Janssens en Bakkerij De Molen over de huur.', '[{"name": "Sofie Janssens", "type": "huurder"}, {"name": "Bakkerij De Molen", "type": "verhuurder"}]',
      'say: Wat doet een huurder voor een verhuurder?'],
    French: ['say: Écris à Sofie Janssens et Bakkerij De Molen au sujet du loyer.', '["Sofie Janssens (personne)", "Bakkerij De Molen (entreprise)"]',
      'say: Que fait une personne dans une entreprise?'],
    German: ['say: Schreib an Sofie Janssens und Bakkerij De Molen wegen der Miete.', '["Person: Sofie Janssens", "Firma: Bakkerij De Molen"]', 'say: Was macht eine Person in einer Firma?'],
    'German, after a dash': ['say: Schreib an Sofie Janssens und Bakkerij De Molen wegen der Miete.', '- Sofie Janssens - Mieter\n- Bakkerij De Molen - Vermieter',
      'say: Was schuldet ein Mieter dem Vermieter?'],
    // what it is with the article of its language, as 'the tenant' in English
    'Dutch, with an article after a dash': ['say: Schrijf naar Sofie Janssens en Bakkerij De Molen over de huur.', '- Sofie Janssens - de huurder\n- Bakkerij De Molen - de verhuurder',
      'say: Wat doet de huurder voor de verhuurder?'],
    'French, with an article in brackets': ['say: Écris à Sofie Janssens et Bakkerij De Molen au sujet du loyer.', '["Sofie Janssens (la locataire)", "Bakkerij De Molen (l\'entreprise)"]',
      "say: Que doit la locataire à l'entreprise?"],
    'German, with an article after a comma': ['say: Schreib an Sofie Janssens und Bakkerij De Molen wegen der Miete.', '["Sofie Janssens, eine Person", "Bakkerij De Molen, die Firma"]',
      'say: Ist die Firma eine Person?'],
  };
  for (const [id, [q, said, next]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: /Sofie/.test(r.said) ? said : '[]' });
    const x = await turn(q, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], ['Masked 2 private values | 2 new', 1, 1], id);
    assert.deepEqual(leaks(away(), /Sofie|Janssens|Bakkerij|Molen/), [], id);
    assert.deepEqual(await words(), ['Sofie Janssens', 'Bakkerij De Molen'], id);
    const y = await turn(next);
    assert.equal(y.chat[0].said, next, id + ': what it is is not hidden in a later message');
  }
});

/* ================= what the check of the closing round found ================= */

// A name the local model gives as the text writes it with what it is ('Sofie Janssens (tenant)', 'Naam: Sofie
// Janssens'): the name is hidden, also where the text writes it on its own, with one placeholder for both, and what it
// is stays a word.
test('a name the local model gives as the text writes it, with what it is, is hidden also where the text writes it alone', async () => {
  const LATER = 'say: What do a tenant, a landlord and a CEO do? Wat doen een huurder en een verhuurder? Naam en adres graag.';
  const SAID = {
    'in brackets': ['say: This lease is between Sofie Janssens (tenant) and Tom Maes (landlord). Sofie Janssens pays the rent.', '["Sofie Janssens (tenant)", "Tom Maes (landlord)"]',
      /^say: This lease is between (⟦NAME-\d⟧) \(tenant\) and ⟦NAME-\d⟧ \(landlord\)\. \1 pays the rent\.$/, ['Sofie Janssens', 'Tom Maes']],
    'a label and brackets': ['say: Person: José García (CEO)\nNotes: Jose Garcia will call.', '["Person: José García (CEO)"]',
      /^say: Person: ⟦NAME-\d⟧ \(CEO\)\nNotes: ⟦NAME-\d⟧ will call\.$/, ['José García', 'Jose Garcia']],
    'a label in Dutch': ['say: Naam: Sofie Janssens\nAdres: Kerkstraat 12\nBeste Sofie Janssens, uw sleutels liggen klaar.', '["Naam: Sofie Janssens", "Adres: Kerkstraat 12"]',
      /^say: Naam: (⟦NAME-\d⟧)\nAdres: ⟦NAME-\d⟧\nBeste \1, uw sleutels liggen klaar\.$/, ['Sofie Janssens', 'Kerkstraat 12']],
    'after a comma, with an article': ['say: Vraag het aan Tom Maes, de verhuurder. Tom Maes weet ervan.', '["Tom Maes, de verhuurder"]',
      /^say: Vraag het aan (⟦NAME-\d⟧), de verhuurder\. \1 weet ervan\.$/, ['Tom Maes']],
  };
  for (const [id, [q, said, out, kept]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes(q.slice(5, 25)) ? said : '[]' });
    const x = await turn(q, /./);
    assert.deepEqual([x.asked.length, x.chat.length], [1, 1], id);
    assert.match(x.chat[0].said, out, id);
    assert.deepEqual(leaks(away(), /Sofie|Janssens|Tom|Maes|Garc|Kerkstraat/), [], id);
    assert.deepEqual(await words(), kept, id + ': the names are kept, not what they are');
    const y = await turn(LATER);
    assert.equal(y.chat[0].said, LATER, id + ': what it is is not hidden in a later message');
  }
});

// A word for what a name is, with the article of its language ('de verhuurder'), or a role word the text writes in small
// letters ('the landlord'), that the local model gives as the name: it is no name of the text, so nothing of it is
// hidden, and the list is no list of all the names. The real name would go out: the message is held. So is a list that
// gives such a word next to a name, or a name the text also writes as a word ('Per' in 'per month'): the mask cannot hide
// the word in one place only, and does not hide it in every message of the chat.
test('a word for what a name is, which the text writes as a word, given as a name holds the message: nothing goes out', async () => {
  const SAID = {
    'Dutch, with its kind': ['Vraag de verhuurder om de sleutels. Tom Maes weet ervan.', '["de verhuurder (persoon)"]'],
    'Dutch, after a label': ['De huurder betaalt op tijd. Sofie Janssens is de huurder.', '["Persoon: de huurder"]'],
    'German, with its kind': ['Die Firma schickt die Rechnung. Bakkerij De Molen ist die Firma.', '["Die Firma (Firma)"]'],
    'Dutch, in bullets with its kind': ['Bel de klant morgen. Tom Maes is de klant.', '- de klant - persoon'],
    'English, in bullets with its kind': ['Ask the landlord for the keys. Tom Maes knows.', '- the landlord - person'],
    'English, alone': ['Ask the landlord for the keys. Tom Maes knows.', '["the landlord"]'],
    'next to a name': ['Ask the landlord, Tom Maes, about the keys.', '["landlord", "Tom Maes"]'],
    'a name the text also writes as a word': ['Per Olsen called. Per pays 500 euro per month.', '["Per Olsen", "Per"]'],
  };
  for (const [id, [q, said]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes(q.slice(0, 20)) ? said : '[]' });
    const x = await turn('say: ' + q, /./);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], id);
    assert.deepEqual(outside(), [], id);
  }
});

// A first name or a shop that is also one of the small words of a note that there are more ('An', 'Else', 'Al', 'PLUS'):
// where the text writes it as a name, with a capital wherever it stands and not only at the start of a sentence, it is a
// name, and a list that gives it is read at once.
test('a first name that is also a small word, which the text writes as a name, is read at once and hidden', async () => {
  const SAID = {
    An: ['say: An Peeters huurt het appartement. Vraag An naar de sleutels.', '["An Peeters", "An"]', /^say: ⟦NAME-\d⟧ huurt het appartement\. Vraag ⟦NAME-\d⟧ naar de sleutels\.$/],
    Else: ['say: Else Vermeulen called. Tell Else the keys are ready.', '["Else Vermeulen", "Else"]', /^say: ⟦NAME-\d⟧ called\. Tell ⟦NAME-\d⟧ the keys are ready\.$/],
    Al: ['say: Al Rossi called. Ask Al about the script.', '["Al Rossi", "Al"]', /^say: ⟦NAME-\d⟧ called\. Ask ⟦NAME-\d⟧ about the script\.$/],
    PLUS: ['say: Koop de taart bij PLUS voor Sofie Janssens.', '["PLUS", "Sofie Janssens"]', /^say: Koop de taart bij ⟦NAME-\d⟧ voor ⟦NAME-\d⟧\.$/],
  };
  for (const [id, [q, said, out]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(r => kind(r) !== 'names' ? null : { text: r.said.includes(q.slice(5, 20)) ? said : '[]' });
    const x = await turn(q, /./);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], ['Masked 2 private values | 2 new', 1, 1], id);
    assert.match(x.chat[0].said, out, id);
  }
});

// The first answer is cut, as it says there are more names; the second gives fewer names than the first, or none. It
// says the opposite of the first, which found names that stand in the text: it is no list of all the names either, and
// the names neither answer gave would go out. The message, or the file, is held. A second answer with all the names of
// the first and more is read.
test('an answer the second time that leaves out a name the first one gave holds the message, also for a file', async () => {
  const OTHERS = 'Write to Sofie Janssens, Tom Maes and the others about the lease. Els Peeters signs it.';
  const SAID = {
    'a note, then none': [THREE, '["Sofie Janssens", "and possibly others"]', '[]', ['Sofie Janssens']],
    'the others, then fewer': [OTHERS, '["Sofie Janssens", "Tom Maes", "the others"]', '["Sofie Janssens"]', ['Sofie Janssens', 'Tom Maes']],
    'a note, then None': [THREE, '["Sofie Janssens", "Tom Maes", "among others"]', 'None', ['Sofie Janssens', 'Tom Maes']],
  };
  const twice = (first, second, re) => r => kind(r) !== 'names' ? null : { text: !re.test(r.said) ? '[]' : sysOf(r).includes(AGAIN) ? second : first };
  for (const [id, [q, first, second, kept]] of Object.entries(SAID)) {
    await fresh();
    app.model.script(twice(first, second, /Sofie/));
    const x = await turn('say: ' + q, /Sofie/);
    assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0], id);
    assert.deepEqual(outside(), [], id);
    const w = await words();
    assert.deepEqual(kept.filter(n => !w.includes(n)), [], id + ': the names of the first answer are kept');
  }
  // all the names of the first answer and more: read. Its note that there are more ('the others') is no name the second
  // answer has to give.
  await fresh();
  app.model.script(twice('["Sofie Janssens", "Tom Maes", "and possibly others"]', '["Sofie Janssens", "Tom Maes", "Els Peeters"]', /Sofie/));
  const read = await turn('say: ' + THREE, /Sofie/);
  assert.deepEqual([read.step, read.asked.length, read.chat.length], ['Masked 3 private values | 3 new', 2, 1]);
  assert.deepEqual(leaks(away(), /Sofie|Janssens|Tom|Maes|Els|Peeters/), []);
  await fresh();
  app.model.script(twice('["Sofie Janssens", "Tom Maes", "the others"]', '["Sofie Janssens", "Tom Maes", "Els Peeters"]', /Sofie/));
  const others = await turn('say: ' + OTHERS, /Sofie/);
  assert.deepEqual([others.asked.length, others.chat.length], [2, 1]);
  assert.deepEqual(leaks(away(), /Sofie|Janssens|Tom|Maes|Els|Peeters/), []);
  // a file
  await fresh();
  app.model.script(twice('["Sofie Janssens", "Tom Maes", "and possibly others"]', '["Sofie Janssens"]', /Witness/));
  await attach('lease.txt', 'text/plain', Buffer.from('Tenant: Sofie Janssens.\nLandlord: Tom Maes.\nWitness: Els Peeters.\n'));
  const file = await turn('say: Summarise the lease.', /Witness/);
  assert.deepEqual([file.step, file.asked.length, file.chat.length], [HELD, 2, 0]);
  assert.deepEqual(outside(), []);
  assert.deepEqual(await ui.sl(() => { const b = window.__sl.current().messages[0].content.find(x => x.fileName); return [b.namesRead || null, b.namesUpTo || 0]; }), [null, 0],
    'the file is not marked as read');
});

test('a message held because the local model gave no usable answer says to choose Retry or another local model', async () => {
  await fresh();
  app.model.script(r => kind(r) !== 'names' ? null : { text: /Tom Maes/.test(r.said) ? CHATTY.replace('Sofie Janssens', 'Tom Maes') : '[]' });
  const x = await turn('say: Ask Tom Maes to call me.', /Tom Maes/);
  assert.deepEqual([x.step, x.asked.length, x.chat.length], [HELD, 2, 0]);
  assert.equal(await answer().locator('.msg-error').innerText(), 'Your local model gave no usable answer when it looked for names, so nothing was sent: the privacy mask sends nothing '
    + 'your local model has not read. Choose Retry, or choose another local model in Settings › Modes › Save tokens.');
  assert.deepEqual(await answer().locator('button').evaluateAll(bs => bs.map(b => b.textContent.trim()).filter(t => /local model|Retry/.test(t))), ['Choose the local model', 'Retry']);
});

// Answers the closing recheck found to let a name out: a second empty answer after a list that was cut for an item
// with two names or a note, a role word the text writes with a capital (the defined terms of a lease), a note in a text
// in capitals or a heading in title case. Each holds the message. And answers that must stay read: a list written
// surname first with a first name that is also a word for what a name is ('Olsen, Per'), an address with its city in a
// letter that starts with the place and the date, and the answers that were read before.
const LEASE_TERMS = 'This lease is between Tom Maes (the "Landlord") and Sofie Janssens (the "Tenant"). The Tenant pays the Landlord on the first of each month.';
const RECHECK = [
  // [id, message, first answer, answer when asked again (null: the same), private values, held]
  ['D1 two names in one item, then []', 'Sofie Janssens and Tom Maes sign the lease. Later Sofie Janssens pays.', '["Sofie Janssens and Tom Maes"]', '[]', /Sofie|Janssens|Tom Maes/, true],
  ['D3 a name and the others, then []', 'Write to Tom Maes and the others about the lease. Els Peeters signs it.', '["Tom Maes and the others"]', '[]', /Tom|Maes|Els|Peeters/, true],
  ['D4 a note only, then []', THREE, '["and possibly others"]', '[]', /Sofie|Janssens|Tom|Maes|Els|Peeters/, true],
  ['D6 two names with a comma, then None', 'Sofie Janssens, Tom Maes: both sign. Later Tom Maes pays.', '["Sofie Janssens, Tom Maes"]', 'None', /Sofie|Janssens|Tom|Maes/, true],
  ['A7 lease, the defined terms with what they are', LEASE_TERMS, '- Landlord - person\n- Tenant - person', null, /Tom|Maes|Sofie|Janssens/, true],
  ['A1 lease, the defined terms', LEASE_TERMS, '["Landlord", "Tenant"]', null, /Tom|Maes|Sofie|Janssens/, true],
  ['B1 a text in capitals with THE OTHERS', 'PLEASE SEND THE LEASE TO SOFIE JANSSENS AND THE OTHERS. TOM MAES SIGNS IT.', '["SOFIE JANSSENS", "THE OTHERS"]', null, /SOFIE|JANSSENS|TOM|MAES/, true],
  ['B3 a heading in title case with Others', 'Re: Lease For Sofie Janssens And Others\n\nHi, Tom Maes signs it on Monday.', '["Sofie Janssens", "Others"]', null, /Sofie|Janssens|Tom|Maes/, true],
  ['C1 surname first, Per', 'Tenants: Olsen, Per and Janssens, Sofie. Olsen, Per pays the rent.', '["Olsen, Per", "Janssens, Sofie"]', null, /Olsen|\bPer\b|Sofie|Janssens/, false],
  ['C2 surname first, Loc', 'Contact: Nguyen, Loc (tenant). Nguyen, Loc pays on time.', '["Nguyen, Loc"]', null, /Nguyen|\bLoc\b/, false],
  ['E4 a letter with the place and date, an address with its city', 'Gent, 24 december 2026\n\nBeste Sofie Janssens,\nUw nieuwe adres is Kerkstraat 12, Gent.', '["Sofie Janssens", "Kerkstraat 12, Gent"]', null, /Sofie|Janssens|Kerkstraat/, false],
  ['two names in one item, then apart', 'Sofie Janssens and Tom Maes sign the lease. Later Sofie Janssens pays.', '["Sofie Janssens and Tom Maes"]', '["Sofie Janssens", "Tom Maes"]', /Sofie|Janssens|Tom Maes/, false],
  ['the others, then all', 'Write to Sofie Janssens, Tom Maes and the others about the lease. Els Peeters signs it.', '["Sofie Janssens", "Tom Maes", "the others"]', '["Sofie Janssens", "Tom Maes", "Els Peeters"]', /Sofie|Janssens|Tom|Maes|Els|Peeters/, false],
  ['Per', 'Per Olsen called. Per wants the keys back.', '["Per Olsen", "Per"]', null, /\bPer\b/, false],
  ['The Place', 'We meet at The Place, the bar of Tom Maes.', '["The Place", "Tom Maes"]', null, /The Place|Tom Maes/, false],
  ['An', 'An Peeters huurt het appartement. Vraag An naar de sleutels.', '["An Peeters", "An"]', null, /\bAn\b|Peeters/, false],
  ['PLUS', 'Koop de taart bij PLUS voor Sofie Janssens.', '["PLUS", "Sofie Janssens"]', null, /PLUS|Sofie|Janssens/, false],
  ['a name with what it is', 'This lease is between Sofie Janssens (tenant) and Tom Maes (landlord). Sofie Janssens pays the rent.', '["Sofie Janssens (tenant)", "Tom Maes (landlord)"]', null, /Sofie|Janssens|Tom Maes/, false],
];
test('the answers the closing recheck found to let a name out hold the message, and the lists next to them are read and masked', async () => {
  const wrong = [];
  for (const [id, q, first, second, re, held] of RECHECK) {
    await fresh();
    const probe = /\S+/.exec(q)[0];
    app.model.script(r => kind(r) !== 'names' ? null : { text: !r.said.includes(probe) ? '[]' : second && sysOf(r).includes(AGAIN) ? second : first });
    const x = await turn('say: ' + q, new RegExp(probe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const out = leaks(away(), re);
    const ok = held ? x.step === HELD && x.chat.length === 0 && !outside().length : /^Masked /.test(x.step) && x.chat.length === 1 && !out.length;
    if (!ok) wrong.push(`${id}: ${JSON.stringify([x.step, x.asked.length, x.chat.length, out])}`);
  }
  assert.deepEqual(wrong, []);
});

/* ================= the step says when no names were looked for, and why a PDF was held back ================= */

// Without a local model that looks for names (none is set up, or spotting names is switched off) only the built-in
// patterns and your own words mask: the step says so, so that it does not read as if the names were checked. The reply
// is saved as not masked, and is read for names once a local model looks.
const OFF = 'no local model looks for names, so only the built-in patterns and your own words were used';
const reasonOf = step => (step || '').split(' | ').slice(1).join(' | ');
const folded = () => answer().locator('.steps-head .step-label').innerText();
const lastMasked = () => ui.sl(() => window.__sl.current().messages.slice(-1)[0].masked);
const planDone = () => ui.page.waitForFunction(() => { const p = document.querySelector('#planPanel'); return p && !p.hidden && /not started$/.test((p.querySelector('.plan-sub') || {}).textContent || ''); }, null, { timeout: 20000 });
const PLAN = { text: '{"title":"Two mails","steps":[{"title":"Write the first mail"},{"title":"Write the second mail"}]}' };

test('without a local model the step says that names were not checked', async () => {
  await fresh({ local: false });
  const x = await turn('say: Write to Sofie Janssens about the lease.');
  assert.equal(reasonOf(x.step), OFF);
  assert.deepEqual(sent('names'), [], 'no local model was asked');
  assert.equal(x.chat.length, 1, 'the message goes, as it always did without a local model');
  assert.match(await folded(), /\(no local model looks for names\)$/, 'the folded line says it too');
  assert.equal(await lastMasked(), false, 'the reply is read for names once a local model looks');
});

test('with spotting names switched off the step says so too', async () => {
  await fresh({ set: { mask: { on: true, detect: false } } });
  const x = await turn('say: Write to Sofie Janssens about the lease.');
  assert.equal(reasonOf(x.step), OFF);
  assert.deepEqual(sent('names'), [], 'the local model was not asked');
  assert.match(await folded(), /\(no local model looks for names\)$/);
  assert.equal(await lastMasked(), false);
});

test('a work plan made without a local model says in its step that names were not checked', async () => {
  await fresh({ local: false, set: { planMode: true, planReview: true } });
  app.model.script(r => kind(r) === 'plan' ? PLAN : null);
  await ui.say('Write two mails for Sofie Janssens.');
  await planDone();
  assert.equal(reasonOf((await steps())[0]), OFF);
});

test("without a local model the step's label is Names not checked", async () => {
  await fresh({ local: false });
  const x = await turn('say: Write to Sofie Janssens about the lease.');
  assert.equal(x.step, 'Names not checked | ' + OFF);
  assert.equal(await folded(), 'Names not checked (no local model looks for names)');
  // a value the built-in patterns find is masked all the same, and the label says how many
  const y = await turn('say: Mail jan@voorbeeld.be about it.');
  assert.equal(y.step, 'Masked 1 private value | 1 new, ' + OFF);
});

test("without a local model the label of a work plan's step is Names not checked", async () => {
  await fresh({ local: false, set: { planMode: true, planReview: true } });
  app.model.script(r => kind(r) === 'plan' ? PLAN : null);
  await ui.say('Write two mails for Sofie Janssens.');
  await planDone();
  assert.equal((await steps())[0], 'Names not checked | ' + OFF);
});

// The label every mask step gets (features/mask.js maskLabel), with the note of its reading: 'Names not checked' when
// it masked nothing and no name was looked for or read, as 'Nothing private found to mask' would not be true then. The
// agents' mask step (features/council.js hideNames) gets it the same way.
test('the label of a mask step says Names not checked when nothing was read for names', async () => {
  const got = await ui.sl(async () => {
    const m = await import('/app/features/mask.js');
    const unread = 'your local model gave an error, so only the built-in patterns were used', part = 'your local model gave an error, so the built-in patterns covered the rest';
    const old = label => m.cameMasked({ role: 'assistant', provider: 'anthropic', steps: [{ t: 'route', label, reason: 'what your connectors return is not masked' }] });
    return [m.NO_NAMES, m.maskLabel(0, m.NO_NAMES), m.maskLabel(0, unread), m.maskLabel(0, part), m.maskLabel(0), m.maskLabel(0, ''), m.maskLabel(3, m.NO_NAMES), m.maskLabel(1, unread),
      old('Names not checked'), old('Nothing private found to mask'), old('Looked for names in what was said')];
  });
  assert.deepEqual(got, [OFF, 'Names not checked', 'Names not checked', 'Nothing private found to mask', 'Nothing private found to mask', 'Nothing private found to mask',
    'Masked 3 private values', 'Masked 1 private value',
    true, true, false], 'a reply saved before replies were marked, under a step with that label, came back under the mask');
});

// Under the mask nothing goes out that the local model was to read and did not: a turn on which it could read nothing
// holds the message, in the chat and for the agents. That step says so, never that nothing private was found, nor that
// names were not checked as if the message went.
test('when the local model could read nothing, the step says that nothing was sent, in the chat and for the agents', async () => {
  const ERROR = 'Nothing was sent | your local model gave an error while it looked for names';
  await fresh();
  app.model.script(r => kind(r) === 'names' ? { error: { status: 500, message: 'The local server failed.' } } : null);
  const x = await turn('say: Write to Sofie Janssens about the lease.');
  assert.deepEqual([x.step, x.chat.length, outside()], [ERROR, 0, []]);
  // the chat model on this computer, an agent on a service: the discussion looks for names itself (features/council.js)
  await fresh({ set: { council: { on: true, rounds: 1 } } });
  await ui.use('local', 'local-test-model');
  await ui.sl(() => { const S = window.__sl.S; S.council.agents[1].model = 'anthropic::claude-haiku-5-5'; window.__sl.saveSettings(); });
  app.model.script(r => kind(r) === 'names' ? { error: { status: 500, message: 'The local server failed.' } } : null);
  await turn('say: Write to Sofie Janssens about the lease.');
  assert.deepEqual([(await steps()).filter(s => /^(?:Nothing|Names|Masked)/.test(s)), outside()], [[ERROR], []]);
});

// A PDF under the mask goes as the text read from it on this device. When that cannot be done, what goes in its place
// says why: the PDF reader could not be loaded, its text could not be read, or it has none (a scan).
// A PDF of one page with these lines of text (as in mask-plan-agents.test.js).
function pdfOf(lines) {
  const stream = 'BT /F1 12 Tf 50 750 Td 14 TL ' + lines.map(l => `(${l.replace(/[\\()]/g, '\\$&')}) Tj T*`).join(' ') + ' ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
test('a blocked PDF reader gives its own text', async () => {
  await ui.reload();                                        // a page that has read no PDF yet: it fetches its PDF reader the first time
  await fresh();
  const reader = /\/pdf\.js\//, block = route => route.abort();
  await ui.page.route(reader, block);
  try {
    await attach('contract.pdf', 'application/pdf', pdfOf(['Contract between Acme Holding NV and Jan.']));
    await turn('say: Summarise the contract.');
  } finally { await ui.page.unroute(reader, block); }
  const [r] = sent('chat');
  assert.equal(r.body.messages[0].content[0].text, '[The PDF "contract.pdf" was not sent: the privacy mask is on and the PDF reader could not be loaded, so its text could not be read on this device.]');
  assert.deepEqual(leaks(r, /"type":"document"|base64|Acme/), []);
  assert.match((await steps())[0], /1 file not sent/);
});

test('a file that is not a PDF inside gives its own text', async t => {
  await fresh();
  await attach('x.pdf', 'application/pdf', Buffer.from('This is a plain text file with the name of a PDF.\n'));
  await turn('say: Summarise the file.');
  if (!(await ui.sl(() => !!window.pdfjsLib))) return t.skip('the PDF reader could not be loaded here');
  const [r] = sent('chat');
  assert.equal(r.body.messages[0].content[0].text, '[The PDF "x.pdf" was not sent: the privacy mask is on and its text could not be read on this device.]');
  assert.deepEqual(leaks(r, /"type":"document"|base64|plain text file/), []);
});

// What a command printed is read for names like a message (sandbox/tool.js masked()). Without a local model, the step
// of the turn about the mask says once that no names were looked for; each command's step does not say it again.
const RUNNER = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
test("a command's step under the mask without a local model does not repeat the off note", { skip: RUNNER }, async () => {
  await fresh({ local: false, set: { sandbox: { on: true, approve: 'never' } } });
  await ui.sl(() => window.__sl.renderModes());
  app.model.requests.length = 0;
  await ui.say('run: echo plain');
  await ui.reply(/Result:/, 90000);
  const notes = await answer().locator('.cmd-note').allTextContents();
  assert.deepEqual(notes.filter(n => /local model/.test(n)), [], 'the step of the command says nothing of the local model');
  assert.ok((await steps()).filter(s => s.includes('no local model looks for names')).length <= 1, 'said once, by the step about the mask');
});

// A chat that gathered thousands of private values (a long chat, files full of names) is masked whole on every send.
// Before, each text of the request was gone over once for each known value and each word, and a send held the page up
// for many seconds. Here: 500 messages, a map of 3000 values (2000 names and 1000 e-mail addresses) and the 2000 names
// as words the chat hides, and in the messages a new address now and then.
test('a chat with thousands of known values is masked without freezing the page', async () => {
  await fresh({ local: false });
  const r = await ui.sl(async () => {
    const { maskMessages } = await import('/app/features/mask.js');
    const first = ['Sofie', 'Jan', 'Tom', 'Els', 'Anne', 'Pieter', 'Lies', 'Koen', 'Bart', 'Ilse', 'Marc', 'Lotte', 'Wout', 'Nina', 'Hanne', 'Ruben', 'Fien', 'Lars', 'Mira', 'Jonas'];
    const start = ['Jan', 'Pee', 'Mae', 'Ja', 'Mer', 'Wil', 'Cla', 'Goo', 'Wou', 'Du', 'Her', 'Lam', 'Mar', 'Ver', 'Smet', 'Van', 'Bos', 'Dek', 'Hen', 'Lie'];
    const end = ['ssens', 'ters', 'cobs', 'tens', 'lems', 'mans', 'bert', 'meulen', 'bois', 'hout'];
    const names = first.flatMap(f => start.flatMap(s => end.map(e => `${f} ${s}${e}`))).slice(0, 2000);
    const mail = n => n.toLowerCase().replace(' ', '.') + '@voorbeeld.be';
    const maskMap = {};
    names.forEach((n, i) => { maskMap[`⟦NAME-${i + 1}⟧`] = n; });
    names.slice(0, 1000).forEach((n, i) => { maskMap[`⟦EMAIL-${i + 1}⟧`] = mail(n); });
    const chat = { id: 'many-values', messages: [], maskMap, maskWords: names.slice() };
    const msgs = Array.from({ length: 500 }, (_, i) => {
      const a = names[(i * 7) % 2000], b = names[(i * 13 + 5) % 2000], m = mail(names[(i * 11) % 1000]);
      return { role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: `On day ${i} ${a} wrote to ${b.toUpperCase()} about the lease of the house behind the station. `
        + `The answer went to ${m}${i % 10 ? '' : ` and to new${i}@elders.be`}, with the file offerte-${m}.pdf attached. The meeting of ${i % 28 + 1} March stays as it was planned.` }] };
    });
    const t0 = performance.now(), out = maskMessages(chat, 'anthropic', msgs), ms = performance.now() - t0;
    const text = out.map(x => x.content[0].text), caps = names.map(n => n.toUpperCase());
    return { ms, first: text[0], left: text.filter(t => t.includes('@') || names.some((n, i) => t.includes(n) || t.includes(caps[i]))).length, size: Object.keys(maskMap).length };
  });
  assert.equal(r.first, 'On day 0 ⟦NAME-1⟧ wrote to ⟦NAME-6⟧ about the lease of the house behind the station. '
    + 'The answer went to ⟦EMAIL-1⟧ and to ⟦EMAIL-1001⟧, with the file offerte-⟦EMAIL-1⟧.pdf attached. The meeting of 1 March stays as it was planned.');
  assert.equal(r.left, 0, 'every name and address is masked');
  assert.equal(r.size, 3050, 'the 50 new addresses were added to the map');
  assert.ok(r.ms < 2000, `masking took ${Math.round(r.ms)} ms`);
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
