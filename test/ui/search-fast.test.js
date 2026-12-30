'use strict';
// Search that keeps up (web/app/ui/sidebar.js searchSoon, ui/search.js and ui/find.js foldCache, features/kb-index.js):
// typing in Search chats draws the list SEARCH_MS (150 ms) after the last key instead of at every key, and at once for
// an emptied box, Enter and ArrowDown; while a draw waits #chatList says aria-busy="true". Each message is folded (lower
// case, no accents) once, and again only when its text changed, for the list and the palette of Ctrl+K alike. A file of
// a project whose text is another under the same id is searched anew.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/search-fast.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
// A page in view asks the server for news every 30 seconds and may draw the list then; in the background it asks
// nothing by itself (as test/ui/sidebar.test.js does), so that the draws counted here are those of the search.
const background = () => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); };
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await ui.ctx.addInitScript(background); await page.evaluate(background);
  await put([['sf-crocus', 'Crocus bulbs', 'When do I plant them?', 'In autumn, a hand deep.'],
    ['sf-tulip', 'Tulip care', 'Tulips after flowering?', 'Let the leaves die back.'],
    ['sf-rose', 'Roses', 'How to prune a climbing rose', 'In late winter, above an outward bud. Crocuses can grow under them.']]);
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// Puts chats in the list as if they had been saved: [id, title, question, answer].
const put = list => ui.sl(list => {
  const sl = window.__sl, at = Date.now();
  list.forEach(([id, title, q, a], i) => sl.chats.push({ id, title, titled: true, createdAt: at - i, updatedAt: at - i, messages: [{ role: 'user', content: [{ type: 'text', text: q }] }, { role: 'assistant', content: [{ type: 'text', text: a }], provider: 'anthropic', model: 'claude-haiku-5-5' }] }));
  sl.saveChats(); sl.renderAll();
}, list);
// The list is drawn and no draw waits.
const drawn = () => page.waitForSelector('#chatList[aria-busy="false"]', { state: 'attached', timeout: 5000 });
async function search(text) { await page.fill('#search', text); await drawn(); }
// The headings of the chats (Projects stands in a row of its own).
const heads = () => page.$$eval('#chatList > .list-head', hs => hs.map(h => h.textContent));
const titles = () => page.$$eval('#chatList .chat-item .chat-link', ls => ls.map(l => (l.querySelector('.chat-title') || l).textContent));
const folds = () => page.evaluate(async () => (await import('/app/ui/search.js')).searchFolds());
// Records in the page every write of aria-busy on #chatList, with the value written, and every key and input of the
// search box, with when (performance.now()). The list is drawn once for each write of "false" (renderList).
const record = () => page.evaluate(() => {
  if (window.__recOff) window.__recOff();
  const box = document.getElementById('chatList'), s = document.getElementById('search'), r = window.__rec = { writes: [], keys: [], inputs: [] };
  const mo = new MutationObserver(list => { const at = performance.now(); list.forEach((m, i) => r.writes.push({ at, value: i + 1 < list.length ? list[i + 1].oldValue : box.getAttribute('aria-busy') })); });
  mo.observe(box, { attributes: true, attributeFilter: ['aria-busy'], attributeOldValue: true });
  const key = e => r.keys.push({ at: performance.now(), key: e.key }), input = () => r.inputs.push({ at: performance.now(), value: s.value });
  s.addEventListener('keydown', key, true); s.addEventListener('input', input, true);
  window.__recOff = () => { mo.disconnect(); s.removeEventListener('keydown', key, true); s.removeEventListener('input', input, true); };
});
const recorded = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__rec)));
const draws = r => r.writes.filter(w => w.value === 'false');

test('typing six letters draws the list once, about 150 ms after the last key', async () => {
  await search('');
  await page.focus('#search');
  await sleep(1000);                                                 // a quiet second: the round of sync after the save is over
  await record();
  await page.keyboard.type('crocus', { delay: 20 });
  await drawn(); await sleep(400);
  const r = await recorded();
  assert.equal(r.inputs.length, 6);
  assert.deepEqual(r.writes[0] && r.writes[0].value, 'true', 'the first key says that the list waits');
  assert.ok(r.writes[0].at - r.inputs[0].at < 50);
  assert.equal(draws(r).length, 1, 'drawn once: ' + JSON.stringify(r.writes.map(w => w.value)));
  const gap = draws(r)[0].at - r.inputs[5].at;
  assert.ok(gap >= 120 && gap < 1000, `drawn ${gap.toFixed(0)} ms after the last key`);
  assert.deepEqual(await heads(), ['2 results']);
  assert.deepEqual(await titles(), ['Crocus bulbs', 'Roses']);
  assert.equal(await page.getAttribute('#chatList', 'aria-busy'), 'false');
});

test('an emptied box, Enter and ArrowDown draw at once', async () => {
  const soonAfter = (r, key) => { const k = r.keys.find(x => x.key === key), d = draws(r); return d.length === 1 && d[0].at - k.at < 100; };
  // Enter
  await search(''); await page.focus('#search'); await record();
  await page.keyboard.type('tuli'); await page.keyboard.press('Enter');
  await drawn(); await sleep(300);
  let r = await recorded();
  assert.ok(soonAfter(r, 'Enter'), JSON.stringify(r));
  assert.deepEqual(await titles(), ['Tulip care']);
  // An emptied box (selected and taken away)
  await record();
  await page.keyboard.press('Backspace');                            // 'tul': a draw waits
  assert.equal(await page.getAttribute('#chatList', 'aria-busy'), 'true');
  await page.keyboard.press('Control+a'); await page.keyboard.press('Backspace');
  await drawn(); await sleep(300);
  r = await recorded();
  const emptied = r.inputs.find(x => x.value === ''), d = draws(r);
  assert.ok(emptied && d.length === 1 && d[0].at - emptied.at < 100, JSON.stringify(r));
  assert.equal(await page.inputValue('#search'), '');
  assert.ok((await titles()).length >= 3); assert.ok(!(await heads()).some(h => /result/.test(h)));
  // Esc, which empties a search field
  await record();
  await page.keyboard.type('tul'); await page.keyboard.press('Escape');
  await drawn(); await sleep(300);
  r = await recorded();
  assert.ok(soonAfter(r, 'Escape'), JSON.stringify(r));
  assert.equal(await page.inputValue('#search'), '');
  assert.ok((await titles()).length >= 3);
  // ArrowDown: drawn at once, and the focus goes to the first chat found
  await record();
  await page.keyboard.type('ros'); await page.keyboard.press('ArrowDown');
  await drawn(); await sleep(300);
  r = await recorded();
  assert.ok(soonAfter(r, 'ArrowDown'), JSON.stringify(r));
  assert.deepEqual(await titles(), ['Roses']);
  const at = await page.evaluate(() => { const a = document.activeElement; return { first: a === document.querySelector('#chatList .chat-item .chat-link[data-key^="chat:"]'), key: a.dataset.key }; });
  assert.deepEqual(at, { first: true, key: 'chat:sf-rose' });
  // With nothing found, ArrowDown leaves the focus in the box.
  await search(''); await page.focus('#search');
  await page.keyboard.type('qqzz'); await page.keyboard.press('ArrowDown'); await drawn();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'search');
  assert.equal(await page.locator('#chatList .list-empty').last().innerText(), 'No chats match “qqzz”.');
  await search('');
});

test('a renderList from elsewhere while a search waits draws what the box holds and the wait ends', async () => {
  await search(''); await record();
  const got = await page.evaluate(async () => {
    const { renderList } = await import('/app/ui/sidebar.js'), s = document.getElementById('search'), box = document.getElementById('chatList');
    s.value = 'crocus'; s.dispatchEvent(new Event('input', { bubbles: true }));
    const waiting = box.getAttribute('aria-busy');
    renderList();
    return { waiting, now: box.getAttribute('aria-busy'), heads: [...box.querySelectorAll(':scope > .list-head')].map(h => h.textContent) };
  });
  assert.deepEqual(got, { waiting: 'true', now: 'false', heads: ['2 results'] });
  await sleep(400);
  assert.equal(draws(await recorded()).length, 1, 'the wait ended: nothing more is drawn');
  await search('');
});

test('a 500-chat list answers and folds nothing again for the same word', async t => {
  const words = ['bean', 'carrot', 'leek', 'onion', 'pea', 'kale', 'beet', 'chard', 'radish', 'squash'];
  const list = Array.from({ length: 500 }, (_, i) => [`sf-big-${i}`, `Garden note ${i}`,
    `Which ${words[i % 10]} grows best next to ${words[(i * 7) % 10]}? ${'Some words about soil and water. '.repeat(8)}`,
    `${i % 10 === 3 ? 'A row of marigold keeps pests away. ' : ''}${'Water in the morning and mulch the beds. '.repeat(10)}`]);
  await search('');
  await put(list); await sleep(1000);
  // The first search folds what it has not folded before; the same word again folds nothing, and neither does another word.
  const timed = word => page.evaluate(async word => {
    const { renderList } = await import('/app/ui/sidebar.js'); document.getElementById('search').value = word;
    const at = performance.now(); renderList(); return performance.now() - at;
  }, word);
  const before = await folds(), cold = await timed('marigold'), first = await folds();
  assert.ok(first - before >= 1000, `the first search folded ${first - before} messages`);
  assert.deepEqual(await heads(), ['50 results']);
  const warm = await timed('marigold');
  await search('');
  await search('marigold');
  await search('radish');
  assert.equal(await folds(), first, 'searched again: nothing folded again');
  t.diagnostic(`500 chats: the first search drew the list in ${cold.toFixed(0)} ms, the same search again in ${warm.toFixed(0)} ms`);
  assert.ok(warm < 300, `the second search took ${warm.toFixed(0)} ms`);
  // The palette of Ctrl+K searches through the same folds.
  await page.keyboard.press('Control+k'); await page.waitForSelector('#palette[open]');
  await page.keyboard.type('marigold');
  await page.waitForFunction(() => [...document.querySelectorAll('#palette [role=option] .pal-label')].some(l => l.textContent === 'Garden note 3'));
  assert.equal(await folds(), first, 'the palette folded nothing again');
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#palette[open]'));
  // A message changed in place (as a version switch or a merge does) is folded once more, and found by its new word.
  const was = await page.evaluate(async () => {
    const n = (await import('/app/ui/search.js')).searchFolds(), c = window.__sl.chats.find(x => x.id === 'sf-big-123');
    c.messages[1].content[0].text = 'Zinnias like the sun. ' + c.messages[1].content[0].text;
    return n;
  });
  await search('zinnias');
  assert.equal(await folds(), was + 1);
  assert.deepEqual([await heads(), await titles()], [['1 result'], ['Garden note 123']]);
  await search('');
});

test('a project file whose text changed under the same id is searched anew', async () => {
  // features/kb.js keeps the passages of a file by its id; another text under that id (a copy from a restore or from
  // another device) is cut into passages again, instead of the passages of the text it had before.
  const got = await ui.sl(async () => {
    const sl = window.__sl, kb = await import('/app/features/kb.js');
    if (!sl.projects.some(p => p.id === 'sf-files')) sl.projects.push({ id: 'sf-files', name: 'Contracts', instructions: '' });
    const pr = sl.projects.find(p => p.id === 'sf-files'), filler = 'The parties agree to the terms below and keep them in force. '.repeat(300);
    await sl.kbAdd(pr, [new File([filler + '\n\nSigned for the buyer by Alice Example.\n'], 'contract.txt', { type: 'text/plain' })]);
    const chat = { id: 'sf-kb', projectId: 'sf-files', messages: [] };
    const ask = q => kb.knowledgeNote(chat, [{ role: 'user', content: [{ type: 'text', text: q }] }], x => x, () => {}, 'anthropic', new AbortController().signal);
    const first = await ask('Who signed for the buyer?');
    const d = pr.kb[0], text = filler + '\n\nSigned for the seller by Bruno Example.\n';
    await kb.kbKeep(Promise.resolve([{ id: d.id, projectId: pr.id, name: d.name, size: text.length, at: d.at, text }]));
    const second = await ask('Who signed for the seller?');
    return { first, second };
  });
  assert.match(got.first, /Signed for the buyer by Alice Example\./);
  assert.match(got.second, /Signed for the seller by Bruno Example\./);
  assert.doesNotMatch(got.second, /Alice/);
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors, []);
});
