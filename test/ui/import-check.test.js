'use strict';
// What a file of exported chats brings in (Settings › Data › Import: core/chat-file.js readChatsFile), and what of a chat
// goes into one (Export: chatForFile). A file made by another tool, or changed by hand, holds only what Sleutel can
// read once it is in; an export holds in each chat only the hidden names of the privacy mask that occur in it.
// With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/import-check.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { stack, open, done } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// Waits for fn in the page; false after ms instead of an error, so that a test can say all that went wrong at once.
const within = (fn, arg, ms = 8000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const toastNow = () => page.evaluate(() => { const t = document.getElementById('toast'); return t && t.classList.contains('is-on') ? t.textContent : ''; });
const importJson = obj => page.setInputFiles('#importFile', { name: 'other-tool.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(obj)) });
const errorsSince = n => ui.errors.slice(n).filter(e => !/Failed to load resource/.test(e));
const titles = () => page.evaluate(() => [...document.querySelectorAll('#chatList .chat-link')].map(a => a.textContent));

test('an import with a string message and a null message keeps the rest and names what it skipped; search, opening the chat and a reload work', async () => {
  const n = ui.errors.length, now = Date.now(), got = {};
  const file = { chats: [
    { id: 'imp-str', title: 'From another tool', updatedAt: now, messages: [{ role: 'user', content: 'hello from elsewhere' }, null, { role: 'assistant', content: 'an answer as a string' }] },
    { id: 'imp-null', title: 'Nulls', updatedAt: now, messages: [null] }] };
  const imported = async () => {
    await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
    await importJson(file);
    await within(() => /import/.test(document.getElementById('toast').textContent) && document.getElementById('toast').classList.contains('is-on'));
    return toastNow();
  };
  got.toast = await imported();
  // The search box looks in what was said.
  await page.fill('#search', 'elsewhere');
  got.found = await within(() => [...document.querySelectorAll('#chatList .chat-link')].some(a => a.textContent.includes('From another tool')));
  await page.fill('#search', '');
  await within(() => !document.getElementById('search').value);
  // The chat opens with its question and its answer.
  await page.evaluate(() => { try { window.__sl.openChat('imp-str'); } catch {} });
  got.opened = await within(() => { const t = document.getElementById('thread'); return !!t && t.querySelectorAll('.msg').length === 2 && /hello from elsewhere/.test(t.innerText) && /an answer as a string/.test(t.innerText); });
  // The page starts again with the chat in it, as it was kept.
  await page.reload();
  got.started = await ui.ready().then(() => true, () => false);
  got.kept = got.started ? await ui.sl(() => window.__sl.chats.filter(c => c.id.startsWith('imp-')).map(c => [c.id, c.messages.map(m => [m.role, m.content.map(b => b.type + ':' + b.text).join()])])) : null;
  got.listed = got.started && (await titles()).includes('From another tool');
  // The same file again: the chat that came in is not new, and the one that could not be read is still left out.
  got.again = got.started ? await imported() : null;
  got.errors = errorsSince(n);
  assert.deepEqual(got, {
    toast: '1 chat imported. 1 message and 1 chat Sleutel could not read were left out.',
    found: true, opened: true, started: true,
    kept: [['imp-str', [['user', 'text:hello from elsewhere'], ['assistant', 'text:an answer as a string']]]],
    listed: true, again: 'Nothing new to import. 1 chat Sleutel could not read was left out.', errors: [] });
});

// The list draws and sorts the labels of every chat at each start, and a chat that opens draws its canvas and its work
// plan: labels as one string stopped the import before its toast and every start after it, on each device of the
// account, a canvas or a plan of another shape the opening of the chat; a private chat was said to be imported and was
// gone after a reload.
test('chats with labels as one string, a canvas and a plan of another shape, or marked private come in, are listed, open and stay after a reload', async () => {
  const n = ui.errors.length, now = Date.now(), got = {};
  const q = text => ({ role: 'user', content: [{ type: 'text', text }] }), a = text => ({ role: 'assistant', content: [{ type: 'text', text }] });
  const chat = (id, title, extra) => ({ id, title, updatedAt: now, messages: [q('Question for ' + title), a('Answer for ' + title)], ...extra });
  const file = { chats: [chat('imp-lab', 'Labels as text', { labels: 'work' }), chat('imp-lab2', 'Labels mixed', { labels: [5, 'garden'] }),
    chat('imp-cv', 'Canvas as text', { canvas: 'x', plan: 'x' }), chat('imp-cv2', 'Canvas without versions', { canvas: { kind: 'doc', title: 'T', open: true, vi: 0, versions: 5 }, plan: { steps: 'x' } }),
    chat('imp-priv', 'Was private', { private: true })] };
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await importJson(file);
  got.toast = await within(() => /import/.test(document.getElementById('toast').textContent)) ? await toastNow() : '';
  got.listed = (await titles()).filter(t => file.chats.some(c => t.includes(c.title))).length;
  got.opened = [];
  for (const c of file.chats) {
    got.opened.push(await ui.sl(([id, title]) => { try { window.__sl.openChat(id); } catch (e) { return 'threw ' + e.message; } const t = document.getElementById('thread');
      return t.querySelectorAll('.msg').length === 2 && t.innerText.includes('Answer for ' + title) && !t.querySelector('.is-raw') ? 'open' : t.innerText.slice(0, 80); }, [c.id, c.title]));
  }
  await page.reload();
  got.started = await ui.ready().then(() => true, () => false);
  got.kept = got.started ? await ui.sl(ids => ids.filter(id => window.__sl.chats.some(c => c.id === id && !c.private)).length, file.chats.map(c => c.id)) : null;
  got.listedAfter = got.started ? (await titles()).filter(t => file.chats.some(c => t.includes(c.title))).length : null;
  got.errors = errorsSince(n);
  assert.deepEqual(got, { toast: '5 chats imported', listed: 5, opened: ['open', 'open', 'open', 'open', 'open'], started: true, kept: 5, listedAfter: 5, errors: [] });
});

test('an export holds in each chat only the hidden names that occur in it, and the chats of the page keep theirs', async () => {
  // As the privacy mask leaves them: a name from a remembered fact goes into the hidden names of every chat it sends
  // that fact with, also of a chat that never names her.
  const put = { maskWords: ['Els Peeters', 'Jan Smit'], maskMap: { '⟦NAME-1⟧': 'Els Peeters', '⟦NAME-2⟧': 'Jan Smit' } };
  await ui.sl(put => {
    const sl = window.__sl, t = Date.now(), q = text => ({ role: 'user', content: [{ type: 'text', text }] });
    const a = text => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-sonnet-5', masked: true });
    sl.chats.push({ id: 'exp-names', title: 'A letter', pinned: false, createdAt: t, updatedAt: t, messages: [q('Write to Jan Smit about the garden.'), a('Dear Jan Smit, the roses are out.')], ...structuredClone(put) },
      { id: 'exp-plain', title: 'Weather', pinned: false, createdAt: t, updatedAt: t, messages: [q('Will it rain tomorrow?'), a('Yes, in the afternoon.')], maskWords: ['Els Peeters'], maskMap: { '⟦NAME-1⟧': 'Els Peeters' } });
    sl.saveChats(); sl.renderAll();
  }, put);
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await page.waitForSelector('#exportBtn');
  const download = page.waitForEvent('download');
  await page.click('#exportBtn');
  const text = fs.readFileSync(await (await download).path(), 'utf8'), file = JSON.parse(text);
  const of = id => { const c = file.chats.find(x => x.id === id); return c && { maskWords: c.maskWords, maskMap: c.maskMap }; };
  assert.deepEqual(of('exp-names'), { maskWords: ['Jan Smit'], maskMap: { '⟦NAME-1⟧': '⟦NAME-1⟧', '⟦NAME-2⟧': 'Jan Smit' } });
  assert.deepEqual(of('exp-plain'), { maskWords: [], maskMap: { '⟦NAME-1⟧': '⟦NAME-1⟧' } });
  assert.equal(text.includes('Els Peeters'), false, 'the name occurs nowhere in the file');
  assert.deepEqual(await ui.sl(() => ['exp-names', 'exp-plain'].map(id => { const c = window.__sl.chats.find(x => x.id === id); return [c.maskWords, c.maskMap]; })),
    [[put.maskWords, put.maskMap], [['Els Peeters'], { '⟦NAME-1⟧': 'Els Peeters' }]]);
  await page.keyboard.press('Escape');
});
