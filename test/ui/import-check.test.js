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
