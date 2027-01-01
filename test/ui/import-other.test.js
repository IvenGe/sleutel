'use strict';
// Settings › Data controls › Import with the export of ChatGPT or Claude.ai (web/app/core/import-other.js reads it,
// web/app/ui/backup.js importChats brings it in): the page asks first, each conversation becomes a chat labelled
// #chatgpt or #claude-ai, the same file again adds nothing, a zip is opened in the page, and a file that is none of
// the three kinds says so. The chats go where every chat goes (the server, sealed under encryption), and nothing of
// the file goes to a model. The files are made up by hand (test/fixtures/import). With a Sleutel of its own (lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/import-other.test.js
//
// The tests build on each other: the first imports the ChatGPT file, the third deletes two chats and imports them
// again, the fourth deletes one while the server cannot be reached; the Claude.ai test turns encryption on (after the
// question of the chats deleted before) and leaves it on for the tests after it, the last one among them.
//
// Seen failing on ab28056 (before core/import-other.js): the ChatGPT file gave no question but the toast 'Nothing new to
// import. 3 chats Sleutel could not read were left out.', the zip 'That file is not a Sleutel export.', and the file of
// another kind 'Nothing new to import. 1 chat Sleutel could not read was left out.' (c3). The third test failed on the
// cure without SYNC.restored: '“From a Sleutel export” was deleted on another device, but it had changes that were not
// on the server yet, so it was kept.'
//
// The fix round (the checkers' findings on pkg-improve3-6), each seen failing before its cure: a zip over 300 MB said
// 'That file is too large to import here.'; a chat deleted while the server could not be reached and imported again kept
// its delete (sync.deleting true) and was gone here after a reload; a question made of a picture or a file alone was left
// out, so the chat started with the answer and could not be gone on with (the service's 400), and the chat was named anew
// by a model; a newer export said 'Nothing new to import: these 2 conversations are here already.'; a full storage was
// said by nothing but the status line; with encryption on all 30 large conversations came in and the vault could not be
// written; and numbers had no thousands separator ('Found 1200 ChatGPT conversations'). The second round: an export in
// Cyrillic, Chinese, Greek and Arabic with encryption on was measured as text in Latin script, so more came in than the
// vault could hold, and Sleutel could not lock (test 12). At the merge: the saved passwords the vault holds were not
// counted, so after an import beside a long list of them the vault could not be written and Sleutel could not lock (the
// last test).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
const sent = [];                                       // every request of the page that carries a body: [url, body]
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  page.on('request', r => { const b = r.postData(); if (b) sent.push([r.url(), b]); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const FIX = path.join(__dirname, '..', 'fixtures', 'import');
const CHATGPT = fs.readFileSync(path.join(FIX, 'chatgpt-conversations.json')), CLAUDE = fs.readFileSync(path.join(FIX, 'claude-conversations.json'));
const GPT_IDS = ['chatgpt-6a1f0c2e-1111-4a00-8000-00000000c0a1', 'chatgpt-6a1f0c2e-2222-4a00-8000-00000000c0a2', 'chatgpt-6a1f0c2e-3333-4a00-8000-00000000c0a3'];
const CLAUDE_IDS = ['claude-0b7e5a10-1111-4c00-8000-0000000000c1', 'claude-0b7e5a10-2222-4c00-8000-0000000000c2'];
const PASS = 'a made-up passphrase for these tests';

// A zip as the two services hand out their export: conversations.json with other files next to it, deflated.
function zip(files) {
  const locals = [], centrals = [];
  let at = 0;
  for (const [name, raw] of files) {
    const n = Buffer.from(name), data = zlib.deflateRawSync(raw), crc = zlib.crc32(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8); head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(8, 10); dir.writeUInt16LE(0x21, 14);
    dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    locals.push(head, n, data); centrals.push(dir, n);
    at += head.length + n.length + data.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, cd, end]);
}

const seen = (what, fn, arg, ms = 20000) => page.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); });
const until = async (what, check, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(150); } };
const toastText = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') ? (t.querySelector('.toast-text') || t).textContent : ''; });
const clearToast = () => page.evaluate(() => { const t = document.getElementById('toast'); t.textContent = ''; t.classList.remove('is-on'); });
const toast = async () => { await seen('a message', () => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && !!t.textContent; }); return toastText(); };
const dataControls = () => ui.sl(() => window.__sl.openSettingsTab('data')).then(() => page.waitForSelector('#importFile', { state: 'attached' }));
const closeSettings = () => ui.sl(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
const pick = async (name, mimeType, buffer) => { await clearToast(); await dataControls(); await page.setInputFiles('#importFile', { name, mimeType, buffer }); };
// The question before the import: [title, text, the button], once it is open.
async function question() {
  await page.locator('#confirm[open]').waitFor();
  return [await page.locator('#cfTitle').innerText(), await page.locator('#cfText').innerText(), await page.locator('#cfYes').innerText()];
}
const chatsOf = prefix => ui.sl(p => window.__sl.chats.filter(c => c.id.startsWith(p)).map(c => c.id).sort(), prefix);
const chips = () => page.evaluate(() => [...document.querySelectorAll('#chatList .label-chip')].map(b => b.textContent));
// A ChatGPT conversation of one branch, made here: [role, content, metadata] for each message, first to last.
function gptConv(id, title, list, at = 1767300000) {
  const mapping = {};
  let prev = null;
  list.forEach(([role, content, metadata = {}], i) => {
    const k = `${id}-${i}`;
    mapping[k] = { id: k, parent: prev, children: [], message: { id: k, author: { role }, content, recipient: 'all', metadata } };
    if (prev) mapping[prev].children = [k];
    prev = k;
  });
  return { id, title, create_time: at - 100, update_time: at, mapping, current_node: prev };
}
const text = t => ({ content_type: 'text', parts: [t] });
const words = n => { let out = ''; for (let i = 0; out.length < n; i++) out += 'word' + (i % 997) + ' '; return out.slice(0, n); };
const fileOf = list => Buffer.from(JSON.stringify(list));
// This browser's storage filled with made-up text under a key of its own, so that it has leave characters of room (it
// keeps 5,242,880 characters for the site): an import of a few hundred KB then meets a full storage as a large export
// does (about 13 MB of ChatGPT conversations fill it at once).
const FILLER = 'filler-of-this-test';
const fill = leave => ui.sl(([key, n]) => {
  let used = 0;
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k !== key) used += k.length + (localStorage.getItem(k) || '').length; }
  localStorage.setItem(key, 'x'.repeat(5242880 - used - n - key.length));
}, [FILLER, leave]);
const unfill = () => ui.sl(key => localStorage.removeItem(key), FILLER);
const titles = () => page.evaluate(() => [...document.querySelectorAll('#chatList .chat-link')].map(a => a.textContent));

test('the ChatGPT conversations.json: asked first, then three chats labelled #chatgpt that open with their text; the same file again adds nothing', async () => {
  const n = ui.errors.length, models = app.model.requests.length;
  assert.equal(await page.getAttribute('#importFile', 'accept'), 'application/json,.json,application/zip,.zip');
  await pick('conversations.json', 'application/json', CHATGPT);
  assert.deepEqual(await question(), ['Import from ChatGPT?',
    'Found 3 ChatGPT conversations. They come in as chats labelled #chatgpt, with the text of their messages and their canvas documents; pictures, the contents of attached files and the work of tools (searches, code that ran) are not imported.',
    'Import 3 chats']);
  await page.click('#cfYes');
  assert.equal(await toast(), '3 chats imported from ChatGPT.');
  assert.deepEqual(await chatsOf('chatgpt-'), GPT_IDS);
  await closeSettings();
  assert.ok((await chips()).includes('#chatgpt'), 'the label is among the labels above the list');
  const listed = await titles();
  for (const t of ['Spring trip', 'What is in this picture', 'A haiku about rain']) assert.ok(listed.some(x => x.includes(t)), `${t} is in the list: ${listed.join(', ')}`);
  // The chat opens with the edited question and its answers, as text.
  await ui.sl(id => window.__sl.openChat(id), GPT_IDS[0]);
  await seen('the imported chat', () => document.querySelectorAll('#thread .msg').length === 4);
  const thread = await page.evaluate(() => [...document.querySelectorAll('#thread .msg')].map(m => [m.classList.contains('msg-user') ? 'user' : 'assistant', m.innerText.trim()]));
  assert.deepEqual(thread.map(([r]) => r), ['user', 'assistant', 'user', 'assistant']);
  assert.match(thread[0][1], /near the sea\?/); assert.match(thread[1][1], /Try the coast\./); assert.match(thread[3][1], /The lakes in the hills\./);
  assert.ok(!thread.some(([, t]) => /mountains/.test(t)), 'the question before it was edited is not in it');
  // The same file again.
  await pick('conversations.json', 'application/json', CHATGPT);
  assert.equal(await toast(), 'Nothing new to import: these 3 conversations are here already.');
  assert.equal(await page.locator('#confirm[open]').count(), 0, 'nothing is asked');
  assert.deepEqual(await chatsOf('chatgpt-'), GPT_IDS);
  // With sync on, the chats reach the server as any chat does.
  await until('the imported chats on the server', async () => (await Promise.all(GPT_IDS.map(id => probe.chatOnServer(app, id)))).every(Boolean));
  const one = await probe.chatOnServer(app, GPT_IDS[2]);
  assert.match(JSON.stringify(one), /Soft rain on the roof/);
  // Nothing of the file went to a model: no request to one, and its text left the page only for the Sleutel server.
  assert.equal(app.model.requests.length, models);
  const away = sent.filter(([u, b]) => /Try the coast|Soft rain on the roof/.test(b) && !u.startsWith(app.url + 'api/')).map(([u]) => u);
  assert.deepEqual(away, []);
  assert.deepEqual(ui.errors.slice(n).filter(e => !/Failed to load resource/.test(e)), []);
});

test('a file that is none of the three kinds says so; a Sleutel export comes in as before; a file over 300 MB is not read', async () => {
  await pick('groceries.json', 'application/json', Buffer.from(JSON.stringify([{ name: 'Groceries', items: ['milk', 'bread'] }])));
  assert.equal(await toast(), 'That file is not a Sleutel export, nor a ChatGPT or Claude.ai export.');
  await pick('notes.json', 'application/json', Buffer.from('this is no JSON at all'));
  assert.equal(await toast(), 'That file is not a Sleutel export, nor a ChatGPT or Claude.ai export.');
  const now = Date.now(), sleutel = { app: 'sleutel', version: 2, chats: [{ id: 'imp-own-1', title: 'From a Sleutel export', createdAt: now, updatedAt: now,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'our own export' }] }, { role: 'assistant', content: [{ type: 'text', text: 'comes in as before' }] }] }] };
  await pick('sleutel-chats.json', 'application/json', Buffer.from(JSON.stringify(sleutel)));
  assert.equal(await toast(), '1 chat imported');
  assert.equal(await page.locator('#confirm[open]').count(), 0, 'a Sleutel export is not asked about');
  assert.deepEqual(await chatsOf('imp-own-'), ['imp-own-1']);
  // A file larger than the import takes: made of one megabyte repeated, so that the browser need not hold 301 of them.
  await clearToast(); await dataControls();
  await page.evaluate(() => {
    const mb = new Blob([new Uint8Array(1 << 20)]), f = new File(Array(301).fill(mb), 'conversations.json', { type: 'application/json' });
    const dt = new DataTransfer(); dt.items.add(f);
    const input = document.getElementById('importFile'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.equal(await toast(), 'That file is too large to import here.');
  // A zip that large is the export of the service with its pictures: the conversations.json inside it is what to import.
  await clearToast(); await dataControls();
  await page.evaluate(() => {
    const mb = new Blob([new Uint8Array(1 << 20)]), head = new Uint8Array([0x50, 0x4b, 3, 4]);
    const f = new File([head, ...Array(301).fill(mb)], 'chatgpt-export.zip', { type: 'application/zip' });
    const dt = new DataTransfer(); dt.items.add(f);
    const input = document.getElementById('importFile'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.equal(await toast(), 'That zip is too large to open here. Unzip it and import the conversations.json inside it.');
  await closeSettings();
});

// A chat deleted here and imported again meets its own delete on the server: it comes back, as the person asked, and
// the page says nothing of a delete on another device (it said "“A haiku about rain” was deleted on another device, but
// it had changes that were not on the server yet, so it was kept." before the import marked such a chat as brought back).
test('a chat deleted here and imported again comes back, and no other device is said to have deleted it', async () => {
  const gone = (id, yes) => until(`${id} ${yes ? 'gone from' : 'back on'} the server`, async () => !(await probe.chatOnServer(app, id)) === yes);
  const drop = id => ui.sl(i => { window.__sl.sync.deleted([i]); window.__sl.saveChats(); window.__sl.renderAll(); }, id);
  await ui.sl(() => { window.__toasts = []; const t = document.getElementById('toast'); new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true, subtree: true, characterData: true }); });
  await gone(GPT_IDS[2], false); await gone('imp-own-1', false);
  await drop(GPT_IDS[2]); await drop('imp-own-1');
  await gone(GPT_IDS[2], true); await gone('imp-own-1', true);
  await pick('conversations.json', 'application/json', CHATGPT);
  assert.deepEqual(await question(), ['Import from ChatGPT?',
    'Found 3 ChatGPT conversations, 2 of them already here. It comes in as a chat labelled #chatgpt, with the text of its messages and its canvas documents; pictures, the contents of attached files and the work of tools (searches, code that ran) are not imported.',
    'Import 1 chat']);
  await page.click('#cfYes');
  assert.equal(await toast(), '1 chat imported from ChatGPT.');
  const now = Date.now(), sleutel = { app: 'sleutel', version: 2, chats: [{ id: 'imp-own-1', title: 'From a Sleutel export', createdAt: now, updatedAt: now,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'our own export' }] }, { role: 'assistant', content: [{ type: 'text', text: 'comes in as before' }] }] }] };
  await pick('sleutel-chats.json', 'application/json', Buffer.from(JSON.stringify(sleutel)));
  assert.equal(await toast(), '1 chat imported');
  await closeSettings();
  await gone(GPT_IDS[2], false); await gone('imp-own-1', false);
  for (let i = 0; i < 3; i++) { await ui.sl(() => Promise.resolve(window.__sl.sync.pull()).catch(() => {})); await sleep(300); }
  assert.deepEqual(await chatsOf('chatgpt-'), GPT_IDS);
  assert.deepEqual(await chatsOf('imp-own-'), ['imp-own-1']);
  assert.deepEqual(await ui.sl(() => window.__toasts.filter(t => /another device/.test(t))), []);
});

// Deleted while the server cannot be reached (or while the delete waits for its Undo), then imported again from the same
// file: the delete that had not gone is not made, so that sync does not send it with the chat and this browser does not
// drop the chat at the next load (it did, while the server kept it, and a third import offered it as new again).
test('a chat deleted while the server cannot be reached and imported again before the delete went stays: here, on the server and after a reload', async () => {
  const id = GPT_IDS[1];
  assert.ok(await probe.chatOnServer(app, id));
  await page.route(/\/api\//, r => r.abort());
  try {
    await ui.sl(i => { window.__sl.sync.deleted([i]); window.__sl.saveChats(); window.__sl.renderAll(); }, id);
    assert.equal(await ui.sl(i => window.__sl.sync.deleting(i), id), true);
    await pick('conversations.json', 'application/json', CHATGPT);
    assert.equal((await question())[2], 'Import 1 chat');
    await page.click('#cfYes');
    assert.equal(await toast(), '1 chat imported from ChatGPT.');
    assert.equal(await ui.sl(i => window.__sl.sync.deleting(i), id), false, 'the delete that had not gone is not made');
  } finally { await page.unroute(/\/api\//); }
  await closeSettings();
  for (let i = 0; i < 4; i++) { await ui.sl(() => Promise.resolve(window.__sl.sync.pull()).catch(() => {})); await sleep(300); }
  await ui.reload();
  assert.deepEqual(await chatsOf('chatgpt-'), GPT_IDS);
  assert.ok(await probe.chatOnServer(app, id), 'the server keeps it');
  await pick('conversations.json', 'application/json', CHATGPT);
  assert.equal(await toast(), 'Nothing new to import: these 3 conversations are here already.');
  await closeSettings();
});

// A question made of a picture or a file alone: 'Attached: a picture' and 'Attached: report.pdf' stand for it, so that the
// chat starts with the person's question and can be gone on with (the Messages API refuses a list that starts with the
// model's answer: 'First message must be user', which the pretend model here answers as well). The chat keeps the name
// it had in ChatGPT: no model is asked for a new one after the first reply here.
test('a question of a picture or a file alone comes in as the first question; the chat goes on with the service and keeps its name', async () => {
  const PLANT = 'chatgpt-dddddddd-0000-4000-8000-000000000001', REPORT = 'chatgpt-dddddddd-0000-4000-8000-000000000002';
  const picture = { content_type: 'image_asset_pointer', asset_pointer: 'file-service://file-made-up-0003', width: 8, height: 8 };
  const file = fileOf([
    gptConv(PLANT.slice(8), 'Photo of a plant', [['user', { content_type: 'multimodal_text', parts: [picture] }], ['assistant', text('That looks like a fern that needs more light.')]]),
    gptConv(REPORT.slice(8), 'A report I sent', [['user', text(''), { attachments: [{ id: 'file-1', name: 'report.pdf' }] }], ['assistant', text('The report covers the garden budget for spring.')],
      ['user', text('What is the total?'), { attachments: [{ id: 'file-2', name: 'prices.xlsx' }] }], ['assistant', text('It is 420 in all.')]]),
  ]);
  app.model.script(req => {
    const m = (req.body && req.body.messages) || [];
    return req.format === 'anthropic' && m.length && m[0].role !== 'user' ? { error: { status: 400, message: 'messages: first message must use the "user" role' } } : null;
  });
  try {
    await pick('conversations.json', 'application/json', file);
    assert.equal((await question())[2], 'Import 2 chats');
    await page.click('#cfYes');
    assert.equal(await toast(), '2 chats imported from ChatGPT.');
    await closeSettings();
    const said = await ui.sl(ids => ids.map(id => window.__sl.chats.find(c => c.id === id).messages.map(m => m.role + ': ' + m.content.map(b => b.text).join(''))), [PLANT, REPORT]);
    assert.deepEqual(said, [['user: Attached: a picture', 'assistant: That looks like a fern that needs more light.'],
      ['user: Attached: report.pdf', 'assistant: The report covers the garden budget for spring.', 'user: What is the total?\n\nAttached: prices.xlsx', 'assistant: It is 420 in all.']]);
    await ui.sl(id => window.__sl.openChat(id), PLANT);
    await seen('the imported chat', () => document.querySelectorAll('#thread .msg').length === 2);
    const n = app.model.requests.length;
    await ui.say('say: Give it a brighter window.');
    assert.match(await ui.reply(), /Give it a brighter window\./);
    await sleep(1500);                                   // a request for a new name would follow the reply at once
    const asked = app.model.requests.slice(n).filter(r => r.format === 'anthropic');
    assert.deepEqual(asked[0].body.messages.map(m => m.role), ['user', 'assistant', 'user']);
    assert.deepEqual(asked.filter(r => /You name conversations/.test(JSON.stringify(r.body))).length, 0, 'no model is asked for a new name');
    assert.deepEqual(await ui.sl(id => { const c = window.__sl.chats.find(x => x.id === id); return [c.title, !!c.titled]; }, PLANT), ['Photo of a plant', true]);
  } finally { app.model.script(null); }
});

// A newer export, after more was said in ChatGPT: a chat imported before and not changed here since gets what came
// after; one changed here stays as it is, and the page says so rather than that there is nothing new.
test('a newer export adds what was said since to a chat imported before, and leaves one that was changed here', async () => {
  const GARDEN = 'eeeeeeee-0000-4000-8000-000000000001', BIRDS = 'eeeeeeee-0000-4000-8000-000000000002';
  const garden = ['When do I plant beans?', 'In May.', 'And peas?', 'In March.'], birds = ['Which bird sings at dawn?', 'The blackbird.', 'And at night?', 'The nightingale.'];
  const turns = list => list.map((t, i) => [i % 2 ? 'assistant' : 'user', text(t)]);
  const version = (k, at) => fileOf([gptConv(GARDEN, 'Garden plan', turns(garden.slice(0, k)), at), gptConv(BIRDS, 'Bird song', turns(birds.slice(0, k)), at)]);
  const textsOf = id => ui.sl(i => window.__sl.chats.find(c => c.id === i).messages.map(m => m.content[0].text), id);
  await pick('conversations.json', 'application/json', version(2, 1767400000));
  assert.equal((await question())[2], 'Import 2 chats');
  await page.click('#cfYes');
  assert.equal(await toast(), '2 chats imported from ChatGPT.');
  // Bird song goes on here with a question of its own.
  await ui.sl(id => { const c = window.__sl.chats.find(x => x.id === id); c.messages.push({ role: 'user', content: [{ type: 'text', text: 'And owls?' }] }); window.__sl.saveChats([id]); }, 'chatgpt-' + BIRDS);
  await pick('conversations.json', 'application/json', version(4, 1767500000));
  assert.deepEqual(await question(), ['Import from ChatGPT?',
    'Found 2 ChatGPT conversations, all of them already here. 1 conversation here has newer messages in this file, which are added to it as text, with their canvas documents; pictures, the contents of attached files and the work of tools (searches, code that ran) are not imported. ' +
    '1 conversation here was changed since it was imported, so it stays as it is.',
    'Update 1 chat']);
  await page.click('#cfYes');
  assert.equal(await toast(), '1 chat updated from ChatGPT.');
  assert.deepEqual(await textsOf('chatgpt-' + GARDEN), garden);
  assert.deepEqual(await textsOf('chatgpt-' + BIRDS), [...birds.slice(0, 2), 'And owls?']);
  assert.equal(await ui.sl(i => window.__sl.chats.find(c => c.id === i).updatedAt, 'chatgpt-' + GARDEN), 1767500000 * 1000);
  // The same file again: nothing comes in, and the page says why the newer messages of Bird song stay out.
  await pick('conversations.json', 'application/json', version(4, 1767500000));
  assert.equal(await toast(), 'Nothing was imported: these 2 conversations are here already, and 1 of them was changed here since it was imported, so it stays as it is.');
  assert.equal(await page.locator('#confirm[open]').count(), 0);
  await closeSettings();
  // The chat brought up to date reaches the server with its four messages, and opens with them.
  await until('the updated chat on the server', async () => /In March\./.test(JSON.stringify(await probe.chatOnServer(app, 'chatgpt-' + GARDEN))));
  await ui.sl(id => window.__sl.openChat(id), 'chatgpt-' + GARDEN);
  await seen('the four messages', () => document.querySelectorAll('#thread .msg').length === 4 && /In March\./.test(document.getElementById('thread').innerText));
});

// With an account and encryption off, chats that do not fit in this browser are kept on the Sleutel server: the question
// says so first, and the toast after the import says that the storage is full (the notice core/save.js gave in the same
// moment was replaced by the import's toast before it was ever seen). A Sleutel export says the same.
test('an import larger than this browser keeps says so, first and after: the chats are on the Sleutel server, not in this browser', async () => {
  const long = k => `Conversation ${k}: ` + words(34000);
  const ids = [...Array(8).keys()].map(k => `ffffffff-0000-4000-8000-00000000000${k}`), all = [...ids.map(id => 'chatgpt-' + id), 'imp-own-big'];
  const file = fileOf(ids.map((id, k) => gptConv(id, 'Long talk ' + k, [['user', text(long(k))], ['assistant', text(`Noted ${k}.`)]], 1767600000 + k)));
  const FULL = 'kept on your Sleutel server and not in this browser; until some chats are deleted, what changes here reaches only the server.';
  await fill(100000);
  try {
    await pick('conversations.json', 'application/json', file);
    const [title, words8, button] = await question();
    assert.deepEqual([title, button], ['Import from ChatGPT?', 'Import 8 chats']);
    assert.match(words8, /^Found 8 ChatGPT conversations\. They come in as chats labelled #chatgpt, with the text of their messages and their canvas documents; pictures, the contents of attached files and the work of tools \(searches, code that ran\) are not imported\. They hold about \d+ KB of text, more than this browser has room for: they are kept on your Sleutel server and not in this browser, and until some chats are deleted, what changes here reaches only the server\.$/);
    await page.click('#cfYes');
    assert.equal(await toast(), '8 chats imported from ChatGPT. Browser storage is full, so they are ' + FULL);
    assert.equal(await ui.sl(() => window.__sl.sync.storeBehind()), true);
    const now = Date.now(), sleutel = { app: 'sleutel', version: 2, chats: [{ id: 'imp-own-big', title: 'A long chat of our own', createdAt: now, updatedAt: now,
      messages: [{ role: 'user', content: [{ type: 'text', text: long(9) }] }, { role: 'assistant', content: [{ type: 'text', text: 'Noted.' }] }] }] };
    await pick('sleutel-chats.json', 'application/json', Buffer.from(JSON.stringify(sleutel)));
    assert.equal(await toast(), '1 chat imported. Browser storage is full, so it is ' + FULL);
    await until('the imported chats on the server', async () => (await Promise.all(all.map(id => probe.chatOnServer(app, id)))).every(Boolean));
  } finally { await unfill(); }
  // Room again: they are deleted, this browser keeps what is left, and its storage is no longer full.
  await ui.sl(list => { window.__sl.sync.deleted(list); window.__sl.saveChats(); window.__sl.saveSettings(); window.__sl.saveProjects(); window.__sl.renderAll(); }, all);
  await until('room in this browser again', () => ui.sl(() => !window.__sl.sync.storeBehind()));
  await until('the deletes on the server', async () => (await Promise.all(all.map(id => probe.chatOnServer(app, id)))).every(c => !c));
  await closeSettings();
});

test('the zip of a Claude.ai export: Cancel imports nothing; with encryption on, two chats labelled #claude-ai, sealed here and on the server', async () => {
  const n = ui.errors.length, models = app.model.requests.length;
  const file = zip([['users.json', Buffer.from('[]')], ['conversations.json', CLAUDE], ['projects.json', Buffer.from('[]')]]);
  await pick('data-2026-12-03.zip', 'application/zip', file);
  assert.deepEqual(await question(), ['Import from Claude.ai?',
    'Found 2 Claude.ai conversations. They come in as chats labelled #claude-ai, with the text of their messages and their artifacts; pictures, the contents of attached files and the work of tools (searches, code that ran) are not imported.',
    'Import 2 chats']);
  await page.click('#cfNo');
  await sleep(500);
  assert.deepEqual(await chatsOf('claude-'), [], 'Cancel imports nothing');
  assert.equal(await toastText(), '');
  // Encryption on, as a person turns it on (Security › Encryption).
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await clearToast(); await page.click('#edSave');
  // The chats deleted in the tests before are in the server's trash unencrypted, so the page asks first.
  await seen('the question of the deleted chats', () => !!document.querySelector('#confirm[open]'));
  assert.equal(await page.locator('#cfTitle').innerText(), 'Turn encryption on?');
  await page.click('#cfYes');
  await seen('encryption on', () => document.getElementById('toast').textContent === 'Encryption is on', null, 30000);
  await pick('data-2026-12-03.zip', 'application/zip', file);
  assert.equal((await question())[0], 'Import from Claude.ai?');
  await page.click('#cfYes');
  assert.equal(await toast(), '2 chats imported from Claude.ai.');
  assert.deepEqual(await chatsOf('claude-'), CLAUDE_IDS);
  await closeSettings();
  assert.ok((await chips()).includes('#claude-ai'));
  await ui.sl(id => window.__sl.openChat(id), CLAUDE_IDS[1]);
  await seen('the chat with the attachment', () => document.querySelectorAll('#thread .msg').length === 2 && /Attached: report\.pdf/.test(document.getElementById('thread').innerText));
  // Sealed: no plain storage of this browser holds their text, and the server has them only as ciphertext.
  await until('the vault written', () => ui.sl(() => Object.keys(localStorage).some(k => /\.vault\.v1$/.test(k))));
  await sleep(500);
  assert.deepEqual(await ui.sl(() => Object.keys(localStorage).filter(k => /Lentil soup with carrots|Attached: report\.pdf/.test(localStorage.getItem(k) || ''))), []);
  await until('the imported chats sealed on the server', async () => (await Promise.all(CLAUDE_IDS.map(id => probe.chatOnServer(app, id)))).every(c => c && c.enc));
  for (const id of CLAUDE_IDS) assert.doesNotMatch(JSON.stringify(await probe.chatOnServer(app, id)), /Lentil soup|report\.pdf|garden budget/);
  assert.equal(app.model.requests.length, models, 'no request went to a model');
  assert.deepEqual(ui.errors.slice(n).filter(e => !/Failed to load resource/.test(e)), []);
});

// With encryption on every chat is sealed into one vault in this browser: an import that would not fit in it brings in
// only what fits, the newest first, and says so before anything comes in; the vault is written, and Lock now still locks
// (a vault that cannot be written keeps Sleutel from locking, so that nothing is lost).
test('with encryption on, an import brings in only what fits in this browser, says so first, and Sleutel still locks', async () => {
  const id = k => `chatgpt-abababab-0000-4000-8000-${String(k).padStart(12, '0')}`;
  const file = fileOf([...Array(30).keys()].map(k => gptConv(id(k).slice(8), 'Story ' + k,
    [['user', text(`Story ${k}: ` + words(25000))], ['assistant', text(`Answer ${k}: ` + words(25000))]], 1767700000 + k)));
  await ui.sl(() => { window.__toasts = []; const t = document.getElementById('toast'); new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true, subtree: true, characterData: true }); });
  await fill(1400000);                                   // room for about a million characters of chats, sealed: fewer than 30 of 50,000
  try {
    await pick('conversations.json', 'application/json', file);
    const [, said, button] = await question();
    const m = /^Found 30 ChatGPT conversations\. Only (\d+) of the 30 to bring in fit in this browser's storage \(with encryption on, every chat is kept in it\): the newest that fit come in, the other (\d+) are left out until there is room\. They come in as chats labelled #chatgpt, with the text of their messages and their canvas documents; pictures, the contents of attached files and the work of tools \(searches, code that ran\) are not imported\.$/.exec(said);
    assert.ok(m, said);
    const fits = Number(m[1]);
    assert.ok(fits > 1 && fits < 30 && fits + Number(m[2]) === 30, said);
    assert.equal(button, `Import ${fits} chats`);
    await page.click('#cfYes');
    assert.equal(await toast(), `${fits} chats imported from ChatGPT.`);
    const newest = [...Array(fits).keys()].map(k => id(29 - k)).sort();
    assert.deepEqual(await chatsOf('chatgpt-abababab-'), newest, 'the newest ones came in');
    await closeSettings();
    await sleep(1500);                                   // the vault is written a moment after a save
    assert.equal(await ui.sl(() => window.__sl.sync.storeBehind()), false, 'the vault was written');
    assert.deepEqual(await ui.sl(() => window.__toasts.filter(t => /storage is full/i.test(t))), []);
    await ui.sl(() => window.__sl.openSettingsTab('security'));
    await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
    await page.waitForSelector('#unlock[open]', { timeout: 20000 });
    await page.fill('#ulPass', PASS); await page.click('#ulGo');
    await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
    assert.deepEqual(await chatsOf('chatgpt-abababab-'), newest, 'the chats that came in were in the vault');
  } finally { await unfill(); }
  await closeSettings();
});

test('numbers are written with a thousands separator: 1,200 conversations', async () => {
  const file = fileOf([...Array(1200).keys()].map(k => gptConv(`cdcdcdcd-0000-4000-8000-${String(k).padStart(12, '0')}`, 'Short ' + k, [['user', text('Hi ' + k)], ['assistant', text('Hello ' + k)]], 1767800000 + k)));
  await pick('conversations.json', 'application/json', file);
  const [, said, button] = await question();
  assert.match(said, /^Found 1,200 ChatGPT conversations\. They come in as chats/);
  assert.equal(button, 'Import 1,200 chats');
  await page.click('#cfYes');
  assert.equal(await toast(), '1,200 chats imported from ChatGPT.');
  await closeSettings();
});

// Without an account this browser is the only place that keeps the chats: an import that would not fit in its storage
// brings in only what fits, the newest first, and says so first, so that nothing imported lives only in the tab. A page
// of its own, without an account (every request to the Sleutel server fails), so that nothing of the account above
// is in it.
test('without an account, an import brings in only what fits in this browser and says so first; what came in is kept here', async () => {
  const ctx = await ui.ctx.browser().newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await ctx.addInitScript(() => { try { localStorage.setItem('sleutel.test', '1'); localStorage.setItem('sleutel.welcome', 'hidden'); } catch {} });
    await ctx.route(/\/api\//, r => r.abort());
    const p = await ctx.newPage();
    await p.goto(app.url); await p.waitForFunction(() => window.__sl && window.__sl.sync, null, { timeout: 30000 });
    assert.equal(await p.evaluate(() => window.__sl.sync.account()), '');
    const id = k => `chatgpt-efefefef-0000-4000-8000-${String(k).padStart(12, '0')}`;
    const file = fileOf([...Array(120).keys()].map(k => gptConv(id(k).slice(8), 'Notes ' + k,
      [['user', text(`Notes ${k}: ` + words(25000))], ['assistant', text(`Kept ${k}: ` + words(25000))]], 1767900000 + k)));   // 6 million characters
    await p.evaluate(() => window.__sl.openSettingsTab('data'));
    await p.waitForSelector('#importFile', { state: 'attached' });
    await p.setInputFiles('#importFile', { name: 'conversations.json', mimeType: 'application/json', buffer: file });
    await p.locator('#confirm[open]').waitFor({ timeout: 30000 });
    const said = await p.locator('#cfText').innerText(), m = /^Found 120 ChatGPT conversations\. Only (\d+) of the 120 to bring in fit in this browser's storage \(without an account, it is the only place your chats are kept\): the newest that fit come in, the other (\d+) are left out until there is room\./.exec(said);
    assert.ok(m, said);
    const fits = Number(m[1]);
    assert.ok(fits > 1 && fits < 120 && fits + Number(m[2]) === 120, said);
    assert.equal(await p.locator('#cfYes').innerText(), `Import ${fits} chats`);
    await p.click('#cfYes');
    await p.waitForFunction(n => document.getElementById('toast').textContent === `${n} chats imported from ChatGPT.`, fits, { timeout: 20000 });
    assert.equal(await p.evaluate(() => window.__sl.sync.storeBehind()), false, 'this browser kept them');
    assert.deepEqual(await p.evaluate(() => { const k = Object.keys(localStorage).find(x => /chats\.v1$/.test(x)); return JSON.parse(localStorage.getItem(k)).filter(c => c.id.startsWith('chatgpt-efefefef-')).map(c => c.id).sort(); }),
      [...Array(fits).keys()].map(k => id(119 - k)).sort());
  } finally { await ctx.close(); }
});

// The vault seals the chats as base64 of their UTF-8 bytes: a letter of Cyrillic, Greek or Arabic is two bytes, one of
// Chinese three and an emoji four, so such text takes 2.7 to 4 characters of this browser's storage for each of its
// own, not the 1.4 of text in Latin script. An import in those scripts brings in only what fits of it as sealed, says
// so first, and Sleutel still locks. Encryption is still on from the Claude.ai test. Seen failing before the cure
// (ui/backup.js measured every text in characters and divided the room by 1.4): all but a few of the 30 were said to
// fit, the vault could not be written ('the vault was written' false) and Lock now said that Sleutel was not locked.
test('with encryption on, an import in Cyrillic, Chinese, Greek and Arabic brings in only what fits in this browser, and Sleutel still locks', async () => {
  const id = k => `chatgpt-12121212-0000-4000-8000-${String(k).padStart(12, '0')}`;
  const SCRIPTS = ['яблоко', 'дорога', 'солнце', '花园', '河流', '山', 'مرحبا', 'γλώσσα', '🌍'];
  const other = n => { let out = ''; for (let i = 0; out.length < n; i++) out += SCRIPTS[i % SCRIPTS.length] + ' '; return out.slice(0, n); };
  const file = fileOf([...Array(30).keys()].map(k => gptConv(id(k).slice(8), 'История ' + k,
    [['user', text(`Вопрос ${k}: ` + other(25000))], ['assistant', text(`回答 ${k}: ` + other(25000))]], 1768000000 + k)));
  const vaultSize = () => ui.sl(() => { const k = Object.keys(localStorage).find(x => /\.vault\.v1$/.test(x)); return k ? localStorage.getItem(k).length : 0; });
  await ui.sl(() => {
    if (!window.__toastsWatched) { const t = document.getElementById('toast'); new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true, subtree: true, characterData: true }); window.__toastsWatched = true; }
    window.__toasts = [];
  });
  await fill(1400000);                                   // room for about 1.1 million characters of the vault: each of these takes about 130,000
  try {
    const before = await vaultSize();
    await pick('conversations.json', 'application/json', file);
    const [, said, button] = await question();
    const m = /^Found 30 ChatGPT conversations\. Only (\d+) of the 30 to bring in fit in this browser's storage \(with encryption on, every chat is kept in it\): the newest that fit come in, the other (\d+) are left out until there is room\. They come in as chats labelled #chatgpt, with the text of their messages and their canvas documents; pictures, the contents of attached files and the work of tools \(searches, code that ran\) are not imported\.$/.exec(said);
    assert.ok(m, said);
    const fits = Number(m[1]);
    assert.ok(fits > 1 && fits + Number(m[2]) === 30, said);
    // Sealed, the text of one conversation alone takes 4 characters for every 3 of its UTF-8 bytes: no more of them
    // come in than the 1,400,000 characters left can hold.
    const sealedOne = Math.ceil(Buffer.byteLength(`Вопрос 0: ${other(25000)}回答 0: ${other(25000)}`) / 3) * 4;
    assert.ok(fits * sealedOne <= 1400000, `${fits} conversations of at least ${sealedOne} characters sealed each do not fit in 1,400,000`);
    assert.equal(button, `Import ${fits} chats`);
    await page.click('#cfYes');
    assert.equal(await toast(), `${fits} chats imported from ChatGPT.`);
    const newest = [...Array(fits).keys()].map(k => id(29 - k)).sort();
    assert.deepEqual(await chatsOf('chatgpt-12121212-'), newest, 'the newest ones came in');
    await closeSettings();
    // The vault is written a moment after a save: either it is, or the storage refused it (storeBehind).
    await until('the vault written or refused', async () => (await vaultSize()) !== before || ui.sl(() => window.__sl.sync.storeBehind()));
    await sleep(500);
    assert.equal(await ui.sl(() => window.__sl.sync.storeBehind()), false, 'the vault was written');
    assert.ok((await vaultSize()) > before + fits * 100000, 'the vault holds the chats that came in');
    assert.deepEqual(await ui.sl(() => window.__toasts.filter(t => /storage is full/i.test(t))), []);
    await ui.sl(() => window.__sl.openSettingsTab('security'));
    await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
    await page.waitForSelector('#unlock[open]', { timeout: 20000 });
    await page.fill('#ulPass', PASS); await page.click('#ulGo');
    await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
    assert.deepEqual(await chatsOf('chatgpt-12121212-'), newest, 'the chats that came in were in the vault');
    assert.equal(await ui.sl(i => window.__sl.chats.find(c => c.id === i).messages[0].content[0].text.slice(0, 20), id(29)), 'Вопрос 29: яблоко до', 'their text came back whole');
  } finally { await unfill(); }
  await closeSettings();
});

// With encryption on, the vault holds the secrets of the settings too (core/vault.js contents: keys, saved passwords,
// memory, the names the mask found). A long list of saved passwords, moved over from a password manager, takes of the
// same room as the chats: an import that counted only the chats brought in as many as with no passwords, the vault
// could then not be written, and Lock now refused to lock. The room left for the import is what the storage has free,
// less what the page keeps free for what grows (KEEP_FREE, 256 KB).
test('with encryption on, the room of an import leaves out what the saved passwords take of the vault, and Sleutel still locks', async () => {
  const id = k => `chatgpt-a7a7a7a7-0000-4000-8000-${String(k).padStart(12, '0')}`;
  const file = fileOf([...Array(30).keys()].map(k => gptConv(id(k).slice(8), 'Notes ' + k,
    [['user', text(`Notes ${k}: ` + words(25000))], ['assistant', text(`Kept ${k}: ` + words(25000))]], 1768800000 + k)));
  const vaultSize = () => ui.sl(() => { const k = Object.keys(localStorage).find(x => /\.vault\.v1$/.test(x)); return k ? localStorage.getItem(k).length : 0; });
  await ui.sl(() => {
    if (!window.__toastsWatched) { const t = document.getElementById('toast'); new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true, subtree: true, characterData: true }); window.__toastsWatched = true; }
    window.__toasts = [];
  });
  // 2,500 made-up saved passwords, about half a million characters sealed: more than the 256 KB kept free.
  const kept = await ui.sl(async n => {
    const P = await import('/app/core/passwords.js');
    const list = [...Array(n).keys()].map(k => ({ kind: 'login', name: 'Made-up site ' + k, username: `person${k}@example.test`, password: 'not-a-real-one-' + k + '-' + 'x'.repeat(20),
      url: `https://site${k}.example.test/login`, notes: 'A note of this made-up item, ' + 'kept for the test. '.repeat(6) }));
    const got = P.putItems(list); return got ? got.length : -1;
  }, 2500);
  assert.ok(kept >= 2500, `the saved passwords were kept (${kept})`);
  await until('the vault holds the saved passwords', async () => (await vaultSize()) > 400000);
  await fill(1400000);
  try {
    const before = await vaultSize();
    await pick('conversations.json', 'application/json', file);
    const [, said, button] = await question();
    const m = /^Found 30 ChatGPT conversations\. Only (\d+) of the 30 to bring in fit in this browser's storage/.exec(said);
    assert.ok(m, said);
    const fits = Number(m[1]);
    const sealedOne = Math.ceil(Buffer.byteLength(`Notes 0: ${words(25000)}Kept 0: ${words(25000)}`) / 3) * 4;
    assert.ok(fits > 1 && fits * sealedOne <= 1400000 - 256 * 1024, `${fits} conversations of ${sealedOne} characters sealed each fit in the 1,400,000 free less the 256 KB kept free; the passwords took the rest`);
    assert.equal(button, `Import ${fits} chats`);
    await page.click('#cfYes');
    assert.equal(await toast(), `${fits} chats imported from ChatGPT.`);
    await closeSettings();
    await until('the vault written or refused', async () => (await vaultSize()) !== before || ui.sl(() => window.__sl.sync.storeBehind()));
    await sleep(500);
    assert.equal(await ui.sl(() => window.__sl.sync.storeBehind()), false, 'the vault was written');
    assert.deepEqual(await ui.sl(() => window.__toasts.filter(t => /storage is full/i.test(t))), []);
    await ui.sl(() => window.__sl.openSettingsTab('security'));
    await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
    await page.waitForSelector('#unlock[open]', { timeout: 20000 });
    await page.fill('#ulPass', PASS); await page.click('#ulGo');
    await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
    assert.equal((await chatsOf('chatgpt-a7a7a7a7-')).length, fits, 'the chats that came in were in the vault');
  } finally { await unfill(); }
  await closeSettings();
});

// What Claude.ai made in an artifact and ChatGPT wrote in a canvas comes in with the chat, in its place in the answer, as
// a code block of the chat, drawn as the code blocks of replies are; the question before the import says so. Nothing of
// it goes to a model.
test('an artifact of Claude.ai and a canvas of ChatGPT come in as code blocks of the chat, and the question says so', async () => {
  const models = app.model.requests.length;
  const ART = 'claude-abababab-0000-4000-8000-000000000001', DOC = 'chatgpt-abababab-0000-4000-8000-000000000002';
  const claudeFile = fileOf([{ uuid: ART.slice(7), name: 'Adder', created_at: '2026-12-05T10:00:00Z', updated_at: '2026-12-05T10:05:00Z', chat_messages: [
    { sender: 'human', text: 'Write an add function', content: [{ type: 'text', text: 'Write an add function' }] },
    { sender: 'assistant', text: 'Here it is.\n\n```\nThis block is not supported on your current device yet.\n```\n\nCall add(1, 2).', content: [
      { type: 'text', text: 'Here it is.' },
      { type: 'tool_use', name: 'artifacts', input: { id: 'add', type: 'application/vnd.ant.code', language: 'python', title: 'add.py', command: 'create', content: 'def add(a, b):\n    return a + b' } },
      { type: 'tool_result', name: 'artifacts', content: [{ type: 'text', text: 'OK' }] },
      { type: 'text', text: 'Call add(1, 2).' }] }] }]);
  await pick('conversations.json', 'application/json', claudeFile);
  const [title, said] = await question();
  assert.equal(title, 'Import from Claude.ai?');
  assert.match(said, /It comes in as a chat labelled #claude-ai, with the text of its messages and its artifacts; pictures, the contents of attached files and the work of tools \(searches, code that ran\) are not imported\./);
  await page.click('#cfYes');
  assert.equal(await toast(), '1 chat imported from Claude.ai.');
  await closeSettings();
  const block = () => page.evaluate(() => { const m = [...document.querySelectorAll('#thread .msg-assistant')].pop(), c = m && m.querySelector('.code');
    return c ? { name: c.querySelector('.code-name').textContent, code: c.querySelector('pre code').textContent, text: m.innerText } : null; });
  await ui.sl(id => window.__sl.openChat(id), ART);
  await seen('the artifact as a code block', () => { const m = [...document.querySelectorAll('#thread .msg-assistant')].pop(); return !!m && !!m.querySelector('.code pre code'); });
  const art = await block();
  assert.equal(art.name, 'python'); assert.match(art.code, /def add\(a, b\):\n {4}return a \+ b/);
  assert.match(art.text, /Here it is\.[\s\S]*add\.py[\s\S]*Call add\(1, 2\)\./, 'in its place between the words of the answer');
  assert.doesNotMatch(art.text, /not supported on your current device/);
  // A canvas of ChatGPT.
  const node = (k, parent, role, recipient, content) => ({ id: k, parent, children: [], message: { id: k, author: { role }, recipient, content } });
  const mapping = { a: node('a', null, 'user', 'all', text('Write a letter to my neighbour about the hedge')),
    b: node('b', 'a', 'assistant', 'canmore.create_textdoc', { content_type: 'code', text: JSON.stringify({ name: 'Letter', type: 'document', content: 'Dear neighbour, the hedge between our gardens has grown over the path.' }) }),
    c: node('c', 'b', 'tool', 'all', text('Successfully created text document')), d: node('d', 'c', 'assistant', 'all', text('I drafted the letter in the canvas.')) };
  mapping.a.children = ['b']; mapping.b.children = ['c']; mapping.c.children = ['d'];
  await pick('conversations.json', 'application/json', fileOf([{ id: DOC.slice(8), title: 'Hedge letter', create_time: 1768900000, update_time: 1768900100, current_node: 'd', mapping }]));
  const [, gpt] = await question();
  assert.match(gpt, /It comes in as a chat labelled #chatgpt, with the text of its messages and its canvas documents; pictures, the contents of attached files and the work of tools \(searches, code that ran\) are not imported\./);
  await page.click('#cfYes');
  assert.equal(await toast(), '1 chat imported from ChatGPT.');
  await closeSettings();
  await ui.sl(id => window.__sl.openChat(id), DOC);
  await seen('the canvas as a code block', () => [...document.querySelectorAll('#thread .msg-assistant .code pre code')].some(c => /Dear neighbour/.test(c.textContent)));
  assert.match(await page.evaluate(() => document.getElementById('thread').innerText), /Letter[\s\S]*Dear neighbour[\s\S]*I drafted the letter in the canvas\./);
  assert.equal(app.model.requests.length, models, 'nothing of it went to a model');
});

// A chat imported before artifacts and canvases came in holds its answers without them. The same file again, after this
// change, finds nothing new and does not say the chat was changed here; a newer file adds what was said since.
test('a chat imported before artifacts came in: the same file adds nothing, and a newer one adds what was said since', async () => {
  const UUID = 'abababab-0000-4000-8000-000000000003', ID = 'claude-' + UUID;
  await ui.sl(id => { const sl = window.__sl, at = Date.parse('2026-12-06T10:05:00Z');
    sl.chats.push({ id, title: 'Adder', titled: true, pinned: false, createdAt: at, updatedAt: at, labels: ['claude-ai'],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Write an add function' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Here it is.\n\nCall add(1, 2).' }] }] });
    sl.saveChats([id]); }, ID);
  const file = (extra, at) => fileOf([{ uuid: UUID, name: 'Adder', created_at: '2026-12-06T10:00:00Z', updated_at: at, chat_messages: [
    { sender: 'human', text: 'Write an add function', content: [{ type: 'text', text: 'Write an add function' }] },
    { sender: 'assistant', text: 'x', content: [{ type: 'text', text: 'Here it is.' },
      { type: 'tool_use', name: 'artifacts', input: { id: 'add', type: 'application/vnd.ant.code', language: 'python', title: 'add.py', command: 'create', content: 'def add(a, b):\n    return a + b' } },
      { type: 'tool_result', name: 'artifacts', content: [{ type: 'text', text: 'OK' }] }, { type: 'text', text: 'Call add(1, 2).' }] },
    ...extra] }]);
  await pick('conversations.json', 'application/json', file([], '2026-12-06T10:05:00Z'));
  assert.equal(await toast(), 'Nothing new to import: this conversation is here already.');
  assert.equal(await page.locator('#confirm[open]').count(), 0);
  await pick('conversations.json', 'application/json', file([{ sender: 'human', content: [{ type: 'text', text: 'And subtract?' }] }, { sender: 'assistant', content: [{ type: 'text', text: 'a - b' }] }], '2026-12-06T11:00:00Z'));
  const [, said, button] = await question();
  assert.match(said, /^Found 1 Claude\.ai conversation, already here\. It has newer messages in this file, which are added to it as text, with their artifacts;/);
  assert.equal(button, 'Update 1 chat');
  await page.click('#cfYes');
  assert.equal(await toast(), '1 chat updated from Claude.ai.');
  await closeSettings();
  assert.deepEqual(await ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.map(m => m.content[0].text), ID),
    ['Write an add function', 'Here it is.\n\nCall add(1, 2).', 'And subtract?', 'a - b'], 'the messages here stay as they are, and the new ones follow');
});
