'use strict';
// The palette of Ctrl+K (ui/palette.js): one field that finds the lines of the open chat's menu, the chats, the + menu,
// the / prompts and commands and the pages of Settings, and runs the one that is chosen. It took the place of the old
// Ctrl+K, which put the cursor in the search box of the list of chats: its last line does that still. Used by keyboard
// alone where it can be. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/palette.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// The lines the palette shows, top to bottom: [label, where it is] ('' for a line without a place, such as the last).
const lines = (p = page) => p.$$eval('#palette [role=option]', os => os.map(o => [o.querySelector('.pal-label').textContent, (o.querySelector('.pal-where') || { textContent: '' }).textContent]));
// What the field says: the line it names as chosen (aria-activedescendant), and whether that line says it is chosen.
const chosen = (p = page) => p.evaluate(() => {
  const f = document.querySelector('#palette [role=combobox]'), id = f.getAttribute('aria-activedescendant'), o = id && document.getElementById(id);
  return { id, selected: o ? o.getAttribute('aria-selected') : null, others: [...document.querySelectorAll('#palette [role=option][aria-selected="true"]')].length };
});
const isOpen = (p = page) => p.evaluate(() => !!document.querySelector('#palette[open]'));
async function palette(p = page) { await p.keyboard.press('Control+k'); await p.waitForSelector('#palette[open]'); }
const closed = (p = page) => p.waitForFunction(() => !document.querySelector('#palette[open]'));
const focusIs = (id, p = page) => p.waitForFunction(id => document.activeElement && document.activeElement.id === id, id, { timeout: 5000 });
const side = state => page.waitForFunction(s => { const r = document.getElementById('side').getBoundingClientRect(); return s === 'open' ? r.left >= -0.5 : r.right <= 0.5; }, state);
// Puts a chat in the list as if it had been saved ([role, text] pairs are its messages), and waits for the round of sync
// that takes it up, which draws the list anew.
const addChat = (id, title, msgs) => ui.sl(([id, title, msgs]) => {
  const sl = window.__sl, at = Date.now();
  sl.chats.push({ id, title, titled: true, pinned: false, createdAt: at, updatedAt: at,
    messages: msgs.map(([role, text]) => role === 'user' ? { role, content: [{ type: 'text', text }] } : { role, content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }) });
  sl.saveChats(); sl.renderAll();
}, [id, title, msgs]).then(() => ui.sl(async () => { await window.__sl.sync.push(); await window.__sl.sync.pull(); }));
// A row of the list with the focus: a list drawn anew just then (by a round of sync) would take it away.
async function focusRow(sel) {
  for (let k = 0; k < 20 && !(await page.evaluate(r => document.activeElement === document.querySelector(r), sel)); k++) { await page.focus(sel); await sleep(100); }
}
const startScreen = async () => { await page.click('#newChat'); await page.waitForFunction(() => document.getElementById('main').classList.contains('is-home')); };

test('Ctrl+K opens the palette with the focus in its field, and Enter on a page of Settings opens that page', async () => {
  await page.focus('#input');
  await palette();
  const s = await page.evaluate(() => {
    const f = document.activeElement, list = document.getElementById(f.getAttribute('aria-controls')), first = list && list.querySelector('[role=option]');
    return { inPalette: !!f.closest('#palette'), role: f.getAttribute('role'), label: f.getAttribute('aria-label'), expanded: f.getAttribute('aria-expanded'),
      list: list && list.getAttribute('role'), first: first && first.id, dialog: document.getElementById('palette').getAttribute('aria-label') };
  });
  assert.deepEqual(s, { inPalette: true, role: 'combobox', label: 'Search chats, actions and settings', expanded: 'true', list: 'listbox', first: 'palette-0', dialog: 'Go to or run' });
  assert.deepEqual(await chosen(), { id: 'palette-0', selected: 'true', others: 1 });
  await page.keyboard.type('appear');
  assert.deepEqual((await lines())[0], ['Appearance', 'Settings']);
  assert.deepEqual(await chosen(), { id: 'palette-0', selected: 'true', others: 1 });
  // A status says how many lines were found (the last line, which is always there, does not count); a screen reader
  // reads it out.
  const n = (await lines()).length - 1, status = await page.$eval('#palette [role=status]', x => [x.textContent, x.classList.contains('sr')]);
  assert.deepEqual(status, [`${n} result${n === 1 ? '' : 's'}`, true]);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#settings[open]');
  assert.equal(await page.evaluate(() => document.querySelector('#setTabs .set-tab[aria-current="page"]').id), 'tab-look');
  assert.equal(await isOpen(), false);
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('settings').open);
});

test('Esc closes the palette and the focus goes back where it was: the message box, a chat in the list', async () => {
  await addChat('pal-esc', 'Hazelnut harvest', [['user', 'When are hazelnuts ripe?'], ['assistant', 'In early autumn.']]);
  await page.focus('#input'); await palette();
  await page.keyboard.type('hazel');
  await page.keyboard.press('Escape'); await closed();
  await focusIs('input');
  const link = '#chatList .chat-link[data-key="chat:pal-esc"]';
  await focusRow(link); await palette();
  await page.keyboard.press('Escape'); await closed();
  await page.waitForFunction(() => document.activeElement && document.activeElement.dataset.key === 'chat:pal-esc');
});

test('the arrows go round the lines, and the last line puts what was typed in the search box of the list, the list shown', async () => {
  await page.focus('#input'); await palette();
  const all = await lines(), last = 'palette-' + (all.length - 1);
  assert.deepEqual(all[all.length - 1], ['Search in the list of chats', '']);
  await page.keyboard.press('ArrowUp');
  assert.deepEqual(await chosen(), { id: last, selected: 'true', others: 1 });
  await page.keyboard.press('ArrowDown');
  assert.deepEqual(await chosen(), { id: 'palette-0', selected: 'true', others: 1 });
  await page.keyboard.press('ArrowDown');
  assert.deepEqual(await chosen(), { id: 'palette-1', selected: 'true', others: 1 });
  await page.keyboard.press('Escape'); await closed();
  // What the old Ctrl+K did: the list of chats comes back with the cursor in its search box, here with what was typed.
  await page.keyboard.press('Control+b'); await side('closed');
  await palette(); await page.keyboard.type('hazelnut');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
  await side('open'); await focusIs('search');
  assert.equal(await page.inputValue('#search'), 'hazelnut');
  assert.equal(await page.evaluate(() => [document.getElementById('search').selectionStart, document.getElementById('search').selectionEnd].join()), '0,8');
  // The list shows what it found for it (the heading of its results, under the one of the projects).
  await page.waitForFunction(() => [...document.querySelectorAll('#chatList .list-head')].some(h => h.textContent === '1 result'));
  await page.fill('#search', '');
});

test('a chat found by a word of its messages alone opens, and a title with markup in it shows as text', async () => {
  await addChat('pal-seeds', 'Seed packets', [['user', 'Which xylophonic tunes help seeds grow?'], ['assistant', 'None, but it is a kind thought.']]);
  const title = '<img src=x onerror="window.__palPwned=1"><b>Bold</b> & <i>co</i>';
  await addChat('pal-markup', title, [['user', 'A title with markup.'], ['assistant', 'Fine.']]);
  await startScreen();
  await page.focus('#input'); await palette(); await page.keyboard.type('xylophonic');
  assert.deepEqual(await lines(), [['Seed packets', 'Chat'], ['Search in the list of chats', '']]);
  await page.keyboard.press('Enter'); await closed();
  await page.waitForFunction(() => window.__sl.current() && window.__sl.current().id === 'pal-seeds');
  assert.equal(await page.textContent('#topTitle'), 'Seed packets');
  await palette(); await page.keyboard.type('bold');
  const shown = await page.$$eval('#palette [role=option]', (os, t) => os.filter(o => o.querySelector('.pal-label').textContent === t)
    .map(o => ({ where: o.querySelector('.pal-where').textContent, markup: o.querySelectorAll('img, b, i').length })), title);
  assert.deepEqual(shown, [{ where: 'Chat', markup: 0 }]);
  assert.equal(await page.evaluate(() => window.__palPwned), undefined);
  await page.keyboard.press('Escape'); await closed();
});

test('a switch of the + menu switches, a / command runs, and a prompt goes into the message box with what was typed', async () => {
  await startScreen();
  await ui.sl(() => { const sl = window.__sl; sl.S.webSearch = false; sl.S.research = false; sl.saveSettings(); sl.renderModes(); });
  try {
    await page.focus('#input'); await palette(); await page.keyboard.type('web search');
    assert.deepEqual((await lines())[0], ['Web search', '+ menu › Web']);
    await page.keyboard.press('Enter'); await closed();
    await page.waitForFunction(() => window.__sl.S.webSearch === true);
    // The switch is said, and the focus is back where the palette was opened: the + menu, which the line opens again to
    // show its switch, does not stay open.
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Web search is on');
    await focusIs('input');
    assert.equal(await page.locator('.menu').count(), 0);
    await palette(); await page.keyboard.type('web search'); await page.keyboard.press('Enter'); await closed();
    await page.waitForFunction(() => window.__sl.S.webSearch === false);
  } finally { await ui.sl(() => { const sl = window.__sl; sl.S.webSearch = false; sl.saveSettings(); sl.renderModes(); }); }

  await palette(); await page.keyboard.type('shortcuts');
  assert.deepEqual((await lines())[0], ['/shortcuts', 'Command']);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#panel[open]');
  assert.equal(await page.textContent('#pnTitle'), 'Keyboard shortcuts');
  await page.click('#pnClose'); await page.waitForFunction(() => !document.getElementById('panel').open);

  await ui.sl(() => { const sl = window.__sl; sl.S.prompts.push({ id: 'pal-prompt', name: 'greeting', text: 'Say hello in three languages.' }); sl.saveSettings(); });
  try {
    await page.fill('#input', 'about the garden'); await page.focus('#input');
    await palette(); await page.keyboard.type('greeting');
    assert.deepEqual((await lines())[0], ['/greeting', 'Prompt']);
    await page.keyboard.press('Enter'); await closed();
    await page.waitForFunction(() => document.getElementById('input').value === 'Say hello in three languages.\n\nabout the garden');
    await focusIs('input');
  } finally {
    await ui.sl(() => { const sl = window.__sl; sl.S.prompts = sl.S.prompts.filter(p => p.id !== 'pal-prompt'); sl.saveSettings(); });
    await page.fill('#input', '');
  }
});

test('This chat › Rename starts renaming the open chat; on the start screen there is no This chat', async () => {
  await startScreen();
  await page.focus('#input'); await palette();
  assert.deepEqual((await lines()).filter(([, where]) => where === 'This chat'), []);
  await page.keyboard.press('Escape'); await closed();
  await ui.sl(() => window.__sl.openChat('pal-seeds'));
  await page.focus('#input'); await palette(); await page.keyboard.type('rename');
  assert.deepEqual((await lines())[0], ['Rename', 'This chat']);
  await page.keyboard.press('Enter'); await closed();
  await page.waitForFunction(() => document.activeElement && document.activeElement.matches('.chat-rename'));
  assert.equal(await page.inputValue('.chat-rename'), 'Seed packets');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.chat-rename'));
});

test('nothing found gives one note line, and Enter on it does nothing', async () => {
  await page.focus('#input'); await palette(); await page.keyboard.type('zzqqxxw');
  assert.deepEqual(await lines(), [['Nothing found for “zzqqxxw”.', ''], ['Search in the list of chats', '']]);
  const note = await page.$eval('#palette [role=option]', o => ({ id: o.id, disabled: o.getAttribute('aria-disabled') }));
  assert.deepEqual(note, { id: 'palette-0', disabled: 'true' });
  assert.equal((await chosen()).id, 'palette-0');
  assert.equal(await page.textContent('#palette [role=status]'), '0 results');
  await page.keyboard.press('Enter'); await sleep(300);
  assert.equal(await isOpen(), true);
  assert.equal(await page.evaluate(() => document.getElementById('settings').open || document.getElementById('panel').open), false);
  await page.keyboard.press('Escape'); await closed();
});

test('behind an open dialog Ctrl+K does nothing; in the palette it closes it, so does a click beside it; a menu that is open closes first', async () => {
  await page.focus('#input'); await page.keyboard.press('Control+Comma'); await page.waitForSelector('#settings[open]');
  await page.keyboard.press('Control+k'); await sleep(200);
  assert.deepEqual([await isOpen(), await page.evaluate(() => document.getElementById('settings').open)], [false, true]);
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('settings').open);

  await page.focus('#input'); await palette();
  await page.keyboard.press('Control+k'); await closed();
  await focusIs('input');
  await palette();
  await page.mouse.click(4, 4); await closed();

  await page.click('#attach'); await page.waitForSelector('.menu');
  await palette();
  assert.equal(await page.locator('.menu').count(), 0);
  await page.keyboard.press('Escape'); await closed();
  await focusIs('attach');
});

test('on a phone the palette fits the screen, its lines are 44 px high at least, and a tap runs one', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  try {
    assert.equal(await p.evaluate(() => matchMedia('(pointer:coarse)').matches), true);
    await palette(p);
    const box = await p.$eval('#palette', d => { const r = d.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); });
    assert.ok(box[0] >= 0 && box[1] >= 0 && box[2] <= 390 && box[3] <= 844, `the palette stands at ${box}`);
    assert.ok(box[2] - box[0] >= 388, 'the palette is as wide as the screen');
    const heights = await p.$$eval('#palette [role=option]', os => os.map(o => o.getBoundingClientRect().height));
    assert.ok(heights.length > 2 && heights.every(h => h >= 44), `the lines are ${heights.join(', ')} px high`);
    await p.fill('#palette [role=combobox]', 'appear');
    await p.tap('#palette [role=option] >> nth=0');
    await p.waitForSelector('#settings[open]');
    await p.waitForFunction(() => document.querySelector('#settings .set-sec:not([hidden])') && document.querySelector('#settings .set-sec:not([hidden])').dataset.tab === 'look');
  } finally { await phone.close(); }
});

// What has the focus: the field, the list, a button of the toast by its name, or another element's id.
const where = (p = page) => p.evaluate(() => {
  const a = document.activeElement;
  if (!a || a === document.body) return 'body';
  if (a.closest('#toast')) return 'toast ' + (a.getAttribute('aria-label') || a.textContent.trim());
  return a.id || a.tagName.toLowerCase();
});
const stay = on => ui.sl(v => { const S = window.__sl.S; S.look = { ...(S.look || {}), popups: v ? 'stay' : 'go' }; }, on);

test('Tab keeps the focus in the palette: on its field, or on the Undo and Close of a delete that shows; Enter on Undo undoes it, and the focus goes back to the field', async () => {
  await addChat('pal-tab', 'Juniper berries', [['user', 'Are juniper berries edible?'], ['assistant', 'Some are.']]);
  await page.focus('#input'); await palette();
  assert.equal(await page.$eval('#paletteList', l => l.tabIndex), -1, 'the list is no stop of its own');
  await page.keyboard.press('Tab');
  assert.equal(await where(), 'paletteField');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await where(), 'paletteField');
  await page.keyboard.type('appear');
  assert.deepEqual((await lines())[0], ['Appearance', 'Settings'], 'what is typed after Tab goes in the field');
  await page.keyboard.press('Escape'); await closed();
  // A chat deleted from its row: its Undo shows, and moves into the palette with it.
  await stay(true);
  try {
    await focusRow('#chatList .chat-link[data-key="chat:pal-tab"]');
    await page.keyboard.press('Delete');
    await page.waitForSelector('#toast.is-on .toast-undo');
    await palette();
    const path = [];
    for (let k = 0; k < 3; k++) { await page.keyboard.press('Tab'); path.push(await where()); }
    await page.keyboard.press('Shift+Tab'); path.push(await where());
    assert.deepEqual(path, ['toast Undo', 'toast Close message', 'paletteField', 'toast Close message']);
    await page.keyboard.press('Shift+Tab');
    assert.equal(await where(), 'toast Undo');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__sl.chats.some(c => c.id === 'pal-tab'));
    assert.equal(await isOpen(), true, 'Enter on Undo runs no line of the palette');
    await focusIs('paletteField');
    await page.keyboard.press('Escape'); await closed();
  } finally {
    await stay(false);
    await page.evaluate(async () => { (await import('/app/ui/toast.js')).endUndo(); const d = document.getElementById('palette'); if (d.open) d.close(); });
  }
});

test('the chosen line has a ring of the accent, in either theme and with forced colours; the small texts of a line can be read on it and beside it', async () => {
  await page.evaluate(() => { const d = document.getElementById('palette'); if (d && d.open) d.close(); });
  const theme = await ui.sl(() => window.__sl.S.theme);
  const contrast = (a, b) => {
    const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const lum = s => { const [r, g, bl] = /rgba?\(([^)]+)\)/.exec(s)[1].split(/[ ,/]+/).filter(Boolean).map(Number); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(bl); };
    const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const look = () => page.evaluate(() => {
    const d = document.getElementById('palette'), opts = [...d.querySelectorAll('[role=option]')], sel = d.querySelector('.pal-line.is-sel');
    const st = n => getComputedStyle(n);
    const other = opts.find(o => o !== sel && !o.matches('.pal-last'));
    const small = [...d.querySelectorAll('.pal-where, .pal-state')].map(n => [n.className, st(n).color, n.closest('.is-sel') ? 'chosen' : 'other']);
    return { ring: [st(sel).outlineStyle, st(sel).outlineWidth, st(sel).outlineColor], otherRing: st(other).outlineStyle,
      accent: (() => { const i = document.createElement('i'); i.style.color = 'var(--accent)'; d.appendChild(i); const c = st(i).color; i.remove(); return c; })(),
      bg: st(d).backgroundColor, chosenBg: st(sel).backgroundColor, small };
  });
  try {
    for (const t of ['dark', 'light']) {
      await ui.sl(async v => { window.__sl.S.theme = v; (await import('/app/ui/theme.js')).applyTheme(); }, t);
      await page.focus('#input'); await palette();
      // the first line is a switch of the + menu, chosen, with lines after it that are no switch
      await page.keyboard.type('web');
      const x = await look();
      assert.deepEqual(x.ring, ['solid', '2px', x.accent], `${t}: the chosen line has a ring`);
      assert.equal(x.otherRing, 'none', `${t}: another line has none`);
      assert.ok(x.small.some(s => s[2] === 'chosen') && x.small.some(s => s[2] === 'other'), `${t}: small texts on and beside the chosen line`);
      for (const [cls, colour, on] of x.small) {
        const c = contrast(colour, on === 'chosen' && !/rgba\(0, 0, 0, 0\)/.test(x.chosenBg) ? x.chosenBg : x.bg);
        assert.ok(c >= 4.5, `${t}: ${cls} on the ${on} line has ${c.toFixed(2)}:1`);
      }
      await page.keyboard.press('Control+a'); await page.keyboard.type('zzqqxxw');
      const note = await page.$eval('.pal-note', n => getComputedStyle(n).color);
      assert.ok(contrast(note, x.bg) >= 4.5, `${t}: the note line has ${contrast(note, x.bg).toFixed(2)}:1`);
      await page.keyboard.press('Escape'); await closed();
    }
    await page.emulateMedia({ forcedColors: 'active' });
    await page.focus('#input'); await palette();
    const forced = await page.evaluate(() => { const sel = document.querySelector('#palette .pal-line.is-sel'), s = getComputedStyle(sel); return [s.outlineStyle, s.outlineWidth]; });
    assert.deepEqual(forced, ['solid', '2px'], 'with forced colours the chosen line keeps its ring');
    await page.keyboard.press('Escape'); await closed();
  } finally {
    await page.emulateMedia({ forcedColors: 'none' });
    await ui.sl(async v => { window.__sl.S.theme = v; (await import('/app/ui/theme.js')).applyTheme(); }, theme);
  }
});

// Every page of Settings shown once: the headings of its sections that show, as [title, page]. The title is the text of
// the heading itself (a count stands after it).
async function drawnSections(p) {
  const ids = await p.evaluate(() => [...document.querySelectorAll('#setTabs .set-tab')].filter(b => !b.hidden || b.id === 'tab-account').map(b => b.id.slice(4)));
  const out = [];
  for (const id of ids) {
    await p.evaluate(t => window.__sl.openSettingsTab(t), id);
    if (!(await p.evaluate(t => document.getElementById('tab-' + t) && !document.getElementById('tab-' + t).hidden, id))) continue;
    await sleep(300);
    out.push(...await p.evaluate(t => [...document.querySelectorAll(`#sec-${t} h4.set-section-title[id]`)].filter(h => !h.closest('[hidden]') && h.getClientRects().length)
      .map(h => [[...h.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim(), 'Settings › ' + document.getElementById('tab-' + t).getAttribute('aria-label'), h.id]), id));
  }
  await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.getElementById('settings').open);
  return out;
}

test('every section of Settings is found by its title before its page was ever shown, none that its page leaves out, and its line goes to its heading', async () => {
  const want = await drawnSections(page);
  assert.ok(want.some(([t]) => t === 'Saved passwords') && want.some(([t]) => t === 'Speech to text'), 'headings that boxes draw are among them');
  assert.equal(want.some(([t]) => t === 'Locking'), false, 'Locking shows only with encryption on');
  const fresh = await open(app), p = fresh.page;
  try {
    const missing = [];
    for (const [title, where] of want) {
      await p.focus('#input'); await palette(p);
      await p.keyboard.type(title);
      if (!(await lines(p)).some(([l, w]) => l === title && w === where)) missing.push(`${title} | ${where}`);
      await p.keyboard.press('Escape'); await closed(p);
    }
    assert.deepEqual(missing, [], 'found on a page load that has shown no page of Settings yet');
    await p.focus('#input'); await palette(p); await p.keyboard.type('locking');
    assert.deepEqual((await lines(p)).filter(([l]) => l === 'Locking'), [], 'a section its page leaves out is not offered');
    await p.keyboard.press('Control+a'); await p.keyboard.type('saved passwords');
    const at = (await lines(p)).findIndex(([l, w]) => l === 'Saved passwords' && w === 'Settings › Passwords & keys');
    for (let k = 0; k < at; k++) await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.activeElement && document.activeElement.id === 'ss-vaultItems', null, { timeout: 10000 });
    await p.keyboard.press('Escape');
  } finally { await fresh.close(); }
});

// The models of the services that are ready, and the levels of effort, are lines of the palette once something is typed
// (IMPROVE4 ideas-9): the same pick as in the model menu, said in a toast, and nothing is sent before the next message.
// A service without a key has no lines; with nothing typed the palette is as before.
const subs = (p = page) => p.$$eval('#palette [role=option]', os => os.map(o => [o.querySelector('.pal-label').textContent, (o.querySelector('.pal-sub') || { textContent: '' }).textContent, (o.querySelector('.pal-where') || { textContent: '' }).textContent]));
test('a model or an effort is picked from Ctrl+K, and the toast says from when it applies', async () => {
  await startScreen();
  const was = await ui.sl(() => { const S = window.__sl.S; return { provider: S.provider, model: S.model, picked: S.modelPicked, effort: S.effort }; });
  try {
    await page.focus('#input'); await palette();
    assert.equal((await subs()).filter(([, , w]) => /^Model\b/.test(w)).length, 0, 'with nothing typed no model is offered');
    const before = app.model.requests.length;
    await page.keyboard.type('sonnet');
    const sonnet = (await subs()).find(([l]) => l === 'Claude Sonnet 5');
    assert.deepEqual(sonnet, ['Claude Sonnet 5', '', 'Model · Anthropic']);
    const at = (await lines()).findIndex(([l]) => l === 'Claude Sonnet 5');
    for (let k = 0; k < at; k++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter'); await closed();
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Claude Sonnet 5 answers your next message.');
    assert.equal(await page.textContent('#modelName'), 'Claude Sonnet 5');
    assert.deepEqual(await ui.sl(() => [window.__sl.S.provider, window.__sl.S.model, window.__sl.S.modelPicked]), ['anthropic', 'claude-sonnet-5', true]);
    await focusIs('input');
    assert.equal(app.model.requests.length, before, 'nothing is sent by the pick');
    // The model in use says so; a service without a key (OpenAI here) offers none of its models.
    await palette(); await page.keyboard.type('claude');
    const claude = (await subs()).filter(([, , w]) => w === 'Model · Anthropic');
    assert.deepEqual(claude.find(([l]) => l === 'Claude Sonnet 5'), ['Claude Sonnet 5', 'In use', 'Model · Anthropic']);
    assert.ok(claude.some(([l, s]) => l === 'Claude Haiku 5.5' && s === ''), JSON.stringify(claude));
    await page.keyboard.press('Control+a'); await page.keyboard.type('gpt');
    assert.deepEqual((await subs()).filter(([, , w]) => /^Model\b/.test(w)), [], 'no key for OpenAI: no GPT model');
    // The levels of effort, each once, the one in use said.
    await page.keyboard.press('Control+a'); await page.keyboard.type('effort');
    const levels = (await subs()).filter(([, , w]) => w === 'Model');
    assert.deepEqual(levels.map(([l]) => l), ['Effort: Low', 'Effort: Medium', 'Effort: High', 'Effort: Extra', 'Effort: Max']);
    const now = await ui.sl(() => ({ low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra', max: 'Max' })[window.__sl.S.effort] || 'Medium');
    assert.deepEqual(levels.filter(([, s]) => s === 'In use').map(([l]) => l), ['Effort: ' + now]);
    const high = (await lines()).findIndex(([l]) => l === 'Effort: High');
    for (let k = 0; k < high; k++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter'); await closed();
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Effort: High. It applies from your next message.');
    assert.equal(await ui.sl(() => window.__sl.S.effort), 'high');
    // The next message goes to the model picked.
    const from = app.model.requests.length;
    await ui.say('say: picked in the palette');
    await page.waitForFunction(n => document.querySelectorAll('.msg-assistant').length > 0 && !document.querySelector('#thread .live-dot') && document.getElementById('send').getAttribute('aria-label') === 'Send message', from);
    const sent = app.model.requests.slice(from).filter(r => r.stream).pop();
    assert.deepEqual([sent.provider, sent.body.model], ['anthropic', 'claude-sonnet-5']);
  } finally {
    await page.evaluate(() => { const d = document.getElementById('palette'); if (d && d.open) d.close(); });
    await ui.sl(w => { const sl = window.__sl; Object.assign(sl.S, { provider: w.provider, model: w.model, modelPicked: w.picked, effort: w.effort }); sl.saveSettings(); sl.renderModes(); }, was);
    await startScreen();
  }
});

test('the pages logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
