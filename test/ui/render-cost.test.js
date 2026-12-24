'use strict';
// What a redraw costs (web/app/ui/markdown.js). The thread is drawn anew for every change: a new message, a sync, a
// switch of chats. A finished reply reads the same each time, so what was made of it once (its Markdown parsed and
// sanitized, its code highlighted) is used again, while what the page adds to it (tables, buttons, pictures, previews)
// is made anew, as before.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/render-cost.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, sleep, ROOT } = require('./lib');

let app, ui, page;
const seen = [];         // every address the tab asked for
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page; await ui.use('anthropic', 'claude-haiku-5-5');
  page.on('request', r => seen.push(r.url()));
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const FENCE = '```';
const user = text => ({ role: 'user', content: [{ type: 'text', text }] });
const reply = text => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' });
// Puts a chat with these messages in the page as if it had been stored. Gives its id.
const put = messages => ui.sl(messages => {
  const sl = window.__sl, at = Date.now(), id = 'rc' + Math.random().toString(36).slice(2, 8) + at.toString(36);
  sl.chats.push({ id, title: 'Chat ' + id, titled: true, createdAt: at, updatedAt: at, messages });
  sl.saveChats();
  return id;
}, messages);
// The i-th reply of the long chat: Markdown, a table, code with a language and code without one, and in every tenth a
// document; no two the same.
const longReply = i => `## Part ${i}\n\nThis is **reply ${i}**, with \`inline code\` and a [link](https://example.com/${i}).\n\n`
  + `| n | square |\n|---|---|\n| ${i} | ${i * i} |\n\n`
  + `${FENCE}js\nconst n${i} = ${i};\nfunction twice(x) { return x * 2; }\nconsole.log(twice(n${i}));\n${FENCE}\n\n`
  + `${FENCE}\nSELECT name, total FROM orders WHERE id = ${i} ORDER BY total DESC;\n${FENCE}\n\n`
  + (i % 10 ? '' : `${FENCE}docx notes-${i}.docx\n# Notes ${i}\n\n- one\n- **two**\n${FENCE}\n\n`)
  + `That is all for ${i}.`;
// What the thread shows of each reply, to see that a redraw shows the same.
const shown = () => page.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant .prose')].map(p => p.innerHTML));

test('redrawing a 200-message chat parses, sanitizes and highlights nothing again', async t => {
  const messages = [];
  for (let i = 1; i <= 100; i++) messages.push(user(`Question ${i}`), reply(longReply(i)));
  const id = await put(messages);
  const first = await ui.sl(id => { const t0 = performance.now(); window.__sl.openChat(id); return performance.now() - t0; }, id);
  const drawn = await page.evaluate(() => {
    const th = document.getElementById('thread'), codes = [...th.querySelectorAll('.prose pre code')];
    return { questions: th.querySelectorAll('.msg-user').length, replies: th.querySelectorAll('.msg-assistant').length, tables: th.querySelectorAll('.prose .table-wrap > table').length,
      docs: th.querySelectorAll('.doc-card').length, codes: codes.length, lit: codes.filter(c => c.querySelector('[class^="hljs-"]')).length,
      js: codes.filter(c => c.classList.contains('language-js') && c.querySelector('.hljs-keyword')).length };
  });
  assert.deepEqual(drawn, { questions: 100, replies: 100, tables: 100, docs: 10, codes: 200, lit: 200, js: 100 }, 'the chat is drawn whole, its code highlighted');
  const before = await shown();
  await sleep(1500);                    // the echo of the save from the server, which draws the thread again, is in

  // Counted from here: a redraw, and nothing else in between.
  const counts = await ui.sl(() => {
    const c = { parse: 0, sanitize: 0, highlight: 0, highlightAuto: 0 }, undo = [];
    const count = (lib, name) => { const f = lib[name]; lib[name] = function (...a) { c[name]++; return f.apply(this, a); }; undo.push(() => { lib[name] = f; }); };
    count(marked, 'parse'); count(DOMPurify, 'sanitize'); count(hljs, 'highlight'); count(hljs, 'highlightAuto');
    try { window.__sl.renderAll(); } finally { undo.forEach(u => u()); }
    return c;
  });
  const redraws = await ui.sl(() => [1, 2, 3, 4, 5].map(() => { const t0 = performance.now(); window.__sl.renderAll(); return Math.round(performance.now() - t0); }));
  t.diagnostic(`first draw ${Math.round(first)} ms; redraws ${redraws.join(', ')} ms; counted in one redraw ${JSON.stringify(counts)}`);
  assert.deepEqual(counts, { parse: 0, sanitize: 0, highlight: 0, highlightAuto: 0 });
  assert.deepEqual(await shown(), before, 'a redraw shows each reply as the first draw did');
});

test('a reply that changes is drawn anew, and a block without a language is highlighted only when it is short', async () => {
  const long = Array.from({ length: 200 }, (_, i) => `SELECT name FROM orders WHERE id = ${i};`).join('\n');        // over 5,000 characters
  const id = await put([user('Again'), reply(`First words.\n\n${FENCE}\nSELECT 1 FROM t;\n${FENCE}\n\n${FENCE}\n${long}\n${FENCE}`)]);
  await ui.sl(id => window.__sl.openChat(id), id);
  const codes = () => page.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant .prose pre code')].map(c => !!c.querySelector('[class^="hljs-"]')));
  assert.deepEqual(await codes(), [true, false], 'a short block is highlighted, a long one shown as it is');
  await ui.sl(id => { const c = window.__sl.chats.find(x => x.id === id); c.messages[1].content[0].text = c.messages[1].content[0].text.replace('First words.', 'Other words.'); window.__sl.renderAll(); }, id);
  assert.match(await page.locator('#thread .msg-assistant .prose').last().innerText(), /^Other words\./);
});

// A picture of one pixel.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('a picture loaded with Load picture and a preview started with Run scripts stay after the redraw', async () => {
  await ui.ctx.route('https://pictures.example.org/**', r => r.fulfill({ body: PNG, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }));
  const id = await put([user('Show me'), reply(`A picture and a page.\n\n![a dot](https://pictures.example.org/dot.png)\n\n`
    + `${FENCE}html page.html\n<div id="out">static</div><script>document.getElementById("out").textContent = "ran"</script>\n${FENCE}`)]);
  await ui.sl(id => window.__sl.openChat(id), id);
  const reply$ = page.locator('#thread .msg-assistant').last();
  const picture = () => page.waitForFunction(() => { const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(), i = p && p.querySelector('img[src^="blob:"]'); return i && i.complete && i.naturalWidth > 0 && !p.querySelector('button.pic-load'); });
  const runs = async what => {
    assert.equal(await page.evaluate(() => document.querySelectorAll('#thread .vis-frame').length), 1, what);
    assert.equal(await page.evaluate(() => document.querySelector('#thread .vis-frame').getAttribute('sandbox')), 'allow-scripts', what);
    assert.equal(await reply$.locator('.vis button', { hasText: /^Run scripts$/ }).count(), 0, `${what}: no Run scripts`);
    const frame = await (await page.locator('#thread .vis-frame').elementHandle()).contentFrame();
    for (const end = Date.now() + 20000; ;) {
      if (await frame.evaluate(() => !!document.getElementById('out') && document.getElementById('out').textContent === 'ran').catch(() => false)) break;
      if (Date.now() > end) throw new Error(`${what}: the script of the page did not run`);
      await sleep(100);
    }
  };

  const from = seen.length;
  await reply$.getByRole('button', { name: 'Load picture from pictures.example.org' }).click();
  await picture();
  await reply$.locator('.vis button', { hasText: /^Run scripts$/ }).click();
  await runs('after Run scripts');
  assert.deepEqual(seen.slice(from).filter(u => /pictures\.example\.org/.test(u)), ['https://pictures.example.org/dot.png']);

  const again = seen.length;
  await page.evaluate(() => { document.querySelector('#thread .vis-frame').dataset.old = '1'; window.__sl.renderAll(); });
  await page.waitForFunction(() => { const f = document.querySelectorAll('#thread .vis-frame'); return f.length === 1 && !f[0].dataset.old; });
  await picture();
  await runs('drawn again');
  assert.deepEqual(seen.slice(again).filter(u => /pictures\.example\.org/.test(u)), [], 'the picture is not fetched again');
});

// From now on, how often marked.parse is given a text that holds mark (as Sleutel parses a text only when it has kept no
// HTML of it, this counts the texts that were not kept).
const countParses = mark => ui.sl(mark => {
  if (!window.__parsed) {
    const seen = window.__parsed = {}, parse = marked.parse;
    marked.parse = function (text, ...rest) { for (const k of Object.keys(seen)) if (String(text).includes(k)) seen[k]++; return parse.call(this, text, ...rest); };
  }
  window.__parsed[mark] = 0;
}, mark);
const parsed = mark => ui.sl(mark => window.__parsed[mark], mark);
const opened = id => ui.sl(id => window.__sl.openChat(id), id);

test('a chat that is deleted leaves nothing kept of what was drawn of it', async () => {
  const text = `Kept until it is deleted (MARK-DEL).\n\n${FENCE}js\nconst gone = true;\n${FENCE}`;
  const a = await put([user('One'), reply(text)]);
  await countParses('MARK-DEL');
  await opened(a); await ui.sl(() => window.__sl.renderAll());
  assert.equal(await parsed('MARK-DEL'), 1, 'drawn twice, parsed once');
  // Deleted as a person does it from the menu of the chat.
  await ui.sl(async id => { const { deleteEntry } = await import('/app/ui/chat-menu.js'); deleteEntry(window.__sl.chats.find(c => c.id === id)).run(); }, a);
  await page.waitForSelector('#confirm[open]'); await page.click('#cfYes');
  await page.waitForFunction(id => !window.__sl.chats.some(c => c.id === id), a);
  await opened(await put([user('Two'), reply(text)]));
  assert.equal(await parsed('MARK-DEL'), 2, 'the same text drawn after the delete is parsed anew');
  assert.match(await page.locator('#thread .msg-assistant .prose').last().innerText(), /Kept until it is deleted/);
});

// Sleutel locked puts away every chat (ui/lock.js lockNow), and what was kept of their texts goes too, once lockNow calls
// forgetDrawn (the line this step gives for the merge: lock.js is not this package's file). Until then this is a todo.
const LOCK_FORGETS = fs.readFileSync(path.join(ROOT, 'web', 'app', 'ui', 'lock.js'), 'utf8').includes('forgetDrawn');
const PASS = 'zq-render cost passphrase';
test('a lock leaves nothing kept of what was drawn', { todo: LOCK_FORGETS ? false : 'ui/lock.js lockNow calls forgetDrawn() once the line for the merge is in' }, async () => {
  const id = await put([user('Three'), reply(`Kept until Sleutel locks (MARK-LOCK).\n\n${FENCE}js\nconst locked = true;\n${FENCE}`)]);
  await countParses('MARK-LOCK');
  await opened(id);
  assert.equal(await parsed('MARK-LOCK'), 1);
  // Encryption on and Lock now, as a person does it in Settings › Security; then the passphrase is given.
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await ui.sl(() => { document.getElementById('toast').textContent = ''; });
  await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
  await page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 20000 });
  assert.equal(await page.evaluate(() => document.querySelectorAll('#thread .msg').length), 0, 'locked, the thread is empty');
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
  await ui.sl(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  await page.waitForFunction(() => /Kept until Sleutel locks/.test((document.querySelector('#thread .msg-assistant .prose') || {}).textContent || ''), null, { timeout: 20000 });
  await ui.sl(() => window.__sl.renderAll());
  assert.equal(await parsed('MARK-LOCK'), 2, 'drawn after the lock, the text is parsed anew, and only once');
});

test('the page logged no errors', () => {
  // The still page of the test above has a script: the browser says it did not run it, before Run scripts.
  const said = /^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.$/;
  assert.deepEqual(ui.errors.filter(e => !said.test(e)), []);
});
