'use strict';
// The filter row under the search box (web/app/ui/sidebar.js filterRow, ui/find.js filterChats and filtersOn): while
// Search chats holds words, or a filter is on, a row under the label chips offers Files (only chats with attached files),
// Archived (only archived chats) and a date (Any time, Past week, Past month, Past year, by when a chat was last used),
// and Clear filters while one is on. The heading of the results counts what is left ('2 results', '1 result in Garden');
// the labels stay the label chips and #label, the project its own row in the list.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/search-filters.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
// A page in view asks the server for news every 30 seconds and may draw the list then; in the background it asks
// nothing by itself (as test/ui/sidebar.test.js does), so that the list changes only when a test changes it.
const background = () => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); };
const DAY = 864e5;
// The chats of these tests: two with an attached file, one archived, one used 40 days ago. [id, title, file, extra].
const CHATS = [
  ['sflA', 'Tomato seeds', 'seeds.csv', { labels: ['veg'], projectId: 'sflGarden', ago: 3600e3 }],
  ['sflB', 'Tomato greenhouse', 'layout.txt', { labels: ['veg'], ago: 2 * 3600e3 }],
  ['sflC', 'Tomato blight', null, { labels: ['veg'], archived: true, ago: 3 * 3600e3 }],
  ['sflD', 'Tomato soup', null, { projectId: 'sflGarden', ago: 40 * DAY }],
];

before(async () => {
  app = await stack(); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await ui.ctx.addInitScript(background); await page.evaluate(background);
  await put(ui, CHATS, { id: 'sflGarden', name: 'Garden' });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
beforeEach(() => reset());

// Puts chats (and a project) in the list as if they had been saved. A chat with a file has it in its question, as an
// attachment is kept: a text block with its fileName.
const put = (u, chats, project) => u.sl(([chats, project]) => {
  const sl = window.__sl, now = Date.now();
  if (project && !sl.projects.some(p => p.id === project.id)) { sl.projects.push({ instructions: '', ...project }); sl.saveProjects(); }
  for (const [id, title, file, { ago = 0, ...extra }] of chats) {
    const q = [{ type: 'text', text: `About ${title.toLowerCase()} in the garden.` }];
    if (file) q.push({ type: 'text', fileName: file, text: `<file name="${file}">rows</file>` });
    sl.chats.push({ id, title, titled: true, createdAt: now - ago, updatedAt: now - ago, ...extra,
      messages: [{ role: 'user', content: q }, { role: 'assistant', content: [{ type: 'text', text: 'Here is what I know.' }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
  }
  sl.saveChats(); sl.renderAll();
}, [chats, project]);
// Every test starts from the whole list: nothing typed, no filter, no label, no project, no menu, no chat open.
const reset = (u = ui) => u.page.evaluate(async () => {
  const { closeMenu } = await import('/app/ui/menu.js'); closeMenu();
  const box = document.querySelector('.chat-rename'); if (box) box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const sl = window.__sl; sl.app.filters = { files: false, archived: false, since: '' }; sl.app.labelFilter = null; sl.app.filterProject = null;
  document.getElementById('search').value = ''; sl.newChat();
  (await import('/app/ui/sidebar.js')).renderList();
});

// The list is drawn and no draw waits (a search draws it 150 ms after the last key).
const drawn = (p = page) => p.waitForSelector('#chatList[aria-busy="false"]', { state: 'attached', timeout: 5000 });
async function search(text, p = page) { await p.fill('#search', text); await drawn(p); }
const filters = (p = page) => p.getByRole('group', { name: 'Filter the results' });
const chip = (name, p = page) => filters(p).getByRole('button', { name, exact: true });
const since = (p = page) => p.locator('#chatList [data-key="filter:since"]');
// The headings of the chats (Projects stands in a row of its own), and the names of the chats under them.
const heads = (p = page) => p.$$eval('#chatList > .list-head', hs => hs.map(h => h.textContent));
const titles = (p = page) => p.$$eval('#chatList .chat-item .chat-link[data-key^="chat:"]', ls => ls.map(l => (l.querySelector('.chat-title') || l.firstChild).textContent));
const sorted = list => [...list].sort();
const empty = (p = page) => p.locator('#chatList .list-empty').last().innerText();
// What has the focus: its data-key in the list, its id, or the words of the menu line.
const focused = (p = page) => p.evaluate(() => { const a = document.activeElement; if (!a || a === document.body) return null; return a.closest('.menu') ? 'menu:' + a.querySelector('span').textContent : a.dataset.key || a.id || a.tagName; });
const pressed = async (p = page) => ({ files: await chip('Files', p).getAttribute('aria-pressed'), archived: await chip('Archived', p).getAttribute('aria-pressed') });
const ALL = ['Tomato blight', 'Tomato greenhouse', 'Tomato seeds', 'Tomato soup'];

test('the row shows while words are typed and offers Files, Archived and a date', async () => {
  assert.equal(await page.locator('#chatList .filter-row').count(), 0, 'no row with an empty box and no filter');
  assert.ok(!(await heads()).some(h => /result/.test(h)));
  await search('tomato');
  assert.equal(await filters().count(), 1);
  assert.deepEqual(await heads(), ['4 results'], 'an archived chat is among the results of a search, as before');
  assert.deepEqual(sorted(await titles()), ALL);
  // Under the label chips, in the list.
  assert.equal(await filters().evaluate(r => !!r.previousElementSibling && r.previousElementSibling.matches('.label-row') && r.parentElement.id === 'chatList'), true);
  assert.deepEqual(await filters().locator('button').allInnerTexts(), ['Files', 'Archived', 'Any time']);
  assert.deepEqual(await pressed(), { files: 'false', archived: 'false' });
  assert.equal(await since().innerText(), 'Any time');
  assert.equal(await since().getAttribute('aria-haspopup'), 'menu');
  assert.equal(await since().getAttribute('aria-expanded'), 'false');
  assert.equal(await since().getAttribute('aria-pressed'), null, 'the date opens a menu: it is no switch');
  assert.equal(await page.getByRole('button', { name: 'Clear filters' }).count(), 0, 'Clear filters only while a filter is on');
  // A search for a #label alone is a search too.
  await search('#veg');
  assert.equal(await filters().count(), 1);
  await search('   ');
  assert.equal(await page.locator('#chatList .filter-row').count(), 0, 'spaces are nothing typed');
});

test('Files keeps the chats with attached files and the heading counts them', async () => {
  await search('tomato');
  await chip('Files').click();
  assert.deepEqual(await pressed(), { files: 'true', archived: 'false' });
  assert.match(await chip('Files').getAttribute('class'), /\bis-on\b/);
  assert.deepEqual(await heads(), ['2 results']);
  assert.deepEqual(sorted(await titles()), ['Tomato greenhouse', 'Tomato seeds']);
  // A filter on makes the list a search, also with nothing typed: the row stays, and the heading counts.
  await search('');
  assert.equal(await filters().count(), 1);
  assert.deepEqual(await heads(), ['2 results']);
  assert.deepEqual(sorted(await titles()), ['Tomato greenhouse', 'Tomato seeds']);
  await chip('Files').click();
  assert.equal(await page.locator('#chatList .filter-row').count(), 0, 'off again with nothing typed: the whole list');
  // Changed on purpose (IMPROVE2, ideas-3): the whole list stands under date headings, not under Chats; the chat of 40
  // days ago under its month.
  const month = await page.evaluate(t => { const d = new Date(t); return d.toLocaleDateString('en', { month: 'long', year: 'numeric' }); }, Date.now() - 40 * DAY);
  const h = await heads();
  assert.ok(!h.some(x => /result/.test(x)) && h.includes(month), h.join(', '));
});

test('Archived shows only archived chats', async () => {
  await search('tomato');
  await chip('Archived').click();
  assert.deepEqual(await pressed(), { files: 'false', archived: 'true' });
  assert.deepEqual(await heads(), ['1 result']);
  assert.deepEqual(await titles(), ['Tomato blight']);
  assert.equal(await page.locator('#chatList .chat-link[data-key="chat:sflC"]').getAttribute('title'), 'Tomato blight (archived)');
  assert.equal(await page.locator('#chatList .archive-toggle').count(), 0, 'a search has no Archived chats button');
  await chip('Archived').click();
  assert.deepEqual(await heads(), ['4 results']);
});

test('Past month leaves out the chat of 40 days ago; the date menu is a pick-one list and gives the focus back to its chip', async () => {
  await search('tomato');
  await since().click();
  await page.waitForSelector('.menu[role=menu]');
  assert.equal(await since().getAttribute('aria-expanded'), 'true');
  const lines = await page.locator('.menu button').evaluateAll(bs => bs.map(b => [b.getAttribute('role'), b.querySelector('span').textContent, b.getAttribute('aria-checked')]));
  assert.deepEqual(lines, [['menuitemradio', 'Any time', 'true'], ['menuitemradio', 'Past week', 'false'], ['menuitemradio', 'Past month', 'false'], ['menuitemradio', 'Past year', 'false']]);
  assert.equal(await focused(), 'menu:Any time', 'the menu opens on the choice that holds now');
  await page.locator('.menu [role=menuitemradio]', { hasText: 'Past month' }).click();
  await drawn();
  assert.equal(await page.locator('.menu').count(), 0);
  assert.equal(await since().innerText(), 'Past month');
  assert.match(await since().getAttribute('class'), /\bis-on\b/);
  assert.equal(await since().getAttribute('aria-expanded'), 'false');
  assert.deepEqual(await heads(), ['3 results']);
  assert.deepEqual(sorted(await titles()), ['Tomato blight', 'Tomato greenhouse', 'Tomato seeds']);
  assert.equal(await focused(), 'filter:since', 'the focus is back on the chip, drawn anew');
  // With the keyboard: Enter opens it on the choice that holds, Esc gives the focus back, a pick does too.
  await page.keyboard.press('Enter'); await page.waitForSelector('.menu[role=menu]');
  assert.equal(await focused(), 'menu:Past month');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.menu').count(), 0);
  assert.equal(await focused(), 'filter:since');
  await page.keyboard.press('Enter'); await page.waitForSelector('.menu[role=menu]');
  await page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'menu:Past year');
  await page.keyboard.press('Enter'); await drawn();
  assert.equal(await since().innerText(), 'Past year');
  assert.deepEqual(await heads(), ['4 results'], 'the chat of 40 days ago is less than a year old');
  await page.keyboard.press('Enter'); await page.waitForSelector('.menu[role=menu]');
  await page.keyboard.press('ArrowDown');                           // from the last line to the first
  assert.equal(await focused(), 'menu:Any time');
  await page.keyboard.press('Enter'); await drawn();
  assert.equal(await since().innerText(), 'Any time');
  assert.doesNotMatch(await since().getAttribute('class'), /\bis-on\b/);
  assert.deepEqual(await heads(), ['4 results']);
  assert.equal(await focused(), 'filter:since');
  // Past week leaves out what is older than seven days.
  await since().click(); await page.locator('.menu [role=menuitemradio]', { hasText: 'Past week' }).click(); await drawn();
  assert.deepEqual(await heads(), ['3 results']);
  // The list drawn anew while the menu is open (news from the server, a search that was waiting) keeps the menu with
  // the chip drawn in its place: it says that its menu is open, and a pick still works.
  await since().click(); await page.waitForSelector('.menu[role=menu]');
  await page.evaluate(async () => (await import('/app/ui/sidebar.js')).renderList());
  assert.equal(await page.locator('.menu').count(), 1);
  assert.equal(await since().getAttribute('aria-expanded'), 'true');
  await page.locator('.menu [role=menuitemradio]', { hasText: 'Past month' }).click(); await drawn();
  assert.equal(await since().innerText(), 'Past month');
  assert.equal(await since().getAttribute('aria-expanded'), 'false');
  assert.equal(await focused(), 'filter:since');
  // Closed with Esc after such a draw, the chip in the page says so too, and has the focus.
  await page.keyboard.press('Enter'); await page.waitForSelector('.menu[role=menu]');
  await page.evaluate(async () => (await import('/app/ui/sidebar.js')).renderList());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.menu').count(), 0);
  assert.equal(await since().getAttribute('aria-expanded'), 'false');
  assert.equal(await focused(), 'filter:since');
});

test('filters work in a project and with a #label', async () => {
  // A project: its own row in the list, as before. A search in it says so in its heading.
  await page.locator('#chatList .chat-link[data-key="project:sflGarden"]').click();
  assert.ok((await heads()).includes('Chats in Garden'));
  await search('tomato');
  assert.deepEqual(await heads(), ['2 results in Garden']);
  await chip('Files').click();
  assert.deepEqual(await heads(), ['1 result in Garden']);
  assert.deepEqual(await titles(), ['Tomato seeds']);
  assert.equal(await page.locator('#chatList .chat-link[data-key="project:sflGarden"]').getAttribute('aria-current'), 'true', 'the project is still the one shown');
  await page.locator('#chatList .chat-link[data-key="project:sflGarden"]').click();                // out of the project: all chats again
  assert.deepEqual(await heads(), ['2 results']);
  await chip('Files').click();
  // A #label typed with the words.
  await search('#veg tomato');
  assert.deepEqual(await heads(), ['3 results']);
  await chip('Archived').click();
  assert.deepEqual(await heads(), ['1 result']); assert.deepEqual(await titles(), ['Tomato blight']);
  await chip('Archived').click(); await chip('Files').click();
  assert.deepEqual(await heads(), ['2 results']); assert.deepEqual(sorted(await titles()), ['Tomato greenhouse', 'Tomato seeds']);
  await chip('Files').click();
  // The label chip above the list: the labels stay where they were.
  await search('tomato');
  await page.locator('#chatList .label-chip', { hasText: '#veg' }).click();
  assert.deepEqual(await heads(), ['3 results']);
  await chip('Files').click();
  assert.deepEqual(await heads(), ['2 results']);
  assert.match(await page.locator('#chatList .label-chip', { hasText: '#veg' }).getAttribute('class'), /\bis-on\b/);
});

test('nothing left says so', async () => {
  await search('tomato');
  await chip('Files').click(); await chip('Archived').click();
  assert.deepEqual(await titles(), []); assert.deepEqual(await heads(), []);
  assert.equal(await empty(), 'No chats match “tomato” with these filters.');
  await search('');
  assert.equal(await filters().count(), 1, 'the row stays while a filter is on');
  assert.equal(await empty(), 'No chats match these filters.');
  await page.locator('#chatList .label-chip', { hasText: '#veg' }).click();
  assert.equal(await empty(), 'No chats match “#veg” with these filters.');
  await page.locator('#chatList .label-chip', { hasText: '#veg' }).click();
  // Without a filter the words alone say it as before.
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await search('qqzz');
  assert.equal(await empty(), 'No chats match “qqzz”.');
});

test('Clear filters turns them all off and puts the focus on Files', async () => {
  await search('tomato');
  await chip('Files').click(); await chip('Archived').click();
  await since().click(); await page.locator('.menu [role=menuitemradio]', { hasText: 'Past week' }).click(); await drawn();
  const clear = page.getByRole('button', { name: 'Clear filters' });
  assert.equal(await clear.count(), 1);
  await clear.click();
  assert.deepEqual(await pressed(), { files: 'false', archived: 'false' });
  assert.equal(await since().innerText(), 'Any time');
  assert.equal(await clear.count(), 0);
  assert.deepEqual(await heads(), ['4 results']);
  assert.equal(await focused(), 'filter:files');
  // With the keyboard as well.
  await chip('Archived').click();
  await clear.focus(); await page.keyboard.press('Enter');
  assert.deepEqual(await pressed(), { files: 'false', archived: 'false' });
  assert.equal(await focused(), 'filter:files');
  assert.equal(await page.inputValue('#search'), 'tomato', 'what was typed stays');
  // With nothing typed the row goes with the last filter, and the focus goes on in the list, to its first chat.
  await chip('Archived').click(); await search('');
  await clear.click();
  assert.equal(await page.locator('#chatList .filter-row').count(), 0);
  assert.match(await focused(), /^chat:/);
});

test('Rename from the title shows the chat again with filters on', async () => {
  await page.evaluate(() => window.__sl.openChat('sflD'));
  await search('tomato');
  await since().click(); await page.locator('.menu [role=menuitemradio]', { hasText: 'Past week' }).click(); await drawn();
  assert.ok(!(await titles()).includes('Tomato soup'), 'the open chat is older than a week');
  await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
  await page.locator('.menu [role=menuitem]', { hasText: /^Rename$/ }).click();
  await page.waitForSelector('#chatList .chat-rename');
  assert.equal(await page.inputValue('#chatList .chat-rename'), 'Tomato soup');
  assert.equal(await page.inputValue('#search'), '');
  assert.equal(await page.locator('#chatList .filter-row').count(), 0, 'the filters are off with the search');
  assert.deepEqual(await page.evaluate(() => window.__sl.app.filters), { files: false, archived: false, since: '' });
  await page.waitForFunction(() => document.activeElement && document.activeElement.matches('.chat-rename'));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#chatList .chat-rename').count(), 0);
  // A chat the filters leave in the list is renamed where it is, and the filters stay.
  await search('tomato');
  await chip('Files').click();
  await page.evaluate(() => window.__sl.openChat('sflA'));
  await page.click('#topTitleBtn'); await page.waitForSelector('.menu');
  await page.locator('.menu [role=menuitem]', { hasText: /^Rename$/ }).click();
  await page.waitForSelector('#chatList .chat-rename');
  assert.equal(await page.inputValue('#search'), 'tomato');
  assert.deepEqual(await pressed(), { files: 'true', archived: 'false' });
  await page.waitForFunction(() => document.activeElement && document.activeElement.matches('.chat-rename'));
  await page.keyboard.press('Escape');
});

test('the keyboard: Tab reaches the chips, Space and Enter switch them, the focus stays on the chip after the list is drawn anew', async () => {
  await page.focus('#search'); await page.keyboard.type('tomato'); await drawn();
  let n = 0;
  while ((await focused()) !== 'filter:files' && n++ < 30) await page.keyboard.press('Tab');
  assert.equal(await focused(), 'filter:files', 'Tab reaches Files');
  await page.keyboard.press('Space');
  assert.equal(await focused(), 'filter:files');
  assert.deepEqual(await pressed(), { files: 'true', archived: 'false' });
  assert.deepEqual(await heads(), ['2 results']);
  await page.keyboard.press('Tab');
  assert.equal(await focused(), 'filter:archived');
  await page.keyboard.press('Enter');
  assert.equal(await focused(), 'filter:archived');
  assert.deepEqual(await pressed(), { files: 'true', archived: 'true' });
  // Drawn anew from elsewhere (news from the server): the focus stays on the chip.
  await page.evaluate(async () => (await import('/app/ui/sidebar.js')).renderList());
  assert.equal(await focused(), 'filter:archived');
  await page.keyboard.press('Enter');
  assert.deepEqual(await pressed(), { files: 'true', archived: 'false' });
  await page.keyboard.press('Tab');
  assert.equal(await focused(), 'filter:since');
  await page.keyboard.press('Tab');
  assert.equal(await focused(), 'filter:clear', 'Clear filters comes last');
  await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Shift+Tab');
  assert.equal(await focused(), 'filter:files');
  await page.keyboard.press('Space');
  assert.deepEqual(await pressed(), { files: 'false', archived: 'false' });
  // Typing on while a chip has been used: the draw that waits for the words keeps the box as it is.
  await page.focus('#search'); await page.keyboard.type(' seeds'); await drawn();
  assert.equal(await focused(), 'search');
  assert.deepEqual(await titles(), ['Tomato seeds']);
});

test('on a phone the row wraps inside the list and its chips are 40 px high', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } });
  try {
    const p = phone.page;
    await phone.ctx.addInitScript(background); await p.evaluate(background);
    await put(phone, [['sflP1', 'Quince jam', 'jars.csv', {}], ['sflP2', 'Quince tree', null, { archived: true }]]);
    await p.tap('#openSide'); await p.waitForFunction(() => !document.getElementById('app').classList.contains('side-closed'));
    await search('quince', p);
    await chip('Files', p).tap();
    assert.deepEqual(await heads(p), ['1 result']);
    assert.equal(await p.getByRole('button', { name: 'Clear filters' }).count(), 1);
    await sleep(300);                                                // the sidebar has slid in
    const m = await p.evaluate(() => {
      const list = document.getElementById('chatList'), row = list.querySelector('.filter-row'), lr = list.getBoundingClientRect(), rr = row.getBoundingClientRect();
      const cs = getComputedStyle(row), inner = rr.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const chips = [...row.querySelectorAll('button')].map(b => { const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, top: Math.round(r.top), height: r.height, width: r.width }; });
      return { wrap: cs.flexWrap, inside: rr.left >= lr.left - 0.5 && rr.right <= lr.right + 0.5, chips, inner, gap: parseFloat(cs.columnGap) || 0,
        within: chips.every(c => c.left >= rr.left - 0.5 && c.right <= rr.right + 0.5), sideways: list.scrollWidth > list.clientWidth };
    });
    assert.equal(m.wrap, 'wrap');
    assert.deepEqual([m.inside, m.within, m.sideways], [true, true, false], JSON.stringify(m));
    assert.equal(m.chips.length, 4);
    assert.ok(m.chips.every(c => c.height >= 40), 'chips: ' + m.chips.map(c => c.height));
    const wide = m.chips.reduce((s, c) => s + c.width, 0) + m.gap * (m.chips.length - 1);
    assert.ok(wide > m.inner, `the four chips (${wide} px) are wider than the row (${m.inner} px)`);
    assert.ok(new Set(m.chips.map(c => c.top)).size > 1, 'so they take more than one line: ' + JSON.stringify(m.chips));
    // The date menu on a phone: tapped, it opens, and a pick closes it.
    await since(p).tap(); await p.waitForSelector('.menu[role=menu]');
    await p.locator('.menu [role=menuitemradio]', { hasText: 'Past year' }).tap(); await drawn(p);
    assert.equal(await since(p).innerText(), 'Past year');
    assert.deepEqual(phone.errors, []);
  } finally { await phone.close(); }
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors, []);
});
