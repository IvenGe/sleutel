'use strict';
// What a redraw costs (web/app/ui/markdown.js). The thread is drawn anew for every change: a new message, a sync, a
// switch of chats. A finished reply reads the same each time, so what was made of it once (its Markdown parsed and
// sanitized, its code highlighted) is used again, while what the page adds to it (tables, buttons, pictures, previews)
// is made anew, as before.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/render-cost.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page, other = null;     // other: a second device of the same person, from the lock test on
const seen = [];         // every address the tab asked for
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page; await ui.use('anthropic', 'claude-haiku-5-5');
  page.on('request', r => seen.push(r.url()));
});
after(async () => { if (other) await other.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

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

// The calls a redraw makes to the libraries that parse, sanitize and highlight, counted in one draw of the whole thread
// (renderThread(): renderAll keeps a message that did not change, which would leave nothing for the cache to save).
const redrawCalls = () => ui.sl(async () => {
  const { renderThread } = await import('/app/ui/thread.js'), c = { parse: 0, sanitize: 0, highlight: 0, highlightAuto: 0 }, undo = [];
  const count = (lib, name) => { const f = lib[name]; lib[name] = function (...a) { c[name]++; return f.apply(this, a); }; undo.push(() => { lib[name] = f; }); };
  count(marked, 'parse'); count(DOMPurify, 'sanitize'); count(hljs, 'highlight'); count(hljs, 'highlightAuto');
  try { renderThread(); } finally { undo.forEach(u => u()); }
  return c;
});
// The times of n draws of the whole thread, in ms.
const timedRedraws = n => ui.sl(async n => {
  const { renderThread } = await import('/app/ui/thread.js');
  return Array.from({ length: n }, () => { const t0 = performance.now(); renderThread(); return Math.round(performance.now() - t0); });
}, n);
const NONE = { parse: 0, sanitize: 0, highlight: 0, highlightAuto: 0 };
// A chat deleted as a person does it from the menu of the chat, and the toast closed, which makes the delete (since
// UX-FEATURES there is no question: Close takes the place of its Delete chat).
const remove = async id => {
  await ui.sl(async id => { const { deleteEntry } = await import('/app/ui/chat-menu.js'); deleteEntry(window.__sl.chats.find(c => c.id === id)).run(); }, id);
  await page.waitForSelector('#toast.is-on .toast-x'); await page.click('#toast .toast-x');
  await page.waitForFunction(id => !window.__sl.chats.some(c => c.id === id), id);
};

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
  const counts = await redrawCalls();
  const redraws = await timedRedraws(5);
  t.diagnostic(`first draw ${Math.round(first)} ms; redraws ${redraws.join(', ')} ms; counted in one redraw ${JSON.stringify(counts)}`);
  assert.deepEqual(counts, NONE);
  assert.deepEqual(await shown(), before, 'a redraw shows each reply as the first draw did');
});

// The thread draws every message in order, and a cache that holds fewer than one draw of the chat keeps none of what the
// next draw asks for first: each text is made again. A long chat (here 2,000 messages, 1,000 replies with 2,000 blocks of
// code and 100 documents) is held whole.
test('redrawing a 2,000-message chat parses, sanitizes and highlights nothing again', { timeout: 240000 }, async t => {
  const messages = [];
  for (let i = 1; i <= 1000; i++) messages.push(user(`Question ${i}`), reply(longReply(i)));
  const id = await put(messages);
  const first = await ui.sl(id => { const t0 = performance.now(); window.__sl.openChat(id); return performance.now() - t0; }, id);
  assert.equal(await page.evaluate(() => document.querySelectorAll('#thread .msg-assistant').length), 1000);
  await sleep(2500);                    // the echo of the save from the server, which draws the thread again, is in
  const counts = await redrawCalls();
  const redraws = await timedRedraws(3);
  t.diagnostic(`first draw ${Math.round(first)} ms; redraws ${redraws.join(', ')} ms; counted in one redraw ${JSON.stringify(counts)}`);
  assert.deepEqual(counts, NONE);
  await remove(id);                     // the tests after this one save and sync a page without it
});

// A coding chat: blocks of code of a usual size (30 lines, about 1,500 characters, whose highlighted HTML is some 4.5 times
// that), two in each reply. 200 replies are held whole. A chat larger than what is kept still finds the part that was kept,
// on each redraw: the thread is drawn in order, and a cache that put away the oldest for each new entry would find nothing.
const codeOf = (i, k) => Array.from({ length: 30 }, (_, j) => `  const value${i}_${k}_${j} = compute(${i}, ${j}); // step ${j}`).join('\n');
const codingReply = i => Array.from({ length: 8 }, (_, j) => `Paragraph ${j} of reply ${i} says **what the code does**, with \`a name\` or two.`).join('\n\n')
  + `\n\n${FENCE}js\nfunction part${i}() {\n${codeOf(i, 1)}\n}\n${FENCE}\n\n${FENCE}js\nfunction other${i}() {\n${codeOf(i, 2)}\n}\n${FENCE}\n\nThat is all.`;
const codingChat = async n => {
  const messages = [];
  for (let i = 1; i <= n; i++) messages.push(user(`Question ${i}`), reply(codingReply(i)));
  const id = await put(messages);
  await ui.sl(id => window.__sl.openChat(id), id);
  await sleep(2500);                    // the echo of the save from the server, which draws the thread again, is in
  return id;
};
test('redrawing a coding chat of 200 replies with two blocks of 30 lines each highlights nothing again', { timeout: 240000 }, async t => {
  const id = await codingChat(200);
  const counts = await redrawCalls();
  t.diagnostic(`counted in one redraw ${JSON.stringify(counts)}`);
  assert.deepEqual(counts, NONE);
  await remove(id);
});
test('a coding chat of 700 replies, more than is kept, still finds the part that was kept on each redraw', { timeout: 300000 }, async t => {
  const id = await codingChat(700);
  const one = await redrawCalls(), two = await redrawCalls();
  t.diagnostic(`counted in two redraws ${JSON.stringify(one)} ${JSON.stringify(two)}`);
  for (const c of [one, two]) {
    assert.ok(c.highlight <= 840, `at least 4 in 10 of the 1,400 blocks are not highlighted again: ${c.highlight} were`);
    assert.ok(c.parse <= 350 && c.sanitize <= 350, `at least half of the 700 replies are not parsed and sanitized again: ${c.parse} and ${c.sanitize} were`);
    assert.equal(c.highlightAuto, 0);
  }
  await remove(id);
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

  // renderAll keeps the reply, which did not change: the same frame, with the page that ran in it.
  const again = seen.length;
  await page.evaluate(() => { document.querySelector('#thread .vis-frame').dataset.old = '1'; window.__sl.renderAll(); });
  assert.equal(await page.evaluate(() => { const f = document.querySelectorAll('#thread .vis-frame'); return f.length === 1 && f[0].dataset.old === '1'; }), true, 'the same frame');
  await picture();
  await runs('after renderAll');
  // Drawn whole (renderThread()), the reply gets a new frame, which runs at once, and the picture without a click.
  await page.evaluate(async () => (await import('/app/ui/thread.js')).renderThread());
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
  await remove(a);
  await opened(await put([user('Two'), reply(text)]));
  assert.equal(await parsed('MARK-DEL'), 2, 'the same text drawn after the delete is parsed anew');
  assert.match(await page.locator('#thread .msg-assistant .prose').last().innerText(), /Kept until it is deleted/);
});

// A private chat is not saved, not synced and gone once it is left (features/private.js): nothing drawn of it is kept,
// neither its replies, their code, nor the answers of other models under them (features/compare.js draws those without
// naming the chat).
test('a private chat keeps nothing of what was drawn of it, also once it is left', async () => {
  const text = `Private words (ZQ-PRIVREPLY).\n\n${FENCE}js\nconst secret = 'ZQ-PRIVCODE';\n${FENCE}`, other = 'Another model says (ZQ-PRIVCMP).';
  await countParses('ZQ-PRIVREPLY'); await countParses('ZQ-PRIVCMP');
  // What one draw asks of the libraries for these texts: { reply, compare, code }. With open, the draw is that of a new
  // chat with the reply and an answer of another model under it, put in the page and opened at once (a draw of the page
  // between the two would take a private chat that is not open away); else it is a redraw.
  const once = open => ui.sl(([open, text, other]) => {
    const sl = window.__sl, p0 = { ...window.__parsed }, f = hljs.highlight; let code = 0;
    hljs.highlight = function (...a) { if (String(a[0]).includes('ZQ-PRIVCODE')) code++; return f.apply(this, a); };
    try {
      if (!open) sl.renderAll();
      else {
        const at = Date.now(), id = 'rc' + open + at.toString(36);
        sl.chats.push({ id, title: 'Chat ' + id, ...(open === 'private' ? { private: true } : {}), createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'Hush' }] },
          { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5', compare: [{ id: 'cmp-' + id, prov: 'anthropic', model: 'claude-haiku-5-5', text: other }] }] });
        if (open !== 'private') sl.saveChats();
        sl.openChat(id); window.__opened = id;
      }
    } finally { hljs.highlight = f; }
    return { reply: window.__parsed['ZQ-PRIVREPLY'] - p0['ZQ-PRIVREPLY'], compare: window.__parsed['ZQ-PRIVCMP'] - p0['ZQ-PRIVCMP'], code };
  }, [open, text, other]);
  assert.deepEqual(await once('private'), { reply: 1, compare: 1, code: 1 }, 'opened');
  assert.match(await page.locator('#thread .msg-assistant > .prose').last().innerText(), /Private words/);
  assert.match(await page.locator('#thread .cmp-body').last().innerText(), /Another model says/);
  assert.equal(await ui.sl(() => window.__sl.chats.find(c => c.id === window.__opened).private), true);
  assert.deepEqual(await once(null), { reply: 1, compare: 1, code: 1 }, 'drawn again, the private chat is made anew: nothing of it was kept');
  // Left: a new chat takes the private chat away. The same texts drawn in an ordinary chat are made anew, and kept from then on.
  const gone = await ui.sl(() => window.__opened);
  await ui.sl(() => window.__sl.newChat());
  await page.waitForFunction(id => !window.__sl.chats.some(c => c.id === id), gone);
  assert.deepEqual(await once('plain'), { reply: 1, compare: 1, code: 1 }, 'nothing of the private chat was kept once it was left');
  assert.deepEqual(await once(null), { reply: 0, compare: 0, code: 0 }, 'an ordinary chat is kept');
  await remove(await ui.sl(() => window.__opened));
});

// Sleutel locked puts away every chat (ui/lock.js lockNow), and what was kept of their texts goes with them: the unlock
// dialog empties the fields of Settings (ui/settings.js emptyKeyFields, 'keys-emptied'), and ui/markdown.js hears that.
const PASS = 'zq-render cost passphrase', PASS2 = 'zq-render cost passphrase two';
// A device in the background pulls only when a test says so.
const background = () => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
test('a lock leaves nothing kept of what was drawn', async () => {
  other = await open(app); await other.ctx.addInitScript(background); await other.page.evaluate(background);     // for the relock below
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
  // Chats deleted in the tests before are kept readable in the server's trash: turning encryption on asks first (ui/lock.js).
  await page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on');
  if (await page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await page.click('#cfYes');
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

// Another device changes the passphrase: this one forgets its chats and asks for the new one (core/sync.js relock, then
// ui/lock.js showUnlock). What was kept of their texts goes as well.
test('a relock from another device leaves nothing kept of what was drawn', { timeout: 120000 }, async () => {
  const id = await put([user('Four'), reply(`Kept until another device relocks (MARK-RELOCK).\n\n${FENCE}js\nconst relocked = true;\n${FENCE}`)]);
  await countParses('MARK-RELOCK');
  await opened(id);
  assert.equal(await parsed('MARK-RELOCK'), 1);
  await ui.sl(() => window.__sl.sync.push());
  // The other device hears at its next pull that encryption is on, is unlocked, and changes the passphrase.
  const o = other.page;
  await other.sl(() => window.__sl.sync.pull()).catch(() => {});
  await o.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 30000 });
  await o.fill('#ulPass', PASS); await o.click('#ulGo');
  await o.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
  await o.waitForFunction(() => window.__sl.sync.fresh(), null, { timeout: 30000 });
  const was = await other.sl(() => window.__sl.S.lock.salt);
  await other.sl(() => window.__sl.openSettingsTab('security'));
  await o.locator('#lockRow button', { hasText: 'Change passphrase' }).click();
  await o.fill('#ed-p1', PASS2); await o.fill('#ed-p2', PASS2); await o.click('#edSave');
  await o.waitForFunction(s => window.__sl.S.lock.salt !== s, was, { timeout: 30000 });
  await other.sl(() => window.__sl.sync.push()).catch(() => {});
  // This device hears it at its next pull.
  await ui.sl(() => window.__sl.sync.pull()).catch(() => {});
  await page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 30000 });
  // Asked for the new passphrase (SYNC-DESIGN 6.6, step L3a: ask-changed), this device keeps its chats; the question
  // empties the fields of Settings, as the lock does, and what was kept of the texts goes with them ('keys-emptied').
  assert.equal(await ui.sl(id => window.__sl.chats.some(c => c.id === id), id), true, 'asked, this device keeps its chats');
  await page.fill('#ulPass', PASS2); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
  await page.waitForFunction(id => window.__sl.chats.some(c => c.id === id), id, { timeout: 30000 });
  await opened(id);
  assert.match(await page.locator('#thread .msg-assistant .prose').last().innerText(), /Kept until another device relocks/);
  assert.equal(await parsed('MARK-RELOCK'), 2, 'drawn after the relock, the text is parsed anew');
});

test('the page logged no errors', () => {
  // The still page of the test above has a script: the browser says it did not run it, before Run scripts.
  const said = /^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.$/;
  assert.deepEqual(ui.errors.filter(e => !said.test(e)), []);
});
