'use strict';
// Settings › Data controls › Import with the export of ChatGPT or Claude.ai (web/app/core/import-other.js reads it,
// web/app/ui/backup.js importChats brings it in): the page asks first, each conversation becomes a chat labelled
// #chatgpt or #claude-ai, the same file again adds nothing, a zip is opened in the page, and a file that is none of
// the three kinds says so. The chats go where every chat goes (the server, sealed under encryption), and nothing of
// the file goes to a model. The files are made up by hand (test/fixtures/import). With a Sleutel of its own (lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/import-other.test.js
//
// The tests build on each other: the first imports the ChatGPT file, the third deletes two chats and imports them
// again, the last turns encryption on (after the question of those two deleted chats) and leaves it on.
//
// Seen failing on ab28056 (before core/import-other.js): the ChatGPT file gave no question but the toast 'Nothing new to
// import. 3 chats Sleutel could not read were left out.', the zip 'That file is not a Sleutel export.', and the file of
// another kind 'Nothing new to import. 1 chat Sleutel could not read was left out.' (c3). The third test failed on the
// cure without SYNC.restored: '“From a Sleutel export” was deleted on another device, but it had changes that were not
// on the server yet, so it was kept.'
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
const titles = () => page.evaluate(() => [...document.querySelectorAll('#chatList .chat-link')].map(a => a.textContent));

test('the ChatGPT conversations.json: asked first, then three chats labelled #chatgpt that open with their text; the same file again adds nothing', async () => {
  const n = ui.errors.length, models = app.model.requests.length;
  assert.equal(await page.getAttribute('#importFile', 'accept'), 'application/json,.json,application/zip,.zip');
  await pick('conversations.json', 'application/json', CHATGPT);
  assert.deepEqual(await question(), ['Import from ChatGPT?',
    'Found 3 ChatGPT conversations. They come in as chats labelled #chatgpt, with the text of their messages; pictures and the contents of attached files are not imported.',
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
    'Found 3 ChatGPT conversations, 2 of them already here. It comes in as a chat labelled #chatgpt, with the text of its messages; pictures and the contents of attached files are not imported.',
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

test('the zip of a Claude.ai export: Cancel imports nothing; with encryption on, two chats labelled #claude-ai, sealed here and on the server', async () => {
  const n = ui.errors.length, models = app.model.requests.length;
  const file = zip([['users.json', Buffer.from('[]')], ['conversations.json', CLAUDE], ['projects.json', Buffer.from('[]')]]);
  await pick('data-2026-12-03.zip', 'application/zip', file);
  assert.deepEqual(await question(), ['Import from Claude.ai?',
    'Found 2 Claude.ai conversations. They come in as chats labelled #claude-ai, with the text of their messages; pictures and the contents of attached files are not imported.',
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
  // The two chats deleted in the test before are in the server's trash unencrypted, so the page asks first.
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
